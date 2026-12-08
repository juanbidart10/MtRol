# MtRol — Agentes y Mecanismo B

Aplica a todo agente (Claude, Codex u otro). Aprobado por Dirección Técnica el 2026-12-06 (D01).

## Roles
| Rol | Quién | Responsabilidad |
| --- | --- | --- |
| Dirección Técnica | Juan + ChatGPT | Roadmap, prioridades, GO/NO-GO por ola, autorización de releases |
| MASTER | Claude (hilo de coordinación) | Arquitectura, briefs, ownership, integración en `develop`, docs centrales |
| A1 Dados | Claude | Cadenas críticas, delay, Dice So Nice |
| A2 Inventario y D&D | Claude | Hoja, slots, equipamiento, drag interno |
| A3 Ground | Claude | Ground, drop, pickup, stacks, render |
| A4 Transferencias y comercio | Claude | Transferencias entre personajes, trade |
| A5 Combate | Claude | Acciones, habilidades, turnos, automatizaciones, herramientas GM |
| A6 Plataforma | Claude | Tests, CI, rendimiento, seguridad, runtime compartido |
| QA | Codex | Auditoría independiente de cada rama antes de integrar. Solo lectura sobre el código |
| Validación real | Juan | Pruebas en Foundry (GM + jugador) |

## Ownership de archivos

Regla general: cada archivo tiene un único dueño. Un archivo o test que no figure abajo pertenece a MASTER, que lo asigna en el brief antes de que alguien lo toque. Las exclusiones mandan sobre los directorios.

| Agente | Código | Tests (lista cerrada) |
| --- | --- | --- |
| MASTER | `docs/`, `CLAUDE.md`, `AGENTS.md`, `.github/`, `package.json`, `system.json`, `lang/`, todo lo no asignado | los no asignados |
| A1 | `scripts/rolls/`, `scripts/ui/chat-roll-card-renderer.js`, `scripts/ui/chat-card-assets.js` | `chat-roll-breakdown`, `dice-engine-characterization`, `roll-visualization-single-source`, `dharma-roll-integration`, `dharma-spend`, `dharma-consumption`, `dharma-selector`, `destiny-chat-cards`, `premium-chat-cards`, `chat-card-scale-and-transitions`, nuevos `critical-chain-*` |
| A2 | `scripts/items/` **excepto** `item-transfer-data.js`; `scripts/runtime/equipment-commands.js`; `scripts/sheets/`; `templates/actors/`; `templates/items/`; `styles/sheets/` | `equipment-*`, `inventory-*`, `personaje-*`, `item-invariants`, `item-data-repair`, `dharma-sheet-sections`, `phase5-personaje-controllers` |
| A3 | `scripts/ground/`, `scripts/runtime/ground-commands.js` | `ground-*` |
| A4 | `scripts/trade/`, `scripts/runtime/trade-commands.js`, `scripts/items/item-transfer-data.js` | `trade-*`, `item-transfer-data-g0` |
| A5 | `scripts/combat/`, `scripts/actions/`, `scripts/effects/`, `scripts/states/`, `scripts/competencies/`, `scripts/progression/` | `combat-*`, `turn-*`, `opposed-*`, `shield-*`, `competenc*`, `competency-*`, `orb-*`, `progression-*`, `special-ability-*` |
| A6 | `scripts/runtime/` **excepto** `ground-commands.js`, `trade-commands.js` y `equipment-commands.js`; `scripts/core/`; `scripts/utils/` | `tests/helpers/`, `phase6-*`, `runtime-*`, `shared-*` |

Delegaciones autorizadas por MASTER (registro): Ola 1 R2, A2 tocó `scripts/core/init.js` (+2, registro del comando) y `scripts/core/sockets.js` (+6, ruta `mtrolEquipmentTransition`) con alcance A6 delegado, y la clasificación `equipmentTransitionsInFlight` como `cache` en `tests/phase6-architecture-guardrails.test.mjs` (autorizada por Dirección, D01). `equipment-commands.js` pasa a A2.

