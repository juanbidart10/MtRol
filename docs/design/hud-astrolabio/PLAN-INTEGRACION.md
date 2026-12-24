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

---

## Delta R1 · Resoluciones de Dirección D-01…D-13 (19/12/2026)

Fuente: comentario de Dirección en PR #25 (`issuecomment 7872661969`, sobre `94b2369`). **Dictamen**: GO para remitir este plan a QA preventiva independiente de Codex; **NO-GO** para implementar, integrar, publicar o certificar runtime antes de sus gates. Este delta **no reescribe** las secciones 1–7: las enmienda por referencia. Donde el cuerpo y el delta difieran, prevalece el delta.

**Preguntas abiertas de la sección 5: todas resueltas** por D-01…D-13 de abajo (la columna «Pregunta a Dirección» queda como histórico). Fase 0 de la sección 7 pasa a: «Resoluciones recibidas (R1) → QA preventiva de Codex de plan + Delta R1» (brief: `BRIEF-CODEX-QA-PREVENTIVA.md`).

Numeración de tests: `T1`…`T12` = sección 6.1; `T13+` = nuevos de este delta. Todos RED → GREEN en `tests/hud-astrolabio-*.test.mjs` salvo indicación.

### D-01 · Atajos: prevalece DEC-07
- **Decisión**: 1–0, Alt+1/2/3, `[`/`]`, Alt+H vía `game.keybindings`, reasignables. Q–P y F1–F10 solo como opciones configurables compatibles con la gestión de conflictos de Foundry; sin captura global ni cambio automático de presets. W y demás reservadas no se pisan. La placa muestra el **binding efectivo** (HUD-02).
- **Cambia**: §2 (placa de atajo), §3.1 (`action-hud-keybindings.js` deja de estar en «NO tocar» **solo** para exponer el binding efectivo / presets opcionales no por defecto; `action-hud-key-guard.js` sigue intocado), §4 (HUD-02 pasa a obligatorio en fase 3), fase 3.
- **Tests**: T13 placa = `game.keybindings.get("mtrol", <acción>)` formateado (incluye reasignación y binding vacío → placa vacía, no número de ranura). T14 registro por defecto idéntico a DEC-07 (snapshot de `editable`); ningún default en Q–P/F1–F10. T15 atajos reservados: la tabla de defaults de Foundry v14 (W/A/S/D, Q/E, flechas, Tab, Escape, Space, Delete, Ctrl+C/V/Z…) no coincide con ningún default de `mtrol` → fallo si se agrega uno. T16 sin `keydown` en `document`/`window` agregado por el Astrolabio (guardrail estático).
- **BLOCKED-Codex**: ninguno. Si se ofrecen presets Q–P/F1–F10, se definen como bindings alternativos que el usuario elige en «Configurar controles»; no hay UI propia de presets en este lote.

### D-02 · Pestañas = bancos
- **Decisión**: rótulos por defecto «Combate / Competencias / Utilidades», editables con `renameBank` (límite 24) por usuario/actor; 10 espacios por banco; contenido no restringido.
- **Cambia**: §2 (pestañas 345/529/755 = bancos 0/1/2, icono fijo por posición, texto = rótulo del banco), `lang/*` (defaults i18n), fase 2.
- **Tests**: T17 banco sin rótulo → default i18n por índice; con rótulo → texto escapado (T8) y truncado a 24 sin mutar el flag. T18 cualquier tipo de descriptor admitido en cualquier banco (sin filtro por pestaña). T19 renombrar en actor A no afecta actor B ni otro usuario (aislamiento).

### D-03 · Override de tema
- **Decisión**: se conserva `auto/physical/magical/hybrid`, exclusivamente visual; `auto` deriva del dominio canónico de clase, nunca de la acción.
- **Cambia**: §2 (familia), T4 se amplía.
- **Tests**: T4b override cambia solo rutas de arte/gema; el contexto de acciones, costes y `describeAction` es idéntico (deep-equal) con y sin override.

### D-04 · Layout por usuario + actor
- **Decisión**: `{x,y,scale,lock}` por usuario+actor; `x,y` normalizados 0–1, `scale` 0,5–1,3, Centrar/Reset; persistencia **solo al soltar/confirmar**. Se preservan el flag de asignaciones y `actionHudEnabled` global por usuario. Sin migración destructiva; fallback seguro al esquema anterior (`actionHudPosition {left,top}`).
- **Cambia**: §3.1 (`action-hud-storage.js` aprobado), §6.3 (reversión: clave propia), fase 3 (+0,5 día confirmado). Riesgo ALTO (persistencia).
- **Ubicación**: subclave nueva `flags.mtrol.actionHud.layout.<actorId>` en el User (no dentro de `actors.<actorId>`, para no reescribir asignaciones). Escritura vía `user.setFlag` con ruta acotada a esa subclave.
- **Tests**: T20 `pointermove` × N → 0 escrituras; `pointerup` → exactamente 1 escritura de la subclave de layout. T21 escritura de layout no toca `actors.*` ni `actionHudEnabled` (diff de rutas escritas). T22 sanitizado: NaN/negativos/>1 → clamp; `scale` fuera de rango → clamp; objeto corrupto → fallback. T23 sin layout nuevo pero con `actionHudPosition` px → convierte a normalizado **en lectura** sin escribir ni borrar el setting viejo. T24 aislamiento: usuario U1/actor A ≠ U1/actor B ≠ U2/actor A. T25 `lock:true` → arrastre inerte (0 escrituras) pero Centrar/Reset disponibles por ajustes.

### D-05 · Tema `neutral`
- **Decisión**: piezas violeta **sin** gema de familia; no se atribuye `magical` al personaje.
- **Cambia**: §2 (mapa de familia: `neutral → violeta / sin gema`).
- **Tests**: T4c `neutral` → piezas violeta, nodo de gema ausente (no oculto con CSS), `data-theme="neutral"` (no `magical`); cualquier lectura de tema por otros módulos sigue devolviendo `neutral`.

### D-06 · Retrato como asa de arrastre
- **Decisión**: el retrato arrastra solo si no está bloqueado; se mantiene una asa/alternativa accesible; no se cambia el clic de ficha sin contrato.
- **Cambia**: §2 (retrato), fase 3. La asa `__handle` existente se conserva (foco teclado; flechas mueven con paso fijo y Enter/soltar confirma → 1 escritura, coherente con D-04).
- **Tests**: T26 retrato con `lock:false` inicia arrastre; con `lock:true` no. T27 clic simple en retrato sin desplazamiento → no abre ficha ni ejecuta nada (comportamiento actual sin contrato nuevo). T28 asa accesible: `role`, `aria-label`, foco visible, movimiento por teclado + confirmación.

### D-07 · Quemar Dharma desde el medallón
- **Decisión**: comando explícito desde panel desplegable del medallón (612,17 · 57×57), sin modificar la geometría 1280×400 ni mover piezas; panel externo a la composición, accesible por teclado/foco, cierra con Escape, no reemplaza ni omite la confirmación/cancelación nativa.
- **Cambia**: §2 (medallón deja de ser solo arte: zona activa transparente sobre su caja), §3.1 (plantilla + app), fase 3. El interruptor de la barra de herramientas actual (`data-action="toggleDharma"`) se traslada al panel con el mismo `data-action` y el mismo handler (DEC-08).
- **Tests**: T29 la constante de geometría sigue deep-equal a `geometria.json` (T1) con el panel abierto y cerrado. T30 abrir panel → foco al primer control; Tab confinado al panel; Escape cierra y devuelve foco al medallón; Escape no se propaga a Foundry mientras el panel está abierto. T31 armar Dharma desde el panel → mismo handler/argumentos que la ruta actual (espía); la siguiente ranura abre el selector nativo `_onPrepareDharma`; cancelar desarma sin gasto. T32 render del panel sin efectos (T9).
- **BLOCKED-Codex (no se improvisa; requiere dictamen antes de fase 3)**:
  - **B-07a** Hit-target: 57×57 a escala 0,5 = 28,5 px. Cumple WCAG 2.5.8 (24 px) pero no 2.5.5 (44 px). ¿Se acepta, o se agranda la zona activa sin cambiar el arte (rompe «no mover piezas» solo en la caja interactiva)?
  - **B-07b** Panel externo: el elemento de la app mide `1280s × 400s`. ¿El panel es un nodo hijo con `overflow: visible` o una aplicación/popover separada? En HUD pegado al borde superior el panel puede salir de pantalla: ¿regla de volteo (arriba/abajo) aceptable?
  - **B-07c** Ranura utilitaria `BURN_DHARMA` (DEC-06/DEC-08): ¿se conserva como tipo de ranura además del panel, o el panel pasa a ser la única ruta? El plan propone conservarla (no se retira capacidad existente) con estado armado sincronizado.
  - **B-07d** Escape: Foundry usa Escape para cerrar ventanas/deseleccionar. Consumirlo solo con panel abierto y foco dentro — confirmar que no colisiona con `action-hud-key-guard` ni con la precedencia `PRIORITY`.
  - **B-07e** Superposición: la caja del medallón (612–669, 17–74) queda dentro de la del astrolabio; verificar contra las capturas que la zona activa no intercepta eventos del retrato (550–730, 82–262) ni de las pestañas.

### D-08 · Equipar / mover
- **Decisión**: se mantienen paleta/`configMode` y DnD existentes; sin selector contextual por clic derecho en este lote.
- **Cambia**: §2 (equipar), fase 2. El icono `equipar.svg` solo se usa como botón del modo config existente.
- **Tests**: T33 `contextmenu` sobre ranura → sin efecto del Astrolabio (no `preventDefault`, no menú propio). T34 DnD paleta→ranura y ranura→ranura llama a `setSlot`/`moveSlot` existentes (espías R4/R5).

### D-09 · Oculto
- **Decisión**: con el HUD oculto, los atajos de acciones quedan inactivos; Alt+H es la excepción para reabrir. Validar macros nativas y foco, no solo el retorno del handler.
- **Cambia**: §2 («volver a mostrar»), §6.1 T10, §6.2 (UAT).
- **Tests**: T35 oculto → 1–0/Alt+1/2/3/`[`/`]` devuelven `false` (no consumidos) y el evento llega a la barra de macros nativa (doble con `ui.hotbar`/`game.macros` espiado: se invoca la macro nativa del número). T36 Alt+H oculto → muestra y foco no queda atrapado en el HUD; con foco en input/textarea/contenteditable → no consumido (guard de formulario).

### D-10 · Arco de cooldown
- **Decisión**: con duración total válida → arco proporcional + contador real. Sin duración calculable → no se dibuja arco; candado/estado + tooltip del motor.
- **Cambia**: §2 (overlays), T6 y T12.
- **Tests**: T6b `configured` 0/ausente/NaN con `available:false` → `arc=null`, overlay = candado, tooltip = `availability.humanReason` de `describeAction`. T12b nunca arco + candado simultáneos.

### D-11 · Autoridad
- **Decisión**: merge y publicación **exclusivamente** por Juan/Bauti como responsable humano del proyecto, con autorización expresa en el hilo. ChatGPT propone criterios, Claude MASTER implementa, Codex audita; ninguna aprobación técnica (incl. `PREVENTIVE_QA_PASS` o CI verde) implica merge. El punto 5 de `MASTER.md` («decisión posterior de Bauti») se lee en ese sentido; `MASTER.md` no se edita (inmutable).
- **Cambia**: §4 (gate de merge), §7 (cada fase termina en PR draft; sin merge).

### D-12 · Empaquetado
- **Decisión**: `mtrol.zip` no distribuye `docs/design/hud-astrolabio/`, el HTML de simulación, las 9 capturas, actas, el ZIP fuente (`MT-HUD-MASTER.zip`) ni archivos de QA; solo assets runtime y código necesario. Probar el contenido real del ZIP y regresiones de empaquetado.
- **Hallazgo (estado actual del repo)**: **no existe script ni workflow de empaquetado**. `system.json.download` apunta a `releases/latest/download/mtrol.zip`; `.github/workflows/ci.yml` solo valida manifiestos y corre `npm test`; `mtrol.zip` está en `.gitignore` y se arma **a mano** (último registrado: 453 396 771 bytes, `docs/architecture/phase-6-cycles-legacy-closure-report.md`), es decir, sin política de exclusión verificable. Hay además ZIP versionados en la raíz y en `assets/` (ASSET-01, tarea aparte; no se tocan).
- **Cambia**: §3.1 (nuevo, MASTER-owned, en PR propio previo a cualquier release, no en las fases del HUD), §4 (bloqueo de release), fase 4.
- **Check a agregar** (RED → GREEN, sin publicar nada):
  1. `tools/release/package-manifest.json`: **lista de inclusión** (allowlist) de raíces runtime (`system.json`, `template.json`, `scripts/`, `templates/`, `styles/`, `lang/`, `assets/`, `packs/` si aplica…) + lista de exclusión explícita.
  2. `tools/release/build-package.mjs`: arma `mtrol.zip` desde `git ls-files` filtrado por el manifiesto (no desde el working tree) y emite el listado + SHA-256.
  3. `tests/release-package-contents.test.mjs` (`node --test`, corre en CI): sobre la lista calculada por el builder, falla si aparece alguna ruta que coincida con `^docs/`, `^docs/design/hud-astrolabio/`, `referencia/`, `\.zip$`, `MT-HUD-Interactivo\.html`, `^tools/qa/`, `^tests/`, `SHA256SUMS`, `RECEPCION\.md`, `PLAN-INTEGRACION\.md`, `BRIEF-.*\.md`; y falla si **falta** algún asset runtime referenciado por el Astrolabio (`assets/ui/hud/astrolabio/*`, 37 archivos) o cualquier plantilla `templates/**/*.html` (el filtro de HTML es por ruta, nunca por extensión: las plantillas Handlebars son runtime).
  4. Verificación del artefacto real antes de adjuntarlo a un release: `unzip -Z1 mtrol.zip | grep -E '^(mtrol/)?(docs/|tests/|tools/qa/)|\.zip$|MT-HUD-Interactivo\.html|referencia/'` → **debe estar vacío**; y `unzip -Z1` ⊇ allowlist runtime. Registro del SHA-256 y tamaño en el handoff.
