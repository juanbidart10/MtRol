# Handoff — wave1/dnd01-internal

Agente: A2 · Rama: `wave1/dnd01-internal` · PR: (abre MASTER) · Base: `develop@7c88237` · Fix: `d1bb877`

## Resultado
Veredicto: PASS. El D&D interno estaba casi completo; se cerraron 3 bugs (concurrencia, Item reservado, drop externo ilegible) y 5 huecos de cobertura.

## Auditoría (T = `tests/personaje-dnd-internal.test.mjs`, H = `tests/personaje-item-dnd-hotfix.test.mjs`)
| Camino | Antes | Evidencia |
| --- | --- | --- |
| Inventario→slot | OK | H "diez ciclos", "Owner equipa" |
| Slot→inventario | OK | H "diez ciclos" |
| Reemplazo mismo slot (swap) | OK | H "reemplazo mismo-slot" |
| Slot→slot (ref. legacy a slot declarado) | sin cobertura → OK | T "slot→slot" |
| Slot→slot incompatible / slot incompatible | OK parcial → cubierto | H "drop incompatible", T "slot→slot incompatible" |
| Realce = validación del drop | sin cobertura → OK | T "realce" (`_applyInternalDragFeedback` l.716) |
| dragstart (payload, slotOrigin, permisos, botones) | sin cobertura → OK | T "dragstart" |
| Reordenar inventario | no existe (no-op sin escrituras) | T "inventario→inventario" |
| Datos malformados (no JSON, null, tipo≠Item) | sin cobertura → OK | T "datos malformados" |
| Drop externo ilegible (GM) | **bug**: rechazo no controlado | T "drop externo ilegible" |
| Item de otro Actor / token sintético con id coincidente | OK parcial → cubierto | H "payload interno", T "otro Actor" |
| Doble drop concurrente | **bug**: A y B con `equipado=true`, solo B referenciado | T "doble drop" |
| Item reservado (comercio / Ground pendiente) | **bug**: el slot quedaba referenciando un Item reservado (el hook solo bloqueaba el flag) | T "reservado" |
| Item no objeto (competencia) | sin cobertura → OK | T "competencia" |
| Jugador sin permiso / observador | OK → ampliado | H "observador", T "sin permiso" |
| Drop externo GM / Owner | OK | H "drop externo legítimo" |
| Durante combate | OK por diseño: no existe bloqueo de equipo en combate (regla, no D&D) | código `scripts/combat/` |
Total: 8 OK, 3 bugs, 5 sin cobertura (todos cubiertos ahora), 1 inexistente (reordenar).

## Cambios
- `scripts/sheets/actors/personaje-sheet.js`: fencing local por hoja en `_handleInternalItemDrop` (lógica movida a `_applyInternalItemDrop` sin cambios); `_handleExternalItemDrop` captura error de import → aviso + `false`.
- `scripts/items/equipment-engine.js`: `equiparObjeto` rechaza si `getTradeReservedQuantity > 0` (import de solo lectura de `trade-reservation-boundary.js`, mismo patrón que `consumable-service`).
- `tests/personaje-dnd-internal.test.mjs`: 12 tests nuevos.

## Tests
- Rojos antes: "drop externo ilegible", "doble drop concurrente", "Item reservado".
- Suite: `npm test` → 1650 tests, 1649 pass, 0 fail, 1 skip (delta +12 tests, +12 pass vs 1638/1637/0/1).

## Contratos y riesgos
- Mutaciones solo vía `equiparObjeto`/`desequiparObjeto`; sin `updateEmbeddedDocuments` desde la hoja.
- Fencing es por instancia de hoja: dos hojas abiertas del mismo Actor (p. ej. GM + token) aún pueden competir. Un lock por Actor en el engine choca con `phase6-architecture-guardrails` (Map/Set module-level debe clasificarse). **Pedido A6/MASTER**: autorizar clasificar `scripts/items/equipment-engine.js:equipmentTransitionsInFlight` como `cache` para mover el lock al engine.
- La reserva se consulta en el cliente que equipa; el ledger compartido vive en el GM, así que en clientes de jugador puede verse 0. **Pedido A4/A6**: exponer reservas al cliente o validar el equipo en el GM.
- Drop desde otro Actor sin marcador (hoja core, Item Piles) como GM = copia (`importDroppedItem`), no movimiento. Fuera de alcance (transferencias = A4).
- Un stack (cantidad > 1) se equipa entero; sin split (regla vigente).

## Runtime Foundry requerido
- [ ] GM: arrastrar casco del inventario al slot Cabeza → equipado; volver al inventario → desequipado; cantidad e id iguales (inspector).
- [ ] GM: con casco A equipado, soltar casco B en Cabeza → B equipado, A vuelve al inventario sin duplicarse.
- [ ] GM: soltar arma en Cabeza → aviso "no es compatible", nada cambia; realce verde solo en el slot declarado.
- [ ] GM: soltar dos cascos muy rápido en Cabeza → solo uno equipado; el otro aparece en inventario y puede equiparse después.
- [ ] GM: ofrecer un objeto en comercio activo y soltarlo en su slot → aviso "reservado", slot vacío.
- [ ] GM: arrastrar una entrada rota del compendio → aviso, sin error en consola ni Item creado.
- [ ] Jugador Owner: repetir los tres primeros pasos; Jugador observador: no puede iniciar drag ni cambiar slots.
- [ ] Recargar (F5) como GM y como jugador: mismos Items, mismas cantidades, mismos slots; ningún duplicado ni pérdida.

## QA Codex
Veredicto:
Hallazgos:

## R2 (QA-01 PARTIAL → correcciones D01/D02/D03)
Base: `8dd2482` + merge `origin/develop@bebe035` · Fix R2: `42493a2` · Veredicto agente: PASS (runtime Foundry pendiente).

### Causa raíz y corrección
- **D01** El fencing vivía en la instancia de hoja (`_mtrolInternalDropInFlight`): dos hojas del mismo Actor no compartían exclusión. → `equipment-engine.js:equipmentTransitionsInFlight` (Map por UUID canónico del Actor, compartido por equipar/desequipar, adquirido antes de leer estado, liberado en `finally`, reentrante solo por token = transactionId). Cache efímera local, **no es autoridad distribuida**. Guard de hoja eliminado.
- **D02** El Owner escribía slots/flags desde su cliente; dos clientes calculaban sobre estados previos distintos. → `equiparObjeto/desequiparObjeto` solo solicitan: Primary GM local ejecuta en proceso; resto vía `requestPrimaryGM` → `sockets.js` → `CommandRegistry`. En el GM: `assertActorOwnership`, `createWriteContext`, `TransactionCoordinator.execute({actor}, serializationKey "equipment")`, lectura del estado vigente dentro de la operación, `assertAuthority()` antes de cada escritura; con autoridad caducada no se escribe ni se revierte (queda `recovery-required` para el nuevo Primary). Sin Primary: rechazo limpio.
- **D03** La reserva se leía en el cliente (ledger vive en el GM → 0 en jugadores) y fuera de la sección protegida. → En el GM, dentro de la operación serializada: `settle` del ledger (espera su cola + rehidrata, solo lectura) y `getTradeReservedQuantity` antes de escribir; verificación posterior (flags de los Items tocados + reserva re-leída) y compensación al estado previo si el hook `preUpdateItem` de Trade canceló el flag o la reserva apareció durante la escritura. Desequipar un reservado sigue permitido. Reservas, cantidades e ids intactos.
- Recovery: checkpoint `equipment-planned` (slots previos/siguientes) antes de escribir; receipts interrumpidos se reconcilian de forma perezosa antes de la siguiente transición del Actor por el camino estándar `execute→reconcile` (slots canónicos → flags; nunca re-equipa; libera el slot si el Item quedó reservado).

