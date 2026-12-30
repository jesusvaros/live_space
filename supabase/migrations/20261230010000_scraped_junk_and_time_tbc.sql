begin;

-- Scraped junk out, and «hora por confirmar» for concerts without a time.
--
-- 1. Lists showed «Celebra tu evento en Café La Palma» on every day of the
--    year: the venue's private hire ad, an all-day entry of its calendar,
--    published 473 times. With it came its members' club, an exhibition and
--    the month's poster («Diciembre 2026»). A handful of comedy nights of
--    other venues were published as concerts too.
-- 2. Movistar Arena lists a concert at 00:00 until its time is announced.
--    Those were published as midnight concerts, «started» the whole day, and
--    once the real time arrived the concert was published a second time.
--    Other sources give only the day and were shown at an invented 20:00.
--
-- The pipeline now filters both at the source (src/pipeline/nonConcertFilter.ts,
-- the parsers, docs/scraping.md). This migration adds the column the app
-- needs and cleans what is already published.

-- ---------------------------------------------------------------------------
-- events.time_tbc: the day is known, the time is not.
-- ---------------------------------------------------------------------------
-- starts_at stays a real instant, anchored at 20:00 local, so every order,
-- window and «has it started» rule keeps working; the app shows «Hora por
-- confirmar» in place of the time. When the source announces the time the
-- scraper moves starts_at and clears the flag (upsertEvents.ts: timeUpdates).
alter table public.events
  add column if not exists time_tbc boolean not null default false;

comment on column public.events.time_tbc is
  'The source gives the day but no time: starts_at is anchored at 20:00 local and the time is not shown.';

-- The concert cards of Inicio and of profiles carry the flag. Same function
-- as 20261130183000_inicio_bundle_rpcs.sql plus 'time_tbc'.
create or replace function public.event_cards_json(p_ids uuid[])
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(cards.card order by cards.starts_at, cards.id), '[]'::jsonb)
  from (
    select
      e.starts_at,
      e.id,
      jsonb_build_object(
        'id', e.id,
        'venue_place_id', e.venue_place_id,
        'name', e.name,
        'starts_at', e.starts_at,
        'time_tbc', e.time_tbc,
        'ends_at', e.ends_at,
        'city', e.city,
        'address', e.address,
        'latitude', e.latitude,
        'longitude', e.longitude,
        'genres', e.genres,
        'is_free', e.is_free,
        'price_tiers', e.price_tiers,
        'ticket_url', e.ticket_url,
        'status', e.status,
        'created_by', e.created_by,
        'created_at', e.created_at,
        'image_url', e.image_url,
        'poster_thumb_url', e.poster_thumb_url,
        'poster_url', e.poster_url,
        'share_tag', e.share_tag,
        'festival_id', e.festival_id,
        'venue_place', case when v.id is null then null else jsonb_build_object(
          'id', v.id,
          'name', v.name,
          'city', v.city,
          'address', v.address,
          'latitude', v.latitude,
          'longitude', v.longitude,
          'image_url', v.image_url
        ) end,
        'event_artists', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'billing_order', ea.billing_order,
              'is_headliner', ea.is_headliner,
              'artist', case when a.id is null then null else jsonb_build_object(
                'id', a.id,
                'name', a.name,
                'genres', a.genres,
                'image_url', a.image_url
              ) end
            )
            order by ea.is_headliner desc nulls last, ea.billing_order nulls last
          )
          from public.event_artists ea
          left join public.artists a on a.id = ea.artist_id
          where ea.event_id = e.id
        ), '[]'::jsonb)
      ) as card
    from public.events e
    left join public.venue_places v on v.id = e.venue_place_id
    where e.id = any(p_ids)
      and e.status = 'published'
  ) cards;
$$;

-- ---------------------------------------------------------------------------
-- Café La Palma: only its concerts and club nights.
-- ---------------------------------------------------------------------------
-- Its calendar has one category per kind of entry. «Concierto» and «Clubbing»
-- are the programme; «Actividades» is the hire ad, «Exposición», «Cartel»
-- and «Palmeros» the rest. Same list as src/pipeline/sourceCatalog.ts.
update public.scrape_sources
set metadata = metadata || '{"categoryAllowlist": ["Concierto", "Clubbing"]}'::jsonb
where parser_key = 'tribe-events-api'
  and base_url = 'https://cafelapalma.com/';

