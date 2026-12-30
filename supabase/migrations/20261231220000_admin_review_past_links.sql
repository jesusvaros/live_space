-- Admin review queue: a link sent by a person may be of a concert that
-- already happened (docs/scraping.md, "Conciertos ya pasados"; up to 548 days
-- back, PAST_LINK_MAX_AGE_MS in src/pipeline/confidenceDecision.ts). From a
-- ticket seller we do not trust blindly it waits for a person, and the queue
-- only showed upcoming rows: it would wait for ever, unseen.
--
-- The three functions that read "upcoming" staging rows now also read the
-- rows of the user-suggestion sources (scrape_sources.metadata.userSuggestions)
-- of the last 548 days. Nothing else changes: same signatures, same guards,
-- and `create or replace` keeps their grants.

begin;

create or replace function public.admin_staging_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  perform public._admin_guard(false);
  with s as (
    select se.review_status, se.source_id,
           public._staging_reason(se.review_status, se.decision_reasons, se.processing_error, se.normalized_payload, se.extracted_starts_at) as reason
    from public.staging_events se
    join public.scrape_sources own on own.id = se.source_id
    where se.extracted_starts_at is null or se.extracted_starts_at >= now() - interval '1 day'
       or (own.metadata @> '{"userSuggestions": true}'::jsonb and se.extracted_starts_at >= now() - interval '548 days')
  )
  select jsonb_build_object(
    'by_status', coalesce((select jsonb_object_agg(review_status, n) from (select review_status, count(*) n from s group by 1) x), '{}'),
    'pending_by_reason', coalesce((select jsonb_object_agg(reason, n) from (select reason, count(*) n from s where review_status = 'pending' group by 1) x), '{}'),
    'pending_by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source_id', x.source_id, 'name', src.name, 'pending', x.n) order by x.n desc)
      from (select source_id, count(*) n from s where review_status = 'pending' group by 1) x
      join public.scrape_sources src on src.id = x.source_id), '[]')
  ) into result;
  return result;
end;
$$;

comment on function public.admin_staging_summary() is
  'Admin: upcoming staging rows (and past ones from links people sent, 548 days back) by review_status, pending ones by reason and by source.';

create or replace function public.admin_staging_list(
  p_status text default 'pending', p_reason text default null, p_source uuid default null,
  p_search text default null, p_upcoming boolean default true, p_limit int default 50, p_offset int default 0)
returns table (
  id uuid, source_id uuid, source_name text, source_url text, title text, date_text text, starts_at timestamptz,
  venue text, city text, artists text[], confidence numeric, review_status text, reason text, reasons text[],
  processing_error text, published_event_id uuid, created_at timestamptz, updated_at timestamptz, total bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  q text := nullif(trim(p_search), '');
begin
  perform public._admin_guard(false);
  return query
    with s as (
      select se.*, src.name as src_name,
             public._staging_reason(se.review_status, se.decision_reasons, se.processing_error, se.normalized_payload, se.extracted_starts_at) as why
      from public.staging_events se
      join public.scrape_sources src on src.id = se.source_id
      where (p_status is null or p_status = 'all' or se.review_status::text = p_status)
        and (p_source is null or se.source_id = p_source)
        and (not coalesce(p_upcoming, true) or se.extracted_starts_at is null or se.extracted_starts_at >= now() - interval '1 day'
             or (src.metadata @> '{"userSuggestions": true}'::jsonb and se.extracted_starts_at >= now() - interval '548 days'))
        and (q is null or se.extracted_title ilike '%' || q || '%' or se.extracted_venue_name ilike '%' || q || '%'
             or array_to_string(se.extracted_artist_names, ' ') ilike '%' || q || '%' or se.source_url ilike '%' || q || '%')
    )
    select s.id, s.source_id, s.src_name, s.source_url, s.extracted_title, s.extracted_date_text,
           coalesce((s.normalized_payload ->> 'startsAt')::timestamptz, s.extracted_starts_at),
           s.extracted_venue_name, s.extracted_city, s.extracted_artist_names, s.confidence::numeric,
           s.review_status::text, s.why, s.decision_reasons, s.processing_error, s.published_event_id,
           s.created_at, s.updated_at, count(*) over ()
    from s
    where p_reason is null or s.why = p_reason
    order by coalesce(s.extracted_starts_at, s.created_at) asc, s.id
    limit greatest(1, least(coalesce(p_limit, 50), 200)) offset greatest(0, coalesce(p_offset, 0));
end;
$$;

comment on function public.admin_staging_list(text, text, uuid, text, boolean, int, int) is
  'Admin: scraped rows by status (pending|approved|rejected|merged|all), reason, source and text; upcoming only by default, plus past ones from links people sent (548 days back); soonest first; total = rows matching.';

create or replace function public.admin_sources()
returns table (
  id uuid, name text, city text, parser_key text, base_url text, is_active boolean, last_success_at timestamptz,
  health_score numeric, pending bigint, last_run_status text, last_run_at timestamptz, last_run_error text,
  last_run_raw int, last_run_published int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public._admin_guard(false);
  return query
    select src.id, src.name, src.city, src.parser_key, src.base_url, src.is_active, src.last_success_at,
           src.health_score::numeric,
           (select count(*) from public.staging_events se where se.source_id = src.id and se.review_status = 'pending'
              and (se.extracted_starts_at is null or se.extracted_starts_at >= now() - interval '1 day'
                   or (src.metadata @> '{"userSuggestions": true}'::jsonb and se.extracted_starts_at >= now() - interval '548 days'))),
           r.status::text, r.started_at, r.error_message, r.raw_count, r.published_count
    from public.scrape_sources src
    left join lateral (
      select sr.status, sr.started_at, sr.error_message, sr.raw_count, sr.published_count
      from public.scrape_runs sr where sr.source_id = src.id order by sr.started_at desc limit 1
    ) r on true
    order by src.is_active desc, src.name;
end;
$$;

commit;
