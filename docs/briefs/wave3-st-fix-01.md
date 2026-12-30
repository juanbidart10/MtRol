# Brief — wave3/st-fix-01 (ST-FIX-01: corrección acotada de ST-H1 y ST-H2)

RIESGO: CRÍTICO (persistencia de Items, transacciones, frontera de autoridad, conservación de cantidades) · OWNER: A4 (ST-H1, Trade) + A2 (ST-H2, consumibles) · RAMA: `wave3/st-fix-01` (una rama, dos commits RED/GREEN por hallazgo; A4 y A2 sin archivos comunes) · BASE: `develop@ee7ed4d` · RELEASE OBJETIVO: 1.5.0
REVISIÓN PREVENTIVA CODEX: requerida (contrato primero; decisiones: id determinista del Item destino en Trade, política de flags, marca de débito acotada, store de receipts estable para consumibles)
REVISIÓN DEL CONTRATO: R1 (2026-12-19) — Dirección ratificó ST-H1 y ST-H2 como **P1**, bloqueantes de STACKS-01 S1 y de la integración de PICKUP-01 (modo merge). Este brief extrae ambas correcciones de STACKS-01 S1 a una tarea propia y acotada; `wave3-stacks-01.md` conserva la evidencia («Re-evaluación ST-H1 / ST-H2»).

## Objetivo
Que todo Trade entregue el Item con sus propiedades funcionales intactas (salvo una lista cerrada y justificada de reescrituras) y que todo uso de consumible se procese una sola vez, en un único procesador (Primary GM), con la cantidad final exactamente igual a la inicial menos los usos aplicados, ante varios GM, reintentos, ACK perdidos, recargas y cambios de combate.

## Alcance
Incluido (lista cerrada):
- **ST-H1** — `transferableItemData` (Trade) pierde `flags`, `_stats` (incluido `compendiumSource`) y `system.slot`, y no remapea `effects[].origin` auto-referente; no resetea `equipadaCombate`; `verifyCommittedPlan` confunde el slot declarado con la referencia de equipamiento.
- **ST-H2** — consumibles: cualquier GM ejecuta la ruta autoritativa local; escrituras absolutas desde la copia local; TC del recurso sin `authority`; el reintento del usuario genera un `transactionId` nuevo; el receipt se busca en el store de Combat o de Actor según `game.combat` (cambio de scope combate↔actor duplica).

Excluido (no-goals): pilas, merge, split, clave de compatibilidad (STACKS-01 S1); auto-merge de PICKUP; frontera de autoridad de las escrituras de Items de Trade y del ledger (LEDGER-AUTH-01); nuevas operaciones de consumible (sólo `restore` hp/mp, igual que hoy); normalización de cantidades legacy decimales o en cadena (MIG-150); cambios de UI salvo el texto de error; refactor de `requestPrimaryGM`; cambios de reglas de juego. Ningún cambio de `system.json`, esquema de datos (`models/objeto-model.js`, `template.json`) ni migración de mundo.

## Estado real (develop@ee7ed4d, lectura de código)
- `trade-transfer-service.js:71–88` `transferableItemData`: borra `_stats` (`:81`) y `flags` (`:82`), fija `system.slot = ""` (`:87`) y `system.equipado = false`, **no** toca `system.equipadaCombate` ni `effects`. `prepareTradeTransferPlan` la usa en `:222`. `#commit` crea el Item sin `_id` (`:429`, Foundry asigna uno aleatorio), por lo que el uuid destino no se conoce antes del create y `effects[].origin` no puede remapearse. `verifyCommittedPlan` exige `slot` vacío (`:301`).
- `item-transfer-data.js:26–65` `reconstructItemTransferData`: ya omite metadatos de documento (incluido `_stats` completo), pone `equipado`/`equipadaCombate` en `false`, remapea `origin` auto-referente con `destinationItemUuid`, borra `effects[]._stats` y devuelve la lista `changes` de reescrituras. Preserva `flags` y `system.slot` verbatim.
- `consumable-service.js`: `useConsumable` (`:284–316`) genera `transactionId` nuevo por clic (`:293`) y, si el usuario es **cualquier** GM, ejecuta `useConsumableAuthoritative` local (`:297–303`); `useConsumableAuthoritativeInternal` sólo exige `game.user.isGM` (`:179`); `consumeOneUnit` (`:117–166`) escribe `system.cantidad` absoluto (`:158–160`) o borra por `destroyEquippedItem` (`:151`), sin frontera; `amendCompletedResult` elige scope por `game.combat` (`:247–248`).
- `actor-resource-service.js:93–147` `runActorResourceTransaction`: receipt durable por `transactionId` en `{ combat, actor }` si hay combate, si no `{ actor }` (`:94`); `transactionCoordinator.execute` **sin** `authority` (`transaction-coordinator.js:131–137` → `assertAuthority = () => true`); escritura absoluta del recurso `:245`.
- `item-destruction-engine.js:30–100`: `actor.update` de slots y `actor.deleteEmbeddedDocuments` sin frontera.
- `command-registry.js:69` sólo despacha en el Primary (`context.isPrimaryGM`); `transaction-commands.js:133` registra `consumable.use` y pasa sólo `requestingUserId` (`:74–76`).
- Frontera disponible: `authority-boundary.js` (`liveAuthorityScope`, `authoritativeWrite`, `resolveAuthorityScope`). Garantía vigente: fencing local + recovery durable; **sin CAS ni fencing de servidor** (`authority-write-boundaries.md`).

## Invariantes
- FX-INV-1 (fidelidad Trade): el Item creado en el destino es exactamente `reconstructItemTransferData(snapshot, { quantity: q, destinationItemUuid, preserveProvenanceStats: true, stripTransientFlags: true }).data` + `_id: targetItemId` + `flags.mtrol.tradeTransfer` de esta ejecución. Cualquier diferencia respecto del snapshot fuera de la lista cerrada de «Garantías de conservación de propiedades» es un fallo.
- FX-INV-2 (cantidad Trade): para cada entrada, en todo punto durable, `cantidad(fuente) − D + cantidad(destino marcado) = S` con `S` = cantidad de la fuente en `prepare` y `D = q` sólo mientras el crédito está probado y el débito no (staging protegido por la reserva Trade; igual que hoy). Al terminar: `(S − q) + q = S` (o `0 + S` en transferencia total); tras rollback: `S + 0`.
- FX-INV-3 (sin duplicado Trade): como máximo un Item destino por `(executionId, entryKey)`; su `_id` se elige en `prepare`, se persiste en el plan del receipt antes de cualquier efecto y todo reintento lo reutiliza con `keepId: true`.
- FX-INV-4 (procesador único de consumibles): sólo el Primary GM vigente escribe receipt, recurso, cantidad, borrado y tarjeta de un uso de consumible; cualquier otro cliente (jugador o GM no Primary) envía la solicitud y no escribe nada.
- FX-INV-5 (cantidad consumible): `cantidad_final = cantidad_inicial − U` y `recurso_final = min(max, recurso_inicial + a·U')` con `U` = usos con receipt `completed` y `consumed: true`, `U'` = mismos usos (la restauración se acota por el máximo, regla actual). Nunca un uso aplicado sin débito, ni un débito sin uso, ni una actualización perdida entre usos.
- FX-INV-6 (idempotencia consumible): un `transactionId` produce como máximo un efecto; el reintento del usuario tras timeout o ACK perdido reutiliza el mismo `transactionId`; el receipt vive en un store que no depende de `game.combat`.
- FX-INV-7 (frontera): toda escritura efectiva de ST-H2 pasa por `authoritativeWrite`/`persistAtBoundary` con el scope capturado al entrar; tras un relevo, el Primary anterior no inicia escrituras nuevas. Una escritura ya enviada no se cancela (ADR 0001).
- FX-INV-8 (compatibilidad): Items, receipts y mundos de v1.4.3 se leen sin migración; un receipt Trade o de consumible en vuelo creado por v1.4.3 se recupera por la ruta previa, sin re-derivar datos.

