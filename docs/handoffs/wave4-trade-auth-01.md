# Handoff — wave4/trade-auth-01 (DEC-04, Trade H5)

```
TASK: TRADE-AUTH-01
REVISION: R1
RIESGO: CRÍTICO (autoridad y persistencia)
BASE_SHA: develop 1863e64
HEAD_SHA: ver PR (RED: primer commit de la rama; GREEN: segundo)
STATUS: TRADE-AUTH-01_READY_FOR_QA (QA focalizada; no integrar antes)
```

DELTA
- `trade-runtime-repository.js`: `write`/`mutate` aceptan `{ writeGuard, authority }` y persisten por `persistAtBoundary`. Sin scope, contrato previo (lo usa el ledger hasta #24). `bindTradeReceiptScope` liga los receipts a un scope.
- `trade-session-service.js`: scope por orden, fijado al llamar. Hidratación y adopción van en la misma cola que las órdenes. Una memoria que no proviene de la adopción vigente se recarga antes de operar y nunca se persiste. Las mutaciones Trade del ledger usan el contexto de entrada, no uno acuñado tarde.
- `trade-authority.js`, `runtime/trade-commands.js`: un scope por entrada o comando. Marcador de recovery con scope. `reconcileTradeAuthority` recupera las ejecuciones interrumpidas una vez por época de primacía.
- `trade-transfer-service.js`: receipts con scope. Sin primacía no se inicia el efecto siguiente ni se compensa.

CAMBIOS NECESARIOS PARA LA RECUPERACIÓN (revisar con atención)
- Defecto previo en develop: al hidratar, una sesión EXECUTING con su reserva en COMMITTING se tomaba por conflicto legacy y quedaba en cuarentena, lo que impedía terminar el intercambio (K5). Ahora sólo se exceptúan las reservas propias de una ejecución iniciada, con igual cantidad.
- EXECUTING sin plan aplicado en el receipt: no hubo efectos; se cierra como INVALID y las reservas pasan a ROLLED_BACK (T3).
- Antes, un relevo no disparaba el recovery Trade: sólo corría al recargar.

TESTS
- `tests/trade-auth-h5.test.mjs`: 22. Contra el código de develop fallan 18; pasan R2, T3b, T5 y K1.
- Tests existentes tocados: `phase6-architecture-guardrails` (clasifica `liveExecutionScopes`) y `trade-socket-phase2` (la aserción de `receiptTarget` ahora exige el scope durable ligado a la autoridad del comando).

DEPENDENCIAS
- #24: no es necesario para cerrar H5. La escritura propia del ledger cruza la frontera sólo con #24; hasta entonces conserva sus guardas internas. Conflicto textual en `trade-authority`, `trade-runtime-repository` y `trade-session-service`. Resolución: firmas de #24 + `authority` de este PR; los marcadores legados quedan inertes cuando hay scope. Retirar los tres ids del inventario es un cambio posterior, porque el guardrail de #24 exige la lista exacta.
- #21: conflicto textual en `trade-transfer-service.js` (`#reconcile` y `catch` de `#commit`). Resolución: pasar `context` y `authority`; la comprobación de primacía va primera en el `catch`.
- Composiciones locales, tests relacionados: con #24 1070/1070; con #21 994/994. No se publicaron ramas de composición.

RISKS
- Fencing local + recovery durable: sin CAS ni fencing de servidor. Una escritura ya enviada antes del relevo no se cancela.
- Reservas y sesión se escriben en dos pasos. Un relevo justo entre ambos deja el estado de una caída: si cambiaba la cantidad ofertada, o al pasar de READY a EXECUTING, la regla G0 pone el Item en cuarentena (no se pierde ni duplica, pero requiere intervención). No se cambió esa regla.
- Relevo en medio de un rollback por otro fallo: se comprueba la primacía al empezarlo, no entre sus pasos.
- Runtime Foundry pendiente: relevo real entre dos GM durante un intercambio.

NEXT: QA focalizada de Codex sobre el HEAD del PR.
BLOCKERS: NONE
