# Propuesta de roadmap v1.5.0

Estado: `PROPOSAL`, 30/12/2026, base `develop@37c80d2`. Última estable: v1.4.11 (`main@3341218`). Actualiza al plan del 18 y 19/12. No autoriza integraciones ni publicación.

**Objetivo:** soltar y recoger objetos del suelo, sin pérdidas ni duplicaciones.

| Fase | Contenido | Depende de | Horas de Claude |
| --- | --- | --- | --- |
| 0 | G3B1-CERT-01 en Foundry QA y sonda S1 | PC encendida | 1 a 2 |
| 1 | ST-H1: comercio y arrastre conservan los datos del objeto | GO, contrato propio (PR #101) | 3 a 4,5 |
| 2 | LEDGER-AUTH-01 rehecho sobre `develop` (sólo el ledger) y PK-H2 | GO | 1 |
| 3 | PICKUP núcleo: permiso, transacción, recuperación | Contrato, 0, 1, 2 | 2 a 3 |
| 4 | PICKUP interfaz (tooltip, menú, arrastre) y turno en combate | 3 | 2 a 3 |
| 5 | ST-H2: consumibles con autoridad y recibo | GO, contrato propio (PR #101) | 4,5 a 6,5 |
| 6 | Foundry real completo, correcciones y candidato | 1 a 5 | 2 a 3 |

Total: 15,5 a 23 horas de Claude (8 a 12 de soltar y recoger, 7,5 a 11 de ST-H1 y ST-H2). No incluye la revisión de Codex ni las esperas por aprobaciones. Es una estimación sin medición previa de esta tarea.

Las fases 1, 2 y 5 son PR independientes. Camino crítico: 0 → 1 → 2 → 3 → 4 → 6. La fase 5 puede ir en paralelo.

Fuera de esta propuesta, para decisión aparte: REC-H1 (P1), un daño cortado por la recarga del GM deja al personaje sin poder recibir más daño.

**Bloquean la publicación:** pérdida o duplicación en G3B1; LEDGER-AUTH-01; ST-H1; matriz de recogida incompleta; falta de revisión independiente o de excepción escrita de Dirección.

**Propuesto para 1.5.1 (requiere confirmación de Dirección, porque el 19/12 había quedado en 1.5.0):** STACKS S1 y recogida especial con tirada. Siguen en 1.5.1: cantidades parciales, transporte físico, ITEM-REPAIR-01.

**Proyecto independiente:** MT-DEVOPS-01. No comparte ramas, fases ni horas con la v1.5.0.

## PR anteriores
Ninguno se integra directamente.
| PR | Decisión |
| --- | --- |
| #13 | Reutilizar la matriz; las referencias de línea quedaron viejas. Reemplazado en la ejecución por el arnés automatizado |
| #16 | Fuente histórica; PICKUP pasa a `v150-pickup-01.md` |
| #17 | Válido y compatible; espera a STACKS |
| #19 | Reimplantar en la fase 3 |
| #21, #24 | Conflicto con develop; rehacer (fases 1 y 2) |
