import type { RawScrapedEvent, ScrapeSource, VenueParser } from '../../types/scrape.js';
import { inferYear, isCancelled, isNotConcert, madridIso, monthNumber } from './localScene.js';
import { billArtistNames, htmlToText, withTitleArtists } from './shared.js';

// Sala Malandar (Sevilla) lists its "qode-event" posts in two Elementor loops
// on /programacion/: a carousel (day, month, poster) and a list (day, month,
// title). Both only show nights still to come; the list is in date order. The
// carousel is a Swiper that moves its slides around once the page runs, so
// in a browser its order means nothing: the cards are read in the order of
// the list (a carousel slide in front of the December nights once pushed the
// whole programme a year ahead). The event page has the title, "FECHA: 27 FEB
// / HORA: 21:00", the ticket link and a short description, never the year.
// Like other listings without a year (Freedonia), the year is the next
// occurrence of that day and month; because the list is in date order, a
// date that falls months before the previous card belongs to the year after
// (a programme that reaches past twelve months). Only "conciertos" cards are
// kept: "clubbing" nights are DJ sessions.
//
// A festival night («HypeMe! Fest nº7») names its bands only in that
// description, so it travels with the event and the normalizer reads the
// line-up from it (lineupFromText.ts).

type SourceLike = Pick<ScrapeSource, 'base_url' | 'name' | 'city'>;

export type MalandarCard = { url: string; day: number; month: number; title?: string; imageUrl?: string };
export type MalandarDetail = {
  title?: string;
  day?: number;
  month?: number;
  time?: string;
  imageUrl?: string;
  ticketUrl?: string;
  description?: string;
};

const DETAIL_DELAY_MS = 1_000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Out-of-order cards within a few weeks (20 FEB listed before 16 FEB) are
// not a year change; DIC → ENE is.
const YEAR_WRAP_MS = 90 * DAY_MS;

// Nights the venue files under «conciertos» that are not music.
const NOT_MUSIC_RE = /\b(?:skate\w*|mercadillo|taller|monólogos?|stand[ -]?up|comedia)\b/i;

const pad = (value: number) => String(value).padStart(2, '0');

const headings = (html: string): string[] =>
  Array.from(html.matchAll(/class="elementor-heading-title[^"]*"[^>]*>([\s\S]*?)<\/(?:p|h\d|div|span)>/g))
    .map((match) => htmlToText(match[1]).replace(/\s+/g, ' ').trim())
    .filter(Boolean);

const dayMonth = (dayText: string | undefined, monthText: string | undefined) => {
  const day = Number(dayText);
  const month = monthNumber((monthText || '').slice(0, 3));
  return Number.isInteger(day) && day >= 1 && day <= 31 && month ? { day, month } : undefined;
};

// Concert cards of both loops, merged by event page, in listing order.
export const parseMalandarListing = (html: string): MalandarCard[] => {
  const cards = new Map<string, MalandarCard>();
  const openTagOf = (chunk: string) => chunk.match(/^<div\b[^>]*>/)?.[0] ?? '';
  const isSlide = (chunk: string) => /\bswiper-slide\b/.test(openTagOf(chunk));
  const chunks = html.split(/(?=<div\b[^>]*data-elementor-type="loop-item")/).slice(1);
  // The list first, in its date order; the carousel only adds the posters.
  const ordered = [...chunks.filter((chunk) => !isSlide(chunk)), ...chunks.filter(isSlide)];
  for (const chunk of ordered) {
    const openTag = openTagOf(chunk);
    if (!/\bqode-event-type-conciertos\b/.test(openTag)) continue;
    const url = chunk.match(/href="(https?:\/\/[^"]*\/event\/[^"]+)"/)?.[1];
    const [dayText, monthText, ...rest] = headings(chunk);
    const date = dayMonth(dayText, monthText);
    if (!url || !date) continue;
    // Only the poster inside the event link: the footer logo follows the last card.
    const imageUrl = chunk.match(/<a\s[^>]*href="[^"]*\/event\/[^"]*"[^>]*>\s*<img\b[^>]*\bsrc="([^"]+)"/)?.[1];
    const current = cards.get(url);
    cards.set(url, {
      url,
      day: current?.day ?? date.day,
      month: current?.month ?? date.month,
      title: current?.title ?? rest[0],
      imageUrl: current?.imageUrl ?? imageUrl,
    });
  }
  return Array.from(cards.values());
};

