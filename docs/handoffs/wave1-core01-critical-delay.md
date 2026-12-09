# Handoff — wave1/core01-critical-delay

Agente: A1 · Rama: `wave1/core01-critical-delay` · PR: (lo abre MASTER) · Base: `develop@7c88237` · Código: `756c777`

## Resultado
Veredicto: PASS — cadena crítica secuencial real con 2.000 ms, una visual por dado y cliente, una tarjeta, sin toggle global.

## Cambios
- `scripts/rolls/dice-engine.js`: `MTROL_CRITICAL_CHAIN_DELAY_MS = 2000`; `mtrolEvaluarDadosMtrol(roll, { dharmaContext, sleep, delayMs })` (opcionales, API compatible). La base se anima una vez al primer crítico; cada extra se evalúa tras `sleep(2000)` y se anima al instante. `mtrolMostrarDados` devuelve `true/false` y registra el Roll en un `WeakSet` (estado por Roll). `mtrolReglaDado` y la cadena (x2, +1 por crítico, valor×mult, pifia anula) sin cambios.
- `scripts/rolls/chat-rolls.js`: si el mensaje contiene Rolls ya animados por la cadena, anima los restantes (p. ej. localización, iniciativa secundaria) y crea la tarjeta con `flags["dice-so-nice"].skip = true`. Sin cadena: v1.4.2 intacto (el ChatMessage es la única fuente visual).
- `tests/chat-roll-breakdown.test.mjs:328`: la assertion `animaciones == 0` codificaba v1.4.2, sustituida por D03 opción B; ahora exige exactamente una visual por Roll en orden, flag skip y delays `[2000, 2000]` (más estricta).

## Mecanismo DSN (fuente)
Dice So Nice 6.4.6 (Foundry v14, verified 14.371), doc oficial `docs/src/content/docs/api/roll.md` § "Skip animation for a specific message (recommended)": flag por mensaje, multijugador, sin hooks ni estado global; `module/main.js` `shouldInterceptMessage` lo lee en cada cliente. `troubleshooting/dev/dice-show-twice.md` recomienda justo esto para "API show + post en chat". Repo: gitlab.com/riccisi/foundryvtt-dice-so-nice. Se descartó `rollOrder` (anima resultados precalculados) y `messageHookDisabled` (global, con carreras).

## Tests
- Rojos antes (`784517c`): `tests/critical-chain-sequence.test.mjs` 7/9 fallaban (sin constante, sin sleep inyectable, sin visual por dado, sin skip).
- Nuevos (9): d10 1→1→7 = x3 / +21 / 2 delays medidos con reloj inyectado y orden show→sleep→evaluate; pifia en cadena; d4/d6 nunca encadenan, d6 pifia en 1; evaluaciones == extras, visuales == dados por cliente, 1 `ChatMessage.create`; Roll mixto; sin cadena = v1.4.2; 2 tiradas concurrentes; sin DSN.
- Suite: `npm test` → 1647 tests, 1646 pass, 0 fail, 1 skip (delta +9 tests / +9 pass vs 1638/1637/0/1).

## Contratos y riesgos
- Consumidores A5 (`initiative-engine.js`, `action-damage-engine.js`, `combat-card.js`) sin cambios: firma compatible y el skip se aplica en el helper compartido. Nada pedido a otros dueños.
- Sin DSN en el autor: no se registra nada como mostrado y la tarjeta sale sin skip; un remoto con DSN animaría la cadena entera al final (como v1.4.2). Mismo delay y mecánica.
- `showForRoll` sincroniza con `whisper=null`: hoy las tiradas MtRol son públicas (no se usa rollMode); si se añaden tiradas privadas/ciegas habrá que pasar whisper/blind.
- La tirada tarda (animación + 2 s) por crítico; la tarjeta aparece al final. Una pifia en la base posterior a un crítico (p. ej. 2d10 [1,2]) sigue evaluando la cadena antes de anular (comportamiento previo preservado).
- Si `showForRoll` lanza, el Roll queda marcado (evita duplicado; peor caso: un dado sin animación).

## Runtime Foundry requerido
- [ ] DSN ON, GM + jugador conectados: el jugador tira 1d10 hasta sacar 1 (o macro con Roll forzado). Ver: base → pausa 2 s → extra → (si 1) pausa 2 s → extra. En ambos clientes cada dado se ve una vez; una sola tarjeta al final; ninguna re-animación al aparecer la tarjeta.
- [ ] Repetir tirando el GM; y daño con localización: el d10 de localización se ve una vez.
- [ ] Iniciativa con crítico en combate: misma secuencia, iniciativa correcta en el tracker.
- [ ] Pifia en cadena (1 → 2 en d10): tarjeta de pifia, Karma +1, Dharma +2.
- [ ] Tiradas sin crítico (d4, d6, d10 ≠ 1): animación desde la tarjeta como antes, sin pausas.
- [ ] Dos jugadores con crítico a la vez: ninguna se bloquea ni pierde dados.
- [ ] DSN OFF (desactivado en GM y jugador): mismas pausas de 2 s, mismo total, consola sin errores.

## QA Codex
Veredicto:
Hallazgos:

## R2 (QA-01 PARTIAL → correcciones C01–C03)
Base: `develop@bebe035` (merge `d20f19f`) · Tests rojos: `4fc997f` · Código: `d81ed67`. Veredicto A1: READY_FOR_QA.
- **C01 Disponibilidad.** Causa: `mtrolMostrarDados` hacía `await showForRoll` sin límite; una promesa DSN colgada detenía la cadena (y el request al Primary GM). Fix: `MTROL_DICE_ANIMATION_TIMEOUT_MS = 4000` por dado (DSN se asienta en ~1,5–3 s a 1x; margen para clientes lentos) y `MTROL_CRITICAL_CHAIN_ANIMATION_BUDGET_MS = 10000` por evaluación; agotado el presupuesto la animación se emite sin esperarla. Delay de 2.000 ms y evaluación real intactos, sin precálculo. Peor caso: N·2.000 + 10.000 ms (+≤4.000 ms de Rolls restantes en la tarjeta).
- **C02 Fallos visuales.** Causa: rechazo/`false`/timeout no se distinguían y R1 devolvía `true` siempre. Fix: estado por Roll (WeakMap) `confirmed` | `declined` (false: local deshabilitado, el broadcast pudo salir) | `rejected` | `timeout` (llamada emitida, sin confirmar) | `not-started` (DSN ausente, sin API o throw síncrono). Todo lo emitido cuenta como mostrado: nunca se reintenta y la tarjeta lleva `flags["dice-so-nice"].skip = true`. `not-started` no marca: la tarjeta reintenta ese Roll una vez (si otro Roll ya se emitió) o sale sin skip (si ninguno) para que los clientes con DSN animen desde el mensaje. Rechazos tardíos capturados (sin unhandled). Una sola `ChatMessage.create`; la mecánica no lee el estado visual.
- **C03 Reentrada.** Causa: nada impedía evaluar dos veces el mismo Roll (cadena extra + Dharma/Karma doble en el llamador). Fix: WeakSet por Roll; segunda llamada (concurrente o posterior) lanza `reasonCode: "MTROL_ROLL_EVALUATION_REENTRANT"`; si la evaluación falla, el Roll se libera. Los consumidores no pasan transaction/receipt ids al motor: la identidad del objeto Roll es el id de operación. Rechazar (no compartir resultado) garantiza que el segundo llamador no aplica efectos ni crea tarjeta. Tiradas independientes no comparten estado.

**Archivos:** `scripts/rolls/dice-engine.js`, `scripts/rolls/chat-rolls.js` (comentario), `tests/critical-chain-r2.test.mjs` (nuevo, 14 tests; corregido en R3).
**Contratos:** nuevos exports `MTROL_DICE_ANIMATION_TIMEOUT_MS`, `MTROL_CRITICAL_CHAIN_ANIMATION_BUDGET_MS`, `MTROL_ROLL_EVALUATION_REENTRANT`, `mtrolEstadoVisualRoll(roll)`. `mtrolEvaluarDadosMtrol(roll, { dharmaContext, sleep, delayMs, animationTimeoutMs, animationBudgetMs, animationTimer, now })` (todo opcional). `mtrolMostrarDados(roll, { user, synchronize, timeoutMs, animationTimer })` sigue devolviendo boolean (true = emitida). Flag: `flags["dice-so-nice"].skip`. Sin toggles globales; un solo `showForRoll` en el motor (guardrail v1.4.2).
**Tests:** focalizados 80/79/0/1; `npm test` 1661/1660/0/1 (+14 vs R1 1647, +23 vs develop 1638). Cubre: pendiente infinito, rechazo, false, ambigua con resolución/rechazo tardío, DSN ausente/sin API/throw síncrono, reentrada concurrente y secuencial, liberación tras fallo, cadena de 7 críticos (x8, ≤ 24 s simulados), tiradas simultáneas con animación colgada, pifia en cadena, resolución mecánica única.

**Auditoría de timeouts de consumidores (solo lectura, A5/A6):**
| Consumidor | Límite | ¿Contiene la cadena? | Riesgo |
| --- | --- | --- | --- |
| `requestPrimaryGM` (`socket-requests.js`) para `mtrolExecuteResolvedDamage` | 30.000 ms | Sí: el GM tira el daño dentro del request | Seguro hasta N=7 críticos en la tirada (≤ 28 s); N≥8 (p≈1e-8 en d10) puede dar SOCKET_TIMEOUT al jugador mientras el GM completa el daño |
| `PREPARATION_RESERVATION_TTL_MS` (`turn-system.js`) | 120.000 ms | No: la reserva cubre solo `roll.evaluate()`; la cadena corre después de completar | Ninguno |
| `executingResolvedDamageActions` / `preparationOperationLocks` | sin TTL | Sí / No | Ninguno (se liberan en finally) |
| `PENDING_ACTION_TERMINAL_RETENTION_MS` (`action-engine.js`) | 600.000 ms | No | Ninguno |
| Iniciativa (`initiative-foundry-adapter.js` "tirar todos") | sin timeout | Secuencial por combatiente | UX: las cadenas se suman; sin fallo |
| `combat-card.js`, `MTROL_TIE_BREAK_DELAY_MS` | sin timeout / 450 ms | No | Ninguno |
**Pedido a A5/A6 (no bloqueante):** tratar `SOCKET_TIMEOUT` de `mtrolExecuteResolvedDamage` como "resultado desconocido" y reconciliar por sync del pendingAction (o pasar `timeoutMs` ≥ 60.000 a ese request).

