import '../config/loadEnv.js';

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { createClient } from '@supabase/supabase-js';

import { FESTIVALS, festivalPath } from '../landing/festivals.js';
import {
  eventJsonLd,
  eventStartDate,
  eventWhenText,
  itemListJsonLd,
  placeJsonLd,
  type SeoArtist,
  type SeoEvent,
  type SeoVenue,
} from '../seo/jsonLd.js';
import { PUBLIC_CITIES, publicPath } from '../seo/slug.js';
import { buildVercelConfig, redirectStub } from '../seo/staticHosting.js';
import { WEB_ANALYTICS_TAGS, withWebAnalytics } from '../seo/webAnalytics.js';
import { fillLegalPlaceholders, legalBlocksToHtml, parseLegalMarkdown } from '../shared/legal/markdown.js';
import { SHARE_PATH, buildAssetLinks, parseCertFingerprints } from '../shared/shareLinks.js';
import { resolvePublicSiteUrl } from '../shared/siteUrl.js';
import { fetchAllPages } from '../utils/fetchAllPages.js';

// Prerenders the public website into dist-site/ after `npm run site:build`.
// The site has no app: concert, venue, artist and city pages are plain static
// HTML (title, description, canonical, Open Graph, JSON-LD) that push the
// visitor to install the app; festival pages reuse the landing bundle.
// Uses only the anon key; RLS limits it to published rows.

const DIST = path.resolve(process.env.PUBLIC_SITE_DIST || 'dist-site');
const SITE_URL = resolvePublicSiteUrl(process.env.PUBLIC_SITE_URL);
const TIME_ZONE = 'Europe/Madrid';
// Where old app routes land: a noindex page that sends the visitor to "/".
const MOVED_PAGE = '/movido/';

const readEnv = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const supabase = createClient(readEnv('VITE_SUPABASE_URL'), readEnv('VITE_SUPABASE_ANON_KEY'), {
  auth: { persistSession: false },
});

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// JSON-LD lives inside <script>: "</" must not close it early.
const jsonForScript = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

const madridDay = (value: string | Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(value),
  );

const formatDay = (day: string) =>
  new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(
    new Date(`${day}T12:00:00Z`),
  );

const venueLine = (venue: SeoVenue) =>
  [venue.address, venue.postal_code, venue.city].filter(Boolean).join(', ');

type Page = {
  path: string;
  /** Absolute https image for link previews (a concert's own poster). */
  image?: string | null;
  /** Kept out of search engines and of the sitemap. */
  noindex?: boolean;
  // 'landing' pages mount the landing bundle; the rest are static HTML.
  kind?: 'static' | 'landing';
  title: string;
  description: string;
  body: string;
  jsonLd: unknown[];
};

// Vite emits the site entry as site.html; the host serves index.html at "/".
if (existsSync(path.join(DIST, 'site.html'))) renameSync(path.join(DIST, 'site.html'), path.join(DIST, 'index.html'));
// Every page built from the landing (the landing itself, /upload, /vuelta, /unirse,
// festival landings) carries Vercel Web Analytics.
const landingTemplate = withWebAnalytics(readFileSync(path.join(DIST, 'index.html'), 'utf8'));
writeFileSync(path.join(DIST, 'index.html'), landingTemplate);

// CC0 photos from site-public/landing, picked per page so fichas are not bare text.
const FICHA_PHOTOS = [
  'multitud-escenario', 'concierto-en-casa', 'saxo-jazz', 'bateria-luces', 'humo-manos', 'cantante',
  'guitarrista-rojo-azul', 'primera-fila-bn', 'manos-luz-azul', 'banda-joven', 'banda-focos-azules', 'guitarrista-barba',
];
const fichaPhoto = (pagePath: string) => {
  let hash = 0;
  for (const char of pagePath) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `/landing/${FICHA_PHOTOS[hash % FICHA_PHOTOS.length]}.jpg`;
};