## Garantías de conservación de propiedades (ST-H1, lista cerrada)
| Campo | Política | Motivo |
| --- | --- | --- |
| `name`, `img`, `type`, `system.*` salvo los listados abajo | **verbatim** | Datos funcionales (atributos, durabilidad `defensa`/`defensaBase`, `material`, `peso`, `valor`, `danio`, `consumible.*`, `descripcion`, campos futuros) |
| `system.slot` | **verbatim** | Slot **declarado** del Item (propiedad del objeto). Sin él, un equipable no se puede equipar (`equipment-engine.js:345–346`) y el campo sólo lo edita un GM |
| `system.equipable` | verbatim | Propiedad del objeto |
| `system.cantidad` | reescrito a `q` | Transferencia parcial (`S` en total) |
| `system.equipado`, `system.equipadaCombate` | reescritos a `false` | Estado de uso del dueño anterior, no propiedad; el destino nunca recibe equipado (`system.equipamiento` del Actor destino no se escribe) |
| `effects[]` | verbatim (incluidos `_id`, `changes`, `disabled`, `duration`, `flags`) salvo: | Efectos del objeto |
| `effects[].origin` igual al uuid del Item fuente | reescrito a `${targetActor.uuid}.Item.${targetItemId}` | Auto-referencia; la fuente puede borrarse (transferencia total) |
| `effects[].origin` distinto | verbatim | Referencia opaca a otro documento; nunca se adivina |
| `effects[]._stats` | omitido (lo regenera Foundry) | Metadato de documento |
| `_id`, `id`, `uuid`, `parent`, `actor`, `ownership`, `folder`, `sort` | omitidos; `_id` = `targetItemId` determinista | Metadatos del documento destino |
| `_stats.compendiumSource`, `_stats.duplicateSource` | **verbatim** | Procedencia (origen de compendio). STACKS-01 la usa en la clave (D-STK-1) |
| resto de `_stats` (`createdTime`, `modifiedTime`, `lastModifiedBy`, `systemId`, `systemVersion`, `coreVersion`, `exportSource`) | omitidos (los regenera Foundry) | Metadato del documento nuevo |
| `flags.mtrol.*` salvo marcas transitorias | **verbatim** (incluye `cooldown`, `specialAbilityKey`, `specialAbilityHandler`) | Estado del objeto. El `cooldown` viaja con el objeto: comerciar no lo reinicia (evita un exploit) |
| marcas transitorias `flags.mtrol.{tradeTransfer, groundPickup, stackCredits, stackDebits, stackSplit, groundDebits, consumableDebit}` | omitidas; luego se agrega `tradeTransfer` de esta ejecución | Evidencia de operaciones de otro documento; reusarla confundiría la búsqueda por marca y la clave de pila |
| `flags.core.*` (incluido `sourceId`) | verbatim | Procedencia legacy |
| flags de módulos de terceros (incluidos `item-piles`/`itempiles`) | **verbatim, opacos** (nunca se interpretan ni se escriben por separado) | Política de PICKUP-01 / Ground snapshot: el sistema no decide por módulos ajenos (ver Q-3) |

Oráculo de prueba: el diff entre `snapshot.item` y el Item creado sólo puede contener las rutas que `reconstructItemTransferData` declara en `changes` + `_id` + las marcas transitorias + `flags.mtrol.tradeTransfer`. Test de mutación: cambiar cualquier otro campo del fixture debe reflejarse idéntico en el destino.

## Garantías de conservación de cantidades
- **Trade (FX-INV-2):** sin cambio del orden certificado (crédito primero, débito después, reserva Trade durante toda la operación). Se agrega: id determinista del destino (FX-INV-3) para que un create con ACK perdido no genere un segundo Item en el reintento (Foundry rechaza `_id` duplicado en la colección embebida; verificar en runtime, ver Q-2).
- **Consumible (FX-INV-5):**
  1. **Procesador único:** el Primary GM vigente, vía la frontera (`liveAuthorityScope()` al entrar; `NOT_PRIMARY_GM` en cualquier otro cliente). El GM no Primary y el jugador usan el mismo camino (socket `mtrolUseConsumable`); el Primary que usa un consumible despacha local por el registro (`commandRegistry.dispatch` con `isPrimaryGM: true`, igual que PK-H2).
  2. **Serialización:** en el Primary, todos los usos del mismo Actor pasan por la cola `withActorResourceLock(actorUuid)` existente; un segundo uso no empieza hasta que el primero terminó o quedó `RECOVERY_REQUIRED` (`assertNoBlockingTransaction` lo bloquea entonces).
  3. **Decremento sobre lectura fresca en la frontera:** dentro del callback de `authoritativeWrite`, sin `await` entre la validación de autoridad, la relectura (`getCanonicalItem(actor, itemId)` y `actor.system.vitales.<r>.value`) y la llamada de escritura: se verifica `cantidad === quantityBefore` (registrado en el checkpoint) y se escribe `quantityBefore − 1` (o borrado si es 0). Si no coincide → `CONSUMABLE_STATE_CHANGED` (antes del débito: sin efectos sobre el Item; la compensación del recurso sigue la regla actual `:249–262`). Es una comparación local en el procesador único, **no** un CAS de servidor: una escritura de otro origen (p. ej. un GM editando `cantidad` en la hoja) que llegue entre la relectura y la escritura no se detecta; riesgo residual R-3.
  4. **Marca de débito acotada** en la misma actualización atómica del documento: `flags.mtrol.consumableDebit = { transactionId, quantityBefore, quantityAfter }` (un único slot, se sobrescribe en cada uso). Basta un slot porque el Primary serializa los usos del Actor y un receipt sin resolver bloquea al siguiente (punto 2). En el borrado de la última unidad la evidencia es la ausencia del Item + checkpoint `consumable-debit-dispatching` con `quantityBefore: 1`.
  5. **Idempotencia estable:** el cliente guarda la intención pendiente por `actorUuid:itemId` (`pendingIntents`) y reutiliza su `transactionId` en todo reintento hasta una respuesta definitiva (`ok`, o error con `transactionNoEffects`/`transactionRolledBack`); tras timeout o ACK perdido el siguiente clic reenvía **el mismo** `transactionId` y el Primary devuelve el resultado del receipt (`replayed: true`, sin segunda tarjeta). Recarga del cliente: la intención en memoria se pierde y un clic nuevo es un uso nuevo (la hoja ya muestra la cantidad replicada); ver Q-4.
  6. **Store estable:** los receipts `resource.consumable` se escriben siempre en el store del Actor (`{ actor }`), con o sin combate. La búsqueda previa al `execute` revisa el Actor y los scopes relacionados (`relatedScopes`: `{ combat, actor }` de cada Combat) para encontrar receipts legacy de v1.4.3 escritos en Combat; si aparece en más de un store → `RECOVERY_REQUIRED`. `amendCompletedResult` usa el mismo store.
  7. **Receipt durable:** `resource-write-intent` → escritura del recurso → `consumable-debit-dispatching { itemId, quantityBefore, resourceAfter }` → débito con marca → `resource-applied` → tarjeta (idempotente por `cardMessageId`) → `completed`. Recovery/reintento con el mismo `transactionId`:

