# Brief — TRADE-GM-RECOVERY-01 · Recuperación manual de comercios por el GM · R2

RIESGO: CRÍTICO (autoridad, persistencia, reservas) · OWNER: hilo Trade · RAMA: `wave4/trade-gm-recovery-01` · BASE: `develop@ce36883`
REVISIÓN PREVENTIVA CODEX: requerida, sobre el SHA exacto de este documento.
ESTADO: contrato y UI. **Sin código.** La implementación espera el PASS independiente de #41 R5 (`af8cb42`) y de este contrato.
DECISIONES DE ORIGEN: comentario 8018323916 del PR #41 y DEC-GMR-01, comentario 8039174745 de este PR.

Cambios de R2: dictamen de Codex sobre R4 (P1-H5-07/08) y DEC-GMR-01. Una discrepancia registrada ya no se resuelve reponiendo (§4, §6); protocolo de contingencia (§7); pruebas T05, T20 y T21; GM-REC-02 ampliada; decisiones cerradas (§11).

Convenciones: **[P]** comprobado con una sonda o una prueba de #41. **[C]** leído en el código de #41 R5. **[D]** diseño, todavía sin implementar.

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
| `resumable` | reservas `inProgress` corresponden (`applied` si el receipt ya trae resultado `ok`) | `RESUMABLE` | Reintentar recuperación |
| cualquiera | alguna comprobación falla | `INSUFFICIENT` | ninguna |
| `null` | — | `INSUFFICIENT` | ninguna |

Se listan las sesiones RECOVERY_REQUIRED y las EXECUTING con una entrada en `recovery.reviews`. La lista sale de las sesiones, no de `reviews`: una revisión sin sesión viva no se muestra. El plan se contrasta con la línea de base durable y una discrepancia registrada anula `withoutEffects`; ambas reglas viven en `terminalEvidence` (R5) y el panel las hereda. Un Actor o Item ausente es un dato del diagnóstico, no un error de la ventana.

**Reevaluar evidencia** relee runtime y Items y repite este cálculo. No cierra nada por sí misma: el cierre es siempre un segundo paso con confirmación. Así, reevaluar nunca mueve inventario.

## 5. Acción (escritura) [D]

Un solo comando, `trade.gm-recover`, para las tres acciones:

- **Entrada:** `{ sessionId, executionId, expectedVerdict, operationId }`.
- **Salida:** `{ state: "COMPLETED" | "INVALID", sessionId, executionId }`.

Pasos:

1. Entrar con `AuthorityScope`. Quien pide debe ser GM activo **y** el Primary; si no, `NOT_PRIMARY_GM`.
2. Esperar el pase de recovery en curso de la misma generación y ocupar su lugar. Un pase que llegue después espera a la acción y luego corre completo: no puede tomar el resultado de la acción como si fuera el suyo.
3. Rechazar si la ejecución sigue viva en este cliente (`TRADE_EXECUTION_LIVE`).
4. Releer y diagnosticar. Si `executionId` o `verdict` difieren de lo confirmado, `TRADE_EVIDENCE_CHANGED` y no se escribe nada.
5. Llamar al `recoverSession` existente, sin variantes. Es el que decide el camino y el store exige la prueba.
6. No hay limpieza aparte: desde R5, el store retira la revisión en la misma escritura que cierra la sesión.

El comando se despacha localmente y **no** se agrega a `SOCKET_COMMANDS`: no existe ruta remota.

**Reintentar recuperación** puede mover Items: termina el plan ya confirmado por ambos jugadores, desde sus checkpoints y con las guardas de #41. Es el mismo trabajo que hace el recovery al reconectar. La confirmación lo dice y muestra qué falta transferir. Si falla y se revierte, el siguiente diagnóstico da `REVERTED_PROVEN`.

**Cerrar como completada** usa el receipt `completed`: `recoverExecution` devuelve su resultado sin aplicar nada **[C]**.

### Idempotencia y cortes

| Situación | Resultado |
| --- | --- |
| Doble click | La ventana se bloquea mientras actúa; el mismo `operationId` devuelve el mismo receipt |
| Segundo pedido con otro `operationId` ya cerrada | `TRADE_SESSION_ALREADY_CLOSED` con el estado final del historial; sin escrituras |
| Relevo A→B o A→B→A durante la acción | A no escribe más. La sesión queda como estaba o cerrada una vez; B la vuelve a diagnosticar |
| Corte entre ledger y sesión | Reservas ya `ROLLED_BACK`/`COMMITTED` con sesión abierta: #41 acepta esos estados y el reintento termina |
| Recarga con la ventana abierta | La ventana no guarda estado; se reabre y diagnostica de nuevo |

Riesgo que se hereda de #41: `game.settings.set` no compara versión en el servidor.

## 6. Evidencia insuficiente

El panel traduce `detail.field` a qué falta y qué puede hacer el GM. Muestra también valor esperado y encontrado.

