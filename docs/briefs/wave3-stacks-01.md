# Brief — wave3/stacks-01 (STACKS-01: pilas y cantidades parciales)

RIESGO: CRÍTICO (inventario + conservación + transacciones + Trade + Ground; S2 reescribe la conservación de Ground) · OWNER: S1 A2 (lidera) + A4 (Trade); S2 A3 · RAMAS: `wave3/stacks-01-s1`, `wave3/stacks-01-s2` (fase separada) · BASE: `develop@ee7ed4d` · **RELEASE OBJETIVO: S1 → 1.5.0; S2 → 1.5.1** (alcance opción A, decidido por Dirección; el contrato S2 sigue disponible para revisión preventiva)
REVISIÓN PREVENTIVA CODEX: requerida (decisiones arquitectónicas: clave de compatibilidad, crédito por marca atómica, oráculo de conservación generalizado)
REVISIÓN DEL CONTRATO: R2 (2026-12-19) — alcance opción A aplicado (S2 a 1.5.1); re-evaluación con evidencia de ST-H1 y ST-H2 (recomendación P1, ver «Hallazgos» y «Re-evaluación ST-H1 / ST-H2»). Sin cambios funcionales de S1 por DEC-01..04 (STACKS no consume turno).

## Objetivo
Agrupar en pilas los objetos compatibles (consumibles, materiales, recursos y objetos comunes), conservar la identidad individual de armas y armaduras, y operar cantidades parciales (dividir, transferir, consumir, ajustar; en S2, soltar y recoger del escenario) conservando la cantidad total ante concurrencia, reintentos, errores, cambios de autoridad e interrupciones.

## Fases
- **S1 (inventario):** clave de compatibilidad, auto-merge al acreditar (pickup, Trade), división con selector de cantidad, fusión manual de entradas compatibles, consumo → 0 elimina, ajuste GM auditado, transferencia parcial entre personajes reutilizando Trade.
- **S2 (Ground, G3B.2):** drop parcial y pickup parcial. **Fase separada, release 1.5.1** (alcance opción A decidido): depende de PICKUP-01 y de S1 y necesita su propia matriz.

Fuera de alcance (ambas): cofres, contenedores, mercaderes NPC, botín avanzado, migración o eliminación de datos de Item Piles, límites funcionales de pila, merge automático de Ground en el escenario.

## Estado real (develop@ee7ed4d)
- Modelo de Item libre (`template.json:7–12`: `objeto`, `item`, `competencia` sin esquema). Campos de objeto en uso (`templates/items/objeto-sheet.html`): `cantidad`, `peso`, `valor`, `material`, `tipoObjeto` (`arma`, `armadura`, `escudo`, `consumible`, `material`, `general`, `llave`, `moneda`; `inventory-view-model.js:59–68`), `danio`, `defensa`, `defensaBase`, `equipable`, `slot` (slot corporal declarado), `consumible.{operacion,recurso,valor}`, `descripcion`; además `equipado`, `equipadaCombate`.
- Durabilidad: el desgaste de escudos reduce `system.defensa` respecto de `defensaBase` (`shield-wear-engine.js:142`). `durability-engine.js` está vacío. **No existe un campo de mejoras** en el modelo actual (ver ST-H4).
- Cantidad: `analyzeItemQuantity` (`item-invariants.js:125–200`) acepta números finitos ≥ 0 y cadenas numéricas, incluidos decimales; ausencia = 1.
- `scripts/items/inventory-engine.js` vacío (0 bytes).
- Consumo: `consumeOneUnit` (`consumable-service.js:117–166`) resta 1 y elimina al llegar a 0 (`destroyEquippedItem`); respeta reservas vía `assertTradeQuantityAvailable` (`trade-reservation-boundary.js:42–50`).
- Trade parcial existente: plan con `sourceQuantity`/`remainingQuantity` (`trade-transfer-service.js:159–240`), crédito primero con marca `flags.mtrol.tradeTransfer` y búsqueda por marca (`:149–157`, `:403–445`), débito por update absoluto o delete autorizado (`:446–482`). El destino **siempre crea un Item nuevo** y `transferableItemData` **borra todos los `flags` y `system.slot`** (`:71–88`; ST-H1).
- Ground G3B.1 rechaza Q≠1 (`ground-commands.js:197–207`); el esquema ya admite `quantity` entero ≥ 1 acotado por el snapshot (`ground-schema.js:184–200`, `:253–256`).

## Decisiones técnicas MASTER (para revisión preventiva)
- **D-STK-1 Clave de compatibilidad** (`stackKey(item)`): fingerprint estable (`createReceiptFingerprint` sobre `stableValue`) de:
  - `type` (`objeto`/`item` se normalizan a `objeto`) y `system.tipoObjeto`;
  - `name` e `img` (necesarios, no suficientes);
  - origen: `_stats.compendiumSource ?? flags.core.sourceId ?? null`;
  - propiedades, durabilidad y futuros campos: **todo `system`** salvo `cantidad`, `equipado`, `equipadaCombate` (lista de exclusión cerrada; un campo nuevo del modelo entra en la clave por defecto: falla «seguro», no agrupa de más);
  - efectos: `effects` normalizados (sin `_id`, `_stats`; `origin` auto-referente → `"self"`), ordenados por fingerprint;
  - flags: todos salvo las marcas transitorias del sistema (`flags.mtrol.groundPickup`, `tradeTransfer`, `stackCredits`, `stackSplit`, `stackDebits`, `groundDebits`) y `flags.core.sourceId` (ya contado como origen). Flags de módulos de terceros cuentan (incluidos los de Item Piles, que nunca se escriben).
