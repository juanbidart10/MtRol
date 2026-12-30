# Brief — wave6/st-h2 (ST-H2: cada consumible se usa una sola vez, resuelto por el GM principal)

RIESGO: CRÍTICO (autoridad, recursos, recibos, recovery) · OWNER: A2 + A6 delegado · RAMA: `wave6/st-h2` · BASE: `develop@37c80d2` (v1.4.11) · RELEASE OBJETIVO: 1.5.0
REVISIÓN PREVENTIVA CODEX: **requerida**. El Delta R4 (H2-D01) del PR #16 nunca recibió dictamen; §4 marca lo que cambia respecto de él.
ESTADO: contrato propuesto. No hay ninguna implementación previa. Implementar requiere PASS preventivo y GO de Dirección.

Reemplaza la parte ST-H2 de `wave3-st-fix-01.md` (R1 + R3 + R4) con un texto único, ajustado al código actual. Independiente de ST-H1.

## 1. Estado en develop@37c80d2 (reproducido)
Un proceso por cliente, con copia local del personaje y demora de red simulada; servicios reales, servidor simulado. No se ejecutó en Foundry. Scripts: `/mnt/project-files/st-audit/h2.mjs` y `h2-client.mjs`, salida `h2.out`. Punto de partida: PV 10, 5 pociones de +5.

| Caso | Esperado | Hoy | Sev. |
| --- | --- | --- | --- |
| Dos GM conectados: el jugador y el GM secundario usan a la vez | PV 20, quedan 3 | PV 15, quedan 4, dos tarjetas y un recibo sin terminar | P1 |
| GM no principal usa un consumible | 0 escrituras propias | escribe todo él: vida, cantidad, recibo y tarjeta | P1 |
| Relevo del GM en medio del uso | el relevado deja de escribir | sigue: cantidad, recibos y tarjeta | P1 |
| La respuesta se pierde y el jugador reintenta | un uso | dos usos: el aviso dice «no fue resuelta» y sí lo había sido | P1 |
| La misma operación se repite tras empezar un combate | un uso | se ejecuta de nuevo (busca el recibo en otro almacén) | P1 |
| **Corte entre curar y descontar** | terminar o revertir | cura sin gastar la poción, y **el personaje queda bloqueado**: el daño y otros consumibles se rechazan con `RECOVERY_REQUIRED` | P1, hallazgo nuevo |
| Dos usos legítimos simultáneos en el GM principal | dos usos | se fusionan en uno | P2 |
| Repetir la última unidad ya usada tras recargar | mismo resultado | error «no pertenece al inventario» | P2 |
| La misma identidad enviada para otro personaje | rechazo | se ejecuta en el otro | P2 |

Control: un uso simple y su repetición inmediata funcionan bien.

Símbolos: `useConsumable`, `useConsumableAuthoritative`, `consumeOneUnit` (`consumable-service.js`); `runActorResourceTransaction` (`actor-resource-service.js`); `assertNoBlockingTransaction` (`transaction-coordinator.js`); `recoverTransactionReceipts` (`recovery-coordinator.js`).

Ya existe en develop y se reutiliza: `authority` y `checkpoint` en `runActorResourceTransaction`; `boundary` en `destroyEquippedItem`; `registerActorReconciler`; `authoritativeWrite`; marca `flags.mtrol.consumable { transactionId, actorUuid }` en la tarjeta; `fingerprint` en el coordinador.

## 2. Objetivo, alcance e invariantes
OBJETIVO: un uso produce exactamente una curación, un descuento y una tarjeta, o nada, aunque haya varios GM, relevos, recargas o respuestas perdidas.

Excluido: consumibles nuevos, cambios de reglas (con el recurso al máximo no se gasta), pilas, ledger (sólo se lee), otras operaciones de recursos o daño, UI salvo textos de aviso, migraciones.

- **H2-INV-1:** sólo el GM principal vigente escribe recurso, cantidad, recibo y tarjeta. Los demás clientes piden.
- **H2-INV-2:** `cantidad final = inicial − usos completados`; ninguna curación completada sin descuento ni descuento sin curación.
- **H2-INV-3:** una identidad pertenece a un solo personaje, objeto y solicitante, y produce como máximo un efecto. Dos identidades distintas nunca se fusionan.
- **H2-INV-4:** una identidad con recibo se resuelve por el recibo, aunque el objeto ya no exista o haya cambiado el combate.
- **H2-INV-5:** todo corte de un uso termina solo (completo o sin efectos) cuando la evidencia alcanza. Sólo la evidencia contradictoria queda en revisión.
- **H2-INV-6:** nada se consume sin un clic: la reconexión consulta, no ejecuta.
- **H2-INV-7:** como máximo una tarjeta por `(actorUuid, transactionId)`; la falta de tarjeta no repite el uso.

