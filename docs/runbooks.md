# Runbooks

## Alta de Supabase

**Estado del piloto:** proyecto creado en París sobre Free, migraciones aplicadas,
24/24 tablas públicas con RLS y dos Edge Functions desplegadas (las de R2,
`media-r2-sign` y `media-r2-complete`, aún no). El token temporal
usado para el despliegue se revocó y su archivo temporal se eliminó.

1. Crear `live-space-pilot` en una región europea bajo la cuenta propietaria.
2. Guardar la contraseña en el gestor del propietario; no compartirla en chat.
3. Enlazar Supabase CLI y aplicar migraciones desde cero en un entorno vacío.
4. Activar confirmación de email y configurar localhost, dominio público y deep
   links permitidos.
5. Crear el administrador mediante flujo controlado, no importando `auth.users`.
6. Generar tipos TypeScript y ejecutar tests RLS por rol.
7. Guardar `anon` solo donde corresponda y `service_role` únicamente en secretos
   de funciones/workers.

**Verificación:** reset reproducible, cero tablas públicas sin RLS, pruebas verdes
y ausencia de claves privilegiadas en el bundle.

La contraseña generada durante el alta debe rotarse desde el panel y guardarse en
el gestor del propietario. No se considera cerrada la entrega de credenciales
hasta completar esta acción. Las URLs de redirección pública se añaden cuando el
dominio sea definitivo; no se debe usar un comodín de producción.

## Alta de Cloudinary

**Estado del piloto:** el plan Free solo permitió un entorno, por lo que se
reutilizó y renombró el entorno vacío existente como `Live Space Pilot`. Los tres
presets firmados están creados y el webhook `Upload` apunta a la función remota.

1. Usar un entorno dedicado al piloto y credenciales limitadas.
2. Reservar prefijo `live-space/pilot/` con carpetas `users`, `events`, `artists`,
   `venues`, `recovered` y `quarantine`.
3. Crear presets firmados `live_space_user_media`,
   `live_space_professional_media` y `live_space_catalog_media`.
4. Configurar webhook HTTPS y guardar secreto solo en Supabase.
5. Validar transformaciones 720p/thumbnail, MIME, tamaño, firma e idempotencia.
6. Alertar al 60 % y 70 %; pausar nuevas subidas al 80 % de créditos.

**Verificación:** una firma manipulada o caducada falla; un webhook duplicado no
crea otro activo; ningún preset permite subida anónima sin firma.

Cloudinary solo ofreció los roles `Master Admin` o `Media Library User` para la
clave dedicada. Se usó `Master Admin` porque la firma y administración del piloto
requieren acceso API; esta limitación se revisará si el proveedor incorpora un rol
de servicio más granular. La clave no debe reutilizarse fuera del piloto.

## Alta de Cloudflare R2

**Estado:** código listo y desactivado. Sin estos pasos los vídeos siguen en
Cloudinary. Todo lo que es secreto lo pone una persona (a poner por el humano).

1. Cloudflare → R2 → crear el bucket (p. ej. `live-space-media`) con *location
   hint* Europa Occidental. Si se elige jurisdicción UE, poner además
   `R2_JURISDICTION=eu`.
2. Bucket → Settings → *Custom Domains*: conectar un subdominio propio (p. ej.
   `media.<dominio>`). No usar `r2.dev` en producción (tiene límite de
   peticiones). Añadir una regla de caché «Cache Everything» con TTL largo para
   `/v/*`: las claves no se reutilizan. Añadir también una regla de seguridad
   (WAF → Custom rules) que bloquee `starts_with(http.request.uri.path, "/incoming/")`
   en ese dominio: ahí llegan las subidas antes de verificarse.
3. Bucket → Settings → CORS policy (para web y para subidas desde `File` en la app):

   ```json
   [
     {
       "AllowedOrigins": ["https://<dominio-web>", "http://localhost:5173", "https://localhost", "capacitor://localhost"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["content-type"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

4. Bucket → Settings → Object lifecycle rules: abortar subidas multipart
   incompletas tras 1 día y borrar los objetos con prefijo `incoming/` tras 2 días.
5. R2 → Manage API tokens → crear token «Object Read & Write» limitado a ese
   bucket. Copiar Access Key ID y Secret Access Key directamente a Supabase.
6. Secretos de las funciones (Supabase → Edge Functions → Secrets o
   `supabase secrets set`): `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
   `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL`
   (`https://media.<dominio>`, sin barra final) y, si aplica, `R2_JURISDICTION`.
