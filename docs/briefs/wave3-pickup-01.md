# Brief — wave3/pickup-01 (PICKUP-01: recogida desde el escenario)

RIESGO: CRÍTICO (transacción destructiva Ground → inventario, autoridad, ledger compartido, recovery) · OWNER: A3 (lidera) + A2 (sólo pedido de hook de drop en hoja, si hiciera falta) + A5 (sólo interfaz ATTR para el pickup especial) · RAMA: `wave3/pickup-01` · BASE: `develop@ee7ed4d` · RELEASE OBJETIVO: 1.5.0 (Q=1, modalidades normal y especial; el transporte físico es GROUND-MOVE-01, 1.5.1)
REVISIÓN PREVENTIVA CODEX: requerida (decisión arquitectónica: dirección inversa del drop G3B.1, recurso Ground en el ledger, id determinista del Item destino, esquema Ground v2 con `pickupMode`, pickup especial por autorización GM + ATTR)
REVISIÓN DEL CONTRATO: R2 (2026-12-19) — alineado a DEC-01 (avance automático), DEC-02 (tres modalidades), DEC-03 (autorización GM para interacciones especiales).

## Decisiones de Dirección aplicadas
- **DEC-01:** el pickup exitoso en combate consume el turno y **avanza automáticamente** (API compartida, sin modos).
- **DEC-02:** tres modalidades por objeto, marcadas por el GM (`pickupMode`):
  - (a) `normal`: adyacencia, sin tirada, sin GM, al inventario (flujo principal de este brief).
  - (b) `special`: requiere **autorización del GM** + **tirada de atributo solicitada por el GM** (ATTR-INTERACTION-01, en 1.5.0); con éxito, al inventario por la misma transacción del pickup normal.
  - (c) `transport` («no almacenable»): no entra al inventario; transporte físico con tirada ≥ 7 (GROUND-MOVE-01, 1.5.1). En 1.5.0 el GM ya puede marcarlo y el pickup lo rechaza (`GROUND_PICKUP_NOT_STORABLE`).
  - Turno en combate: pickup **exitoso** consume; pickup normal **fallido** no consume; pickup especial: la tirada consume el turno **también si falla** (interacción de atributo configurada para consumir).
- **DEC-03:** las interacciones especiales requieren autorización del GM (modalidad `special`).

## Objetivo
Permitir que un personaje recoja un objeto Ground (Q=1) a su inventario, sin equipar y con todos sus datos funcionales, con ganador único, idempotencia, conservación y recovery equivalentes a G3B.1, en las modalidades `normal` y `special` (DEC-02).

## Alcance
Incluido:
- Comando `ground.pickup` (socket `mtrolGroundPickup`) en el registro Ground existente.
- Transacción inversa al drop: reservar Ground → marcar `PICKUP_PENDING` → crear el Item en el Actor destino (sin equipar, snapshot preservado) → confirmar → tombstone del Ground → commit de la reserva → consumo de turno → completar.
- Permisos: jugador con un personaje que controla (OWNER); GM en nombre de cualquier personaje.
- Adyacencia: como máximo una casilla, con la posición persistida del Token (ADR 0002).
- Combate: sólo en el turno propio del personaje; un pickup exitoso consume el turno y avanza (DEC-01) vía `docs/briefs/wave3-turn-consume-api.md`; un pickup normal fallido no consume; el pickup especial sigue la regla de ATTR (consume aunque la tirada falle, DEC-02).
- Modalidades `pickupMode` (DEC-02): campo nuevo del Ground (esquema v2, ver «Esquema Ground v2») fijado por el GM; pickup especial con autorización + tirada (ver «Pickup especial»).
- Aviso al jugador cuando el objeto ya no está disponible; auditoría GM; mensaje discreto en chat.
- Entradas de UI: menú contextual «Recoger» sobre el Ground renderizado y arrastrar y soltar a la hoja / inventario / Token del personaje.
- Activación de `pickupEnabled` en los Ground nuevos y herramienta GM para los existentes (la misma herramienta fija `pickupMode`).
- Convivencia con Item Piles (sin tocar sus datos).
- Modo de crédito «merge» (sumar a una pila compatible): el contrato y su matriz se definen acá; se activa cuando STACKS-01 S1 entregue `resolveStackCredit` (ver «Dependencias»).

Excluido: transporte físico de objetos `transport` (GROUND-MOVE-01, 1.5.1), pickup parcial (Q>1 desde una pila del escenario: STACKS-01 S2, 1.5.1), Actors synthetic/unlinked (igual que el drop, `ground-commands.js:214–219`), objetos equipados al llegar (siempre entran sin equipar), competencias (`isMtrolObject` obligatorio), cofres, contenedores, mercaderes, botín avanzado, límites nuevos de peso o capacidad.

## Estado real (develop@ee7ed4d)
- Lifecycle ya contempla `PICKUP_PENDING` y sus transiciones (`ground-schema.js:16–61`: `ACTIVE→PICKUP_PENDING`, `PICKUP_PENDING→ACTIVE|RECOVERY_REQUIRED|TOMBSTONED`), pero `GroundLifecycleService` no tiene métodos para entrar o salir de ese estado (`ground-lifecycle-service.js:89–235`).
- El drop publica siempre `pickupEnabled: false` y **lo verifica** (`ground-commands.js:388–406`). Habilitar pickup cambia el final del camino certificado G3B.1 (ver Hallazgo PK-H1).
- El renderer es no interactivo por diseño (`ground-canvas-renderer.js:122–136`, `:270–275`: `eventMode = "none"`).
- Snapshot sin pérdida: `createItemTransferSnapshot` / `reconstructItemTransferData` (`item-transfer-data.js:14–65`): omite metadatos de documento, pone `equipado`/`equipadaCombate` en `false`, remapea `effect.origin` y exige `destinationItemUuid` cuando hay auto-referencias.
- Ledger: recursos por `(actorUuid, itemUuid)` con `realQuantity` inyectable (`shared-reservation-ledger.js:11`, `:140–157`). Sin frontera de autoridad en la escritura (LEDGER-AUTH-01, P1).
- Recovery Ground: sólo `ground.drop` (`recovery-coordinator.js:215`); W3-INFRA lo generaliza.
- Sockets Ground: `getGroundCommandForSocketAction` (`ground-commands.js:895–897`) ya enruta cualquier acción nueva de `SOCKET_COMMANDS` sin tocar `sockets.js`.