| Evidencia | Decisión |
| --- | --- |
| `resource-applied` presente | devolver resultado (replay) |
| `consumable-debit-dispatching` presente, marca con este tx (o Item ausente con `quantityBefore: 1`) y recurso = `resourceAfter` | completar sin re-debitar |
| `consumable-debit-dispatching` presente, sin marca, `cantidad === quantityBefore`, recurso = `resourceAfter` | reenviar el mismo débito (forward) |
| `resource-write-intent` sin `consumable-debit-dispatching` | `RECOVERY_REQUIRED` (igual que v1.4.3: el recurso pudo escribirse; nunca se adivina) |
| cualquier otro estado | `RECOVERY_REQUIRED` |

## Contrato de cambios (archivos y funciones exactos)

### ST-H1 (A4)
| Archivo | Función | Cambio |
| --- | --- | --- |
| `scripts/items/item-transfer-data.js` | `reconstructItemTransferData` | Opciones **aditivas** con default `false`: `preserveProvenanceStats` (conserva `_stats.compendiumSource` y `_stats.duplicateSource`, declarado en `changes`) y `stripTransientFlags` (omite `MTROL_TRANSIENT_ITEM_FLAGS`, exportada). Sin las opciones el resultado es idéntico al actual (Ground drop y su validación de snapshot no cambian) |
| `scripts/trade/trade-transfer-service.js` | `transferableItemData` | Se reemplaza por `createItemTransferSnapshot(item)` + `reconstructItemTransferData(snapshot, { quantity, destinationItemUuid, preserveProvenanceStats: true, stripTransientFlags: true })`. Si el Item no tiene `system.cantidad` y `q = 1`, se omite `quantity` (misma regla que `ground-schema.js` `validateSnapshot`) |
| ídem | `prepareTradeTransferPlan` | Por entrada: `targetItemId = foundry.utils.randomID(16)`, `targetItemUuid = ${targetActor.uuid}.Item.${targetItemId}`, `incomingData._id = targetItemId`, `incomingDataVersion: 2` |
| ídem | `serializePlan` / `hydratePlan` | Persisten `targetItemId`, `targetItemUuid`, `incomingDataVersion`. `planFingerprint` **no cambia** (no incluye datos derivados) |
| ídem | `#commit` | En el replay se usan `targetItemId`/`incomingData` del **plan persistido** del receipt, nunca uno re-preparado. Con `incomingDataVersion: 2`: create con `keepId: true`; `transferredItem` busca por `targetItemId` primero y por marca después. Sin `incomingDataVersion` (receipt v1.4.3): camino actual intacto |
| ídem | `verifyCommittedPlan`, `verifyPlanState` | Reemplazan «`slot` vacío» por: `equipado === false`, `equipadaCombate === false` y ninguna entrada de `targetActor.system.equipamiento` referencia el Item creado; con `incomingDataVersion: 2` además fingerprint de datos del Item creado = fingerprint de `incomingData` (sin `_stats`, `sort`, marca) |

### ST-H2 (A2)
| Archivo | Función | Cambio |
| --- | --- | --- |
| `scripts/items/consumable-service.js` | `useConsumable` | Ruta única: Primary → `commandRegistry.dispatch` local (`isPrimaryGM: true`); resto (jugador o GM no Primary) → `requestPrimaryGM("mtrolUseConsumable", payload, { transactionId })`. `pendingIntents` por `actorUuid:itemId` con el `transactionId` reutilizado hasta respuesta definitiva |
| ídem | `useConsumableAuthoritative`, `useConsumableAuthoritativeInternal` | Entrada: `authority = resolveAuthorityScope(options) ?? liveAuthorityScope()` (lanza `NOT_PRIMARY_GM` sin efectos); reemplaza el chequeo `game.user.isGM` (`:179`); propaga `{ authority }` a `restoreActorResourceAuthoritative`, `consumeOneUnit`, la tarjeta y `amendCompletedResult(..., { authority })` con scope `{ actor }` |
| ídem | `consumeOneUnit` | Checkpoint `consumable-debit-dispatching`; débito dentro de `authoritativeWrite(authority, "consumable:item.update", …)` con relectura fresca y marca `consumableDebit`; última unidad por `destroyEquippedItem({ …, authority })` |
| `scripts/items/item-destruction-engine.js` | `destroyEquippedItem` | Opción aditiva `authority`: si viene, `actor.update` de slots y `deleteEmbeddedDocuments` van por `authoritativeWrite` (`item-destruction:actor-slots`, `item-destruction:item.delete`); sin ella, comportamiento actual (desgaste de escudos y demás llamadores intactos) |
| `scripts/actors/actor-resource-service.js` | `runActorResourceTransaction`, `restoreActorResourceAuthoritative` | Opciones aditivas `authority` (pasa a `transactionCoordinator.execute({ authority })` y envuelve `canonicalActor.update` en `authoritativeWrite("resource:actor.update")`) y `receiptScope: "actor"` (store fijo + búsqueda en `relatedScopes`). Sin las opciones: comportamiento actual (daño, MP, meditación sin cambios) |
| `scripts/runtime/transaction-commands.js` | `options(context)` | Sin cambio funcional: el registro ya sólo despacha en el Primary; `useConsumableAuthoritative` abre el scope vivo. (A6; no se toca salvo que Codex pida pasar `authorityContext` desde el registro, Q-5) |
| `tests/authority-boundary-guardrails-dnd.test.mjs` | tabla | Filas nuevas para `consumable-service.js`, `item-destruction-engine.js` (rama con `authority`) y `actor-resource-service.js` (MASTER, pedido por handoff; conteo exacto) |

`scripts/actors/` no tiene owner en la tabla de AGENTS.md: MASTER delega el cambio aditivo de `actor-resource-service.js` a A2 y lo registra en AGENTS.md.

