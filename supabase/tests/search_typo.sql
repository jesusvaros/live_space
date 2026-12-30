-- Local check of the typo tolerance of search_all() (migration
-- 20261230140000): search_typo, search_tier and the search itself. Run
-- against a THROWAWAY database with every migration applied (docker setup in
-- delete_my_account.sql), never production. Raises an exception on the first
-- broken expectation; prints "search_typo: all checks passed" at the end.
-- Everything is rolled back.

begin;

-- 1. Word by word, on normalized text: (name, query, expected).
do $$
declare
  c record;
begin
  for c in
    select * from (values
      -- two neighbours swapped: one slip
      ('vetusta morla', 'vetsuta', true),
      ('rosalia', 'rosalai', true),
      ('love of lesbian', 'lvoe', true),
      -- a letter missing, extra or wrong
      ('sala malandar', 'malandr', true),
      ('sala malandar', 'malanddar', true),
      ('depresion sonora', 'deprecion', true),
      -- 8+ letters forgive two slips
      ('depresion sonora', 'depresoin sonroa', true),
      ('quebrantahuesos', 'kebrantahuesos', false),
      ('quebrantahuesos', 'quebrantauesso', true),
      -- still typing: the beginning of a longer word
      ('vetusta morla', 'vetsu', true),
      ('vetusta morla', 'vetsut', true),
      -- several words, any order, each one a start or a typo
      ('vetusta morla', 'morla vetsuta', true),
      ('vetusta morla', 'vetsuta la', false),
      ('sala malandar', 'sala malandr', true),
      -- noise: short words forgive nothing
      ('sala apolo', 'sol', false),
      ('sala apolo', 'sla', false),
      ('los planetas', 'las', false),
      -- the first letter must be right
      ('vetusta morla', 'betusta', false),
      -- 4 to 7 letters: one slip, not two
      ('rosana', 'rosalai', false),
      ('malanima', 'malandr', false),
      ('vetusta morla', 'vutesta', false),
      ('izal', 'isla', false),
      -- 4 letters are not compared with beginnings
      ('soledad', 'sola', false),
      ('', 'vetsuta', false),
      ('vetusta morla', '', false)
    ) as t(name, query, expected)
  loop
    if public.search_typo(c.name, c.query) is distinct from c.expected then
      raise exception 'search_typo(%, %) should be %', c.name, c.query, c.expected;
    end if;
  end loop;
end $$;

-- 2. A typo ranks below every real match, and short text never gets there.
do $$
begin
  if public.search_tier('vetusta morla', 'vetsuta') <> 20 then raise exception 'typo tier'; end if;
  if public.search_tier('rosalia', 'rosalai') <> 20 then raise exception 'typo tier (swap)'; end if;
  if public.search_tier('vetusta morla', 'vetusta') <> 80 then raise exception 'prefix tier'; end if;
  if public.search_tier('vetusta morla', 'morla') <> 60 then raise exception 'word tier'; end if;
  if public.search_tier('sala apolo', 'sol') <> 0 then raise exception '«sol» must not reach «Sala»'; end if;
  if public.search_tier('sala apolo', 'sal') <> 80 then raise exception '«sal» starts «Sala»'; end if;
  -- «sala» is a word like any other: it counts, it is not skipped.
  if public.search_tier('sala malandar', 'sala') <> 80 then raise exception '«sala» counts'; end if;
  if public.search_tier('teatro lara', 'sala lara') <> 0 then raise exception '«sala» is not ignored'; end if;
end $$;

-- 3. The search itself, as a visitor (anon, through RLS).
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000005a1', 'typo@example.test');
update public.profiles set username = 'kalimotxera', display_name = 'Txaro Kalimotxera', is_private = false
where id = '00000000-0000-0000-0000-0000000005a1';