## Invariantes
- PK-INV-1 (ganador único): para un `groundId`, como máximo una transacción `ground.pickup` llega a `target-credit-dispatching`. Las demás terminan sin efectos.
- PK-INV-2 (conservación Q=1): en todo punto durable, `W + D + E = 1`, con `W` = 1 si el Ground está `ACTIVE` y `pickupEnabled` (recogible), `D` = 1 mientras el Ground está `PICKUP_PENDING` o `RECOVERY_REQUIRED` por esta transacción y el crédito no está probado ni el tombstone hecho, `E` = unidades acreditadas al Actor con la marca de esta transacción una vez tombstoneado el Ground. Entre «crédito confirmado» y «tombstone» hay una copia física de staging (Ground `PICKUP_PENDING` no recogible + Item), igual que la copia PENDING del drop (`g3b-transactional-ground-drop-audit.md` §13); no es disponible porque `W = 0`.
- PK-INV-3 (sin duplicación): nunca hay dos Items acreditados por el mismo Ground. El Item destino tiene un `_id` determinista, elegido en `prepare` y persistido antes de cualquier efecto; todo reintento usa ese id con `keepId: true`.
- PK-INV-4 (sin pérdida): un Ground sólo se tombstonea con crédito confirmado por relectura.
- PK-INV-5 (datos íntegros): el Item creado es `reconstructItemTransferData(snapshot, { destinationItemUuid })` más la marca `flags.mtrol.groundPickup`; ningún otro campo cambia (atributos, mejoras, durabilidad, propiedades, efectos, flags de módulos).
- PK-INV-6 (sin equipar): `system.equipado = false`, `system.equipadaCombate = false`; no se escribe `system.equipamiento` del Actor.
- PK-INV-7 (turno): en combate, modalidad `normal`: el turno se consume (y avanza) sólo si el pickup completa; un fallo libera el claim. Modalidad `special`: el turno lo consume la interacción de atributo al resolverse, con éxito o fracaso (DEC-02); el rechazo del GM antes de la tirada o una tirada abortada lo liberan. Nunca dos consumos ni dos avances para un mismo intento.
- PK-INV-10 (modalidad): `pickupMode` se congela en `prepare`; `normal` nunca exige tirada ni GM; `special` nunca acredita sin un `outcome` exitoso de ATTR vinculado a la autorización; `transport` nunca entra a un inventario.
- PK-INV-8 (autoridad): toda escritura efectiva con scope vigente (ADR 0001); ninguna desde un contexto caducado.
- PK-INV-9 (Item Piles): ninguna lectura ni escritura de flags `item-piles`/`itempiles`.

## Contrato

### Comando
`ground.pickup` · socket `mtrolGroundPickup` · `idempotent: false` en el registro (como el drop: el TC es dueño del receipt) · receipt en la Scene del Ground (`createGroundReceiptScope(sceneId)`).

Payload (campos exactos, `rejectUnknown`):
```
{ sceneId, groundId, targetActorUuid, targetTokenUuid }   // targetTokenUuid: string o null
```
`transactionId` viaja en el sobre (como el drop, `ground-drop-adapter.js:50–53`), no en el payload.

Validación síncrona (antes del TC):
- `sceneId`/`groundId` con los validadores existentes (`ground-commands.js:84–117`).
- Scene existente; el solicitante tiene la Scene activa (`user.viewedScene === sceneId`, igual que el drop) salvo GM.
- Usuario GM, o usuario con OWNER sobre `targetActorUuid` (`authorityService.assertActorOwnership`).

`prepare` (lecturas, sin efectos):
1. Actor destino: `documentName === "Actor"`, `isMtrolActor`, no synthetic (`isToken !== true`), sin flags `item-piles`/`itempiles` habilitados (no es una pila de botín).
2. Par Ground `MATCHED`, `lifecycle === ACTIVE`, `pickupEnabled === true`. Jugador: `visibility === REVEALED`. GM: `REVEALED` o `HIDDEN`. `quantity === 1` (Q>1 → `GROUND_PICKUP_QUANTITY_UNSUPPORTED` hasta S2). `pickupMode`: `normal` → sigue; `special` → `GROUND_PICKUP_AUTHORIZATION_REQUIRED` salvo que el sobre traiga `authorizationTx` con autorización `authorized` vigente (ver «Pickup especial»); `transport` → `GROUND_PICKUP_NOT_STORABLE`.
3. Token: si `targetTokenUuid` es null, el Actor debe tener exactamente un Token en la Scene; si no, `GROUND_PICKUP_TOKEN_AMBIGUOUS`. El Token debe pertenecer al Actor y a la Scene.
4. Adyacencia (`isGroundWithinReach`, función pura nueva): posición del Token desde `persistedPosition` (`scripts/combat/token-position.js`); la celda del Ground y las celdas ocupadas por el Token se comparan con la API de grilla de la Scene (Foundry v14 `BaseGrid#getOffset` + `testAdjacency`, o distancia de Chebyshev en celdas para grilla cuadrada); se admite misma celda o adyacente (incluye diagonales). Grilla sin celdas (gridless): distancia del punto del Ground al rectángulo del Token ≤ `grid.size`. Hex: `testAdjacency`. Fallo → `GROUND_PICKUP_OUT_OF_REACH`. Aplica también al GM en nombre de otro (el GM puede reposicionar el objeto antes; GROUND-MOVE-01).
5. Combate: si hay combate activo y el Actor no es el combatiente activo → `GROUND_PICKUP_NOT_YOUR_TURN`.
6. Persistir en `prepared`: `groundAuthorityFingerprint` (fingerprint del registro de autoridad), `groundRevision`, `itemSnapshot` (copia del registro), `targetItemId` (`foundry.utils.randomID(16)`), `targetItemUuid` (`${actor.uuid}.Item.${targetItemId}`), `creditMode` (`create` | `merge`, ver abajo), `reservationOperationId = "ground-pickup:<tx>"`, `turnOperationId = "ground.pickup:<tx>"` (en `special`: `null`, el turno lo gestiona ATTR), `pickupMode`, `authorizationTx` (sólo `special`), `inCombat`, `signature` (si aplica).

