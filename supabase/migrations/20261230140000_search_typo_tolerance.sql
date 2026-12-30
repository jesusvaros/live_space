begin;

-- Explorar's search forgives typos word by word.
--
-- search_all (20261230101700) already let a typo through when pg_trgm's
-- word_similarity of the whole text was 0.55 or more: «depresoin» found
-- «Depresión Sonora», but two letters swapped in a short name did not reach
-- it («vetsuta» against «Vetusta Morla»: 0.38), and lowering the bar for
-- everything brings noise. Now, on top of that, each word of the text is
-- compared with each word of the name (search_typo):
--
--   · words of 4 to 7 letters forgive 1 slip, of 8 or more 2; shorter ones
--     («sol», «la») forgive nothing: they must start a word of the name.
--     (Two slips in 7 letters was tried on the real catalogue and was noise:
--     «rosalai» brought «Rosana», «malandr» brought «Malánima»);
--   · a slip is a letter missing, extra or wrong, or two neighbours swapped
--     («vetsuta»: one slip, not two; at most one swap per word);
--   · the first letter must be right (same guard as before: it is what keeps
--     the noise, and the cost, down);
--   · words of 5 or more letters are also compared with the beginning of
--     longer words, so it works while typing («vetsu», «malandr»);
--   · with several words, each one must start a word of the name or be a
--     typo away from one, in any order («vetsuta morla», «morla vetusta»).
--
-- Nothing is left out of the comparison: «sala», «teatro» and the like count
-- as any other word.
--
-- Ranking: a typo stays at the bottom (search_tier 20, as before; 18 when it
-- is in a concert's venue or city, in a venue's city, or it takes several
-- fields to explain the text), and typos only show when nothing at all
-- matches for real (a word of a name starting with the text: 50 or more, in
-- any of the kinds asked for). So «rosa» lists what starts with «rosa» and
-- no neighbours, «sola» does not bring every «Sala», and «rosalai» still
-- finds «Rosalía».
--
-- Same signature, columns, grants and SECURITY INVOKER as before: RLS decides
-- what can be found. Still no indexes (see 20261230101700): the edit distance
-- only runs for names with a word that starts with the same letter.

create extension if not exists fuzzystrmatch with schema extensions;

-- Is every word of p_query the start of a word of p_name, or a typo away
-- from one? Both already normalized (search_normalize). True also when no
-- word needs forgiving: callers ask only after the exact checks failed.
-- plpgsql: it loops, and with short-circuits it is several times cheaper
-- than the same in SQL. No SET clause (it would cost on each of thousands of
-- calls): every function is schema-qualified instead.
create or replace function public.search_typo(p_name text, p_query text)
returns boolean
language plpgsql
immutable
parallel safe
as $$
declare
  v_names text[];
  v_word text;
  v_name text;
  v_target text;
  v_swapped text;
  v_len integer;
  v_name_len integer;
  v_max integer;
  v_dist integer;
  v_cut integer;
  v_hit boolean;
begin
  if p_query is null or p_name is null or p_query = '' or p_name = '' then
    return false;
  end if;

  foreach v_word in array pg_catalog.string_to_array(p_query, ' ') loop
    continue when pg_catalog.strpos(' ' || p_name, ' ' || v_word) > 0;

    v_len := pg_catalog.length(v_word);
    if v_len < 4 then
      return false;
    end if;
    v_max := case when v_len >= 8 then 2 else 1 end;
    if v_names is null then
      v_names := pg_catalog.string_to_array(p_name, ' ');
    end if;

    v_hit := false;
    <<names>>
    foreach v_name in array v_names loop
      v_name_len := pg_catalog.length(v_name);
      continue when v_name_len < v_len - v_max
        or pg_catalog.left(v_name, 1) <> pg_catalog.left(v_word, 1);

      -- v_cut 0: the whole word. Then, for words of 5+ letters, the beginning
      -- of a longer word (still typing): as long as the text, one letter
      -- longer (a letter is missing) or, from 6 letters, one shorter (one too
      -- many).
      for v_cut in 0..3 loop
        if v_cut = 0 then
          continue when v_name_len > v_len + v_max;
          v_target := v_name;
        else
          exit when v_len < 5;
          continue when v_cut = 3 and v_len < 6;
          v_dist := case v_cut when 1 then v_len when 2 then v_len + 1 else v_len - 1 end;
          continue when v_name_len <= v_dist;
          v_target := pg_catalog.left(v_name, v_dist);
        end if;

        v_dist := extensions.levenshtein_less_equal(v_word, v_target, v_max + 1);
        if v_dist <= v_max then
          v_hit := true;
          exit names;
        end if;
        -- Levenshtein counts two swapped neighbours as two slips: undo one
        -- swap and see if what is left fits.
        if v_dist = v_max + 1 then
          for i in 1..v_len - 1 loop
            continue when pg_catalog.substr(v_word, i, 1) = pg_catalog.substr(v_word, i + 1, 1);
            v_swapped := pg_catalog.left(v_word, i - 1) || pg_catalog.substr(v_word, i + 1, 1)
              || pg_catalog.substr(v_word, i, 1) || pg_catalog.substr(v_word, i + 2);
            if (v_max = 1 and v_swapped = v_target)
              or (v_max > 1 and extensions.levenshtein_less_equal(v_swapped, v_target, v_max - 1) <= v_max - 1) then
              v_hit := true;
              exit names;
            end if;
          end loop;
        end if;
      end loop;
    end loop;

    if not v_hit then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

-- How well a normalized name answers a normalized query; 0 = it does not.
-- The typo checks (the dear ones) only run for names with a word that starts
-- with the query's first letter. Still a single expression with no subquery,
-- so the planner keeps inlining it.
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
      and (extensions.word_similarity(p_query, p_name) >= 0.55 or public.search_typo(p_name, p_query)) then 20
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
    select e.id, e.name, e.starts_at, coalesce(e.city, v.city) as city, v.name as venue_name, t.tier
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
    select m.id, m.name, m.starts_at, m.city, m.venue_name, m.tier::real as score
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

revoke all on function public.search_typo(text, text) from public;
revoke all on function public.search_tier(text, text) from public;
revoke all on function public.search_all(text, integer, text[]) from public;
grant execute on function public.search_typo(text, text) to anon, authenticated, service_role;
grant execute on function public.search_tier(text, text) to anon, authenticated, service_role;
grant execute on function public.search_all(text, integer, text[]) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
