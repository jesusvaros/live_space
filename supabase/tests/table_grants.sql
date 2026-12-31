-- Local check of the table privileges of anon and authenticated in public
-- (migration 20261231223700). Run against a THROWAWAY database with every
-- migration applied (docker setup in delete_my_account.sql), never
-- production. Everything is rolled back.
--
-- Nothing in public may be truncated, referenced or given triggers by the
-- two roles of the app, profiles takes neither INSERT nor DELETE from them,
-- a table created afterwards does not get the three privileges back, and the
-- writes the app does make still work.

begin;

do $$
declare
  leaked text;
begin
  select string_agg(format('%s:%s:%s', r.rolname, c.relname, p.priv), ', ' order by c.relname, r.rolname, p.priv)
  into leaked
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join (values ('anon'), ('authenticated')) as r(rolname)
  cross join (values ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as p(priv)
  where n.nspname = 'public'
    and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and has_table_privilege(r.rolname, c.oid, p.priv);
  if leaked is not null then raise exception 'privileges left in public: %', leaked; end if;

  if has_table_privilege('anon', 'public.profiles', 'INSERT')
    or has_table_privilege('anon', 'public.profiles', 'DELETE')
    or has_table_privilege('authenticated', 'public.profiles', 'INSERT')
    or has_table_privilege('authenticated', 'public.profiles', 'DELETE') then
    raise exception 'profiles still takes INSERT or DELETE from anon/authenticated';
  end if;

  -- What the app does need is still there.
  if not has_table_privilege('authenticated', 'public.profiles', 'SELECT')
    or not has_table_privilege('authenticated', 'public.profiles', 'UPDATE') then
    raise exception 'authenticated lost SELECT or UPDATE on profiles';
  end if;
  if not has_table_privilege('authenticated', 'public.follows', 'INSERT')
    or not has_table_privilege('authenticated', 'public.follows', 'DELETE')
    or not has_table_privilege('authenticated', 'public.event_attendance', 'INSERT')
    or not has_table_privilege('authenticated', 'public.posts', 'UPDATE')
    or not has_table_privilege('anon', 'public.events', 'SELECT') then
    raise exception 'a privilege the app uses was revoked';
  end if;
  if not has_table_privilege('service_role', 'public.profiles', 'INSERT')
    or not has_table_privilege('service_role', 'public.profiles', 'DELETE') then
    raise exception 'service_role lost privileges on profiles';
  end if;
end $$;

-- A table created from now on (as postgres, like the migrations).
set local role postgres;
create table public.zz_grants_probe (id integer primary key);
reset role;

do $$
declare
  role_name text;
  priv text;
begin
  foreach role_name in array array['anon', 'authenticated'] loop
    foreach priv in array array['TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      if has_table_privilege(role_name, 'public.zz_grants_probe', priv) then
        raise exception 'a new table grants % to %', priv, role_name;
      end if;
    end loop;
  end loop;
end $$;

-- And the refusals as the roles see them.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d1', 'd@example.test');
insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000000d1') on conflict do nothing;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true);

do $$
declare
  refused boolean;
  n integer;
begin
  refused := false;
  begin
    truncate public.profiles cascade;
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'authenticated can truncate profiles'; end if;

  refused := false;
  begin
    truncate public.follows;
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'authenticated can truncate follows'; end if;

  refused := false;
  begin
    insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000000d2');
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'authenticated can insert into profiles'; end if;

  refused := false;
  begin
    delete from public.profiles where id = '00000000-0000-0000-0000-0000000000d1';
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'authenticated can delete from profiles'; end if;

  -- The own row is still read and updated.
  update public.profiles set bio = 'hola' where id = '00000000-0000-0000-0000-0000000000d1';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'own profile update touched % rows', n; end if;
end $$;

reset role;
set local role anon;

do $$
declare
  refused boolean;
begin
  refused := false;
  begin
    truncate public.events cascade;
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'anon can truncate events'; end if;
end $$;

reset role;

do $$
begin
  raise notice 'table_grants: all checks passed';
end $$;

rollback;
