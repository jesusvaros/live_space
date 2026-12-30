# Media, licencias y atribución

## Flujo

El cliente pide a Supabase una reserva y firma efímera, sube directamente al
proveedor y el activo nace `pending_review`; el cliente nunca recibe secretos ni
firma sus propios parámetros. Hay dos almacenes detrás de la interfaz
`MediaProvider` (`src/media`):

| Tipo | Almacén | Entrada | Entrega |
| --- | --- | --- | --- |
| Imagen | Cloudinary | 10 MB, formatos permitidos | máximo 2048 px, formato/calidad automática |
| Vídeo (por defecto) | Cloudinary | 75 MB y 45 s | máximo 720p y thumbnail obligatorio |
| Vídeo con R2 activo | Cloudflare R2 | 75 MB y 45 s; en la app ya comprimido (~15 MB) | MP4 tal cual, póster en Cloudinary |

Cada usuario dispone de diez reservas de vídeo mensuales. Se avisa al 60 % y 70 %
de cuota global y se bloquean firmas al 80 %. Las reglas valen para los dos
almacenes porque los dos pasan por `reserve_media_upload`.

## Vídeo barato: compresión en el móvil + R2

El objetivo es que el público suba muchos clips cortos de conciertos casi sin
coste: el móvil comprime, el archivo va a un almacén sin coste de salida (R2) y
se sirve como MP4 normal, sin transcodificar en servidor.

### 1. Compresión en el dispositivo

Plugin local de Capacitor `LiveSpaceMedia` (sin dependencias de terceros):
`android/app/src/main/java/com/livespace/app/media/` (androidx.media3
Transformer) e `ios/App/App/LiveSpaceMediaPlugin.swift` + `VideoCompressor.swift`
(AVAssetReader/AVAssetWriter). El envoltorio TypeScript está en
`src/media/native/`.

- Salida: H.264 + AAC en MP4, dentro de una caja de 1280×720 (720p en vertical u
  horizontal), ~2,5 Mbps de vídeo y 128 kbps de audio, *faststart* (átomo `moov`
  al principio; en Android además se reordena si hiciera falta).
- Más de 45 s: se recorta desde el principio (`trimmed: true`).
- Devuelve ruta, duración, tamaño, ancho/alto, un JPEG de póster y los
  **metadatos de captura** del original: fecha de creación y GPS (QuickTime/MP4)
  si existen. El archivo comprimido no lleva GPS ni otros metadatos.
- Android: el selector de fotos del sistema puede quitar el GPS del original; en
  ese caso `location` llega `null`.
- Web: no hay transcodificación. Se aplican los límites (75 MB, 45 s medidos con
  `<video>`) y el póster se saca con `<canvas>`.

Constantes en `src/media/limits.ts`.

### 2. Almacenamiento en R2

| Paso | Dónde | Qué hace |
| --- | --- | --- |
| `start` | `media-r2-sign` | mismas comprobaciones que Cloudinary (`reserve_media_upload`: sesión, términos, pausa/80 %, evento, 10 vídeos/mes); valida tipo, tamaño y duración declarada; devuelve un PUT prefirmado (≤ 10 MB) o URLs prefirmadas de partes de 8 MB (multipart) para `v/<aaaa>/<mm>/<uuid>.mp4` |
| subida | cliente → R2 | PUT directo a `incoming/<aaaa>/<mm>/<uuid>.mp4`, prefijo que el dominio público no sirve; `Content-Length` (y `Content-Type` en el PUT único) van firmados, así que R2 rechaza otro tamaño |
| `resume` | `media-r2-sign` | URLs nuevas (caducan en 1 h) para seguir tras reiniciar; hasta 24 h desde la reserva |
| póster | Cloudinary | el cliente sube el fotograma como imagen (sin evento) |
| `complete` | `media-r2-complete` | reclama la reserva, completa el multipart, hace `HEAD` y exige tamaño exacto y tipo; copia el objeto a `v/…` y borra el de `incoming/`; crea el `media_assets` `pending_review` con `storage_provider = 'r2'` y consume la reserva, igual que el webhook de Cloudinary; idempotente |
| `abort` | `media-r2-sign` | cancela si `complete` no la ha reclamado, borra el objeto y libera el hueco de cuota |

