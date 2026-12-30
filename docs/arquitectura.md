# Arquitectura

## Vista general

```text
React 19 + Vite + React Router 7
  ├─ web responsive
  └─ Capacitor 8 (Android/iOS)
        │
        ├─ Supabase Auth + PostgreSQL + RLS
        ├─ Edge Functions (operaciones privilegiadas)
        ├─ Cloudinary (media y transformaciones)
        └─ workers deterministas (ingesta y calidad)
```

## Cliente compartido

El árbol de rutas, los servicios, el modelo de permisos y más del 95 % de los
componentes se comparten. El `AppShell` presenta navegación inferior en móvil y
barra lateral o cabecera en escritorio. Las diferencias permitidas son de
capacidad: cámara, push, QR y deep links nativos; drag-and-drop y gestión masiva
en escritorio. Ninguna función social o profesional esencial es exclusiva de una
plataforma.

La agenda, Explorar, Mapa, Momentos y los detalles publicados son accesibles de
forma anónima. Crear, Perfil, gestión y administración atraviesan `RequireAuth` y
redirigen al acceso cuando no existe sesión. Este límite coincide con RLS: lectura
pública de contenido publicado y escritura únicamente autenticada.

La UI utiliza HTML estándar, Tailwind, primitivas Radix y componentes propios.
Mapa, reproductor, QR y administración se cargan de forma diferida. Las páginas
no consultan Supabase directamente: usan servicios tipados para que permisos,
errores, caché e instrumentación sean consistentes.

Sesión y peticiones: supabase-js lee el token de cada petición tomando su
cerrojo de sesión, y avisa de la sesión (`onAuthStateChange`: `SIGNED_IN` cada
vez que la app vuelve del segundo plano, `TOKEN_REFRESHED` cada hora) con ese
cerrojo cogido y esperando a quien escucha. Quien escucha (`AuthContext`) no
puede esperar ahí ninguna petición: se quedaría esperándose a sí misma y
pararía TODAS las demás (20 s de fichas «cargando» con buena conexión). El
perfil se relee sin esperarlo; `tests/e2e/resumeRequests.spec.ts` lo vigila.

Volver y pestañas: `src/app/useGoBack.ts` lleva el historial dentro de la app
(«Volver» va a la pantalla anterior; si se entró por un enlace o un QR, al
destino de reserva de cada página). `src/app/scrollMemory.ts`, montado por
`AppShell`, recuerda en memoria el scroll de cada pantalla: al volver se cae en
la fila que se dejó, la barra inferior devuelve cada pestaña como estaba y tocar
la pestaña en la que ya se está sube arriba. Un enlace a una pantalla nueva
empieza siempre arriba. «Próximos conciertos» de Inicio conserva además la
semana elegida y las semanas abiertas con «Ver más».

Transporte y carga: en Android/iOS las peticiones usan el `fetch` del WebView
(`CapacitorHttp` desactivado en `capacitor.config.ts`), así hay streaming y los
`AbortSignal` cortan de verdad; solo las consultas oEmbed sin CORS
(`src/features/socialImport/oembed.ts`) llaman a `CapacitorHttp` por su nombre.
`vite.config.ts` separa `vendor-react`, `vendor-supabase` y `vendor-ui` del código
de la app, de modo que una versión nueva solo invalida el chunk propio. Las
fuentes van autoalojadas (paquetes `@fontsource`, subconjuntos latin y latin-ext,
declaradas en `src/index.css`) y `index.html` abre de antemano la conexión con
Supabase y con el bucket público de R2.

## Compartir un concierto

De «Compartir» a caer en el concierto, pasando o no por la tienda:

```text
Compartir (useShare) ──► https://<web>/c/<id>?de=<usuario>[&m=<momento>]
                              │
        app instalada ────────┼──────── sin app
              │                              │
   App Links (https, verificado)      /c/<id> en la web (ShareLanding)
   o «Abrir en la app» (intent://,          │ «Descargar en Google Play»
   esquema com.livespace.app://c/…)         │ …details?id=…&referrer=c=<id>&de=<usuario>
              │                              ▼
   AuthDeepLinks ─► /event/<id>?de=…   primer arranque: Play Install Referrer
              │                        (InstallReferrerPlugin) ─► /event/<id>?de=…
              └──────────────┬───────────────┘
                     ShareArrival: quita ?de= de la dirección y muestra
                     «X te ha compartido este concierto» (Seguir / Ahora no)
```