### Archivos (fuera de ownership A2 marcados)
- `scripts/items/equipment-engine.js`, `scripts/sheets/actors/personaje-sheet.js` (A2).
- `scripts/runtime/equipment-commands.js` **nuevo, A6 delegado por MASTER**.
- `scripts/core/init.js` (+2: registro) y `scripts/core/sockets.js` (+6: ruta del socket action) **A6, delegado**; imprescindibles: sin ruta el GM descarta la acción como desconocida.
- `tests/phase6-architecture-guardrails.test.mjs` **A6/MASTER, autorizado**: solo la entrada `equipment-engine.js:equipmentTransitionsInFlight` en `cache`.
- Tests A2: nuevo `equipment-authority-r2.test.mjs`, fixture `equipment-authority-fixture.mjs` (no es test); fixture de autoridad añadida (sin tocar assertions) en `equipment-engine`, `equipment-invariants-phase2`, `equipment-permissions-phase3`, `inventory-structural-permissions-phase3`, `personaje-item-dnd-hotfix`, `personaje-dnd-internal`.
- No tocados: `scripts/trade/`, `scripts/runtime/{transaction-coordinator,shared-reservation-ledger,recovery-coordinator}.js`, `scripts/rolls/`, `item-transfer-data.js`.

### Contratos compartidos
- Socket action `mtrolEquipmentTransition` → command `equipment.transition` (`scope: "world"`, `idempotent: false`; el receipt lo persiste el dominio en el Actor).
- Payload cerrado: `{ actorUuid, itemId, operation: "equip"|"unequip", transactionId }` (otra clave → `EQUIPMENT_PAYLOAD_INVALID`).
- Resultado: `{ ok, transactionId, status, operation, actorUuid, itemId, slots, changed, recovered, reasonCode, humanReason? }`. Receipt de Actor (`flags.mtrol.transactionRuntime`) con `command: "equipment.transition"`, metadata `{actorUuid,itemId,operation}`, checkpoint `equipment-planned`.
- reasonCodes: `EQUIPMENT_TRANSITION_IN_FLIGHT`, `_PAYLOAD_INVALID`, `_NOT_PRIMARY_GM`, `_AUTHORITY_UNAVAILABLE`, `_AUTHORITY_TIMEOUT`, `_ACTOR_NOT_FOUND`, `_PERMISSION_DENIED`, `_ITEM_NOT_FOUND`, `_ITEM_NOT_EQUIPABLE`, `_SLOT_INVALID`, `_ITEM_RESERVED`, `_WRITE_REJECTED`, `_UPDATE_FAILED`, `_ROLLBACK_INCOMPLETE`, `RECOVERY_REQUIRED`.
- Garantía: fencing local (cola TC + exclusión + `validateWriteContext`) + recovery durable. Foundry no ofrece CAS ni fencing de servidor.

### Tests
- Rojo previo: `equipment-authority-r2` no carga sin el contrato (`EQUIPMENT_COMMAND` inexistente); la reproducción Codex (reserva solo en GM, dos hojas, GM/Owner) queda cubierta.
- Nuevos (17): dos hojas mismo Actor (GM y Owner), equipar+desequipar mismo cliente y Owner/Owner, GM/Owner, Owner/Owner serializados, permisos/payload en GM, reserva Trade y Ground solo en GM, reserva adquirida durante slots (hook) y tras flags (post-check), desequipar reservado, fallo con rollback, rollback incompleto + recovery, liberación del bloqueo (error, timeout sin reintento), Primary ausente / GM no primario, cambio de Primary a mitad, cadena larga.
- `npm test`: 1667 / 1666 pass / 0 fail / 1 skip (R1 1650 → +17; develop 1638 → +29).

### Riesgos residuales
- Trade valida "no equipado" fuera de la cola del ledger (`resolveOfferTradeItem` antes de `mutateReservationSet`): una oferta iniciada antes del equipamiento puede reservar tras él. Backstops: invalidación de oferta en `handleTradeItemMutation` y rechazo en ejecución. **Pedido A4**: comprobar equipado dentro de `realQuantity` (como Ground con fingerprint).
- `RecoveryCoordinator` no lista `equipment.`: la reconciliación es perezosa (próxima transición del Actor). **Pedido opcional A6**: añadir `equipment` al filtro de recovery al arrancar/cambiar autoridad.
- Timeout de socket = entrega ambigua: el cliente avisa y no reintenta; el GM pudo aplicar (idempotente por transactionId).
- Coste: ~5 escrituras de flag de receipt por transición (render extra de la hoja).
- Tarea futura independiente: **reordenamiento de inventario** (no existe hoy; no iniciado).

### Runtime Foundry requerido (R2)
- [ ] GM + jugador Owner: equipar/desequipar por drop; el jugador ve el cambio solo tras confirmar el GM.
- [ ] Mismo Actor abierto en dos hojas (Actor + token) en un cliente: dos drops rápidos → uno rechaza con "Espera…", estado consistente.
- [ ] GM y jugador (y dos jugadores Owner) sueltan cascos distintos en Cabeza a la vez → un único casco equipado, flags coherentes tras F5.
- [ ] Comercio abierto con el objeto ofrecido: el jugador intenta equiparlo → aviso "reservado", slot vacío, oferta intacta.
- [ ] Drop a Ground pendiente del objeto: intentar equiparlo → rechazo; reserva y cantidad intactas.
- [ ] Desconectar el Primary GM: el jugador equipa → aviso "Se requiere un GM", sin cambios. Con 2 GM, desconectar el Primary durante la operación → el nuevo Primary reconcilia en la siguiente acción.
- [ ] F5 como GM y jugador: mismos Items, cantidades, slots y flags; sin duplicados.

### QA Codex R2
Veredicto:
Hallazgos:

## R3 (OLA_1_R2_QA_PARTIAL → P1 carrera Trade/equipo + P1 recovery automático)
Base: `d234274` · Tests rojos: `108b7de` · Fix: `5f1d453` · Agente A4+A2+A6 (delegado MASTER) · Veredicto agente: PASS (runtime Foundry pendiente).