- **D-STK-2 No apilables:** `tipoObjeto ∈ {arma, armadura, escudo}`, competencias, y todo objeto con `equipable === true` o `slot` no vacío (el motor de equipamiento referencia el Item entero por id en `system.equipamiento`, `item-invariants.js:391–436`; apilar equipables rompería el equipamiento individual). Objetos con `cantidad` no entera, en cadena, ≤ 0 o > máximo técnico: no apilables hasta normalizarse (sin coerción automática; MIG-150).
- **D-STK-3 Límite técnico:** `MTROL_STACK_QUANTITY_MAX = 999_999` (entero seguro, producto con `peso` finito, legible en la hoja). No es un límite funcional: si un merge lo excedería, el crédito crea una entrada nueva compatible en lugar de rechazar.
- **D-STK-4 Crédito por marca atómica:** todo incremento de una pila existente es una sola actualización del documento con valor absoluto + marca `flags.mtrol.stackCredits.<operationId> = q`. Todo decremento parcial: valor absoluto + `flags.mtrol.stackDebits.<operationId> = q`. Toda creación: `_id` determinista elegido antes del efecto (`keepId: true`) + marca. La relectura decide: marca presente = aplicado; ausente y valor = «antes» = no aplicado (reenvío idéntico); otro = `RECOVERY_REQUIRED`. Las marcas se compactan (se eliminan) cuando el receipt de la operación queda `completed` y compactado.
- **D-STK-5 Reserva previa:** toda operación reserva en el ledger compartido la cantidad que mueve en el Item fuente y la cantidad «antes» del Item destino (merge), para que consumo, Trade, drop o pickup concurrentes fallen por capacidad en lugar de cambiar la pila a mitad de operación.

## Invariantes
- ST-INV-1 (conservación por clave): para cada `stackKey`, la suma de `cantidad` en todos los Actors + `quantity` de los Ground ACTIVE + reclamos en vuelo `D` es constante, salvo los cambios explícitos y auditados (consumo, ajuste GM, creación/eliminación por GM fuera de estas operaciones).
- ST-INV-2: armas, armaduras, escudos y equipables nunca se fusionan ni se dividen; siempre Q=1 por documento en las operaciones de pila.
- ST-INV-3: `cantidad` 0 nunca se persiste en una pila: se elimina la entrada (consumo, ajuste, división, transferencia total).
- ST-INV-4: ninguna operación cambia otro campo que `cantidad` y sus marcas (fusión: el destino conserva su `_id` y datos; la fuente se elimina).
- ST-INV-5: idempotencia por `operationId`; un reintento nunca duplica ni pierde unidades.
- ST-INV-6: la disponibilidad respeta el ledger: `available = real − reservado` (todas las operaciones usan `assertTradeQuantityAvailable` o la reserva del ledger).
- ST-INV-7: sólo el Primary escribe (ADR 0001); scope hasta la escritura efectiva.
- ST-INV-8 (S2): `P + V + D = N` del drop generalizado a `Q ≤ N` (fuente parcial) y su inverso para pickup parcial (ver S2).

## Contrato S1

### Módulos
- `scripts/items/stack-compatibility.js` (nuevo, puro): `stackKey(itemOrData)`, `isStackable(itemOrData)` → `{ stackable, reasonCode }`, `findCompatibleStack(actor, data, { excludeIds })`, `resolveStackCredit(actor, data, quantity)` → `{ mode: "create" } | { mode: "merge", targetItemId, quantityBefore }` (respeta D-STK-3), `MTROL_STACK_QUANTITY_MAX`.
- `scripts/items/inventory-engine.js` (hoy vacío): planes puros de dividir, fusionar y ajustar; verificación por relectura.
- `scripts/runtime/inventory-commands.js` (nuevo, patrón de `equipment-commands.js`): comandos autoritativos con TC en el scope del Actor (`transactionRuntime`).

### Comandos (Primary; jugador con OWNER o GM salvo indicación)
| Comando | Payload | Efectos y orden | Errores |
| --- | --- | --- | --- |
| `inventory.stack-split` | `{ actorUuid, itemId, quantity }` (1 ≤ q < N) | reserva q en la fuente → create (id determinista, `cantidad: q`, marca `stackSplit`) → update fuente `N−q` absoluto + marca `stackDebits` → commit | `STACK_NOT_STACKABLE`, `STACK_QUANTITY_INVALID`, `TRADE_QUANTITY_RESERVED`, `STACK_STATE_CHANGED` |
| `inventory.stack-merge` | `{ actorUuid, sourceItemId, targetItemId }` | claves iguales; reserva fuente (todo) y destino (antes) → update destino `antes+qs` + marca `stackCredits` → delete fuente vía `withReservationOwnerDeleteAuthorization` → commit. Si superaría D-STK-3: `STACK_LIMIT_EXCEEDED` sin efectos | `STACK_INCOMPATIBLE`, ídem |
| `inventory.stack-adjust` | `{ actorUuid, itemId, quantity, reason }` (GM; q ≥ 0; `reason` no vacío) | reserva de comprobación (q ≥ reservado por otros) → update absoluto o delete si q=0 → auditoría GM | `INVENTORY_GM_REQUIRED`, `STACK_BELOW_RESERVED` |

