# Brief — wave6/st-h1 (ST-H1: el objeto llega completo y en cantidad exacta)

RIESGO: CRÍTICO (persistencia de Items, conservación de cantidades) · OWNER: A4 (H1-A), A2 (H1-B) · RAMA: `wave6/st-h1` · BASE: `develop@37c80d2` (v1.4.11) · RELEASE OBJETIVO: 1.5.0
REVISIÓN PREVENTIVA CODEX: el contrato de H1-A tuvo GO el 2026-12-19 (PR #16, `wave3-st-fix-01.md`); acá se pide revisar sólo el delta (§3) y H1-B (§4). La implementación de #21 (`548db17`) no tiene PASS vigente.
ESTADO: contrato propuesto. Sin código en esta rama. Implementar requiere GO de Dirección.

Reemplaza la parte ST-H1 de `wave3-st-fix-01.md`. Independiente de ST-H2 (`wave6-st-h2-consumables.md`): sin archivos comunes; pueden integrarse en cualquier orden.

## 1. Estado en develop@37c80d2 (reproducido)
Los servicios son los reales; Actor, Item y persistencia son dobles en memoria. Nada de esto se observó todavía en Foundry. Scripts: `/mnt/project-files/st-audit/h1.mjs`, salida `h1.out`.

| Caso | Esperado | Hoy | Sev. |
| --- | --- | --- | --- |
| A. Comerciar una espada con `slot`, flags, procedencia y un efecto propio | todo se conserva | pierde `system.slot` (no se puede equipar sin que un GM lo corrija), todas las `flags` y `compendiumSource`; `effects[].origin` sigue apuntando al objeto viejo. Atributos (`danio`, `defensa`, etc.) y efectos sí llegan | P1 |
| B. El descuento se aplicó pero la respuesta falló | 5 unidades en total | parcial: quedan 3; total: quedan 0. El recibo dice `rolled-back`. El cierre de sesión (TRADE-AUTH-01, `findResidualEffect`) lo detecta y retiene el comercio, pero no repone el objeto | P1 |
| C. El objeto creado desaparece antes del descuento | el origen no se descuenta | quedan 0 de 5 y el comercio termina como **completado**: pérdida sin aviso | P1 |
| D. El alta se aplicó pero la respuesta falló | 5 | 7 (duplicado), recibo `rolled-back`; el cierre de sesión lo detecta y retiene | P1 |
| E. Otro escritor cambió el origen antes de revertir | respetar ese cambio | se pisa a ciegas (deja 5 donde había 1) | P2 |
| F. Un GM arrastra una poción a la ficha | copia fiel | pierde `system.consumible` (la poción queda inutilizable) y `system.slots` | P2, hallazgo nuevo |

Símbolos: `transferableItemData`, `verifyPlanState`, `rollbackMutations`, `restoreSource` (`scripts/trade/trade-transfer-service.js`); `importDroppedItem` (`scripts/sheets/actors/personaje-inventory-controller.js`), que reconstruye `system` con una lista cerrada de campos. Soltar al suelo (Ground) no pierde datos: guarda el snapshot completo con `createItemTransferSnapshot`.

## 2. Objetivo, alcance e invariantes
OBJETIVO: que el objeto recibido sea el mismo, salvo una lista cerrada de cambios, y que ninguna falla cree ni destruya unidades sin que quede registrado.

Incluido: H1-A (comercio) y H1-B (arrastre del GM). Excluido: pilas y merge, ledger (#24), TRADE-LIM-01/02, reparación de objetos ya dañados, UI, esquemas, migraciones, reglas de juego.

- **H1-INV-1 (fidelidad):** `destino = reconstructItemTransferData(snapshot, …)` + `_id` del plan + marca `tradeTransfer`. Toda otra diferencia es un fallo.
- **H1-INV-2 (cantidad):** al terminar, `origen + destino = cantidad inicial`. Si no puede demostrarse, el recibo queda `recovery-required`, nunca `rolled-back` ni `completed`.
- **H1-INV-3 (un destino):** como máximo un Item por `(executionId, entryKey)`, con `_id` elegido y persistido antes de cualquier efecto.
- **H1-INV-4 (sin escrituras ciegas):** sólo se restituye un origen que está exactamente en `S − q`, y sólo se borra un destino con la marca de esta ejecución.
- **H1-INV-5 (compatibilidad):** los recibos en curso anteriores (sin `incomingDataVersion`) se recuperan por la ruta previa. Sin migración.

Lista cerrada de cambios (la tabla completa de `wave3-st-fix-01.md` sigue vigente): `cantidad` → `q`; `equipado`/`equipadaCombate` → `false`; `origin` propio → uuid nuevo; metadatos de documento omitidos, salvo `_stats.compendiumSource` y `duplicateSource`; marcas transitorias de MtRol omitidas. `slot`, `slots`, `consumible`, atributos, mejoras, efectos, `cooldown` y flags de terceros viajan sin cambios.

## 3. H1-A — Comercio (reutiliza PR #21; #21 no se integra)
1. `item-transfer-data.js`: opciones aditivas `preserveProvenanceStats` y `stripTransientFlags`. Sin ellas el resultado no cambia (Ground y copia de competencias intactos). PICKUP-01 las reutiliza.
2. `trade-transfer-service.js`: `targetItemId` determinista y persistido, create con `keepId`, checkpoint `debit-dispatch:<entryKey>` antes del descuento, destino releído de la colección antes del descuento y al cierre, restitución por identidad, `rolled-back` sólo con restitución probada.
3. **Delta respecto de #21**, porque TRADE-AUTH-01 (#41) y TRADE-GM-RECOVERY-01 (#45) entraron después:
   - toda escritura y compensación nueva conserva la revalidación de `authority` y el corte ante relevo de #41;
   - se conservan `rollback`/`confirmedCheckpoint`, `beforeEffect` y `confirmEvidence` de #41/#45;
   - `trade-recovery-diagnosis.js` (`findCheckpointChange`) reconoce `debit-dispatch:<entryKey>` como checkpoint propio. Sin eso, «Reintentar» del GM lo tomaría por un cambio ajeno.
4. Test `4-22`: hoy exige que se pierdan `slot` y flags. Cambia a exigir que se conserven (acuse de QA pedido en #21, pendiente).

**Viabilidad comprobada.** La composición #21 + #41 + #45, llevada sobre `develop@37c80d2` en un árbol descartable: 1024 tests de comercio, Ground, equipamiento, autoridad y copia de competencias; 1021 pasan. Los 3 restantes (9-01, 9-02, 9-03) fallan sólo porque ese árbol no incluía `assets/`. Los casos A–E dan el valor esperado. Parche de referencia, no entregable: `/mnt/project-files/st-audit/composicion-st-h1-sobre-develop-37c80d2.patch`.

## 4. H1-B — Arrastre del GM a la ficha
`importDroppedItem`, rama `objeto`: reemplaza la lista cerrada por la misma reconstrucción que ya usa `createCompetenceCopy` (`createItemTransferSnapshot` + `reconstructItemTransferData` con `stripTransientFlags` y `preserveProvenanceStats`, `_id` nuevo y `keepId`). Conserva lo que hoy hace a propósito: permiso de GM, revalidación previa, `type: "item"` → `"objeto"`, peso normalizado con `getItemUnitWeight`, valores por defecto de los campos ausentes, `equipado: false`. Sigue siendo una **copia**: el origen no se descuenta. Commit propio; depende del punto 3.1 y puede quitarse sin afectar H1-A.

## 5. Dependencias y ownership
- No depende de ST-H2 ni de LEDGER-AUTH-01 (#24). Con #24 hay conflicto de texto en `trade-transfer-service.js`: entra primero ST-H1 y #24 se recompone.
- **PICKUP-01 depende de 3.1.** Lo ideal es integrar ST-H1 completo antes de recoger.
- Archivos: `scripts/items/item-transfer-data.js`, `scripts/trade/trade-transfer-service.js`, `scripts/trade/trade-recovery-diagnosis.js` (A4); `scripts/sheets/actors/personaje-inventory-controller.js` (A2); tests `trade-transfer-{fidelity,conservation}-st-h1`, `trade-transfer-st-h1-qa`, `trade-transfer-phase4`, `trade-gm-recovery`, uno nuevo para H1-B, `tests/helpers/trade-item-double.mjs`, y los dobles de `phase4b-trade-adoption` y `trade-e2e-phase8`.

## 6. Tests y criterios de aceptación
- RED ya verificado: los 48 tests de #21 sobre `develop@37c80d2` dan 32 fallos y 16 pasan. Varios de esos fallos se deben a que faltan los campos nuevos y no a un defecto distinto: los defectos son los de §1.
- Se agregan: `debit-dispatch` con «Reintentar» del GM; relevo de GM entre `debit-dispatch` y el descuento; casos C y D a nivel de sesión (`runTradeExecution`), comprobando recibo, reservas y aviso; H1-B con `consumible`, `slots`, flags, efecto propio y origen heredado `type: "item"`.
- L1 `trade-*`, `item-transfer-data-g0`; L2 `ground-*`, `equipment-*`, `authority-*`, `competence*`, `personaje-*`; L3 CI sobre el SHA entregado.
- **Foundry (entorno QA, objetos descartables), obligatorio antes de cerrar:** (1) `keepId` rechaza un `_id` ya existente en el Actor; (2) `_stats.compendiumSource` sobrevive al alta; (3) comerciar un arma con `slot` y efecto propio entre dos jugadores, y equiparla sin GM; (4) comercio parcial y total con conteo; (5) poción arrastrada por el GM y luego usada; (6) recarga del GM principal durante un comercio.

## 7. Riesgos
- Sin comparación atómica en el servidor: una escritura ya enviada por un GM relevado no se cancela (ADR 0001).
- «Se aplicó pero la respuesta falló» está inyectado en tests; no se sabe con qué frecuencia ocurre en Foundry.
- Los objetos ya comerciados sin `slot` o flags no se reparan solos: no hay fuente fiable.
- TRADE-LIM-01/02 siguen vigentes. Con H1-A habrá menos comercios retenidos por B y D, porque la reversión sí repone.

## 8. Fases
| Fase | Contenido | Horas (estimadas) |
| --- | --- | --- |
| 1 | H1-A: RED, composición y tests del delta | 1–1,5 |
| 2 | H1-B | 0,5 |
| 3 | Foundry (6 casos) | 1–1,5 |
| 4 | Correcciones de QA (una ronda) | 0,5–1 |

Total: 3–4,5 h de trabajo de Claude. No incluye la espera de Codex ni de Juan.