## 3. Contrato
**Entrada.** `consumable.use { actorUuid, itemId, transactionId }`, con `transactionId = "consumable:<actorUuid>:<aleatorio>"`. Se agrega `consumable.status { actorUuid, transactionId }`, de sólo lectura, que responde `completed` (con resultado), `pending`, `no-effects`, `absent` o `recovery-required`.

**Ruta.** Única para todos. El GM principal despacha por `commandRegistry` localmente; jugador y GM secundario usan `requestPrimaryGM`. La entrada captura un `AuthorityScope` que no se renueva después de ninguna espera.

**Orden en el GM principal.**
1. Forma del pedido y coincidencia de `actorUuid` con la identidad → si no, `TRANSACTION_CONFLICT`.
2. Autoridad → `NOT_PRIMARY_GM`.
3. Permiso actual del solicitante sobre el personaje; se revalida también en repeticiones.
4. Operación en curso, indexada por `transactionId`: misma huella → misma promesa; distinta → `TRANSACTION_CONFLICT`.
5. Dentro de la cola del personaje: recibo existente (almacén del Actor, más los heredados de Combat vía `relatedScopes`) → responder por el recibo.
6. Sin recibo: objeto presente, configuración válida, cantidad libre según el ledger y recurso por debajo del máximo. **Todo antes de tocar la vida.**
7. Recibo siempre en el Actor, con o sin combate, con `{ itemId, resource, before, after, quantityBefore, effect }` persistido antes de escribir.

**Efectos, cada uno en `authoritativeWrite`, con relectura inmediata.**
- E1: `actor.update` con el recurso **y** `flags.mtrol.consumableCredit = { transactionId }` en la misma escritura.
- E2: `item.update` con la cantidad **y** `flags.mtrol.consumableDebit = { transactionId }` en la misma escritura; si era la última unidad, escribe 0.
- E3: si quedó en 0, borrado por `destroyEquippedItem` con `boundary`.
- E4: recibo completado. E5: tarjeta, buscando antes una con la misma marca.

**Recuperación.** Reconciliador registrado para `resource.consumable`. Corre al iniciar y al cambiar de GM principal; decide por marcas, no por suposición:

| Marca en el personaje | Marca en el objeto | Decisión |
| --- | --- | --- |
| no | no | sin efectos: cierra `failed/no-effects`, tras releer la marca después de escribir el recibo |
| sí | no, y cantidad = `quantityBefore` | continúa con E2 |
| sí | sí | completa (E3 si quedó en 0) |
| sí | objeto ausente, y consta el checkpoint posterior a E2 | completa |
| cualquier otra | | `recovery-required` |

Las marcas de un solo lugar bastan porque un recibo sin terminar impide otro uso del mismo personaje. Los recibos heredados sin esos datos conservan el trato actual.

**Intención del cliente.** Antes de enviar guarda `flags.mtrol.consumableIntents[<clave>] = { transactionId, actorUuid, itemId, createdAt }` en su propio User. La borra sólo con respuesta definitiva. Al iniciar, reconectar o volver a hacer clic con una intención pendiente, consulta `consumable.status`:
- `completed` → avisa que ya se había aplicado y no consume otra;
- `no-effects` o `absent` → borra la intención; si hubo clic, inicia un uso nuevo;
- `pending` o sin respuesta → `CONSUMABLE_INTENT_PENDING`, sin crear otra identidad;
- permiso revocado → `CONSUMABLE_REPLAY_FORBIDDEN`, sin revelar el resultado.

**Aviso por tiempo agotado.** Deja de afirmar que «no fue resuelta»: informa que falta confirmar.

**Compensación.** Sólo ante un rechazo probado antes de E2, con el recurso igual a `after` y la marca propia. Si cambió, queda en revisión.