7. Aplicar la migración `20261028020100_media_r2_storage.sql` (añade también la
   función `revive_r2_reservation`, solo para `service_role`) y desplegar
   `media-r2-sign` y `media-r2-complete` (`verify_jwt = true`).
8. Activar: como administrador, `update platform_settings set video_provider =
   'r2' where singleton;` (o el secreto `VIDEO_PROVIDER=r2`). Volver atrás es
   poner `cloudinary`; los vídeos ya subidos a R2 siguen funcionando.

**Verificación:** con un usuario de prueba, subir un clip pequeño (PUT único) y
uno de más de 10 MB (multipart) desde Android, iOS y web; comprobar en R2 la
clave `v/<aaaa>/<mm>/<uuid>.mp4`, que el MP4 empieza a reproducirse antes de
descargarse entero, que no lleva GPS (`exiftool`), y en Supabase el
`media_assets` (`storage_provider = 'r2'`, `pending_review`) y el post. Un PUT con
otro tamaño debe fallar con 403 y una reserva ajena debe dar 404.

## Backup semanal

El workflow `backup-weekly.yml` queda inactivo de facto mientras no existan los
secretos `SUPABASE_DB_URL` y `BACKUP_AGE_RECIPIENT`; nunca almacena la identidad
privada de age en GitHub. Al configurarlo se ejecuta los domingos y conserva solo
el dump cifrado y el manifiesto durante 14 días.

1. Exportar esquema y datos de aplicación, excluyendo secretos y binarios.
2. Cifrar el dump antes de sacarlo del runner.
3. Crear manifiesto SHA-256, conteos y versión de migración.
4. Guardar con retención definida y acceso mínimo.
5. Restaurar mensualmente en un entorno descartable y ejecutar reconciliación.

Un backup no está validado hasta haber demostrado una restauración. Fallo de
export, cifrado, subida o prueba genera alerta y no elimina la última copia buena.

## Borrado de archivos de cuentas eliminadas

`delete_my_account()` deja en `media_deletion_queue` la clave de cada foto y vídeo
de la cuenta; el paso «Delete media of deleted accounts» de `scrape-weekly.yml`
los borra cada día. R2 funciona con los secretos `R2_*` que ya tiene el
repositorio. Para Cloudinary hay que añadir (humano) `CLOUDINARY_CLOUD_NAME`,
`CLOUDINARY_API_KEY` y `CLOUDINARY_API_SECRET`; hasta entonces sus filas esperan.
Ensayo: `npm run media:drain-deletions` (solo cuenta lo pendiente). Filas atascadas:
`select provider, attempts, last_error from media_deletion_queue where deleted_at is null and attempts >= 8;`.
Una petición de borrado por email (desde `/borrar-cuenta`) se atiende, tras
comprobar que llega del email de la cuenta, ejecutando la función como esa
persona en el SQL editor, en una transacción:
`begin; select set_config('request.jwt.claims', json_build_object('sub', '<uuid>')::text, true); select public.delete_my_account(); commit;`.
Borrar el usuario directamente en Authentication falla mientras tenga momentos
(`media_assets` es `RESTRICT`) y no encola sus archivos.

## Links de conciertos que mandan los usuarios

El paso «Import concerts from user links» de `scrape-weekly.yml` importa cada día
los links de «¿No encuentras un concierto?» (docs/scraping.md, «Sugerencias de
usuarios»). Ensayo sin escribir: `npm run suggestions:import` (descarga y lee los
pendientes, imprime qué haría). Lo que necesita a una persona:

- Revisión con fila de staging: la cola de staging habitual (fuente «Sugerencias
  de usuarios…»). Aprobada, la publica el procesado del día siguiente y avisa.
- Revisión sin staging (sin JSON-LD, varios eventos…):
  `select url, note, error, created_at from event_link_suggestions where status = 'review' and staging_event_id is null order by created_at;`.
  Si se crea el concierto a mano, marcar la fila
  `status = 'imported', result_event_id = '<evento>', processed_at = now()` para
  que la persona reciba el aviso.
