begin;

-- Explorar's search in one round trip: artists, venues, concerts and people.
--
-- Before, the search bar only looked at artists and venues, each with
-- `name ilike %q%` (accents had to match, no ranking, «rosalia» did not find
-- «Rosalía») and the text went raw into a PostgREST `.or()` filter. Now:
--
--   search_all(p_query, p_limit, p_kinds)
--     → kind, id, title, subtitle, city, image_url, starts_at, upcoming, score, pos
--
--   kind      'artist' | 'venue' | 'event' | 'profile'
--   title     the name (people: display name, else username)
--   subtitle  artist: its first two styles · venue: null · event: the venue's
--             name · profile: its username
--   city      artist's / venue's / concert's city, profile's primary city
--   image_url the artist's or venue's own image (artists.image_url,
--             venue_places.image_url: never a fan photo), a person's avatar;
--             null for concerts (the app draws the day and the month)
--   starts_at concerts only
--   upcoming  artists and venues: published concerts still to come
--   score     0–110, comparable between kinds (the app puts the kind with
--             the best match first)
--   pos       order inside its kind, from 1
--
-- Matching is on text without accents, case or punctuation
-- (search_normalize: unaccent + lower). Ranking, best first (search_tier):
--   100 the whole name · 80 the name starts with it · 60 a word of the name
--   starts with it · 40 inside a word · 20 a typo away (pg_trgm
--   word_similarity ≥ 0.55, queries of 4+ letters, same first letter)
-- and, among equals, the closest name (pg_trgm similarity). Venues are also
-- found by city, and concerts by title, artist on the bill, venue or city
-- («rosalia madrid» works: every word must start a word of one of them);
-- among equal concerts the soonest first. Concerts: from three days ago on.
--
-- SECURITY INVOKER: every row comes through the caller's RLS, as the queries
-- this replaces, so nothing can be found here that could not be read already
-- (private profiles and unpublished artists, venues and concerts stay out).
-- On top of RLS it only narrows: published rows, never yourself, and never
-- someone blocked in either direction (users_block_each_other). Only the
-- public columns above leave: no email (not in profiles), bio or links.
--
-- No trigram indexes on purpose. Under RLS, Postgres only lets leakproof
-- operators into an index scan, and LIKE / pg_trgm's are not: for the app's
-- roles a GIN index on the normalized names would never be used (checked with
-- EXPLAIN as `authenticated`). The tables are small (≈3 000 artists, ≈2 000
-- concerts to come, ≈100 venues): the whole search takes a few milliseconds
-- as it is. The day that is not enough, the way is a SECURITY DEFINER search
-- with the indexes, at the cost of repeating the policies by hand.

create extension if not exists unaccent with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- «Depresión Sonora», «G.B.H.» → «depresion sonora», «g b h». Plain SQL with
-- no SET clause so the planner inlines it (thousands of calls per search).
create or replace function public.search_normalize(p_text text)
returns text
language sql
stable
parallel safe
as $$
  select pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.lower(extensions.unaccent('extensions.unaccent'::pg_catalog.regdictionary, coalesce(p_text, ''))),
    '[^[:alnum:]]+', ' ', 'g'
  ))
$$;

-- How well a normalized name answers a normalized query; 0 = it does not.
-- The typo check (the dear one) only runs for names with a word that starts
-- with the query's first letter.
create or replace function public.search_tier(p_name text, p_query text)
returns integer
language sql
immutable
parallel safe
as $$
  select case
    when p_query = '' or p_name = '' then 0
    when p_name = p_query then 100
    when pg_catalog.starts_with(p_name, p_query) then 80
    when pg_catalog.strpos(' ' || p_name, ' ' || p_query) > 0 then 60
    when pg_catalog.strpos(p_name, p_query) > 0 then 40
    when pg_catalog.length(p_query) >= 4
      and pg_catalog.strpos(' ' || p_name, ' ' || pg_catalog.left(p_query, 1)) > 0
      and extensions.word_similarity(p_query, p_name) >= 0.55 then 20
    else 0
  end