-- Its captured entries outside those categories. An entry without categories
-- says nothing and is left alone.
create temporary table _la_palma_out on commit drop as
select s.id, s.published_event_id
from public.staging_events s
join public.scrape_sources src on src.id = s.source_id
where src.parser_key = 'tribe-events-api'
  and src.base_url = 'https://cafelapalma.com/'
  and jsonb_typeof(s.raw_payload #> '{payload,categories}') = 'array'
  and jsonb_array_length(s.raw_payload #> '{payload,categories}') > 0
  and not (s.raw_payload #> '{payload,categories}'
           @? '$[*] ? (@.name == "Concierto" || @.name == "Clubbing")');

-- What goes: events published from those entries, and from no other.
create temporary table _junk_events on commit drop as
select distinct o.published_event_id as id
from _la_palma_out o
where o.published_event_id is not null
  and not exists (
    select 1 from public.staging_events s
    where s.published_event_id = o.published_event_id
      and s.id not in (select id from _la_palma_out)
  );

-- Scraped events whose title says they are not a concert, from any source:
-- the hire ad by name (should a capture have lost its staging row) and
-- comedy nights. The same wording nonConcertFilter.ts now rejects. «The
-- Divine Comedy» is a band.
insert into _junk_events
select e.id
from public.events e
where e.source_id is not null
  and e.id not in (select id from _junk_events)
  and (
    e.name ~* '\mcelebra tu (evento|fiesta|cumplea[ñn]os)\M'
    or (e.name ~* '(\(comedia\)|\mstand[- ]?up\M|\mmon[oó]logos?\M|\mcomedy\M)'
        and e.name !~* '\mdivine comedy\M')
  );

-- An event someone already uses (a plan, a save, a moment, an order) is not
-- deleted: it is archived, out of every list, with its content intact.
create temporary table _junk_in_use on commit drop as
select j.id
from _junk_events j
where exists (select 1 from public.event_attendance x where x.event_id = j.id)
   or exists (select 1 from public.event_saves x where x.event_id = j.id)
   or exists (select 1 from public.posts x where x.event_id = j.id)
   or exists (select 1 from public.media_assets x where x.event_id = j.id)
   or exists (select 1 from public.media_upload_reservations x where x.event_id = j.id)
   or exists (select 1 from public.merch_orders x where x.event_id = j.id);

-- Their captures first. An approved capture left without its event would be
-- published again on the next run, so: Café La Palma's entries outside the
-- allowed categories are deleted (8,000 rows of the same ad; the parser no
-- longer emits them), and the rest are kept as rejected, with the reason.
delete from public.staging_events
where id in (select id from _la_palma_out);

update public.staging_events s
set review_status = 'rejected',
    decision_reasons = array['non-music'],
    published_event_id = null
where s.published_event_id in (select id from _junk_events);

-- The «artists» those titles created («Celebra Tu Evento En Café La Palma»,
-- «Diciembre»…), noted before their events go.
create temporary table _junk_artists on commit drop as
select distinct ea.artist_id as id
from public.event_artists ea
where ea.event_id in (select id from _junk_events)
  and ea.event_id not in (select id from _junk_in_use);

update public.events
set status = 'archived'
where id in (select id from _junk_in_use);

delete from public.events
where id in (select id from _junk_events)
  and id not in (select id from _junk_in_use);

-- Those artists go too when nothing else is left of them: no other concert,
-- nobody following, managing or claiming their page, no content, no songs.
delete from public.artists a
where a.id in (select id from _junk_artists)
  and not exists (select 1 from public.event_artists x where x.artist_id = a.id)
  and not exists (select 1 from public.songs x where x.primary_artist_id = a.id)
  and not exists (select 1 from public.event_setlist_items x where x.artist_id = a.id)
  and not exists (select 1 from public.contact_leads x where x.artist_id = a.id)
  and not exists (
    select 1
    from public.subjects sub
    where sub.artist_id = a.id
      and (exists (select 1 from public.follows x where x.target_subject_id = sub.id or x.follower_subject_id = sub.id)
        or exists (select 1 from public.entity_memberships x where x.subject_id = sub.id)
        or exists (select 1 from public.entity_claims x where x.subject_id = sub.id)
        or exists (select 1 from public.entity_invites x where x.subject_id = sub.id)
        or exists (select 1 from public.entity_claim_links x where x.subject_id = sub.id)
        or exists (select 1 from public.media_assets x where x.subject_id = sub.id)
        or exists (select 1 from public.media_upload_reservations x where x.subject_id = sub.id)
        or exists (select 1 from public.merch_sellers x where x.subject_id = sub.id)
        or exists (select 1 from public.merch_orders x where x.seller_subject_id = sub.id)
        or exists (select 1 from public.subject_plans x where x.subject_id = sub.id))
  );

-- ---------------------------------------------------------------------------
-- Movistar Arena: 00:00 was «time not announced».
-- ---------------------------------------------------------------------------
create temporary table _movistar on commit drop as
select id from public.scrape_sources where parser_key = 'movistar-arena-agenda';

-- A 00:00 placeholder whose concert was published again with its real time
-- (same source, same name, same local day): the real one stays.
create temporary table _movistar_twins on commit drop as
select distinct on (placeholder.id) placeholder.id as placeholder_id, announced.id as announced_id
from public.events placeholder
join public.events announced
  on announced.source_id = placeholder.source_id
 and announced.id <> placeholder.id
 and announced.normalized_name = placeholder.normalized_name
 and (announced.starts_at at time zone announced.timezone)::date
     = (placeholder.starts_at at time zone placeholder.timezone)::date
 and (announced.starts_at at time zone announced.timezone)::time <> time '00:00'
where placeholder.source_id in (select id from _movistar)
  and (placeholder.starts_at at time zone placeholder.timezone)::time = time '00:00'
  and not exists (select 1 from public.event_attendance x where x.event_id = placeholder.id)
  and not exists (select 1 from public.event_saves x where x.event_id = placeholder.id)
  and not exists (select 1 from public.posts x where x.event_id = placeholder.id)
  and not exists (select 1 from public.media_assets x where x.event_id = placeholder.id)
  and not exists (select 1 from public.media_upload_reservations x where x.event_id = placeholder.id)
  and not exists (select 1 from public.merch_orders x where x.event_id = placeholder.id)
order by placeholder.id, announced.created_at desc;

-- Its captures now belong to the concert that stays (see above: a capture
-- without its event would be published again).
update public.staging_events s
set published_event_id = t.announced_id
from _movistar_twins t
where s.published_event_id = t.placeholder_id;

delete from public.events
where id in (select placeholder_id from _movistar_twins);

-- The placeholders still waiting for a time: the same day at 20:00, «hora por
-- confirmar». Past ones are left as they are.
update public.events e
set starts_at = ((e.starts_at at time zone e.timezone)::date + time '20:00') at time zone e.timezone,
    time_tbc = true
where e.source_id in (select id from _movistar)
  and e.starts_at > now()
  and (e.starts_at at time zone e.timezone)::time = time '00:00';

-- The parser's id is now «<event id>:<day>» (it used to end in the time, so an
-- announced time looked like a new concert). Existing rows follow, unless two
-- would end up with the same id.
with renamed as (
  select e.id,
         split_part(e.source_external_id, ':', 1) || ':'
           || to_char(e.starts_at at time zone e.timezone, 'YYYY-MM-DD') as new_id
  from public.events e
  where e.source_id in (select id from _movistar)
    and e.source_external_id ~ '^[0-9]+:'
), unique_ids as (
  select id, new_id from (
    select id, new_id, count(*) over (partition by new_id) as uses from renamed
  ) counted
  where uses = 1
)
update public.events e
set source_external_id = u.new_id
from unique_ids u
where e.id = u.id
  and e.source_external_id is distinct from u.new_id;

-- ---------------------------------------------------------------------------
-- Other sources that give only the day (Jamboree's all-day entries, Sala
-- Custom…): their upcoming concerts sit at the pipeline's 20:00 anchor.
-- ---------------------------------------------------------------------------
-- Decided by the newest capture of each event: no instant and a date text
-- that is a bare day. Parsers that used to append an invented time are
-- marked by the scraper itself on its next run.
update public.events e
set time_tbc = true
from (
  select distinct on (s.published_event_id)
         s.published_event_id as event_id, s.extracted_starts_at, s.extracted_date_text
  from public.staging_events s
  where s.published_event_id is not null
  order by s.published_event_id, s.created_at desc
) newest
where newest.event_id = e.id
  and e.starts_at > now()
  and not e.time_tbc
  and newest.extracted_starts_at is null
  and newest.extracted_date_text ~ '^\s*[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}\s*$'
  and (e.starts_at at time zone e.timezone)::time = time '20:00';

-- ---------------------------------------------------------------------------
-- The source watcher starts over for the two sources whose captures change
-- shape, or it would report a collapse (Café La Palma goes from ~560 entries
-- to ~45) and hundreds of «the event is gone» alerts (the ad's daily entries,
-- Movistar Arena's old ids). The next run records them again.
-- ---------------------------------------------------------------------------
delete from public.source_event_observations o
using public.scrape_sources src
where src.id = o.source_id
  and (src.parser_key = 'movistar-arena-agenda'
       or (src.parser_key = 'tribe-events-api' and src.base_url = 'https://cafelapalma.com/'));

update public.scrape_source_watch_state w
set last_raw_count = 0
from public.scrape_sources src
where src.id = w.source_id
  and src.parser_key = 'tribe-events-api'
  and src.base_url = 'https://cafelapalma.com/';

commit;
