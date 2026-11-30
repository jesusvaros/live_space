import type { RawScrapedEvent, ScrapeSource, VenueParser } from '../../types/scrape.js';
import { billArtists, isCancelled, isNotConcert, isUpcoming, madridIso, monthNumber } from './localScene.js';
import { htmlToText } from './shared.js';

// UltimaEntrada (ultimaentrada.com) is the ticket seller of Sala X and Sala
// La2 in Sevilla. La2's own site only shows one featured night, so its source
// is the seller's venue page (/recinto/<venue>/): one card per night with
// title, banner and "sábado, 05 diciembre desde las 21:00", but no year.
// The event page adds the year ("sábado, 05 diciembre 2026") and who
// organises it. The venue's own nights (club sessions, drag shows, the
// Christmas party) are organised by the venue itself and are left out;
// concerts come from a promoter. Titles say "<artist> en Sala La2 Sevilla".

type SourceLike = Pick<ScrapeSource, 'base_url' | 'name' | 'city'>;

const DETAIL_DELAY_MS = 1_100;
const LATE_NIGHT_HOUR = 23;

const NOT_A_CONCERT_RE =
  /\b(?:club|fiesta|party|after\s*party|afterparty|untucked|drag|dj|sesi[oó]n|fin de a[ñn]o|nochevieja|welcome 20\d\d)\b/i;

const ACCENTS: Record<string, string> = { acute: '́', grave: '̀', tilde: '̃', uml: '̈', circ: '̂' };

// The seller writes "Mu&ntilde;oz", "s&aacute;bado".
const decode = (html: string | undefined): string =>
  htmlToText((html ?? '').replace(/&([a-zA-Z])(acute|grave|tilde|uml|circ);/g, (_m, letter: string, accent: string) =>
    `${letter}${ACCENTS[accent]}`.normalize('NFC'),
  ))
    .replace(/&iexcl;/g, '¡')
    .replace(/&iquest;/g, '¿')
    .replace(/\s+/g, ' ')
    .trim();

const squash = (value: string) => value.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

const pad = (value: number) => String(value).padStart(2, '0');

export type UltimaEntradaCard = { url: string; title: string; imageUrl?: string; dateLabel: string; hour?: number };

export type UltimaEntradaDetail = {
  year: number;
  month: number;
  day: number;
  hour?: number;
  minute?: number;
  organizer?: string;
};