### Errores nuevos
`CONSUMABLE_STATE_CHANGED` (cantidad cambió entre lectura y débito; sin efectos sobre el Item), `NOT_PRIMARY_GM` (entrada autoritativa fuera del Primary; sin efectos), `TRADE_ITEM_FIDELITY_MISMATCH` (relectura del Item creado distinta de `incomingData`; dentro del rollback dirigido existente).

## Compatibilidad con v1.4.3
- **Sin migración de datos.** Justificación: no cambia ningún esquema persistido. Items: sólo se agregan datos que ya eran válidos (flags y `slot` se conservan en lugar de borrarse) y la marca `consumableDebit` (flag nueva, ignorada por v1.4.3). Receipts: los campos nuevos del plan Trade (`targetItemId`, `incomingDataVersion`) y el checkpoint `consumable-debit-dispatching` son aditivos dentro de estructuras ya libres.
- Items ya comerciados en v1.4.3 que perdieron `slot`/flags **no se reparan** automáticamente (no hay fuente fiable para reconstruirlos; el snapshot del receipt puede estar compactado). El GM los corrige a mano; se documenta en las notas de la release (Q-6 si Dirección quiere herramienta).
- Receipts en vuelo de v1.4.3: Trade sin `incomingDataVersion` → camino actual; consumible en store de Combat → encontrado por `relatedScopes`, reconciliado ahí.
- Reabrir el mundo en v1.4.3 tras usar 1.5.0: compatible (las flags extra se ignoran; v1.4.3 vuelve a su comportamiento con sus defectos).

## Dependencias y orden
- **LEDGER-AUTH-01** (`TradeRuntimeRepository.write` → `persistAtBoundary`): sin archivos comunes con ST-FIX-01 y sin dependencia de código (ST-H1 no escribe el ledger; ST-H2 sólo lo lee con `assertTradeQuantityAvailable`). Desarrollo en paralelo. **Orden de integración recomendado: LEDGER-AUTH-01 → ST-FIX-01** (las L2 `trade-*` de ST-FIX corren ya sobre el repositorio con frontera); si LEDGER-AUTH-01 se atrasa, ST-FIX-01 puede integrarse primero sin cambio de contrato, con rama de composición MASTER (`wave3/st-fix-ledger-composition-check`).
- **STACKS-01 S1** depende de ST-FIX-01 integrado (reutiliza `stripTransientFlags`, la marca de consumible y el id determinista). La lista D-STK-1 de marcas transitorias agrega `consumableDebit` (ajuste documental en `wave3-stacks-01.md` al implementar S1).
- **PICKUP-01**: el modo `create` no depende; el modo merge (activado con S1) sí, por transitividad.
- No depende de W3-INFRA, ATTR, Ground v2 ni HUD-01.

## Ownership (lista cerrada)
| Archivo | Agente |
| --- | --- |
| `scripts/trade/trade-transfer-service.js`, `scripts/items/item-transfer-data.js` | A4 |
| `tests/trade-transfer-fidelity-st-h1.test.mjs`, `tests/trade-transfer-conservation-st-h1.test.mjs` (nuevos) | A4 |
| `scripts/items/consumable-service.js`, `scripts/items/item-destruction-engine.js` | A2 |
| `scripts/actors/actor-resource-service.js` (aditivo, delegado) | A2 |
| `tests/consumable-authority-st-h2.test.mjs`, `tests/consumable-conservation-st-h2.test.mjs` (nuevos); `tests/consumable-service.test.mjs` (sólo fixture, ver «Regresión») | A2 |
| `tests/authority-boundary-guardrails-dnd.test.mjs`, `tests/helpers/*` (si hace falta un doble de dos réplicas) | MASTER (pedido por handoff) |

## Plan de tests RED/GREEN
Mensajes RED esperados sobre `develop@ee7ed4d` (node:test con `assert/strict`). RED se commitea antes que GREEN, por hallazgo.

### ST-H1 — `tests/trade-transfer-fidelity-st-h1.test.mjs` (L0)
Fixture: espada `objeto`, `tipoObjeto: "arma"`, `equipable: true`, `slot: "manoDer"`, `equipadaCombate: true` con `equipado: false`, `_stats.compendiumSource: "Compendium.mtrol.armas.Item.abc"`, flags `{ mtrol: { cooldown: {…}, specialAbilityKey: "x", tradeTransfer: {…viejo}, consumableDebit: {…} }, core: { sourceId: "…" }, "otro-modulo": { k: 1 }, "item-piles": { item: {…} } }`, efectos: uno con `origin` = uuid fuente, otro con `origin` = uuid de otro Actor, ambos con `_stats`.
| Caso | Aserción GREEN | RED esperado hoy |
| --- | --- | --- |
| H1-01 flags preservadas | `created.flags.mtrol.cooldown`, `specialAbilityKey`, `flags.core`, `"otro-modulo"`, `"item-piles"` deepEqual al fixture | `Expected values to be strictly deep-equal` (`undefined` vs objeto) |
| H1-02 marcas transitorias | sin `consumableDebit`; `tradeTransfer.executionId` = ejecución actual | ídem (flags `undefined`) |
| H1-03 `slot` preservado | `created.system.slot === "manoDer"` | `'' !== 'manoDer'` |
| H1-04 equipar tras Trade | el destinatario (OWNER) equipa por el comando de equipamiento sin GM: `ok` | `reasonCode: "SLOT_INVALID"` |
| H1-05 `origin` remapeado | `effects[0].origin === targetItemUuid` y `created.id === targetItemId` | `origin` = uuid fuente |
| H1-06 `origin` ajeno | `effects[1].origin` verbatim | (pasa hoy; guardia de no-regresión) |
| H1-07 `_stats` | `compendiumSource` verbatim; sin `createdTime` copiado; `effects[]._stats` ausente | `compendiumSource` `undefined` |
| H1-08 estado de uso | `equipado === false`, `equipadaCombate === false`; `targetActor.system.equipamiento` sin cambios | `equipadaCombate === true` |
| H1-09 oráculo de diff | diff(snapshot, created) ⊆ `changes` + `_id` + marcas; test de mutación sobre cada hoja del fixture | falla por `flags`, `slot`, `_stats`, `origin` |
| H1-10 verificación | `verifyCommittedPlan` acepta `slot` declarado y rechaza si `equipamiento` del destino referencia el Item | rechaza `slot` declarado («conserva referencias de equipamiento») |

### ST-H1 — `tests/trade-transfer-conservation-st-h1.test.mjs` (L0)
| Caso | Aserción |
| --- | --- |
| H1-C1 parcial | `S = 5`, `q = 2`: fuente 3, destino 2, FX-INV-2 verificado tras cada paso |
| H1-C2 total | `S = 3`, `q = 3`: fuente borrada, destino 3 |
| H1-C3 bidireccional | A da 2 pociones y B da una espada; conservación por entrada |
| H1-C4 fallo inyectado en cada escritura (create, checkpoint `credit`, update/delete fuente, checkpoint `debit`) con doble «rechazada» vs «aplicada con ACK perdido» + recovery | FX-INV-2 en cada punto; nunca dos Items destino (FX-INV-3); create tardío con mismo `_id` → rechazo por duplicado sin segundo Item (RED hoy: segundo Item con id aleatorio en el reintento tras ACK perdido del create) |
| H1-C5 replay con plan re-preparado | usa `targetItemId` del receipt, no el nuevo |
| H1-C6 receipt legacy (sin `incomingDataVersion`) | recupera por el camino actual, datos guardados sin re-derivar |
| H1-C7 Item sin `system.cantidad`, `q = 1` | crea sin `cantidad`, sin `RangeError` |

