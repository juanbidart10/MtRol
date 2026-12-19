# Brief — wave3/hud-01 (MT Action HUD, release 1.5.0)

RIESGO: MEDIO (shell del HUD: archivos UI nuevos) · ALTO (API de lectura del motor para el tooltip, contrato HUD-ENGINE-API) · OWNER: A7 (frente F) · RAMA: `wave3/hud-01` · BASE: `develop@ee7ed4d`
REVISIÓN PREVENTIVA CODEX: requerida para «Contrato HUD-ENGINE-API» (decisión de API compartida en `scripts/actions`/`scripts/combat`/`scripts/rolls`). El shell R1 y el delta R2 no la necesitan. **Estado del contrato: PENDIENTE de QA preventiva de Codex; no implementado.**

## R4 — Atajos por defecto con prioridad contextual (decisión de Dirección 2026-12-19)
- Se **conservan** las combinaciones por defecto (1–0, Alt+1/2/3, `[`/`]`, Alt+H) aunque coincidan con el núcleo (HUD-F07), con tres protecciones:
  1. Prioridad contextual: registro con `CONST.KEYBINDING_PRECEDENCE.PRIORITY` (`ACTION_HUD_KEYBINDING_PRECEDENCE`, resuelto por `resolveActionHudKeybindingPrecedence`), así el HUD mira la tecla antes que el núcleo. `onDown` devuelve `true` (consume) solo si el contexto aplica: HUD activado **y renderizado** (`app.rendered`), personaje propio y, para 1–0, ranura asignada en el banco activo. En cualquier otro caso devuelve `false` y la tecla sigue a la acción del núcleo (macro de la hotbar, página de macros, orden de objetos del canvas). Alt+H no coincide con el núcleo y alterna siempre.
  2. Reasignación completa: los 16 ids se registran con una sola combinación `editable` (copia independiente de las constantes), sin `uneditable` y `restricted: false` (test).
  3. Escritura: guard puro `scripts/ui/hud/action-hud-key-guard.js` (`isHudTypingTarget`, `isHudTypingContext`, `isHudKeyRepeat`). Con foco en `input`, `textarea`, `select`, `contenteditable`, editor ProseMirror (`.ProseMirror` / `<prose-mirror>`), `data-keyboard-focus` o descendientes de un contenedor editable (target del evento o `document.activeElement`), ningún atajo actúa ni consume. El núcleo ya trata esos elementos como foco (`KeyboardManager#hasFocus`); el guard es defensa en profundidad.
- Repetición: registro con `repeat: false` (Foundry no llama a `onDown` por repetición) y, además, el controlador ignora `context.repeat`/`event.repeat`: si el contexto aplica la repetición se absorbe sin actuar (no se filtra a la macro); si no aplica, no consume.
- Puente `createActionHudKeyHandlers(getController)` en `action-hud-keybindings.js`, usado por `hud.js`: pasa `{ repeat }` al controlador y sin controlador no consume.
- Sin cambios de reglas ni de rutas de ejecución: la activación sigue siendo la misma llamada única al handler nativo.

