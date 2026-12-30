-- Local check of the social proof functions (migration 20261231120000):
-- followed_people, event_friends (inside get_event_page), subject_social,
-- post_friend_likes, people_suggestions and get_amigos_page. Run against a
-- THROWAWAY database with every migration applied (docker setup in
-- delete_my_account.sql), never production. Everything is rolled back.
--
-- A is the viewer. A follows B (who follows back), F (one way), D (hides
-- their plans), E (who blocked A) and P (private profile). C follows A but A
-- does not follow C. G is followed by B and F. H published a moment at a
-- concert A was at. X follows A but A blocked X.

begin;

insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || k || '1')::uuid, k || '@example.test'
from unnest(array['a', 'b', 'c', 'd', 'e', 'f']) k;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000071', 'g@example.test'),
  ('00000000-0000-0000-0000-000000000081', 'h@example.test'),
  ('00000000-0000-0000-0000-000000000091', 'p@example.test'),
  ('00000000-0000-0000-0000-0000000000a9', 'x@example.test');
insert into public.profiles (id) select id from auth.users where email like '%@example.test' on conflict do nothing;
update public.profiles p set display_name = upper(split_part(u.email, '@', 1))
from auth.users u where u.id = p.id and u.email like '%@example.test';
insert into public.subjects (type, profile_id)
select 'user', id from auth.users where email like '%@example.test'
on conflict do nothing;
update public.profiles set plans_visibility = 'nadie' where id = '00000000-0000-0000-0000-0000000000d1';
update public.profiles set is_private = true where id = '00000000-0000-0000-0000-000000000091';

insert into public.venue_places (id, name, normalized_name, city, status)
values ('10000000-0000-0000-0000-0000000000f1', 'Sala', 'sala', 'Madrid', 'published');
insert into public.subjects (type, venue_place_id)
select 'venue', '10000000-0000-0000-0000-0000000000f1'
where not exists (select 1 from public.subjects where venue_place_id = '10000000-0000-0000-0000-0000000000f1');
insert into public.events (id, venue_place_id, name, normalized_name, starts_at, city, status) values
  ('20000000-0000-0000-0000-0000000000e1', '10000000-0000-0000-0000-0000000000f1', 'Futuro', 'futuro', now() + interval '3 days', 'Madrid', 'published'),
  ('20000000-0000-0000-0000-0000000000e2', '10000000-0000-0000-0000-0000000000f1', 'Pasado', 'pasado', now() - interval '3 days', 'Madrid', 'published'),
  ('20000000-0000-0000-0000-0000000000e3', '10000000-0000-0000-0000-0000000000f1', 'Borrador', 'borrador', now() + interval '3 days', 'Madrid', 'draft');

-- B, D, E, F and P are going to every concert; A was at the past one.
insert into public.event_attendance (event_id, profile_id, status)
select e.id, u.id, case when e.starts_at < now() then 'attended' else 'going' end::public.attendance_status
from public.events e, auth.users u
where e.id::text like '20000000-%' and u.email in ('b@example.test', 'd@example.test', 'e@example.test', 'f@example.test', 'p@example.test');
insert into public.event_attendance (event_id, profile_id, status)
values ('20000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000a1', 'attended');

-- Follows between people.
insert into public.follows (follower_subject_id, target_subject_id)
select f.id, t.id
from (values
  ('a', 'b'), ('b', 'a'), ('a', 'f'), ('a', 'd'), ('a', 'e'), ('e', 'a'), ('a', 'p'),
  ('c', 'a'), ('b', 'g'), ('f', 'g'), ('x', 'a')
) pair(follower, target)
join auth.users fu on fu.email = pair.follower || '@example.test'
join auth.users tu on tu.email = pair.target || '@example.test'
join public.subjects f on f.profile_id = fu.id
join public.subjects t on t.profile_id = tu.id;
-- B, F, D, E, P and C follow the venue.
insert into public.follows (follower_subject_id, target_subject_id)
select f.id, v.id
from auth.users u
join public.subjects f on f.profile_id = u.id
cross join public.subjects v
where v.venue_place_id = '10000000-0000-0000-0000-0000000000f1'
  and u.email in ('b@example.test', 'f@example.test', 'd@example.test', 'e@example.test', 'p@example.test', 'c@example.test');

