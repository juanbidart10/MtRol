# Brief — wave3/pickup-01 (PICKUP-01: recogida desde el escenario)

RIESGO: CRÍTICO (transacción destructiva Ground → inventario, autoridad, ledger compartido, recovery) · OWNER: A3 (lidera) + A2 (sólo pedido de hook de drop en hoja, si hiciera falta) + A5 (sólo interfaz ATTR para el pickup especial) · RAMA: `wave3/pickup-01` · BASE: `develop@ee7ed4d` · RELEASE OBJETIVO: 1.5.0 (Q=1, modalidades normal y especial; el transporte físico es GROUND-MOVE-01, 1.5.1)
REVISIÓN PREVENTIVA CODEX: requerida (decisión arquitectónica: dirección inversa del drop G3B.1, recurso Ground en el ledger, id determinista del Item destino, modalidad de recogida **sin cambio de esquema Ground** (`pickupEnabled` = recogida libre; R3), pickup especial por autorización GM + ATTR)
REVISIÓN DEL CONTRATO: R2 (2026-12-19) — alineado a DEC-01 (avance automático), DEC-02 (tres modalidades), DEC-03 (autorización GM para interacciones especiales).
REVISIÓN R3 (2026-12-19): justificación de esquema pedida por Dirección — **sin Ground v2 en 1.5.0** (ver «Esquema Ground en 1.5.0»): `normal`/`special` se expresan con `pickupEnabled` y el lifecycle v1; `transport` y todo cambio de esquema pasan a 1.5.1.

## Decisiones de Dirección aplicadas
- **DEC-01:** el pickup exitoso en combate consume el turno y **avanza automáticamente** (API compartida, sin modos).
- **DEC-02:** tres modalidades por objeto, marcadas por el GM (en 1.5.0 sólo `normal`/`special`, con `pickupEnabled`; R3):
  - (a) `normal`: adyacencia, sin tirada, sin GM, al inventario (flujo principal de este brief).
  - (b) `special`: requiere **autorización del GM** + **tirada de atributo solicitada por el GM** (ATTR-INTERACTION-01, en 1.5.0); con éxito, al inventario por la misma transacción del pickup normal.
  - (c) `transport` («no almacenable»): no entra al inventario; transporte físico con tirada ≥ 7 (GROUND-MOVE-01, 1.5.1). **Fuera de 1.5.0** (R3): ni marca, ni valor reservado, ni rechazo específico; 1.5.1 introduce el esquema que lo representa.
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
- Modalidades `normal`/`special` (DEC-02): `pickupEnabled` existente fijado por el GM, sin cambio de esquema (ver «Esquema Ground en 1.5.0»); pickup especial con autorización + tirada (ver «Pickup especial»).
- Aviso al jugador cuando el objeto ya no está disponible; auditoría GM; mensaje discreto en chat.
- Entradas de UI: menú contextual «Recoger» sobre el Ground renderizado y arrastrar y soltar a la hoja / inventario / Token del personaje.
- Activación de `pickupEnabled` en los Ground nuevos y herramienta GM para los existentes (la misma herramienta fija la modalidad).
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
- PK-INV-2 (conservación Q=1): en todo punto durable, `W + D + E = 1`, con `W` = 1 si el Ground está `ACTIVE` (recogible, directo o por autorización según `pickupEnabled`), `D` = 1 mientras el Ground está `PICKUP_PENDING` o `RECOVERY_REQUIRED` por esta transacción y el crédito no está probado ni el tombstone hecho, `E` = unidades acreditadas al Actor con la marca de esta transacción una vez tombstoneado el Ground. Entre «crédito confirmado» y «tombstone» hay una copia física de staging (Ground `PICKUP_PENDING` no recogible + Item), igual que la copia PENDING del drop (`g3b-transactional-ground-drop-audit.md` §13); no es disponible porque `W = 0`.
- PK-INV-3 (sin duplicación): nunca hay dos Items acreditados por el mismo Ground. El Item destino tiene un `_id` determinista, elegido en `prepare` y persistido antes de cualquier efecto; todo reintento usa ese id con `keepId: true`.
- PK-INV-4 (sin pérdida): un Ground sólo se tombstonea con crédito confirmado por relectura.
- PK-INV-5 (datos íntegros): el Item creado es `reconstructItemTransferData(snapshot, { destinationItemUuid })` más la marca `flags.mtrol.groundPickup`; ningún otro campo cambia (atributos, mejoras, durabilidad, propiedades, efectos, flags de módulos).
- PK-INV-6 (sin equipar): `system.equipado = false`, `system.equipadaCombate = false`; no se escribe `system.equipamiento` del Actor.
- PK-INV-7 (turno): en combate, modalidad `normal`: el turno se consume (y avanza) sólo si el pickup completa; un fallo libera el claim. Modalidad `special`: el turno lo consume la interacción de atributo al resolverse, con éxito o fracaso (DEC-02); el rechazo del GM antes de la tirada o una tirada abortada lo liberan. Nunca dos consumos ni dos avances para un mismo intento.
- PK-INV-10 (modalidad): la modalidad (`pickupEnabled` del registro de Authority) se congela en `prepare`; `normal` nunca exige tirada ni GM; `special` nunca acredita sin un `outcome` exitoso de ATTR vinculado a la autorización; ninguna operación de 1.5.0 cambia `GROUND_SCHEMA_VERSION` ni agrega campos al registro Ground.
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
2. Par Ground `MATCHED` y `lifecycle === ACTIVE` (modalidad `normal`: `pickupEnabled === true`), o bien `lifecycle === PICKUP_PENDING` con `recoveryEvidence.transactionId === authorizationTx` y autorización `authorized` en el receipt (modalidad `special`; ver «Pickup especial»). Jugador: `visibility === REVEALED`. GM: `REVEALED` o `HIDDEN`. `quantity === 1` (Q>1 → `GROUND_PICKUP_QUANTITY_UNSUPPORTED` hasta S2). `pickupEnabled === false` sin `authorizationTx` → `GROUND_PICKUP_AUTHORIZATION_REQUIRED`; `PICKUP_PENDING` de otra tx → `GROUND_PICKUP_BUSY`.
3. Token: si `targetTokenUuid` es null, el Actor debe tener exactamente un Token en la Scene; si no, `GROUND_PICKUP_TOKEN_AMBIGUOUS`. El Token debe pertenecer al Actor y a la Scene.
4. Adyacencia (`isGroundWithinReach`, función pura nueva): posición del Token desde `persistedPosition` (`scripts/combat/token-position.js`); la celda del Ground y las celdas ocupadas por el Token se comparan con la API de grilla de la Scene (Foundry v14 `BaseGrid#getOffset` + `testAdjacency`, o distancia de Chebyshev en celdas para grilla cuadrada); se admite misma celda o adyacente (incluye diagonales). Grilla sin celdas (gridless): distancia del punto del Ground al rectángulo del Token ≤ `grid.size`. Hex: `testAdjacency`. Fallo → `GROUND_PICKUP_OUT_OF_REACH`. Aplica también al GM en nombre de otro (el GM puede reposicionar el objeto antes; GROUND-MOVE-01).
5. Combate: si hay combate activo y el Actor no es el combatiente activo → `GROUND_PICKUP_NOT_YOUR_TURN`.
6. Persistir en `prepared`: `groundAuthorityFingerprint` (fingerprint del registro de autoridad), `groundRevision`, `itemSnapshot` (copia del registro), `targetItemId` (`foundry.utils.randomID(16)`), `targetItemUuid` (`${actor.uuid}.Item.${targetItemId}`), `creditMode` (`create` | `merge`, ver abajo), `reservationOperationId = "ground-pickup:<tx>"`, `turnOperationId = "ground.pickup:<tx>"` (en `special`: `null`, el turno lo gestiona ATTR), `pickupMode` (derivado: `normal` | `special`; sólo en el receipt), `authorizationTx` (sólo `special`), `inCombat`, `signature` (si aplica).

