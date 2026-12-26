# HUD Astrolabio · Plan de ejecución Fase 3 (interacción)

Fecha: 2026-12-23 · Emisor: Claude MASTER · Riesgo: ALTO (Dharma toca la hoja y el flujo de gasto).

**Estado:** `PHASE_3_PLAN_READY_FOR_GATE`. Es solo preparación. No hay código de Fase 3 en esta rama.

Normativa: `docs/design/hud-astrolabio/PLAN-INTEGRACION.md` (PR #25), cuerpo + Delta R1…R2.4. Prevalece el delta más reciente.

## 1. Base
| Ref | SHA | Estado |
| --- | --- | --- |
| Fase 2 (#29, `wave3/astrolabio-f2`) | `5b05bda` | PASS funcional. VIS oficial pendiente de decisión (las referencias PNG no son reproducibles; ver `FASE-2-VIS-VALIDACION.md`) |
| Esta rama `wave4/astrolabio-f3` | nace de `5b05bda` | Solo este plan. No mueve el SHA auditado de #29 |

## 2. Gates de entrada (todos obligatorios)
1. **PASS preventivo de Codex sobre el Delta R2.4.** Al cerrar este plan sigue en `DELTA_R2.4_READY_FOR_PREVENTIVE_QA`, y este hilo no recibió el dictamen.
2. **DEC-R2.4-SCOPE.** Hace falta la autorización expresa para tocar `scripts/sheets/actors/personaje-sheet.js` (A-R4-02). Juan eligió «dejar la guarda y cerrar en Fase 3» para F2-H6; se interpreta como orientación, no como autorización del archivo. Hace falta confirmarlo.
3. **GO humano de ejecución de Fase 3.**
4. **Decisión F2-H1** (retrato `cover` vs `fill`). No bloquea los incrementos 3A a 3C.

## 3. Incrementos (cada uno con su propio RED → GREEN, CI y QA focal)
| # | Contenido | Contratos | Archivos | Depende de |
| --- | --- | --- | --- | --- |
| 3A | Arrastre y persistencia del layout. Máquina `idle→dragging→commit/cancel`, relectura con deriva, escritura granular por campo. Función pura nueva `compareAstrolabioLayoutDrift`. El arrastre del Astrolabio no reutiliza el `up` de `action-hud-app.js`, que persiste en `pointercancel` | AST-01, A-R2-01, D-04 · T20, T20b–e, T20g–k, T21–T25 | `scripts/ui/hud/astrolabio/astrolabio-layout-write.js`, `action-hud-app.js`, `action-hud-controller.js` | Gates 1 y 3 |
| 3B | Retrato como asa (D-06), clic sin desplazamiento inerte y asa accesible por teclado | T26, T27, T28 | `action-hud-app.js`, plantilla | 3A |
| 3C | Atajos efectivos y modo oculto. Placa desde `game.keybindings`, conflictos permitidos DEC-07, `actionHudSettings` sin default; oculto ⇒ solo Alt+H | AST-02 · T13, T14, T15a–f, T16, T28e, T35, T36, T38 | `action-hud-keybindings.js`, `action-hud-constants.js`, `action-hud-key-guard.js` | Gates 1 y 3 |
| 3D | Dharma. Medallón + panel, máquina `IDLE/ARMED/PROMPTING/INVALIDATED` con `intentId` (`randomID`), `invalidatedIntents`, absorción de gestos y cancelación fail-closed | AST-03, A-R2-02, A-R3-01/02, A-R4-01/03 · T29–T32, T30b, T31b-1/2, T31c–j | `action-hud-controller.js`, `action-hud-actions.js`, `tests/hud-astrolabio-dharma-*.test.mjs` | Gates 1, 2 y 3 |
| 3E | Clave con dueño `${actionKey}#${intentId}` en la hoja, limpieza selectiva y `_assertDharmaIntent` como primera sentencia del handler | A-R4-02 · T31k, T31l, T31m, T31n | `personaje-sheet.js` (acotado), `action-hud-actions.js` | Gate 2 + 3D |

Orden propuesto: 3A y 3C en paralelo (sin archivos compartidos, salvo `action-hud-controller.js` en 3A); luego 3B; luego 3D + 3E como un único paquete. La guarda de F2-H6 se retira solo cuando 3E esté en GREEN.

**Si DEC-R2.4-SCOPE no se autoriza:** 3E no se hace, y 3D deshabilita «Quemar Dharma» desde el HUD (fail-closed), dejando la ruta de la hoja.

## 4. Fuera de alcance
- `scripts/rolls/**` (`selectDharmaSpendForRoll`, `dharma-spend-service`) y `scripts/runtime/**`.
- Reglas, fórmula, selector nativo y gasto de Dharma.
- Críticos y pifias.
- UAT D1–D5, D3a–D3f y U1–U11 (Fase 4, BLOCKED hasta autorización).
- Empaquetado.
- Release, merges y `system.json`.

## 5. Riesgos declarados
- El layout no tiene CAS ni fencing de servidor: rige «última escritura recibida» dentro de la ventana relectura→update (A-R2-01). No se afirma ninguna garantía adicional.
- La clave con dueño en la hoja (3E) es el único cambio fuera de `scripts/ui/hud/**`; requiere regresiones nativas (T31m) y snapshot de `_getPreparedDharmaSpend` sin intento.
- El despacho nativo de teclas no consumidas (retorno `false`) solo se certifica en UAT.

## 6. Estimación
3A ≈ 0,5 d · 3B ≈ 0,25 d · 3C ≈ 0,5 d · 3D + 3E ≈ 1–1,5 d. Total ≈ 2,5–3 días-agente, más las vueltas de QA.
