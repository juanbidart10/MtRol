# Brief — wave3/turn-consume-api (infraestructura compartida W3-INFRA)

RIESGO: CRÍTICO (contrato compartido + autoridad + persistencia de turno) · OWNER: MASTER (commit idéntico en las ramas consumidoras; mantenimiento posterior A5) · RAMA: `wave3/turn-consume-api` · BASE: `develop@ee7ed4d`
REVISIÓN PREVENTIVA CODEX: requerida (decisión arquitectónica: interfaz única de consumo de turno + punto de extensión de recovery)

Consumidores: PICKUP-01 (`docs/briefs/wave3-pickup-01.md`), ATTR-INTERACTION-01 (`docs/briefs/wave3-attr-interaction-01.md`), GROUND-MOVE-01 (`docs/briefs/wave3-ground-move-01.md`). Hallazgo de plan: TURN-CONSUME-API (P2, `MTROL-1.5.0-PLAN.md` §6).

## Objetivo
Una sola interfaz autoritativa para «consumir el turno» de un personaje en combate, idempotente por id de operación, con reserva previa (claim) para que un intento fallido no consuma el turno, y con la semántica de consumo (pregunta abierta 1) como punto de configuración. Incluye el punto de extensión de recovery que PICKUP, ATTR y GROUND-MOVE necesitan sin tocar `ready.js` en paralelo.

## Alcance
Incluido:
1. `scripts/combat/turn-consume-service.js` (nuevo): `claimTurnAction`, `commitTurnConsumption`, `releaseTurnClaim`, `consumeTurnNow`, `getTurnClaim`, `registerTurnConsumeSettings`.
2. Flag nuevo del Combatant `turnConsumption` (constante en `turn-state.js`).
3. `getActionGuard` reconoce un claim vigente de otra operación como «acción en curso» (aditivo).
4. `startCombatantTurnAuthoritative` limpia el claim del combatiente que inicia turno (aditivo, una escritura más en el mismo punto donde ya limpia `grantedMovement`/`turnResolution`).
5. Setting de mundo `mtrol.turnConsumptionMode` ∈ {`exhaust`, `advance`} (GM, `config: true`).
6. Punto de extensión de recovery: `scripts/runtime/recovery-extensions.js` (nuevo) + iteración en `ready.js runRecoveryPass`; `recoverGroundTransactions` acepta un conjunto de comandos (hoy filtra solo `ground.drop`, `recovery-coordinator.js:215`).

Excluido: reglas de acciones existentes (ataque, competencias, movimiento, Preparación), `advanceTurnOnce` (se reutiliza tal cual), HUD, cualquier UI. Sin cambios de comportamiento para rutas que no llamen a la API.

## Estado real relevante (develop@ee7ed4d)
- Turno: `turnState` normalizado (`turn-state.js:47–66`) descarta campos desconocidos, así que la evidencia de consumo **no** puede vivir dentro de `turnState`: va en un flag propio.
- Patrón «agotar» ya existente: `consumeTurnForPreparation` (`turn-state.js:153–160`) pone `actionConsumed: true` y movimiento 0; `getActionGuard` (`turn-system.js:690–776`) rechaza con «La acción de este turno ya fue consumida».
- Patrón «avanzar»: `advanceTurnOnce` (`turn-advance-service.js:17–72`), idempotente por firma `combatId:round:turn:combatantId`, con fronteras R7 (`turnAdvance:setFlag`, `combat:nextTurn`) y excepción documentada `turnAdvance:release-own-mark`. `endTurnAuthoritative` (`turn-system.js:1723–1741`) limpia `grantedMovement` y rechaza con resolución pendiente.
- Autoridad: `movementAuthority` (`turn-system.js:114–116`) = `resolveAuthorityScope(options) ?? liveAuthorityScope()`. Es el patrón a reutilizar.

## Contrato

### Identidad y firma
- `operationId`: string no vacío provisto por el dominio llamador. Convención: `<dominio>:<transactionId>` (p. ej. `ground.pickup:<tx>`, `attr:<requestId>:<participantKey>:<attemptId>`, `ground.carry:<tx>`).
- `signature` del turno: la misma de `turnSignature` (`turn-advance-service.js:9–11`). Un claim o consumo sólo vale para la firma con la que se creó.

