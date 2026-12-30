# Brief — wave3/attr-interaction-01 (ATTR-INTERACTION-01: tiradas de atributo solicitadas por el GM)

RIESGO: CRÍTICO en el núcleo (estado persistente nuevo de mundo, autoridad, recovery ante desconexión, contrato compartido con GROUND-MOVE-01); ALTO en presentación (chat, diálogos). El plan lo clasificaba ALTO; se eleva por criterio de AGENTS.md («persistencia, recovery, contratos compartidos») · OWNER: A5 (lidera; núcleo y turnos) + A1 (adaptación aditiva del motor de tiradas) · RAMA: `wave3/attr-interaction-01` · BASE: `develop@ee7ed4d` · RELEASE OBJETIVO: 1.5.0 (individual + cooperativa)
REVISIÓN PREVENTIVA CODEX: requerida (decisiones: almacén de solicitudes, verificación del resultado por ChatMessage, outbox de resultado para dominios, autorización GM de interacciones especiales)
REVISIÓN DEL CONTRATO: R2 (2026-12-19) — alineado a DEC-01..DEC-04 y, en lo que toca a la tirada, a DEC-05..08 (HUD).

## Decisiones de Dirección aplicadas
- **DEC-01:** el consumo de turno avanza automáticamente (API compartida, sin modos).
- **DEC-02:** una interacción de atributo configurada para consumir el turno lo consume **también si la tirada falla** (fracaso o pifia). Se elimina `consumesTurnOnFailure`: `turnPolicy = { consumesTurn: bool }`. ATTR es la interfaz del pickup especial (PICKUP-01, 1.5.0) y del transporte (GROUND-MOVE-01, 1.5.1).
- **DEC-03:** el jugador puede tirar atributos **por iniciativa propia** con las reglas nativas (tirada de hoja existente, sin crear solicitudes); además existen las solicitudes del GM; las interacciones especiales requieren autorización del GM (los dominios la implementan con la interfaz programática de este contrato).
- **DEC-04:** la solicitud cooperativa queda activa hasta alcanzar la dificultad o hasta que el GM la cierre; **sin caducidad por ronda**; una contribución por participante; se resuelve automáticamente al alcanzar el objetivo; las contribuciones posteriores al cierre se rechazan con código explícito; la pifia anula sólo la contribución propia.
- **DEC-05..08 (HUD, alineación):** el HUD (activo por defecto) expone «Preparar» y «Quemar Dharma»; la selección de Dharma/dados de la tirada de una solicitud replica la de la hoja, sin reglas alternativas.

## Objetivo
Que el GM solicite tiradas de atributo (individuales y cooperativas), dentro y fuera de combate, usando los nueve atributos existentes y el motor de tiradas existente, con resolución registrada en chat, consumo de turno según configuración (con avance automático, también en fallo) y una coordinación robusta entre turnos, desconexiones y cierre manual. Las tiradas de atributo por iniciativa del jugador siguen la ruta nativa de la hoja (DEC-03).

## Alcance
Incluido: modelo de solicitud individual y cooperativa; persistencia y autoridad; tirada por el motor nativo (crítico, pifia, Dharma/Karma, Preparación, efectos y orbes tal como hoy); suma cooperativa con anulación por pifia; resolución automática y cierre manual del GM; solicitudes reactivas; consumo de turno vía `wave3-turn-consume-api.md`; tarjetas de chat; interfaz programática para otros dominios (GROUND-MOVE-01).
Excluido: atributos nuevos o derivados; reglas nuevas de dados (Dharma/dados replican la hoja); tiradas opuestas (`opposition.*` existente); HUD-01 (sólo se expone la API); la tirada de atributo por iniciativa propia del jugador (DEC-03: ya existe en la hoja, `_executeAtributoRoll`, y no crea solicitudes ni cambia de reglas); que el jugador cree solicitudes del GM (las interacciones especiales las pide al GM a través del dominio, p. ej. PICKUP especial, y el GM crea la solicitud); caducidad por ronda (DEC-04); recompensas o efectos automáticos del éxito (salvo el outbox para dominios).

