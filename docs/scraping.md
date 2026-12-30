# Scraping e ingesta

## Objetivo del piloto

Poblar agenda, salas y artistas de Madrid y Barcelona usando primero fuentes
oficiales de salas y promotores. Cada una de las 18 fuentes iniciales necesita
revisión de condiciones, parser identificado, fixture real y responsable.

## Pipeline

```text
captura cruda + procedencia
→ parser específico
→ staging inmutable
→ normalización determinista
→ resolución de sala y artistas
→ deduplicación
→ puntuación de confianza
→ publicación o revisión
→ seguimiento de cambios y frescura
```

## Contrato de fuente

Cada fuente registra URL canónica, nombre, tipo, ciudad/país, condiciones de uso,
frecuencia, parser, última validación, estado, tasa de éxito y calidad histórica.
Se prefieren API/JSON-LD, después HTML estático y por último navegador. El fetch
respeta robots, términos, rate limit, backoff, timeout y un User-Agent identificable.

Cada candidato conserva fuente, URL del evento, instante de captura, payload
original o hash, parser/versión y campos extraídos. Las fechas se interpretan en
`Europe/Madrid` y se almacenan con zona horaria.

El catálogo piloto contiene 18 fuentes oficiales versionadas (10 de Madrid y 8
de Barcelona). Trece están operativas: Independance Club, Jamboree, La Riviera,
Luz de Gas, Movistar Arena, Sala Apolo, Sala But, Siroco, Sala El Sol y
Razzmatazz, más Fun House, Sala Clamores y Sala Wagon, incorporadas por el
descubridor nacional. Las demás
se crean con `is_active = false` y
`termsReviewStatus = pending`. La activación se hace individualmente cuando la
revisión está registrada y una sonda real del parser devuelve datos coherentes.
Una restricción de PostgreSQL
impide además guardar `is_active = true` si falta `terms_reviewed_at` o
`metadata.fixtureVerified = true`.

Los parsers operativos cubren JSON-LD, Events Manager, las tarjetas HTML y el
Schema.org de respaldo de Movistar Arena, el catálogo Shopify de Independance
Club, la API y taxonomías de Luz de Gas, la API oficial de The
Events Calendar usada por La Riviera y Jamboree, las tarjetas Elementor de Sala
But, el HTML de Siroco, la agenda de Apolo y el SSR de Nuxt usado por Razzmatazz.
`json-ld-agenda` extrae eventos Schema.org,
incluidos grafos `@graph`, resuelve URLs relativas, conserva el payload y elimina
duplicados por URL canónica. Las webs sin JSON-LD permanecerán inactivas hasta
disponer de un parser y selectores propios; el parser HTML genérico no constituye
por sí solo autorización para activar una fuente.

El 27 de octubre de 2026 se añadieron salas pequeñas de la escena local, que es
el foco del producto: Café La Palma, Sala Galileo Galilei y Gruta 77 en Madrid;
Marula Café, Sidecar y Wolf en Barcelona. Todas tienen agenda pública y su
`robots.txt` lo permite. Sala Villanos se descartó porque su `robots.txt` bloquea
cualquier robot que no sea un buscador. El Perro de la Parte de Atrás del Coche
solo publica en Instagram. Las nuevas fuentes entran en la base con
`npm run scrape:seed`.

El mismo día se escribieron parsers propios para las agendas que el sondeo no
sabía leer. En Madrid se añadieron Wurlitzer Ballroom, Honky Tonk, El Intruso,
Maravillas Club, Tempo Club, Café Libertad 8, Moby Dick Club y Café Central. Se
descartaron Costello (agenda vacía), Copérnico (sin fechas desde mayo de 2026),
Sala Vesta (solo un widget de venta) y RockVille (un cartel mensual en imagen).
En Barcelona, Marula, Wolf y Sidecar pasan a parsers estructurados y se suman
Heliogàbal, Sala Vol, Freedonia y Soda Acústic. Se descartaron La Nau y Harlem
porque su `robots.txt` bloquea cualquier robot que no sea un buscador. También
23 Robadors y Salamandra, que ponen una comprobación anti-bot que no se esquiva.
Upload y La Textil tienen el dominio en venta, y Bóveda y Meteoro no publican
conciertos con fecha. Todos devuelven un `sourceEventId` estable, la fecha con
año y todos los artistas de la noche, con el cabeza de cartel primero, para que
se publiquen sin revisión.

Valencia abre con seis salas de la escena local, todas con agenda propia y
`robots.txt` que lo permite: Loco Club (`json-ld-bill-agenda`, JSON-LD que
reparte los carteles "A + B" en artistas), 16 Toneladas (`sixteen-toneladas-agenda`,
datos Next.js por mes con el line-up ordenado), Black Note Club
(`wix-events-warmup`, eventos de Wix con fecha ISO), Sala Repvblicca
(`repvblicca-agenda`, listado JetEngine con scroll infinito), Jimmy Glass
(`jimmy-glass-agenda`, archivo de Events Manager más el cartel de cada evento) y
Radio City (`radio-city-agenda`, solo noches en directo; las sesiones DJ se
descartan). Se quedaron fuera Sala Moon (dominio aparcado), Wah Wah (cerrada),
Matisse (lista estática sin años), Café Mercedes (sin conciertos publicados),
La Fábrica de Hielo (su `robots.txt` bloquea el calendario) y Spook (club de
techno grande). El detector de antibots ya no confunde un widget Turnstile de
un formulario de contacto (`cf-chl-widget-…`) con una página de desafío.

Sevilla se abrió el mismo día con Fun Club (API de The Events Calendar, con
los carteles «A + B» separados por artista), Sala Custom (`sala-custom-agenda`,
una cabecera por año), Pandora y Supra Music Hall (`rollercoaster-agenda`,
categoría «conciertos» y una ficha por noche con hora y artistas) y Sala
Malandar (`malandar-agenda`). Malandar nunca publica el año. Al principio se
deducía de la carpeta de subida del cartel y la fuente no contaba como dato
estructurado, así que sus conciertos se quedaban en revisión: del 27 de
octubre al 1 de diciembre se capturaron 52 filas y no se publicó ninguna. Desde
el 1 de diciembre el año sale del propio listado, que solo enseña noches por
venir y en orden de fecha (la siguiente vez que cae ese día y mes, como en
Freedonia; si una fecha cae meses antes que la tarjeta anterior, es del año
siguiente), la fuente cuenta como dato estructurado y se publica sola. La
ficha aporta hora, cartel y el enlace de entradas; fuera las noches de
«clubbing» (sesiones DJ) y lo que no es música aunque vaya en «conciertos»
(skate, talleres). La migración `20261201090000_sala_malandar_publish.sql`
marca la fuente, borra las filas que esperaban revisión (la siguiente pasada
las vuelve a capturar) e inserta la sala (Calle Torneo 43, 41002, nodo
5655426628 de OpenStreetMap). Sala Even se descartó porque su agenda vive en una
tienda de entradas de Woutick mezclada con sesiones de club; Teatro Central,
porque programa sobre todo teatro y danza en una URL que cambia cada temporada.
Obbio, Naima, La Caja Negra y Bestiario no tienen agenda en web propia (Sala X
y La2 sí; se añadieron el 30 de noviembre, ver abajo).

