begin;

-- Status words in scraped titles: «Las Rodes CANCELADO», «Metrika sold out»,
-- «The Cat Empire próximamente».
--
-- Venues stamp the state of a concert on its title, and the title was
-- published as the concert's name. Worse, the stamped name is another name:
-- Sala Pandora's «Las Rodes APLAZADO» (November) and «Las Rodes CANCELADO»
-- (December) became two concerts on the same night, neither marked as
-- cancelled.
--
-- The pipeline now takes the stamp off the name and keeps it as a status
-- (src/normalize/titleStatus.ts, docs/scraping.md). The schema holds two of
-- them: cancelled (status 'cancelled' + cancelled_at) and postponed without a
-- new date (date_tbc + postponed_from). There is no field for «sold out»,
-- «nueva fecha» or «próximamente»: those only come off the name.
--
-- This migration adds the function the pipeline calls and cleans the upcoming
-- concerts already published.

-- ---------------------------------------------------------------------------
-- 1. What a source's stamp does to a concert
-- ---------------------------------------------------------------------------
-- The same steps as cancel_event / postpone_event(null) (20261124004000),
-- for the scraper: no person behind it (actor null, the change log says
-- 'scraper'), and it never undoes what someone did:
--   - only a published concert that has not happened;
--   - never one already cancelled; «postponed» never over a postponement.
-- Returns what it did: 'cancelled', 'postponed' or 'unchanged'.
-- SECURITY DEFINER and service_role only: the app cannot call it.