Delegaciones Ola 1 R3 (registradas por MASTER, resolución R3 de Dirección):
- Frente 1 (PR #5, A5 lidera + A1 + A6 limitado): `scripts/actions/action-damage-engine.js`, `scripts/actions/pending-action-presentation.js`, `scripts/runtime/action-commands.js`, `scripts/rolls/dice-engine.js`; fuera de ownership: entradas de clasificación en `tests/phase6-architecture-guardrails.test.mjs` y `tests/phase6-socket-command-adoption.test.mjs` (nuevo comando `action.resolved-damage-query`).
- Frente 2 (PR #6, A4 lidera + A2 + A6): `scripts/items/equipment-engine.js`, `scripts/runtime/equipment-commands.js`, `scripts/runtime/shared-reservation-ledger.js` (aditivo: `registerReservationGuard`), `scripts/runtime/recovery-coordinator.js` (aditivo: `registerActorReconciler`), `scripts/trade/trade-session-service.js` (+3 líneas).
- Archivo compartido por ambos PR: `tests/phase6-architecture-guardrails.test.mjs` (entradas distintas; composición verificada sin conflictos).

Delegación Ola 1 R6 (cierre transversal de autoridad): MASTER implementó en PR #6 el guard por efecto de los `reconcile` de `scripts/combat/movement-service.js` (alcance A5, archivo ya tocado por PR #6 en R5) con `tests/recovery-authority-movement-r6.test.mjs`. No se tocaron archivos de PR #5.

Delegaciones Ola 1 R7–R8 (fronteras autoritativas): contrato compartido `scripts/runtime/authority-boundary.js` y `tests/helpers/authority-fault-injection.mjs` de MASTER, idénticos en PR #5 y PR #6 (no divergir). R7: A6 adoptó la frontera en `scripts/items/equipment-engine.js` (recovery) y `scripts/runtime/ground-commands.js` (recovery); A5 en `scripts/combat/turn-system.js` y `movement-service.js` (rama `wave1/r7-a5-dnd`, integrada por MASTER). R8: MASTER corrigió `scripts/ground/ground-repository.js` (alcance A3/A6, autonomía MASTER–Codex).

Si un patrón de tests de un agente coincide con un archivo listado para otro, gana la lista explícita. Un test que ejercita módulos de dos agentes lo edita solo su dueño de la tabla; el otro pide el cambio por handoff.

Reglas: un archivo, un dueño por ola. `system.json`, `lang/`, el núcleo de `scripts/runtime/` y `personaje-sheet.js` no se tocan en paralelo. Un cambio fuera de tu ownership va como pedido en tu handoff, no como commit.

## Ramas
- `main`: solo versiones estables, vía PR desde `develop` con autorización expresa de Juan. Nunca commits directos.
- `develop`: integración. Solo MASTER mergea, por PR, con QA PASS de Codex y CI verde.
- `wave<N>/<tarea>`: una por tarea y agente, desde `develop`, en worktree propio.
- Sin force-push en `main` ni `develop`. Sin releases automáticos al cerrar una ola.

## Flujo por tarea (Mecanismo B)
1. MASTER publica el brief en `docs/briefs/wave<N>-<tarea>.md` (objetivo, ownership, contrato, tests, criterio de salida).
2. El agente crea rama + worktree, escribe tests rojos, implementa, corre `npm test` completo.
3. El agente abre PR hacia `develop` y escribe su handoff en `docs/handoffs/wave<N>-<tarea>.md` (plantilla, ≤ 40 líneas).
4. Codex audita la rama y agrega su veredicto QA al handoff: PASS / CHANGES_REQUIRED / BLOCKED.
5. MASTER integra solo con QA PASS + CI verde + baseline sin regresiones. Actualiza `docs/STATUS.md`.
6. Juan valida en Foundry lo marcado como "runtime requerido".
7. Al cerrar la ola, MASTER reporta a Dirección Técnica y espera GO para la siguiente.

## Economía de tokens
- Leer `docs/STATUS.md` y el brief, no todo `docs/architecture/`.
- Citar rutas y líneas, no pegar archivos. Handoffs ≤ 40 líneas.
- Reutilizar infraestructura existente (TransactionCoordinator, SharedReservationLedger, ReceiptStore). No crear coordinadores ni ledgers paralelos.

## Veredictos
Reportes de agente: PASS / PARTIAL / BLOCKED. Cierre de ola por MASTER: `OLA_<N>_READY_FOR_QA` / PARTIAL / BLOCKED.
