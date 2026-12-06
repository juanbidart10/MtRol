# MtRol — Estado

Actualizado: 2026-12-06 · Rama de integración: `develop` · Última estable: v1.4.3 (`49fc8a9`, `main`)

## Baseline de tests
| Fecha | Ref | Tests | Pass | Fail | Skip |
| --- | --- | --- | --- | --- | --- |
| 2026-12-06 | `main` 49fc8a9 | 1638 | 1634 | 3 | 1 |
| 2026-12-06 | `wave0/baseline` | 1638 | 1637 | 0 | 1 |

Skip justificado: `shield-defense.test.mjs:1387` "Owner contra Owner" requiere dos sesiones Foundry reales (replicación de documentos y SocketInterface). Se cubre en validación runtime, no en node.

## Módulos
| Área | Estado |
| --- | --- |
| Combate / acciones | Fases 0-6 cerradas (runtime transaccional, recibos, recovery, sockets, daño exactly-once) |
| Dados | Reglas intactas. Cadena crítica se anima toda junta desde v1.4.2 (CORE-01) |
| Ground G0-G2, G3B.0 | Cerrados y documentados |
| Ground G3B.1 | Implementado en v1.4.3 (`ground-commands.js`, 23 tests `G3B.1*` en `ground-drop-canary-g3a.test.mjs`): drop destructivo Q=1, PENDING invisible, ledger compartido, recovery forward. Sin reporte en `docs/architecture/` ni validación runtime documentada |
| Pickup | No implementado (`pickupEnabled: false`) |
| Stacks / Q parcial (G3B.2) | No implementado; G3B.1 rechaza Q≠1 |
| D&D interno | Hoja con drag/drop de slots; pendiente auditoría (Ola 1) |
| Comercio P2P | Rework v1.2.7 + capacidad canónica G0-2B-R3 |
| CI | `.github/workflows/ci.yml` (rama `wave0/ci`) |
| Protección de ramas | Preparada, no aplicada (ver `docs/governance/branch-protection.md`) |

## Diagnósticos abiertos
- **D2 concurrencia de movimiento**: el test comparaba tiempos con apply asimétrico (1 ms vs 3 ms). El costo de contabilidad de recibos en un mismo Combat crece superlinealmente con recibos en vuelo (N=50: 138 ms, 100: 341 ms, 200: 880 ms), así que `distinct < same` dependía de la CPU. Falla igual en 7aab12b y 73c1962: no es regresión de v1.4.3 y `transaction-coordinator.js` no se modificó. Corregido con apply simétrico de 10 ms. El costo superlineal queda para A6 en Ola 5.
