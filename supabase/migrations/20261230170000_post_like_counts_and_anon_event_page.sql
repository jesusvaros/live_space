begin;

-- 1. ♥ counts wherever a moment is listed.
--
-- The moment viewer shows ♥ with its number, but only the concert page knew
-- the number (it counts post_likes on its own). The grids of a profile, a
-- venue, an artist, a festival and «Lo último del público» read v_post_cards,
-- which did not carry it, so the same moment showed «♥ 3» in one place and a
-- bare heart in another.
--
-- v_post_cards gets two columns at the end (existing columns keep their
-- order, so apps already installed are untouched):
--
--   like_count   how many ♥ the moment has.
--   liked_by_me  whether the caller's own ♥ is among them (false signed out).
--                The app needs it to move the number when you like or unlike
--                without asking again: others = like_count - liked_by_me.
--
-- Both read post_likes through the caller's RLS (the view is security_invoker;
-- likes_read already lets anyone count the likes of a post they can see) and
-- liked_by_me only ever looks at the caller's own row. Each is one probe of
-- post_likes_pkey (post_id, profile_id) per row returned, and a query that
-- does not select them does not pay for them.
--
-- get_profile_page builds its moments from v_post_cards rows (to_jsonb of
-- v.*), so they carry both fields with no change to the function.

create or replace view public.v_post_cards
with (security_invoker = true)
as
select
  timeline.id,
  timeline.user_id,
  timeline.actor_subject_id,
  timeline.event_id,
  timeline.event_offset_ms,
  timeline.performance_artist_id,
  timeline.song_id,
  timeline.song_title,
  timeline.media_url,
  timeline.media_type,
  timeline.thumbnail_url,
  timeline.caption,
  timeline.captured_at,
  timeline.capture_source,
  timeline.created_at,
  timeline.updated_at,
  timeline.resolved_song_id,
  timeline.resolved_song_title,
  timeline.resolved_performer_id,
  timeline.actor_name,
  timeline.actor_image_url,
  timeline.actor_type,
  timeline.profiles,
  timeline.source,
  timeline.external_url,
  timeline.external_id,
  timeline.external_author_handle,
  timeline.external_author_name,
  timeline.external_author_url,
  timeline.external_published_at,
  jsonb_strip_nulls(jsonb_build_object(
    'id', event.id,
    'name', event.name,
    'city', event.city,
    'address', event.address,
    'starts_at', event.starts_at,
    'ends_at', event.ends_at,
    'share_tag', event.share_tag,
    'cover_image_url', event.image_url,
    'venue_place', case
      when venue.id is null then null::jsonb
      else jsonb_build_object(
        'id', venue.id,
        'name', venue.name,
        'city', venue.city,
        'address', venue.address,
        'latitude', venue.latitude,
        'longitude', venue.longitude
      )
    end
  )) as events,
  (
    select count(*)::integer
    from public.post_likes l
    where l.post_id = timeline.id
  ) as like_count,
  exists (
    select 1
    from public.post_likes l
    where l.post_id = timeline.id
      and l.profile_id = (select auth.uid())
  ) as liked_by_me
from public.v_event_posts_with_setlist timeline
join public.events event on event.id = timeline.event_id
left join public.venue_places venue on venue.id = event.venue_place_id;

-- 2. get_event_page for signed-out visitors.
--
-- It was one SQL statement that mentioned event_saves and event_attendance
-- inside «case when auth.uid() is null then null else ... end». Postgres
-- checks table privileges for the whole statement before running any of it,
-- and anon has no SELECT on event_saves, so every signed-out call failed with
-- 42501 and the app fell back to four separate reads.
--
-- Now plpgsql: the personal reads are their own statements, reached only with
-- a session, so anon never touches event_saves / event_attendance and nobody
-- is granted anything new on them. Same arguments, same JSON, still
-- SECURITY INVOKER (every read goes through the caller's RLS).

create or replace function public.get_event_page(p_event_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_viewer uuid := (select auth.uid());
  v_can_manage boolean := false;
  v_my_save boolean := null;
  v_my_attendance text := null;
begin
  if v_viewer is not null then
    v_can_manage := coalesce(public.can_manage_event(p_event_id), false);
    v_my_save := exists (
      select 1 from public.event_saves s
      where s.event_id = p_event_id and s.profile_id = v_viewer
    );
    select a.status::text into v_my_attendance
    from public.event_attendance a
    where a.event_id = p_event_id and a.profile_id = v_viewer
    limit 1;
  end if;

  return jsonb_build_object(
    'setlist', coalesce((
      select jsonb_agg(
        to_jsonb(item)
          || jsonb_build_object(
            'performer', case when performer.id is null then null
              else jsonb_build_object('id', performer.id, 'name', performer.name) end,
            'song', case when song.id is null then null
              else jsonb_build_object('id', song.id, 'title', song.title) end
          )
        order by item.position
      )
      from public.event_setlist_items item
      left join public.artists performer on performer.id = item.artist_id
      left join public.songs song on song.id = item.song_id
      where item.event_id = p_event_id
    ), '[]'::jsonb),
    'schedule', (
      select jsonb_build_object(
        'cancelled_at', e.cancelled_at,
        'cancel_reason', e.cancel_reason,
        'postponed_from', e.postponed_from,
        'date_tbc', e.date_tbc
      )
      from public.events e
      where e.id = p_event_id
    ),
    'can_manage', v_can_manage,
    'my_save', v_my_save,
    'my_attendance', v_my_attendance,
    'moment_count', (
      select count(*) from public.posts p
      where p.event_id = p_event_id and p.status = 'published'
    )
  );
end;
$$;

revoke all on function public.get_event_page(uuid) from public;
grant execute on function public.get_event_page(uuid) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