## Estado real (develop@ee7ed4d)
- Atributos canónicos: `MTROL_PROGRESSION_ATTRIBUTE_KEYS` (`actors/progression-engine.js:5–15`): resistencia, carisma, fuerza, inteligencia, voluntad, aura, percepcion, destreza, suerte; etiquetas en `constants/attribute-fx.js`. `constants/attribute.js` está vacío (AT-H1).
- Tirada de atributo de la hoja: `_executeAtributoRoll` (`sheets/actors/personaje-sheet.js:2013–2066`): guard de turno, fórmula `1d10 + <valor>`, `mtrolRoll(...)`, y para destreza/fuerza/aura/suerte `grantMovementFromResolvedRoll`.
- Motor: `mtrolRoll(formula, actor, flavor, cardContext, { dharmaSpend })` (`rolls/mtrol-rolls.js:83–393`): Preparación (`consumePreparation`, `turn-system.js:633–674`), Dharma, `mtrolEvaluarDadosMtrol` (cadena crítica, pifia), efectos, orbes; crea el ChatMessage con `mtrolCreateRollMessage` (`rolls/chat-rolls.js:150–214`) y devuelve `{ pifia, critico, total, roll, rolls, ... }` **sin** el id del mensaje y **sin** aceptar flags propios del mensaje.
- Metadatos de tarjeta: `buildMtrolCardMetadata` (`ui/chat-card-assets.js:247–…`) guarda `flags.mtrol.rollCard` con `state` (`fumble`/`critical`/`normal`) y `total`.
- Modelo de confianza vigente: el cliente propietario tira y el Primary acepta su resultado (p. ej. `grantMovementFromResolvedRoll` envía `finalResult` por socket, `turn-system.js:1061–1075`).
- Turnos: `getActionGuard` (`turn-system.js:690–776`); eventos semánticos `mtrolRoundEnd`/`mtrolTurnStart` emitidos por el Primary (`turn-system.js:1751–1795`).

