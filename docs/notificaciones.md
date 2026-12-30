# Notificaciones

Recibir push en Android (FCM) con `@jesusvaros/app-kit/push` (v0.3.0) y
enviarlos cada hora desde GitHub Actions con la cuenta de servicio de FCM
(`src/scripts/sendNotifications.ts`, ver [Envío](#envío)).

## Cuándo se pide el permiso

Nunca al abrir la app. Solo justo después de algo que un aviso hace útil
(`src/features/notifications/offer.ts`):

| Acción | Disparador | Hoja |
| --- | --- | --- |
| «Voy» o guardar un concierto | `going` | «¿Te avisamos el día del concierto?» |
| Seguir artista, sala o festival | `follow` | «¿Te avisamos cuando anuncien conciertos?» |
| Seguir a una persona | `friend` | «¿Te avisamos de los planes de quien sigues?» |
| Reservar merch | `merch` | «¿Te avisamos para recoger tu pedido?» |

- Permiso ya concedido → se registra el token sin enseñar nada.
- Sin decidir → primero nuestra hoja («Sí, avísame» / «Ahora no»); solo «Sí»
  abre el diálogo del sistema (en Android 13+, `POST_NOTIFICATIONS`).
- «Ahora no» → no se vuelve a ofrecer en 14 días (`live_space.push.declined_at`).
- Denegado, interruptor general apagado, web o una hoja ya abierta → nada.
- Desde Ajustes → Notificaciones se puede pedir directamente («Permitir
  notificaciones») o, si está denegado, abrir los ajustes del sistema (plugin
  local `AppSettings`, Android).

El mismo permiso cubre las notificaciones locales (nuevos conciertos de lo que
sigues, «¿Subes lo de anoche?»), que ya no lo piden por su cuenta y respetan los
interruptores de Ajustes. En un dispositivo con token guardado las envía el
servidor y la app deja de programarlas (ver
[Push del servidor y avisos locales](#push-del-servidor-y-avisos-locales)).

## Token

`src/features/notifications/pushDevice.ts`:

- Al entrar (o abrir la app con sesión) con permiso → `register()` →
  `register_push_device(p_token, p_platform, p_app_version, p_locale, p_timezone)`.
- FCM renueva el token → se guarda el nuevo y se borra el anterior.
- Al cerrar sesión, antes de `signOut` → `unregister_push_device(p_token)`.
- iOS: no pide token (sin APNs todavía). Sí pide el permiso, para las locales.

Toque en una notificación → `data.route` si empieza por `/event/`,
`/concierto/`, `/tabs/`, `/pedidos/`, `/sala/`, `/artista/`, `/actividad` o
`/profile/`; si no, nada (una versión antigua de la app, que no conoce las dos
últimas, simplemente se abre). Con la
app abierta el sistema no enseña nada (`presentationOptions: []`) y la app pone
un toast.

## Datos (migración `20261110080100_push_notifications.sql`)

- `push_devices`: `profile_id`, `platform`, `token` (único), `app_version`,
  `locale`, `timezone`, `created_at`, `last_seen_at`, `disabled_at`. La persona
  lee y borra sus filas; escribe con las RPC. Máximo 10 por persona.
- `notification_preferences`: `enabled`, `concert_day`, `upload_reminder`,
  `merch_pickup`, `new_moments`, `followed_new_concert`, `suggestion_imported`
  (migración `20261112000100`), `friends_plans` y `social_activity`
  (migración `20261231140100`, ver [Avisos sociales](#avisos-sociales)), `quiet_start` /
  `quiet_end` (hora local, 23:00–09:00), `daily_limit` (3). Sin fila = valores
  por defecto.
- `notifications_sent`: `profile_id`, `type`, `dedupe_key` (único por persona),
  `sent_at`, `payload`. Solo `service_role`.

Todo cae en cascada desde `profiles`; `delete_my_account()` además lo borra
explícitamente (`20261110080200_delete_my_account_push.sql`).

## Envío

`src/scripts/sendNotifications.ts` (módulos puros en `src/notifications/`),
lanzado por `.github/workflows/send-notifications.yml` a las :07 de cada hora
con `--apply`. Sin Edge Functions ni dependencias nuevas: el token OAuth sale
de un JWT RS256 firmado con `node:crypto` (`fcm.ts`).

### Avisos

Todas las horas se leen en la zona horaria del dispositivo visto más
recientemente (`push_devices.timezone`, si no `Europe/Madrid`). Un concierto
pertenece a la noche en que empieza, restando 6 h (uno a las 00:30 es de la
noche anterior).

| Tipo | Cuándo | Ventana local | Título · cuerpo | Abre | Canal |
| --- | --- | --- | --- | --- | --- |
| `merch_pickup` | Día del concierto con un pedido `reserved`/`paid` sin recoger | 12:00–22:00, hasta que acaba | «Recoge tu pedido en el puesto: código K7Q2» · «Hoy, en Morat · La Riviera.» (punto de recogida si lo hay) | `/pedidos/<id>` | `merch` |
| `concert_day` | Día de un concierto con «Voy» (`going`) | 12:00–18:00, antes de empezar | «Hoy: Morat en La Riviera a las 21:30» · «Que lo disfrutes. Si grabas algo, luego lo subes en un momento.» Sin hora anunciada (`time_tbc`): «Hoy: Morat en La Riviera» · «La hora aún no está confirmada: mírala antes de salir.» | `/event/<id>` | `conciertos` |
| `upload_reminder` | Mañana siguiente a un concierto `going`/`attended` sin nada subido (ni post ni media suya) | 10:00–14:00 | «¿Grabaste algo de Morat? Súbelo» · «Tus fotos y vídeos de anoche en La Riviera, en un par de toques.» | `/tabs/upload?event=<id>` | `momentos` |
| `suggestion_imported` | Se publica un concierto del que pasaste el link en «¿No encuentras un concierto?» (`event_link_suggestions.status = 'imported'` en los últimos 7 días), aún por empezar | 10:00–21:00, antes de empezar | «Ya está: Frisbi en Fun Club el sábado 12 de diciembre» · «El concierto que nos pasaste ya está en Live Space. Toca para verlo.» | `/event/<id>` | `conciertos` |
| `suggestion_imported` (concierto ya pasado) | Lo mismo, cuando el concierto del link ya ha pasado (lo mandaste para subir lo que grabaste, o empezó antes de que te avisáramos) y aún no has subido nada a él. Misma clave que «Ya está»: nunca los dos | 10:00–21:00 | «Ya puedes subir tus momentos de Frisbi» · «El concierto del sábado 21 de noviembre en Fun Club que nos pasaste ya está en Live Space. Toca para subir tus fotos y vídeos.» | `/tabs/upload?event=<id>` | `conciertos` |
| `suggestion_imported` (sala o artista) | El admin crea la sala o el artista de un link que pasaste (su web, Spotify, Instagram…; `event_link_suggestions` `kind` `venue`/`artist`/`profile`, `status = 'imported'` en los últimos 7 días) | 10:00–21:00 | «Ya está: El Bar Mutante en Live Space» · «La sala que nos pasaste ya está en Live Space. Síguela para enterarte de sus conciertos.» (o «El artista… Síguelo…») | `/tabs/venue/<id>` o `/tabs/artist/<id>` | `conciertos` |
| `followed_new_concert` | Un artista, sala o festival que sigues anuncia concierto | 10:00–21:00 | Uno: «Morat anuncia concierto en Madrid el sábado 12 de diciembre» · «En La Riviera. Toca para verlo.» Varios: «3 conciertos nuevos de lo que sigues» · «Morat, Rels B.» | `/event/<id>` o `/tabs/events` | `conciertos` |

### Avisos sociales

Lo que hace la gente a tu alrededor (`src/notifications/social.ts`, datos en
`loadSocial.ts`). Salen del mismo envío horario y obedecen las mismas reglas
(`daily_limit`, horas de silencio, uno por persona y pasada). Todos en ventana
10:00–21:00 salvo el resumen del finde.

| Tipo | Cuándo | Título · cuerpo | Abre | Interruptor |
| --- | --- | --- | --- | --- |
| `new_moments` | Desde la mañana siguiente a un concierto al que fuiste («Voy»/«Fui» o subiste algo) y hasta 3 noches después, si otra gente ha subido momentos. Una vez por concierto | «Ya hay 12 momentos de Morat» · «Ana y Luis han subido los suyos. Míralos.» (sin gente que sigues: «Mira lo que grabó el público en La Riviera.») | `/event/<id>` | Momentos nuevos |
| `weekend_plans` | Jueves, 17:00–21:00: gente que sigues con «Voy» en conciertos de viernes a domingo | «Este finde: Ana y Luis van a conciertos» · «Morat (sáb), Rels B (dom). Mira si te apuntas.» Un solo concierto: «Este finde: Ana va a Morat» · «El sábado en La Riviera. ¿Te apuntas?» | `/actividad` o `/event/<id>` | Planes de quien sigues |
| `friend_going` | Alguien que sigues marca «Voy» en un concierto por venir (últimas 48 h) | «Ana va a Morat el sábado 14 de noviembre» · «En La Riviera. ¿Te apuntas?» Si tú también vas: «Ana también va a Morat…» · «Vais a coincidir en La Riviera.» Varios conciertos: «Ana y 2 más tienen planes nuevos» · «Morat, Rels B. Mira a qué conciertos van.» | `/event/<id>` o `/actividad` | Planes de quien sigues |
| `moment_liked` | ♥ en un momento tuyo (últimas 24 h) | «A Ana y 2 más les ha gustado tu momento de Morat» · «Toca para verlo.» Varios momentos: «A Ana le han gustado 2 momentos tuyos» | `/tabs/post/<id>` o `/actividad` | Seguidores y ♥ |
| `new_follower` | Alguien empieza a seguirte (últimas 48 h) | «Ana García ha empezado a seguirte» · «Verá a qué conciertos vas. Toca para ver su perfil.» Varios: «Ana y 2 más han empezado a seguirte» | `/profile/<id>` o `/actividad` | Seguidores y ♥ |

Para no dar la lata:

- **Todo lo de un tipo va en un solo aviso.** Lo que ha pasado desde el último
  se agrupa («Ana y 2 más…»), nunca un push por ♥ o por persona.
- **Pausa por tipo**: tras un `friend_going` o un `new_follower` no sale otro
  en 6 h; tras un `moment_liked`, en 12 h. Lo que pase mientras se acumula.
- **Nada se cuenta dos veces.** Cada aviso guarda en `payload.keys` lo que ha
  contado (`<persona>:<concierto>`, `<momento>:<persona>`, `<persona>`) y los
  siguientes lo saltan durante 14 días. El resumen del jueves también cuenta:
  lo que dijo no vuelve como `friend_going`.
- **Seguir a alguien no inunda**: solo cuentan los «Voy» marcados después de
  seguirle, y nada anterior a tu primer dispositivo.
- Prioridad entre tipos: `merch_pickup` > `concert_day` > `upload_reminder` >
  `new_moments` > `suggestion_imported` > `weekend_plans` > `friend_going` >
  `followed_new_concert` > `moment_liked` > `new_follower`.

Privacidad. El envío lee con la cuenta de servicio (sin RLS), así que las
reglas se aplican en `loadSocial.ts`, las mismas que `friends_going()` y
«Actividad»: un bloqueo en cualquier sentido oculta a la otra persona del
todo; un perfil privado nunca se nombra; los «Voy» solo de gente que sigues
con «Tus planes» distinto de «nadie» y solo de conciertos publicados por
venir; ♥ y momentos solo sobre momentos publicados subidos en la app. Como
estos avisos nombran a personas, el registro de la ejecución (los logs de
Actions son públicos) no escribe su texto: solo que existen.

Si esa lectura falla, el envío sigue con el resto de avisos y lo deja dicho
en el log («Social notices skipped»).

Conciertos que nos pasas: uno por concierto (si llegan varios, uno por pasada).
Solo `imported`, no `duplicate` (el concierto ya estaba). Un concierto avisado
así no vuelve a salir como «nuevo de lo que sigues» (su id cuenta como
anunciado, igual que los de `followed_new_concert`). El estado lo pone el
importador del scraping diario (docs/scraping.md, «Sugerencias de usuarios»);
el aviso sale en la primera pasada horaria dentro de la ventana.

Conciertos nuevos de lo que sigues: publicados y futuros, anunciados
(`coalesce(published_at, created_at)`) en las últimas 48 h **y** después del
follow **y** después del primer dispositivo activo de la persona (instalar la
app o seguir a alguien nunca inunda el móvil), que no tenga ya con «Voy» y que
no se le haya anunciado (los `event_ids` de sus `followed_new_concert` de los
últimos 14 días). Salas y festivales cuentan siempre; los de un artista solo en
sus ciudades: `profiles.primary_city` o, si no hay, las 3 ciudades donde más
conciertos ha marcado; sin ninguna, en cualquier sitio.

### Reglas por persona (`policy.ts`)

En orden: sin dispositivo activo → nada · interruptor general · interruptor del
tipo · `dedupe_key` ya en `notifications_sent` · fuera de la ventana del tipo ·
horas de silencio (`quiet_start`–`quiet_end`, rangos que cruzan la medianoche;
iguales = sin silencio) · el concierto ya empezó/acabó · `daily_limit` (envíos
de las últimas 24 h, sin contar los fallidos) · **uno por persona y pasada**: si
tocan dos (merch y concierto el mismo día), el segundo sale en la hora
siguiente. Prioridad: `merch_pickup` > `concert_day` > `upload_reminder` >
`suggestion_imported` > `followed_new_concert` (con los sociales intercalados, ver
[Avisos sociales](#avisos-sociales)). Sin fila de preferencias = valores por defecto.

Claves: `concert_day:<event>`, `upload_reminder:<event>`,
`merch_pickup:<order>`, `suggestion_imported:<event>`,
`suggestion_imported:venue:<sala>` o `suggestion_imported:artist:<artista>`,
`followed_new_concert:<event>` o `followed_new_concert:batch:<hash de los ids>`,
`new_moments:<event>`, `weekend_plans:<viernes>`, y `friend_going:<hash>`,
`moment_liked:<hash>`, `new_follower:<hash>` (hash de lo que cuentan).

### Envío y fallos

1. `insert into notifications_sent … on conflict (profile_id, dedupe_key) do nothing returning id`
   **antes** de enviar (payload con `status: 'pending'`); sin fila → otra pasada
   ya lo tiene.
2. FCM HTTP v1 a cada token activo (4 a la vez): `notification`, `data.route`
   (+ `data.type`), `android.priority` (`HIGH` para merch y día del concierto),
   `android.ttl`, `android.notification.channel_id`, `icon: ic_stat_live_space`,
   `tag` = la clave (un reintento sustituye, no apila).
3. Por token: `UNREGISTERED`/404, `SENDER_ID_MISMATCH` o `INVALID_ARGUMENT`
   sobre el token → `push_devices.disabled_at = now()` (registrarlo otra vez lo
   reactiva). 429/5xx/red → hasta 3 reintentos con backoff (respeta
   `Retry-After`). 401 → renueva el token OAuth una vez. Otro `INVALID_ARGUMENT`
   (fallo nuestro en el mensaje) no toca el dispositivo.
4. La fila:
   - algún dispositivo lo recibió → `status: 'sent'`;
   - nada entregado pero algún fallo transitorio → **se borra**, y la pasada de
     la hora siguiente lo reintenta mientras siga dentro de la ventana;
   - todos fallaron de forma definitiva → se queda con `status: 'failed'` (no se
     reintenta nunca y no cuenta para `daily_limit`).

### Push del servidor y avisos locales

Regla única, por dispositivo: **si este dispositivo tiene su token guardado en
`push_devices`, el servidor manda «¿Subes lo de anoche?» y «Nuevo concierto de…»
y la app deja de programar sus equivalentes locales**
(`src/shared/notifications/serverPush.ts`; la marca se pone al guardar el token
y se quita al fallar o al cerrar sesión). Sin token (iOS hasta tener APNs, la
web, un registro fallido) siguen las locales. Así nada llega dos veces al mismo
móvil, el servidor sabe si ya subiste algo desde cualquier dispositivo y las
preferencias y el `daily_limit` se aplican en un solo sitio. Se pierde en
Android el recuento de la galería («Hemos encontrado 14 vídeos…»), que solo
puede hacer el móvil; el aviso del servidor abre la subida del concierto.
`concert_day` y `merch_pickup` no tienen equivalente local.

### Ejecutar

```sh
npm run notifications:send                         # dry run: por tipo, recuento + 5 ejemplos
npm run notifications:send -- --only=concert_day   # un tipo
npm run notifications:send -- --profile=<uuid>     # una persona
npm run notifications:send -- --apply --limit=50   # enviar (FIREBASE_SERVICE_ACCOUNT)
```

El dry run solo lee. Los ejemplos llevan el perfil recortado (`abcd…`) y, en
los avisos sociales, ningún texto (nombran a personas).

### Probarlo en tu cuenta

GitHub → Actions → «Send push notifications» → «Run workflow»:

- `profile`: tu uuid de perfil (Supabase → `profiles`).
- `only`: el tipo que quieras o `all`.
- `dry_run`: déjalo marcado para ver qué saldría; desmárcalo para enviarlo.

Solo sale si hay algo que toque de verdad (p. ej. marca «Voy» en un concierto
de hoy y lánzalo entre las 12:00 y las 18:00 para `concert_day`). Cada aviso se
envía una vez por clave: para repetirlo, borra su fila de `notifications_sent`.

## Probar en el móvil

1. Ajustes → Acerca de → tocar «Versión» 7 veces (o en un build de desarrollo
   ya está) → «Ver token de notificaciones» → «Copiar».
2. Firebase console → Messaging → «New campaign» → Notifications → «Send test
   message» → pegar el token. Para probar el toque, en «Additional options»
   añadir el dato personalizado `route` = `/tabs/events`.
3. Con la app en segundo plano llega al sistema (icono y color de Live Space);
   con la app abierta, como toast.