- Consumo: se conserva `consumable-service.js` (resta 1, elimina en 0) con dos ajustes: ruta autoritativa sólo en el Primary (ST-H2) y decremento con marca `stackDebits` (D-STK-4) para que el replay tras recarga no consuma dos veces (hoy existe un receipt durable por `transactionId` pero el débito no deja marca en el Item, el cliente genera un `transactionId` nuevo en cada intento y el GM no Primary escribe sin frontera; ver «Re-evaluación ST-H2»). Además, el cliente reutiliza el mismo `transactionId` al reintentar tras timeout.
- Auto-merge al recoger: PICKUP-01 llama `resolveStackCredit` por inyección (`dependencies.resolveInventoryCredit`); el contrato de crédito merge está en `wave3-pickup-01.md` («Modo merge»). La integración es un cambio de una línea en las dependencias por defecto de `ground-pickup-service.js` (A3), hecha por MASTER en la composición.

### Transferencia parcial (Trade, A4)
- Se reutiliza el plan y el coordinador de Trade (`TradeTransferCoordinator`); no se crea un motor de transferencia nuevo. Cambios:
  1. `transferableItemData` (`trade-transfer-service.js:71–88`) pasa a derivarse de `reconstructItemTransferData` (`item-transfer-data.js:26–65`) con cantidad parcial: preserva `flags` (sin las marcas transitorias) y `system.slot` (ST-H1).
  2. Crédito: `resolveStackCredit` en el Actor destino. `merge` → update absoluto + marca `stackCredits.<executionId>:<entryKey>`; `create` → flujo actual. Checkpoint `credit:<entryKey>` registra modo, `targetItemId`, `quantityBefore`.
  3. `transferredItem`/`verifyPlanState`/`rollbackMutations` reconocen el merge: rollback de un merge = update absoluto a `quantityBefore` sólo si la marca está presente y `cantidad === quantityBefore + q`; si no, `TRADE_STATE_AMBIGUOUS` (nunca resta a ciegas).
  4. La reserva Trade del destino (merge) usa el ledger compartido con `domain: "trade"` (mismo dominio, nuevo `operationId` por entrada).
- Selector de cantidad: la UI de oferta de Trade ya admite cantidad (validación `trade-transfer-service.js:186–212`); S1 sólo verifica que el selector exista para entradas apilables y que entradas no apilables queden fijas en 1.

### UI (A2)
- Hoja/inventario: acción «Dividir» con selector de cantidad (1…N−1); arrastrar una entrada sobre otra compatible → `inventory.stack-merge`; GM: «Ajustar cantidad» con motivo. Sin lógica de dominio en la hoja: la hoja arma intenciones.
- Las entradas no apilables no muestran «Dividir».

### Auditoría
`inventory.stack-adjust` y toda ruta GM publican `ChatMessage` susurrado a GMs con `flags.mtrol.inventoryAudit = { kind: "inventory.stack-adjust", actorUuid, itemId, before, after, reason, userId, transactionId, at }` (mismo formato que PICKUP-01), idempotente por `transactionId`.

## Contrato S2 (fase separada; G3B.2)
- **Drop parcial:** payload de `ground.drop` agrega `quantity` (entero 1…N). Q=N: camino G3B.1 sin cambios (delete). Q<N: el débito es update absoluto `N−Q` + marca `groundDebits.<tx>` (en lugar de delete; `withReservationOwnerDeleteAuthorization` no aplica). Ground con `quantity: Q` y snapshot completo (el esquema acota `quantity ≤ snapshot.cantidad`). Inspección de la fuente: `EXACT` (N, sin marca), `DEBITED` (N−Q con marca), otro → ambiguo/RR. La matriz F0–F15 se re-deriva con `P = N` / `P = N−Q`.
- **Pickup parcial:** payload de `ground.pickup` agrega `quantity` (1…G). Un pickup en vuelo por Ground (`PICKUP_PENDING` serializa); una segunda solicitud recibe `GROUND_PICKUP_BUSY` (reintentable, sin efectos). q=G: camino PICKUP-01. q<G: crédito q (create con `reconstructItemTransferData(snapshot, { quantity: q })` o merge) → `completePartialPickup` (`PICKUP_PENDING→ACTIVE`, `quantity: G−q`, evidencia `{ transactionId, quantityBefore: G, quantityAfter: G−q }`) → commit. Recovery del paso de Ground: `quantity === G−q` con evidencia de la tx = aplicado; `quantity === G` = reenviar; otro = RR.
- **Oráculo de conservación generalizado:** drop: `P + V + D = N` con `P` = cantidad física restante de la fuente, `V` = cantidad del Ground ACTIVE+visible, `D` = reclamo en vuelo (Q tras débito probado y antes de activar). Pickup: `Wg + E + D = G0` con `Wg` = `quantity` del Ground ACTIVE recogible, `E` = unidades acreditadas con marca de la tx, `D` = q mientras `PICKUP_PENDING` sin crédito probado. Global: ST-INV-1 por clave sobre un mundo de prueba con N Actors y M Ground, verificado después de cada paso inyectado.
- **Selector de cantidad** en el drop (diálogo al soltar una pila) y en el pickup (tarjeta del Ground).
- Archivos S2 (A3): `ground-commands.js`, `ground-pickup-service.js`, `ground-lifecycle-service.js` (`completePartialPickup`), `ground-drop-adapter.js`, `ground-pickup-adapter.js`, tests `ground-partial-*`.

