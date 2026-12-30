# Diseño y componentes

## Sistema compartido

- `AppShell` controla safe areas, ancho y navegación responsive.
- `Page` y `Content` reemplazan los contenedores de Ionic.
- Modal, drawer/sheet, tabs, toast y spinner se construyen con Radix y HTML.
- Mapa, administración, detalle de evento y creación se cargan dinámicamente.
- Los tokens de color, espacio, tipografía y movimiento viven en CSS versionado.

Los componentes de dominio no conocen plataforma. Un adaptador de capacidades
decide cámara, archivos, QR, deep links y notificaciones. Se respetan foco,
teclado, reducción de movimiento, contraste y objetivos táctiles de 44 px.

## Criterios de revisión visual

Se prueban 360 px, tablet y escritorio; modo de red lenta; textos largos; ausencia
de imagen; listas vacías; scroll al volver y teclado móvil. Ningún componente
debe depender de selectores CSS internos de un proveedor.

## Acciones: solo las que hacen falta

Cada pantalla tiene una acción principal (la única rellena en naranja) y el
resto son secundarias o van a «Más opciones».

- Nada deshabilitado a la vista: si un botón no se puede pulsar ahora, no sale
  (o es una línea de texto que explica cuándo se podrá).
- Sin destino no hay botón: sin enlace de entradas no hay «Comprar»; «Comprar»
  solo para el enlace del vendedor de un concierto de pago, el resto es «Más info».
- Concierto, antes de empezar: `Guardar` · **Voy** · entradas. «Guardar»
  desaparece al marcar «Voy» (ya está en tu agenda). El mismo día, una línea
  dice cuándo se podrá subir.
- Concierto, ya empezado: `Voy` · **Sube lo que grabaste** · entradas (icono).
  Pasado: solo subir. Cancelado: sin barra.
- Compartir vive en la barra superior; no se repite en el contenido.
- Acciones poco frecuentes o destructivas (bloquear, ocultar del mapa,
  reclamar perfil) van en «Más opciones».
- Secciones vacías no llevan título: una línea discreta o nada. La excepción
  es la invitación a subir en tu propio perfil.
- Las etiquetas no se repiten: el tipo (artista, sala, festival) lo dice el
  icono (micro, chincheta, bandera); el texto queda para lo que cambia
  («Lo sigues», la ciudad).

## Señales de amigos dentro de las páginas

Una sola pieza (`FriendsProof`) para concierto, sala y artista: caras
redondas solapadas (máximo tres y «+n»), una línea y un chevrón. Sin caja ni
color propio: la distinguen las caras. Toda la fila es un botón de 44 px que
abre una hoja con la lista (`PeopleSheet`).

- **Texto** (`socialProof.ts`): uno «Va Ana», dos «Van Ana y Luis», más «Van
  Ana y 2 amigos más». Mismo patrón con «Fue / Fueron» (concierto pasado),
  «La sigue(n)» (sala), «Le sigue(n)» (artista) y «Le(s) gusta a» (momento).
  Siempre el nombre de pila.
- **Concierto**: justo debajo del cartel y su ficha, encima de «12 van»; con
  momentos, entre el cartel y el carrete. No va en la barra flotante de «Voy»:
  esa barra solo lleva acciones.
- **Sala y artista**: bajo los botones de seguir. La sala muestra además su
  número real de seguidores.
- **Momentos**: en el visor y en el carrete, una línea bajo el ♥ con dos caras
  pequeñas («Les gusta a Ana y 2 amigos más»). En las rejillas, una marca en
  la esquina inferior izquierda de la miniatura: una cara y un corazón
  (formas, no color). El orden de los momentos no cambia: el carrete sigue
  siendo el concierto en el orden en que pasó.
- **`/amigos`**: las filas de concierto son las de toda la app (bloque
  cuadrado de fecha, cartel, quién toca, hora · sala) con una segunda línea de
  caras y «Van…». Campos y botones de esta página, de esquinas rectas; las
  caras de personas, redondas.
- **Peticiones**: una por página (`get_event_page` ya trae a los amigos,
  `subject_social`, `get_amigos_page`); los ♥ de amigos se piden una vez por
  lista y solo si algún momento tiene un ♥ que no es tuyo.

## Subir momentos: una pantalla y un slider