const headTags = (page: Page) => {
  const canonical = `${SITE_URL}${page.path}`;
  return [
    ...(page.noindex ? [] : [`<link rel="canonical" href="${escapeHtml(canonical)}" />`]),
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Live Space" />`,
    `<meta property="og:locale" content="es_ES" />`,
    `<meta property="og:title" content="${escapeHtml(page.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(page.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    ...(page.image ? [`<meta property="og:image" content="${escapeHtml(page.image)}" />`] : []),
    `<meta name="twitter:card" content="${page.image ? 'summary_large_image' : 'summary'}" />`,
    ...(page.noindex ? [`<meta name="robots" content="noindex" />`] : []),
    ...page.jsonLd.map((item) => `<script type="application/ld+json">${jsonForScript(item)}</script>`),
  ].join('\n    ');
};

const writePage = (pagePath: string, html: string) => {
  const directory = path.join(DIST, pagePath);
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'index.html'), html);
};

const renderLandingPage = (page: Page) =>
  landingTemplate
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(page.title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${escapeHtml(page.description)}" />`)
    .replace('</head>', `    ${headTags(page)}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${page.body}</div>`);

const BRAND_MARK =
  '<svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="12" fill="none" stroke="#ff5b2e" stroke-width="2.5"/><circle cx="14" cy="14" r="4.5" fill="#ff5b2e"/></svg>';

const staticShell = (title: string, description: string, head: string, inner: string, photo?: string) => `<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#0d0e12" />
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="stylesheet" href="/landing/fichas.css" />
    ${head}
    ${WEB_ANALYTICS_TAGS}
  </head>
  <body>
    <header class="bar">
      <a class="brand" href="/">${BRAND_MARK}<span>Live Space</span></a>
      <a class="btn" href="/#descargar">Descárgate la app</a>
    </header>
    ${photo ? `<div class="photo"><img src="${photo}" alt="" /></div>` : ''}
    ${inner}
    <aside class="cta">
      <h2>¿Vas a ir? Grábalo y súbelo.</h2>
      <p>Con la app de Live Space tus fotos y vídeos del concierto quedan ordenados por canción.</p>
      <a class="btn" href="/#descargar">Descárgate la app</a>
    </aside>
    <footer class="foot">
      <span>Live Space · los conciertos, contados por el público.</span>
      <nav>${Object.entries(PUBLIC_CITIES).map(([slug, name]) => `<a href="/${slug}/conciertos/">Conciertos en ${name}</a>`).join('')}${LEGAL_PAGES.filter((legal) => legal.footer).map((legal) => `<a href="/${legal.slug}/">${legal.footer}</a>`).join('')}</nav>
    </footer>
  </body>
</html>
`;

// Legal pages: SPA routes of the site bundle, prerendered with their text so
// they read without JavaScript (Google Play links the deletion page).
const LEGAL_PAGES = [
  { slug: 'privacidad', footer: 'Privacidad', title: 'Política de privacidad', description: 'Qué datos usa Live Space, para qué, con quién los comparte y cómo ejercer tus derechos.' },
  { slug: 'condiciones', footer: 'Condiciones', title: 'Condiciones de uso', description: 'Las condiciones para usar Live Space y publicar tus fotos y vídeos de conciertos.' },
  { slug: 'borrar-cuenta', footer: 'Borrar cuenta', title: 'Borrar tu cuenta', description: 'Cómo borrar tu cuenta de Live Space desde la app o por email, qué se borra y qué se conserva.' },
  { slug: 'licencia-momentos', footer: '', title: 'Licencia de los momentos', description: 'Qué permites al artista y a la sala cuando dejas marcada la reutilización de un momento.' },
];

const legalPage = (legal: (typeof LEGAL_PAGES)[number]): Page => {
  const markdown = fillLegalPlaceholders(readFileSync(path.resolve('docs/legal', `${legal.slug}.md`), 'utf8'), {
    contactEmail: process.env.VITE_CONTACT_EMAIL?.trim() || '',
    owner: process.env.VITE_LEGAL_OWNER?.trim() || '',
  });
  return {
    path: `/${legal.slug}/`,
    kind: 'landing',
    title: `${legal.title} · Live Space`,
    description: legal.description,
    body: `<main class="legal">${legalBlocksToHtml(parseLegalMarkdown(markdown))}</main>`,
    jsonLd: [],
  };
};

const renderPage = (page: Page) =>
  writePage(
    page.path,
    page.kind === 'landing'
      ? renderLandingPage(page)
      : staticShell(page.title, page.description, headTags(page), page.body, fichaPhoto(page.path)),
  );

// How long a concert that has already played keeps its own /c/<id> preview.
const RECENT_DAYS = 7;

const fetchCatalogue = async () => {
  // Every query is paged (fetchAllPages): one request stops at 1000 rows.
  // The agenda starts 6 hours back; concerts of the last RECENT_DAYS days are
  // read too, only to keep the link preview of their /c/<id> page.
  const upcomingSince = Date.now() - 6 * 60 * 60 * 1000;
  const since = new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const eventRows = await fetchAllPages((from, to) =>
    supabase
      .from('events')
      .select(
        'id,name,description,starts_at,time_tbc,ends_at,ticket_url,price_tiers,is_free,status,image_url,poster_url,venue_place_id,event_artists(artist_id,is_headliner)',
      )
      .eq('status', 'published')
      .gte('starts_at', since)
      .order('starts_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to),
  );

  const venueRows = await fetchAllPages((from, to) =>
    supabase
      .from('venue_places')
      .select('id,name,city,address,postal_code,latitude,longitude,website_url,status')
      .order('id', { ascending: true })
      .range(from, to),
  );

  const artistRows = await fetchAllPages((from, to) =>
    supabase
      .from('artists')
      .select('id,name,genres')
      .eq('status', 'published')
      .order('id', { ascending: true })
      .range(from, to),
  );

  const venues = new Map(venueRows.map((venue) => [venue.id as string, venue as SeoVenue & { status: string }]));
  const artists = new Map(artistRows.map((artist) => [artist.id as string, artist as SeoArtist]));
  const events: SeoEvent[] = [];
  // Already played, within RECENT_DAYS: no ficha and no listing, only /c/<id>.
  const recentEvents: SeoEvent[] = [];
  // A row that moves between two pages while we read comes back twice.
  const seen = new Set<string>();
  // The concert's own poster, for link previews: the original the venue or
  // the band published (JPEG or PNG, which every chat app previews), else
  // our mirrored copy. Never a fan photo.
  const posters = new Map<string, string>();
  for (const row of eventRows) {
    if (seen.has(row.id as string)) continue;
    seen.add(row.id as string);
    const poster = [row.image_url, row.poster_url].find(
      (url): url is string => typeof url === 'string' && /^https:\/\//i.test(url.trim()),
    );
    if (poster) posters.set(row.id as string, poster.trim());
    const venue = venues.get(row.venue_place_id);
    if (!venue) continue;
    const links = (row.event_artists || []) as Array<{ artist_id: string; is_headliner: boolean }>;
    (Date.parse(String(row.starts_at)) >= upcomingSince ? events : recentEvents).push({
      ...(row as Omit<SeoEvent, 'venue' | 'artists'>),
      price_tiers: Array.isArray(row.price_tiers) ? row.price_tiers : [],
      venue,
      artists: links
        .sort((a, b) => Number(b.is_headliner) - Number(a.is_headliner))
        .map((link) => artists.get(link.artist_id))
        .filter((artist): artist is SeoArtist => Boolean(artist)),
    });
  }
  return { events, recentEvents, venues, artists, posters };
};

const run = async () => {
  const { events, recentEvents, venues, posters } = await fetchCatalogue();
  const publishedVenues = [...venues.values()].filter((venue) => venue.status === 'published');
  const publishedVenueIds = new Set(publishedVenues.map((venue) => venue.id));

  // Directory-style paths with a trailing slash, as the host serves them
  // (trailingSlash in vercel.json), so internal links never pay a redirect hop.
  const eventPath = (event: SeoEvent) =>
    `${publicPath.event(`${event.name} ${event.venue.name} ${madridDay(event.starts_at)}`, event.id)}/`;
  const venuePath = (venue: SeoVenue) =>
    publishedVenueIds.has(venue.id) ? `${publicPath.venue(venue.name, venue.id)}/` : undefined;
  const artistsWithEvents = new Map<string, SeoArtist>();
  for (const event of events) for (const artist of event.artists) artistsWithEvents.set(artist.id, artist);
  const artistPath = (artist: SeoArtist) =>
    artistsWithEvents.has(artist.id) ? `${publicPath.artist(artist.name, artist.id)}/` : undefined;

  const eventItem = (event: SeoEvent) => {
    const venueHref = venuePath(event.venue);
    const venue = venueHref
      ? `<a href="${venueHref}">${escapeHtml(event.venue.name)}</a>`
      : escapeHtml(event.venue.name);
    return `<li><a href="${eventPath(event)}">${escapeHtml(event.name)}</a> · ${venue} · <time datetime="${eventStartDate(event)}">${escapeHtml(eventWhenText(event))}</time></li>`;
  };
  const eventList = (items: SeoEvent[], empty: string) =>
    items.length > 0 ? `<ul>${items.map(eventItem).join('')}</ul>` : `<p>${escapeHtml(empty)}</p>`;

  const pages: Page[] = [];
  // Legacy UUID URLs (old web app) → their static page.
  const redirects: Array<{ from: string; to: string }> = [];

  // /c/<id>: where a concert shared from the app lands (src/landing/pages/
  // ShareLanding.tsx). Prerendered only for its link preview: poster, who
  // plays, where and when. The page itself is the site bundle. A concert
  // that has already played has no ficha to link to.
  const sharePage = (event: SeoEvent, fichaPath?: string): Page => {
    const when = eventWhenText(event);
    return {
      path: `${SHARE_PATH}/${event.id}/`,
      kind: 'landing',
      noindex: true,
      image: posters.get(event.id),
      title: `${event.name} en ${event.venue.name}`,
      description: `${when} · ${event.venue.name}, ${event.venue.city}. Ábrelo en Live Space.`.slice(0, 300),
      body: [
        `<main>`,
        `<h1>${escapeHtml(event.name)} en ${escapeHtml(event.venue.name)}</h1>`,
        `<p><time datetime="${eventStartDate(event)}">${escapeHtml(when)}</time> · ${escapeHtml(event.venue.city)}</p>`,
        fichaPath ? `<p><a href="${fichaPath}">Ver el concierto</a></p>` : '',
        `</main>`,
      ].join(''),
      jsonLd: [],
    };
  };
  for (const event of recentEvents) pages.push(sharePage(event));

  for (const event of events) {
    const pagePath = eventPath(event);
    const venueHref = venuePath(event.venue);
    const lineup = event.artists
      .map((artist) => {
        const href = artistPath(artist);
        return href ? `<a href="${href}">${escapeHtml(artist.name)}</a>` : escapeHtml(artist.name);
      })
      .join(', ');
    const when = eventWhenText(event);
    const lowest = event.price_tiers.length > 0 ? Math.min(...event.price_tiers.map((tier) => tier.price)) : null;
    const price = event.is_free ? 'Gratis' : lowest !== null ? `Desde ${lowest} €` : null;
    pages.push(sharePage(event, pagePath));
    pages.push({
      path: pagePath,
      image: posters.get(event.id),
      title: `${event.name} en ${event.venue.name} (${event.venue.city}) · ${when} · Live Space`,
      description: `${event.name} en ${event.venue.name}, ${event.venue.city}, el ${when}.${
        event.ticket_url ? ' Enlace a la venta oficial de entradas.' : ''
      }`.slice(0, 300),
      body: [
        `<main>`,
        `<h1>${escapeHtml(event.name)} en ${escapeHtml(event.venue.name)}</h1>`,
        `<p><time datetime="${eventStartDate(event)}">${escapeHtml(when)}</time></p>`,
        `<p>${venueHref ? `<a href="${venueHref}">${escapeHtml(event.venue.name)}</a>` : escapeHtml(event.venue.name)}${
          venueLine(event.venue) ? ` · ${escapeHtml(venueLine(event.venue))}` : ''
        }</p>`,
        lineup ? `<p>Cartel: ${lineup}</p>` : '',
        price ? `<p>${escapeHtml(price)}</p>` : '',
        event.ticket_url
          ? `<p><a href="${escapeHtml(event.ticket_url)}" rel="noopener nofollow">Más información y entradas</a></p>`
          : '',
        event.description ? `<p>${escapeHtml(event.description.slice(0, 600))}</p>` : '',
        `</main>`,
      ].join(''),
      jsonLd: [
        eventJsonLd(event, {
          event: `${SITE_URL}${pagePath}`,
          venue: venueHref ? `${SITE_URL}${venueHref}` : undefined,
          artist: (artist) => {
            const href = artistPath(artist);
            return href ? `${SITE_URL}${href}` : undefined;
          },
        }),
      ],
    });
    redirects.push({ from: `/event/${event.id}/`, to: pagePath });
  }

  for (const venue of publishedVenues) {
    const pagePath = `${publicPath.venue(venue.name, venue.id)}/`;
    const upcoming = events.filter((event) => event.venue.id === venue.id);
    pages.push({
      path: pagePath,
      title: `${venue.name} (${venue.city}): conciertos y agenda · Live Space`,
      description: `Próximos conciertos en ${venue.name}, ${venue.city}${
        upcoming.length > 0 ? `: ${upcoming.length} fechas confirmadas` : ''
      }. Agenda actualizada cada día.`,
      body: [
        `<main>`,
        `<h1>${escapeHtml(venue.name)}</h1>`,
        venueLine(venue) ? `<p>${escapeHtml(venueLine(venue))}</p>` : '',
        `<h2>Próximos conciertos</h2>`,
        eventList(upcoming, 'No hay conciertos anunciados ahora mismo.'),
        `</main>`,
      ].join(''),
      jsonLd: [{ '@context': 'https://schema.org', ...placeJsonLd(venue, `${SITE_URL}${pagePath}`) }],
    });
    redirects.push({ from: `/tabs/venue/${venue.id}/`, to: pagePath }, { from: `/venue/${venue.id}/`, to: pagePath });
  }

  for (const artist of artistsWithEvents.values()) {
    const pagePath = `${publicPath.artist(artist.name, artist.id)}/`;
    const upcoming = events.filter((event) => event.artists.some((item) => item.id === artist.id));
    pages.push({
      path: pagePath,
      title: `${artist.name}: conciertos en España · Live Space`,
      description: `Próximos conciertos de ${artist.name}: ${upcoming
        .slice(0, 3)
        .map((event) => `${event.venue.name} (${event.venue.city})`)
        .join(', ')}.`.slice(0, 300),
      body: [
        `<main>`,
        `<h1>${escapeHtml(artist.name)}</h1>`,
        artist.genres?.length ? `<p>${escapeHtml(artist.genres.join(', '))}</p>` : '',
        `<h2>Próximos conciertos</h2>`,
        eventList(upcoming, 'No hay conciertos anunciados ahora mismo.'),
        `</main>`,
      ].join(''),
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'MusicGroup',
          name: artist.name,
          url: `${SITE_URL}${pagePath}`,
          ...(artist.genres?.length ? { genre: artist.genres } : {}),
        },
      ],
    });
    redirects.push({ from: `/tabs/artist/${artist.id}/`, to: pagePath }, { from: `/artist/${artist.id}/`, to: pagePath });
  }

  const today = madridDay(new Date());
  const weekEnd = madridDay(new Date(Date.now() + 6 * 24 * 60 * 60 * 1000));
  for (const [citySlug, city] of Object.entries(PUBLIC_CITIES)) {
    const cityEvents = events.filter((event) => event.venue.city === city);
    const listings = [
      { suffix: '', heading: `Conciertos en ${city}`, items: cityEvents },
      {
        suffix: 'hoy/',
        heading: `Conciertos hoy en ${city}, ${formatDay(today)}`,
        items: cityEvents.filter((event) => madridDay(event.starts_at) === today),
      },
      {
        suffix: 'esta-semana/',
        heading: `Conciertos esta semana en ${city}, del ${formatDay(today)} al ${formatDay(weekEnd)}`,
        items: cityEvents.filter((event) => {
          const day = madridDay(event.starts_at);
          return day >= today && day <= weekEnd;
        }),
      },
    ];
    for (const listing of listings) {
      const pagePath = `/${citySlug}/conciertos/${listing.suffix}`;
      pages.push({
        path: pagePath,
        title: `${listing.heading} · Live Space`,
        description: `${listing.items.length} conciertos. ${listing.heading}, con la agenda de las salas actualizada cada día.`,
        body: [
          `<main>`,
          `<h1>${escapeHtml(listing.heading)}</h1>`,
          `<nav><a href="/${citySlug}/conciertos/hoy/">Hoy</a> · <a href="/${citySlug}/conciertos/esta-semana/">Esta semana</a> · <a href="/${citySlug}/conciertos/">Todos</a></nav>`,
          eventList(
            listing.items,
            `No hay conciertos anunciados para estas fechas. Mira la agenda completa de ${city}.`,
          ),
          `</main>`,
        ].join(''),
        jsonLd: [
          itemListJsonLd(listing.items.map((event) => ({ url: `${SITE_URL}${eventPath(event)}`, name: event.name }))),
        ],
      });
    }
  }

  for (const festival of FESTIVALS) {
    const pagePath = festivalPath(festival);
    const where = festival.dates ? `${festival.place}, ${festival.dates}` : festival.place;
    pages.push({
      path: pagePath,
      title: `¿Estuviste en ${festival.name}? Sube tus vídeos · Live Space`,
      description: `Sube tus fotos y vídeos de ${festival.name} (${where}). Cada concierto del cartel tiene su página en Live Space.`.slice(0, 300),
      body: [
        `<main>`,
        `<h1>¿Estuviste en ${escapeHtml(festival.name)}?</h1>`,
        `<p>${escapeHtml(where)}</p>`,
        `<p>Sube lo que grabaste. Cada concierto del cartel tiene su página.</p>`,
        festival.lineup?.length ? `<ul>${festival.lineup.map((band) => `<li>${escapeHtml(band)}</li>`).join('')}</ul>` : '',
        `</main>`,
      ].join(''),
      jsonLd: [],
      kind: 'landing',
    });
  }

  for (const legal of LEGAL_PAGES) pages.push(legalPage(legal));

  for (const page of pages) renderPage(page);

  const lastmod = new Date().toISOString();
  writeFileSync(
    path.join(DIST, 'sitemap.xml'),
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      // The landing is the site bundle's own index.html, so it is listed but not prerendered.
      `  <url><loc>${escapeHtml(`${SITE_URL}/`)}</loc><lastmod>${lastmod}</lastmod></url>`,
      ...pages.filter((page) => !page.noindex).map((page) => `  <url><loc>${escapeHtml(`${SITE_URL}${page.path}`)}</loc><lastmod>${lastmod}</lastmod></url>`),
      '</urlset>',
      '',
    ].join('\n'),
  );
  writeFileSync(path.join(DIST, 'robots.txt'), ['User-agent: *', 'Allow: /', `Sitemap: ${SITE_URL}/sitemap.xml`, ''].join('\n'));
  // Legacy UUID URLs move to their static page; old app routes (the app is no
  // longer on the web) go to the landing through /movido/. Anything else gets
  // 404.html. Festival landings are prerendered pages of the site bundle.
  // See src/seo/staticHosting.ts for why these are pages, not redirects.
  const appRoutes = ['/tabs/*', '/event/*', '/artist/*', '/venue/*', '/welcome', '/reset', '/create-event', '/profile/*', '/post/*', '/admin', '/admin/*', '/discover'];
  // /upload is where a concert QR lands when scanned with the phone camera:
  // the landing bundle hands it to the app or offers the download. noindex.
  writePage(
    '/upload/',
    landingTemplate
      .replace(/<title>[\s\S]*?<\/title>/, '<title>Sube tu momento · Live Space</title>')
      .replace('</head>', '<meta name="robots" content="noindex" />\n  </head>'),
  );
  // /vuelta: Stripe sends people back here after paying merch; it reopens the app.
  writePage(
    '/vuelta/',
    landingTemplate
      .replace(/<title>[\s\S]*?<\/title>/, '<title>Vuelve a Live Space</title>')
      .replace('</head>', '<meta name="robots" content="noindex" />\n  </head>'),
  );
  // /unirse: team invites (?equipo=) and personal claim links (?perfil=)
  // shared by WhatsApp or mail; it hands the token to the app. noindex.
  writePage(
    '/unirse/',
    landingTemplate
      .replace(/<title>[\s\S]*?<\/title>/, '<title>Únete · Live Space</title>')
      .replace('</head>', '<meta name="robots" content="noindex" />\n  </head>'),
  );
  // /c/<id> of a concert without a prerendered page (played more than
  // RECENT_DAYS days ago, or newer than this build): the same page with a generic preview. noindex.
  writePage(
    `${SHARE_PATH}/`,
    landingTemplate
      .replace(/<title>[\s\S]*?<\/title>/, '<title>Te han compartido un concierto · Live Space</title>')
      .replace('</head>', '<meta name="robots" content="noindex" />\n  </head>'),
  );
  // Android App Links: /.well-known/assetlinks.json, only with the real
  // fingerprint of the Play signing certificate (docs/runbooks.md). Without
  // it the links still work through the web page.
  const fingerprints = parseCertFingerprints(process.env.ANDROID_CERT_SHA256);
  if (fingerprints.length > 0) {
    mkdirSync(path.join(DIST, '.well-known'), { recursive: true });
    writeFileSync(path.join(DIST, '.well-known', 'assetlinks.json'), `${JSON.stringify(buildAssetLinks(fingerprints), null, 2)}\n`);
  } else {
    console.warn('ANDROID_CERT_SHA256 not set: no assetlinks.json, shared links open the web page first.');
  }
  for (const redirect of redirects) writePage(redirect.from, redirectStub(redirect.to, `${SITE_URL}${redirect.to}`));
  writePage(MOVED_PAGE, redirectStub('/', `${SITE_URL}/`, { noindex: true }));
  writeFileSync(
    path.join(DIST, 'vercel.json'),
    `${JSON.stringify(buildVercelConfig({
      movedRoutes: appRoutes,
      movedPage: `${MOVED_PAGE}index.html`,
      fallbackPages: [{ route: `${SHARE_PATH}/*`, page: `${SHARE_PATH}/index.html` }],
    }), null, 2)}\n`,
  );
  writeFileSync(
    path.join(DIST, '404.html'),
    staticShell(
      'Página no encontrada · Live Space',
      'Esta página no existe.',
      '<meta name="robots" content="noindex" />',
      '<main><h1>Esta página no existe.</h1><p><a href="/">Volver a Live Space</a></p></main>',
    ),
  );

  console.log(
    JSON.stringify({
      pages: pages.length,
      appLinks: fingerprints.length > 0,
      events: events.length,
      recentEvents: recentEvents.length,
      venues: publishedVenues.length,
      artists: artistsWithEvents.size,
      redirects: redirects.length,
      eventsWithAddress: events.filter((event) => event.venue.address).length,
    }),
  );
};

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
