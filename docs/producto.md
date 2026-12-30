# Producto y catálogo de pantallas

## Recorridos principales

La app (Android e iOS) tiene Inicio, Explorar, Crear, Momentos y Perfil. No hay
versión web de la app: la web pública solo capta instalaciones
([Web pública y landings](./landing.md)). La ruta nunca decide si una capacidad es «profesional»; lo decide RLS y
la membresía activa.

| Área | Pantallas existentes | Objetivo de reconstrucción |
| --- | --- | --- |
| Acceso | bienvenida, login, alta, recuperación | confirmación de email, estados y errores accesibles |
| Descubrir | agenda, secciones, búsqueda, mapa | lista/mapa sincronizados, filtros compartibles |
| Catálogo | evento, artista, sala | procedencia, lineup, entradas, setlist y media |
| Momentos | feed, detalle, subida, QR | fotos/vídeos pendientes, progreso y reanudación |
| Perfil | propio, público, selector de workspace | privacidad, follows, guardados, asistencia |
| Profesional | crear evento, administrar artista/sala | edición completa en móvil y escritorio |
| Confianza | reportes, bloqueos y administración | cola, evidencia mínima, acciones auditadas |

**Subir un momento** no tiene pantalla de paso: «Subir» abre la galería y, con
las fotos elegidas, una única pantalla pregunta «¿En qué concierto estás?» con
un slider de conciertos (el que encaja con las fotos, tus planes de esa noche,
los de tu ciudad) y «Publicar». Desde la página de un concierto ese concierto
ya viene puesto. Ver [Subir momentos](./diseno.md#subir-momentos-una-pantalla-y-un-slider).

## Compartir un concierto

«Compartir» (barra superior del concierto, y el botón de compartir de cada
momento) abre la hoja del sistema (WhatsApp, Telegram…) con un enlace público
corto: `https://<web>/c/<id del concierto>?de=<tu @usuario>`. El enlace lleva
solo el concierto y tu nombre de usuario público; nunca un email, un id de
cuenta ni el token del QR. Sin cuenta se comparte igual, sin `de`.

Quien lo abre:

- **Con la app**: entra directo en el concierto (o en el momento compartido).
- **Sin la app, en Android**: ve la página del concierto con su cartel, fecha y
  sala, y «Abrir en la app» / «Descargar en Google Play». Al instalar desde ahí
  y abrir la app por primera vez, cae en ese concierto, no en la bienvenida.
- **En iPhone**: la misma página con «Muy pronto en iPhone» y la lista de espera.

Al llegar por el enlace de alguien sale una hoja sobre el concierto: «**X te ha
compartido este concierto**», con su foto, **Seguir** y **Ahora no**. Sale una
sola vez por persona, nunca con tu propio enlace, ni si ya le sigues o le has
bloqueado, ni si su perfil es privado. Ver el concierto no pide cuenta: sin
sesión, «Seguir» abre la hoja de cuenta y el seguimiento se completa solo al
entrar (aunque la vuelta de Google o del email reinicie la app; caduca a las
24 h). Quien te sigue ve tus «Voy»: es lo que dice la hoja antes de seguir.

## Orden de las listas

Todo lo que está por venir va por fecha, lo más cercano primero, y con el mismo
aspecto en toda la app (`src/features/events/components/UpcomingRows.tsx`): día
en un bloque cuadrado («HOY», «VIE 5»), cartel, quién toca y la hora. Un
concierto que ya ha empezado y sigue en marcha dice «Ahora» en lugar de la hora. Si
la sala aún no ha anunciado la hora dice «Hora por confirmar» (nunca una hora
inventada, ni «Ahora»).

- **Inicio › Próximos conciertos**: los de la ciudad elegida, por semanas
  («Esta semana», «La semana que viene», «8–14 dic»), con tira de semanas.
- **Sala**: «Próximos conciertos» con las mismas filas y semanas (las seis
  primeras fechas y «Ver más conciertos», que trae el resto por páginas),
  después «Conciertos pasados» (el más reciente primero) y «Momentos».
- **Artista**: próximos conciertos por fecha, después los pasados.
- **Inicio › Lo que sigues**: artistas, salas y festivales seguidos según quién
  toca antes, con el día de su próximo concierto bajo el nombre; quien no tiene
  nada anunciado va al final (`src/features/events/followedOrder.ts`, sin
  peticiones propias: usa los conciertos que Inicio ya ha cargado).
- **Festival**: cartel por noche, escenario y hora.

## Actividad

La campana de la barra superior (solo con sesión) abre `/actividad`: lo que ha
pasado a tu alrededor en los últimos 30 días, lo más reciente primero. Es el
motivo para abrir la app entre concierto y concierto. Código en
`src/features/activity/` y `src/pages/Activity.tsx`; datos de `get_activity()`
(migración `20261231101100_activity_inbox.sql`).

| Fila | Texto | Abre |
| --- | --- | --- |
| Te siguen | «**Luis** ha empezado a seguirte» + «Seguir también» si aún no le sigues | su perfil |
| ♥ en un momento tuyo (una fila por momento) | «**A Luis y 2 más** les ha gustado tu momento de Rels B» | el momento |
| «Voy» de gente que sigues (una fila por concierto) | «**Ana y Luis** van a Morat»; «también van» si tú vas | el concierto |
| Momentos de alguien que sigues (por persona y concierto) | «**Ana** ha subido 3 momentos de Rels B» | el momento o el concierto |
| Momentos del público en un concierto al que fuiste | «12 momentos nuevos de Rels B» | el concierto |

- **Qué es nuevo.** La campana lleva un marcador cuadrado con el número («3»,
  «9+») y la página separa «Nuevo» de «Antes». Tener la lista a la vista algo
  más de un segundo la marca como leída (`mark_activity_seen()`, tabla
  `activity_state`: una fila por persona con la última visita).
- **Qué tipo de novedad es** lo dice el glifo cuadrado sobre la cara (persona,
  ♥, calendario, cámara), no un color.
- **No se escribe nada cuando pasan las cosas**: la lista se lee de `follows`,
  `post_likes`, `event_attendance` y `posts`. No hay forma nueva de mandarle
  nada a nadie, así que no hay nada que moderar ni que limitar.
- **Privacidad**, igual que en el resto de la app: quien te ha bloqueado o a
  quien has bloqueado no sale; un perfil privado tampoco; los «Voy» solo de
  gente que sigues que comparte sus planes («Tus planes» ≠ «nadie») y solo de
  conciertos publicados por venir; los momentos solo publicados.
- **Peso.** La campana pregunta cuando la pantalla ya está quieta y la
  respuesta se guarda 3 minutos: abrir la página después no pide nada.
- Sin la migración aplicada la campana sale sin marcador y la página vacía.

## Ajustes

El engranaje de Perfil abre `/ajustes`: grupos de filas con icono, título, valor
actual y flecha, y cada fila abre `/ajustes/<sección>` con su barra de volver
(una sección desconocida vuelve a la lista; el botón atrás de Android va de la
sección a la lista y de la lista al perfil). Código en `src/features/settings/`.

| Grupo | Secciones |
| --- | --- |
| 1 | **Perfil** (nombre, usuario, ciudad, bio, enlaces y, en cuentas de sala, los datos de la sala); **Gestión** (actuar como tú o como un artista/sala que gestionas y panel de gestión; solo si gestionas alguno) |
| 2 | **Privacidad**: reutilización por defecto de los momentos, Usuarios bloqueados, Ocultos del mapa y estado del permiso de ubicación |
| 3 | **Cuenta**: email, método de acceso, cerrar sesión y Eliminar cuenta |
| 4 | **Legal** (privacidad, condiciones, licencia, borrar cuenta: `/legal/<doc>`, en la app y sin sesión) y **Acerca de** (versión) |

No hay sección de notificaciones: solo hay avisos locales que se activan al
seguir o guardar y se gestionan en los ajustes del sistema.

## Paridad

Android e iOS comparten todos los recorridos y usan cámara, galería, QR, push,
deep links y segundo plano. Las diferencias de plataforma no eliminan ningún
recorrido social o profesional.

## Estados obligatorios

Cada pantalla de datos debe representar carga, vacío, error recuperable,
sin conexión y permiso insuficiente. Cada acción destructiva confirma alcance y
ofrece recuperación cuando sea posible. El contenido en revisión no se presenta
como publicado.
