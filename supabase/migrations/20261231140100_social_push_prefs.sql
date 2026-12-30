begin;

-- Push notices about people (docs/notificaciones.md, «Avisos sociales»).
-- The hourly sender gains friend_going, weekend_plans, new_moments,
-- moment_liked and new_follower; these are their switches in
-- Ajustes → Notificaciones. new_moments already had its column.
--
--   friends_plans    «Ana va a Morat» and the Thursday «Este finde» summary.
--   social_activity  a new follower, ♥ on your moments.
--
-- Default on, like every other switch: no row (or an old app that never
-- writes these columns) means «yes». Nothing else changes: the sender reads
-- follows, attendance, likes and posts with the service role and applies
-- blocks, private profiles and plans_visibility itself.

alter table public.notification_preferences
  add column if not exists friends_plans boolean not null default true,
  add column if not exists social_activity boolean not null default true;

comment on column public.notification_preferences.friends_plans is
  'Push when people you follow mark «Voy», and the Thursday weekend summary.';
comment on column public.notification_preferences.social_activity is
  'Push when someone follows you or likes a moment of yours.';

commit;

notify pgrst, 'reload schema';