### Checkpoints del TC (dirección inversa del drop)
| # | Checkpoint | Efecto previo al checkpoint | Frontera / etiqueta |
| --- | --- | --- | --- |
| 1 | `turn-claimed` | `claimTurnAction` (sólo en combate y `pickupMode === "normal"`) | `turnConsumption:setFlag` |
| 2 | `capacity-reserved` | ledger CREATE: `domain: "ground-pickup"`, `actorUuid: scene.uuid` (titular = Scene), `itemUuid: groundId`, `quantity: 1`, `realQuantity` = 1 si el par está `ACTIVE`+`pickupEnabled` y su fingerprint coincide, si no 0 | frontera del ledger (LEDGER-AUTH-01) |
| 3 | `pickup-pending` | `lifecycle.beginPickup(sceneId, groundId, { transactionId, expectedAuthorityFingerprint })`: `ACTIVE→PICKUP_PENDING`, público `pickupEnabled: false` (visibilidad sin cambio) | `ground:authority/public:scene.setFlag` (R8) |
| 4 | `capacity-committing` | reserva `RESERVED→COMMITTING` | ledger |
| 5 | `target-credit-dispatching` | ninguno (checkpoint previo al efecto irreversible, con `targetItemId`, `creditMode`, y en merge `targetQuantityBefore`) | receipt |
| 6 | `target-credit-confirmed` | crédito: `create` → `actor.createEmbeddedDocuments("Item", [data], { keepId: true, mtrolGroundPickup: tx })`; `merge` → ver «Modo merge»; luego relectura exacta | `ground:target-item.createEmbeddedDocuments` / `ground:target-item.update` (`authoritativeWrite`) |
| 7 | `ground-tombstoned` | `lifecycle.tombstoneGround` desde `PICKUP_PENDING` (transición ya legal) | R8 |
| 8 | `capacity-committed` | reserva `COMMITTING→COMMITTED` | ledger |
| 9 | `turn-consumed` | `commitTurnConsumption` (sólo si hubo claim; consume y avanza, DEC-01; `TURN_ALREADY_ADVANCED` se registra como no-op) | API de turno |
| — | completar receipt | resultado `{ transactionId, groundId, sceneId, targetActorUuid, targetItemUuid, creditMode, turn }` | TC |
| 10 | `audit-published` (post-commit) | mensaje GM susurrado + mensaje discreto (ver «Presentación») | `chatMessage:create:ground-pickup` |

`data` del crédito `create` = `reconstructItemTransferData(prepared.itemSnapshot, { destinationItemUuid: prepared.targetItemUuid }).data` + `_id: targetItemId` + `flags.mtrol.groundPickup = { transactionId, sceneId, groundId }`. La relectura confirma: Item con ese `_id` existe en el Actor, tiene la marca con este `transactionId`, y su fingerprint de datos (sin `_id`, `_stats`, `sort`, marca) es igual al de `data`.

### Modo merge (activado por STACKS-01 S1)
- `prepare` consulta `dependencies.resolveInventoryCredit(actor, data)`; por defecto (hasta S1) devuelve `{ mode: "create" }`. Con S1 puede devolver `{ mode: "merge", targetItemId, quantityBefore }` si existe una entrada compatible (clave de STACKS-01).
- Efecto: una sola actualización del Item destino `{ "system.cantidad": quantityBefore + 1, "flags.mtrol.stackCredits.<tx>": 1 }` (valor absoluto + marca en la misma escritura atómica del documento).
- Relectura: marca presente → aplicado. Marca ausente y `cantidad === quantityBefore` → no aplicado (se puede reenviar la misma actualización absoluta). Cualquier otro estado → `RECOVERY_REQUIRED` (cambio concurrente externo; nunca suma a ciegas).
- La marca `stackCredits.<tx>` la limpia la compactación de STACKS-01 (no forma parte de la clave de compatibilidad).
- El ledger reserva además la capacidad del Item destino mientras dura la operación (`domain: "ground-pickup-merge"`, `actorUuid` destino, `itemUuid` destino, `quantity: quantityBefore`) para que un consumo, Trade o drop concurrente sobre esa pila falle por capacidad en lugar de cambiar `cantidad` en medio.

