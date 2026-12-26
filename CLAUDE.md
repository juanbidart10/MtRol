# MtRol — instrucciones operativas de MASTER (Claude)

Sistema de juego para Foundry VTT v14 (`system.json`, id `mtrol`). JavaScript ES modules sin build. Idioma del proyecto: español.

Reglas, roles, ownership, flujo y QA: `AGENTS.md` (fuente única, no se repiten acá). Este archivo solo agrega lo operativo de MASTER.

## Arranque de sesión (presupuesto de lectura MASTER)
1. `docs/STATUS.md` (PR abiertos, SHAs, baseline).
2. La tarea activa: brief en `docs/briefs/` o último handoff incremental de la tarea.
3. Contratos afectados (`docs/architecture/authority-write-boundaries.md`, ADR en `docs/adr/`).
4. Solo los archivos relevantes, por símbolo o diff. Nada de `docs/architecture/phase-*` ni historia salvo necesidad demostrada.

## Operación MASTER
- Clasificar riesgo (AGENTS.md) antes de delegar. ALTO/CRÍTICO: brief con contrato completo; CRÍTICO con decisión arquitectónica: pedir revisión preventiva de Codex.
- Infraestructura compartida primero (MASTER la commitea idéntica en las ramas que la necesiten); después delegar dominios independientes, 1–2 agentes, con alcance y archivos exactos.
- Composición temprana con dependencias cruzadas: worktree `/home/user/wt/compose`, rama `wave<N>/<...>-composition-check`, `npm test`, push y `gh api -X POST repos/juanbidart10/MtRol/actions/workflows/ci.yml/dispatches -f ref=<rama>`.
- Defectos de Codex dentro del alcance: corregir directo (autonomía MASTER–Codex), registrar en el handoff.
- Reporte a Dirección: formato del handoff incremental, sin repetir historia; checkpoint compacto en tareas largas.
- Métricas reales (no inventadas) en `docs/STATUS.md` al cerrar cada revisión.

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
| `docs/architecture/` | contratos vigentes (`authority-write-boundaries.md`) y reportes de fase históricos (no lectura obligatoria) |
| `docs/adr/` | decisiones arquitectónicas |
| `tests/` | suites node:test, helpers en `tests/helpers/` |

## Recordatorios operativos
- Worktrees: `git worktree add` + `git sparse-checkout set --no-cone '/*' '!/*.zip'` (los tests leen `assets/`).
- No mover ni borrar assets ni ZIP de la raíz (ASSET-01, tarea aparte).
- No publicar releases, tags ni cambiar `system.json.version` sin autorización expresa de Juan.
