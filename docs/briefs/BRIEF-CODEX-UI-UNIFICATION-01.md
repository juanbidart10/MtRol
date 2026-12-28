# BRIEF CODEX — MTROL-UI-UNIFICATION-01

```
BRANCH: claude/project-thread-w2jebs → develop (borrador)
DEPENDE DE: PR #76 (hoja nueva), sin integrar. No integrar antes que #76.
BASE_SHA: c77082b1ab8a2a65fe6645f2fba6355b0715940d (cabeza de #76)
HEAD_SHA: el de la cabeza del PR #77
RIESGO: MEDIO (presentación; Comercio toca su ventana y su modelo de vista)
STATUS: automatizado y Foundry real (ver «Evidencia»)
```
Delta propio: `git diff c77082b..HEAD`. El PR contra develop muestra también #75 y #76 hasta que se integren.

## Qué cambia
- **Biblioteca** (`docs/ui/biblioteca-visual.md`): los materiales y piezas de la hoja pasan a servir a cualquier interfaz con `.mt-ui`. Las piezas que faltaban están en `styles/ui/biblioteca.css`. Las reglas generales de `.mtrol` excluyen `.mt-ui` con `:where()`, sin cambiar su especificidad.
- **HUD-TOOLTIP-02**: compacto por defecto, desglose mientras se mantiene Shift, en la capa superior del navegador. Adaptadores separados para habilidades y objetos.
- **HUD-CONFIG-02**: bancos con ocupación y nombre editable, diez ranuras, biblioteca con categorías, búsqueda, filtro y botón +, arrastre, vaciar banco. Reemplazar y vaciar piden confirmación dentro del panel.
- **ITEM-UI-02**: misma plantilla para todos los tipos, con orden por tipo y secciones plegables. Mismos nombres de campo; `_updateObject` y permisos sin cambios.
- **TRADE-UI-02**: retratos, fichas, cantidades con − y +, inspector, estados, frase de lo que falta. Supervisión, historial y revisión del GM toman el mismo aspecto sin cambiar sus acciones.

## Contratos
- Sin cambios en ledger, CAS, sockets, transacciones, esquema de datos, `system.json` ni reglas. En `scripts/trade/` sólo cambia `trade-app-view-model.js` (presentación).
- La ventana de Comercio usa sólo `this.api` y siempre la revisión vigente. Los toques seguidos en − y + se juntan 350 ms en un `setOffer`; mientras hay cantidades sin enviar, Confirmar queda deshabilitado. Volver a la cantidad original no envía nada.
- `planDrop` es sólo lectura. Fuera del configurador, soltar sobre una ranura ocupada se comporta como antes. Entre ranuras se intercambian.
- `describe()` del HUD suma `structured.summary`; el resto de la salida es idéntica (T6d la fija por hash).

## Recursos
- Nuevos archivos de arte: ninguno. Reutilizados: `assets/ui/hoja/**` y los íconos del Astrolabio.
- El marco de retrato viejo, el separador PNG y el fondo arcano dejan de usarse en Comercio y objetos; no se borran.
- Pendientes: ninguno que bloquee.

## Pruebas
- PASS AUTOMATIZADO: `npm test` 3530 / 3529 / 0 / 1 omitida (la de siempre). Base #76: 3507 / 3506 / 0 / 1.
- PASS AUTOMATIZADO en Chromium: `tools/visual/interfaces`, escenas en 1280×720, 1366×768, 1920×1080 y 2560×1440. Usa el código real sobre una imitación de Foundry.
- Pruebas existentes adaptadas al diseño nuevo, a revisar: `trade-polish-phase9` 9-01 a 9-04, 9-06 y 9-07 (arte, tipografía y clases viejas), `trade-ui-phase7` 7-06 (`max` del campo), `hud-01-r3` (clases del tooltip y archivo donde vive `focusin`), `personaje-premium-mvp` (raíz `:is(.mtrol-personaje,.mt-ui)`).

## Evidencia
| Estado | Qué |
| --- | --- |
| PASS AUTOMATIZADO | Tooltip compacto, ampliado, bloqueado y con enfriamiento; configurador, búsqueda, banco completo; HUD al 50 %; consumible, arma, armadura, equipamiento desplegado; Comercio pendiente, confirmado, invalidado, inspección, solicitud; supervisión, historial y revisión del GM |
| PASS AUTOMATIZADO | Agregar, reemplazar, vaciar, arrastrar, Shift, conservar campos plegados, juntar cantidades, cierre sin oyentes |
| PASS RUNTIME (3c6450c, un GM y dos jugadores) | Hoja: cinco pestañas idénticas píxel a píxel a #76, y equipar arrastrando. HUD, configurador, objetos (sólo cambian los campos tocados), comercio (inventarios finales exactos en las tres sesiones), ventanas del GM, temas claro y oscuro |
| PASS RUNTIME (d85d8f4) | Un tooltip tapaba «Reemplazar» y «Cancelar» del configurador, y el diálogo de diferencia de nivel tras Shift+clic. Corregido y repetido en Foundry a 1366 y 1920 |
| Corregido después, NOT RUN en Foundry | Con la pregunta abierta, el tooltip de las ranuras 8, 9 y 0 también tapaba esos botones. Ahora ninguno se muestra mientras hay una pregunta (escena 56 en Chromium) |
| FAIL en #76 solo (c77082b) | Equipar arrastrando no empieza. Corregido en esta rama (escena 57) |
| NOT RUN | Pausar, Reanudar, Cancelar, Reevaluar y Exportar del GM; comercio completo a 1920×1080; Comercios en revisión en tema claro |

## Defectos encontrados y corregidos en esta rama
- El reinicio `all: revert` de la hoja anula el efecto de `draggable="true"`: arrastrar seleccionaba texto. Corregido en `hoja-base.css`. Alcanza a las filas de inventario de #76, confirmado en Foundry: no integrar #76 sin esta regla.
- El configurador fallaba al abrirse si alguna acción del banco activo ya estaba asignada (la ficha no tiene botón +). Lo encontró el arnés, no las pruebas de Node.
- En 1280×720 el texto del tamaño del HUD pisaba el título. En pantallas bajas el desglose no entraba: ahora usa dos columnas.

## Diferencias respecto de las imágenes de referencia
- Marcos dobles con esquinas talladas y PT Serif, como la hoja nueva; las imágenes usan línea simple.
- El configurador suma el control de tamaño del HUD y Consumibles, que ya existían.
- Comercio conserva la barra de título de Foundry encima de los participantes. Los objetos conservan el nombre en el título de la ventana.
- Los rombos de la hoja reemplazan a las estrellas de cuatro puntas en los separadores.

## Riesgos residuales
- `:has()`, anidamiento CSS y Popover API: disponibles en el Chromium de Foundry 14; no se probó Firefox.
- Si #76 cambia `hoja-base.css` u `hoja-componentes.css`, hay que repetir el arnés.

## Reproducir
```
git fetch origin claude/project-thread-w2jebs && git checkout claude/project-thread-w2jebs
npm ci --prefix tools/visual/astrolabio && npm test
npm ci --prefix tools/visual/interfaces && node tools/visual/interfaces/run.mjs --out .vis-out
```

## Volver atrás
Revertir el merge del PR. No hay migraciones ni datos nuevos: los bancos, objetos y comercios guardados se leen igual con la versión anterior. Por partes: los commits de objetos y de Comercio se revierten solos; los del HUD (tooltip y configurador) van juntos, y la biblioteca se revierte última.
