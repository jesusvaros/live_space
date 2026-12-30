// schema.org builders for the prerendered public site. Google requires
// name, startDate and location.address for Event; everything else is added
// only when the catalogue actually has it.

export type SeoVenue = {
  id: string;
  name: string;
  city: string;
  address: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  website_url: string | null;
};

export type SeoArtist = { id: string; name: string; genres: string[] };

export type SeoEvent = {
  id: string;
  name: string;
  description: string | null;
  starts_at: string;
  /** The day is known, the time is not: starts_at is anchored at 20:00 and must not be published as a time. */
  time_tbc?: boolean | null;
  ends_at: string | null;
  ticket_url: string | null;
  price_tiers: Array<{ label?: string; price: number }>;
  is_free: boolean;
  status: string;
  venue: SeoVenue;
  artists: SeoArtist[];
};

const TIME_ZONE = 'Europe/Madrid';

// ISO 8601 with the Madrid offset ("2026-11-14T21:00:00+01:00"), which
// Google prefers over UTC so the local time is unambiguous.
export const madridIso = (value: string): string => {
  const date = new Date(value);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'longOffset',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const offset = parts.timeZoneName === 'GMT' ? '+00:00' : parts.timeZoneName.replace('GMT', '');
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
};

/** "2026-11-14": the day in Madrid. */
export const madridDate = (value: string): string => madridIso(value).slice(0, 10);

/**
 * What goes in startDate and in <time datetime>: the full instant, or only the
 * day while the time has not been announced (schema.org accepts a Date there;
 * a made-up 20:00 would show up in Google as the concert's time).
 */
export const eventStartDate = (event: Pick<SeoEvent, 'starts_at' | 'time_tbc'>): string =>
  event.time_tbc ? madridDate(event.starts_at) : madridIso(event.starts_at);

/** "sábado, 14 de noviembre de 2026, 21:00", or the day and «hora por confirmar». */
export const eventWhenText = (event: Pick<SeoEvent, 'starts_at' | 'time_tbc'>): string => {
  const day = { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const;
  const date = new Date(event.starts_at);
  return event.time_tbc
    ? `${new Intl.DateTimeFormat('es-ES', day).format(date)} (hora por confirmar)`
    : new Intl.DateTimeFormat('es-ES', { ...day, hour: '2-digit', minute: '2-digit' }).format(date);
};

export const placeJsonLd = (venue: SeoVenue, url?: string) => ({
  '@type': 'MusicVenue',
  name: venue.name,
  ...(url ? { url } : {}),
  address: {
    '@type': 'PostalAddress',
    ...(venue.address ? { streetAddress: venue.address } : {}),
    ...(venue.postal_code ? { postalCode: venue.postal_code } : {}),
    addressLocality: venue.city,
    addressCountry: 'ES',
  },
  ...(venue.latitude !== null && venue.longitude !== null
    ? { geo: { '@type': 'GeoCoordinates', latitude: Number(venue.latitude), longitude: Number(venue.longitude) } }
    : {}),
  ...(venue.website_url ? { sameAs: [venue.website_url] } : {}),
});

export const eventJsonLd = (
  event: SeoEvent,
  urls: { event: string; venue?: string; artist: (artist: SeoArtist) => string | undefined },
) => {
  const lowestPrice = event.price_tiers.length > 0 ? Math.min(...event.price_tiers.map((tier) => tier.price)) : null;
  return {
    '@context': 'https://schema.org',
    '@type': 'MusicEvent',
    name: event.name,
    url: urls.event,
    startDate: eventStartDate(event),
    // An end only makes sense next to a real start time.
    ...(event.ends_at && !event.time_tbc ? { endDate: madridIso(event.ends_at) } : {}),
    eventStatus:
      event.status === 'cancelled' ? 'https://schema.org/EventCancelled' : 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: placeJsonLd(event.venue, urls.venue),
    ...(event.description ? { description: event.description.slice(0, 500) } : {}),
    ...(event.artists.length > 0
      ? {
          performer: event.artists.map((artist) => ({
            '@type': 'MusicGroup',
            name: artist.name,
            ...(urls.artist(artist) ? { url: urls.artist(artist) } : {}),
          })),
        }
      : {}),
    ...(event.ticket_url || event.is_free || lowestPrice !== null
      ? {
          offers: {
            '@type': 'Offer',
            ...(event.ticket_url ? { url: event.ticket_url } : {}),
            ...(event.is_free ? { price: 0 } : lowestPrice !== null ? { price: lowestPrice } : {}),
            ...(event.is_free || lowestPrice !== null ? { priceCurrency: 'EUR' } : {}),
            availability: 'https://schema.org/InStock',
          },
        }
      : {}),
  };
};

export const itemListJsonLd = (items: Array<{ url: string; name: string }>) => ({
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  itemListElement: items.map((item, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    url: item.url,
    name: item.name,
  })),
});