### Checkpoints del TC (dirección inversa del drop)
| # | Checkpoint | Efecto previo al checkpoint | Frontera / etiqueta |
| --- | --- | --- | --- |
| 1 | `turn-claimed` | `claimTurnAction` (sólo en combate y modalidad `normal`) | `turnConsumption:setFlag` |
| 2 | `capacity-reserved` | ledger CREATE: `domain: "ground-pickup"`, `actorUuid: scene.uuid` (titular = Scene), `itemUuid: groundId`, `quantity: 1`, `realQuantity` = 1 si el par está `ACTIVE` (normal) o `PICKUP_PENDING` de la autorización (special) y su fingerprint coincide, si no 0 | frontera del ledger (LEDGER-AUTH-01) |
| 3 | `pickup-pending` | `lifecycle.beginPickup(sceneId, groundId, { transactionId, expectedAuthorityFingerprint })`: `ACTIVE→PICKUP_PENDING`, público sin cambios (`pickupEnabled` y visibilidad intactos; R3). En `special` el Ground ya está `PICKUP_PENDING` por la autorización: el checkpoint se registra `inherited` sin escritura | `ground:authority/public:scene.setFlag` (R8) |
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
- **Antes de `target-credit-dispatching`:** cualquier fallo compensa: `cancelPickup` (`PICKUP_PENDING→ACTIVE`, público sin cambios), reserva `release` (RESERVED) o `rollback` (COMMITTING), `releaseTurnClaim`. Error con `transactionNoEffects` (si nada se escribió) o `transactionRolledBack` (si la compensación se confirmó por relectura). Si la compensación no puede confirmarse → `retainRecoveryEvidence` análogo al drop (`ground-commands.js:301–325`): Ground `RECOVERY_REQUIRED`, reserva `RECOVERY_REQUIRED`, claim retenido.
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

### Esquema Ground en 1.5.0: sin cambio de esquema (R3, justificación ante Dirección)
Dirección (2026-12-19): justificar los cambios de 1.5.0, garantizar compatibilidad con v1.4.3 y no adelantar funcionalidad de 1.5.1. Evaluación de tres opciones:

| Opción | Qué agrega | Lectura por v1.4.3 | Veredicto |
| --- | --- | --- | --- |
| **A (recomendada)** — sin cambio de esquema: `pickupEnabled` pasa a significar «recogida libre» (`true` = `normal`, `false` = `special`, requiere autorización del GM); la autorización en vuelo se expresa con el lifecycle v1 existente (`PICKUP_PENDING`) y la evidencia v1 existente (`recoveryEvidence.transactionId = authorizationTx`), y su detalle vive en el receipt de la Scene (`groundCommandReceipts`, esquema de receipts v1 sin cambios) | nada en el registro Ground | **total**: todo registro escrito por 1.5.0 es un registro v1 válido | Mínima; cubre `normal` y `special` (DEC-02 a/b, DEC-03) |
| B — flag separada `flags.mtrol.groundPickupModes` por Scene | un segundo documento por Ground | v1.4.3 la ignora | Descartada: dos fuentes por Ground sin escritura atómica común (la cola R8 escribe un envelope por vez); otra matriz de reconciliación |
| C — `GROUND_SCHEMA_VERSION = 2` con `pickupMode ∈ { normal, special }` | campo obligatorio en Authority y público | **no**: `validateEnvelope` (`ground-repository.js:70–74`) rechaza la versión del envelope **completo** (`GROUND_SCHEMA_UNSUPPORTED`): un solo registro v2 deja ilegibles en v1.4.3 todos los Ground de esa Scene | Sólo si Codex rechaza A (ver «Alternativa C» abajo) |

