begin;

-- Explorar, search without results: «Sugerir la sala "x"» / «Sugerir el
-- artista "x"». A signed-in person sends only a name (and, if they want, a
-- city) of a venue or an artist we do not have; no link needed (with a link
-- it is «¿No encuentras un concierto?», event_link_suggestions).
--
-- 1. name_suggestions: one row per person, kind and name. The app inserts
--    (kind, name, city); a trigger cleans the text, forces the review columns
--    and enforces the rate limit (10 per person per 24 h). Owners read their
--    rows; nobody else does.
-- 2. Admin → «Sugeridos»: admin_name_suggestions() lists the pending ones,
--    one row per kind and name (how many people, never who), and
--    admin_resolve_name_suggestion() marks them created or dismissed.
-- 3. analytics.suggestions_report counts them (name_suggestions) and the
--    client events of the empty search.
--
-- Additive only. Account deletion: suggested_by cascades from profiles.

-- ---------------------------------------------------------------------------
-- 1. Suggestions
-- ---------------------------------------------------------------------------

create table if not exists public.name_suggestions (
  id uuid primary key default extensions.gen_random_uuid(),
  kind text not null check (kind in ('venue', 'artist')),
  name text not null check (char_length(name) between 2 and 120),
  -- search_normalize(name): «Sala Él Sol» and «sala el sol» are the same one.
  name_key text not null check (char_length(name_key) between 2 and 120),
  city text check (city is null or char_length(city) between 1 and 80),
  suggested_by uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'created', 'dismissed')),
  result_venue_place_id uuid references public.venue_places(id) on delete set null,
  result_artist_id uuid references public.artists(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint name_suggestions_once unique (suggested_by, kind, name_key)
);

create index if not exists name_suggestions_queue_idx
  on public.name_suggestions (kind, name_key)
  where status = 'pending';
create index if not exists name_suggestions_by_person_idx
  on public.name_suggestions (suggested_by, created_at desc);

comment on table public.name_suggestions is
  'Venues and artists people ask for by name from an empty search in Explorar. Inserted by the owner (trigger cleans and rate-limits), reviewed in Admin → «Sugeridos».';

-- Before every insert: clean text, review columns at their start values
-- whatever the client sent, and at most 10 names per person in 24 h. A
-- trigger (not an RPC) so the limit holds for any insert path the table
-- grants; the advisory lock makes two parallel inserts count each other.
create or replace function public.name_suggestions_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  recent integer;
begin
  -- Control characters out, runs of spaces to one, trimmed.
  new.name := left(btrim(regexp_replace(regexp_replace(coalesce(new.name, ''), '[[:cntrl:]]', ' ', 'g'), '\s+', ' ', 'g')), 120);
  new.name_key := left(public.search_normalize(new.name), 120);
  if char_length(new.name) < 2 or char_length(new.name_key) < 2 then
    raise exception using errcode = '22023', message = 'invalid_name';
  end if;
  new.city := nullif(left(btrim(regexp_replace(regexp_replace(coalesce(new.city, ''), '[[:cntrl:]]', ' ', 'g'), '\s+', ' ', 'g')), 80), '');

  if caller is not null then
    new.suggested_by := caller;
    new.status := 'pending';
    new.result_venue_place_id := null;
    new.result_artist_id := null;
    new.reviewed_at := null;
    new.created_at := now();

    perform pg_advisory_xact_lock(hashtextextended(caller::text || ':name-suggestions', 0));
    select count(*) into recent
    from public.name_suggestions
    where suggested_by = caller
      and created_at > now() - interval '24 hours';
    if recent >= 10 then
      raise exception using errcode = 'P0001', message = 'rate_limited',
        hint = 'At most 10 names per person every 24 hours.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists name_suggestions_before_insert on public.name_suggestions;
create trigger name_suggestions_before_insert
  before insert on public.name_suggestions
  for each row execute function public.name_suggestions_before_insert();

revoke all on function public.name_suggestions_before_insert() from public, anon, authenticated;

alter table public.name_suggestions enable row level security;

drop policy if exists name_suggestions_read_own on public.name_suggestions;
create policy name_suggestions_read_own on public.name_suggestions for select to authenticated
  using (suggested_by = (select auth.uid()));
drop policy if exists name_suggestions_insert_own on public.name_suggestions;
create policy name_suggestions_insert_own on public.name_suggestions for insert to authenticated
  with check (suggested_by = (select auth.uid()));

revoke all on public.name_suggestions from public, anon, authenticated;
grant select on public.name_suggestions to authenticated;
grant insert (kind, name, city) on public.name_suggestions to authenticated;
grant all on public.name_suggestions to service_role;

-- ---------------------------------------------------------------------------
-- 2. Admin: list and resolve
-- ---------------------------------------------------------------------------