### Compensación y forward
- **Antes de `target-credit-dispatching`:** cualquier fallo compensa: `cancelPickup` (`PICKUP_PENDING→ACTIVE`, público `pickupEnabled: true`), reserva `release` (RESERVED) o `rollback` (COMMITTING), `releaseTurnClaim`. Error con `transactionNoEffects` (si nada se escribió) o `transactionRolledBack` (si la compensación se confirmó por relectura). Si la compensación no puede confirmarse → `retainRecoveryEvidence` análogo al drop (`ground-commands.js:301–325`): Ground `RECOVERY_REQUIRED`, reserva `RECOVERY_REQUIRED`, claim retenido.
- **Desde `target-credit-dispatching`:** sólo forward o `RECOVERY_REQUIRED`. Nunca se borra el Item creado ni se reactiva el Ground automáticamente.
- El canal de retorno del create/update no es prueba (como en el drop, `:615–617`): decide la relectura.

### Idempotencia y replay
- Mismo `transactionId` + mismo payload: TC devuelve el resultado completado (o reconcilia). Payload distinto con el mismo id: `TRANSACTION_CONFLICT` (fingerprint).
- `transactionId` distinto sobre el mismo Ground: el segundo falla en `prepare` (no `ACTIVE`), en el ledger (capacidad 0) o en `beginPickup` (fingerprint/revisión distinta), siempre sin efectos → `GROUND_PICKUP_UNAVAILABLE`.
- Reintento del adaptador por timeout: reusa el mismo `transactionId` (patrón de `ground-drop-adapter.js:50–56`).

### Autoridad
- Scope del TC (`authorityContext` capturado al entrar, como `dropGround:467`) y `resolveAuthorityScope({ authority, assertAuthority })` hasta cada escritura efectiva. El scope del ledger según LEDGER-AUTH-01 (identidad local + `persistAtBoundary("tradeRuntime:settings.set")`).
- Solicitud del Primary GM a sí mismo: el adaptador despacha localmente (`registry.dispatch` con `isPrimaryGM: true`) en lugar de `requestPrimaryGM` (ver Hallazgo PK-H2).

### Recovery
- `GROUND_RECOVERABLE_COMMANDS` incluye `ground.pickup`; `recoverGroundTransaction` despacha a `recoverGroundPickupTransaction(sceneId, tx, deps, { authority })` (mismo patrón que `recoverGroundDropTransaction`, `ground-commands.js:899–925`: `apply` lanza `RECOVERY_REQUIRED`, sólo `reconcile`).
- `reconcileGroundPickupReceipt` decide por checkpoints + relectura, según la matriz.

### Matriz de fallos P0–P16
`R` RESERVED · `C` COMMITTING · `RR` RECOVERY_REQUIRED · `PP` PICKUP_PENDING · `TS` TOMBSTONED · «Actor» = Item destino con marca de esta tx.

| Punto | Ground | Reserva | Actor | Turno | Acción segura e invariante |
| --- | --- | --- | --- | --- | --- |
| P0 antes del claim | ACTIVE | — | — | libre | Reintento con el mismo tx; sin efectos. |
| P1 tras claim, antes de reservar | ACTIVE | — | — | claim | Recovery: `releaseTurnClaim`; receipt `failed/no-effects`. |
| P2 durante la escritura de la reserva | ACTIVE | ¿R? | — | claim | Releer ledger: R presente → como P3; ausente → liberar claim, sin efectos. |
| P3 tras `capacity-reserved` | ACTIVE | R | — | claim | Compensar: `release` + liberar claim. `W=1`. |
| P4 durante `beginPickup` | ACTIVE / PP / par incompleto | R | — | claim | Releer par: PP con evidencia de esta tx → `cancelPickup`; ACTIVE → release; par no MATCHED → `repairGround` sólo si el plan es REPAIRABLE, si no RR. |
| P5 tras `pickup-pending` | PP | R | — | claim | Compensar: `cancelPickup` + release + liberar claim. `D=1`. |
| P6 durante R→C / tras `capacity-committing` | PP | R/C | — | claim | Compensar: `cancelPickup` + `rollback` (C) o `release` (R). |
| P7 tras `target-credit-dispatching`, durante el crédito | PP | C | ¿? | claim | **Ambiguo.** Releer Actor por `_id` + marca: EXACT → P8. Ausente → reenviar el mismo create con `keepId` (un create tardío del Primary anterior falla por `_id` duplicado). Merge ausente y `cantidad` = antes → reenviar la misma actualización absoluta. Otro estado (Item con `_id` pero sin marca o con datos distintos, `cantidad` inesperada, Actor ilegible o borrado) → RR, Ground PP retenido. |
| P8 tras `target-credit-confirmed` | PP | C | 1 | claim | Forward: tombstone. Staging (copia física doble, `W=0`). |
| P9 durante el tombstone | PP / TS / par incompleto | C | 1 | claim | Releer: TS → P10; PP → reintentar; par incompleto → reparar desde Authority o RR. |
| P10 tras `ground-tombstoned` | TS | C | 1 | claim | Forward: commit de la reserva. `E=1`. |
| P11 durante/tras `capacity-committed` | TS | C/COMMITTED | 1 | claim | Commit idempotente. |
| P12 antes/durante `turn-consumed` | TS | COMMITTED | 1 | claim / consumido / firma cambiada | `commitTurnConsumption` idempotente (avance único por firma, DEC-01); `TURN_ALREADY_ADVANCED` / `skipped: turn-changed` se registra en el resultado (la recogida vale; no se consume ningún turno posterior ni se avanza dos veces). |
| P13 durante la escritura del receipt | TS | COMMITTED | 1 | — | Reconstruir el éxito sólo si toda la evidencia coincide. |
| P14 ACK perdido | TS | COMMITTED | 1 | — | Mismo tx → mismo resultado. |
| P15 relevo de Primary (cualquier punto) | — | — | — | — | Fencing local: el anterior deja de escribir; el nuevo reconcilia desde Scene receipts + ledger + Actor. Una escritura ya enviada no se cancela (ADR 0001). |
| P16 desconexión del cliente / reinicio de proceso | último durable | último durable | último durable | último durable | El cliente nunca cancela; reintenta con el mismo tx o lee el resultado. Tras reinicio, el pase de recovery descubre el receipt `ground.pickup`. |