// "Laura Muñoz en Sala La2 Sevilla", "EL UNTUCKED GRAN FINAL En Sala La2
// Sevilla", "Novena en Sala La2" → the performer.
export const ultimaEntradaBill = (title: string, venueName: string): string => {
  const venue = venueName.replace(/^sala\s+/i, '').replace(/\s+/g, '').split('').join('\\s*');
  return title
    .replace(new RegExp(`\\s+(?:en\\s+)?(?:la\\s+)?(?:sala\\s+)?${venue}\\b.*$`, 'i'), '')
    .replace(/\s+en\s+sevilla\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
};

export const isUltimaEntradaConcertTitle = (title: string, hour?: number): boolean =>
  !isCancelled(title) && !isNotConcert(title) && !NOT_A_CONCERT_RE.test(title) && (hour === undefined || hour < LATE_NIGHT_HOUR);

export const parseUltimaEntradaList = (html: string): UltimaEntradaCard[] => {
  const cards: UltimaEntradaCard[] = [];
  const seen = new Set<string>();
  for (const [, url, rawTitle, imageUrl, rawDate] of html.matchAll(
    /<div class="event-photo">\s*<a href="([^"]+)">\s*<div class="event-title">([\s\S]*?)<\/div>\s*<img src="([^"]*)">[\s\S]*?<div class="event-date">([\s\S]*?)<\/div>/g,
  )) {
    if (seen.has(url)) continue;
    seen.add(url);
    const dateLabel = decode(rawDate);
    const clock = dateLabel.match(/desde las (\d{1,2}):(\d{2})/i);
    cards.push({ url, title: decode(rawTitle), imageUrl: imageUrl || undefined, dateLabel, hour: clock ? Number(clock[1]) : undefined });
  }
  return cards;
};

export const parseUltimaEntradaDetail = (html: string): UltimaEntradaDetail | null => {
  // The address and the date are both "event-span-data" blocks.
  const text =
    Array.from(html.matchAll(/<span class="event-span-data">([\s\S]*?)<\/span>\s*<\/div>/g), (match) => decode(match[1])).find(
      (block) => /\d{1,2}\s+[a-záéíóúñ]+\s+20\d{2}/i.test(block),
    ) ?? '';
  const date = text.match(/(\d{1,2})\s+([a-záéíóúñ]+)\s+(20\d{2})/i);
  const month = date ? monthNumber(date[2]) : undefined;
  if (!date || !month) return null;
  const clock = text.match(/desde las (\d{1,2}):(\d{2})/i);
  // The organiser's name only survives inside an HTML comment next to its logo.
  const organizer = decode(html.match(/<div class="promotor">[\s\S]*?<h4>([\s\S]*?)<\/h4>/)?.[1]) || undefined;
  return {
    year: Number(date[3]),
    month,
    day: Number(date[1]),
    hour: clock ? Number(clock[1]) : undefined,
    minute: clock ? Number(clock[2]) : undefined,
    organizer,
  };
};

export const ultimaEntradaEvent = (
  card: UltimaEntradaCard,
  detail: UltimaEntradaDetail,
  source: SourceLike,
  now = new Date(),
): RawScrapedEvent | null => {
  // The venue's own nights (club, drag, parties) are organised by the venue.
  if (detail.organizer && squash(detail.organizer).includes(squash(source.name))) return null;
  if (!isUltimaEntradaConcertTitle(card.title, detail.hour)) return null;
  const startsAt = madridIso(detail.year, detail.month, detail.day, detail.hour, detail.minute);
  if (!startsAt || !isUpcoming(startsAt, now)) return null;
  const hasClock = detail.hour !== undefined && detail.minute !== undefined;
  const time = hasClock ? ` ${pad(detail.hour as number)}:${pad(detail.minute as number)}` : '';
  // The seller's title repeats the venue: the night is the bill.
  const bill = ultimaEntradaBill(card.title, source.name) || card.title;

  return {
    sourceUrl: source.base_url,
    sourceEventUrl: card.url,
    sourceEventId: card.url,
    title: bill,
    dateText: `${pad(detail.day)}/${pad(detail.month)}/${detail.year}${time}`,
    startsAt: hasClock ? startsAt : undefined,
    venueName: source.name,
    city: source.city || undefined,
    artistNames: billArtists(bill),
    imageUrl: card.imageUrl,
    rawPayload: {
      url: card.url,
      title: card.title,
      date: `${detail.year}-${pad(detail.month)}-${pad(detail.day)}`,
      time: time.trim() || null,
      organizer: detail.organizer ?? null,
      image: card.imageUrl ?? null,
      ticketUrl: card.url,
    },
  };
};

export const ultimaEntradaVenueParser: VenueParser = {
  key: 'ultimaentrada-venue',
  canHandle: (url, html) => /ultimaentrada\.com\/recinto\//i.test(url) && html.includes('event-box'),
  parseListPage: async (page, source) => {
    const cards = parseUltimaEntradaList(await page.content()).filter((card) =>
      isUltimaEntradaConcertTitle(card.title, card.hour),
    );
    const events: RawScrapedEvent[] = [];
    for (const card of cards) {
      await page.waitForTimeout(DETAIL_DELAY_MS);
      const response = await page.context().request.get(card.url, { timeout: 30_000 }).catch(() => null);
      if (!response?.ok()) continue;
      const detail = parseUltimaEntradaDetail(await response.text());
      const event = detail ? ultimaEntradaEvent(card, detail, source) : null;
      if (event) events.push(event);
    }
    return events;
  },
};
