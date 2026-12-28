import type { RawScrapedEvent, ScrapeSource, VenueParser } from '../../types/scrape.js';
import { isCancelled, isNotConcert, madridIso } from './localScene.js';
import { billArtistNames, htmlToText, pause, withTitleArtists } from './shared.js';

// Siroco (Madrid) moved its agenda to its own "siroco-agenda" plugin in
// November 2026: /agenda/ prints twelve `article.sa-card` per page, with the
// poster, the title linking to /eventos/<slug>/, a `<time datetime>` with the
// local date and time (the year is always there) and "Sala | Tipo" (Concierto,
// Clubbing, Fast Expo…). `?tipo=conciertos` filters on the server and
// `&pagina=N` pages through it. Cards without a poster show a stock picture
// from the plugin, which is not the official poster.

type SourceLike = Pick<ScrapeSource, 'base_url' | 'name' | 'city'>;

export type SirocoCard = {
  url: string;
  title: string;
  datetime: string;
  room?: string;
  type?: string;
  imageUrl?: string;
  ticketUrl?: string;
  status?: string;
};

const MAX_PAGES = 6;
const PAGE_DELAY_MS = 1_000;
const FALLBACK_IMAGE_RE = /\/plugins\/siroco-agenda\/assets\/fallback\//;
// "Inverfest presenta: Kariátides", "Beta Session: LUNA": the cycle in front
// of a single act names no performer.
const SERIES_PREFIX_RE = /^(?:[^:+]{2,40}\s+present[ae]|beta session)\s*:\s*/i;

const text = (value: string | undefined) => htmlToText(value).replace(/\s+/g, ' ').trim();

export const sirocoConcertsUrl = (baseUrl: string): string => {
  const url = new URL(baseUrl);
  url.searchParams.set('tipo', 'conciertos');
  return url.toString();
};

export const parseSirocoListing = (html: string): { cards: SirocoCard[]; next?: string } => {
  const chunks = html.split(/(?=<article\b[^>]*class="sa-card\b)/).slice(1);
  const cards = chunks.flatMap((chunk): SirocoCard[] => {
    const end = chunk.indexOf('</article>');
    const article = end >= 0 ? chunk.slice(0, end) : chunk;
    const titleMatch = article.match(/class="sa-card__title"[^>]*>\s*<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    const datetime = article.match(/<time\s[^>]*datetime="(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/)?.[1];
    const title = text(titleMatch?.[2]);
    if (!titleMatch || !title || !datetime) return [];
    const meta = article.match(/class="sa-card__meta"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '';
    const [room, type] = meta.split(/<span[^>]*class="sa-sep"[^>]*>[\s\S]*?<\/span>/).map((part) => text(part));
    const image = article.match(/<img\b[^>]*\bsrc="([^"]+)"/)?.[1];
    return [{
      url: titleMatch[1],
      title,
      datetime,
      room: room || undefined,
      type: type || undefined,
      imageUrl: image && !FALLBACK_IMAGE_RE.test(image) ? image : undefined,
      ticketUrl: article.match(/<a\s[^>]*class="sa-btn sa-btn--primary"[^>]*href="(https?:\/\/[^"]+)"/)?.[1],
      status: article.match(/class="sa-card\s+sa-is-([\w-]+)/)?.[1],
    }];
  });
  const next = html
    .match(/<nav class="sa-pager"[\s\S]*?<\/nav>/)?.[0]
    .match(/<a\s[^>]*href="([^"]+)"[^>]*>\s*Siguientes/)?.[1];
  return { cards, next: next?.replace(/&amp;/g, '&') };
};

export const sirocoArtistNames = (title: string): string[] => billArtistNames(title.replace(SERIES_PREFIX_RE, ''));

export const sirocoEvent = (card: SirocoCard, source: SourceLike): RawScrapedEvent | null => {
  if (card.type && !/^conciertos?$/i.test(card.type)) return null;
  if (isCancelled(card.status) || isCancelled(card.title) || isNotConcert(card.title)) return null;
  const [, year, month, day, hour, minute] = card.datetime.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/) ?? [];
  const startsAt = year ? madridIso(Number(year), Number(month), Number(day), Number(hour), Number(minute)) : null;
  if (!startsAt) return null;
  return {
    sourceUrl: source.base_url,
    sourceEventUrl: card.url,
    sourceEventId: card.url,
    title: card.title,
    dateText: `${day}/${month}/${year} ${hour}:${minute}`,
    startsAt,
    venueName: source.name,
    city: source.city || undefined,
    artistNames: sirocoArtistNames(card.title),
    imageUrl: card.imageUrl,
    rawPayload: {
      title: card.title,
      datetime: card.datetime,
      room: card.room ?? null,
      type: card.type ?? null,
      status: card.status ?? null,
      imageUrl: card.imageUrl ?? null,
      ticketUrl: card.ticketUrl ?? null,
    },
  };
};

export const sirocoAgendaParser: VenueParser = {
  key: 'siroco-agenda',
  canHandle: (_url, html) => html.includes('sa-card') && html.includes('data-sa-agenda'),
  parseListPage: async (page, source) => {
    const cards: SirocoCard[] = [];
    let nextUrl: string | undefined = sirocoConcertsUrl(source.base_url);
    for (let index = 0; nextUrl && index < MAX_PAGES; index += 1) {
      if (index > 0) await pause(PAGE_DELAY_MS);
      const response = await page.context().request.get(nextUrl, { timeout: 30_000 }).catch(() => null);
      if (!response?.ok()) break;
      const listing = parseSirocoListing(await response.text());
      cards.push(...listing.cards);
      nextUrl = listing.next;
    }
    const seen = new Set<string>();
    const events = cards.flatMap((card) => {
      if (seen.has(card.url)) return [];
      seen.add(card.url);
      const event = sirocoEvent(card, source);
      return event ? [event] : [];
    });
    return withTitleArtists(events);
  },
};
