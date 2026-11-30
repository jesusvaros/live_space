-- Everything a concert page needs besides the concert card and its moments,
-- in one round trip: setlist, cancelled / postponed state, whether the viewer
-- manages it, the viewer's save and attendance, and how many moments it has.
--
-- SECURITY INVOKER: every read goes through the same RLS as the separate
-- queries it replaces. can_manage uses can_manage_event, the same function
-- the page called before; anonymous viewers get null personal fields.

create or replace function public.get_event_page(p_event_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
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
    'can_manage', case when (select auth.uid()) is null then false
      else coalesce(public.can_manage_event(p_event_id), false) end,
    'my_save', case when (select auth.uid()) is null then null
      else exists (
        select 1 from public.event_saves s
        where s.event_id = p_event_id and s.profile_id = (select auth.uid())
      ) end,
    'my_attendance', case when (select auth.uid()) is null then null
      else (
        select a.status::text from public.event_attendance a
        where a.event_id = p_event_id and a.profile_id = (select auth.uid())
        limit 1
      ) end,
    'moment_count', (
      select count(*) from public.posts p
      where p.event_id = p_event_id and p.status = 'published'
    )
  );
$$;

revoke all on function public.get_event_page(uuid) from public;
grant execute on function public.get_event_page(uuid) to anon, authenticated, service_role;
