-- Local check of name_suggestions (migration 20261231170500). Run against a
-- THROWAWAY database with every migration applied, never against production
-- (same setup as event_link_suggestions.sql):
--
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/name_suggestions.sql
--
-- Raises an exception (and stops) on the first broken expectation; prints
-- "name_suggestions: all checks passed" at the end. Everything runs in a
-- transaction that is rolled back.

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'b@example.test'),
  ('00000000-0000-0000-0000-0000000000c1', 'c@example.test');
update public.profiles set app_role = 'admin' where id = '00000000-0000-0000-0000-0000000000c1';

do $$
begin
  if has_table_privilege('anon', 'public.name_suggestions', 'select')
     or has_table_privilege('anon', 'public.name_suggestions', 'insert') then
    raise exception 'anon can use name_suggestions';
  end if;
  if has_column_privilege('authenticated', 'public.name_suggestions', 'status', 'insert')
     or has_column_privilege('authenticated', 'public.name_suggestions', 'suggested_by', 'insert')
     or has_table_privilege('authenticated', 'public.name_suggestions', 'update')
     or has_table_privilege('authenticated', 'public.name_suggestions', 'delete') then
    raise exception 'authenticated can write review columns, update or delete';
  end if;
  if has_function_privilege('anon', 'public.admin_name_suggestions()', 'execute') then
    raise exception 'anon can call admin_name_suggestions';
  end if;
end;
$$;

-- A asks for a venue and an artist: the trigger cleans the text and owns
-- every column but kind, name and city.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true),
       set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

insert into public.name_suggestions (kind, name, city) values ('venue', E'  Sala   Él\tSol ', ' Madrid ');
insert into public.name_suggestions (kind, name) values ('artist', 'Los Punsetes');

do $$
declare
  saved public.name_suggestions;
begin
  select * into saved from public.name_suggestions where kind = 'venue';
  if saved.name <> 'Sala Él Sol' or saved.name_key <> 'sala el sol' or saved.city <> 'Madrid'
     or saved.status <> 'pending' or saved.suggested_by <> '00000000-0000-0000-0000-0000000000a1' then
    raise exception 'insert: %', row_to_json(saved);
  end if;

  -- The same name again (other case and accents): once per person.
  begin
    insert into public.name_suggestions (kind, name) values ('venue', 'SALA EL SOL');
    raise exception 'the same name was accepted twice';
  exception when unique_violation then null;
  end;

  -- Not a name, not a kind.
  begin
    insert into public.name_suggestions (kind, name) values ('venue', ' ?! ');
    raise exception 'an empty name was accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    insert into public.name_suggestions (kind, name) values ('profile', 'Ana');
    raise exception 'an unknown kind was accepted';
  exception when check_violation then null;
  end;

  -- Review columns are not the client's.
  begin
    insert into public.name_suggestions (kind, name, status) values ('artist', 'Otra banda', 'created');
    raise exception 'the client set the status';
  exception when insufficient_privilege then null;
  end;

  -- Only admins list and resolve.
  begin
    perform * from public.admin_name_suggestions();
    raise exception 'a non-admin listed the suggestions';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_resolve_name_suggestion('venue', 'sala el sol', 'dismissed');
    raise exception 'a non-admin resolved a suggestion';
  exception when insufficient_privilege then null;
  end;
end;
$$;

-- Rate limit: 10 in 24 h (2 are in).
do $$
begin
  for i in 1..8 loop
    insert into public.name_suggestions (kind, name) values ('artist', 'Banda ' || i);
  end loop;
  begin
    insert into public.name_suggestions (kind, name) values ('artist', 'Banda once');
    raise exception 'the eleventh name of the day was accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'rate_limited' then raise; end if;
  end;
end;
$$;

-- B asks for the same venue, from another city, and sees only their row.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true),
       set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
insert into public.name_suggestions (kind, name, city) values ('venue', 'sala el sol', 'Sevilla');

do $$
begin
  if (select count(*) from public.name_suggestions) <> 1 then
    raise exception 'B reads rows of other people';
  end if;
end;
$$;

-- The admin sees one row per kind and name, most asked first, and resolves it.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true),
       set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);

do $$
declare
  listed record;
begin
  select * into listed from public.admin_name_suggestions() limit 1;
  -- (Both rows share this transaction's now(): either spelling may be the first.)
  if listed.kind <> 'venue' or listed.name_key <> 'sala el sol' or listed.name not in ('Sala Él Sol', 'sala el sol')
     or listed.people <> 2 or listed.cities <> array['Madrid', 'Sevilla'] then
    raise exception 'admin_name_suggestions: %', row_to_json(listed);
  end if;
  if (select count(*) from public.admin_name_suggestions()) <> 10 then
    raise exception 'admin_name_suggestions rows: %', (select count(*) from public.admin_name_suggestions());
  end if;

  begin
    perform public.admin_resolve_name_suggestion('venue', 'sala el sol', 'created');
    raise exception 'created without a result was accepted';
  exception when sqlstate '22023' then null;
  end;
  if public.admin_resolve_name_suggestion('artist', 'los punsetes', 'dismissed') <> 1 then
    raise exception 'dismiss did not resolve the row';
  end if;
  if public.admin_resolve_name_suggestion('artist', 'los punsetes', 'dismissed') <> 0 then
    raise exception 'a resolved row was resolved again';
  end if;
  if (select count(*) from public.admin_name_suggestions()) <> 9 then
    raise exception 'the dismissed name is still listed';
  end if;
end;
$$;

reset role;

-- The report counts them by kind and status.
do $$
begin
  if not exists (
    select 1 from analytics.suggestions_report(null, null)
    where metric = 'name_suggestions' and dimension = 'venue:pending' and value = 2
  ) or not exists (
    select 1 from analytics.suggestions_report(null, null)
    where metric = 'name_suggestions' and dimension = 'artist:dismissed' and value = 1
  ) then
    raise exception 'suggestions_report: %', (select json_agg(r) from analytics.suggestions_report(null, null) r);
  end if;
end;
$$;

-- Deleting the account takes the person's suggestions with it.
delete from auth.users where id = '00000000-0000-0000-0000-0000000000b1';
do $$
begin
  if exists (select 1 from public.name_suggestions where suggested_by = '00000000-0000-0000-0000-0000000000b1') then
    raise exception 'suggestions survived their owner';
  end if;
end;
$$;

select 'name_suggestions: all checks passed';

rollback;
