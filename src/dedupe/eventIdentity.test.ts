import { describe, expect, it } from 'vitest';

import { eventIdentityName, matchSameConcert, sameLocalDay, type IdentityCandidate } from './eventIdentity';

const at = (local: string) => new Date(`${local}:00+01:00`).toISOString();

const published = (name: string, local: string, extra: Partial<IdentityCandidate> = {}): IdentityCandidate => ({
  id: name,
  name,
  starts_at: at(local),
  time_tbc: false,
  created_at: '2026-10-27T17:48:39.000Z',
  ...extra,
});

const capture = (name: string, local: string, timeTbc = false) => ({ name, startsAt: at(local), timeTbc });

describe('eventIdentityName', () => {
  it('is the same for every title Sala Pandora gave Haze', () => {
    expect(eventIdentityName('Haze 2ª fecha')).toBe('haze');
    expect(eventIdentityName('Haze Sold Out - 2ª fecha')).toBe('haze');
    expect(eventIdentityName('Haze Sold Out')).toBe('haze');
    expect(eventIdentityName('HAZE')).toBe('haze');
  });

  it('drops a stamp wherever it stands, with or without accents and capitals', () => {
    expect(eventIdentityName('Kidd Voodoo CANCELADO')).toBe('kidd voodoo');
    expect(eventIdentityName('Camin cancelado')).toBe('camin');
    expect(eventIdentityName('Arde Bogotá (SOLD OUT) + Invitados')).toBe('arde bogota invitados');
    expect(eventIdentityName('Peiremans + Bigarren data - abenduak 28 Sarrerak agortuta')).toBe('peiremans abenduak 28');
    expect(eventIdentityName('Linaje Nueva Fecha')).toBe('linaje');
    expect(eventIdentityName('Morat - ÚLTIMAS ENTRADAS')).toBe('morat');
  });

  it('keeps a name made of nothing but stamp words', () => {
    expect(eventIdentityName('Sold Out')).toBe('sold out');
    expect(eventIdentityName('')).toBe('');
  });
});

describe('sameLocalDay', () => {
  it('counts the day in Spain, not in UTC', () => {
    // 00:30 on the 31st in Madrid is 23:30 UTC of the 30th.
    expect(sameLocalDay(at('2026-10-31T00:30'), at('2026-10-31T21:30'))).toBe(true);
    expect(sameLocalDay(at('2026-10-31T00:30'), at('2026-10-30T21:30'))).toBe(false);
  });
});