### ST-H2 — `tests/consumable-authority-st-h2.test.mjs` (L0)
Doble de dos réplicas (`tests/helpers/`, MASTER si no existe): «servidor» con el documento canónico y una copia local por cliente con replicación diferida controlable; `authorityService` real con Primary configurable.
| Caso | Aserción GREEN | RED esperado hoy |
| --- | --- | --- |
| H2-01 GM no Primary usa | cero escrituras locales; un `socket.emit` `mtrolUseConsumable` | 2 escrituras locales (recurso y cantidad), 0 emits |
| H2-02 **pérdida de actualización con 2 GM** (A Primary procesa el uso del jugador; B no Primary usa el mismo consumible dentro de la ventana de replicación; `N = 5`, PV 10/30, restaura 5) | `cantidad === 3`, PV `=== 20`, 2 receipts `completed` | `Expected 3, actual 4` (y PV 15) |
| H2-03 entrada autoritativa en GM no Primary | `NOT_PRIMARY_GM`, `transactionNoEffects`, cero escrituras | procesa y escribe |
| H2-04 relevo tras escribir el recurso | el débito del Primary anterior se rechaza en la frontera; receipt queda sin `resource-applied`; el nuevo Primary decide por la tabla (forward o RR) | (hoy no hay frontera: el débito se escribe tras el relevo) |
| H2-05 reintento tras timeout | el 2.º clic reutiliza el `transactionId`; `cantidad === N−1`; una tarjeta | `transactionId` distinto; `cantidad === N−2` |
| H2-06 ACK perdido | mismo tx → `replayed: true`, sin segunda tarjeta | (pasa hoy con mismo tx; regresión) |
| H2-07 scope actor→combate | uso fuera de combate, empieza un combate, replay del mismo tx → no re-ejecuta | `cantidad === N−2` |
| H2-08 scope combate→actor | uso en combate, el combate termina/se borra, replay → no re-ejecuta | re-ejecuta |
| H2-09 receipt legacy en Combat | encontrado por `relatedScopes`; en dos stores → `RECOVERY_REQUIRED` | — |
| H2-10 marca | el débito escribe `cantidad` y `consumableDebit` en **una** llamada `update`; tabla de recovery fila por fila | sin marca |
| H2-11 lectura fresca | `cantidad` cambiada por otro escritor entre checkpoint y débito → `CONSUMABLE_STATE_CHANGED`, sin débito, recurso compensado según regla actual | escribe absoluto desde la copia |
| H2-12 última unidad | borrado por `item-destruction:item.delete` con scope; relevo antes del borrado → rechazado | sin frontera |

### ST-H2 — `tests/consumable-conservation-st-h2.test.mjs` (L0)
Propiedad con semilla fija (≥ 200 intercalaciones): k ∈ [1, 6] usos de jugadores, Primary y GM no Primary sobre 1–2 consumibles del mismo Actor, con reintentos, ACK perdidos, inicio/fin de combate y relevo inyectados. Oráculo FX-INV-5 tras cada paso y al final; ningún tx con dos efectos.

### Regresión (nunca debilitar)
- L1: `tests/consumable-service.test.mjs` completo sin borrar ni relajar aserciones. Única adaptación permitida: el fixture declara al `gm` como Primary (doble de `authorityService`), porque la ruta local de GM ahora exige Primary; se justifica línea por línea en el handoff. `trade-transfer-phase4`, `trade-e2e-phase8`, `trade-lifecycle-phase6` y el resto de `trade-*` (20 archivos), `item-transfer-data-g0`.
- L2: `equipment-*` (incl. `equipment-trade-race-r3`), `actor-resource-authority`, `damage-*`, `class-resource-*`, `dharma-consumption`, `item-*`, `ground-*` (por `item-transfer-data.js`; sin opciones el resultado es idéntico), `authority-*` (guardrails con conteo exacto), `recovery-*`, `phase4b-trade-adoption`, `phase6-*`.
- L3: CI `npm test` sobre el SHA exacto entregado; baseline vigente sin fallos nuevos.
- Runtime Foundry (Juan + Codex, entorno PLAT-01A, sólo lo afectado): Trade de un arma con `slot` y efecto auto-referente entre dos jugadores y equipar en el destino; dos GM + un jugador usando el mismo consumible a la vez (cantidad y PV finales); reintento tras desconectar el Primary; uso fuera de combate y replay con combate iniciado; verificación de rechazo de `_id` duplicado con `keepId`.

## Criterios de aceptación
1. H1-01..10, H1-C1..C7, H2-01..12 y la propiedad de conservación en verde; los RED commiteados antes fallaban con los mensajes indicados.
2. FX-INV-1..8 verificados por los tests indicados; ninguna aserción existente eliminada o relajada.
3. Guardrails con conteo exacto actualizado (MASTER).
4. L1/L2 verdes; L3 CI verde sobre el SHA entregado.
5. Ningún cambio fuera de la lista de ownership; `system.json`, esquemas y migraciones intactos.

## Riesgos
- R-1 `keepId` como fencing del create Trade: depende de que Foundry v14 rechace un `_id` existente en la colección embebida (mismo supuesto que PICKUP-01 P7). Verificación runtime obligatoria antes de cerrar.
- R-2 `_stats.compendiumSource` al crear: se asume que Foundry conserva ese campo del payload de create y regenera el resto [I, verificar en runtime]; si no lo conserva, la fallback es `flags.core.sourceId` (ya preservado) y STACKS lo considera en la clave.
- R-3 escritor externo de `cantidad` (edición manual en la hoja por un GM, macros, módulos) entre la relectura y el débito: no detectable sin CAS de servidor; mitigado por el procesador único y la ventana mínima (sin `await`). Riesgo residual documentado, igual que el resto del contrato ADR 0001.
- R-4 escritura ya enviada por el Primary anterior antes del relevo: no se cancela; el nuevo Primary la reconcilia por la marca/tabla o queda RR.
- R-5 Trade + consumo concurrente sobre unidades no reservadas de la misma pila: el débito Trade encuentra `cantidad ≠ sourceQuantity` y termina `TRADE_STATE_AMBIGUOUS` con rollback (seguro, pre-existente; lo cierra STACKS D-STK-5 con reserva completa). Fuera de alcance.
- R-6 copiar flags de terceros puede llevar estado que el módulo dueño no espera en otro Actor; se elige conservar (pérdida de datos es peor y es la política del snapshot Ground). Q-3.

