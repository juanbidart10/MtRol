# Brief — wave3/attr-interaction-01 (ATTR-INTERACTION-01: tiradas de atributo solicitadas por el GM)

RIESGO: CRÍTICO en el núcleo (estado persistente nuevo de mundo, autoridad, recovery ante desconexión, contrato compartido con GROUND-MOVE-01); ALTO en presentación (chat, diálogos). El plan lo clasificaba ALTO; se eleva por criterio de AGENTS.md («persistencia, recovery, contratos compartidos») · OWNER: A5 (lidera; núcleo y turnos) + A1 (adaptación aditiva del motor de tiradas) · RAMA: `wave3/attr-interaction-01` · BASE: `develop@ee7ed4d`
REVISIÓN PREVENTIVA CODEX: requerida (decisiones: almacén de solicitudes, verificación del resultado por ChatMessage, outbox de resultado para dominios)

## Objetivo
Que el GM solicite tiradas de atributo (individuales y cooperativas), dentro y fuera de combate, usando los nueve atributos existentes y el motor de tiradas existente, con resolución registrada en chat, consumo de turno según configuración y una coordinación robusta entre turnos, desconexiones y cierre manual.

## Alcance
Incluido: modelo de solicitud individual y cooperativa; persistencia y autoridad; tirada por el motor nativo (crítico, pifia, Dharma/Karma, Preparación, efectos y orbes tal como hoy); suma cooperativa con anulación por pifia; resolución automática y cierre manual del GM; solicitudes reactivas; consumo de turno vía `wave3-turn-consume-api.md`; tarjetas de chat; interfaz programática para otros dominios (GROUND-MOVE-01).
Excluido: atributos nuevos o derivados; reglas nuevas de dados; tiradas opuestas (`opposition.*` existente); HUD-01 (sólo se expone la API); que el jugador inicie solicitudes (pregunta abierta 3); recompensas o efectos automáticos del éxito (salvo el outbox para dominios).

## Estado real (develop@ee7ed4d)
- Atributos canónicos: `MTROL_PROGRESSION_ATTRIBUTE_KEYS` (`actors/progression-engine.js:5–15`): resistencia, carisma, fuerza, inteligencia, voluntad, aura, percepcion, destreza, suerte; etiquetas en `constants/attribute-fx.js`. `constants/attribute.js` está vacío (AT-H1).
- Tirada de atributo de la hoja: `_executeAtributoRoll` (`sheets/actors/personaje-sheet.js:2013–2066`): guard de turno, fórmula `1d10 + <valor>`, `mtrolRoll(...)`, y para destreza/fuerza/aura/suerte `grantMovementFromResolvedRoll`.
- Motor: `mtrolRoll(formula, actor, flavor, cardContext, { dharmaSpend })` (`rolls/mtrol-rolls.js:83–393`): Preparación (`consumePreparation`, `turn-system.js:633–674`), Dharma, `mtrolEvaluarDadosMtrol` (cadena crítica, pifia), efectos, orbes; crea el ChatMessage con `mtrolCreateRollMessage` (`rolls/chat-rolls.js:150–214`) y devuelve `{ pifia, critico, total, roll, rolls, ... }` **sin** el id del mensaje y **sin** aceptar flags propios del mensaje.
- Metadatos de tarjeta: `buildMtrolCardMetadata` (`ui/chat-card-assets.js:247–…`) guarda `flags.mtrol.rollCard` con `state` (`fumble`/`critical`/`normal`) y `total`.
- Modelo de confianza vigente: el cliente propietario tira y el Primary acepta su resultado (p. ej. `grantMovementFromResolvedRoll` envía `finalResult` por socket, `turn-system.js:1061–1075`).
- Turnos: `getActionGuard` (`turn-system.js:690–776`); eventos semánticos `mtrolRoundEnd`/`mtrolTurnStart` emitidos por el Primary (`turn-system.js:1751–1795`).

