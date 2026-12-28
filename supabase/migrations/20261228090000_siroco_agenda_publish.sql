-- Siroco (Madrid): its concerts get published again.
--
-- The venue moved its agenda to a plugin of its own in mid November 2026 and
-- the old parser found no cards: 40 empty runs in a row. Before that, its
-- dates had no year, so almost every row sat in the review queue (83 rows,
-- none published). Each card now carries the full local date and time
-- (`<time datetime>`), the parser reads it and the source counts as structured
-- data, like in src/pipeline/sourceCatalog.ts.
update public.scrape_sources
set metadata = metadata || '{"structuredDataVerified": true}'::jsonb
where parser_key = 'siroco-agenda'
  and base_url = 'https://siroco.es/agenda/';

-- The captures waiting for review are dropped: they hold dates without a year
-- (most of them already past) and a processed row is never decided again. The
-- next run captures the current agenda and publishes it. Nothing was
-- published from them.
delete from public.staging_events
where source_id in (
    select id from public.scrape_sources
    where parser_key = 'siroco-agenda'
      and base_url = 'https://siroco.es/agenda/'
  )
  and review_status = 'pending'
  and published_event_id is null;
