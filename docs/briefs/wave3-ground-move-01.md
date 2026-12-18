# Brief — wave3/ground-move-01 (GROUND-MOVE-01: transporte de objetos del entorno)

RIESGO: CRÍTICO (estado persistente nuevo vinculado a Token y Actor, autoridad, recovery ante cambio de escena, borrado de Token, reinicio y concurrencia; cambio de esquema Ground) · OWNER: A3 (lidera) + A5 (sólo consumo de turno / integración con ATTR por interfaz) · RAMA: `wave3/ground-move-01` · BASE: `develop@ee7ed4d` (re-basar tras PICKUP-01 y ATTR-INTERACTION-01)
REVISIÓN PREVENTIVA CODEX: requerida (decisiones: dónde vive el vínculo, seguimiento del Token por posición persistida, política de interrupción configurable)

## Objetivo
Permitir que un personaje transporte un objeto Ground (no reposicionamiento libre): el jugador pide autorización, el GM elige el atributo y solicita la tirada (ATTR-INTERACTION-01), con resultado ≥ 7 el objeto queda vinculado al personaje y lo sigue sin entrar al inventario, hasta que lo suelta. El GM puede reposicionar objetos libremente sin tiradas.

## Alcance
Incluido: solicitud de transporte del jugador; autorización y elección de atributo por el GM; tirada vía ATTR (dificultad fija 7, `≥`); vínculo persistente personaje↔Ground; seguimiento de la posición persistida del Token; un objeto por personaje; soltar; reposicionamiento libre del GM; restricciones espaciales; reglas de turno en combate; persistencia ante desconexión, reconexión y reinicio; análisis de interrupción (cambio de escena, borrado de Token, muerte), concurrencia y recovery.
Excluido: penalizaciones automáticas de movimiento (el GM fija restricciones narrativas fuera del sistema); transporte entre escenas (el objeto no cambia de Scene); transporte de Q parcial de una pila; objetos dentro del inventario; Item Piles.

## Estado real (develop@ee7ed4d)
- `GroundLifecycleService.updateGroundPublicState` acepta `position` sólo en `ACTIVE` (`ground-lifecycle-service.js:169–185`), con escritura Authority → Public por `persistAtBoundary` en cola por Scene (R8).
- El esquema Ground es estricto: campos exactos de Authority (`ground-schema.js:27–30`) y `GROUND_SCHEMA_VERSION = 1` (`:3`). Agregar el vínculo exige versión de esquema nueva o un registro separado.
- Movimiento de Token: decisiones con `_source` (`combat/token-position.js`, ADR 0002); colisión con `Token#checkCollision` desde la posición persistida (`turn-system.js:1090–1123`); en combate, `validateTurnMovement` (`turn-system.js:1125–…`). Foundry impide a los jugadores atravesar muros con su Token.
- Muerte: `states/death-engine.js` (estado `dead`/`defeated`, PV ≤ 0).

## Decisiones técnicas MASTER (para revisión preventiva)
- **D-GM-1 Fuente única del vínculo:** el registro de Authority del Ground. `GROUND_SCHEMA_VERSION = 2` agrega el campo obligatorio `carry: null | { actorUuid, tokenUuid, sceneId, since, operationId, lastValidPosition }`. El lector acepta v1 (se interpreta `carry: null`) y escribe siempre v2 al mutar; sin migración masiva previa (la promoción es perezosa y validada). La proyección pública agrega `carried: bool` (para el render y para ocultar «Recoger»); `pickupEnabled` se fuerza a `false` mientras `carried`.
- **D-GM-2 Unicidad por personaje sin segundo registro:** no se escribe nada en el Actor. «Un objeto por personaje» se verifica escaneando los registros Authority de todas las Scenes (`carry.actorUuid`) dentro de una clave de serialización del TC por Actor (`serializationKey: "ground-carry:<actorUuid>"`). Así no hay dos documentos que reconciliar.
- **D-GM-3 Seguimiento por posición persistida, no por animación:** el Primary escucha `updateToken` y, si cambia `x`/`y` de `_source` del Token portador, encola `ground.carry-follow` con la posición derivada de `persistedPosition` (ADR 0002): mismo punto relativo que al iniciar el transporte (por defecto, el centro del Token). Idempotente: la posición objetivo se recalcula desde el Token cada vez; coalescencia por `groundId` (sólo se aplica la última). No usa animación ni `x`/`y` preparados.
- **D-GM-4 Restricciones espaciales:** mientras se transporta, el objeto ocupa la posición del Token, que ya fue validada por Foundry (muros para jugadores) y por MtRol en combate (`validateTurnMovement`); no se agrega otra validación de colisión para el objeto. El reposicionamiento libre del GM valida sólo los límites de la Scene (`scene.dimensions.sceneRect`); el GM puede ubicar objetos detrás de muros como cualquier documento. Soltar usa la posición persistida del Token (siempre válida). Si Dirección entiende «respetar muros» también para el reposicionamiento del GM, se agrega `checkCollision` desde la última posición del objeto como validación opcional (no cambia el modelo).

