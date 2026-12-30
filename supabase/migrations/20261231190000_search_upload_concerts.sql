begin;

-- «Subir»: find the concert you were at by name, whenever it was.
--
-- The upload screen only offered the concerts around the capture time of the
-- photos and videos picked (± a day), and its search looked no further than
-- that same window. Media without a reliable date (a screenshot, a video that
-- came through a chat: both are dated «now») or a concert of weeks ago could
-- not be matched to its concert, so there was nothing to publish to.
-- search_all (Explorar) does not help: it lists concerts from three days ago
-- on, for people looking for plans.
--
-- This one lists concerts that have already started (and tonight's, up to a
-- day ahead), newest first, with no lower bound. Every word typed must start
-- a word of the title, an artist on the bill, the venue or the city
-- («rosalia sevilla», without accents: search_normalize).
--
-- SECURITY INVOKER: rows come through the caller's RLS, exactly what the
-- screen could already read with a date filter. Only ids and dates leave; the
-- app fetches the cards it shows with its usual query.

create or replace function public.search_upload_concerts(p_query text, p_limit integer default 20)
returns table (id uuid, starts_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  with params as (
    select pg_catalog.string_to_array(s.q, ' ') as words
    from (select pg_catalog.left(public.search_normalize(p_query), 60) as q) s
    where pg_catalog.length(s.q) >= 2
  )
  select e.id, e.starts_at
  from params p
  cross join public.events e
  left join public.venue_places v on v.id = e.venue_place_id
  cross join lateral (
    select ' ' || public.search_normalize(
      coalesce(e.name, '') || ' ' || coalesce(v.name, '') || ' ' || coalesce(e.city, v.city, '') || ' ' ||
      coalesce((
        select pg_catalog.string_agg(a.name, ' ')
        from public.event_artists ea
        join public.artists a on a.id = ea.artist_id
        where ea.event_id = e.id
      ), '')
    ) as everything
    offset 0
  ) f
  where e.status = 'published'
    and e.starts_at <= pg_catalog.now() + interval '1 day'
    and not exists (
      select 1 from pg_catalog.unnest(p.words) w
      where pg_catalog.strpos(f.everything, ' ' || w) = 0
    )
  order by e.starts_at desc, e.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
$$;

revoke all on function public.search_upload_concerts(text, integer) from public;
grant execute on function public.search_upload_concerts(text, integer) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