**Por qué A alcanza para 1.5.0.** DEC-02 define tres modalidades; 1.5.0 sólo necesita distinguir dos (`normal`, `special`), y ese bit ya existe: `pickupEnabled` (boolean, en Authority y público, comparado por `detectGroundPairState`, `ground-schema.js:314`). DEC-02 no define un modo «no recogible»: el GM lo obtiene rechazando la solicitud (o con visibilidad `HIDDEN`/`INVISIBLE`). Exclusión de solicitudes concurrentes y del pickup normal durante la decisión: el lifecycle `ACTIVE→PICKUP_PENDING` ya es legal en v1 (`ground-schema.js:44–53`, transiciones `ACTIVE→PICKUP_PENDING→ACTIVE|TOMBSTONED`).

**Semántica (sin campos nuevos).**
| Estado persistido v1 | Modalidad 1.5.0 | UI |
| --- | --- | --- |
| `ACTIVE`, `pickupEnabled: true` | `normal` | «Recoger» |
| `ACTIVE`, `pickupEnabled: false` | `special` | «Pedir autorización para recoger» |
| `PICKUP_PENDING` (pickup o autorización en vuelo, `recoveryEvidence.transactionId` = su tx) | ocupado | la entrada responde `GROUND_PICKUP_BUSY` |

- La modalidad se congela en `prepare` (`pickupEnabled` leído del registro de Authority con su fingerprint).
- PK-INV-2 durante la autorización: el `PICKUP_PENDING` de `authorizationTx` cuenta como `D = 1` (sin crédito posible hasta que `special:<authorizationTx>` herede ese estado); `cancelPickup` lo devuelve a `W = 1`.
- `beginPickup`/`cancelPickup` **no** tocan `pickupEnabled` (es propiedad del objeto, no estado de la operación): la exclusión la dan el lifecycle (`PICKUP_PENDING`) y la reserva del ledger.
- Default de Ground **nuevos**: `prepared.intendedPickupEnabled` desde el setting de mundo `mtrol.groundPickupEnabled` (default `true` → `normal`). Receipts de drop viejos sin el campo: `false`.

**Registros v1.4.3 (default y lectura).** Todos los Ground existentes tienen `pickupEnabled: false` (el drop lo fija y verifica, `ground-commands.js:388–406`) → en 1.5.0 se leen como `special`: recogerlos exige autorización del GM. Es el default conservador (nada que v1.4.3 dejó en el escenario se vuelve recogible libremente sin decisión del GM). El GM los pasa a `normal` con `ground.set-pickup`. No hay lectura perezosa, promoción ni migración: el lector v1 actual sirve sin cambios.

**v1.4.3 sobre un mundo usado en 1.5.0** (Foundry sirve el mismo sistema a todos los clientes de una sesión, así que no hay clientes mixtos en vivo; los casos reales son volver a instalar v1.4.3 o importar una Scene exportada desde 1.5.0):
- Registros Ground: válidos v1 → se leen y renderizan igual.
- Ground en `PICKUP_PENDING` en ese momento: v1.4.3 lo renderiza (la proyección pública no tiene lifecycle), no tiene recogida, y su reconciliación lo clasifica `MANUAL_REVIEW_REQUIRED` sin acción automática (`ground-reconciliation-service.js:118–123`); el recovery de v1.4.3 ignora receipts que no son `ground.drop` (`recovery-coordinator.js:215`). Al volver a 1.5.0, el recovery lo retoma. Sin pérdida ni duplicación (W+D+E = 1 se conserva porque nada lo modifica).
- Items recogidos: la marca `flags.mtrol.groundPickup` es una flag más; v1.4.3 la ignora.
- Mitigación documental: nota de release «tras actualizar a 1.5.0, no volver a 1.4.3 con recogidas o autorizaciones en curso; resolverlas o rechazarlas antes».

**Migración / idempotencia / rollback.** No aplica (no hay migración). `ground.set-pickup` es idempotente por valor; el rollback de 1.5.0 → 1.4.3 es el descrito arriba.

**Tests (A3, reemplazan `ground-schema-v2`).** `tests/ground-pickup-schema-compat.test.mjs`: (1) `GROUND_SCHEMA_VERSION === 1` y listas exactas de campos sin cambios (guardrail de no-adelanto); (2) todo registro escrito por `ground.pickup`, `ground.set-pickup` y la autorización especial valida con el validador de v1.4.3 (copia fija del validador en el test, tomada de `develop@ee7ed4d`); (3) Ground con `pickupEnabled: false` → flujo `special`; `true` → `normal`; (4) `PICKUP_PENDING` por autorización → `GROUND_PICKUP_BUSY` para un segundo solicitante y para el pickup normal; (5) `beginPickup`/`cancelPickup` no cambian `pickupEnabled`; (6) recovery de v1.4.3 simulado ignora los receipts nuevos y la reconciliación v1.4.3 no repara `PICKUP_PENDING`.

**Qué NO entra en 1.5.0 (→ 1.5.1).** Transporte físico y la marca «no almacenable» (`transport`), el vínculo `carry`/`carried`, el seguimiento del Token, la tirada de transporte ≥ 7, el reposicionamiento GM con soltado, y **cualquier** cambio de `GROUND_SCHEMA_VERSION`. 1.5.1 (GROUND-MOVE-01) introduce el primer esquema v2 con `pickupMode ∈ { normal, special, transport }` (derivado de `pickupEnabled` al leer v1) y `carry`, con su propio plan de compatibilidad. En 1.5.0 no se reserva el valor `transport`, no hay `GROUND_PICKUP_NOT_STORABLE` ni UI para marcarlo.

**Alternativa C (sólo si Codex rechaza A).** v2 mínimo con `pickupMode ∈ { "normal", "special" }` (sin `transport`): default al leer v1 = `pickupEnabled ? "normal" : "special"`; promoción por Scene (el envelope tiene versión única: la primera mutación reescribe el envelope completo a v2 en una sola escritura en cola R8, idempotente; registros v1 corruptos → RR sin reescribir); `schemaVersion` deja de ser inmutable en `updateAuthority` (`ground-repository.js:323`) sólo para 1→2; consecuencia: una Scene promovida queda **ilegible** en v1.4.3 (`GROUND_SCHEMA_UNSUPPORTED`), sin pérdida de datos; mitigación: backup obligatorio y nota de release «sin downgrade»; rollback sólo por backup. Costo adicional estimado: +0,5 dA y re-certificación de lectura de G1B/G3B.1.