Escenarios adicionales obligatorios: Actor destino borrado tras P7 (RR); Scene del Ground borrada (receipt inaccesible: el recovery registra `requiredIds`, como hoy); Item creado y luego borrado por el jugador antes del tombstone (relectura «ausente» con checkpoint de confirmación previo → RR, no reenvío, porque `target-credit-confirmed` ya existe: la ausencia posterior es externa); dos personajes, mismo Ground, mismo milisegundo (PK-INV-1); el mismo jugador con dos personajes adyacentes; drop y pickup simultáneos del mismo objeto (imposible por lifecycle: el drop crea un Ground nuevo).

### Esquema Ground v2 (`pickupMode`)
- `GROUND_SCHEMA_VERSION = 2` (`ground-schema.js:3`): Authority agrega `pickupMode ∈ { "normal", "special", "transport" }` (obligatorio en v2) y la proyección pública lo replica (para que la UI muestre «Recoger», «Pedir autorización» o nada). Lector retrocompatible: un registro v1 se interpreta `pickupMode: "normal"`; toda mutación escribe v2 validado (promoción perezosa; registros v1 corruptos → RR, nunca reescritura sin validar). Esquema estricto: se agregan los campos a las listas exactas (`ground-schema.js:27–30`).
- Drop nuevo: `prepared.intendedPickupMode = "normal"` (el GM lo cambia después). GROUND-MOVE-01 (1.5.1) agrega `carry` en v3 sobre esta base.
- Fijación por el GM: `ground.set-pickup` acepta `{ sceneId, groundId, pickupEnabled, pickupMode }` sobre Ground `ACTIVE` sin pickup ni autorización en vuelo (`GROUND_PICKUP_BUSY` si los hay). Sin tirada, sin turno.

### Pickup especial (`pickupMode === "special"`; DEC-02 b, DEC-03)
Reutiliza ATTR-INTERACTION-01 (individual) y la transacción del pickup normal; no hay otro motor ni otra ruta de crédito.
1. **Solicitud** — `ground.pickup-authorization-request` (socket `mtrolGroundPickupAuthorization`), payload `{ sceneId, groundId, targetActorUuid, targetTokenUuid }`, `transactionId` en el sobre (= `authorizationTx`). Mismas validaciones que el `prepare` del pickup normal (OWNER, visibilidad, adyacencia, Token, turno propio en combate) salvo `pickupMode` (debe ser `special`). TC en la Scene: en combate `claimTurnAction` (`operationId = ground.pickup-special:<authorizationTx>`) → checkpoint `turn-claimed` → `recoveryEvidence.pickupAuthorization = { tx, actorUuid, tokenUuid, status: "awaiting-gm" }` en Authority y público `pickupEnabled: false` (nadie más lo recoge mientras se decide; R8) → completar con `{ status: "awaiting-gm" }` + tarjeta susurrada al GM. Una segunda solicitud sobre el mismo Ground → `GROUND_PICKUP_BUSY` sin efectos.
2. **Decisión del GM** — `ground.pickup-authorization-decide { sceneId, groundId, authorizationTx, decision: "reject" | "roll", attribute?, difficulty?, consumesTurn? }`. `reject` → evidencia `rejected`, `pickupEnabled` restaurado, `releaseTurnClaim` (no hubo interacción: **no consume**). `roll` → `createAttributeRequest({ kind: "individual", participants: [{ actorUuid, attribute }], difficulty, reactive: false, turnPolicy: { consumesTurn: consumesTurn ?? true }, origin: { kind: "ground-pickup-special", ref: authorizationTx }, turnOperationId })` y evidencia `status: "rolling", requestId`. Si el solicitante es GM, solicitud y decisión pueden ir en una sola llamada (`decision` en el payload de la solicitud).
3. **Resolución** — handler `registerAttributeRequestOutcomeHandler("ground-pickup-special", …)`, idempotente por `authorizationTx`:
   - El **turno** lo resuelve ATTR con su regla (DEC-02): `consumesTurn` → consume y avanza **con éxito o fracaso**; tirada abortada o solicitud cancelada antes de tirar → release. El pickup especial nunca hace un segundo commit.
   - Éxito → evidencia `authorized` y despacho interno de `ground.pickup` con `transactionId = special:<authorizationTx>` (determinista) y `authorizationTx` en el sobre: la transacción normal completa (checkpoints 2–8, 10; sin 1 ni 9). Si ese pickup falla sin efectos (otro estado, Actor borrado), el resultado se informa al jugador y el Ground vuelve a `pickupEnabled: true`; el turno ya consumido por la tirada no se restituye (la interacción existió).
   - Fracaso o cancelación → evidencia `denied`, `pickupEnabled` restaurado.
4. **Recovery** — paso `ground-pickup-special` (`registerRecoveryStep`): evidencia `awaiting-gm` se mantiene (re-publica la tarjeta del GM, idempotente); `rolling` con `outcome` en ATTR → re-ejecutar handler; `authorized` sin receipt `special:<tx>` completo → re-despachar (idempotente por tx). Claims con firma vencida → `releaseTurnClaim` / `TURN_ALREADY_ADVANCED`.
5. Invariantes adicionales: una autorización en vuelo por Ground; el crédito especial usa el mismo PK-INV-1..9; `prepare` del pickup normal rechaza Ground con autorización en vuelo de otra tx (`GROUND_PICKUP_BUSY`).