Siroco (Madrid, `siroco-agenda`) cambió su agenda a mediados de noviembre de
2026 a un plugin propio (`siroco-agenda`): tarjetas `article.sa-card` con el
cartel, el título que enlaza a `/eventos/<slug>/`, un `<time datetime>` con
fecha y hora locales (siempre con año) y «Sala | Tipo» (Concierto, Clubbing,
Fast Expo…). El parser viejo buscaba `.eventos-agenda` y devolvía cero filas
desde entonces (40 pasadas vacías, fuente `broken`); antes ya dejaba casi todo
en revisión porque sus fechas no traían año (83 filas pendientes, ninguna
publicada). Desde el 28 de diciembre el parser lee el HTML sin navegador,
pide `?tipo=conciertos` (el filtro es del servidor) y sigue «Siguientes»
(`&pagina=N`), se queda solo con el tipo «Concierto», descarta la foto de
relleno del plugin cuando la noche no tiene cartel y quita el ciclo delante
del artista («Inverfest presenta:», «Beta Session:»). La fuente cuenta como
dato estructurado y la migración `20261228090000_siroco_agenda_publish.sql` la
marca y borra las filas que esperaban revisión.

El 25 de noviembre de 2026 se sumó El Bar Mutante (Alameda de Hércules) con
`bar-mutante-agenda`. Su web responde 406 a clientes que no son un navegador;
el scraper ya entra con navegador. Lee el calendario mensual de Events Manager
de `/eventos/` (fecha del día, hora «9:00 PM», ficha y cartel del popup del
día) y sigue el enlace «mes siguiente», así que cada pasada ve de cinco a nueve
semanas. Casi todas las noches son series del bar sin cartel propio, y el
parser las descarta: open mic, jams, poetry slam, charlas, «Jueves de reinas»
(drag), la noche de musicales, sesiones DJ y fiestas (todo lo que empieza a las
23:00 o más tarde) y el comodín de fin de semana «Conciertos en el Mutante»
hasta que anuncian las bandas. El feed `/events.ics` no sirve: devuelve
siempre los 50 eventos más antiguos (2023-2024). La fuente entra activa con la
migración `20261125002000_source_el_bar_mutante.sql` (la misma fila que
`scrape:seed`); la sala la crea el pipeline en la primera pasada.

El 30 de noviembre de 2026, a petición de un usuario («son de las más
importantes»), se sumaron Sala X y Sala La2, dos salas del mismo promotor en
la calle José Díaz (Macarena). El `robots.txt` de las dos webs y el de
UltimaEntrada lo permiten todo.

- **Sala X** (`sala-x-agenda`): su agenda filtrada a «Conciertos»
  (`lasalax.com/agenda/?category=conciertos-es`), seis tarjetas por página con
  ficha, cartel, «01.12.2026» y «21:00 – 24.40€»; el parser sigue
  `/agenda/page/N/` hasta la página vacía. Las sesiones de club y el teatro
  son otras categorías. En la sonda: 24 conciertos hasta mayo de 2027.
- **Sala La2** (`ultimaentrada-venue`): su web solo muestra una noche
  destacada (la última ficha nueva es de septiembre), así que la fuente es su
  página de recinto en UltimaEntrada, su taquilla
  (`ultimaentrada.com/recinto/sala-la2-sevilla/`). La lista no trae el año;
  la ficha de cada noche sí («sábado, 05 diciembre 2026») y dice quién
  organiza. Las noches que organiza la propia sala (clubs, drag, la zambomba)
  se descartan, igual que todo lo que empieza a las 23:00 o más tarde y los
  títulos de club, fiesta o fin de año. Del título sale el artista sin «en
  Sala La2 Sevilla». En la sonda: 4 conciertos.

La migración `20261130210000_sources_sala_x_la2.sql` inserta las dos fuentes
activas y las dos salas con la dirección de su web y las coordenadas de su
nodo de OpenStreetMap; el scraper las encuentra por `website_url`. UltimaEntrada
entra en `TICKET_PLATFORM_HOSTS`, y una fuente leída desde una taquilla no
convierte esa taquilla en «la web de la sala» para las sugerencias de usuarios.

El 9 de noviembre de 2026 se preparó la escena local de siete ciudades más.
Todas las fuentes entran con `is_active = false` y `termsReviewStatus =
pending`. Tienen agenda en su web, su `robots.txt` lo permite y la sonda en
seco (`PROBE_SOURCE_NAMES=… npm run scrape:probe`) devolvió conciertos futuros:

| Ciudad | Sala | Parser | Conciertos futuros en la sonda |
| --- | --- | --- | --- |
| Bilbao | Kafe Antzokia | `ics-feed` (feed `/events.ics` de Events Manager, categoría `Kontzertuak`) | 80 |
| San Sebastián | Dabadaba | `dabadaba-agenda` (eventos de Odoo filtrados a «Concierto», hora en UTC) | 77 |
| Zaragoza | Rock & Blues Café | `rock-blues-agenda` (JSON `rbEventsData`; el año sale de la URL) | 71 |
| Santander | Escenario Santander | `escenario-santander-agenda` (tarjetas bajo una cabecera de mes con año) | 50 |
| Murcia | Garaje Beat Club | `garaje-beat-agenda` (tabla editada a mano; descarta las sesiones de club de las 01:00) | 43 |
| Granada | Sala Planta Baja | `planta-baja-agenda` (productos WooCommerce de «Conciertos»; hora en la ficha) | 37 |
| Granada | Taberna J&J | `tribe-events-api` | 12 |
| Vigo | Supersonic | `tribe-events-api` (categoría `Conciertos`) | 4 |

`ics-feed` es genérico: lee cualquier feed iCalendar (`metadata.icsUrl`, por
defecto `/events.ics`) con su `TZID`, su `UID` estable y sus categorías, y
descarta las noches anuladas o aplazadas (también en euskera: «atzeratua»,
«bertan behera»). Se descartaron Es Gremi (Palma) y Sala Zentral (Pamplona),
porque su `robots.txt` bloquea los rastreadores de IA y programan sobre todo
sesiones de club; Sala El Tren (Granada), que mezcla boxeo, fiestas y techno;
Café Latino (Ourense), con la agenda tras una API privada; Sala Edén (Huesca) y
Lata de Zinc (Oviedo), sin agenda actual; Mardi Gras y Garufa (A Coruña), con
el dominio aparcado o en venta, y Jimmy Jazz (Vitoria) y Vitruvia (Vigo), cuya
lista no publica la fecha del concierto con año. Sala R.E.M. (Murcia) ya está en
la cola como `ready_for_review` con `linked-event-cards`, pero el pie de su web
tiene enlaces de casinos inyectados.

Estado remoto del 26 de octubre de 2026: 292 conciertos publicados, 133 futuros,
34 salas publicadas y 276 artistas publicados. La captura de verificación leyó
493 entradas de 13 fuentes y terminó con cero errores. Los 13 watchers quedaron
saludables. Fun House, Sala But, Sala El Sol y Razzmatazz se repararon tras sus
cambios de estructura; Movistar Arena volvió a 71 conciertos después de adaptar
su nuevo HTML. Su listado mezcla algunos partidos aunque esté filtrado por
`Conciertos`, por lo que el parser los descarta explícitamente.

## Entradas, precio y hora de fin

