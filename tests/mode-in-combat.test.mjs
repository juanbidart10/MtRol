// Habilidades con modalidades en combate: hoja y motor reales sobre los dobles de FG-H12.
// La elección de modalidad viaja en el mismo contexto que el slot de Habilidad Especial, sin slot.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, combat, mpOf, openOpposition, state, turn, users } from "./helpers/opposition-response-fixture.mjs";
import { pendingActionCache } from "../scripts/actions/pending-action-cache.js";

const warnings = [];
let picked = null;
let asked = 0;
let useOffers = [];
let pickedUse = null;
// La modalidad se elige con Dialog.wait; el uso (`by-use`), con una ventana de botones.
globalThis.Dialog = class {
  static async wait() { asked += 1; return picked; }
  constructor(config) { this.config = config; }
  render() {
    useOffers.push(Object.keys(this.config.buttons));
    queueMicrotask(() => { this.config.buttons[pickedUse]?.callback(); this.config.close(); });
  }
};
foundry.appv1 = { sheets: { ActorSheet: class { static get defaultOptions() { return {}; } render() {} } } };
globalThis.ui = { notifications: { info() {}, warn: message => warnings.push(message), error: message => warnings.push(message) } };
Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));
const { PersonajeSheet } = await import("../scripts/sheets/actors/personaje-sheet.js");

const MEDITATE = { categoria: "competencia", actionType: "utility", effect: "mpRecovery", resolutionResult: "utility", damageType: "none",
  requiresOpposition: false, ejecutaDanio: false, danio: "", damageFormula: "", costoMP: 5 };
const mode = (extra = {}) => ({ modeId: "GOLPE", label: "Golpe", strategy: "narrative", ...extra });

async function ownTurn(t, system) {
  const f = await openOpposition(t);
  combat.flags = {};
  pendingActionCache.actions.clear();
  f.combatant.flags = { mtrol: {} };
  f.attack.flags = {};
  await turn.startCombatantTurnAuthoritative(f.combatant, turn.getTurnContext());
  Object.assign(f.attack.system, system);
  f.attacker.system.vitales.mp = { value: 20, max: 30 };
  game.user.targets = new Set([{ id: "t", uuid: null, actor: f.defender }]);
  Object.assign(state, { rolled: 0, messages: [] });
  warnings.length = 0;
  return f;
}

function execute(f, rolls, modeId, { actor = f.attacker, item = f.attack } = {}) {
  state.rolls = [...rolls];
  picked = modeId;
  asked = 0;
  const sheet = Object.assign(Object.create(PersonajeSheet.prototype), {
    actor, _mtrolPreparedDharmaSpends: new Map(), _getItemFromEvent: () => item, _formulaCompetenciaPorNivel: () => "1d20"
  });
  return sheet._executeCompetenciaRoll({ currentTarget: { dataset: {}, closest: () => null }, preventDefault() {}, stopPropagation() {} });
}
const finalize = (f, specialContext) =>
  turn.finalizeResolvedCompetenciaUse(f.attacker, f.attack, { total: 12 }, { specialContext });
const acted = f => turn.getCombatantTurnState(f.combatant).actionConsumed;

test("Meditar en combate recupera MP, gasta la acción y cierra el turno", async t => {
  const f = await ownTurn(t, MEDITATE);
  await execute(f, [12], "RECOVER_MP");
  assert.deepEqual([warnings, state.rolled, acted(f), combat.nextTurnCalls], [[], 1, true, 1]);
  assert.ok(mpOf(f.attacker) > 20, `MP ${mpOf(f.attacker)}`);
});

test("Meditar fallido en combate cobra el coste una vez y cierra el turno", async t => {
  const f = await ownTurn(t, MEDITATE);
  await execute(f, [3], "RECOVER_MP");
  assert.deepEqual([warnings, acted(f), combat.nextTurnCalls], [[], true, 1]);
  assert.ok(mpOf(f.attacker) < 20, `MP ${mpOf(f.attacker)}`);
});

test("Proyección astral en combate no recupera MP ni da error", async t => {
  const f = await ownTurn(t, MEDITATE);
  await execute(f, [12], "ASTRAL_PROJECTION");
  assert.deepEqual([warnings, acted(f)], [[], true]);
  assert.ok(mpOf(f.attacker) < 20);
});

test("un ataque con modalidad abre la oposición, cobra una vez y no queda en revisión", async t => {
  const f = await ownTurn(t, { executionModes: [mode({ resolutionResult: "damage", damageFormula: "7" })] });
  await execute(f, [12], "GOLPE");
  const [pending] = Object.values(combat.flags.mtrol.runtime.pendingActions);
  assert.deepEqual([warnings, state.rolled, pending?.status, pending?.declaredMode, acted(f)], [[], 1, "waiting-defense", "GOLPE", true]);
  assert.equal(mpOf(f.attacker), 15);
  const failed = Object.values(combat.flags.mtrol.runtime.receipts).filter(receipt => ["failed", "recovery-required"].includes(receipt.status));
  assert.deepEqual(failed, []);
});

test("una modalidad sin mecánica propia ni oposición se rechaza antes de tirar, cobrar o gastar la acción", async t => {
  const f = await ownTurn(t, { ...MEDITATE, effect: "none", executionModes: [mode()] });
  assert.equal(await execute(f, [12], "GOLPE"), false);
  assert.deepEqual([state.rolled, mpOf(f.attacker), acted(f)], [0, 20, false]);
  assert.match(warnings.join(), /Golpe/);
});

