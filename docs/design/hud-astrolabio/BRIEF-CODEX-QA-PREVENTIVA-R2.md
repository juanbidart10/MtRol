# Brief Codex · QA preventiva incremental · HUD Astrolabio · Delta R2

Fecha: 2026-12-20 · Emisor: Claude MASTER · Receptor: Codex (auditor independiente) · Tipo: **incremental, solo documental**.

## Alcance
- **Auditar únicamente** la sección «Delta R2» al final de `docs/design/hud-astrolabio/PLAN-INTEGRACION.md` en el HEAD de PR #25 (ver PR). No hace falta releer §1–§7 ni el Delta R1 salvo donde R2 los enmiende.
- Dictamen de origen: tu QA preventiva R1 sobre `83d0997` (PR #25 `issuecomment 7880882133`).
- **Fuera de alcance de este brief**:
  - PR #26 (`e148910`), que tiene QA de implementación independiente.
  - PR #27, salvo para verificar que sus pruebas puras cubren lo que R2 les atribuye.
  - Arte, geometría y referencias (sin cambios).

## Qué cambia en el repo
- `PLAN-INTEGRACION.md`: se agrega la sección «Delta R2».
- Este brief.
- Ningún archivo de código, arte ni test en PR #25.

Las pruebas puras adelantadas están en **PR #27** (`wave3/astrolabio-f1-r2`, base `e148910`, RED `bdb35c0`, GREEN `32e1d49`). Allí T7b reproduce un **defecto real** del sufijo SVG (colisión `app.1`/`app_1`).

## Matriz de cierre
Estado propuesto por MASTER. El veredicto es de Codex.

| Id | Sev. | Corrección en R2 | Regresión declarada | Fase que bloquea | Propuesto |
| --- | --- | --- | --- | --- | --- |
| AST-01 | ALTO | Máquina `idle→dragging→commit/cancel`; identidad capturada en `pointerdown` y revalidada en `pointerup`; cancel/lostpointercapture/cambio de actor/cierre/rerender → 0 escrituras + restitución; fallo → error + relectura; resize → 0; escrituras por campo con claves punteadas; última confirmación válida sin CAS (declarado). | T20p–T21p (#27); T20, T20b–h, T21–T25 (F3) | 3 | CLOSED_IN_DESIGN |
| AST-02 | ALTO | T15 → T15a–f sobre `game.keybindings` efectivo; conflictos permitidos = `ACTION_HUD_CORE_KEYBINDING_CONFLICTS`; nuevos → fallo; presets no tocan controles ajenos; `false` ≠ despacho nativo. | T13–T16, T35–T36 (F3); U1–U11 (F4) | 3, 4 | CLOSED_IN_DESIGN |
| AST-03 | ALTO | `dharmaArmed = {actorUuid,userId}`; consumo solo con el mismo actor/usuario; invalidación por actor/permiso/ocultar/cerrar/borrar/usuario; panel dentro de la misma app con volteo, Escape local, foco confinado/restaurado, ranuras suprimidas con el foco en el panel; `BURN_DHARMA` comparte estado; `_onPrepareDharma` intacto. | T29–T32, T30b, T31b–f (F3); D1–D5 (F4) | 3 | CLOSED_IN_DESIGN |
| AST-04 | ALTO | Canal declarado: proyección aditiva `structured.cooldown` en `describe()` copiada del mismo `describeAction`; sin recalcular ni parsear. **Requiere DEC-R2-AST04** (toca `action-hud-actions.js`). Sin autorización → sin arco (degradación declarada). | T6c, T6d, T4d-motor, T6b/T9/T12/T12b (F2) | 2 | PENDING_DIRECTION |
| AST-05 | MEDIO | `label:null` + `labelSource`; default por índice en presentación (Combate/Competencias/Utilidades); explícitas preservadas aunque coincidan; «Banco N» histórico preservado (DEC-R2-AST05); restablecer → `null`. | T17, T17b–e, T18–T19 (F2) | 2 | CLOSED_IN_DESIGN |
| AST-06 | MEDIO | Superficie efectiva `max(38, ⌈24/s⌉)` sin mover arte; excepción de espaciado 2.5.8 o alternativa equivalente; estados textuales (`aria-disabled`/`describedby`, cooldown en texto, `aria-pressed`/`expanded`/`controls`); foco recuperable; contraste ×3 familias. | T28b (puro), T28, T30, matriz a11y (F2); D5 (F4) | 2, UAT | CLOSED_IN_DESIGN |
| AST-07 | ALTO | Gates U1–U11 + D1–D5 en Foundry real aislado; Owner/GM/Observer; macro de control; PASS/FAIL/BLOCKED con evidencia; BLOCKED nunca pasa a PASS. Procedimiento: GO documental. Ejecución: BLOCKED. | U1–U11, D1–D5 | 4 | CLOSED_IN_DESIGN |
| AST-08 | ALTO | Build desde el árbol Git del SHA fijado; igualdad exacta ZIP = manifiesto; allowlist de todo `system.json`; el test inspecciona el ZIP real; RED: sobrante/ausente/ZIP anidado/divergente; registro SHA/SHA-256/tamaño; PR independiente. | `tests/release-package-contents.test.mjs` (PR D-12) | empaquetado/publicación | CLOSED_IN_DESIGN |
| AST-09 | BAJO | Diagrama corregido: #15 y #22 paralelas (ancestro `ee7ed4d`) → #23 → #25; #26/#27 desde `develop`. | — | ninguna | CLOSED |

Q-A1…Q-A11 están mapeadas en la tabla «Respuestas Q-A1…Q-A11» del Delta R2. Q-A3 (comparación visual) queda en R2.1 y Q-A11 (pruebas por fase) en R2.2.

## Preguntas concretas para Codex
1. **AST-01.** ¿Basta «última confirmación válida por campo + claves punteadas» como garantía sin CAS para dos clientes del mismo usuario, o pedís una relectura previa del campo antes de escribir?
2. **AST-03.** Con un armado de A y una activación en B, R2 desarma y activa **sin** Dharma con aviso. ¿Preferís que no active nada (rechazo completo) para evitar una tirada sin la intención esperada?
3. **AST-04.** ¿Aceptás `structured.cooldown` como proyección aditiva en `describe()` (`action-hud-actions.js`) como el canal mínimo, o pedís que el controlador lea `describeAction` directamente?
4. **AST-06.** ¿La superficie efectiva `max(38, ⌈24/s⌉)` con la excepción de espaciado de 2.5.8 satisface tu observación sobre ajustes y visibilidad a 0,5, o exigís una alternativa equivalente siempre?
5. **DEC-R2-ID.** ¿Id estricto de 16 alfanuméricos en la subclave de layout frente a `isValidDocumentId` laxo de #15?

## Entrega esperada
- Veredicto por hallazgo: CLOSED / PARTIAL / OPEN.
- Veredicto por fase.
- `PREVENTIVE_QA_PASS` / `CHANGES_REQUIRED` del Delta R2.
- Publicar en GitHub o entregar a Dirección para que lo pegue íntegro.

Sin merges ni implementación de las fases 2–4 hasta tu PASS y la autorización de Dirección (D-11: Juan/Bauti).

## Adenda R2.1 (20/12/2026): resoluciones de Dirección incorporadas
Ver «Delta R2.1» en `PLAN-INTEGRACION.md`. Cambios en la matriz:
- **AST-04:** pasa de `PENDING_DIRECTION` a `CLOSED_IN_DESIGN`. La excepción de Fase 2 sobre `action-hud-actions.js` queda autorizada; la proyección incluye `humanReason`.
- **AST-05:** se suma T17f, y «Restablecer nombre» pasa a ser un comando accesible.
- **DEC-R2-VIS y DEC-R2-ID:** ratificados.
- **Preguntas 5 y 3:** quedan respondidas por Dirección. Siguen abiertas para Codex las preguntas 1, 2 y 4.

Pedido de QA:
- **QA preventiva** del Delta R2 + R2.1 en el HEAD de #25.
- **QA de implementación** de #27 en `1229890`. Cubre AST-F1-01, 03, 04 y 05, y el ack de T7. Las pruebas en Windows de AST-F1-01 quedan a cargo de Codex.