`src/normalize/extractOffer.ts` saca del `payload` del parser el enlace de venta
(`website` de tribe-events, `ticketUrl` de Elementor, la página del producto en
Shopify), los precios (`cost_details`, variantes de Shopify, importes en euros
del texto de la tarjeta), `is_free` y `ends_at` (solo duraciones de 30 min a
12 h). `upsertEvent` los guarda en `ticket_url`, `price_tiers`, `is_free` y
`ends_at`; una captura vacía nunca borra un dato anterior. Para eventos ya
publicados: `npm run events:backfill-offers` (simulación; `-- --apply` escribe).
A 26-oct, 154 de 196 eventos recientes tienen enlace de venta; ninguna fuente
activa publica precio salvo Clamores en texto y Shopify en variantes.

## Lo que no es un concierto

La agenda de una sala también lista lo que no es un concierto. Café La Palma
publicaba «Celebra tu evento en Café La Palma» (el anuncio de alquiler de la
sala) como entrada de día completo todos los días del año: 473 «conciertos»,
más su club de socios, una exposición y el cartel del mes («Diciembre 2026»).

`src/pipeline/nonConcertFilter.ts` es el filtro común, con dos reglas:

- **Por título** (`nonConcertReason`), solo con redacción inequívoca: alquiler
  y eventos privados («celebra tu evento», «alquiler de sala», «evento
  privado», «reserva tu mesa»), tarjetas y bonos regalo, el cartel del mes
  («Diciembre 2026», «Programación de enero»), sala cerrada, deporte, comedia
  («stand up», «monólogos», «comedy») y cineclub. No decide por la
  descripción: bajo un concierto real también se habla de reservas. Las
  excepciones que ya han aparecido están en los tests («The Divine Comedy»,
  «Abril», «Cerrado por Derribo»).
- **Relleno diario** (`dailyFillerTitles`): un mismo título en 15 días
  seguidos o más dentro de una captura no es un artista. La residencia más
  larga que emite un parser son 14 noches (Café Central) y una jam semanal
  nunca cae en días consecutivos.

Se aplica dos veces: `fetchSource` descarta esas entradas antes de staging
(quedan en el log como `droppedNonConcerts`) y `decideByConfidence` rechaza el
título con motivo `non-music`, también al publicar una fila aprobada antes y
en las sugerencias de usuarios.

Cuando la fuente clasifica sus entradas, lo más limpio es
`metadata.categoryAllowlist`: Café La Palma solo captura `Concierto` y
`Clubbing` (fuera `Actividades`, `Exposición`, `Cartel` y `Palmeros`).

## El estado escrito en el título («CANCELADO», «sold out»)

Las salas estampan el estado de un concierto en su título: «Las Rodes
CANCELADO», «Metrika sold out», «The Cat Empire próximamente». Eso no es el
nombre del concierto, y además lo cambia: Sala Pandora publicó «Las Rodes
APLAZADO» y un mes después «Las Rodes CANCELADO», y fueron dos conciertos la
misma noche, ninguno marcado como cancelado.

`src/normalize/titleStatus.ts` (`splitTitleStatus`) separa el nombre del sello,
y `normalizeStagingEvent` trabaja ya con el nombre limpio (también el de los
artistas y el que devuelve el modelo); el sello viaja en
`NormalizedEvent.titleStatus`. Reglas:

- Solo en los bordes del título. Al final, tras un espacio, un separador o
  entre paréntesis o corchetes («X CANCELADO», «X - Sold Out», «X (aplazado)»);
  al principio, solo con separador o corchetes («CANCELADO: X», «[SOLD OUT] X»).
- Las frases que nadie usa de nombre valen en cualquier caja: «sold out»,
  «entradas agotadas», «nueva fecha», «próximamente», «coming soon».
- Los adjetivos sueltos («cancelado», «aplazada», «agotado», «suspendido»)
  tras un simple espacio solo cuentan en mayúsculas, como los estampa una
  sala: «Vuelo cancelado» conserva su nombre.
- Tiene que quedar algo: «Sold Out» a secas, «Los Suspendidos» o «Todo
  CANCELADO» son nombres. Los casos están en `titleStatus.test.ts`.

Qué hace cada sello (`sourceStatusAction`, `upsertEvents.ts`):

| Sello | Nombre | Concierto |
| --- | --- | --- |
| cancelado, suspendido, anulado | se limpia | `status = 'cancelled'`, `cancelled_at` |
| aplazado, pospuesto | se limpia | «APLAZADO · fecha por confirmar»: `date_tbc`, `postponed_from` |
| sold out, entradas agotadas, sarrerak agortuta | se limpia | `sold_out = true` (`soldOutUpdates`); el scraper nunca lo desmarca |
| nueva fecha | se limpia | nada: la fecha del listado ya es la nueva |
| últimas entradas, cambio de sala | se limpia | nada |
| 2ª fecha, segunda fecha, bigarren eguna | se limpia | nada: la fecha ya distingue las dos noches |
| próximamente | se limpia | nada |

Los sellos salen uno tras otro aunque no estén al final: «Haze Sold Out - 2ª
fecha» es «Haze», agotado.

Cancelar y aplazar se hacen en la base de datos, con
`apply_source_event_status(event, status)` (solo `service_role`): los mismos
pasos que cuando lo hace un gestor (se liberan reservas de merch, se avisa a
quien iba, queda en `event_change_log` con `by: scraper`) y nunca deshace lo
que hizo una persona ni toca un concierto ya pasado, cancelado o aplazado. Si
la llamada falla, el concierto se publica igual y queda en el log.

Como el nombre limpio es el mismo con cualquier sello, la deduplicación por
sala, inicio y nombre encuentra el concierto que ya existía y el cambio de
estado cae sobre él en vez de crear otro.

## Qué concierto es una captura (identidad)

Una sala que cambia el título cambia también la página: Sala Pandora pasó
«Haze 2ª fecha» a «Haze Sold Out - 2ª fecha», con otra URL, y el concierto del
18 de diciembre se publicó dos veces. Lo mismo con un cartel que crece («Super
Indies» → «Super Indies + Dj Coco») o una errata corregida. La URL y el id de
la fuente no bastan, y el título tal cual tampoco.

`dedupeEvent` busca el concierto en este orden:

1. **URL de la fuente** (`source_url`). Salvo que la URL sea un listado: dos
   capturas de la misma fuente con la misma URL y distinto `source_event_id`
   son entradas distintas de esa página (`sharesOnlyTheListing`). Sin esto,
   diez conciertos de Garaje Beat Club se leyeron como «PRESBICIA».
2. **Id de la fuente** (`source_id` + `source_external_id`).
3. **Captura anterior**: `staging_events` recuerda con qué concierto se publicó
   cada entrada de la fuente. Sirve cuando el evento ya tiene otra URL (la
   página se renombró y la antigua sigue en pie) o cuando dos gemelos se
   fusionaron. Solo vale para el mismo día.
4. **Sala, inicio y nombre** (`src/dedupe/eventIdentity.ts`,
   `matchSameConcert`), sobre el nombre sin sellos, tildes ni signos
   (`eventIdentityName`):
   - mismo inicio (o el mismo día si uno está «hora por confirmar») y el mismo
     nombre, o un nombre que contiene todas las palabras del otro («JP Harris»
     y «JP Harris & The Tough Choices»), o casi las mismas letras (≥ 0,82);
   - el mismo día a otra hora, solo si el nombre es prácticamente idéntico
     (≥ 0,94).