## Invariantes
- GM-INV-1: un Ground tiene a lo sumo un portador; un Actor porta a lo sumo un Ground (en todas las Scenes).
- GM-INV-2: transportar no cambia identidad (`groundId`), cantidad, snapshot ni procedencia del Ground; sólo `position`, `carry`, `carried`/`pickupEnabled` públicos y evidencia.
- GM-INV-3: un objeto transportado nunca está en el inventario ni es recogible por otro personaje.
- GM-INV-4: el vínculo sobrevive a desconexión, reconexión y reinicio (persistido en Scene flags); el seguimiento se reconcilia al arrancar (posición = posición persistida actual del Token).
- GM-INV-5: un intento inicial en combate consume el turno sea cual sea el resultado; transportar en turnos siguientes y soltar no consumen.
- GM-INV-6: no se tira de nuevo mientras se transporta; nada en el seguimiento lanza tiradas.
- GM-INV-7: toda escritura en el Primary con scope vigente (ADR 0001, R8).
- GM-INV-8: el reposicionamiento del GM nunca requiere tirada ni consume turno.

## Contrato

### Flujo de solicitud y autorización
1. Jugador (OWNER del personaje, Token adyacente al Ground: misma función `isGroundWithinReach` de PICKUP-01) → `ground.carry-request` `{ sceneId, groundId, actorUuid, tokenUuid }`. Validación: Ground `ACTIVE`, visible para el jugador, `carry === null`; el Actor no porta otro objeto; en combate, es su turno y `claimTurnAction` (`operationId = ground.carry:<tx>`) — el claim reserva el turno para el intento.
   Persistencia: receipt `ground.carry` en la Scene + `recoveryEvidence` en Authority (`carryRequest: { tx, actorUuid, status: "awaiting-gm" }`), sin cambiar lifecycle (el objeto sigue `ACTIVE`, recogible no: `pickupEnabled` público → false mientras haya una solicitud pendiente, para evitar que otro lo recoja durante la autorización).
2. GM recibe la solicitud (tarjeta susurrada) y elige: **rechazar** (`ground.carry-decide { tx, decision: "reject" }` → se restaura `pickupEnabled`, se libera el claim sin consumir: el intento no se produjo) o **solicitar tirada** (`decision: "roll", attribute` ∈ los nueve atributos).
3. «Solicitar tirada» crea la solicitud con `createAttributeRequest({ kind: "individual", participants: [{ actorUuid, attribute }], difficulty: 7, reactive: false, turnPolicy: { consumesTurn: true, consumesTurnOnFailure: true }, origin: { kind: "ground-carry", ref: tx } })`. En combate la API de turno ya tiene el claim de este intento: el servicio ATTR recibe `turnOperationId` de origen para reutilizarlo en lugar de un claim nuevo (extensión mínima de la interfaz ATTR: campo opcional `turnOperationId` en `createAttributeRequest`).
4. Handler de resultado `registerAttributeRequestOutcomeHandler("ground-carry", …)`: éxito (`total ≥ 7`) → `ground.carry-start` interno; fracaso o cierre/cancelación → se restaura `pickupEnabled`; en ambos casos el turno queda consumido (política `always`) si estaba en combate. Idempotente por `requestId`/`tx`.

