begin;

-- Social proof inside the pages, and what «Amigos» (/amigos) needs, each in
-- one round trip.
--
-- «Amigos» = people you follow (no follow back needed, as friends_going since
-- 20261126001000). What a follower may see of the person they follow:
--
--   * the concerts they marked «Voy» / were at  -> only while their «Tus
--     planes» setting is on (profiles.plans_visibility = 'amigos');
--   * which artists, venues and festivals they follow;
--   * the ♥ they gave to a moment (post_likes was already readable by anyone
--     who can see the moment).
--
-- Never, for anybody: someone who blocked you or whom you blocked, a private
-- profile, or anything at all without a session (every function below is
-- revoked from anon; get_event_page, which anon may call, only reaches the
-- social part with a session).
--
-- follows and event_attendance stay closed in RLS (you read your own rows).
-- The three functions that look at other people's rows are SECURITY DEFINER,
-- start from «the people the caller follows» (followed_people) and return only
-- those people: there is no argument that widens whose data comes back.

-- 1. The people the caller follows, already filtered (blocks either way,
--    private profiles). Every signal below starts here.
--
-- SECURITY INVOKER: called directly it reads the caller's own follows through
-- RLS; called from the definer functions it runs with their rights, which is
-- why the privacy filters are written out instead of left to RLS.
create or replace function public.followed_people()
returns table (
  profile_id uuid,
  subject_id uuid,
  display_name text,
  username text,
  avatar_url text,
  follows_me boolean,
  shares_plans boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    p.id,
    them.id,
    p.display_name,
    p.username::text,
    p.avatar_url,
    exists (
      select 1 from public.follows back
      where back.follower_subject_id = them.id and back.target_subject_id = mine.follower_subject_id
    ),
    p.plans_visibility = 'amigos'
  from public.follows mine
  join public.subjects them on them.id = mine.target_subject_id and them.type = 'user'
  join public.profiles p on p.id = them.profile_id
  where (select auth.uid()) is not null
    and mine.follower_subject_id = (select public.current_user_subject_id())
    and p.id <> (select auth.uid())
    and not p.is_private
    and not public.users_block_each_other(p.id, (select auth.uid()));
$$;

revoke all on function public.followed_people() from public, anon;
grant execute on function public.followed_people() to authenticated, service_role;

-- 2. Concert page: the people you follow who said «Voy» (or were there, once
--    it is over). Unlike friends_going it has no date window, so a past
--    concert answers «Fueron»; same rules otherwise (their «Tus planes»
--    setting, blocks, published concerts only).
create or replace function public.event_friends(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', x.profile_id,
      'subject_id', x.subject_id,
      'display_name', x.display_name,
      'username', x.username,
      'avatar_url', x.avatar_url,
      'follows_me', x.follows_me,
      'status', x.status
    )
    order by x.follows_me desc, x.display_name nulls last, x.username
  ), '[]'::jsonb)
  from (
    select f.*, ea.status::text as status
    from public.followed_people() f
    join public.event_attendance ea
      on ea.profile_id = f.profile_id
     and ea.event_id = p_event_id
     and ea.status in ('going', 'attended')
    join public.events e on e.id = ea.event_id and e.status = 'published'
    where f.shares_plans
    limit 200
  ) x;
$$;

revoke all on function public.event_friends(uuid) from public, anon;
grant execute on function public.event_friends(uuid) to authenticated, service_role;

-- get_event_page carries them: the concert page asks once, and FriendsGoingRow
-- no longer makes its own friends_going call. Same function as 20261230170000
-- plus «friends» (always [] without a session: anon never reaches
-- event_friends, which it may not execute).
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
  v_friends jsonb := '[]'::jsonb;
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
    v_friends := public.event_friends(p_event_id);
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
    ),
    'friends', v_friends
  );
end;
$$;

revoke all on function public.get_event_page(uuid) from public;
grant execute on function public.get_event_page(uuid) to anon, authenticated, service_role;

-- 3. Venue / artist / festival page: how many people follow it, whether the
--    caller does, and which of the people they follow do.
--
-- follows_read only shows your own rows, so the «N seguidores» the venue page
-- counted through RLS was 0 or 1 (your own follow). The total here is a bare
-- number; the names are only people the caller already follows. Not for
-- person subjects: who follows a person is not shown.
create or replace function public.subject_social(p_subject_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (select auth.uid()) is null then null
    when not exists (
      select 1 from public.subjects s
      where s.id = p_subject_id and s.type in ('artist', 'venue', 'festival')
    ) then null
    else jsonb_build_object(
      'followers', (
        select count(*)::integer from public.follows f where f.target_subject_id = p_subject_id
      ),
      'i_follow', exists (
        select 1 from public.follows f
        where f.target_subject_id = p_subject_id
          and f.follower_subject_id = (select public.current_user_subject_id())
      ),
      'friends', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'id', x.profile_id,
            'subject_id', x.subject_id,
            'display_name', x.display_name,
            'username', x.username,
            'avatar_url', x.avatar_url,
            'follows_me', x.follows_me
          )
          order by x.follows_me desc, x.display_name nulls last, x.username
        ), '[]'::jsonb)
        from (
          select fp.*
          from public.followed_people() fp
          join public.follows theirs
            on theirs.follower_subject_id = fp.subject_id
           and theirs.target_subject_id = p_subject_id
          limit 200
        ) x
      )
    )
  end;
