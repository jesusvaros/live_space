import type { RawScrapedEvent, ScrapeSource, VenueParser } from '../../types/scrape.js';
import { billArtists, isCancelled, isNotConcert, isUpcoming, madridIso } from './localScene.js';
import { htmlToText } from './shared.js';

// Sala X (Sevilla) runs its own WordPress theme. The source points at the
// agenda filtered to «Conciertos» (/agenda/?category=conciertos-es): six
// cards a page with the event page, the poster, the title, "01.12.2026" and
// "21:00 – 24.40€", and numbered pages /agenda/page/N/?category=… after it.
// Club nights and theatre are other categories and never show up here; the
// card label is checked anyway.

type SourceLike = Pick<ScrapeSource, 'base_url' | 'name' | 'city'>;

const MAX_LIST_PAGES = 8;
const PAGE_DELAY_MS = 1_100;

const pad = (value: number) => String(value).padStart(2, '0');

const cleanText = (html: string | undefined): string => htmlToText(html ?? '').replace(/\s+/g, ' ').trim();

// "Ciervoss X Aniversario Viernes" (tenth anniversary, two nights) and
// "Delgao - Insólito" (the tour): only the band is the performer.
export const salaXBill = (title: string): string =>
  title
    .replace(/\s+(?:[IVXL]+\s+)?aniversario\b.*$/i, '')
    .replace(/\s+[-–—]\s+.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

export const salaXPageUrl = (baseUrl: string, pageNumber: number): string => {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/page\/\d+\/?$/, '').replace(/\/?$/, '/')}page/${pageNumber}/`;
  return url.toString();
};

export const parseSalaXHtml = (html: string, source: SourceLike, now = new Date()): RawScrapedEvent[] => {
  const events: RawScrapedEvent[] = [];
  const seen = new Set<string>();

  for (const [, url, card] of html.matchAll(
    /<a href="([^"]+\/evento\/[^"]+)" class="diary-item-box-all[^"]*">([\s\S]*?)<\/a>/g,
  )) {
    if (seen.has(url)) continue;
    const title = cleanText(card.match(/class="[^"]*title-agenda[^"]*">([\s\S]*?)<\/h2>/)?.[1]);
    const dateMatch = card.match(/class="[^"]*text-Conciertos[^"]*">\s*(\d{2})\.(\d{2})\.(\d{4})\s*<\/h2>/);
    const label = cleanText(card.match(/<h4 class="text-10">([\s\S]*?)<\/h4>/)?.[1]);
    const footer = cleanText(card.match(/<h3 class="text-02">([\s\S]*?)<\/h3>/)?.[1]);
    const imageUrl = card.match(/<img src="([^"]+)"/)?.[1];
    if (!title || !dateMatch || !/^conciertos?$/i.test(label)) continue;
    if (isCancelled(title) || isNotConcert(title)) continue;

    const [day, month, year] = [Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3])];
    const clock = footer.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    const hour = clock ? Number(clock[1]) : undefined;
    const minute = clock ? Number(clock[2]) : undefined;
    const startsAt = madridIso(year, month, day, hour, minute);
    if (!startsAt || !isUpcoming(startsAt, now)) continue;
    seen.add(url);

    const time = clock ? ` ${pad(hour as number)}:${pad(minute as number)}` : '';
    const price = footer.match(/(\d+(?:[.,]\d{1,2})?)\s*€/)?.[1];
    events.push({
      sourceUrl: source.base_url,
      sourceEventUrl: url,
      sourceEventId: url,
      title,
      dateText: `${pad(day)}/${pad(month)}/${year}${time}`,
      startsAt: clock ? startsAt : undefined,
      venueName: source.name,
      city: source.city || undefined,
      artistNames: billArtists(salaXBill(title)),
      imageUrl,
      rawPayload: {
        url,
        title,
        date: `${year}-${pad(month)}-${pad(day)}`,
        time: time.trim() || null,
        cost: price ? `${price.replace(',', '.')} €` : null,
        category: label,
        image: imageUrl ?? null,
      },
    });
  }

  return events;
};

export const salaXAgendaParser: VenueParser = {
  key: 'sala-x-agenda',
  canHandle: (url, html) => /lasalax\.com/i.test(url) && html.includes('diary-item-box-all'),
  parseListPage: async (page, source) => {
    const events = parseSalaXHtml(await page.content(), source);
    for (let pageNumber = 2; pageNumber <= MAX_LIST_PAGES; pageNumber += 1) {
      await page.waitForTimeout(PAGE_DELAY_MS);
      const response = await page.context().request.get(salaXPageUrl(source.base_url, pageNumber), { timeout: 30_000 }).catch(() => null);
      if (!response?.ok()) break;
      const html = await response.text();
      // Past the last page the theme answers 200 with an empty grid.
      if (!html.includes('diary-item-box-all')) break;
      events.push(...parseSalaXHtml(html, source));
    }
    const seen = new Set<string>();
    return events.filter((event) => !seen.has(event.sourceEventId as string) && Boolean(seen.add(event.sourceEventId as string)));
  },
};