### Combate
- Modalidad `normal`: `claimTurnAction` en el paso 1; fallo de turno → error sin efectos (`GROUND_PICKUP_NOT_YOUR_TURN` / `TURN_ACTION_CONSUMED` / `TURN_ACTION_PENDING` / `TURN_ALREADY_ADVANCED`).
- Éxito → `commitTurnConsumption` (paso 9): consume y **avanza automáticamente** al siguiente combatiente (DEC-01).
- Fallo antes del crédito (pickup normal fallido) → `releaseTurnClaim` en la compensación: **no consume** (DEC-02). Fallo `RECOVERY_REQUIRED` tras el crédito: el claim queda retenido hasta el forward (el GM puede finalizar el turno manualmente; la firma cambia y el commit posterior es no-op `TURN_ALREADY_ADVANCED`).
- Modalidad `special`: ver «Pickup especial» (el turno se consume en la resolución de la tirada, con éxito o fracaso).

### Notificaciones, auditoría y chat
- Respuesta al solicitante: `ok`/`error` con `reasonCode`. El adaptador traduce `GROUND_PICKUP_UNAVAILABLE` (y `GROUND_CAPACITY_CONFLICT`, `GROUND_PICKUP_STATE_INVALID`) a «El objeto ya no está disponible.»; `GROUND_PICKUP_OUT_OF_REACH` → «Estás demasiado lejos del objeto.»; `GROUND_PICKUP_NOT_YOUR_TURN` → «Solo puedes recoger durante tu turno.».
- Auditoría GM (post-commit, idempotente): `ChatMessage` susurrado a los GM con `flags.mtrol.inventoryAudit = { kind: "ground.pickup", transactionId, sceneId, groundId, actorUuid, itemUuid, itemName, quantity: 1, requestedBy, onBehalf: bool, creditMode, at }`. Antes de crear, se busca un mensaje con ese `transactionId`; el id queda en el checkpoint `audit-published`.
- Mensaje discreto público, sin tirada: «<Actor> recogió <Objeto>.» (`flags.mtrol.inventoryAudit.public = true`), mismo mecanismo idempotente.
- Un fallo de presentación no revierte la recogida; el recovery la republica si el checkpoint falta. Las escrituras van por `authoritativeWrite("chatMessage:create:ground-pickup")`.

### UI (entradas)
- Renderer: los sprites de Ground con `pickupEnabled` y visibles para el usuario pasan a `eventMode: "static"`; el resto sigue `none`. Clic derecho → menú contextual con «Recoger» (`normal`) o «Pedir autorización para recoger» (`special`; objetos `transport` no muestran entrada de inventario en 1.5.0) (personaje: el Token controlado; si hay varios, elegir; GM: personaje seleccionado o lista). Clic izquierdo → tarjeta DOM breve del objeto con «Recoger» y un asa arrastrable HTML5 (`dataTransfer`: `{ type: "MtrolGround", sceneId, groundId }`).
- Drop sobre la hoja/inventario: hook `dropActorSheetData` (si Foundry v14 lo emite para la hoja de `personaje`; verificación en el arranque de la implementación). Si no lo emite, A2 agrega un despacho mínimo en `_onDrop` de la hoja hacia `handleGroundPickupDrop` (pedido por handoff, ~5 líneas; sin lógica en la hoja).
- Drop sobre un Token en el canvas (arrastre interno del sprite): `dropCanvasData` con `type: "MtrolGround"` → pickup para el Actor del Token bajo el punto.
- Ninguna de las entradas escribe: todas construyen la intención y llaman a `ground.pickup`.

### `pickupEnabled`
- Ground nuevos: `prepared.intendedPickupEnabled` (fijado en `prepare` del drop desde el setting `mtrol.groundPickupEnabled`, mundo, por defecto `true` al habilitar la feature). Receipts de drop viejos sin el campo conservan `false` (recovery compatible con lo certificado).
- `finishGroundAfterConfirmedDebit` compara contra `prepared.intendedPickupEnabled ?? false` en lugar del literal `false` (`ground-commands.js:388–406`).
- Ground existentes: comando GM `ground.set-pickup` (`{ sceneId, groundId, pickupEnabled }`, `updateGroundPublicState` sobre ACTIVE). MIG-150 decide si se aplica en lote (dependencia registrada).

### Item Piles
- El adaptador de drop ya veta Item Piles para objetos MtRol (`ground-drop-adapter.js:62–69`). El pickup no registra hooks de Item Piles, no lee ni escribe sus flags, y rechaza como destino a un Actor pila (`GROUND_PICKUP_TARGET_UNSUPPORTED`). Los datos de Item Piles no se migran.

## Dependencias
- **LEDGER-AUTH-01 integrado** (P1, RB-01): la reserva del Ground y del destino merge escriben `tradeRuntime`. Sin la Opción A, un Primary caducado puede persistir la reserva; PICKUP no se integra antes. Opción B (escritores Trade) se hereda como riesgo residual si Dirección la difiere.
- **W3-INFRA** (`wave3-turn-consume-api.md`): API de turno (avance automático, DEC-01) + recovery por comando. Commit idéntico de MASTER en la rama.
- **ATTR-INTERACTION-01** (1.5.0) sólo para la modalidad `special`: `createAttributeRequest` con `turnOperationId`, `registerAttributeRequestOutcomeHandler`. La modalidad `normal` se integra sin ATTR; `special` se habilita en la composición MASTER cuando ATTR esté integrado (hasta entonces `GROUND_PICKUP_AUTHORIZATION_REQUIRED` con texto «Este objeto requiere autorización del GM; función no disponible todavía»).
- MIG-150: esquema Ground v2 (`pickupMode`), lectura v1 como `normal`, promoción perezosa.
- STACKS-01 S1 sólo para el modo merge (inyección `resolveInventoryCredit`; sin S1, todo es `create`).
- CERT-G3B1: el cambio de `pickupEnabled` final toca el camino certificado; requiere re-certificar F8–F12 del drop (sólo el tramo de publicación).