- Fijación por el GM: `ground.set-pickup` acepta `{ sceneId, groundId, pickupEnabled }` sobre Ground `ACTIVE` (con `PICKUP_PENDING` → `GROUND_PICKUP_BUSY`). Sin tirada, sin turno.

### Pickup especial (modalidad `special`: `pickupEnabled === false`; DEC-02 b, DEC-03)
Reutiliza ATTR-INTERACTION-01 (individual) y la transacción del pickup normal; no hay otro motor ni otra ruta de crédito.
1. **Solicitud** — `ground.pickup-authorization-request` (socket `mtrolGroundPickupAuthorization`), payload `{ sceneId, groundId, targetActorUuid, targetTokenUuid }`, `transactionId` en el sobre (= `authorizationTx`). Mismas validaciones que el `prepare` del pickup normal (OWNER, visibilidad, adyacencia, Token, turno propio en combate) salvo la modalidad (debe ser `special`: `ACTIVE` con `pickupEnabled === false`). TC en la Scene: en combate `claimTurnAction` (`operationId = ground.pickup-special:<authorizationTx>`) → checkpoint `turn-claimed` → `lifecycle.beginPickup(sceneId, groundId, { transactionId: authorizationTx, … })` (`ACTIVE→PICKUP_PENDING`, `recoveryEvidence = { transactionId: authorizationTx, checkpoints: ["pickup-authorization-awaiting-gm"], reasonCode: null }`, campos v1; público sin cambios; nadie más lo recoge mientras se decide; R8) y el detalle `{ actorUuid, tokenUuid, status: "awaiting-gm" }` en el receipt de la Scene (no en el registro Ground; R3) → completar con `{ status: "awaiting-gm" }` + tarjeta susurrada al GM. Una segunda solicitud sobre el mismo Ground → `GROUND_PICKUP_BUSY` sin efectos.
2. **Decisión del GM** — `ground.pickup-authorization-decide { sceneId, groundId, authorizationTx, decision: "reject" | "roll", attribute?, difficulty?, consumesTurn? }`. `reject` → receipt `rejected`, `cancelPickup` (`PICKUP_PENDING→ACTIVE`), `releaseTurnClaim` (no hubo interacción: **no consume**). `roll` → `createAttributeRequest({ kind: "individual", participants: [{ actorUuid, attribute }], difficulty, reactive: false, turnPolicy: { consumesTurn: consumesTurn ?? true }, origin: { kind: "ground-pickup-special", ref: authorizationTx }, turnOperationId })` y receipt `status: "rolling", requestId`. Si el solicitante es GM, solicitud y decisión pueden ir en una sola llamada (`decision` en el payload de la solicitud).
3. **Resolución** — handler `registerAttributeRequestOutcomeHandler("ground-pickup-special", …)`, idempotente por `authorizationTx`:
   - El **turno** lo resuelve ATTR con su regla (DEC-02): `consumesTurn` → consume y avanza **con éxito o fracaso**; tirada abortada o solicitud cancelada antes de tirar → release. El pickup especial nunca hace un segundo commit.
   - Éxito → receipt `authorized` y despacho interno de `ground.pickup` con `transactionId = special:<authorizationTx>` (determinista) y `authorizationTx` en el sobre: la transacción normal completa (checkpoints 2–8, 10; sin 1 ni 9). Si ese pickup falla sin efectos (otro estado, Actor borrado), el resultado se informa al jugador y el Ground vuelve a `ACTIVE` (`cancelPickup`; sigue `special`); el turno ya consumido por la tirada no se restituye (la interacción existió).
   - Fracaso o cancelación → receipt `denied`, `cancelPickup`.
4. **Recovery** — paso `ground-pickup-special` (`registerRecoveryStep`): receipt `awaiting-gm` se mantiene (re-publica la tarjeta del GM, idempotente); `rolling` con `outcome` en ATTR → re-ejecutar handler; `authorized` sin receipt `special:<tx>` completo → re-despachar (idempotente por tx). Claims con firma vencida → `releaseTurnClaim` / `TURN_ALREADY_ADVANCED`.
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
- Renderer: los sprites de Ground visibles para el usuario pasan a `eventMode: "static"` (los dos modos tienen entrada); el resto sigue `none`. Clic derecho → menú contextual con «Recoger» (`normal`) o «Pedir autorización para recoger» (`special`) (personaje: el Token controlado; si hay varios, elegir; GM: personaje seleccionado o lista). Clic izquierdo → tarjeta DOM breve del objeto con «Recoger» y un asa arrastrable HTML5 (`dataTransfer`: `{ type: "MtrolGround", sceneId, groundId }`).
- Drop sobre la hoja/inventario: hook `dropActorSheetData` (si Foundry v14 lo emite para la hoja de `personaje`; verificación en el arranque de la implementación). Si no lo emite, A2 agrega un despacho mínimo en `_onDrop` de la hoja hacia `handleGroundPickupDrop` (pedido por handoff, ~5 líneas; sin lógica en la hoja).
- Drop sobre un Token en el canvas (arrastre interno del sprite): `dropCanvasData` con `type: "MtrolGround"` → pickup para el Actor del Token bajo el punto.
- Ninguna de las entradas escribe: todas construyen la intención y llaman a `ground.pickup`.

### `pickupEnabled`
- Ground nuevos: `prepared.intendedPickupEnabled` (fijado en `prepare` del drop desde el setting `mtrol.groundPickupEnabled`, mundo, por defecto `true` al habilitar la feature). Receipts de drop viejos sin el campo conservan `false` (recovery compatible con lo certificado).
- `finishGroundAfterConfirmedDebit` compara contra `prepared.intendedPickupEnabled ?? false` en lugar del literal `false` (`ground-commands.js:388–406`).
- Ground existentes (v1.4.3, todos `pickupEnabled: false` → `special`): comando GM `ground.set-pickup` (`{ sceneId, groundId, pickupEnabled }`, `updateGroundPublicState` sobre ACTIVE) para pasarlos a `normal`. MIG-150 decide si se ofrece en lote (opcional, no requerido por compatibilidad).

