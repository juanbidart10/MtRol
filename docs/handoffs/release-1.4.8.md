# Handoff — v1.4.8 (compatibilidad legacy y pasivas)

`system.json` sigue en 1.4.7: el cambio de versión espera la autorización de Juan. Las pruebas automáticas usan dobles de Foundry; **no** son evidencia de runtime. Protocolo: `docs/runtime/release-1.4.8-qa-protocol.md`.

## 0. R2 — HUD-148-01 (QA incremental de R07)

```
TASK: MTROL-1.4.8
REVISION: R2
BASE_SHA: be4ffa30c280093d8a913c7e53eba0ab42fb041e
HEAD_SHA: el del PR #85
STATUS: READY_FOR_INCREMENTAL_QA
DELTA:
- scripts/ui/hud.js:resolveActionHudActor. Con varios tokens, o uno sin Actor, el HUD caía en el personaje asignado.
  Ahora: cero tokens → asignado; uno → sólo ese Actor o ninguno; dos o más → ninguno.
- tests/release-148-hud-selection.test.mjs (RED bb58b92: 10 de 20 fallan → GREEN 20/20).
CONTRACTS: sin cambios en pasivas, combate, inventario, autoridad, recibos ni recovery.
RISKS: sin Actor activo el HUD no consume la tecla. Los números 1–0 llegan entonces a la barra de macros
  de Foundry, como siempre que el HUD no aplica.
NEXT: repetir R07 en Foundry.
```

Repetición de R07: con un personaje asignado, 1) sin tokens, el HUD muestra al asignado; 2) seleccionar K → K; 3) sumar P con Shift → HUD sin Actor, y ni el clic ni los atajos gastan MP, consumen la acción o crean mensajes de K, P o el asignado; 4) tres tokens → igual; 5) dejar sólo P → P; 6) un token sin Actor o ajeno → HUD sin Actor. Repetir con un asignado `character` y sin asignado. Vaciar antes la barra de macros o anotar qué contiene.

## 1. Causas raíz

| Id | Causa | Dónde |
| --- | --- | --- |
| HUD-LEGACY-01 | `resolveActionHudActor` aceptaba sólo `type === "personaje"`. `character` usa el mismo DataModel y la misma ficha: no hacen falta adaptadores. | `scripts/ui/hud.js` |
| PASSIVE-02/03 (Orco, Gnomo) | En `@atributos.x` el ×1,5 se aplicaba al bonificador dentro de los datos de la fórmula. El dado quedaba afuera y no había redondeo: 8 + 7,5 + 18 = 33,5 en lugar de 37. La Forja (`@atributosTirada.x`) ya estaba bien. | `scripts/effects/effect-handlers.js`, `scripts/actions/action-damage-engine.js` |
| PASSIVE-01 (Inquebrantable) | La cuenta y el orden ya eran correctos. La reducción se perdía si el GM miraba otro combate, porque se consultaba el combate visible y no el de la acción. | `resolveAuthorizedDamageMitigation` |
| ACTOR-AUDIT-01 | Un token no vinculado comparte `id` con su base y sus hermanos. Varias comparaciones aceptaban `id` **o** `uuid`. | ver §2 |

## 2. Matriz de auditoría de actores

Regla única nueva: `scripts/actors/actor-identity.js`. Manda el `uuid`; un token no vinculado nunca coincide por `id` con otro. El Actor base conserva la coincidencia por `id`, porque su ficha puede manejar a su token.

