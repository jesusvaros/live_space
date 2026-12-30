begin;

-- «Actividad»: one place that says what happened around you since the last
-- time you looked, so there is a reason to open the app between concerts.
--
--   follow  someone started following you
--   like    someone liked a moment of yours            (one row per moment)
--   going   people you follow marked «Voy»             (one row per concert)
--   moment  someone you follow uploaded moments        (one row per person and concert)
--   crowd   the public uploaded moments of a concert you went to (one row per concert)
--
-- Nothing is written when those things happen: the list is read from the
-- tables that already hold them (follows, post_likes, event_attendance,
-- posts), so there is no new way to send anything to anybody and nothing to
-- clean up. The only new data is when you last opened the list.
--
-- Privacy, the same rules as the rest of the app:
--   * blocks in either direction hide the person everywhere here;
--   * a private profile never appears;
--   * «Voy» only of people you follow who share their plans
--     (plans_visibility = 'amigos', what friends_going() checks) and only for
--     published concerts still to come;
--   * moments only if published (a reported or archived moment drops out).
--
-- SECURITY DEFINER because attendance and likes are not readable row by row;
-- every read is tied to auth.uid() and the function returns nothing without a
-- session.

create table if not exists public.activity_state (
  profile_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  seen_at timestamptz not null default now()
);

comment on table public.activity_state is
  'When each person last opened «Actividad». Written by mark_activity_seen(); owners read their row.';

alter table public.activity_state enable row level security;

drop policy if exists activity_state_read_own on public.activity_state;
create policy activity_state_read_own on public.activity_state for select to authenticated
  using (profile_id = (select auth.uid()));

revoke all on public.activity_state from public, anon, authenticated;
grant select on public.activity_state to authenticated;
grant all on public.activity_state to service_role;

create or replace function public.mark_activity_seen()
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_now timestamptz := now();
begin
  if v_me is null then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;
  insert into public.activity_state (profile_id, seen_at)
  values (v_me, v_now)
  on conflict (profile_id) do update set seen_at = excluded.seen_at;
  return v_now;
end;
$$;

comment on function public.mark_activity_seen() is
  'Marks «Actividad» as read for the caller. Only acts on auth.uid().';

create or replace function public.get_activity(p_limit integer default 40)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_subject uuid;
  v_seen timestamptz;
  v_limit integer := least(greatest(coalesce(p_limit, 40), 1), 100);
  v_items jsonb;
  v_event_ids uuid[];