**Riesgos residuales:** `declined` asume que DSN emitió el broadcast antes de su check local; si no lo hizo, los remotos no ven ese dado (se prefiere no duplicar). Animaciones no esperadas pueden solaparse con el dado siguiente (cola DSN). C03 protege el mismo objeto Roll; un doble clic crea Rolls nuevos (tiradas independientes legítimas) y su debounce es de UI, fuera de A1. Tiradas privadas/ciegas: deuda futura — ningún flujo actual con Rolls usa whisper/blind/rollMode (solo `narrative-capability-service.js` susurra, sin Rolls); `showForRoll` sincroniza a todos.

**Matriz runtime Foundry R2:**
- [ ] GM DSN on + jugador DSN on; cadenas de 1, 2 y 3+ críticos (tirando GM y jugador): dado por dado con 2 s, una visual por cliente, una tarjeta sin re-animación.
- [ ] Autor con DSN on, remoto con DSN desactivado en sus ajustes: el remoto no anima ni recibe duplicados al llegar la tarjeta.
- [ ] Autor con DSN desactivado en ajustes de usuario (módulo activo), remoto on: el remoto ve la cadena por broadcast o nada, nunca dos veces; mecánica idéntica.
- [ ] Módulo DSN desactivado en el mundo: mismas pausas de 2 s, tarjeta sin skip, sin errores.
- [ ] Jugador ejecuta daño resuelto con crítico (request al GM): resultado sin aviso de timeout.
- [ ] Dos clientes tiran crítico a la vez, uno con la pestaña en segundo plano (animación DSN retenida): el otro no se bloquea; el retenido continúa tras ≤ 4 s por dado.

## QA Codex R2
Veredicto:
Hallazgos:

## R3 (OLA_1_R2_QA_PARTIAL → P1 daño ambiguo + P2 Roll parcial)
Agentes: A5 (lidera) + A1 + A6 limitado · Base `develop@bebe035` · Tests rojos `1ec57a1` · Código `787d0dc`. Veredicto: READY_FOR_QA.
- **P1 causa:** `executeResolvedDamage` (jugador) trataba `SOCKET_TIMEOUT` de `mtrolExecuteResolvedDamage` como fallo; no había consulta del resultado original; reenviar chocaba con `rolling`/`rolled` (o, tras un fallo intermedio, `available` permitía repetir Dharma/Karma con id aleatorio).
- **P1 solución (sin ledger ni coordinador nuevos):** identidad lógica = `damage.transactionId` ya existente (`damage:<pendingActionId>:<damageId>`), que es la clave del recibo durable `damage.apply` (TransactionCoordinator). El cliente la envía como `payload.operationId` y `transactionId` en ejecución y consulta (el `requestId` de transporte cambia por envío). Estados: `pending | completed | rejected | unknown` (+ `recoveryRequired`). Timeout ⇒ `unknown` + consulta autoritativa acotada (6×5 s, sólo consulta, nunca reenvía). Reenvío con el mismo id: une la ejecución en curso o devuelve `damage.operationResult` persistido sin reaplicar. Nuevo Primary: si la autoridad previa sigue activa ⇒ `pending`; si se perdió ⇒ `completed` sólo con recibo `damage.apply` completado y `afterDamageEffects` confirmados, si no `damage.status = "recovery-required"` (sin repetir; el GM cierra con CANCELAR → `gm-recovery-closed`). Fallo tras empezar efectos (cadena emitida/Dharma/daño) ⇒ `recovery-required` sin reembolso ni reintento; antes de efectos ⇒ rechazo seguro (`available`, reembolso MP, reintentable). Dharma/Karma con id hijo estable `<operationId>:destiny`. UI: sin aviso de fallo en timeout (info "pendiente de confirmación"), botón bloqueado mientras `pending/unknown`; tarjeta muestra "Daño requiere revisión del GM".
- **P2 causa:** R2 liberaba la marca del Roll ante cualquier fallo ⇒ una cadena parcialmente emitida podía regenerarse. **Solución:** estado por Roll `evaluating|completed|partial` (WeakMap). Fallo antes de la primera emisión (base animada o primer extra evaluado) ⇒ se libera; después ⇒ `partial`, error con `mtrolEvaluationPartial`/`mtrolExtraRollsEvaluated`, log `DICE_CHAIN_VISUAL_DEGRADED`; reintento ⇒ `MTROL_ROLL_EVALUATION_PARTIAL`. Las animaciones emitidas no se cancelan. Reglas, delay y evaluación secuencial intactos.

