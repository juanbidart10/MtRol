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
| Agente | Puede modificar |
| --- | --- |
| MASTER | `docs/` (salvo `docs/architecture/` de otra ola), `CLAUDE.md`, `AGENTS.md`, `.github/`, `package.json` |
| A1 | `scripts/rolls/`, `scripts/ui/chat-roll-card-renderer.js`, `scripts/ui/chat-card-assets.js`, tests `*roll*`, `*dice*`, `*dharma*` |
| A2 | `scripts/items/`, `scripts/sheets/`, `templates/actors/`, `templates/items/`, `styles/sheets/`, tests de inventario/equipamiento/hoja |
| A3 | `scripts/ground/`, `scripts/runtime/ground-commands.js`, tests `ground-*` |
| A4 | `scripts/trade/`, `scripts/runtime/trade-commands.js`, `scripts/items/item-transfer-data.js` (con aviso a A2), tests `trade-*` |
| A5 | `scripts/combat/`, `scripts/actions/`, `scripts/effects/`, `scripts/states/`, tests de combate |
| A6 | `scripts/runtime/` (salvo comandos de dominio), `scripts/core/`, `scripts/utils/`, `tests/helpers/` |

Reglas: un archivo, un dueño por ola. `system.json`, `lang/`, `scripts/runtime/*` núcleo y `personaje-sheet.js` no se tocan en paralelo. Un cambio fuera de tu ownership va como pedido en tu handoff, no como commit.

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
