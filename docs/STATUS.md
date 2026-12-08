# MtRol — Estado

Actualizado: 2026-12-08 (Ola 0 cerrada, Ola 1 en QA R7) · Rama de integración: `develop` · Última estable: v1.4.3 (`49fc8a9`, `main`)

## Baseline de tests
| Fecha | Ref | Tests | Pass | Fail | Skip |
| --- | --- | --- | --- | --- | --- |
| 2026-12-06 | `main` 49fc8a9 | 1638 | 1634 | 3 | 1 |
| 2026-12-06 | `wave0/baseline` 06b3dc5 (QA PASS Codex) | 1638 | 1637 | 0 | 1 |
| 2026-12-06 | `develop` 474f135 (PR #1 + #2 integrados) | 1638 | 1637 | 0 | 1 |
| 2026-12-06 | `develop` 7c88237 (PR #3 integrado, **baseline definitiva Ola 0**, CI `npm test` success) | 1638 | 1637 | 0 | 1 |

Skip justificado: `shield-defense.test.mjs:1387` "Owner contra Owner" requiere dos sesiones Foundry reales (replicación de documentos y SocketInterface). Se cubre en validación runtime, no en node.

## Trabajo abierto (Ola 1)
| PR | Rama | HEAD | Suite @HEAD | Estado |
| --- | --- | --- | --- | --- |
| #5 CORE-01 | `wave1/core01-critical-delay` | `cc5665d` | 1730 / 1729 / 0 / 1 | AUTHORITY_R7_READY_FOR_QA |
| #6 DND-01 | `wave1/dnd01-internal` | `163c9e6` | 1756 / 1755 / 0 / 1 | AUTHORITY_R7_READY_FOR_QA |
| — composición | `wave1/r7-composition-check` | `38c8c22` | 1848 / 1847 / 0 / 1, CI 48108997644 | develop@bebe035 + #5 + #6 |

Handoffs: `docs/handoffs/wave1-core01-critical-delay.md`, `docs/handoffs/wave1-dnd01-internal.md` (en sus ramas). Contrato: ADR 0001. Runtime Foundry pendiente: repetición incremental F1 + relevos (procedimiento en `docs/runtime/dnd01-runtime-certification.md`, rama de PR #6).

## Módulos
| Área | Estado |
| --- | --- |
| Combate / acciones | Fases 0-6 cerradas (runtime transaccional, recibos, recovery, sockets, daño exactly-once) |
| Dados | Reglas intactas. Delay de 2 s por dado en cadenas críticas: PR #5 en QA |
| Ground G0-G2, G3B.0 | Cerrados y documentados |
| Ground G3B.1 | Implementado en v1.4.3 (`ground-commands.js`, 23/23 tests `G3B.1*` PASS en `ground-drop-canary-g3a.test.mjs`, confirmado por Codex): drop destructivo Q=1, PENDING invisible, ledger compartido, recovery forward. No hay reporte G3B.1 en el árbol versionado. Existe un reporte runtime local histórico (fuera del repo) con resultado FAIL sobre v1.4.2; no hay certificación runtime sobre v1.4.3 |
| Pickup | No implementado (`pickupEnabled: false`) |
| Stacks / Q parcial (G3B.2) | No implementado; G3B.1 rechaza Q≠1 |
| D&D interno | PR #6 en QA (ver Trabajo abierto) |
| Comercio P2P | Rework v1.2.7 + capacidad canónica G0-2B-R3 |
| CI | `.github/workflows/ci.yml` en `develop` (workflow `CI`, check `npm test`) |
| Protección de ramas | Activa: rulesets 28884035 (`main`) y 28884390 (`develop`), verificados por API |

## Diagnósticos abiertos
- **Concurrencia de movimiento** (`phase6-profiling-stress.test.mjs:271`): MASTER observó el fallo de forma reproducible en su entorno (3/3 corridas, también en 7aab12b y 73c1962) y en el primer CI de GitHub sobre la base (run 47674993187). Codex no lo reprodujo en su entorno. Causa observada por MASTER: con apply asimétrico (1 ms vs 3 ms), el total queda dominado por la contabilidad de recibos de un mismo Combat en el repositorio simulado del test, que crece superlinealmente (N=50: 138 ms, 100: 341 ms, 200: 880 ms); `distinct < same` depende de la CPU. Corregido en PR #1 con apply simétrico de 10 ms, assertions intactas. `transaction-coordinator.js` sin cambios. Seguimiento: PERF-01.
- **Falsos fallos de tests UI por CRLF**: en checkouts con finales de línea CRLF (Windows con `core.autocrlf=true`), tests que comparan contenido de plantillas/CSS por texto pueden fallar sin defecto real. No ocurre con LF (Linux/CI). Seguimiento: EOL-01.

## Hallazgos P2 abiertos (QA R7)
| ID | Hallazgo | Recuperación manual segura (verificada en código) | Integridad / bloqueo |
| --- | --- | --- | --- |
| TURN-P2-01 | Relevo de Primary entre el consumo que agota el movimiento y el avance automático de turno: el reconcile ve "already-applied" y no avanza | El GM avanza con "Siguiente turno" del Combat Tracker o "Terminar turno" de MtRol (`endTurnAuthoritative`); `startCombatantTurnAuthoritative` reinicia el estado del siguiente turno | Sin pérdida ni duplicación de datos; no bloquea la partida |
| PRES-P2-01 | Relevo tras persistir `cancelled` del cierre MP y antes de completar el turno y republicar la card: el Primary nuevo retorna idempotente | El estado durable es correcto (`cancelled`, MP sin doble débito). Si quedó `turnResolution.pending`, "Terminar turno" de MtRol lo rechaza; el GM usa "Siguiente turno" del Combat Tracker (no está bloqueado por MtRol) y el turno nuevo limpia la resolución. La card puede mostrar el estado anterior | Sin pérdida de integridad; requiere un paso manual del GM. Candidato a cierre en Ola 4 (reconciliador de turno) |

## Deuda técnica registrada
| ID | Descripción | Ola / estrategia |
| --- | --- | --- |
| PERF-01 | Crecimiento superlineal del costo de mutaciones y recibos en el repositorio simulado (clonado completo del estado por mutación con recibos en vuelo sobre un mismo documento). Verificar si el repositorio real tiene el mismo perfil | Ola 5 (A6) |
| EOL-01 | Normalización LF/CRLF y reproducibilidad multiplataforma de la suite | Tarea independiente de bajo impacto (p. ej. `.gitattributes` con `* text=auto eol=lf` + renormalización en un PR aislado), no ejecutada |
| ASSET-01 | ~170 MB de ZIP en la raíz y `.git` de 553 MB | Tarea aparte (D05) |
| VER-01 | Tests que fijan `system.json.version` a mano | Tarea aparte |
| CLEAN-01 | Archivos basura en la raíz (`ntent .system.json -Raw  ConvertFrom-Json`, `README.txt` del orbe, `.codex-spell-v9-validation/`) | Tarea aparte |
| SIZE-01 | Archivos > 1800 líneas (`personaje-sheet.js`, `action-engine.js`, `turn-system.js`) | Ola 5 (AR01/AR04) |

## Métricas de eficiencia (línea base, Protocol V2)
Solo datos reales; lo no medido queda vacío. Se completa por revisión.
| Tarea | Iteraciones QA | Defectos P1 Codex | Tiempo implementación | Tokens agentes | Intervenciones humanas |
| --- | --- | --- | --- | --- | --- |
| CORE-01 (PR #5) | R1–R7 | ≥1 por ronda R2–R7 | — | R7 A5: 259 k (ambos lados) | brief por ronda |
| DND-01 (PR #6) | R1–R7 + runtime 21/22 | ≥1 por ronda R2–R7 | — | R7 A6: 216 k | brief por ronda + runtime |
| R7 (transversal) | 1 | 2 (P1-A, P1-B) | A6 14 min, A5 19 min | 475 k | 1 brief + 1 checkpoint |

Objetivos orientativos (sin recortar cobertura): −35 a −50 % tokens, −20 a −35 % tiempo total, menos ciclos de corrección e intervenciones.
