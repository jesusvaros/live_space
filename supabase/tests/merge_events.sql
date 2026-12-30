-- Local check of merge_events() and event_identity_name() (migration
-- 20261231200000). Run against a THROWAWAY database with every migration
-- applied (docker setup in delete_my_account.sql), never production.
-- Everything is rolled back.
--
-- Sala Pandora's Haze: «Haze 2ª fecha» (T1, published in October) and «Haze
-- Sold Out - 2ª fecha» (T2, the same night, published in December when the
-- venue retitled it), plus «Haze Sold Out» the night after (N2), which is
-- another concert. A has a plan on both twins, B only on T2.

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'b@example.test');
insert into public.profiles (id) select id from auth.users where email like '%@example.test' on conflict do nothing;

insert into public.venue_places (id, name, normalized_name, city, status)
values ('10000000-0000-0000-0000-0000000000f1', 'Sala Pandora', 'sala pandora', 'Sevilla', 'published');
insert into public.scrape_sources (id, source_type, name, base_url, parser_key)
values ('50000000-0000-0000-0000-0000000000f1', 'venue', 'Sala Pandora', 'https://pandora.test/agenda/', 'generic-agenda');
insert into public.scrape_runs (id, source_id)
values ('60000000-0000-0000-0000-0000000000f1', '50000000-0000-0000-0000-0000000000f1');
insert into public.artists (id, name, normalized_name, status) values
  ('20000000-0000-0000-0000-0000000000f1', 'Haze (prueba de fusión)', 'haze prueba de fusion', 'published'),
  ('20000000-0000-0000-0000-0000000000f2', 'Invitado (prueba de fusión)', 'invitado prueba de fusion', 'published');

insert into public.events (id, venue_place_id, name, normalized_name, starts_at, city, status, source_id, source_url, source_external_id, tour_name, sold_out, created_at) values
  ('30000000-0000-0000-0000-0000000000f1', '10000000-0000-0000-0000-0000000000f1', 'Haze 2ª fecha', 'haze 2 fecha', '2030-12-18 20:00+00', 'Sevilla', 'published',
   '50000000-0000-0000-0000-0000000000f1', 'https://pandora.test/agenda/haze-2a-fecha/', 'https://pandora.test/agenda/haze-2a-fecha/', null, false, '2030-10-27'),
  ('30000000-0000-0000-0000-0000000000f2', '10000000-0000-0000-0000-0000000000f1', 'Haze Sold Out - 2ª fecha', 'haze sold out 2 fecha', '2030-12-18 20:00+00', 'Sevilla', 'published',
   '50000000-0000-0000-0000-0000000000f1', 'https://pandora.test/agenda/haze-sold-out-2a-fecha/', 'https://pandora.test/agenda/haze-sold-out-2a-fecha/', '2ª fecha', true, '2030-12-16'),
  ('30000000-0000-0000-0000-0000000000f3', '10000000-0000-0000-0000-0000000000f1', 'Haze Sold Out', 'haze sold out', '2030-12-19 20:00+00', 'Sevilla', 'published',
   '50000000-0000-0000-0000-0000000000f1', 'https://pandora.test/agenda/haze-sold-out/', 'https://pandora.test/agenda/haze-sold-out/', null, false, '2030-10-27');

insert into public.event_artists (event_id, artist_id, billing_order, is_headliner) values
  ('30000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', 0, true),
  ('30000000-0000-0000-0000-0000000000f2', '20000000-0000-0000-0000-0000000000f1', 0, true),
  ('30000000-0000-0000-0000-0000000000f2', '20000000-0000-0000-0000-0000000000f2', 1, false);
insert into public.event_attendance (event_id, profile_id, status) values
  ('30000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', 'going'),
  ('30000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000a1', 'going'),
  ('30000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000b1', 'going');
insert into public.event_saves (event_id, profile_id) values
  ('30000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1'),
  ('30000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000a1'),
  ('30000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000b1');
insert into public.media_assets (id, owner_id, kind, event_id, cloudinary_public_id, resource_type, status, storage_provider)
values ('45000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000b1', 'image', '30000000-0000-0000-0000-0000000000f2',
        'live-space/test/merge/photo-1', 'image', 'published', 'cloudinary');