describe('matchSameConcert', () => {
  // The twins found in production: one concert, published twice because its
  // venue renamed it. [what was published, what the venue called it later].
  const renamed: Array<[string, string, string]> = [
    ['Haze 2ª fecha', 'Haze Sold Out - 2ª fecha', '2026-12-18T21:00'],
    ['Kidd Voodoo', 'Kidd Voodoo CANCELADO', '2026-11-15T20:00'],
    ['Camin', 'Camin CANCELADO', '2026-11-21T21:00'],
    ["Razorlight + The K's", "Aniversari Wolf - Razorlight + The K's", '2026-11-18T20:00'],
    ['Super Indies', 'Super Indies + Dj Coco', '2027-01-08T21:00'],
    ['GATO VENTURA + EXTREMO', 'GATO VENTURA + EXTREMO + TOKI PINCHADISCOS', '2026-12-26T22:00'],
    ['PRESBICIA', 'PRESBICIA + BARRIZAL', '2027-01-02T22:30'],
    ['JP HARRIS', 'JP HARRIS & THE TOUGH CHOICES', '2027-05-29T21:00'],
    [
      'Aniversari WOLF - Katta Lana & Brauer i Lov3angel',
      'Aniversari WOLF - Katta Lana & Brauer i Loveang3l',
      '2027-05-22T20:00',
    ],
  ];

  it.each(renamed)('«%s» and «%s» are one concert', (before, after, local) => {
    expect(matchSameConcert(capture(after, local), [published(before, local)])?.match.name).toBe(before);
    // And the other way round: an old page still up after the rename.
    expect(matchSameConcert(capture(before, local), [published(after, local)])?.match.name).toBe(after);
  });

  it('says how it recognised it', () => {
    const local = '2026-12-18T21:00';
    expect(matchSameConcert(capture('Haze Sold Out - 2ª fecha', local), [published('Haze 2ª fecha', local)])).toMatchObject({
      strategy: 'venue_starts_at_normalized_name',
    });
    expect(matchSameConcert(capture('Super Indies + Dj Coco', local), [published('Super Indies', local)])).toMatchObject({
      strategy: 'venue_starts_at_contained_name',
    });
    expect(
      matchSameConcert(capture('Aniversari WOLF - Katta Lana & Brauer i Loveang3l', local), [
        published('Aniversari WOLF - Katta Lana & Brauer i Lov3angel', local),
      ]),
    ).toMatchObject({ strategy: 'fuzzy' });
  });

  it('matches a day without a time against the time announced later', () => {
    // Movistar Arena: published at 20:00 «hora por confirmar», then 21:00 with
    // the artist's name corrected.
    const placeholder = published('Gilberto Santarrosa- La Media Vuelta World Tour 2027', '2027-03-04T20:00', { time_tbc: true });
    expect(
      matchSameConcert(capture('Gilberto Santa Rosa- La Media Vuelta World Tour 2027', '2027-03-04T21:00'), [placeholder])?.match,
    ).toBe(placeholder);
  });

  it('keeps the two nights of Haze apart', () => {
    const first = published('Haze 2ª fecha', '2026-12-18T21:00');
    const second = published('Haze Sold Out', '2026-12-19T21:00');
    expect(matchSameConcert(capture('Haze Sold Out - 2ª fecha', '2026-12-18T21:00'), [first, second])?.match).toBe(first);
    expect(matchSameConcert(capture('Haze', '2026-12-19T21:00'), [first, second])?.match).toBe(second);
    expect(matchSameConcert(capture('Haze', '2026-12-20T21:00'), [first, second])).toBeNull();
  });

  it('keeps two concerts of one venue at the same minute apart', () => {
    // Jamboree, 19 November 2026 at 20:00: three concerts in its rooms.
    const night = [
      published('Namina & The Barbarians', '2026-11-19T20:00'),
      published('Pur Funk: Clarence Bekker Band', '2026-11-19T20:00'),
      published('Brigitte Emaga', '2026-11-19T20:00'),
    ];
    expect(matchSameConcert(capture('Lela Soto', '2026-11-19T20:00'), night)).toBeNull();
    expect(matchSameConcert(capture('The Jazz Room: Tribut a Marvin Gaye – Una nit de soul', '2026-11-19T20:00'), [
      published('The Jazz Room: Tribut a Frank Sinatra i Louis Armstrong', '2026-11-19T20:00'),
    ])).toBeNull();
    // Same slot, another band: a replaced booking is not a rename.
    expect(matchSameConcert(capture('Papa Orbe & Salsa Boogaloo Syndicate', '2026-12-18T22:00'), [
      published('Papa Orbe & Los Científicos Del Sabor', '2026-12-18T22:00'),
    ])).toBeNull();
    expect(matchSameConcert(capture('METAL ORANGE FEST 27', '2027-01-16T19:00'), [published('EL NIDO', '2027-01-16T19:00')])).toBeNull();
  });

  it('keeps two passes of one show on the same day apart', () => {
    // Rock & Blues Café, 26 December 2026: a matinée and a night.
    expect(
      matchSameConcert(capture('CALLESE SEÑORA NOCHE', '2026-12-26T21:00'), [published('CALLESE SEÑORA', '2026-12-26T12:30')]),
    ).toBeNull();
    expect(
      matchSameConcert(capture('PRENOCHEVIEJA NOCHE con LOS ROPER', '2026-12-26T23:00'), [
        published('PRENOCHEVIEJA TARDEO con LOS ROPER', '2026-12-26T18:00'),
      ]),
    ).toBeNull();
    // «X + Y» at another time is another pass too, not X renamed.
    expect(matchSameConcert(capture('Super Indies + Dj Coco', '2027-01-08T23:30'), [published('Super Indies', '2027-01-08T21:00')])).toBeNull();
  });

  it('prefers the exact name, then the older of two twins', () => {
    const local = '2026-12-18T21:00';
    const older = published('Haze 2ª fecha', local, { id: 'older', created_at: '2026-10-27T17:48:39.000Z' });
    const newer = published('Haze Sold Out - 2ª fecha', local, { id: 'newer', created_at: '2026-12-16T15:35:27.000Z' });
    const longer = published('Haze + Invitado', local, { id: 'longer', created_at: '2026-01-01T00:00:00.000Z' });
    expect(matchSameConcert(capture('Haze', local), [newer, longer, older])?.match.id).toBe('older');
  });
});