**Archivos:** `scripts/actions/action-damage-engine.js`, `scripts/actions/pending-action-presentation.js`, `scripts/runtime/action-commands.js`, `scripts/rolls/dice-engine.js`; tests nuevos `tests/damage-operation-identity-r3.test.mjs` (13), `tests/critical-chain-r3.test.mjs` (5). Fuera de A1/A5 (delegación MASTER, 1–2 líneas c/u): `tests/phase6-architecture-guardrails.test.mjs` (clasifica `clientDamageOperations` como cache de UI) y `tests/phase6-socket-command-adoption.test.mjs` (7 commands, nuevo mapeo). Sin cambios en RecoveryCoordinator, ledger, TransactionCoordinator, ReceiptStore, ready/init, items, trade.
**Contratos:** socket `mtrolQueryDamageOperation` → command `action.resolved-damage-query` (scope world, no idempotente, Primary GM; permiso: GM o dueño del actor fuente) payload `{ pendingActionId, operationId }` → `{ operationId, state, reasonCode, retryable, recoveryRequired, error, damageResult, pendingAction }`. `mtrolExecuteResolvedDamage` acepta `operationId` opcional (sin él, comportamiento previo). reasonCodes `DAMAGE_OPERATION_{TIMEOUT,PENDING,PREVIOUS_AUTHORITY_ACTIVE,RECOVERY_REQUIRED,RECONCILED,NOT_STARTED,REJECTED,CANCELLED,NOT_FOUND,MISMATCH,FORBIDDEN,UNKNOWN}`, `MTROL_ROLL_EVALUATION_PARTIAL`. Campos persistidos en `pendingAction.damage`: `executorUserId`, `operationStartedAt`, `operationResult`, `recoveryReason`, `reconciledAt`, `reconciledByUserId`; nuevo `damage.status = "recovery-required"`. Exports: `getDamageOperationId`, `queryDamageOperationAuthoritative`, `requestResolvedDamageOperation`, `reconcileDamageOperation`, `getDamageOperationClientState`, `resetDamageOperationClientState`, `configureResolvedDamageDiceOptions`, `DAMAGE_OPERATION_STATES`, `DAMAGE_OPERATION_REASON_CODES`, `mtrolEstadoEvaluacionRoll`; `serializeResolvedDamageResult` se define en el motor y `action-commands.js` lo re-exporta.
**Tests:** rojo `1ec57a1` sobre código R2: 18/18 fallan (13 P1 + 5 P2). Verde `787d0dc`: 18/18 (5 ejecuciones idénticas); focalizados (r3 ×2, r2, sequence, chat-roll-breakdown, opposed-damage-flow, phase6 socket/guardrails) 106/106; `npm test` 1679/1678/0/1 (+18 vs R2 1661). Cubre: cadena de 16 críticos (32 s) > timeout, ACK tardío, ACK perdido, solicitud perdida (NOT_STARTED → reenvío), reenvío durante/tras ejecución, cambio de Primary (sin recibo / con recibo / autoridad previa activa), fallo al escribir HP tras Dharma, recarga del cliente, fallo parcial tras el primer extra, permisos/identidad, efectos exactamente una vez (HP 1 escritura, MP, Dharma/Karma, tarjeta, resto del actor intacto).
**Dependencias (A6/Frente 2):** ninguna bloqueante. No hay descubrimiento eager al cambiar de Primary: la reconciliación ocurre al consultar/reenviar (cliente tras timeout o recarga). Sugerido A6: invocar `queryDamageOperationAuthoritative` para pendingActions con `damage.status = "rolling"` desde RecoveryCoordinator/ready. El recibo `damage.apply` no lleva `pendingActionId`, por eso RecoveryCoordinator no lo asocia; sin cambio requerido para este fix.
**Riesgos residuales:** (1) una autoridad anterior "zombi" que siga escribiendo tras declararse huérfana podría sobrescribir `recovery-required` con `rolled` (Foundry no ofrece CAS; mitigado: se considera viva si el usuario sigue activo). (2) Recuperación por cambio de Primary sin consulta del cliente queda perezosa (ver dependencias). (3) `recovery-required` tras efectos parciales no reembolsa MP: decisión del GM. (4) Reconciliado desde recibo puede faltar la tarjeta de combate (presentación) y `totalBaseDanio` = 0 en el resultado reconstruido. (5) Retención de pendingActions terminales (600 s): consultas posteriores devuelven `unknown/NOT_FOUND`.
**Runtime Foundry (mundo de prueba aislado, GM A + GM B + jugador, DSN on):**
- [ ] GM lento / cadena > 30 s: en el GM, DevTools → Sources, breakpoint en `executeCompetenciaDamage` (`systems/mtrol/scripts/actions/action-damage-engine.js`); el jugador pulsa LANZAR DAÑO; mantener > 30 s y continuar. Esperado: sin aviso "no fue resuelta"; info "pendiente de confirmación"; al continuar, tarjeta y HP una vez; el botón no reaparece.
- [ ] ACK perdido: en el jugador, DevTools → Network → WS throttling "Offline" justo tras pulsar (o bloquear `mtrolSocketResponse` con un `game.socket.off` temporal); restaurar a los 30 s. Esperado: consulta automática → resultado; HP/MP/Dharma una vez.
- [ ] Reenvío / recarga: con el GM retenido, en la consola del jugador `const m = await import("/systems/mtrol/scripts/actions/action-damage-engine.js"); await m.requestResolvedDamageOperation("<pendingActionId>")` (misma identidad) y/o F5; luego `await m.reconcileDamageOperation("<pendingActionId>")`. Esperado: `pending` mientras el GM procesa, `completed` después; daño una sola vez.
- [ ] Cambio de Primary: breakpoint en el GM A durante la cadena, cerrar su pestaña; GM B Primary; el jugador espera el timeout. Esperado: tarjeta "Daño requiere revisión del GM", sin repetición; GM B pulsa CERRAR DAÑO → "Daño cerrado por GM tras revisión".
- [ ] Fallo parcial: con DSN on, forzar error tras el primer extra (breakpoint + `throw` en consola durante la cadena): recovery-required, sin nueva cadena al reintentar.

## QA Codex R3
Veredicto:
Hallazgos:

## R4 (QA R3 CHANGES_REQUIRED → P1 consumo MP ambiguo)
Agente: A5 · Base `develop@bebe035` · Tests rojos `5871ae0` · Código `64a93d2`. Veredicto: READY_FOR_QA (CORE_R4_READY_FOR_QA).
- **Causa:** el MP adicional de la resolución usaba un `transactionId` aleatorio (`validarConsumoMP`) y `damage.additionalCostApplied` sólo se marcaba si `aplicarConsumoMP` retornaba. Un error tras escribir (28 → 27) caía en la rama "antes de efectos" ⇒ `available` sin reembolso; el reenvío generaba otro id y el recibo `resource.mp-cost` pendiente bloqueaba el segundo débito (`conflicting-actor-transaction`).
- **Solución (sólo `action-damage-engine.js`):** id estable `<damage.transactionId>:mp` sobre el recibo `resource.mp-cost` existente (TransactionCoordinator, sin ledger nuevo); `:mp:<n>` sólo si el intento previo terminó en fallo seguro (`failed` no-effects/rolled-back) o fue reembolsado (`:refund` completado). El id se persiste en `damage.additionalCostTransactionId` ANTES de escribir. Ante error se consulta el recibo: sin efecto ⇒ rechazo seguro (`available`, reintentable); `completed` ⇒ ACK perdido, se reutiliza el resultado y la operación continúa; `applied`/checkpoint `resource-applied` ⇒ reconcilia con el mismo id (el coordinador completa sin re-aplicar); ambiguo (write-intent sin resultado, applying, recovery-required) ⇒ `recovery-required`, sin reembolso ni reintento. Débito confirmado + fallo antes de efectos ⇒ reembolso idempotente (R3); si el reembolso falla ⇒ `recovery-required`. Huérfana por cambio de Primary: `recoveryReason` incluye la evidencia MP.
- **Contrato:** ids `<op>:mp`, `<op>:mp:<n>`, `<op>:mp[:n]:refund`. Sin estados nuevos. Nuevos `damage.recoveryReason`: `mp-debit-ambiguous`, `mp-refund-failed`, `damage-authority-lost-after-mp-debit`, `damage-authority-lost-mp-debit-ambiguous`. Query: `unknown` + `recoveryRequired` + `retryable:false`; reenvío ⇒ `DAMAGE_OPERATION_RECOVERY_REQUIRED`. Cierre: GM CANCELAR (`gm-recovery-closed`; MP no se reembolsa automáticamente).
- **Archivos:** `scripts/actions/action-damage-engine.js`; test nuevo `tests/damage-mp-identity-r4.test.mjs` (9, harness R3). Sin cambios en `scripts/runtime/*`, `scripts/rolls/*`, `mp-engine.js`, timeouts ni ledger (nada delegado a A6).
- **Tests:** rojo `5871ae0` sobre código R3: 9/9 fallan. Verde `64a93d2`: 9/9 (×3 idénticas); focalizados r3 identidad + critical-chain-r3 + phase6 socket/guardrails 33/33; `npm test` 1688/1687/0/1 (+9 vs R3 1679). Cubre: reproducción Codex exacta (MP final 27, un solo recibo `:mp`), fallo antes del débito (retry `:mp:2`), fallo tras débito aplicado sin confirmar, débito confirmado + fallo antes de efectos (reembolso + `:mp:2`), ACK MP perdido + ACK daño perdido, reenvío durante/después, cambio de Primary tras débito, recibo completado reutilizado, recibo ambiguo.
- **Riesgos residuales:** (1) Foundry sin CAS: la evidencia es el recibo durable del Primary (fencing local + recovery durable). (2) `recovery-required` por MP ambiguo exige revisión manual del MP por el GM. (3) Límite de 20 intentos derivados por operación (error explícito, sin efecto).
**Runtime Foundry (mundo aislado, GM + jugador, habilidad con `damageCostType: basic`, MP 28 al resolver):**
- [ ] Error tras escribir MP: en el GM, breakpoint en `aplicarConsumoMPAuthoritative` tras `canonicalActor.update`, `throw` desde consola. Esperado: MP 27, tarjeta "Daño requiere revisión del GM", reenvío rechazado, MP sigue 27; GM CERRAR DAÑO.
- [ ] Fallo antes del débito (breakpoint antes de `beforeWrite` + `throw`): MP 28, botón disponible; reintento debita 1 una vez.
- [ ] ACK perdido / cambio de Primary: igual que matriz R3; verificar MP descontado exactamente una vez y recibo `<op>:mp` en `flags.mtrol.runtime.receipts` del combate.

## QA Codex R4
Veredicto:
Hallazgos:

## R5 (QA R4 CHANGES_REQUIRED → P1-A cierre incompleto vía CANCELAR + P1-B error de lectura del recibo)
Agentes: A5 + A6 (delegado) · Base `develop@bebe035` · Rojo `b4a2323` · Código `0e4d61f`. Veredicto: CORE_R5_READY_FOR_QA.
**Auditoría de salidas (daño × recibo `resource.mp-cost` `<op>:mp[:n]` y `:refund`):**
| Daño | Recibo MP | ¿Permitido? | Siguiente acción |
| --- | --- | --- | --- |
| available | ausente / failed no-effects·rolled-back / completed+refund completed | Sí | Reintento (`:mp` o `:mp:<n>`) |
| available | ilegible al elegir id | Sí (sin escritura) | Rechazo `DAMAGE_MP_RECEIPT_UNREADABLE`; antes R4 elegía id a ciegas |
| rolling | en curso propio | Sí | Esperar; huérfano ⇒ reconcile R3/R4 |
| rolled | completed | Sí | Terminal |
| recovery-required | completed / confirmed / ambiguo / ilegible | Sí | GM CERRAR (antes R4: ilegible ⇒ available ✗) |
| close-pending (nuevo) | ambiguo sin decisión / ilegible / >1 ambiguo | Sí | Decisión GM o reintento de cierre |
| cancelled gm-recovery-closed | recovery-required / applying / applied | **No** (era el P1-A) | Ya no alcanzable: el cierre resuelve antes |
| cancelled gm-recovery-closed | completed (debitado) / failed no-effects (no debitado) / ausente | Sí | Terminal; nuevos consumos libres |
| cancelled gm-cancelled | ausente / failed seguro / completed+refund | Sí | Terminal (sólo desde available) |
- **P1-A causa:** `cancelResolvedDamageAuthoritative` cerraba el daño sin mirar el recibo MP; `recovery-required` bloqueaba al Actor en `assertNoBlockingTransaction`. **Solución:** cierre en 3 fases idempotente/reanudable: (1) persiste `damage.status="close-pending"` + `damage.closure` (+ decisión si viene); (2) resuelve `<op>:mp`, `:mp:<n>` y sus `:refund`: completed ⇒ debitado; confirmed (checkpoint `resource-applied`/applied+result) ⇒ `TransactionCoordinator.execute` mismo id con la regla de reconcile de `runActorResourceTransaction` (completa sin re-aplicar); no terminal sin `resource-write-intent` ⇒ `failed no-effects` por evidencia (el checkpoint se persiste antes de `actor.update`); ambiguo ⇒ exige decisión GM `debited|not-debited` (débito NETO: cost→completed/failed, refund→inverso); ilegible ⇒ espera. Nunca escribe MP ni borra recibos. (3) recién entonces `cancelled`/`gm-recovery-closed`. Fallo o cambio de Primary a mitad ⇒ queda `close-pending`; cualquier Primary retoma con la decisión persistida. CANCELAR sobre `cancelled` ⇒ no-op. Sólo GM pide; sólo Primary escribe.
- **P1-B causa:** `readDamageApplyReceipt` tragaba excepciones ⇒ `null` ⇒ "sin efecto" ⇒ `available`. **Solución:** `locateDamageReceipt` (sin tragar) + evidencia `absent|no-effects|applied|confirmed|ambiguous|unreadable`. Tras error: ilegible ⇒ `recovery-required` (`mp-receipt-unreadable`). Ausente ⇒ reintentable sólo porque el protocolo lo prueba (begin persistido antes de apply; write-intent antes de update).
**Archivos:** `scripts/actions/action-damage-engine.js`, `scripts/actions/pending-action-presentation.js` (botones MP FUE/NO FUE DEBITADO, REINTENTAR CIERRE); A6 delegado: `scripts/runtime/action-commands.js` (+`mpDecision` en `action.resolved-damage-cancel`, 4 líneas). Test nuevo `tests/damage-mp-close-r5.test.mjs` (12). Sin cambios en `scripts/rolls/*`, `mp-engine.js`, ReceiptStore/TransactionCoordinator/RecoveryCoordinator, timeouts, ledger, DND-01.
**Contrato:** `damage.status="close-pending"`; `damage.closure={requestedAt,requestedByUserId,state(resolving-mp|awaiting-gm-mp-decision|mp-receipt-unreadable|mp-multiple-ambiguous|closed),decision,decidedByUserId,decidedAt,attempts,lastAttemptAt,lastAttemptByUserId,lastError,mpReceipts[],mpOutcome(debited|not-debited),mpResolutionSource(durable-evidence|gm-decision),closedAt,closedByUserId}`. Recibo: `resolution={source,decision,resolvedAs,decidedByUserId,decidedAt,resolvedByUserId,resolvedAt,previousStatus,evidence,evidenceCheckpoints,pendingActionId,damageTransactionId}`, `result.administrativeResolution`. reasonCodes `DAMAGE_OPERATION_CLOSE_PENDING`, `DAMAGE_MP_RECEIPT_UNREADABLE`; recoveryReasons `mp-receipt-unreadable`, `damage-authority-lost-mp-receipt-unreadable`. `cancelResolvedDamageAuthoritative(id,{requestingUserId,mpDecision})`, `cancelResolvedDamage(id,{mpDecision})`; export `DAMAGE_MP_RECEIPT_EVIDENCE`.
**Tests:** rojo `b4a2323` sobre `5d4e95a`: 10/12 fallan (2 verdes de guarda: recibo ausente, reenvío tras cierre). Verde `0e4d61f`: 12/12 (×3 idénticas); focalizados r5+r4+r3+opposed-damage-flow+phase6 socket/guardrails 87/87; `npm test` 1700/1699/0/1 (+12 vs R4 1688). Cubre: débito aplicado+error, consulta que lanza (tras error y al elegir id), recibo ausente, CANCELAR con débito confirmado / confirmed sin completar / sin débito (sin write-intent y ausente) / ambiguo (decisión obligatoria, valor inválido, no-GM), CANCELAR repetido, fallo durante el cierre, cambio de Primary durante el cierre, consumo legítimo posterior con otro id, reenvío original tras cierre, sin duplicar HP/MP/tarjetas/recibos.
**Riesgos residuales:** (1) La decisión GM es administrativa: si el GM afirma mal, el recibo queda coherente con su decisión, no con el MP real (trazado en `resolution`). (2) Recibos `damage.apply`/`:destiny` recovery-required tras efectos parciales siguen bloqueando al objetivo tras el cierre (fuera de este contrato MP; candidato R6/A6). (3) Fallo al publicar el estado final con recibos ya resueltos: en memoria `cancelled`; tras recarga `close-pending` y reintento por evidencia. (4) Sin CAS: fencing local + recovery durable.
**Runtime Foundry (mundo aislado, GM A + GM B + jugador, `damageCostType: basic`, MP 28):**
- [ ] Repro Codex: breakpoint en `aplicarConsumoMPAuthoritative` tras `canonicalActor.update` + `throw`. CERRAR DAÑO ⇒ "Cierre pendiente" con MP FUE/NO FUE DEBITADO; MP 27 intacto. Pulsar MP FUE DEBITADO ⇒ "Daño cerrado por GM tras revisión"; recibo `<op>:mp` `completed` con `resolution`; nueva habilidad con coste MP funciona (MP 26).
- [ ] Débito completado + fallo de HP (breakpoint `throw` en escritura HP): CERRAR DAÑO cierra directo, sin preguntar, MP 27.
- [ ] Cambio de Primary durante el cierre: breakpoint en GM A dentro de `resolveDamageMpDependency`, cerrar pestaña; GM B pulsa REINTENTAR/CERRAR ⇒ cierra con la decisión de A.
- [ ] Reenvío del jugador tras el cierre (consola R3) ⇒ `DAMAGE_OPERATION_CANCELLED`, MP sin cambios.

