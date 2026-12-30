begin;

-- «Hora por confirmar» in the places that still showed 20:00.
--
-- events.time_tbc (20261230120000) says the day is known and the time is not;
-- starts_at is then only an anchor at 20:00. Two things were missing in the
-- database for the app to respect it everywhere:

-- ---------------------------------------------------------------------------
-- 1. A person who sets the time has announced it.
-- ---------------------------------------------------------------------------
-- A manager who edited the start of such a concert (the edit form, or
-- postpone_event) left time_tbc = true behind: the app kept saying «Hora por
-- confirmar» over the hour they had just typed, and nothing could clear it
-- (the scraper leaves a start a manager locked alone). And one who cleared the
-- flag without moving the start («20:00 is right») was undone by the next
-- scrape, because the start was not locked.
--
-- For updates made by a signed-in person (auth.uid() is not null; the scraper
-- and other services have none):
--   - the start changes and the flag was on → the flag goes off;
--   - the flag goes off → 'starts_at' joins manager_locked_fields, so the
--     scraper neither moves the start nor marks it «sin hora» again
--     (upsertEvents.ts: timeUpdates skips a locked start).
-- Runs after events_protect_manager_edits (triggers fire by name), which
-- rebuilds manager_locked_fields.

create or replace function public.events_time_set_by_person()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not old.time_tbc then
    return new;
  end if;
  if new.starts_at is distinct from old.starts_at then
    new.time_tbc := false;
  end if;
  if not new.time_tbc and not ('starts_at' = any(coalesce(new.manager_locked_fields, '{}'))) then
    new.manager_locked_fields := array(
      select distinct field
      from unnest(coalesce(new.manager_locked_fields, '{}') || array['starts_at']) as field
      order by field
    );
  end if;
  return new;
end;
$$;

revoke all on function public.events_time_set_by_person() from public;

drop trigger if exists events_time_set_by_person on public.events;
create trigger events_time_set_by_person
  before update on public.events
  for each row execute function public.events_time_set_by_person();

-- ---------------------------------------------------------------------------
-- 2. The search says which concerts have no time yet.
-- ---------------------------------------------------------------------------
-- search_all returned starts_at alone, so a result read «sáb 20:00» for a
-- concert whose time nobody knows. One more column at the end, time_tbc
-- (false for artists, venues and people). The return type changes, so the
-- function is dropped and created again in this transaction; the body is the
-- one of 20261230140000_search_typo_tolerance.sql with that column carried
-- through. Apps already installed ignore the extra column.

drop function if exists public.search_all(text, integer, text[]);