### Inicio del transporte (`carry-start`, Primary, TC por Scene, `serializationKey` por Actor)
Checkpoints: `carry-validated` (Ground `ACTIVE`, sin `carry`, Actor sin otro transporte, Token existe en la Scene) → `carry-linked` (`updateAuthority({ carry: {...}, position: posiciónDelToken })` + proyección pública `carried: true`, `pickupEnabled: false`, `position`) → completar. Si al llegar el resultado la validación falla (otro lo recogió, el Token ya no está): no se vincula, se informa al jugador; el turno queda consumido igual (el intento existió, GM-INV-5).

### Seguimiento (`carry-follow`)
- Hook `updateToken` en el Primary (sólo si cambian `x`/`y`/`elevation` de `_source`): busca Ground con `carry.tokenUuid === token.uuid` en la Scene del Token (índice en memoria reconstruido desde las proyecciones, verificado contra Authority antes de escribir).
- Escritura: `updateAuthority({ position, carry.lastValidPosition: position })` y publicación (`updateGroundPublicState` extendido para Ground `carried`). Sin TC por evento (no es destructivo y es idempotente por valor); errores → log y reintento en el siguiente movimiento o en el recovery.
- Coalescencia: si llegan varios movimientos mientras una escritura está en cola, sólo se escribe la última posición.

### Soltar (`ground.carry-drop`)
Jugador (OWNER) o GM. Escritura: `carry: null`, `position` = posición persistida actual del Token (o `lastValidPosition` si el Token no existe), proyección `carried: false`, `pickupEnabled` restaurado. No consume turno. Idempotente: soltar un objeto ya soltado devuelve el estado actual.

### Reposicionamiento del GM (`ground.reposition`)
GM. `{ sceneId, groundId, position }`, validación D-GM-4. Si el objeto está transportado: primero suelta (rompe el vínculo) y luego reposiciona; el jugador recibe aviso. Sin tirada, sin turno.

### Interrupciones (pregunta abierta 2; política configurable)
Setting `mtrol.groundCarryInterruptionPolicy` ∈ { `drop-at-last-position` (propuesta MASTER, valor provisional), `suspend` }. Un único manejador `handleCarryInterruption(ground, cause)` aplica la política; el resto del diseño no cambia con la respuesta.
| Evento | Detección (Primary) | `drop-at-last-position` | `suspend` |
| --- | --- | --- | --- |
| Token portador eliminado (incluye «cambio de escena» del personaje: en Foundry el Token de la Scene original se elimina o deja de existir) | `deleteToken`; al arrancar, `carry.tokenUuid` sin documento | soltar en `lastValidPosition` | `carry.status = "suspended"`: el objeto queda en `lastValidPosition`, sigue vinculado y no recogible; el GM lo resuelve (soltar o reposicionar) |
| Personaje muerto o incapacitado | `updateActor` con transición a muerto (`death-engine.js`) | soltar en la posición persistida del Token | `suspend` (igual que arriba) |
| Actor eliminado | `deleteActor`; al arrancar | soltar | soltar (no hay a quién reanudar) |
| Scene del Ground eliminada | `deleteScene` | el Ground desaparece con la Scene (como hoy); no hay vínculo que limpiar en otro documento (D-GM-2) | ídem |
| Token portador movido a otra Scene sin borrar el original (dos Tokens del mismo Actor) | el vínculo es al `tokenUuid`, no al Actor | sigue al Token original | ídem |