### Persistencia
Flag `flags.mtrol.turnConsumption` del Combatant activo (escritura vía `writeCombatantFlag`, `turn-state-repository.js:7`):
```
{ version: 1, signature, mode,            // mode congelado al claim
  claim:    { operationId, source, actorUuid, reactive: false, claimedAt } | null,
  consumed: { operationId, source, mode, at, advanced: bool, advanceDeferred: null|reason } | null }
```
Un valor con `signature` distinta de la firma vigente se trata como inexistente (no requiere limpieza para ser correcto; `startCombatantTurnAuthoritative` lo limpia por higiene).

### Operaciones (todas sólo en el Primary; `{ authority }` opcional, por defecto `liveAuthorityScope()`)
| Operación | Entrada | Salida | Errores (`reasonCode`) |
| --- | --- | --- | --- |
| `claimTurnAction` | `{ actorUuid, operationId, source, reactive = false }` | `{ applicable, claimed, duplicate, signature, mode }` | `TURN_NOT_ACTIVE` (no es el turno del actor), `TURN_ACTION_CONSUMED`, `TURN_CLAIM_CONFLICT` (otro `operationId` con claim vigente), `TURN_STATE_SYNCING` (`isCurrentState` falso), `TURN_ACTION_PENDING` (PendingAction/receipt de oposición pendiente, mismas condiciones que `getActionGuard`) |
| `commitTurnConsumption` | `{ operationId }` | `{ applicable, consumed, duplicate, mode, advanced, advanceDeferred, skipped }` | `TURN_CLAIM_MISSING` sólo si nunca hubo claim con ese id para la firma vigente y la firma no cambió |
| `releaseTurnClaim` | `{ operationId, reason }` | `{ released, duplicate }` | nunca lanza por estado; sólo por autoridad |
| `consumeTurnNow` | `{ actorUuid, operationId, source }` | igual que commit | igual que claim |
| `getTurnClaim` | `(combatant)` | lectura pura | — |

Reglas:
- **Fuera de combate** (`activeCombat()` nulo) y **reactivo** (`reactive: true`): `{ applicable: false }`, sin escrituras. Una solicitud reactiva nunca consume el turno siguiente.
- **Idempotencia:** `claim` con el mismo `operationId` y firma vigente → `duplicate: true`. `commit` repetido → `duplicate: true` con el mismo resultado persistido en `consumed`. `release` de un claim ajeno o inexistente → `{ released: false }` sin escribir.
- **Turno cambiado** entre claim y commit (firma distinta o combate terminado): `commit` devuelve `{ consumed: false, skipped: "turn-changed" | "combat-ended" }` sin escribir. Nunca se consume retroactivamente el turno siguiente del actor.
- **Commit** (firma vigente y claim propio): (1) `writeTurnState` con `actionConsumed: true`, movimiento base/extra 0, `followUpAttackAvailable: false` (misma forma que `consumeTurnForPreparation`); (2) `consumed` en el flag; (3) según `mode` congelado:
  - `exhaust`: fin. El turno queda agotado; el GM o el jugador lo cierran con el «Finalizar turno» existente (`endTurn`).
  - `advance`: mismas precondiciones que `endTurnAuthoritative` (sin `turnResolution` pendiente; se limpia `grantedMovement`) y `advanceTurnOnce(context, { reason: "turn-consume:<source>", completionId: operationId, authority })`. Si hay resolución pendiente, no avanza: `advanceDeferred: "resolution-pending"` y queda como `exhaust`.
- **Orden de escrituras del commit:** `turnState` → `turnConsumption.consumed` → avance. Recovery: si `consumed` existe, el commit es idempotente y sólo reintenta el avance (que ya es idempotente por firma).
- **Frontera de escritura:** cada escritura efectiva pasa por `authoritativeWrite(scope, label, write)`: `turnConsumption:setFlag`, `turnState:setFlag` (etiqueta existente), y para el avance las de `advanceTurnOnce`. Sin `await` entre la validación y la escritura (regla R7/R8).
- **Autoridad:** `resolveAuthorityScope(options) ?? liveAuthorityScope()` (lanza `NOT_PRIMARY_GM` fuera del Primary). La API no tiene ruta de socket propia: siempre la invoca el Primary desde un comando de dominio ya autenticado.

### `getActionGuard` (aditivo)
Si existe `turnConsumption.claim` con firma vigente y `operationId !== actionAttemptId`, devuelve `{ allowed: false, reason: "Hay una acción del turno en curso." }`. Esto impide que el jugador ataque mientras su pickup o tirada está en vuelo (y viceversa: el claim falla con `TURN_ACTION_PENDING` si hay una acción pendiente).