## Preguntas abiertas para Codex (revisión preventiva)
- Q-1 ¿Marca de consumible de un slot (`consumableDebit`) en lugar de `stackDebits.<tx>` (D-STK-4)? Argumento: acotada, sin escritura de compactación, suficiente por la serialización del Primary y el bloqueo por receipt sin resolver. STACKS S1 puede adoptar el mapa más tarde.
- Q-2 ¿Aceptan `keepId` + `_id` determinista como prueba de unicidad del create Trade, condicionado a la verificación runtime (R-1)?
- Q-3 Flags de módulos de terceros (incluido Item Piles): ¿conservar verbatim (propuesta) o excluir `item-piles`/`itempiles` en Trade?
- Q-4 ¿Persistir `pendingIntents` en `sessionStorage` para cubrir la recarga del cliente, o es suficiente la memoria (propuesta)?
- Q-5 ¿Prefieren que el registro pase `authorityContext` al handler (`transaction-commands.js`, A6) en lugar de `liveAuthorityScope()` en la entrada del servicio?
- Q-6 (a Dirección vía MASTER, no bloqueante) ¿Herramienta GM para reparar Items ya comerciados en v1.4.3 sin `slot`? Propuesta: no en 1.5.0; nota de release.

## Estimación
ST-H1 0,6 dA (A4) + ST-H2 0,9 dA (A2) + guardrails/helper 0,2 dA (MASTER) + 1–2 rondas de QA + runtime corto. Confianza M.

## Hallazgos (registro)
| ID | Sev. | Tipo | Evidencia | Impacto | Módulos | Corrección | Esfuerzo | ¿Bloquea? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ST-H1 | **P1** (ratificado 2026-12-19) | M | `trade-transfer-service.js:71–88`, `:222`, `:301`, `:429`; `equipment-engine.js:345–346` | Pérdida determinista de flags, `slot`, procedencia; `origin` colgante; equipable no equipable tras Trade | trade, items | Contrato ST-H1 de este brief | 0,6 dA | Sí: STACKS-01 S1 y PICKUP-01 (merge) |
| ST-H2 | **P1** (ratificado 2026-12-19) | M | `consumable-service.js:179`, `:293`, `:297–303`, `:151–160`, `:247–248`; `actor-resource-service.js:94`, `:100–107`, `:245`; `transaction-coordinator.js:131–137` | Actualización perdida con ≥ 2 GM; duplicado por reintento con tx nuevo y por cambio de scope; escrituras fuera de ADR 0001 | items, actors, runtime | Contrato ST-H2 de este brief | 0,9 dA | Sí: STACKS-01 S1 y PICKUP-01 (merge) |
| FX-H1 | P3 | M | `trade-transfer-service.js:85–87`: `equipadaCombate` no se resetea | Un objeto con `equipadaCombate: true` y `equipado: false` llega «equipado en combate» al destino | trade | Cubierto por ST-H1 (reconstrucción) | 0 dA | No (dentro de ST-H1) |
| FX-H2 | P3 | M | `item-destruction-engine.js:30–100` sin frontera | Borrado/limpieza de slots fuera de ADR 0001 en todos sus llamadores | items | Sólo la rama con `authority` en este brief; resto de llamadores (desgaste de escudos) fuera de alcance, registrar | 0 dA | No |

## Delta R3 · QA Codex Wave 3

Origen: QA preventiva Codex Wave 3 (19/12/2026, `ST_FIX_01_PREVENTIVE_QA = CHANGES_REQUIRED`) sobre PR #16 `d5d290f` y autorización de Dirección del mismo día (ST-H1 GO independiente; ST-H2 sólo como delta focalizado). Este delta **no reescribe** el brief: agrega o reemplaza los puntos numerados que cita. Lo no citado sigue vigente. ST-H1 queda **sin cambios de contrato** (GO de implementación; condiciones de Codex §5 recogidas en el handoff de su rama: Owner con Primary conectado en H1-04, `keepId` y procedencia pendientes de evidencia runtime).

### ST-H2 · P1 ratificado · identidad de transacción, replay de última unidad e incertidumbre durable

**Evidencia Codex.** (1) En un mismo Primary, `Promise.all` de `useConsumableAuthoritative` sobre el mismo objeto con `tx1` y `tx2` devolvió `[tx1, tx1]`, PV 15 y N=4: la coalescencia por `actorUuid:itemId` (`authoritativeUsesInProgress`, `consumable-service.js:251–282`) ocurre antes de la cola de recursos y fusiona dos usos legítimos. (2) Cantidad 1, uso completado y receipt `tx1 completed` en flags del Actor: tras limpiar cachés y reenviar `tx1`, el servicio rechazó «El consumible no pertenece al inventario del Actor» (`validateConsumableUse` exige el Item antes de buscar el receipt, `:179–207`). (3) Un ACK perdido seguido de recarga es indistinguible de un uso nuevo (la intención vive sólo en memoria, punto 5 de «Garantías de conservación de cantidades»).

**Cambio requerido (normativo).**

1. *Reemplaza el punto 2 «Serialización».* Dos mecanismos separados, en este orden, ambos en el Primary:
   - **Deduplicación por identidad de transacción.** El mapa de operaciones en vuelo se indexa por `actorUuid:transactionId` (nunca por `actorUuid:itemId`). Cada entrada guarda la huella del payload `{ actorUuid, itemId, requestingUserId }`. Mismo `transactionId` + misma huella → devuelve la misma promesa o el resultado del receipt (un solo efecto). Mismo `transactionId` + huella distinta → `TRANSACTION_CONFLICT` sin efectos (`transactionNoEffects: true`), también si el receipt durable ya existe con otra huella.
   - **Serialización por Actor.** Toda operación con identidad nueva entra en `withActorResourceLock(actorUuid)` y **todas** las lecturas que deciden (existencia del Item, `cantidad`, recurso, receipts bloqueantes) ocurren **dentro** de la cola, después de que la operación anterior del mismo Actor terminó o quedó `RECOVERY_REQUIRED`. Dos operaciones distintas y legítimas sobre el mismo objeto producen dos receipts y dos efectos.