### Item Piles
- El adaptador de drop ya veta Item Piles para objetos MtRol (`ground-drop-adapter.js:62–69`). El pickup no registra hooks de Item Piles, no lee ni escribe sus flags, y rechaza como destino a un Actor pila (`GROUND_PICKUP_TARGET_UNSUPPORTED`). Los datos de Item Piles no se migran.

## Dependencias
- **LEDGER-AUTH-01 integrado** (P1, RB-01): la reserva del Ground y del destino merge escriben `tradeRuntime`. Sin la Opción A, un Primary caducado puede persistir la reserva; PICKUP no se integra antes. Opción B (escritores Trade) se hereda como riesgo residual si Dirección la difiere.
- **W3-INFRA** (`wave3-turn-consume-api.md`): API de turno (avance automático, DEC-01) + recovery por comando. Commit idéntico de MASTER en la rama.
- **ATTR-INTERACTION-01** (1.5.0) sólo para la modalidad `special`: `createAttributeRequest` con `turnOperationId`, `registerAttributeRequestOutcomeHandler`. La modalidad `normal` se integra sin ATTR; `special` se habilita en la composición MASTER cuando ATTR esté integrado (hasta entonces `GROUND_PICKUP_AUTHORIZATION_REQUIRED` con texto «Este objeto requiere autorización del GM; función no disponible todavía»).
- MIG-150: **sin impacto de esquema Ground en 1.5.0** (R3); sólo la opción de pasar en lote Ground existentes a `normal`.
- STACKS-01 S1 sólo para el modo merge (inyección `resolveInventoryCredit`; sin S1, todo es `create`).
- CERT-G3B1: el cambio de `pickupEnabled` final toca el camino certificado; requiere re-certificar F8–F12 del drop (sólo el tramo de publicación).

## Ownership (lista cerrada)
| Archivo | Cambio | Agente |
| --- | --- | --- |
| `scripts/runtime/ground-commands.js` | `ground.pickup`, `ground.set-pickup`, `ground.pickup-authorization-request`/`-decide`, sockets, `GROUND_RECOVERABLE_COMMANDS`, despachador, `intendedPickupEnabled` en el drop | A3 |
| `scripts/ground/ground-schema.js`, `scripts/ground/ground-repository.js` | **sin cambios** en 1.5.0 (R3; guardrail en `ground-pickup-schema-compat`) | — |
| `scripts/ground/ground-reconciliation-service.js` | clasificar `PICKUP_PENDING` con receipt `ground.pickup`/autorización vivo como consistente (hoy `MANUAL_REVIEW_REQUIRED`) | A3 |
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
9. Modalidad: `pickupEnabled: true` → `normal`, `false` (incluidos todos los Ground de v1.4.3) → `special`; `special` sin autorización rechazado (`GROUND_PICKUP_AUTHORIZATION_REQUIRED`); una sola autorización en vuelo por Ground (`GROUND_PICKUP_BUSY`); todo registro escrito valida con el validador de v1.4.3; `GROUND_SCHEMA_VERSION === 1`.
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
- `tests/ground-pickup-schema-compat.test.mjs`: ver «Esquema Ground en 1.5.0» (casos 1–6).
- Rutas equivalentes: drop con `intendedPickupEnabled` true/false/ausente (L1 `ground-*`).
- L2: `trade-*` (ledger compartido), `equipment-*` (sin equipar), `authority-*`, `recovery-*`, `turn-*`.
- Runtime Foundry requerido (Juan + Codex, entorno PLAT-01A): jugador recoge con menú y con DnD a la hoja; dos jugadores a la vez sobre el mismo objeto; pickup en combate con avance automático (y concurrente con «Finalizar turno» del jugador: un único avance); pickup especial completo (solicitud, decisión, tirada con éxito y con fracaso); Primary GM recoge en nombre de un jugador; corte de proceso del Primary tras `target-credit-dispatching` (recarga) y tras `ground-tombstoned`; verificación de `keepId` duplicado; Item Piles activo sin interferencias.

## Estimación
Implementación 3 dA + UI 0,5 dA + pickup especial 1,0 dA (sin esquema v2: −0,2 dA; alternativa C: +0,5 dA) + 2 rondas de QA + runtime (confianza M). Contrato: este documento.

## Preguntas abiertas a Dirección
1. ~~«Consumir el turno» (avanzar vs agotar).~~ **RESUELTA por DEC-01** (avance automático).
2. ~~Modalidades de recogida / pickup con tirada.~~ **RESUELTA por DEC-02/DEC-03** (normal, especial con autorización GM + ATTR, transporte en GROUND-MOVE-01).

No quedan preguntas abiertas en este contrato. Las elecciones técnicas nuevas (modalidad sin cambio de esquema —R3—, pickup especial en dos fases con despacho determinista `special:<tx>`, turno gestionado por ATTR) son decisiones MASTER para la revisión preventiva.