## R3 — Mejoras independientes (2026-12-19, no bloqueadas por ST-H1/ST-H2)
- HUD-F04 (i18n): todos los textos visibles del HUD usan claves `MTROL.ActionHud.*` en `lang/es.json` y `lang/en.json` (`system.json` declara ambos). Helper `scripts/ui/hud/action-hud-i18n.js` (`hudLocalize`/`hudFormat`): delega en `game.i18n` si la clave existe en el idioma activo; si no hay `game.i18n`, falla o falta la clave, usa una tabla de respaldo en español idéntica a `lang/es.json` (paridad fijada por test). Settings y atajos se registran con la clave en `name`/`hint`, porque `game.i18n` no está cargado en `init` y Foundry los localiza al mostrarlos. Los textos de la plantilla los resuelve el controlador (`labels`, `ariaLabel`, `dharmaTitle`). Fuera del HUD: los nombres de atributo siguen saliendo de `FX_ATRIBUTOS` (`scripts/constants/attribute-fx.js`), y los motivos de rechazo los da el motor nativo tal cual.
- HUD-F03 (constantes): `scripts/ui/hud/action-hud-constants.js` reúne bancos (3), ranuras (10), versión, tipos de ranura y utilidades, tipos de arrastre, flag (`mtrol` / `actionHud`), settings, ids y combinaciones por defecto de atajos, temas y mapa dominio→tema. `model`, `storage`, `keybindings` y `theme` las importan y reexportan con los nombres de R1/R2, así que ningún import existente se rompe. Los archivos `scripts/constants/{attribute,config,combat-types,item-types}.js` siguen vacíos: son constantes canónicas del sistema (MASTER/A6), no del HUD.
- HUD-F07 (atajos del núcleo): verificado contra la tabla oficial de controles de Foundry VTT (https://foundryvtt.com/article/controls). Coinciden: 1–0 = «Activate Hotbar Slot»; Alt+1/2/3 = «Swap to Hotbar Page by Number» (el núcleo usa Alt+1…5); `[`/`]` = «Send Canvas Objects to the Back/Front» (Canvas Layer Controls). Alt+H no figura. Se documentó en `ACTION_HUD_CORE_KEYBINDING_CONFLICTS`. El código fuente del núcleo no está en el repo, así que los ids internos de acción no se verificaron. Sin cambio de combinaciones por defecto (decisión de Dirección): `PRIORITY`, consumo solo con el HUD visible y un personaje propio, todo reasignable.
- Accesibilidad: `aria-label` en todos los botones (bancos, pasos, Dharma, configuración, ocultar, ranuras y vaciar), asa y lista de ranuras etiquetadas, `aria-describedby` hacia el tooltip, tooltip también con foco de teclado (`focusin`/`focusout`), `:focus-visible` en CSS. Sin personaje propio, todas las operaciones del controlador son no-op sin escrituras (test).
- Sin cambios: HUD-F06 (código de hoja, de otro dueño) y HUD-ENGINE-API (sigue pendiente de QA preventiva de Codex, no implementado).

## R2 — Decisiones de Dirección aplicadas (2026-12-19)
- DEC-05: HUD activado por defecto (`mtrol.actionHudEnabled`, `default: true`, alcance `user` con caída a `client`); cada usuario lo apaga desde la configuración, el botón del HUD o Alt+H.
- DEC-06: utilidades «Preparar» (`_onPrepareTurn`), «Quemar Dharma» (interruptor del HUD, ver DEC-08) y «Finalizar turno». Finalizar turno usa el punto de entrada nativo existente que un jugador ya puede usar: `endTurn()` de `scripts/combat/turn-system.js`, el mismo que llama el botón «Finalizar turno» del tracker (`turn-tracker-adapter.js`, visible para GM u OWNER del combatiente activo). El HUD lo ofrece solo si el personaje del HUD es el combatiente activo (más restrictivo que el tracker); la autoridad la sigue validando `endTurnAuthoritative` en el GM primario. Sin lógica de turno nueva; el consumo de turno por acción sigue en DEC-01 (contrato en PR #16).
- DEC-07: atajos 1–0, Alt+1/2/3, `[`/`]`, Alt+H registrados con `game.keybindings.register` (ids `mtrol.actionHudSlot1..10`, `actionHudBank1..3`, `actionHudPrevBank`, `actionHudNextBank`, `actionHudToggle`), todos con una sola combinación `editable` reasignable y sin `uneditable`. Conflictos conocidos: 1–0 = macros de la hotbar del núcleo; Alt+1/2/3 = cambio de página de macros del núcleo (confirmado en R3 contra la tabla oficial, ver HUD-F07; `[`/`]` también coinciden con orden de objetos del canvas). Mitigación (R4): precedencia `PRIORITY` y la tecla solo se consume con el HUD activado y renderizado, un personaje propio y (1–0) ranura asignada; nunca mientras se escribe; Alt+H siempre se consume (alternar). Cada usuario puede reasignarlos en Configurar controles.
- DEC-08: Dharma igual que la hoja. Con «Quemar Dharma» armado, la siguiente ranura elegible llama a `sheet._onPrepareDharma` con un control `.mtrol-dharma-action` sintético con los mismos `data-mtrol-action-key` (`item:<id>` / `attribute:<attr>`) y `data-mtrol-formula` que la plantilla; ese handler abre el selector nativo `selectDharmaSpendForRoll` (selección de dados idéntica) y guarda el gasto en el estado transitorio de la hoja. Después se llama al handler de ejecución con un evento cuyo `closest(".mtrol-dharma-action")` devuelve ese control, así que la hoja lee el gasto con `_getPreparedDharmaSpend` y lo limpia como siempre. Si el selector se cancela no hay gasto y el HUD no ejecuta. Elegibles: las mismas que tienen control Dharma en la hoja (competencias, ataques, hechizos con `mtrolDharmaEligible` y atributos); no elegibles: slots de Habilidad Especial, consumibles y utilidades. El armado es de sesión, se consume en el siguiente intento y nunca se persiste.
- DEC-03: ranuras de atributo activas vía `_onRollAtributo` (misma ruta que el botón Ejecutar del atributo: `getActionGuard`, `mtrolRoll`, movimiento por atributo, FX).
- HUD-ENGINE-API: no implementado; tooltip sigue parcial. Contrato refinado abajo (campos `dharma` y acciones de atributo).

## Objetivo
HUD flotante de acciones que complementa la hoja del personaje: tres bancos de diez ranuras, configurables por drag & drop, ejecutadas con los mismos puntos de entrada nativos que usa la hoja, con tooltip de solo lectura.

## Alcance
Incluido (R1):
- Aplicación `ApplicationV2` flotante sin marco, desplazable por asa propia, con posición persistida por usuario.
- Activación/desactivación individual por usuario (setting de alcance `user`, con caída a `client` si el núcleo no lo ofrece).
- 3 bancos × 10 ranuras; nombres de banco editables; cambio de banco por botones y atajos.
- Atajos `game.keybindings`: ranuras 1–0 (`Digit1`…`Digit0`), banco directo Alt+1/2/3, banco anterior/siguiente `[`/`]`, alternar HUD Alt+H. Todos editables desde Configurar controles.
- Configuración por drag & drop: paleta propia del HUD (modo configuración) con competencias, ataques, habilidades especiales, hechizos, consumibles, atributos y utilidades; además acepta drops `Item` de la hoja (objetos) y del propio actor; mover/intercambiar entre ranuras; vaciar ranura.
- Persistencia de bancos por personaje y usuario: flag del **User actual** `flags.mtrol.actionHud.actors.<actorId>`.
- Tema automático por dominio de clase (`getEffectiveClassDomain`): físico carmesí, mágico violeta, híbrido esmeralda; override por personaje y usuario. CSS por variables (`--mtrol-hud-*`) listo para recibir assets sin rediseño.
- Ejecución delegada a la hoja nativa (`PersonajeSheet`) y servicios existentes; tooltip con los campos que exponen funciones puras existentes.

Excluido (R1):
- Cualquier cambio en `scripts/runtime/**`, `scripts/actions/**`, `scripts/rolls/**`, `scripts/combat/**`, `scripts/trade/**`, `scripts/ground/**`, `scripts/sheets/**`.
- (R1) Tiradas de atributo y Dharma desde el HUD: habilitados en R2 por DEC-03 y DEC-08.
- Implementación de HUD-ENGINE-API (solo contrato).
- Assets visuales definitivos (los produce Dirección).

## Invariantes
- HUD-INV-01 Sin motor paralelo: el HUD no calcula fórmulas, bonificadores, costes ni disponibilidad; solo presenta lo que devuelven funciones nativas.
- HUD-INV-02 Ejecución única: activar una ranura llama exactamente una vez al mismo handler que el botón de la hoja (`_onCompetenciaRoll`, `_onUseConsumable`, `_onPrepareTurn`, `_onRollAtributo`) sobre la instancia `actor.sheet`, o a `endTurn()` (mismo punto de entrada que el tracker); comparte su candado de reentrada. Con Dharma armado, antes se llama una vez a `_onPrepareDharma` (selector nativo).
- HUD-INV-07 Dharma sin regla propia (R2): el HUD no calcula costes, dados elegibles ni efectos de Dharma; solo arma el flujo de la hoja. El único dato espejado es la fórmula de vista previa del atributo (`1d10 + {{system.atributos.<attr>}}` de la plantilla), fijada por test de paridad (HUD-F05).
- HUD-INV-03 Consulta sin efectos: construir el tooltip o el contexto del HUD no tira dados, no consume recursos/turnos/cooldowns y no escribe documentos.
- HUD-INV-04 Frontera de escritura: el HUD solo escribe en el `User` actual (flag `mtrol.actionHud`) y en sus settings de alcance usuario/cliente. Nunca escribe en Actor ni Item. No requiere GM.
- HUD-INV-05 Ownership de actor: el HUD solo se monta para actores tipo `personaje` sobre los que el usuario es OWNER (GM incluido); las reglas de turno/autoridad las sigue validando el motor.
- HUD-INV-06 Desactivado = inerte: con el HUD desactivado los atajos no consumen la tecla (devuelven `false`) y no hay render.

## Contrato
- Descriptor de ranura (persistido): `{ kind: "item", itemId }` | `{ kind: "attribute", attribute }` (uno de los 9 de `FX_ATRIBUTOS`) | `{ kind: "utility", utility: "prepare-turn" | "burn-dharma" | "end-turn" }` | `null`. Validado y normalizado al leer; lo inválido se descarta a `null`.
- Config por actor: `{ version: 1, activeBank: 0..2, theme: "auto"|"physical"|"magical"|"hybrid", banks: [3 × { label (≤24), slots: [10 descriptores] }] }`.
- Escritura: `user.setFlag("mtrol", "actionHud.actors.<actorId>", config)` solo si `user` es el usuario actual; `actorId` validado `[A-Za-z0-9_-]{1,64}`.
- Activación: `activate(actor, descriptor, { shiftKey, lockKey, dharma })` (`dharma: true` solo lo pasa el controlador cuando «Quemar Dharma» está armado) → resultado del handler nativo o `false`; errores del motor se muestran como los muestra la hoja. Atributo/ítem ausente/hoja incompatible → `false` con aviso, sin llamadas al motor.
- Tooltip: `describe(actor, descriptor)` → modelo de campos `{ id, label, value, status: "ok"|"pending"|"na" }`; HTML escapado.
- Idempotencia: doble activación concurrente de la misma ranura se descarta en el HUD (candado por actor+banco+ranura) y además en la hoja (candado nativo).

## Fuentes nativas usadas (solo lectura salvo ejecución)
| Dato / acción | Función existente |
| --- | --- |
| Fórmula configurada, coste MP, stack MP, rol, disponibilidad y motivo | `prepareExecutableItemData` (`scripts/sheets/actors/personaje-sheet-view-model.js`, misma vista que la hoja) |
| Cooldown y rondas restantes | `getItemCooldownStatus(item, getTurnContext())` (`scripts/combat/turn-system.js`) |
| Fórmula de daño | `getCanonicalDamageFormula` (`scripts/actions/combat-ability-policy.js`) |
| Oposición/capacidades (restricciones) | `resolveActionDefinition` (`scripts/actions/action-definition-resolver.js`) |
| Naturaleza física/mágica | `classifyCombatActionNature` (`scripts/combat/combat-library-view-model.js`) |
| Ruta de Habilidad Especial | `findSpecialAbilitySlotForItem` (`scripts/combat/special-ability-service.js`) |
| Consumible: efecto, cantidad, validez | `getConsumableConfiguration`, `canUserUseConsumable` (`scripts/items/consumable-service.js`) |
| Preparar: disponibilidad | `getPrepareGuard` (`scripts/combat/turn-system.js`) |
| Atributo: disponibilidad (R2) | `getActionGuard(actor)` (`scripts/combat/turn-system.js`), el mismo guard de `_executeAtributoRoll` |
| Finalizar turno (R2) | `endTurn()` (`scripts/combat/turn-system.js`), mismo que el botón del tracker; disponibilidad con `getTurnContext()` |
| Dharma (R2) | `_onPrepareDharma` → `selectDharmaSpendForRoll`; `_getPreparedDharmaSpend`; elegibilidad `prepareExecutableItemData().mtrolDharmaEligible` |
| Drop de Item del actor | `classifyItemDropData` (`scripts/sheets/actors/personaje-item-drag-policy.js`) |
| Ejecución | `actor.sheet._onCompetenciaRoll` / `_onUseConsumable` / `_onPrepareTurn` / `_onRollAtributo` con evento sintético |
| Dominio de clase | `getEffectiveClassDomain` (`scripts/actors/class-registry.js`) |

## Contrato HUD-ENGINE-API (PENDIENTE de revisión preventiva de Codex; NO implementado en R1 ni R2)
Motivo: el tooltip obligatorio pide fórmula completa resuelta, bonificadores totales y desglose, coste HP y requisitos de combate completos. Hoy esos datos solo existen dentro de la ejecución (`resolverCompetencia` → `mtrolRoll`, con `mtrolPrepararRollData` y modificadores contextuales) y no hay una función pura que los exponga sin tirar.

Propuesta: `describeAction({ actor, item, declaredMode = null, specialSlot = null, user = game.user, context = getTurnContext() })` en `scripts/actions/` (dueño A5), exportada como función pura.
- Salida (objeto congelado):
  - `formula: { configured, resolved, terms: [{ label, expression, value|null, source }] }` — `resolved` reemplaza referencias `@…` con los mismos datos que usa `mtrolPrepararRollData`, sin evaluar dados.
  - `bonuses: { total, entries: [{ id, label, value, source: "attribute"|"competency"|"equipment"|"state"|"effect"|"contextual" }] }` — mismo cálculo que alimenta el desglose del chat (`chat-roll-breakdown`), sin `Roll.evaluate`.
  - `damage: { formula, nature: "physical"|"magical", resolved }`.
  - `costs: { mp: { total, base, stack, stackable }, hp: { total } }` — `hp.total = 0` explícito si el motor no tiene coste HP para esa acción.
  - `cooldown: { configured, roundsRemaining, availableAtRound }` con el contexto de turno real.
  - `availability: { allowed, reasonCode, humanReason, reactive }` — misma decisión que `getActionGuard` + ruta especial + cooldown + elegibilidad de oposición (la misma que hoy compone `prepareExecutableItemData`).
  - `restrictions: [{ code, humanReason }]` — oposición requerida, solo reacción, objetivo requerido, restricción de dominio físico/mágico/híbrido, modos de ejecución, autoridad GM requerida por coste MP.
  - (R2) `dharma: { eligible, actionKey, previewFormula }` — misma clave y fórmula que la hoja usa en `.mtrol-dharma-action`; elimina el espejo de fórmula de atributo del HUD (HUD-F05).
- (R2) Alcance: además de ítems, `describeAction({ actor, attribute })` para tiradas de atributo (fórmula `1d10 + valor` que arma `_executeAtributoRoll`, guard de turno, Dharma).
- (R2) Opcional, mismo dueño A2: exponer en la hoja (o en un servicio) `prepareDharmaForAction(actor, actionKey, formula)` con inicialización perezosa del estado transitorio, para que el HUD no inicialice `_mtrolPreparedDharmaSpends` (HUD-F06).
- Garantías: sin `Roll`, sin `evaluate`, sin `update`/`setFlag`/sockets, sin notificaciones; determinista para el mismo estado; mismo resultado que la ejecución usaría para la parte no aleatoria (test de paridad: `describeAction(...).formula.resolved` = fórmula que recibe `mtrolRoll` en la ejecución).
- Consumidores: HUD (tooltip), opcionalmente la hoja.
- Tests requeridos al implementarla: paridad describe/ejecución por categoría (competencia, combate, hechizo, básico, contraataque, especial orbe), ausencia de efectos (doubles que fallan ante escritura/tirada), contexto de turno (cooldown y disponibilidad en combate), dominio de clase.

## Dependencias
- Lectura de módulos A2 (`personaje-sheet-view-model.js`, `personaje-item-drag-policy.js`, `consumable-service.js`) y A5 (`turn-system.js`, `action-definition-resolver.js`, `combat-ability-policy.js`, `special-ability-service.js`, `combat-library-view-model.js`) sin modificarlos.
- Registro en `scripts/core/init.js` (A6): +1 import, +1 llamada `registerMtrolActionHud()` (settings y keybindings deben registrarse en `init`; el render se engancha en `ready` desde el propio módulo).
- `styles/mtrol.css` (MASTER): +1 `@import` de `styles/ui/action-hud.css`.

## Ownership (lista cerrada)
Nuevos: `scripts/ui/hud.js` (vacío en base), `scripts/ui/hud/action-hud-*.js`, `templates/apps/action-hud.html`, `styles/ui/action-hud.css`, `tests/hud-01-*.test.mjs`, este brief. Aditivos: `scripts/core/init.js`, `styles/mtrol.css`.

## Riesgos
- Delegar en métodos `_on*` de la hoja acopla el HUD a firmas internas de `PersonajeSheet` (A2). Mitigación: verificación de existencia del método (ranura inerte si falta) y test estático de las firmas. Seguimiento: extraer la orquestación de `_executeCompetenciaRoll` a un servicio (hallazgo HUD-F02).
- Conflicto de atajos 1–0, Alt+1/2/3 y `[`/`]` con el núcleo: el HUD registra con precedencia `PRIORITY` y solo consume la tecla si su contexto aplica (R4); no actúa mientras se escribe.
- Escrituras de flag de User frecuentes (cambio de banco): una escritura por acción del usuario.

## Criterios de aceptación
1. Con el HUD activo y un personaje propio, se ven 3 bancos × 10 ranuras; el HUD se arrastra y su posición se conserva al recargar.
2. Arrastrar desde la paleta una competencia/ataque/hechizo/habilidad especial/consumible/atributo/utilidad la asigna; recargar conserva la asignación por personaje y usuario.
3. Teclas 1–0 activan las ranuras del banco activo; Alt+1/2/3 y `[`/`]` cambian de banco; son reasignables.
4. Activar una ranura ejecuta exactamente el mismo flujo que el botón de la hoja (tirada, coste, turno, cooldown, oposición, críticos/pifias, chat), con los mismos avisos de rechazo.
5. El tooltip muestra nombre, imagen, tipo, fórmula configurada, daño, coste MP, cooldown/rondas restantes, disponibilidad, restricciones conocidas y descripción; bonificadores/desglose, fórmula resuelta y coste HP figuran como «pendiente (HUD-ENGINE-API)».
6. Pasar el mouse no tira dados ni escribe documentos.
7. Tema automático por dominio con override; un jugador nunca escribe en Actor por usar el HUD.
8. `npm test` 0 fail.

## Tests
`tests/hud-01-model.test.mjs` (modelo bancos/ranuras, normalización, drop parsing, tema) y `tests/hud-01-runtime.test.mjs` (persistencia/claves, settings y scope, keybindings, activación delegada con espías, tooltip sin efectos, enable/disable, contexto, guardrails estáticos de imports). Runtime Foundry requerido (Juan): render, arrastre, atajos frente a macros del núcleo, ejecución por categoría como GM y jugador.

## Delta R3 · QA Codex Wave 3 · API-01
Origen: QA Codex Wave 3 (19/12/2026) §4, API-01 · P1 de contrato. Autorización de Dirección del mismo día: corrección contractual focalizada. Este delta **reemplaza** las garantías de paridad del bloque «Contrato HUD-ENGINE-API» anterior donde lo contradiga; el resto se conserva. Sigue **sin implementar** (no hay código HUD-ENGINE-API en esta rama). Bloquea la API definitiva y la completitud HUD de release; no bloquea el shell R4/R5.

**1. Preparación pura única (fuente común).**
- Se define `prepareActionEvaluation(inputs)` (nombre provisional, dueño A5 en `scripts/actions/`, con la parte de tiradas delegada a A1): función pura que devuelve un `PreparedAction` congelado. La **ejecución** (`resolverCompetencia` → `mtrolRoll`, `_executeAtributoRoll`, rutas de combate/hechizo/especial) y la **lectura** (`describeAction`, tooltip HUD, hoja) consumen el mismo `PreparedAction`. Prohibido que la lectura recalcule por su cuenta o replique plantillas (cierra HUD-F05).
- `describeAction` pasa a ser una proyección de presentación de `PreparedAction`; no contiene lógica de fórmula, bonificadores, costes ni disponibilidad propia.

**2. Entradas efectivas congeladas.** `PreparedAction.inputs` (Object.freeze profundo) contiene, como mínimo:
- `actorRef`, `itemRef` | `attribute`, `mode` (modo de ejecución declarado: normal, oposición, contraataque, especial/slot), `specialSlot`.
- `target`: token objetivo (`targetToken` uuid + actor uuid) o `null` explícito; nunca leído implícitamente de `game.user.targets` dentro de la función.
- `rollModifiers`: lista explícita de modificadores contextuales (p. ej. el `+ 2` observado por Codex) con `id`, `value`, `source`.
- `formulaFallback`: fórmula de respaldo explícita usada cuando el ítem no define fórmula.
- `sources`: `{ attributes, competencies, equipment, states, effects, contextual }` con la versión/revisión leída de cada fuente.
- `turnContext` (ronda, turno, combatiente activo) y `user` (id, rol), pasados por el llamador.
La firma vigente del bloque anterior (sin `rollModifiers`, `targetToken` ni `formulaFallback`) queda **rechazada**.

**3. Comparación normalizada.** La paridad compara la **misma representación normalizada**: `{ formula: <fórmula con referencias @… ya resueltas, términos ordenados y espacios normalizados>, data: <rollData normalizado usado para resolverla> }`. Las referencias se resuelven **antes** de comparar, con los mismos datos que `mtrolPrepararRollData`. Queda prohibido comparar literalmente la cadena que hoy llega a `mtrolRoll` (con referencias sin resolver) contra `resolved`.

**4. Factores conocidos vs dependientes de la tirada.**
- `known`: términos y bonificadores determinables antes de tirar (atributo, competencia, equipo, estados, efectos estáticos, modificadores contextuales congelados). Sólo éstos suman a `bonuses.knownTotal`.
- `conditional`: factores cuyo valor depende del resultado o de efectos posteriores (Preparación, Dharma, críticos/cadenas, pifia, efectos `on-roll`, ActiveEffects que modifican tras la evaluación). Se listan con `id`, `label`, `trigger`, `source` y `value: null` (o rango declarado por el motor si existe). **Nunca se inventa un total** para efectos pendientes: `total` sólo se expone si `conditional` está vacío; si no, `total = null` y `knownTotal` + lista `conditional`.

**5. Invalidación.** `PreparedAction` lleva `revisionKey` derivada de `sources`. Se invalida (y la lectura se recalcula; la ejecución nunca usa uno viejo) ante cambios de: equipo (equipar/desequipar, slot, durabilidad/mejoras), atributos, competencias, estados, `ActiveEffect` del actor **y embebidos en Items** (creación, borrado, `disabled`, cambios), contexto de turno y objetivo. La ejecución vuelve a preparar en la frontera y compara `revisionKey` con la lectura mostrada sólo con fines de diagnóstico.

**6. Regresiones requeridas al implementar (por categoría: atributo, competencia, combate, hechizo, básico, contraataque, especial orbe, consumible).** Cada caso declara: referencias usadas (`@…`), fórmula de ejemplo, **dos contextos** distintos (p. ej. con y sin modificador contextual / objetivo / efecto embebido), disponibilidad (`availability.allowed` + `reasonCode`) y desglose (`known` y `conditional`). Paridad: `normalize(prepare(inputs))` de lectura = `normalize` que recibe la ejecución, en ambos contextos. Incluye el caso Codex: misma base `1d20 + 1d12 + 1d10 + 8` y, con modificador contextual, `… + 2`.

**7. Dobles de ausencia de efectos.** La preparación y la lectura se ejecutan con dobles que **fallan** (throw) ante: `Roll`/`evaluate`/`mtrolRoll`, escrituras (`update`, `setFlag`, `create*`, `delete*`), consumo de recursos (MP/HP/consumibles), Preparación, Dharma (gasto o inicialización de estado transitorio), turno (`endTurn`, claims, `nextTurn`), socket y notificaciones (`ui.notifications`, `ChatMessage`).

**Pendiente (fuera de R5):** HUD-02 (P2, etiqueta de tecla tras reasignación: `keyLabelForSlot` muestra el número de ranura y no el binding vigente) queda registrado y no se corrige en esta revisión.

## HUD-VISUAL R1 (rama `wave3/hud-visual`, apila sobre PR #15 2eb8e65 + PR #22 5ae2f91)
- Motor nativo del HUD (`action-hud-engine.js`): agrega `describeAction` (HUD-ENGINE-API), `getTargetToken` (primer objetivo del usuario, igual que la hoja al ejecutar) e `installInvalidation` (`installActionEvaluationInvalidation`).
- Servicio (`action-hud-actions.js`): si el motor ofrece `describeAction`, competencias/ataques/hechizos/especiales y atributos se describen solo con su resultado: fórmula efectiva y resuelta, desglose conocido (`bonuses.known`, con «salvo pifia») y condicional (`bonuses.conditional`, etiquetas por id con i18n), daño (fórmula → resuelta), Dharma (`dharma.eligible`), coste MP/HP (`costs`), cooldown, disponibilidad (`availability`) y lista de restricciones (`restrictions`, bloqueantes/avisos). Sin campos «Pendiente». Motores sin `describeAction` (dobles de tests R1–R5) conservan la descripción de Gate 1 sin cambios.
- HUD-F05 retirado en el motor nativo: la vista previa Dharma del atributo es `describeAction(...).dharma` (clave y fórmula); `attributeSheetDharmaFormula` queda solo como respaldo. Paridad con la plantilla `1d10 + {{system.atributos.<attr>}}` fijada por test para los nueve atributos.
- Tooltip: listas `role="list"` con `aria-label`, tarjeta `role="group"` con nombre accesible y `data-available`; todo escapado. Presentador (`createActionHudTooltipPresenter`) que sobrevive a renders y repinta el tooltip abierto.
- Invalidación: `hud.js` instala los hooks del HUD-ENGINE-API; eventos globales o del personaje del HUD (`isActionHudInvalidationRelevant`) repintan el tooltip y programan el refresco de ranuras.
- Solo lectura: test con dobles que fallan ante Roll, escrituras de Actor/Item/User/settings, handlers de hoja (tirada, consumible, Preparar, Dharma), `endTurn`, `socket.emit`, `ChatMessage.create` y notificaciones durante hover/render de todas las categorías.
- Decisión visible: con `describeAction`, un ataque que requiere objetivo se muestra «No disponible» hasta apuntar (misma restricción `TARGET_REQUIRED` que la ejecución); se actualiza con el hook `targetToken`.
