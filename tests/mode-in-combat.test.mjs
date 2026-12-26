// Habilidades con modalidades en combate: hoja y motor reales sobre los dobles de FG-H12.
// La elección de modalidad viaja en el mismo contexto que el slot de Habilidad Especial, sin slot.
import assert from "node:assert/strict";
import test from "node:test";
import { combat, mpOf, openOpposition, state, turn, users } from "./helpers/opposition-response-fixture.mjs";
import { pendingActionCache } from "../scripts/actions/pending-action-cache.js";

const warnings = [];
let picked = null;
globalThis.Dialog = { wait: async () => picked };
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

function execute(f, rolls, modeId) {
  state.rolls = [...rolls];
  picked = modeId;
  const sheet = Object.assign(Object.create(PersonajeSheet.prototype), {
    actor: f.attacker, _mtrolPreparedDharmaSpends: new Map(), _getItemFromEvent: () => f.attack, _formulaCompetenciaPorNivel: () => "1d20"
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
