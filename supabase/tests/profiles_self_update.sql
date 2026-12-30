-- Local check of what a signed-in person may write on public.profiles (grants
-- and policies of 20260717000200; the app relies on them in
-- AuthContext.updateProfile, a plain UPDATE of the own row). Run against a
-- THROWAWAY database with every migration applied (docker setup in
-- delete_my_account.sql), never production. Everything is rolled back.
--
-- The row is created with the account (handle_new_user), so people can
-- UPDATE but not INSERT: an upsert (INSERT ... ON CONFLICT) is refused with
-- 42501 even when the row exists. That was the bug: the home city and
-- Ajustes → Perfil were saved with an upsert and never arrived.

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'b@example.test');
insert into public.profiles (id) select id from auth.users where email like '%@example.test' on conflict do nothing;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);

do $$
declare
  n integer;
  refused boolean;
begin
  -- The own row: the columns the app edits.
  update public.profiles
  set primary_city = 'Sevilla', display_name = 'A', bio = 'hola', external_links = '{"website":"https://example.test"}'
  where id = '00000000-0000-0000-0000-0000000000a1';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'own profile update touched % rows', n; end if;
  if (select primary_city from public.profiles where id = '00000000-0000-0000-0000-0000000000a1') <> 'Sevilla' then
    raise exception 'primary_city was not saved';
  end if;

  -- Somebody else's row: nothing happens.
  update public.profiles set primary_city = 'Sevilla' where id = '00000000-0000-0000-0000-0000000000b1';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'updated another profile (% rows)', n; end if;

  -- The own row cannot be handed to another id.
  refused := false;
  begin
    update public.profiles set id = '00000000-0000-0000-0000-0000000000c1' where id = '00000000-0000-0000-0000-0000000000a1';
  exception when others then refused := true;
  end;
  if not refused then raise exception 'profile id could be changed'; end if;

  -- The role stays out of reach.
  refused := false;
  begin
    update public.profiles set app_role = 'admin' where id = '00000000-0000-0000-0000-0000000000a1';
  exception when others then refused := true;
  end;
  if not refused then raise exception 'app_role could be changed'; end if;

  -- No INSERT (no grant in production, no policy anywhere: 42501 either
  -- way), so no upsert, and no DELETE.
  refused := false;
  begin
    insert into public.profiles (id, primary_city) values ('00000000-0000-0000-0000-0000000000a1', 'Madrid')
    on conflict (id) do update set primary_city = excluded.primary_city;
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'upsert on profiles is allowed: review the INSERT grant'; end if;

  -- Refused by the grant (production) or left without rows by RLS.
  n := 0;
  begin
    delete from public.profiles where id = '00000000-0000-0000-0000-0000000000a1';
    get diagnostics n = row_count;
  exception when insufficient_privilege then n := 0;
  end;
  if n <> 0 then raise exception 'profiles can be deleted'; end if;
end $$;

reset role;

do $$
begin
  if (select app_role::text from public.profiles where id = '00000000-0000-0000-0000-0000000000a1') = 'admin' then
    raise exception 'app_role changed';
  end if;
  raise notice 'profiles_self_update: all checks passed';
end $$;

rollback;
