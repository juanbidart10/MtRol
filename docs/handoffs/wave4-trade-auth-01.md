# Handoff — wave4/trade-auth-01 (DEC-04, Trade H5)

```
TASK: TRADE-AUTH-01
REVISION: R7
RIESGO: CRÍTICO (autoridad y persistencia)
BASE_SHA: develop 1863e64
HEAD_SHA: ver PR (R1: 74d6483; RED R2: 8a8ee54; GREEN R2: 02972ec; HEAD R2: 626f845; RED R3: dad5192; HEAD R3: 1b85c2a; RED R4: 8d8bb36; HEAD R4: e35f851; RED R5: 36452a2; GREEN R5: 5ce9ecd; HEAD R5: af8cb42; RED R6: 6e65397; HEAD R6: 8c5a455; RED R7: c3023f2; GREEN R7: ver PR)
STATUS: TRADE-AUTH-01_READY_FOR_QA (QA focalizada; no integrar antes)
```

DELTA R7 (sobre 8c5a455) · desvío U1 de la certificación en Foundry
- Iniciar el intercambio son dos escrituras: reservas a COMMITTING y sesión a EXECUTING. Con un corte entre ambas la sesión seguía READY, y una desconexión, una cancelación o un borrado la cerraban: las reservas quedaban huérfanas y el aviso se perdía.
- `findBegunExecution` detecta esa situación en las reservas. El store rechaza con `TRADE_RESERVATION_MISMATCH` todo cierre sin ejecución (`cancelSession`, `cancelSessionByGM`, `finishForLifecycle`, `invalidateSession`) y todo cambio de revisión (`setOffer`, `invalidateOfferEntry`). El rechazo deja la revisión registrada en el acto. No cambia sesión, reservas ni Items.
- El pase conserva el aviso con motivo y detalle, también si la sesión está pausada.
- `beginExecution` sólo retoma un inicio a medias si las reservas son de esa ejecución y nada las contradice. Sin relevo, reconfirmar la misma revisión termina el intercambio una vez.
- LÍMITE: tras un relevo la hidratación pone esos Items en cuarentena (regla G0, sin cambios), así que reconfirmar se rechaza y el comercio queda retenido sin salida propia. La ventana de comercio tampoco ofrece reconfirmar cuando ambos ya confirmaron.

DELTA R6 (sobre af8cb42) · dictamen de Codex sobre R5
- P1-H5-07, variante: con un origen repetido y otro omitido, el largo coincidía y nadie comprobaba el omitido. Ahora la oferta, la línea de base y el plan deben nombrar los mismos Items, uno a uno. Vale antes de cualquier salida (completada, sin efectos o reanudable) y también sin plan, donde la línea de base es la única lista de orígenes.
- Misma causa, hallado al corregir: una línea de base sin plan que repite, omite u olvida la cantidad de un origen permitía cerrar; una cantidad inicial ilegible o menor que la ofrecida tampoco es válida. `findExecutionMismatch` rechaza entradas repetidas del plan aunque no haya línea de base.

DELTA R5 (sobre e35f851) · dictamen de Codex sobre R4 y DEC-GMR-01
- P1-H5-07: con plan durable, cada origen, Item y cantidad inicial del plan debe coincidir con `execution.sourceQuantities`. Una diferencia retiene la sesión, también si era reanudable o completada; no produce efectos. Un receipt fallido con plan y sin línea de base tampoco demuestra la reversión.
- P1-H5-08: la primera discrepancia de inventario (`debit` o `credit`) queda en `execution.discrepancy` y ya no se borra. Mientras exista, `terminalEvidence` no acepta `withoutEffects`, aunque las cantidades vuelvan a coincidir. No impide completar un éxito demostrado. Se registra al rechazar un cierre y cuando el Primary ve que alguien ajeno al comercio baja un Item de origen por debajo de su cantidad inicial.
- P1-H5-06: `completeSession` y `failExecution` rechazados guardan en el acto `recovery.reviews` y `requiredTradeIds`, con el mismo scope. No cambian estado, reservas ni receipts. Repetir el mismo rechazo no vuelve a escribir. Al cerrar legítimamente, la revisión se retira en esa misma escritura.

