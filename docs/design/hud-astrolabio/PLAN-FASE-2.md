# HUD Astrolabio · Plan de ejecución Fase 2 (presentación)

Fecha: 2026-12-21 · Emisor: Claude MASTER.

**Estado:** `PHASE_2_PLAN_READY_FOR_HUMAN_GO`. Codex dio `PREVENTIVE_QA_PASS` a la Fase 2 en su QA de R2.3, pero no se ejecuta nada sin GO humano expreso.

Normativa: PLAN-INTEGRACION.md (cuerpo + Delta R1…R2.4); prevalece el delta más reciente.

## 1. Dependencias verificadas (21/12)
| Ref | SHA | Estado | Lo que aporta a Fase 2 |
| --- | --- | --- | --- |
| `develop` | `17d0f18` | Fase 1 integrada (52 archivos, CI 50647851122 2078/0) | Funciones puras: geometría, colocación, tema/proyección, barras, cooldown/overlay, SVG, escritura de layout; los 37 assets |
| #15 HUD-01 | `2eb8e65` | Draft; Gate 1 PASS; runtime pendiente | `MtrolActionHudApp`, controller, model, storage, keybindings, guard, theme, i18n, plantilla y CSS |
| #22 HUD-ENGINE-API | `5ae2f91` | Draft | `prepareActionEvaluation`, `describeAction` (`cooldown`, `availability`) |
| #23 HUD-VISUAL | `4fbdd77` | Draft, reúne #15+#22 | Tooltip con `describeAction`, `action-hud-actions.js` `describe()` |

**Composición probada sin commit**, con `git merge --no-commit` de #23 sobre `develop@17d0f18` en un worktree temporal: **sin conflictos**, 31 archivos, `npm test` **2176 / 2175 / 0 / 1**. Es la base técnica de la Fase 2.

**Rama propuesta:** `wave3/astrolabio-f2`, que nace del merge (`--no-ff`) de #23 `4fbdd77` sobre `develop@17d0f18`. Va con un PR draft propio hacia `develop`, declarado como apilado sobre #15/#22/#23.

**Orden de integración posterior:** #15 → #22 → #23 → Fase 2. No se rebasa ni se compone #15/#22/#23/#25 en sus ramas, y nada se integra sin autorización (D-11).

## 2. Alcance (exactamente el del brief)
**Incluye:**
- **Render del Astrolabio** con los 37 assets certificados en `assets/ui/hud/astrolabio/` (sin modificarlos).
- **Geometría y referencias:** geometría 1280 × 400 (`astrolabio-geometry.js` ≡ `geometria.json`) y orden de pintura exacto.
- **Bancos y ranuras:** 10 ranuras y 3 bancos (pestañas = bancos, D-02).
- **Temas:** carmesí, violeta o esmeralda según el dominio canónico, `neutral` violeta sin gema, y override visual (D-03/D-05) vía `projectAstrolabioSlots`.
- **Barras HP/MP** (`describeResourceBar`).
- **Estados de ranura:** cooldown (arco + contador real), candado y motivo de indisponibilidad (`resolveSlotOverlay`).
- **Rótulos:** se preservan los históricos (incluido «Banco N»), los defaults Combate / Competencias / Utilidades se aplican solo sin etiqueta explícita, y se agrega el comando accesible **Restablecer nombre** (AST-05/DEC-R2-AST05).
- **Controles accesibles** de visibilidad (botón existente `hideHud` + Alt+H existente) y de ajustes (botón existente `toggleConfig`): botones con nombre accesible, `aria-pressed`/`expanded`, foco visible, orden de Tab y estados textuales (AST-06/A-R2-04 §3–4).
- **Cooldown estructurado**, mediante la excepción AST-04 autorizada en `action-hud-actions.js`: solo la proyección aditiva `structured.cooldown`/`structured.availability` (A-R2-03 + A-R3-03).

**No incluye (Fases 3–4):**
- consumo de Dharma desde el Astrolabio (medallón/panel, máquina de intentos A-R4);
- persistencia real del arrastre (D-04/AST-01);
- reasignación funcional de teclas y keybinding `actionHudSettings` (AST-02/A-R2-04 §2);
- despacho de acciones nuevo y handlers de combate nuevos;
- UAT.