### Concurrencia
- Dos solicitudes sobre el mismo Ground: la segunda se rechaza en `carry-request` (`GROUND_CARRY_BUSY`) porque `carryRequest` pendiente o `carry` no nulo.
- Pickup vs transporte: `pickupEnabled` público en `false` desde la solicitud; además `prepare` del pickup rechaza Ground con `carry` o `carryRequest` pendiente (cambio de una condición en `ground-pickup-service.js`, A3).
- Mismo Actor, dos objetos: `serializationKey` por Actor + escaneo D-GM-2 → `GROUND_CARRY_ALREADY_CARRYING`.
- Seguimiento concurrente con soltar o reposicionar: todas las escrituras pasan por la cola por Scene del repositorio; `carry-follow` relee Authority dentro de la cola y no escribe si `carry` ya es nulo o cambió de `operationId`.
- Relevo de Primary durante cualquier paso: fencing R8; el nuevo Primary reconcilia en el recovery.

### Recovery (paso `ground-carry` vía `registerRecoveryStep`, más receipts `ground.carry` en `GROUND_RECOVERABLE_COMMANDS`)
- Receipts `ground.carry` incompletos: según checkpoint — antes de `carry-linked`: si la solicitud ATTR tiene `outcome` → re-ejecutar el handler; si no, la solicitud sigue viva (no se cancela por reinicio); después de `carry-linked`: completar.
- Para cada Ground con `carry` activo: Token existe → posición = posición persistida del Token (reconciliación del seguimiento); Token no existe → `handleCarryInterruption`.
- `carryRequest` pendiente sin solicitud ATTR ni decisión del GM: se mantiene (la tarjeta del GM se re-publica de forma idempotente).

## Dependencias
- PICKUP-01 integrado (`isGroundWithinReach`, recovery por comando, interactividad del renderer, condición de exclusión en el pickup).
- ATTR-INTERACTION-01 integrado (`createAttributeRequest`, outbox; extensión `turnOperationId`).
- W3-INFRA (API de turno, `registerRecoveryStep`).
- MIG-150: lectura v1/v2 del esquema Ground y decisión de promoción perezosa vs en lote.
- No depende de LEDGER-AUTH-01 (no reserva capacidad: el objeto no cambia de dueño). Sí debe coexistir con reservas `ground-pickup` (exclusión por lifecycle/`carry`).

## Ownership (lista cerrada)
| Archivo | Agente |
| --- | --- |
| `scripts/ground/ground-schema.js` (v2, `carry`, `carried` público) | A3 |
| `scripts/ground/ground-repository.js` (lectura v1/v2) | A3 |
| `scripts/ground/ground-lifecycle-service.js` (`linkCarry`, `followCarry`, `releaseCarry`, `repositionGround`) | A3 |
| `scripts/ground/ground-carry-service.js` (nuevo: solicitud, decisión, handler ATTR, interrupciones, recovery) | A3 |
| `scripts/ground/ground-carry-hooks.js` (nuevo: `updateToken`, `deleteToken`, `updateActor`, `deleteActor`) | A3 |
| `scripts/runtime/ground-commands.js` (comandos `ground.carry-*`, `ground.reposition`, recuperables) | A3 |
| `scripts/ground/ground-pickup-service.js` (exclusión por `carry`) | A3 |
| `scripts/ground/ground-canvas-renderer.js` (indicador `carried`) | A3 |
| `scripts/interactions/attribute-request-service.js` (campo opcional `turnOperationId`) | A5 (pedido por handoff; ~10 líneas) |
| `scripts/core/init.js` (registro de hooks y setting) | A6 delegado a A3 |
| `tests/ground-carry-*.test.mjs` | A3 |

## Riesgos y escenarios adversariales
1. Carga de escritura por seguimiento: cada paso del Token produce una escritura Authority + Public en la Scene; mitigado por coalescencia; medir en runtime con 5 tokens portando.
2. Movimiento del Token rechazado o revertido (rollback de movimiento R6): el seguimiento usa `_source` después del `updateToken` confirmado; un rollback produce otro `updateToken` que el seguimiento aplica igual (idempotente por valor).
3. Primary sin la Scene renderizada: el seguimiento no usa canvas (sólo documentos), así que funciona; la validación de colisión del movimiento de MtRol en combate sí depende del canvas (GM-H1).
4. Tokens no vinculados (synthetic): el vínculo es al `tokenUuid`; el Actor del portador es el `actor` del Token (`actorUuid` del ActorDelta). Igual que PICKUP: sólo Actors vinculados en 1.5.x (rechazo explícito `GROUND_CARRY_SYNTHETIC_UNSUPPORTED`).
5. Promoción v1→v2 con registros corruptos: se rechaza la escritura y se informa RR, nunca se reescribe sin validar.
6. GM cambia la política de interrupción con objetos suspendidos: la política vigente se aplica sólo a interrupciones nuevas; los suspendidos se resuelven manualmente.

