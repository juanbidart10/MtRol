# Brief — TRADE-GM-RECOVERY-01 · Recuperación manual de comercios por el GM · R4

RIESGO: CRÍTICO (autoridad, persistencia, reservas) · OWNER: hilo Trade · RAMA: `wave4/trade-gm-recovery-01` · BASE: `develop@ce36883`
REVISIÓN PREVENTIVA CODEX: requerida, sobre el SHA exacto de este documento.
ESTADO: contrato R4 con PASS preventivo (comentario 8050415900) e **implementado** sobre #41 R6 (`8c5a455`), con autorización de Dirección. Las precisiones de la implementación están en §13. GM-REC-01 y GM-REC-02 dieron PASS en Foundry sobre `c3db0c7`, dos corridas cada una. Los cambios posteriores del panel (§13.12, informe y estilos) faltan ver en Foundry.
DECISIONES DE ORIGEN: comentario 8018323916 del PR #41 y DEC-GMR-01, comentario 8039174745 de este PR.

Cambios de R4 (QA preventiva de R3, residual de GMR-01): cada Item tiene un único valor esperado por etapa, no "el anterior o el propio" (§5.1); un débito confirmado que vuelve al saldo anterior detiene la acción sin compensar; un débito sin checkpoint no se atribuye (§4, §5.1); T09b a T09d y T04 ajustada.

Cambios de R3 (QA preventiva de R2): la confirmación queda atada a lo que el GM vio, no sólo al veredicto (§5.1, GMR-01); límites sin CAS ni fencing, relectura tras relevo y respuesta de cierre distinta de la de retención (§5.2, §5.3, GMR-02); plan con orígenes repetidos u omitidos, corregido en el validador común de #41 R6 (§4, T21); T09 ampliada, T22 y T23 nuevas.

Cambios de R2: dictamen de Codex sobre R4 (P1-H5-07/08) y DEC-GMR-01. Una discrepancia registrada ya no se resuelve reponiendo (§4, §6); protocolo de contingencia (§7); pruebas T05, T20 y T21; GM-REC-02 ampliada; decisiones cerradas (§11).

Convenciones: **[P]** comprobado con una sonda o una prueba de #41. **[C]** leído en el código de #41. **[D]** diseño, todavía sin implementar.

## 1. Objetivo y alcance

OBJETIVO: que el GM pueda ver por qué un comercio quedó retenido y cerrarlo cuando lo durable demuestra cómo terminó, sin abrir ninguna vía para cerrarlo sin prueba.

INCLUIDO: lista y detalle de sesiones en revisión, reevaluación de evidencia, cierre demostrado, reintento de la recuperación normal, informe exportable.