create or replace function public.apply_source_event_status(p_event_id uuid, p_status text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events%rowtype;
  v_released uuid[];
  v_paid integer;
begin
  if p_status is null or p_status not in ('cancelled', 'postponed') then
    return 'unchanged';
  end if;

  select * into v_event from public.events where id = p_event_id for update;
  if not found
     or v_event.status <> 'published'
     or v_event.cancelled_at is not null
     or v_event.starts_at < now() - interval '1 day' then
    return 'unchanged';
  end if;

  if p_status = 'postponed' then
    if v_event.date_tbc or v_event.postponed_from is not null then
      return 'unchanged';
    end if;
    update public.events
    set date_tbc = true, postponed_from = starts_at
    where id = p_event_id;
    -- Held until there is a date.
    update public.merch_orders set expires_at = null
    where event_id = p_event_id and status = 'reserved';
    insert into public.event_notices (event_id, kind, reason, starts_at, created_by)
    values (p_event_id, 'date_tbc', null, null, null);
    insert into public.event_change_log (event_id, actor_id, action, reason, metadata)
    values (p_event_id, null, 'postpone_tbc', null,
            jsonb_build_object('from', v_event.starts_at, 'to', null, 'by', 'scraper'));
    return 'postponed';
  end if;

  update public.events
  set status = 'cancelled', cancelled_at = now(), cancel_reason = null
  where id = p_event_id;

  -- Reservations and unpaid checkouts are released; their stock goes back.
  with released as (
    update public.merch_orders
    set status = 'cancelled', cancelled_at = now()
    where event_id = p_event_id and status in ('reserved', 'pending')
    returning id
  )
  select coalesce(array_agg(id), '{}') into v_released from released;

  if cardinality(v_released) > 0 then
    update public.merch_variants v
    set stock = v.stock + s.quantity
    from (
      select variant_id, sum(quantity)::integer as quantity
      from public.merch_order_lines
      where order_id = any(v_released) and variant_id is not null
      group by variant_id
    ) s
    where v.id = s.variant_id and v.stock is not null;
  end if;

  select count(*)::integer into v_paid
  from public.merch_orders
  where event_id = p_event_id and status = 'paid';

  insert into public.event_notices (event_id, kind, reason, created_by)
  values (p_event_id, 'cancelled', null, null);

  insert into public.event_change_log (event_id, actor_id, action, reason, metadata)
  values (p_event_id, null, 'cancel', null,
          jsonb_build_object('released_orders', cardinality(v_released), 'paid_orders', v_paid, 'by', 'scraper'));

  return 'cancelled';
end;
$$;

revoke all on function public.apply_source_event_status(uuid, text) from public;
revoke all on function public.apply_source_event_status(uuid, text) from anon, authenticated;
grant execute on function public.apply_source_event_status(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. The upcoming concerts already published with a stamp in the name
-- ---------------------------------------------------------------------------
-- Same rule as titleStatus.ts for a stamp at the end of the title:
--   - phrases in any case: sold out, entradas agotadas, nueva fecha,
--     próximamente, coming soon;
--   - adjectives (cancelado, aplazado, agotado…) after a plain space only in
--     capitals; after a separator or in brackets, in any case.
-- Something has to be left before it, and a name a manager edited is not
-- touched. Past concerts are left as they are.

create temporary table _stamp_rules (kind text, strength integer, ord integer, pattern text) on commit drop;
insert into _stamp_rules values
  -- After a separator or in brackets, any case.
  ('cancelled', 1, 1, '(?i)^(.*\S)\s*(?:[-–—|·:,/]\s*[([]?|[([])\s*(?:cancelad[oa]|suspendid[oa]|anulad[oa]|cancell?ed)[])\s!.*]*$'),
  ('postponed', 2, 1, '(?i)^(.*\S)\s*(?:[-–—|·:,/]\s*[([]?|[([])\s*(?:aplazad[oa]|post?puest[oa]|postponed)[])\s!.*]*$'),
  ('sold-out', 3, 1, '(?i)^(.*\S)\s*(?:[-–—|·:,/]\s*[([]?|[([])\s*(?:sold[ -]?out|(?:entradas|localidades) agotadas|agotad[oa])[])\s!.*]*$'),
  ('rescheduled', 4, 1, '(?i)^(.*\S)\s*(?:[-–—|·:,/]\s*[([]?|[([])\s*(?:nueva fecha|cambio de fecha|new date)[])\s!.*]*$'),
  ('coming-soon', 5, 1, '(?i)^(.*\S)\s*(?:[-–—|·:,/]\s*[([]?|[([])\s*(?:pr[oó]ximamente|coming soon)[])\s!.*]*$'),
  -- After a plain space: adjectives only in capitals, phrases in any case.
  ('cancelled', 1, 2, '^(.*\S)\s+(?:CANCELAD[OA]|SUSPENDID[OA]|ANULAD[OA]|CANCELL?ED)[\s!.*]*$'),
  ('postponed', 2, 2, '^(.*\S)\s+(?:APLAZAD[OA]|POST?PUEST[OA]|POSTPONED)[\s!.*]*$'),
  ('sold-out', 3, 2, '^(.*\S)\s+(?:AGOTAD[OA])[\s!.*]*$'),
  ('sold-out', 3, 2, '(?i)^(.*\S)\s+(?:sold[ -]?out|(?:entradas|localidades) agotadas)[\s!.*]*$'),
  ('rescheduled', 4, 2, '(?i)^(.*\S)\s+(?:nueva fecha|cambio de fecha|new date)[\s!.*]*$'),
  ('coming-soon', 5, 2, '(?i)^(.*\S)\s+(?:pr[oó]ximamente|coming soon)[\s!.*]*$');

create temporary table _stamped on commit drop as
select distinct on (e.id)
       e.id,
       rtrim((regexp_match(e.name, r.pattern))[1], ' -–—|·:,/([') as new_name,
       -- normalized_name is the name in lower case without accents or signs.
       btrim(regexp_replace(
         e.normalized_name,
         '\s+(cancelad[oa]|suspendid[oa]|anulad[oa]|cancell?ed|aplazad[oa]|post?puest[oa]|postponed|sold ?out|entradas agotadas|localidades agotadas|agotad[oa]|nueva fecha|cambio de fecha|new date|proximamente|coming soon)\s*$',
         '')) as new_normalized_name,
       r.kind,
       r.strength
from public.events e
join _stamp_rules r on e.name ~ r.pattern
where e.status = 'published'
  and e.starts_at > now()
  and not ('name' = any (e.manager_locked_fields))
order by e.id, r.strength, r.ord;

-- A name that would be left as an article or a single letter is a name.
delete from _stamped
where char_length(new_name) < 2
   or new_normalized_name = ''
   or lower(new_name) ~ '(^|\s)(el|la|los|las|lo|un|una|the|els|les|de|del|y|e|o|en|a|por|para|con|sin|of|and|is|est[aá]|fue|ha|sido|no|muy|todo|nada|casi)$';

-- The same concert published once per stamp (same venue, same start, same
-- name once cleaned), or next to its unstamped self: the oldest row stays and
-- takes the strongest status of the group.
create temporary table _stamp_members on commit drop as
select e.id,
       e.created_at,
       e.venue_place_id,
       e.starts_at,
       coalesce(s.new_normalized_name, e.normalized_name) as clean_name,
       s.kind,
       s.strength
from public.events e
left join _stamped s on s.id = e.id
where e.status = 'published' and e.starts_at > now();

create temporary table _stamp_groups on commit drop as
select m.id,
       first_value(m.id) over w as keeper_id,
       min(m.strength) over (partition by m.venue_place_id, m.starts_at, m.clean_name) as group_strength
from _stamp_members m
where exists (
  select 1 from _stamp_members x
  where x.venue_place_id = m.venue_place_id and x.starts_at = m.starts_at
    and x.clean_name = m.clean_name and x.strength is not null
)
window w as (partition by m.venue_place_id, m.starts_at, m.clean_name order by m.created_at, m.id);

-- Twins nobody is attached to go; their captures now belong to the row that
-- stays (a capture without its event would be published again).
create temporary table _stamp_twins on commit drop as
select g.id as twin_id, g.keeper_id
from _stamp_groups g
where g.id <> g.keeper_id
  and not exists (select 1 from public.event_attendance x where x.event_id = g.id)
  and not exists (select 1 from public.event_saves x where x.event_id = g.id)
  and not exists (select 1 from public.posts x where x.event_id = g.id)
  and not exists (select 1 from public.media_assets x where x.event_id = g.id)
  and not exists (select 1 from public.media_upload_reservations x where x.event_id = g.id)
  and not exists (select 1 from public.merch_orders x where x.event_id = g.id)
  and not exists (select 1 from public.event_merch x where x.event_id = g.id)
  and not exists (select 1 from public.event_proposals x where x.event_id = g.id);

update public.staging_events s
set published_event_id = t.keeper_id
from _stamp_twins t
where s.published_event_id = t.twin_id;

update public.event_link_suggestions s
set result_event_id = t.keeper_id
from _stamp_twins t
where s.result_event_id = t.twin_id;

delete from public.events
where id in (select twin_id from _stamp_twins);

-- The names, clean.
update public.events e
set name = s.new_name,
    normalized_name = s.new_normalized_name
from _stamped s
where e.id = s.id;

-- And what the stamps said, on the row that stays.
select public.apply_source_event_status(
         g.keeper_id,
         case g.group_strength when 1 then 'cancelled' when 2 then 'postponed' end)
from (select distinct keeper_id, group_strength from _stamp_groups) g
where g.group_strength in (1, 2);

commit;

notify pgrst, 'reload schema';