insert into public.posts (id, author_id, media_asset_id, event_id, status, source)
values ('40000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000b1', '45000000-0000-0000-0000-0000000000f1',
        '30000000-0000-0000-0000-0000000000f2', 'published', 'upload');
insert into public.event_upload_tokens (event_id) values ('30000000-0000-0000-0000-0000000000f2');
insert into public.event_notices (event_id, kind) values ('30000000-0000-0000-0000-0000000000f2', 'date_tbc');
insert into public.moderation_reports (reporter_id, target_type, target_id, reason)
values ('00000000-0000-0000-0000-0000000000a1', 'event', '30000000-0000-0000-0000-0000000000f2', 'spam');
insert into public.notifications_sent (profile_id, type, dedupe_key, payload) values
  ('00000000-0000-0000-0000-0000000000a1', 'concert_day', 'concert_day:30000000-0000-0000-0000-0000000000f1', '{"route": "/event/30000000-0000-0000-0000-0000000000f1"}'),
  ('00000000-0000-0000-0000-0000000000a1', 'concert_day', 'concert_day:30000000-0000-0000-0000-0000000000f2', '{"route": "/event/30000000-0000-0000-0000-0000000000f2"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'concert_day', 'concert_day:30000000-0000-0000-0000-0000000000f2', '{"route": "/event/30000000-0000-0000-0000-0000000000f2"}');
insert into public.staging_events (scrape_run_id, source_id, source_url, source_event_id, raw_payload, raw_hash, published_event_id, review_status)
select '60000000-0000-0000-0000-0000000000f1', e.source_id, e.source_url, e.source_external_id, '{}', 'hash-' || e.id, e.id, 'approved'
from public.events e where e.venue_place_id = '10000000-0000-0000-0000-0000000000f1';

-- The duplicate check of docs/scraping.md, for this venue.
create temporary view _duplicates as
select a.id as a, b.id as b
from public.events a
join public.events b
  on b.venue_place_id = a.venue_place_id
 and a.id < b.id
 and (a.starts_at at time zone a.timezone)::date = (b.starts_at at time zone b.timezone)::date
cross join lateral (select public.event_identity_name(a.name) as ak, public.event_identity_name(b.name) as bk) k
where a.venue_place_id = '10000000-0000-0000-0000-0000000000f1'
  and (
    ((a.starts_at = b.starts_at or a.time_tbc or b.time_tbc) and (
      k.ak = k.bk
      or string_to_array(k.ak, ' ') <@ string_to_array(k.bk, ' ')
      or string_to_array(k.bk, ' ') <@ string_to_array(k.ak, ' ')
      or extensions.similarity(k.ak, k.bk) >= 0.6))
    or extensions.similarity(k.ak, k.bk) >= 0.8
  );

do $$
declare
  t1 constant uuid := '30000000-0000-0000-0000-0000000000f1';
  t2 constant uuid := '30000000-0000-0000-0000-0000000000f2';
  n2 constant uuid := '30000000-0000-0000-0000-0000000000f3';
  a constant uuid := '00000000-0000-0000-0000-0000000000a1';
  b constant uuid := '00000000-0000-0000-0000-0000000000b1';
  v_tag text;
  v_event public.events%rowtype;
begin
  -- The identity name.
  assert public.event_identity_name('Haze 2ª fecha') = 'haze', 'identity: 2ª fecha';
  assert public.event_identity_name('Haze Sold Out - 2ª fecha') = 'haze', 'identity: stamp in the middle';
  assert public.event_identity_name('Kidd Voodoo CANCELADO') = 'kidd voodoo', 'identity: cancelado';
  assert public.event_identity_name('Kaparrak sarrerak agortuta') = 'kaparrak', 'identity: basque';
  assert public.event_identity_name('Sold Out') = 'sold out', 'identity: a name made of a stamp stays';
  assert public.event_identity_name('Los Suspendidos') = 'los suspendidos', 'identity: a word that only looks like a stamp';

  -- Before: the twins are found, the next night is not.
  assert (select count(*) from _duplicates) = 1, 'one duplicate pair before the merge';
  assert exists (select 1 from _duplicates where least(_duplicates.a, _duplicates.b) = t1 and greatest(_duplicates.a, _duplicates.b) = t2), 'the pair is T1/T2';

  select share_tag into v_tag from public.events where id = t2;

  assert public.merge_events(t2, t1, true, 'test'), 'merge_events returns true';
  assert not public.merge_events(t2, t1, true, 'again'), 'a second merge of a gone event does nothing';
  assert not public.merge_events(t1, t1), 'an event is not merged into itself';

  assert not exists (select 1 from public.events where id = t2), 'the twin is gone';
  assert (select count(*) from _duplicates) = 0, 'no duplicates after the merge';

  -- People.
  assert (select count(*) from public.event_attendance where event_id = t1) = 2, 'A once and B on the concert that stays';
  assert (select count(*) from public.event_saves where event_id = t1) = 2, 'saves moved without repeating A';
  assert (select event_id from public.posts where id = '40000000-0000-0000-0000-0000000000f1') = t1, 'the moment moved';
  assert (select event_id from public.media_assets where id = '45000000-0000-0000-0000-0000000000f1') = t1, 'its file moved';
  assert exists (select 1 from public.event_upload_tokens where event_id = t1), 'the QR moved';
  assert exists (select 1 from public.event_notices where event_id = t1), 'the notice moved';
  assert (select target_id from public.moderation_reports where reason = 'spam') = t1, 'the report moved';

  -- Notifications: B's opens the concert that stays; A already had that one.
  assert (select payload ->> 'route' from public.notifications_sent where profile_id = b) = '/event/' || t1, 'route rewritten';
  assert (select dedupe_key from public.notifications_sent where profile_id = b) = 'concert_day:' || t1, 'key rewritten';
  assert (select count(*) from public.notifications_sent where profile_id = a) = 2, 'A keeps both rows';
  assert not exists (select 1 from public.notifications_sent where payload::text like '%' || t2 || '%'), 'no route to the gone event';

  -- The scraper finds the concert by every page it had.
  assert (select count(*) from public.staging_events where published_event_id = t1) = 2, 'both captures belong to the concert';

  -- adopt: what the source shows today, and both line-ups.
  select * into v_event from public.events where id = t1;
  assert v_event.name = 'Haze Sold Out - 2ª fecha', 'name adopted';
  assert v_event.source_url = 'https://pandora.test/agenda/haze-sold-out-2a-fecha/', 'page adopted';
  assert v_event.source_external_id = 'https://pandora.test/agenda/haze-sold-out-2a-fecha/', 'source id adopted';
  assert v_event.sold_out, 'sold out carried over';
  assert (select count(*) from public.event_artists where event_id = t1) = 2, 'the guest was added';
  assert (select count(*) from public.event_artists where event_id = t1 and is_headliner) = 1, 'one headliner';

  -- The record.
  assert (select event_id from public.event_merges where merged_event_id = t2) = t1, 'merge recorded';
  assert (select merged_share_tag from public.event_merges where merged_event_id = t2) = v_tag, 'share tag kept';

  -- Without adopt: the one that stays keeps its name and page.
  assert public.merge_events(n2, t1, false, 'test'), 'second merge';
  select * into v_event from public.events where id = t1;
  assert v_event.name = 'Haze Sold Out - 2ª fecha', 'name kept without adopt';
  assert v_event.source_url = 'https://pandora.test/agenda/haze-sold-out-2a-fecha/', 'page kept without adopt';
  assert (select count(*) from public.event_merges where event_id = t1) = 2, 'both merges lead to the concert';

  -- Not for the app.
  assert not has_function_privilege('authenticated', 'public.merge_events(uuid, uuid, boolean, text)', 'execute'), 'merge_events is not callable from the app';
  assert not has_table_privilege('authenticated', 'public.event_merges', 'select'), 'event_merges is not readable from the app';

  raise notice 'merge_events: all checks passed';
end;
$$;

rollback;