- **Enlaces** (`src/shared/shareLinks.ts`, sin dependencias: lo usan la app, la
  web y el prerender): construir y leer el enlace público, el esquema propio,
  la URL `intent://` de Android, el `referrer=` de Google Play y
  `assetlinks.json`. `de` solo admite un nombre de usuario (3–32 caracteres);
  cualquier otra cosa se descarta al construir y al leer.
- **Compartir** (`src/features/share/useShare.ts`, `systemShare.ts`): hoja del
  sistema con `@capacitor/share` en la app y Web Share en el navegador; donde
  no hay ninguna de las dos, `ShareSheet` (copiar y QR). El enlace sale siempre
  con el dominio público (`publicAppBaseUrl`), nunca con el origen del WebView.
- **Web** (`src/landing/pages/ShareLanding.tsx`, ruta `/c/:id` del bundle de la
  web): lee el concierto y el perfil público con la clave anónima. El prerender
  (`buildPublicSite.ts`) escribe `/c/<id>/index.html` por cada concierto
  próximo con su vista previa (Open Graph: cartel original, quién toca, sala,
  fecha) y `noindex`; un concierto sin página propia (ya pasado, o creado
  después del último build) usa `/c/index.html` mediante un rewrite de
  `vercel.json`, con vista previa genérica. Las fichas `/concierto/…` llevan
  ahora también el cartel en `og:image`.
