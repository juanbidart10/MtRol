# Brief — wave3/hud-01 (MT Action HUD, release 1.5.0)

RIESGO: MEDIO (shell del HUD: archivos UI nuevos) · ALTO (API de lectura del motor para el tooltip, contrato HUD-ENGINE-API) · OWNER: A7 (frente F) · RAMA: `wave3/hud-01` · BASE: `develop@ee7ed4d`
REVISIÓN PREVENTIVA CODEX: requerida para «Contrato HUD-ENGINE-API» (decisión de API compartida en `scripts/actions`/`scripts/combat`/`scripts/rolls`). El shell R1 no la necesita.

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
- Tiradas de atributo desde el HUD (decisión abierta de Dirección, ATTR-INTERACTION-01): ranura inerte con etiqueta.
- Preparar Dharma desde el HUD (estado local de la hoja): pendiente.
- Implementación de HUD-ENGINE-API (solo contrato).
- Assets visuales definitivos (los produce Dirección).

## Invariantes
- HUD-INV-01 Sin motor paralelo: el HUD no calcula fórmulas, bonificadores, costes ni disponibilidad; solo presenta lo que devuelven funciones nativas.
- HUD-INV-02 Ejecución única: activar una ranura llama exactamente una vez al mismo handler que el botón de la hoja (`_onCompetenciaRoll`, `_onUseConsumable`, `_onPrepareTurn`) sobre la instancia `actor.sheet`; comparte su candado de reentrada.
- HUD-INV-03 Consulta sin efectos: construir el tooltip o el contexto del HUD no tira dados, no consume recursos/turnos/cooldowns y no escribe documentos.
- HUD-INV-04 Frontera de escritura: el HUD solo escribe en el `User` actual (flag `mtrol.actionHud`) y en sus settings de alcance usuario/cliente. Nunca escribe en Actor ni Item. No requiere GM.
- HUD-INV-05 Ownership de actor: el HUD solo se monta para actores tipo `personaje` sobre los que el usuario es OWNER (GM incluido); las reglas de turno/autoridad las sigue validando el motor.
- HUD-INV-06 Desactivado = inerte: con el HUD desactivado los atajos no consumen la tecla (devuelven `false`) y no hay render.

## Contrato
- Descriptor de ranura (persistido): `{ kind: "item", itemId }` | `{ kind: "attribute", attribute }` (uno de los 9 de `FX_ATRIBUTOS`) | `{ kind: "utility", utility: "prepare-turn" }` | `null`. Validado y normalizado al leer; lo inválido se descarta a `null`.
- Config por actor: `{ version: 1, activeBank: 0..2, theme: "auto"|"physical"|"magical"|"hybrid", banks: [3 × { label (≤24), slots: [10 descriptores] }] }`.
- Escritura: `user.setFlag("mtrol", "actionHud.actors.<actorId>", config)` solo si `user` es el usuario actual; `actorId` validado `[A-Za-z0-9_-]{1,64}`.
- Activación: `activate(actor, descriptor, { shiftKey })` → resultado del handler nativo o `false`; errores del motor se muestran como los muestra la hoja. Atributo/ítem ausente/hoja incompatible → `false` con aviso, sin llamadas al motor.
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
| Drop de Item del actor | `classifyItemDropData` (`scripts/sheets/actors/personaje-item-drag-policy.js`) |
| Ejecución | `actor.sheet._onCompetenciaRoll` / `_onUseConsumable` / `_onPrepareTurn` con evento sintético |
| Dominio de clase | `getEffectiveClassDomain` (`scripts/actors/class-registry.js`) |

## Contrato HUD-ENGINE-API (para revisión preventiva de Codex; NO implementado en R1)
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
- Conflicto de atajos 1–0 con las macros del núcleo (`executeMacro`): el HUD registra con precedencia `PRIORITY` y solo consume la tecla si está activo con actor.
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