2. *Reemplaza el orden de validación de `useConsumableAuthoritativeInternal` (fila ST-H2 de «Contrato de cambios»).* Orden obligatorio: (a) esquema del payload; (b) autoridad (`resolveAuthorityScope(options) ?? liveAuthorityScope()`, `NOT_PRIMARY_GM` sin efectos); (c) usuario solicitante existente y con permiso sobre el **Actor** (OWNER o GM), sin depender del Item; (d) búsqueda del receipt por `transactionId` en el store estable del Actor + `relatedScopes` (punto 6); (e) si hay receipt: huella igual → decidir por la tabla del punto 7 (`completed` → `replayed: true` con el resultado persistido, **sin exigir el Item**); huella distinta → `TRANSACTION_CONFLICT`; (f) sólo si no hay receipt: exigir Item presente y `validateConsumableUse`. El replay de la última unidad (Item ya borrado por el propio uso) devuelve el resultado, nunca «no pertenece al inventario».
3. *Reemplaza el punto 5 «Idempotencia estable» (Q-4 resuelta: persistir).* La intención pendiente es **durable**: antes de enviar, el cliente escribe en su propio documento User `flags.mtrol.consumableIntents["<actorUuid>:<itemId>"] = { transactionId, createdAt }` (escritura ordinaria legítima del propio usuario, clase OL, no autoritativa) y la borra sólo con respuesta definitiva (`ok`, o error con `transactionNoEffects`/`transactionRolledBack`, o `TRANSACTION_CONFLICT`). Tras recarga, el siguiente clic sobre el mismo `actorUuid:itemId` **reenvía el `transactionId` pendiente** (reconciliación) y no crea uno nuevo; sólo tras la respuesta definitiva un clic posterior es un uso nuevo. Mientras la reconciliación no responda (Primary ausente, timeout), el clic devuelve `CONSUMABLE_INTENT_PENDING` sin generar otra identidad. `sessionStorage` se descarta (por pestaña, no cubre otro dispositivo del mismo usuario). El Primary que usa un consumible escribe la intención igual que el resto (ruta uniforme).
4. *Agrega al punto 4 «Marca de débito acotada» (Q-1 aceptada con condición).* La marca de un slot sólo es válida mientras **toda** incertidumbre bloquee el siguiente uso del mismo Actor: un receipt `resource.consumable` no terminal (sin `completed`/`failed` con seguridad `no-effects`/`rolled-back`) o `RECOVERY_REQUIRED` en el store del Actor hace fallar cualquier uso con otra identidad (`CONSUMABLE_RECOVERY_PENDING`, sin efectos), además de `assertNoBlockingTransaction`.
5. *Agrega al punto 7 «Receipt durable» (corte tarjeta ↔ `cardMessageId`).* La tarjeta lleva `flags.mtrol.consumableCard = { transactionId, actorUuid }`. Antes de crearla, el Primary busca en `game.messages` un mensaje con esa marca y ese `transactionId`; si existe, lo adopta y persiste su id (`amendCompletedResult`) sin crear otro. Un corte entre `ChatMessage.create` y la persistencia de `cardMessageId` nunca produce una segunda tarjeta.
6. *Agrega al punto 7 (recurso al máximo).* Con el recurso ya al máximo, la regla actual se conserva: `changed: false`, `RESOURCE_AT_MAXIMUM`, **sin débito**, sin marca `consumableDebit`, receipt `completed`; el replay devuelve lo mismo.
7. *Agrega a «Dependencias y orden».* ST-H2 no escribe el ledger compartido (sólo lo lee en `assertTradeQuantityAvailable`). Toda variante futura de ST-H2 que lo modifique (reserva de consumo, `stackDebits`) requiere LEDGER-AUTH-01 integrado antes de integrarse.
8. *Q-5 resuelta.* Se prefiere propagar el scope de entrada: el registro pasa el contexto de autoridad capturado al despachar y el servicio lo resuelve con `resolveAuthorityScope`; `liveAuthorityScope()` sólo si no hay scope heredado. El scope **nunca se renueva** después de una espera (cola del Actor, `fromUuid`, socket): si hubo relevo durante la espera, la frontera rechaza la escritura.
9. *Q-2, Q-3, Q-6 resueltas.* Q-2: `keepId` aceptado condicionado a la verificación runtime (R-1, sin cambio). Q-3: flags de terceros verbatim y opacas (sin cambio). Q-6: reparación histórica de `slot` sólo por decisión separada de Dirección, sin inventar datos (nota de release, sin cambio).

**Invariantes nuevos.**
- FX-INV-9 (identidad ≠ serialización): la deduplicación sólo fusiona solicitudes con el mismo `transactionId` y la misma huella; dos `transactionId` distintos nunca comparten resultado.
- FX-INV-10 (replay sin precondición de presencia): un `transactionId` con receipt existente se resuelve por el receipt antes de cualquier validación que dependa del Item.
- FX-INV-11 (incertidumbre durable): mientras exista una intención pendiente durable o un receipt no terminal del mismo Actor, no se autoriza un uso con identidad nueva sobre ese Actor/objeto.
- FX-INV-12 (tarjeta única): como máximo una tarjeta por `transactionId`.

**Tests nuevos (RED sobre `develop@ee7ed4d` / GREEN).** En `tests/consumable-authority-st-h2.test.mjs` salvo indicación.
| Caso | Aserción GREEN | RED esperado hoy |
| --- | --- | --- |
| H2-13 dos tx distintas concurrentes (mismo Primary, `Promise.all`, N=5, PV 10/30, restaura 5) | dos receipts `completed`, resultados con `transactionId` propios, PV `20`, `cantidad 3` | `[tx1, tx1]`, PV 15, N=4 |
| H2-14 misma tx duplicada concurrente | un receipt, un efecto (PV 15, N=4), ambas respuestas iguales | (pasa hoy por coalescencia; guardia) |
| H2-15 misma tx, payload incompatible (`itemId` distinto) | `TRANSACTION_CONFLICT`, `transactionNoEffects`, cero escrituras | se procesa o se fusiona |
| H2-16 replay de la última unidad (Q=1, receipt `tx1 completed`, cachés limpias) | `replayed: true`, mismo resultado, sin error | «El consumible no pertenece al inventario del Actor» |
| H2-17 replay con identidad o permiso inválidos (otro usuario sin OWNER; mismo tx con otro `actorUuid`) | rechazo sin revelar el resultado / `TRANSACTION_CONFLICT`; cero escrituras | — |
| H2-18 ACK perdido + recarga del cliente | la intención en `User.flags` sobrevive; el clic reenvía `tx1`; `replayed: true`; `cantidad N−1`; una tarjeta | `tx2` nuevo, `cantidad N−2` |
| H2-19 intención pendiente sin respuesta | el clic devuelve `CONSUMABLE_INTENT_PENDING`, no genera `tx2` ni emite otro uso | genera `tx2` |
| H2-20 corte tarjeta ↔ `cardMessageId` (tarjeta creada, fallo antes de `amendCompletedResult`) | el replay encuentra la tarjeta por `transactionId`; una sola tarjeta | segunda tarjeta |
| H2-21 recurso al máximo | `changed: false`, `RESOURCE_AT_MAXIMUM`, `cantidad` intacta, sin marca; replay igual | (regresión) |
| H2-22 receipt no terminal del mismo Actor | un uso con otra identidad falla `CONSUMABLE_RECOVERY_PENDING` sin efectos | se procesa |

La propiedad de `tests/consumable-conservation-st-h2.test.mjs` agrega a sus intercalaciones: usos concurrentes con tx distintas en el mismo Primary, recarga del cliente con intención pendiente y corte de tarjeta. Oráculo FX-INV-5 + FX-INV-9..12.

