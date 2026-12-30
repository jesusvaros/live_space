import { describe, expect, it } from 'vitest';
import { addOptionsFor, likelyAddKind, shownQuery } from './addOptions';

describe('likelyAddKind', () => {
  it('a plain name is an artist', () => {
    expect(likelyAddKind('depresión sonora')).toBe('artist');
    expect(likelyAddKind('Sevilla')).toBe('artist');
    expect(likelyAddKind('')).toBe('artist');
  });

  it('a place word makes it a venue', () => {
    expect(likelyAddKind('Sala Él Sol')).toBe('venue');
    expect(likelyAddKind('café berlín')).toBe('venue');
    expect(likelyAddKind('la nueva sala')).toBe('venue');
    expect(likelyAddKind('barón rojo')).toBe('artist');
  });

  it('a city, a date or «concierto» makes it a concert', () => {
    expect(likelyAddKind('rosalía madrid')).toBe('event');
    expect(likelyAddKind('Morat en Córdoba')).toBe('event');
    expect(likelyAddKind('gira vetusta morla')).toBe('event');
    expect(likelyAddKind('izal 2027')).toBe('event');
    expect(likelyAddKind('carolina en vivo')).toBe('artist');
  });
});

describe('addOptionsFor', () => {
  it('one option in a kind’s tab, none for people', () => {
    expect(addOptionsFor('events', 'sala sol')).toEqual(['event']);
    expect(addOptionsFor('venues', 'rosalía madrid')).toEqual(['venue']);
    expect(addOptionsFor('artists', 'sala sol')).toEqual(['artist']);
    expect(addOptionsFor('people', 'ana')).toEqual([]);
  });

  it('«Todo»: the three, the most likely first', () => {
    expect(addOptionsFor('all', 'rosalía madrid')).toEqual(['event', 'artist', 'venue']);
    expect(addOptionsFor('all', 'sala sol')).toEqual(['venue', 'event', 'artist']);
    expect(addOptionsFor('all', 'los punsetes')).toEqual(['artist', 'event', 'venue']);
  });
});

describe('shownQuery', () => {
  it('keeps what was typed on one line', () => {
    expect(shownQuery('  Sala \n Él  Sol ')).toBe('Sala Él Sol');
    expect(shownQuery('x'.repeat(200))).toHaveLength(80);
  });
});
