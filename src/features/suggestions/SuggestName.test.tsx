import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  insert: vi.fn(),
  track: vi.fn(),
}));

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('../../auth/AuthPanel', () => ({ default: () => <div>auth-panel</div> }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: () => ({ insert: mocks.insert }) } }));
vi.mock('../analytics/analytics', () => ({ track: mocks.track }));

import { SuggestNameSheet, type NameRequest } from './SuggestName';
import { isSuggestableName, nameErrorToResult, takeNameDraft } from './nameSuggestions';

const renderSheet = (request: NameRequest | null, onRestore = vi.fn()) =>
  render(
    <MemoryRouter initialEntries={['/tabs/discover']}>
      <SuggestNameSheet request={request} onRestore={onRestore} onClose={() => undefined} />
    </MemoryRouter>,
  );

describe('SuggestNameSheet', () => {
  afterEach(cleanup);

  beforeEach(() => {
    mocks.user = { id: 'user-1' };
    mocks.insert.mockReset().mockResolvedValue({ error: null });
    mocks.track.mockReset();
    // Node's own (file-less) localStorage can shadow jsdom's: use a plain one.
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    });
  });

  it('a venue: the searched name is already written; sends it with the city and thanks', async () => {
    renderSheet({ kind: 'venue', name: 'sala  el sol' });
    expect(screen.getByRole('heading', { name: '¿Qué sala falta?' })).toBeInTheDocument();
    expect(screen.getByLabelText('Nombre de la sala')).toHaveValue('sala  el sol');
    fireEvent.change(screen.getByLabelText(/Ciudad/), { target: { value: ' Madrid ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar sugerencia' }));
    expect(await screen.findByRole('heading', { name: 'Gracias, lo revisamos' })).toBeInTheDocument();
    expect(mocks.insert).toHaveBeenCalledWith({ kind: 'venue', name: 'sala el sol', city: 'Madrid' });
    expect(mocks.track).toHaveBeenCalledWith('name_suggestion_sent', { kind: 'venue', duplicate: false, with_city: true });
  });

  it('an artist without a city; a repeated one is thanked too', async () => {
    mocks.insert.mockResolvedValue({ error: { code: '23505' } });
    renderSheet({ kind: 'artist', name: 'Los Punsetes' });
    expect(screen.getByRole('heading', { name: '¿Qué artista falta?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar sugerencia' }));
    expect(await screen.findByText(/Ya nos lo habías sugerido/)).toBeInTheDocument();
    expect(mocks.insert).toHaveBeenCalledWith({ kind: 'artist', name: 'Los Punsetes', city: null });
  });

  it('asks for a real name', async () => {
    renderSheet({ kind: 'artist', name: '?!' });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar sugerencia' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('al menos dos letras');
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('signed out: asks for an account and keeps what was typed', async () => {
    mocks.user = null;
    renderSheet({ kind: 'venue', name: 'Sala Sol' });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar sugerencia' }));
    expect(await screen.findByText('auth-panel')).toBeInTheDocument();
    expect(screen.getByText(/enviarnos «Sala Sol»/)).toBeInTheDocument();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(takeNameDraft()).toEqual({ kind: 'venue', name: 'Sala Sol', city: '' });
  });

  it('back from signing in elsewhere: hands the draft back to open again', async () => {
    window.localStorage.setItem('live_space.suggest_name_draft', JSON.stringify({ kind: 'artist', name: 'Biznaga', city: 'Madrid', at: Date.now() }));
    const onRestore = vi.fn();
    renderSheet(null, onRestore);
    await waitFor(() => expect(onRestore).toHaveBeenCalledWith({ kind: 'artist', name: 'Biznaga', city: 'Madrid' }));
    expect(window.localStorage.getItem('live_space.suggest_name_draft')).toBeNull();
  });

  it('shows the daily limit', async () => {
    mocks.insert.mockResolvedValue({ error: { code: 'P0001', message: 'rate_limited' } });
    renderSheet({ kind: 'venue', name: 'Sala Sol' });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar sugerencia' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('mucho hoy'));
  });
});

describe('nameSuggestions', () => {
  it('maps database errors', () => {
    expect(nameErrorToResult(null)).toBe('sent');
    expect(nameErrorToResult({ code: '23505' })).toBe('already_sent');
    expect(nameErrorToResult({ code: 'P0001', message: 'rate_limited' })).toBe('rate_limited');
    expect(nameErrorToResult({ code: '22023', message: 'invalid_name' })).toBe('invalid_name');
    expect(nameErrorToResult({ code: 'PGRST205' })).toBe('unavailable');
    expect(nameErrorToResult({ code: '42501' })).toBe('signed_out');
    expect(nameErrorToResult({ code: '500' })).toBe('error');
  });

  it('a name has at least two letters or digits', () => {
    expect(isSuggestableName('U2')).toBe(true);
    expect(isSuggestableName(' a ')).toBe(false);
    expect(isSuggestableName('¿?')).toBe(false);
  });
});
