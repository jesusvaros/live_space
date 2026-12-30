begin;

-- One concert, published twice: «Haze 2ª fecha» and «Haze Sold Out - 2ª fecha».
--
-- Sala Pandora names each page of its agenda after the title. When the 18th
-- of December sold out it retitled the concert, the page moved to another
-- URL, and the scraper (which knew a concert by its URL, its source id or its
-- exact name) published it a second time on the same night. The same happened
-- wherever a venue touched a title: a line-up that grew («Super Indies» →
-- «Super Indies + Dj Coco»), a corrected typo, a «CANCELADO» stamp.
--
-- 20261230190000 took status stamps off the names, but only at the end of a
-- title and only for upcoming concerts: «Haze Sold Out - 2ª fecha» has the
-- stamp in the middle and was already past.
--
-- The pipeline now knows a concert by its venue, its start and a name without
-- stamps, and follows a renamed page (src/dedupe/eventIdentity.ts,
-- src/pipeline/upsertEvents.ts, docs/scraping.md). This migration:
--   1. adds events.sold_out, so «sold out» is a fact and not part of a name;
--   2. adds event_identity_name(), the name two captures of one concert share;
--   3. adds merge_events(), which moves everything from one concert to another;
--   4. merges the 15 twins found in production (list and criteria below);
--   5. takes the stamps off every scraped name, past and upcoming.

-- ---------------------------------------------------------------------------
-- 1. events.sold_out
-- ---------------------------------------------------------------------------
alter table public.events
  add column if not exists sold_out boolean not null default false;

comment on column public.events.sold_out is
  'The source says there are no tickets left («sold out», «entradas agotadas»). Set by the scraper from the title; never cleared by it.';

-- ---------------------------------------------------------------------------
-- 2. The name two captures of one concert share
-- ---------------------------------------------------------------------------
-- Lower case, no accents or signs, and no status stamp wherever it stands:
-- «Haze 2ª fecha», «Haze Sold Out - 2ª fecha» and «HAZE» are all «haze».
-- Never shown; only compared between concerts of one venue and night (the
-- duplicate check in docs/scraping.md). Same words as titleStatus.ts.
create or replace function public.event_identity_name(p_name text)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(btrim(regexp_replace(regexp_replace(plain.name,
           '\m(sold ?out|(entradas|localidades) agotadas|entrades exhaurides|sarrerak agortuta|agotad[oa]s?|exhaurit|exhaurides'
           || '|cancelad[oa]|cancel ?lat|cancel ?lada|suspendid[oa]|anulad[oa]|cancell?ed'
           || '|aplazad[oa]|post?puest[oa]|ajornat|ajornada|postponed'
           || '|nueva fecha|nova data|cambio de fecha|new date'
           || '|ultimas (entradas|localidades)|last tickets'
           || '|cambio de (sala|recinto)|canvi de sala'
           || '|[0-9]{1,2} ?[ao]? fecha|(segunda|tercera|cuarta) fecha|segona data|(2nd|second) date|bigarren (eguna|data)'
           || '|proximamente|properament|coming soon)\M',
           ' ', 'g'), '\s+', ' ', 'g')), ''), plain.name)
  from (
    select btrim(regexp_replace(lower(extensions.unaccent(coalesce(p_name, ''))), '[^a-z0-9]+', ' ', 'g')) as name
  ) plain;
$$;

