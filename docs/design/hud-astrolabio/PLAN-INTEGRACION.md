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
