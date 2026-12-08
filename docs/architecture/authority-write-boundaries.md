# Fronteras de escritura autoritativa (DND-01 R7)

Inventario transitivo: cada ruta se sigue hasta la **escritura efectiva** en Foundry (no hasta el servicio de dominio). Contrato: `scripts/runtime/authority-boundary.js` (MASTER, compartido con PR #5). Garantía: fencing local + recovery durable; sin CAS ni fencing servidor.

## Contrato resultante

- **Creación del scope.** (1) Pase de recovery: `ready.js createRecoveryAuthority()` → `createAuthorityScope(context, { service, origin: "recovery" })`, un scope por pase (identidad local + `validateWriteContext`). (2) Operación viva con contexto: `TransactionCoordinator.execute({ authority })` o la forma R5/R6 `{ authorityContext }` (normalizada a scope). (3) Entrada viva sin contexto heredado: `liveAuthorityScope()` (A5/CORE).
- **Propagación.** El scope viaja como `{ authority }` (junto a `assertAuthority`/`authorityContext` por compatibilidad) por todas las llamadas internas: RecoveryCoordinator → receipts, reconciliadores de Actor (`reconcile(actor, id, { assertAuthority, authority })`), presentación (`recoverPresentation(pa, combat, { assertAuthority, authority })`), Ground (`recoverTransaction(sceneId, id, { assertAuthority, authority })`), movimiento (`{ authority, authorityContext, assertAuthority }`); TC → `apply`/`reconcile` (`{ authority, assertAuthority, authorityContext, checkpoint, transactionId }`).
- **Regla de frontera.** La autoridad se valida justo antes de la escritura efectiva: `authoritativeWrite(scope, label, write)`. En repositorios con cola la frontera es `persistAtBoundary` (`scripts/runtime/persistence-boundary.js`) **dentro de la cola**, tras el mutator: una escritura encolada antes del relevo se rechaza al llegar su turno.
- **Ausencia de contexto.** En rutas autoritativas `authoritativeWrite(null, …)` lanza `WRITE_CONTEXT_MISSING` (p. ej. `applyEquipmentTransition` sin scope ni guard). Contratos legítimos sin contexto que se conservan: TC sin `authority`/`authorityContext`, repositorios sin `writeGuard`/`authority`, CommandRegistry (`ReceiptStore.execute`), RecoveryCoordinator en modo booleano `isPrimaryGM` (invocaciones directas R3: no fabrica scope; el dominio usa su propio contexto).
- **Excepciones G0.** `documentedException("receipt:g0-live-interrupted")`: la operación viva interrumpida marca **su propio** receipt `recovery-required`/`failed` sin validar autoridad (nunca degrada `completed`). Registrada por el probe; no cuenta como escritura protegida.
- **Alcance de la garantía.** Cero escrituras **iniciadas** desde un contexto caducado en rutas protegidas; una escritura ya enviada a Foundry antes del relevo no se cancela; el Primary vigente reconcilia desde la evidencia durable sin duplicar efectos. `validateWriteContext` es por firma (A→B→A sin validación intermedia no cambia la generación).

## Inventario

Clasificación: **AP** = Autoritativa protegida · **OL** = Operación ordinaria legítima · **ED** = Excepción documentada. Owner: A6 (esta rama) / A5 (fila en estado objetivo; MASTER reconcilia en la composición).

| Ruta (entrada → … → escritura efectiva) | Escritura | Frontera | Clase | Owner | Test |
| --- | --- | --- | --- | --- | --- |
| Recovery combate: `recoverAuthoritative` → `repository.ensure/mutate` → `RuntimeRepository.write` | `Combat.update` (`flags.mtrol.runtime`) | `persistAtBoundary` en cola (`runtime:combat.update`) | AP | A6 | R7 combate, R5-4 |
| Recovery receipts genéricos (combat/Actor): `recoverTransactionReceipts` → `ReceiptStore.complete/transition` → repo | `Combat.update` / `Actor.setFlag(transactionRuntime)` | en cola (`runtime:*`, `receipt:actor.setFlag`) | AP | A6 | R5-2/3, R7 cola |
| PendingAction (reclasificación, notificados): `recoverAuthoritative` → `mutate` | `Combat.update` | en cola | AP | A6 | R7 combate |
| TC receipts (begin/prepared/applying/applied/complete/checkpoint/recovery-required existente) | `Combat.update` / `Actor.setFlag` / `Scene.setFlag` | en cola, scope del TC; sin pre-chequeo suelto | AP | A6 | R7 TC, R6-1..5 |
| TC compactación tras operación con scope | idem | en cola; pérdida aislada (sin escribir) | AP | A6 | phase6 compaction |
| TC operación viva interrumpida (catch) | idem | `documentedException("receipt:g0-live-interrupted")` | ED | A6 | R7 G0, G0 4/4 |
| TC sin contexto / `ReceiptStore.execute` (CommandRegistry) / `amendCompletedResult` sin `options` | idem | sin frontera (contrato previo) | OL | A6 | R7 ordinaria |
| Equipamiento recovery: pase → `recoverEquipmentTransaction(actor, id, { authority })` → TC → `reconcileEquipmentReceipt` → `applyEquipmentTransition` | `Actor.update` (slots) · `Actor.updateEmbeddedDocuments("Item")` / `Item.update` (flags) · rollback de ambos | `authoritativeWrite` (`equipment:actor-slots`, `equipment:item-flags`, `*-rollback`) | AP | A6 | R7 equipamiento, R3, R4 |
| Equipamiento vivo (`runEquipmentTransitionCommand` → TC `apply`) | idem | idem (scope del TC) | AP | A6 | equipment-authority-r2 |
| Ground recovery: pase → `recoverGroundDropTransaction(scene, id, deps, { authority })` → TC → `reconcileGroundDropReceipt` | receipt `Scene.setFlag(groundCommandReceipts)` | en cola (`receipt:scene.setFlag`) | AP | A6 | R7 ground ×2, R5 Ground |
| Ground: débito del Item fuente (vivo y recovery) → `withReservationOwnerDeleteAuthorization` | `Actor.deleteEmbeddedDocuments("Item")` | `authoritativeWrite` (`ground:source-item.deleteEmbeddedDocuments`) | AP | A6 | g3a/g3b (sin sonda de relevo propia) |
| Ground: lifecycle/repair/ledger (`GroundLifecycleService`, `GroundReconciliationService`, `SharedReservationLedger`) | `Scene.setFlag` (authority/public), ledger | `assertAuthority`/`authorityContext` en el servicio (R5) | AP (sin probe) | A3 | g1b*, g3b0 |
| Movimiento: consumo `applyMovementConsumptionAuthoritative` (P1-A) → persistencia de turnState | turnState (`Combat.update`/flags del combatiente) | objetivo: `authoritativeWrite`/cola con el `{ authority }` del TC tras cada `fromUuid` | AP | A5 | sonda Codex P1-A |
| Movimiento: `token.update` / rollback en `reconcile` y vivo | `TokenDocument.update` (Scene embebido) | objetivo: `authoritativeWrite(scope, "movement:token.update")` | AP | A5 | R6-M1..M4 |
| Movimiento: renuncia / `completeGrantedMovementAuthoritative` / grants | turnState | objetivo: idem | AP | A5 | R6-M* |
| Turno: `actor.update` (turn-system.js) | `Actor.update` | objetivo: frontera si ruta autoritativa; OL si contrato vivo sin contexto | AP/OL | A5 | — |
| Cierre MP (P1-B): close-pending → débitos/reembolsos → cancelled/errores/reintentos | `Combat.update` (estado de cierre), receipts, `Actor.update` (MP) | objetivo: toda publicación del cierre por `authoritativeWrite` con el scope; intención y decisión GM persistidas se conservan; reanudación idempotente | AP | A5 | sonda Codex P1-B |
| Presentación (PR #5): `recoverPendingActionPresentation(pa, combat, { assertAuthority, authority })` | `ChatMessage.create` / `message.update` / `persistPendingAction` (`Combat.update`) | objetivo: `authoritativeWrite` tras cada `fromUuid`/render; `persistPendingAction` en cola | AP | A5 | R6-8, PR #5 #1-#8 |
| Recovery: `setFlag/unsetFlag` directos | — | ninguno en módulos A6 (guardrail) | — | A6 | guardrail |
| Notificaciones `ui.notifications` | UI local | no es persistencia | OL | A6 | R6-1 |
| `RuntimeRepository.markAuthority` (sin llamadores) | `Combat.update` | en cola sin guard | OL | A6 | — |
| Fuera del pase: `recoverTradeTransactionsAuthoritative`, migraciones de arranque | varios | contrato propio (Trade R3) | OL | — | trade-* |

## Guardrails automatizados

- Estático: `tests/authority-boundary-guardrails-dnd.test.mjs` — tabla por archivo; toda llamada cruda (`.update(`, `.setFlag(`, `.unsetFlag(`, `*EmbeddedDocuments(`, `ChatMessage.create(`, `.delete(`) debe estar dentro de `persistAtBoundary`/`authoritativeWrite`/`documentedException` o en la allowlist con clase y motivo (conteo exacto). `wrappedCalls` exige que helpers de escritura (`writeItemFlags`, `dependencies.deleteSourceItem`) sólo se invoquen dentro de una frontera. A5 extiende la tabla con turn-system/movement-service.
- Dinámico: `tests/authority-fault-injection-recovery-r7.test.mjs` con `tests/helpers/authority-fault-injection.mjs` (relevo real; registro de escrituras antes/después).