DELTA R4 (sobre 1b85c2a) · frontera terminal única
- `terminalEvidence` (puro, en `trade-execution-correspondence.js`) es la única definición de qué demuestra lo durable: `succeeded`, `withoutEffects`, `resumable` o nada. La usan el recovery y el store. Reemplaza `executionEvidence`, `hasStarted`, `assertNoEffectsRemain` y `assertTransferSucceeded`.
- P1-H5-05: el receipt debe nombrar su ejecución, command, sesión y revisión. `rolled-back` exige plan durable. `no-effects` no admite checkpoints. La falta de plan ya no prueba ausencia de efectos: se contrasta con `execution.sourceQuantities`, cantidades de origen que `beginExecution` guarda antes de cualquier efecto. El receipt lleva `sessionId` y `revision` desde que se crea.
- P1-H5-06: `completeSession` y `failExecution` exigen la evidencia al entrar y la mantienen hasta la escritura efectiva. `TradeRuntimeRepository.holdTransitionGuard` la reevalúa, de forma síncrona, en la escritura que cambia las reservas y en la que cierra la sesión. El recovery, el camino vivo y las llamadas directas pasan por ahí. `reconcileAuthority` ya no termina ejecuciones pendientes.
- Resultados: COMPLETED + COMMITTED, INVALID + ROLLED_BACK, o RECOVERY_REQUIRED con `recovery.reviews`. Una sesión EXECUTING sin evidencia suficiente pasa ahora a RECOVERY_REQUIRED. Una contradicción de reservas (P1-H5-02) conserva su comportamiento.
- Revertido en vivo sin que el receipt lo registre: revisión, no INVALID.

DELTA R3 (sobre 626f845)
- P1-H5-04: el receipt durable decide el cierre en EXECUTING y en RECOVERY_REQUIRED (`executionEvidence`). `completeSession` exige éxito demostrado para esa sesión, ejecución y revisión, y el store rechaza completar si existe un receipt sin éxito.
- Receipt `failed` con `rolled-back` o `no-effects`: se cierra INVALID con reservas ROLLED_BACK, sólo si las reservas corresponden y los Items lo confirman (ningún crédito de la ejecución en el destino y el origen con al menos su cantidad inicial). `failExecution` admite RECOVERY_REQUIRED únicamente con ese receipt.
- Sin evidencia suficiente no se escribe ningún Item ni se tocan reservas: la sesión se conserva y queda en `recovery.reviews` con `TRADE_EVIDENCE_INSUFFICIENT`.
- Se llega sin estados sintéticos (R3-04f): si falla el guardado previo a los efectos, el receipt queda `no-effects` y la sesión en RECOVERY_REQUIRED.

DELTA R2 (sobre 74d6483)
- P1-H5-01: `rollbackMutations` y `restoreSource` reciben el scope de entrada y lo validan antes de cada escritura compensatoria; perder la primacía corta el resto. Antes de la primera compensación se persiste el checkpoint `rollback` con los efectos que se van a revertir; sin ese registro no se compensa. El recovery lo usa para distinguir un efecto revertido (se repite) de uno confirmado (no se repite). Un crédito confirmado que ya no está pasa a revisión y no se recrea.
- P1-H5-01, hallado al corregirlo: con el receipt ya `rolled-back` y la sesión todavía EXECUTING, el recovery la cerraba como COMPLETED sin transferencia. Ahora la cierra INVALID y las reservas quedan ROLLED_BACK.
- P1-H5-02: `trade-execution-correspondence.js` (puro) compara sesión, plan y reservas durables: sesión, operación, participante, Actor, Item, cantidad, estado, reservas sobrantes y cuarentena. Se exige antes de cada efecto del recovery y antes de cerrar la sesión. Una contradicción no produce efectos ni compensaciones: sesión y receipt se conservan y `recovery.reviews[sessionId]` guarda motivo y diferencia. La hidratación mantiene su regla G0 (puede poner el Item en cuarentena).
- P1-H5-03: la generación se consume sólo con el marcador persistido y sin fallos reintentables. Los pases simultáneos de una época se unen al que está en curso.
- P2-INT-01: incorporado en #24 (`cd57739`), sólo en su guardrail. Codex lo validó en Windows real: 11/0.