- **Tope de almacenamiento (fase de pruebas): nunca más de 10 GB en R2**, lo
  gratuito. `start` suma los bytes de todas las subidas completadas a R2 y de las
  que siguen en curso (últimas 48 h) y, si con el nuevo vídeo se pasaría de
  `R2_MAX_STORED_BYTES` (por defecto 9.000.000.000, 1 GB de margen para subidas
  simultáneas), responde 403 «Uploads paused: storage limit reached» **antes de
  reservar**: no gasta cupo y no cae a Cloudinary. La app lo trata como pausa:
  deja el vídeo en cola y lo reintenta más tarde. Para subir el tope hace falta
  cambiar el secreto a propósito.
- Nada se publica sin pasar por `complete`: lo que se suba y no se confirme se
  queda en `incoming/` y lo borra la regla de ciclo de vida.
- Una reserva caducada solo se reactiva (`resume`/`complete`) si la cuota
  mensual y la pausa global lo permiten, con la misma regla que la RPC.
- R2 no analiza el vídeo: la duración es la que midió el cliente (en la app,
  después de recortar). Se rechaza si supera 45,5 s.
- El póster queda como `media_assets` de imagen sin evento y con
  `attribution.role = 'video_thumbnail'`; `thumbnail_url` del vídeo apunta a él.
- `secure_url` = `R2_PUBLIC_BASE_URL/<clave>`; `cloudinary_public_id` guarda el
  uuid de la reserva (la columna es obligatoria y única).

**Selección del almacén.** `VIDEO_PROVIDER` (secreto de las funciones) manda; si
no está, `platform_settings.video_provider` (`cloudinary` por defecto). R2 solo se
usa si existen los cinco secretos. Cuando no toca R2, `start` responde
`{ provider: "cloudinary" }` sin reservar nada y el cliente usa el flujo de
siempre; si la función no está desplegada, también. Volver a `cloudinary` no
rompe los vídeos ya subidos a R2.

**Secretos (a poner por el humano; nunca en el repo):**

| Secreto | Valor |
| --- | --- |
| `R2_ACCOUNT_ID` | ID de la cuenta de Cloudflare |
| `R2_ACCESS_KEY_ID` | clave del token R2 «Object Read & Write» limitado al bucket |
| `R2_SECRET_ACCESS_KEY` | secreto de ese token |
| `R2_BUCKET` | nombre del bucket |
| `R2_PUBLIC_BASE_URL` | `https://` del dominio público del bucket, sin barra final |
| `R2_JURISDICTION` | opcional: `eu` si el bucket se creó con jurisdicción UE |
| `VIDEO_PROVIDER` | opcional: `r2` o `cloudinary`; si falta, manda `platform_settings` |
| `R2_MAX_STORED_BYTES` | opcional: tope de bytes en R2; por defecto 9.000.000.000 (por debajo de los 10 GB gratis) |

