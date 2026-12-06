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
