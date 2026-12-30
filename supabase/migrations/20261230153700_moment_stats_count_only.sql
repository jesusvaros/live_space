begin;

-- «Conciertos pasados» (artist and venue pages): a concert's card shows only
-- the concert's own image (its poster, else the artist's or the venue's, else
-- the generated one). get_event_moment_stats used to hand out the newest
-- moment's thumbnail too, and the card drew that fan photo next to the
-- concert. A fan's photo is never the image of a concert, an artist, a venue
-- or a festival: moments are seen in the concert's moments, as moments.
--
-- Same signature and columns (apps already installed keep calling it):
-- latest_thumbnail_url stays in the result, always null now, so those builds
-- stop drawing the photo as well. The count is unchanged.
--
-- security invoker: it reads through the caller's RLS, like the view itself.

create or replace function public.get_event_moment_stats(p_event_ids uuid[])
returns table (event_id uuid, moment_count integer, latest_thumbnail_url text)
language sql
stable
security invoker
set search_path = ''
as $$
  with ids as (
    select distinct id from unnest(p_event_ids[1:100]) as id
  )
  select
    t.event_id,
    count(*)::integer as moment_count,
    null::text as latest_thumbnail_url
  from public.v_event_posts_with_setlist t
  join ids on ids.id = t.event_id
  group by t.event_id;
$$;

revoke all on function public.get_event_moment_stats(uuid[]) from public;
grant execute on function public.get_event_moment_stats(uuid[]) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
