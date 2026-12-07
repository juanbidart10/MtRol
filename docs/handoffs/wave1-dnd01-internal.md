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