EXCLUIDO: forzar completado o inválido, limpiar revisiones, editar cantidades, Items o receipts, migraciones, cambios en el ledger (#24) o en la frontera terminal de #41, operación por un GM que no sea Primary.

## 2. Qué hay hoy

1. `terminalEvidence`, `findExecutionMismatch` y `findResidualEffect` son funciones puras y exportadas: alcanzan para diagnosticar sin escribir **[C]**.
2. El store exige la prueba terminal al cerrar y la repite en cada escritura que libera reservas o cierra la sesión (`#holdTerminalProof`, `holdTransitionGuard`) **[C]**. El panel no necesita ni debe tener otra validación de cierre.
3. El recovery corre en pases completos por generación de autoridad; no hay forma de pedir una sola sesión **[C]**.
4. El monitor actual (`trade-gm-monitor-app.js`) muestra una sesión por ventana, se abre al aceptar el comercio y no lista las retenidas. Falla si falta un Actor, justo uno de los casos a diagnosticar **[C]**.
5. **GMR-H1.** `buildGMTradeMonitorView` devuelve `canCancel: true` en RECOVERY_REQUIRED **[P]**, pero el store rechaza esa cancelación **[C]**: el botón siempre termina en error.
6. `tradeRuntime` es una configuración de mundo: cualquier GM puede leerla sin pedírsela al Primary **[C]**.

## 3. Invariantes

- **GMR-I1.** Ninguna reserva se libera ni sesión se cierra fuera de `completeSession` / `failExecution` y su prueba terminal.
- **GMR-I2.** Diagnosticar no escribe nada: ni sesión, ni reservas, ni receipts, ni Items, ni `recovery.reviews`.
- **GMR-I3.** El servidor recalcula el resultado al actuar. Lo que la ventana mostraba nunca es evidencia.
- **GMR-I4.** Sólo actúa el Primary vigente, en su propio cliente, con un `AuthorityScope` tomado al entrar y revalidado en cada escritura.
- **GMR-I5.** Con evidencia insuficiente se conservan sesión, reservas y revisión tal como estaban.
- **GMR-I6.** Una discrepancia registrada en `execution.discrepancy` se muestra siempre y no se borra, aunque el inventario actual coincida.
- **GMR-I7.** Ningún texto, botón ni API ofrece saltear la evidencia.

## 4. Diagnóstico (sólo lectura) [D]

`diagnoseTradeSession(runtime, { sessionId, actors })` es puro y compone, en este orden, las tres funciones de #41. Devuelve `{ verdict, action, detail, receipt, checkpoints, reservations }`.

| `terminalEvidence` | Comprobación adicional | `verdict` | Única acción habilitada |
| --- | --- | --- | --- |
| `succeeded` | reservas `applied` corresponden | `COMPLETED_PROVEN` | Cerrar como completada |
| `withoutEffects` | reservas `withoutEffects` corresponden y sin efecto residual en los Items | `REVERTED_PROVEN` | Cerrar como revertida |
| `resumable` | reservas `inProgress` corresponden (`applied` si el receipt ya trae resultado `ok`), cada Item tiene el valor de su etapa (§5.1) y no hay discrepancia registrada | `RESUMABLE` | Reintentar recuperación |
| cualquiera | alguna comprobación falla | `INSUFFICIENT` | ninguna |
| `null` | — | `INSUFFICIENT` | ninguna |

Se listan las sesiones RECOVERY_REQUIRED y las EXECUTING con una entrada en `recovery.reviews`. La lista sale de las sesiones, no de `reviews`: una revisión sin sesión viva no se muestra. `terminalEvidence` exige que oferta, línea de base y plan nombren los mismos orígenes, uno a uno (R6), y una discrepancia registrada anula `withoutEffects` (R5). El panel hereda esas reglas y no las repite. Un Actor o Item ausente es un dato del diagnóstico, no un error de la ventana.

**Reevaluar evidencia** relee runtime y Items y repite este cálculo. No cierra nada por sí misma: el cierre es siempre un segundo paso con confirmación. Así, reevaluar nunca mueve inventario.

## 5. Acción (escritura) [D]

Un solo comando, `trade.gm-recover`, para las tres acciones:

- **Entrada:** `{ sessionId, executionId, expectedVerdict, evidence, operationId }`. `evidence` es la huella de §5.1.
- **Salida:** `closed` o `held`, según §5.3.

Pasos:

1. Entrar con `AuthorityScope`. Quien pide debe ser GM activo **y** el Primary; si no, `NOT_PRIMARY_GM`.
2. Esperar el pase de recovery en curso de la misma generación y ocupar su lugar. Un pase que llegue después espera a la acción y luego corre completo: no puede tomar el resultado de la acción como si fuera el suyo.
3. Rechazar si la ejecución sigue viva en este cliente (`TRADE_EXECUTION_LIVE`).
4. Terminada esa espera, releer runtime y Items y diagnosticar. Si `executionId`, `verdict` o `evidence` difieren de lo confirmado, `TRADE_EVIDENCE_CHANGED`: no se escribe nada en la sesión, las reservas ni los Items, y la ventana vuelve a pedir confirmación con los datos nuevos.
5. Llamar al `recoverSession` existente, con la comprobación de §5.1 como `beforeEffect`. Es el que decide el camino y el store exige la prueba.
6. No hay limpieza aparte: desde R5, el store retira la revisión en la misma escritura que cierra la sesión.

El comando se despacha localmente y **no** se agrega a `SOCKET_COMMANDS`: no existe ruta remota.

**Límite del pase automático.** El pase de #41 no cambia: al reconectar puede reanudar un origen en `remainingQuantity` sin checkpoint, que el panel retiene. Nunca completa si el estado final no coincide con el plan (`verifyPlanState`) **[C]**, pero no consulta la discrepancia registrada para reanudar.

**Reintentar recuperación** puede mover Items: termina el plan ya confirmado por ambos jugadores, desde sus checkpoints y con las guardas de #41. Es el mismo trabajo que hace el recovery al reconectar. La confirmación lo dice y muestra qué falta transferir. Si falla y se revierte, el siguiente diagnóstico da `REVERTED_PROVEN`.

**Cerrar como completada** usa el receipt `completed`: `recoverExecution` devuelve su resultado sin aplicar nada **[C]**.

### 5.1 Qué se confirma (GMR-01)

La confirmación vale para el contenido que el GM vio. `evidence` es la forma canónica (`canonicalizeReceiptPayload`, la misma de los receipts) de:

- sesión: id, estado, revisión, ofertas, línea de base y discrepancia registrada;
- receipt: identidad, estado, `failureSafety`, plan y checkpoints con su contenido;
- reservas de la sesión: Item, cantidad y estado;
- Items: cantidad actual de cada origen y créditos de esta ejecución presentes en cada destino.

Si cambia cualquiera de esos datos, la confirmación deja de valer, aunque el veredicto siga siendo `RESUMABLE`.

Se compara tres veces:

1. en el paso 4, después de esperar el pase;
2. justo antes de cada efecto sobre un Item, de forma síncrona y sin `await` entre la comparación y el envío;
3. en cada escritura de runtime que libera reservas o cierra la sesión, junto a la guarda de #41.

Al reanudar, la propia acción avanza el receipt. Se exige igualdad en todo lo que ella no cambia; en lo que sí cambia, el valor esperado lo fija la etapa durable de cada entrada y es **uno solo**:

| Etapa de la entrada | Origen esperado | Crédito esperado en el destino |
| --- | --- | --- |
| Sin checkpoint `credit` | `sourceQuantity` | Ninguno, o uno con la marca de esta ejecución y entrada, y la cantidad del plan |
| `credit` vigente, sin `debit` | `sourceQuantity` | El Item del checkpoint, con la cantidad del plan |
| `credit` y `debit` vigentes | `remainingQuantity`; ausente si es 0 | El Item del checkpoint, con la cantidad del plan |

Un checkpoint está vigente según la regla de #41 (`confirmedCheckpoint`): uno revertido y no repetido no cuenta **[C]**. Todas las entradas se comprueban antes de cada efecto y antes del cierre, no sólo la que sigue.

- **Débito confirmado que vuelve atrás.** Con 10→7 confirmado, un 10 posterior ya no es un valor admitido, aunque coincida con el saldo anterior. Tampoco cualquier otro distinto de 7.
- **Débito con respuesta incierta o sin checkpoint.** La acción no sigue con otro efecto: relee y retiene. Un origen en `remainingQuantity` sin checkpoint `debit` no prueba quién lo cambió, porque el débito no deja marca en el Item. El crédito sí la deja, y por eso puede atribuirse.
- **Entre el débito propio y su checkpoint** la acción sólo escribe ese checkpoint. Antes de escribirlo relee el origen y exige `remainingQuantity`; si no coincide, no lo confirma.

**Al detenerse** no hay efectos ni compensaciones, igual que hoy ante `TRADE_RESERVATION_MISMATCH` **[C]**. Compensar volvería a escribir `sourceQuantity` encima del cambio ajeno y dejaría un receipt revertido que después permitiría cerrar. La sesión queda en RECOVERY_REQUIRED con sus reservas, la revisión y los checkpoints, salvo que falte confirmar una entrega completa: entonces sigue EXECUTING, porque pasarla a revisión impediría terminarla (GMR-R3); la diferencia se guarda con `recordInventoryDiscrepancy` (antes, esperado y encontrado) y la respuesta es `held`. Desde ahí el diagnóstico es `INSUFFICIENT` aunque el saldo vuelva a coincidir.

Una falla de otra clase, sin contradicción de evidencia, sigue las reglas de #41: compensa lo propio o retiene.

Como al reanudar no hay ninguna escritura de runtime antes del primer efecto **[C]**, hace falta un punto de comprobación: `recoverExecution` acepta un `beforeEffect` opcional que se suma a `assertRecoverable` en los puntos donde #41 ya la llama: al empezar, antes de cada crédito y antes de cada débito **[C]**. Cuando el débito borra el Item entero, después de ese punto se espera la autorización del ledger (`withReservationOwnerDeleteAuthorization`) **[C]**; en ese camino `beforeEffect` corre otra vez dentro de `deleteEffect`, justo antes de borrar. Sin el parámetro, el comportamiento es idéntico. El mismo archivo suma dos cosas, sólo con el parámetro presente: la relectura antes de confirmar el débito y no compensar cuando la causa es `TRADE_EVIDENCE_CHANGED`. Son los únicos cambios en `trade-transfer-service.js`.

`operationId` queda ligado a la solicitud completa, incluida `evidence`: repetirlo con el mismo contenido devuelve el mismo resultado y con otro contenido se rechaza, como ya hace el almacén de receipts **[C]**.

### 5.2 Límites de la exclusión (GMR-02)

El turno entre acción y pase es local a un cliente. Entre dos GM sólo protegen la autoridad y lo durable. `game.settings.set` no compara versiones y no hay fencing en el servidor:

- Una escritura que A ya despachó antes del relevo puede llegar después de que B leyó, también en A→B→A. No se puede cancelar.
- Por eso B, y A si recupera la primacía, no continúan una acción ajena: adoptan el registro durable, diagnostican desde cero y piden otra confirmación. La huella anterior no sirve.
- Si la escritura tardía cambia algo, la huella no coincide y la acción se detiene. Si llega después de la última comparación, el riesgo es el que ya declara #41.

El paquete no promete exclusión entre clientes y no la muestra como tal.

### 5.3 Respuesta y cortes

| Respuesta | Contenido | Significado |
| --- | --- | --- |
| `closed` | `state` COMPLETED o INVALID, sesión y ejecución | Cerrada, con lo durable releído |
| `held` | `state` RECOVERY_REQUIRED, o EXECUTING con una entrega completa pendiente, `reasonCode` y `detail` | No se cerró; reservas y revisión se conservan. Incluye una reanudación que falló, haya revertido o no |
| error | `reasonCode` | Rechazo previo: no se intentó nada |

`held` nunca se muestra como éxito, y dice si se movieron Items. La respuesta sale de releer lo durable al terminar, no del valor en memoria. Si no se puede releer, la ventana informa resultado desconocido y pide reevaluar.


| Situación | Resultado |
| --- | --- |
| Doble click | La ventana se bloquea mientras actúa; el mismo `operationId` devuelve el mismo resultado |
| Se pierde la respuesta | La ventana relee lo durable; repetir el mismo `operationId` no actúa otra vez |
| Segundo pedido con otro `operationId` ya cerrada | `TRADE_SESSION_ALREADY_CLOSED` con el estado final del historial; sin escrituras |
| Relevo A→B o A→B→A durante la acción | A no inicia más escrituras (límite en §5.2). El Primary vigente relee lo durable y diagnostica de nuevo |
| Corte entre ledger y sesión | Reservas ya `ROLLED_BACK`/`COMMITTED` con sesión abierta: se relee, se diagnostica de nuevo y otra confirmación termina el cierre |
| Recarga con la ventana abierta | La ventana no guarda estado; se reabre y diagnostica de nuevo |

## 6. Evidencia insuficiente

El panel traduce `detail.field` a qué falta y qué puede hacer el GM. Muestra también valor esperado y encontrado.

| `detail.field` | Qué significa | ¿Tiene salida desde el panel? |
| --- | --- | --- |
| `actor` | Falta un personaje participante | Sí, si el Actor vuelve con el mismo UUID |
| `debit` | El Item de origen tuvo menos que antes del comercio, faltó, o no tiene la cantidad de su etapa | No. Reponerlo no prueba la reversión |
| `credit` | El destinatario conservaba un Item creado por este intercambio | No. Quitarlo a mano no prueba la reversión |
| `baseline`, `baseline.*` | El plan y las cantidades iniciales guardadas no coinciden, o faltan | No |
| `outcome` | Lo durable demuestra otro resultado que el pedido | Sí: reevaluar ofrece la acción que corresponde |
| `failureSafety` | El receipt falló sin declarar si revirtió | No |
| `plan` | El receipt perdió su plan | No |
| `receipt` | No hay receipt y la sesión ya pasó a revisión | No |
| `receipt.*`, `result.*` | El receipt es de otra operación, sesión o revisión | No |
| `reservation`, `state`, `quantity`, otros de reservas | Las reservas no describen esta ejecución | No |
| `begin` | El inicio se cortó entre las reservas y la sesión, que sigue READY (#41 R7) | No |
| `quarantine` | El Item está en cuarentena de capacidad | Cuando la cuarentena se resuelva por su propia vía |

Dos límites que conviene tener presentes:

- **GMR-R1.** Sin receipt, o con uno interrumpido antes de guardar el plan, #41 sólo acepta el cierre desde EXECUTING. En RECOVERY_REQUIRED da `receipt` o `plan` **[P]** y no tiene salida aunque el inventario esté intacto: puede inmovilizar a ambos participantes por tiempo indefinido.
- **GMR-R2, corregido en R5.** R4 miraba sólo el inventario actual: reponer 7→10 cerraba la sesión en el pase siguiente **[P]**. Desde R5 la primera discrepancia queda guardada y la sesión sigue retenida tras reponer, recargar, relevar o pedir el cierre directo **[P]**. También queda retenida si fue el dueño quien usó su Item. Límite: un cambio hecho y repuesto sin ningún GM conectado no deja rastro que lo contradiga.

El detalle separa **antes**, **discrepancia registrada** (con fecha) y **ahora**, para no ocultar saldos históricos.

**Informe.** JSON local, construido por lista permitida: ids de sesión y ejecución, estado, revisión, nombres y UUID de los Actores e Items del intercambio, cantidades, estado del receipt, nombres de checkpoints, reservas, veredicto, `detail`, versión del sistema y fecha. Excluye usuarios, resto del inventario, flags, notas y trazas de error.

## 7. Protocolo de contingencia

Si la evidencia es irrecuperable, la sesión sigue retenida y ambos personajes siguen sin poder comerciar. No hay desbloqueo forzado.

Reponer un objeto a mano es una operación administrativa externa al comercio, autorizada caso por caso (DEC-GMR-01). No es evidencia, no cierra la sesión, no libera reservas y no aparece en la ventana.

1. Exportar el informe antes de tocar nada.
2. Respaldar el mundo con Foundry cerrado.
3. Pedir autorización a Dirección con sesión, ejecución, personajes, objeto, saldos y corrección propuesta.
4. Hacer sólo la corrección autorizada, desde la hoja. No editar receipts, plan, reservas, sesiones ni revisiones.
5. Asentarla en un diario visible sólo para GM: autorización y enlace, quién la hizo, fecha, comercio, objeto y UUID, saldo antes del comercio, saldo encontrado, saldo final y motivo. Una corrección posterior agrega otro registro; nunca reemplaza el anterior.
6. Verificar que la sesión y las reservas siguen retenidas. Si cambiaron, detenerse y avisar a Dirección.

No se usa antes de integrar #41 (R5 o posterior): con R4 el paso 4 libera las reservas. Liberar una sesión sin evidencia no está previsto y requiere otra decisión expresa.

## 8. UI mínima [D]

Maqueta: [`docs/design/trade-gm-recovery/maqueta.png`](../design/trade-gm-recovery/maqueta.png), con su HTML al lado. Reutiliza los estilos `trade-gm-*` existentes.

- **Ventana nueva**, "Comercios en revisión": lista a la izquierda y detalle a la derecha, como el historial. No se extiende el monitor, que exige ambos Actores.
- **Acceso:** menú de configuración del sistema restringido a GM, `game.mtrol.trade.openRecovery()` y un aviso al Primary cuando una sesión pasa a revisión. El aviso no se repite por pase (`notifiedTradeIds` ya existe).
- **Detalle:** veredicto primero; después ofertas (acordado, antes, ahora), receipt y checkpoints, reservas y discrepancia.
- **Botones:** Reevaluar evidencia, Exportar informe y a lo sumo una acción de cierre, la de §4. Si no corresponde ninguna, el lugar lo ocupa el motivo.
- **GM no Primary:** ve lo mismo y puede reevaluar y exportar; en lugar de la acción lee quién es el Primary.
- **Jugadores:** sin acceso; la API rechaza.
- **GMR-H1:** `canCancel` pasa a `false` en RECOVERY_REQUIRED y el monitor enlaza a esta ventana.

## 9. Archivos previstos

Nuevos: `scripts/trade/trade-recovery-diagnosis.js`, `scripts/ui/trade-recovery-app.js`, `templates/apps/trade-recovery-app.html`, `tests/trade-gm-recovery.test.mjs`.
Editados: `trade-authority.js` (una función exportada y la exclusión con el pase), `trade-transfer-service.js` (sólo lo descrito en §5.1, inactivo sin el parámetro), `trade-commands.js`, `trade-api.js`, `trade-gm-runtime.js`, `trade-gm-view-model.js`, `trade-audit-service.js` (evento con el GM que actuó), registro del menú y `trade-dialog.css`.
Sin tocar: `trade-execution-correspondence.js`, `trade-session-service.js`, `trade-runtime-repository.js`, `shared-reservation-ledger.js`, `authority-boundary.js`.

La rama se apoya hoy en `develop`. Para implementar se incorpora #41 una vez que tenga PASS; el PR no puede integrarse antes que #41. `trade-authority.js` también cambia en #24: hay que probar la composición.

## 10. Pruebas

RED primero, contra la rama con #41 y sin el paquete. Con reservas, receipts y store reales; sólo se simulan Foundry y los Actores.

| Id | Caso | Esperado |
| --- | --- | --- |
| T01 | Diagnóstico de cada fila de §4 y cada campo de §6 | Veredicto y acción exactos; cero escrituras |
| T02 | Receipt revertido e inventario restituido | INVALID, reservas ROLLED_BACK, sin revisión |
| T03 | Receipt completado | COMPLETED una vez; Items sin cambios |
| T04 | Reanudable a mitad del plan, cortado en cada etapa de §5.1 | Se transfiere sólo lo faltante; con débito sin checkpoint, sin acción |
| T05 | Rollback parcial 10→7, con y sin reposición a 10 | `debit` 10/7 en ambos; nada se libera |
| T06 | Plan ausente; receipt ajeno | Sin acción; el comando directo también se rechaza |
| T07 | `failExecution` directo sin prueba | Rechazado por el store |
| T08 | La evidencia cambia entre diagnóstico y confirmación | `TRADE_EVIDENCE_CHANGED`; cero escrituras |
| T09 | Con el mismo veredicto, cambia un checkpoint, el plan, una reserva, el origen o el destino: tras el diálogo, durante la espera del pase, antes de cada efecto, durante la autorización de una baja completa y antes de cada escritura de cierre | `TRADE_EVIDENCE_CHANGED` o `held`; ningún efecto posterior al cambio |
| T09b | Débito propio 10→7 confirmado; reposición externa a 10 antes del efecto siguiente, y también antes del cierre | `held`; ningún efecto ni compensación posterior; reservas, checkpoints y discrepancia (7 esperado, 10 encontrado) guardados; volver a 7 y reevaluar sigue sin acción |
| T09c | Igual, con baja completa (10→0 y el Item reaparece) y con otro valor (7→5) | `held`, como T09b |
| T09d | Débito con respuesta incierta, aplicado y no aplicado; cambio externo entre débito y checkpoint | Relee y retiene; no confirma el checkpoint ni sigue |
| T09e | Falla guardar el checkpoint de un débito propio ya releído, parcial o completo; también si además falla el registro de la compensación | Sin discrepancia; compensa como #41 o retiene; al recargar, el pase termina una vez |
| T09f | Como T09e, y a la vez otro cambia el origen | `held` con discrepancia, sin compensar |
| T09g | Como T09d con el débito aplicado, y después una recarga | Sin acción en la ventana; el pase de #41 termina una vez |
| T10 | Doble click; reintento con otro `operationId` | Un solo cierre |
| T11 | A→B→A en cada frontera de escritura | A no escribe tras el relevo; un solo cierre |
| T12 | Acción durante un pase, y pase durante una acción | Se ordenan; el pase procesa las demás sesiones |
| T13 | Reconexión y reinicio en cada corte de §5 | Mismo resultado final |
| T14 | Jugador, GM inactivo, GM no Primary, pedido por socket | Rechazo sin escrituras |
| T15 | Dos clientes GM | Sólo actúa el Primary; el otro se actualiza |
| T16 | Actor o Item ausente | La ventana abre y lo informa |
| T17 | Informe | Sólo campos permitidos, con datos señuelo en usuarios, flags y notas |
| T18 | `canCancel` en RECOVERY_REQUIRED | `false` con motivo |
| T20 | Discrepancia registrada y luego corregida | El detalle muestra antes, discrepancia y ahora; sin acción de cierre |
| T21 | Plan distinto de la línea de base; origen repetido u omitido en plan o línea de base | `INSUFFICIENT` con `baseline.*`; sin acción en revertidos, completados ni reanudables |
| T22 | Mismo `operationId` con otra `evidence`; respuesta perdida y repetida | Rechazo; un solo efecto |
| T23 | Reanudación que falla con y sin rollback completo; escritura tardía de A en A→B→A | `held`, nunca `closed`; B diagnostica desde lo durable |
| T19 | Guardrail | Ningún archivo del paquete llama a `transition`, `release`, `rollback` del ledger ni a `item.update` |

**Runtime Foundry**, además de U1–U6 de #41, que siguen pendientes:

- **GM-REC-01, resolución:** interrumpir un comercio ya revertido, recargar como Primary, reevaluar, cerrar como revertida. Ambos personajes vuelven a comerciar, los Items no cambian y el segundo GM lo ve cerrado.
- **GM-REC-02, bloqueo conservador:** con el mismo comercio retenido, el dueño gasta 3 de 10 antes de reevaluar. No aparece ninguna acción de cierre, las reservas siguen y el informe se exporta. El GM repone a 10, reevalúa y recarga: sigue retenido y el detalle conserva el 7.

## 11. Decisiones

- **DEC-GMR-01, cerrada por Dirección.** La reposición manual se admite como operación administrativa externa, trazable y autorizada caso por caso. No es evidencia ni libera reservas. Ver §7.
- **Lectura adoptada.** "Reevaluar" sólo lee. Lo que puede terminar una transferencia pendiente es un botón aparte, con confirmación, y usa la recuperación normal.

## 12. Criterios de aceptación

1. T01–T23 en verde y suite completa por CI, con #41 y en composición con #24.
2. Ningún archivo de "Sin tocar" cambia, y las pruebas de #41 pasan sin modificarse.
3. GM-REC-01 y GM-REC-02 ejecutadas en Foundry antes de declarar el paquete certificado.

## 13. Precisiones de la implementación

Lo que el código decide donde el contrato no llegaba, o donde hubo que apartarse. Cada punto tiene prueba en `tests/trade-gm-recovery.test.mjs`.

1. **GMR-R3, límite encontrado al implementar.** El ledger sólo autoriza borrar un Item entero si su reserva está en COMMITTING. Con la sesión en RECOVERY_REQUIRED y una entrega completa pendiente, reanudar siempre falla con `RESERVATION_DELETE_OWNER_MISMATCH`, también en el pase automático de #41. El diagnóstico lo detecta (`delivery`) y no ofrece reintentar (T04d). Resolverlo exige cambiar el ledger, fuera de este paquete.
2. **Cuándo cambia de estado al detenerse (corregido, CGMR-P1-01).** Con una entrega completa sin confirmar, ninguna detención del panel pasa la sesión de EXECUTING a RECOVERY_REQUIRED, haya o no diferencia. Se guardan igual la revisión y la discrepancia, y la ventana no ofrece acción si hay discrepancia. Consecuencia: el pase automático de #41, que no mira la discrepancia al reanudar, puede terminar ese comercio al recargar si los Items lo permiten (T09g). Ya era así con entregas parciales. Si el estado final no coincide, deshace la baja y sigue retenido. **Sin una diferencia concreta:** Un débito con respuesta incierta que al releer no se aplicó se retiene sin anotar discrepancia ni pasar la sesión a RECOVERY_REQUIRED, porque eso activaría GMR-R3. La respuesta `held` trae el estado real, que en ese caso puede ser EXECUTING con revisión (T09d). Lo mismo vale para una reserva contradictoria, como hoy en #41.
3. **Discrepancia registrada.** Deja el diagnóstico en `INSUFFICIENT` para cualquier resultado, también con receipt completado. En un intercambio ya completado, que el dueño use sus objetos durante el cierre no se anota como discrepancia.
4. **Reanudación compensada.** #41 no marca el receipt como revertido al compensar una reanudación: el diagnóstico siguiente es `RESUMABLE`, no `REVERTED_PROVEN` como decía §5 (T23).
5. **Otra falla con evidencia contradicha (corregido, CGMR-P1-01).** Antes de compensar se vuelve a comprobar lo confirmado, y si no se cumple se retiene sin compensar. Los débitos que la propia acción aplicó y releyó cuentan como propios aunque su checkpoint no se haya guardado: no son una discrepancia y siguen las reglas de #41 (T09e, T09f).
6. **`confirmedCheckpoint` se exporta** desde `trade-transfer-service.js` para no duplicar la regla. `trade-authority.js` conserva un único escritor de las revisiones, compartido por el pase y la acción.
7. **Aviso.** El pase avisa una vez por comercio y lo guarda en `notifiedTradeIds`.
8. **Archivos no previstos en §9:** `trade-gm-monitor-app.js` y su plantilla (enlace a la ventana) y `init.js` (registro del menú).
9. **Composición con #21 y #24.** #21 agrega el checkpoint de intención `debit-dispatch:<entryKey>` antes de cada débito. Al integrar, el diagnóstico tiene que reconocerlo como checkpoint de la entrada, sin tratarlo como débito confirmado, y la evidencia se vuelve a comprobar después de escribirlo.
10. **#41 R7.** Un comercio cuyo inicio se cortó queda retenido en READY o PAUSED, con revisión y sin receipt. La ventana lo muestra como `INSUFFICIENT` (`begin`), sin acción (T04e). El monitor todavía ofrece Cancelar en ese caso y el store lo rechaza con el motivo. Darle una salida es una decisión aparte.
11. **Un cierre que falla con un error común no llega a la ventana.** La sesión sigue EXECUTING con sus reservas y sin revisión, así que §4 no la lista. El pase la cierra al recargar el Primary. Visto en Foundry, sin pérdida.
12. **Marca de "Ahora".** Un origen se marca como distinto mientras su cantidad actual no sea la esperada. Lo repuesto deja de marcarse, y la diferencia registrada sigue a la vista y retiene igual (T20).
