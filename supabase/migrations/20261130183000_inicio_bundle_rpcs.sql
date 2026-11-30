begin;

-- Inicio in two requests instead of ~30.
--
-- A signed-in cold open of Inicio fired 28–32 requests up to four levels deep
-- (event_attendance three times, event_saves three times, the same concert
-- cards four times with overlapping ids). On a slow link they queued behind
-- each other and hit the 20 s timeout. Now:
--
--   get_inicio_public(p_from, p_to, p_city)  → { cities, events, festivals }
--   get_inicio_personal(p_from, p_to)        → everything about the viewer
--
-- The concert cards are the list shape the app already maps (mapEventCard),
-- without what lists never show: description, source_url, updated_at,
-- timezone and room. The concert page reads the full row by id when it opens.
-- created_at stays: «Lo que sigues» marks recent concerts as «Nuevo».
--
-- Posters are the concert's own (events.image_url / poster_*), never a fan
-- photo; artists and venues carry their own image_url.
--
-- security invoker everywhere: every row is read through the caller's RLS,
-- exactly as the PostgREST selects it replaces. friends_going() keeps its own
-- rules (following someone is enough to see their «Voy», their «Tus planes»
-- setting, blocks). Additive only: the old functions and tables are untouched.

-- Concert cards for a set of ids, soonest first. Published concerts only.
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

-- Inicio for anyone: the city picker, the city's concerts in the window and
-- the upcoming festivals. p_city matches the event's city in any case (the
-- same rule as the app's ilike); null or empty means every city.
create or replace function public.get_inicio_public(p_from timestamptz, p_to timestamptz, p_city text default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'cities', (
      select coalesce(jsonb_agg(to_jsonb(c) order by c.event_count desc, c.city), '[]'::jsonb)
      from public.get_upcoming_cities(p_from, p_to) c
    ),
    'events', public.event_cards_json(array(
      select e.id
      from public.events e
      where e.status = 'published'
        and e.starts_at >= p_from
        and e.starts_at <= p_to
        and (
          nullif(btrim(p_city), '') is null
          or e.city ilike replace(replace(replace(btrim(p_city), '\', '\\'), '%', '\%'), '_', '\_')
        )
    )),
    'festivals', (
      select coalesce(jsonb_agg(to_jsonb(f) order by f.starts_on), '[]'::jsonb)
      from (
        select
          vf.festival_id, vf.subject_id, vf.name, vf.edition_year, vf.starts_on, vf.ends_on, vf.city,
          vf.venue_place_id, vf.description, vf.website_url, vf.instagram_url, vf.cover_image_url,
          vf.cover_credit, vf.set_count
        from public.v_subject_festivals vf
        where vf.status = 'published'
          and vf.ends_on >= (now() at time zone 'Europe/Madrid')::date
        order by vf.starts_on
        limit 12
      ) f
    )
  );
$$;

-- Inicio for the signed-in viewer, all of it about them:
--   attendance      their «Voy» / «Estuve» (newest 200)
--   saves           concerts they saved
--   follows         subject ids they follow (any kind)
--   artists/venues/festivals  the followed ones, with name and picture
--   people          the people they follow
--   friends_going   upcoming «Voy» of people they follow (friends_going rules)
--   post_event_ids  concerts they uploaded moments to (newest 300)
--   followed_event_ids  concerts in the window of what they follow, any city
--   events          one card per concert referenced above
create or replace function public.get_inicio_personal(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with me as (
    select s.id as subject_id
    from public.subjects s
    where s.type = 'user' and s.profile_id = (select auth.uid())
  ),
  attendance as (
    select ea.event_id, ea.status, ea.created_at
    from public.event_attendance ea
    where ea.profile_id = (select auth.uid())
      and ea.status in ('going', 'attended')
    order by ea.created_at desc
    limit 200
  ),
  saves as (
    select es.event_id
    from public.event_saves es
    where es.profile_id = (select auth.uid())
    order by es.created_at desc
    limit 500
  ),
  follows as (
    select f.target_subject_id
    from public.follows f
    join me on f.follower_subject_id = me.subject_id
  ),
  artists as (
    select a.subject_id, a.id, a.name, a.city, a.avatar_url
    from public.v_subject_artists a
    where a.subject_id in (select target_subject_id from follows)
  ),
  venues as (
    select v.subject_id, v.id, v.name, v.city, v.photos, v.cover_image_url
    from public.v_subject_venues v
    where v.subject_id in (select target_subject_id from follows)
  ),
  festivals as (
    select fe.subject_id, fe.id, fe.name, fe.city, fe.cover_image_url
    from public.v_subject_festivals fe
    where fe.subject_id in (select target_subject_id from follows)
  ),
  people as (
    select s.id as subject_id, p.id, p.username::text as username, p.display_name, p.avatar_url
    from follows f
    join public.subjects s on s.id = f.target_subject_id and s.type = 'user'
    join public.profiles p on p.id = s.profile_id
    where p.id <> (select auth.uid())
  ),
  friends as (
    select fg.event_id, fg.starts_at, fg.friend_id, fg.display_name, fg.username, fg.avatar_url
    from public.friends_going(p_from, null, null, null) fg
  ),
  posts as (
    select po.event_id
    from public.posts po
    where po.author_id = (select auth.uid())
      and po.event_id is not null
    group by po.event_id
    order by max(po.created_at) desc
    limit 300
  ),
  followed_events as (
    select e.id
    from public.events e
    where e.status = 'published'
      and e.starts_at >= p_from
      and e.starts_at <= p_to
      and (
        e.venue_place_id in (select id from venues)
        or e.festival_id in (select id from festivals)
        or exists (
          select 1 from public.event_artists ea
          where ea.event_id = e.id and ea.artist_id in (select id from artists)
        )
      )
  )
  select jsonb_build_object(
    'attendance', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) from attendance x),
    'saves', (select coalesce(jsonb_agg(x.event_id), '[]'::jsonb) from saves x),
    'follows', (select coalesce(jsonb_agg(x.target_subject_id), '[]'::jsonb) from follows x),
    'artists', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from artists x),
    'venues', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from venues x),
    'festivals', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from festivals x),
    'people', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from people x),
    'friends_going', (select coalesce(jsonb_agg(to_jsonb(x) order by x.starts_at, x.display_name), '[]'::jsonb) from friends x),
    'post_event_ids', (select coalesce(jsonb_agg(x.event_id), '[]'::jsonb) from posts x),
    'followed_event_ids', (select coalesce(jsonb_agg(x.id), '[]'::jsonb) from followed_events x),
    'events', public.event_cards_json(array(
      select event_id from attendance
      union select event_id from saves
      union select event_id from posts
      union select event_id from friends
      union select id from followed_events
    ))
  );
$$;

revoke all on function public.event_cards_json(uuid[]) from public;
grant execute on function public.event_cards_json(uuid[]) to anon, authenticated, service_role;

revoke all on function public.get_inicio_public(timestamptz, timestamptz, text) from public;
grant execute on function public.get_inicio_public(timestamptz, timestamptz, text) to anon, authenticated, service_role;

revoke all on function public.get_inicio_personal(timestamptz, timestamptz) from public, anon;
grant execute on function public.get_inicio_personal(timestamptz, timestamptz) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