- **BLOCKED**: release y adjunto del ZIP hasta autorización expresa de Juan/Bauti (D-11). El builder no sube nada.

### D-13 · Utilidades Preparar / Finalizar
- **Decisión**: reutilizar iconos aprobados existentes; sin piezas nuevas. Las acciones siguen los handlers nativos y sus permisos.
- **Cambia**: §2 (ranuras `utility`): Preparar = `icons/svg/clockwork.svg`, Finalizar turno = `icons/svg/door-exit.svg`, Quemar Dharma (ranura, si B-07c la conserva) = `icons/svg/fire.svg` — los ya definidos en `UTILITY_DEFINITIONS` de `action-hud-actions.js` (archivo que sigue en «NO tocar»).
- **Tests**: T37 el contexto del Astrolabio toma `img` de la definición existente (sin rutas nuevas). T38 Finalizar turno sin permiso → mismo rechazo nativo (espía), sin atajo alternativo.

### Condiciones adicionales
1. **Orden de apilado**: #25 está sobre #23 → #22 → #15. El diff acumulado no se interpreta como propio; la QA se hace por SHA de cada dependencia (#15 `2eb8e65`, #22 `5ae2f91`, #23 `4fbdd77`). Rebase/composición solo con autorización; nada se integra fuera de orden.
2. **Conservación visual**: pixel/geometría contra las 9 capturas de `referencia/` (3 familias × 3 pestañas) en fase 2: captura headless a escala 1 del Astrolabio con datos fijos, comparación por geometría (cajas de `geometria.json`, tolerancia 0 px en posición/tamaño) y por píxel (umbral a fijar con Codex, Q-A3). El HTML de simulación es referencia visual, **no** motor: no se porta su lógica salvo `place()` como función pura ya listada.
3. **QA preventiva de Codex antes de fases 1–4**, con matriz RED/GREEN (T1–T38), accesibilidad (roles/ARIA, foco visible, orden de Tab, Escape, contraste del texto sobre arte, hit-targets, `prefers-reduced-motion` para arco/transiciones), guard de formulario (T36), aislamiento de preferencias (T19, T21, T24), atajos reservados (T15, T16), SVG IDs (T7), efectos cero en render (T9, T32) y empaquetado (D-12).
4. **UAT** en mundo Foundry **aislado** después de los gates (QA preventiva PASS + fases GREEN + CI), con 3 personajes: físico, mágico e híbrido (más uno `neutral` para D-05 si se dispone), URL local y manual de acceso entregados a Dirección; registro PASS/FAIL/BLOCKED por ítem de §6.2. Ejecución BLOCKED hasta autorización y entorno (PLAT-01A).
5. **Aprobación humana final** (D-11) antes de cualquier publicación.
6. Ningún merge, cambio en `main`, `system.json` (versión incluida) ni release sin autorización expresa.

### Fases (§7) tras R1
| Fase | Cambios por R1 |
| --- | --- |
| 0 | Resoluciones recibidas; QA preventiva de Codex (plan + Delta R1). Gate: `PREVENTIVE_QA_PASS` por fase. |
| 1 | + T4b/T4c/T6b, mapa `neutral` (D-05), sanitizado de layout como función pura (T22–T23). |
| 2 | + pestañas/bancos (D-02, T17–T19), overlays D-10, D-08 (T33–T34), D-13 (T37), conservación vs 9 capturas. |
| 3 | + layout D-04 (T20–T25), retrato/asa D-06 (T26–T28), Dharma D-07 (T29–T32, tras resolver B-07a…e), HUD-02/D-01 (T13–T16), oculto D-09 (T35–T36), T38. |
| 4 | + paquete UAT (3 personajes) y check de empaquetado D-12 en PR propio MASTER (no mezclado con el HUD). |

---

## Delta R2 · QA preventiva R1 de Codex (AST-01…AST-09, Q-A1…Q-A11) · 20/12/2026

Fuente única: dictamen íntegro de Codex sobre `83d0997`, publicado por Dirección en PR #25 (`issuecomment 7880882133`). Veredicto de origen: Fases 0/1 `PREVENTIVE_QA_PASS`; Fases 2/3/4 y D-12 `CHANGES_REQUIRED`. Este delta **es solo documental**: no reescribe §1–§7 ni el Delta R1, los enmienda por referencia. Si difieren, **prevalece R2 sobre R1 y R1 sobre el cuerpo**. No toca arte, geometría 1280 × 400 ni las 9 referencias (inmutables). No autoriza fases 2–4.

Numeración: `Txx` = R1; sufijos nuevos (`T15a`…, `T20p`…) = R2. «p» = parte pura (Fase 1).

### R2.0 · Fase 1 (estado, no se modifica)
- **PR #26** `wave3/astrolabio-f1` queda **congelado en `e148910`** (RED `254a814`, CI `50535737216`, 2047/0) para la QA de implementación independiente de Codex.
- Las pruebas puras que Codex adelantó (Q-A9, Q-A10, Q-A11) van en un **incremento apilado aparte**, **PR #27** `wave3/astrolabio-f1-r2` (base `e148910`, RED `bdb35c0`, GREEN `32e1d49`). #27 contiene:
  - T4d (Q-A10).
  - T7b, que reproduce un **defecto real**: `astrolabioSvgSuffix` colisionaba con appIds distintos (`app.1`/`app_1`). Se corrige con un saneado inyectivo.
  - T7c (Q-A9: dos HUD × 10 ranuras × 2 rerenders).
  - T20p/T21p (Q-A11: identidad, ruta y payload).
  
  En el RED se distingue **DEFECTO** (T7b) de **AUSENCIA** (resto). La AUSENCIA se acredita con una aserción sobre la exportación; no hay errores de import. #27 modifica 2 expectativas del T7 propio de #26 que fijaban la salida colisionante, y eso requiere ack.
