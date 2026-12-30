import type { ParserKey, ScrapeSourceMetadata, SourceType } from '../types/scrape.js';

export type SeedSource = {
  source_type: SourceType;
  name: string;
  base_url: string;
  city:
    | 'Madrid'
    | 'Barcelona'
    | 'Sevilla'
    | 'Valencia'
    | 'Bilbao'
    | 'Granada'
    | 'Murcia'
    | 'San Sebastián'
    | 'Santander'
    | 'Vigo'
    | 'Zaragoza';
  parser_key: ParserKey;
  metadata: ScrapeSourceMetadata;
  is_active: boolean;
  terms_reviewed_at: string | null;
};

const LOCAL_SCENE_REVIEW = '2026-10-27T00:00:00.000Z';

const source = (
  name: string,
  base_url: string,
  city: SeedSource['city'],
  officialWebsite: string,
  options: {
    parserKey?: ParserKey;
    ready?: boolean;
    structuredDataVerified?: boolean;
    categoryAllowlist?: string[];
    reviewedAt?: string;
  } = {}
): SeedSource => ({
  source_type: 'venue',
  name,
  base_url,
  city,
  parser_key: options.parserKey ?? 'json-ld-agenda',
  metadata: {
    officialWebsite,
    termsReviewStatus: options.ready ? 'approved' : 'pending',
    fixtureVerified: options.ready ?? false,
    structuredDataVerified: options.structuredDataVerified ?? false,
    categoryAllowlist: options.categoryAllowlist ?? [],
  },
  terms_reviewed_at: options.ready ? (options.reviewedAt ?? '2026-07-18T00:00:00.000Z') : null,
  is_active: options.ready ?? false,
});