## Invariantes
- AT-INV-1: una sola tirada válida por participante y solicitud (`attemptId` único; tiradas posteriores se registran como «tardías» y no cuentan).
- AT-INV-2: el resultado proviene de un ChatMessage creado por el motor nativo con la vinculación de la solicitud; ningún resultado se acepta sólo por payload de socket.
- AT-INV-3: pifia → contribución 0 de ese participante, sin afectar a los demás; crítico → se usa el total computado nativo.
- AT-INV-4: éxito ⇔ `total ≥ dificultad` (individual) o `Σ contribuciones ≥ dificultad` (cooperativa).
- AT-INV-5: la resolución se persiste una vez (`outcome` inmutable tras escribirse); su presentación y su outbox son idempotentes.
- AT-INV-6: el turno sólo se consume a través de la API compartida y según la política de la solicitud; fuera de combate o reactiva, nunca.
- AT-INV-7: sólo el Primary escribe el almacén (frontera `persistAtBoundary`, ADR 0001).

## Contrato

### Almacén
Setting de mundo `mtrol.attributeRequests` (`scope: "world"`, `config: false`), repositorio propio `AttributeRequestRepository` con cola por cliente, comprobación de revisión local y **frontera desde el primer día**: `persistAtBoundary({ writeGuard, authority }, "attributeRequests:settings.set", …)` sin `await` entre validación y escritura (la lección de LEDGER-AUTH-01; no se reutiliza `tradeRuntime`). Compactación: se conservan todas las abiertas y las 200 cerradas más recientes.
Nota: las settings de mundo se replican a todos los clientes; la dificultad no es secreta (un secreto requeriría otro almacén y no está en la definición aprobada).

Esquema (`schemaVersion: 1`):
```
requests[requestId] = {
  requestId, kind: "individual" | "cooperative",
  status: "open" | "resolved" | "closed" | "cancelled",
  description, difficulty,                 // entero ≥ 0
  reactive: bool,                          // reactiva: fuera de turno, nunca consume
  turnPolicy: { consumesTurn: bool, consumesTurnOnFailure: bool },
  expiry: "manual" | "round-end",          // pregunta abierta 4 (sólo cooperativa)
  combatId: string | null,                 // combate al crearse (informativo)
  origin: { kind: "gm" | <dominio>, ref: string | null },
  createdBy, createdAt, revision,
  participants[participantKey] = {
    actorUuid, attribute,                  // atributo ∈ MTROL_PROGRESSION_ATTRIBUTE_KEYS
    status: "pending" | "rolling" | "rolled" | "void" | "absent",
    attemptId: string | null, rollingBy: userId | null, messageId: string | null,
    result: { total, state, contribution } | null,
    turn: { operationId, signature, claimed, outcome: "consumed" | "released" | "skipped" | null } | null,
    late: [ { messageId, total, state } ]  // tiradas posteriores, no cuentan
  },
  outcome: null | { success, value, difficulty, resolvedBy: "auto" | "manual", closedBy, at, messageId,
                    handlers: { [originKind]: "pending" | "done" } }
}
```
Individual = un participante; cooperativa = 1..N participantes (mismo o distinto atributo por participante; un Actor no puede figurar dos veces).

