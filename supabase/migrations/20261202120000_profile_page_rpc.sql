begin;

-- A person's page in one round trip.
--
-- Opening someone's profile fired four requests one after another (profile,
-- follow relation, their moments, the concerts of those moments), then two
-- more (their «Voy» and those concerts' cards) and their photo stats. On a
-- phone network each hop costs a round trip, so even a profile with a single
-- moment sat on the skeleton for seconds. Now:
--
--   get_profile_page(p_profile_id) → { profile, relation, moments, events, plans, stats }
--
--   profile   the columns the app maps (mapProfile) plus subject_id; null when
--             the viewer cannot see it (private profile, RLS).
--   relation  { i_follow, follows_me } for a signed-in viewer looking at
--             someone else; null otherwise.
--   moments   their 60 newest moments, v_post_cards rows (what the app read).
--   events    the cards of those moments' concerts (event_cards_json).
--   plans     the cards of their upcoming «Voy», only through friends_going()
--             (you follow them, their «Tus planes» setting, blocks).
--   stats     get_profile_photo_stats().
--
-- SECURITY INVOKER: every row is read through the caller's RLS, exactly as
-- the separate queries it replaces (posts hide blocked authors both ways,
-- private profiles stay hidden). plpgsql so an anonymous viewer never reaches
-- friends_going(), which anon cannot execute.

create or replace function public.get_profile_page(p_profile_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_viewer uuid := (select auth.uid());
  v_subject uuid;
  v_profile jsonb;
  v_my_subject uuid;
  v_i_follow boolean := false;
  v_relation jsonb := null;
  v_plans jsonb := '[]'::jsonb;
  v_moments jsonb;
  v_event_ids uuid[];
begin
  select s.id,
         jsonb_build_object(
           'id', p.id,
           'username', p.username,
           'display_name', p.display_name,
           'avatar_url', p.avatar_url,
           'bio', p.bio,
           'primary_city', p.primary_city,
           'external_links', p.external_links,
           'app_role', p.app_role,
           'plans_visibility', p.plans_visibility,
           'created_at', p.created_at,
           'updated_at', p.updated_at
         )
    into v_subject, v_profile
  from public.subjects s
  join public.profiles p on p.id = s.profile_id
  where s.profile_id = p_profile_id;

  if v_profile is null then
    return jsonb_build_object('profile', null);
  end if;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at desc), '[]'::jsonb),
         coalesce(array_agg(distinct m.event_id), '{}'::uuid[])
    into v_moments, v_event_ids
  from (
    select v.*
    from public.v_post_cards v
    where v.user_id = p_profile_id
    order by v.created_at desc
    limit 60
  ) m;

  if v_viewer is not null and v_viewer <> p_profile_id then
    select s.id into v_my_subject
    from public.subjects s
    where s.type = 'user' and s.profile_id = v_viewer;
    if v_my_subject is not null and v_subject is not null then
      v_i_follow := exists (
        select 1 from public.follows f
        where f.follower_subject_id = v_my_subject and f.target_subject_id = v_subject
      );
      v_relation := jsonb_build_object(
        'i_follow', v_i_follow,
        'follows_me', exists (
          select 1 from public.follows f
          where f.follower_subject_id = v_subject and f.target_subject_id = v_my_subject
        )
      );
    end if;
    if v_i_follow then
      v_plans := public.event_cards_json(array(
        select distinct g.event_id from public.friends_going(null, null, p_profile_id, null) g
      ));
    end if;
  end if;

  return jsonb_build_object(
    'profile', v_profile || jsonb_build_object('subject_id', v_subject),
    'relation', v_relation,
    'moments', v_moments,
    'events', public.event_cards_json(v_event_ids),
    'plans', v_plans,
    'stats', (select to_jsonb(st) from public.get_profile_photo_stats(p_profile_id) st limit 1)
  );
end;
$$;

revoke all on function public.get_profile_page(uuid) from public;
grant execute on function public.get_profile_page(uuid) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