- **T6b** (cooldown sin duración → sin arco) ya está en #26.
- **T4d contra el motor real** (`describeAction`, #22) se repite en Fase 2 (ver AST-04).

### AST-01 · Persistencia interrumpida (ALTO · Q-A1 · bloquea Fase 3)
**Se mantiene el esquema** `flags.mtrol.actionHud.layout.<actorId>` y la conversión legada solo en lectura (D-04). Se amplían las garantías de escritura.

**Evidencia.** `action-hud-app.js:111–129` (#23 `4fbdd77`) enlaza `pointercancel` al mismo `up`, que llama a `savePosition`. Un gesto cancelado persiste. **Se corrige en Fase 3**: el arrastre del Astrolabio no reutiliza ese manejador.

**Contrato del gesto.** Máquina de estados local de la app: `idle → dragging → (commit | cancel) → idle`.
1. **`pointerdown`.** Se captura la identidad `{userId, actorId}` con `captureAstrolabioLayoutIdentity`. Se guarda el layout de origen y el `pointerId`, y se hace `setPointerCapture`. Si `lock:true` no hay transición.
2. **`pointermove`.** Solo hay preview visual (`computeAstrolabioDragPosition`). **0 escrituras.**
3. **`pointerup`** del mismo `pointerId`:
   - Primero, `revalidateAstrolabioLayoutIdentity(capturada, actual)`.
   - Si da `ok` y hubo desplazamiento por encima del umbral de clic (T27), se construye `buildAstrolabioLayoutUpdate({kind:"position"})` y se hace **1 escritura**.
   - Si no da `ok`: cancelación sin escritura.
4. **`pointercancel`**, o **`lostpointercapture` sin `pointerup` previo.** Cancelación: **0 escrituras** y se restituye visualmente el layout de origen.
5. **Cambio de actor controlado, cierre, `_onClose` o rerender durante el arrastre.** Cancelación, más limpieza de listeners y del estado temporal. Nunca se escribe en el actor nuevo.
6. **Escritura fallida.** Se notifica el error (`notify.warn`), se relee el flag y se re-renderiza con lo persistido. Nunca se reintenta con datos viejos.
7. **`resize`.** Solo se recoloca visualmente con `computeAstrolabioPlacement` desde el layout normalizado. **0 escrituras automáticas.**

**Escrituras acotadas por campo.**
- Cada operación escribe **solo sus claves punteadas**: posición → `x,y`; escala → `scale`; bloqueo → `lock`. Es `User#update` con claves `flags.mtrol.actionHud.layout.<id>.<campo>`, y nunca un `setFlag` del objeto completo.
- Una posición obsoleta no pisa la escala ni el bloqueo cambiados por otro cliente.
- Con el mismo campo en dos clientes del mismo usuario rige la **última confirmación válida recibida**. Es una limitación documentada: Foundry no ofrece CAS sobre flags de User y **no se afirma ninguna garantía CAS**.

**Regresión.**
- Puras (Fase 1, #27): T20p, T21p.
- Fase 3:
  - T20 (`pointermove` × N → 0; `pointerup` → 1).
  - T20b (`pointercancel` → 0 + restitución).
  - T20c (`lostpointercapture` → cancelación).
  - T20d (cambio de actor durante el arrastre → 0 escrituras en A y en B).
  - T20e (cierre/rerender → sin listeners ni estado residual).
  - T20f (dos clientes del mismo usuario: posición de C1 + escala de C2 → ambos campos sobreviven).
  - T20g (escritura rechazada → error observable + relectura).
  - T20h (`resize` → 0 escrituras).
  - T21 a T25 sin cambios.

### AST-02 · Atajos y conflictos efectivos (ALTO · Q-A2/Q-A5 · bloquea Fases 3 y 4)
T15 se **divide**. La fuente efectiva en integración es `game.keybindings` (API v14 `ClientKeybindings`: `get`, `actions`, `bindings`, `activeKeys`). Se mantienen `PRIORITY`, el guard de formularios y la prohibición de listeners globales.
- **T15a.** Snapshot estático de los defaults DEC-07 (1–0, Alt+1/2/3, `[`/`]`, Alt+H).
- **T15b.** Lectura del registro efectivo vía `game.keybindings.get("mtrol", acción)` y `bindings`/`actions`. Doble en Fase 3; real en UAT.
- **T15c.** Clasificación: toda coincidencia con un control del núcleo debe figurar en `ACTION_HUD_CORE_KEYBINDING_CONFLICTS` (`action-hud-constants.js:100–105`). Son los conflictos **permitidos** por DEC-07/HUD-F07: 1–0 con «Activate Hotbar Slot», Alt+1/2/3 con «Swap to Hotbar Page», `[`/`]` con «Send Canvas Objects to Back/Front».
- **T15d.** Cualquier coincidencia nueva no listada falla.
- **T15e.** Reasignación, múltiples bindings, binding vacío (placa vacía, T13) y modificadores.
- **T15f.** Ningún preset opcional (Q–P/F1–F10) modifica `editable` de controles ajenos ni del propio sistema sin una acción explícita del usuario en «Configurar controles».

T16 sigue igual (sin `keydown` global nuevo).

**El retorno `false` solo prueba el no consumo.** El despacho nativo se certifica en UAT (AST-07).

### AST-03 · Dharma vinculado al personaje (ALTO · Q-A4 · bloquea Fase 3)
**Decisión aprobada (Dirección):** el disparador es el **medallón central**. Se usa el **selector nativo de dados** (`_onPrepareDharma` y su confirmación/cancelación, intactos). El **estado preparado queda vinculado al personaje**, con **cancelación segura**. La ranura utilitaria `BURN_DHARMA` se conserva (B-07c) y comparte controlador y estado con el panel.

**Evidencia.** En `action-hud-controller.js:70–72, 136–162` (#23), `dharmaArmed` es un booleano de sesión. `activateSlot` vuelve a resolver el actor y consume el armado de cualquier actor. Secuencia adversarial (Codex): armar en A → cambiar a B → activar una competencia de B → Dharma aplicado a B.

**Contrato.**
1. **Un único estado transitorio**: `dharmaArmed = null | { actorUuid, userId, armedAt }`. Nunca se persiste. `toggleDharma` lo crea con el actor controlado actual.
2. **Consumo.** `activateSlot` usa `dharma: true` solo si `dharmaArmed.actorUuid === actor.uuid` y `userId === game.user.id`. En cualquier otro caso se **desarma** sin aplicar y sin gasto (`notify.info` con motivo) y la activación sigue **sin** Dharma. Además se exige una confirmación explícita (cambio de actor = la intención no se traslada).
3. **Invalidación** (desarma, 0 efectos de juego):
   - cambio de actor controlado;
   - pérdida de permiso `OWNER`;
   - HUD oculto, desactivado o cerrado;
   - `_onClose`;
   - borrado del actor;
   - cambio de usuario.
4. **Cancelación del selector nativo** → desarmado sin gasto (ya cubierto por `_onPrepareDharma`, se verifica con espía).
5. **Doble entrada.** Activar una ranura mientras el panel está abierto o con el foco dentro → no ejecuta. `slotLockKey` sigue siendo el guard de doble activación.
6. `aria-pressed` en el medallón y en la ranura `BURN_DHARMA` reflejan el mismo estado.

**Panel (B-07b/B-07d, OK condicionado por Codex).**
- **Ubicación.** Popover propiedad de la **misma** `MtrolActionHudApp`, visualmente externo y anclado al medallón. Se posiciona con coordenadas efectivas del viewport (`getBoundingClientRect` del medallón escalado).
- **Volteo.** Abre arriba si hay espacio y voltea abajo si no. Se ajusta horizontalmente a los bordes.
- **Composición y delegación.** No altera la composición 1280 × 400. Usa la delegación de eventos de ApplicationV2 existente. No crea una segunda instancia del controlador. No depende de `overflow:visible` sin demostrar recorte y stacking en Foundry: queda como un nodo propio de la app fuera del contenedor escalado.
- **Escape.** Solo se consume con el panel abierto y el foco dentro. Restaura el foco al medallón. Fuera del panel se conserva el comportamiento de Foundry. Con el selector nativo abierto, manda su propia gestión de Escape.
- **Foco.** Tab confinado al panel mientras está abierto. Se cierra y limpia al ocultar, destruir o cambiar de actor, y el foco se restaura.
- **Guard.** El guard de `action-hud-key-guard.js:24–53` cubre formularios, no botones. Por eso las ranuras se suprimen **explícitamente** mientras el panel tiene el foco (`panelOpen && panel.contains(activeElement)` → `activateSlot` devuelve `false` sin consumir).
- **Hit-testing (B-07e).** Es geométricamente OK: hay 8 px entre medallón y retrato, 4 px a escala 0,5. Se exigen pruebas de centro, extremos y separación, y paso de eventos al canvas fuera de los controles.

**Regresión (Fase 3):**
- T29–T32 de R1.
- T31b: armar A → cambiar a B → activar B → sin Dharma, desarmado, aviso.
- T31c: pérdida de permiso, ocultar, cerrar o rerender → desarmado.
- T31d: doble entrada con el panel abierto → 0 activaciones.
- T31e: cancelar el selector nativo → 0 gasto.
- T31f: medallón y ranura comparten estado (`aria-pressed` igual).
- T30b: hit-testing de centro, bordes y gap de 8 px, y eventos fuera de los controles llegan al canvas.

### AST-04 · Cooldown estructurado (ALTO · Q-A11 · bloquea Fase 2)
**Evidencia.**
- `action-description.js:267–275` (#22) entrega `cooldown {configured, roundsRemaining, availableAtRound, available}`.
- `action-hud-actions.js:464–490` lo convierte en **texto** del tooltip.
- `describe()` (`:635–683`) devuelve solo `available`, `unavailableReason` y `fields`.
- `controller.js:232–249` no expone `configured`/`roundsRemaining`.

El plan presuponía un dato que no llega, y `action-hud-actions.js` figuraba en «NO tocar».

**Canal declarado (propuesta; requiere autorización acotada, DEC-R2-AST04).** Se hace una **proyección aditiva** en el resultado de `describe()` de `action-hud-actions.js`:
- Campo `structured: Object.freeze({ cooldown: {configured, roundsRemaining, available} | null })`.
- Se copia **del mismo `read`** (`describeAction`) que ya alimenta el tooltip.
- `null` en las rutas sin lectura del motor (atributo sin motor, utilidades, consumibles sin cooldown).

**Restricciones.**
- Sin recalcular reglas.
- Sin parsear textos traducidos.
- Sin cambiar `fields`, el texto del tooltip, el flujo de ejecución ni `action-hud-engine.js`.

El controlador agrega `cooldown` al contexto de la ranura y el Astrolabio aplica `computeAstrolabioCooldownArc` (Fase 1).

**Regresión (Fase 2):**
- **T6c.** Paridad: `structured.cooldown` es deep-equal al subconjunto de `describeAction(...).cooldown` para las mismas entradas.
- **T6d.** Snapshot de `fields` y del tooltip sin cambios antes y después (ninguna aserción existente de `hud-01-*`/`hud-visual` se modifica).
- T6b, T9, T12 y T12b sobre el contexto real.
- **T4d-motor.** Repetir T4d con `describe()` real: el override no cambia `structured`, `fields` ni los argumentos de `service.activate`.

**Si Dirección no autoriza tocar `action-hud-actions.js`:** el arco no se dibuja nunca (D-10 «sin duración calculable») y solo se muestra el candado. Es una degradación documentada, no un PASS de la paridad del arco.

### AST-05 · Nombres por defecto y personalizados (MEDIO · bloquea Fase 2)
**Evidencia.**
- `action-hud-model.js:37–39, 59–68`: `normalizeBankLabel` convierte la ausencia en `defaultBankLabel(index)` («Banco N»).
- `action-hud-storage.js:39–44` persiste esa etiqueta generada en cada escritura.
- Hoy es imposible distinguir un default de una etiqueta explícita igual.

**Corrección.**
- El modelo conserva la ausencia: `bank.label = null` cuando no hay etiqueta explícita, y `bank.labelSource = "default" | "custom"`.
- El default se resuelve **por índice en presentación**: 0 → «Combate», 1 → «Competencias», 2 → «Utilidades» (i18n es/en).
- La escritura persiste `label: null` para defaults.
- `renameBank("")` o «Restablecer nombre» vuelven a `null`.
- Las etiquetas explícitas se preservan **aunque coincidan** con un nombre anterior o default.

**Configuración histórica.** Las etiquetas «Banco N» ya persistidas por normalización **son indistinguibles** de una elección del usuario, así que se **preservan tal cual** (criterio de Codex: no hay heurística). El usuario las restablece con «Restablecer nombre». La consecuencia UX (quien ya usó el HUD sigue viendo «Banco N») queda para Dirección en DEC-R2-AST05.

**Regresión (Fase 2):**
- T17: sin etiqueta → default por índice; con etiqueta → escapada y truncada a 24.
- T17b: histórico con «Banco 1» → se preserva, `labelSource:"custom"`.
- T17c: etiqueta explícita igual al default → se preserva como `custom`.
- T17d: restablecer → `null` y default.
- T17e: ida y vuelta storage → `null` sigue siendo `null`.
- T18 y T19 sin cambios.

Toca `action-hud-model.js`/`action-hud-storage.js` (#15) solo en la normalización de etiquetas, con tests nuevos. Las aserciones existentes no se modifican; si alguna fija «Banco N» como persistido, se reporta para ack antes de cambiarla.

### AST-06 · Accesibilidad a escala mínima (MEDIO · Q-A8 · bloquea la aceptación de Fase 2 y la UAT)
**Evidencia.** `geometria.json:66–92`: ajustes y visibilidad miden 38 × 38. A escala 0,5 quedan en 19 × 19, con centros a 22 px (menos que el mínimo AA de 24 × 24, WCAG 2.5.8).

**Corrección sin mover el arte.**
- La **superficie efectiva** de cada control es una caja transparente centrada de `max(38, ⌈24 / s⌉)` px lógicos, de modo que mida ≥ 24 px CSS a la escala efectiva `s`.
- Si dos superficies efectivas se solapan, se aplica la **excepción de espaciado de 2.5.8**: círculos de 24 px centrados sin intersección. Si tampoco se cumple, una **alternativa equivalente accesible**: los mismos comandos en el panel de ajustes del medallón y por atajo (Alt+H).
- El medallón (57 × 57 → 28,5 px) cumple AA.
- AAA (44 px) no es objetivo de este lote; queda declarado.

**Estados textuales.**
- Cada ranura tiene un nombre accesible.
- `aria-disabled` y `aria-describedby` → motivo del bloqueo (`availability.humanReason`).
- El cooldown restante va en texto accesible («Enfriamiento: 2 de 3 rondas»), no solo como arco.
- El medallón tiene `aria-pressed` (Dharma armado), `aria-expanded` y `aria-controls` (panel).
- El foco se recupera tras el rerender, por `data-slot-index`.
- La navegación alternativa al arrastre es la asa con flechas + Enter (T28).
- El contraste del texto y del foco visible se mide sobre las 3 familias.

**Un candado puramente visual no acredita accesibilidad.**

**Regresión.**
- **T28b** (Fase 1 puro, posible): `astrolabioHitTarget(scale)` ≥ 24 px CSS para ajustes, visibilidad y medallón en s ∈ {0,5; 1; 1,3}.
- Fase 2: T28, T30 y una matriz de accesibilidad estructural (roles/ARIA por estado).
- UAT (AST-07): pasada con lector de pantalla.

### AST-07 · UAT vinculante (ALTO · Q-A5 · bloquea el cierre de Fase 4)
La UAT pasa de «matriz descriptiva» a **gates explícitos**, ejecutados en Foundry real y aislado (PLAT-01A, nunca un mundo de producción). Los dobles no certifican el despacho de teclado, foco ni macros. Cada fila es **PASS/FAIL/BLOCKED** con versión de Foundry, SHA y evidencia. **Ningún BLOCKED pasa a PASS por excepción documental.**

| # | Contexto | HUD | Macro/acción nativa |
| --- | --- | --- | --- |
| U1 | Visible, ranura asignada y aplicable | 1 | 0 |
| U2 | Visible, ranura vacía | 0 | 1 (macro del número) |
| U3 | Oculto | 0 | 1 |
| U4 | Desactivado (`actionHudEnabled=false`) | 0 | 1 |
| U5 | Sin actor válido | 0 | según el núcleo |
| U6 | Observer | 0 | según el núcleo |
| U7 | Escribiendo en un formulario/chat | 0 | sin activación accidental (el carácter se escribe) |
| U8 | Alt+H con el HUD oculto | reabre | sin acción de ranura; el foco no queda atrapado |
| U9 | Alt+1/2/3 con el HUD visible / oculto | cambia banco / 0 | 0 / cambia página de hotbar |
| U10 | `[`/`]` con el HUD visible / oculto | cicla banco / 0 | 0 / orden de objetos del canvas |
| U11 | Bindings reasignados en «Configurar controles» | según el binding nuevo | la tecla vieja vuelve al núcleo |

**Dharma real:**
- D1: armar en el medallón → el selector nativo abre en la siguiente activación del mismo personaje.
- D2: cancelar → 0 gasto.
- D3: armar en A y cambiar a B → sin Dharma en B.
- D4: Escape con el panel abierto o con el selector nativo.
- D5: lector de pantalla sobre una ranura bloqueada, el cooldown, el medallón y la recuperación de foco.

**Roles.** Owner, GM y Observer, con 3 personajes (físico, mágico, híbrido) más uno neutral si se dispone. Se usa una **macro de control** en la hotbar para observar el despacho nativo, junto con cancelación del arrastre, cambio de personaje durante el arrastre y el armado.

**Preparar el procedimiento: GO documental condicionado. Ejecutar: BLOCKED** hasta la autorización de Dirección.

### AST-08 · Integridad del paquete (ALTO · Q-A7 · bloquea empaquetado y publicación; no bloquea Fase 1)
D-12 sigue siendo un **PR independiente de MASTER**, previo al release y fuera de las fases del HUD. Reemplaza el punto 2–4 del check D-12 de R1:
1. **Construcción reproducible.** `build-package.mjs --sha <commit>` lee los bytes **del árbol Git del commit fijado**: `git ls-tree -r <sha>` + `git cat-file blob`, nunca el working tree. Si el SHA no se indica o no resuelve, falla.
2. **Igualdad exacta.** Las entradas normalizadas del ZIP son **iguales** al manifiesto runtime esperado (no basta un superconjunto). Se rechazan duplicados, rutas ambiguas (`..`, absolutas, `\`, mayúsculas/minúsculas colisionantes), archivos inesperados y dependencias ausentes.
3. **Allowlist completa.** Incluye todo lo que `system.json` y las plantillas o estilos referencian hoy (entrypoint `esmodules`, `styles`, `languages`, `packs` si aplica, `templates/**`, `assets/**` en uso), no solo lo del Astrolabio.
4. **El test prueba el ZIP real.** `tests/release-package-contents.test.mjs` construye el ZIP en un directorio temporal y lo inspecciona. Comprueba:
   - manifiestos y entrypoint;
   - Handlebars, scripts, estilos y `lang`;
   - los 37 assets del Astrolabio con su SHA-256;
   - las dependencias runtime previas;
   - la **ausencia** de `docs/design/**`, de las 9 PNG de `referencia/`, de `MT-HUD-Interactivo.html`, de ZIP anidados, de actas y de `tools/qa/`.
   
   Casos RED: archivo sobrante, recurso ausente, ZIP anidado, contenido divergente del commit (bytes del working tree ≠ blob).
5. **Registro.** SHA del código, SHA-256 del ZIP, tamaño e inventario en el handoff. **No sube nada.** Release y adjunto: solo Juan/Bauti (D-11).

### AST-09 · Representación del apilado (BAJO · no bloquea)
Se corrige la condición 1 de R1. #15 y #22 **no** son una cadena: son ramas paralelas con ancestro común `ee7ed4d`, y #23 las reúne.
```
#15 HUD-01 ──────────┐
                     ├── #23 HUD-VISUAL ── #25 Astrolabio (plan)
#22 HUD-ENGINE-API ──┘
develop dd9a226 ── #26 Fase 1 (e148910) ── #27 Fase 1 R2
```
#26/#27 parten de `develop` y no dependen de #15/#22/#23. El orden de integración recomendado por Dirección no cambia.

### Respuestas Q-A1…Q-A11 incorporadas
| Q | Codex | Dónde queda |
| --- | --- | --- |
| Q-A1 | CAMBIO | AST-01 |
| Q-A2 | CAMBIO | AST-02 (T15a–f) |
| Q-A3 | OK | R2.1 (comparación visual) |
| Q-A4 | CAMBIO | AST-03 (B-07a–e resueltos) + AST-06 |
| Q-A5 | CAMBIO | AST-02 + AST-07 (U1–U11) |
| Q-A6 | OK | T27 obligatorio: clic sin desplazamiento → no abre ficha, no ejecuta, 0 escrituras; arrastre válido → 1; bloqueado → 0. Abrir ficha queda diferido. |
| Q-A7 | CAMBIO | AST-08 |
| Q-A8 | CAMBIO | AST-06 |
| Q-A9 | OK | Capas: función pura (SVG), plantilla (estructura), `_onRender` (inserción DOM/listeners locales), motor (reglas). T7b/T7c en #27. En Fase 2 se suma T7d: 2 HUD montados + rerender consecutivo → sin nodos ni listeners duplicados ni referencias a instancias previas. T9/T32: cero efectos de juego (preferencias, consumos, Dharma, sockets, notificaciones, tiradas, tarjetas). |
| Q-A10 | CAMBIO | T4d en #27 (puro) + T4d-motor en Fase 2 (AST-04) |
| Q-A11 | CAMBIO | R2.2 (pruebas por fase) |

### R2.1 · Comparación visual (Q-A3, adoptada)
- **Geometría lógica:** 0 px de desviación respecto de `geometria.json`.
- **Orden de pintura:** coincidencia exacta.
- **Condiciones de captura:** 1280 × 400, escala 1, DPR 1.
- **Métrica:** CIEDE2000. Un píxel queda fuera de tolerancia si **ΔE00 > 3**.
- **Límite por captura:** **≤ 0,5 %** de píxeles fuera de tolerancia (≤ 2 560 px).
- **Cobertura:** 9/9 capturas obligatorias.
- **Entorno fijado:** navegador (Chromium de Playwright, versión registrada), fuentes, datos, animaciones desactivadas (`prefers-reduced-motion` + sin transiciones), fondo y rasterización.

Las diferencias aprobadas (p. ej. placas DEC-07 frente a Q–P de la maqueta) se excluyen con **regiones declaradas antes** de ejecutar. Un elemento ausente, un icono equivocado o una pieza desplazada es **FAIL** aunque el global quede bajo el 0,5 %. El análisis va en un script reproducible versionado con la evidencia. **El umbral ΔE00 = 3 es recomendación de QA y requiere ratificación de Dirección (DEC-R2-VIS).**

### R2.2 · Pruebas por fase (Q-A11, reemplaza la tabla «Fases tras R1»)
| Fase | Pruebas |
| --- | --- |
| 0 | Contratos, decisiones, límites y ownership. |
| 1 | T1–T7, T4b–d, T6b, T22–T23 (#26) + T4d, T7b–c, T20p–T21p (#27) + T28b (hit-target puro, si se autoriza). |
| 2 | T8–T12, T12b, T6c–d, T4d-motor, T7d, T17–T19 (+T17b–e), T33–T34, T37, 9 capturas (R2.1), accesibilidad estructural. |
| 3 | T13–T16 (T15a–f), T20–T32 (T20b–h, T30b, T31b–f), T35–T36, T38, concurrencia, cancelación, identidad Dharma. |
| 4 | UAT U1–U11 y D1–D5 en Foundry real (BLOCKED hasta autorización). |
| D-12 | PR independiente con prueba del ZIP real (AST-08). |

Los RED distinguen **DEFECTO** reproducido de **AUSENCIA**. Un error de importación no basta como demostración.

### Decisiones nuevas para Dirección (no se resuelven unilateralmente)
- **DEC-R2-AST04.** Autorizar el toque acotado de `action-hud-actions.js` (solo la proyección aditiva `structured.cooldown` en `describe()`). Si no se autoriza, no hay arco.
- **DEC-R2-AST05.** Las etiquetas «Banco N» históricas se preservan (sin heurística) y se ofrece «Restablecer nombre».
- **DEC-R2-VIS.** Ratificar ΔE00 > 3 / 0,5 % / 2 560 px.
- **DEC-R2-ID.** Las funciones del Astrolabio exigen id de documento de 16 alfanuméricos (formato `randomID` de Foundry). `isValidDocumentId` de #15 acepta `[A-Za-z0-9_-]{1,64}`. Se propone mantener el estricto en la subclave de layout; un actor con id fuera del formato no persiste layout y usa el default sin error.

### Estado
`DELTA_R2_READY_FOR_PREVENTIVE_QA` (documental). Fases 2–4: **NO-GO** hasta el PASS preventivo de este delta y la autorización de Dirección. Sin merges, sin `main`, sin release.

---

## Delta R2.1 · Resoluciones de Dirección (20/12/2026)

Fuente: comentarios de Dirección en PR #25 (`issuecomment 7881192721`) y PR #27 (`issuecomment 7881193025`). Son **autorizaciones de alcance**. **No** autorizan merges, publicación ni el comienzo de las Fases 2–4. Las decisiones DEC-R2-* del Delta R2 quedan **resueltas** así:

| Id | Resolución |
| --- | --- |
| ACK T7 (#26) | Se autoriza cambiar exactamente las 2 expectativas del T7 que fijaban el saneado colisionante (`app<script>` → `app_3c_script_3e_-2` y `"onload="x` → `_22_onload_3d__22_x-0`). El sentido y la fuerza de las aserciones se conservan, más T7b/T7c. Hecho en #27 `bdb35c0`/`32e1d49`. |
| DEC-R2-AST04 | **Excepción acotada y futura de Fase 2.** `action-hud-actions.js` solo admite la proyección aditiva de `cooldown` estructurado del **mismo** `describeAction` que lee el tooltip: `configured`, `roundsRemaining`, `available` y **`humanReason`** según el contrato. Prohibido: parsear texto traducido, duplicar el motor, o cambiar disponibilidad, costes, ejecución y handlers. Requiere el PASS preventivo de este delta antes de implementarse. AST-04 actualiza el campo a `structured.cooldown {configured, roundsRemaining, available, humanReason}`, y T6c lo compara con el subconjunto equivalente de `describeAction`. |
| DEC-R2-AST05 | Se preservan **todos** los rótulos históricos guardados, incluido «Banco N». Los defaults Combate / Competencias / Utilidades se aplican **solo** si falta etiqueta explícita. Se agrega un **comando accesible «Restablecer nombre»** por índice: un botón con nombre accesible en el modo configuración y en el panel de ajustes, que no elimina ranuras ni reemplaza personalizaciones en silencio. Tests: legado (T17b), renombrado (T17), reset (T17d), y reset que no toca ranuras (T17f, nuevo). |
| DEC-R2-VIS | **Ratificado** R2.1: raster fijo 1280 × 400, escala 1, DPR 1; navegador, fuentes y datos estables; geometría 0 px y orden de pintura exacto; CIEDE2000 ΔE00 > 3 en ≤ 0,5 % de los píxeles por captura (≤ 2 560 de 512 000); 9/9 capturas. Las regiones intencionales se declaran ex ante. Un componente ausente o desplazado es FAIL independientemente del porcentaje. |
| DEC-R2-ID | Ver el detalle abajo. |

**Detalle de DEC-R2-ID** (para construir la intención de escritura `flags.mtrol.actionHud.layout.<actorId>`):
- Se aceptan **solo** `actor.id` y `user.id` con el patrón `^[A-Za-z0-9]{16}$`. La identidad se captura en `pointerdown` y se revalida en `pointerup`.
- Prohibido usar `actor.uuid`, el UUID del token, un id arbitrario o una concatenación sin validar.
- La persistencia **falla cerrada** con el diagnóstico `ASTROLABIO_LAYOUT_INVALID_IDENTITY` (+ `field`). No hay escritura parcial, y no se impide el render ni la lectura de entradas legadas.
- El payload contiene solo `{x,y,scale,lock}` y no sobrescribe asignaciones (`actors.*`) ni preferencias ajenas (`actionHudEnabled`).
- **Validación en composición** con actores reales y sintéticos de Foundry v14, para evitar falsos rechazos. Un caso incompatible se declara **BLOCKED** y no se inventan IDs.

### Hallazgos de la QA de implementación de #26 (abiertos → corregidos en #27, pendientes de nueva QA)

| Id | Corrección | Evidencia |
| --- | --- | --- |
| AST-F1-01 | `ROOT` con `fileURLToPath`, más un guardrail contra `URL#pathname` en `tests/hud-astrolabio-*`. **Las pruebas en Windows quedan pendientes**: este entorno es Linux. | RED `1208fe1` / GREEN `1229890` |
| AST-F1-03 | `s = min(preferida, (ancho − 8)/1280, alto útil/400)`. La preferencia ya no se multiplica por ancho/1280, así que con espacio para 640 × 200 la escala ≥ 0,5 se conserva. El alto útil es el real entre insets (se elimina el mínimo inventado de 100 px) y el HUD nunca invade las barras. Se agrega `belowMinimum` como diagnóstico. Es una **divergencia deliberada de `place()` de la maqueta**, aprobada por Dirección. | RED: 0,253125 ≠ 0,5 y 0,25 ≠ 0,05 |
| AST-F1-04 | T4d puro completo: 5 casos de override más proyección congelada. | #27 `32e1d49` |
| AST-F1-05 | T20p/T21p puros completos: identidad estricta con diagnóstico, payload limitado a `{x,y,scale,lock}`, revalidación. | #27 `1229890` |

**SHAs para la nueva QA:**
- **#26:** sigue congelado en `e148910` (ningún test de #26 cambia fuera de #27).
- **#27:** BASE `e148910`, RED `bdb35c0` + `1208fe1`, GREEN = HEAD `1229890`. Suite local 2070/2069/0/1.
- **#25:** este delta (HEAD del PR).

---

## Delta R2.2 · Corrección doble gate R3 (20/12/2026)

**Fuentes:**
- Informe de Codex «DOBLE GATE R2 — CHANGES_REQUIRED» sobre #25 `de24957` / #27 `1229890`.
- Decisiones de Dirección del 20/12 (PR #25 `issuecomment 7889147411`).
- Brief MASTER R3.

**Alcance:** exclusivamente A-R2-01…05. Lo que ya tuvo PASS no se toca, y el arte, la geometría, las referencias y el motor no cambian. Donde difieran, **R2.2 prevalece** sobre R2.1, R2 y R1. Las Fases 2–4 siguen en NO-GO.

### A-R2-01 · Persistencia: relectura, deriva y cancelación por bloqueo remoto
Reemplaza el punto 3 y el párrafo «Escrituras acotadas por campo» de AST-01.

**Al iniciar el gesto (`pointerdown`):**
- Se captura `{userId, actorId}` (patrón `^[A-Za-z0-9]{16}$`, `captureAstrolabioLayoutIdentity`).
- Se captura un **snapshot** del layout persistido `{x,y,scale,lock}`, leído del flag del User en ese momento.

**Al confirmar (`pointerup` válido), en orden y sin `await` intermedios innecesarios:**
1. `revalidateAstrolabioLayoutIdentity(capturada, actual)`. Tiene que dar `ok`; si no, se cancela con 0 escrituras.
2. **Relectura** del flag del User actual (`user.getFlag("mtrol", astrolabioLayoutFlagPath(actorId))`), solo de los campos que afecta la operación más `lock`.
3. **Comparación contra el snapshot.**
   - Si `lock` pasó a `true` en otro cliente, se **aborta** con el diagnóstico `ASTROLABIO_LAYOUT_LOCKED_REMOTELY` y se restituye la vista desde la relectura.
   - Si un campo afectado difiere del snapshot (otro cliente lo cambió), se **aborta** con el diagnóstico `ASTROLABIO_LAYOUT_DRIFT {field, expected, observed}`. Se ofrece **«Releer y reintentar»**: la vista se recoloca con lo releído y el usuario repite el gesto. **Nunca se sobrescribe en silencio.**
   - Los campos no afectados no se comparan ni se escriben.
4. Si no hay deriva, **1 escritura granular**: `User#update` solo con las claves punteadas confirmadas (`buildAstrolabioLayoutUpdate`).
5. Si la escritura falla, aparece un error observable, se relee y se re-renderiza.

**Bloqueo activado por otro cliente durante el arrastre:** si se observa `updateUser` con `lock:true` para la misma identidad mientras el estado es `dragging`, el arrastre se **cancela** con 0 escrituras y restitución.

**Cero escrituras** ante: `pointercancel`, `lostpointercapture` sin `pointerup`, cambio de actor, cierre, rerender, `resize`, deriva, bloqueo remoto o identidad inválida.

**Riesgo residual (declarado).** La relectura **no es CAS ni fencing de servidor**. Foundry no ofrece compare-and-set sobre flags de User, así que entre la relectura (paso 2) y la escritura (paso 4) puede colarse otra escritura del mismo usuario desde otro cliente. Una carrera en esa ventana se resuelve como «última escritura recibida» para ese campo. Lo que reduce el riesgo:
- la ventana es mínima (sin `await` entre la comparación y el `update`);
- los campos son disjuntos por operación;
- los otros campos nunca se escriben.

El riesgo **no se elimina**. Corresponde a Codex fijar la cobertura y el riesgo residual aceptable.

**Contratos nuevos (Fase 3):**
- **T20i.** Deriva: el snapshot tiene `x=0.2`; un remoto escribe `x=0.7`; el `pointerup` local da 0 escrituras, `ASTROLABIO_LAYOUT_DRIFT {field:"x"}`, la vista se recoloca en 0.7 y aparece la oferta de reintento.
- **T20j.** Bloqueo remoto: durante `dragging` llega `updateUser` con `lock:true` → cancelación, 0 escrituras y restitución. Si en lugar de eso se detecta en la relectura del `pointerup` → `ASTROLABIO_LAYOUT_LOCKED_REMOTELY` y 0 escrituras.
- **T20k.** Sin deriva en los campos afectados, pero con `scale` cambiada remotamente: la posición se escribe (1 escritura, solo `x,y`) y `scale` remota se preserva.

T20f (R2) queda subsumido por T20k.

**Partes puras ya en #27:** identidad, revalidación estricta, ruta y payload. La comparación de deriva será una función pura nueva, `compareAstrolabioLayoutDrift(snapshot, reread, fields)`, de Fase 3.

### A-R2-02 · Dharma FAIL-CLOSED (reemplaza el punto 2 de AST-03; corrige T31b, T31c, T31e y D3)
**Política (Dirección 20/12):** ante cualquier incoherencia, se cancela el **armado y la activación completa**. Nunca se ejecuta sin Dharma de manera inesperada.

1. **Estado transitorio único.** `dharmaArmed = null | { actorUuid, userId, armedAt }`. Lo comparten el panel del medallón y la ranura `BURN_DHARMA`, en el mismo controlador, sin duplicar la ejecución.
2. **Consumo.**
   - Si coinciden `actorUuid === actor.uuid`, `userId === game.user.id` y el permiso `OWNER` sigue vigente: `service.activate(..., {dharma:true})` → `_onPrepareDharma` → selector nativo. **El gasto ocurre solo tras la confirmación de dados** y las validaciones vigentes del motor (sin cambios en el motor).
   - Si **no** coinciden (armado en A y activación en B, permiso perdido, usuario distinto): la **activación completa se cancela**. Hay 0 tiradas, 0 consumos (MP/Dharma/usos), 0 tarjetas de chat y 0 avances de turno o cooldown. Se muestra el aviso `MTROL.ActionHud.Warn.DharmaCancelledIdentity`.
3. **Evidencia transitoria anti-gesto accidental.**
   - Al invalidar se guarda `dharmaInvalidated = { reason, actorUuid, at }` (solo en memoria, nunca persistido).
   - La **siguiente** activación de ranura del mismo usuario se **absorbe**: no ejecuta, muestra el aviso y limpia `dharmaInvalidated`. Así, el gesto que el usuario había pensado «con Dharma» no se reinterpreta como una acción ordinaria.
   - `dharmaInvalidated` se limpia sin efectos por un **Escape** explícito, al volver a abrir el panel del medallón o al rearmar.
   - **No hay expiración por tiempo**: así no depende de relojes y es determinista en las pruebas.
4. **Cancelación del selector nativo.** Equivale a una invalidación: desarmado, 0 tiradas, 0 consumos, 0 tarjetas, 0 avances. `_onPrepareDharma` y su UI nativa no se modifican; el HUD solo observa el resultado (cancelado/confirmado) que ya devuelve el flujo.
5. **Invalidación por cambio de actor, ocultar, cerrar, borrar el actor o cambio de usuario.** Mismo tratamiento que en el punto 3: desarmado más `dharmaInvalidated`.
6. **Se conservan:** el medallón como disparador, el panel externo de R2/AST-03, `BURN_DHARMA` y `aria-pressed` sincronizado.

**Tests corregidos (Fase 3):**
- **T31b.** Armar en A, cambiar a B y activar una ranura de B: 0 llamadas a `service.activate`, 0 tiradas, tarjetas, consumos y avances (espías), aviso visible, `dharmaArmed=null`, `dharmaInvalidated.reason="ACTOR_CHANGED"`. La siguiente activación también se absorbe; la que viene después ejecuta normalmente.
- **T31c.** Pérdida de permiso, ocultar, cerrar o rerender con el armado activo: desarmado más `dharmaInvalidated` y 0 efectos. Un rerender **sin** cambio de identidad **no** invalida, porque el estado vive en el controlador.
- **T31e.** Cancelar el selector nativo: 0 tiradas, 0 consumos, 0 tarjetas, 0 avances, desarmado.
- **T31g (nuevo).** Armar en A y activar en A con confirmación de dados: **exactamente un** consumo de Dharma y una tirada (consumo único).

### A-R2-03 · Cooldown: proyección exacta (corrige AST-04 / T6c)
Proyección aditiva en `describe()` de `action-hud-actions.js`. Es la **excepción acotada de Fase 2** autorizada por Dirección y solo se implementa tras el PASS preventivo:
```
structured.cooldown = {
  configured:      read.cooldown.configured,
  roundsRemaining: read.cooldown.roundsRemaining,
  available:       read.cooldown.available,
  humanReason:     read.availability.humanReason   // de availability, no de cooldown
}
```
- `read` es el **mismo** resultado de `describeAction` que alimenta el tooltip. Si no hay `read` (rutas sin lectura del motor) → `structured.cooldown = null`.
- No se parsea texto traducido, no se duplica el motor y no se cambian disponibilidad, costes, ejecución ni handlers.

**Consumo en el Astrolabio:** se reutilizan las funciones puras ya existentes de Fase 1 (`astrolabio-gauges.js`), sin lógica nueva:
- `cooldownDashOffset(structured.cooldown)` → arco o `null`.
- `resolveSlotOverlay({ empty, cooldown: structured.cooldown, availability: { allowed: description.available, humanReason: structured.cooldown?.humanReason ?? null } })` → `empty | cooldown | lock | none`.

**T6c (corregido):** para cada ranura con `read`, se comprueba que
- `structured.cooldown.configured/roundsRemaining/available` sea deep-equal a `read.cooldown.{configured, roundsRemaining, available}`, y
- `structured.cooldown.humanReason === read.availability.humanReason`.

También comprueba que el `overlay` del contexto sea igual a `resolveSlotOverlay(...)` con esas entradas. T6d (snapshot de `fields` y tooltip sin cambios) se mantiene.

### A-R2-04 · Accesibilidad (reemplaza la «Corrección sin mover el arte» de AST-06)
La solución principal **no** son superficies superpuestas. Se conservan el arte y la geometría.

1. **Visibilidad.** Alt+H (keybinding existente, reasignable) es la alternativa funcional del control de visibilidad.
2. **Ajustes.** Se agrega el **keybinding reasignable** `mtrol.actionHudSettings`, registrado con `game.keybindings.register`.
   - **Sin binding por defecto.** No reemplaza ni comparte ningún control reservado de Foundry: por T15c/T15d no se agrega un default nuevo en conflicto. El usuario lo asigna en «Configurar controles».
   - Abre el panel de ajustes con el foco en su primer control.
   - Además, el panel de ajustes es **alcanzable por Tab** desde el HUD: el orden es pestañas → ranuras → medallón → ajustes → visibilidad.
3. **Operación completa por teclado.** Todo control del HUD es un `<button>` (o tiene `role` equivalente) con nombre accesible, `aria-pressed` o `aria-expanded` según corresponda, y foco visible sobre las 3 familias. Tab y Shift+Tab recorren los controles, Enter y Espacio activan, Escape cierra los paneles. Nada depende solo del puntero.
4. **Etiquetas y estados.** Los de AST-06 (`aria-disabled`/`describedby` con `humanReason`, cooldown en texto, `aria-pressed`/`expanded`/`controls`).
5. **Hit-testing documentado (sin agrandar superficies por superposición).** Tabla de tamaños efectivos y espaciado a s ∈ {0,5; 1; 1,3} para ajustes, visibilidad y medallón, con su evidencia:

| Control | Lógico | A 0,5 | Centros a 0,5 | Acceso alternativo |
| --- | --- | --- | --- | --- |
| Ajustes | 38 × 38 | 19 × 19 | 22 px | keybinding `actionHudSettings` + Tab |
| Visibilidad | 38 × 38 | 19 × 19 | 22 px | Alt+H + Tab |
| Medallón | 57 × 57 | 28,5 × 28,5 | — | Tab + Enter |

   Por debajo de 24 px, el cumplimiento **no se apoya** en una excepción genérica de WCAG 2.5.8. Se acredita con la alternativa funcional equivalente (teclado y lector de pantalla), que debe quedar documentada con evidencia.
6. **Pruebas.**
   - **T28c.** Hit-testing de centro, bordes y gap a 0,5, 1 y 1,3 sobre la caja real: no hay intercepción cruzada y fuera de los controles los eventos llegan al canvas.
   - **T28d.** Recorrido completo por Tab y activación por teclado de **todas** las funciones del HUD, incluidos ajustes, visibilidad, medallón y ranuras.
   - **T28e.** `actionHudSettings` sin default y sin conflicto con los reservados (cruce con T15d).
   - **UAT D5 ampliado.** Lector de pantalla (NVDA o el disponible) sobre ajustes y visibilidad a 0,5, además de lo de AST-07.
7. **Criterio.** Si persiste una función inaccesible por teclado o lector de pantalla, la aceptación de Fase 2 y la UAT quedan **BLOCKED** (no PARTIAL ni PASS).

### A-R2-05 · UAT (actualiza AST-07)
U1–U11 y D1–D5 siguen siendo **gates obligatorios**. D3 cambia y se desdobla:

| # | Caso | Resultado exigido |
| --- | --- | --- |
| D1 | Armar en el medallón, activar en el mismo personaje y confirmar los dados | Selector nativo; **un** consumo de Dharma, **una** tirada, **una** tarjeta (consumo único) |
| D2 | Armar, activar y **cancelar** en el selector nativo | Cancelación total: 0 tiradas, 0 consumos, 0 tarjetas, 0 avances; desarmado |
| D3a | Armar en A, **cambiar a B** y activar en B | Cancelación total de la acción en B + aviso; 0 tiradas, consumos, tarjetas y avances |
| D3b | Tras D3a, siguiente activación | Absorbida (evidencia transitoria), sin ejecución; la que sigue a esa ejecuta normalmente |
| D3c | Armar en A y revocar el permiso OWNER desde el GM | Cancelación total y desarmado |
| D4 | Escape con el panel abierto o con el selector nativo | Como en R2 (local / nativo) |
| D5 | Lector de pantalla | Ranura bloqueada, cooldown, medallón, ajustes y visibilidad a 0,5, y recuperación del foco |

**Registro.** Se registran por separado cancelación (D2), cambio de actor (D3a/b), pérdida de permiso (D3c) y confirmación con consumo único (D1). Cada uno lleva PASS/FAIL/BLOCKED, versión de Foundry, SHA y evidencia (capturas del chat y del recurso Dharma antes y después). **Ningún BLOCKED pasa a PASS por excepción documental.** La ejecución sigue BLOCKED hasta autorización.

### Matriz de cierre R2.2
| Id | Corrección | Contratos | Fase |
| --- | --- | --- | --- |
| A-R2-01 | Snapshot + relectura + deriva → abortar con diagnóstico/reintento; cancelación por bloqueo remoto; sin CAS (declarado) | T20i, T20j, T20k | 3 |
| A-R2-02 | Fail-closed total + evidencia transitoria anti-gesto; selector y gasto solo tras confirmación | T31b, T31c, T31e (corregidos), T31g, D1–D3c | 3 / 4 |
| A-R2-03 | Proyección exacta (`humanReason` ← `availability`), reutiliza `cooldownDashOffset`/`resolveSlotOverlay` | T6c (corregido), T6d | 2 |
| A-R2-04 | Alt+H + keybinding reasignable de ajustes sin default + Tab completo; hit-testing documentado; sin superficies superpuestas | T28c, T28d, T28e, D5 | 2 / 4 |
| A-R2-05 | D3 → D3a/b/c de cancelación total; registro separado; U1–U11/D1–D5 obligatorios | U1–U11, D1–D5 | 4 |

**Fase 1 R3 (#27):** B-R2-01…04, con RED `5adc2fc`, GREEN = HEAD `f410489` y BASE `e148910`. Ver el brief de #27.

**Estado:** `DELTA_R2.2_READY_FOR_PREVENTIVE_QA`. Sin merges, sin `main`, sin release. Fases 2–4: NO-GO.

---

## Delta R2.3 · Cierre de Gate A (20/12/2026)

**Fuente:** el doble dictamen R3 de Codex. En Gate B, la Fase 1 dio PASS sobre #27 `f410489`. En Gate A, el Delta R2.2 sobre `d7b2ab7` quedó en CHANGES_REQUIRED, y el brief de Dirección «Cierre Fase 1 y Delta R2.3» lo acota a tres hallazgos.

**Alcance:** este delta es solo documental y se limita a A-R3-01, A-R3-02 y A-R3-03, más la UAT D3d–D3f. Lo que ya tuvo PASS no cambia. Donde difiera de R2.2, prevalece R2.3. Las Fases 2–4 siguen en NO-GO.

### A-R3-01 · Dharma con selector asíncrono: revalidación post-`_onPrepareDharma`
Complementa A-R2-02.

`_onPrepareDharma` abre el selector nativo, que es **asíncrono**. Mientras el usuario elige los dados pueden cambiar el actor controlado, el permiso o el estado del controlador. Por eso:

1. **Intento identificado.** Al armar se crea `intent = { intentId, userId, actorUuid, actorId, armedAt }`. El `intentId` es un contador del controlador, por instancia (nunca a nivel de módulo).
2. **Antes de llamar a `_onPrepareDharma`** se aplican las validaciones de A-R2-02: mismo usuario, mismo actor, OWNER e intento vigente.
3. **Después de que `_onPrepareDharma` resuelve con dados confirmados, y antes del handler de la acción** (`service.activate` → handler nativo), se revalida **en el mismo tick** y sin `await` intermedio:
   - `game.user.id === intent.userId` (usuario original);
   - el actor controlado actual tiene `uuid === intent.actorUuid` (actor original);
   - `actor.testUserPermission(game.user, "OWNER")` sigue en `true` (OWNER vigente);
   - `controller.intent?.intentId === intent.intentId` (el intento sigue vigente y no fue reemplazado ni rearmado);
   - no hubo invalidación durante la espera, es decir, `controller.invalidations` no registró un evento con `at > intent.armedAt` para ese `intentId`.
4. **Si falla cualquier condición:**
   - se cancela **toda la acción**: no se llama al handler, y hay 0 tiradas, 0 gastos, 0 tarjetas, 0 avances y 0 cambios de cooldown;
   - se limpia **solo la preparación de ese intento** (la selección de dados devuelta por el selector y `intent` si sigue siendo el mismo `intentId`);
   - se registra la evidencia de invalidación (A-R3-02) con `reason`;
   - se muestra un aviso.

   No se toca ningún otro intento ni otra preparación.
5. **A→B→A.** Volver al actor original durante la espera **no** revalida: el cambio a B ya registró una invalidación para ese `intentId`, así que la condición «sin invalidación durante la espera» falla y se cancela todo. La identidad final coincide, pero eso no basta.
6. **Sin cambios en el motor.** `_onPrepareDharma`, el selector nativo y el gasto (que ocurre solo dentro del handler, tras confirmar) quedan intactos. El HUD agrega las comprobaciones antes y después de la llamada, pero no la modifica.

**Tests (Fase 3):**
- **T31h.** Mientras el selector espera hay un cambio A→B: el selector resuelve «confirmado», pero el handler recibe 0 llamadas y hay 0 tiradas, gastos, tarjetas y avances. La preparación del intento se limpia, `reason = "ACTOR_CHANGED_DURING_PROMPT"` y aparece el aviso.
- **T31i.** Durante la espera hay pérdida de OWNER (el GM revoca), o una secuencia A→B→A. En los dos casos el handler recibe 0 llamadas con los mismos oráculos de cero efectos (`reason = "PERMISSION_LOST_DURING_PROMPT"` / `"INVALIDATED_DURING_PROMPT"`). Además, un segundo intento armado después en A **no** queda afectado por la limpieza.

### A-R3-02 · Absorción de gestos: estados y transiciones explícitos
Reemplaza el punto 3 de A-R2-02.

**Estado del controlador** (en memoria, por instancia y ligado al usuario; nunca persistido):

| Estado | Significado |
| --- | --- |
| `IDLE` | Sin intento de Dharma ni evidencia pendiente. |
| `ARMED(intent)` | Hay un intento vigente de `intent.userId` sobre `intent.actorUuid`. |
| `PROMPTING(intent)` | `_onPrepareDharma` está en curso para ese intento (A-R3-01). |
| `INVALIDATED(evidence)` | Hubo una invalidación. `evidence = { userId, intentId, reason, actorUuid, at }`. Absorbe la **primera** activación posterior. |

**Transiciones:**

| Desde | Evento | Hacia | Efecto |
| --- | --- | --- | --- |
| `IDLE` | Armar (medallón / `BURN_DHARMA`) | `ARMED` | `intent` nuevo, `aria-pressed=true` |
| `ARMED` | Desarmar explícito (el mismo control) | `IDLE` | Sin evidencia: la cancelación es consciente |
| `ARMED` | Activación válida (A-R2-02 OK) | `PROMPTING` | Se llama a `_onPrepareDharma` |
| `ARMED` | Activación inválida (otro actor/usuario, sin OWNER) | `INVALIDATED` | **La activación afectada no ejecuta nada** (0 efectos) + aviso |
| `ARMED` | Cambio de actor, ocultar, cerrar, borrar el actor, pérdida de OWNER, cambio de usuario | `INVALIDATED` | 0 efectos + aviso |
| `PROMPTING` | Selector cancelado | `INVALIDATED` | 0 efectos (A-R2-02 §4) |
| `PROMPTING` | Confirmado y revalidación A-R3-01 OK | `IDLE` | El handler ejecuta **una** vez (consumo único) |
| `PROMPTING` | Confirmado y revalidación A-R3-01 FALLA | `INVALIDATED` | 0 efectos, limpieza del intento |
| `INVALIDATED` | **Primera** activación de ranura del mismo usuario, sin intervención consciente | `IDLE` | **Absorbida**: no ejecuta nada, aviso «acción anterior cancelada», se limpia la evidencia |
| `INVALIDATED` | Escape (con foco en el HUD o en su panel) | `IDLE` | Limpia la evidencia y no ejecuta nada |
| `INVALIDATED` | Reapertura consciente del panel del medallón | `IDLE` | Limpia la evidencia; el panel abre sin rearmar |
| `INVALIDATED` | Rearme explícito | `ARMED` | Limpia la evidencia y crea un `intent` **nuevo** (nunca se reactiva el invalidado) |
| `IDLE` | Activación de ranura | `IDLE` | Ejecución normal sin Dharma |

**Garantías conservadas:**
- La activación afectada por la invalidación no ejecuta nada.
- La primera activación posterior sin intervención consciente se absorbe.
- La **segunda** activación posterior ejecuta normalmente, porque desde `IDLE` sigue la regla de la última fila.
- Escape, la reapertura consciente o el rearme limpian la evidencia.
- La evidencia está ligada a `userId`: si otro usuario controla el HUD en el mismo cliente, no se aplica (y la limpia).
- **Un intento invalidado nunca se reactiva**: el `intentId` no se reutiliza.
- Activaciones por teclado y por clic pasan por la misma transición.

**Tests corregidos:**
- **T31b.** A queda `ARMED` y se cambia a B, lo que lleva a `INVALIDATED(reason ACTOR_CHANGED)` con aviso, sin activación.
  1. La 1.ª activación en B **se absorbe**: 0 llamadas a `service.activate` y 0 efectos. El estado queda `IDLE`.
  2. La 2.ª activación en B **ejecuta normalmente sin Dharma**: una llamada con `dharma:false`.
  
  Variante: si la activación en B ocurre mientras sigue `ARMED` (sin cambio de actor previo detectado), **esa** es la activación afectada. No ejecuta, pasa a `INVALIDATED`, la siguiente se absorbe y la posterior ejecuta.
- **T31j (nuevo).** Desde `INVALIDATED`, cada salida (Escape, reapertura del panel, rearme) limpia la evidencia. Tras Escape, la siguiente activación ejecuta. El rearme produce un `intentId` distinto y el anterior queda sin efecto.

### A-R3-03 · Cooldown ausente con `availability` válida
Complementa A-R2-03.

Existen respuestas válidas de `describeAction` con `availability` pero sin `cooldown` estructurado: rutas sin `gates.cooldown` y lecturas parciales. La proyección queda así:
```
structured.cooldown = read?.cooldown
  ? { configured, roundsRemaining, available, humanReason: read.availability?.humanReason ?? null }
  : null;
structured.availability = { allowed: description.available,
                            humanReason: read?.availability?.humanReason ?? description.unavailableReason ?? null };
```
- Con `cooldown = null` se llama a `resolveSlotOverlay({ empty, cooldown: null, availability: structured.availability })` (función ya existente). Si `allowed === false`, el resultado es **candado sin arco ni contador**, con motivo `humanReason` o, si falta, `description.unavailableReason`. Si no, `none`.
- No se modifica el motor ni se parsea el tooltip. `description.unavailableReason` ya existe en el resultado de `describe()` y no es texto derivado del tooltip.

**T6e (nuevo, Fase 2):**
1. `read` con `availability` y sin `cooldown` → `structured.cooldown === null`, overlay `lock`, `arc === null`, `counter === null` y `reason === read.availability.humanReason`.
2. Lo mismo con `humanReason` ausente → `reason === description.unavailableReason`.
3. `allowed === true` sin cooldown → overlay `none`.
4. Snapshot de `fields`/tooltip sin cambios (T6d).

### UAT · D3d–D3f (se suman a A-R2-05)
**Oráculo común ante una invalidación: «cero efectos».** El delta antes/después debe ser 0 en todo esto:
- **Tiradas:** ningún `Roll` evaluado y ninguna animación de dados.
- **Gastos:** Dharma, MP y usos sin cambio en el documento.
- **Tarjetas:** ningún `ChatMessage` nuevo.
- **Avances:** turno y ronda sin cambio, sin consumo de acción.
- **Cooldown:** `roundsRemaining`/`availableAtRound` sin cambio.

La evidencia por caso es el chat, los recursos Dharma/MP, el Combat Tracker y el estado de cooldown, capturados antes y después.

| # | Caso | Resultado exigido |
| --- | --- | --- |
| D3d | Armar en A y activar; **con el selector abierto**, cambiar a B; confirmar dados | Cancelación total (cero efectos) + aviso; la siguiente activación se absorbe |
| D3e | Armar en A y activar; con el selector abierto, el GM **revoca OWNER** en A; confirmar | Cancelación total (cero efectos) + aviso |
| D3f | Armar en A y activar; con el selector abierto, cambiar **A→B→A**; confirmar | Cancelación total (cero efectos): volver a A no revalida |

Siguen obligatorios U1–U11 y D1–D5 (con D3a–D3c). Cada fila se registra PASS/FAIL/BLOCKED con evidencia. La ejecución sigue BLOCKED hasta autorización.

### Matriz de cierre R2.3
| Id | Corrección | Contratos | Fase |
| --- | --- | --- | --- |
| A-R3-01 | Revalidación tras `_onPrepareDharma` y antes del handler (usuario, actor, OWNER, intento vigente, sin invalidación durante la espera); A→B, pérdida de OWNER y A→B→A cancelan todo; limpieza solo del intento afectado | T31h, T31i, D3d–D3f | 3 / 4 |
| A-R3-02 | Máquina `IDLE`/`ARMED`/`PROMPTING`/`INVALIDATED` con transiciones explícitas; afectada = nada, 1.ª posterior absorbida, 2.ª normal; salidas conscientes; evidencia por usuario; sin reactivación | T31b (corregido), T31j, D3a/D3b | 3 / 4 |
| A-R3-03 | `structured.cooldown = null` con `availability` válida; candado sin arco con `humanReason` o `unavailableReason`; sin motor ni parseo | T6e | 2 |

**Estado:** `DELTA_R2.3_READY_FOR_PREVENTIVE_QA`. Sin merges, sin `main`, sin `system.json`, sin release.

---

## Delta R2.4 · Fase 3 Dharma y UAT (21/12/2026)

**Fuente.** Codex hizo la QA preventiva de R2.3 sobre `9ebc3ad`:
- **Fase 2:** `PREVENTIVE_QA_PASS`.
- **Fases 3–4:** `CHANGES_REQUIRED`.

Dirección emitió el brief «Delta R2.4 + preparación Fase 2» (21/12).

**Alcance.** Solo documental. Corrige **únicamente** A-R4-01…04 y no toca nada que ya tenga PASS (Fase 1 integrada en `develop@17d0f18`, Fase 2 con PASS preventivo). Donde R2.4 difiera de R2.3, prevalece R2.4. Las Fases 3–4 siguen en NO-GO.

### Hallazgo de lectura de código (base de A-R4-02)
Sobre #23 `4fbdd77` (`scripts/ui/hud/action-hud-actions.js`, `scripts/sheets/actors/personaje-sheet.js`):

1. **Almacén compartido por `actionKey`.**
   - `sheet._mtrolPreparedDharmaSpends` es un `Map` con clave `actionKey` (`item:<id>` / `attribute:<attr>`), creado en `_installDharmaBurnControls` (l. 1351–1352).
   - Lo comparten **la hoja** (botón nativo) y **el HUD**. El HUD llega con un control sintético `createSyntheticDharmaControl` (actions l. 89) y un evento `createSyntheticDharmaPrepareEvent` (l. 101), cuyo botón sintético tiene siempre `disabled:false`.
2. **`_onPrepareDharma`** (hoja l. 1434–1468):
   - Primero hace `_updatePreparedDharmaState(actionKey, null)`, que **borra** cualquier preparación previa de esa clave, incluida una legítima de la hoja.
   - Después hace `await selectDharmaSpendForRoll(...)`, que es el selector nativo asíncrono.
   - Al volver hace `_updatePreparedDharmaState(actionKey, context)` **sin comprobar** si mientras tanto empezó otra preparación de la misma clave.
   - Consecuencia: **un selector antiguo que resuelve tarde sobrescribe una preparación posterior**.
3. **Lectura y limpieza en los handlers.**
   - `_onRollAtributo` (l. 1952–1971) y `_executeCompetenciaRoll` (l. 2258+) leen el gasto con `_getPreparedDharmaSpend(event)` (l. 1964 / 2348).
   - En `finally` limpian **la clave entera**: l. 1970 / 2362 / 2389 / 2403.
   - En `_executeCompetenciaRoll` la lectura (l. 2348) ocurre **después** de varios `await` con efectos posibles: `selectCompetenceExecutionMode` y `prepareCompetenceModeIntent` (l. 2301–2303), `declareOppositionResponse` (l. 2328).
4. **Ruta HUD (`activate`, actions l. 307–350).**
   - Secuencia: `prepareDharma` → `await sheet._onPrepareDharma(...)` → comprueba `sheet._getPreparedDharmaSpend(event)` → `sheet[resolved.method](event)`.
   - Entre esa comprobación y la lectura efectiva del handler hay `await` intermedios (punto 3).

### A-R4-01 · Intentos de Dharma: id único, invalidación irreversible y sin timestamps
Reemplaza el mecanismo «`invalidations` con `at > armedAt`» de A-R3-01 y el `intentId` como contador de A-R3-01 §1.

1. **`intentId` único.** Se genera con `foundry.utils.randomID(16)` al armar. Nunca se reutiliza ni se deriva del reloj ni de un contador reiniciable.
2. **Registro de invalidación irreversible.**
   - El controlador mantiene `invalidatedIntents`, un conjunto por instancia (no a nivel de módulo) de los `intentId` invalidados.
   - Un id que entra **no sale nunca** mientras viva el controlador.
   - Ninguna transición lleva de `INVALIDATED` a `ARMED/PROMPTING` con el mismo id.
3. **Transición explícita `PROMPTING → INVALIDATED`.** Mientras `state = PROMPTING(intent)`, estos eventos pasan a `INVALIDATED(evidence)` y agregan `intent.intentId` a `invalidatedIntents` **en el mismo handler del evento**, de forma síncrona:
   - cambio de actor controlado;
   - pérdida de OWNER (`updateActor` con `ownership` o `updateUser`);
   - cambio de usuario;
   - ocultar, cerrar o borrar el actor.
4. **Descarte de resoluciones tardías.** Cuando `_onPrepareDharma` resuelve, la continuación **sigue** solo si se cumplen todas estas condiciones:
   - `state.kind === "PROMPTING"`;
   - `state.intent.intentId === intentId` (el id capturado al llamar);
   - `!invalidatedIntents.has(intentId)`;
   - las comprobaciones de identidad de A-R3-01 §3: usuario, actor original y OWNER.
   
   En cualquier otro caso es una **resolución tardía**: se descarta, se limpia **solo** la preparación de ese intento (A-R4-02) y hay cero efectos.
5. **Independencia de timestamps.** Ninguna decisión usa `Date.now`, `armedAt` ni el orden temporal. `armedAt` queda **solo como dato de evidencia** para la UAT (A-R4-04).
6. **A→B→A.** El paso a B dispara el punto 3 y el `intentId` queda invalidado. Volver a A no cambia nada, porque la invalidación es irreversible y la resolución se descarta por el punto 4.

**T31i (regresión ampliada, Fase 3).** Variantes con **reloj constante** (`Date.now` fijo y el mismo `armedAt` para todo):
- A→B→A durante `PROMPTING` → resolución descartada. Cero efectos: el handler recibe 0 llamadas, 0 tiradas, 0 gastos, 0 tarjetas, 0 cooldown y 0 avances.
- Pérdida de OWNER durante `PROMPTING` → igual.
- Invalidación seguida de un rearme inmediato con el mismo `Date.now` → el intento nuevo tiene **otro** `intentId` y la resolución tardía del primero se descarta sin tocar el segundo.
- `invalidatedIntents` conserva el id tras cualquier transición posterior.

### A-R4-02 · Preparación nativa compartida: frontera por intento
**Objetivo.** Un selector antiguo no puede sobrescribir una preparación legítima posterior, ni del HUD ni de la hoja. Cada intento es dueño de su preparación y la limpieza es selectiva. La revalidación va inmediatamente antes del **consumo efectivo**. Se mantienen sin cambios las reglas, `selectDharmaSpendForRoll` y su UI.

**Diseño propuesto (Fase 3, requiere autorización de alcance):**
1. **Clave con dueño.**
   - El control sintético del HUD lleva `dataset.mtrolDharmaIntent = intentId`.
   - La hoja calcula la clave del almacén con `_preparedDharmaKey(control)`: `actionKey` si no hay intento (la ruta nativa de la hoja **no cambia**) y `${actionKey}#${intentId}` si lo hay.
   - Así, la preparación del HUD **no comparte entrada** con la de la hoja ni con otro intento.
2. **Generación por clave.**
   - `_onPrepareDharma` registra `gen = ++this._mtrolDharmaPrepareGen[key]` antes del `await`.
   - Al volver, escribe solo si `this._mtrolDharmaPrepareGen[key] === gen`. Si no, descarta.
   - Esto corrige también la carrera nativa (dos clics rápidos en la hoja).
3. **Sin borrado ajeno.** `_onPrepareDharma` deja de limpiar la entrada de otra clave: el `_updatePreparedDharmaState(actionKey, null)` inicial se aplica solo a **su** clave. Las preparaciones de la hoja (`actionKey`) y de otros intentos (`#otro`) se conservan.
4. **Limpieza selectiva.** Los `finally` de `_onRollAtributo` y `_executeCompetenciaRoll` limpian `_preparedDharmaKey(control)`, no `actionKey` entero. El HUD, ante una invalidación o una resolución tardía, limpia **solo** `${actionKey}#${intentId}`.
5. **Revalidación inmediatamente antes del consumo efectivo.** Se agrega un punto de control fail-closed en la hoja: `_assertDharmaIntent(event)`. Es la **primera sentencia** de `_onRollAtributo` y de `_executeCompetenciaRoll` cuando el control trae `mtrolDharmaIntent`, es decir, antes de cualquier `await` con efectos (l. 2301–2328).
   - Llama al callback de revalidación que aporta el control sintético (`control.mtrolRevalidate()`). El HUD lo implementa con A-R4-01 §4.
   - También exige que exista la entrada `${actionKey}#${intentId}`.
   - Si falla, lanza `MTROL_DHARMA_INTENT_INVALID` y el handler no hace nada: 0 tiradas, gastos, tarjetas, avances y cooldown.
   - Además, `_getPreparedDharmaSpend(event)` con intento devuelve **solo** la entrada de ese intento.
   - Sin intento (hoja nativa), el comportamiento es idéntico al actual.
6. **Ruta HUD.** `activate` mantiene la comprobación previa (A-R3-01) y pasa el control con intento.

**Archivos que requerirían cambios en Fase 3 (se pide autorización de alcance; no se tocan antes):**

| Archivo | Cambio acotado | Hoy |
| --- | --- | --- |
| `scripts/sheets/actors/personaje-sheet.js` | `_preparedDharmaKey`, generación por clave en `_onPrepareDharma`, limpieza selectiva en los `finally` (l. 1970/2362/2389/2403), `_assertDharmaIntent` como primera sentencia de `_onRollAtributo`/`_executeCompetenciaRoll`. Sin cambios en reglas, fórmula, selector ni gasto. | «NO tocar» (§3.2) |
| `scripts/ui/hud/action-hud-actions.js` | `createSyntheticDharmaControl` con `mtrolDharmaIntent` + `mtrolRevalidate`; `prepareDharma`/`activate` con limpieza selectiva. | Excepción AST-04 solo para la proyección de Fase 2 |
| `scripts/ui/hud/action-hud-controller.js` | Máquina de A-R3-02 + `invalidatedIntents` + `intentId`. | En alcance de Fase 3 |
| `tests/hud-astrolabio-dharma-*.test.mjs` (nuevos) | T31b/h/i/j/k + regresiones nativas de la hoja. | — |

No se tocan `scripts/rolls/**` (`selectDharmaSpendForRoll`, `dharma-spend-service`) ni `scripts/runtime/**`.

**Regresiones nuevas (Fase 3):**
- **T31k (dos intentos consecutivos sobre la misma acción).**
  1. El intento 1 abre el selector y queda pendiente. Se invalida y se rearma: el intento 2 abre el selector para el mismo `actionKey`.
  2. El intento 2 resuelve primero (gasto 2) y después el 1 resuelve tarde (gasto 1).
  3. Resultado esperado: entrada `#2` = gasto 2, entrada `#1` inexistente, y el handler del intento 2 lee gasto 2. Una sola tirada y un solo gasto.
  
  Orden inverso (el 1 resuelve antes que el 2): el 1 se descarta por la invalidación y el 2 queda intacto.
- **T31l (preparación ajena conservada).** La hoja prepara `actionKey` (nativo, gasto N). El HUD prepara e invalida su intento sobre el mismo `actionKey`. Resultado: la entrada nativa sigue con gasto N y la del intento no existe.
- **T31m (nativa, sin HUD).** Doble clic rápido en el botón de la hoja: la resolución tardía del primero no pisa al segundo. La ruta nativa sin intento es idéntica al comportamiento actual (snapshot de `_getPreparedDharmaSpend`).
- **T31n (punto de control fail-closed).**
  - Intento invalidado entre `activate` y el handler → `MTROL_DHARMA_INTENT_INVALID`, 0 llamadas a `selectCompetenceExecutionMode`/`declareOppositionResponse`, cero efectos.
  - Intento válido → exactamente una tirada y un gasto.

### A-R4-03 · D3a/D3b y T31b unificados
Reemplaza el T31b de R2.3 y la UAT D3a/D3b.

| Caso | Estado previo | Evento | Transiciones | Activación 1 | Activación 2 | Activación 3 |
| --- | --- | --- | --- | --- | --- | --- |
| **1 · Cambio de actor ya observado** | `ARMED(A)` | Se observa el cambio A→B (hook de control) **antes** de activar | `ARMED → INVALIDATED(ACTOR_CHANGED)` en el hook, con aviso | **Absorbida**: 0 efectos, aviso, `→ IDLE` | **Normal** sin Dharma (`dharma:false`), 1 ejecución | — |
| **2 · Cambio detectado al activar** | `ARMED(A)` sin cambio observado (p. ej. el control de B se resolvió en el mismo tick) | Activación en B | La activación 1 **es la afectada**: `ARMED → INVALIDATED(ACTOR_CHANGED_AT_ACTIVATION)`, cancelada | **Cancelada**: 0 efectos, aviso | **Absorbida**: 0 efectos, `→ IDLE` | **Normal** sin Dharma, 1 ejecución |

**Efectos.** «0 efectos» significa 0 llamadas a `service.activate`, 0 tiradas, 0 gastos, 0 tarjetas, 0 cooldown y 0 avances. Ningún caso aplica Dharma en B. En los dos casos, Escape, la reapertura consciente o el rearme desde `INVALIDATED` limpian la evidencia (T31j).

**T31b** se divide en T31b-1 (caso 1) y T31b-2 (caso 2), con espías por activación. **UAT:** D3a = caso 1 y D3b = caso 2, con las mismas columnas.

### A-R4-04 · UAT D3d–D3f con evidencia verificable
Completa la tabla de R2.3.

**Registro obligatorio por corrida (planilla de evidencia):**
- **Identidad:** `game.user.id`, actor controlado (`id`, `uuid`) y `actor.testUserPermission(user,"OWNER")`.
- **Intento:** `intentId` y `state.kind`.
- **Momentos:** **antes** de armar, **durante** el selector (con el diálogo abierto) y **después** de resolver.
- **Preparaciones:** claves presentes en `sheet._mtrolPreparedDharmaSpends` de A (y de B), antes y después. Se verifica que la del intento **desaparece** y que una preparación nativa de la hoja (`actionKey`), si se preparó como control, **se conserva**.
- **Oráculo de cero efectos:**
  - número de `ChatMessage` (antes/después);
  - `system.recursos.dharma` y MP de A y B;
  - usos del ítem;
  - `roundsRemaining`/`availableAtRound` de la acción;
  - `combat.turn`/`combat.round` y consumo de acción;
  - Rolls evaluados (log `MTROL`).
- **Lectura de esos campos:** con un snippet de solo lectura en la consola del cliente bajo prueba, que entrega Fase 4. No escribe ni modifica nada.

| # | Caso | Evidencia específica | PASS | FAIL | BLOCKED |
| --- | --- | --- | --- | --- | --- |
| D3d | Selector abierto, A→B, confirmar | Identidades antes/durante/después; `intentId` en `invalidatedIntents`; entrada `#intentId` ausente; nativa conservada | Cero efectos + aviso; la siguiente activación absorbida | Cualquier efecto, Dharma aplicado o preparación ajena perdida | Entorno sin 2 actores propios o sin consola |
| D3e | Selector abierto, el GM revoca OWNER, confirmar | `OWNER` true → false durante; `intentId` invalidado | Cero efectos + aviso | Cualquier efecto | Sin GM disponible para revocar |
| D3f | Selector abierto, **A→B→A** explícito (registrar los dos cambios con hora local), confirmar | Tres lecturas de identidad (A, B, A); `intentId` invalidado en el paso a B y que sigue invalidado al volver a A | Cero efectos | Ejecución tras volver a A | No se puede alternar el control durante el diálogo |

**Regla de veredicto.** PASS solo con todas las evidencias. FAIL ante cualquier efecto observado o evidencia contradictoria. BLOCKED si falta entorno o capacidad de observación, y **nunca** se convierte en PASS por excepción documental. Siguen obligatorios U1–U11 y D1–D5. La ejecución sigue BLOCKED hasta autorización.

### Matriz de cierre R2.4
| Id | Corrección | Contratos | Fase |
| --- | --- | --- | --- |
| A-R4-01 | `intentId` único (`randomID`), `invalidatedIntents` irreversible, `PROMPTING → INVALIDATED` síncrono, descarte de resoluciones tardías, sin timestamps | T31i ampliado (reloj constante, A→B→A, rearme) | 3 |
| A-R4-02 | Clave con dueño `${actionKey}#${intentId}`, generación por clave, sin borrado ajeno, limpieza selectiva, `_assertDharmaIntent` como primera sentencia del handler; archivos listados; **autorización de alcance pedida** | T31k, T31l, T31m, T31n | 3 |
| A-R4-03 | Casos 1 y 2 con estados, transiciones y efectos; T31b-1/2 = D3a/D3b | T31b-1, T31b-2, D3a, D3b | 3 / 4 |
| A-R4-04 | Planilla de evidencia (identidad, `intentId`, antes/durante/después, preparaciones propia/ajena, oráculo cero efectos) y criterios PASS/FAIL/BLOCKED por caso | D3d, D3e, D3f | 4 |

**Decisión pedida a Dirección (DEC-R2.4-SCOPE).** Autorizar para Fase 3 el cambio acotado en `scripts/sheets/actors/personaje-sheet.js` descrito en A-R4-02, además de `action-hud-actions.js`/`action-hud-controller.js`. Si no se autoriza, no hay manera de impedir desde el HUD que un selector antiguo sobrescriba la entrada compartida. En ese caso, la alternativa fail-closed es **deshabilitar Quemar Dharma desde el HUD**, conservando la ruta de la hoja.

**Estado:** `DELTA_R2.4_READY_FOR_PREVENTIVE_QA`. Sin merges, sin `main`, sin release.

## Delta R2.5 · A-R4-02 · revalidación tras cada espera (24/12)
Fuente: QA preventiva de Codex sobre `ffdbdda`, publicada en PR #25 (comentario 8041868313). Estado de cierre: A-R4-01, A-R4-03 y A-R4-04 **CLOSED en diseño** (no se tocan). A-R4-02 **PARTIAL · P1**: claves y limpieza selectivas correctas, pero el punto de control de A-R4-02 §5 sólo se exigía al entrar al handler. Este delta corrige **solo** esa brecha. Prevalece sobre A-R4-02 §5 y T31n de R2.4; el resto de A-R4-02 (clave con dueño, generación por clave, sin borrado ajeno, limpieza selectiva) se conserva tal cual.

### Brecha
En `_executeCompetenciaRoll` (hoja, `ffdbdda`) hay esperas entre la entrada y el consumo:
- `await selectCompetenceExecutionMode(item)` (l. 2301);
- `await prepareCompetenceModeIntent(...)` (l. 2303);
- `await fromUuid(...)` del token de la oposición (l. 2326);
- `await declareOppositionResponse(...)` (l. 2328), que es un efecto;
- después se lee el gasto con `_getPreparedDharmaSpend(event)` (l. 2348).

La validez al entrar no prueba validez al declarar ni al consumir.

### A-R4-02 §5 (reemplazo) · Punto de control en cada frontera
`_assertDharmaIntent(event, phase)` se exige, cuando el control trae `mtrolDharmaIntent`, en estas fronteras:

| Fase | Dónde | Por qué |
| --- | --- | --- |
| `entry` | Primera sentencia de `_onRollAtributo` y `_executeCompetenciaRoll` (se conserva la guarda de R2.4) | Invalidación entre `activate` y el handler |
| `after-mode` | Inmediatamente después de `selectCompetenceExecutionMode` y de `prepareCompetenceModeIntent` | La espera de modalidad puede durar lo que dure el diálogo |
| `before-declare` | Inmediatamente antes de `declareOppositionResponse`, después de resolver el token | Primer efecto: si falla aquí, cero declaraciones |
| `before-consume` | Inmediatamente antes de `_getPreparedDharmaSpend(event)` y antes de pasar el gasto a la tirada | El gasto sólo se lee con el intento vigente |

En `_onRollAtributo` (sin esperas intermedias) bastan `entry` y `before-consume`.

En cada frontera se verifica, de forma síncrona y sin `await` entre la comprobación y el paso siguiente:
- el usuario que armó el intento es `game.user`;
- el Actor original (id y uuid capturados al armar) es el actor del handler;
- `actor.testUserPermission(user, "OWNER")` sigue siendo verdadero;
- el `actionKey` del control coincide con el de la acción ejecutada;
- el intento vigente es el mismo `intentId`, no está en `invalidatedIntents` y el HUD sigue en `PROMPTING`/`EXECUTING` de ese intento (callback `control.mtrolRevalidate()`, A-R4-01 §4);
- existe la preparación propia `${actionKey}#${intentId}`.

Si una comprobación falla:
- se lanza `MTROL_DHARMA_INTENT_INVALID`;
- no hay efectos posteriores (tirada, gasto, tarjeta, avance, cooldown);
- **nunca** se lee la preparación nativa `actionKey` (gasto N) como sustituto de la del intento (H);
- si falló antes de `before-declare`, hay **cero** declaraciones de oposición;
- la limpieza borra **solo** `${actionKey}#${intentId}` y conserva N y cualquier otro intento (I2).

Si la invalidación ocurre **después** de una declaración ya emitida, la declaración no se revierte desde el HUD: queda como efecto ya producido de una acción que se cancela sin tirada ni gasto, igual que hoy cuando el usuario cancela tras declarar. Esto se registra en la evidencia de UAT (A-R4-04) y no se presenta como cero efectos.

Sin intento (botón nativo de la hoja), el comportamiento es idéntico al actual: ninguna de estas fronteras se evalúa.

### T31n (reemplazo) · Matriz de espera retenida
Fixture: usuario U con OWNER sobre A, acción K, preparación nativa N en `K` y preparación HUD H en `K#I`. Se completa el selector, pasan `activate` y la guarda `entry`. Una promesa controlada retiene la espera indicada.

| Caso | Espera retenida | Invalidación durante la espera | Esperado |
| --- | --- | --- | --- |
| T31n-1 | `selectCompetenceExecutionMode` | Revocar OWNER | `MTROL_DHARMA_INTENT_INVALID` en `after-mode`; 0 declaraciones, 0 tiradas, 0 gastos; N intacta; `K#I` ausente |
| T31n-2 | `selectCompetenceExecutionMode` | A→B→A | Igual que T31n-1 (el intento quedó invalidado en B) |
| T31n-3 | `fromUuid` del token | Revocar OWNER | Falla en `before-declare`; 0 declaraciones |
| T31n-4 | `fromUuid` del token | A→B→A | Igual que T31n-3 |
| T31n-5 | `declareOppositionResponse` (ya emitida) | Invalidar antes de leer el gasto | Falla en `before-consume`; 1 declaración registrada, 0 tiradas, 0 gastos; N no se lee |
| T31n-6 | — (control) | Ninguna | Una ejecución, una tirada y un gasto H |
| T31n-7 | Concurrencia | Abrir el selector I1, invalidarlo, rearmar I2 sobre A/K; resolver I2 y por último I1 | I2: una ejecución y gasto de I2; I1 descartado sin efectos; N intacta |
| T31n-8 | Concurrencia, orden inverso | Igual que T31n-7 pero I1 resuelve antes que I2 | I1 descartado; I2 intacto y ejecuta una vez |
| T31n-9 | Ruta nativa | Botón de la hoja sin intento, con las mismas esperas | Comportamiento idéntico al actual (snapshot); ninguna frontera nueva evaluada |

Los espías cuentan llamadas a `declareOppositionResponse`, `Roll.evaluate`, gasto de Dharma, `ChatMessage.create`, cooldown y avance de turno.

### Alcance
Sin cambios respecto de DEC-R2.4-SCOPE: hoja acotada (`_preparedDharmaKey`, generación por clave, limpieza selectiva y ahora `_assertDharmaIntent` en las cuatro fronteras), `action-hud-actions.js`, `action-hud-controller.js` y tests T31k–n. Sin cambios en reglas, fórmulas, `selectDharmaSpendForRoll`, `scripts/rolls/**`, `scripts/runtime/**` ni motor de combate o Trade.

Antecedentes de Dirección sobre ese alcance: 22/12 «dejar la guarda y cerrar en Fase 3»; GO F3 del 23/12 con el cambio mínimo en `personaje-sheet.js`; V145-CLOSURE-03 del 24/12 lo considera viable sujeto a este dictamen. Mientras no haya PASS de este delta, F3D/F3E siguen sin habilitar y Quemar Dharma desde el HUD sigue deshabilitado (guarda F2-H6).

### Matriz de cierre R2.5
| Id | Corrección | Contratos | Fase |
| --- | --- | --- | --- |
| A-R4-02 | `_assertDharmaIntent` en `entry`, `after-mode`, `before-declare` y `before-consume`, con identidad, OWNER, `actionKey`, intento vigente y preparación propia; sin sustituir H por N; limpieza solo del intento | T31k, T31l, T31m, T31n-1…9 | 3 |

**Estado:** `DELTA_R2.5_READY_FOR_INCREMENTAL_QA`. Solo documental. Sin merges, sin `main`, sin release.

## Delta R2.6 · A-R4-02 · segunda comprobación antes del despacho y declaración ya emitida (24/12)
Fuente: QA preventiva de Codex sobre `4f50382`, publicada en PR #25 (comentario 8043169433). Estado: Q1 **P1**, Q2 **P1**, Q3 ampliación de la matriz. A-R4-01, A-R4-03 y A-R4-04 siguen **CLOSED** y no se reabren. Este delta **completa** R2.5: se conservan sus fronteras `entry`, `after-mode` y `before-declare`, la frontera `before-consume`, las seis verificaciones, el error `MTROL_DHARMA_INTENT_INVALID`, la limpieza solo de `K#I` y la regla de no sustituir H por N. Prevalece sobre R2.5 donde lo amplía. Los números de línea corresponden a develop `7e2d030`.

### Q1 · Frontera `before-dispatch` (P1)
En `_executeCompetenciaRoll` (`personaje-sheet.js`), el gasto se lee en `_getPreparedDharmaSpend(event)` (l. 2348). Después se espera `adjudicateLevelDifferenceModifier(...)` (l. 2350–2352). Una invalidación durante esa espera deja H leído y listo para despacharse. Se agrega la frontera **`before-dispatch`**:

| Fase | Dónde | Regla |
| --- | --- | --- |
| `before-consume` (R2.5) | Inmediatamente antes de `_getPreparedDharmaSpend(event)` | Se conserva |
| `before-dispatch` (nueva) | Después de la última espera (`adjudicateLevelDifferenceModifier`) y del chequeo de GM/MP, **inmediatamente antes del despacho efectivo de cada rama** | Sin `await` entre la comprobación y el despacho |

La frontera se aplica en dos ramas:
- **Rama de oposición** (`turnGuard.reactive || actionDefinition.requiresOpposition`): la comprobación va **antes** de leer o crear `attemptId` en `_mtrolOppositionAttempts`. Si falla, no queda ningún intento de ejecución nuevo ni obsoleto: no se escribe en el mapa y no se llama a `attachDefenseRollForActor` ni a `createPendingActionFromCompetencia`.
- **Rama directa**: la comprobación va inmediatamente antes de `resolverCompetencia(...)`.

Si `before-dispatch` falla:
- se lanza `MTROL_DHARMA_INTENT_INVALID`;
- el gasto leído se descarta (era solo una lectura: no hay débito);
- se limpia solo `K#I` con `_updatePreparedDharmaState(actionKey#intentId, null)`, que no toca N;
- no hay tirada, MP, Dharma, tarjeta, cooldown ni avance de turno.

En `_onRollAtributo` (l. 1964–1969) no hay espera entre la lectura y el despacho, así que `before-consume` alcanza; `before-dispatch` coincide con ella y no se duplica.

Las seis verificaciones (usuario, Actor original, OWNER, `actionKey`, intento vigente y no invalidado, preparación propia `K#I`) son las mismas en todas las fronteras.

### Q2 · Declaración ya emitida: salida segura (P1)
`declareOppositionResponseAuthoritative` (`action-engine.js` l. 1147–1252) persiste `responseDeclaration`. Una declaración distinta posterior falla con `RESPONSE_ALREADY_DECLARED`, y la misma declaración repetida (mismo ítem, capacidad y modo) no vuelve a persistirse. Si el intento se invalida **después** de declarar (T31n-5):

1. **Se conserva la declaración.** El cliente nunca la borra ni la modifica.
2. **Se detiene todo lo posterior:** tirada, MP, Dharma, cooldown y turno, con `MTROL_DHARMA_INTENT_INVALID` en `before-consume` o `before-dispatch`.
3. **Se informa al usuario** con un aviso específico: «La respuesta quedó declarada. Volvé a ejecutarla desde el HUD o la hoja, o pedile al GM que resuelva la oposición». No se presenta como «sin efectos».
4. **Relectura por id tras un ACK incierto.** Si `declareOppositionResponse` devolvió null, lanzó una excepción o la invalidación ocurrió con la respuesta en vuelo, el HUD no supone nada. Relee la oposición por `pendingActionId` (caché sincronizada por `receivePendingActionSync` o `requestPendingActionsForActor`) y decide el aviso según exista o no `responseDeclaration`.
5. **Reanudación explícita autorizada.** La misma respuesta se vuelve a activar con un **intento nuevo** I2 (o con el botón nativo). Esa activación pasa todas las fronteras y vuelve a llamar a `declareOppositionResponse` con el mismo ítem, capacidad y modo. El motor la trata como ya existente y no la redeclara: cero persistencias nuevas de `responseDeclaration`. Después se despacha `attachDefenseRollForActor` una sola vez, con un único gasto de I2.
6. **Si el usuario ya no puede responder** (perdió OWNER o el actor cambió), la oposición se resuelve solo por las vías nativas autorizadas que ya existen: el Primary GM con `decideResponseAttempt` o `clearPendingAction`, y la resolución normal de la oposición. El HUD no agrega una vía nueva.
7. **Escalamiento.** Si la QA considera insuficientes las vías nativas del punto 6, el caso se eleva a Dirección antes de ampliar el alcance. Este delta no agrega rutas de motor.

### Q3 · Matriz T31n (ampliación)
Se conservan T31k–m y T31n-1…9, con ambos órdenes I1/I2 y el selector nativo N concurrente. Se agregan los siguientes casos, todos de diseño (sin runtime) y con los mismos espías:

| Caso | Espera retenida | Invalidación | Esperado |
| --- | --- | --- | --- |
| T31n-10 | `adjudicateLevelDifferenceModifier` (después de leer el gasto) | Revocar OWNER | Falla en `before-dispatch`; sin `attemptId` nuevo; 0 tiradas, 0 MP, 0 Dharma; `K#I` ausente; N intacta |
| T31n-11 | `adjudicateLevelDifferenceModifier` | A→B→A | Igual que T31n-10 |
| T31n-12 | `prepareCompetenceModeIntent` | Revocar OWNER / A→B→A | Falla en `after-mode`; 0 declaraciones |
| T31n-13 | `declareOppositionResponse` en vuelo, con ACK incierto | Invalidar durante la espera | Relectura por id; declaración conservada si existe; 0 tiradas, 0 MP, 0 Dharma, 0 cooldown, 0 turno; aviso específico |
| T31n-14 | Reanudación tras T31n-5 | Intento nuevo I2 sobre la misma respuesta | 0 persistencias nuevas de `responseDeclaration`; 1 `attachDefenseRollForActor`; 1 gasto de I2; 0 gastos de I1 |
| T31n-15 | Reanudación tras reconexión del cliente | Recarga y rearmado de I2 | Igual que T31n-14; sin reutilizar I1 |
| T31n-16 | Usuario sin OWNER tras declarar | — | El HUD no reanuda; la oposición queda para las vías del GM (`decideResponseAttempt` o `clearPendingAction`); 0 efectos del HUD |
| T31n-17 | Rerender del mismo Actor entre armado y ejecución | Ninguna | El intento sigue vigente; 1 ejecución y 1 gasto |
| T31n-18 | Control de unicidad | Doble activación de I2 | 1 ejecución y 1 cobro: la segunda queda absorbida por el estado del intento (A-R3-02) |

### Alcance (sin cambios)
El alcance autorizado por Dirección sigue siendo `personaje-sheet.js` (fronteras, generación por clave, limpieza selectiva y aviso), `action-hud-actions.js`, `action-hud-controller.js` y los tests. Quedan fuera las reglas, las fórmulas, el selector nativo, `selectDharmaSpendForRoll`, `scripts/rolls/**`, `scripts/runtime/**` y el motor de combate (incluido `action-engine.js`, que solo se lee). F3D/F3E y Quemar Dharma desde el HUD siguen bloqueados hasta el PASS preventivo y un nuevo GO de ejecución.

### Matriz de cierre R2.6
| Id | Corrección | Contratos |
| --- | --- | --- |
| A-R4-02 Q1 | Frontera `before-dispatch` tras la última espera, en cada rama, antes de crear o leer `attemptId` | T31n-10, T31n-11 |
| A-R4-02 Q2 | Declaración conservada, todo lo posterior detenido, aviso, relectura por id, reanudación idempotente con intento nuevo y vías nativas del GM | T31n-5, T31n-13…16 |
| A-R4-02 Q3 | Matriz ampliada (todas las esperas, OWNER, A→B→A, reconexión, rerender, unicidad) | T31n-10…18 |

**Estado:** `DELTA_R2.6_READY_FOR_PREVENTIVE_QA`. Solo documental. Sin código, merges, `main` ni release.
