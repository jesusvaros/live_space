-- Table privileges that nobody needs, taken away from the two roles the app
-- connects with (anon and authenticated).
--
-- 1. TRUNCATE, REFERENCES and TRIGGER on every table and view of public.
--    They came with the default privileges of the schema ("grant all") and no
--    request of the app can use them: PostgREST only reads, inserts, updates,
--    deletes and calls functions, and no function that runs with the caller's
--    rights truncates a table or creates triggers or foreign keys. Row level
--    security does not cover TRUNCATE, so the grant was the only thing in the
--    way.
--
-- 2. INSERT and DELETE on public.profiles. Production already had them
--    revoked (by hand, not recorded in any migration), so a database built
--    from the migrations was more permissive than the real one. The row is
--    created with the account (handle_new_user) and removed with it
--    (delete_my_account, on delete cascade), both with the owner's rights;
--    people only read and UPDATE their own row.
--
-- 3. The default privileges of public, so the tables created from now on do
--    not get the three privileges of point 1 again.
--
-- INSERT, UPDATE and DELETE on the other tables are left as they are: row
-- level security decides there. service_role and postgres are not touched.
-- Running it twice changes nothing.

revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

revoke insert, delete on table public.profiles from anon, authenticated;

-- Migrations create the tables as postgres; the defaults of supabase_admin
-- (the other owner with defaults in public) cannot be changed from here.
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from anon, authenticated;
