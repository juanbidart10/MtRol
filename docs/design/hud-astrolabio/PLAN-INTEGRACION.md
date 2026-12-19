# HUD Astrolabio — Plan de integración visual (para QA preventiva de Codex)

Fecha: 2026-12-19 · Rama: `wave3/hud-astrolabio` · Tipo: **plan, sin código de HUD**. Riesgo de la implementación: MEDIO (presentación pura) con dos puntos ALTO (persistencia de preferencias y atajos) que dependen de decisiones de Dirección (sección 5).

Paquete: `docs/design/hud-astrolabio/` (ver `RECEPCION.md`, SHA256SUMS 50/50 OK). Normativos: `MASTER.md`, `CONTRATO.md`, `geometria.json`, las 9 capturas de `referencia/`.

## 1. Estado actual

| Frente | Rama | HEAD | Estado |
| --- | --- | --- | --- |
| `develop` | `develop` | `dd9a226` | Base de integración (PR #18 + #20). |
| HUD-01 R5 | PR #15 `wave3/hud-01` | `2eb8e65` | ApplicationV2 del HUD, en QA. |
| HUD-ENGINE-API (API-01) | PR #22 `wave3/hud-engine-api` | `5ae2f91` | `prepareActionEvaluation` + `describeAction`. |
| HUD-VISUAL (tooltip) | PR #23 `wave3/hud-visual` | `4fbdd77` | Apilado sobre #15 + #22. |
| Esta rama | `wave3/hud-astrolabio` | (ver PR) | Apilada sobre #23 para que el plan cite archivos reales. Solo agrega `docs/design/hud-astrolabio/`. |

Foundry: `system.json` `compatibility.minimum/verified = 14`. Sin runtime ejecutado en esta entrega.

**Se integra sobre #23** (no sobre #15 aislado) porque el Astrolabio consume el tooltip y el estado de disponibilidad/coste/cooldown que #23 ya lee de `describeAction`. Si Dirección reordena los merges, el plan solo depende de la API pública de esos PR.

### 1.1 Lo que ya provee HUD-01 R5 (se reutiliza, no se duplica)
- `scripts/ui/hud/action-hud-app.js`: `MtrolActionHudApp` (ApplicationV2 + Handlebars, `frame: false`, posición, arrastre, tooltip presenter).
- `action-hud-controller.js`: personaje controlado, permisos, refresco por hooks, activación, bloqueo de doble entrada (`slotLockKey`), `describeSlot`.
- `action-hud-model.js`: 3 bancos × 10 ranuras, descriptores estables (`item`/`attribute`/`utility`), `setSlot/clearSlot/moveSlot`, `setActiveBank/cycleBank`, `renameBank`, `setThemeOverride`, `parseHudDropData`, `keyLabelForSlot`.
- `action-hud-storage.js`: flag de User `flags.mtrol.actionHud.actors.<actorId>` (asignaciones por usuario y personaje), settings `actionHudEnabled` (user→client) y `actionHudPosition` (`{left, top}` en px, global por usuario).
- `action-hud-keybindings.js` + `action-hud-key-guard.js`: DEC-07, precedencia `PRIORITY`, guard de escritura y repetición, consumo contextual.
- `action-hud-theme.js`: `resolveActionHudTheme(actor, override)` sobre `getEffectiveClassDomain` (`MTROL_CLASS_DOMAINS` → `physical`/`magical`/`hybrid`/`neutral`).
- `action-hud-actions.js` + `action-hud-engine.js`: handlers que delegan en la ficha (`_executeCompetenciaRoll`, atributos), Dharma (DEC-08), Preparar / Quemar Dharma / Finalizar turno (DEC-06).
- `action-hud-i18n.js` + `lang/es.json`/`en.json`, ARIA en `templates/apps/action-hud.html`, `styles/ui/action-hud.css` (importado desde `styles/mtrol.css`).

### 1.2 Lo que provee API-01 / #23
- `scripts/actions/action-evaluation.js` `prepareActionEvaluation` (preparación pura compartida ficha/HUD).
- `scripts/actions/action-description.js` `describeAction` → `costs.mp {total,current,sufficient}`, `cooldown {configured, roundsRemaining, availableAtRound, available}`, `availability {allowed, reasonCode, humanReason}`, `restrictions`, `dharma`; `installActionEvaluationInvalidation`.
- `action-hud-tooltip.js` (#23): tooltip escapado (`escapeHudHtml`) con refresco por invalidación.

## 2. Mapeo CONTRATO.md ↔ código

Principio: **capa de presentación nueva** (plantilla + CSS + funciones puras de layout/medidores) sobre el mismo controlador, modelo, handlers y motor. Ningún cálculo de regla se mueve a la vista.

| Elemento del contrato | Fuente de datos (existente) | Trabajo |
| --- | --- | --- |
| Contenedor flotante 1280 × 400, transformación uniforme, origen sup. izq. | `MtrolActionHudApp` (`frame:false`) | NUEVO: elemento raíz `.mtrol-astrolabio` de 1280×400 con `transform: scale(s)`; el elemento de la app mide `1280s × 400s`. Función pura `computeAstrolabioPlacement({viewport, room, scale, x, y})` portada de `place()` de la maqueta (sin `innerHTML`). |
| Orden de pintura y cajas (`geometria.json`) | — | NUEVO: `astrolabio-geometry.js` constante congelada idéntica a `geometria.json` (test de igualdad profunda contra el archivo del paquete). Posicionamiento absoluto con estilos generados por la plantilla desde esa constante. |
| Familia carmesí/violeta/esmeralda + gema rubí/amatista/esmeralda | `resolveActionHudTheme` (dominio de clase canónico: `system.identidad.classId/classDomain`) | NUEVO: mapa puro `physical→carmesi/rubi`, `magical→violeta/amatista`, `hybrid→esmeralda/esmeralda`. No se deduce de la acción. `neutral` → **D-05**. |
| Conectores, laterales, astrolabio, soporte, medallón | Arte `arte/*.webp` | NUEVO: `<img alt="">` con `pointer-events:none` y `draggable=false`; solo cambia la ruta por familia. |
| Retrato 550,82 · 180 circular | `actor.img` (o token según resolución vigente del controlador) | Reutiliza el actor ya resuelto; `object-fit: cover; border-radius:50%`. Superficie de arrastre del HUD (maqueta: «Arrastrá el retrato para mover») → **D-06**. |
| Barras HP/MP (SVG 640, recorte) | `actor.system.vitales.hp/mp.{value,max}` (lectura) | NUEVO: `barClipTranslate(value, max) = 306 × (1 − clamp(value/max, 0, 1))`; `max ≤ 0` o ausente → fracción 0 (barra vacía) y texto `value / —`. Atributo `transform="translate(0 N)"` en el `rect` del clipPath (no CSS var: una imagen externa no hereda variables). HP izquierda, MP derecha. El HUD nunca escribe HP/MP. |
| Valores HP/MP (`val`) | idem | Texto con `textContent`/Handlebars escapado `{{}}`; colores `#ffb3ae` / `#98ddff` de la maqueta. |
| Enfriamiento (arco 138,23) | `describeAction().cooldown` | NUEVO: `cooldownDashOffset({configured, roundsRemaining}) = 138.23 × (1 − clamp(remaining/configured, 0, 1))` si `configured > 0`; sin duración total → arco completo (offset 0) y solo contador → **D-10**. Contador = `roundsRemaining` real. Nunca el «2» del ejemplo (el `46.08` por defecto del SVG = 2/3 pendiente). |
| Candado | `describeAction().availability.allowed === false` y no cooldown; `inert` del slot | Superposición `bloqueo.svg`; motivo ya en tooltip #23. |
| Contador | `cooldown.roundsRemaining` | Superposición `<b>` sobre `enfriamiento.svg`. |
| `+` solo en vacíos | `slot.empty` del contexto actual | `equipar.svg` + `fondo-vacio.webp`. El arte de una acción disponible queda limpio (`disponible.svg` no se superpone, igual que la maqueta). |
| Botón de acción: polígono `.action`, marco, placa a y −10 | ranura del modelo | CSS copiado de la maqueta: `clip-path: polygon(13% 5%,87% 5%,95% 13%,95% 87%,87% 95%,13% 95%,5% 87%,5% 13%)`, `marco-habilidad.webp`, `placa-atajo.webp` (`top:-10px`, negrita 15 px). |
| Pestañas (x 345/529/755, anchos 184/226/180, alto 50, 21 px) | 3 bancos del modelo (`setActiveBank`) | La pestaña *i* = banco *i*; misma `data-action="selectBank"`. Rótulos/semántica → **D-02**. |
| Ajustes (1180,143) y ojo (1180,187) | `toggleConfig`, `hideHud` existentes | Mismo `data-action`, iconos `configuracion.svg` / `visibilidad.svg`. |
| Gema 622,257 | tema | Pintada después de las pestañas (orden de `geometria.json`). |
| Dharma | `toggleDharma` existente | Sin lugar en la geometría → **D-07**. |
| Tooltip | #23 | Se conserva el de #23 (el `#tip` de la maqueta es simulación). Solo reposicionamiento con la escala. |
| IDs SVG únicos | — | NUEVO: `instantiateSvg(text, suffix)` puro: renombra `id="x"` → `id="x-<appId>-<n>"` y actualiza `url(#x)`, `href="#x"`, `xlink:href="#x"`. Se aplica a `barra-hp/mp.svg` y `enfriamiento.svg` (inline). Iconos estáticos van por `<img>` (aislados, sin choque de ids: `gold0..2`, `mt-*`, `mtPlus`). |
| Texto de usuarios | nombres de acción/actor, etiquetas de banco | Solo `{{ }}` escapado / `textContent`. Prohibido `{{{ }}}` e `innerHTML` con datos. El SVG inline viene de archivos del sistema verificados por SHA, parseado con `DOMParser` (`image/svg+xml`), sin datos de usuario. |
| Aislamiento de Foundry | — | Todo bajo `.mtrol-astrolabio` con reset local (`img{border:0;max-width:none}`, `button{height:auto;min-height:0;line-height:normal;padding:0;border:0;background:transparent}`, `font-family: Georgia, serif`). Sin selectores globales. |
| Mapa recibe eventos fuera de controles | — | Raíz e imágenes con `pointer-events:none`; `pointer-events:auto` solo en botones, pestañas, controles y superficie de arrastre. Limitación: las cajas rectangulares de las piezas no siguen el alfa; las zonas activas son las de los controles, no el arte. |
| Escala 50–130 %, ajuste al redimensionar | — | Pura: `clamp(scale, 0.5, 1.3)` limitado por el espacio disponible; posición normalizada `x,y ∈ [0,1]`; reajuste en `resize`. Persistencia → **D-04**. |
| Volver a mostrar / centrar aunque esté oculto | Alt+H (`actionHudToggle`), setting `actionHudEnabled` | Ya existe acceso por atajo y configuración; «Centrar» nuevo en ajustes → **D-04**. |
| Clic/teclado al mismo flujo | `controller.activateSlot` / `handleSlotKey` | Sin cambios: la plantilla conserva `data-action="activateSlot"`. |
| Arrastrar para intercambiar, equipar, vaciar | `moveSlot`, palette de `configMode`, `clearSlot` | Se conserva el flujo; selector contextual por clic derecho → **D-08**. |

## 3. Archivos

### 3.1 A tocar (implementación, fases 1–4)
Presentación:
- `templates/apps/action-hud.html` — reemplazo del marcado por el Astrolabio, conservando todos los `data-action`, ARIA y el contenedor del tooltip.
- `templates/apps/partials/action-hud-astrolabio-slot.html` (nuevo, opcional).
- `styles/ui/action-hud.css` — reescritura acotada a `.mtrol-astrolabio` (o `styles/ui/action-hud-astrolabio.css` nuevo + `@import` en `styles/mtrol.css`).
- `assets/ui/hud/astrolabio/` (nuevo) — copia byte a byte de los 37 archivos de `arte/`.

Configuración / funciones puras:
- `scripts/ui/hud/astrolabio/astrolabio-geometry.js`, `astrolabio-theme.js`, `astrolabio-gauges.js`, `astrolabio-svg.js`, `astrolabio-placement.js` (nuevos).
- `scripts/ui/hud/action-hud-constants.js` — rutas de assets y límites de escala.

Adaptación:
- `scripts/ui/hud/action-hud-app.js` — contexto visual, escala/posición, instancias SVG en `_onRender`.
- `scripts/ui/hud/action-hud-controller.js` — exponer al contexto lecturas ya disponibles (vitales, `describeAction().cooldown/availability` por ranura), sin nuevas escrituras.
- `scripts/ui/hud/action-hud-storage.js` — solo si D-04 lo aprueba (preferencias de layout).
- `scripts/ui/hud/action-hud-i18n.js`, `lang/es.json`, `lang/en.json` — rótulos de pestañas/ajustes.
- `tests/hud-astrolabio-*.test.mjs` (nuevos).

### 3.2 NO tocar
`scripts/actions/**` (incl. `action-evaluation.js`, `action-description.js`), `scripts/combat/**`, `scripts/rolls/**`, `scripts/runtime/**`, `scripts/actors/**` (incl. `class-registry.js`), `scripts/sheets/**` y plantillas de ficha, `scripts/core/**` salvo que ya registre el HUD, `action-hud-actions.js`/`action-hud-engine.js` (flujo de ejecución), `action-hud-keybindings.js`/`key-guard` (salvo D-01), `system.json`, `docs/design/hud-astrolabio/**` (inmutable), assets y ZIP de la raíz (ASSET-01).

## 4. Dependencias y bloqueos
- Runtime Foundry: **BLOCKED** hasta autorización y entorno (PLAT-01A). La aprobación visual de la maqueta no certifica Foundry.
- HUD-02 (P2): la placa muestra `keyLabelForSlot` (número de ranura), no el binding vigente. La placa del Astrolabio debe mostrar el atajo real → corregir HUD-02 antes o dentro de la fase 3.
- HV-02: disponibilidad dependiente de objetivo (`getTargetToken`) en el tooltip/estado; el candado se limita a lo que `describeAction` ya informa.
- Merge de #15 → #22 → #23 antes de este PR; esta rama se rebasa sobre `develop` cuando se integren.
- Política de empaquetado de releases (D-12).

## 5. Discrepancias con decisiones aprobadas (no se resuelven unilateralmente)

| Id | Contrato Astrolabio | Vigente aprobado | Pregunta a Dirección |
| --- | --- | --- | --- |
| D-01 | Perfiles de atajos Q–P (por defecto en capturas), 1–0, F1–F10 + personalización propia con detección de duplicados; atajos compartidos entre páginas. | DEC-07: 1–0, Alt+1/2/3, `[`/`]`, Alt+H vía `game.keybindings` (reasignables en Configurar controles, precedencia `PRIORITY`). Q–P incluye W (desplazamiento del canvas en los controles por defecto de Foundry; verificar el resto contra la tabla oficial). | ¿Se mantiene DEC-07 (recomendado: un solo sistema de atajos, Foundry gestiona conflictos) y las capturas Q–P se consideran solo ilustrativas, o se agregan perfiles como presets de `game.keybindings`? |
| D-02 | Pestañas fijas «Combate / Competencias / Utilidades» con iconos. | 3 bancos genéricos con rótulo editable (`renameBank`, máx. 24) y contenido libre. | ¿Pestañas = bancos con rótulo fijo, o rótulo editable sobre el mismo arte? ¿Restringir contenido por pestaña (la maqueta no lo hace estrictamente)? |
| D-03 | Familia «resuelta con datos canónicos». | Override de tema por usuario (`setThemeOverride`, `auto/physical/magical/hybrid`). | ¿Se conserva el override de usuario o se retira para el Astrolabio? |
| D-04 | Preferencias por usuario **y personaje**: posición normalizada, escala, bloqueo, visibilidad; «Centrar». | Posición `{left,top}` px por usuario (global); visibilidad = setting `actionHudEnabled` global; sin escala ni bloqueo. | Aprobar extender el flag de User por actor con `{x,y,scale,lock}` (escritura solo al soltar/confirmar) y mantener `actionHudEnabled` global. Impacta persistencia (riesgo ALTO, requiere test de no-escritura por movimiento). |
| D-05 | «Documentar el tratamiento de personajes sin familia». | Tema `neutral` sin arte propio. | Opciones: (a) piezas violeta (tema de medición) sin gema; (b) carmesí; (c) HUD no se muestra. Sin decisión no se inventa. |
| D-06 | Arrastre desde superficies (retrato en la maqueta); candado de posición en ajustes. | Asa `__handle` explícita. | ¿Retrato como superficie de arrastre? Choca con posible clic en retrato (abrir ficha) si se quisiera. |
| D-07 | Geometría sin botón Dharma ni barra de actor. | DEC-08: interruptor «Quemar Dharma» en el HUD; nombre del actor visible. | ¿Dónde va Dharma (p. ej. dentro de ajustes, medallón, o como utilidad en ranura)? Sin lugar aprobado no se reubica. |
| D-08 | Equipar por clic derecho/selector contextual; arrastrar intercambia. | Modo configuración con paleta y arrastre; vaciar con botón en modo config. | ¿Se mantiene la paleta (sin rediseño) o se agrega selector contextual? |
| D-09 | «Con el HUD oculto, desactivar sus teclas». | Alt+H siempre se consume para volver a mostrar. | Confirmar excepción de Alt+H (necesaria para «mantener acceso»). |
| D-10 | Arco de cooldown «si existe duración total». | `describeAction.cooldown.configured` puede ser 0 con `available:false` (guard de turno). | Sin duración: ¿arco lleno + contador, o solo candado? |
| D-11 | `MASTER.md` deja merge y publicación «para una decisión posterior de Bauti». | `CLAUDE.md`/AGENTS: releases y versión solo con autorización expresa de Juan; resoluciones de Dirección prohíben merge sin autorización. | Confirmar quién autoriza merge/publicación de este frente. |
| D-12 | «No empaquetar el HTML, las capturas». | `mtrol.zip` se arma manualmente; `docs/` está en el repo. | Definir exclusión de `docs/` (al menos `docs/design/**/referencia/`) en el armado del ZIP antes de cualquier release. |
| D-13 | Utilidades Preparar / Finalizar turno. | DEC-06 como tipo de ranura `utility`. | Sin arte propio en el paquete: ¿icono existente del sistema o pieza nueva aprobada? |

## 6. Plan de pruebas

### 6.1 Automatizadas (RED → GREEN, `node --test`)
`tests/hud-astrolabio-*.test.mjs`, primero en RED contra módulos inexistentes:
1. **Paquete/arte**: cada archivo de `assets/ui/hud/astrolabio/` tiene el SHA-256 de `SHA256SUMS`; `referencia/` no se referencia desde `scripts/`, `templates/`, `styles/` ni `system.json`.
2. **Geometría**: `astrolabio-geometry.js` ≡ `geometria.json` (igualdad profunda y orden de pintura); 10 ranuras en x 119…431 y 770…1082, y 151, 80×80; pestañas 345/529/755.
3. **Colocación**: escala limitada a [0,5; 1,3] y al espacio; `x,y` normalizados en [0,1]; ventanas 1366×768, 1920×1080 y reducida; espacio menor que el HUD → centrado.
4. **Tema**: `physical/magical/hybrid` → piezas y gema correctas; `neutral` según D-05; no depende del dominio de la acción (dos acciones de dominios distintos, mismo tema).
5. **Barras**: `value` 0, mitad, max, > max, negativo, `max` 0/ausente/NaN → traslación 306, 153, 0, 0, 306, 306; HP y MP independientes.
6. **Cooldown**: `configured` 3 / `remaining` 2 → 46.08 (±0.01); 0 pendiente → 138.23; remaining > configured → 0; `configured` 0 → D-10; contador = dato real.
7. **SVG ids**: dos instancias de `barra-hp.svg` + dos de `enfriamiento.svg` → ningún id repetido y todas las `url(#…)` apuntan a ids de su instancia.
8. **Escapado**: nombre de acción/actor/rótulo `<img src=x onerror=…>` sale como texto; guardrail estático: sin `{{{` ni `innerHTML` con datos en la plantilla/app nuevas.
9. **Sin efectos en render**: render del contexto con espías → cero llamadas a ejecución, `update`, sockets o tiradas; solo `describeAction`.
10. **Guards preservados**: los tests de `hud-01-*` y `hud-visual` siguen verdes sin modificar aserciones; foco/escritura/repetición iguales.
11. **Paridad**: clic, tecla y ficha llaman al mismo handler con los mismos argumentos (espías existentes de R4/R5).
12. **Overlays**: vacío → `+`; disponible → sin superposición; bloqueado → candado; cooldown → arco + contador; nunca dos a la vez.

### 6.2 QA runtime (posterior, requiere autorización y entorno)
Matriz de `CONTRATO.md` sin cambios: nueve vistas a escala base; 1366×768 / 1920×1080 / reducida a 50/100/130 %; recursos 0/mitad/max/ausente con cambio remoto; personalización (páginas, equipar, intercambiar, vaciar, recargar, 2 actores/1 usuario, 2 usuarios/1 actor); foco y eventos; paridad con ficha (física, mágica, híbrida, competencia fuera de combate, objeto); oposición y fallos (contraataque incompatible, sin MP, cooldown, permiso revocado, objeto eliminado, cancelación, crítico, pifia); multicliente GM/propietario/observador. Registro PASS/FAIL/BLOCKED con versión de Foundry, SHA y evidencia.

### 6.3 Reversión
1. Inmediata por usuario: desactivar `mtrol.actionHudEnabled` (o Alt+H); la ficha y controles normales siguen operando.
2. Código: revertir el commit/PR aislado (plantilla, CSS, `scripts/ui/hud/astrolabio/`, assets). No hay migraciones ni cambios en documentos de juego; las preferencias nuevas (si D-04) viven bajo una clave propia del flag de User y se ignoran al revertir.

## 7. Estimación y entregas por fases
Cada fase es un commit RED + GREEN revisable por separado, con `npm test` y CI verdes.

| Fase | Contenido | Esfuerzo |
| --- | --- | --- |
| 0 | Respuestas de Dirección a D-01…D-13 + QA preventiva de este plan. | — |
| 1 | Assets runtime + funciones puras (geometría, colocación, tema, barras, cooldown, SVG ids) con tests 1–7. Sin cambios visibles. | 0,5–1 día |
| 2 | Plantilla + CSS aislado del Astrolabio sobre el contexto actual (pestañas = bancos, controles, overlays, escapado), tests 8–12; capturas headless de los 3 temas vs `referencia/`. | 1–1,5 días |
| 3 | Adaptación: escala/posición/arrastre/ajustes según D-04/D-06, placa con atajo real (HUD-02), Dharma según D-07. | 1 día (+0,5 si D-04 amplía persistencia) |
| 4 | Paquete de QA runtime (procedimiento + evidencias) — ejecución BLOCKED hasta autorización. | 0,5 día |

Total estimado: 3–4,5 días de implementación, sin contar runtime.
