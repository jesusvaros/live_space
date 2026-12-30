import type { DiscoverTabKey } from './types';

// What a search without results offers to add, and in which order. A concert
// goes in with its ticket link (SuggestConcertSheet); a venue or an artist
// with just its name (SuggestNameSheet). People are not added by others.

export type AddKind = 'event' | 'venue' | 'artist';

const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// «sala apolo», «teatro eslava», «café berlín»: the first word names a place.
const VENUE_FIRST_WORDS = new Set([
  'sala', 'teatro', 'teatre', 'auditorio', 'auditori', 'club', 'bar', 'cafe', 'pub', 'palacio', 'palau', 'arena', 'estadio',
  'pabellon', 'taberna', 'bodega', 'tablao', 'pena', 'plaza', 'recinto', 'espacio', 'centro', 'ateneo', 'casino', 'garito',
]);
// Anywhere in the text they still mean a place: «la sala del cuarto».
const VENUE_WORDS = new Set(['sala', 'teatro', 'auditorio', 'tablao']);

// «concierto de…», «gira 2027», «entradas vetusta morla».
const CONCERT_WORDS = new Set([
  'concierto', 'conciertos', 'gira', 'tour', 'festival', 'fest', 'entradas', 'entrada', 'tickets', 'directo', 'actuacion', 'bolo',
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  'hoy', 'manana', 'viernes', 'sabado', 'domingo',
]);
// An artist plus a city is a concert: «rosalía madrid». (No «león» or
// «santiago»: they are names too.)
const CITIES = new Set([
  'madrid', 'barcelona', 'valencia', 'sevilla', 'bilbao', 'malaga', 'zaragoza', 'granada', 'murcia', 'vigo', 'gijon', 'oviedo',
  'coruna', 'santander', 'pamplona', 'valladolid', 'cordoba', 'alicante', 'cadiz', 'salamanca', 'donostia', 'vitoria',
  'palma', 'tenerife', 'burgos', 'toledo', 'almeria', 'huelva', 'jaen', 'logrono', 'badajoz', 'caceres', 'girona', 'tarragona',
]);

/** What the text most likely is, for the order of the options under «Todo». */
export const likelyAddKind = (query: string): AddKind => {
  const words = fold(query).split(' ').filter(Boolean);
  if (words.length === 0) return 'artist';
  if (VENUE_FIRST_WORDS.has(words[0]) || words.some(word => VENUE_WORDS.has(word))) return 'venue';
  if (words.some(word => CONCERT_WORDS.has(word) || /^20\d\d$/.test(word))) return 'event';
  if (words.length >= 2 && words.some(word => CITIES.has(word))) return 'event';
  return 'artist';
};

const ORDER: Record<AddKind, AddKind[]> = {
  event: ['event', 'artist', 'venue'],
  venue: ['venue', 'event', 'artist'],
  artist: ['artist', 'event', 'venue'],
};

/** The options for a tab, the most likely first. «Personas» has none. */
export const addOptionsFor = (tab: DiscoverTabKey, query: string): AddKind[] => {
  if (tab === 'events') return ['event'];
  if (tab === 'venues') return ['venue'];
  if (tab === 'artists') return ['artist'];
  if (tab === 'people') return [];
  return ORDER[likelyAddKind(query)];
};

/** The text as it is shown and prefilled: one line, as typed. */
export const shownQuery = (raw: string): string => raw.replace(/\s+/g, ' ').trim().slice(0, 80);
