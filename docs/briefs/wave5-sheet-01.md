# Brief — wave5/SHEET-01 · Hoja de personaje con el diseño aprobado

RIESGO: MEDIO (presentación; sin escrituras nuevas) · RAMA: `claude/project-thread-hjijge` · BASE: `develop@cf45673` + JOURNAL-01 (`4b8b772`, PR #75)
REVISIÓN PREVENTIVA CODEX: no aplica. QA independiente pendiente.

OBJETIVO: llevar a la ficha la maqueta de cinco pestañas aprobada por Juan el 2026-12-27.
ALCANCE: plantilla, CSS, recursos gráficos y textos de la hoja. Excluye reglas, fórmulas, permisos, sockets, persistencia y versión.
INVARIANTES: mismos `name`, selectores de handlers, `data-*` y bloques de permiso que la hoja anterior. Los IDs de ranura no cambian; sólo su texto (Capa, Guantes, Pantalón, Arma I, Arma II).
OWNERSHIP: `templates/actors/personaje-sheet.html`, `styles/sheets/hoja*.css`, `styles/sheets/item-fields.css`, `assets/ui/hoja/`, `scripts/sheets/actors/personaje-sheet*.js` (presentación), `scripts/items/inventory*-view-model.js` (textos).
RETIRADO: CSS de la hoja anterior y `styles/ui/tabs.css`. Las hojas de objeto, la Forja, Comercio y el HUD conservan sus estilos calculados. Los assets anteriores quedan en el repositorio.
DIARIO: el libro usa `data-mtrol-open-journal` de JOURNAL-01; se quitó el botón provisorio.

TESTS: `npm test`. Las pruebas que leían la plantilla y el CSS anteriores se reescribieron contra el diseño nuevo (`tests/helpers/hoja-css.mjs`).

RUNTIME FOUNDRY REQUERIDO (no probado; la hoja se dibujó en Chromium con Foundry simulado):
1. GM y jugador abren la ficha: cinco pestañas, ventana, título y botones de la barra.
2. Tirar y Quemar Dharma en Personaje, Combate y Competencias.
3. Prepararse en Combate y Competencias; − y + sólo GM.
4. Arrastrar para equipar, desequipar y soltar en la escena; usar un consumible; buscar y filtrar.
5. GM: bandas plegables, clase, raza, modificadores, Orbes, ascenso, restaurar día.
6. Casilleros de Dharma, Karma, Corrupción y Estrés: editables sólo por GM.
7. «Abrir diario»; Mayús + clic del GM para vincular.
8. Redimensionar de 480 a 1900 px; desplazamiento conservado tras una actualización.
9. Ficha en modo observador (sólo lectura) y desde compendio.