### Interacción con receipts
La API no crea receipts. El dominio llamador registra en su propio receipt los checkpoints `turn-claimed` (con `signature`, `mode`) y `turn-consumed` / `turn-released`. Su `reconcile` llama a `commitTurnConsumption` o `releaseTurnClaim`; ambas son idempotentes, así que el recovery puede repetirlas.

### Pregunta abierta 1 como punto de configuración
- Setting `mtrol.turnConsumptionMode` (mundo, GM). **Valor por defecto provisional: `exhaust`** (reversible: el GM siempre puede avanzar; `advance` no se puede deshacer). El valor definitivo lo fija Dirección; la implementación debe entregar y testear ambos modos.
- El modo se congela en el claim (`mode`) para que un cambio de setting durante una operación no altere su resultado ni su recovery.

### Punto de extensión de recovery (W3-INFRA)
- `scripts/runtime/recovery-extensions.js` (nuevo, A6/MASTER): `registerRecoveryStep(name, run)`; `listRecoverySteps()`. `run(authority)` recibe el mismo objeto `passAuthority` que hoy usan los pasos de `ready.js:198–203` y debe devolver `{ authorityLost?: true }` o lanzar errores de autoridad (`isAuthorityLoss`).
- `ready.js runRecoveryPass`: después de los cuatro pasos actuales, itera `listRecoverySteps()` con la misma política de corte por autoridad.
- `recovery-coordinator.js recoverGroundTransactions`: nueva opción `commands` (por defecto `["ground.drop"]`, comportamiento idéntico). `ready.js recoverGroundRuntime` pasa `commands` desde un export de `ground-commands.js` (`GROUND_RECOVERABLE_COMMANDS`) y llama a un despachador por comando (`recoverGroundTransaction`, A3) en lugar de `recoverGroundDropTransaction`. Hasta que PICKUP exista, el export vale `["ground.drop"]` y el despachador delega en `recoverGroundDropTransaction`.

## Invariantes
- TC-INV-1: como máximo un `consumed` por firma de turno; como máximo un `claim` vigente por firma.
- TC-INV-2: una operación fallida que libera su claim nunca deja `actionConsumed` modificado por la API.
- TC-INV-3: el commit nunca escribe sobre una firma distinta de la del claim.
- TC-INV-4: ninguna escritura de la API se inicia con un scope caducado (ADR 0001).
- TC-INV-5: fuera de combate o reactivo, cero escrituras.
- TC-INV-6: el pase de recovery conserva orden y política de corte de los pasos existentes; un paso de extensión que falla no aborta los siguientes (salvo pérdida de autoridad).

## Dependencias
Ninguna previa. Bloquea a PICKUP-01, ATTR-INTERACTION-01 y GROUND-MOVE-01 (camino crítico: debe estar integrado o commiteado idéntico en sus ramas antes de su GREEN).

## Ownership (lista cerrada)
| Archivo | Cambio | Dueño de origen |
| --- | --- | --- |
| `scripts/combat/turn-consume-service.js` | nuevo | MASTER (pasa a A5 al integrar) |
| `scripts/combat/turn-state.js` | `+ export const MTROL_TURN_CONSUMPTION_FLAG = "turnConsumption"` | A5 (delegado a MASTER) |
| `scripts/combat/turn-system.js` | `getActionGuard` (+~6 líneas), `startCombatantTurnAuthoritative` (+1 escritura) | A5 (delegado a MASTER) |
| `scripts/runtime/recovery-extensions.js` | nuevo | A6 (delegado a MASTER) |
| `scripts/runtime/recovery-coordinator.js` | opción `commands` en `recoverGroundTransactions` | A6 (delegado a MASTER) |
| `scripts/core/ready.js` | iterar extensiones; Ground por despachador | A6 (delegado a MASTER) |
| `scripts/core/init.js` | `registerTurnConsumeSettings()` (+2 líneas) | A6 (delegado a MASTER) |
| `scripts/runtime/ground-commands.js` | `GROUND_RECOVERABLE_COMMANDS` + `recoverGroundTransaction` (delegador, sin lógica nueva) | A3 (delegado a MASTER) |
| `tests/turn-consume-api.test.mjs`, `tests/recovery-extensions-w3.test.mjs` | nuevos | MASTER |
| `tests/authority-boundary-guardrails-movement.test.mjs` | fila del archivo nuevo en la tabla de escrituras | A5 (pedido por handoff; MASTER lo aplica con delegación registrada) |