**Sin cambios.** ST-H1 completo (FX-INV-1..3, tablas de conservación de propiedades, H1-01…10, H1-C1…C7); procesador único (punto 1); lectura fresca en la frontera (punto 3); store estable y `relatedScopes` (punto 6); tabla de recovery del punto 7; H2-01…12; errores `CONSUMABLE_STATE_CHANGED`, `NOT_PRIMARY_GM`, `TRADE_ITEM_FIDELITY_MISMATCH`; compatibilidad v1.4.3 (la flag de usuario `consumableIntents` es aditiva y v1.4.3 la ignora); riesgos R-1…R-6. Errores nuevos: `CONSUMABLE_INTENT_PENDING`, `CONSUMABLE_RECOVERY_PENDING` (ambos sin efectos). Ownership: `consumable-service.js` A2 (sin cambio); la escritura de `User.flags` se clasifica OL en la tabla de guardrails (MASTER, pedido por handoff).

**Estado del delta:** `DESIGN_READY_FOR_PREVENTIVE_QA` (revisión sólo del delta).

## Delta R4 · QA incremental Codex

Origen: QA incremental independiente Codex Wave 3 (19/12/2026, `ST_H2_DELTA_QA = CHANGES_REQUIRED`) sobre PR #16 `f7b8443`. Este delta **sólo** enmienda los puntos citados del Delta R3; todo lo demás del Delta R3 (separación dedup/cola por Actor, permiso antes de consultar el receipt, replay sin exigir el Item, scope heredado, H2-13…H2-22) queda vigente y aceptado por Codex. ST-H1 sin cambios de contrato (correcciones de implementación H1-QA-01/02/03 van en PR #21).

### H2-D01 · P1 · identidad de transacción ligada al Actor y reanudación sin Item

**Hallazgo Codex.** (1) Para un Owner de A y B, completar `tx` en A y reenviarla con `actorUuid = B` cambia el índice en vuelo (`actorUuid:transactionId`) y el store consultado (Actor B, sin receipt): la solicitud se trata como nueva; nada prueba el vínculo `tx ↔ A` (Delta R3 punto 1 y H2-17, líneas 226–228 y 251). (2) ACK perdido al consumir la última unidad (Q=1) + recarga: el Item ya no existe y el clic sobre él era la única reconciliación descrita (punto 3, línea 230; H2-18). (3) La tarjeta se busca por `transactionId` sin Actor (punto 5, línea 232).

**Cambio normativo.**
1. *Enmienda el punto 1 (línea 226) — vínculo comprobable antes de tratar una tx como nueva.* El `transactionId` de consumible se genera en el cliente con el Actor embebido: `consumable:<actorId>:<random16>` (`actorId` = `Actor.id` del payload). El Primary, **antes** de indexar en vuelo o consultar cualquier store: (a) exige que el prefijo coincida con `actorUuid` del payload; prefijo distinto o ausente → `TRANSACTION_CONFLICT`, `transactionNoEffects: true`, cero escrituras, sin consultar el store de otro Actor; (b) indexa el mapa en vuelo por `transactionId` **solo** (no por `actorUuid:transactionId`), con la huella `{ actorUuid, itemId, requestingUserId }` del punto 1; misma tx con otro `actorUuid` → `TRANSACTION_CONFLICT`. Un `transactionId` sin prefijo (cliente 1.4.3 o anterior a R4) se acepta **sólo** si no existe receipt con ese id en ningún Actor del índice de `relatedScopes` (punto 6) y se registra con su Actor; nunca se reasigna a otro Actor.
2. *Enmienda el punto 3 (línea 230) — reconciliación por intención pendiente independiente del Item.* La intención durable `flags.mtrol.consumableIntents[<transactionId>] = { actorUuid, itemId, createdAt, status: "pending" }` (clave = `transactionId`; el índice `actorUuid:itemId → transactionId` del R3 se conserva como vista secundaria). Al iniciar el cliente (`ready`) y al reconectar el socket, el cliente **reenvía automáticamente** cada intención `pending` (mismo `transactionId`), exista o no el Item; el Primary resuelve por receipt (punto 2 del R3: replay sin exigir el Item). La intención se borra sólo con respuesta definitiva (lista del R3). Sin respuesta, queda `pending` y la hoja muestra «uso pendiente de confirmar» en el Actor, no en el Item.
3. *Enmienda el punto 5 (línea 232) — tarjeta por Actor y tx.* La búsqueda previa a crear la tarjeta exige `flags.mtrol.consumableCard.transactionId === tx` **y** `actorUuid === actorUuid del receipt`. Si la búsqueda no puede completarse con certeza (colección de mensajes aún no lista, error de lectura), el Primary **no** crea tarjeta: persiste `cardPending: true` en el resultado (`amendCompletedResult`) y el recovery reintenta; nunca crea una segunda tarjeta por incertidumbre.
4. *Agrega al punto 2 (línea 229) — autorización revocada.* En replay, el permiso del paso (c) se evalúa con el estado vigente. Permiso revocado → `CONSUMABLE_REPLAY_FORBIDDEN` (sin revelar el resultado, cero escrituras). El cliente marca la intención `status: "forbidden"` y deja de reenviarla automáticamente; el receipt sigue siendo la verdad para el GM.

**Invariantes.**
- FX-INV-13 (vínculo tx↔Actor): un `transactionId` de consumible pertenece a un único Actor, comprobable desde la propia identidad antes de cualquier lectura de store; jamás se resuelve contra el store de otro Actor.
- FX-INV-14 (reanudación sin presencia): toda intención pendiente se reconcilia sin depender de que el Item exista ni de un clic.
- FX-INV-12 se precisa: como máximo una tarjeta por `(actorUuid, transactionId)`; la incertidumbre de búsqueda nunca crea tarjeta.

**Tests (RED sobre `develop` / GREEN), `tests/consumable-authority-st-h2.test.mjs`.**
| Caso | GREEN | RED esperado |
| --- | --- | --- |
| H2-23 cruzado A/B: Owner de A y B, `tx` completada en A, reenvío con `actorUuid` B | `TRANSACTION_CONFLICT`, cero escrituras, sin lectura del store de B | se procesa como uso nuevo en B |
| H2-24 cruzado concurrente: misma `tx` en vuelo para A y B | una ejecución (A); B `TRANSACTION_CONFLICT` | dos ejecuciones |
| H2-25 última unidad + ACK perdido + recarga sin caché ni Item | al `ready` se reenvía `tx1`; `replayed: true`; una tarjeta; intención borrada | sin reconciliación posible |
| H2-26 corte de tarjeta con búsqueda incierta | `cardPending: true`, cero tarjetas nuevas; recovery crea una sola | segunda tarjeta |
| H2-27 autorización revocada antes del replay | `CONSUMABLE_REPLAY_FORBIDDEN`, sin resultado, intención `forbidden`, sin reenvío | revela resultado |
| H2-28 tx legacy sin prefijo | aceptada sólo sin receipt previo en otro Actor | — |

**Sin cambios.** Puntos 4, 6–9 del Delta R3; FX-INV-1…12 (salvo la precisión de FX-INV-12); H2-01…H2-22; ownership (`consumable-service.js` A2; `User.flags` OL). Errores nuevos: `CONSUMABLE_REPLAY_FORBIDDEN` (sin efectos). **Estado:** `DESIGN_READY_FOR_PREVENTIVE_QA` (sólo este delta).
