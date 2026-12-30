# Brief — wave6/rec-h1 (REC-H1: una operación cortada no deja bloqueado al personaje)

RIESGO: CRÍTICO (recovery, recibos, autoridad, contratos compartidos) · OWNER: A6 (runtime) + A5 (daño, MP, Orbes) + A1 (Karma/Dharma); `scripts/actors/` y el diálogo, MASTER · RAMA: `wave6/rec-h1` · BASE: `develop@37c80d2` (v1.4.11) · RELEASE OBJETIVO: 1.5.0
REVISIÓN PREVENTIVA CODEX: **requerida**.
ESTADO: contrato propuesto. Preparación pedida por Dirección el 2026-12-30. Implementar requiere PASS preventivo y GO de Dirección.

## 1. Estado en develop@37c80d2 (reproducido)
Mientras un recibo `damage.*`, `resource.*` u `orb.*` no tenga un final seguro, `assertNoBlockingTransaction` rechaza con `RECOVERY_REQUIRED` toda operación de esas familias sobre el mismo personaje: daño, MP, Orbes, Dharma y consumibles. Al recargar el GM, `recoverTransactionReceipts` sólo lo marca `recovery-required`; nadie lo resuelve.

Se cortó una operación real en cada una de sus escrituras, antes y después, y se recuperó en un cliente nuevo. Servicios reales, servidor simulado: **no se probó en Foundry**. Scripts y salidas: `/mnt/project-files/st-audit/` (`h3.test.mjs`, `h4.mjs`).

| Situación | Resultado | Salida que existe hoy |
| --- | --- | --- |
| Daño **en combate**, recarga del GM: 246 cortes | 126 dejan bloqueado al atacante, al defensor o a ambos | borrar el combate libera al personaje; seguir jugando no |
| Daño en combate, el servidor aplicó pero la respuesta falló: 123 cortes | 51 bloquean, sin ninguna recarga | ídem |
| El GM revisa y usa CANCELAR DAÑO | el daño queda cerrado, pero en 90 de los 126 casos **sigue el bloqueo**: sólo se resuelve el MP de la propia tirada, no el recibo del daño, el de Karma/Dharma ni los de pasivas | ídem |
| **Fuera de combate**: daño, MP u Orbe cortados | bloquean 10, 12 y 12 de 16 cortes cada uno | **ninguna**: el recibo vive en el personaje y la poda no lo borra |
| Corte entre abrir el recibo y anotarle el personaje, en combate | se bloquean atacante **y** defensor; por código, alcanza a cualquier personaje, porque un recibo sin dueño se atribuye a quien consulta (`recoveryKey`) | borrar el combate |

En la mayoría de los casos la evidencia para resolver ya está guardada y no se usa:

| Evidencia en el recibo | Qué pasó de verdad (369 cortes) | ¿Se puede decidir hoy? |
| --- | --- | --- |
| nunca llegó a `applying` (sin `checkpoints`) | nada se escribió, siempre | sí |
| en `applying`, sin intención de escritura, si la operación registra intenciones | nada se escribió, siempre | sí |
| todos los pasos aplicables confirmados | todo se escribió, siempre | sí |
| intención sin confirmación | a veces se escribió y a veces no | **no**: falta una marca |

Dos huecos: el daño sin `execution` (fuera de una acción) no registra la intención, y `recoverTransactionReceipts` recorre sólo `game.combat`, aunque el bloqueo mira todos los combates.

Es la deuda anotada en CORE-01 («recibos `damage.apply`/`:destiny` sin resolver tras el cierre»), ahora medida.

## 2. Objetivo, alcance e invariantes
OBJETIVO: que un corte nunca deje a un personaje sin poder recibir daño, curarse o gastar MP, sin repetir ni inventar efectos.

Excluido: fórmulas, dados, mitigación, turnos y cualquier regla de combate; reaplicar o completar el daño que faltó; movimiento, comercio, Ground y equipamiento; oposiciones (FG-H12); migraciones.