export const parseMalandarDetail = (html: string): MalandarDetail => {
  const list = headings(html);
  const dateIndex = list.findIndex((text) => /^FECHA:?$/i.test(text));
  const timeIndex = list.findIndex((text) => /^HORA:?$/i.test(text));
  const date = dateIndex >= 0 ? dayMonth(list[dateIndex + 1], list[dateIndex + 2]) : undefined;
  const ticketUrl = html.match(/<a\s[^>]*qodef-qi-button[^>]*href="(https?:\/\/(?![^"]*salamalandar\.com)[^"]+)"/)?.[1];
  return {
    title: dateIndex > 0 ? list[dateIndex - 1] : undefined,
    day: date?.day,
    month: date?.month,
    time: timeIndex >= 0 ? list[timeIndex + 1]?.match(/\b(\d{1,2}:\d{2})\b/)?.[1] : undefined,
    imageUrl: html.match(/<meta\s[^>]*property="og:image"[^>]*content="([^"]+)"/)?.[1],
    ticketUrl: ticketUrl?.replace(/\?$/, ''),
    description:
      htmlToText(
        html.match(/<meta\s[^>]*(?:name="description"|property="og:description")[^>]*content="([^"]*)"/)?.[1],
      ).replace(/\s+/g, ' ') || undefined,
  };
};

// One year per card, in listing order.
export const malandarYears = (cards: Array<Pick<MalandarCard, 'day' | 'month'>>, now = new Date()): number[] => {
  let previous: number | undefined;
  return cards.map(({ day, month }) => {
    let year = inferYear(month, day, now);
    while (previous !== undefined && Date.UTC(year, month - 1, day) < previous - YEAR_WRAP_MS) year += 1;
    const time = Date.UTC(year, month - 1, day);
    previous = previous === undefined ? time : Math.max(previous, time);
    return year;
  });
};

export const malandarEvent = (
  card: MalandarCard,
  detail: MalandarDetail,
  year: number,
  source: SourceLike,
): RawScrapedEvent | null => {
  const title = detail.title || card.title;
  if (!title || isCancelled(title) || isNotConcert(title) || NOT_MUSIC_RE.test(title)) return null;
  // The listing date is the one the year was worked out for.
  const { day, month } = card;
  const clock = detail.time?.match(/^(\d{1,2}):(\d{2})$/);
  const startsAt = clock ? madridIso(year, month, day, Number(clock[1]), Number(clock[2])) : null;
  const time = clock ? ` ${pad(Number(clock[1]))}:${clock[2]}` : '';
  const imageUrl = card.imageUrl || detail.imageUrl;
  return {
    sourceUrl: source.base_url,
    sourceEventUrl: card.url,
    sourceEventId: card.url,
    title,
    description: detail.description,
    dateText: `${pad(day)}/${pad(month)}/${year}${time}`,
    startsAt: startsAt ?? undefined,
    venueName: source.name,
    city: source.city || undefined,
    artistNames: billArtistNames(title),
    imageUrl,
    rawPayload: {
      title,
      day,
      month,
      time: detail.time ?? null,
      year,
      imageUrl: imageUrl ?? null,
      ticketUrl: detail.ticketUrl ?? null,
    },
  };
};

export const malandarAgendaParser: VenueParser = {
  key: 'malandar-agenda',
  canHandle: (_url, html) => html.includes('qode-event-type-conciertos'),
  parseListPage: async (page, source) => {
    const cards = parseMalandarListing(await page.content());
    const years = malandarYears(cards);
    const events: RawScrapedEvent[] = [];
    for (const [index, card] of cards.entries()) {
      await page.waitForTimeout(DETAIL_DELAY_MS);
      const response = await page.context().request.get(card.url, { timeout: 30_000 }).catch(() => null);
      if (!response?.ok()) continue;
      const event = malandarEvent(card, parseMalandarDetail(await response.text()), years[index], source);
      if (event) events.push(event);
    }
    return withTitleArtists(events);
  },
};