## Dependencias
- S1: LEDGER-AUTH-01 integrado (reservas de dividir/fusionar/Trade escriben `tradeRuntime`); **ST-FIX-01 integrado** (`wave3-st-fix-01.md`: ST-H1 y ST-H2, ratificados P1 por Dirección el 2026-12-19, extraídos de S1 a una corrección acotada); S1 agrega `consumableDebit` a las marcas transitorias de D-STK-1 y decide si adopta `stackDebits.<tx>` para consumibles (Q-1 de ST-FIX-01).
- S1 ↔ PICKUP-01: sin archivos compartidos; la conexión es la inyección `resolveInventoryCredit` (composición MASTER).
- S2: PICKUP-01 integrado + S1 integrado + re-certificación runtime de drop (G3B.2) y pickup.
- MIG-150: normalización de `cantidad` legacy (decimal/cadena) y decisión sobre marcas residuales; impacto de esquema: ninguno en S1 (sólo flags nuevos); S2 no cambia `GROUND_SCHEMA_VERSION` (el campo `quantity` ya existe).

## Ownership (lista cerrada)
| Archivo | Fase | Agente |
| --- | --- | --- |
| `scripts/items/stack-compatibility.js` (nuevo) | S1 | A2 |
| `scripts/items/inventory-engine.js` | S1 | A2 |
| `scripts/runtime/inventory-commands.js` (nuevo) | S1 | A2 |
| `scripts/items/consumable-service.js` | S1 | A2 |
| `scripts/sheets/actors/personaje-inventory-controller.js`, `templates/actors/*inventory*`, `styles/sheets/*inventory*` | S1 | A2 |
| `scripts/trade/trade-transfer-service.js` | S1 | A4 |
| `scripts/core/init.js`, `scripts/core/sockets.js` (registro y ruta de `inventory.*`) | S1 | A6 delegado a A2 (registrar) |
| `tests/inventory-stack-*.test.mjs` | S1 | A2 |
| `tests/trade-stack-*.test.mjs` | S1 | A4 |
| archivos Ground listados en «Contrato S2» + `tests/ground-partial-*.test.mjs` | S2 | A3 |
| `tests/phase6-socket-command-adoption.test.mjs`, guardrails | S1/S2 | MASTER (pedido por handoff) |

A2 y A4 trabajan en paralelo en S1 sin archivos comunes; `stack-compatibility.js` (A2) se commitea primero como contrato y A4 lo importa.

## Riesgos y escenarios adversariales
1. Clave demasiado estricta (no agrupa objetos «iguales» con flags de módulos distintos) — preferible a agrupar de más; reportar casos en runtime.
2. Clave demasiado laxa: un campo de propiedad fuera de `system`/`flags`/`effects` que no entre en la clave. Mitigación: lista de **exclusión**, no de inclusión; test de mutación que cambia cada campo de un fixture y espera clave distinta.
3. Consumo concurrente con merge/split en la misma pila: el ledger (D-STK-5) hace fallar al segundo; sin LEDGER-AUTH-01, un Primary caducado podría persistir la reserva (P1 heredado).
4. GM no Primary consumiendo localmente (ST-H2) concurrente con un merge del Primary: actualización perdida. Se corrige en S1.
5. Trade con merge y rollback tras cambio externo de la pila destino: `TRADE_STATE_AMBIGUOUS`, nunca resta a ciegas.
6. Recarga entre create y debit de un split: staging con N+q físico; la reserva q evita uso; recovery forward.
7. Relevo de Primary en cada frontera; ACK perdido; mismo `operationId` con payload distinto (fingerprint).
8. Cantidades legacy (2.5, "3"): no apilables, no se tocan.
9. Item Piles: ningún flag `item-piles` se escribe; sus flags cuentan en la clave sin interpretarse.

## Criterios de aceptación
1. Test de mutación de la clave: cambiar cualquier campo de `system` (salvo los excluidos), `effects`, `flags` (salvo marcas), `name`, `img`, tipo u origen cambia la clave; cambiar `cantidad`/`equipado`/`equipadaCombate`/marcas no la cambia.
2. Armas/armaduras/escudos/equipables: `isStackable` falso; split/merge rechazados sin efectos.
3. Split, merge, adjust, consumo y Trade parcial: ST-INV-1 verificado tras cada paso con inyección de fallo en cada escritura (rechazada vs aplicada con ACK perdido) y recarga.
4. Consumo de la última unidad elimina la entrada; replay tras recarga no consume otra unidad. Un GM no Primary que usa un consumible enruta al Primary (cero escrituras locales); con dos usos concurrentes (Primary + GM no Primary) la cantidad final es `N−2` y ambos efectos se aplican; un reintento del cliente tras timeout reutiliza el `transactionId` y no consume dos veces; el cambio de scope combate↔actor no re-ejecuta (ST-H2).
5. Ajuste GM: rechazado para jugador; motivo obligatorio; auditoría única por `transactionId`.
6. Trade: destino con pila compatible recibe merge; sin pila, create; flags y `slot` preservados y `effects[].origin` remapeado (ST-H1); un arma equipable con `slot` declarado recibida por Trade se puede equipar sin intervención del GM; suites `trade-*` sin regresión.
7. S2: matriz F0–F15 y P0–P16 re-derivadas para Q<N, en verde; G3B.1 (Q=N) idéntico.
8. Suite completa sin regresiones; guardrails con conteo exacto.