Subir es **una sola pantalla** (`src/pages/Upload.tsx`, `/tabs/upload`) y su
título es la pregunta: «¿En qué concierto estás?» («estabas» si las fotos son
de otro día).

- **Sin pantalla vacía.** «Subir» en Momentos, en el perfil y en la lista de
  subidas abre la galería ahí mismo (`UploadLauncher`, montado una vez en
  `App.tsx`; `useStartUpload`). Si se cancela, sigues donde estabas; si eliges
  algo, se abre la pantalla ya con tus fotos. En la app, al llegar desde un
  concierto (`?event=`) la galería se abre sola; en el navegador hace falta el
  toque en «Elegir fotos y vídeos».
- **El slider** (`src/features/upload/ConcertSlider.tsx`). Una tarjeta en el
  centro con cartel, quién toca, sala y hora; las vecinas asoman. Un gesto
  mueve un concierto (`scroll-snap`, sin saltos: la fila y la línea de ayuda
  tienen altura fija). Deslizar hasta una tarjeta, o tocarla, la elige. Qué
  está elegido lo dice la forma: casilla vacía o marcada, más el borde naranja.
  Cada tarjeta dice por qué sale con un icono y dos palabras («Por la hora y
  el lugar», «En tus planes», «Ahora en tu ciudad»), todas en la misma tinta.