## Ownership (lista cerrada)
| Archivo | Cambio | Agente |
| --- | --- | --- |
| `scripts/runtime/ground-commands.js` | `ground.pickup`, `ground.set-pickup` (con `pickupMode`), `ground.pickup-authorization-request`/`-decide`, sockets, `GROUND_RECOVERABLE_COMMANDS`, despachador, `intendedPickupEnabled`/`intendedPickupMode` en el drop | A3 |
| `scripts/ground/ground-schema.js`, `scripts/ground/ground-repository.js` | v2 (`pickupMode` en Authority y público), lectura v1 | A3 |
| `scripts/ground/ground-pickup-special-service.js` | nuevo: solicitud, decisión, handler ATTR `ground-pickup-special`, paso de recovery | A3 |
| `scripts/ground/ground-pickup-service.js` | nuevo: prepare/apply/reconcile del pickup, `isGroundWithinReach`, crédito create/merge | A3 |
| `scripts/ground/ground-lifecycle-service.js` | `beginPickup`, `cancelPickup` (tombstone existente) | A3 |
| `scripts/ground/ground-pickup-adapter.js` | nuevo: menú, tarjeta, DnD, despacho local del Primary, mensajes al jugador | A3 |
| `scripts/ground/ground-canvas-renderer.js` | interactividad sólo de sprites recogibles | A3 |
| `scripts/ground/ground-audit-presenter.js` | nuevo: mensajes GM/público idempotentes | A3 |
| `scripts/core/init.js` | `registerGroundPickupAdapterHooks()` (+2 líneas) | A6 delegado a A3 (registrar en AGENTS.md) |
| `templates/ground/ground-card.hbs`, `styles/ground/ground-card.css` | nuevos | A3 |
| `lang/es.json` (si se usan claves) | textos | MASTER (pedido por handoff) |
| `tests/ground-pickup-*.test.mjs` | nuevos | A3 |
| `tests/authority-boundary-guardrails-dnd.test.mjs` | filas de los archivos nuevos | MASTER (pedido) |

No se tocan: `shared-reservation-ledger.js`, `trade-runtime-repository.js` (LEDGER-AUTH-01), `turn-system.js`/`turn-consume-service.js` (W3-INFRA), hojas de A2 salvo el pedido condicional, `item-transfer-data.js` (A4; se usa tal cual).

## Riesgos (transitivos y adversariales)
1. Interactividad del canvas: el layer Ground está bajo los Tokens (`zIndex 0`); sprites interactivos podrían robar clics de controles o del Token. Mitigación: sólo sprites recogibles, `hitArea` acotado, sin `interactiveChildren` en el contenedor; runtime obligatorio.
2. DnD canvas → hoja HTML no es nativo en Foundry: por eso la tarjeta DOM con asa HTML5. Si Codex/Juan prefieren otra entrada, se cambia sólo el adaptador.
3. `keepId` como fencing: depende de que Foundry rechace un create con `_id` existente en la colección embebida (comportamiento de `ClientDatabaseBackend`/servidor v14). Verificar en el arranque (test runtime corto) antes de confiar en P7.
4. `effect.origin` auto-referente: `reconstructItemTransferData` lanza sin `destinationItemUuid`; por eso el uuid destino se arma en `prepare`.
5. Recurso Ground en el ledger con `actorUuid = scene.uuid`: el ledger no valida la forma del uuid (sólo string no vacío); los guards de dominio (`registerReservationGuard`) reciben ese candidato y no deben asumir que es un Actor. Revisar guards registrados al implementar.
6. Peso: no se agregan límites nuevos; el peso del Actor sube por cálculo existente.
7. Adyacencia con Token grande o hex: tests con dobles de grilla + runtime en cuadrada (mínimo).
8. Primary GM recogiendo para sí o para otro: auto-envío de socket (PK-H2).

## Criterios de aceptación
1. Pickup exitoso: Item en el Actor con datos idénticos al snapshot salvo `_id`, `equipado:false`, `equipadaCombate:false`, `effect.origin` remapeado y la marca; Ground `TOMBSTONED` invisible; reserva `COMMITTED`; receipt `completed`; un mensaje GM y uno público.
2. Concurrencia: N solicitudes de distintos personajes sobre el mismo Ground → exactamente una con éxito, N−1 con `GROUND_PICKUP_UNAVAILABLE` y sin efectos.
3. Cada fila P0–P16 tiene un test que inyecta el fallo y verifica Ground, reserva, Actor, turno y receipt, más PK-INV-2.
4. `normal`: fallo en combate no consume el turno; éxito lo consume y avanza una sola vez (DEC-01); fuera del turno propio se rechaza sin efectos. `special`: rechazo del GM o tirada abortada no consumen; tirada exitosa o fallida consume y avanza una sola vez (DEC-02); éxito acredita por la transacción normal; fracaso deja el Ground `ACTIVE` recogible por autorización nueva.
9. `pickupMode`: v1 leído como `normal`; `transport` rechazado (`GROUND_PICKUP_NOT_STORABLE`); `special` sin autorización rechazado (`GROUND_PICKUP_AUTHORIZATION_REQUIRED`); una sola autorización en vuelo por Ground.
5. Jugador sin OWNER, Ground HIDDEN/INVISIBLE para jugador, fuera de alcance, Actor synthetic o pila: rechazados sin efectos.
6. Relevo A→B en cada frontera (fault injection): cero escrituras iniciadas por A tras el relevo; B completa o deja RR.
7. G3B.1 intacto: 23/23 `G3B.1*` y los F0–F15 existentes en verde; receipts viejos recuperan con `pickupEnabled:false`.
8. Suite completa sin regresiones; guardrails actualizados con conteo exacto.