begin
  if v_me is null then
    return jsonb_build_object('seen_at', null, 'items', '[]'::jsonb, 'events', '[]'::jsonb);
  end if;

  select s.id into v_subject
  from public.subjects s
  where s.type = 'user' and s.profile_id = v_me;

  select a.seen_at into v_seen
  from public.activity_state a
  where a.profile_id = v_me;

  with blocked as (
    select b.blocked_id as id from public.user_blocks b where b.blocker_id = v_me
    union
    select b.blocker_id from public.user_blocks b where b.blocked_id = v_me
  ),
  -- People I follow (not blocked, not private).
  following as (
    select them.profile_id as id
    from public.follows f
    join public.subjects them on them.id = f.target_subject_id and them.type = 'user'
    join public.profiles p on p.id = them.profile_id and not p.is_private
    where f.follower_subject_id = v_subject
      and them.profile_id <> v_me
      and them.profile_id not in (select id from blocked)
  ),
  -- Concerts I was at: «Voy»/«Fui» or something uploaded.
  mine as (
    select ea.event_id
    from public.event_attendance ea
    where ea.profile_id = v_me and ea.status in ('going', 'attended')
    union
    select po.event_id
    from public.posts po
    where po.author_id = v_me and po.status <> 'archived'
  ),
  raw as (
    select 'follow'::text as kind, f.created_at as at, s.profile_id as actor, null::uuid as event_id, null::uuid as post_id
    from public.follows f
    join public.subjects s on s.id = f.follower_subject_id and s.type = 'user'
    join public.profiles p on p.id = s.profile_id and not p.is_private
    where f.target_subject_id = v_subject
      and f.created_at >= now() - interval '30 days'
      and s.profile_id not in (select id from blocked)

    union all

    select 'like', l.created_at, l.profile_id, po.event_id, po.id
    from public.posts po
    join public.post_likes l on l.post_id = po.id
    join public.profiles p on p.id = l.profile_id and not p.is_private
    where po.author_id = v_me
      and po.status = 'published'
      and l.profile_id <> v_me
      and l.created_at >= now() - interval '30 days'
      and l.profile_id not in (select id from blocked)

    union all

    select 'going', ea.updated_at, ea.profile_id, ea.event_id, null::uuid
    from following fo
    join public.profiles p on p.id = fo.id and p.plans_visibility = 'amigos'
    join public.event_attendance ea on ea.profile_id = fo.id and ea.status = 'going'
    join public.events e on e.id = ea.event_id and e.status = 'published'
    where ea.updated_at >= now() - interval '30 days'
      and e.starts_at >= now() - interval '6 hours'

    union all

    select 'moment', po.created_at, po.author_id, po.event_id, po.id
    from following fo
    join public.posts po on po.author_id = fo.id
    join public.events e on e.id = po.event_id and e.status = 'published'
    where po.status = 'published'
      and po.source = 'upload'
      and po.created_at >= now() - interval '14 days'

    union all

    select 'crowd', po.created_at, po.author_id, po.event_id, po.id
    from mine
    join public.events e on e.id = mine.event_id and e.status = 'published' and e.starts_at >= now() - interval '45 days'
    join public.posts po on po.event_id = mine.event_id
    join public.profiles p on p.id = po.author_id and not p.is_private
    where po.status = 'published'
      and po.source = 'upload'
      and po.author_id <> v_me
      and po.created_at >= now() - interval '14 days'
      and po.author_id not in (select id from blocked)
      and po.author_id not in (select id from following)
  ),
  grouped as (
    select
      r.kind,
      case r.kind
        when 'follow' then r.actor::text
        when 'like' then r.post_id::text
        when 'moment' then r.actor::text || ':' || r.event_id::text
        else r.event_id::text
      end as grp,
      max(r.at) as at,
      count(*)::integer as n,
      count(distinct r.actor)::integer as actor_count,
      array_agg(r.actor order by r.at desc) as actors,
      (array_agg(r.post_id order by r.at desc))[1] as post_id,
      (array_agg(r.event_id order by r.at desc))[1] as event_id
    from raw r
    group by 1, 2
  ),
  latest as (
    select g.* from grouped g order by g.at desc limit v_limit
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'kind', l.kind,
        'key', l.kind || ':' || l.grp,
        'at', l.at,
        'count', l.n,
        'actor_count', l.actor_count,
        'actors', (
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'id', p.id,
              'subject_id', s.id,
              'display_name', p.display_name,
              'username', p.username,
              'avatar_url', p.avatar_url
            ) order by firsts.pos
          ), '[]'::jsonb)
          from (
            select u.actor, min(u.pos) as pos
            from unnest(l.actors) with ordinality as u(actor, pos)
            group by u.actor
            order by min(u.pos)
            limit 3
          ) firsts
          join public.profiles p on p.id = firsts.actor
          left join public.subjects s on s.profile_id = p.id and s.type = 'user'
        ),
        'event_id', l.event_id,
        'post_id', l.post_id,
        'thumb', (
          select coalesce(m.thumbnail_url, po.external_thumbnail_url, case when m.resource_type = 'image' then m.secure_url end)
          from public.posts po
          left join public.media_assets m on m.id = po.media_asset_id
          where po.id = l.post_id
        ),
        -- follow: do I follow them back already?
        'i_follow', case when l.kind = 'follow' then exists (
          select 1
          from public.follows back
          join public.subjects them on them.id = back.target_subject_id
          where back.follower_subject_id = v_subject and them.profile_id = l.actors[1]
        ) else null end,
        -- going: am I going too? («Ana también va»)
        'i_go', case when l.kind = 'going' then exists (
          select 1 from public.event_attendance ea
          where ea.event_id = l.event_id and ea.profile_id = v_me and ea.status = 'going'
        ) else null end
      ) order by l.at desc
    ), '[]'::jsonb),
    coalesce(array_agg(distinct l.event_id) filter (where l.event_id is not null), '{}'::uuid[])
  into v_items, v_event_ids
  from latest l;

  return jsonb_build_object(
    'seen_at', v_seen,
    'items', v_items,
    'events', public.event_cards_json(v_event_ids)
  );
end;
$$;

comment on function public.get_activity(integer) is
  '«Actividad» of the caller: new followers, likes on their moments, «Voy» and moments of people they follow, and public moments of concerts they went to. Respects blocks, private profiles and plans_visibility.';

revoke all on function public.mark_activity_seen() from public, anon;
grant execute on function public.mark_activity_seen() to authenticated;
revoke all on function public.get_activity(integer) from public, anon;
grant execute on function public.get_activity(integer) to authenticated;

commit;

notify pgrst, 'reload schema';