Las delegaciones se registran en `AGENTS.md` al integrar, como en Ola 1.

## Riesgos y escenarios adversariales
1. Doble clic / reintento por timeout de socket: mismo `operationId` → `duplicate`; distinto `operationId` → `TURN_CLAIM_CONFLICT` para el segundo.
2. Claim huérfano (el dominio cae entre claim y commit/release): el recovery del dominio lo resuelve desde su receipt; si el receipt no existe (fallo antes de checkpoint), el claim bloquea el turno hasta que (a) el GM finaliza el turno (`endTurn`), o (b) cambia la firma. Mitigación: el dominio escribe `turn-claimed` en su receipt **antes** de devolver control; el claim sin receipt sólo puede ocurrir si falla la escritura del checkpoint, y ese error se compensa con `releaseTurnClaim` en el mismo `catch`. Riesgo residual: interrupción de proceso exactamente entre la escritura del claim y la del checkpoint → turno bloqueado hasta acción del GM (no hay pérdida de datos). Codex debe evaluar si se acepta o si se exige escribir primero el checkpoint (`turn-claiming`) y después el claim.
3. Relevo de Primary entre `turnState` y `consumed`: el nuevo Primary ve `actionConsumed: true` sin `consumed`. El `reconcile` del dominio repite `commit`: la escritura de `turnState` es idempotente (valor absoluto) y escribe `consumed`.
4. Modo `advance` con PendingAction pendiente: no se avanza; queda agotado y se informa `advanceDeferred`.
5. El GM avanza el turno manualmente con un claim vigente: la firma cambia, el commit posterior devuelve `skipped: "turn-changed"`. El dominio decide (PICKUP: la recogida queda hecha y no consume nada; ver su brief).
6. Combat borrado: `skipped: "combat-ended"`.
7. Dos GM: sólo el Primary escribe; un GM no Primary que llame obtiene `NOT_PRIMARY_GM`.

## Criterios de aceptación
1. Los cinco escenarios de idempotencia (claim dup, commit dup, release ajeno, commit tras cambio de turno, commit fuera de combate) devuelven lo especificado sin escrituras extra (contador de escrituras en el doble).
2. Con `exhaust`: `getActionGuard` rechaza acciones posteriores; `endTurn` sigue funcionando.
3. Con `advance`: un único `Combat.nextTurn` aunque `commit` se llame N veces o desde dos rutas.
4. Fault injection de relevo (`tests/helpers/authority-fault-injection.mjs`) en cada frontera: cero escrituras iniciadas tras el relevo.
5. Guardrail estático: toda escritura cruda del archivo nuevo está dentro de `authoritativeWrite`.
6. `recoverGroundTransactions` sin `commands` se comporta byte a byte igual (tests `recovery-*` y `ground-*` sin cambios).
7. Suite completa sin regresiones (baseline CI `develop@ee7ed4d`: 1973 pass / 0 fail / 1 skip).

## Tests (RED primero)
- `tests/turn-consume-api.test.mjs`: claim/commit/release (ambos modos); idempotencia; firma cambiada; fuera de combate; reactivo; conflicto de claims; `getActionGuard` con claim; acción pendiente bloquea claim; modo congelado ante cambio de setting; relevo A→B en cada escritura (fault injection); `advance` con resolución pendiente.
- `tests/recovery-extensions-w3.test.mjs`: orden de pasos, corte por autoridad, paso que lanza no aborta los siguientes, `commands` por defecto.
- L2: `turn-*`, `combat-*`, `authority-boundary-guardrails-*`, `recovery-*`, `ground-*`, `phase6-architecture-guardrails`.
- Runtime Foundry: no requerido por sí solo; se certifica a través de PICKUP-01 y ATTR-INTERACTION-01 (ambos modos en un combate real con jugador + GM).

## Estimación
1 dA (+1 ronda de QA). Confianza A.

## Preguntas abiertas a Dirección
1. «Consumir el turno»: ¿avanzar automáticamente al siguiente combatiente (`advance`) o marcar el turno agotado y que el GM avance (`exhaust`)? El diseño soporta ambos mediante `mtrol.turnConsumptionMode`; el valor por defecto provisional es `exhaust` hasta la decisión.

## Hallazgos
Ninguno propio de este contrato. Ver los hallazgos de motor en los briefs de PICKUP-01 y STACKS-01.