insert into public.user_blocks (blocker_id, blocked_id) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a9');

-- H's moment at the past concert, with a ♥ from B, D, E and C.
insert into public.media_assets (id, owner_id, kind, event_id, cloudinary_public_id, resource_type, status, storage_provider)
values ('30000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000000081', 'image',
  '20000000-0000-0000-0000-0000000000e2', 'live-space/test/h/photo', 'image', 'published', 'cloudinary');
insert into public.posts (id, author_id, media_asset_id, event_id, status, source)
values ('40000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-000000000081', '30000000-0000-0000-0000-0000000000f1',
  '20000000-0000-0000-0000-0000000000e2', 'published', 'upload');
insert into public.post_likes (post_id, profile_id)
select '40000000-0000-0000-0000-0000000000f1', id from auth.users
where email in ('b@example.test', 'd@example.test', 'e@example.test', 'c@example.test');

-- Signed out: get_event_page answers, with nobody; the rest is not callable.
set local role anon;
do $$
declare page jsonb; denied boolean;
begin
  page := public.get_event_page('20000000-0000-0000-0000-0000000000e1');
  if page -> 'friends' <> '[]'::jsonb then raise exception 'anon must get no friends, got %', page -> 'friends'; end if;
  begin
    perform public.event_friends('20000000-0000-0000-0000-0000000000e1');
    denied := false;
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'anon must not execute event_friends'; end if;
  begin
    perform public.subject_social('10000000-0000-0000-0000-0000000000f1');
    denied := false;
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'anon must not execute subject_social'; end if;
  begin
    perform public.get_amigos_page();
    denied := false;
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'anon must not execute get_amigos_page'; end if;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true),
       set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

do $$
declare
  who text; n int; page jsonb; social jsonb; venue_subject uuid;
