// FORGE-01 E2b — Elegir el uso desde la ficha (contrato §8 y §25.7).
// Hoja y motor reales sobre los dobles de FG-H12; sin Foundry.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, combat, mpOf, openOpposition, state, turn, users } from "./helpers/opposition-response-fixture.mjs";
import { pendingActionCache } from "../scripts/actions/pending-action-cache.js";

const dialogs = [], warnings = [];
let choice = null, whileOpen = null;
globalThis.Dialog = class {
  constructor(config) { this.config = config; }
  render() {
    dialogs.push(this.config);
    whileOpen?.();
    queueMicrotask(() => { this.config.buttons[choice]?.callback(); this.config.close(); });
  }
};
foundry.appv1 = { sheets: { ActorSheet: class { static get defaultOptions() { return {}; } render() {} } } };
globalThis.ui = { notifications: Object.fromEntries(["info", "warn", "error"].map(type => [type, message => warnings.push(message)])) };
Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));
const { PersonajeSheet } = await import("../scripts/sheets/actors/personaje-sheet.js");
const { prepareExecutableItemData } = await import("../scripts/sheets/actors/personaje-sheet-view-model.js");

const BY_USE = { useResolution: "by-use", categoria: "combate", actionType: "attack", resolutionResult: "damage", formula: "1d20",
  damageFormula: "3", danio: "3", actionDomain: "PHYSICAL", requiresOpposition: true, allowedResponses: ["DEFENSE", "DODGE", "COUNTERATTACK"] };

function use(actor, item, options) {
  const sheet = Object.assign(Object.create(PersonajeSheet.prototype), {
    actor, _mtrolPreparedDharmaSpends: new Map(), _getItemFromEvent: () => item, _formulaCompetenciaPorNivel: () => "1d20"
  });
  const currentTarget = { dataset: {}, closest: () => null };
  return sheet._executeCompetenciaRoll({ currentTarget, preventDefault() {}, stopPropagation() {} }, options);
}
function reset(rolls, picked = null) {
  Object.assign(state, { rolls: [...rolls], rolled: 0 });
  dialogs.length = warnings.length = 0;
  choice = picked;
  whileOpen = null;
}
const offered = () => dialogs.map(dialog => Object.values(dialog.buttons).map(button => button.label));

async function ownTurn(t, system) {
  const f = await openOpposition(t);
  combat.flags = {};
  pendingActionCache.actions.clear();
  f.combatant.flags = { mtrol: {} };
  f.attack.flags = {};
  await turn.startCombatantTurnAuthoritative(f.combatant, turn.getTurnContext());
  delete f.attack.system.capabilities;
  Object.assign(f.attack.system, BY_USE, system);
  game.user.targets = new Set([{ id: "t", uuid: null, actor: f.defender }]);
  return f;
}
const oppositions = () => Object.values(combat.flags.mtrol?.runtime?.pendingActions ?? {});
const turnState = f => turn.getCombatantTurnState(f.combatant);
const respondWith = (t, system) => openOpposition(t, { attackSystem: BY_USE, counterSystem: { ...BY_USE, ...system } });

test("turno propio: con Ataque y Movimiento se elige; Movimiento mueve, cobra una vez y no abre oposición", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"] });
  const mp = mpOf(f.attacker);
  reset([20], "MOVEMENT");
  await use(f.attacker, f.attack);
  assert.deepEqual(offered(), [["Ataque", "Movimiento"]]);
  assert.deepEqual([state.rolled, oppositions().length, mpOf(f.attacker) < mp, warnings], [1, 0, true, []]);
  assert.ok(turnState(f).extraMovementRemaining > 0);
});

test("turno propio: elegir Ataque abre la oposición con ese uso", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"] });
  reset([12], "OFFENSIVE");
  await use(f.attacker, f.attack);
  const [pending] = oppositions();
  assert.deepEqual([pending?.sourceSelectedCapability, pending?.resolutionResult, state.rolled], ["OFFENSIVE", "damage", 1], warnings.join());
});

test("cerrar la elección no cobra, no tira y no gasta el turno", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"] });
  const mp = mpOf(f.attacker), before = structuredClone(turnState(f));
  reset([]);
  assert.equal(await use(f.attacker, f.attack), false);
  assert.deepEqual([dialogs.length, state.rolled, mpOf(f.attacker), oppositions().length], [1, 0, mp, 0]);
  assert.deepEqual(turnState(f), before);
});

test("si el turno pasa mientras se elige, no se ejecuta", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"] });
  const mp = mpOf(f.attacker);
  reset([], "MOVEMENT");
  whileOpen = () => { combat.combatant = { id: "otro", actor: f.defender, flags: {}, getFlag: () => undefined }; };
  assert.equal(await use(f.attacker, f.attack), false);
  assert.deepEqual([state.rolled, mpOf(f.attacker), warnings.length], [0, mp, 1]);
});

test("si la habilidad vuelve a la consecuencia única mientras se elige, avisa y no se ejecuta", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"] });
  const mp = mpOf(f.attacker);
  reset([], "MOVEMENT");
  whileOpen = () => { f.attack.system.useResolution = "legacy"; };
  assert.equal(await use(f.attacker, f.attack), false);
  assert.deepEqual([state.rolled, mpOf(f.attacker), warnings.length], [0, mp, 1]);
});

test("una modalidad sin mecánica propia se rechaza antes de tirar, cobrar o gastar la acción", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE"], resolutionResult: "utility", requiresOpposition: false,
    executionModes: [{ modeId: "GOLPE", label: "Golpe", strategy: "narrative" }] });
  const mp = mpOf(f.attacker), before = structuredClone(turnState(f));
  reset([20]);
  assert.equal(await use(f.attacker, f.attack), false);
  assert.deepEqual([state.rolled, mpOf(f.attacker), turnState(f)], [0, mp, before]);
  assert.match(warnings.join(), /Golpe/);
});

