# Contratos 1.5.0 · PR #16 · índice de aprobación por cláusula

Fuente: QA incremental independiente Codex Wave 3 (19/12/2026) sobre `f7b8443`, que pide «separar lo aprobado de #16». Ningún dictamen se transfiere a otro SHA: la columna «Estado» describe el dictamen recibido sobre `f7b8443`; las cláusulas pendientes se resuelven con el **Delta R4** de cada brief (revisión sólo del delta). Este índice no certifica nada: refleja dictámenes de Codex y no los amplía.

## Aprobadas (no se reabren)
| Cláusula | Brief | Dictamen Codex | Notas |
| --- | --- | --- | --- |
| V1-01 (Ground v1, `pickupEnabled` sin evidencia no habilita) | `wave3-pickup-01.md` Delta R3 | `GROUND_V1_DELTA_QA = PASS` | Implementación pura en #19 con hallazgos propios (PK-QA-01/02), fuera de este PR |
| PK-01 (crédito especial tras el avance) | `wave3-pickup-01.md` Delta R3 | OK | — |
| PK-03 (criterio 7 acotado a F8–F12) | `wave3-pickup-01.md` Delta R3 | OK | — |
| PK-02 punto 1 (oráculo P8, `E` desde confirmación) | `wave3-pickup-01.md` Delta R3 | OK | puntos 2–3 → PK-D01 |
| TURN-02 (cola por firma, claim previo durable, firma original, Preparar/Finalizar) | `wave3-turn-consume-api.md` Delta R3 | OK, desarrollable aislado | — |
| Extensión de recovery R3 | `wave3-turn-consume-api.md` Delta R3 | `W3_INFRA_RECOVERY_QA = PASS` (#20) | — |
| ST-H1 (contrato) | `wave3-st-fix-01.md` | GO de implementación; sin cambios de contrato | Implementación en #21: H1-QA-01/02/03 (no contractuales) |
| ST-H2 R3: separación dedup/cola, permiso antes del receipt, replay sin Item, scope heredado | `wave3-st-fix-01.md` Delta R3 | Correcto | resto → H2-D01 |
| STK-01 puntos 1–3 (exclusión integral, orden lexicográfico, relectura) y STK-02 | `wave3-stacks-01.md` Delta R3 | Guían el trabajo puro | puntos 4–5 → STK-D01 |
| AT-01 punto 1, AT-03, reintento idempotente, retención de handlers | `wave3-attr-interaction-01.md` Delta R3 | Aceptados | AT-01 p.2 y AT-02 → AT-D01 |
| API-01 (preparación pura compartida HUD) | `wave3-hud-01.md` (vive en **#15**, no en #16) | GO implementación | listado sólo para trazabilidad |

## Pendientes (Delta R4, `DESIGN_READY_FOR_PREVENTIVE_QA`)
| Hallazgo | Prioridad | Brief · sección | Resumen del cambio |
| --- | --- | --- | --- |
| H2-D01 | P1 | `wave3-st-fix-01.md` · Delta R4 | `transactionId` con Actor embebido y verificado antes de cualquier store; índice en vuelo por tx; reenvío automático de intenciones al `ready`/reconexión sin Item; tarjeta por `(actorUuid, tx)` con `cardPending` ante incertidumbre; replay con permiso revocado |
| TURN-D01 | P1 | `wave3-turn-consume-api.md` · Delta R4 | `protocol: 2` en marcas; legacy no terminal = incierta; `sent` persistido y revalidación firma+autoridad sin `await` antes de `nextTurn`; límite sin CAS declarado |
| PK-D01 | P1 | `wave3-pickup-01.md` · Delta R4 | Primitiva nueva «reserva de creación» (no soportada por el ledger actual: rechaza `realQuantity = 0`); identidad, ciclo, escritores, evidencia positiva de protección continua; si no, RR sin recrear |
| STK-D01 | P1 | `wave3-stacks-01.md` · Delta R4 | Fuente presente sin débito / borrado probado / ausencia ambigua → RR; pre-reserva de destino con la misma primitiva; adopción del `writeLock` por escritores reales |
| AT-D01 | P1 | `wave3-attr-interaction-01.md` · Delta R4 | `dharmaSpend` recibido y validado en execute y congelado con la reserva; abort sólo sin `execution`; `executing` ambiguo persiste tras cierre/relevo sin nueva tirada |

## Fuera de #16
GROUND-MOVE-01 (`wave3-ground-move-01.md`) fuera de 1.5.0 por la secuencia Codex; sin dictamen nuevo. LEDGER-AUTH-01: sin PR/rama; requisito de PK-D01/STK-D01 y de PICKUP/STACKS mutantes.