## 4. Diferencias con el PR #16 (para Codex)
1. **La reconexión consulta en vez de reenviar.** R4 reenviaba la intención automáticamente: si el pedido original nunca llegó, la poción se consumiría sola en una sesión posterior.
2. **Identidad con `actorUuid`, no `Actor.id`.** Dos tokens no vinculados del mismo personaje base comparten `Actor.id`.
3. **Marca también en la curación (E1).** R3 dejaba en revisión todo corte entre curar y descontar; con el bloqueo actual, eso inmoviliza al personaje.
4. **Última unidad en dos pasos (0 y luego borrado).** El borrado solo no deja prueba de quién lo hizo.
5. **Se reutiliza la marca actual de la tarjeta** en lugar de crear `consumableCard`.

Alternativa evaluada, no elegida: `foundry.documents.modifyBatch` (v14) permite enviar E1 + E2 + recibo juntos y, según su [documentación](https://foundryvtt.com/api/v14/functions/foundry.documents.modifyBatch.html), si una operación se cancela o falla no se aplica ninguna. Simplificaría la tabla, pero el informe G0 (§ límite técnico) no acreditó esa atomicidad entre documentos y nadie la probó en 14.365. Puede sondearse durante la certificación; el contrato no depende de ella.

## 5. Dependencias y ownership
- Sin archivos comunes con ST-H1 ni #24; comparte `actor-resource-service.js` con REC-H1 (ver §7). Bloquea el modo merge de PICKUP y las pilas; **no bloquea** recoger creando un Item nuevo.
- Archivos: `scripts/items/consumable-service.js`, `scripts/ui/consumable-chat-card.js` (A2); `scripts/actors/actor-resource-service.js` (opciones aditivas: `receiptScope: "actor"`, huella, datos extra en la escritura; sin ellas nada cambia para daño ni MP); `scripts/runtime/transaction-commands.js`, registro del reconciliador y de la consulta al iniciar (A6 delegado). `MTROL_TRANSIENT_ITEM_FLAGS` ya contempla `consumableDebit` (llega con ST-H1).
- Tests: `consumable-authority-st-h2`, `consumable-conservation-st-h2` (nuevos), `consumable-service` (sólo declarar principal al GM del fixture), guardrails de autoridad (MASTER).

## 6. Tests y criterios de aceptación
- RED: los nueve casos de §1 como tests, con el doble de varios clientes en `tests/helpers/`.
- Corte y relevo inyectados antes y después de cada escritura (recibo, E1, E2, E3, E4, E5), con recuperación en un proceso nuevo: siempre un uso o ninguno, y el personaje acepta daño después.
- Propiedad con semilla fija (≥ 200 intercalaciones): H2-INV-2 y H2-INV-3 en todo momento final.
- Intención: recarga con respuesta perdida (no consume otra); pedido que nunca llegó (no consume sola); permiso revocado; tokens no vinculados del mismo personaje base.
- Regresión sin relajar aserciones: `consumable-service`, `actor-resource-authority`, `damage-*`, `item-*`, `hud-01-runtime`, `recovery-*`, `authority-*`; CI completa sobre el SHA entregado.
- **Foundry (QA, dos GM y un jugador):** uso simultáneo; GM secundario; recarga del GM principal durante el uso y daño posterior; respuesta perdida; última unidad; inicio de combate entre uso y repetición.

## 7. Riesgos y hallazgo aparte
- Una escritura ya enviada por un GM relevado no se cancela (ADR 0001). La relectura posterior al recibo reduce la ventana, no la elimina.
- Una edición manual de la cantidad entre la relectura y E2 no se detecta.
- **REC-H1 (P1, contrato propio: `wave6-rec-h1-blocked-actor.md`):** el bloqueo no es sólo de consumibles; también lo causan un daño, un gasto de MP o un Orbe cortados. En combate se libera al borrar el combate; fuera de combate no hay salida. Si REC-H1 entra primero (recomendado), E1 usa su marca `resourceMark` en lugar de `consumableCredit` y su clasificación común.

## 8. Fases
| Fase | Contenido | Horas (estimadas) |
| --- | --- | --- |
| 1 | Doble de varios clientes y RED | 0,5–1 |
| 2 | Ruta única, identidad, almacén, marcas | 1–1,5 |
| 3 | Reconciliador, intención y consulta | 1–1,5 |
| 4 | Foundry | 1–1,5 |
| 5 | Correcciones de QA (una ronda) | 1 |

Total: 4,5–6,5 h de trabajo de Claude. No incluye la espera de Codex ni de Juan.