## Hallazgos
| ID | Sev. | Tipo | Evidencia | Impacto | Módulos | Corrección | Esfuerzo | ¿Bloquea? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PK-H1 | P2 | P | `ground-commands.js:388–406` publica y verifica `pickupEnabled: false` literal | Habilitar pickup modifica el tramo final certificado de G3B.1; sin cambio, ningún Ground nuevo sería recogible | ground-commands, CERT-G3B1 | `intendedPickupEnabled` en `prepared` con compatibilidad de receipts viejos + re-certificación del tramo F8–F12 | 0,3 dA (dentro de PICKUP) | Sí, a PICKUP-01 |
| PK-H2 | P2 | M | `ground-drop-adapter.js:48–56` siempre usa `requestPrimaryGM`; `socket-requests.js:24–76` emite con `game.socket.emit` sin camino local; `sockets.js:127` sólo procesa en el Primary. Foundry no reenvía `socket.emit` al emisor [I, verificar en runtime] | Si el usuario que suelta un objeto es el propio Primary GM, la solicitud no llega a nadie: dos timeouts y «No se pudo crear el Ground». Sin efectos (no hay daño de datos). PICKUP «GM en nombre de otros» tendría el mismo defecto | ground-drop-adapter, futuros adaptadores Ground | Despacho local cuando `authorityService.isPrimaryGM()` (como `endTurn`, `turn-system.js:1743–1749`) | 0,2 dA | Sí, a PICKUP-01 (GM en nombre de otros); no bloquea la release del drop |
| PK-H3 | P3 | M | `dispatchGroundCommandLocal` (`ground-commands.js:947–954`) pone `transactionId` en el payload, que `validateDrop` rechaza por campo desconocido (`:91–92`, `:68–76`); sin él, el sobre queda sin `transactionId` | Helper inutilizable para `ground.drop` (no tiene llamadores en `scripts/`) | ground-commands | Separar `transactionId` del payload en el helper, o eliminarlo; PICKUP no lo usa | 0,1 dA | No |
| PK-H4 | P3 | M | `scripts/integrations/item-piles.js:4–6` borra competencias de actores pila en cada cliente GM (`game.user.isGM`), no sólo en el Primary, sin frontera de autoridad | Borrados duplicados entre GMs (errores de documento inexistente) y escritura fuera del contrato ADR 0001 | integrations | Limitar al Primary y envolver en `authoritativeWrite` | 0,2 dA | No |

## Delta R3 · QA Codex Wave 3

Origen: QA preventiva Codex Wave 3 (19/12/2026, `PICKUP_01_PREVENTIVE_QA` y `GROUND_V1_COMPATIBILITY_QA = CHANGES_REQUIRED`) sobre PR #16 `d5d290f` y autorización de Dirección: conservar Ground v1; no habilitar automáticamente históricos sin procedencia o autorización expresa del GM; GO sólo a reglas puras de proximidad y elegibilidad. Este delta **no reescribe** el brief; lo no citado sigue vigente.

### V1-01 · P1 · el booleano histórico no acredita autorización

**Evidencia Codex.** Con los fixtures de `tests/ground-persistence-g1b1.test.mjs:57–90` (`REVEALED`, `ACTIVE`, Q=1, `pickupEnabled: true` en Authority y público) `detectGroundPairState` devuelve `MATCHED`: el esquema v1 admite `true` y la mutación pública también. El nuevo lector concedería recogida libre a un registro que nunca tuvo pickup ordinario. `false` tampoco prueba una solicitud especial previa.

**Cambio requerido (normativo).**
1. *Reemplaza «Semántica (sin campos nuevos)» y «Registros v1.4.3».* Ground v1 se conserva (`GROUND_SCHEMA_VERSION === 1`, sin campos nuevos en el registro). `pickupEnabled` **por sí solo nunca** habilita la recogida normal. Un Ground es elegible para pickup `normal` sólo si `pickupEnabled === true` **y** existe una de estas evidencias:
   - (a) **Procedencia 1.5.0**: el receipt `ground.drop` completado de la Scene que creó ese `groundId` tiene `prepared.intendedPickupEnabled === true` y `prepared.pickupPolicyVersion === "1.5.0"` (campos del receipt, no del registro Ground), y el fingerprint de Authority del receipt coincide con el registro vigente en los campos de identidad (`groundId`, `itemSnapshot`); o
   - (b) **Decisión GM durable**: registro auxiliar `flags.mtrol.groundPickupDecisions[groundId] = { groundId, revision, pickupEnabled, decidedBy, decidedAt, transactionId }` en la Scene, escrito por `ground.set-pickup` (GM, Primary, frontera R8), vinculado a `groundId` **y** a la revisión del Ground: `revision` = `groundAuthorityFingerprint` del registro de Authority vigente al decidir (excluido `pickupEnabled`, que la propia decisión fija; la revisión del envelope `revisions.authority` es por Scene y cambia con otros Ground, por eso no se usa). Una revisión distinta (el registro cambió después) invalida la decisión. No promueve el esquema; v1.4.3 lo ignora.
2. *Agrega.* Sin evidencia válida: `pickupEnabled === true` → **no elegible**, `reasonCode: "PICKUP_LEGACY_UNVERIFIED"` (el GM puede habilitarlo con `ground.set-pickup`, que escribe la decisión (b)); `pickupEnabled === false` → modalidad `special` (solicitud al GM), sin suponer una solicitud previa. Ningún registro histórico se habilita automáticamente; no hay migración en lote implícita (MIG-150 sólo puede ofrecer una acción GM explícita que escribe decisiones (b)).
3. *Elegibilidad pura (agente F).* `evaluatePickupEligibility({ authority, publicRecord, pairState, provenance, decision, viewer })` → `{ eligible, mode: "normal" | "special" | null, reasonCode }`, sin lecturas de Foundry. Códigos: `PICKUP_LEGACY_UNVERIFIED`, `GROUND_PICKUP_STATE_INVALID` (par no `MATCHED`/no `ACTIVE`), `GROUND_PICKUP_BUSY` (`PICKUP_PENDING`), `GROUND_PICKUP_HIDDEN` (jugador sin `REVEALED`), `GROUND_PICKUP_DECISION_STALE` (revisión distinta), `GROUND_PICKUP_QUANTITY_UNSUPPORTED`.
4. *Downgrade.* Se mantiene la nota de release: resolver todas las operaciones pendientes antes de volver a v1.4.3. Un `PICKUP_PENDING` legible en v1.4.3 **no** implica recovery 1.5.0 en downgrade.

**Invariantes nuevos.** PK-INV-11 (no habilitación implícita): ningún Ground sin evidencia (a) o (b) vigente es elegible para `normal`. PK-INV-12: la decisión GM vale sólo para su `groundId` y `revision`.

