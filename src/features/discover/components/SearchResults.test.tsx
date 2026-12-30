import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SearchResults from './SearchResults';
import { searchSubtitle } from './SearchResultRow';
import type { SearchHit } from '../services/discoverSearch.service';

const base = { subtitle: null, city: null, imageUrl: null, startsAt: null, upcoming: null };
const hits: SearchHit[] = [
  { ...base, kind: 'artist', id: 'a1', title: 'Rosalía', subtitle: 'Flamenco · Pop', upcoming: 2, score: 84 },
  { ...base, kind: 'artist', id: 'a2', title: 'La Rosa', score: 66 },
  { ...base, kind: 'artist', id: 'a3', title: 'Arosa', score: 44 },
  { ...base, kind: 'artist', id: 'a4', title: 'Rosario', score: 43 },
  { ...base, kind: 'venue', id: 'v1', title: 'Sala Rosa', city: 'Madrid', upcoming: 1, score: 66 },
  { ...base, kind: 'event', id: 'e1', title: 'Rosalía en La Riviera', subtitle: 'La Riviera', city: 'Madrid', startsAt: '2027-01-15T20:00:00Z', score: 80 },
  { ...base, kind: 'profile', id: 'p1', title: 'Rosa', subtitle: 'rosa_fan', city: 'Sevilla', score: 110 },
];

describe('SearchResults', () => {
  afterEach(cleanup);

  it('«Todo»: a block per kind, best match first, top three and «Ver más»', () => {
    const onSeeMore = vi.fn();
    const onOpen = vi.fn();
    render(<SearchResults hits={hits} kind={null} onOpen={onOpen} onSeeMore={onSeeMore} />);

    expect(screen.getAllByRole('heading', { level: 2 }).map(node => node.textContent)).toEqual(['Personas', 'Artistas', 'Conciertos', 'Salas']);

    const artists = screen.getByRole('region', { name: 'Artistas' });
    expect(within(artists).getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(within(artists).getByRole('button', { name: 'Ver más' }));
    expect(onSeeMore).toHaveBeenCalledWith('artist');
    expect(within(screen.getByRole('region', { name: 'Salas' })).queryByRole('button', { name: 'Ver más' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Rosalía en La Riviera/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'event', id: 'e1' }));
  });

  it('each kind draws its own shape: the concert its day and month', () => {
    render(<SearchResults hits={hits} kind={null} onOpen={() => undefined} onSeeMore={() => undefined} />);
    const concert = screen.getByRole('region', { name: 'Conciertos' });
    expect(concert.querySelector('li[data-kind="event"]')?.textContent).toContain('ene15');
    expect(screen.getByRole('region', { name: 'Salas' }).querySelector('li[data-kind="venue"] svg')).not.toBeNull();
  });

  it('one kind: its whole list, no headings', () => {
    render(<SearchResults hits={hits.filter(hit => hit.kind === 'artist')} kind="artist" onOpen={() => undefined} onSeeMore={() => undefined} />);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
  });
});

describe('searchSubtitle', () => {
  const now = new Date('2026-12-30T12:00:00Z');

  it('says something different for each kind', () => {
    expect(searchSubtitle(hits[0], now)).toBe('Flamenco · Pop · 2 próximos conciertos');
    expect(searchSubtitle(hits[4], now)).toBe('Madrid · 1 próximo concierto');
    expect(searchSubtitle(hits[5], now)).toBe('vie 21:00 · La Riviera · Madrid');
    expect(searchSubtitle({ ...hits[5], startsAt: '2028-01-14T20:00:00Z' }, now)).toBe('vie 21:00 2028 · La Riviera · Madrid');
    expect(searchSubtitle(hits[6], now)).toBe('@rosa_fan · Sevilla');
  });

  it('never shows the hour of a concert whose time is not announced', () => {
    // time_tbc: startsAt is anchored at 20:00 in Madrid, which nobody announced.
    const tbc = { ...hits[5], startsAt: '2027-01-15T19:00:00Z', timeTbc: true };
    expect(searchSubtitle(tbc, now)).toBe('vie · Hora por confirmar · La Riviera · Madrid');
    expect(searchSubtitle(tbc, now)).not.toContain('20:00');
  });

  it('leaves out what it does not know', () => {
    expect(searchSubtitle(hits[1], now)).toBe('');
    expect(searchSubtitle({ ...hits[0], subtitle: null, upcoming: 0, city: 'Barcelona' }, now)).toBe('Barcelona');
    expect(searchSubtitle({ ...hits[6], subtitle: 'Rosa', city: null }, now)).toBe('');
    expect(searchSubtitle({ ...hits[5], startsAt: '2026-12-31T22:30:00Z', subtitle: null, city: null }, now)).toBe('jue 23:30');
  });
});
