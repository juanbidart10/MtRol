# Brief — wave1/dnd-internal (A2)

Estado: preparado, sin GO.

## Objetivo
Cerrar el Drag & Drop interno de la hoja de personaje: mover, ordenar, equipar y desequipar Items dentro del mismo Actor sin pérdidas, duplicados ni estados inválidos. El drop al escenario (Ground) es Ola 2 y no se toca.

## Punto de partida
- `scripts/sheets/actors/personaje-sheet.js`: `_onDragStart` (l. 656) arma `buildInternalItemDragData` con `slotOrigin`; realce de slots compatibles (l. 716); `_onDrop` (l. 795) clasifica `internal` / `invalid-internal` / externo y deriva a `_handleInternalItemDrop` o `_handleExternalItemDrop`.
- Reglas de equipamiento: `scripts/items/equipment-engine.js`, `item-invariants.js`, `inventory-engine.js`.
- Tests existentes: `tests/equipment-*`, `tests/inventory-*`, `tests/personaje-*`.

## Paso 1: auditoría (sin código productivo)
Inventariar en el handoff, con evidencia de test o de código, cada camino: inventario→slot, slot→inventario, slot→slot, reordenar inventario, drop sobre slot incompatible, drop de Item ajeno, drop con Ground/Item Piles activos, drop durante combate o con preparación reservada, jugador sin permiso. Marcar cada uno como OK / bug / sin cobertura.

## Paso 2: corrección
Tests rojos por cada bug o hueco, luego la corrección mínima. Las mutaciones deben pasar por los servicios existentes (equipment-engine / comandos autoritativos), no por `actor.updateEmbeddedDocuments` directo desde la hoja.

## Ownership
`scripts/sheets/`, `scripts/items/` (salvo `item-transfer-data.js`), `templates/actors/`, `styles/sheets/`, tests de hoja/inventario/equipamiento. No tocar `scripts/ground/`, `scripts/runtime/`, `scripts/rolls/`.

## Restricción de paralelismo
`personaje-sheet.js` es exclusivo de A2 durante la Ola 1.

## Criterio de salida
Suite completa 0 fail. Runtime Foundry: cada camino del inventario probado como GM y como jugador; ningún Item duplicado ni perdido tras recargar.