| `detail.field` | Qué significa | ¿Tiene salida desde el panel? |
| --- | --- | --- |
| `actor` | Falta un personaje participante | Sí, si el Actor vuelve con el mismo UUID |
| `debit` | El Item de origen tuvo menos que antes del comercio, o faltó | No. Reponerlo no prueba la reversión |
| `credit` | El destinatario conservaba un Item creado por este intercambio | No. Quitarlo a mano no prueba la reversión |
| `baseline`, `baseline.*` | El plan y las cantidades iniciales guardadas no coinciden, o faltan | No |
| `outcome` | Lo durable demuestra otro resultado que el pedido | Sí: reevaluar ofrece la acción que corresponde |
| `failureSafety` | El receipt falló sin declarar si revirtió | No |
| `plan` | El receipt perdió su plan | No |
| `receipt` | No hay receipt y la sesión ya pasó a revisión | No |
| `receipt.*`, `result.*` | El receipt es de otra operación, sesión o revisión | No |
| `reservation`, `state`, `quantity`, otros de reservas | Las reservas no describen esta ejecución | No |
| `quarantine` | El Item está en cuarentena de capacidad | Cuando la cuarentena se resuelva por su propia vía |

Dos límites que conviene tener presentes:

- **GMR-R1.** Sin receipt, o con uno interrumpido antes de guardar el plan, #41 sólo acepta el cierre desde EXECUTING. En RECOVERY_REQUIRED da `receipt` o `plan` **[P]** y no tiene salida aunque el inventario esté intacto.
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

No se usa antes de integrar R5: con R4 el paso 4 libera las reservas. Liberar una sesión sin evidencia no está previsto y requiere otra decisión expresa.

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
Editados: `trade-authority.js` (una función exportada y la exclusión con el pase), `trade-commands.js`, `trade-api.js`, `trade-gm-runtime.js`, `trade-gm-view-model.js`, `trade-audit-service.js` (evento con el GM que actuó), registro del menú y `trade-dialog.css`.
Sin tocar: `trade-execution-correspondence.js`, `trade-session-service.js`, `trade-transfer-service.js`, `trade-runtime-repository.js`, `shared-reservation-ledger.js`, `authority-boundary.js`.

La rama se apoya hoy en `develop`. Para implementar se incorpora #41 una vez que tenga PASS; el PR no puede integrarse antes que #41. `trade-authority.js` también cambia en #24: hay que probar la composición.

## 10. Pruebas

RED primero, contra la rama con #41 y sin el paquete. Con reservas, receipts y store reales; sólo se simulan Foundry y los Actores.

| Id | Caso | Esperado |
| --- | --- | --- |
| T01 | Diagnóstico de cada fila de §4 y cada campo de §6 | Veredicto y acción exactos; cero escrituras |
| T02 | Receipt revertido e inventario restituido | INVALID, reservas ROLLED_BACK, sin revisión |
| T03 | Receipt completado | COMPLETED una vez; Items sin cambios |
| T04 | Reanudable a mitad del plan | Se transfiere sólo lo faltante |
| T05 | Rollback parcial 10→7, con y sin reposición a 10 | `debit` 10/7 en ambos; nada se libera |
| T06 | Plan ausente; receipt ajeno | Sin acción; el comando directo también se rechaza |
| T07 | `failExecution` directo sin prueba | Rechazado por el store |
| T08 | La evidencia cambia entre diagnóstico y confirmación | `TRADE_EVIDENCE_CHANGED`; cero escrituras |
| T09 | La evidencia cambia entre validación y escritura | La guarda de #41 detiene el cierre |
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
| T21 | Plan distinto de la línea de base | `baseline.*`; sin acción, tampoco en reanudables |
| T19 | Guardrail | Ningún archivo del paquete llama a `transition`, `release`, `rollback` del ledger ni a `item.update` |

**Runtime Foundry**, además de U1–U6 de #41, que siguen pendientes:

- **GM-REC-01, resolución:** interrumpir un comercio ya revertido, recargar como Primary, reevaluar, cerrar como revertida. Ambos personajes vuelven a comerciar, los Items no cambian y el segundo GM lo ve cerrado.
- **GM-REC-02, bloqueo conservador:** con el mismo comercio retenido, el dueño gasta 3 de 10 antes de reevaluar. No aparece ninguna acción de cierre, las reservas siguen y el informe se exporta. El GM repone a 10, reevalúa y recarga: sigue retenido y el detalle conserva el 7.

## 11. Decisiones

- **DEC-GMR-01, cerrada por Dirección.** La reposición manual se admite como operación administrativa externa, trazable y autorizada caso por caso. No es evidencia ni libera reservas. Ver §7.
- **Lectura adoptada.** "Reevaluar" sólo lee. Lo que puede terminar una transferencia pendiente es un botón aparte, con confirmación, y usa la recuperación normal.

## 12. Criterios de aceptación

1. T01–T21 en verde y suite completa por CI, con #41 y en composición con #24.
2. Ningún archivo de "Sin tocar" cambia.
3. GM-REC-01 y GM-REC-02 ejecutadas en Foundry antes de declarar el paquete certificado.