| Archivo | Función | Restricción | Clasificación | Impacto | Corrección | Test |
| --- | --- | --- | --- | --- | --- | --- |
| `ui/hud.js` | `resolveActionHudActor` | sólo `personaje` | Incompatibilidad confirmada | HUD inutilizable en `character` | `isMtrolActor` | legacy-identity 1–2 |
| `ui/hud/action-hud-actions.js` | `isActorActiveTurn` | id o uuid | Incompatibilidad confirmada | un token hermano podía finalizar el turno desde el HUD | `representsActor` | 7 |
| `combat/turn-system.js` | `getCombatantForActor`, `getActionGuard`, `getPrepareGuard`, cierre de acción | id o uuid | Incompatibilidad confirmada | un hermano actuaba en turno ajeno | uuid primero, `representsActor` | 6 |
| `actions/action-engine.js`, `actions/opposition-policy.js`, `items/shield-wear-engine.js` | oposición, respuesta, movimiento de reacción, escudo | id o uuid | Incompatibilidad confirmada | un hermano respondía por el atacado y podía pagar su MP | `isPendingActionTarget` | 4–5 |
| `actors/actor-resource-service.js` | `getActorResourceTransaction` | leía el Actor base | Incompatibilidad confirmada | sin combate, un reembolso de MP no encontraba su recibo | `getActorByUuidSync` | 8 |
| `combat/special-ability-service.js` | `resolveEmbeddedItem` | uuid absoluto del base | Incompatibilidad confirmada | el token perdía la Habilidad Especial y su bloqueo | misma referencia por id de Item | 9 |
| `combat/turn-tracker-adapter.js` | botón de movimiento concedido | sólo Actor de mundo | Incompatibilidad confirmada | el dueño no veía el botón | `getActorByUuidSync` | runtime |
| Ficha, iniciativa, atributos, competencias, Forja, inventario, equipo, consumibles, comercio, Dharma/Karma, raza, Despertares, estados, sockets, autoridad GM | — | uuid o documento directo; los dos tipos | Compatible | — | — | suite |
| `sheets/actors/personaje-item-drag-policy.js` | `classifyItemDropData` | arrastre interno sólo en la misma ficha | Restricción intencional | igual para los dos tipos | — | suite |
| `runtime/ground-commands.js` | origen de Ground | rechaza tokens no vinculados | Restricción intencional | no pueden soltar objetos al suelo | Ground, 1.5 | — |
| `core/item-data-repair.js` | reparación | no repara sintéticos | Restricción intencional | los informa | — | suite |
| `actions/action-engine.js`, `combat/follow-up-policy.js`, efectos visuales | `getActiveTokens()[0]` desde el Actor base | primer token | Riesgo potencial | podría elegir un token no vinculado | verificar en runtime | R08 |
| `items/equipment-engine.js` | recuperación de equipo | no compara `receipt.actorUuid` | Riesgo potencial | un token podría heredar un recibo interrumpido del base | verificar en runtime; no se tocó recovery | — |
| Migraciones | sólo `game.actors` | tokens no vinculados sin migrar | Riesgo potencial | datos propios del token quedan como estaban | decisión aparte | — |
| `ui/hud/action-hud-storage.js` | ranuras por `actor.id` | compartidas entre tokens del mismo base | Requiere decisión funcional | sólo configuración visual | se dejó igual | — |

## 3. Canal de daño

Antes: el ×1,5 se aplicaba al bonificador dentro de la fórmula → tirada → críticos → orbes → armadura → Inquebrantable (según el combate visible) → HP.

Ahora, orden exacto:

1. Fórmula del Item, más los modificadores del GM.
2. Pasivas activas (raza y un Despertar, sin duplicar por id técnico). Si una multiplica un atributo escrito como `1d10 + @atributos.x`, ese dado se etiqueta como dado del atributo.
3. Una sola tirada.
4. Pifia (2 en d10): total 0 y termina. Crítico (1 en d10): la cadena reemplaza a ese 1, con multiplicadores ×2, ×3…
5. Atributo: `floor((dado con su cadena + bonificador) × 1,5)`. Un crítico de otro dado o de un arma no se multiplica.
6. Suma de armas, otros dados, otros atributos y modificadores, sin multiplicar.
7. Orbes ofensivos.
8. Localización → armadura y durabilidad.
9. Inquebrantable: `max(0, restante − Resistencia × 2)`, una vez por transacción y sin tirada.
10. HP y efectos posteriores al daño.

No hay contradicción con las reglas vigentes de críticos y pifias, y no se agregan tiradas.

## 4. Contrato del multiplicador de atributo