No se juntan dos conciertos de una sala a la misma hora con nombres sin
relación (las salas de Jamboree), ni dos pases de un espectáculo el mismo día
(«Cállese Señora» a las 12:30 y «Cállese Señora Noche» a las 21:00), ni una
banda que sustituye a otra en el mismo hueco.

Cuando el concierto se reconoce por el punto 4 y la captura es de la fuente que
lo creó, el evento **sigue a su fuente** (`renameUpdates`): toma el nombre
nuevo y la página y el id que la fuente usa ahora, y la siguiente captura lo
encuentra por ellos. Un nombre editado por un gestor no se toca, y un concierto
con página propia no la cambia por la del listado.

### Duplicados

`public.event_identity_name(name)` es el mismo nombre de identidad en SQL. Esta
consulta lista los conciertos publicados dos veces; debe devolver cero filas:

```sql
select a.id, a.name, b.id, b.name, a.starts_at
from public.events a
join public.events b
  on b.venue_place_id = a.venue_place_id
 and a.id < b.id
 and (a.starts_at at time zone a.timezone)::date = (b.starts_at at time zone b.timezone)::date
cross join lateral (
  select public.event_identity_name(a.name) as ak, public.event_identity_name(b.name) as bk
) k
where ((a.starts_at = b.starts_at or a.time_tbc or b.time_tbc) and (
        k.ak = k.bk
        or string_to_array(k.ak, ' ') <@ string_to_array(k.bk, ' ')
        or string_to_array(k.bk, ' ') <@ string_to_array(k.ak, ' ')
        or extensions.similarity(k.ak, k.bk) >= 0.6))
   or extensions.similarity(k.ak, k.bk) >= 0.8;
```

El 30-12-2026 devolvía 11 parejas, todas reales. Otras 4 se encontraron a mano:
dos con el mismo hueco y otro nombre (la sala retiró una página el día que
apareció la otra) y dos de Dabadaba, que lista como propios los conciertos que
promueve en Kafe Antzokia. La migración `20261231200000` fusionó las 15.

`public.merge_events(merged, into, adopt, reason)` (solo `service_role`)
fusiona dos conciertos: pasa al que se queda los planes y «Voy», guardados,
momentos y sus archivos, setlist, QR, merch y pedidos, avisos, historial,
denuncias, las rutas de las notificaciones ya enviadas y las capturas del
scraper, sin repetir lo que ya tenía; con `adopt` toma además el nombre, la
página y el cartel del que se va (cuando ese es el que la fuente muestra hoy).
Queda anotado en `event_merges` (id y `share_tag` del que se fue). La app aún
no redirige un enlace antiguo al concierto que queda. Prueba:
`supabase/tests/merge_events.sql`.

## Conciertos sin hora («hora por confirmar»)

Un parser **nunca inventa una hora**. Si la fuente da solo el día, el
`dateText` es el día solo («08/05/2027») y `startsAt` va vacío; pasar `startsAt`
significa que la fuente dice la hora. `normalizeStagingEvent` marca entonces
`timeTbc` y `upsertEvent` guarda `events.time_tbc = true`.

`starts_at` sigue siendo un instante real, anclado a las 20:00 de ese día
(`UNKNOWN_TIME_HOUR`): el orden, las ventanas de fechas y «¿ha empezado?»
funcionan igual y el concierto no figura como empezado desde medianoche. La app
muestra «Hora por confirmar» en lugar de la hora y nunca «Ahora».

Las 20:00 no se enseñan en ningún sitio (`TIME_TBC_LABEL`, `upcomingListing.ts`):

- **App:** Inicio («Para ti», «Lo que sigues», próximos), la agenda de sala y
  artista, la página del concierto, tu próximo concierto en el perfil, la hoja
  del mapa, los resultados del buscador (`search_all` devuelve `time_tbc`), el
  slider de subir (solo el día), el pedido de merch y la lista de Gestión.
- **Gestión:** el formulario del concierto avisa de que no hay hora. Cambiarla,
  o marcar «La hora de arriba es la buena», la da por anunciada: el trigger
  `events_time_set_by_person` apaga `time_tbc` cuando una persona mueve el
  inicio (también al aplazar) y bloquea `starts_at` frente al scraper.
- **Web pública:** el texto dice el día y «hora por confirmar», y tanto
  `<time datetime>` como el `startDate` del JSON-LD llevan solo la fecha
  (`eventStartDate`, `src/seo/jsonLd.ts`); sin `endDate`.
- **Avisos:** el push del día del concierto sale igual, en su ventana, pero sin
  hora: «Hoy: Morat en La Riviera» · «La hora aún no está confirmada: mírala
  antes de salir.» Los avisos del móvil atados al inicio (tu entrada, el código
  del merch) salen a las 12:00 de ese día en vez de media hora antes de unas
  20:00 inventadas, y la entrada y el código flotan desde el mediodía.

Casos:

- **Movistar Arena** lista un concierto a las 00:00 hasta que anuncia la hora
  (la página pasa de `…/8-5-2027/00:00` a `…/8-5-2027/20:30`). Allí nada empieza
  a medianoche: 00:00 se lee como día sin hora. El `source_event_id` es
  `<id>:<día>`, sin la hora, para que el anuncio no parezca un concierto nuevo
  (antes se publicaba dos veces).
- **Entradas de día completo** de The Events Calendar (Jamboree marca así sus
  conciertos): el día solo.
- Parsers que rellenaban «20:00», «21:00» o «22:30» cuando la tarjeta no traía
  hora (Apolo, Razzmatazz, Elementor, Events Manager, Honky Tonk, Intruso,
  Jimmy Glass, Libertad 8, Maravillas, Moby Dick, Radio City, Repvblicca,
  16 Toneladas, Café Central): ahora el día solo.
- **Una medianoche real se respeta**: si la fuente dice 00:00 o 23:59 (las
  sesiones de club de Café La Palma, una post-party de 16 Toneladas, las
  Nocheviejas), esa es la hora.

Al volver a capturar (`timeUpdates` en `upsertEvents.ts`): un evento sin hora
recibe la hora que la fuente anuncie (y su nueva URL); un evento con hora no se
toca, salvo que la misma fuente que lo creó deje de dar hora, que solo lo marca.
Un inicio editado por un gestor (`manager_locked_fields`) no se cambia.

## Confianza y deduplicación

- `>= 0,95`: autopublicar solo si fecha, sala y artista son coherentes.
- `0,90–0,94` de fuente con `structuredDataVerified`, `source_event_id`, año
  explícito o fecha estructurada y tipo `concert`: autopublicar
  (`trusted-source-rule`).
- `0,75–0,94`: revisión humana.
- Fecha pasada o título que no es un concierto (ver «Lo que no es un
  concierto»): rechazar.
- `< 0,75`: retener con motivos visibles.
- Fusión automática: coincidencia única `>= 0,97`; el resto se revisa.
- Una ausencia no cancela; dos ejecuciones consecutivas abren revisión.
- Los eventos pasados se archivan, nunca se borran por el scraper.
- Repetir una ejecución produce los mismos IDs y cero duplicados.

El `raw_hash` de staging cubre solo los campos extraídos, no el `payload` del
parser, para que contadores volátiles no creen una fila por evento y día. Las
fechas sin año se resuelven contra `created_at` de la fila. El procesado pide a
la base solo las filas pendientes sin normalizar o aprobadas, paginando de 1.000
en 1.000.