- **Qué conciertos y en qué orden** (`concertSlides.ts`): los que encajan con
  las fotos (hora y lugar, ver [media](./media.md#detección-del-concierto-al-subir)),
  tus «Voy»/«Fui» de esa noche, y los de tu ciudad a ±12 h. Solo los dos
  primeros se dan por buenos sin tocar; un concierto que solo está en tu ciudad
  espera un toque y, hasta entonces, no hay «Publicar» que valga: la línea de
  abajo dice «Elige el concierto para publicar».
- **Si no está.** El buscador bajo la fila la convierte en los resultados (sin
  abrir otra hoja); el QR de la sala está al lado; la última tarjeta es siempre
  «No encuentro mi concierto», que pide el link de las entradas
  (`SuggestConcertSheet`). El buscador encuentra por nombre **cualquier
  concierto que ya haya empezado, fuera cuando fuera** (`searchPastConcerts`,
  función `search_upload_concerts`): la fila solo mira alrededor de la hora de
  las fotos, y una captura de pantalla o un vídeo reenviado llevan la fecha de
  hoy. No hay regla que impida subir a un concierto antiguo.
- **«Publicar» sin concierto** no es un botón muerto: al tocarlo dice qué falta
  y lleva el foco al buscador.
- **Lo elegido no se pierde** (`src/features/upload/uploadDraft.ts`). Las fotos
  y vídeos sin publicar, el concierto y las canciones se guardan en el
  dispositivo (IndexedDB: los archivos en la web, la ruta nativa en la app) y
  vuelven al reabrir la pantalla, con «Aquí sigue lo que habías elegido ·
  Descartar». Sobrevive a salir de la pantalla, a iniciar sesión (redirección
  a Google/Apple, enlace del email) y a que Android reinicie la app. Se borra
  al publicar, al descartar o a la semana. Mientras haya algo guardado,
  «Subir» abre la pantalla y no la galería. Nunca se guarda dónde se hizo una
  foto.
- **Los textos legales se abren encima** (`LegalSheetLink`): «Condiciones»
  junto a «Publicar» y los enlaces del registro son una hoja, no otra página.
  En la app Android un enlace a `/legal/...`, incluso con `target="_blank"`,
  recargaba todo el WebView y al volver no quedaba nada elegido.
- **Desde un concierto** (`?event=`, QR) no hay slider: una franja con ese
  concierto y «Cambiar», que lo abre con ese concierto primero.
- Junto a «Publicar» se repite el concierto elegido: el slider puede haber
  quedado fuera de la vista.

## Visor de momentos

Un momento se abre siempre en el mismo visor (`src/features/moments/viewer/`):
**una tarjeta encima de la página desde la que se abrió**, que queda atenuada
alrededor. No es a pantalla completa y nunca se queda la imagen sola: quién lo
subió, «Seguir» y ♥ forman parte de la tarjeta, así que cualquier captura de
pantalla lleva el crédito. La página sigue montada debajo: al cerrar se vuelve
al sitio exacto (scroll incluido) sin recargar nada.

- **La tarjeta.** De arriba abajo: crédito (avatar, `@usuario` o nombre, fecha
  y «Seguir»), la foto o el vídeo enmarcados, ♥ con su número y compartir, el
  texto, y los enlaces al concierto, artistas y sala. Esquinas rectas. Encima,
  fuera de la tarjeta: cerrar, «2 / 14», sonido (vídeos) y «Más».
- **Nada oculta el crédito.** No hay modo «solo imagen»: tocar una foto no hace
  nada y tocar un vídeo lo pausa o lo reanuda. Al ampliar una foto se amplía
  dentro de su marco; el crédito sigue en su sitio.
- **Marca en la imagen.** En una esquina de la propia foto o vídeo (no del
  marco) va escrito «@usuario · Live Space», pequeño y en mono: es lo que
  queda si alguien recorta la captura. Abajo a la derecha en fotos, arriba en
  vídeos (abajo está la barra). Los clips importados de otras redes no la
  llevan. Mantener pulsado tampoco ofrece guardar la imagen.
- **Seguir.** Relleno con «+» si no sigues a quien lo subió; con contorno y
  marca de verificación («Siguiendo») si ya lo sigues, y al tocarlo se deja de
  seguir. No sale en tus propios momentos. Sin sesión abre la hoja de crear
  cuenta. A quién sigues se lee una vez por sesión (`viewerFollow.ts`), no por
  momento.
- **♥.** Siempre en la tarjeta, con su número venga de donde venga: cada fila
  de `v_post_cards` trae `like_count` y `liked_by_me` (si tu ♥ ya está en esa
  cuenta), y la página del concierto los lee juntos en su propia petición. El
  número que se enseña es siempre «el que llegó, menos el tuyo si ya estaba,
  más el tuyo si ahora lo tienes» (`likesShown`), así que el carrete y el visor
  dicen lo mismo aunque des ♥ en uno y abras el otro. Qué te gusta vive en un
  único almacén (`postCollections`), que también usa Momentos.
- **Quién lo abre.** Las rejillas de momentos de perfil, sala, artista y
  festival (`MomentsByConcert`, `MomentGrid`), «Lo último del público» de
  Momentos, «Sin hora exacta» del concierto y «Guardadas». Cada una llama a
  `openMomentViewer({ moments, index })` con **la lista que ya tiene en
  pantalla**, en su mismo orden; abrir un momento no pide nada a la red salvo
  la foto o el vídeo. `MomentViewerHost` (en `App.tsx`) lo pinta y lo quita si
  cambia la página de debajo.
- **Enlace compartido.** `/post/:id` (`PostDetail`) usa la misma tarjeta como
  página: el momento se ve en cuanto llega su fila; el cartel de artistas y el
  resto de momentos de ese concierto llegan después, en paralelo.
- **Gestos.** Deslizar a los lados pasa a la tarjeta siguiente, crédito
  incluido (scroll nativo con `scroll-snap`; solo están montadas la actual y
  sus vecinas, que así quedan precargadas, y las vecinas no reciben toques).
  Tirar de la imagen hacia abajo se lleva la tarjeta entera y cierra; también
  cierran el botón, Escape y el botón atrás de Android. En fotos, pellizco o
  doble toque para ampliar.
- **Movimiento.** Al abrir, la página se atenúa y la tarjeta sube; al cerrar,
  baja. Con «reducir movimiento» no hay animación.
- **Vídeo.** Empieza solo y con sonido si el navegador lo permite; si no, en
  silencio y con el botón de sonido resaltado. Lo que elija la persona se
  mantiene durante la sesión. Barra para avanzar, pausa y tiempo sobre el
  propio vídeo. Mientras carga se ve la miniatura, sin saltos.
- **Contexto.** El concierto, sus artistas y su sala, cada uno un enlace con su
  icono (calendario, micro, chincheta). No se enseña el enlace a la página que
  ya está debajo.
- **Botones, solo los necesarios.** Siempre: crédito, ♥ y compartir; «Seguir»
  salvo en lo tuyo. Sonido solo en vídeos; el contador solo si hay más de un
  momento. «Más» solo con sesión y si tiene algo detrás: eliminar y licencia
  en los tuyos, reportar o bloquear en los de otra persona.

Las fotos del concierto por álbumes siguen en `PhotoViewer` (guardar, ocultar,
eliminar), con un toque para ocultar controles y el mismo cierre con el
botón atrás.

## Momentos en la página del concierto: el carrete

En un concierto que ya empezó y tiene momentos, debajo del cartel va **el
carrete** (`src/features/moments/ConcertReel.tsx`, reglas en `reelItems.ts`):
una pantalla de alto con todos los momentos del concierto, **vídeos y fotos
juntos, en el orden en que pasaron** (el mismo orden que calcula
`concertTimeline.ts`; los que no tienen hora ni canción van al final).

- **Nada tapa la imagen.** Arriba solo quedan volver y compartir. La canción,
  quién lo grabó y los botones viven en un panel **debajo** de la imagen. Lo
  único que aparece encima es «Suena · 05 Título» un par de segundos cuando
  cambia la canción, y no recibe toques.
- **Gestos.** Deslizar a los lados cambia de momento (scroll nativo con
  `scroll-snap`, uno por gesto); deslizar en vertical sigue moviendo la página.
  Un toque pausa o reanuda un vídeo; en una foto abre el visor de momentos con
  todo el carrete detrás. Doble toque: ♥. La página se asienta sola en el
  carrete al parar cerca (`scroll-snap` de proximidad, nunca obligatorio).
- **Se mueve solo.** El vídeo empieza en silencio cuando el carrete ocupa la
  pantalla y se para al salir; al acabar pasa al siguiente. Una foto se queda
  5 s (un dedo apoyado la retiene; con «reducir movimiento» no avanza sola). La
  línea entre imagen y panel marca cuánto queda. Si un vídeo no carga se queda
  su miniatura con el botón de reproducir: nunca se salta en cadena.
- **Panel.** Tres filas: la canción (abre el setlist; `~` si es estimada por
  la hora) y «3 / 19»; el crédito ligero (avatar, @usuario, hora) con sonido
  —solo en vídeos—, ♥, abrir en el visor y reportar; y la **tira de
  fotogramas**: todos los momentos en miniatura, con el número de cada canción
  donde empieza, y a su derecha el único «+ Subir» de la página (lleva a
  `/tabs/upload?event=<id>`; mientras sube enseña el progreso).
- **«Todo · Vídeos · Fotos».** Solo si el concierto tiene de los dos, entre
  volver y compartir, y solo mientras el carrete está en pantalla. Cada opción
  con su forma (triángulo, marco), sin color propio. Al cambiar se queda en el
  mismo momento, o en el siguiente por hora. Tocar una canción del setlist
  vuelve a «Todo» si hace falta.
- **Debajo del carrete.** Los álbumes de fotos (`EventPhotos`: por persona,
  canción u hora) y el merch. El setlist está en su hoja, a un toque.
- **El crédito fijo es del visor**, no del carrete: aquí basta la fila ligera;
  quien quiera seguir a la persona o compartir abre el momento.

### Peso en el teléfono

Reglas que valen para el carrete y para las rejillas de momentos de artista,
sala y perfil (`MomentsByConcert`, `MomentGrid`, `PhotoGrid`):

- **Cada imagen, al tamaño al que se pinta.** `src/media/imageSize.ts` pide a
  Cloudinary el ancho justo (escalones fijos, para que una pantalla aproveche
  la caché de otra) y a Deezer su tamaño de 250 px para los avatares; nunca se
  usa la miniatura guardada de 640 px para una tesela de 120.
- **Solo lo que se ve.** `LazyImage` no pide una imagen hasta que su tesela
  está en pantalla (`loading="lazy"` solo no basta: baja todas las de una fila
  horizontal). Los álbumes del concierto no se montan hasta llegar a ellos.
- **Vídeo.** Nunca más de dos `<video>` montados (el que se ve y, cuando ese
  ya reproduce solo, el siguiente con `preload="metadata"`), y ninguno
  descarga nada mientras el carrete no está en pantalla. Un vídeo sin
  miniatura saca su primer fotograma solo cuando su tesela entra en pantalla.
- **Sin pedir de más.** El perfil de artista pide al servidor solo sus 24
  momentos más recientes; la página del concierto llega en una sola llamada
  (`get_event_page`), con sesión o sin ella.