## Tests (RED primero)
- S1: `tests/inventory-stack-key.test.mjs` (clave + mutación), `tests/inventory-stack-commands.test.mjs` (split/merge/adjust/idempotencia/relevo/ACK perdido), `tests/inventory-stack-consume.test.mjs` (marca de débito, replay, Primary-only), `tests/trade-stack-transfer.test.mjs` (merge/create, rollback, preservación de datos), oráculo global `tests/inventory-stack-conservation.test.mjs`.
- S2: `tests/ground-partial-drop.test.mjs`, `tests/ground-partial-pickup.test.mjs`, `tests/ground-partial-conservation.test.mjs` (oráculo con N Actors × M Ground y fallos en cada checkpoint).
- L2: `trade-*`, `equipment-*`, `inventory-*`, `item-*`, `ground-*`, `authority-*`.
- Runtime: S1 — dividir, fusionar, consumir hasta 0, ajustar como GM, Trade parcial con merge entre dos jugadores, recarga del Primary durante un Trade parcial. S2 — drop y pickup parciales con dos jugadores concurrentes y corte de proceso.

## Estimación
S1: 3,5 dA (A2 2 dA + A4 1,5 dA) + 2 rondas + runtime. S2: 3,5 dA + 2–3 rondas + runtime. Confianza B.

## Preguntas abiertas a Dirección
Ninguna. La ubicación de S2 quedó **RESUELTA por la decisión de alcance (opción A)**: S1 en 1.5.0, S2 en 1.5.1. Pedido a Dirección (no es una ronda de definición): ratificar la recomendación de severidad P1 de ST-H1 y ST-H2 (ambas ya bloquean S1; no se agregan bloqueos nuevos a otros frentes).

## Re-evaluación ST-H1 / ST-H2 (R2, evidencia)
Lectura de código en `develop@ee7ed4d` (sin cambios en `scripts/`) y reproducción de la lógica con un script descartable fuera del repositorio (copia literal de `transferableItemData` y simulación de dos escritores con copias locales). No se ejecutó Foundry.

### ST-H1 — pérdida de datos en Trade: **demostrada** → P1 recomendado
- Camino: `prepareTradeTransferPlan` → `incomingData: transferableItemData(item, quantity)` (`trade-transfer-service.js:222`) → `#commit` agrega sólo `flags.mtrol.tradeTransfer` y crea el Item (`:418–433`, `createEmbeddedDocuments` en `:429`).
- Datos perdidos en **cada** Trade: `flags` completas (`:82`), `_stats` incluido `compendiumSource` (`:81`), `system.slot` (`:87`). `effects` se copian sin remapear `origin` (no usa `reconstructItemTransferData`, `item-transfer-data.js:50–58`).
- Consecuencia funcional verificada: `validateEquipTarget` (`equipment-engine.js:340–349`) rechaza un Item equipable sin `slot` (`SLOT_INVALID`, «noSlot»); el campo sólo lo edita un GM (`objeto-sheet.html:103`). Reproducción: espada `equipable: true, slot: "manoDer"` → tras `transferableItemData`: `canEquip = SLOT_INVALID`, `flags = undefined`, `effects[0].origin = <uuid del Item origen>`.
- No es intencional respecto del modelo: `verifyCommittedPlan` (`:301–302`) confunde el slot **declarado** del Item con la **referencia** de equipamiento del Actor (`system.equipamiento`, `item-invariants.js:391–436`), que es la que debe estar vacía.
- Los tests vigentes no lo cubren: los fixtures de Trade usan `slot: ""` en los objetos transferidos (p. ej. `tests/trade-e2e-phase8.test.mjs:25`, `tests/trade-lifecycle-phase6.test.mjs:20`).
- Severidad: pérdida de datos funcionales determinista en una ruta liberada → **P1**. Corrección dentro de S1 (A4), ya planificada; bloquea S1 y, por lo tanto, el cierre de 1.5.0 con S1.

### ST-H2 — consumibles fuera del Primary: **actualización perdida demostrada** → P1 recomendado; «idempotencia sólo en memoria» **matizada**
- Secuencia con pérdida (dos GM, A Primary, B no Primary, mismo Actor y consumible, `cantidad = 5`, PV 10/30, restaura 5): t0 el jugador usa → socket a A; t0+δ B pulsa «Usar» → `useConsumable` ejecuta local (`consumable-service.js:297–303`); A y B leen su copia (`N = 5`, PV 10) antes de que la escritura del otro se replique; ambos `update` absoluto PV 15 (`actor-resource-service.js:245`) y `cantidad 4` (`consumable-service.js:160–162`). Resultado: 2 usos, `cantidad 4` (esperado 3), PV 15 (esperado 20). Reproducido con la simulación. `assertNoBlockingTransaction` (`transaction-coordinator.js:60–76`) y `assertTradeQuantityAvailable` leen estado local replicado y no cierran la ventana.
- Frontera de autoridad: el TC del recurso no recibe scope (`assertAuthority` no-op), por lo que el GM no Primary escribe receipt y documentos fuera del contrato ADR 0001 (hecho ya señalado en R1, ahora con la ruta exacta).
- Idempotencia: **sí existe un receipt durable** por `transactionId` (`runActorResourceTransaction`, `actor-resource-service.js:93–147`, store de Combat o de Actor), así que un replay del **mismo** `transactionId` en el Primary devuelve el resultado o queda `RECOVERY_REQUIRED` (interrupción entre la escritura de PV y el débito → evidencia `resource-write-intent` sin `resource-applied`, detectable, no silenciosa). La caché `completedUses` es sólo atajo. Duplicaciones restantes: (a) reintento del usuario tras timeout de 30 s o ACK perdido genera un `transactionId` nuevo (`consumable-service.js:293`; `requestPrimaryGM` no reintenta, `socket-requests.js:24–77`); (b) si entre intento y replay empieza o termina un combate, el receipt se busca en otro store (`actor-resource-service.js:94`) y la operación se re-ejecuta.
- Severidad: violación de conservación demostrable en una configuración soportada (varios GM) → **P1**. Corrección dentro de S1 (A2): Primary-only + `authority` + `stackDebits` + `transactionId` estable en el cliente. Bloquea S1 y el modo merge de PICKUP-01.