### Comandos (registro de comandos + sockets; ejecución en el Primary)
| Comando | Quién | Payload | Efecto |
| --- | --- | --- | --- |
| `attr.request-create` | GM | `{ kind, description, difficulty, participants: [{ actorUuid, attribute }], reactive, turnPolicy?, expiry? }` | Valida atributos y Actors; defaults: `consumesTurn = !reactive && combate activo`, `consumesTurnOnFailure = false`, `expiry = "manual"` (provisional). Persiste, publica la tarjeta de solicitud. |
| `attr.roll-begin` | OWNER del Actor participante o GM | `{ requestId, participantKey }` | Exige `open` y participante `pending` (o `rolling` del mismo usuario: devuelve el mismo `attemptId`). En combate y no reactiva: `claimTurnAction` con `operationId = attr:<requestId>:<participantKey>`; rechaza `ATTR_NOT_YOUR_TURN` si no es su turno. Devuelve `{ attemptId, formula, flavor, cardContext, messageFlags }`. |
| `attr.roll-submit` | el cliente que tiró (o el hook del Primary) | `{ requestId, participantKey, attemptId, messageId }` | Verifica el mensaje (abajo), registra resultado, aplica turno del participante (cooperativa) y evalúa resolución automática. Idempotente por `attemptId`. |
| `attr.roll-abort` | quien hizo `roll-begin` o GM | `{ requestId, participantKey, attemptId }` | Sólo si no existe mensaje vinculado a ese `attemptId`: participante → `pending`, `releaseTurnClaim`. Con mensaje existente se comporta como `roll-submit`. |
| `attr.request-close` | GM | `{ requestId, mode: "resolve" \| "cancel" }` | `resolve`: pendientes → `absent` (contribución 0), `rolling` → se cierra sin esperar (su mensaje posterior queda en `late`); resuelve. `cancel`: sin `outcome` de éxito; libera claims. |
| `attr.request-inspect` | GM | `{ requestId }` | Lectura. |

### Tirada (motor existente)
- A1 agrega en `mtrolRoll` dos opciones aditivas: `messageFlags` (se fusiona en `flags` del mensaje sin pisar `flags.mtrol.rollCard`) y el retorno `messageId` (el id del ChatMessage creado). Sin otros cambios de comportamiento.
- A1 extrae `buildAttributeRollFormula(actor, attribute)` (`scripts/rolls/attribute-roll.js`, nuevo) con la fórmula vigente `1d10 + <valor>`; la hoja puede adoptarla después (pedido a A2, no requerido).
- El cliente que tira llama `mtrolRoll(formula, actor, flavor, { family: "check", categoryLabel: "Atributo", title, attributeRequest: true }, { dharmaSpend, messageFlags: { mtrol: { attributeRequest: { requestId, participantKey, attemptId } } } })`. No se llama `grantMovementFromResolvedRoll`: una solicitud del GM no es una tirada de movimiento.
- Crítico, pifia, Dharma/Karma, Preparación, efectos y orbes: sin cambios; el resultado es `flags.mtrol.rollCard.total` / `state` del mensaje.

### Verificación del resultado (Primary)
Un `messageId` se acepta si: existe en `game.messages`; `flags.mtrol.attributeRequest` coincide en `requestId`/`participantKey`/`attemptId`; `speaker.actor` es el Actor del participante; el autor es `rollingBy` o un GM; `flags.mtrol.rollCard.family === "check"` y la fórmula base corresponde a `buildAttributeRollFormula(actor, attribute)` evaluada con el valor actual (si el atributo cambió entre begin y submit se acepta con registro de aviso). `contribution = state === "fumble" ? 0 : total`.
Además del submit del cliente, el Primary escucha `createChatMessage` y auto-somete los mensajes con vinculación (cubre la desconexión justo después de tirar). Lo que llegue primero gana; el segundo es `duplicate`.
Confianza: equivalente al modelo vigente (el cliente propietario evalúa sus dados). Riesgo residual documentado, no ampliado.

### Resolución
- Individual: al registrar el único resultado. `success = state !== "fumble" && total ≥ difficulty`.
- Cooperativa: automática cuando todos los participantes están `rolled` o `void`. `value = Σ contribution`; `success = value ≥ difficulty`. Manual: `attr.request-close` (`absent` aporta 0).
- Escritura única de `outcome` (y `status: "resolved"`); luego tarjeta de resolución (checkpoint `outcome.messageId`, idempotente por búsqueda previa con `flags.mtrol.attributeResolution.requestId`); luego outbox de handlers (abajo).