### Causa raíz y corrección
- **P1 carrera** `setOffer` validaba "no equipado" en `resolveOfferTradeItem` fuera de la cola del ledger; `realQuantity` solo devolvía cantidad. Entre validación y adquisición el equipamiento podía completar → slot ocupado + `equipado=true` + reserva activa. → `SharedReservationLedger.registerReservationGuard(name, fn)`: guards evaluados **dentro** de `#mutate` (cola serializada), sobre el estado vigente, tras la capacidad y antes de la última `validateWriteContext`, para `CREATE/REACQUIRE/REPLACE` (`reserve`, `mutateReservationSet`, `replaceReservationsBatch`). El guard de equipamiento (`assertItemReservableForEquipment`, registrado por `registerEquipmentCommands`) rechaza si slot ocupado o flag `equipado` → `RESERVATION_ITEM_EQUIPPED`. Cubre Trade y Ground (Ground ya rechazaba por fingerprint tras el flag; ahora también entre slot y flag). Orden inverso: `equiparObjeto` hace `settle` + re-lectura antes y después de escribir (R2) → la adquisición que comprobó antes del slot y persiste después se compensa. Reglas y cantidades sin cambios; backstops R2 intactos.
- **P1 recovery** `RecoveryCoordinator` filtraba por regex y no conocía `equipment.`; la reconciliación solo ocurría en la siguiente transición. → `registerActorReconciler(command, fn)` + `recoverRegisteredActorReceipts` dentro de `recoverActorTransactions` (ya ejecutado por `ready.js` al arrancar y en `updateUser` del nuevo Primary: sin cambios en ready.js). `recoverEquipmentTransaction(actor, txId)`: exige Primary, ignora terminales (completed / failed no-effects|rolled-back), reutiliza `execute→reconcile` (slots canónicos → flags; libera slot si reservado; nunca re-equipa); `reconcile` valida autoridad al inicio y propaga el error de autoridad sin escribir (ni el estado del receipt); transición viva en el GM → `execute` deduplica; exclusión local ocupada → `deferred`.

### Archivos (fuera de A2 marcados; todos dentro de la delegación R3)
- A2: `scripts/items/equipment-engine.js`, `scripts/runtime/equipment-commands.js`.
- **A6**: `scripts/runtime/shared-reservation-ledger.js` (+aditivo), `scripts/runtime/recovery-coordinator.js`.
- **A4**: `scripts/trade/trade-session-service.js` (+3: import legacy en conflicto `RESERVATION_ITEM_EQUIPPED` → cuarentena en vez de abortar hidratación).
- Tests nuevos: `tests/equipment-trade-race-r3.test.mjs` (8), `tests/equipment-recovery-r3.test.mjs` (9). Sin tocar sockets, socket-requests, rolls, actions, combat, action-commands, transaction-coordinator, receipt-store, ground-commands, ready.js, init.js.

### Contratos compartidos (nuevos, aditivos)
- Ledger: `registerReservationGuard(name, guard)`, `unregisterReservationGuard(name)`; guard `({type, operationId, domain, actorUuid, itemUuid, quantity}) → throw {reasonCode}`. Guard `"equipment"`.
- RecoveryCoordinator: `registerActorReconciler(command, (actor, txId) → result|{deferred})`, `hasActorReconciler`, `recoverRegisteredActorReceipts`; `recoverActorTransactions` añade `deferredIds`.
- Engine: `recoverEquipmentTransaction`, `assertItemReservableForEquipment`, `registerEquipmentReservationGuard`, `EQUIPMENT_RESERVATION_GUARD`.
- reasonCodes: `RESERVATION_ITEM_EQUIPPED`, `EQUIPMENT_RECEIPT_NOT_FOUND`.
- Garantía: fencing local (cola del ledger + cola TC + `validateWriteContext`) + recovery durable. Sin CAS de servidor.

### Tests
- Rojo en `108b7de` (corregido por MASTER según QA R3): **17 tests, 10 FAIL, 7 PASS**. Race 8 tests: 4 FAIL (reproducción Codex "Missing expected rejection", barrera lectura Trade, Ground entre slot y flags "obtuvo dropped", contrato guard). Recovery 9 tests: 6 FAIL (cambio de Primary, reinicio GM, repetido, autoridad caducada, exigencia de Primary, cableado). Los 7 PASS previos protegen salvaguardas R2. Verde en `5f1d453`: 17/17.
- Cobertura: reproducción Codex, orden inverso (Trade y Ground reales), barreras lectura/adquisición/escritura, cambio de Primary entre slot y flags, recovery sin nueva operación, reinicio GM, recovery repetido y concurrente, autoridad caducada, terminales, ACK perdido + replay mismo transactionId (y payload distinto → conflicto), replay de interrumpida.
- `npm test`: 1684 / 1683 / 0 / 1 (R2 1667 → +17).

### Riesgos residuales
- El guard depende de `registerEquipmentCommands()` en `init.js` (todos los clientes; solo muta el GM). Un ledger sin guard (tests aislados) mantiene el comportamiento R2.
- Entre la comprobación del guard y la persistencia del runtime Trade hay `await`; lo cubre la re-lectura posterior de `equiparObjeto` (test "barrera adquisición→escritura"). No es atómico de servidor.
- Recovery en cambio de Primary depende de `updateUser{active}`; si `recoverActiveCombatRuntime` lanza antes, el resto se omite (comportamiento previo de ready.js).
- Timeout de socket de equipamiento sigue sin reintento automático (cliente avisa; replay con mismo transactionId es idempotente).

### Runtime Foundry R3 (mundo de prueba aislado, GM + GM2 + jugador Owner)
- [ ] Comercio abierto; jugador ofrece el casco mientras el GM lo suelta en Cabeza (repetir rápido): nunca casco equipado y ofrecido a la vez; F5 confirma.
- [ ] Oferta activa del casco → intentar equiparlo: aviso "reservado". Drop a Ground pendiente → equipar: rechazo.
- [ ] Matar el proceso/pestaña del GM durante un equipar (consola: `await new Promise(()=>{})` en hook `preUpdateActor` o desconexión de red tras soltar) → relanzar GM: al cargar, flags coherentes con slots sin tocar nada.
- [ ] Con GM2 conectado, desconectar al Primary a mitad de un equipar → GM2 reconcilia solo (sin nuevo drop); receipt `completed` en `flags.mtrol.transactionRuntime`.
- [ ] F5 de todos: mismos Items, cantidades, slots, flags y reservas.

### QA Codex R3
Veredicto:
Hallazgos:

## R4 (DND_RUNTIME_FAIL F1 → relevo real de Primary) — A6 + A2
Baseline runtime: 21 PASS / 1 FAIL (F1) sobre `9f34567`; F2–F4 PASS en Foundry real (se conservan).

