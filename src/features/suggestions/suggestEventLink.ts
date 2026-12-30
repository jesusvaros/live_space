import { supabase } from '../../lib/supabase';
import {
  MAX_SUGGESTION_NOTE_LENGTH,
  normalizeSuggestionUrl,
} from '../../shared/suggestions/url';
import { track } from '../analytics/analytics';

// «¿No encuentras un concierto?»: the ticket link goes to
// public.event_link_suggestions (migration 20261112000100). The database
// normalizes it again, rate-limits (10 a day per person) and the daily scrape
// imports it (docs/scraping.md, "Sugerencias de usuarios").

export type SuggestResult = 'sent' | 'already_sent' | 'rate_limited' | 'invalid_url' | 'unavailable' | 'signed_out' | 'error';

type PostgrestLikeError = { code?: string; message?: string } | null;

export const suggestErrorToResult = (error: PostgrestLikeError): SuggestResult => {
  if (!error) return 'sent';
  if (error.code === '23505') return 'already_sent';
  if (/rate_limited/i.test(error.message ?? '')) return 'rate_limited';
  if (/invalid_url/i.test(error.message ?? '') || error.code === '22023') return 'invalid_url';
  if (error.code === 'PGRST205' || error.code === '42P01') return 'unavailable';
  if (error.code === '42501') return 'signed_out';
  return 'error';
};

export const sendEventLinkSuggestion = async (rawUrl: string, rawNote: string): Promise<SuggestResult> => {
  const url = normalizeSuggestionUrl(rawUrl);
  if (!url) return 'invalid_url';
  const note = rawNote.trim().slice(0, MAX_SUGGESTION_NOTE_LENGTH) || null;
  const { error } = await supabase.from('event_link_suggestions').insert({ url, note });
  const result = suggestErrorToResult(error);
  if (result === 'sent' || result === 'already_sent') track('suggestion_sent', { duplicate: result === 'already_sent', with_note: Boolean(note) });
  return result;
};

// ---------------------------------------------------------------------------
// «Tus links»: what became of each link the person sent
// ---------------------------------------------------------------------------

// The import runs once a day, so the answer to «¿lo habéis reconocido?» comes
// later: the sheet shows it the next time it opens (owners read their rows).

export type LinkStatus = 'pending' | 'review' | 'imported' | 'duplicate' | 'failed';
export type LinkKind = 'event' | 'agenda' | 'venue' | 'artist' | 'profile';

export type MyLinkSuggestion = {
  id: string;
  url: string;
  host: string;
  status: LinkStatus;
  kind: LinkKind;
  error: string | null;
  eventId: string | null;
  venuePlaceId: string | null;
  artistId: string | null;
};

const STATUSES: readonly LinkStatus[] = ['pending', 'review', 'imported', 'duplicate', 'failed'];
const KINDS: readonly LinkKind[] = ['event', 'agenda', 'venue', 'artist', 'profile'];

/** The last links of the signed-in person, newest first. Never throws: no list is not an error. */
export const listMyLinkSuggestions = async (limit = 4): Promise<MyLinkSuggestion[]> => {
  try {
    const { data, error } = await supabase
      .from('event_link_suggestions')
      .select('id,url,url_host,status,kind,error,result_event_id,result_venue_place_id,result_artist_id,created_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) return [];
    return ((data || []) as Array<Record<string, any>>).map(row => ({
      id: String(row.id),
      url: String(row.url ?? ''),
      host: String(row.url_host ?? ''),
      status: STATUSES.includes(row.status) ? row.status : 'pending',
      kind: KINDS.includes(row.kind) ? row.kind : 'event',
      error: typeof row.error === 'string' ? row.error : null,
      eventId: row.result_event_id ?? null,
      venuePlaceId: row.result_venue_place_id ?? null,
      artistId: row.result_artist_id ?? null,
    }));
  } catch {
    return [];
  }
};

export type LinkStatusCopy = {
  /** Two or three words, with the shape that goes with them. */
  label: string;
  shape: 'clock' | 'eye' | 'check' | 'cross';
  detail: string;
  /** Where the result lives, when there is one. */
  to: string | null;
  toLabel: string | null;
};

// A concert from more than 18 months ago (importEventSuggestions, TOO_OLD_ERROR).
const TOO_OLD = /event-too-old/;

/** What a link's row means, said to the person who sent it. */
export const linkStatusCopy = (row: Pick<MyLinkSuggestion, 'status' | 'kind' | 'error' | 'eventId' | 'venuePlaceId' | 'artistId'>): LinkStatusCopy => {
  const to = row.eventId
    ? `/event/${row.eventId}`
    : row.venuePlaceId
      ? `/tabs/venue/${row.venuePlaceId}`
      : row.artistId
        ? `/tabs/artist/${row.artistId}`
        : null;
  const toLabel = row.eventId ? 'Ver el concierto' : row.venuePlaceId ? 'Ver la sala' : row.artistId ? 'Ver el artista' : null;
  if (row.status === 'imported') return { label: 'Añadido', shape: 'check', detail: 'Ya está en Live Space.', to, toLabel };
  if (row.status === 'duplicate') return { label: 'Ya estaba', shape: 'check', detail: 'Lo teníamos en Live Space.', to, toLabel };
  if (row.status === 'review') {
    const what = row.kind === 'venue' ? 'Es la web de una sala. ' : row.kind === 'artist' ? 'Es la página de un artista. ' : row.kind === 'profile' ? 'Es un perfil. ' : '';
    return { label: 'En revisión', shape: 'eye', detail: `${what}Lo revisamos a mano y te avisamos.`, to: null, toLabel: null };
  }
  if (row.status === 'failed') {
    return {
      label: 'No ha entrado',
      shape: 'cross',
      detail: TOO_OLD.test(row.error ?? '')
        ? 'Ese concierto es de hace más de un año y medio y tan atrás no llegamos.'
        : 'No hemos podido leer esa página. Prueba con el link de la página del concierto donde se venden las entradas.',
      to: null,
      toLabel: null,
    };
  }
  return { label: 'En cola', shape: 'clock', detail: 'Lo miramos en el próximo repaso, una vez al día.', to: null, toLabel: null };
};

// What was typed before going to sign in with Google/Apple (a full redirect
// on the web, a deep link on the app), so it is still there on the way back.
const DRAFT_KEY = 'live_space.suggest_link_draft';
const DRAFT_TTL_MS = 30 * 60 * 1000;

export type SuggestDraft = { url: string; note: string };

export const saveSuggestDraft = (draft: SuggestDraft) => {
  try {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, at: Date.now() }));
  } catch {
    // No storage: they paste it again.
  }
};

export const takeSuggestDraft = (): SuggestDraft | null => {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    window.localStorage.removeItem(DRAFT_KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<SuggestDraft> & { at?: number }) : null;
    if (!saved || typeof saved.url !== 'string' || typeof saved.at !== 'number' || Date.now() - saved.at > DRAFT_TTL_MS) return null;
    return { url: saved.url, note: typeof saved.note === 'string' ? saved.note : '' };
  } catch {
    return null;
  }
};

export const hasSuggestDraft = () => {
  try {
    return Boolean(window.localStorage.getItem(DRAFT_KEY));
  } catch {
    return false;
  }
};