### Consumo de turno (vía API compartida)
- Individual en combate, no reactiva: claim en `roll-begin`; en la resolución: éxito → `commitTurnConsumption` si `consumesTurn`; fallo → commit si `consumesTurnOnFailure`, si no `releaseTurnClaim`. Tirada abortada (el motor devuelve `null`, p. ej. Dharma inválido) → el cliente llama `attr.roll-abort` (`{ requestId, participantKey, attemptId }`) → participante vuelve a `pending` y se libera el claim.
- Cooperativa: cada participante consume **su** turno al registrar su tirada, porque el resultado del grupo puede llegar en turnos de otros. Mapeo (interpretación MASTER de la regla aprobada, a validar en la revisión): contribución válida → commit si `consumesTurn`; pifia → commit si `consumesTurnOnFailure`, si no release.
- Reactiva: sin claim; puede tirarse fuera del turno propio; no consume el turno siguiente (la API devuelve `applicable: false`).
- Fuera de combate: sin claim.
- El modo de consumo (agotar / avanzar) es el de la API (pregunta abierta 1).

### Coordinación (turnos, desconexión, cierre manual)
| Situación | Comportamiento |
| --- | --- |
| Participante fuera de su turno (no reactiva) | `roll-begin` rechazado `ATTR_NOT_YOUR_TURN`; la solicitud sigue abierta y la tarjeta muestra «esperando su turno». |
| Participante desconectado | La solicitud sigue abierta; al reconectar ve su tarjeta. El GM puede tirar por un Actor que controla (es OWNER) o cerrar manualmente. |
| Desconexión entre `roll-begin` y el mensaje | Participante `rolling`. Si el mensaje existe → el hook del Primary lo somete. Si no existe, al volver el mismo usuario obtiene el mismo `attemptId` y puede tirar. Si cambia el turno, el claim queda `skipped`. |
| Desconexión tras el mensaje | El hook `createChatMessage` del Primary somete; sin pérdida. |
| Reinicio del Primary / relevo | Paso de recovery `attribute-requests` (`registerRecoveryStep`, W3-INFRA): para cada participante `rolling`, buscar mensaje vinculado → someter; para claims con firma vencida → `releaseTurnClaim`/registrar `skipped`; reevaluar resolución automática; reintentar presentación y handlers `pending`. |
| Cierre manual con participantes `rolling` | Se resuelve con lo registrado; un mensaje posterior va a `late` (visible en la tarjeta, no cuenta). |
| Fin de ronda | Si `expiry === "round-end"`: en `mtrolRoundEnd` el Primary ejecuta el cierre `resolve`. Con `manual` (valor provisional), la solicitud sigue abierta en rondas siguientes. Pregunta abierta 4. |
| Combate termina con la solicitud abierta | Sigue abierta; las tiradas restantes ya no consumen turno. |
| Actor participante borrado | Participante `absent` con aviso; si todos los restantes están resueltos, resolución automática. |

### Interfaz para otros dominios (GROUND-MOVE-01)
- `createAttributeRequest(spec, { authority })` (Primary, programática; misma validación que el comando; `origin: { kind, ref }` obligatorio para dominios; campo opcional `turnOperationId` para reutilizar un claim de turno que el dominio ya abrió, p. ej. GROUND-MOVE-01, en lugar de abrir uno nuevo en `roll-begin`).
- `registerAttributeRequestOutcomeHandler(originKind, handler)`: tras persistir `outcome`, el servicio marca `outcome.handlers[kind] = "pending"`, invoca `handler({ request, outcome }, { authority })` y marca `done`. El handler debe ser idempotente por `requestId` (el recovery lo reintenta mientras esté `pending`). No hay otro motor de tiradas ni otra ruta de resolución.

