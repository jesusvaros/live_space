-- Sala X and Sala La2 (Sevilla) as daily scraping sources.
--
-- Two rooms of the same promoter on Calle José Díaz (Macarena). Same rows
-- that `npm run scrape:seed` writes from src/pipeline/sourceCatalog.ts, so the
-- sources land in production with the merge instead of a manual seed.
--   * Sala X: its own agenda filtered to «Conciertos» (`sala-x-agenda`).
--   * Sala La2: its own site only shows one featured night, so the source is
--     its ticket seller's venue page on UltimaEntrada (`ultimaentrada-venue`);
--     the venue's own club and drag nights are left out by the parser.
-- A row that already exists (a seed got there first) is left alone.
insert into public.scrape_sources (
  source_type, name, base_url, city, country_code, parser_key, frequency,
  terms_reviewed_at, is_active, metadata
)
values
  (
    'venue',
    'Sala X',
    'https://lasalax.com/agenda/?category=conciertos-es',
    'Sevilla',
    'ES',
    'sala-x-agenda',
    'daily',
    '2026-11-30T00:00:00Z',
    true,
    '{"officialWebsite": "https://lasalax.com/", "termsReviewStatus": "approved", "fixtureVerified": true, "structuredDataVerified": true, "categoryAllowlist": []}'::jsonb
  ),
  (
    'venue',
    'Sala La2',
    'https://www.ultimaentrada.com/recinto/sala-la2-sevilla/',
    'Sevilla',
    'ES',
    'ultimaentrada-venue',
    'daily',
    '2026-11-30T00:00:00Z',
    true,
    '{"officialWebsite": "https://lasala2.com/", "termsReviewStatus": "approved", "fixtureVerified": true, "structuredDataVerified": true, "categoryAllowlist": []}'::jsonb
  )
on conflict (base_url) do nothing;

-- The venues, with the address each one publishes on its own site and the
-- coordinates of its OpenStreetMap node (Sala X: node 7233492673, Sala La 2:
-- node 11361549563). The scraper finds them by `website_url` (the source's
-- officialWebsite), so the first run reuses these rows instead of creating
-- bare ones. Skipped if the venue already exists.
insert into public.venue_places (
  name, normalized_name, city, country_code, address, postal_code,
  latitude, longitude, website_url, status
)
select v.name, v.normalized_name, 'Sevilla', 'ES', v.address, '41009',
       v.latitude, v.longitude, v.website_url, 'published'
from (
  values
    ('Sala X', 'x', 'Calle José Díaz 7', 37.4086676::numeric, -5.9900390::numeric, 'https://lasalax.com/'),
    ('Sala La2', 'la2', 'Calle José Díaz 6', 37.4086707::numeric, -5.9899168::numeric, 'https://lasala2.com/')
) as v(name, normalized_name, address, latitude, longitude, website_url)
where not exists (
  select 1
  from public.venue_places existing
  where existing.website_url = v.website_url
     or (existing.city = 'Sevilla' and existing.normalized_name = v.normalized_name)
);