create or replace function public.search_all(
  p_query text,
  p_limit integer default 6,
  p_kinds text[] default null
)
returns table (
  kind text,
  id uuid,
  title text,
  subtitle text,
  city text,
  image_url text,
  starts_at timestamptz,
  upcoming integer,
  score real,
  pos integer,
  time_tbc boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  with params as materialized (
    select s.q,
           pg_catalog.string_to_array(s.q, ' ') as words,
           pg_catalog.strpos(s.q, ' ') > 0 as several,
           pg_catalog.length(s.q) >= 4 as fuzzy,
           least(greatest(coalesce(p_limit, 6), 1), 30) as lim,
           (select auth.uid()) as viewer
    from (select pg_catalog.left(public.search_normalize(p_query), 60) as q) s
    where pg_catalog.length(s.q) >= 2
  ),
  -- One pass over the artists serves both their own results and the concerts
  -- they play: those that answer the query, or (several words) one of them,
  -- typos included.
  artist_scan as materialized (
    select a.id, a.name, a.genres, a.city, a.image_url, n.name as norm, t.tier
    from params p
    cross join public.artists a
    cross join lateral (select public.search_normalize(a.name) as name offset 0) n
    cross join lateral (select public.search_tier(n.name, p.q) as tier offset 0) t
    where (p_kinds is null or p_kinds && array['artist', 'event'])
      and a.status = 'published'
      and (t.tier > 0 or (p.several and exists (
        select 1 from pg_catalog.unnest(p.words) w
        where pg_catalog.strpos(' ' || n.name, ' ' || w) > 0
           or (pg_catalog.strpos(' ' || n.name, ' ' || pg_catalog.left(w, 1)) > 0 and public.search_typo(n.name, w))
      )))
  ),
  venue_scan as materialized (
    select v.id, v.name, v.city, v.image_url, n.name as norm, n.city as norm_city
    from public.venue_places v
    cross join lateral (
      select public.search_normalize(v.name) as name, public.search_normalize(v.city) as city offset 0
    ) n
    where (p_kinds is null or p_kinds && array['venue', 'event'])
      and v.status = 'published'
      and exists (select 1 from params)
  ),
  artist_all as (
    select s.id, s.name, s.genres, s.city, s.image_url, s.tier,
           (s.tier + 10 * extensions.similarity(s.norm, p.q))::real as score
    from params p
    cross join artist_scan s
    where (p_kinds is null or 'artist' = any (p_kinds)) and s.tier > 0
  ),
  venue_all as (
    select v.id, v.name, v.city, v.image_url, t.tier,
           (t.tier + 10 * extensions.similarity(v.norm, p.q))::real as score
    from params p
    cross join venue_scan v
    cross join lateral (
      select greatest(
        public.search_tier(v.norm, p.q),
        case when v.norm_city = p.q then 35 when pg_catalog.starts_with(v.norm_city, p.q) then 30 else 0 end,
        -- «apolo barcelona»: every word starts a word of the name or the city.
        case when p.several and not exists (
          select 1 from pg_catalog.unnest(p.words) w
          where pg_catalog.strpos(' ' || v.norm || ' ' || v.norm_city, ' ' || w) = 0
        ) then 25 else 0 end
      ) as tier
      offset 0
    ) x
    cross join lateral (
      -- Nothing so far: every word starts, or is a typo away from, a word
      -- of the name or the city («madird», «malandr sevlla»).
      select case
        when x.tier > 0 then x.tier
        when p.fuzzy and public.search_typo(v.norm || ' ' || v.norm_city, p.q) then 18
        else 0
      end as tier
      offset 0
    ) t
    where (p_kinds is null or 'venue' = any (p_kinds)) and t.tier > 0
  ),
  -- Per concert: the best match among its artists, and their names.
  bill as (
    select ea.event_id, max(s.tier) as tier, pg_catalog.string_agg(s.norm, ' ') as names
    from artist_scan s
    join public.event_artists ea on ea.artist_id = s.id
    where (p_kinds is null or 'event' = any (p_kinds))
    group by ea.event_id
  ),
  event_all as (
    select e.id, e.name, e.starts_at, e.time_tbc, coalesce(e.city, v.city) as city, v.name as venue_name, t.tier
    from params p
    cross join public.events e
    left join venue_scan v on v.id = e.venue_place_id
    left join bill on bill.event_id = e.id
    cross join lateral (
      select public.search_normalize(e.name) as title,
             coalesce(v.norm, '') as venue,
             case when e.city is null then coalesce(v.norm_city, '') else public.search_normalize(e.city) end as city
      offset 0
    ) n
    cross join lateral (
      select n.title || ' ' || coalesce(bill.names, '') || ' ' || n.venue || ' ' || n.city as everything offset 0
    ) f
    cross join lateral (
      select greatest(
        public.search_tier(n.title, p.q),
        coalesce(bill.tier, 0),
        -- A venue's name finds its concerts, a step below the same match on
        -- the title or the bill.
        public.search_tier(n.venue, p.q) - 10,
        case when n.city = p.q then 35 when pg_catalog.starts_with(n.city, p.q) then 30 else 0 end,
        -- «rosalia madrid»: every word starts a word of the title, the bill,
        -- the venue or the city.
        case when p.several and not exists (
          select 1 from pg_catalog.unnest(p.words) w
          where pg_catalog.strpos(' ' || f.everything, ' ' || w) = 0
        ) then 25 else 0 end
      ) as tier
      offset 0
    ) x
    cross join lateral (
      -- Nothing above a typo so far: the same, forgiving typos
      -- («vetsuta madird»).
      select case
        when x.tier >= 18 then x.tier
        when p.fuzzy
          and pg_catalog.strpos(' ' || f.everything, ' ' || pg_catalog.left(p.q, 1)) > 0
          and public.search_typo(f.everything, p.q) then 18
        else x.tier
      end as tier
      offset 0
    ) t
    where (p_kinds is null or 'event' = any (p_kinds))
      and e.status = 'published'
      and e.starts_at >= now() - interval '3 days'
      and t.tier > 0
  ),
  profile_all as (
    select pr.id,
           coalesce(nullif(pg_catalog.btrim(pr.display_name), ''), pr.username::text) as name,
           pr.username::text as username, pr.primary_city, pr.avatar_url, t.tier,
           (t.tier + 10 * greatest(extensions.similarity(n.display, p.q), extensions.similarity(n.handle, p.q)))::real as score
    from params p
    cross join public.profiles pr
    cross join lateral (
      select public.search_normalize(pr.display_name) as display,
             public.search_normalize(pr.username::text) as handle
      offset 0
    ) n
    cross join lateral (
      select greatest(public.search_tier(n.display, p.q), public.search_tier(n.handle, p.q)) as tier offset 0
    ) t
    where (p_kinds is null or 'profile' = any (p_kinds))
      and not pr.is_private
      and t.tier > 0
      and (p.viewer is null or (pr.id <> p.viewer and not public.users_block_each_other(p.viewer, pr.id)))
  ),
  -- Typos (20 and below) only when nothing matches for real: no word of a
  -- name starts with the text (50 and up) in any kind.
  top as (
    select greatest(
      (select max(tier) from artist_all), (select max(tier) from venue_all),
      (select max(tier) from event_all), (select max(tier) from profile_all), 0
    ) >= 50 as strong
  ),
  artist_hits as (
    select m.id, m.name, m.genres, m.city, m.image_url, m.score
    from artist_all m
    where m.tier > 20 or not (select strong from top)
    order by m.score desc, m.name
    limit (select lim from params)
  ),
  venue_hits as (
    select m.id, m.name, m.city, m.image_url, m.score
    from venue_all m
    where m.tier > 20 or not (select strong from top)
    order by m.score desc, m.name
    limit (select lim from params)
  ),
  event_hits as (
    select m.id, m.name, m.starts_at, m.time_tbc, m.city, m.venue_name, m.tier::real as score
    from event_all m
    where m.tier > 20 or not (select strong from top)
    -- Among equals: what is still to come, soonest first; then the last days.
    order by m.tier desc,
             (m.starts_at < now() - interval '6 hours'),
             abs(extract(epoch from (m.starts_at - now()))),
             m.id
    limit (select lim from params)
  ),
  profile_hits as (
    select m.id, m.name, m.username, m.primary_city, m.avatar_url, m.score
    from profile_all m
    where m.tier > 20 or not (select strong from top)
    order by m.score desc, m.name
    limit (select lim from params)
  )
  select 'artist'::text, h.id, h.name,
         nullif(pg_catalog.array_to_string(h.genres[1:2], ' · '), ''),
         h.city, h.image_url, null::timestamptz,
         (select count(*)::integer
          from public.event_artists ea
          join public.events e on e.id = ea.event_id
          where ea.artist_id = h.id and e.status = 'published' and e.starts_at >= now()),
         h.score,
         (row_number() over (order by h.score desc, h.name))::integer,
         false
  from artist_hits h
  union all
  select 'venue'::text, h.id, h.name, null::text, h.city, h.image_url, null::timestamptz,
         (select count(*)::integer
          from public.events e
          where e.venue_place_id = h.id and e.status = 'published' and e.starts_at >= now()),
         h.score,
         (row_number() over (order by h.score desc, h.name))::integer,
         false
  from venue_hits h
  union all
  select 'event'::text, h.id, h.name, h.venue_name, h.city, null::text, h.starts_at, null::integer,
         h.score,
         (row_number() over (
           order by h.score desc,
                    (h.starts_at < now() - interval '6 hours'),
                    abs(extract(epoch from (h.starts_at - now()))),
                    h.id
         ))::integer,
         h.time_tbc
  from event_hits h
  union all
  select 'profile'::text, h.id, h.name, h.username, h.primary_city, h.avatar_url, null::timestamptz, null::integer,
         h.score,
         (row_number() over (order by h.score desc, h.name))::integer,
         false
  from profile_hits h
$$;

revoke all on function public.search_all(text, integer, text[]) from public;
grant execute on function public.search_all(text, integer, text[]) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
