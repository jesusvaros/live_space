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