- **App Links** (`AndroidManifest.xml`): filtro `autoVerify` para
  `https://<host>/c/` y `/upload`; el host sale de `VITE_PUBLIC_SITE_URL` en
  `android/app/build.gradle` (`appLinksHost`). Android solo lo da por bueno
  cuando la web publica `/.well-known/assetlinks.json`, que el prerender
  genera si existe la variable `ANDROID_CERT_SHA256` ([runbook](./runbooks.md#enlaces-compartidos-abrir-la-app-directamente-paso-humano)).
  Hasta entonces el enlace abre la web y «Abrir en la app» hace el relevo.
- **Instalación diferida** (`src/features/share/installReferrer.ts` y
  `android/.../referrer/InstallReferrerPlugin.java`, librería
  `com.android.installreferrer`): se lee una vez por instalación, solo si la
  instalación tiene menos de 7 días, y `FirstRunGate` espera esa respuesta
  (1,5 s como mucho) antes de decidir si enseña la bienvenida. Solo Android.
- **Llegada** (`src/features/share/ShareArrival.tsx`, montado una vez en
  `App.tsx`; `sharer.ts`, `arrivalStore.ts`): el perfil se busca con los
  permisos de quien mira (RLS), así que un perfil privado no enseña hoja. En
  el móvil (`localStorage`) quedan a quién se le enseñó ya la hoja
  (`live_space.share.seen`), el «Seguir» pendiente de cuenta
  (`live_space.share.pending_follow`, 24 h) y que el referrer ya se leyó.
- **Analítica**: `share_created`, `share_opened`, `install_attributed` y
  `follow_from_share` ([eventos](./analitica-app.md#eventos)), sin ids ni
  nombres de usuario en las props.

## Dominios del backend

| Dominio | Responsabilidad |
| --- | --- |
| Identidad | perfiles, privacidad, bloqueos y preferencias |
| Catálogo | artistas, salas, alias e identificadores externos |
| Agenda | eventos, artistas, precios, entradas y cancelaciones |
| Social | follows, guardados, asistencia, posts y likes |
| Profesionales | membresías y roles por artista o sala |
| Media | activos, propiedad, licencia, metadatos y moderación |
| Setlists | canciones e interpretaciones por evento |
| Ingesta | fuentes, ejecuciones, staging, confianza y procedencia |
| Moderación | reportes, acciones, apelaciones y auditoría |

Las migraciones son la única fuente de verdad y generan los tipos TypeScript. Las
relaciones polimórficas se encapsulan en servicios; el cliente no construye
consultas privilegiadas. La `service_role` solo existe en Edge Functions y
workers privados.

## Flujo de media

1. El cliente autenticado solicita una firma de corta duración.
2. Una Edge Function valida rol, contexto, MIME, tamaño y cuota.
3. El cliente sube directamente a Cloudinary.
4. Cloudinary genera variantes y envía un webhook firmado.
5. El backend valida idempotencia y registra metadatos en Supabase.
6. Moderación decide si queda pendiente o publicado.

Los carteles y momentos ya siguen este flujo. El cliente espera la confirmación
del webhook antes de crear el post canónico, de forma que nunca guarda una URL de
Cloudinary como sustituto de un activo verificado. Las URLs externas de carteles
se han retirado del formulario para mantener procedencia y licencia controladas.

## Modelos de lectura

Las vistas `v_subject_artists`, `v_subject_venues` y `v_event_cards` componen los
campos visuales derivados sin duplicarlos en las tablas de catálogo. La vista
`v_event_posts_with_setlist` mantiene temporalmente el contrato de timeline de la
interfaz heredada. Todas usan `security_invoker`, por lo que las políticas RLS de
las tablas subyacentes siguen aplicándose al visitante.

`v_post_cards` compone cada momento publicado con el perfil autor, un resumen de
su evento, cuántos ♥ tiene (`like_count`) y si el de quien mira está entre ellos
(`liked_by_me`). Feed, detalle, perfiles y galerías comparten `postQueries`; las pantallas
ya no reconstruyen relaciones distintas ni dependen de nombres de claves foráneas.

### Caché en el dispositivo

Cada pantalla pinta primero lo que mostró la última vez y lo refresca detrás
(stale-while-revalidate), también tras cerrar la app:

- `src/lib/queryClient.ts` + `useQuery`: caché en memoria con deduplicación de
  peticiones en vuelo y `force`. Con la opción `persist` (edad máxima, `userId`
  si es de una persona, `key` estable si la clave cambia cada día) el resultado
  se guarda en IndexedDB (`src/lib/persistentCache.ts`, base `live-space-cache`).
- Red lenta (`src/lib/requestCache.ts`, `queryClient.ts`, `networkErrors.ts`):
  cada intento espera 15 s, pero la petición no se cancela; si contesta tarde,
  su respuesta se guarda y llega a la pantalla igualmente. Un corte de red se
  reintenta dos veces (1 s, 3 s) y un timeout una, en paralelo con la petición
  lenta (gana la primera que conteste). Al rendirse, la pantalla conserva lo
  que tenía y `useQuery` da `refreshFailed`/`error` y `retry` para un
  «Reintentar» discreto (Explorar: `DiscoverRetry`). Al volver la conexión
  (`online`) se reintenta solo. Los timeouts no son `error` en la analítica:
  van como `network_slow`, uno por consulta y arranque.
- Buscador de Explorar (`src/features/discover/services/discoverSearch.service.ts`,
  `hooks/useSearch.ts`): una sola petición por texto, `search_all(p_query,
  p_limit, p_kinds)`, devuelve artistas, salas, conciertos y personas ya
  ordenados (nombre entero > empieza por > una palabra empieza por > contiene >
  errata), sin distinguir acentos ni mayúsculas. Las erratas se perdonan
  palabra a palabra (`search_typo`): un fallo en palabras de 4 a 7 letras, dos
  desde 8 (falta, sobra o cambia una letra, o dos vecinas bailadas:
  «vetsuta»), con la primera letra bien y nada en palabras de menos de 4; solo
  salen cuando nada coincide de verdad. Ninguna palabra se ignora («sala»,
  «teatro» cuentan como cualquiera). Es `SECURITY INVOKER`: solo
  sale lo que la RLS ya deja leer, y además excluye perfiles privados, a ti y
  a quien bloqueaste o te bloqueó. Los conciertos se buscan por título,
  cartel, sala o ciudad, desde hace tres días. En el cliente: espera de 200 ms
  al teclear, se descartan las respuestas que llegan fuera de orden, un minuto
  de caché en memoria y, si la función aún no está desplegada, búsqueda
  directa en las tablas (sin personas). «Todo» agrupa por tipo, primero el
  tipo con la mejor coincidencia; cada tipo se distingue por su forma
  (retrato cuadrado, foto ancha con chincheta, hoja de calendario, cara
  redonda). Con la caja vacía se muestran los últimos resultados abiertos
  (`localStorage`, solo en el dispositivo).
- `src/data/pageCache.ts`: instantáneas de concierto, artista, sala y
  «Conciertos pasados» (7 días). Las de artista, sala y pasados llevan momentos
  de otras personas, que dependen de quién mira (bloqueos): se guardan por
  espectador y se borran al bloquear o desbloquear.
- Página de concierto sin parpadeos (`src/features/events/useEventPageData.ts`,
  `eventPageCache.ts`, `viewerEngagement.ts`): lo que rodea a la ficha (setlist,
  cancelado/aplazado, amigos que van, «N van», festival, merch) se guarda por
  espectador y concierto, y tu «Voy»/guardado aparte. Al volver a entrar se
  pinta tal cual estaba desde el primer frame y las peticiones solo refrescan.
  Tu «Voy» se sabe antes de pedir nada: lo último que mostró la página o un
  toque en este dispositivo (`attendanceSync` lo apunta), o los planes que ya
  cargó Inicio (`get_inicio_personal`), lo que sea más reciente. Si nada lo
  sabe, la barra dibuja la forma de los botones en ningún estado (nunca «Voy»
  apagado que luego se enciende), y lo que va bajo el cartel espera en un solo
  hueco hasta tener todas las respuestas, para que ninguna fila llegue tarde
  y empuje al resto. Los momentos del concierto, tu entrada y el recuento de
  tus subidas se recuerdan en memoria durante la sesión. Los botones «Seguir»
  de artista, sala y festival leen la lista de seguidos guardada (o la última
  instantánea de la sala) y esperan igual cuando no se sabe.
  `tests/e2e/eventReentry.spec.ts` muestrea cada frame: ni un estado
  equivocado ni un desplazamiento de layout al volver a entrar.
- Arranque (`src/main.tsx`, `src/app/bootCache.ts`): antes del primer render se
  carga IndexedDB y el chunk de la pantalla de entrada, con un máximo de 120 ms;
  si tarda más, la app pinta sin ellos y los datos llegan al cargarse.
- Límite de 5 MB con expulsión LRU; versión de esquema `CACHE_VERSION` (subirla
  al cambiar la forma de algo guardado); lo que no se puede leer se descarta.
- Lo de cada cuenta (perfil, seguidos, «Voy», historial, hero, Perfil) va con su
  id y se borra al cerrar sesión y al eliminar la cuenta.
- Con la primera pantalla ya pintada, en reposo, se precargan los datos de las
  otras pestañas (`src/app/prefetchTabs.ts`), salvo sin red o con ahorro de datos.
- Medir: `localStorage['live_space.perf'] = '1'` (siempre en desarrollo) registra
  el tiempo hasta el primer contenido por pantalla; `tests/e2e/perf-warm.spec.ts`
  compara primera apertura y recarga.

El dominio depende de `MediaProvider`, no de la API concreta. La política inicial
admite vídeo de hasta 45 s/75 MB con variante pública 720p, imágenes de hasta
10 MB/2048 px y diez vídeos por usuario al mes. El borrado físico ocurre siete
días después del borrado lógico.

## Entornos

- **Local:** Supabase CLI, credenciales de desarrollo y Cloudinary de pruebas.
- **Pilot:** un proyecto Supabase Free europeo y un entorno Cloudinary dedicado.
- **Producción futura:** se crea solo al superar la beta; nunca comparte secretos
  ni datos con local.

Los despliegues pueden automatizarse tras CI. RLS, migraciones destructivas,
secretos, costes y publicación en tiendas siempre requieren aprobación humana.