## Hallazgos
| ID | Sev. | Tipo | Evidencia | Impacto | Módulos | Corrección | Esfuerzo | ¿Bloquea? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ST-H1 | **P1** (recomendado; R1: P2) | M | `trade-transfer-service.js:71–88`: `transferableItemData` borra `data.flags` (`:82`) y `data._stats` (`:81`) y fija `system.slot = ""` (`:87`); `verifyCommittedPlan` exige `slot` vacío (`:301–302`); no remapea `effects[].origin`. `equipment-engine.js:345–346`: sin `slot` → `SLOT_INVALID` («noSlot»); `templates/items/objeto-sheet.html:103`: `system.slot` sólo editable por GM | **Demostrado, determinista:** todo Trade de un arma/armadura equipable entrega un Item que el destinatario **no puede equipar** sin intervención del GM; se pierden todas las flags (módulos y MtRol) y `effects[].origin` queda apuntando al Item origen (borrado en transferencia total). Con STACKS, las unidades recibidas dejan de ser compatibles con su pila de origen | trade, items/equipamiento | Derivar de `reconstructItemTransferData` (preserva flags salvo marcas transitorias y `slot`, remapea `origin` con `destinationItemUuid` determinista, inactiva `equipado`/`equipadaCombate`); `verifyCommittedPlan`/`verifyPlanState` exigen «no equipado» en lugar de `slot` vacío | 0,5 dA (A4, dentro de S1) | **Sí, a STACKS-01 S1** (y por ende al cierre de 1.5.0 con S1). No bloquea PICKUP-01, ATTR ni W3-INFRA |
| ST-H2 | **P1** (recomendado; R1: P2) | M | `consumable-service.js:178–180` sólo exige `game.user.isGM`; `useConsumable` ejecuta la ruta autoritativa en cualquier GM (`:297–303`); `runActorResourceTransaction` llama `transactionCoordinator.execute` **sin** `authority` ni `authorityContext` (`actor-resource-service.js:100–107` → `transaction-coordinator.js:131–137`: `assertAuthority = () => true`); escrituras absolutas desde la copia local (`actor-resource-service.js:225, 245`; `consumable-service.js:146, 160–162`); locks sólo en memoria por cliente (`:30–32`, `:256–281`) | **Demostrado (actualización perdida) con ≥ 2 GM conectados:** el Primary procesa el uso de un jugador y un GM no Primary usa el mismo consumible del mismo Actor dentro de la ventana de replicación → ambos leen `cantidad = N` y PV `= h` y escriben `N−1` / `h+a` absolutos: **dos usos, una unidad debitada y una restauración perdida** (conservación violada). Con S1, el mismo patrón pisa un merge/split del Primary sobre la pila (ST-INV-1). Replay del mismo `transactionId`: **no** duplica (receipt durable `resource.consumable`); sí duplica un reintento del usuario tras timeout/ACK perdido (nuevo `transactionId`, `:293`) y un replay con cambio de scope combate↔actor (`actor-resource-service.js:94`) | items (consumibles), actors (recursos), STACKS | Ruta autoritativa sólo en el Primary (despacho local si el GM es Primary, socket si no), `authority` en el TC, marca `stackDebits.<tx>` en el decremento, `transactionId` estable reutilizado por el cliente en el reintento | 0,5 dA (A2, dentro de S1) + 0,2 dA (tx estable) | **Sí, a STACKS-01 S1** (y al modo merge de PICKUP-01, que se activa con S1). No bloquea W3-INFRA, ATTR ni el pickup `create` |
| ST-H3 | P3 | M | `item-invariants.js:53–96`, `:181–199`: `cantidad` decimal o cadena numérica se acepta como válida | Pilas con cantidades fraccionarias o en texto; ambigüedad en división/merge | items, MIG-150 | S1 las declara no apilables; MIG-150 normaliza con informe | 0,2 dA | No |
| ST-H4 | P3 | P | No hay campo de mejoras en el modelo (`template.json`, `objeto-sheet.html`); `durability-engine.js` vacío | El criterio «mejoras» de la definición aprobada no tiene dato propio hoy | items | La clave cubre cualquier campo futuro de `system`/`flags` por exclusión; registrar para el diseño de mejoras | 0 dA | No |

## Delta R3 · QA Codex Wave 3

Origen: QA preventiva Codex Wave 3 (19/12/2026, `STACKS_01_S1_PREVENTIVE_QA = CHANGES_REQUIRED`) sobre PR #16 `d5d290f` y autorización de Dirección: GO a clasificación pura y pruebas S1 condicionada a resolver la procedencia; NO-GO a mutaciones hasta STK-01/02, ST-FIX y LEDGER-AUTH-01. Este delta **no reescribe** el brief; lo no citado sigue vigente.