revoke all on function public.event_identity_name(text) from public;
revoke all on function public.event_identity_name(text) from anon, authenticated;
grant execute on function public.event_identity_name(text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Merging two concerts
-- ---------------------------------------------------------------------------
-- What was merged into what. The id and share tag of the concert that went
-- stay here, so a link to it can still be resolved, and so does the page its
-- source knew it by.
create table if not exists public.event_merges (
  merged_event_id uuid primary key,
  event_id uuid not null references public.events(id) on delete cascade,
  merged_name text not null,
  merged_share_tag text,
  merged_starts_at timestamptz,
  merged_source_id uuid,
  merged_source_url text,
  merged_source_external_id text,
  reason text,
  merged_at timestamptz not null default now()
);

create index if not exists event_merges_event_id_idx on public.event_merges (event_id);
create index if not exists event_merges_share_tag_idx on public.event_merges (merged_share_tag);

comment on table public.event_merges is
  'Concerts merged into another by merge_events(): the id, share tag and source page of the one that went.';

-- Workers and the dashboard's service role only.
alter table public.event_merges enable row level security;
revoke all on table public.event_merges from public;
revoke all on table public.event_merges from anon, authenticated;
grant all on table public.event_merges to service_role;

-- merge_events(merged, into, adopt, reason): `merged` goes, `into` stays with
-- everything both had. Returns false (and does nothing) when either is gone.
--
-- Every table that points at an event (pg_constraint, checked against
-- production on 2026-12-30) is moved, never left to cascade:
--   event_attendance, event_saves, venue_feedback, event_merch
--                           one row per person/seller: moved unless `into`
--                           already has theirs, which stays;
--   posts, media_assets, media_upload_reservations, merch_orders,
--   event_notices, event_change_log, setlist_proposals
--                           all moved (a pending setlist proposal only if its
--                           author has none pending on `into`);
--   event_setlist_items, event_upload_tokens, event_proposals
--                           one per concert: moved when `into` has none;
--   staging_events, event_link_suggestions
--                           the captures and suggestions published as `merged`
--                           now belong to `into`: the scraper finds the
--                           concert by them (dedupeEvent: previous capture);
--   event_artists           see `adopt`.
-- And what points at it without a foreign key: reports and moderation actions
-- on the event, and the routes of notifications already sent.
--
-- `adopt` says which of the two the source shows today:
--   true   `merged` is the newer capture of the same page. `into` takes its
--          name, its page and id, its poster and its artists are added.
--   false  `into` is already right; `merged` only fills what `into` lacks,
--          and its artists are used only if `into` has none.
-- Either way a field a manager edited is kept (events_protect_manager_edits),
-- a time replaces «hora por confirmar», and sold out or cancelled on either
-- is carried over.
create or replace function public.merge_events(
  p_merged uuid,
  p_into uuid,
  p_adopt boolean default false,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.events%rowtype;
  v_keep public.events%rowtype;
  v_had_artists boolean;
  v_next_billing integer;
  v_take_image boolean;
  v_take_time boolean;
begin
  if p_merged is null or p_into is null or p_merged = p_into then
    return false;
  end if;

  -- Locked in a fixed order, so two merges never wait on each other.
  if p_merged < p_into then
    select * into v_old from public.events where id = p_merged for update;
    select * into v_keep from public.events where id = p_into for update;
  else
    select * into v_keep from public.events where id = p_into for update;
    select * into v_old from public.events where id = p_merged for update;
  end if;
  if v_old.id is null or v_keep.id is null then
    return false;
  end if;

  -- People: plans and «Voy», saves, feedback.
  update public.event_attendance k
  set checked_in_at = coalesce(k.checked_in_at, a.checked_in_at)
  from public.event_attendance a
  where k.event_id = p_into and a.event_id = p_merged and a.profile_id = k.profile_id;

  update public.event_attendance a
  set event_id = p_into
  where a.event_id = p_merged
    and not exists (
      select 1 from public.event_attendance k where k.event_id = p_into and k.profile_id = a.profile_id
    );

  update public.event_saves s
  set event_id = p_into
  where s.event_id = p_merged
    and not exists (
      select 1 from public.event_saves k where k.event_id = p_into and k.profile_id = s.profile_id
    );

  update public.venue_feedback f
  set event_id = p_into
  where f.event_id = p_merged
    and not exists (
      select 1 from public.venue_feedback k where k.event_id = p_into and k.profile_id = f.profile_id
    );

  -- Moments and their files (likes, views and hides hang from the post).
  update public.posts set event_id = p_into where event_id = p_merged;
  update public.media_assets set event_id = p_into where event_id = p_merged;
  update public.media_upload_reservations set event_id = p_into where event_id = p_merged;

  -- Setlist: one per concert.
  if not exists (select 1 from public.event_setlist_items where event_id = p_into) then
    update public.event_setlist_items set event_id = p_into where event_id = p_merged;
  end if;

  update public.setlist_proposals p
  set event_id = p_into
  where p.event_id = p_merged
    and not (
      p.status = 'pending'
      and exists (
        select 1 from public.setlist_proposals k
        where k.event_id = p_into and k.proposed_by = p.proposed_by and k.status = 'pending'
      )
    );

  -- The QR of the concert, its proposal and its merch.
  if not exists (select 1 from public.event_upload_tokens where event_id = p_into) then
    update public.event_upload_tokens set event_id = p_into where event_id = p_merged;
  end if;

  if not exists (select 1 from public.event_proposals where event_id = p_into) then
    update public.event_proposals set event_id = p_into where event_id = p_merged;
  end if;

  update public.event_merch m
  set event_id = p_into
  where m.event_id = p_merged
    and not exists (
      select 1 from public.event_merch k
      where k.event_id = p_into and k.seller_subject_id = m.seller_subject_id
    );

  update public.merch_orders set event_id = p_into where event_id = p_merged;

  -- Its history.
  update public.event_notices set event_id = p_into where event_id = p_merged;
  update public.event_change_log set event_id = p_into where event_id = p_merged;

  -- What the scraper and people's links were published as.
  update public.staging_events set published_event_id = p_into where published_event_id = p_merged;
  update public.event_link_suggestions set result_event_id = p_into where result_event_id = p_merged;

  -- Without a foreign key.
  update public.moderation_reports set target_id = p_into where target_type = 'event' and target_id = p_merged;
  update public.moderation_actions set target_id = p_into where target_type = 'event' and target_id = p_merged;

  -- Notifications already sent open the concert that stays; their key moves
  -- too (so the same reminder is not sent again) unless that person already
  -- has it for `into`.
  update public.notifications_sent n
  set payload = replace(n.payload::text, p_merged::text, p_into::text)::jsonb
  where n.payload::text like '%' || p_merged::text || '%';

  update public.notifications_sent n
  set dedupe_key = replace(n.dedupe_key, p_merged::text, p_into::text)
  where n.dedupe_key like '%' || p_merged::text || '%'
    and not exists (
      select 1 from public.notifications_sent k
      where k.profile_id is not distinct from n.profile_id
        and k.dedupe_key = replace(n.dedupe_key, p_merged::text, p_into::text)
    );

  -- Artists.
  v_had_artists := exists (select 1 from public.event_artists where event_id = p_into);
  if p_adopt or not v_had_artists then
    select coalesce(max(billing_order), -1) + 1 into v_next_billing
    from public.event_artists where event_id = p_into;

    insert into public.event_artists (event_id, artist_id, billing_order, is_headliner, created_at)
    select p_into,
           a.artist_id,
           case when v_had_artists then v_next_billing + coalesce(a.billing_order, 0) else a.billing_order end,
           case when v_had_artists then false else a.is_headliner end,
           a.created_at
    from public.event_artists a
    where a.event_id = p_merged
    on conflict (event_id, artist_id) do nothing;
  end if;

  -- Earlier merges into `merged` now lead to `into`.
  update public.event_merges set event_id = p_into where event_id = p_merged;

  insert into public.event_merges (
    merged_event_id, event_id, merged_name, merged_share_tag, merged_starts_at,
    merged_source_id, merged_source_url, merged_source_external_id, reason
  )
  values (
    v_old.id, p_into, v_old.name, v_old.share_tag, v_old.starts_at,
    v_old.source_id, v_old.source_url, v_old.source_external_id, p_reason
  )
  on conflict (merged_event_id) do update
  set event_id = excluded.event_id, reason = excluded.reason, merged_at = now();

  -- Gone before `into` takes its source id (unique per source).
  delete from public.events where id = p_merged;

  v_take_image := v_old.image_url is not null
    and v_keep.image_source is distinct from 'manual'
    and (p_adopt or v_keep.image_url is null);
  v_take_time := v_keep.time_tbc and not v_old.time_tbc
    and (v_keep.starts_at at time zone v_keep.timezone)::date = (v_old.starts_at at time zone v_old.timezone)::date;

  update public.events e
  set name = case when p_adopt then v_old.name else e.name end,
      normalized_name = case when p_adopt then v_old.normalized_name else e.normalized_name end,
      tour_name = case when p_adopt then v_old.tour_name else coalesce(e.tour_name, v_old.tour_name) end,
      source_id = case when p_adopt and v_old.source_id is not null then v_old.source_id else coalesce(e.source_id, v_old.source_id) end,
      source_url = case
        when p_adopt and v_old.source_id is not null then coalesce(v_old.source_url, e.source_url)
        when e.source_id is null then coalesce(e.source_url, v_old.source_url)
        else e.source_url end,
      source_external_id = case
        when p_adopt and v_old.source_id is not null then
          coalesce(v_old.source_external_id, case when e.source_id = v_old.source_id then e.source_external_id end)
        when e.source_id is null then v_old.source_external_id
        else e.source_external_id end,
      image_url = case when v_take_image then v_old.image_url else e.image_url end,
      image_source = case when v_take_image then v_old.image_source else e.image_source end,
      description = case when p_adopt then coalesce(v_old.description, e.description) else coalesce(e.description, v_old.description) end,
      ticket_url = case when p_adopt then coalesce(v_old.ticket_url, e.ticket_url) else coalesce(e.ticket_url, v_old.ticket_url) end,
      price_tiers = case
        when jsonb_typeof(v_old.price_tiers) = 'array' and jsonb_array_length(v_old.price_tiers) > 0
             and (p_adopt or jsonb_typeof(e.price_tiers) is distinct from 'array' or jsonb_array_length(e.price_tiers) = 0)
          then v_old.price_tiers
        else e.price_tiers end,
      is_free = e.is_free or v_old.is_free,
      ends_at = coalesce(e.ends_at, v_old.ends_at),
      starts_at = case when v_take_time then v_old.starts_at else e.starts_at end,
      time_tbc = case when v_take_time then false else e.time_tbc end,
      sold_out = e.sold_out or v_old.sold_out,
      status = case when v_old.status = 'cancelled' and e.status = 'published' then 'cancelled' else e.status end,
      cancelled_at = case when v_old.status = 'cancelled' and e.status = 'published' then coalesce(v_old.cancelled_at, now()) else e.cancelled_at end,
      cancel_reason = case when v_old.status = 'cancelled' and e.status = 'published' then v_old.cancel_reason else e.cancel_reason end
  where e.id = p_into;

  return true;
end;
$$;

revoke all on function public.merge_events(uuid, uuid, boolean, text) from public;
revoke all on function public.merge_events(uuid, uuid, boolean, text) from anon, authenticated;
grant execute on function public.merge_events(uuid, uuid, boolean, text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. The twins in production
-- ---------------------------------------------------------------------------
-- Found on 2026-12-30 over the 3,093 events, past and upcoming:
--
--   a) Same venue, same start (or the same day when one has no time yet) and
--      a compatible name: equal without stamps, one holding every word of the
--      other, or all but the same letters. 11 pairs, none of them a false
--      match. This is the check docs/scraping.md keeps («Duplicados»).
--   b) Same venue and start, another name, and the venue's listing dropped
--      one page the day the other appeared: 2 pairs, read one by one.
--   c) Another venue: Dabadaba (San Sebastián) lists the concerts it promotes
--      at Kafe Antzokia (Bilbao) and they were published at Dabadaba too.
--      2 pairs.
--
-- Left alone on purpose: two concerts of one venue at the same minute with
-- unrelated names (Jamboree's rooms), two passes of a show on the same day
-- («Cállese Señora» at 12:30 and 21:00), tours playing two cities on
-- consecutive days, and «Pelo Mono» / «El Osombroso y Sonriente Folk de las
-- Badlands» (Planta Baja, same slot: a replaced booking, not a rename).
--
-- Nobody had a plan, a save or a moment on any of the 30. The older of each
-- pair stays (its id and share tag are the ones that may have been shared)
-- and takes what its source says today; where the older one is the wrong one
-- (a listing that swallowed other concerts, a misspelt name, the wrong venue)
-- the right one stays as it is.
create temporary table _twins (merged uuid, kept uuid, adopt boolean, reason text) on commit drop;
insert into _twins values
  -- a) Sala Pandora
  ('04b30cf2-b83f-4575-9de8-b4eac1f5060a', 'ce7eb120-576b-41ed-9eec-80247296e4ad', true,  'Haze, 18-12-2026: retitled «Sold Out - 2ª fecha»'),
  ('918d5b11-9b5a-43d1-ae97-858bc5f40f82', '217c7806-694f-4a16-ac38-721962d37ce7', true,  'Kidd Voodoo, 15-11-2026: retitled «CANCELADO»'),
  ('bcb74f8d-50c7-4bb0-8d87-4001abefc5f2', '17f9854e-ef06-4068-8953-46f891b17e60', true,  'Camin, 21-11-2026: retitled «CANCELADO»'),
  -- a) Wolf Barcelona
  ('7844d4a5-0eb7-487f-b9ba-70d3c8e0ad72', '877ef811-46e4-4ccb-b789-aa29c1d1611b', true,  'Razorlight + The K''s, 18-11-2026: retitled «Aniversari Wolf - …»'),
  ('da3618fe-6fc8-4fcf-9a85-d4ca7e7141a1', '4ebdfa2d-3391-4d88-ba09-51dfb48aaad1', true,  'Super Indies, 08-01-2027: «+ Dj Coco» added'),
  ('f0ab2a4b-a5d7-4697-828c-b37753826f36', 'f3edd8cb-d3f3-4e0d-aed4-a347e218b647', true,  'RockpelsXuklis, 23-01-2027: one band of the bill replaced'),
  ('1a044b21-c2aa-472b-b710-2508c946f9a6', '08760b6b-7f19-46fd-bfb0-836782fea31c', true,  'Aniversari WOLF - Katta Lana & Brauer, 22-05-2027: «Lov3angel» corrected'),
  -- a) Garaje Beat Club
  ('c7180c3d-ba7d-411a-804c-30a70c3af195', '8e9527d7-95dc-494b-9f56-9cc8f79427ba', true,  'Gato Ventura + Extremo, 26-12-2026: «+ Toki Pinchadiscos» added'),
  ('959797c0-04e5-4990-83ca-0b039cd2ec6c', 'fe32a538-2db8-4ca2-bb57-5c69396a83f3', false, 'Presbicia, 02-01-2027: the listing entry; ten other concerts had been read as this one'),
  -- a) Movistar Arena, Rock & Blues Café
  ('4d4b8969-4c52-4658-92cd-d8505b039454', '14ced423-1e22-4c91-827f-7c6ae9f31ce2', false, 'Gilberto Santa Rosa, 04-03-2027: the entry without a time, name misspelt'),
  ('328228b6-5012-49b2-9043-166182e7a1cb', '83cb1170-267c-49a3-85ac-77826093d37f', true,  'JP Harris, 29-05-2027: «& The Tough Choices» added'),
  -- b) Radio City, Marula Café
  ('17997219-1778-4c23-8156-5caed6c735f6', '891d0bd5-260e-468d-8ac2-b4c622c6331c', false, 'A Very Groovy Christmas, 13-12-2026: first published as «A Very Berklee Christmas 13712/2026»'),
  ('2eef1a65-1564-41d3-b4d0-d1a1c1054301', '5c0c1133-df9e-4b23-b5d6-a4dc143ad732', true,  'Papa Orbe, 18-12-2026: retitled «& Salsa Boogaloo Syndicate»'),
  -- c) Dabadaba's concerts at Kafe Antzokia
  ('70caff33-ef02-44a0-b8bb-20195ff1fa46', 'b3f0346c-38b9-4dd6-ac71-443c3d5a8bcc', false, 'Joan As Police Woman, 26-05-2027: Dabadaba''s entry for the concert at Kafe Antzokia'),
  ('4144226f-3c6b-4f84-92f0-8b6e57238b22', '923c8eef-aadd-4471-a275-84badb9bbc37', false, 'Jay-Jay Johanson, 07-05-2027: Dabadaba''s entry for the concert at Kafe Antzokia');

