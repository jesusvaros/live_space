begin;

-- Festival nights: each band on its own, not one «artist» named after the
-- night. And Sala Malandar's programme, a year too far ahead.
--
-- 1. «HypeMe! Fest nº7» at Sala Malandar was published with a single artist
--    called «HypeMe! Fest nº7»: every parser used the title as the performer
--    when the title only names the night. The same happened with 18 names
--    («Folk & Metal Fest», «Metal Orange Fest 27», «Aniversari WOLF»…), 25
--    concerts in all, 16 of them still to come.
-- 2. Sala Malandar never prints the year. The parser took it from the order
--    of its listing, but read the listing in a browser, where the poster
--    carousel moves its slides around: a May night in front of the December
--    ones pushed 34 concerts a year ahead (HypeMe on 30 January 2028).
--
-- The pipeline no longer does either (src/normalize/cleanArtistName.ts rule
-- 11, src/normalize/lineupFromText.ts, malandarAgendaParser.ts,
-- docs/scraping.md). This migration fixes what is already published; the
-- next daily capture adds the bills that are in a title («Aniversari WOLF -
-- Guim i Model Man») to the concerts not listed below.

-- ---------------------------------------------------------------------------
-- Sala Malandar: back to the year of the listing.
-- ---------------------------------------------------------------------------
-- Its programme reaches five or six months ahead; a concert dated eleven
-- months or more after it was captured is one of the shifted ones (checked
-- one by one against the venue's listing of 30 December). The wall-clock
-- time is kept. Concerts a manager rescheduled or postponed are left alone.
update public.events e
set starts_at = ((e.starts_at at time zone e.timezone) - interval '1 year') at time zone e.timezone,
    ends_at = ((e.ends_at at time zone e.timezone) - interval '1 year') at time zone e.timezone
from public.scrape_sources src
where src.id = e.source_id
  and src.parser_key = 'malandar-agenda'
  and e.starts_at > e.created_at + interval '330 days'
  and e.postponed_from is null
  and not e.date_tbc
  and not ('starts_at' = any(coalesce(e.manager_locked_fields, '{}')));

-- ---------------------------------------------------------------------------
-- The «artists» named after a night.
-- ---------------------------------------------------------------------------
-- «Fest» or «Festival» as a whole word, or a name that opens with
-- «Aniversari(o)»: the same wording cleanArtistName.ts now refuses. Only
-- pages nobody uses: no follower, no manager or claim, no content, no songs.
create temporary table _label_artists on commit drop as
select a.id
from public.artists a
where (a.name ~* '\mfest(ival|ibal)?\M' or a.name ~* '^aniversari[o]?\M')
  and not exists (select 1 from public.songs x where x.primary_artist_id = a.id)
  and not exists (select 1 from public.event_setlist_items x where x.artist_id = a.id)
  and not exists (select 1 from public.event_proposals x where x.artist_id = a.id)
  and not exists (select 1 from public.setlist_proposals x where x.artist_id = a.id)
  and not exists (select 1 from public.contact_leads x where x.artist_id = a.id)
  and not exists (select 1 from public.event_link_suggestions x where x.result_artist_id = a.id)
  and not exists (
    select 1
    from public.subjects sub
    where sub.artist_id = a.id
      and (exists (select 1 from public.follows x where x.target_subject_id = sub.id or x.follower_subject_id = sub.id)
        or exists (select 1 from public.entity_memberships x where x.subject_id = sub.id)
        or exists (select 1 from public.entity_claims x where x.subject_id = sub.id)
        or exists (select 1 from public.entity_invites x where x.subject_id = sub.id)
        or exists (select 1 from public.entity_claim_links x where x.subject_id = sub.id)
        or exists (select 1 from public.media_assets x where x.subject_id = sub.id)
        or exists (select 1 from public.media_upload_reservations x where x.subject_id = sub.id)
        or exists (select 1 from public.merch_sellers x where x.subject_id = sub.id)
        or exists (select 1 from public.merch_orders x where x.seller_subject_id = sub.id)
        or exists (select 1 from public.subject_plans x where x.subject_id = sub.id))
  );

-- The concert keeps its name and its poster; only the link and the page go.
delete from public.event_artists
where artist_id in (select id from _label_artists);

delete from public.artists
where id in (select id from _label_artists);

-- ---------------------------------------------------------------------------
-- The real line-ups, headliner first.
-- ---------------------------------------------------------------------------
-- Read from each venue's page on 30 December. HypeMe: «Este 2027 con Teo
-- Lucadamo, Los Vinagres, Las dianas, Perfecto Miserable y Helicóptero
-- Boom». Metal Orange Fest: its five bands. Folk & Metal Fest: «AVALANCH,
-- quien liderará el festival, y HADADANZA» (first names of the bill). Wolf's
-- anniversary nights: the bill in the title. normalized_name is what the
-- pipeline computes (normalizeForMatching), so the next capture finds these
-- rows instead of creating twins.
create temporary table _lineups (
  source_url text not null,
  billing_order smallint not null,
  name text not null,
  normalized_name text not null,
  artist_type text not null
) on commit drop;

insert into _lineups (source_url, billing_order, name, normalized_name, artist_type) values
  ('https://salamalandar.com/event/hypeme-fest-vii/', 0, 'Teo Lucadamo', 'teo lucadamo', 'solo'),
  ('https://salamalandar.com/event/hypeme-fest-vii/', 1, 'Los Vinagres', 'los vinagres', 'band'),
  ('https://salamalandar.com/event/hypeme-fest-vii/', 2, 'Las Dianas', 'las dianas', 'band'),
  ('https://salamalandar.com/event/hypeme-fest-vii/', 3, 'Perfecto Miserable', 'perfecto miserable', 'band'),
  ('https://salamalandar.com/event/hypeme-fest-vii/', 4, 'Helicóptero Boom', 'helicoptero boom', 'band'),
  ('https://16toneladas.com/events/metal-orange-fest-27-16-01-2027', 0, 'Sworn', 'sworn', 'band'),
  ('https://16toneladas.com/events/metal-orange-fest-27-16-01-2027', 1, 'Vidres a la Sang', 'vidres a la sang', 'band'),
  ('https://16toneladas.com/events/metal-orange-fest-27-16-01-2027', 2, 'Balmog', 'balmog', 'band'),
  ('https://16toneladas.com/events/metal-orange-fest-27-16-01-2027', 3, 'Orthodoxy', 'orthodoxy', 'band'),
  ('https://16toneladas.com/events/metal-orange-fest-27-16-01-2027', 4, 'Nethertale', 'nethertale', 'band'),
  ('https://republicca.com/agenda/folk-metal-fest-2027/', 0, 'Avalanch', 'avalanch', 'band'),
  ('https://republicca.com/agenda/folk-metal-fest-2027/', 1, 'Hadadanza', 'hadadanza', 'band'),
  ('https://wolfbarcelona.com/conciertos/aniversari-wolf-merina-gris-ke-lepo/', 0, 'Merina Gris', 'merina gris', 'band'),
  ('https://wolfbarcelona.com/conciertos/aniversari-wolf-merina-gris-ke-lepo/', 1, 'Ke Lepo', 'ke lepo', 'band'),
  ('https://wolfbarcelona.com/conciertos/aniversari-wolf-guim-i-model-man/', 0, 'Guim', 'guim', 'solo'),
  ('https://wolfbarcelona.com/conciertos/aniversari-wolf-guim-i-model-man/', 1, 'Model Man', 'model man', 'solo'),
  ('https://wolfbarcelona.com/conciertos/aniversari-wolf-fuet-comic-sans-xiprer/', 0, 'FUET!', 'fuet', 'band'),
  ('https://wolfbarcelona.com/conciertos/aniversari-wolf-fuet-comic-sans-xiprer/', 1, 'Comic Sans', 'comic sans', 'band'),
  ('https://wolfbarcelona.com/conciertos/aniversari-wolf-fuet-comic-sans-xiprer/', 2, 'Xiprer', 'xiprer', 'band');

-- Artists the catalogue does not have yet, as the scraper creates them: no
-- country assumed, no photo (the image enricher looks for one in Deezer; a
-- photo never comes from what the audience uploads).
insert into public.artists (name, normalized_name, artist_type, country_code, status)
select distinct on (l.normalized_name) l.name, l.normalized_name, l.artist_type, 'ZZ', 'published'::public.publish_status
from _lineups l
where exists (select 1 from public.events e where e.source_url = l.source_url)
  and not exists (
    select 1 from public.artists a
    where a.normalized_name = l.normalized_name
      and a.country_code = 'ZZ'
      and a.status <> 'archived'
  )
order by l.normalized_name, l.source_url, l.billing_order;

insert into public.event_artists (event_id, artist_id, billing_order, is_headliner)
select e.id, a.id, l.billing_order, l.billing_order = 0
from _lineups l
join public.events e on e.source_url = l.source_url
join lateral (
  select x.id
  from public.artists x
  where x.normalized_name = l.normalized_name
    and x.country_code = 'ZZ'
    and x.status <> 'archived'
  order by x.created_at
  limit 1
) a on true
on conflict (event_id, artist_id) do update
set billing_order = excluded.billing_order,
    is_headliner = excluded.is_headliner;

commit;