export const seedSources: SeedSource[] = [
  source(
    'Movistar Arena',
    'https://www.movistararena.es/programacion/?cat%5B%5D=1',
    'Madrid',
    'https://www.movistararena.es/',
    { parserKey: 'movistar-arena-agenda', ready: true, structuredDataVerified: true }
  ),
  source(
    'La Riviera',
    'https://salariviera.com/conciertossalariviera/',
    'Madrid',
    'https://salariviera.com/',
    { parserKey: 'tribe-events-api', ready: true, structuredDataVerified: true }
  ),
  source('Sala El Sol', 'https://salaelsol.com/agenda/', 'Madrid', 'https://salaelsol.com/', {
    parserKey: 'events-manager-calendar',
    ready: true,
  }),
  source('Sala Caracol', 'https://salacaracol.com/', 'Madrid', 'https://salacaracol.com/'),
  source('Sala But', 'https://www.salabut.es/agenda-conciertos/', 'Madrid', 'https://www.salabut.es/', {
    parserKey: 'elementor-agenda',
    ready: true,
    structuredDataVerified: true,
  }),
  source('Sala Copérnico', 'https://www.salacopernico.es/', 'Madrid', 'https://www.salacopernico.es/'),
  source(
    'Independance Club',
    'https://independanceclub.com/pages/conciertos',
    'Madrid',
    'https://independanceclub.com/',
    { parserKey: 'shopify-concerts', ready: true, structuredDataVerified: true }
  ),
  // Siroco's agenda plugin prints the full date and time of every night
  // (`<time datetime>`), so it counts as structured data since 2026-12-28.
  source('Siroco', 'https://siroco.es/agenda/', 'Madrid', 'https://siroco.es/', {
    parserKey: 'siroco-agenda',
    ready: true,
    structuredDataVerified: true,
  }),
  source('Ochoymedio Club', 'https://ochoymedio.com/', 'Madrid', 'https://ochoymedio.com/'),
  source('Teatro Eslava', 'https://teatroeslava.com/', 'Madrid', 'https://teatroeslava.com/'),
  source('Razzmatazz', 'https://www.salarazzmatazz.com/agenda/conciertos/', 'Barcelona', 'https://www.salarazzmatazz.com/', {
    parserKey: 'razzmatazz-agenda',
    ready: true,
  }),
  source('Sala Apolo', 'https://www.sala-apolo.com/es/agenda', 'Barcelona', 'https://www.sala-apolo.com/', {
    parserKey: 'apolo-agenda',
    ready: true,
  }),
  source('Sidecar', 'https://sidecar.es/programacio/', 'Barcelona', 'https://sidecar.es/', {
    parserKey: 'sidecar-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Upload', 'https://uploadbarcelona.com/', 'Barcelona', 'https://uploadbarcelona.com/'),
  source('La Nau', 'https://lanau.com/', 'Barcelona', 'https://lanau.com/'),
  source('Luz de Gas', 'https://luzdegas.com/', 'Barcelona', 'https://luzdegas.com/', {
    parserKey: 'luz-de-gas-calendar',
    ready: true,
    structuredDataVerified: true,
  }),
  source('Jamboree', 'https://jamboreejazz.com/agenda/', 'Barcelona', 'https://jamboreejazz.com/', {
    parserKey: 'tribe-events-api',
    ready: true,
    structuredDataVerified: true,
    categoryAllowlist: ['Concert'],
  }),
  source('Wolf Barcelona', 'https://wolfbarcelona.com/conciertos/', 'Barcelona', 'https://wolfbarcelona.com/', {
    parserKey: 'wolf-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  // Small venues of the local scene, reviewed 2026-10-27: public agenda and
  // robots.txt allow it. Sala Villanos stays out: its robots.txt blocks
  // every crawler but the search engines.
  // Its calendar also lists the private hire ad («Actividades») on every
  // day of the year, exhibitions and the month's poster.
  source('Café La Palma', 'https://cafelapalma.com/', 'Madrid', 'https://cafelapalma.com/', {
    parserKey: 'tribe-events-api',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
    categoryAllowlist: ['Concierto', 'Clubbing'],
  }),
  source('Sala Galileo Galilei', 'https://salagalileo.es/programacion/', 'Madrid', 'https://salagalileo.es/', {
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Gruta 77', 'https://gruta77.com/programacion-eventos-gruta77-madrid/', 'Madrid', 'https://gruta77.com/', {
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Marula Café', 'https://marulacafe.com/agenda', 'Barcelona', 'https://marulacafe.com/', {
    parserKey: 'marula-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  // Barcelona local scene (agent)
  source('Heliogàbal', 'https://www.heliogabal.com/', 'Barcelona', 'https://www.heliogabal.com/', {
    parserKey: 'heliogabal-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Sala Vol', 'https://salavol.com/', 'Barcelona', 'https://salavol.com/', {
    parserKey: 'sala-vol-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Freedonia', 'https://freedonia.eu/evento/categoria/conciertos/', 'Barcelona', 'https://freedonia.eu/', {
    parserKey: 'freedonia-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Soda Acústic', 'https://soda.cat/agenda-de-conciertos/', 'Barcelona', 'https://soda.cat/', {
    parserKey: 'soda-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  // Valencia local scene (agent), reviewed 2026-10-27: public agenda on the
  // venue's own site and robots.txt allows it. Left out: Sala Moon (domain
  // parked), Wah Wah (closed, domain is now a blog), Matisse (hand-edited list
  // without years), Café Mercedes (no concerts published), La Fábrica de Hielo
  // (robots.txt blocks its calendar views), Spook (large techno club).
  source('Loco Club', 'https://lococlub.es/', 'Valencia', 'https://lococlub.es/', {
    parserKey: 'json-ld-bill-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('16 Toneladas', 'https://16toneladas.com/', 'Valencia', 'https://16toneladas.com/', {
    parserKey: 'sixteen-toneladas-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Black Note Club', 'https://www.blacknoteclub.com/', 'Valencia', 'https://www.blacknoteclub.com/', {
    parserKey: 'wix-events-warmup',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Sala Repvblicca', 'https://republicca.com/agenda/', 'Valencia', 'https://republicca.com/', {
    parserKey: 'repvblicca-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Jimmy Glass Jazz Bar', 'https://www.jimmyglassjazz.net/Eventos/', 'Valencia', 'https://www.jimmyglassjazz.net/', {
    parserKey: 'jimmy-glass-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Radio City', 'https://radiocityvalencia.es/agenda/', 'Valencia', 'https://radiocityvalencia.es/', {
    parserKey: 'radio-city-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  // Sevilla local scene (agent), reviewed 2026-10-27: public agenda on the
  // venue's own site and robots.txt allows it. Malandar's pages never print
  // the year: its listing only shows nights to come, in date order, so the
  // year is the next occurrence (as with Freedonia) and it counts as
  // structured data since 2026-12-01 (its concerts sat in review until then).
  source('Fun Club', 'https://funclubsevilla.com/agenda/', 'Sevilla', 'https://funclubsevilla.com/', {
    parserKey: 'tribe-events-api',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
    categoryAllowlist: ['Concierto'],
  }),
  source('Sala Custom', 'https://salacustom.com/', 'Sevilla', 'https://salacustom.com/', {
    parserKey: 'sala-custom-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Sala Malandar', 'https://salamalandar.com/programacion/', 'Sevilla', 'https://salamalandar.com/', {
    parserKey: 'malandar-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Sala Pandora', 'https://pandorasevilla.com/agenda_category/conciertos/', 'Sevilla', 'https://pandorasevilla.com/', {
    parserKey: 'rollercoaster-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Supra Music Hall', 'https://www.supramusichall.com/agenda_category/conciertos/', 'Sevilla', 'https://www.supramusichall.com/', {
    parserKey: 'rollercoaster-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  // El Bar Mutante (Alameda de Hércules), added on the owner's request on
  // 2026-11-25: Events Manager month calendar on its own site, robots.txt
  // allows it. Answers 406 to non-browser user agents, so it needs the
  // browser fetch like every source. The bar's own series (open mic, jams,
  // drag show, DJ sessions) are left out by the parser.
  source('El Bar Mutante', 'https://elbarmutante.com/eventos/', 'Sevilla', 'https://elbarmutante.com/', {
    parserKey: 'bar-mutante-agenda',
    ready: true,
    reviewedAt: '2026-11-25T00:00:00.000Z',
    structuredDataVerified: true,
  }),
  // Sala X and Sala La2 (Calle José Díaz, Macarena), two rooms of the same
  // promoter, added on a user's request on 2026-11-30. robots.txt allows
  // everything on lasalax.com and ultimaentrada.com. Sala X: its own agenda
  // filtered to «Conciertos» (club nights and theatre are other categories).
  // La2's own site shows a single featured night, so its source is the venue
  // page of its ticket seller, UltimaEntrada; the event page adds the year
  // and the organiser, and the venue's own club and drag nights are left out.
  source('Sala X', 'https://lasalax.com/agenda/?category=conciertos-es', 'Sevilla', 'https://lasalax.com/', {
    parserKey: 'sala-x-agenda',
    ready: true,
    reviewedAt: '2026-11-30T00:00:00.000Z',
    structuredDataVerified: true,
  }),
  source('Sala La2', 'https://www.ultimaentrada.com/recinto/sala-la2-sevilla/', 'Sevilla', 'https://lasala2.com/', {
    parserKey: 'ultimaentrada-venue',
    ready: true,
    reviewedAt: '2026-11-30T00:00:00.000Z',
    structuredDataVerified: true,
  }),
  // Madrid local scene (agent): own parsers for agendas the auto-probe could
  // not read. robots.txt allows every agenda path. Costello (empty agenda),
  // Copérnico (no dates after May 2026), Sala Vesta (ticketing widget only)
  // and RockVille (monthly poster image only) stay out.
  source('Wurlitzer Ballroom', 'https://wurlitzerballroom.com/agenda', 'Madrid', 'https://wurlitzerballroom.com/', {
    parserKey: 'wurlitzer-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Honky Tonk', 'https://clubhonky.com/programacion/', 'Madrid', 'https://clubhonky.com/', {
    parserKey: 'honky-tonk-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('El Intruso', 'https://www.intrusobar.com/', 'Madrid', 'https://www.intrusobar.com/', {
    parserKey: 'intruso-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Maravillas Club', 'https://www.maravillasclub.com/category/conciertos/', 'Madrid', 'https://www.maravillasclub.com/', {
    parserKey: 'maravillas-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Tempo Club', 'https://tempoclub.es/conciertos/', 'Madrid', 'https://tempoclub.es/', {
    parserKey: 'tribe-events-lineup',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
    categoryAllowlist: ['Conciertos'],
  }),
  source('Café Libertad 8', 'https://libertad8cafe.es/eventos/', 'Madrid', 'https://libertad8cafe.es/', {
    parserKey: 'libertad8-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Moby Dick Club', 'https://www.mobydickclub.com/programacion.php', 'Madrid', 'https://www.mobydickclub.com/', {
    parserKey: 'moby-dick-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  source('Café Central', 'https://cafecentralmadrid.com/programacion/', 'Madrid', 'https://cafecentralmadrid.com/', {
    parserKey: 'cafe-central-agenda',
    ready: true,
    reviewedAt: LOCAL_SCENE_REVIEW,
    structuredDataVerified: true,
  }),
  // Local scene outside the four pilot cities (agent, 2026-11-09): own
  // agenda on the venue's site, robots.txt allows it and a live dry run
  // returned upcoming concerts. Entered inactive; the owner approved all
  // eight for daily scraping on 2026-11-10.
  // Supersonic and Taberna J&J reuse The Events Calendar API. Left out: Es
  // Gremi and Sala Zentral (robots.txt blocks AI crawlers, and they are
  // mostly club nights), Sala El Tren (boxing, parties and techno), Café
  // Latino (agenda behind a private API), Sala Edén and Lata de Zinc (no
  // current agenda), Mardi Gras and Garufa (domains parked or for sale).
  source('Kafe Antzokia', 'https://www.kafeantzokia.eus/agenda/', 'Bilbao', 'https://www.kafeantzokia.eus/', {
    ready: true,
    reviewedAt: '2026-11-10T00:00:00.000Z',
    parserKey: 'ics-feed',
    structuredDataVerified: true,
    categoryAllowlist: ['Kontzertuak'],
  }),
  source('Dabadaba', 'https://dabadabass.com/es/event?type=6', 'San Sebastián', 'https://dabadabass.com/', {
    ready: true,
    reviewedAt: '2026-11-10T00:00:00.000Z',
    parserKey: 'dabadaba-agenda',
    structuredDataVerified: true,
  }),
  source('Rock & Blues Café', 'https://www.rockandbluescafe.com/conciertos/', 'Zaragoza', 'https://www.rockandbluescafe.com/', {
    ready: true,
    reviewedAt: '2026-11-10T00:00:00.000Z',
    parserKey: 'rock-blues-agenda',
    structuredDataVerified: true,
  }),
  source('Sala Planta Baja', 'https://plantabaja.club/conciertos/', 'Granada', 'https://plantabaja.club/', {
    ready: true,
    reviewedAt: '2026-11-10T00:00:00.000Z',
    parserKey: 'planta-baja-agenda',
    structuredDataVerified: true,
  }),
  source('Taberna J&J', 'https://tabernajj.es/', 'Granada', 'https://tabernajj.es/', {
    ready: true,
    reviewedAt: '2026-11-10T00:00:00.000Z',
    parserKey: 'tribe-events-api',
    structuredDataVerified: true,
  }),
  source('Garaje Beat Club', 'https://www.garajebeatclub.es/conciertos-live', 'Murcia', 'https://www.garajebeatclub.es/', {
    ready: true,
    reviewedAt: '2026-11-10T00:00:00.000Z',
    structuredDataVerified: true,
    parserKey: 'garaje-beat-agenda',
  }),
  source('Escenario Santander', 'https://escenariosantander.com/agenda/', 'Santander', 'https://escenariosantander.com/', {
    ready: true,
    reviewedAt: '2026-11-10T00:00:00.000Z',
    structuredDataVerified: true,
    parserKey: 'escenario-santander-agenda',
  }),
  source('Supersonic Vigo', 'https://supersonicvigo.es/', 'Vigo', 'https://supersonicvigo.es/', {
    ready: true,
    reviewedAt: '2026-11-10T00:00:00.000Z',
    parserKey: 'tribe-events-api',
    structuredDataVerified: true,
    categoryAllowlist: ['Conciertos'],
  }),
];