-- Garaje Beat Club's listing gives every entry the same URL, and ten other
-- concerts were read as «PRESBICIA» (found by that URL), each adding its
-- artists. Those captures are released, not moved to the concert that stays:
-- the next run publishes them as what they are. Any capture of another day
-- filed under an event through a shared URL is the same mistake.
update public.staging_events s
set published_event_id = null
from public.events e
where s.published_event_id = e.id
  and s.source_id = e.source_id
  and s.source_url = e.source_url
  and s.source_event_id is not null
  and e.source_external_id is not null
  and s.source_event_id <> e.source_external_id
  and s.extracted_starts_at is not null
  and (s.extracted_starts_at at time zone e.timezone)::date <> (e.starts_at at time zone e.timezone)::date;

do $$
declare
  t record;
  v_done integer := 0;
begin
  for t in select * from _twins loop
    if public.merge_events(t.merged, t.kept, t.adopt, t.reason) then
      v_done := v_done + 1;
    end if;
  end loop;
  raise notice 'merge_duplicate_concerts: % of % twins merged', v_done, (select count(*) from _twins);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Status stamps off every scraped name
-- ---------------------------------------------------------------------------
-- The rules of src/normalize/titleStatus.ts (splitTitleStatus), for the names
-- already published, past ones included: «Haze Sold Out» → «Haze», sold out;
-- «Haze 2ª fecha» → «Haze»; «Kidd Voodoo CANCELADO» → «Kidd Voodoo»,
-- cancelled; «Kaparrak sarrerak agortuta» → «Kaparrak», sold out.
--   - a stamp at the end of the title after a separator or in brackets, in
--     any case; after a plain space, phrases in any case and bare adjectives
--     only in capitals; at the start, only with a separator or brackets;
--   - several stamps come off one after another and the strongest is kept;
--   - something must be left, and not an article («Todo CANCELADO»).
-- Only scraped events, and never a name a manager edited.
create function pg_temp.split_title_status(p_title text, out title text, out status text, out strength integer)
language plpgsql
as $$
declare
  r record;
  m text[];
  v_rest text;
  v_found boolean;
  v_separator constant text := '[-–—|·:,/]';
  v_closing constant text := '[])\s!¡.*]*';
