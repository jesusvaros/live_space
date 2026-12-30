import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SearchEmptyState, { AddMissing } from './SearchEmptyState';
import type { SearchHit } from '../services/discoverSearch.service';

const hit = (kind: SearchHit['kind'], id: string, title: string): SearchHit => ({
  kind,
  id,
  title,
  subtitle: null,
  city: null,
  imageUrl: null,
  startsAt: null,
  upcoming: null,
  score: 30,
});

const noop = () => undefined;

describe('SearchEmptyState', () => {
  afterEach(cleanup);

  it('«Todo»: the three ways to add it, in the given order, each one a button', () => {
    const onAdd = vi.fn();
    render(
      <SearchEmptyState tab="all" name="sala el sol" options={['venue', 'event', 'artist']} nearMatches={[]} onAdd={onAdd} onOpen={noop} onClear={noop} />,
    );
    expect(screen.getByRole('heading', { name: 'No tenemos «sala el sol»' })).toBeInTheDocument();
    const add = screen.getByRole('region', { name: 'Añadir lo que falta' });
    expect(within(add).getAllByRole('button').map(node => node.textContent)).toEqual([
      expect.stringContaining('Sugerir la sala «sala el sol»'),
      expect.stringContaining('Añadir este concierto'),
      expect.stringContaining('Sugerir el artista «sala el sol»'),
    ]);
    fireEvent.click(within(add).getByRole('button', { name: /Sugerir la sala/ }));
    expect(onAdd).toHaveBeenCalledWith('venue');
    expect(screen.queryByRole('button', { name: 'Buscar en todo' })).toBeNull();
    expect(screen.queryByText('Quizá quisiste decir')).toBeNull();
  });

  it('a kind’s tab: its one option, what the other tabs have, and «Buscar en todo»', () => {
    const onOpen = vi.fn();
    const onSearchAll = vi.fn();
    render(
      <SearchEmptyState
        tab="artists"
        name="rosa"
        options={['artist']}
        nearMatches={[hit('venue', 'v1', 'Sala Rosa')]}
        onAdd={noop}
        onOpen={onOpen}
        onClear={noop}
        onSearchAll={onSearchAll}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Ningún artista para «rosa»' })).toBeInTheDocument();
    const near = screen.getByRole('region', { name: 'Quizá quisiste decir' });
    fireEvent.click(within(near).getByRole('button', { name: /Sala Rosa/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'venue', id: 'v1' }));
    expect(within(screen.getByRole('region', { name: 'Añadir lo que falta' })).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Buscar en todo' }));
    expect(onSearchAll).toHaveBeenCalled();
  });

  it('people cannot be added: only where else to look', () => {
    render(<SearchEmptyState tab="people" name="ana" options={[]} nearMatches={[]} onAdd={noop} onOpen={noop} onClear={noop} onSearchAll={noop} />);
    expect(screen.getByRole('heading', { name: 'Nadie para «ana»' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Añadir lo que falta' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Borrar búsqueda' })).toBeInTheDocument();
  });
});

describe('AddMissing', () => {
  afterEach(cleanup);

  it('the small version under the results', () => {
    const onAdd = vi.fn();
    render(<AddMissing options={['artist', 'event', 'venue']} onAdd={onAdd} />);
    const section = screen.getByRole('region', { name: '¿No está lo que buscas?' });
    expect(within(section).getAllByRole('button').map(node => node.textContent)).toEqual(['Artista', 'Concierto', 'Sala']);
    fireEvent.click(within(section).getByRole('button', { name: 'Añadir concierto' }));
    expect(onAdd).toHaveBeenCalledWith('event');
  });

  it('nothing where nothing can be added', () => {
    const { container } = render(<AddMissing options={[]} onAdd={noop} />);
    expect(container).toBeEmptyDOMElement();
  });
});