- `bindLegacyAttributeDice(formula, atributos)` es pura. A cada atributo multiplicado le asigna, en este orden: el d10 escrito justo antes; el primer d10 libre que no acompañe a otro atributo; el primer d10 libre. De `2d10` toma uno. Un dado sirve a un solo atributo.
- **Decisión de Juan (28/12/2026):** en una fórmula dudosa se multiplica el primer d10 y el bonificador. `2d10 + @atributos.aura` = `floor((primer d10 + Aura) × 1,5)` + segundo d10. En `1d10 + @atributos.fuerza + @atributos.aura` el dado acompaña al atributo con pasiva; si la tienen los dos, al primero escrito.
- El d10 con nombre (`1d10[Espada]`), las restas y las multiplicaciones no se asignan.
- Si no puede asignarlo, se multiplica sólo el bonificador, con redondeo hacia abajo.
- Fuera de una pasiva activa, la fórmula se tira igual que antes. No cambia lo guardado en el Item.
- Una fórmula con números escritos a mano (`1d10 + 5`) no menciona el atributo: ninguna pasiva puede reconocerlo.
- Con dos pasivas distintas sobre el mismo atributo se acumula y se redondea una vez; raza y Despertar iguales cuentan una vez (regla que ya existía).
- Inquebrantable cubre todo daño que pasa por `damage.apply`. No la aplican los costos de MP, los cambios manuales de HP ni la curación. Nadie usa hoy `mitigationPolicy: "none"` y no hay daño periódico ni «verdadero» implementado.

## 5. Tarjeta

`rollCard.attributeAdjustments` suma `die`, `bonus` y `multiplier`; `rollCard.received` guarda el desglose del objetivo y se **muestra** sólo al GM y al dueño. Va en el texto emergente, sin tarjetas nuevas. Como cualquier flag de mensaje, un jugador con la consola abierta puede leerlo; el estado del combate ya exponía esos mismos números.

## 6. Pruebas

- RED `test(v1.4.8): RED…`: 39 de 81 fallan sobre el código de `develop`.
- GREEN: las 81 pasan, más las que se agregaron después (reconocimiento de fórmulas y tarjeta).
- Pruebas anteriores actualizadas, sólo por la regla nueva: `effect-resolver-foundation` (4,5 → 4), `effect-damage-pipeline` (×1,5 en el dado y no en los datos), `forge-e4b` (15 → 14, 2,5 → 3, 20,5 → 20, 11,25 → 11, 7,5 → 7 y campos nuevos del desglose).

| Área | Suite |
| --- | --- |
| HUD, identidad, oposición, turno, recibos | `release-148-legacy-identity` |
| Orco, Gnomo, Despertares, críticos, contraataque, Inquebrantable | `release-148-passives` |
| Tarjeta y privacidad | `premium-chat-cards` |
| Dos fórmulas de daño de la Forja | `forge-e4b-component-multiplier` |

## 7. Hallazgos de consola

| Hallazgo | Evaluación |
| --- | --- |
| Ground: «Scene mismatch en receipts Ground» | Defecto aparte, sale de `ground-receipt-scope.js`: el recibo dice una escena y se lee desde otra (compatible con una escena duplicada o importada). No toca HUD ni pasivas. No borrar recibos. Tratar en 1.5. |
| `race-identity-v1`: 20 nombres desconocidos | Esos actores quedan sin `raceId` y **no tienen pasiva racial**. El GM debe asignarles la raza. No hay cambio de código. |
| `competency-technical-id-v1` | Afecta a `@competencias.x`, no a `@atributos.x` ni a estas pasivas. |
| `-=overheadCost` | El sistema no escribe esa clave; sólo la busca el diagnóstico (`core/debug.js`). Origen externo o dato viejo. |

## 8. Riesgos y decisiones pendientes

1. Fórmulas dudosas: resuelto por Juan, ver §4.
2. Orco e Inquebrantable exigen combate y Gnomo no: regla anterior, sin cambios.
3. El Actor base y su token no vinculado siguen coincidiendo por `id` en turno y respuesta, para no dejar afuera a quien juega desde la ficha base.
4. Subir `system.json` a 1.4.8.

**Reversión:** revertir el merge del PR. No hay migraciones ni datos nuevos obligatorios; las tarjetas ya creadas se siguen leyendo.