insert into public.artists (id, name, normalized_name, status) values
  ('20000000-0000-0000-0000-0000000005a1', 'Quebrantahuesos Lila', 'quebrantahuesos lila test', 'published'),
  ('20000000-0000-0000-0000-0000000005a2', 'Zurriagazo', 'zurriagazo test', 'published'),
  ('20000000-0000-0000-0000-0000000005a3', 'Zurriagaso Norte', 'zurriagaso norte test', 'published');
insert into public.venue_places (id, name, normalized_name, city, status)
values ('10000000-0000-0000-0000-0000000005a1', 'Sala Xilofonía', 'sala xilofonia test', 'Zaragozilla', 'published');
insert into public.events (id, venue_place_id, name, normalized_name, starts_at, city, status)
values ('30000000-0000-0000-0000-0000000005a1', '10000000-0000-0000-0000-0000000005a1', 'Noche de gala', 'noche de gala test',
        now() + interval '5 days', 'Zaragozilla', 'published');
insert into public.event_artists (event_id, artist_id)
values ('30000000-0000-0000-0000-0000000005a1', '20000000-0000-0000-0000-0000000005a1');

set local role anon;

do $$
declare
  c record;
  v_score real;
begin
  for c in
    select * from (values
      ('quebrnatahuesos', 'artist', '20000000-0000-0000-0000-0000000005a1'),
      ('quebrnata', 'artist', '20000000-0000-0000-0000-0000000005a1'),
      ('lila quebrantauesos', 'artist', '20000000-0000-0000-0000-0000000005a1'),
      ('quebrnatahuesos', 'event', '30000000-0000-0000-0000-0000000005a1'),
      ('xilofnoia', 'venue', '10000000-0000-0000-0000-0000000005a1'),
      ('xilofnoia', 'event', '30000000-0000-0000-0000-0000000005a1'),
      ('sala xilofnia', 'venue', '10000000-0000-0000-0000-0000000005a1'),
      ('zaragozila', 'venue', '10000000-0000-0000-0000-0000000005a1'),
      ('xilofonia zaragozlla', 'venue', '10000000-0000-0000-0000-0000000005a1'),
      ('quebrnatahuesos zaragozilla', 'event', '30000000-0000-0000-0000-0000000005a1'),
      ('kalimtoxera', 'profile', '00000000-0000-0000-0000-0000000005a1'),
      ('txaro kalimotxra', 'profile', '00000000-0000-0000-0000-0000000005a1')
    ) as t(query, kind, id)
  loop
    select s.score into v_score from public.search_all(c.query, 30) s where s.kind = c.kind and s.id = c.id::uuid;
    if not found then
      raise exception '«%» should find the % %', c.query, c.kind, c.id;
    end if;
    if v_score >= 30 then
      raise exception '«%»: a typo should rank below real matches, got %', c.query, v_score;
    end if;
  end loop;

  -- Well written: the real match, and no typo neighbours next to it.
  if not exists (select 1 from public.search_all('zurriagazo', 30) s
                 where s.id = '20000000-0000-0000-0000-0000000005a2' and s.score >= 100) then
    raise exception '«zurriagazo» should find it whole';
  end if;
  if exists (select 1 from public.search_all('zurriagazo', 30) s where s.score < 30) then
    raise exception '«zurriagazo» matches for real: no typos wanted';
  end if;
  -- Badly written: both neighbours.
  if (select count(*) from public.search_all('zuriagazo', 30, array['artist']) s
      where s.id in ('20000000-0000-0000-0000-0000000005a2', '20000000-0000-0000-0000-0000000005a3')) <> 2 then
    raise exception '«zuriagazo» should find both';
  end if;
  -- Short text forgives nothing.
  if exists (select 1 from public.search_all('lil', 30) s where s.score < 30) then
    raise exception 'three letters must not match by typo';
  end if;
  if exists (select 1 from public.search_all('xol', 30) s where s.id = '10000000-0000-0000-0000-0000000005a1') then
    raise exception '«xol» must not find «Xilofonía»';
  end if;
end $$;

reset role;

select 'search_typo: all checks passed' as result;

rollback;