## Invariantes
- AT-INV-1: una sola contribución por participante y solicitud (`attemptId` único; un segundo mensaje del mismo participante o cualquier mensaje posterior al cierre se rechaza con código explícito y no cuenta, DEC-04).
- AT-INV-2: el resultado proviene de un ChatMessage creado por el motor nativo con la vinculación de la solicitud; ningún resultado se acepta sólo por payload de socket.
- AT-INV-3: pifia → contribución 0 de ese participante, sin afectar a los demás; crítico → se usa el total computado nativo.
- AT-INV-4: éxito ⇔ `total ≥ dificultad` (individual) o `Σ contribuciones ≥ dificultad` (cooperativa). La cooperativa se resuelve con éxito en cuanto la suma alcanza la dificultad (DEC-04); nunca caduca por ronda.
- AT-INV-5: la resolución se persiste una vez (`outcome` inmutable tras escribirse); su presentación y su outbox son idempotentes.
- AT-INV-6: el turno sólo se consume a través de la API compartida y según la política de la solicitud (`consumesTurn`: consume con éxito, fracaso o pifia, DEC-02; avance automático único, DEC-01); fuera de combate o reactiva, nunca; tirada abortada o rechazada por cierre, nunca.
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
  turnPolicy: { consumesTurn: bool },      // DEC-02: si consume, consume también en fallo
  // (R2) sin `expiry`: DEC-04 elimina la caducidad por ronda; cierre sólo por objetivo alcanzado o GM
  combatId: string | null,                 // combate al crearse (informativo)
  origin: { kind: "gm" | <dominio>, ref: string | null },
  turnOperationId: string | null,          // claim abierto por el dominio (pickup especial, transporte)
  createdBy, createdAt, revision,
  participants[participantKey] = {
    actorUuid, attribute,                  // atributo ∈ MTROL_PROGRESSION_ATTRIBUTE_KEYS
    status: "pending" | "rolling" | "rolled" | "void" | "absent",
    attemptId: string | null, rollingBy: userId | null, messageId: string | null,
    result: { total, state, contribution } | null,
    turn: { operationId, signature, claimed, outcome: "consumed" | "released" | "skipped" | null } | null,
    rejected: [ { messageId, reasonCode, at } ]  // auditoría: mensajes rechazados (no cuentan)
  },
  outcome: null | { success, value, difficulty, resolvedBy: "auto" | "manual", closedBy, at, messageId,
                    handlers: { [originKind]: "pending" | "done" } }
}
```
Individual = un participante; cooperativa = 1..N participantes (mismo o distinto atributo por participante; un Actor no puede figurar dos veces).

### Comandos (registro de comandos + sockets; ejecución en el Primary)
| Comando | Quién | Payload | Efecto |
| --- | --- | --- | --- |
| `attr.request-create` | GM | `{ kind, description, difficulty, participants: [{ actorUuid, attribute }], reactive, turnPolicy? }` | Valida atributos y Actors; default `consumesTurn = !reactive && combate activo` (si consume, consume también en fallo, DEC-02). Un campo `expiry` se rechaza (`rejectUnknown`). Persiste, publica la tarjeta de solicitud. |
| `attr.roll-begin` | OWNER del Actor participante o GM | `{ requestId, participantKey }` | Exige `open` y participante `pending` (o `rolling` del mismo usuario: devuelve el mismo `attemptId`). En combate y no reactiva: `claimTurnAction` con `operationId = attr:<requestId>:<participantKey>`; rechaza `ATTR_NOT_YOUR_TURN` si no es su turno. Devuelve `{ attemptId, formula, flavor, cardContext, messageFlags }`. |
| `attr.roll-submit` | el cliente que tiró (o el hook del Primary) | `{ requestId, participantKey, attemptId, messageId }` | Verifica el mensaje (abajo), registra resultado, aplica turno del participante y evalúa resolución automática. Idempotente por `attemptId`. Solicitud no `open` → `ATTR_REQUEST_CLOSED` (DEC-04); participante ya `rolled`/`void` con otro `messageId` → `ATTR_CONTRIBUTION_DUPLICATE`; en ambos casos el mensaje se registra en `rejected` y se libera el claim del intento. |
| `attr.roll-abort` | quien hizo `roll-begin` o GM | `{ requestId, participantKey, attemptId }` | Sólo si no existe mensaje vinculado a ese `attemptId`: participante → `pending`, `releaseTurnClaim`. Con mensaje existente se comporta como `roll-submit`. |
| `attr.request-close` | GM | `{ requestId, mode: "resolve" \| "cancel" }` | `resolve`: pendientes → `absent` (contribución 0), `rolling` → se cierra sin esperar (su mensaje posterior se rechaza con `ATTR_REQUEST_CLOSED` y su claim se libera); resuelve con lo registrado. `cancel`: sin `outcome` de éxito; libera los claims de quienes no tiraron (los turnos ya consumidos por tiradas registradas quedan consumidos: la interacción existió). |
| `attr.request-inspect` | GM | `{ requestId }` | Lectura. |

### Tirada (motor existente)
- A1 agrega en `mtrolRoll` dos opciones aditivas: `messageFlags` (se fusiona en `flags` del mensaje sin pisar `flags.mtrol.rollCard`) y el retorno `messageId` (el id del ChatMessage creado). Sin otros cambios de comportamiento.
- A1 extrae `buildAttributeRollFormula(actor, attribute)` (`scripts/rolls/attribute-roll.js`, nuevo) con la fórmula vigente `1d10 + <valor>`; la hoja puede adoptarla después (pedido a A2, no requerido).
- El cliente que tira llama `mtrolRoll(formula, actor, flavor, { family: "check", categoryLabel: "Atributo", title, attributeRequest: true }, { dharmaSpend, messageFlags: { mtrol: { attributeRequest: { requestId, participantKey, attemptId } } } })`. No se llama `grantMovementFromResolvedRoll`: una solicitud del GM no es una tirada de movimiento.
- Crítico, pifia, Dharma/Karma, Preparación, efectos y orbes: sin cambios; el resultado es `flags.mtrol.rollCard.total` / `state` del mensaje.
- Selección de Dharma/dados (DEC-07/08): el botón «Tirar» de la tarjeta (y el slot del HUD-01) abre **el mismo diálogo de la hoja** para `dharmaSpend`; no hay reglas alternativas ni otra UI de dados.
- Tirada por iniciativa propia (DEC-03): la hoja (y el HUD) siguen llamando `_executeAtributoRoll` con sus reglas nativas (guard de turno, movimiento para destreza/fuerza/aura/suerte); esa tirada no lleva `messageFlags` de solicitud y nunca se somete a una solicitud.

### Verificación del resultado (Primary)
Un `messageId` se acepta si: existe en `game.messages`; `flags.mtrol.attributeRequest` coincide en `requestId`/`participantKey`/`attemptId`; `speaker.actor` es el Actor del participante; el autor es `rollingBy` o un GM; `flags.mtrol.rollCard.family === "check"` y la fórmula base corresponde a `buildAttributeRollFormula(actor, attribute)` evaluada con el valor actual (si el atributo cambió entre begin y submit se acepta con registro de aviso). `contribution = state === "fumble" ? 0 : total`.
Además del submit del cliente, el Primary escucha `createChatMessage` y auto-somete los mensajes con vinculación (cubre la desconexión justo después de tirar). Lo que llegue primero gana; el segundo es `duplicate`.
Confianza: equivalente al modelo vigente (el cliente propietario evalúa sus dados). Riesgo residual documentado, no ampliado.

### Resolución
- Individual: al registrar el único resultado. `success = state !== "fumble" && total ≥ difficulty`.
- Cooperativa (DEC-04): **automática en cuanto `Σ contribution ≥ difficulty`** (éxito), sin esperar al resto; los participantes que no tiraron pasan a `absent` y sus claims se liberan. Si todos los participantes tiraron (`rolled`/`void`) sin alcanzar la dificultad, la solicitud **sigue abierta** (la tarjeta lo indica) hasta que el GM la cierre (`attr.request-close`, `resolve` → fracaso). No hay cierre por ronda ni por fin de combate. `absent` aporta 0.
- Escritura única de `outcome` (y `status: "resolved"`); luego tarjeta de resolución (checkpoint `outcome.messageId`, idempotente por búsqueda previa con `flags.mtrol.attributeResolution.requestId`); luego outbox de handlers (abajo).

### Consumo de turno (vía API compartida)
- Individual en combate, no reactiva: claim en `roll-begin` (o reutiliza `turnOperationId` del dominio); al registrar la tirada: si `consumesTurn` → `commitTurnConsumption` **con éxito, fracaso o pifia** (DEC-02), que consume y avanza (DEC-01); si no → `releaseTurnClaim`. Tirada abortada (el motor devuelve `null`, p. ej. Dharma inválido) → el cliente llama `attr.roll-abort` (`{ requestId, participantKey, attemptId }`) → participante vuelve a `pending` y se libera el claim (no hubo tirada).
- Cooperativa: cada participante consume **su** turno al registrar su tirada (el resultado del grupo puede llegar en turnos de otros): si `consumesTurn` → commit para contribución válida **y para pifia** (DEC-02); si no → release. Una tirada rechazada por cierre (`ATTR_REQUEST_CLOSED`) o duplicada no consume (release del claim de ese intento).
- Orden: el commit de turno se ejecuta **después** de persistir el resultado del participante (y, en individual, el `outcome`), para que el avance automático no deje la resolución a medias; si el avance falla, el recovery reintenta el commit (idempotente, sin doble avance).
- Reactiva: sin claim; puede tirarse fuera del turno propio; no consume el turno siguiente (la API devuelve `applicable: false`).
- Fuera de combate: sin claim.
- Semántica de consumo: avance automático de la API (DEC-01; pregunta 1 RESUELTA).

### Coordinación (turnos, desconexión, cierre manual)
| Situación | Comportamiento |
| --- | --- |
| Participante fuera de su turno (no reactiva) | `roll-begin` rechazado `ATTR_NOT_YOUR_TURN`; la solicitud sigue abierta y la tarjeta muestra «esperando su turno». |
| Participante desconectado | La solicitud sigue abierta; al reconectar ve su tarjeta. El GM puede tirar por un Actor que controla (es OWNER) o cerrar manualmente. |
| Desconexión entre `roll-begin` y el mensaje | Participante `rolling`. Si el mensaje existe → el hook del Primary lo somete. Si no existe, al volver el mismo usuario obtiene el mismo `attemptId` y puede tirar. Si cambia el turno, el claim queda `skipped` (`TURN_ALREADY_ADVANCED`); una tirada posterior fuera de turno se rechaza `ATTR_NOT_YOUR_TURN` hasta su próximo turno. |
| Desconexión tras el mensaje | El hook `createChatMessage` del Primary somete; sin pérdida. |
| Reinicio del Primary / relevo | Paso de recovery `attribute-requests` (`registerRecoveryStep`, W3-INFRA): para cada participante `rolling`, buscar mensaje vinculado → someter; para claims con firma vencida → `releaseTurnClaim`/registrar `skipped`; reevaluar resolución automática; reintentar presentación y handlers `pending`. |
| Cierre manual con participantes `rolling` | Se resuelve con lo registrado; un mensaje posterior se rechaza `ATTR_REQUEST_CLOSED` (registrado en `rejected`, visible en la tarjeta, no cuenta, no consume). |
| Objetivo alcanzado con participantes `rolling` | Igual que el cierre: resolución automática con éxito; mensajes posteriores `ATTR_REQUEST_CLOSED`. |
| Fin de ronda | Sin efecto (DEC-04): la solicitud sigue abierta en rondas siguientes. No se escucha `mtrolRoundEnd`. |
| Combate termina con la solicitud abierta | Sigue abierta; las tiradas restantes ya no consumen turno. |
| Actor participante borrado | Participante `absent` con aviso (aporta 0); la solicitud sigue la regla DEC-04 (se resuelve al alcanzar la dificultad o la cierra el GM). |

### Interfaz para otros dominios (GROUND-MOVE-01)
- `createAttributeRequest(spec, { authority })` (Primary, programática; misma validación que el comando; `origin: { kind, ref }` obligatorio para dominios; campo opcional `turnOperationId` para reutilizar un claim de turno que el dominio ya abrió, p. ej. PICKUP-01 especial (1.5.0) o GROUND-MOVE-01 (1.5.1), en lugar de abrir uno nuevo en `roll-begin`). Con `turnOperationId`, ATTR es el único que hace `commit`/`release` de ese claim según su regla (DEC-02); el dominio nunca hace un segundo commit.
- Interacciones especiales (DEC-03): la autorización del GM la modela cada dominio (solicitud del jugador → decisión del GM → `createAttributeRequest`). ATTR no acepta solicitudes creadas por jugadores; `origin.kind` de dominio exige que la llamada venga del Primary desde un comando de dominio ya autorizado.
- Consumidores registrados en 1.5.0: `ground-pickup-special` (PICKUP-01). En 1.5.1: `ground-carry` (GROUND-MOVE-01).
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
- Bloquea a la modalidad `special` de PICKUP-01 (1.5.0), a GROUND-MOVE-01 (1.5.1) (interfaz programática + outbox) y a HUD-01 (slot de atributo: tirada nativa propia + lista de solicitudes pendientes, DEC-03).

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
2. Doble tirada por dos clientes del mismo jugador: `attemptId` único por participante; la segunda `roll-begin` del mismo usuario recibe el mismo `attemptId`; un segundo mensaje con el mismo `attemptId` se rechaza `ATTR_CONTRIBUTION_DUPLICATE` (registrado en `rejected`, no cuenta, no consume otro turno).
3. Dos GM: sólo el Primary escribe; el otro GM opera por socket.
4. Relevo entre registrar el resultado y escribir `outcome`: el nuevo Primary reevalúa la resolución desde el almacén (idempotente).
5. Relevo entre `outcome` y el handler: outbox `pending` → reintento.
6. Atributo modificado entre begin y submit: aceptado con aviso (la fórmula ya se evaluó).
7. Preparación: `mtrolRoll` consume Preparación como cualquier tirada nativa; una tirada abortada la cancela por el mecanismo existente (`consumePreparation` cancela la reserva ante error).
8. Crecimiento del setting: compactación de cerradas.

## Criterios de aceptación
1. Individual: éxito con total = dificultad; fracaso con total < dificultad; pifia = fracaso; crítico usa el total con cadena.
2. Cooperativa: suma de válidas; pifia anula sólo a su participante; auto-resolución con éxito **al alcanzar la dificultad** (aunque falten participantes); todos tiraron sin alcanzarla → sigue abierta hasta el cierre del GM; sin caducidad por ronda; cierre manual con ausentes; contribuciones posteriores al cierre rechazadas `ATTR_REQUEST_CLOSED`; segunda contribución del mismo participante rechazada `ATTR_CONTRIBUTION_DUPLICATE`.
3. Turno: con `consumesTurn`, la tirada consume y avanza una sola vez **con éxito, fracaso o pifia** (DEC-01/DEC-02); sin `consumesTurn`, nunca; reactiva fuera de turno no consume; fuera de combate nunca; tirada abortada o rechazada libera. Con `turnOperationId` de dominio: un único commit (el de ATTR).
4. Desconexión y reinicio en cada punto de la tabla de coordinación: sin pérdida de tiradas ni doble conteo.
5. Fault injection de relevo en cada escritura del repositorio y de chat: cero escrituras tras el relevo.
6. `mtrolRoll` sin las opciones nuevas: comportamiento y tests de A1 intactos (`dice-engine-characterization`, `roll-visualization-single-source`, `chat-roll-breakdown`, `dharma-*`).
7. Outbox: el handler de un dominio se ejecuta al menos una vez y su efecto exactamente una (idempotencia del handler, test con handler falso).
8. Suite completa sin regresiones.

## Tests (RED primero)
- `tests/attr-request-schema.test.mjs`, `tests/attr-request-repository.test.mjs` (frontera, revisión, relevo), `tests/attr-request-individual.test.mjs`, `tests/attr-request-cooperative.test.mjs`, `tests/attr-request-turns.test.mjs` (consumo en éxito/fracaso/pifia, avance único, `turnOperationId` de dominio, release en abort/rechazo), `tests/attr-request-coordination.test.mjs` (tabla de coordinación completa), `tests/attr-request-outbox.test.mjs`, `tests/attr-roll-binding.test.mjs` (A1: `messageFlags` y `messageId`).
- L2: `turn-*`, `combat-*`, `dharma-*`, `chat-*`, `authority-*`, `recovery-*`.
- Runtime Foundry: GM + 2 jugadores; individual fuera de combate; individual en combate con avance automático (éxito y fracaso consumen); cooperativa con participantes en turnos distintos, una pifia y un crítico, que alcanza el objetivo antes del último participante y que sobrevive a un cambio de ronda; tirada tras el cierre (rechazada); Dharma desde la tarjeta con el mismo diálogo de la hoja; jugador desconectado y reconectado; recarga del Primary con un participante `rolling`; Dice So Nice activo (sin doble animación).

## Estimación
Individual 2,5 dA + cooperativa 2,5 dA + 2 rondas (confianza M).

## Preguntas abiertas a Dirección
1. ~~«Consumir el turno» (avanzar vs agotar).~~ **RESUELTA por DEC-01** (avance automático); regla de fallo **RESUELTA por DEC-02** (consume también en fallo).
3. ~~¿Tirada de atributo por iniciativa propia?~~ **RESUELTA por DEC-03**: sí, con reglas nativas (tirada de hoja; el slot del HUD usa esa ruta y además lista/abre las solicitudes pendientes del jugador); las interacciones especiales requieren autorización del GM.
4. ~~¿La cooperativa caduca al terminar la ronda?~~ **RESUELTA por DEC-04**: no; activa hasta alcanzar la dificultad o cierre del GM; `expiry` eliminado.

No quedan preguntas abiertas en este contrato.

## Hallazgos
| ID | Sev. | Tipo | Evidencia | Impacto | Módulos | Corrección | Esfuerzo | ¿Bloquea? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AT-H1 | P3 | P | `scripts/constants/attribute.js` vacío (0 bytes); la lista canónica está en `actors/progression-engine.js:5–15` y las etiquetas en `constants/attribute-fx.js` | Riesgo de una tercera lista divergente de atributos | constants, rolls, actors | ATTR importa `MTROL_PROGRESSION_ATTRIBUTE_KEYS`; no crear lista nueva; limpiar el archivo vacío en una tarea BAJO | 0,1 dA | No |
| AT-H2 | P3 | M | `mtrolRoll` (`rolls/mtrol-rolls.js:83–393`) no devuelve el id del ChatMessage ni acepta flags del mensaje | Ningún dominio puede vincular de forma verificable una tirada nativa con una solicitud | rolls | Opciones aditivas `messageFlags` + retorno `messageId` (A1, dentro de ATTR) | 0,3 dA | Sí, a ATTR-INTERACTION-01 (resuelto dentro del alcance) |

## Delta R3 · QA Codex Wave 3

Origen: QA preventiva Codex Wave 3 (19/12/2026, `ATTR_INTERACTION_01_PREVENTIVE_QA = CHANGES_REQUIRED`) sobre PR #16 `d5d290f` y autorización de Dirección: GO a esquemas, reglas puras y pruebas; NO-GO a ejecución con efectos hasta AT-01..03 y W3-INFRA. Este delta **no reescribe** el brief; lo no citado sigue vigente.

### AT-01 · P1 · autenticidad del resultado

**Evidencia Codex.** El Primary acepta total y estado de la tarjeta creada por quien tira (`chat-card-assets.js:247–270`); coincidencia de autor, speaker, fórmula y `attemptId` no prueba que el total provenga del motor.

**Cambio requerido (normativo).** *Reemplaza «Verificación del resultado (Primary)» y AT-INV-2.*
1. **Resultado canónico único por intento, calculado bajo autoridad:** la tirada de una solicitud se evalúa en el **Primary** con el motor nativo (`mtrolRoll` con las entradas congeladas en `roll-begin`), que crea el ChatMessage (con `speaker` del Actor) y persiste `{ total, state, formula, terms }` en el participante. El cliente sólo envía la intención (`attr.roll-execute { requestId, participantKey, attemptId, dharmaSpend }`). No se acepta un total calculado por el cliente.
2. **Entradas congeladas en `roll-begin`:** atributo, valor del atributo, fórmula normalizada (`buildAttributeRollFormula`), modificadores aplicables y su origen, `dharmaSpend` validado; se persisten en el participante y la ejecución usa sólo esas.
3. **Rechazo antes de sumar o acreditar:** cualquier divergencia (total, estado, actor, fórmula, origen del mensaje) entre lo persistido y el mensaje → `ATTR_RESULT_UNVERIFIED`, el participante queda `rolling` con aviso al GM y nada se suma ni se acredita.
4. Alternativa (sólo si el motor no puede ejecutarse en el Primary por la regla de Dharma del cliente): verificación contra evidencia independiente de confianza equivalente (p. ej. `Roll` serializado con `evaluate` reproducible verificado en el Primary); hasta que se demuestre, rige el punto 1.

**Tests nuevos (`tests/attr-request-verification.test.mjs`).** Total, estado, actor, fórmula y origen alterados → rechazo sin suma; crítico (total nativo) y pifia (contribución 0) aceptados; mensaje de un cliente sin ejecución del Primary → ignorado.

### AT-02 · P1 · un resultado aceptado no garantiza una sola ejecución

**Evidencia Codex.** Dos clientes del mismo usuario obtienen el mismo `attemptId` y ejecutan `mtrolRoll` dos veces (`mtrol-rolls.js:140–153,189–195,258–284`); la segunda contribución se rechaza después de consumir Preparación o Dharma o aplicar karma. Igual con desconexión tras el efecto y antes del mensaje.

**Cambio requerido (normativo).**
1. **Derecho de ejecución por intento:** `attr.roll-execute` reserva en el almacén (frontera `persistAtBoundary`) `execution: { attemptId, status: "executing", startedAt }` **antes** de cualquier efecto (Dharma, Preparación, karma, dados). Un duplicado con el mismo `attemptId` recibe `ATTR_EXECUTION_IN_PROGRESS` o el resultado persistido, nunca otra ejecución.
2. **Intento incierto:** `executing` sin resultado tras reinicio/relevo → el recovery busca el ChatMessage por `flags.mtrol.attributeRequest.attemptId`; si existe, lo adopta (con AT-01); si no existe pero hay evidencia de gasto (receipt de Dharma/Preparación de ese `attemptId`), RR con aviso al GM; **nunca se vuelve a tirar** automáticamente.
3. Un solo gasto, un solo resultado y un solo consumo de turno por intento.

**Tests nuevos.** Doble `roll-execute` concurrente (un gasto, un mensaje); cierre durante la tirada; reconexión con el mismo `attemptId`; fallo de creación del ChatMessage tras el gasto (RR, sin segunda tirada).

### AT-03 · P1 · entrega durable y cancelación

**Evidencia Codex.** Interrupción entre persistir `outcome` y marcar el handler `pending` deja resolución sin entrega; cancelación sin `outcome` no activa el handler que libera el Ground; una solicitud cerrada pendiente puede salir de las 200 retenidas.

**Cambio requerido (normativo).**
1. *Reemplaza el orden de «Resolución».* `outcome` terminal (incluida **cancelación**: `{ success: false, cancelled: true }`) y la obligación de entrega `outcome.handlers[originKind] = "pending"` se persisten en **la misma escritura**.
2. *Reemplaza la compactación de «Almacén».* El recovery procesa los handlers `pending` **antes** de compactar; la compactación nunca poda una solicitud con handler `pending` ni con participante `executing`/`rolling` (se excluyen del cupo de 200).
3. El handler recibe `requestId` y es idempotente; la reentrega con el mismo `requestId` no repite efectos.

**Tests nuevos.** Interrupción en cada escritura (outcome, handler, presentación); reentrega con el mismo `requestId`; cancelación que libera el Ground vía handler; 201 cierres con un handler `pending` (no se poda); relevo A→B.

**Sin cambios.** DEC-01..04, AT-INV-1, 3–7, semántica de dificultad, contribución por actor, suma cooperativa hasta objetivo o cierre GM, continuidad entre rondas, pifia a cero, consumo por fallo configurado, exención reactiva/fuera de combate; la tirada propia y el HUD básico no dependen de solicitudes del GM. Dependencia: W3-INFRA (TURN-01/02) para consumo de turno. **Estado del delta:** `DESIGN_READY_FOR_PREVENTIVE_QA` (revisión sólo del delta).

## Delta R4 · QA incremental Codex

Origen: QA incremental independiente Codex Wave 3 (19/12/2026, `ATTR_DELTA_QA = CHANGES_REQUIRED`) sobre PR #16 `f7b8443`. Sólo enmienda AT-01 punto 2 y AT-02 del Delta R3 y la fila `attr.roll-abort` (línea 77). **Aceptados por Codex y sin cambios:** evaluación primaria (AT-01 punto 1), resultado y obligación de entrega atómicos y cancelación con entrega (AT-03), reintento idempotente, retención de handlers pendientes fuera del cupo. Reglas puras `ATTR_PURE_QA = PASS` (#18, integrado).

### AT-D01 · P1 · aborto durante la ejecución y momento del gasto

**Hallazgo Codex.** (1) La reserva `execution` impide repetir el `attemptId`, pero si A ya gastó Dharma o Preparación sin crear mensaje, la regla de abort (línea 77; tirada abortada, línea 100) permite volver a `pending` y abrir B con otro `attemptId`: dos gastos, posiblemente dos tiradas. (2) AT-01 punto 2 (línea 209) congela `dharmaSpend` en `roll-begin`, pero el payload de begin no lo recibe: llega en `attr.roll-execute` (línea 208).

**Cambio normativo.**
1. *Enmienda AT-01 punto 2 (línea 209) — momento del gasto.* `roll-begin` congela atributo, valor, fórmula y modificadores (sin `dharmaSpend`). `dharmaSpend` se recibe **sólo** en `attr.roll-execute`, se valida en el Primary con las reglas vigentes de Dharma (las mismas del diálogo de la hoja) y se congela **en la misma escritura** (`persistAtBoundary`) que reserva `execution: { attemptId, status: "executing", dharmaSpend, startedAt }`, antes de cualquier efecto. Inválido → `ATTR_DHARMA_INVALID` sin reserva y sin efectos (el intento sigue `rolling`, reintentable con el mismo `attemptId`). Un `roll-execute` duplicado con distinto `dharmaSpend` → `ATTR_EXECUTION_INPUT_MISMATCH`, sin efectos.
2. *Reemplaza la fila `attr.roll-abort` (línea 77) y la frase de abort de la línea 100 — aborto condicionado a ausencia probada de efectos.* `attr.roll-abort` sólo procede si **no existe** registro `execution` para ese `attemptId` (la reserva precede a todo efecto, por lo que su ausencia prueba que no hubo gasto ni tirada) → participante `pending`, `releaseTurnClaim`. Con `execution` presente:
   - `executing` sin resultado → `ATTR_EXECUTION_IN_PROGRESS`; **no** vuelve a `pending`, **no** se emite otro `attemptId`; se aplica la reconciliación de AT-02 punto 2.
   - resultado persistido → se comporta como `roll-submit` (registro idempotente).
   El valor `null` del motor tras una reserva `executing` (p. ej. Dharma rechazado por el motor) se registra como `execution.status: "aborted-no-effects"` **sólo** si el motor prueba que no aplicó efectos (retorno antes de cualquier gasto); si no, queda `executing` (ambiguo).
3. *Enmienda AT-02 punto 2 (línea 221) — `executing` ambiguo persistente.* Mientras exista `execution.status === "executing"` sin resultado: ningún `roll-begin` nuevo para ese participante, ninguna tirada automática. Persiste tras `attr.request-close` (`resolve` o `cancel`): el participante pasa a `uncertain` (no `absent`, no aporta, no se descarta su posible gasto) y la solicitud puede cerrarse con lo registrado; el handler del dominio recibe `uncertainParticipants`. Persiste tras relevo del Primary: el paso `attribute-requests` sólo busca mensaje (AT-01) y receipts de gasto; nunca re-tira. Resolución manual GM: adoptar mensaje, o declarar «sin efectos» con decisión registrada (`decidedBy`), o RR.

**Invariantes.**
- AT-INV-8: a lo sumo un `attemptId` con efectos posibles por participante y apertura; un nuevo intento exige prueba de ausencia de efectos del anterior.
- AT-INV-9: `dharmaSpend` validado y congelado en la escritura que reserva la ejecución, antes de cualquier efecto.

**Tests (`tests/attr-request-execution.test.mjs`, RED/GREEN).**
| Caso | GREEN |
| --- | --- |
| AD-1 gasto de Dharma aplicado + corte antes del mensaje + `roll-abort` | `ATTR_EXECUTION_IN_PROGRESS`; participante sigue `rolling`; un solo gasto |
| AD-2 tras AD-1, `roll-begin` nuevo | rechazado; sin segundo `attemptId` |
| AD-3 abort sin `execution` | `pending`, claim liberado |
| AD-4 `dharmaSpend` inválido en execute | `ATTR_DHARMA_INVALID`; sin reserva ni efectos |
| AD-5 execute duplicado con otro `dharmaSpend` | `ATTR_EXECUTION_INPUT_MISMATCH` |
| AD-6 cancelación/cierre con `executing` | participante `uncertain`; handler con `uncertainParticipants`; sin re-tirada |
| AD-7 relevo con `executing` sin mensaje | recovery sin tirada; RR con aviso |
| AD-8 corte con mensaje creado y resultado no persistido | adopción del mensaje (AT-01); una contribución |

**Sin cambios.** AT-01 puntos 1, 3, 4; AT-02 puntos 1 y 3; AT-03 completo; DEC-01…04; AT-INV-1…7. Errores nuevos: `ATTR_DHARMA_INVALID`, `ATTR_EXECUTION_INPUT_MISMATCH` (sin efectos). **Estado:** `DESIGN_READY_FOR_PREVENTIVE_QA` (sólo este delta).