- **REC-INV-1 (no repetir):** la recuperación nunca escribe vida, MP, armadura, Orbes, Karma ni Dharma. Sólo cierra recibos.
- **REC-INV-2 (evidencia):** se cierra solo únicamente con prueba durable. Que el valor coincida no prueba nada (FORGE-01 §7.6).
- **REC-INV-3 (salida siempre):** todo recibo que bloquea se cierra solo o por una decisión explícita del GM, con registro.
- **REC-INV-4 (dueño):** un recibo bloquea sólo al personaje que tiene anotado.
- **REC-INV-5 (cerrado es cerrado):** una operación vieja no puede reabrir un recibo cerrado ni seguir escribiendo después.
- **REC-INV-6 (mismos resultados):** sin cortes, HP, MP, tarjetas, turnos y orden de efectos son idénticos a hoy. Se agregan una marca a la escritura existente y, sólo en el daño sin `execution`, las constancias de intención.

## 3. Contrato
**P1. Dueño desde la apertura.** `begin` guarda `metadata` en la misma escritura. Un recibo heredado sin dueño, que por definición no llegó a `applying`, no bloquea y se cierra `failed/no-effects`.

**P2. Marca de escritura.** Cada escritura única de recurso lleva, en el **mismo** `update`, `flags.mtrol.resourceMark = { transactionId, step }`; el desgaste de armadura la lleva en el Item. Un solo lugar por documento alcanza porque un recibo abierto impide otra operación sobre ese personaje.
- `actor-resource-service.js`: `operation` recibe `mark` para sumarlo a su `update`. Cubre `mp-cost`, `mp-refund`, `meditate`, `dharma-spend`, `destiny-adjust`, `damage`, `consumable`, `passive-effect`, `gm-resource-set`.
- `damage-authorized.js`: intención y marca en HP y armadura, haya o no `execution`. Con armadura destruida, primero defensa 0 con marca y después el borrado.
- `orb-management-service.js`: marca junto con `system.orbs`.
- Las operaciones con varios documentos (`class-resource-update`, `pending-competence`) y las de ficha (nivel, raza, reinicio diario, Despertares) no llevan marca: usan P3 por intención, su reconciliación actual o P5.

**P3. Clasificación única**, función pura `classifyInterruptedReceipt(receipt, marks)`:

| Evidencia | Cierre |
| --- | --- |
| sin `applying`, o sin intención en operaciones que la registran | `failed / no-effects` |
| `resource-applied`, `orb-applied` o todos los pasos del daño confirmados | `completed`, con el resultado guardado |
| intención sin confirmar, marca propia presente | paso aplicado |
| intención sin confirmar, marca propia ausente | paso no aplicado, **sólo** en un cliente recargado o tras un relevo, nunca en el mismo cliente que envió la escritura |
| daño con unos pasos aplicados y otros no | `completed` con `resolution.outcome = "partial"` y el detalle; el derecho de daño **sigue** en revisión |
| recibo heredado con intención y sin marca, documento ausente o evidencia contradictoria | sin cambio: P5 |

El cierre guarda `resolution` con el formato de `resolveMpReceiptRecord`. `reviewDamageReceipt` no toma un parcial como completo: E1 conserva su criterio.

**P4. Cuándo corre.** (a) En el pase de recuperación, para los personajes y **todos** los combates, antes de marcar `recovery-required`. (b) En `execute`, antes de rechazar por un recibo ajeno: si no está en curso y la evidencia decide, se cierra y la operación sigue. Siempre en el GM principal, con `AuthorityScope`.

**P5. Salida del GM.**
- CANCELAR DAÑO cierra también los recibos de esa operación que sigan abiertos: `damage.apply`, `:destiny` y los de pasivas. Mismo permiso y mismo cierre reanudable que hoy para el MP. No modifica valores.
- Para los que no tienen una acción asociada, el aviso actual «requieren revisión del GM» abre un diálogo por personaje: operación, fecha, valores actuales y qué consta. Un solo botón, «Los valores están bien, destrabar», que registra quién y cuándo. Si hay que corregir un valor, el GM lo hace en la ficha como siempre.

**P6. Cerrojo.** `checkpoint` y `transition` rechazan un recibo que ya no está abierto; como la intención se guarda antes de escribir, la operación vieja se detiene ahí. Todas las rutas de daño, recursos y Orbes que hoy no pasan `authority` capturan el `AuthorityScope` al entrar.