`npm run scrape:triage` limpia la cola con las reglas R1–R6 (simulación por
defecto; `-- --apply` escribe, `-- --with-r6` incluye R6 y `-- --list` imprime
lo aprobado y lo que queda en revisión): R1 clave ya publicada y R2 copia
antigua de una clave pendiente → `merged`; R3 pasada (un link de una persona
solo cuando tiene más de 18 meses, ver «Conciertos ya pasados») y R4 no musical →
`rejected`; R5 regla de fuente fiable y R6 sesión o festival de un solo artista
(nunca la serie propia de la sala) → `approved`. Las filas que quedan en revisión
reciben la normalización anclada a su captura.

Los factores de puntuación deben ser explicables: identificador externo, URL,
fecha/hora, sala normalizada, localidad, artistas y similitud de título. Nunca se
publica a partir de una puntuación opaca.

## Sugerencias de usuarios

Una búsqueda sin resultados en Explorar es donde la gente nos dice qué falta
(`SearchEmptyState`): según la pestaña y lo escrito ofrece «Añadir este
concierto» (el link de las entradas), «Sugerir la sala «x»» y «Sugerir el
artista «x»»; en «Todo» las tres, la más probable primero
(`addOptions.ts`), y al final de una lista con resultados una versión pequeña
(«¿No está lo que buscas?»). Antes de ofrecer añadir enseña lo que las otras
pestañas tienen para ese texto («Quizá quisiste decir»).

**Por nombre** (migración `20261231170500`): sala y artista se piden solo con el
nombre (ciudad opcional) y van a `public.name_suggestions`: una fila por
persona, tipo y nombre (`name_key = search_normalize(name)`), 10 al día por
persona, texto limpiado por el trigger, lectura solo de lo propio. No entran en
el scraping: esperan en Admin → «Sugeridos» → «Pedidos por nombre», una fila por
nombre con cuánta gente lo pidió (nunca quién), con «Crear sala» / «Crear
artista», «Ya existe» y «Descartar» (`admin_name_suggestions`,
`admin_resolve_name_suggestion`). Prueba local:
`supabase/tests/name_suggestions.sql`.

**Con link**: «Añadir este concierto» y «¿No encuentras un concierto? Pásanos el
link de las entradas» (Explorar sin búsqueda, Subir) abren la misma hoja; desde
una búsqueda, lo buscado viaja como nota («Buscaba: …»). Guarda el link en
`public.event_link_suggestions` (migración `20261112000100`). El scraping diario
lo importa sin IA y sin navegador; la persona recibe un push cuando se publica
(docs/notificaciones.md, `suggestion_imported`).

**«Tus links»** (`SuggestConcertSheet`, `linkStatusCopy` en
`src/features/suggestions/suggestEventLink.ts`). La importación es diaria, así
que la respuesta llega después: al abrir la hoja con sesión se ven los últimos
cuatro links propios y qué ha sido de cada uno, con una forma por estado
(reloj, ojo, visto, aviso), para que un link que no supimos leer no sea un
callejón sin salida:

| `status` | Lo que se lee |
| --- | --- |
| `pending` | «En cola»: lo miramos en el próximo repaso, una vez al día |
| `review` | «En revisión»: lo revisamos a mano y te avisamos (dice si era una sala, un artista o un perfil) |
| `imported` / `duplicate` | «Añadido» / «Ya estaba», con enlace al concierto, la sala o el artista |
| `failed` con `event-too-old` | «No ha entrado»: el concierto es de hace más de un año y medio y tan atrás no llegamos |
| `failed` (resto) | «No ha entrado»: no pudimos leer la página; que pruebe con la página del concierto |

Se llega desde Explorar (búsqueda sin resultados) y desde Subir («No encuentro
mi concierto», última tarjeta del carrusel).

**Conciertos ya pasados.** Quien estuvo en un concierto que no tenemos lo añade
igual que uno por venir: con el link de sus entradas. No hay otro camino (nadie
crea conciertos a mano: duplicados). Reglas:

- Solo los **links que manda la gente**. Las dos fuentes de sugerencias
  (`metadata.userSuggestions`) aceptan conciertos de hasta **18 meses atrás**
  (`PAST_LINK_MAX_AGE_MS`, 548 días, y `earliestStart` en
  `src/pipeline/confidenceDecision.ts`). El scraping de agendas sigue trayendo
  solo lo que está por venir, y de un link que resulta ser una agenda también
  se preparan solo los conciertos futuros: no importamos historia en bloque.
- Más antiguo que eso → `failed` con `event-too-old` (`decideExtraction`); en
  staging, `rejected` con `past-event`, como cualquier otra fuente.
- El resto es el camino de siempre: misma confianza (taquilla conocida →
  se publica solo; lo demás → revisión humana) y **la misma deduplicación**
  (`dedupeEvent` con `eventIdentity`: link, id de la fuente, y sala + día +
  nombre sin sellos), así que el link de un concierto que ya teníamos acaba en
  `duplicate` apuntando a él, no en un segundo concierto.
- La cola de revisión del admin (`admin_staging_list`, `admin_staging_summary`,
  `admin_sources`) solo enseñaba lo que está por venir; desde la migración
  `20261231220000` enseña también las filas pasadas de las fuentes de
  sugerencias (548 días), para que un link de una taquilla de autoservicio no
  espere sin que nadie lo vea. Prueba local: `supabase/tests/super_admin.sql`.
- Publicado, es un concierto pasado como los que pasaron estando ya en el
  catálogo: tiene su página, sale en «Conciertos pasados» de la sala y de sus
  artistas y en el buscador de Subir (`search_upload_concerts`), y no entra en
  la agenda, en «Lo que sigues» ni en el sitio público, que filtran por fecha.
  Subir no mira la fecha (`reserve_media_upload`).
- Quien lo mandó recibe «Ya puedes subir tus momentos de {artista}», que abre
  Subir con ese concierto (docs/notificaciones.md).
- Límite: muchas taquillas retiran la página (404) o su JSON-LD al acabar el
  concierto. Entonces el link acaba en `failed` o en revisión, como cualquier
  página que no sabemos leer.

**Cualquier link** (migración `20261125003000`; el formulario no cambia). La
gente pega lo que tiene a mano: la página de entradas, pero también la web de
una sala, su Instagram, el Spotify de un artista o un enlace corto de Google.
Cada link acaba en un `kind`:

| `kind` | Qué es | Qué pasa |
| --- | --- | --- |
| `event` | Un concierto (JSON-LD `Event`) | Como siempre: staging → confianza → publicar |
| `agenda` | Una página con varios `Event` en JSON-LD | Se prepara cada concierto futuro (máx. 20, `MAX_AGENDA_EVENTS`); la sugerencia sigue al más cercano (`staging_event_id`) y avisa cuando se publica |
| `venue` | La web de una sala | Candidata en Admin → «Sugeridos» |
| `artist` | La web de un artista o su página en Spotify, Apple Music, Bandcamp o SoundCloud | Candidato en Admin → «Sugeridos» |
| `profile` | Un perfil de Instagram, TikTok, Facebook, YouTube o Linktree (sala o artista, decide el admin) | Candidato en Admin → «Sugeridos» |

Si ya tenemos esa sala o ese artista (misma web, mismo enlace de Spotify,
Bandcamp, Apple Music o Instagram, o el mismo nombre normalizado y único, en la
misma ciudad para salas) → `duplicate` con `result_venue_place_id` /
`result_artist_id`, sin pasar por el admin.