- Un sitio de venta nuevo que publica bien su JSON-LD: añadir su host a
  `TRUSTED_TICKET_HOSTS` (`src/pipeline/importEventSuggestions.ts`).

## Keepalive de crons

GitHub desactiva los workflows programados de un repositorio público tras 60 días
sin actividad (ocurrió el 21-sep-2026: el scrape no corrió hasta el 25-oct).
`keepalive.yml` llama a la API `enable` de cada workflow programado los días 1 y
15 de cada mes, sin commits ni acciones de terceros, y falla si alguno no queda
`active`. Al añadir un workflow con `schedule`, incluirlo en `WORKFLOWS`.
Comprobación manual: `gh api repos/jesusvaros/live_space/actions/workflows`.

## Web pública en Vercel

La web pública no contiene la app (ver [Web pública y landings](./landing.md)).
`npm run web:prerender` construye el sitio (`site:build`) y genera en `dist-site/` una página
estática por concierto futuro (`/concierto/<slug>-<uuid>/`), sala publicada
(`/sala/…`) y artista con conciertos (`/artista/…`), más
`/{madrid,barcelona}/conciertos/{,hoy/,esta-semana/}` y `/festival/<slug>/`. Cada página lleva title,
description, canonical, Open Graph y JSON-LD (`MusicEvent`, `MusicVenue`,
`MusicGroup`, `ItemList`). También genera `sitemap.xml`, `robots.txt`,
`404.html`, `vercel.json` (barra final, caché de `/assets/`, cabeceras) y
páginas de redirección: las URL antiguas con UUID (`/event/<uuid>/`,
`/venue/…`, `/artist/…`, `/tabs/…`) son páginas que mandan al instante a su
ficha (canonical + `meta refresh`), y el resto de rutas de la app antigua van a
`/movido/`, que manda a `/`. No son redirecciones de `vercel.json` porque
Vercel admite 2048 y ya hay más URL antiguas (ver
`src/seo/staticHosting.ts`). Solo usa la clave anon. Las fichas son HTML sin
JavaScript; solo la landing y las de festival cargan el bundle del sitio.
Capacitor sigue usando `dist/` y no cambia.

`publish-web.yml` publica tras cada scrape, a las 23:05 UTC y a mano
(`gh workflow run publish-web.yml`): construye `dist-site/` en GitHub Actions y
lo sube ya hecho con la CLI de Vercel (versión fijada en el workflow); Vercel no
compila nada. Si faltan secretos no publica y deja un aviso (`::warning::`) en
la ejecución. Alta, una sola vez, desde la raíz del repo:

1. `npx vercel@65.3.1 login`.
2. `npx vercel@65.3.1 link`: crear el proyecto `livespace`. Framework «Other»,
   sin comando de build, de instalación ni directorio de salida (se despliega
   la salida estática ya construida). Si el nombre está cogido, usar otro y
   fijar `PUBLIC_SITE_URL` (paso 5).
3. Leer `orgId` y `projectId` en `.vercel/project.json`. Esa carpeta no se sube
   (está en `.gitignore`).
4. Crear un token en <https://vercel.com/account/tokens> y guardar los secretos:
   `gh secret set VERCEL_TOKEN`, `gh secret set VERCEL_ORG_ID` y
   `gh secret set VERCEL_PROJECT_ID` (`VITE_SUPABASE_URL` y
   `VITE_SUPABASE_ANON_KEY` ya existen).
5. Opcional: `gh variable set PUBLIC_SITE_URL --body https://<dominio>` si la
   web no queda en `https://livespace-dusky.vercel.app` (el valor por defecto, en
   `src/shared/siteUrl.ts`) o con dominio propio. La misma URL va en
   `VITE_PUBLIC_SITE_URL` del `.env` del build de la app y en el secret
   `PUBLIC_SITE_URL` de las funciones de Supabase (merch, `/vuelta`).
   **Es la URL de los QR de concierto: fijarla antes de imprimir ninguno.** Un
   QR impreso con otro dominio deja de funcionar si ese dominio cambia.