DELTA R1
- `trade-runtime-repository.js`: `write`/`mutate` aceptan `{ writeGuard, authority }` y persisten por `persistAtBoundary`. Sin scope, contrato previo (lo usa el ledger hasta #24). `bindTradeReceiptScope` liga los receipts a un scope.
- `trade-session-service.js`: scope por orden, fijado al llamar. Hidratación y adopción van en la misma cola que las órdenes. Una memoria que no proviene de la adopción vigente se recarga antes de operar y nunca se persiste. Las mutaciones Trade del ledger usan el contexto de entrada, no uno acuñado tarde.
- `trade-authority.js`, `runtime/trade-commands.js`: un scope por entrada o comando. Marcador de recovery con scope. `reconcileTradeAuthority` recupera las ejecuciones interrumpidas una vez por época de primacía.
- `trade-transfer-service.js`: receipts con scope. Sin primacía no se inicia el efecto siguiente ni se compensa.

CAMBIOS NECESARIOS PARA LA RECUPERACIÓN (revisar con atención)
- Defecto previo en develop: al hidratar, una sesión EXECUTING con su reserva en COMMITTING se tomaba por conflicto legacy y quedaba en cuarentena, lo que impedía terminar el intercambio (K5). Ahora sólo se exceptúan las reservas propias de una ejecución iniciada, con igual cantidad.
- EXECUTING sin plan aplicado en el receipt: no hubo efectos; se cierra como INVALID y las reservas pasan a ROLLED_BACK (T3).
- Antes, un relevo no disparaba el recovery Trade: sólo corría al recargar.

TESTS
- R7: 15 casos nuevos (176 en total); 14 fallan con el código de R6. El otro es el control sin intercambio iniciado.
- R6: 25 casos nuevos (161 en total); 19 fallan con el código de R5. Los otros 6 repiten la línea de base con plan, que R5 ya retenía.
- R5: 23 casos nuevos (136 en total). Los 24 casos R4-06 y R4-06c exigían que el rechazo directo no escribiera nada; ahora exigen que sólo registre la revisión.
- R4: 56 casos nuevos en `tests/trade-auth-h5.test.mjs` (113 en total): estado x receipt x identidad x plan x inventario x camino. En el RED fallan 52, dos de ellos de R3 (R3-04b EXECUTING exige ahora RECOVERY_REQUIRED). `trade-offer-capacity-adoption-2b-r3` cerraba dos ejecuciones sin receipt; ahora lo persiste y además prueba el rechazo.
- R3: 13 casos (57 en total); 9 fallan con el código de R2. Los otros 4 son el control EXECUTING y el positivo. El GREEN corrige además un dato del fixture de R3-04b.
- R2: 22 casos (44 en total). En el commit RED fallan 20 de 21; el que ya pasaba es R2-03c. R2-01e se agregó con el GREEN.
- R1: 22 casos. Contra el código de develop fallan 18; pasan R2, T3b, T5 y K1.
- Tests existentes tocados: `phase6-architecture-guardrails` (clasifica `liveExecutionScopes`) y `trade-socket-phase2` (la aserción de `receiptTarget` ahora exige el scope durable ligado a la autoridad del comando).

DEPENDENCIAS
- #24: no es necesario para cerrar H5. La escritura propia del ledger cruza la frontera sólo con #24; hasta entonces conserva sus guardas internas. Conflicto textual en `trade-authority`, `trade-runtime-repository` y `trade-session-service`. Resolución: firmas de #24 + `authority` de este PR; los marcadores legados quedan inertes cuando hay scope. Retirar los tres ids del inventario es un cambio posterior, porque el guardrail de #24 exige la lista exacta.
- #21: conflicto textual en `trade-transfer-service.js`. Resolución: se conservan identidad, fidelidad y restitución probada de #21; se agregan `authority` en cada compensación, el checkpoint `rollback` y `beforeEffect`. `mutations` y el rechazo del crédito v2 ausente usan `confirmed(...)`.
- Composición triple R2, local y sin integrar: develop `ce36883` + #24 `9f2fa59` + #21 `548db17` + este PR + delta P2-INT-01. Suite completa 2580: 2579 PASS, 0 FAIL, 1 SKIP. Con scope, los marcadores legados de #24 quedan inertes y su inventario exacto no cambia.
- Composición triple R3: la misma resolución, con #24 `cd57739` y este PR en R3. Resultado en la entrega del PR.
- Composición triple R4: develop `ce36883` + #24 `cd57739` + #21 `548db17` + este PR en R4. Único conflicto adicional: `trade-runtime-repository.js` (se conservan `holdTransitionGuard` y el `write` de #24). Suite completa 2649: 2648 PASS, 0 FAIL, 1 SKIP.
- Composición triple R5: develop `6d6bc17` + #24 `cd57739` + #21 `548db17` + este PR. Único conflicto nuevo: el final de `#persistRuntime` (se conserva la marca de escritor legado de #24 junto a la limpieza de revisiones). Suite 2816: 2814 PASS, 1 SKIP y 1 FAIL propio de un fixture (R5-08c alteraba el Item durante el rollback y #21 lo detecta antes). Corregido el fixture, H5 136/136 en este PR y en la triple.
- Con #21, un rollback que no pudo restituir deja el receipt en `recovery-required`; comprobado aparte que reponer a mano tampoco lo cierra.

RISKS
- Una discrepancia registrada no tiene salida automática, tampoco si la causó el dueño al usar su Item. Es la consecuencia de DEC-GMR-01; la revisión se trata en TRADE-GM-RECOVERY-01 (#45).
- No se detecta un cambio hecho y repuesto sin ningún GM conectado ni pase entre ambos: no queda registro que lo contradiga.
- Si no se puede guardar el registro de un rechazo, la discrepancia queda sólo en la memoria de ese GM hasta su próxima escritura.
- Fencing local + recovery durable: sin CAS ni fencing de servidor. Una escritura ya enviada antes del relevo no se cancela.
- Reservas y sesión se escriben en dos pasos. Un relevo justo entre ambos deja el estado de una caída: si cambiaba la cantidad ofertada, o al pasar de READY a EXECUTING, la regla G0 pone el Item en cuarentena (no se pierde ni duplica, pero requiere intervención). No se cambió esa regla.
- Una sesión en RECOVERY_REQUIRED con un débito total pendiente no puede terminar sola: el ledger sólo autoriza ese borrado en COMMITTING (regla previa). Queda en revisión.
- La evidencia es conservadora: si el dueño cambió por su cuenta el Item antes de que el recovery libere la capacidad, la sesión queda en revisión. Lo mismo ocurre con una ejecución iniciada por una versión anterior sin `sourceQuantities` y sin plan. No hay todavía una acción de GM para resolver una revisión.
- Reservas y sesión siguen siendo dos escrituras. Liberada la capacidad, el cierre de la sesión ya no relee los Items, porque su dueño puede usarlos. Si hay una caída justo entre ambas, el próximo pase sí los relee.
- Runtime Foundry pendiente: U1–U6 con dos GM. U4 incluye ahora el cierre posterior al rollback con la sesión en revisión: el GM relevado no compensa y el vigente cierra INVALID, reservas ROLLED_BACK e inventario inicial, nunca COMPLETED; repetir la reconexión no cambia nada.

NEXT: QA focalizada de Codex sobre el HEAD del PR.
BLOCKERS: NONE