Alta paso a paso en [Runbooks → Alta de Cloudflare R2](./runbooks.md#alta-de-cloudflare-r2).

### 3. Cola de subida en segundo plano

`src/media/uploadQueue.ts` guarda los trabajos en IndexedDB (el `File` en web, la
ruta nativa en la app), comprime, sube por partes con reintentos y espera
exponencial, persiste cada parte terminada y retoma tras reiniciar la app, al
volver la red o al volver la app a primer plano. Opción «solo con wifi»
(`@capacitor/network`). Al terminar crea el post, que se publica al momento (trigger
`publish_uploaded_post`), y
borra los temporales. Es «segundo plano» dentro de la app: si el sistema
suspende la app, la subida sigue al volver.

API (la usan `src/pages/Upload.tsx` con `file` y `src/pages/SuggestedUpload.tsx`
con las rutas de `GalleryScan`):

```ts
import { enqueueMomentUploads, isNativeMediaAvailable, pickMomentVideos } from '../media';

// App: vídeos con el selector nativo, para comprimirlos en el móvil.
const videos = isNativeMediaAvailable() ? await pickMomentVideos(10) : [];
// videos[i]: { path, durationSeconds, sizeBytes, capturedAt, location, ... }

await enqueueMomentUploads([
  ...videos.map((video) => ({
    nativePath: video.path,
    eventId,
    setlistItemId,            // opcional → su canción va a posts.song_id
    // songId,                // o directamente el id de la canción
    capturedAt: video.capturedAt,
  })),
  // Fotos (y vídeos en web) desde <input type="file">:
  ...files.map((file) => ({ file, eventId, capturedAt: momentDate })),
]);
// Devuelve los ids de los trabajos al momento; la pantalla puede cerrarse.
```

- Progreso: `useUploadQueue()` → `{ jobs, summary, wifiOnly, setWifiOnly,
  retry, retryAll, remove, clearFinished }`; `summary.state` es `working`,
  `waiting_wifi`, `waiting_network`, `error`, `done` o `idle`.
- `<UploadProgressPill />` (`src/components/UploadProgressPill.tsx`): píldora
  mínima («Subiendo 2 de 5 · 43 %», «Esperando wifi», «Reintentar»), montada
  arriba en el `AppShell`; montarla es lo que retoma las subidas pendientes al
  abrir la app.
- `nativePath` puede ser foto o vídeo (se deduce del archivo o de `kind`); los
  vídeos se comprimen en el móvil. La licencia de reutilización sale de la
  elección recordada (`allowReuse` para fijarla).
- `enqueueMomentUploads` exige sesión; solo se muestran y suben los trabajos del
  usuario con sesión. Con dos pestañas abiertas sube solo una (Web Locks).

### 4. Momentos nuevos sin recargar

`src/features/moments/livePosts.ts`:

- **Lo tuyo**: al crear el post, la cola llama a `notifyOwnPostPublished()`
  (dependencia `onPublished`). Eso invalida las cachés que lo incluyen
  (`["profile:data"…`, `posts:count:user:…`) y avisa a las pantallas abiertas
  (`useOwnPostPublished`): el concierto recarga sus vídeos y fotos, tu perfil su
  rejilla y Momentos su primera página (si estás arriba; si no, lo suma al aviso
  para no mover el vídeo que estás viendo).
- **Lo de los demás**: Supabase Realtime con los `INSERT` de `public.posts`
  (migración `20261126002000_posts_realtime.sql`). Realtime aplica el RLS
  `posts_read` a cada oyente, bloqueos incluidos, y el trigger
  `publish_uploaded_post` es `BEFORE INSERT`, así que la fila ya llega
  `published`. El concierto (filtrado por `event_id`) y Momentos muestran
  «N momentos nuevos» (`NewMomentsButton`); al tocarlo se cargan. No se insertan
  solos para no saltar el scroll ni cambiar el clip que suena.
- **Red de seguridad**: al volver la app a primer plano (`useAppResume`) se
  vuelve a leer todo, por si el móvil cerró el socket en segundo plano.

Se eligió Realtime frente a sondear: un solo socket por pantalla, sin consultas
periódicas ni batería, y la autorización es la misma RLS de las lecturas.

### 5. Desliza para actualizar

`src/shared/pullToRefresh/` (`usePullToRefresh` + `PullToRefreshIndicator`):
escucha `touch*` nativos sobre el scroller de la pantalla, solo desde
`scrollTop` 0 y con gesto vertical. Los sheets van en un portal (fuera del
scroller en el DOM), así que su deslizar para cerrar (`useSheetSwipe`) no lo
dispara. Solo se mueve el indicador, nunca el contenido: no rompe el snap de
Momentos ni el scroll único del concierto. Está en Inicio (fuerza todas sus
`useQuery` con `requestAppRefresh()`), Momentos, el concierto, tu perfil, el
perfil de otra persona, artistas y salas.

### Coste estimado

Precios públicos de R2: almacenamiento 0,015 $/GB-mes, operaciones de clase A
4,50 $/millón, clase B 0,36 $/millón, **salida gratis**; gratis cada mes 10 GB,
1 M de clase A y 10 M de clase B. Un clip de 45 s sale por ~15 MB (~6 MB uno de
20 s); cada subida son 1–6 operaciones de clase A.

| Volumen | Almacenado al cabo de 12 meses | Coste R2 al mes 12 |
| --- | --- | --- |
| 1.000 clips/mes | ~180 GB | ~2,5 $/mes |
| 10.000 clips/mes | ~1,8 TB | ~27 $/mes |

Las reproducciones no cuestan salida; con caché de Cloudflare en el dominio
público casi no generan operaciones. Los pósters (≈50 KB) siguen en Cloudinary y
apenas consumen créditos. Supabase: 2–3 invocaciones de función por vídeo.

### Pendiente

- Android se probó en emulador (compresión de 1080p/60 s a 720p/45 s y 15 MB,
  `moov` delante, sin GPS, vídeo girado, subida por rangos). Falta un móvil real,
  iOS en dispositivo (compila para simulador; no se ha ejecutado) y la subida
  real a R2 con credenciales.
- Subir el límite de 10 vídeos/mes cuando R2 esté activo (hoy es el mismo).

## Portadas de concierto en R2

`events.image_url` guarda la URL del cartel tal como la publica la fuente (unas
60 webs distintas). Pedirla desde la app fallaba a menudo: carteles de 0,5–12 MB,
URLs firmadas que caducan, `http://` bloqueado como contenido mixto en la
WebView, 404 y hosts que cortan a clientes que no son navegador. Por eso el
scraper copia cada cartel a R2 y la app pide esa copia.

**Ingesta** (`npm run posters:mirror`, paso diario de `scrape-weekly.yml` tras
«Enrich images»; `src/scripts/mirrorPosters.ts`, `src/pipeline/posterMirror.ts`,
`posterRender.ts`, `r2Storage.ts`):

- Conciertos publicados desde ayer en adelante con `image_url`. Cada URL distinta
  se descarga una vez aunque la compartan varias fechas: User-Agent de navegador,
  `Referer` del propio sitio, redirecciones, 20 s de timeout, máximo 25 MB; `http://`
  vale en servidor. Nunca direcciones locales o privadas.
- Se valida decodificando con `sharp` (el `Content-Type` no manda: hay CDNs que
  sirven `application/octet-stream`), mínimo 64 px de lado.
- Dos WebP: `thumb` ~320 px de ancho (máx. 480 de alto) con objetivo ≤ 25 KB para
  listas y mapa, y `card` ~800 px (máx. 1200 de alto) con objetivo ≤ 90 KB para
  fichas y la página del concierto. Sin ampliar nunca; baja la calidad (76 → 46)
  y, si aún no cabe, el tamaño (×0,8, ×0,64).
- Claves deterministas por URL de origen: `posters/v1/<32 hex del sha256 de la
  URL>/w320.webp` y `…/w800.webp`, con `Cache-Control: public, max-age=31536000,
  immutable`. `v1` permite regenerar todo con otros parámetros sin pisar lo
  cacheado.
- `poster_mirrors` (solo `service_role`) guarda una fila por URL: `ok` con las dos
  URLs y los bytes, o `failed` con `attempts` y `last_error`. Una URL `ok` no se
  vuelve a descargar nunca; una fallida se reintenta a los 1, 2, 4 y 8 días y se
  abandona tras 5 intentos (para reintentarla: borrar su fila). Un fallo de R2 no
  cuenta como intento.
- `events.poster_thumb_url` / `events.poster_url` no se escriben a mano: un
  trigger los deriva de `poster_mirrors` para el `image_url` actual. Si cambia
  `image_url` (la sala cambia el cartel o alguien lo edita en el panel), la copia
  vieja deja de mostrarse al instante y la nueva URL se descarga en la siguiente
  pasada; si esa URL ya estaba copiada para otra fecha, se reutiliza en el acto.
- **Tope de R2 compartido.** Antes de subir, el worker suma lo mismo que
  `media-r2-sign` (reservas de vídeo completadas y en curso) más
  `r2_poster_stored_bytes()` y no pasa de `R2_MAX_STORED_BYTES` (9 GB por
  defecto); al llegar, se para. `media-r2-sign` también suma los carteles (hay
  que redesplegarla para que lo haga). Medido en producción (10/11/2026): 1.275
  URLs, 1.215 copiadas, 76 MB en total (~63 KB por cartel, las dos versiones),
  frente a 580 MB de originales. Mediana: 15 KB la miniatura, 44 KB la grande.
  Las copias de URLs que ya no usa ningún concierto no se borran (se siguen
  contando).

Opciones: sin flags es un ensayo que solo lista qué descargaría y de qué hosts;
`--out <carpeta>` descarga y escribe las versiones en local sin tocar base de
datos ni R2; `--apply` sube y registra. `--limit` (URLs por pasada, 300; el
workflow usa 600), `--concurrency` (3), `--delay-ms` (300), `--days-back` (1). Con
`--apply` y sin los secretos `R2_*` avisa y termina sin error.

**Secretos del workflow** (repositorio → Settings → Secrets, a poner por el
humano; los mismos valores que las Edge Functions): `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL` y,
si aplica, `R2_JURISDICTION` y `R2_MAX_STORED_BYTES`. Si el dominio público
tiene reglas de caché, añadir `/posters/*` como `/v/*`.

**App** (`src/lib/eventCover.ts`, `src/components/ui/CoverImage.tsx`): listas y
mapa piden miniatura → grande → original; la ficha pide grande → original →
miniatura; al final, la foto propia del cabeza de cartel, la imagen propia de
la sala y el cartel generado (`GeneratedPoster`). Una foto del público nunca
hace de portada ni acompaña a la tarjeta, ni en las listas ni en el mapa (las
consultas de tarjeta ya no traen `media_assets`); «Conciertos pasados» solo
dice cuántos momentos hay (`get_event_moment_stats` ya no devuelve miniatura).
Cada `<img>` de portada lleva `loading="lazy"` (salvo el héroe, que va con
`fetchpriority="high"`), `decoding="async"`, el color de superficie de fondo
mientras carga y salta a la siguiente URL en `onError`. Si un original de una
web ajena se queda colgado 8 s en pantalla, pasa a la siguiente URL de otro
host; una copia de R2 nunca se abandona por el original, que pesa mucho más.
El héroe rotativo de Inicio monta solo la diapositiva actual, la anterior y la
siguiente. Nunca se pide una URL `http://`. El mapa no usa el original (pesa
demasiado para cientos de chinchetas).

**Pendiente: dominio propio para R2.** Medido el 30/11/2026: el 95 % de los
conciertos próximos tiene copia (1.247 de 1.312); los 41 que dependen del
original son casi todos URLs muertas (404, `poster_mirrors` las abandona) y 24
no tienen cartel. Las copias salen de `pub-….r2.dev`, que sirve solo HTTP/1.1,
sin caché de Cloudflare (cada petición va al bucket, ~200–450 ms) y con límite
de peticiones. Con HTTP/1.1 la WebView abre como mucho 6 conexiones por host,
así que una pantalla con 20–30 carteles (más las fotos del público, en el mismo
host) los carga en cola. Conectar un subdominio propio al bucket (Custom
Domains, ver `docs/runbooks.md`) da HTTP/2 y HTTP/3 y caché en el borde sin
coste en R2; hace falta un dominio, y después cambiar `R2_PUBLIC_BASE_URL` y
reescribir las URLs guardadas.

## Catálogo

Las imágenes de artista/sala deben guardar URL original, autor, licencia,
atribución y momento de captura. Wikimedia Commons y press kits con permiso son
válidos; buscadores y redes sociales no son fuentes de licencia. Sin prueba se usa
placeholder. Los ocho objetos heredados permanecen en cuarentena hasta demostrar
propietario, relación y derechos.

Las fotos de las landings (`site-public/landing/`) son CC0 y su origen está en
`src/landing/photos.ts`; ver [Web pública y landings](./landing.md#fotos-y-licencias).

## Subida sin escribir: momentos sugeridos

La mañana después de un concierto guardado o marcado «Voy», una notificación
local a las 11:00 propone «¿Subes lo de anoche?» y abre `/subir/sugerido?event=…`.
El plugin local `GalleryScan` (`src/media/native/gallery.ts`; Java en
`android/app/.../gallery/`, Swift en `ios/App/App/GalleryScanPlugin.swift`) lista
las fotos y vídeos de la ventana del concierto sin subir nada.
`src/features/moments/matchMoments.ts` los asigna al concierto (sala a ≤ 300 m
si hay GPS; si no, hora + conciertos guardados o con asistencia) y a la canción
(tiempos del setlist o reparto uniforme), con una confianza para cada cosa.

El permiso de galería solo se pide en esa pantalla, tras explicar para qué. El
de notificaciones se pide al pulsar «Voy» o Guardar. Al abrir la app, una
comprobación silenciosa cuenta los clips (si ya hay acceso a la galería) y
sustituye el aviso genérico por «Hemos encontrado N vídeos…», o lo cancela si no
hay nada. Si la app no se abre, el aviso genérico programado hace de respaldo.
La confirmación llama a `enqueueMomentUploads` (`src/media/uploadQueue.ts`).

## Detección del concierto al subir

En `/tabs/upload`, `src/lib/moments.ts` lee de cada archivo, en el móvil, la hora de
captura y, si la lleva, la ubicación: fotos con `exifr` (EXIF GPS); vídeos
buscando en los primeros y últimos 2 MB (nunca el archivo entero) el átomo
`©xyz` de QuickTime/Android o la clave `com.apple.quicktime.location.ISO6709`
(`src/lib/mediaLocation.ts`, cadena ISO 6709). `src/lib/concertDetection.ts`
elige el concierto: hora como siempre (`distanceToConcert`, ±3 h) más la
distancia mediana a la sala (≤ 300 m fuerte, ≤ 2 km débil, 2–25 km penaliza,
> 25 km otra ciudad: nunca se elige solo por la hora). Si la hora es la del
archivo (`lastModified`) pero el lugar es la sala y hay concierto a ±1 día, se
sugiere con menos confianza. Tras detectarlo se ofrece «¿Marcamos que fuiste?»
(un toque, nunca automático; `src/features/events/AttendanceSuggestion.tsx`).

Los conciertos que encajan son las primeras tarjetas del slider «¿En qué
concierto estás?» (cada una dice si fue «por la hora», «por la hora y el lugar»
o «por el lugar») y el mejor va elegido. Detrás van los «Voy»/«Fui» del usuario
a ±24 h (elegido solo si está a ±6 h) y los conciertos de su ciudad a ±12 h, que
nunca se eligen solos (`src/features/upload/concertSlides.ts`). La ciudad es la
que eligió en la app o la de su perfil: aquí no se pide la ubicación del móvil.
Ver [Subir momentos](./diseno.md#subir-momentos-una-pantalla-y-un-slider).

**Privacidad:** las coordenadas solo viven en memoria en esa pantalla
(`MomentItem.location`) para elegir el concierto. No se suben ni se guardan en
la base de datos, ni en el móvil, ni en registros. Solo se guarda el concierto.
En el navegador y en los selectores de fotos de iOS/Android el sistema puede
quitar la ubicación de los archivos; entonces se detecta solo por la hora.

## Clips importados

Los vídeos de Instagram, TikTok y YouTube no se descargan ni se re-alojan: se
guarda el enlace y los metadatos oEmbed y se reproduce el original. Ver
[Importar clips](./importar-clips.md).