$$;

revoke all on function public.subject_social(uuid) from public, anon;
grant execute on function public.subject_social(uuid) to authenticated, service_role;

-- 4. Moments: «Le gusta a Ana y 3 amigos más». For a list of moments, the
--    people the caller follows who gave each a ♥ (newest ♥ first); moments
--    none of them liked are not returned.
--
-- SECURITY INVOKER: post_likes is read through likes_read (the ♥ of a moment
-- you can see), follows through the caller's own rows. One call per list, and
-- the app only makes it when some moment has a ♥ that is not the caller's.
create or replace function public.post_friend_likes(p_post_ids uuid[])
returns table (post_id uuid, friend_count integer, friends jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    l.post_id,
    count(*)::integer,
    jsonb_agg(
      jsonb_build_object(
        'id', f.profile_id,
        'display_name', f.display_name,
        'username', f.username,
        'avatar_url', f.avatar_url
      )
      order by l.created_at desc
    )
  from public.post_likes l
  join public.followed_people() f on f.profile_id = l.profile_id
  where l.post_id = any (p_post_ids[1:300])
  group by l.post_id;
$$;

revoke all on function public.post_friend_likes(uuid[]) from public, anon;
grant execute on function public.post_friend_likes(uuid[]) to authenticated, service_role;

-- 5. «Quizá conozcas»: people the caller does not follow yet, with the reason.
--
--   follows_me     they follow the caller (the caller can already see that);
--   mutual         how many people the caller follows follow them (a number,
--                  no names);
--   shared_events  concerts the caller went to (attendance or own moments)
--                  where they published a moment. Their moments are public and
--                  signed, so this reveals nothing new. Other people's «Voy»
--                  is deliberately NOT a reason: attendance is private until
--                  you follow someone.
--
-- Never: the caller, people already followed, private profiles, blocks either
-- way, profiles without a name.
create or replace function public.people_suggestions(p_limit integer default 12)
returns table (
  profile_id uuid,
  subject_id uuid,
  display_name text,
  username text,
  avatar_url text,
  follows_me boolean,
  mutual integer,
  shared_events integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select (select auth.uid()) as id, (select public.current_user_subject_id()) as subject_id
  ),
  my_follows as (
    select f.target_subject_id as subject_id
    from public.follows f, me
    where f.follower_subject_id = me.subject_id
  ),
  followers as (
    select f.follower_subject_id as subject_id
    from public.follows f, me
    where f.target_subject_id = me.subject_id
  ),
  mutual as (
    select theirs.target_subject_id as subject_id, count(*)::integer as n
    from public.followed_people() fp
    join public.follows theirs on theirs.follower_subject_id = fp.subject_id
    group by theirs.target_subject_id
  ),
  my_events as (
    select ea.event_id
    from public.event_attendance ea, me
    where ea.profile_id = me.id and ea.status in ('going', 'attended')
    union
    select po.event_id
    from public.posts po, me
    where po.author_id = me.id and po.event_id is not null
  ),
  shared as (
    select po.author_id as profile_id, count(distinct po.event_id)::integer as n
    from public.posts po
    join my_events mine on mine.event_id = po.event_id
    join public.events e on e.id = po.event_id and e.status = 'published'
    where po.status = 'published'
      and coalesce(po.source, 'upload') = 'upload'
    group by po.author_id
  )
  select
    p.id,
    s.id,
    p.display_name,
    p.username::text,
    p.avatar_url,
    fl.subject_id is not null,
    coalesce(m.n, 0),
    coalesce(sh.n, 0)
  from me
  join public.subjects s on s.type = 'user' and s.id <> me.subject_id
  join public.profiles p on p.id = s.profile_id
  left join followers fl on fl.subject_id = s.id
  left join mutual m on m.subject_id = s.id
  left join shared sh on sh.profile_id = p.id
  where me.id is not null
    and me.subject_id is not null
    and p.id <> me.id
    and not p.is_private
    and coalesce(nullif(btrim(p.display_name), ''), p.username::text) is not null
    and (fl.subject_id is not null or m.n > 0 or sh.n > 0)
    and not exists (select 1 from my_follows mf where mf.subject_id = s.id)
    and not public.users_block_each_other(p.id, me.id)
  order by (fl.subject_id is not null) desc, coalesce(m.n, 0) desc, coalesce(sh.n, 0) desc, p.display_name nulls last, p.id
  limit least(greatest(coalesce(p_limit, 12), 1), 30);
$$;

revoke all on function public.people_suggestions(integer) from public, anon;
grant execute on function public.people_suggestions(integer) to authenticated, service_role;

-- friends_going (Inicio, a person's profile, /amigos) gets the one rule it
-- lacked next to the functions above: a private profile shows no plans. Same
-- signature and columns as 20261126001000.
create or replace function public.friends_going(
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_friend uuid default null,
  p_event uuid default null
)
returns table (
  event_id uuid,
  starts_at timestamptz,
  friend_id uuid,
  display_name text,
  username text,
  avatar_url text
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select s.id as subject_id
    from public.subjects s
    where s.type = 'user' and s.profile_id = (select auth.uid())
  ),
  followed as (
    select distinct them.profile_id
    from me
    join public.follows mine on mine.follower_subject_id = me.subject_id
    join public.subjects them on them.id = mine.target_subject_id and them.type = 'user'
    where them.profile_id is not null
      and them.profile_id <> (select auth.uid())
  )
  select e.id, e.starts_at, p.id, p.display_name, p.username::text, p.avatar_url
  from followed f
  join public.profiles p on p.id = f.profile_id and p.plans_visibility = 'amigos' and not p.is_private
  join public.event_attendance ea on ea.profile_id = p.id and ea.status = 'going'
  join public.events e on e.id = ea.event_id and e.status = 'published'
  where e.starts_at >= coalesce(p_from, now() - interval '6 hours')
    and e.starts_at <= coalesce(p_to, now() + interval '120 days')
    and (p_friend is null or p.id = p_friend)
    and (p_event is null or e.id = p_event)
    and not exists (
      select 1 from public.user_blocks b
      where (b.blocker_id = (select auth.uid()) and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = (select auth.uid()))
    )
  order by e.starts_at, p.display_name
  limit 500;
$$;

revoke all on function public.friends_going(timestamptz, timestamptz, uuid, uuid) from public, anon;
grant execute on function public.friends_going(timestamptz, timestamptz, uuid, uuid) to authenticated;

-- 6. /amigos in one request: your people (both directions, with the
--    relation), the upcoming concerts the people you follow are going to with
--    their cards, which of those you are going to as well, and suggestions.
--
-- SECURITY INVOKER: it only composes. Your own follows and attendance come
-- through RLS; other people's plans through friends_going, suggestions through
-- people_suggestions (each checks its own rules).
create or replace function public.get_amigos_page()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with me as (
    select (select auth.uid()) as id, (select public.current_user_subject_id()) as subject_id
  ),
  relations as (
    select
      case when f.follower_subject_id = me.subject_id then f.target_subject_id else f.follower_subject_id end as subject_id,
      bool_or(f.follower_subject_id = me.subject_id) as i_follow,
      bool_or(f.target_subject_id = me.subject_id) as follows_me
    from public.follows f, me
    where f.follower_subject_id = me.subject_id or f.target_subject_id = me.subject_id
    group by 1
  ),
  people as (
    select s.id as subject_id, p.id, p.display_name, p.username::text as username, p.avatar_url, r.i_follow, r.follows_me
    from relations r
    join public.subjects s on s.id = r.subject_id and s.type = 'user'
    join public.profiles p on p.id = s.profile_id
    cross join me
    where p.id <> me.id
      and not p.is_private
      and not public.users_block_each_other(p.id, me.id)
    order by (r.i_follow and r.follows_me) desc, r.i_follow desc, p.display_name nulls last
    limit 500
  ),
  going as (
    select fg.event_id, fg.starts_at, fg.friend_id, fg.display_name, fg.username, fg.avatar_url
    from public.friends_going(now() - interval '6 hours', null, null, null) fg
  ),
  mine as (
    select ea.event_id
    from public.event_attendance ea, me
    where ea.profile_id = me.id
      and ea.status = 'going'
      and ea.event_id in (select event_id from going)
  )
  select jsonb_build_object(
    'people', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from people x),
    'going', (select coalesce(jsonb_agg(to_jsonb(x) order by x.starts_at, x.display_name), '[]'::jsonb) from going x),
    'my_going', (select coalesce(jsonb_agg(x.event_id), '[]'::jsonb) from mine x),
    'events', public.event_cards_json(array(select distinct event_id from going)),
    'suggestions', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from public.people_suggestions(12) x)
  );
$$;

revoke all on function public.get_amigos_page() from public, anon;
grant execute on function public.get_amigos_page() to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
