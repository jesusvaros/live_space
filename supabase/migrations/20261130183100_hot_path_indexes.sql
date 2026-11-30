-- Indexes for lookups on the hot path that no index covered:
--   · media_assets by subject: an artist's / venue's own published photos,
--     newest first (profiles, the map's artist thumbnails). Partial: only
--     the rows those reads keep.
--   · events by created_by: «tus conciertos» of a manager and RLS checks on
--     the creator.
--   · user_blocks by blocked_id: block checks run in both directions
--     (friends_going, feeds); the primary key only covers blocker_id first.
-- Additive only; no policy changes.

create index if not exists media_assets_subject_published_idx
  on public.media_assets (subject_id, created_at desc)
  where kind = 'image' and status = 'published' and deleted_at is null;

create index if not exists events_created_by_idx
  on public.events (created_by);

create index if not exists user_blocks_blocked_idx
  on public.user_blocks (blocked_id);