**Compatibilidad.** Los recibos v1.4.x sin marca siguen P3 por intención y pasos; lo que no se pueda decidir va a P5. Así también se destraban personajes ya bloqueados. Sin migración.

## 4. Dependencias y ownership
- **ST-H2 comparte `actor-resource-service.js` y puede usar esta marca** en lugar de `consumableCredit`. Orden recomendado: REC-H1 y después ST-H2. Si ST-H2 entra antes, conserva su marca y REC-H1 la reconoce.
- Independiente de ST-H1, PICKUP y #24.
- Archivos: `scripts/runtime/{transaction-coordinator,receipt-store,recovery-coordinator}.js`, `interrupted-receipt.js` (nuevo, puro), `scripts/core/ready.js` (A6); `scripts/actors/actor-resource-service.js`, `scripts/combat/{damage-authorized,mp-engine}.js`, `scripts/rolls/{dharma-spend-service,mtrol-dharma-karma}.js`, `scripts/progression/orb-management-service.js`, `scripts/actions/action-damage-engine.js` (sólo el cierre), un diálogo en `scripts/ui/`.

## 5. Tests y criterios de aceptación
- RED: los barridos de §1 como tests (en combate, fuera de combate, tercer personaje). Hoy fallan.
- GREEN: en los mismos cortes, **0 bloqueos** tras el pase, salvo los sembrados a propósito como contradictorios, que se destraban por P5. En todos, los totales no cambian durante la recuperación.
- Relevo con el GM anterior vivo: no escribe después de un recibo cerrado, y el nuevo no declara «sin efectos» si existe la marca.
- Mismo cliente con respuesta perdida: no se declara «sin efectos» mientras la escritura pueda estar en viaje.
- Recibos v1.4.x sembrados en cada estado; combate que el GM no está viendo.
- Regresión sin relajar aserciones: `forge-e1-*`, `damage-*`, `fg-h12-*`, `recovery-*`, `authority-*`, `orb-*`, `phase6-*`, `consumable-service`, `mode-in-combat`. El test R5 que hoy espera el rechazo `conflicting-actor-transaction` debe conservarse para un MP realmente ambiguo. CI completa sobre el SHA entregado.
- **Foundry (QA, dos GM y un jugador):** recargar el GM durante un daño en combate y fuera de él, y volver a dañar; CANCELAR DAÑO y volver a dañar; relevo de GM; personaje bloqueado con v1.4.11 que se destraba al actualizar; un combate normal sin cortes, con los mismos resultados y tarjetas.

## 6. Riesgos
- Una escritura ya enviada por un GM relevado no se cancela (ADR 0001). Si llega después del cierre, el valor final puede ser el viejo; P6 y la regla de «marca ausente» reducen esa ventana, no la eliminan.
- Toca el coordinador compartido por todas las operaciones: es el mayor riesgo de regresión de los tres contratos. Por eso P1 y P3 van en commits separados.
- Una Carta de Karma o Dharma ya publicada puede quedar en el chat aunque el contador no se haya escrito. Se informa en el detalle; no se corrige sola.
- Un daño a medias sigue siendo decisión del GM: se destraba el personaje, no se completa el daño.

## 7. Fases
| Fase | Contenido | Horas (estimadas) |
| --- | --- | --- |
| 1 | Barridos como RED; P1 y P6 | 1–1,5 |
| 2 | Clasificación pura, P4 y marcas | 1,5–2 |
| 3 | Salida del GM (P5) | 1 |
| 4 | Foundry | 1–1,5 |
| 5 | Correcciones de QA (una ronda) | 1 |

Total: 5,5–7 h de trabajo de Claude. No incluye la espera de Codex ni de Juan.

**Mínimo útil** si hay que recortar: P1 + P3 sin marcas + CANCELAR DAÑO de P5 (2,5–3 h). Destraba los casos con evidencia y los daños con acción asociada; quedan sin salida los cortes ambiguos fuera de combate.

## 8. Preguntas para Codex
1. ¿Es correcto cerrar «sin efectos» por marca ausente tras un relevo, con el GM anterior todavía conectado?
2. P4(b) resuelve dentro de `execute`: ¿puede cruzarse con la cola del mismo personaje o con FG-H12?
3. ¿Un `completed` con resultado parcial rompe a algún lector de recibos además de `reviewDamageReceipt`?