begin
  title := btrim(coalesce(p_title, ''));
  status := null;
  strength := null;

  for round in 1..4 loop
    v_found := false;
    for r in
      select * from (values
        (1, 'cancelled',    false, 'cancelad[oa]|cancel·?lat|cancel·?lada|suspendid[oa]|anulad[oa]|cancell?ed'),
        (2, 'postponed',    false, 'aplazad[oa]|post?puest[oa]|ajornat|ajornada|postponed'),
        (3, 'sold-out',     true,  '(?:entradas|localidades)\s+agotadas|entrades\s+exhaurides|sarrerak\s+agortuta|sold[\s-]?out'),
        (3, 'sold-out',     false, 'agotad[oa]|exhaurit|exhaurides'),
        (4, 'rescheduled',  true,  'nueva\s+fecha|nova\s+data|cambio\s+de\s+fecha|new\s+date'),
        (5, 'last-tickets', true,  '[uú]ltimas\s+(?:entradas|localidades)|last\s+tickets'),
        (6, 'venue-change', true,  'cambio\s+de\s+(?:sala|recinto)|canvi\s+de\s+sala'),
        (7, 'extra-date',   true,  '\d{1,2}\s?[ªºa]\s+fecha|(?:segunda|tercera|cuarta)\s+fecha|segona\s+data|(?:2nd|second)\s+date|bigarren\s+(?:eguna|data)'),
        (8, 'coming-soon',  true,  'pr[oó]ximamente|properament|coming\s+soon')
      ) as rules(strength, status, phrase, words)
    loop
      v_rest := null;

      -- «X - CANCELADO», «X (sold out)»: a separator or brackets, any case.
      m := regexp_match(title, '^(.*\S)\s*(?:' || v_separator || '\s*[([]?|[([])\s*(?:' || r.words || ')' || v_closing || '$', 'i');
      if m is not null then
        v_rest := m[1];
      end if;

      -- «X sold out», «X CANCELADO»: only a space before it.
      if v_rest is null then
        if r.phrase then
          m := regexp_match(title, '^(.*\S)\s+(?:' || r.words || ')' || v_closing || '$', 'i');
        else
          m := regexp_match(title, '^(.*\S)\s+(?:' || upper(r.words) || ')' || v_closing || '$');
        end if;
        if m is not null then
          v_rest := m[1];
        end if;
      end if;

      if v_rest is not null then
        v_rest := btrim(rtrim(v_rest, ' -–—|·:,/(['));
        -- Something must be left, and not the end of a sentence.
        if v_rest !~ '[[:alnum:]]{2,}'
           or lower(v_rest) ~ '(^|\s)(el|la|los|las|lo|un|una|the|els|les|de|del|y|e|o|en|a|por|para|con|sin|of|and|is|esta|está|fue|ha|sido|no|muy|todo|nada|casi)$' then
          v_rest := null;
        end if;
      end if;

      -- «CANCELADO: X», «[SOLD OUT] X».
      if v_rest is null then
        m := regexp_match(title, '^[\s¡!*]*[([]\s*(?:' || r.words || ')\s*[])]\s*' || v_separator || '?\s*(.+)$', 'i');
        if m is null then
          m := regexp_match(title, '^[\s¡!*]*(?:' || r.words || ')[!.*]*\s*' || v_separator || '\s*(.+)$', 'i');
        end if;
        if m is not null and m[1] ~ '[[:alnum:]]{2,}' then
          v_rest := btrim(m[1]);
        end if;
      end if;

      if v_rest is not null then
        title := v_rest;
        if strength is null or r.strength < strength then
          status := r.status;
          strength := r.strength;
        end if;
        v_found := true;
        exit;
      end if;
    end loop;
    exit when not v_found;
  end loop;
