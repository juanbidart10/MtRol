# MtRol — Estado

Actualizado: 2026-12-06 (Ola 0 cerrada, Ola 1 en curso) · Rama de integración: `develop` · Última estable: v1.4.3 (`49fc8a9`, `main`)

## Baseline de tests
| Fecha | Ref | Tests | Pass | Fail | Skip |
| --- | --- | --- | --- | --- | --- |
| 2026-12-06 | `main` 49fc8a9 | 1638 | 1634 | 3 | 1 |
| 2026-12-06 | `wave0/baseline` 06b3dc5 (QA PASS Codex) | 1638 | 1637 | 0 | 1 |
| 2026-12-06 | `develop` 474f135 (PR #1 + #2 integrados) | 1638 | 1637 | 0 | 1 |
| 2026-12-06 | `develop` 7c88237 (PR #3 integrado, **baseline definitiva Ola 0**, CI `npm test` success) | 1638 | 1637 | 0 | 1 |

Skip justificado: `shield-defense.test.mjs:1387` "Owner contra Owner" requiere dos sesiones Foundry reales (replicación de documentos y SocketInterface). Se cubre en validación runtime, no en node.

## Módulos
| Área | Estado |
| --- | --- |
| Combate / acciones | Fases 0-6 cerradas (runtime transaccional, recibos, recovery, sockets, daño exactly-once) |
| Dados | Reglas intactas. Cadena crítica se anima toda junta desde v1.4.2 (CORE-01) |
| Ground G0-G2, G3B.0 | Cerrados y documentados |
| Ground G3B.1 | Implementado en v1.4.3 (`ground-commands.js`, 23/23 tests `G3B.1*` PASS en `ground-drop-canary-g3a.test.mjs`, confirmado por Codex): drop destructivo Q=1, PENDING invisible, ledger compartido, recovery forward. No hay reporte G3B.1 en el árbol versionado. Existe un reporte runtime local histórico (fuera del repo) con resultado FAIL sobre v1.4.2; no hay certificación runtime sobre v1.4.3 |
| Pickup | No implementado (`pickupEnabled: false`) |
| Stacks / Q parcial (G3B.2) | No implementado; G3B.1 rechaza Q≠1 |
| D&D interno | Hoja con drag/drop de slots; pendiente auditoría (Ola 1) |
| Comercio P2P | Rework v1.2.7 + capacidad canónica G0-2B-R3 |
| CI | `.github/workflows/ci.yml` en `develop` (workflow `CI`, check `npm test`) |
| Protección de ramas | Activa: rulesets 28884035 (`main`) y 28884390 (`develop`), verificados por API |

## Diagnósticos abiertos
- **Concurrencia de movimiento** (`phase6-profiling-stress.test.mjs:271`): MASTER observó el fallo de forma reproducible en su entorno (3/3 corridas, también en 7aab12b y 73c1962) y en el primer CI de GitHub sobre la base (run 47674993187). Codex no lo reprodujo en su entorno. Causa observada por MASTER: con apply asimétrico (1 ms vs 3 ms), el total queda dominado por la contabilidad de recibos de un mismo Combat en el repositorio simulado del test, que crece superlinealmente (N=50: 138 ms, 100: 341 ms, 200: 880 ms); `distinct < same` depende de la CPU. Corregido en PR #1 con apply simétrico de 10 ms, assertions intactas. `transaction-coordinator.js` sin cambios. Seguimiento: PERF-01.
- **Falsos fallos de tests UI por CRLF**: en checkouts con finales de línea CRLF (Windows con `core.autocrlf=true`), tests que comparan contenido de plantillas/CSS por texto pueden fallar sin defecto real. No ocurre con LF (Linux/CI). Seguimiento: EOL-01.

## Deuda técnica registrada
| ID | Descripción | Ola / estrategia |
| --- | --- | --- |
| PERF-01 | Crecimiento superlineal del costo de mutaciones y recibos en el repositorio simulado (clonado completo del estado por mutación con recibos en vuelo sobre un mismo documento). Verificar si el repositorio real tiene el mismo perfil | Ola 5 (A6) |
| EOL-01 | Normalización LF/CRLF y reproducibilidad multiplataforma de la suite | Tarea independiente de bajo impacto (p. ej. `.gitattributes` con `* text=auto eol=lf` + renormalización en un PR aislado), no ejecutada |
| ASSET-01 | ~170 MB de ZIP en la raíz y `.git` de 553 MB | Tarea aparte (D05) |
| VER-01 | Tests que fijan `system.json.version` a mano | Tarea aparte |