begin
  -- The people A follows: B, D and F (not E: blocked A; not P: private).
  select string_agg(display_name, ',' order by display_name) into who from public.followed_people();
  if who <> 'B,D,F' then raise exception 'followed_people: expected B,D,F got %', who; end if;
  select follows_me into strict n from (select follows_me::int from public.followed_people() where display_name = 'B') x;
  if n <> 1 then raise exception 'B follows A back'; end if;

  -- Upcoming concert: B and F (D hides plans, E blocked, P private).
  page := public.get_event_page('20000000-0000-0000-0000-0000000000e1');
  select string_agg(x ->> 'display_name', ',' order by x ->> 'display_name') into who from jsonb_array_elements(page -> 'friends') x;
  if who <> 'B,F' then raise exception 'upcoming concert: expected B,F got %', who; end if;
  if (page -> 'friends' -> 0 ->> 'display_name') <> 'B' then raise exception 'who follows back comes first'; end if;
  if (page -> 'friends' -> 0 ->> 'status') <> 'going' then raise exception 'upcoming status must be going'; end if;

  -- Past concert: «Fueron» B and F.
  page := public.get_event_page('20000000-0000-0000-0000-0000000000e2');
  select string_agg(x ->> 'display_name', ',' order by x ->> 'display_name') into who from jsonb_array_elements(page -> 'friends') x;
  if who <> 'B,F' then raise exception 'past concert: expected B,F got %', who; end if;
  if (page -> 'friends' -> 0 ->> 'status') <> 'attended' then raise exception 'past status must be attended'; end if;
  if page ->> 'my_attendance' <> 'attended' then raise exception 'own attendance lost'; end if;

  -- A draft concert shows nobody.
  if public.event_friends('20000000-0000-0000-0000-0000000000e3') <> '[]'::jsonb then
    raise exception 'draft concert must show nobody';
  end if;

  -- Venue: 6 followers in all; of A's people B, D and F (following a venue is
  -- not a plan, so D shows); A does not follow it.
  select id into venue_subject from public.subjects where venue_place_id = '10000000-0000-0000-0000-0000000000f1';
  social := public.subject_social(venue_subject);
  if (social ->> 'followers')::int <> 6 then raise exception 'venue followers: expected 6 got %', social ->> 'followers'; end if;
  if (social ->> 'i_follow')::boolean then raise exception 'A does not follow the venue'; end if;
  select string_agg(x ->> 'display_name', ',' order by x ->> 'display_name') into who from jsonb_array_elements(social -> 'friends') x;
  if who <> 'B,D,F' then raise exception 'venue friends: expected B,D,F got %', who; end if;
  -- Not for a person.
  if public.subject_social((select id from public.subjects where profile_id = '00000000-0000-0000-0000-0000000000b1')) is not null then
    raise exception 'subject_social must not answer for a person';
  end if;

  -- ♥ of the moment: B and D (C is not followed, E blocked A).
  select friend_count, (select string_agg(x ->> 'display_name', ',' order by x ->> 'display_name') from jsonb_array_elements(friends) x)
    into n, who
  from public.post_friend_likes(array['40000000-0000-0000-0000-0000000000f1'::uuid]);
  if n <> 2 or who <> 'B,D' then raise exception 'friend likes: expected 2 (B,D) got % (%)', n, who; end if;

  -- Suggestions: C (follows A), G (followed by 2 of A's people), H (moment at
  -- a concert A was at). Not X (blocked), not anyone A follows, not P.
  select string_agg(display_name, ',' order by display_name) into who from public.people_suggestions(12);
  if who <> 'C,G,H' then raise exception 'suggestions: expected C,G,H got %', who; end if;
  select display_name into who from public.people_suggestions(1);
  if who <> 'C' then raise exception 'who follows you comes first, got %', who; end if;
  select mutual into n from public.people_suggestions(12) where display_name = 'G';
  if n <> 2 then raise exception 'G: expected 2 in common, got %', n; end if;
  select shared_events into n from public.people_suggestions(12) where display_name = 'H';
  if n <> 1 then raise exception 'H: expected 1 shared concert, got %', n; end if;

  -- /amigos: A's people (B, C, D, F; not E, P, X), the upcoming plans of B
  -- and F with the concert's card, and the suggestions.
  page := public.get_amigos_page();
  select string_agg(x ->> 'display_name', ',' order by x ->> 'display_name') into who from jsonb_array_elements(page -> 'people') x;
  if who <> 'B,C,D,F' then raise exception 'amigos people: expected B,C,D,F got %', who; end if;
  select string_agg(x ->> 'display_name', ',' order by x ->> 'display_name') into who from jsonb_array_elements(page -> 'going') x;
  if who <> 'B,F' then raise exception 'amigos going: expected B,F got %', who; end if;
  if jsonb_array_length(page -> 'events') <> 1 then raise exception 'amigos events: expected the one upcoming concert'; end if;
  if jsonb_array_length(page -> 'suggestions') <> 3 then raise exception 'amigos suggestions: expected 3'; end if;
  if jsonb_array_length(page -> 'my_going') <> 0 then raise exception 'A is not going to the upcoming concert'; end if;

  -- Still closed in RLS: A cannot read B's attendance or B's follows.
  select count(*) into n from public.event_attendance where profile_id = '00000000-0000-0000-0000-0000000000b1';
  if n <> 0 then raise exception 'attendance leaked through RLS: % rows', n; end if;
  select count(*) into n from public.follows f
  join public.subjects s on s.id = f.follower_subject_id
  where s.profile_id = '00000000-0000-0000-0000-0000000000b1'
    and f.target_subject_id <> public.current_user_subject_id();
  if n <> 0 then raise exception 'follows leaked through RLS: % rows', n; end if;

  raise notice 'social_proof: all checks passed';
end $$;

reset role;
rollback;