$$;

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
  pos integer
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
           least(greatest(coalesce(p_limit, 6), 1), 30) as lim,
           (select auth.uid()) as viewer
    from (select pg_catalog.left(public.search_normalize(p_query), 60) as q) s
    where pg_catalog.length(s.q) >= 2
  ),
  -- One pass over the artists serves both their own results and the concerts
  -- they play: those that answer the query, or (several words) one of them.
  artist_scan as materialized (
    select a.id, a.name, a.genres, a.city, a.image_url, n.name as norm, t.tier
    from params p
    cross join public.artists a
    cross join lateral (select public.search_normalize(a.name) as name offset 0) n
    cross join lateral (select public.search_tier(n.name, p.q) as tier offset 0) t
    where (p_kinds is null or p_kinds && array['artist', 'event'])
      and a.status = 'published'
      and (t.tier > 0 or (p.several and exists (
        select 1 from pg_catalog.unnest(p.words) w where pg_catalog.strpos(' ' || n.name, ' ' || w) > 0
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
  artist_hits as (
    select s.id, s.name, s.genres, s.city, s.image_url,
           (s.tier + 10 * extensions.similarity(s.norm, p.q))::real as score
    from params p
    cross join artist_scan s
    where (p_kinds is null or 'artist' = any (p_kinds)) and s.tier > 0
    order by score desc, s.name
    limit (select lim from params)
  ),
  venue_hits as (
    select v.id, v.name, v.city, v.image_url,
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
    ) t
    where (p_kinds is null or 'venue' = any (p_kinds)) and t.tier > 0
    order by score desc, v.name
    limit (select lim from params)
  ),
  -- Per concert: the best match among its artists, and their names.
  bill as (
    select ea.event_id, max(s.tier) as tier, pg_catalog.string_agg(s.norm, ' ') as names
    from artist_scan s
    join public.event_artists ea on ea.artist_id = s.id
    where (p_kinds is null or 'event' = any (p_kinds))
    group by ea.event_id
  ),
  event_hits as (
    select e.id, e.name, e.starts_at, coalesce(e.city, v.city) as city, v.name as venue_name,
           t.tier::real as score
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
          where pg_catalog.strpos(
            ' ' || n.title || ' ' || coalesce(bill.names, '') || ' ' || n.venue || ' ' || n.city, ' ' || w
          ) = 0
        ) then 25 else 0 end
      ) as tier
      offset 0
    ) t
    where (p_kinds is null or 'event' = any (p_kinds))
      and e.status = 'published'
      and e.starts_at >= now() - interval '3 days'
      and t.tier > 0
    -- Among equals: what is still to come, soonest first; then the last days.
    order by t.tier desc,
             (e.starts_at < now() - interval '6 hours'),
             abs(extract(epoch from (e.starts_at - now()))),
             e.id
    limit (select lim from params)
  ),
  profile_hits as (
    select pr.id,
           coalesce(nullif(pg_catalog.btrim(pr.display_name), ''), pr.username::text) as name,
           pr.username::text as username, pr.primary_city, pr.avatar_url,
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
    order by score desc, name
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
         (row_number() over (order by h.score desc, h.name))::integer
  from artist_hits h
  union all
  select 'venue'::text, h.id, h.name, null::text, h.city, h.image_url, null::timestamptz,
         (select count(*)::integer
          from public.events e
          where e.venue_place_id = h.id and e.status = 'published' and e.starts_at >= now()),
         h.score,
         (row_number() over (order by h.score desc, h.name))::integer
  from venue_hits h
  union all
  select 'event'::text, h.id, h.name, h.venue_name, h.city, null::text, h.starts_at, null::integer,
         h.score,
         (row_number() over (
           order by h.score desc,
                    (h.starts_at < now() - interval '6 hours'),
                    abs(extract(epoch from (h.starts_at - now()))),
                    h.id
         ))::integer
  from event_hits h
  union all
  select 'profile'::text, h.id, h.name, h.username, h.primary_city, h.avatar_url, null::timestamptz, null::integer,
         h.score,
         (row_number() over (order by h.score desc, h.name))::integer
  from profile_hits h
$$;

revoke all on function public.search_normalize(text) from public;
revoke all on function public.search_tier(text, text) from public;
revoke all on function public.search_all(text, integer, text[]) from public;
grant execute on function public.search_normalize(text) to anon, authenticated, service_role;
grant execute on function public.search_tier(text, text) to anon, authenticated, service_role;
grant execute on function public.search_all(text, integer, text[]) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