**Tabla.** `url` (normalizada: sin espacios, sin `#…`, sin `utm_*`, `fbclid`,
`gclid` y similares; mismas reglas en `src/shared/suggestions/url.ts` y en
`public.normalize_suggestion_url()`), `url_host` (sin `www.`), `note`,
`suggested_by`, `status` (`pending` → `review` | `imported` | `duplicate` |
`failed`), `result_event_id`, `staging_event_id`, `error`, `attempts`,
`processed_at`, `created_at`. Única por (`suggested_by`, `url`). Desde
`20261125003000`: `kind` (`event` por defecto), `candidate` (jsonb: `name`,
`city`, `address`, `website`, `links`, `imageUrl`, `description`, `evidence`),
`result_venue_place_id` y `result_artist_id`. El cliente sigue pudiendo
insertar solo `url` y `note`, así que `kind` y `candidate` solo los escribe el
importador.

- **RLS:** la persona inserta (solo `url` y `note`) y lee sus filas; nadie más
  las lee; `service_role` procesa. Sin `update`/`delete` para usuarios.
- **Trigger `before insert`** (no una RPC, para que valga cualquier camino de
  inserción): normaliza el link (o `invalid_url`), calcula `url_host`, pone las
  columnas de proceso a su valor inicial diga lo que diga el cliente y aplica el
  **límite de 10 links por persona en 24 h** (`rate_limited`), con un
  `pg_advisory_xact_lock` por persona para que dos inserciones a la vez se
  cuenten.
- **Cuenta borrada:** `suggested_by` cae en cascada y `delete_my_account()` lo
  borra explícitamente (`20261112000200`). Los conciertos importados se quedan.

**Importación** (`npm run suggestions:import`, simulación por defecto;
`-- --apply` escribe; `-- --limit=N`, 50 por defecto). El workflow diario lo
lanza con `--apply` justo después del scraping:

1. Reconcilia lo ya preparado: fila de staging publicada → `imported` si el
   evento se creó después de la sugerencia, `duplicate` si ya existía;
   `rejected` → `failed`; `merged` → `duplicate`; pendiente de revisión → sigue
   en `review`.
2. Por cada link `pending` (como mucho 3 intentos, una vez por link aunque lo
   manden varias personas):
   - Si un evento publicado ya tiene ese link en `source_url` o `ticket_url` →
     `duplicate`, sin descargar nada.
   - Descarga con `src/pipeline/safeFetch.ts`: `LiveSpaceBot/1.0` como el resto
     de enriquecedores, 20 s, 2 MB, 1 petición por segundo y host, puertos
     80/443, redirecciones seguidas a mano y **cada salto debe resolver a
     direcciones públicas** (nada de `localhost`, redes privadas ni
     `169.254.169.254`). 404/410 y similares → `failed`; red, timeout o 5xx →
     se reintenta otro día. Si un sitio contesta 403/406 a `LiveSpaceBot/1.0`
     (cortafuegos de WordPress que exigen que el agente empiece por
     `Mozilla/5.0`), se repite una vez con
     `Mozilla/5.0 (compatible; LiveSpaceBot/1.0; +https://github.com/jesusvaros/live_space)`:
     sigue diciendo quién somos, como los rastreadores de buscadores; nunca nos
     hacemos pasar por un navegador.
   - Antes de descargar, `src/pipeline/linkClassify.ts` (`classifyUrl`) mira la
     dirección: página de artista en Spotify/Apple Music/Bandcamp/SoundCloud →
     `artist`; perfil de Instagram/TikTok/Facebook/YouTube/Linktree →
     `profile`; un sitio de Google Maps (`/maps/place/<nombre>`) → `venue`.
     La página solo aporta nombre e imagen (OpenGraph) y, si no carga
     (Instagram a veces), vale el nombre de usuario. Lo mismo tras las
     redirecciones (un `share.google` o `bit.ly` que acaba en un perfil).
   - Lee la página con `src/pipeline/eventLinkExtract.ts`: el `Event` de
     schema.org en JSON-LD (`@graph`, listas, `ItemList`, subtipos como
     `MusicEvent` o `Festival`, `performer` en lista o texto, `location` `Place`
     con dirección en objeto o texto y `geo`, `offers` con `price`/`lowPrice`/
     `highPrice` y `url`, `image`). Fechas sin zona se leen en hora de Madrid.
     OpenGraph solo aporta título e imagen para quien revise: **nunca basta para
     publicar**.
   - Resultado:
     - concierto completo (nombre, fecha, sala), por venir o de los últimos
       18 meses («Conciertos ya pasados») → se prepara en
       `staging_events` con la misma forma que el resto de fuentes
       (`buildStagingRow`; `source_event_id` = página canónica; enlace de venta
       y precios en el `payload` para `extractOffer`) → `review` con
       `staging_event_id`;
     - varios eventos en la página → `agenda` (ver arriba); si ninguno está
       completo y por venir, `review` como antes;
     - sin JSON-LD, o con JSON-LD que no es un evento → `classifyPage` decide
       si es una sala o un artista (abajo); si no lo tiene claro, como antes;
     - sin JSON-LD, sin fecha o sin sala, fuera de España o aplazado →
       `review` (en `error`, el motivo y el título OG);
     - el JSON-LD describe otra cosa (una portada, un listado), cancelado,
       solo online o de hace más de 18 meses (`event-too-old`) → `failed`.

   **`classifyPage`** (nunca en taquillas, `TICKET_PLATFORM_HOSTS`: una página
   de DICE o Entradium sin evento es un evento que no supimos leer):
   - JSON-LD `MusicGroup`/`PerformingGroup` → artista; `LocalBusiness`,
     `BarOrPub`, `NightClub`, `MusicVenue`, `EventVenue`, `Place`,
     `PerformingArtsTheater`… → sala (nombre, dirección, ciudad y `sameAs`).
   - Sin JSON-LD, por señales. Sala: el título dice sala/bar/club/teatro/
     espacio… (+2), «próximos eventos»/agenda/programación (+1), dirección
     con código postal y ciudad (+2, o +1 solo la calle), enlace a Google Maps
     (+1), teléfono (+1), tres o más fechas (+1), portada del sitio (+1); con
     5 o más es una sala. Artista: cada enlace a su Spotify/Apple
     Music/Bandcamp/SoundCloud (+2), «banda», «discografía», «gira»… (+2 en
     el título, +1 en el texto); con 3 o más y sin pinta de sala es un
     artista. Una sala enlaza a los artistas que programa, así que con
     dirección postal gana la sala.
   - El caso real del 25-nov, `share.google/…` → `elbarmutante.com`
     (Elementor, sin JSON-LD): sala «El Bar Mutante», Sevilla, Calle Fresa 15,
     con su Instagram, Facebook y YouTube.
3. Si se preparó algo, ejecuta el procesado normal de staging (normalización
   determinista, sala y artistas, deduplicación, confianza) y reconcilia otra
   vez, para que el aviso salga el mismo día. Este camino **nunca llama a la
   IA**: si `ENABLE_AI_NORMALIZATION` estuviera activo, deja las filas para la
   siguiente pasada del scraping en vez de procesarlas.

**Fuentes.** Las filas de staging pertenecen a dos `scrape_sources` inactivas
(nunca se scrapean), creadas por la migración:

- «Sugerencias de usuarios (taquillas conocidas)», `structuredDataVerified`:
  links de taquillas conocidas (`TRUSTED_TICKET_HOSTS` en
  `importEventSuggestions.ts`: taquillas que curan su catálogo, como DICE,
  Wegow, Ticketmaster o See Tickets) o de la web de una fuente que ya
  scrapeamos. Un concierto completo se publica solo con la regla de fuente
  fiable. Las plataformas de autoservicio, donde cualquiera crea un evento
  (Entradium, Eventbrite, Universe…), van siempre a revisión.
- «Sugerencias de usuarios (revisión)»: cualquier otro sitio; se queda en
  revisión humana. Al aprobarla, el procesado diario la publica y la
  reconciliación avisa a quien la mandó.

Si la página de una sala no dice la sala (`location` vacío) y el host es el de
una única fuente de tipo `venue`, se usa esa sala. Una sala nueva creada desde
una sugerencia no recibe `website_url` (el link es de la taquilla, no de la
sala).

**Salas y artistas sugeridos** (Admin → «Sugeridos»). Lista los links
`venue`/`artist`/`profile` en `review`, uno por link con cuántas personas lo
mandaron y sus notas (RPC `admin_link_candidates()`, solo admins, sin decir
quién). Nombre y ciudad vienen rellenos y se pueden corregir. «Crear sala»
(nombre y ciudad obligatorios; dirección y web del candidato) o «Crear
artista» (con los enlaces que conoce el perfil: Instagram, Spotify, web,
YouTube, TikTok, Bandcamp, Apple Music) usan los mismos servicios que las
pestañas «Crear sala/artista» y luego `admin_resolve_link_candidate(url,
'created', sala|artista)` marca `imported` todas las sugerencias de ese link:
quien lo mandó recibe «Ya está: El Bar Mutante en Live Space»
(docs/notificaciones.md). «Descartar» → `failed` (`dismissed-by-admin`). Crear
la sala no trae su agenda: para eso hace falta una fuente con parser (ver
«Contrato de fuente»). No se reutiliza `venue_discovery_candidates`: es el
inventario de OpenStreetMap, con ciclo de vida por ausencias entre capturas,
y no sirve para artistas.

**Revisar.** Lo que queda en `review` sin `staging_event_id` ni candidato (sin
datos estructurados y sin pinta de sala ni de artista) se mira en Supabase →
`event_link_suggestions`; el resto, en la cola de staging como cualquier
fuente. Comprobado el 12-nov contra páginas
reales: DICE (`MusicEvent` completo) y Loco Club (sala desde su fuente) se
importan; Entradium no publica JSON-LD (→ `review`); un listado de DICE
(`Organization`/`WebSite`) → `failed`.

## Descubrimiento y ciclo de vida de salas

Los datos verificados a mano viven en `src/venues/curation.ts` y se aplican con
`npm run venues:curate` (simulación por defecto, `-- --apply` escribe):
dirección, código postal y coordenadas de las salas con scraper, y la lista de
dominios antiguos secuestrados (BarCo, Sala Lemon, El Junco, Taboó, Café
Populart, Wah Wah Club). Esas salas pierden `website_url`, pasan a `review` y su
fuente queda inactiva con `metadata.hijackedDomain`. El descubrimiento de OSM y
los scrapers solo rellenan campos vacíos y nunca guardan un dominio secuestrado.

El workflow `discover-venues.yml` recorre semanalmente 54 ciudades españolas,
repartidas en cinco shards independientes para permanecer dentro del límite de
ejecución.
Obtiene la caja geográfica de cada ciudad, consulta instancias públicas de
Overpass con fallback y conserva el identificador y las etiquetas originales de
OpenStreetMap. La etiqueta `amenity=music_venue`, con nombre y ubicación, tiene
confianza 0,97 y puede crear una sala publicada. `live_music=yes` y los auditorios
se conservan como candidatos hasta cruzarlos con programación oficial.

Si una sala confirmada dispone de web oficial se crea también una fuente inactiva
en la cola de implementación. Nunca se activa solo por descubrimiento: primero se
debe reconocer el motor, localizar la agenda, revisar condiciones y verificar un
fixture. Redes sociales no se convierten en fuentes de scraping.

Cada captura completa pone `consecutive_misses` a cero. Una candidata ausente
durante tres descubrimientos pasa a `inactive_review` y abre una alerta; no se
borra ni se archiva automáticamente. Una respuesta válida sin resultados cuenta
como snapshot; un timeout, error HTTP o respuesta inválida no incrementa ausencias.
Los fallos aislados quedan registrados y se reintentan en la siguiente ejecución;
el job nacional falla si más del 25 % de las ciudades no puede consultarse.

El watcher diario registra una identidad estable por concierto y distingue un
cambio real de una agenda vacía o una caída de conteo superior al 70 %. Dos
ausencias consecutivas en capturas fiables abren revisión. Dos fallos de fuente
consecutivos marcan la fuente como rota. Ninguno cancela eventos automáticamente.
La tarea `scrape:maintenance`, ejecutada incluso cuando una captura falla, cierra
runs de descubrimiento que lleven más de dos horas atascados. También resuelve
alertas cuando la fecha ya pasó o, si la fuente no daba fecha estructurada, tras
30 días de ausencia continuada. Las observaciones pasan a `ended`; no se borran.
La recuperación del 26 de octubre cerró tres runs atascados y 444 alertas
históricas antes de dejar las 13 fuentes activas saludables.
La primera pasada nacional completó 54/54 ciudades en 4 minutos y 9 segundos,
registró 86 observaciones y dejó 19 webs oficiales en cola de parser. Un sondeo
automático posterior localiza enlaces de agenda, prueba motores conocidos y hace
dos lecturas para verificar que el resultado sea reproducible. El primer lote
clasificó 3 fuentes como listas, 15 como necesitadas de parser específico y 1
como no compatible. Después de revisar sus agendas públicas y `robots.txt`, se
activaron Fun House, Sala Clamores y Sala Wagon con el parser reutilizable
`linked-event-cards`.

El comando `npm run scrape:auto-probe` actualiza la clasificación técnica de las
fuentes descubiertas que siguen inactivas. No las activa por sí solo. Tras revisar
una fuente, `APPROVED_SOURCE_NAMES=... SOURCE_REVIEW_NOTE=... npm run
scrape:approve-probed` valida que el sondeo sea reproducible y conserva la
evidencia de activación. El workflow semanal ejecuta el descubrimiento en
paralelo y después el sondeo en un job separado; un error de una web queda
registrado sin abortar las restantes. El watcher diario se ocupa de las fuentes
que ya están activas.

La primera captura de las tres fuentes nuevas produjo 51 candidatos: 30 de
Clamores, 18 de Wagon y 3 de Fun House. Cincuenta permanecen en revisión porque
los títulos de algunas tarjetas mezclan artista, género o texto promocional; uno
de Wagon fue rechazado por no contener artista. No se elevó artificialmente la
confianza para publicar datos dudosos.

## Enriquecimiento

MusicBrainz se consulta con caché, User-Agent identificable y máximo una petición
por segundo.

`npm run enrich:images` (paso diario del workflow) solo rellena imágenes vacías y
nunca pisa una elegida a mano (`image_source = 'manual'`):

- Conciertos: el cartel que publica la propia página del concierto (JSON-LD u
  `og:image`).
- Artistas: foto de Deezer y, si no hay, el cartel de una noche que encabezan o
  tocan solos (`image_source = 'poster'`, que Deezer mejora si aparece después).
  Nunca el de una noche en la que son teloneros.
