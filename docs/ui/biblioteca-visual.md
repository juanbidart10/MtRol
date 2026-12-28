# Biblioteca visual de MtRol

Una sola fuente de materiales y piezas para la hoja de personaje, el tooltip, el configurador del Astrolabio, el editor de objetos, Comercio y las ventanas del GM. Un cambio en un material, un marco o una pieza llega a todas.

## Dónde está cada cosa
| Archivo | Contenido |
| --- | --- |
| `styles/sheets/hoja-base.css` | Materiales (granito, panel, borgoña, oro), tintas, tipografía, marco de ventana y reinicio de etiquetas |
| `styles/sheets/hoja-componentes.css` | Piezas nacidas con la hoja: marcos, botones, campos, separadores |
| `styles/ui/biblioteca.css` | Piezas que la hoja no tenía: fichas, casilleros, cantidad, avisos, solapas, interruptor, tooltip |
| `scripts/ui/library/mt-icons.js` | Íconos compartidos y uno por categoría de acción |
| `scripts/ui/library/mt-tooltip.js` | Tooltip: abrir, ubicar, Shift, repintar, cerrar. No conoce habilidades ni objetos |
| `scripts/ui/library/mt-object-tooltip.js` | Adaptador de objetos |
| `scripts/ui/hud/action-hud-tooltip.js` | Adaptador de habilidades (lee `describe()` del HUD) |

## Cómo sumar una interfaz
1. Agregar la clase `mt-ui` a la ventana y `mt-escala` al contenedor interno.
2. Usar las piezas de la tabla. El CSS propio de la interfaz sólo ubica, y sus selectores cuelgan de `.mt-ui` (el reinicio de `.mt-escala` gana a una clase suelta).
3. Las reglas generales de `.mtrol` (títulos, botones, campos) no entran en `.mt-ui`: están excluidas con `:where(:not(.mt-ui *))`.

## Piezas
| Pieza | Clase | Variantes |
| --- | --- | --- |
| Panel y marco | `.mt-marco` | variantes de la hoja |
| Botón | `.mt-btn`, `.mt-principal` | `.mt-dorado`, `.mt-borgona`, `.mt-chico` |
| Botón de ícono | `.mt-btn.mt-icono`, `.mt-boton-llano` | `.mt-chico` |
| Campo y lista | `.mt-campo`, `.mt-area`, rótulo `.mt-rotulo` | `:disabled` |
| Interruptor y casilla | `.mt-interruptor` | |
| Búsqueda | `.mt-busqueda` | |
| Solapas | `.mt-solapas`, `.mt-solapa` | `aria-pressed="true"` |
| Ficha (objeto o acción) | `.mt-ficha` y `__icono`, `__texto`, `__nombre`, `__detalle`, `__acciones` | `.is-apagada`, `.is-invalid` |
| Ranura | `.mt-casillero`, tecla `.mt-tecla` | `.is-empty`, `.is-selected`, `.is-drop-target`, `.is-inert` |
| Tooltip | `.mt-tooltip.mt-ui` con `popover="manual"` | `data-view="compact"` / `"expanded"` |
| Separador | `.mt-divisor` | |
| Aviso | `.mt-aviso` | `.is-alerta` |
| Insignia | `.mt-insignia` | `.is-lista`, `.is-alerta` |
| Cantidad | `.mt-cantidad` | |
| Desplazamiento | `.mt-desplaza` | |

## Tooltip
`createMtTooltipPresenter({ describe, render })` guarda qué está abierto; `attach(elemento)` se llama en cada render; `bindMtTooltip(presenter, nodo, clave, ancla)` lo engancha con mouse y teclado. Un clic lo cierra, para no tapar lo que se abra. Al cerrar la ventana hay que llamar a `hide()`: retira sus oyentes. Mantener Shift muestra el desglose y no consume la tecla, así que Shift+clic del GM sigue abriendo el ajuste por diferencia de nivel. Se dibuja en la capa superior del navegador: no lo recorta ninguna ventana ni lo escala el HUD.

`describeObjectItem(item)` ya describe un Item cualquiera; el inventario de la hoja puede usarlo sin código nuevo. Todavía no está conectado ahí.

## Arnés visual
`npm ci --prefix tools/visual/interfaces && node tools/visual/interfaces/run.mjs --out <carpeta> [--only <texto>] [--size 1366x768,1920x1080]`

Monta el código real en Chromium sobre una imitación mínima de Foundry, captura cada estado y comprueba que nada quede cortado, más seis recorridos de comportamiento. No reemplaza la prueba en Foundry.

Vista previa para el teléfono (ficha e interfaces en una página): `node tools/visual/interfaces/preview/build.mjs <carpeta nueva>`.

## Rendimiento
- Los íconos de `assets/ui/hoja/{atributos,iconos,inventario,progresion,recursos}` se usan en `.webp`. El `.svg` es el original y no se dibuja en pantalla: su ruido y sus desenfoques se recalculan en cada redibujo. Al agregar o cambiar uno: `node tools/visual/interfaces/iconos.mjs`.
- La ventana de la hoja es una capa propia (`transform:translateZ(0)`) y cada pestaña se desplaza como capa (`will-change:scroll-position`). No usar `will-change:transform` en la ventana: desactiva el suavizado nítido del texto.
- Para comparar dos versiones en la misma máquina: `node tools/visual/interfaces/rendimiento.mjs [--root <otra copia>]`.