test("con un solo uso propio no se pregunta, aunque la habilidad también esquive", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "DODGE", "REACTION"] });
  reset([12]);
  await use(f.attacker, f.attack);
  assert.deepEqual([dialogs.length, oppositions()[0]?.sourceSelectedCapability], [0, "OFFENSIVE"], warnings.join());
});

test("una modalidad y el uso se combinan: moverse no ejecuta la mecánica de la modalidad", async t => {
  const f = await ownTurn(t, { capabilities: ["MOVEMENT"],
    executionModes: [{ modeId: "GOLPE", label: "Golpe", strategy: "narrative", resolutionResult: "damage", damageFormula: "5" }] });
  reset([20]);
  await use(f.attacker, f.attack);
  assert.deepEqual([state.rolled, warnings], [1, []]);
  assert.ok(turnState(f).extraMovementRemaining > 0);
});

test("respuesta: se ofrecen sólo los usos válidos, con el sugerido por defecto, y el elegido se declara", async t => {
  const f = await respondWith(t, { capabilities: ["OFFENSIVE", "DEFENSE", "DODGE", "COUNTERATTACK", "REACTION"], responseCapability: "DODGE",
    damageFormula: "", danio: "" });
  reset([15], "DODGE");
  await use(f.defender, f.counter);
  assert.deepEqual([offered(), dialogs[0]?.default], [[["Defensa", "Esquiva"]], "DODGE"], "Contraataque sin fórmula no se ofrece");
  const pending = f.persisted();
  assert.deepEqual([pending.responseDeclaration.selectedCapability, pending.winnerResolutionResult, pending.reactionMovement.allowance], ["DODGE", "movement", 1]);
});

test("respuesta: cerrar la elección no declara; con una sola opción no se pregunta", async t => {
  const f = await respondWith(t, { capabilities: ["DODGE", "COUNTERATTACK", "REACTION"] });
  const mp = mpOf(f.defender);
  reset([]);
  assert.equal(await use(f.defender, f.counter), false);
  assert.deepEqual([f.persisted().responseDeclaration ?? null, mpOf(f.defender), state.rolled], [null, mp, 0]);
  f.counter.system.capabilities = ["OFFENSIVE", "COUNTERATTACK", "REACTION"];
  reset([15]);
  await use(f.defender, f.counter);
  assert.deepEqual([dialogs.length, f.persisted().responseDeclaration.selectedCapability], [0, "COUNTERATTACK"], warnings.join());
});

test("una respuesta ya declarada no se vuelve a preguntar", async t => {
  const f = await respondWith(t, { capabilities: ["DODGE", "COUNTERATTACK", "REACTION"] });
  await actions.declareOppositionResponseAuthoritative({ pendingActionId: f.id, defenderActorUuid: f.defender.uuid,
    responseItemId: f.counter.id, selectedCapability: "DODGE", requestingUserId: users.defender.id });
  reset([15]);
  await use(f.defender, f.counter);
  assert.deepEqual([dialogs.length, f.persisted().winnerResolutionResult], [0, "movement"], warnings.join());
});

test("una habilidad anterior no pregunta ni cambia: mismo uso sugerido y misma consecuencia", async t => {
  const f = await respondWith(t, { useResolution: "legacy", capabilities: ["DEFENSE", "DODGE", "REACTION"], responseCapability: "DODGE" });
  reset([15]);
  await use(f.defender, f.counter);
  assert.deepEqual([dialogs.length, f.persisted().responseDeclaration.selectedCapability, f.persisted().winnerResolutionResult], [0, "DODGE", "damage"], warnings.join());
});

// UAT en Foundry 2026-12-26 (C1–C4): «Ejecutar» salía deshabilitado y la elección nunca se abría.
test("respuesta: la ficha habilita la habilidad cuando falta elegir el uso, sin depender de la respuesta sugerida", async t => {
  const button = f => {
    const { mtrolActionAvailable, mtrolActionUnavailableReason } = prepareExecutableItemData(f.counter, 0, f.defender);
    return mtrolActionAvailable ? "habilitado" : mtrolActionUnavailableReason;
  };
  const three = ["DEFENSE", "DODGE", "COUNTERATTACK", "REACTION"];
  for (const [label, attack, system] of [
    ["sin sugerida", {}, { capabilities: three }],
    ["con sugerida", {}, { capabilities: three, responseCapability: "DODGE" }],
    ["la sugerida no vale contra este ataque, las demás sí", { allowedResponses: ["DEFENSE", "COUNTERATTACK"] }, { capabilities: three, responseCapability: "DODGE" }]
  ]) {
    const f = await openOpposition(t, { attackSystem: { ...BY_USE, ...attack }, counterSystem: { ...BY_USE, ...system } });
    assert.equal(button(f), "habilitado", label);
  }
  const none = await openOpposition(t, { attackSystem: { ...BY_USE, allowedResponses: ["COUNTERATTACK"] }, counterSystem: { ...BY_USE, capabilities: three } });
  none.counter.system.capabilities = ["DEFENSE", "DODGE", "REACTION"];
  assert.notEqual(button(none), "habilitado", "ningún uso vale");
  const legacy = await respondWith(t, { useResolution: "legacy", capabilities: three });
  assert.match(button(legacy), /preset/, "una habilidad anterior sin respuesta sugerida sigue sin poder responder");
});