end;
$$;

create temporary table _stamped on commit drop as
select e.id, e.starts_at, e.status as event_status, s.title as new_name, s.status as stamp
from public.events e
cross join lateral pg_temp.split_title_status(e.name) s
where e.source_id is not null
  and not ('name' = any (coalesce(e.manager_locked_fields, '{}')))
  and s.status is not null
  and s.title <> e.name;

-- normalized_name is the name in lower case without accents, signs or the
-- words the scraper ignores («entradas», «tour»…), so the stamps are cut from
-- it as they look there.
update public.events e
set name = s.new_name,
    normalized_name = coalesce(nullif(btrim(regexp_replace(regexp_replace(e.normalized_name,
      '\m(sold ?out|agotad[oa]s?|exhaurides|exhaurit|sarrerak agortuta|cancelad[oa]|cancel ?lat|cancel ?lada|suspendid[oa]|anulad[oa]|cancell?ed'
      || '|aplazad[oa]|post?puest[oa]|ajornat|ajornada|postponed|nueva fecha|nova data|cambio de fecha|new date'
      || '|ultimas( localidades)?|last|cambio de recinto|cambio de|canvi de'
      || '|[0-9]{1,2} ?a? fecha|(segunda|tercera|cuarta) fecha|segona data|(2nd|second) date|bigarren (eguna|data)'
      || '|proximamente|properament|coming soon)\M', ' ', 'g'), '\s+', ' ', 'g')), ''), e.normalized_name),
    sold_out = e.sold_out or s.stamp = 'sold-out'
