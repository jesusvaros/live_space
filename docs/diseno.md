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
  (`SuggestConcertSheet`).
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
- **♥.** Siempre en la tarjeta. Lleva número cuando la lista que abrió el visor
  ya lo trae (los momentos del concierto); las rejillas de perfil, sala y
  artista aún no lo traen y enseñan solo el corazón.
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