-- One row per kind and name (several people may ask for the same one). Who
-- asked is not returned: the admin only needs how many. Most asked first.
create or replace function public.admin_name_suggestions()
returns table (
  kind text,
  name_key text,
  name text,
  cities text[],
  people integer,
  first_sent_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.current_user_is_admin() then
    raise exception using errcode = '42501', message = 'admin_only';
  end if;
  return query
    select
      s.kind,
      s.name_key,
      (array_agg(s.name order by s.created_at))[1],
      coalesce(array_agg(distinct s.city) filter (where s.city is not null), array[]::text[]),
      count(*)::integer,
      min(s.created_at)
    from public.name_suggestions s
    where s.status = 'pending'
    group by s.kind, s.name_key
    order by count(*) desc, min(s.created_at)
    limit 200;
end;
$$;

-- p_action 'created' (with the venue or artist the admin just created, or
-- found: it may already exist under another spelling) or 'dismissed'.
-- Applies to every pending row of that kind and name.
create or replace function public.admin_resolve_name_suggestion(
  p_kind text,
  p_name_key text,
  p_action text,
  p_venue_place_id uuid default null,
  p_artist_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed integer;
begin
  if not public.current_user_is_admin() then
    raise exception using errcode = '42501', message = 'admin_only';
  end if;
  if p_action = 'created' then
    if (p_venue_place_id is null) = (p_artist_id is null) then
      raise exception using errcode = '22023', message = 'one_result_required';
    end if;
    update public.name_suggestions
      set status = 'created',
          result_venue_place_id = p_venue_place_id,
          result_artist_id = p_artist_id,
          reviewed_at = now()
      where kind = p_kind and name_key = p_name_key and status = 'pending';
  elsif p_action = 'dismissed' then
    update public.name_suggestions
      set status = 'dismissed',
          reviewed_at = now()
      where kind = p_kind and name_key = p_name_key and status = 'pending';
  else
    raise exception using errcode = '22023', message = 'invalid_action';
  end if;
  get diagnostics changed = row_count;
  return changed;
end;
$$;

revoke all on function public.admin_name_suggestions() from public, anon;
revoke all on function public.admin_resolve_name_suggestion(text, text, text, uuid, uuid) from public, anon;
grant execute on function public.admin_name_suggestions() to authenticated;
grant execute on function public.admin_resolve_name_suggestion(text, text, text, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Analytics: suggestions_report also counts them
-- ---------------------------------------------------------------------------

-- Same as 20261113000200 plus name_suggestions (kind:status) and the client
-- events of the empty search.
create or replace function analytics.suggestions_report(p_from date, p_to date)
returns table (metric text, dimension text, value numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with t as (
    select coalesce(p_from, analytics._today() - 29)::timestamp at time zone analytics.timezone() as t0,
           (coalesce(p_to, analytics._today()) + 1)::timestamp at time zone analytics.timezone() as t1
  ), links as (
    select s.* from public.event_link_suggestions s, t
    where s.created_at >= t.t0 and s.created_at < t.t1 and not analytics._is_excluded(s.suggested_by)
  ), setlists as (
    select s.* from public.setlist_proposals s, t
    where s.created_at >= t.t0 and s.created_at < t.t1 and not analytics._is_excluded(s.proposed_by)
  )
  select 'link_suggestions', links.status, count(*)::numeric from links group by 2
  union all select * from (
    select 'link_hosts'::text, links.url_host, count(*)::numeric from links group by 2 order by 3 desc limit 10) h
  union all select 'name_suggestions', n.kind || ':' || n.status, count(*)
    from public.name_suggestions n, t
    where n.created_at >= t.t0 and n.created_at < t.t1 and not analytics._is_excluded(n.suggested_by) group by 2
  union all select 'setlist_proposals', setlists.status, count(*) from setlists group by 2
  union all select 'setlist_review_hours', 'p50',
    round((percentile_cont(0.5) within group (order by extract(epoch from setlists.reviewed_at - setlists.created_at) / 3600))::numeric, 1)
    from setlists where setlists.reviewed_at is not null having count(*) > 0
  union all select 'concert_proposals', p.reviewer || ':' || p.status, count(*)
    from public.event_proposals p, t
    where p.created_at >= t.t0 and p.created_at < t.t1 and not analytics._is_excluded(p.proposed_by) group by 2
  union all select 'entity_claims', c.status, count(*)
    from public.entity_claims c, t
    where c.created_at >= t.t0 and c.created_at < t.t1 and not analytics._is_excluded(c.claimant_id) group by 2
  union all select 'venue_feedback', '', count(*)
    from public.venue_feedback f, t
    where f.created_at >= t.t0 and f.created_at < t.t1 and not analytics._is_excluded(f.profile_id)
  union all select 'client_events', e.name, count(*) from t, analytics._events(t.t0, t.t1) e
    where e.name in ('suggestion_sent', 'setlist_proposed', 'name_suggestion_sent', 'search_empty', 'search_add_open') group by 2
$$;

comment on function analytics.suggestions_report(date, date) is
  'What the audience proposes, created in the range, (metric, dimension, value): link_suggestions by status, link_hosts (top 10), name_suggestions by kind:status, setlist_proposals by status, setlist_review_hours p50, concert_proposals by reviewer:status, entity_claims by status, venue_feedback, client_events (suggestion_sent, setlist_proposed, name_suggestion_sent, search_empty, search_add_open).';

revoke all on function analytics.suggestions_report(date, date) from public;
grant execute on function analytics.suggestions_report(date, date) to analytics_reader;

commit;

notify pgrst, 'reload schema';