test("sin slot, el modo contextual enviado por el cliente no convierte la acción en movimiento", async t => {
  const f = await ownTurn(t, MEDITATE);
  const result = await finalize(f, { mode: "movement", executionModeIntent: { modeId: "RECOVER_MP" } });
  assert.notEqual(result.kind, "movement");
  assert.equal(turn.getCombatantTurnState(f.combatant).extraMovementRemaining ?? 0, 0);
});

test("un slot inválido se sigue rechazando", async t => {
  const f = await ownTurn(t, MEDITATE);
  for (const slot of [0, 9, "x"]) await assert.rejects(finalize(f, { slot }), /slot de Habilidad Especial/);
  await assert.rejects(finalize(f, { slot: 1 }), /no tiene una habilidad asignada/);
  assert.equal(acted(f), false);
});

// ------------------------------------------------------------- Respuestas
const TWO_MODES = { effect: "none", responseCapability: "COUNTERATTACK", executionModes: [
  mode({ resolutionResult: "damage", damageFormula: "7" }), mode({ modeId: "B", label: "B", resolutionResult: "damage", damageFormula: "9" })] };
async function response(t, system) {
  const f = await openOpposition(t, { counterSystem: { ...TWO_MODES, ...system } });
  warnings.length = 0;
  return Object.assign(f, { answer: (rolls, modeId) => execute(f, rolls, modeId, { actor: f.defender, item: f.counter }) });
}

test("al responder vale la modalidad elegida, aunque la habilidad tenga otra sugerida", async t => {
  for (const responseMode of [null, "GOLPE"]) {
    const f = await response(t, { responseMode });
    await f.answer([15], "B");
    const pending = f.persisted();
    assert.deepEqual([warnings, asked, pending.status, pending.responseDeclaration.mode], [[], 1, "resolved", "B"]);
    assert.equal(pending.damage.damageFormula, "9");
    assert.equal(mpOf(f.defender), 5);
  }
});

test("cerrar la elección de modalidad al responder no declara ni cobra", async t => {
  const f = await response(t);
  await f.answer([], null);
  assert.deepEqual([f.persisted().responseDeclaration ?? null, mpOf(f.defender), state.rolled], [null, 10, 0]);
});

test("una respuesta ya declarada conserva su modalidad y no se vuelve a preguntar", async t => {
  const f = await response(t);
  await actions.declareOppositionResponseAuthoritative({ pendingActionId: f.id, defenderActorUuid: f.defender.uuid,
    responseItemId: f.counter.id, selectedCapability: "COUNTERATTACK", mode: "B", requestingUserId: users.defender.id });
  await f.answer([15], "GOLPE");
  assert.deepEqual([warnings, asked, f.persisted().damage.damageFormula], [[], 0, "9"]);
});

test("Meditar no ofrece sus modalidades al responder", async t => {
  // El modelo guarda sus dos modalidades al cargar la habilidad; una lista vacía es el dato anterior a eso.
  const stored = [mode({ modeId: "RECOVER_MP", label: "Recuperar MP" }), mode({ modeId: "ASTRAL_PROJECTION", label: "Proyección astral" })];
  for (const executionModes of [[], stored]) {
    const f = await response(t, { effect: "mpRecovery", executionModes });
    await f.answer([15], "RECOVER_MP");
    assert.deepEqual([warnings, asked, f.persisted().status, mpOf(f.defender)], [[], 0, "resolved", 5]);
  }
});

// --------------------------------------- Modalidad y uso (`by-use`) al responder
const BY_USE = { useResolution: "by-use", capabilities: ["DODGE", "COUNTERATTACK", "REACTION"], actionDomain: "PHYSICAL", responseCapability: null,
  executionModes: [mode({ modeId: "A", label: "A", resolutionResult: "damage", damageFormula: "" }),
    mode({ modeId: "B", label: "B", resolutionResult: "damage", damageFormula: "9", counterDamageFormula: "4" })] };

test("by-use: los usos ofrecidos al responder y el daño salen de la modalidad elegida", async t => {
  for (const responseMode of [null, "A"]) {
    for (const [modeId, use, offers, declared, damage] of [
      ["A", null, [], "DODGE", []],
      ["B", "DODGE", [["DODGE", "COUNTERATTACK"]], "DODGE", []],
      ["B", "COUNTERATTACK", [["DODGE", "COUNTERATTACK"]], "COUNTERATTACK", ["4"]]
    ]) {
      const f = await response(t, { ...BY_USE, responseMode });
      useOffers = [];
      pickedUse = use;
      await f.answer([15], modeId);
      const { status, responseDeclaration, damageEntitlements } = f.persisted();
      assert.deepEqual([warnings, useOffers, status, responseDeclaration.selectedCapability, responseDeclaration.mode], [[], offers, "resolved", declared, modeId]);
      assert.deepEqual([(damageEntitlements ?? []).map(right => right.damageFormula), mpOf(f.defender), state.rolled], [damage, 5, 1]);
    }
  }
});

test("by-use: cerrar la modalidad o el uso al responder no declara ni cobra", async t => {
  for (const modeId of [null, "B"]) {
    const f = await response(t, BY_USE);
    pickedUse = null;
    await f.answer([], modeId);
    assert.deepEqual([f.persisted().responseDeclaration ?? null, mpOf(f.defender), state.rolled], [null, 10, 0]);
  }
});