- Salas: la imagen de compartir de su web oficial, descartando logos, PNG/SVG y
  enlaces de CDN de redes sociales, que caducan.

Después, `npm run posters:mirror -- --apply` (paso diario, `continue-on-error`)
copia a R2 los carteles nuevos o cambiados de los próximos conciertos en dos WebP
pequeños; la app nunca pide el original si hay copia. Ver
[Media → Portadas de concierto en R2](./media.md#portadas-de-concierto-en-r2).

Por encima de todo eso, las vistas `v_subject_artists` y `v_subject_venues`
eligen la imagen en este orden: foto subida al propio perfil, imagen manual,
imagen de catálogo o fuente. Si no hay ninguna, la app dibuja el cartel
generado. Una foto del público nunca hace de avatar ni de portada
(`20261125006000_no_fan_photos_on_profiles.sql`); `avatar_credit` /
`cover_credit` siguen en las vistas, siempre nulos.
Encontrar un artista en una agenda española no demuestra su nacionalidad: las
altas sin identidad verificada usan `country_code = ZZ` hasta el enriquecimiento.

### Festivales y noches con varios artistas

Una noche de festival conserva su nombre («HypeMe! Fest nº7») y enlaza cada
artista por separado, con el cabeza de cartel primero. El nombre de la noche
nunca es un artista:

- `cleanArtistName.ts` (regla 11) no devuelve artista para un título con
  «Fest» o «Festival» como palabra entera («Manifest» es un grupo) ni para
  uno que empieza por «Aniversari(o)». Si detrás viene el cartel («Aniversari
  WOLF - Guim i Model Man», «Festival de Jazz: Chano Domínguez») los artistas
  salen del cartel y el nombre queda como gira. «X presenta: A» y «X presenta
  – A + B» dan A y B, no X.
- El cartel se parte antes que el subtítulo («PETER POWER -VYNIL SET- + MÖNT
  + BISONTE» son tres), y un invitado con nombre es un artista más («BEN YART
  + Artista invitado: Pipe Núñez»); «+ artista invitado» sin nombre no es
  nadie. Los nombres con conjunción no se tocan: «Ciro y los Persas», «Leo
  Sidran & The Groovy French Band», «Sons of Aguirre & Scila»; «Los Planetas
  & Niño de Elche» son dos.
- Cuando el título solo nombra la noche, el cartel se busca en la descripción
  que trae la fuente (`lineupFromText.ts`): una lista de tres nombres o más
  justo detrás de «con», «cartel:», «line-up:», «actúan»…, hasta el final de
  la frase («Este 2027 con Teo Lucadamo, Los Vinagres, Las dianas, Perfecto
  Miserable y Helicóptero Boom»). Una lista con géneros («Punk Rock, Rock
  Alternativo y Post-Grunge») o que parece una frase no cuenta: mejor sin
  artistas que con uno inventado. Sala Malandar ya envía esa descripción.
- Si no hay cartel legible, el concierto se publica sin artistas (todas las
  fuentes activas son dato estructurado) en vez de con un artista falso.

Lo que no cubre: los carteles que solo están en la imagen o en prosa («la
legendaria banda asturiana AVALANCH, quien liderará el festival»), y las
fuentes que no envían descripción (16 Toneladas, Repvblicca, Sala Vol, Honky
Tonk). Al volver a capturar un concierto ya publicado solo se añaden
artistas, nunca se quitan: los que sobraban se quitaron con la migración
`20261231180000_festival_lineups.sql` (18 «artistas» con nombre de noche, 25
conciertos), que además pone el cartel de HypeMe! Fest, Metal Orange Fest,
Folk & Metal Fest y tres noches del aniversario de Wolf.

La misma migración devuelve a su año 34 conciertos de Sala Malandar. El año
sale del orden del listado, y el parser lo leía en un navegador, donde el
carrusel de carteles (Swiper) recoloca sus diapositivas: una noche de mayo
delante de las de diciembre adelantó un año todo lo anterior a febrero
(HypeMe aparecía el 30 de enero de 2028). Ahora las tarjetas se leen en el
orden de la lista y el carrusel solo aporta el cartel.

### Redes de los artistas

`npm run enrich:links` (paso del workflow, `continue-on-error`) rellena
`artists.external_links` (Spotify, Instagram, YouTube, TikTok, Bandcamp, Apple
Music y web). Solo añade claves vacías: nunca pisa un enlace puesto por el
gestor del artista. Dos fuentes:

1. **Agendas de las salas** ya scrapeadas (`staging_events.raw_payload`), sin
   peticiones nuevas. Un enlace va a un artista si su usuario se parece al
   nombre (`@blueperro` → Blue Perro) o si es el único de su tipo en una noche
   de un solo artista y no aparece con otros artistas (eso es la cuenta de la
   propia sala). Ver `src/pipeline/stagingArtistLinks.ts`.
2. **MusicBrainz** (datos CC0), una petición cada 1,5 s con User-Agent
   identificable. Acepta un candidato si enlaza el mismo artista de Deezer que
   ya teníamos, o si es el único con ese nombre exacto, de varias palabras y sin
   desambiguación. Guarda `external_ids.musicbrainz` y
   `external_ids.links_checked_at`. Para no repetir peticiones cada semana:
   - si ya está identificado (tiene `musicbrainz`), a los 180 días se refresca
     con una sola petición por su id, sin volver a buscar;
   - si no se encontró, se vuelve a buscar a los 90 días (por si alguien lo ha
     dado de alta en MusicBrainz);
   - si ya tiene todos los enlaces, o su nombre sigue siendo un cartel o un
     título de evento, se marca revisado sin ninguna petición;
   - si la consulta falla, no se marca y se reintenta la semana siguiente.

En la primera prueba (dry-run) las agendas dieron enlaces para 57 artistas y
MusicBrainz encontró sobre todo a los conocidos. `-- --dry-run` solo registra;
`--limit=N` limita las consultas a MusicBrainz (por defecto 200).

En la ficha del artista la pestaña Info solo aparece si hay biografía o
enlaces, o si quien la mira la gestiona.

## Setlists de setlist.fm

`npm run setlists:fallback` (paso del workflow diario, `continue-on-error`) busca
en setlist.fm, por artista principal, fecha y ciudad, los conciertos publicados
que acabaron en los últimos tres días y no tienen setlist. Inserta `songs` y
`event_setlist_items` con `source = 'setlistfm'` y `source_url`; nunca actualiza
ni borra, así que un setlist escrito por un gestor (`manual`) no se toca. Respeta
el límite de 2 peticiones/s y la página del evento enlaza «Setlist: setlist.fm»
como exigen sus condiciones. La clave va en el secreto `SETLISTFM_API_KEY`; sin
ella el paso registra una línea y termina. `-- --dry-run` solo registra.

## Calidad y observabilidad

- Fixture versionado por fuente, sin PII.
- Tests de fechas ambiguas, DST, festivales, múltiples artistas y cancelaciones.
- Métricas: ejecuciones correctas, frescura, precisión muestreada, duplicados,
  candidatos por confianza, revisión pendiente y cambios de estructura.
- Alertar una fuente rota en menos de 24 h; suspender autopublicación de esa fuente.
- Activar una ciudad solo tras 14 días en staging, éxito `>=95 %`, precisión
  muestreada `>=95 %` y duplicados públicos `<2 %`.