## Tests (RED primero)
- `tests/ground-pickup-command.test.mjs`: validación, permisos, alcance (cuadrada, gridless, Token 2×2), turno, estados del par, idempotencia, conflicto de fingerprint.
- `tests/ground-pickup-recovery.test.mjs`: P0–P16 con dobles que distinguen «escritura rechazada» de «aplicada con ACK perdido» (requisito de `g3b-transactional-ground-drop-audit.md` §19).
- `tests/ground-pickup-concurrency.test.mjs`: ganador único, mismo tx concurrente, recarga entre intentos, relevo.
- `tests/ground-pickup-merge.test.mjs`: modo merge con `resolveInventoryCredit` falso (S1 no requerido): marca atómica, reenvío absoluto, cambio externo → RR, reserva del destino.
- `tests/ground-pickup-presentation.test.mjs`: auditoría y mensaje público idempotentes; recovery de presentación.
- `tests/ground-pickup-adapter.test.mjs`: intenciones desde menú/tarjeta/DnD; despacho local del Primary; textos de aviso.
- `tests/ground-pickup-special.test.mjs`: solicitud/decisión/handler con ATTR falso; reject/abort liberan; éxito y fracaso consumen una vez; despacho `special:<tx>` idempotente; recovery de cada estado de la evidencia; relevo en cada escritura.
- `tests/ground-schema-v2.test.mjs`: lectura v1, validación v2, promoción perezosa, rechazo de v1 corrupto.
- Rutas equivalentes: drop con `intendedPickupEnabled` true/false/ausente (L1 `ground-*`).
- L2: `trade-*` (ledger compartido), `equipment-*` (sin equipar), `authority-*`, `recovery-*`, `turn-*`.
- Runtime Foundry requerido (Juan + Codex, entorno PLAT-01A): jugador recoge con menú y con DnD a la hoja; dos jugadores a la vez sobre el mismo objeto; pickup en combate con avance automático (y concurrente con «Finalizar turno» del jugador: un único avance); pickup especial completo (solicitud, decisión, tirada con éxito y con fracaso); Primary GM recoge en nombre de un jugador; corte de proceso del Primary tras `target-credit-dispatching` (recarga) y tras `ground-tombstoned`; verificación de `keepId` duplicado; Item Piles activo sin interferencias.

## Estimación
Implementación 3 dA + UI 0,5 dA + esquema v2 y pickup especial 1,2 dA + 2 rondas de QA + runtime (confianza M). Contrato: este documento.

## Preguntas abiertas a Dirección
1. ~~«Consumir el turno» (avanzar vs agotar).~~ **RESUELTA por DEC-01** (avance automático).
2. ~~Modalidades de recogida / pickup con tirada.~~ **RESUELTA por DEC-02/DEC-03** (normal, especial con autorización GM + ATTR, transporte en GROUND-MOVE-01).

No quedan preguntas abiertas en este contrato. Las elecciones técnicas nuevas (esquema v2 con `pickupMode`, pickup especial en dos fases con despacho determinista `special:<tx>`, turno gestionado por ATTR) son decisiones MASTER para la revisión preventiva.

## Hallazgos
| ID | Sev. | Tipo | Evidencia | Impacto | Módulos | Corrección | Esfuerzo | ¿Bloquea? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PK-H1 | P2 | P | `ground-commands.js:388–406` publica y verifica `pickupEnabled: false` literal | Habilitar pickup modifica el tramo final certificado de G3B.1; sin cambio, ningún Ground nuevo sería recogible | ground-commands, CERT-G3B1 | `intendedPickupEnabled` en `prepared` con compatibilidad de receipts viejos + re-certificación del tramo F8–F12 | 0,3 dA (dentro de PICKUP) | Sí, a PICKUP-01 |
| PK-H2 | P2 | M | `ground-drop-adapter.js:48–56` siempre usa `requestPrimaryGM`; `socket-requests.js:24–76` emite con `game.socket.emit` sin camino local; `sockets.js:127` sólo procesa en el Primary. Foundry no reenvía `socket.emit` al emisor [I, verificar en runtime] | Si el usuario que suelta un objeto es el propio Primary GM, la solicitud no llega a nadie: dos timeouts y «No se pudo crear el Ground». Sin efectos (no hay daño de datos). PICKUP «GM en nombre de otros» tendría el mismo defecto | ground-drop-adapter, futuros adaptadores Ground | Despacho local cuando `authorityService.isPrimaryGM()` (como `endTurn`, `turn-system.js:1743–1749`) | 0,2 dA | Sí, a PICKUP-01 (GM en nombre de otros); no bloquea la release del drop |
| PK-H3 | P3 | M | `dispatchGroundCommandLocal` (`ground-commands.js:947–954`) pone `transactionId` en el payload, que `validateDrop` rechaza por campo desconocido (`:91–92`, `:68–76`); sin él, el sobre queda sin `transactionId` | Helper inutilizable para `ground.drop` (no tiene llamadores en `scripts/`) | ground-commands | Separar `transactionId` del payload en el helper, o eliminarlo; PICKUP no lo usa | 0,1 dA | No |
| PK-H4 | P3 | M | `scripts/integrations/item-piles.js:4–6` borra competencias de actores pila en cada cliente GM (`game.user.isGM`), no sólo en el Primary, sin frontera de autoridad | Borrados duplicados entre GMs (errores de documento inexistente) y escritura fuera del contrato ADR 0001 | integrations | Limitar al Primary y envolver en `authoritativeWrite` | 0,2 dA | No |
