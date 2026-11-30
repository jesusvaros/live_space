-- Lookups that Inicio, la Agenda and «Lo que sigues» make on every visit
-- read these tables by their second key column, which the primary keys
-- (event_id, …) do not cover:
--   · events:followed → event_artists where artist_id in (…)
--   · home:going / agenda:history → event_attendance and event_saves where profile_id = me
-- The tables are small today and the server answers well under a second;
-- these indexes keep it that way as they grow (Supabase's advisor lists
-- them as unindexed foreign keys).

create index if not exists event_artists_artist_idx
  on public.event_artists (artist_id, event_id);

create index if not exists event_attendance_profile_status_idx
  on public.event_attendance (profile_id, status);

create index if not exists event_saves_profile_idx
  on public.event_saves (profile_id);