6. `gh workflow run publish-web.yml` y comprobar la URL.
7. Supabase → Auth → URL Configuration: añadir el dominio.
8. Search Console: dar de alta el dominio y enviar `sitemap.xml`. Fijar el
   dominio definitivo antes, para no perder la indexación.
9. Opcionales: variables del repo `VITE_CONTACT_EMAIL` (botón «Pide tu QR») y,
   cuando la app esté publicada, `VITE_ANDROID_URL` y `VITE_IOS_URL`.

## Enlaces compartidos: abrir la app directamente (paso humano)

Un concierto compartido es `https://<sitio>/c/<id>?de=<usuario>`. Todo funciona
ya sin este paso (el enlace abre la web y «Abrir en la app» pasa el relevo),
pero para que Android abra **la app directamente** al tocar el enlace hay que
publicar la huella del certificado con el que Google firma la app. Es un dato
público, pero solo lo ve el propietario:

1. Play Console → Live Space → **Integridad de la app** → Firma de apps →
   «Certificado de la clave de firma de la app» → copiar la **huella SHA-256**
   (`AA:BB:…`, 32 pares). Es la de *firma de apps*, no la de subida. Para probar
   también builds locales de depuración se puede añadir la del keystore de
   debug, separada por una coma.
2. `gh variable set ANDROID_CERT_SHA256 --body "AA:BB:…"`
3. `gh workflow run publish-web.yml`. El build escribe
   `/.well-known/assetlinks.json` (el log dice `"appLinks":true`). Comprobar:
   `curl https://<sitio>/.well-known/assetlinks.json`.
4. En un móvil con la app de Play: `adb shell pm verify-app-links --re-verify
   com.livespace.app` y, pasado un minuto, `adb shell pm get-app-links
   com.livespace.app` debe decir `verified` junto al dominio. Android verifica
   al instalar: una app ya instalada puede tardar o necesitar reinstalarse.

El dominio del filtro de la app sale de la variable `PUBLIC_SITE_URL` al
compilar (`appLinksHost` en `android/app/build.gradle`; por defecto
`livespace-dusky.vercel.app`). **Si cambia el dominio**: cambiar la variable,
publicar la web y sacar una versión nueva de la app; los enlaces ya compartidos
con el dominio antiguo siguen abriendo su web mientras ese dominio exista.

Instalación desde el enlace: «Descargar en Google Play» lleva el concierto en
`referrer=` y la app lo lee en su primer arranque. Mientras la app esté en
**prueba interna**, quien recibe el enlace tiene que estar en la lista de
testers para poder instalarla; el enlace de alta de testers
(`play.google.com/apps/internaltest/…`) no conserva el `referrer`, así que el
amigo debe aceptar primero la invitación y después abrir el enlace compartido.
Con `VITE_ANDROID_URL` definida se usa esa ficha de Play (si es un enlace
`play.google.com/store/apps/details?id=…`).

iPhone: cuando exista la app, añadir `/c/*` a `apple-app-site-association`
(mismo archivo que el QR, abajo). La App Store no tiene «referrer» de
instalación: quien instale desde el enlace tendrá que volver a tocarlo.

## QR de concierto: abrir la app desde la cámara (paso humano)

El QR de cada concierto apunta a `https://<sitio>/upload?qr=<token>`. Hoy, al
escanearlo con la cámara del móvil se abre la web: `/upload` intenta abrir la app
con `com.livespace.app://upload?…` (en Android, automáticamente con una URL
`intent://`; en iPhone, con el botón «Abrir en Live Space») y, si no está
instalada, muestra «Descarga Live Space» y la lista de espera. La app ya
entiende tanto ese esquema como `https://<sitio>/upload` (`uploadDeepLinkPath`).

Para que el QR abra la app directamente, sin pasar por la web, hay que dar de
alta los enlaces verificados una vez fijado el dominio definitivo:

1. **Android App Links.** El filtro de `AndroidManifest.xml` ya incluye
   `/upload` (junto a `/c/`): basta con publicar la huella, como en
   [Enlaces compartidos](#enlaces-compartidos-abrir-la-app-directamente-paso-humano).
   Comprobar con `adb shell pm get-app-links com.livespace.app`.
2. **iOS Universal Links.** Publicar
   `site-public/.well-known/apple-app-site-association` (sin extensión, JSON,
   `Content-Type: application/json`, ya puesto en `vercel.json`) con
   `applinks.details[].appIDs = ["<TEAMID>.com.livespace.app"]` y
   `components: [{ "/": "/upload*" }, { "/": "/c/*" }]`. En Xcode → Signing & Capabilities →
   Associated Domains: `applinks:<dominio>`. Requiere la cuenta de Apple
   Developer.
3. Probar con un QR impreso en ambos sistemas, con la app instalada y sin ella.

## Acceso: Google, Apple y enlaces de email

La pantalla de acceso (`src/pages/Welcome.tsx`) muestra «Continuar con Apple» y
«Continuar con Google» solo si el proveedor está activado en Supabase (lo lee de
`/auth/v1/settings`). En la app, Supabase devuelve al usuario a
`com.livespace.app://auth/callback`, que Android (`AndroidManifest.xml`) e iOS
(`Info.plist`, `CFBundleURLTypes`) abren en la app; `src/app/AuthDeepLinks.tsx`
guarda la sesión. Lo mismo vale para confirmar el email y cambiar la contraseña.

Alta, una sola vez (son secretos: lo hace una persona):

1. Supabase → Auth → URL Configuration → Redirect URLs: añadir
   `com.livespace.app://auth/callback`.
2. Google Cloud Console → APIs y servicios → Credenciales → ID de cliente OAuth
   de tipo «Aplicación web», con URI de redirección
   `https://<proyecto>.supabase.co/auth/v1/callback`. Copiar ID y secreto en
   Supabase → Auth → Providers → Google y activarlo.
3. Apple Developer → Identifiers: activar «Sign in with Apple» en el App ID
   `com.livespace.app`; crear un Services ID con el dominio de Supabase y la
   misma URL de retorno; crear una clave «Sign in with Apple» (.p8). En Supabase
   → Providers → Apple: Services ID como client ID y el secreto generado con la
   clave. El secreto caduca a los 6 meses: anotar la fecha y renovarlo.
4. App Store exige ofrecer Apple si se ofrece Google: activar los dos a la vez.
5. Probar en el emulador o el móvil: entrar con cada proveedor, cerrar sesión,
   confirmar un alta por email y cambiar una contraseña desde el enlace.

### Login nativo en la app (hoja del sistema, sin navegador)

Estado (9-11-2026): proyecto de Google Cloud `live-space-514219` con pantalla de
consentimiento (externa, en prueba) y tres clientes OAuth: «Live Space Supabase»
(web), «Live Space Android debug» (SHA-1 de depuración) e «Live Space iOS». Sus
IDs están en `.env` local y el esquema de iOS en `Info.plist`. Falta el cliente
Android con la SHA-1 de Play App Signing al subir la app a Google Play.

En Android/iOS, «Continuar con Google» abre la hoja de cuentas del sistema y
«Continuar con Apple» (solo iOS) la hoja de Apple, con
`@capgo/capacitor-social-login` (kit compartido `@jesusvaros/app-kit`, https://github.com/jesusvaros/app-kit, usado en `src/auth/nativeAuth.ts`). El ID token
se pasa a Supabase con `signInWithIdToken`; el proveedor recibe SHA-256 del
nonce y Supabase el original. Si falta la configuración o la hoja falla (salvo
que el usuario cancele), se usa el flujo de navegador de arriba. Apple en
Android siempre va por navegador.

Además de los pasos anteriores:

1. Google Cloud, mismo proyecto que el cliente web:
   - Cliente OAuth **Android**: paquete `com.livespace.app` y SHA-1. Uno por
     cada certificado que firme builds: debug (`keytool -list -v -keystore
     ~/.android/debug.keystore -alias androiddebugkey -storepass android`),
     release y el de Play Console → Integridad de la app → «Certificado de la
     clave de firma de apps».
   - Cliente OAuth **iOS**: bundle `com.livespace.app`.
2. Supabase → Providers → Google → **Authorized Client IDs**: añadir los IDs de
   los clientes Android e iOS, junto al web.
3. Entorno de build de la app (`.env`): `VITE_GOOGLE_WEB_CLIENT_ID` (el cliente
   web, no el Android) y `VITE_GOOGLE_IOS_CLIENT_ID`.
4. iOS, `Info.plist` → `CFBundleURLTypes`: añadir como esquema el «iOS URL
   scheme» del cliente iOS (`com.googleusercontent.apps.<…>`). Sin él, la hoja
   de Google falla en iOS y se usa el navegador.
5. Apple en iOS usa el entitlement `App/App.entitlements` y el bundle
   `com.livespace.app`, que debe estar en Supabase → Apple → Client IDs. No
   necesita el secreto de 6 meses (ese es solo para el flujo web).
6. `npm run build && npx cap sync` y probar en un móvil real con cuenta de
   Google. Si falla en Android, `adb logcat | grep GoogleProvider` muestra el
   paquete y el SHA-1 que Google está comprobando.

## Fuente de scraping rota

1. Suspender autopublicación de la fuente, no las demás.
2. Conservar captura y error sanitizado; no reintentar agresivamente.
3. Comparar con el fixture y comprobar términos/robots.
4. Actualizar parser y fixture en PR con prueba de regresión.
5. Reprocesar staging, revisar diferencias y reactivar tras dos ejecuciones verdes.

## Incorporar una sala descubierta

1. Ejecutar `npm run scrape:auto-probe`; el sondeo prueba agenda, parser y dos
   lecturas deterministas sin activar la fuente.
2. Revisar la muestra guardada en `metadata.autoProbe`, la agenda pública,
   condiciones aplicables y `robots.txt`.
3. Activar solo las fuentes aprobadas con
   `APPROVED_SOURCE_NAMES="Sala A,Sala B" SOURCE_REVIEW_NOTE="..." npm run
   scrape:approve-probed`.
4. Ejecutar `npm run scrape:weekly` y comprobar conteos por fuente en staging.
5. Mantener en revisión los títulos que mezclen artista, festival, género o texto
   promocional; añadir un parser específico antes de automatizar su publicación.

El comando de aprobación falla antes de mutar datos si una fuente no tiene dos
lecturas coherentes o no está marcada como lista para revisión.

## Incidente de media o cuota

1. Pausar firmas nuevas; la lectura pública sigue disponible si es segura.
2. Registrar hora, alcance, proveedor y porcentaje de cuota.
3. Revocar credencial afectada si hay sospecha de filtración.
4. Verificar Cloudinary contra registros Supabase por `public_id` y checksum, y
   R2 por `storage_key` (objetos en `v/` sin `media_assets` son huérfanos).
5. Recuperar huérfanos o marcar faltantes; nunca borrar automáticamente durante
   investigación.
6. Documentar causa y acción preventiva antes de reanudar.

## Incidente de seguridad o moderación

1. Preservar evidencia mínima y restringir acceso.
2. Ocultar contenido de forma reversible cuando exista riesgo inmediato.
3. Revocar sesiones/secretos afectados y revisar auditoría.
4. Notificar al responsable humano; valorar obligaciones legales y a proveedores.
5. Corregir, probar RLS/permisos y restaurar servicio gradualmente.
6. Publicar postmortem interno sin PII.

## Rollback

El frontend vuelve al artefacto anterior. Las migraciones de datos no se revierten
ciegamente: se aplica una migración compensatoria revisada. Los cambios de RLS se
prueban antes y después. Borrado físico, fusiones y moderación irreversible exigen
aprobación humana y backup verificado.

## Correos de autenticación

Las plantillas con la imagen de Live Space están en `supabase/templates/`
(confirmación, nueva contraseña, enlace mágico, cambio de email e invitación).
En local las carga `supabase/config.toml`. En producción hay que pegarlas a mano
en Dashboard → Authentication → Emails, con estos asuntos:

| Plantilla | Asunto |
| --- | --- |
| Confirm signup → `confirmation.html` | Confirma tu cuenta de Live Space |
| Reset password → `recovery.html` | Tu nueva contraseña de Live Space |
| Magic link → `magic_link.html` | Tu enlace para entrar en Live Space |
| Change email → `email_change.html` | Confirma tu nuevo email en Live Space |
| Invite user → `invite.html` | Te esperan en Live Space |

El servicio de correo que Supabase trae de serie solo envía unos pocos correos
por hora y llega tarde. Antes de abrir el registro al público hay que
configurar un SMTP propio (p. ej. Resend con un dominio verificado) en
Authentication → SMTP Settings; las credenciales las pone una persona.

Si el enlace de confirmación se abre en otro dispositivo, la cuenta queda
confirmada igualmente: la app deja el formulario en «Entrar» con el email
puesto y, al entrar, vuelve a donde estaba la persona (por ejemplo, el concierto
del QR).

## Tiendas privadas (Play prueba interna y TestFlight)

`.github/workflows/release-mobile.yml` compila la app en cada merge a `main`
que toca la app y la sube a Google Play «Prueba interna» y a TestFlight. Cada
plataforma solo corre si tiene sus secretos; si faltan, lo dice en el resumen
del run y sale en verde. Los números de build salen del número de run (el
primero manual es 1). Todo lo de abajo son cuentas, pagos y secretos: lo hace
una persona.

### Android (una vez)

1. Crear la cuenta de Google Play Console (25 $, verificación de identidad).
2. `scripts/release/android-upload-key.sh`: crea la clave de subida en
   `~/.live-space/upload-keystore.jks` (copia de seguridad fuera del portátil),
   escribe `android/keystore.properties` (ignorado por git), enseña su SHA-1 y,
   si se acepta, guarda los secretos `ANDROID_*`, `GOOGLE_SERVICES_JSON_BASE64`
   y las variables `VITE_GOOGLE_*` en GitHub.
3. Play Console → Crear aplicación «Live Space» (`com.livespace.app`), gratis.
   Rellenar lo mínimo que pide para pruebas internas (política de privacidad:
   `https://<web>/privacidad`, acceso a la app, anuncios, clasificación,
   público objetivo, seguridad de los datos).
4. `npm run android:bundle` y subir a mano
   `android/app/build/outputs/bundle/release/app-release.aab` en Prueba
   interna → Crear versión (Play activa la firma de apps de Google). Añadir los
   testers por email (lista de correos) y abrir el enlace de inscripción en el
   móvil. Desinstalar antes el APK de depuración (otra firma).
5. Google Cloud → IAM → cuenta de servicio sin roles, con clave JSON; Play
   Console → Usuarios y permisos → invitar su email con «Publicar en pistas de
   prueba» para la app. `gh secret set PLAY_SERVICE_ACCOUNT_JSON < clave.json`
   y borrar el fichero.
6. Login con Google: añadir clientes OAuth Android con el SHA-1 de la clave de
   subida (paso 2) y el de Play Console → Integridad de la app → firma de apps
   (ver «Login nativo en la app»), y sus IDs en Supabase → Authorized Client IDs.
7. Mientras la app esté en borrador en Play, la subida solo acepta
   `status: draft`: `gh variable set PLAY_RELEASE_STATUS --body draft` y
   publicar el borrador desde la consola; cuando ya haya una versión, borrar la
   variable y las siguientes salen solas.

### iOS (una vez)

1. Apple Developer Program (99 $/año, 1–2 días de alta).
2. App Store Connect → Apps → Nueva app: iOS, bundle `com.livespace.app`
   (si no aparece, crear el identificador en developer.apple.com →
   Identifiers con «Sign in with Apple» activado).
3. App Store Connect → Usuarios y acceso → Integraciones → Claves de API del
   equipo: clave con rol **Admin** (deja a Xcode crear el certificado y el
   perfil en la nube). Guardar:
   `gh secret set ASC_KEY_ID`, `gh secret set ASC_ISSUER_ID`,
   `base64 < AuthKey_XXXX.p8 | gh secret set ASC_KEY_P8_BASE64`, y
   `gh variable set APPLE_TEAM_ID --body <Team ID>` (developer.apple.com →
   Membership). Borrar el .p8 local o guardarlo en el gestor.
4. TestFlight → Pruebas internas: crear un grupo con las cuentas del equipo e
   instalar la app TestFlight en el iPhone.
5. Lanzar el workflow a mano (`gh workflow run release-mobile.yml -f
   platform=ios`) y revisar el resumen del run.