**Tests nuevos (`tests/ground-pickup-eligibility.test.mjs`, puro).** Legacy `true` sin evidencia → `PICKUP_LEGACY_UNVERIFIED`; legacy `false` → `special`; Ground nuevo con procedencia 1.5.0 → `normal`; Scene importada (receipt ausente) → `PICKUP_LEGACY_UNVERIFIED`; decisión con revisión distinta → `GROUND_PICKUP_DECISION_STALE`; procedencia con fingerprint distinto (mismatch) → no elegible; `HIDDEN`/`INVISIBLE` para jugador → no elegible; autorización (OWNER/GM) fuera del puro, verificada en el comando; rollback: registros y decisiones validan con el validador v1.4.3 copiado; downgrade ignora `groundPickupDecisions`. Reemplaza el caso (3) de `ground-pickup-schema-compat`.

### PK-01 · P1 · crédito especial después del avance

**Evidencia Codex.** A obtiene autorización y supera la tirada; ATTR consume y avanza a B; el handler despacha `special:<authorizationTx>` y `prepare` vuelve a exigir actor activo: A falla con éxito legítimo.

**Cambio requerido (normativo).**
1. *Agrega al paso 1 de «Pickup especial».* El receipt de autorización persiste un **vínculo durable** `{ actorUuid, tokenUuid, sceneId, groundId, groundRevision, requestId, outcome, signature }` (firma original del turno al solicitar; `outcome` al resolverse).
2. *Reemplaza el despacho del paso 3.* Sólo el **despacho interno derivado del éxito** (handler `ground-pickup-special` en el Primary, `transactionId = special:<authorizationTx>`, vínculo con `outcome.success === true` y `requestId` igual) hereda la validación de turno: `prepare` omite el paso 5 (combate) comparando con la firma original del vínculo, no con el combatiente activo. Se mantienen OWNER, visibilidad, proximidad (posición persistida vigente), estado del par y `groundRevision`.
3. *Agrega.* Un `authorizationTx` en un sobre **externo** (socket de cliente) se rechaza `GROUND_PICKUP_AUTHORIZATION_INVALID` sin efectos; sólo el handler interno lo usa. El reintento reutiliza `special:<authorizationTx>` (idempotencia del TC).

**Tests nuevos (`tests/ground-pickup-special.test.mjs`).** Éxito con relevo de turno antes y después del avance (acredita una vez); pifia y fracaso (sin crédito, Ground `ACTIVE`); rechazo GM; cancelación; replay del handler (un crédito); `authorizationTx` externo rechazado; cambio de revisión o de proximidad entre autorización y despacho → sin crédito, `cancelPickup`.

### PK-02 · P1 de certificación · oráculo contradictorio

**Evidencia Codex.** En P8 el crédito está confirmado y el Ground sigue `PICKUP_PENDING`: `W=0, D=0, E=0` aunque exista una unidad. Antes de confirmar, la ausencia tras create + consumo no distingue «nunca aplicado» de «crédito ya usado».

**Cambio requerido (normativo).**
1. *Reemplaza PK-INV-2.* `W + D + E = 1` con `E` = 1 **desde** `target-credit-confirmed` (crédito probado por relectura), contado exactamente una vez; `D` = 1 sólo mientras el crédito no está probado; tras confirmar, el Ground `PICKUP_PENDING` es staging y no cuenta.
2. *Agrega (protección del staging).* Desde `target-credit-dispatching` hasta `capacity-committed`, el Item destino está **protegido**: reserva del ledger `domain: "ground-pickup-credit"` sobre `(actorUuid, targetItemUuid)` por la cantidad acreditada, para que consumo (ST-H2 lee el ledger), Trade, drop y borrado por comando fallen por capacidad. La reserva se escribe **antes** del efecto (LEDGER-AUTH-01 requerido).
3. *Reemplaza la fila P7 (ausencia).* Ausencia del Item tras `target-credit-dispatching`: reenviar el create sólo si la protección del punto 2 está probada vigente (reserva `RESERVED/COMMITTING` releída) y no hay evidencia de consumo; en cualquier otro caso → **RR**, sin recrear a ciegas.

**Tests nuevos (`tests/ground-pickup-recovery.test.mjs`).** P7 (rechazada vs aplicada con ACK perdido), P8 (oráculo E=1, W=D=0), P9, P10; intento de consumir/Trade/borrar el Item antes del checkpoint (rechazado por capacidad); ausencia sin protección probada → RR; ACK perdido del create.

### PK-03 · P2 de aceptación

**Cambio requerido.** *Reemplaza el criterio 7.* La regresión de publicación afectada por `intendedPickupEnabled` se acota a **F8–F12** del drop (tramo de publicación). Se conserva el inventario total F0–F15 con su estado vigente; las unidades ya aceptadas como `BLOCKED` siguen `BLOCKED` (nunca se reportan `PASS`) y se acompañan de riesgo explícito cuando proceda. Las limitaciones de certificación no se convierten en defectos del motor.

**Sin cambios.** Modalidades `normal`/`special` (DEC-02/03), Q=1, ledger por Ground, fingerprint, `_id` estable y recuperación forward, merge separado del create, PK-INV-1, 3–10, matriz P0–P6 y P11–P16. «Sin GM» = sin decisión manual; se necesita Primary conectado. Dependencias: W3-INFRA (TURN-01/02), LEDGER-AUTH-01 y, para `special`, ATTR (AT-01..03). **Estado del delta:** `DESIGN_READY_FOR_PREVENTIVE_QA` (revisión sólo del delta).

## Delta R4 · QA incremental Codex

Origen: QA incremental independiente Codex Wave 3 (19/12/2026, `PICKUP_DELTA_QA = CHANGES_REQUIRED`) sobre PR #16 `f7b8443`. Sólo enmienda PK-02 del Delta R3. **V1-01 (líneas 309–323, `GROUND_V1_DELTA_QA = PASS`), PK-01 y PK-03 quedan aprobados y sin cambios.** El oráculo de P8 (PK-02 punto 1, línea 341: `E` desde la confirmación) también queda aceptado.