### Causa raíz demostrada
- `scripts/core/ready.js` (`installRuntimeRecoveryHooks`, R3 l.92-93) solo programaba el recovery por cambio de autoridad desde `Hooks.on("updateUser")` con `"active" in changes`.
- En Foundry v14 la conexión/desconexión llega por el socket `userActivity` → `Users._handleUserActivity`: asigna `user.active` y emite `Hooks.callAll("userConnected", user, active)`. `active` no es campo persistido del User, así que `updateUser` nunca lo trae: en GM-B (ya conectado e inicializado) el recovery **nunca se ejecutaba**. Trade ya usaba `userConnected` (`scripts/trade/trade-hooks.js:128`).
- No eran causa: registro del reconciliador (`registerEquipmentCommands()` en init, todos los clientes), discovery (`recoverRegisteredActorReceipts` no filtra por autoridad previa ni lease; `inFlight` es RAM local vacía en GM-B), reconciliador (R3 PASS por invocación directa).
- Evidencia: con `ready.js` de `10dec8b`, el test R4 con `userConnected` falla (estado F1 idéntico: manoIzq=shield, equipado=false, receipt `applying`); el mismo test enviando `updateUser{active:false}` pasa → el único defecto era el disparador.
- Agravante corregido: un throw en `recoverActiveCombatRuntime` abortaba actor/ground (riesgo anotado en R3).

### Corrección (solo `scripts/core/ready.js`, A6)
- `userConnected` programa el recovery; `updateUser{active}` se conserva como vía redundante.
- La primacía (`isPrimaryActiveGM()`) se evalúa en la tarea diferida, no en el hook (independiente del orden `user.active`/`activeGM` ↔ hook).
- Pasos combat → movement → actor → ground aislados (log por paso). Serializado: eventos durante un recovery activo provocan una re-ejecución, no solapamiento.
- Sin cambios en reconciliador, reglas, receipts, ledger ni validación de autoridad (cada escritura sigue validando `createWriteContext`/`validateWriteContext`).

### Archivos
- `scripts/core/ready.js` (A6). `tests/equipment-recovery-relay-r4.test.mjs` (nuevo, A6/A2). Equipamiento (A2) sin cambios.

### Contratos tocados: disparador de recovery por autoridad `updateUser{active}` → `userConnected` + `updateUser{active}`. Recovery de arranque sin cambios.

### Tests y SHAs
- RED `19bd68c`: 7 tests, 1 PASS / 6 FAIL (la variante "GM-A vuelve, sin escrituras" pasa por diseño).
- GREEN `7b7a0cf`: 7/7 PASS (incluye deflake de espera acotada en tiempo; RED re-verificado con ese test sobre el `ready.js` anterior: 1/6). R3: 9/9.
- Variantes: relevo real; `active` recomputado tras el hook; paso previo que lanza; eventos repetidos (idempotente, 1 completed); GM-A vuelve antes (sin escrituras); autoridad caducada a mitad (sin flags; el siguiente relevo completa); reservas Trade intactas.
- `npm test`: 1691 / 1690 pass / 0 fail / 1 skipped (R3: 1684/1683/0/1, +7).

### Riesgos
- Sin acceso a Foundry real en R4: falta repetir F1 (procedimiento en `docs/runtime/dnd01-runtime-certification.md` §R4).
- `resolvePrimaryGM` ordena por id (no por rol como `game.users.activeGM`); sin cambio, fuera de alcance.
- Si `user.active` se actualizara en un tick posterior al hook, el siguiente evento de usuario lo cubriría; Foundry lo asigna antes del hook.

### QA Codex R4
Veredicto:
Hallazgos:

## R5 (QA R4 CHANGES_REQUIRED → P1-A autoridad caducada, P1-B relevo efectivo) — A6
### Causa raíz
- P1-A: `RecoveryCoordinator` recibía `isPrimaryGM` como booleano fijado al inicio del pase; los receipts genéricos (`store.complete/transition`), ensure/mutate de combate, notificados y presentación no revalidaban. GM-B seguía escribiendo (`resource.mp-cost`) tras perder la primacía. Las colas de repositorio validaban (si acaso) antes de encolar, no antes de persistir.
- P1-B: `scheduleAuthorityRecovery` corría ante cualquier `userConnected` si el cliente era Primary en ese momento; no comparaba autoridad anterior/vigente. El arranque no estaba serializado con el relevo (solape posible).
### Contrato de autoridad resultante
- Resolutor autoritativo: `authorityService.resolvePrimaryGM()` (GM activo de id menor), el mismo de sockets, TransactionCoordinator y dominios. `game.users.activeGM` (rol, luego id) NO se usa: mezclar ambos podría elegir dos Primary con GMs de rol distinto. Sin cambio global (no se demostró necesidad).
- `ready.js`: cada pase (arranque o relevo) crea `createWriteContext()` solo si este cliente es Primary; `assertAuthority` = identidad local == `context.authorityUserId` + `validateWriteContext(context)`. Se valida antes de cada paso, de cada receipt/reconciliador/escena/presentación y, vía `writeGuard`, dentro de la cola del repositorio justo antes de `setFlag/update`.
- Pérdida de autoridad ⇒ el pase se detiene (`authorityLost`), sin `recovery-required` ni notificados nuevos; al recuperar la primacía (o en el Primary siguiente) se re-ejecuta. Un pase abortado con primacía intacta (p. ej. cambio de generación por GM secundario) se re-ejecuta una vez con contexto nuevo.
- Relevo: `userConnected`/`updateUser{active}` → evaluación diferida (microtask) de Primary anterior vs vigente; recovery solo si este cliente ADQUIERE la primacía. Arranque y relevo comparten `startRecoveryPass` (un pase a la vez; peticiones durante un pase ⇒ una re-ejecución).
- Invocación directa con `isPrimaryGM` booleano conserva el contrato previo (R3).
### Inventario de rutas de escritura alcanzadas por el recovery
| Ruta | file:line | Validación | Ante pérdida |
| --- | --- | --- | --- |
| Receipts genéricos Actor/combate (complete/transition) | recovery-coordinator.js:122-129 | guard + writeGuard (actor-runtime-repository.js:84, runtime-repository.js:172) | se detiene; receipt intacto |
| Reconciliadores registrados (equipment.transition) | recovery-coordinator.js:93 → equipment-engine.js:568/579 | guard antes de invocar; TC con contexto propio + writeGuard (transaction-coordinator.js:136-196) | se detiene; no cuenta como required |
| repository.ensure (combate) | recovery-coordinator.js:265-266, runtime-repository.js:117 | guard + writeGuard | sin `combat.update` |
| repository.mutate pendingActions/estado recovery | recovery-coordinator.js:362 | writeGuard en cola | sin escritura |
| Notificados persistentes | recovery-coordinator.js:392-400 | guard + writeGuard | sin escritura ni aviso |
| Presentación (ChatMessages) | recovery-coordinator.js:376 | guard antes de cada pendingAction | se detiene |
| Movimiento | ready.js:125 | guard antes del paso; por receipt `isPrimaryActiveGM()` vivo (movement-service.js:257/568) | paso omitido |
| Ground | recovery-coordinator.js:199 → ground-commands.js:903 | guard por receipt; TC con contexto propio | se detiene |
### Tests (RED/GREEN)
- RED `bb876e1` (contra ff910cb): `tests/recovery-authority-r5.test.mjs` 11 tests, 2 pass / 9 fail. Sonda 1 (R5-1 pérdida entre Actors): el 2.º Actor pasaba a `recovery-required`. Sonda 2 (R5-5/R5-6 Owner/GM secundario): pasada de recovery ejecutada. R5-10: concurrencia 2 (arranque ‖ relevo).
- GREEN `25057ff`: 11/11; R3 9/9; R4 7/7; G0 4/4. Ajustes de tests previos (sin debilitar): R4 `beforeEach` emite `userConnected` al reconectar GM-A (antes cambiaba `active` en silencio); R3 cableado verifica `startRecoveryPass("startup")` (el pase ejecuta `recoverActorRuntime()`).
- `npm test`: 1702 / 1701 / 0 / 1 (R4: 1691/1690/0/1, +11).
### Riesgos residuales
- Sin CAS ni fencing servidor: fencing local + recovery durable. Una escritura ya enviada a Foundry antes de perder la autoridad no se cancela (se documenta, R5-3/R5-11).
- Contrato G0 certificado sin cambios: una operación viva (no recovery) que pierde autoridad a mitad de `apply` marca su propio receipt `recovery-required` (authority-handoff-g0).
- Fuera de ownership A6 (pedidos, no commit): A3 `GroundSceneReceiptRepository.mutate(target, mutator, { writeGuard })` antes de `setFlag` (2 líneas; ReceiptStore ya lo envía). A5 `recoverMovementTransactions(combat, { authorityContext })` → `executeMovementTransaction`/TC con contexto y `writeGuard` en el mutate de notificados; escrituras internas de `recoverPendingActionPresentation` sin validación por escritura.
- `validateWriteContext` es por firma (A→B→A en el mismo tick sin validación intermedia no cambia la generación): la escritura ocurre con este cliente efectivamente Primary.
- Ningún archivo de PR #5 modificado. Sin Foundry real en R5: repetir §R5 de la certificación.
### R5 cierre Ground/movimiento (A3 + A5, delegado por MASTER)
- `scripts/ground/ground-receipt-scope.js`: `GroundSceneReceiptRepository.mutate(target, mutator, { writeGuard })` invoca `writeGuard?.()` dentro de la cola, justo antes de `setFlag`.
- `scripts/combat/movement-service.js`: `recoverMovementTransactions(combat, { authorityContext, assertAuthority })` revalida antes de cada receipt, propaga `authorityContext` a `executeMovementTransaction`/`executeMovementRenounceTransaction` → TC, y pasa `writeGuard` al `mutate` de notificados; pérdida ⇒ `{ authorityLost: true }` sin recovery-required ni aviso. Sin opciones: contrato previo.
- `scripts/core/ready.js`: `recoverMovementRuntime` pasa `authority.context` + `authority.assertAuthority`.
- Tests `tests/recovery-authority-ground-movement-r5.test.mjs`: RED `fd733cd` 6 tests, 1 pass / 5 fail; GREEN 6/6. `npm test`: 1708 / 1707 / 0 / 1.
- Residual: `recoverPendingActionPresentation` (action-engine.js → ChatMessage create/update en `pending-action-presentation.js`, PR #5, y `persistPendingAction`) sin `writeGuard` por escritura; sólo guard previo por pendingAction (recovery-coordinator). Requiere coordinar con PR #5.
- Residual: TC conserva sin guard la transición `recovery-required` de la rama de receipt existente (decisión G0 de A6); el pase de movimiento la evita revalidando antes de cada receipt, pero una pérdida durante `reconcile` aún puede escribirla.
### QA Codex R5
Veredicto:
Hallazgos:

## R6 autoridad (QA R5 CHANGES_REQUIRED → P1-B TransactionCoordinator) — A6
- Causa raíz: en la rama de receipt existente de `TransactionCoordinator.execute`, tras `reconcile` → `resolved:false` (o sin reconcile), `store.transition(..., "recovery-required")` se ejecutaba sin `assertAuthority` ni `writeGuard` (decisión G0 R5). Un `reconcile` suspendido durante el relevo devolvía `resolved:false` y el GM anterior hacía `setFlag` applying → recovery-required.
- Fix (`scripts/runtime/transaction-coordinator.js`): con `authorityContext` (recovery autoritativo) se valida antes de la transición y, vía `writeGuard`, dentro de la cola justo antes de persistir; con la autoridad caducada no se escribe, el receipt queda intacto y se propaga la pérdida de autoridad (si el estado durable ya era `recovery-required`, `RECOVERY_REQUIRED` sin escribir). `resolved:true`/`applied` ya estaban guardados (ahora probados). Sin contexto: contrato previo. Rama catch (operación viva): no degrada un receipt ya `completed` (lo pudo completar el Primary siguiente).
- Contrato cruzado PR #5 (`scripts/runtime/recovery-coordinator.js`): `recoverPresentation(pendingAction, combat, { assertAuthority })` con el guard del pase; se conserva el guard previo por pendingAction. Hasta que PR #5 lo consuma, la opción se ignora (sin cambio de comportamiento).
- Revisión G0: se mantiene. Una operación viva (sin recovery) que pierde autoridad a mitad de `apply` sigue marcando su propio receipt `recovery-required`: el efecto puede ser parcial, sólo ese GM sabe que se interrumpió, la marca es monótona hacia lo seguro (nunca completa ni re-aplica) y el Primary siguiente marcaría lo mismo. Endurecido sin debilitar: no sobrescribe `completed`. G0 4/4 sin cambios en assertions (retry con contexto caducado sigue `RECOVERY_REQUIRED`, compensations = 1).
- Inventario: `docs/architecture/authority-write-boundaries.md` (filas PendingAction/ChatMessage internas: A5).
- Tests `tests/recovery-authority-tc-r6.test.mjs` (cableado real ready.js + runtime-foundation; sonda `r6.probe` con la forma de `recoverEquipmentTransaction`):
  - RED `0136610` (contra 79424b3): 10 tests, 5 pass / 5 fail — R6-1 sonda Codex (setFlag, applying → recovery-required), R6-4 escritura encolada (resolved:false), R6-5 receipt no intacto para el nuevo Primary, R6-8 sin `{ assertAuthority }` en presentación, R6-9 operación viva degrada `completed`.
  - GREEN: 10/10. Pasaban ya en RED (protección previa, ahora acreditada): R6-2 resolved:true tras pérdida, R6-3 fallo posterior a la pérdida, R6-4 (resolved), R6-6 autoridad vigente conserva recovery-required + aviso, R6-7 operación sin contexto.
  - G0 4/4, R5 11/11, R5 Ground/movimiento 6/6, R3 9/9, R4 7/7 sin cambios. `npm test`: 1718 / 1717 / 0 / 1 (R5: 1708, +10).
- Dependencia PR #5 (A5): implementar el lado receptor `recoverPendingActionPresentation(pendingAction, combat, { assertAuthority })` → validar antes de cada `ChatMessage.create/update` y dentro de la cola de `persistPendingAction`. La composición final debe ejecutar R6-8 + sondas A5.
- **Resuelto por MASTER (R6, delegación A5→MASTER en PR #6):** guard por efecto en los `reconcile` de movimiento; RED 44d2b9a (3/4 fail) → GREEN, `tests/recovery-authority-movement-r6.test.mjs` R6-M1..M4.
- (Histórico) Pedido a A5 (fuera de ownership A6, no commit): los `reconcile` de movimiento (movement-service.js:455/:613) no revalidan entre efectos (`token.update` → `applyMovementConsumptionAuthoritative`); usar el `{ assertAuthority }` que el TC ya entrega como 2.º argumento antes de cada efecto. Mitigación vigente: `isPrimaryActiveGM()` a la entrada + `holds()` por receipt + receipt guardado (R6).
- Riesgos residuales: sin CAS ni fencing servidor (fencing local + recovery durable); una escritura ya enviada a Foundry antes del relevo no se cancela (R5-3, R6-4); `validateWriteContext` por firma (A→B→A en el mismo tick sin validación intermedia).
- Runtime incremental (sobre §R5 de la certificación): (1) GM-A Primary, GM-B conectado; dejar un receipt `equipment.transition` en `applying` (GM-A cierra pestaña entre slot y flags). (2) Desconectar GM-A → GM-B reconcilia (receipt `completed`). (3) Repetir pausando GM-B en el reconcile (breakpoint en `reconcileEquipmentReceipt`), reconectar GM-A, continuar: el receipt de GM-B sigue `applying`, sin aviso de revisión; log `recovery pass stopped: authority expired`. (4) Desconectar GM-A de nuevo: GM-B completa el mismo receipt. (5) Conexión/desconexión de Owner: sin línea `recovery pass started`.
### QA Codex R6
Veredicto:
Hallazgos:

## R7 arquitectura (A6)
- Contrato: `authority-boundary.js` (MASTER, sin cambios) + adaptador sin estado `scripts/runtime/persistence-boundary.js` (`persistAtBoundary`): las colas de `RuntimeRepository`, `ActorRuntimeRepository` y `GroundSceneReceiptRepository` persisten vía `authoritativeWrite` cuando reciben `{ authority }`/`writeGuard` (validación + probe dentro de la cola); sin ellos, contrato ordinario idéntico. Diseño completo: `docs/architecture/authority-write-boundaries.md` §Contrato resultante.
- TC: `execute({ authority })` además de `authorityContext`; propaga `{ authority, assertAuthority, authorityContext, checkpoint, transactionId }` a apply/reconcile; la validación de cada escritura del receipt ocurre en la frontera en cola (se retiraron los pre-chequeos redundantes); compactación con guard; catch G0 = `documentedException("receipt:g0-live-interrupted")`. `amendCompletedResult(…, options)` aditivo.
- Recovery: `ready.js` crea un `AuthorityScope` por pase y lo pasa a combat/movement (`authority` + formas R6)/actor/ground; RecoveryCoordinator propaga `{ assertAuthority, authority }` a reconciliadores, presentación y Ground. Modo booleano `isPrimaryGM` no fabrica scope.
- Equipamiento: `Actor.update`, `updateEmbeddedDocuments`/`Item.update` y rollbacks por `authoritativeWrite`; sin scope ⇒ `WRITE_CONTEXT_MISSING`. `recoverEquipmentTransaction(actor, id, { authority })` usa el scope del pase. Ground: `deleteEmbeddedDocuments` del Item fuente por `authoritativeWrite`; `recoverGroundDropTransaction(…, { authority })`.
- Archivos: transaction-coordinator, recovery-coordinator, receipt-store, runtime-repository, actor-runtime-repository, persistence-boundary (nuevo), ground-receipt-scope, equipment-engine, equipment-commands (reenvía options), ground-commands, ready.js. Ningún archivo A5/PR #5 tocado.
- RED `dd9490f`: `tests/authority-fault-injection-recovery-r7.test.mjs` 9 tests, 1 pass / 8 fail. GREEN `d2dd87b`: 9/9. Guardrail + inventario `7747ae0`.
- Fault injection (relevo real, `startedAfterRelay()` vacío en todos): TC resolved:true/false, cola Actor, G0 (excepción registrada), ordinaria sin contexto, recovery combate (presentación recibe el scope), equipamiento (flags previos al relevo persisten, sin completar; nuevo Primary completa sin re-aplicar), ground drop (cola + legítima). La sonda Ground "con autoridad vigente" y la cola Ground ya pasaban (protección R5 existente, ahora acreditada con probe).
- Guardrail `tests/authority-boundary-guardrails-dnd.test.mjs` (5 tests). Mutaciones: `combat.update` crudo en `recoverAuthoritative` ⇒ FAIL (1 violación); `writeItemFlags`+`actor.update` sin frontera en equipment-engine ⇒ FAIL (2 violaciones); revertido ⇒ PASS.
- `npm test`: 1736 / 1735 / 0 / 1 (baseline 1722/1721, +9 fault injection, +5 guardrail).
- Riesgos residuales: sin CAS/fencing servidor; una escritura ya enviada no se cancela; `validateWriteContext` por firma; lifecycle/repair/ledger Ground (A3) validan con `assertAuthority` pero no emiten probe; `amendCompletedResult` desde daño/consumibles sigue sin contexto (OL) hasta que sus llamadores pasen `options`; guardrail léxico (no sigue llamadas entre módulos: lo cubren los tests dinámicos).
- Pedidos A5: consumir `{ authority }` en `recoverMovementTransactions`/reconcile de movimiento y en `recoverPendingActionPresentation`; envolver `token.update`, persistencia de turnState, publicaciones del cierre MP y `ChatMessage.create/update` con `authoritativeWrite`; extender la tabla `MODULES` del guardrail con turn-system/movement-service y PR #5.
- Pedido MASTER: ninguno al helper compartido. Reconciliar filas A5 del inventario en la composición.

### R7 movimiento (A5)
- Contrato: el scope (`AuthorityScope`) se fija en la entrada (`{ authority }` heredado, `authorityContext`/`assertAuthority` R5/R6, o `liveAuthorityScope()` en la entrada viva sin contexto) y viaja como `{ authority }` hasta cada escritura efectiva (`authoritativeWrite`). Sin scope y sin ser Primary: `NOT_PRIMARY_GM`, nunca escritura silenciosa. Reconcile: `authority ?? scope de la transacción` + `assertAuthority` R6 conservado. TC recibe `authorityContext: scope.context` también en la operación viva.
- Inventario transitivo (entrada → awaits → escritura efectiva → frontera → clasificación → test):
  - execute/recover → TC.apply/reconcile → fromUuid(token) en commitTurn → `writeTurnState` setFlag → `turnState:setFlag` → Autoritativa protegida → R7-M1/M2/M3/M7.
  - reconcile (position/both) → `token.update` → `token:update` → protegida → R6-M2/M3, R7-M1. Rollback de fallo → `token:update:rollback` (con autoridad caducada no revierte; queda para el Primary) → protegida → R7-M3.
  - commitGranted/completeGranted → fromUuid(actor) → `writeMovementGrantLedger` setFlag → `grantedMovement:setFlag` → protegida → R7-M4.
  - advanceCurrentTurnOnce → advanceTurnOnce: marca `turnAdvance:setFlag` → `combat:nextTurn` → `turnAdvance:setFlag` → protegida → R7-M5. Liberación de la marca propia no enviada → `turnAdvance:release-own-mark` → Excepción documentada (G0, compara signature+requestedAt).
  - commitReaction → fromUuid(token) → delegación `pendingAction:reaction-movement` + `{ authority }` (3.er arg) a action-engine (PR #5, validado en la cola de `persistPendingAction`) → protegida → R7-M6.
  - recoverMovementTransactions → `repository.mutate(…, scope.guarded)` (recovery.requiredTransactionIds) → protegida (writeGuard en cola) → R5/R6.
  - Sin authority: `advanceTurnOnce` legado (finalizeTurnUse, completeResolvedTurnAction) → Operación ordinaria legítima (fuera de alcance R7, allowlist). Caches locales (`*Locks`/`*Reservations`.delete) → ordinaria (memoria).
  - Fallo de la operación viva tras relevo: TC persiste su propio `recovery-required` → Excepción G0 (sin cambios) → R7-M3 (el Primary vigente completa).
- Guardrails: `tests/authority-boundary-guardrails-movement.test.mjs` (escrituras crudas, repositorio sin writeGuard, scope no propagado; 9 mutaciones detectadas).
- Fault injection: `tests/authority-fault-injection-movement-r7.test.mjs` R7-M1..M8 con `createAuthorityFaultInjector`: `startedAfterRelay()` vacío en todas las rutas; Primary vigente completa sin duplicados (movementSpent=1, token.update=1, nextTurn=1).
- Riesgos residuales: sin CAS/fencing servidor; escritura ya enviada no se cancela; si el relevo cae entre `turnState` (consumo agotado) y el avance, el reconcile ve `already-applied` y no re-avanza (preexistente, el GM avanza manualmente); rutas de acción/turno sin authority quedan en contrato legado.

## R8 Ground Authority Boundary (MASTER, Protocol V2)
```
TASK: R8 Ground Authority Boundary
REVISION: R8
BASE_SHA: 163c9e6
HEAD_SHA: ver último commit de la rama (reporte MASTER)
STATUS: AUTHORITY_R8_READY_FOR_QA
DELTA:
- scripts/ground/ground-repository.js: GroundSceneFlagStorage.write recibe writeGuard/authority y persiste con persistAtBoundary (validación síncrona inmediatamente antes de Scene.setFlag, dentro de la cola por Scene). Se elimina el `await assertAuthority()` previo en create/updatePublic/updateAuthority/replacePublicProjection (5 sitios). RED f1e3cec → GREEN 4e5599e.
- tests/authority-fault-injection-ground-r8.test.mjs (7): sonda Codex G1, cola G1b, rutas hermanas G2/G3, Primary vigente + probe G4, sin contexto G5, guardrail anti-`await` del guard G6. Escrituras reales verificadas en el fake Scene (staleWrites), además del probe.
- tests/authority-boundary-guardrails-dnd.test.mjs: ground-repository.js en MODULES.
TESTS:
- Focalizados: ground-*, recovery-authority-*, authority-* R7/R8 → 171/171.
- Regresión y CI: ver reporte MASTER (SHA exacto).
CONTRACTS:
- ADR 0001: ninguna escritura en ruta autoritativa se inicia tras el relevo; validación en la frontera efectiva; sin await entre validar y escribir.
RISKS:
- Escritura ya enviada a Foundry antes del relevo no se cancela; sin CAS ni fencing servidor.
- Guards asincrónicos no soportados por la frontera (todos los actuales son síncronos; G6 impide el patrón await).
NEXT:
- QA Codex R8.
BLOCKERS:
- NONE
```

## R8b QA incremental (MASTER, autonomía MASTER–Codex)
```
TASK: R8 Ground Authority Boundary
REVISION: R8b
BASE_SHA: bd9de3f
HEAD_SHA: ver reporte MASTER
STATUS: AUTHORITY_R8_READY_FOR_QA
DELTA:
- Codex P1 (composición f4fbb59): scope creado en A, B observado con resolvePrimaryGM(), regreso a A ⇒ el scope original volvía a validar. Causa: sólo createWriteContext/validateWriteContext registraban la firma; resolvePrimaryGM/isPrimaryGM no avanzaban la generación.
- scripts/core/authority-service.js: #observeAuthority() único; toda observación (resolvePrimaryGM, isPrimaryGM, createWriteContext, validateWriteContext) avanza la generación ante un cambio de firma. scripts/core/ready.js: observación inmediata en evaluateAuthorityChange (además de la diferida).
- tests/authority-aba-r8.test.mjs (3): sonda Codex ABA1, estable ABA2, ABA3 vía isPrimaryGM. RED → GREEN.
TESTS:
- Focalizados: authority-*, recovery-authority-*, equipment-recovery-relay-r4 → 86/86.
- Regresión y CI: ver reporte MASTER.
CONTRACTS:
- ADR 0001: un contexto emitido antes de cualquier cambio de Primary observado no vuelve a ser válido.
RISKS:
- Un A→B→A que ningún código de este cliente llega a observar (p. ej. dentro de un mismo tick sin eventos) sigue sin detectarse: fencing local, sin CAS ni fencing servidor.
NEXT:
- QA Codex R8b.
BLOCKERS:
- NONE
```

## R9 Authority Generation (A6 scope, MASTER)
```
TASK: R9 Authority Generation
REVISION: R9
BASE_SHA: f4fbb59 (composición) · DND bd9de3f → a5387bd (R8b) → HEAD
HEAD_SHA: ver reporte MASTER
STATUS: AUTHORITY_R9_READY_FOR_QA
DELTA:
- scripts/core/authority-service.js: observeAuthority() público y único; época monotónica que avanza en cada transición observada del Primary (incluido "sin GM"); la firma es sólo la identidad del Primary (GMs secundarios y jugadores no abren época). resolvePrimaryGM/isPrimaryGM/createWriteContext/validateWriteContext observan por esa vía; authorityEpoch expuesto. Contexto: generation = `<época>:<primaryId>`.
- scripts/core/ready.js: evaluateAuthorityChange observa de inmediato en cada evento (userConnected/updateUser) antes de consolidar; la programación del recovery sigue consolidada y sólo arranca ante cambio efectivo de Primary o pase abortado (re-ejecución serializada existente). Sin cambios de resolver, serialización ni idempotencia.
- tests/authority-generation-r9.test.mjs (6): A→B→A sólo por observación, A→sin GM→A, eventos repetidos/presencia sin época, monotonía, pase suspendido durante A→B→A (0 escrituras antiguas, recuperación nueva sin duplicar), guardrail observación-antes-de-consolidar. RED 1 commit antes del GREEN (contra a5387bd fallan 6/6: sin API central).
TESTS:
- Focalizados: authority-*, recovery-authority-* (incl. R5-8/R5-9 sin cambios).
- Regresión y CI: ver reporte MASTER.
CONTRACTS:
- ADR 0001: un relevo observado invalida definitivamente los scopes previos; la observación no depende de crear/validar contextos durante B.
RISKS:
- Un A→B→A sin ningún evento ni observación en este cliente no es detectable (fencing local; sin CAS ni fencing servidor).
- Un A→B→A consolidado en el mismo tick sin pase en vuelo no programa recovery (R5-8, certificado): no hay escrituras de contextos previos en riesgo; la reconciliación queda al próximo pase.
NEXT: QA Codex R9; runtime: validar recuperación manual de TURN-P2-01/PRES-P2-01.
BLOCKERS: NONE
```

## R10 Movimiento multijugador — corrección 7kA5 (A5, MASTER)
```
TASK: R10 Movimiento multijugador (receipt huérfano 7kA5WQm09HrGkzRH)
REVISION: R10
BASE_SHA: composición 5fb050f · DND a864340 → 5b787c2 (RED) → HEAD
HEAD_SHA: ver reporte MASTER
STATUS: PARTIAL (7kA5 corregido; timeout POSITION_SYNC oAZ34kY8EU05h3z3 sin causa raíz, sin cambios)
DELTA:
- scripts/runtime/recovery-coordinator.js: recoverTransactionReceipts excluye `movement.*`. Su dueño es recoverMovementTransactions (re-ejecución por transactionId vía TC: se une a la operación viva o reconcilia la interrumpida). Antes, un pase de recovery durante un movement.commit vivo lo marcaba recovery-required/authority-restarted-during-transaction y quedaba huérfano.
- tests/recovery-live-movement-r10.test.mjs (4): R10-1 commit/renounce vivo + pase genérico → receipt intacto, una aplicación, completed; R10-2 interrumpidos (processing/prepared/applying/applied) quedan para el paso de movimiento; R10-3 dominios no-movimiento sin cambios. RED 3/4 en 5b787c2.
TESTS: focalizados movimiento/recovery 154/0; suite 1777/1776/0/1.
CONTRACTS: autoridad R9 intacta; POSITION_SYNC sin cambios; sin nuevas escrituras.
RISKS: receipts de movimiento interrumpidos ya no los notifica el paso genérico; los notifica recoverMovementTransactions si no reconcilia.
NEXT: QA Codex R10; runtime: prueba discriminante del timeout (traza sólo en Primary, pestaña Gm-A al frente).
BLOCKERS: NONE
```

## R11 Consistencia del movimiento (A5, MASTER)
```
TASK: R11 MOV-02 identidad única · MOV-03 convergencia de posición
REVISION: R11
BASE_SHA: composición d400522 · DND ae34c0d → 4e73487 (RED) → HEAD
HEAD_SHA: ver reporte MASTER
STATUS: READY_FOR_QA (pendiente revalidación runtime)
DELTA:
- MOV-02 (causa): requestPrimaryGM generaba un transactionId aleatorio para el envelope; dispatchTransactionSocketCommand lo priorizaba sobre movement.transactionId, que el hook updateToken del Primary ya ejecutaba → dos receipts y, con convergencia normal, doble consumo.
  turn-system.js: commit TURN/GRANTED/REACTION envía { transactionId: movement.transactionId }. transaction-commands.js: en movement.* la identidad es payload.movement.transactionId; un envelope distinto se une a la misma operación (TC).
- MOV-03 (causa): Foundry v13+/v14 anima los valores preparados x/y del TokenDocument (la API exige `_source` para la posición no animada). La espera, el mismatch, el rollback y la reconciliación comparaban el valor animado: con animación detenida (pestaña en segundo plano) vencía el timeout y el rollback se omitía (prepared=origen) dejando _source en destino sin consumo; con prepared=destino y persistido en origen se confirmaba y consumía sin moverse.
  movement-service.js: persistedPosition(token) (_source, fallback x/y) en at/onReservedPath; observed*/traza de timeout reportan persistido y preparado. POSITION_SYNC (plazo, polling, timeout) sin cambios.
- tests/movement-identity-r11.test.mjs (6): MOV-02-1..3, MOV-03-1..3. RED 5/6 en 4e73487.
TESTS: focalizados movimiento/recovery 71/0 + r11 6/0; suite 1783/1782/0/1.
CONTRACTS: R9 y delta R10 intactos; validaciones/permisos sin cambios; sin escrituras nuevas.
RISKS: validateTurnMovement (P1) sigue midiendo el costo desde x/y preparados; con una animación previa en curso podría medir desde un punto intermedio (no observado; fuera de alcance).
NEXT: QA Codex R11; runtime: movimiento P1 ordinario (1 receipt, consumo 1, x=_source en 5 clientes), incl. Gm-A en segundo plano.
BLOCKERS: NONE
```

## R12 Corrección focalizada P1 — validación inicial desde posición animada (A5, MASTER)
```
TASK: R12 validación inicial de movimiento coherente con el estado documental
REVISION: R12
BASE_SHA: composición 9c921a5 · DND 810da0a → db6d4b2 + RED2 (RED) → HEAD
HEAD_SHA: ver reporte MASTER
STATUS: READY_FOR_QA (pendiente runtime)
DELTA:
- Causa (Codex Gate 2): validateTurnMovement medía distancia/costo y armaba from/to desde x/y preparados (animados). Con 800→900 pendiente (x=800, _source=900) el retorno a 800 costaba 0 y salía antes de colisión y reserva: 2 cuadros, gasto 1.
- scripts/combat/token-position.js (nuevo): persistedPosition/persistedPoint (_source, fallback x/y); movement-service lo importa (sin cambio de comportamiento R11).
- turn-system.js: movementCost, from/to de TURN/GRANTED/REACTION, traza (originX persistido + preparedX), getReservedTurnMovement (fallback de destino) y movementCollides usan la posición persistida. Colisión: origen y destino con TokenDocument#getCenterPoint sobre datos persistidos explícitos (fallback: traslado del centro del objeto); `origin` sólo se explicita si animado ≠ persistido.
- tests/movement-identity-r11 +5 (MOV-03-4..8): retorno con animación pendiente reserva costo 1 desde _source; sin restante se rechaza; colisión desde el centro persistido (con y sin getCenterPoint); consecutivos consumen 2 con 2 receipts y respetan el límite. RED 5/5 contra 810da0a.
TESTS: r11 11/0; suite 1788/1787/0/1; composición y CI: ver reporte MASTER.
CONTRACTS: MOV-01/02/03, R9 y delta R10 intactos; permisos y límites sin cambios.
RISKS: getCenterPoint usa width/height preparados (no animados en el flujo de movimiento).
NEXT: QA Codex R12; runtime: 800→900 con P1 en segundo plano y retorno inmediato → gasto 2; pared con animación pendiente.
BLOCKERS: NONE
```
