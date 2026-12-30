begin;

-- «Habéis coincidido en 4 conciertos»: on someone's profile, the concerts
-- you were both at and the ones you are both going to.
--
--   shared_concerts(p_profile_id) → event cards (event_cards_json), oldest first
--
-- «I was there» for the caller: their «Voy»/«Fui» or a moment they uploaded.
-- For the other person, only what the caller may already know:
--   * the concerts of their published moments (anyone can see those on their
--     profile);
--   * their «Voy»/«Fui», but only if the caller follows them and they share
--     their plans (plans_visibility = 'amigos') — the gate of friends_going().
-- Nothing at all with a block in either direction, for a private profile, for
-- yourself or without a session. Published concerts only.
--
-- SECURITY DEFINER because attendance is private in RLS; the function only
-- ever answers about auth.uid() and one other person, and returns concerts,
-- never who else was there.

create or replace function public.shared_concerts(p_profile_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_sees_plans boolean := false;
  v_ids uuid[];
begin
  if v_me is null or p_profile_id is null or v_me = p_profile_id then
    return '[]'::jsonb;
  end if;
  if public.users_block_each_other(v_me, p_profile_id) then
    return '[]'::jsonb;
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_profile_id and not p.is_private) then
    return '[]'::jsonb;
  end if;

  v_sees_plans := exists (
    select 1
    from public.follows f
    join public.subjects mine on mine.id = f.follower_subject_id and mine.type = 'user' and mine.profile_id = v_me
    join public.subjects them on them.id = f.target_subject_id and them.type = 'user' and them.profile_id = p_profile_id
    join public.profiles p on p.id = them.profile_id and p.plans_visibility = 'amigos'
  );

  select array_agg(shared.id)
    into v_ids
  from (
    select e.id
    from (
      select ea.event_id
      from public.event_attendance ea
      where ea.profile_id = v_me and ea.status in ('going', 'attended')
      union
      select po.event_id
      from public.posts po
      where po.author_id = v_me and po.status <> 'archived' and po.source = 'upload'
    ) mine
    join (
      select po.event_id
      from public.posts po
      where po.author_id = p_profile_id and po.status = 'published' and po.source = 'upload'
      union
      select ea.event_id
      from public.event_attendance ea
      where v_sees_plans and ea.profile_id = p_profile_id and ea.status in ('going', 'attended')
    ) theirs on theirs.event_id = mine.event_id
    join public.events e on e.id = mine.event_id and e.status = 'published'
    order by e.starts_at desc
    limit 200
  ) shared;

  return public.event_cards_json(coalesce(v_ids, '{}'::uuid[]));
end;
$$;

comment on function public.shared_concerts(uuid) is
  'Concerts the caller and another person were both at or are both going to. Their attendance only counts if the caller follows them and they share their plans; blocks and private profiles return nothing.';

revoke all on function public.shared_concerts(uuid) from public, anon;
grant execute on function public.shared_concerts(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
