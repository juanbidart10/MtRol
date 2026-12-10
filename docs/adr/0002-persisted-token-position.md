# ADR 0002 — Posición persistida del Token en decisiones de movimiento

ESTADO: Aceptada (R11–R12, integrada en `develop` 2026-12-09, PR #6 `48c5be4`).
FECHA: 2026-12-09

CONTEXTO: en Foundry v13+/v14 los valores preparados `x`/`y` del TokenDocument siguen la animación; la API exige `_source` para la posición no animada y `Token#checkCollision` no debe depender de la animación. MtRol comparaba y medía con el valor animado: con la animación detenida (pestaña oculta) vencía POSITION_SYNC, se omitía el rollback y se omitía consumo (QA R11/R12).

DECISIÓN: toda decisión de movimiento (costo, origen/destino, colisión, reserva, confirmación, mismatch, rollback, reconciliación) usa `scripts/combat/token-position.js` (`persistedPosition`/`persistedPoint` = `_source`, fallback `x`/`y`). La colisión calcula origen y destino con `TokenDocument#getCenterPoint` sobre datos persistidos y explicita `origin` sólo si animado ≠ persistido. La identidad de una operación es `movement.transactionId` en todos los caminos (hook del Primary y socket).

CONSECUENCIAS: POSITION_SYNC conserva plazo, polling y timeout; el render (valor animado) no participa en decisiones. Riesgo: `getCenterPoint` usa `width`/`height` preparados (no animados en el flujo de movimiento).
