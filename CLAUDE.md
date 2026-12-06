# MtRol — instrucciones para agentes Claude

Sistema de juego para Foundry VTT v14 (`system.json`, id `mtrol`). JavaScript ES modules sin build. Idioma del proyecto: español.

## Leer primero
1. `AGENTS.md` — roles, ownership de archivos y flujo Mecanismo B (obligatorio).
2. `docs/STATUS.md` — estado real y baseline de tests.
3. `docs/ROADMAP.md` — olas aprobadas.
4. Tu brief en `docs/briefs/` y la plantilla `docs/handoffs/TEMPLATE.md`.

## Comandos
- Tests: `npm test` (node --test, Node 22). Un archivo: `node --test tests/<archivo>.test.mjs`.
- Baseline vigente: ver `docs/STATUS.md`. Nunca integrar con fallos.

## Mapa del código
| Ruta | Contenido |
| --- | --- |
| `scripts/core/` | init, ready, sockets, settings |
| `scripts/runtime/` | ZONA COMPARTIDA: TransactionCoordinator, SharedReservationLedger, ReceiptStore, RecoveryCoordinator, comandos |
| `scripts/rolls/` | motor de dados, cadenas críticas, Dharma/Karma, chat de tiradas |
| `scripts/combat/`, `scripts/actions/` | turnos, iniciativa, acciones, daño |
| `scripts/items/`, `scripts/sheets/` | inventario, equipamiento, hojas |
| `scripts/ground/` | Ground: schema, lifecycle, reconciliación, render, drop |
| `scripts/trade/` | comercio P2P |
| `docs/architecture/` | reportes de fase (fuente histórica de decisiones) |
| `tests/` | suites node:test, helpers en `tests/helpers/` |

## Reglas duras
- No tocar `main`. Trabajar en tu rama `wave<N>/<tarea>` y worktree. Integración solo por MASTER en `develop`.
- No eliminar tests, debilitar assertions ni cambiar criterios para obtener verde.
- Tests primero: el test rojo que prueba el problema se commitea antes o junto con la corrección.
- Solo editar archivos de tu ownership (ver `AGENTS.md`). Para zona compartida, pedir cambio por handoff.
- No publicar releases, tags ni cambiar `system.json.version` sin autorización expresa de Juan.
- No mover ni borrar assets ni ZIP de la raíz (deuda registrada, tarea aparte).
- Foundry no tiene CAS ni fencing servidor: describir garantías como "fencing local + recovery durable".
- Worktrees: `git worktree add` + `git sparse-checkout set --no-cone '/*' '!/*.zip'` (los tests leen `assets/`).