### STK-01 · P1 · capacidad parcial no serializa escrituras absolutas

**Evidencia Codex.** Con N=5, `reserve` (`shared-reservation-ledger.js:141–156`) aceptó split de 2 y Trade de 3 sobre la misma fuente (correcto para capacidad), pero dos escritores pueden preparar `N−2` y `N−3` desde el mismo N: dos escrituras absolutas 3 y 2 no representan un débito de 5. Al crear q=2 antes del débito la suma física es 7 y la reserva en la fuente no impide usar la pila nueva.

**Cambio requerido (normativo).**
1. *Reemplaza D-STK-5.* Toda mutación **absoluta** de `system.cantidad` (split, merge, adjust, consumo, Trade parcial, crédito merge de PICKUP) toma, además de la reserva de capacidad, una **reserva integral de escritura** por Item (`writeLock: true` en la entrada del ledger, `domain` del dueño, `operationId`) que excluye cualquier otra reserva de escritura o capacidad sobre ese Item hasta `COMMITTED`/`RELEASED`/`ROLLED_BACK`. Exclusión común local al Primary (sin CAS de servidor).
2. *Agrega.* **Orden determinista** fuente/destino: las reservas de escritura se toman en orden lexicográfico de `itemUuid` (evita interbloqueo entre merge A→B y B→A) y se liberan en orden inverso.
3. *Agrega.* **Relectura en frontera:** el valor absoluto a escribir se calcula dentro de la frontera desde la relectura del documento, y se exige `cantidad === quantityBefore` registrado en el checkpoint; si no → `STACK_STATE_CHANGED` (antes del efecto) o `RECOVERY_REQUIRED` (después).
4. *Agrega.* **Staging no utilizable:** el Item creado por split o crédito queda bajo reserva integral de escritura desde su `_id` determinista (reservada **antes** del create) hasta `COMMITTED`; consumo, Trade, drop y split lo rechazan por capacidad.
5. *Agrega.* **Oráculo y reconciliación:** ST-INV-1 descuenta la copia de staging duplicada (unidades con marca `stackSplit`/`stackCredits` de una operación no `COMMITTED` cuya fuente aún no tiene `stackDebits` de esa operación) para no contar dos veces; la reconciliación es por `operationId` (marcas + reservas + receipt), nunca por cantidades sueltas.

**Invariantes nuevos.** ST-INV-9: como máximo una reserva de escritura vigente por Item. ST-INV-10: ninguna escritura absoluta se calcula fuera de la frontera.

**Tests nuevos (`tests/inventory-stack-commands.test.mjs`, `tests/inventory-stack-conservation.test.mjs`).** Split simultáneo con Trade y con consumo (uno gana, el otro sin efectos); dos créditos merge sobre el mismo destino; caída entre create y débito (staging protegido, oráculo sin doble conteo, forward por `operationId`); rollback; ajuste GM concurrente; merge cruzado A→B / B→A (sin interbloqueo).

**Dependencias.** Integración de mutaciones bloqueada por ST-FIX (ST-H1 y ST-H2) y LEDGER-AUTH-01 (la reserva integral escribe `tradeRuntime`).

### STK-02 · P2 · identidad de procedencia (regla vinculante)

**Evidencia Codex.** Dos objetos iguales con distinto `_stats.duplicateSource` producen la misma clave; también dos `sourceId` distintos cuando `compendiumSource` está presente (D-STK-1 usa `??`). Al fusionar desaparece la procedencia exclusiva de la fuente.

**Cambio requerido (normativo).** *Reemplaza D-STK-1 y D-STK-2 (cantidad).* `stackKey(item)` = fingerprint estable de:
1. `type` (`objeto`/`item` → `objeto`) y categoría apilable (`system.tipoObjeto`);
2. `_stats.compendiumSource` **y** `flags.core.sourceId` (legacy), **ambos** cuando estén presentes (nunca `??`), cada uno como campo propio (`null` si falta);
3. `_stats.duplicateSource` (`null` si falta);
4. `system` funcional normalizado, excluyendo **sólo**: `cantidad`, `equipado`, `equipadaCombate`, `slot`, `sort` (de documento), cooldown de runtime y `flags.mtrol.consumableDebit` (lista cerrada; un campo nuevo entra por defecto);
5. `effects` normalizados: sin `_id`, sin `_stats`, `origin` autorreferente → `"self"`, ordenados por fingerprint;
6. flags de terceros **opacas**, comparadas por igualdad profunda (sin interpretarlas), excluidas sólo las marcas transitorias del sistema ya listadas en D-STK-1;
7. `name` e `img` se mantienen (necesarios, no suficientes).
- Armas, armaduras y escudos **nunca** se apilan (además de los equipables de D-STK-2).
- Cantidad apilable: **sólo entero positivo** (`Number.isSafeInteger(q) && q ≥ 1 && q ≤ MTROL_STACK_QUANTITY_MAX`); decimales, cadenas, 0, negativos y exceso → no apilable (`STACK_QUANTITY_INVALID`), sin coerción.
- La implementación pura de la clave la hace el agente F con esta regla.

