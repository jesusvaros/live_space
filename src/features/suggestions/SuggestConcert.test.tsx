import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  insert: vi.fn(),
  rows: [] as Array<Record<string, unknown>>,
}));

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('../../auth/AuthPanel', () => ({ default: () => <div>auth-panel</div> }));
vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => ({
      insert: mocks.insert,
      select: () => ({ order: () => ({ limit: async () => ({ data: mocks.rows, error: null }) }) }),
    }),
  },
}));

import { SuggestConcertSheet } from './SuggestConcert';
import { linkStatusCopy, suggestErrorToResult } from './suggestEventLink';

const renderSheet = (hint?: string) =>
  render(
    <MemoryRouter initialEntries={['/tabs/discover']}>
      <SuggestConcertSheet isOpen hint={hint} onOpen={() => undefined} onClose={() => undefined} />
    </MemoryRouter>,
  );

const typeLink = (value: string) => fireEvent.change(screen.getByPlaceholderText('https://'), { target: { value } });

describe('SuggestConcertSheet', () => {
  afterEach(cleanup);

  beforeEach(() => {
    mocks.user = { id: 'user-1' };
    mocks.insert.mockReset().mockResolvedValue({ error: null });
    mocks.rows = [];
    // Node's own (file-less) localStorage can shadow jsdom's: use a plain one.
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    });
  });

  it('sends the normalized link and thanks', async () => {
    renderSheet();
    typeLink(' https://dice.fm/event/abc?utm_source=ig&fbclid=x ');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText(/Gracias\. Lo miramos en el próximo repaso de conciertos, una vez al día\./)).toBeInTheDocument();
    expect(mocks.insert).toHaveBeenCalledWith({ url: 'https://dice.fm/event/abc', note: null });
    expect(screen.queryByPlaceholderText(/segundo pase/)).toBeNull();
  });

  it('opened from a search without results: says what was searched and sends it as the note', async () => {
    renderSheet('  rosalía   madrid ');
    expect(screen.getByText('«rosalía madrid»')).toBeInTheDocument();
    typeLink('https://dice.fm/event/abc');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await screen.findByText(/Gracias\./);
    expect(mocks.insert).toHaveBeenCalledWith({ url: 'https://dice.fm/event/abc', note: 'Buscaba: rosalía madrid' });
  });

  it('rejects something that is not an http(s) link', async () => {
    renderSheet();
    typeLink('dice.fm/event/abc');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('http:// o https://');
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('signed out: asks for an account and keeps the link', async () => {
    mocks.user = null;
    renderSheet();
    typeLink('https://dice.fm/event/abc');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('auth-panel')).toBeInTheDocument();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('live_space.suggest_link_draft')).toContain('https://dice.fm/event/abc');
  });

  it('shows what became of the links already sent, so an unread one is not a dead end', async () => {
    mocks.rows = [
      { id: 'a', url: 'https://salax.es/agenda/concierto', url_host: 'salax.es', status: 'review', kind: 'event', error: 'no-structured-data' },
      { id: 'b', url: 'https://dice.fm/event/viejo', url_host: 'dice.fm', status: 'failed', kind: 'event', error: 'event-too-old' },
      { id: 'c', url: 'https://dice.fm/event/nuevo', url_host: 'dice.fm', status: 'imported', kind: 'event', error: null, result_event_id: 'event-1' },
    ];
    renderSheet();
    const list = await screen.findByTestId('my-links');
    expect(list).toHaveTextContent('salax.es/agenda/concierto');
    expect(list).toHaveTextContent('Lo revisamos a mano y te avisamos.');
    expect(list).toHaveTextContent('Ese concierto es de hace más de un año y medio');
    expect(screen.getByRole('button', { name: 'Ver el concierto' })).toBeInTheDocument();
  });

  it('signed out: no list of links', async () => {
    mocks.user = null;
    mocks.rows = [{ id: 'a', url: 'https://dice.fm/event/x', url_host: 'dice.fm', status: 'pending', kind: 'event', error: null }];
    renderSheet();
    await waitFor(() => expect(screen.getByPlaceholderText('https://')).toBeInTheDocument());
    expect(screen.queryByTestId('my-links')).toBeNull();
  });

  it('shows the daily limit', async () => {
    mocks.insert.mockResolvedValue({ error: { code: 'P0001', message: 'rate_limited' } });
    renderSheet();
    typeLink('https://dice.fm/event/abc');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('muchos links hoy'));
  });
});

describe('suggestErrorToResult', () => {
  it('maps database errors', () => {
    expect(suggestErrorToResult(null)).toBe('sent');
    expect(suggestErrorToResult({ code: '23505' })).toBe('already_sent');
    expect(suggestErrorToResult({ code: 'P0001', message: 'rate_limited' })).toBe('rate_limited');
    expect(suggestErrorToResult({ code: '22023', message: 'invalid_url' })).toBe('invalid_url');
    expect(suggestErrorToResult({ code: 'PGRST205' })).toBe('unavailable');
    expect(suggestErrorToResult({ code: '500' })).toBe('error');
  });
});

describe('linkStatusCopy', () => {
  const row = { status: 'pending', kind: 'event', error: null, eventId: null, venuePlaceId: null, artistId: null } as const;

  it('says where each link stands', () => {
    expect(linkStatusCopy(row).label).toBe('En cola');
    expect(linkStatusCopy({ ...row, status: 'review' }).detail).toBe('Lo revisamos a mano y te avisamos.');
    expect(linkStatusCopy({ ...row, status: 'review', kind: 'venue' }).detail).toBe('Es la web de una sala. Lo revisamos a mano y te avisamos.');
    expect(linkStatusCopy({ ...row, status: 'failed', error: 'event-too-old' }).detail).toMatch(/más de un año y medio/);
    // A concert that already happened is no longer a reason to fail.
    expect(linkStatusCopy({ ...row, status: 'failed', error: 'past-event' }).detail).not.toMatch(/pasado/);
    expect(linkStatusCopy({ ...row, status: 'failed', error: 'http-404' }).detail).toMatch(/No hemos podido leer/);
  });

  it('links to what was added', () => {
    expect(linkStatusCopy({ ...row, status: 'imported', eventId: 'e1' }).to).toBe('/event/e1');
    expect(linkStatusCopy({ ...row, status: 'duplicate', venuePlaceId: 'v1' }).to).toBe('/tabs/venue/v1');
    expect(linkStatusCopy({ ...row, status: 'imported', artistId: 'a1' }).toLabel).toBe('Ver el artista');
    expect(linkStatusCopy({ ...row, status: 'review', eventId: 'e1' }).to).toBeNull();
  });
});