## Criterios de aceptación
1. Flujo completo: solicitud → tirada ≥ 7 → vínculo → seguimiento en 10 movimientos → soltar; identidad, cantidad y snapshot idénticos.
2. Tirada < 7, rechazo del GM, cancelación de la solicitud: sin vínculo; en combate el intento consume el turno salvo el rechazo del GM antes de la tirada.
3. Turnos siguientes con el objeto: movimiento sin tiradas ni consumo; soltar sin consumo.
4. GM-INV-1 bajo concurrencia (dos personajes, un objeto; un personaje, dos objetos; pickup vs transporte).
5. Reinicio del Primary con objetos transportados: posiciones reconciliadas con los Tokens.
6. Cada fila de la tabla de interrupciones con ambas políticas.
7. Esquema v1 legible; v2 validado; G3B.1/PICKUP sin regresión.
8. Fault injection de relevo en cada escritura.

## Tests (RED primero)
`tests/ground-carry-schema.test.mjs` (v1/v2), `tests/ground-carry-flow.test.mjs`, `tests/ground-carry-follow.test.mjs` (posición persistida vs animada, coalescencia, rollback de movimiento), `tests/ground-carry-interruptions.test.mjs` (ambas políticas), `tests/ground-carry-concurrency.test.mjs`, `tests/ground-carry-recovery.test.mjs`, `tests/ground-carry-turns.test.mjs`.
L2: `ground-*`, `attr-request-*`, `turn-*`, `authority-*`, `recovery-*`, `combat-movement*`.
Runtime Foundry: transporte con un jugador fuera y dentro de combate; seguimiento con la pestaña oculta (animación detenida, ADR 0002); borrado del Token portador; muerte del portador; recarga del Primary transportando; dos jugadores pidiendo el mismo objeto; GM reposiciona un objeto transportado.

## Estimación
4 dA + 2 rondas + runtime (confianza B). La propuesta de alcance (opción A del plan) lo ubica en 1.5.1; decide Dirección.

## Preguntas abiertas a Dirección
1. «Consumir el turno» (avanzar vs agotar): API compartida, ambos modos.
2. Objeto transportado ante cambio de escena, borrado del Token o muerte del personaje. Propuesta MASTER: soltarlo en la última posición válida (`drop-at-last-position`). Alternativa soportada: `suspend` (vinculado, inmóvil y no recogible hasta que el GM lo resuelva). El valor provisional es la propuesta hasta la decisión.

## Hallazgos
| ID | Sev. | Tipo | Evidencia | Impacto | Módulos | Corrección | Esfuerzo | ¿Bloquea? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GM-H1 | P3 | M | `turn-system.js:1090–1123` `movementCollides`: devuelve `false` si `tokenDocument.object` no existe (el Primary no tiene esa Scene renderizada) o si `checkCollision` lanza | En combate, la validación de muros de MtRol es fail-open en el Primary si no ve la Scene; Foundry sigue bloqueando a los jugadores en su cliente, así que el impacto es acotado | combat (movimiento) | Registrar el caso; opcional: validar con la geometría de muros de la Scene sin depender del canvas, o rechazar con motivo explícito | 0,5 dA (A5, tarea aparte) | No |
| GM-H2 | P3 | P | `ground-schema.js:27–30` exige campos exactos y `schemaVersion` 1 (`:3`, `:107–110`) | Cualquier estado nuevo de Ground (transporte) obliga a versionar el esquema y a leer v1 y v2 | ground, MIG-150 | v2 con lectura retrocompatible (D-GM-1) | dentro de GROUND-MOVE | Sí, a GROUND-MOVE-01 (resuelto en el alcance) |