### PK-D01 · P1 · reserva previa de un destino inexistente y ausencia ambigua

**Hallazgo Codex (apéndice E, reproducido en `develop`).** `SharedReservationLedger.reserve` (`shared-reservation-ledger.js:142–156`) calcula `used + quantity > realQuantity`; con el Item destino aún inexistente (`realQuantity = 0`) reservar Q=1 se rechaza («Cantidad no disponible: existe una reserva incompatible.»). PK-02 punto 2 (línea 342) exige esa reserva «antes del efecto», cosa que el ledger actual **no soporta**; la reserva sobre el Ground (checkpoint 2, línea 85) no protege el destino. En P7 (punto 3, línea 343), «reserva vigente y sin evidencia de consumo» no excluye una baja externa sin cobertura.

**Cambio normativo — primitiva nueva «reserva de creación».** *Enmienda PK-02 puntos 2 y 3 (líneas 342–343).* La protección del staging de un destino que aún no existe **no** es una reserva de capacidad; es una primitiva distinta que debe implementarse (LEDGER-AUTH-01 o tarea derivada), no una configuración del `reserve` actual.

1. **Identidad.** Registro del ledger `kind: "creation"`, clave `(actorUuid, targetItemUuid)`, `operationId = "ground-pickup:<tx>"`, `domain: "ground-pickup-credit"`, `quantity` = cantidad a acreditar, `fingerprint` de `{ actorUuid, targetItemUuid, quantity, creditMode: "create", sourceGroundId }`, `authorityGeneration` del Primary que reserva. Como máximo **una** reserva de creación activa por `targetItemUuid`. No consulta `realQuantity`: exige en cambio que el Item **no exista** al reservar (`CREATION_TARGET_EXISTS` si existe). No se mezcla con la capacidad física del ledger: `reservedQuantity()` y `reserve()` existentes no cambian de semántica.
2. **Ciclo.** `RESERVED` (antes de `target-credit-dispatching`) → `CREATED` (tras `target-credit-confirmed`: Item releído con marca y cantidad; en la misma mutación del ledger se adopta como reserva de capacidad `writeLock` del Item ya existente, ver `wave3-stacks-01.md` Delta R4) → `COMMITTED` (con `capacity-committed`) | `RELEASED` (cancelación sin crédito probado) | `ROLLED_BACK`. Liberación tras cancelación: sólo si el Item destino está ausente **y** la protección continua (punto 4) está probada; si no, queda `RESERVED` y el receipt RR.
3. **Escritores que la respetan (lista cerrada, todos en el Primary).** Trade (`prepareTradeTransferPlan` y `#commit`), consumo (`consumable-service.js` lee el ledger, ST-H2), Ground drop, borrado por comando (`destroyEquippedItem` con `authority`), comandos de pila (`inventory.stack-*`), pickup (merge). Cada uno rechaza cualquier escritura sobre un `itemUuid` con reserva de creación activa (`ITEM_CREATION_PENDING`, sin efectos). Escritores fuera del sistema (UI nativa de Foundry, macros, otros módulos) **no** quedan bloqueados: por eso la ausencia no se interpreta sin el punto 4.
4. **Evidencia positiva de protección continua.** El reenvío del create tras ausencia sólo procede si se cumplen **todas**: (a) la reserva de creación releída sigue `RESERVED` con el mismo `operationId`, `fingerprint` y `revision` registrados en `target-credit-dispatching`; (b) la `authorityGeneration` vigente es la misma que la del despacho (sin relevo ni reinicio del Primary en la ventana); (c) el observador local del Primary (`createItem`/`deleteItem` registrado en `ready`, antes de cualquier despacho) no registró evento alguno para ese `targetItemUuid` desde el despacho. Con (a)–(c) la ausencia prueba «create nunca aplicado» → reenvío con el mismo `_id` y `keepId`. Faltando cualquiera → **RR sin recrear**.
5. **Sin soporte actual.** Hasta que la primitiva exista con sus tests, PICKUP persistente queda bloqueado (dependencia explícita, junto a LEDGER-AUTH-01). Ningún informe puede acreditar la protección del destino con el `reserve` actual.

**Invariantes.**
- PK-INV-13: entre `target-credit-dispatching` y `capacity-committed` el destino está cubierto por una reserva de creación o por la reserva `writeLock` que la adopta; nunca por ninguna.
- PK-INV-14: una ausencia del destino sólo autoriza reenviar el create con protección continua probada (punto 4); nunca por falta de evidencia de consumo.

**Tests (`tests/shared-reservation-ledger-creation.test.mjs` y `tests/ground-pickup-recovery.test.mjs`, RED/GREEN).**
| Caso | GREEN | RED hoy |
| --- | --- | --- |
| PKD-1 creación desde cero (destino inexistente, Q=1) | reserva `RESERVED` aceptada | rechazo «Cantidad no disponible» |
| PKD-2 destino ya existente | `CREATION_TARGET_EXISTS` | — |
| PKD-3 ACK perdido del create (aplicado) | relectura encuentra el Item → `CREATED`, sin segundo create | — |
| PKD-4 baja externa antes de confirmar (evento `deleteItem` observado) | RR, sin recrear | recrea |
| PKD-5 pérdida de reserva (registro ausente o `revision` distinta) | RR, sin recrear | recrea |
| PKD-6 relevo del Primary en la ventana | RR, sin recrear | recrea |
| PKD-7 liberación tras cancelación (destino ausente, protección probada) | `RELEASED`; con protección no probada → `RESERVED` + RR | — |
| PKD-8 Trade/consumo/drop/borrado/pila sobre un destino con reserva de creación | `ITEM_CREATION_PENDING`, cero escrituras | se procesa |

**Sin cambios.** V1-01, PK-01, PK-03 (aprobados); PK-02 punto 1 (oráculo P8); checkpoints 1–10 (salvo que el 5 pasa a exigir la reserva de creación previa); matriz P0–P16 en lo no citado. **Estado:** `DESIGN_READY_FOR_PREVENTIVE_QA` (sólo este delta).
