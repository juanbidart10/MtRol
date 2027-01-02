# Contrato PICKUP-01 (R5): recoger objetos del suelo

- Orden: V150-GROUND-01, Fase 2 (Dirección, 30/12/2026). Riesgo: CRÍTICO.
- `BASE_SHA`: `develop@37c80d2bc6154149a8937239a42000910f9de059`.
- Estado: `APPROVED_BY_DIRECTION` (30/12/2026, con las opciones recomendadas G-1 a G-8). Falta el dictamen preventivo de Codex. G3B1-CERT-01 corrida: PARTIAL, sin pérdidas ni duplicaciones. **Nada de esto está implementado.**
- Reemplaza, para la v1.5.0, a `wave3-pickup-01.md` (PR #16, base `ee7ed4d`). Conserva de esa revisión lo que Codex ya había aceptado (V1-01, PK-01, PK-03, oráculo de P8, extensión de recovery) y cambia el punto que no tenía dictamen (PK-D01).

## 1. Objetivo y límites
Un personaje recoge un objeto del escenario: una sola transacción, resuelta por el GM Primary, sin duplicar ni perder.

Dentro: objetos con cantidad 1, modalidad normal, acción sobre el escenario, arrastre a la ficha, GM en nombre de un personaje, turno en combate, recuperación.

Fuera: cantidades parciales, transporte físico, reparación de objetos dañados, apilado automático, muros y elevación, cuadrículas hexagonales o sin cuadrícula, Item Piles. La modalidad especial (autorización + tirada) depende de ATTR-INTERACTION-01, que no existe en `develop` (sólo su parte pura, #18).

No se crea otro motor de inventario, no se cambia el esquema Ground v1 ni el cálculo de peso, y el final de turno usa el camino de «Finalizar turno» sin cambiar reglas de combate.

## 2. Qué hay y qué falta
| Pieza | Estado en `37c80d2` | Uso |
| --- | --- | --- |
| Registro Ground, ciclo de vida, reparación y recovery (`scripts/ground/`, `ground-commands.js`) | Existe; `PICKUP_PENDING` ya es legal en v1 | Se extiende |
| `item-transfer-data.js` | Existe, conserva datos, efectos y orígenes | Se usa; faltan las opciones que trae ST-H1 |
| TransactionCoordinator, receipts, ledger, `GROUND_RECOVERABLE_COMMANDS` | Existen | Se usan |
| `pickup-eligibility.js` (PR #19, `9ebbb94`) | Puro, probado, sin conectar; compone limpio con develop | Se reimplanta en la rama nueva |
| Imagen del objeto en el escenario | Existe (`ground-canvas-renderer.js`), no interactiva | Se vuelve interactiva |
| `mt-tooltip.js`, `.mt-ui` | Existen | Tooltip y menú |
| Consumo de turno por otra acción | No existe | Fase 4 |
| `SharedReservationLedger` con ámbito del Primary hasta la escritura | No: `#mutate` no pasa `authority`; la carrera se reprodujo en `37c80d2` | Requisito (LEDGER-AUTH-01, sólo la parte del ledger) |

## 3. Interacción
1. **Imagen:** la del objeto, como hoy. En modo `GENERIC` u oculto se mantiene la genérica.
2. **Pasar el cursor:** tooltip de `.mt-ui` con lo autorizado (§4).
3. **Clic derecho:** menú con «Recoger». Usa el personaje del Token controlado; si hay varios, pide elegir. Los objetos sin permiso de recogida muestran el motivo.
4. **Arrastrar a la ficha o al inventario:** clic izquierdo abre una tarjeta breve con un asa arrastrable (`{ type: "MtrolGround", sceneId, groundId }`). La ficha 1.4.6 (`personaje-sheet.js:829`) sólo atiende `type: "Item"`: necesita un despacho mínimo que llame al adaptador, sin lógica en la hoja.
5. **GM:** «Recoger para…», y «Permitir / no permitir recoger».
6. Los sprites interactivos usan una zona limitada a la imagen y nunca tapan Tokens ni controles.

Ninguna entrada escribe: todas mandan la misma intención.

## 4. Información autorizada
La proyección pública no contiene nombre ni descripción. Para el tooltip:

| Alternativa | Consecuencia |
| --- | --- |
| **A (recomendada):** comando de lectura `ground.describe`, resuelto por el Primary, con respuesta filtrada | Sin cambio de esquema; el filtro vive en un solo lugar |
| B: leer el registro de autoridad en el cliente | Rompe el contrato de lector público |
| C: esquema Ground v2 con nombre público | Obliga a migrar y corta la compatibilidad hacia atrás |

Respuesta para `REVEALED`: nombre, tipo, imagen, y si se puede recoger. Para `HIDDEN`: «Objeto desconocido». Para `INVISIBLE`: rechazo. Nunca: id del dueño, uuid de origen, efectos, notas ni flags. Se guarda en memoria por `groundId` y se descarta al cambiar la proyección. Límite conocido: es privacidad de interfaz (Nivel 1, decisión del 12/09/2026), no cifrado; un usuario técnico puede leer los flags de la escena.

## 5. Comando
`ground.pickup`, socket `mtrolGroundPickup`, receipt en la escena. Carga exacta: `{ sceneId, groundId, targetActorUuid, targetTokenUuid|null }`; `transactionId` en el sobre.

Validación (Primary, sobre documentos vigentes, en este orden):
1. Emisor real del socket; GM, u OWNER del personaje destino. El emisor tiene esa escena abierta.
2. Destino: `personaje` del mundo, no sintético, no pila de Item Piles.
3. Par Ground `MATCHED`, `ACTIVE`, cantidad 1. Jugador: `REVEALED`. GM: `REVEALED` o `HIDDEN`.
4. Permiso de recogida vigente (§6).
5. Token del personaje en la escena; ambiguo → pedir elección.
6. Distancia: misma casilla o adyacente, con diagonales, desde la posición persistida del Token y todas sus casillas. Vale también para el GM.
7. En combate activo: el personaje debe ser el combatiente en turno.
8. Peso: se conserva la regla vigente (`puedeCargarItem`): la capacidad limita el movimiento, no la adquisición. Recoger por encima del límite se permite y avisa.

Motivos al jugador: «El objeto ya no está disponible.», «Estás demasiado lejos del objeto.», «Solo podés recoger durante tu turno.», «Este objeto no se puede recoger todavía.»

## 6. Permiso de recogida
`pickupEnabled` por sí solo nunca habilita. Hace falta `true` **y** una evidencia:
- el receipt `ground.drop` completado que creó el objeto lleva `intendedPickupEnabled: true` y `pickupPolicyVersion: "1.5.0"`; o
- una decisión durable del GM (`flags.mtrol.groundPickupDecisions[groundId]`, atada a la huella del registro), escrita por `ground.set-pickup`.

Los objetos soltados antes de la 1.5.0 no se habilitan solos. El drop deja de publicar `pickupEnabled: false` fijo (PK-H1): lo toma de `prepared.intendedPickupEnabled ?? false`, de modo que los receipts viejos recuperan igual que hoy.

## 7. Transacción
| # | Checkpoint | Efecto |
| --- | --- | --- |
| 1 | `turn-claimed` | Sólo en combate: marca de turno |
| 2 | `capacity-reserved` | Reserva en el ledger: titular la escena, recurso el `groundId`, cantidad 1 |
| 3 | `pickup-pending` | `ACTIVE → PICKUP_PENDING`, con `transactionId` |
| 4 | `capacity-committing` | Reserva `COMMITTING` |
| 5 | `target-credit-dispatching` | Se registra el `_id` elegido antes y la huella esperada |
| 6 | `transfer-confirmed` | **Entrega** (abajo), probada por relectura |
| 7 | `capacity-committed` | Reserva `COMMITTED` |
| 8 | `turn-consumed` | Sólo en combate: finaliza el turno una vez |
| 9 | receipt completado, luego `audit-published` | Aviso discreto en el chat y registro para el GM |

### Entrega: el cambio respecto de R4
**Opción A (recomendada, condicionada a la sonda S1): un lote.** `foundry.documents.modifyBatch` envía en un solo pedido, en este orden, (1) crear el objeto en el personaje con `_id` fijo y `keepId`, y (2) actualizar la escena con el Ground `TOMBSTONED` y la proyección `INVISIBLE`. La documentación de Foundry v14 dice que si una operación se cancela o falla, no se aplica ninguna.
- Desaparece el estado intermedio con el objeto en dos lugares, y con él la reserva de creación de PK-D01.
- La duda se resuelve leyendo el Ground: `TOMBSTONED` por esta operación = entregado, aunque el jugador ya haya usado el objeto; `PICKUP_PENDING` y objeto ausente = no entregado, se reenvía el mismo lote.
- El lote se arma dentro de la cola de escritura del repositorio Ground y sale por `persistAtBoundary`, igual que hoy.
- Un corte del servidor a mitad del lote no está garantizado por la documentación. Por eso crear va primero: si queda el objeto con el Ground `PICKUP_PENDING`, el recovery sólo cierra el Ground.

**Opción B (respaldo): dos escrituras,** crear y después cerrar. Exige la primitiva «reserva de creación» de PK-D01 en el ledger. Se usa si S1 no confirma el lote en 14.365.

**Resultado de S1 (Foundry 14.365, 30/12/2026): se usa la opción B.** El lote no es todo o nada: si un hook `preUpdateScene` cancela la segunda operación, el objeto queda creado igual. Con una segunda operación inexistente, el error salta antes de enviar y no se crea nada. No se probó un rechazo del servidor (Foundry corrigió el dato inválido que se envió). Un `_id` repetido se rechaza sin pisar el objeto, y de eso depende el reintento seguro de B.
Donde §9 dice «reenvía el mismo lote», en B se reenvía la creación con el mismo `_id`; donde dice «sólo cierra el Ground», no cambia. La reserva de creación impide usar o mover el objeto hasta cerrar el Ground.

### Antes y después
Antes del checkpoint 5 todo fallo se deshace: Ground `ACTIVE`, reserva liberada, turno libre. Desde el 5 sólo se avanza o se retiene `RECOVERY_REQUIRED`; nunca se borra el objeto entregado ni se reactiva el Ground.

## 8. Garantías
- **PK-1 Conservación.** Unidades en el suelo + en tránsito + entregadas = 1 en todo momento.
- **PK-2 Ganador único.** Dos jugadores a la vez: cola del Primary, reserva única por `groundId` y huella del registro. Uno gana; el otro recibe «ya no está disponible» sin efectos.
- **PK-3 Idempotencia.** Repetir la misma operación devuelve el mismo resultado; mismo id con otra carga se rechaza.
- **PK-4 Fidelidad.** El objeto llega idéntico al guardado salvo `_id`, sellos de Foundry, marca de recogida, origen de efectos propios remapeado y estado equipado en falso. Incluye atributos, mejoras, durabilidad, efectos y flags de otros módulos.
- **PK-5 Autoridad.** Sólo escribe el Primary, revalidado en cada escritura, incluido el ledger.
- **PK-6 Confirmación.** La respuesta de Foundry no es prueba: decide la relectura.
- **PK-7 Interacción nula ante duda.** Con evidencia incompleta se retiene para el GM.
- **PK-8 Salida para el GM.** Toda retención debe tener una acción con evidencia. Hoy el drop cortado entre la reserva y la creación del Ground retiene el objeto sin salida automática (confirmado en Foundry: 15 cortes quedaron retenidos, siempre con el objeto en el inventario). El recibo vive en la escena y su comando no entra en el bloqueo de recursos del Actor (`resource.*`, `damage.*`, `orb.*`).

Límite declarado: hay exclusión local y recuperación durable, no exclusión en el servidor. Una escritura ya enviada por un GM que pierde la autoridad no se puede cancelar.

## 9. Fallos y recuperación
| Punto | Estado al cortar | Acción del nuevo Primary |
| --- | --- | --- |
| Antes de reservar | `ACTIVE` | Libera el turno; falla sin efectos |
| Tras reservar | `ACTIVE`, `RESERVED` | Libera reserva y turno |
| Tras `pickup-pending` | `PICKUP_PENDING` propio | Vuelve a `ACTIVE`, libera |
| Tras `COMMITTING` | `PICKUP_PENDING` | Vuelve a `ACTIVE`, `ROLLED_BACK` |
| Entrega sin confirmar, Ground `PICKUP_PENDING`, objeto ausente | — | Reenvía el mismo lote |
| Entrega sin confirmar, objeto presente y exacto | Ground `PICKUP_PENDING` | Sólo cierra el Ground |
| Entrega sin confirmar, objeto distinto | — | `RECOVERY_REQUIRED` |
| Ground `TOMBSTONED` | — | Completa reserva, turno y recibo |
| Turno ya avanzado | firma distinta | No avanza otra vez; la recogida vale |
| Respuesta perdida | completado | Mismo id → mismo resultado |
| Personaje borrado tras el despacho | — | `RECOVERY_REQUIRED` |
| Desconexión del jugador | — | No cancela; al volver ve el resultado |
| Reinicio de Foundry | último estado durable | Recorre los receipts `ground.pickup` de cada escena |

## 10. Compatibilidad
- **Comercio.** Un objeto en el suelo no es comerciable. Una vez entregado es un objeto normal. Drop, comercio y recogida comparten ledger. Depende de ST-H1 para que después no pierda datos al comerciarse, y porque agrega a la reconstrucción las opciones `preserveProvenanceStats` y `stripTransientFlags`.
- **Equipamiento.** Un objeto equipado no se puede soltar (regla vigente). Llega sin equipar y conserva su ranura permitida.
- **Consumibles.** ST-H2 no bloquea la recogida.
- **Item Piles.** Sin cambios: el veto del drop sigue y una pila no puede ser destino.
- **Vuelta a una versión anterior.** El esquema es v1; resolver antes las recogidas en curso.

## 11. Decisiones de juego
**Ya aprobadas (18 y 19/12), no se vuelven a preguntar:** cualquier jugador con un personaje que controla; GM por otros; una casilla; sin límites nuevos de peso; llega sin equipar; conserva todo; en combate sólo en turno propio y el éxito lo termina; un fallo no lo consume; un ganador; aviso si no está; registro GM y chat discreto; arrastre y menú; registros viejos no se habilitan solos.

**Decididas el 30/12/2026: rige la columna «Recomendado»:**
| ID | Pregunta | Recomendado | Alternativas |
| --- | --- | --- | --- |
| G-1 | Qué muestra el tooltip de un objeto visible | Nombre, tipo e imagen | Agregar descripción; sólo nombre |
| G-2 | Objetos nuevos | Recogibles desde que se sueltan | El GM habilita cada uno |
| G-3 | Objetos ya soltados | El GM los habilita uno por uno | Botón para toda la escena, con confirmación |
| G-4 | Recogida especial | v1.5.1, junto con las tiradas de atributo. Hasta entonces, el GM recoge por el jugador o habilita | Incluirla en 1.5.0 y sumar ATTR-INTERACTION-01 |
| G-5 | Muros y altura | No se consideran | Un muro que bloquea el paso impide recoger |
| G-6 | Escenas hexagonales o sin cuadrícula | Se rechaza con aviso | Medir distancia libre |
| G-7 | Sobrepeso | Se permite y avisa; rige la penalización actual de movimiento | Rechazar (contradice lo aprobado el 18/12) |
| G-8 | Pilas (cantidad mayor que 1) | Siguen sin poder soltarse hasta 1.5.1 | Soltar la pila entera como un bulto en 1.5.0 |

## 12. Archivos
Nuevos: `scripts/ground/pickup-eligibility.js` (de #19), `ground-pickup-service.js`, `ground-pickup-adapter.js`, `ground-describe-service.js`, `ground-audit-presenter.js`, plantilla y estilo de la tarjeta.
Cambian: `ground-commands.js`, `ground-lifecycle-service.js` (`beginPickup`, `cancelPickup`), `ground-repository.js` (escritura del par dentro de un lote), `ground-reconciliation-service.js`, `ground-canvas-renderer.js`, `ground-drop-adapter.js` (el GM Primary que suelta se despacha localmente, PK-H2), `shared-reservation-ledger.js`, `core/init.js`, `personaje-sheet.js` (sólo el despacho).
No cambian: `ground-schema.js`, `mtrol-carry-weight.js`, comercio, iniciativa, daño, tiradas.

## 13. Pruebas exigidas
RED primero. Unidades: permisos, distancia (Token 1×1 y 2×2), permiso de recogida, carrera de dos jugadores, idempotencia, cada fila de §9 distinguiendo «rechazada» de «aplicada sin respuesta», relevo del Primary antes de cada escritura, fidelidad campo por campo, filtro de `ground.describe`, receipts viejos del drop. Regresión: `ground-*`, `trade-*`, `equipment-*`, `authority-*`, `recovery-*`, `turn-*` y suite completa.

Foundry real, 2 GM y 2 jugadores: menú y arrastre; dos jugadores sobre el mismo objeto; GM por otro; combate con un solo avance; corte del Primary en cada checkpoint; reinicio; objeto recogido y luego equipado, comerciado y vuelto a soltar; repetición del tramo de publicación del drop (F8 a F12).

## 14. Condiciones para empezar
1. Dirección aprueba este contrato: **hecho**. Falta el dictamen preventivo de Codex.
2. G3B1-CERT-01 corrida sin pérdidas ni duplicaciones: **hecho** (PARTIAL por casos no ejecutables, ver `docs/runtime/g3b1-cert-150/RESULTADO.md`).
3. Sonda S1 resuelta: **hecho**, opción B.
4. LEDGER-AUTH-01 (parte ledger) y ST-H1 integrados antes de integrar la recogida; se puede desarrollar en paralelo.