### Chat
- Tarjeta de solicitud (creada por el Primary; `flags.mtrol.attributeRequestCard.requestId`): descripción, participantes y atributo, dificultad, estado por participante, botón «Tirar» para quien controla al participante, botones GM «Cerrar» / «Cancelar». Se re-renderiza desde el almacén (proyección; la tarjeta no es fuente de verdad).
- Mensajes de tirada: los del motor nativo.
- Mensaje de resolución: éxito/fracaso, valor vs dificultad, desglose de contribuciones (pifias marcadas como anuladas), forma de cierre.
- Escrituras de chat del Primary vía `authoritativeWrite("chatMessage:create:attribute-request" | "chatMessage:update:attribute-request")`.

## Dependencias
- W3-INFRA (`wave3-turn-consume-api.md`): API de turno y `registerRecoveryStep`.
- A1: cambio aditivo en `mtrol-rolls.js` (opciones `messageFlags`, retorno `messageId`) + `attribute-roll.js`. Sin cambios en `dice-engine.js` ni en reglas de dados.
- No depende de LEDGER-AUTH-01 (no usa `tradeRuntime`).
- Bloquea a GROUND-MOVE-01 (interfaz programática + outbox) y a HUD-01 (slots de atributo, según pregunta 3).

## Ownership (lista cerrada)
Directorio nuevo `scripts/interactions/` asignado a A5 para la ola 3 (registrar en AGENTS.md).
| Archivo | Agente |
| --- | --- |
| `scripts/interactions/attribute-request-schema.js` (nuevo) | A5 |
| `scripts/interactions/attribute-request-repository.js` (nuevo; `persistAtBoundary`) | A5 |
| `scripts/interactions/attribute-request-service.js` (nuevo; resolución, turnos, outbox, recovery) | A5 |
| `scripts/interactions/attribute-request-commands.js` (nuevo; registro + sockets propios con `get…ForSocketAction`) | A5 |
| `scripts/interactions/attribute-request-presenter.js` (nuevo; tarjetas) | A5 |
| `scripts/interactions/attribute-request-ui.js` (nuevo; diálogo GM, botón «Tirar», cliente que invoca `mtrolRoll`) | A5 |
| `templates/interactions/*.hbs`, `styles/interactions/*.css` (nuevos) | A5 |
| `scripts/rolls/mtrol-rolls.js` (aditivo) y `scripts/rolls/attribute-roll.js` (nuevo) | A1 |
| `scripts/core/init.js` (registro), `scripts/core/sockets.js` (+1 bloque de ruteo como los existentes, `sockets.js:181–187`) | A6 delegado a A5 (registrar) |
| `tests/attr-request-*.test.mjs` | A5 |
| `tests/attr-roll-binding.test.mjs` | A1 |
| guardrails / `phase6-socket-command-adoption` | MASTER (pedido) |

Paralelo con PICKUP-01: sin archivos comunes (la API de turno la commitea MASTER idéntica; `init.js`/`sockets.js` sólo los toca este frente; PICKUP registra en `init.js` en otra sección: MASTER compone).

## Riesgos y escenarios adversariales
1. Jugador fabrica un mensaje con flags de vinculación sin tirar: el mensaje debe tener `rolls` y `rollCard` del motor; queda como riesgo residual igual al modelo actual (el cliente es dueño de su evaluación). No se amplía.
2. Doble tirada por dos clientes del mismo jugador: `attemptId` único por participante; la segunda `roll-begin` del mismo usuario recibe el mismo `attemptId`; un segundo mensaje con el mismo `attemptId` va a `late`.
3. Dos GM: sólo el Primary escribe; el otro GM opera por socket.
4. Relevo entre registrar el resultado y escribir `outcome`: el nuevo Primary reevalúa la resolución desde el almacén (idempotente).
5. Relevo entre `outcome` y el handler: outbox `pending` → reintento.
6. Atributo modificado entre begin y submit: aceptado con aviso (la fórmula ya se evaluó).
7. Preparación: `mtrolRoll` consume Preparación como cualquier tirada nativa; una tirada abortada la cancela por el mecanismo existente (`consumePreparation` cancela la reserva ante error).
8. Crecimiento del setting: compactación de cerradas.