## QA Codex R5
Veredicto:
Hallazgos:

## R6 autoridad (A5 — presentación de pendingActions)
**Causa (P1-A Codex):** `recoverPendingActionPresentation` sólo dependía del guard de entrada del RecoveryCoordinator; tras `await fromUuid` (y `prepareResolutionChatRolls`, animación DSN, cola del repositorio) escribía sin revalidar ⇒ el GM que perdió el Primary ejecutaba `ChatMessage.create`/`update`/`persistPendingAction`. Además `updateResolutionMessage` tragaba cualquier error y seguía hacia `create`.
**Corrección:** contexto de autoridad propagado a todas las funciones internas; validación tras cada await y justo antes de cada escritura; `persistPendingAction(pa, { writeGuard })` valida antes de encolar, en el mutator (dentro de la cola) y pasa `{ writeGuard }` a `runtimeRepository.mutate` (con PR #6 el repositorio también lo invoca). `updateResolutionMessage` relanza si la autoridad caducó. In-flight compartido sólo con el mismo `assertAuthority` (un pase caducado no contamina al nuevo Primary). Sin mecanismos nuevos.
**Contrato:** `recoverPendingActionPresentation(pendingAction, combat?, { assertAuthority }?)` (también `(pendingAction, { assertAuthority })`). `assertAuthority(): true | throws`. Pérdida ⇒ se propaga el error del guard, sin más escrituras (el llamador detiene el pase; no escribe recovery-required ni notifica). Sin opción ⇒ comportamiento previo. Internos: `createPendingActionMessage(pa, { assertAuthority })`, `createResolutionMessage(pa, result, { assertAuthority })`, `updateResolutionMessage(pa, { assertAuthority })`, `mtrolCreateRollMessage(data, { mtrolWriteGuard })` (no se reenvía a Foundry).
**Archivos:** `scripts/actions/action-engine.js`, `scripts/actions/pending-action-presentation.js`, `scripts/rolls/chat-rolls.js` (sólo guard antes de `ChatMessage.create`; motor de dados intacto), `tests/pending-presentation-authority.test.mjs` (8).
**RED/GREEN:** rojo `61f2334` sobre `ca45eba`: 6/7 fallan (verde sólo el flujo legítimo). Verde `e92d1a0`: 8/8. `npm test` 1708/1707/0/1 (+8 vs 1700).
**Inventario de fronteras (PendingAction / ChatMessage desde recovery):**
| Entrada | Esperas | Escritura efectiva | Autoridad | En cola | Caducada | Test |
| --- | --- | --- | --- | --- | --- | --- |
| restore → `applyResolutionMessageUpdate` | `prepareResolutionChatRolls` (render) | `message.update` action-engine.js:2355 | assert entrada + tras await | n/a | lanza; no se traga | #2, #4, #7 |
| restore → `createPendingActionMessage` | `fromUuid` | `ChatMessage.create` pending-action-presentation.js:20 | assert tras fromUuid | n/a | lanza, sin create | #1 (Codex) |
| restore → `createResolutionMessage` (existente) | 2×`fromUuid`, render | `existing.update` p-a-p.js:168 | assert antes de update | n/a | lanza | #4 |
| restore → `createResolutionMessage` (nuevo) | idem + animación DSN | `ChatMessage.create` chat-rolls.js:209 | assert antes y `mtrolWriteGuard` tras animación | n/a | lanza | #6 (cobertura de llamadas) |
| restore → `persistPendingAction` (relink/recreate) | cola `runtimeRepository.mutate` | `combat.update` vía mutate action-engine.js:156 (llamadas :533, :544) | assert antes de encolar | mutator + `writeGuard` (PR #6) | lanza dentro de la cola, sin escribir | #3 |
| pases concurrentes (relevo) | operación en vuelo | — | in-flight por contexto | — | nuevo Primary recupera | #8 |
| flujo legítimo sin contexto | — | igual que antes | ninguna | ninguna | n/a | #5 |
Escrituras enviadas antes del relevo no se revierten (sin CAS/fencing en Foundry); sólo se impide iniciar nuevas (#3 escritura previa, #4 update enviado).
**Dependencia PR #6:** `RecoveryCoordinator.recover` hoy llama `this.recoverPresentation?.(pendingAction, combat)`; debe pasar `(pendingAction, combat, { assertAuthority: guard })` y tratar el error con `rethrowIfAuthorityLost`. Hasta entonces la presentación conserva sólo el guard de entrada de PR #6.

## QA Codex R6
Veredicto:
Hallazgos:

### R6 MASTER — sonda de pérdida en "mensaje de resolución nuevo"
- `tests/chat-roll-write-guard-r6.test.mjs` (2 tests): la autoridad cae durante la animación del Roll restante previa a `ChatMessage.create` (chat-rolls.js:209) ⇒ rechazo con el error del guard y 0 creates; con autoridad vigente, 1 create y el guard no se reenvía a Foundry.
- Prueba protección existente (sin cambio de código). Mutación verificada: comentar `mtrolWriteGuard?.()` ⇒ 2/2 fallan.

### R7 cierre MP (A5)
- Contrato: `cancelResolvedDamageAuthoritative` hereda scope (`{ authority }`, `authorityContext`, `assertAuthority`) o abre `liveAuthorityScope()` tras el retorno idempotente (`cancelled`); el scope viaja como `{ authority }` a `closeRecoveryRequiredDamage` → `resolveDamageMpDependency` → recibos → `publishPendingDamageState` → tarjeta → cierre de turno. Pérdida de autoridad ⇒ se lanza (no se traga) y la vista local vuelve al último estado persistido (`restorePendingActionFromRuntime`, sólo memoria) para que el Primary vigente retome desde la evidencia durable (intención + decisión GM ya persistidas).
- Inventario transitivo (entrada → awaits → escritura efectiva → frontera → clasificación → test):
  - cancel → close: (sin await previo) `persistPendingActionRuntime` → `runtimeRepository.mutate` → combat.update (close-pending) → `pendingAction:runtime` + writeGuard en cola → Autoritativa protegida → R7-MP3.
  - close → fromUuid(actor) → TC.execute (reconcile del recibo) → `receipt:mp-reconcile` (+ `authorityContext` al TC) → protegida → R5 + R7-MP2.
  - close → `store.update` del recibo MP (evidencia/decisión GM) → `receipt:mp-resolution` + writeGuard → protegida → R7-MP1/MP4.
  - close → publicación de error/reintento (`closure.lastError`) → `pendingAction:runtime` → protegida (rechazada tras relevo, close-pending queda) → R7-MP4.
  - close → publicación `cancelled` → `pendingAction:runtime` → `pendingAction:broadcast` (socket) → `chatMessage:update:resolution` (tras await de tiradas) → protegida → R7-MP1/MP5.
  - close/cancel → fromUuid(actor) → `completeResolvedTurnAction` → `turn:complete-resolved-action` (delegación revalidada) → protegida → R7-MP5.
  - cancel ordinario (daño `available`) → mismas fronteras con scope vivo → protegida → R7-MP6/MP7.
  - Reacción DND → `completeReactionMovementAuthoritative(id, payload, { authority })` → assert tras awaits → `pendingAction:runtime` (+cola) → broadcast → tarjeta → cierre de turno → protegida → R7-MP8 (+ DND R7-M6).
  - Presentación de recovery: `createPendingActionMessage`/`createResolutionMessage`/`mtrolCreateRollMessage` aceptan `{ authority }` o el `assertAuthority` R6 → `chatMessage:create:pending|update:resolution|create:roll` → protegida → R6 presentación + R6 chat-roll.
  - Sin authority: `publishPendingDamageState` de la ejecución de daño, tirada ordinaria, oposición viva y comando `opposition.reaction-complete` → Operación ordinaria legítima (contrato previo, fuera de alcance R7; allowlist). `reconcileDamageOperation` → consulta cliente sin escritura persistente → ordinaria.
  - Fallo de la operación viva tras relevo dentro del TC (recibo propio `recovery-required`) → Excepción G0 (sin cambios).
- `action-commands.js` sin cambios: el handler llama a la entrada autoritativa, que abre/hereda el scope.
- Guardrails: `tests/authority-boundary-guardrails-core.test.mjs` (9 mutaciones detectadas). Fault injection: `tests/authority-fault-injection-mp-close-r7.test.mjs` R7-MP1..MP8, `startedAfterRelay()` vacío, sin tarjeta tras el relevo.
- Riesgos residuales: sin CAS/fencing servidor; escritura ya enviada no se cancela; si el relevo cae tras persistir `cancelled` y antes del cierre de turno/tarjeta, el Primary vigente ve `cancelled` (idempotente) y no re-completa el turno ni re-publica la tarjeta (avance manual del GM; la tarjeta se corrige en la siguiente actualización); `validateWriteContext` por firma (A→B→A).