from _stamped s
where e.id = s.id;

-- The «tour» read from those titles: «Haze Sold Out - 2ª fecha» had «2ª
-- fecha», which is no tour, and «… - abenduak 28 Sarrerak agortuta» carried
-- the stamp along.
update public.events e
set tour_name = case when t.title = 'xx' then null else nullif(btrim(substr(t.title, 6)), '') end
from public.events x
cross join lateral pg_temp.split_title_status('xx - ' || x.tour_name) t
where x.id = e.id
  and e.tour_name is not null
  and e.source_id is not null
  and t.status is not null;

-- What the stamps said. Upcoming concerts go through the same steps as a
-- manager cancelling or postponing (20261230190000: reservations released,
-- people told). A past concert stamped «CANCELADO» did not happen: it is
-- marked, with nobody to tell.
select public.apply_source_event_status(s.id, s.stamp)
from _stamped s
where s.stamp in ('cancelled', 'postponed')
  and s.starts_at > now();

update public.events e
set status = 'cancelled',
    cancelled_at = coalesce(e.cancelled_at, e.updated_at, now())
from _stamped s
where e.id = s.id
  and s.stamp = 'cancelled'
  and s.starts_at <= now()
  and e.status = 'published';

do $$
begin
  raise notice 'merge_duplicate_concerts: % names cleaned', (select count(*) from _stamped);
end;
$$;

commit;

notify pgrst, 'reload schema';