## 3. Archivos afectados
| Archivo | Cambio | Autorización |
| --- | --- | --- |
| `templates/apps/action-hud.html` | Marcado del Astrolabio: contenedor 1280 × 400 escalado, capas en orden de pintura, 3 pestañas, 10 ranuras, barras, overlays, controles. Se conservan todos los `data-action` existentes, ARIA y el contenedor del tooltip. Escapado `{{ }}`, sin `{{{ }}}`. | Plan §3.1 |
| `templates/apps/partials/action-hud-astrolabio-slot.html` (nuevo) | Ranura: icono, placa de tecla, overlay. | Plan §3.1 |
| `styles/ui/action-hud-astrolabio.css` (nuevo) + `@import` en `styles/mtrol.css` | Estilos acotados a `.mtrol-astrolabio`, sin tocar otros selectores; `prefers-reduced-motion`. | Plan §3.1 |
| `scripts/ui/hud/action-hud-app.js` | `_prepareContext` agrega el contexto visual (tema, colocación con `computeAstrolabioPlacement` solo para la vista, barras, overlays). `_onRender` instancia los SVG con `instantiateAstrolabioSvg` + `astrolabioSvgInstanceSuffix` y aplica la escala. **El arrastre y su persistencia no se tocan** (siguen como en #15 hasta la Fase 3). | Plan §3.1 |
| `scripts/ui/hud/action-hud-controller.js` | El contexto de ranura agrega `structured.cooldown/availability`, `overlay` y vitales (lecturas ya disponibles). Sin escrituras nuevas. | Plan §3.1 |
| `scripts/ui/hud/action-hud-actions.js` | **Solo** la proyección aditiva `structured` en `describe()` (A-R2-03/A-R3-03). `fields`, tooltip, disponibilidad, costes, ejecución y handlers no cambian. | Excepción AST-04 (Dirección 20/12) |
| `scripts/ui/hud/action-hud-model.js` + `action-hud-storage.js` | `label:null` + `labelSource`, default por índice en presentación, `resetBankLabel(index)`; la persistencia escribe `null` para los defaults. | AST-05 / DEC-R2-AST05 |
| `scripts/ui/hud/action-hud-i18n.js`, `lang/es.json`, `lang/en.json` | Defaults de pestañas, «Restablecer nombre», estados accesibles (cooldown en texto, motivo). | Plan §3.1 |
| `tests/hud-astrolabio-f2-*.test.mjs` (nuevos) | Matriz §4. | — |
| `tools/qa/astrolabio-visual/` (nuevo, fuera del ZIP por D-12) | Arnés de captura y comparación ΔE00 (§5). | DEC-F2-01 |

**No se tocan:**
- `scripts/actions/**`, `scripts/combat/**`, `scripts/rolls/**`, `scripts/runtime/**`, `scripts/actors/**`;
- `scripts/sheets/**` (la excepción A-R4-02 es de Fase 3 y está pendiente);
- `action-hud-engine.js`, `action-hud-keybindings.js`, `action-hud-key-guard.js`;
- `system.json`, `main`, los 37 assets, `docs/design/hud-astrolabio/` normativo.

## 4. Matriz RED/GREEN
Cada prueba tiene primero un RED que distingue **DEFECTO** de **AUSENCIA** (nunca basta un error de importación), y después el GREEN. Las aserciones existentes de `hud-01-*`/`hud-visual` no se modifican. Si alguna fijara el marcado antiguo, se reporta para ack antes de cambiarla.

| Test | Qué acredita | Fuente |
| --- | --- | --- |
| T8 | Nombres de acción, actor y rótulo `<img onerror>` salen como texto; guardrail sin `{{{` ni `innerHTML` con datos | §6.1 |
| T9 | Render con espías → 0 ejecuciones, `update`, sockets, tiradas, tarjetas, preferencias, Dharma; solo `describeAction` | §6.1 + Q-A9 |
| T10 | Los guards existentes siguen verdes sin cambios (foco/escritura/repetición) | §6.1 |
| T11 | Paridad: clic, tecla y ficha llaman al mismo handler con los mismos argumentos (espías R4/R5) | §6.1 |
| T12, T12b | Overlays: vacío `+`, disponible limpio, candado, arco + contador; nunca dos a la vez | §6.1, D-10 |
| T6c | `structured.cooldown` ≡ `read.cooldown.{configured,roundsRemaining,available}` y `humanReason ← read.availability.humanReason`; overlay = `resolveSlotOverlay(...)` | A-R2-03 |
| T6d | Snapshot de `fields`/tooltip sin cambios | AST-04 |
| T6e | `availability` sin `cooldown` → `structured.cooldown=null`, candado sin arco, motivo `humanReason` o `unavailableReason` | A-R3-03 |
| T4d-motor | T4d con el `describe()` real: el override no cambia `structured`, `fields` ni los argumentos de `service.activate` | AST-04/Q-A10 |
| T7d | 2 HUD montados + rerender consecutivo → sin ids, nodos ni listeners duplicados; sin referencias a instancias previas | Q-A9 |
| T17, T17b–f | Default por índice; histórico «Banco N» preservado; explícita igual al default preservada; Restablecer → `null`; ida y vuelta de storage; reset sin tocar ranuras | AST-05 |
| T18, T19 | Cualquier descriptor en cualquier banco; aislamiento A/B y usuario | D-02 |
| T28, T28c, T28d | Controles con nombre accesible y ARIA; hit-testing de centro/bordes/gap a 0,5/1/1,3; Tab completo y activación por teclado de todo lo visible | AST-06/A-R2-04 |
| T33, T34 | `contextmenu` sin efecto; DnD paleta→ranura y ranura→ranura con `setSlot`/`moveSlot` existentes | D-08 |
| T37 | Las utilidades toman `img` de `UTILITY_DEFINITIONS` (sin rutas nuevas) | D-13 |
| T29 (parcial) | La geometría sigue deep-equal a `geometria.json` con el marcado nuevo | D-07 |
| VIS-01…09 | 9 capturas (3 familias × 3 pestañas) contra `referencia/`: geometría 0 px, orden de pintura, ΔE00 > 3 ≤ 0,5 % (≤ 2 560 px), regiones intencionales declaradas antes | R2.1 / DEC-R2-VIS |

**Gate de Fase 2:** todo GREEN, `npm test` completo, CI del SHA, informe VIS-01…09 reproducible y la accesibilidad estructural completa. Si una función visible no es accesible por teclado o lector de pantalla → **BLOCKED** (A-R2-04 §7).

## 5. Comparación visual (VIS)
- **Arnés:** `tools/qa/astrolabio-visual/harness.html`. Carga la plantilla real y el CSS real con un contexto fijo (3 familias × 3 pestañas, datos deterministas) y la renderiza con Chromium de Playwright (ya disponible) a 1280 × 400, escala 1, DPR 1, animaciones desactivadas.
- **Comparador:** `compare.mjs` hace CIEDE2000 por píxel contra `docs/design/hud-astrolabio/referencia/*.png` y aplica las regiones intencionales declaradas en `regions.json` (p. ej. placas DEC-07 frente a Q–P). Emite un JSON con el porcentaje, el conteo y la geometría por captura.
- **DEC-F2-01 (pide decisión).** Las plantillas son Handlebars y el repo no tiene dependencias npm. Opciones:
  - **(a, recomendada)** `devDependency` `handlebars` con versión exacta, solo para `tools/qa/` y fuera del ZIP (D-12);
  - (b) hacer las capturas solo en Foundry real (Fase 4, BLOCKED);
  - (c) render mínimo propio. Se desaconseja: introduce un riesgo de fidelidad.
- **Dharma en Fase 2 (DEC-F2-02, pide decisión).** El interruptor `toggleDharma` de la barra de #15 no tiene lugar en la geometría (D-07 lo lleva al medallón, Fase 3). Propuesta: en Fase 2 el armado queda disponible **solo** por la ranura utilitaria `BURN_DHARMA` existente, con el mismo handler y sin cambios de flujo. El medallón queda como arte inerte. Así no se pierde capacidad ni se adelanta la Fase 3.

## 6. Criterios de aceptación de Fase 2
1. **Assets y tema:** los 37 assets sin cambios (hash), la geometría y el orden exactos, VIS-01…09 PASS, y el tema según el dominio canónico (override solo visual).
2. **Ranuras y vitales:** 10 ranuras y 3 bancos con rótulos según AST-05; barras HP/MP; overlays correctos; cooldown con datos reales del motor (sin parseo).
3. **Accesibilidad:** completa para lo visible (T28/T28c/T28d).
4. **Ejecución y guards:** cero efectos en render (T9), y paridad de ejecución y guards existentes intactos (T10/T11).
5. **Integración:** suite completa y CI verdes. Sin cambios fuera de los archivos de §3. Sin merges ni release.

## 7. Estimación y entrega
- **Esfuerzo:** 1,5–2 días.
- **Commits:** RED (tests + arnés), GREEN (plantilla/CSS/app/controller/model/actions), informe VIS.
- **Entrega:** PR draft `wave3/astrolabio-f2` con BASE/RED/GREEN/HEAD, CI, matriz cerrada, informe VIS y brief de QA de implementación para Codex.

## 8. Hallazgo de integración AST-INT-01 (P2, bloquea la integración de #25 y el VIS de Fase 2)
**Evidencia.** El CI `pull_request` 50836185533 de #25 (merge con `develop@17d0f18`) da **1 fallo**: `tests/hud-astrolabio-assets.test.mjs:46` (T1, Fase 1) afirma `existsSync("docs/design/hud-astrolabio") === false`, con el mensaje «Fase 1 no agrega docs/design a esta rama». El run `workflow_dispatch` sobre la rama sola (`50836176535`) da verde porque no compone con `develop`.

**Causa.** Esa aserción era un control de alcance **de la rama** de Fase 1, pero quedó integrada como invariante del repo. Choca con #25, que versiona el paquete de diseño (D-12 lo excluye del ZIP, no del repo), y con VIS-01…09, que necesitan `docs/design/hud-astrolabio/referencia/`.

**Corrección propuesta (requiere ack de Dirección y Codex: es un test existente certificado):**
- Reemplazar esa línea por la intención real: la ruta runtime `assets/ui/hud/astrolabio/` no contiene documentos, referencias, HTML ni ZIP (ya cubierto en el mismo test), y ningún archivo runtime referencia `docs/design/` (T1 siguiente, ya existe).
- La exclusión del ZIP queda en AST-08/D-12.
- Va en un PR propio contra `develop`, con RED (CI de la composición #25+develop en rojo) y GREEN.
- No se toca hasta que haya ack.