## Criterios de aceptación
1. Individual: éxito con total = dificultad; fracaso con total < dificultad; pifia = fracaso; crítico usa el total con cadena.
2. Cooperativa: suma de válidas; pifia anula sólo a su participante; auto-resolución al último; cierre manual con ausentes; tardías no cuentan.
3. Turno: individual en combate consume según `turnPolicy`; fallo no consume salvo `consumesTurnOnFailure`; reactiva fuera de turno no consume; fuera de combate nunca; tirada abortada libera.
4. Desconexión y reinicio en cada punto de la tabla de coordinación: sin pérdida de tiradas ni doble conteo.
5. Fault injection de relevo en cada escritura del repositorio y de chat: cero escrituras tras el relevo.
6. `mtrolRoll` sin las opciones nuevas: comportamiento y tests de A1 intactos (`dice-engine-characterization`, `roll-visualization-single-source`, `chat-roll-breakdown`, `dharma-*`).
7. Outbox: el handler de un dominio se ejecuta al menos una vez y su efecto exactamente una (idempotencia del handler, test con handler falso).
8. Suite completa sin regresiones.

## Tests (RED primero)
- `tests/attr-request-schema.test.mjs`, `tests/attr-request-repository.test.mjs` (frontera, revisión, relevo), `tests/attr-request-individual.test.mjs`, `tests/attr-request-cooperative.test.mjs`, `tests/attr-request-turns.test.mjs` (ambos modos de la API), `tests/attr-request-coordination.test.mjs` (tabla de coordinación completa), `tests/attr-request-outbox.test.mjs`, `tests/attr-roll-binding.test.mjs` (A1: `messageFlags` y `messageId`).
- L2: `turn-*`, `combat-*`, `dharma-*`, `chat-*`, `authority-*`, `recovery-*`.
- Runtime Foundry: GM + 2 jugadores; individual fuera de combate; individual en combate en ambos modos de turno; cooperativa con participantes en turnos distintos, una pifia y un crítico; jugador desconectado y reconectado; recarga del Primary con un participante `rolling`; Dice So Nice activo (sin doble animación).

## Estimación
Individual 2,5 dA + cooperativa 2,5 dA + 2 rondas (confianza M).

## Preguntas abiertas a Dirección
1. «Consumir el turno» (avanzar vs agotar): resuelto por la API compartida; ambos modos soportados.
3. ¿El jugador puede tirar un atributo por iniciativa propia desde el HUD? El diseño no lo necesita: si la respuesta es sí, el slot del HUD usa la tirada de hoja existente (con `buildAttributeRollFormula`), sin crear solicitudes; si es no, el slot sólo lista y abre solicitudes pendientes del jugador.
4. ¿Una solicitud cooperativa caduca al terminar la ronda? Soportado por `expiry` (`manual` | `round-end`); valor provisional `manual` (no pierde tiradas) hasta la decisión.

## Hallazgos
| ID | Sev. | Tipo | Evidencia | Impacto | Módulos | Corrección | Esfuerzo | ¿Bloquea? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AT-H1 | P3 | P | `scripts/constants/attribute.js` vacío (0 bytes); la lista canónica está en `actors/progression-engine.js:5–15` y las etiquetas en `constants/attribute-fx.js` | Riesgo de una tercera lista divergente de atributos | constants, rolls, actors | ATTR importa `MTROL_PROGRESSION_ATTRIBUTE_KEYS`; no crear lista nueva; limpiar el archivo vacío en una tarea BAJO | 0,1 dA | No |
| AT-H2 | P3 | M | `mtrolRoll` (`rolls/mtrol-rolls.js:83–393`) no devuelve el id del ChatMessage ni acepta flags del mensaje | Ningún dominio puede vincular de forma verificable una tirada nativa con una solicitud | rolls | Opciones aditivas `messageFlags` + retorno `messageId` (A1, dentro de ATTR) | 0,3 dA | Sí, a ATTR-INTERACTION-01 (resuelto dentro del alcance) |
