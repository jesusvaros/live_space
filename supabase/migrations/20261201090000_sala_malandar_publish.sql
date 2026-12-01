-- Sala Malandar (Sevilla): its concerts get published.
--
-- The source ran every day since 2026-10-27 and captured every concert, but
-- it was not marked as structured data (its pages never print the year), so
-- every row stayed in the review queue (52 rows, 0 published). The parser now
-- takes the year from the listing, which only shows nights to come in date
-- order (the same rule as Freedonia), and the source counts as structured
-- data, like in src/pipeline/sourceCatalog.ts.
update public.scrape_sources
set metadata = metadata || '{"structuredDataVerified": true}'::jsonb
where parser_key = 'malandar-agenda'
  and base_url = 'https://salamalandar.com/programacion/';

-- The captures waiting for review are dropped: they hold the old year guess
-- and several versions of the same night (a time or a date the venue changed),
-- and a processed row is never decided again. The next run captures the
-- current agenda again and publishes it. Nothing was published from them.
delete from public.staging_events
where source_id in (
    select id from public.scrape_sources
    where parser_key = 'malandar-agenda'
      and base_url = 'https://salamalandar.com/programacion/'
  )
  and review_status = 'pending'
  and published_event_id is null;

-- The venue, with the address it publishes on its own site and the
-- coordinates of its OpenStreetMap node (5655426628). The scraper finds it by
-- `website_url` (the source's officialWebsite), so the first run reuses this
-- row instead of creating a bare one. Skipped if the venue already exists.
insert into public.venue_places (
  name, normalized_name, city, country_code, address, postal_code,
  latitude, longitude, website_url, status
)
select 'Sala Malandar', 'malandar', 'Sevilla', 'ES', 'Calle Torneo 43', '41002',
       37.3985450, -6.0001533, 'https://salamalandar.com/', 'published'
where not exists (
  select 1
  from public.venue_places existing
  where existing.website_url = 'https://salamalandar.com/'
     or (existing.city = 'Sevilla' and existing.normalized_name = 'malandar')
);