**Tests nuevos (`tests/inventory-stack-key.test.mjs`).** Mutación de cada origen (`compendiumSource`, `sourceId`, ambos, `duplicateSource`) y de cada marca excluida (no cambia la clave); efectos con distinto orden (igual) y distinto contenido (distinta); flags de terceros con igual contenido y distinto orden de claves (igual) y distinto valor (distinta); no apilables; cantidades `1`, `2.5`, `"3"`, `0`, `-1`, `MAX`, `MAX+1`.

**Sin cambios.** D-STK-3, D-STK-4, ST-INV-1..8, contrato S2 (diferido a 1.5.1), UI y auditoría. **Estado del delta:** `DESIGN_READY_FOR_PREVENTIVE_QA` (revisión sólo del delta).

## Delta R4 · QA incremental Codex

Origen: QA incremental independiente Codex Wave 3 (19/12/2026, `STACKS_S1_DELTA_QA = CHANGES_REQUIRED`) sobre PR #16 `f7b8443`. Sólo enmienda STK-01 del Delta R3. Orden lexicográfico (punto 2), relectura en frontera (punto 3), exclusión integral (punto 1) y **STK-02** quedan aceptados por Codex para el trabajo puro y sin cambios.

### STK-D01 · P1 · reconciliación cuando la fuente ya se eliminó

**Hallazgo Codex.** Merge de 2 sobre 3 (comando `inventory.stack-merge`, línea 59): tras acreditar 5 en el destino y borrar la fuente, antes de `COMMITTED`, no existe documento fuente que lleve `stackDebits`; la reconciliación del Delta R3 punto 5 (línea 181) descuenta 2 «por falta de marca» y produce 3 en vez de 5. Falta además la reserva de un id aún no creado (split, punto 4, línea 180), igual que PK-D01.

**Cambio normativo.**
1. *Enmienda el punto 5 (línea 181) — tres estados de la fuente, nunca inferidos de la ausencia de marca.* Para cada `operationId` no `COMMITTED`:
   - **Fuente presente sin `stackDebits` de la operación** → débito no aplicado (el oráculo cuenta la fuente; el crédito con `stackCredits` de la operación se reconcilia forward o se revierte según la matriz).
   - **Fuente ausente con borrado probado por evidencia durable de la operación**: checkpoint `source-delete-dispatching` (antes del efecto) **y** una de: ACK del delete registrado en `source-deleted`, o protección continua probada en la ventana (mismos criterios (a)–(c) de `wave3-pickup-01.md` Delta R4 punto 4, aplicados a la reserva `writeLock` de la fuente) → débito aplicado; forward a `COMMITTED` sin descontar.
   - **Fuente ausente sin esa prueba** → **ambigua → RR** (sin descontar, sin recrear, sin acreditar).
2. *Enmienda el punto 4 (línea 180) — pre-reserva del destino de split.* El Item nuevo de `inventory.stack-split` (id determinista) se protege con la **reserva de creación** definida en `wave3-pickup-01.md` Delta R4 (misma primitiva, `domain: "inventory-stack"`, `operationId` del comando), tomada antes del create y adoptada como `writeLock` del Item en la misma mutación al confirmar. El `reserve` actual no basta (rechaza `realQuantity = 0`).
3. *Enmienda el punto 1 (línea 177) — adopción del `writeLock` por los escritores reales.* Lista cerrada de escritores que **deben** comprobar el `writeLock` antes de escribir `system.cantidad` o borrar: Trade (prepare y commit), consumo (`consumeOneUnit`, cuando S1 mutante entre; hasta entonces el consumo sólo lee la capacidad, ST-H2), Ground drop, pickup merge, comandos `inventory.stack-*`, borrado por comando. La edición directa de cantidad desde la hoja y escritores externos no están cubiertos: riesgo residual declarado; por eso la reconciliación exige evidencia positiva (punto 1) y nunca infiere de una ausencia.

**Invariantes.**
- ST-INV-11: la ausencia de un documento nunca equivale a «débito no aplicado» ni a «débito aplicado»; sólo la evidencia durable de la operación decide.
- ST-INV-12: todo Item de staging aún inexistente está cubierto por una reserva de creación; nunca por una reserva de capacidad con `realQuantity = 0`.

**Tests (`tests/inventory-stack-conservation.test.mjs`, RED/GREEN).**
| Caso | GREEN |
| --- | --- |
| SD-1 merge 2→3, corte **antes** del delete de la fuente | fuente presente sin `stackDebits` → reconciliación sin doble crédito; total 5 |
| SD-2 merge 2→3, corte **después** del delete, con `source-deleted` | forward a `COMMITTED`; total 5 (RED hoy: 3) |
| SD-3 delete con ACK perdido, sin protección continua probada | RR; cero escrituras |
| SD-4 delete con ACK perdido y protección continua probada | forward; total 5 |
| SD-5 merge cruzado A→B / B→A concurrente | sin interbloqueo; uno gana; totales conservados |
| SD-6 split: reserva de creación del destino antes del create; Trade/consumo sobre el id reservado | `ITEM_CREATION_PENDING`; sin efectos |

**Sin cambios.** STK-01 puntos 1–3 en lo no enmendado; STK-02 completo; D-STK-3/4; ST-INV-1…10; S2 diferido. Integración de mutaciones sigue bloqueada por ST-FIX y LEDGER-AUTH-01 (y ahora por la primitiva de reserva de creación). **Estado:** `DESIGN_READY_FOR_PREVENTIVE_QA` (sólo este delta).
