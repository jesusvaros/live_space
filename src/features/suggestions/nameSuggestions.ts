import { supabase } from '../../lib/supabase';
import { track } from '../analytics/analytics';

// «Sugerir la sala "x"» / «Sugerir el artista "x"» from a search without
// results: only a name (and a city, if they know it) goes to
// public.name_suggestions (migration 20261231170500). The database cleans it
// again, rate-limits (10 a day per person) and Admin → «Sugeridos» lists it.

export type NameKind = 'venue' | 'artist';

export type NameSuggestResult = 'sent' | 'already_sent' | 'rate_limited' | 'invalid_name' | 'unavailable' | 'signed_out' | 'error';

export const MAX_NAME_LENGTH = 120;
export const MAX_CITY_LENGTH = 80;

/** One line, single spaces, no control characters. */
export const cleanSuggestedText = (raw: string, max: number): string =>
  raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** A name needs two letters or digits: «??» is not one. */
export const isSuggestableName = (raw: string): boolean =>
  (cleanSuggestedText(raw, MAX_NAME_LENGTH).match(/[\p{L}\p{N}]/gu) ?? []).length >= 2;

type PostgrestLikeError = { code?: string; message?: string } | null;

export const nameErrorToResult = (error: PostgrestLikeError): NameSuggestResult => {
  if (!error) return 'sent';
  if (error.code === '23505') return 'already_sent';
  if (/rate_limited/i.test(error.message ?? '')) return 'rate_limited';
  if (/invalid_name/i.test(error.message ?? '') || error.code === '22023' || error.code === '23514') return 'invalid_name';
  if (error.code === 'PGRST205' || error.code === '42P01') return 'unavailable';
  if (error.code === '42501') return 'signed_out';
  return 'error';
};

export const sendNameSuggestion = async (kind: NameKind, rawName: string, rawCity: string): Promise<NameSuggestResult> => {
  if (!isSuggestableName(rawName)) return 'invalid_name';
  const name = cleanSuggestedText(rawName, MAX_NAME_LENGTH);
  const city = cleanSuggestedText(rawCity, MAX_CITY_LENGTH) || null;
  const { error } = await supabase.from('name_suggestions').insert({ kind, name, city });
  const result = nameErrorToResult(error);
  if (result === 'sent' || result === 'already_sent') {
    track('name_suggestion_sent', { kind, duplicate: result === 'already_sent', with_city: Boolean(city) });
  }
  return result;
};

// What was typed before going to sign in with Google/Apple (a full redirect
// on the web, a deep link on the app), so it is still there on the way back.
const DRAFT_KEY = 'live_space.suggest_name_draft';
const DRAFT_TTL_MS = 30 * 60 * 1000;

export type NameDraft = { kind: NameKind; name: string; city: string };

export const saveNameDraft = (draft: NameDraft) => {
  try {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, at: Date.now() }));
  } catch {
    // No storage: they type it again.
  }
};

export const takeNameDraft = (): NameDraft | null => {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    window.localStorage.removeItem(DRAFT_KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<NameDraft> & { at?: number }) : null;
    if (!saved || (saved.kind !== 'venue' && saved.kind !== 'artist') || typeof saved.name !== 'string') return null;
    if (typeof saved.at !== 'number' || Date.now() - saved.at > DRAFT_TTL_MS) return null;
    return { kind: saved.kind, name: saved.name, city: typeof saved.city === 'string' ? saved.city : '' };
  } catch {
    return null;
  }
};

export const hasNameDraft = () => {
  try {
    return Boolean(window.localStorage.getItem(DRAFT_KEY));
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------------------
// Admin → «Sugeridos»
// ---------------------------------------------------------------------------

export type NameSuggestionRow = {
  kind: NameKind;
  nameKey: string;
  name: string;
  cities: string[];
  people: number;
  firstSentAt: string;
};

export const listNameSuggestions = async (): Promise<NameSuggestionRow[]> => {
  const { data, error } = await supabase.rpc('admin_name_suggestions');
  if (error) throw error;
  return ((data || []) as Array<Record<string, any>>).map(row => ({
    kind: row.kind,
    nameKey: row.name_key,
    name: row.name,
    cities: row.cities || [],
    people: row.people ?? 1,
    firstSentAt: row.first_sent_at,
  }));
};

export const resolveNameSuggestion = async (
  row: Pick<NameSuggestionRow, 'kind' | 'nameKey'>,
  action: 'created' | 'dismissed',
  result: { venuePlaceId?: string; artistId?: string } = {},
) => {
  const { error } = await supabase.rpc('admin_resolve_name_suggestion', {
    p_kind: row.kind,
    p_name_key: row.nameKey,
    p_action: action,
    p_venue_place_id: result.venuePlaceId ?? null,
    p_artist_id: result.artistId ?? null,
  });
  if (error) throw error;
};
