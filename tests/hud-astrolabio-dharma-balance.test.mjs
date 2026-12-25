// F3 R7 (revisión de Claude, PR #39 c082795): si el Dharma se agota entre la elección en el HUD y la respuesta,
// la respuesta no puede cobrar MP y fallar con «Dharma insuficiente» (oposición en recovery-required).
// Igual que la hoja (PR #58): la tirada sale sin Dharma, con un aviso; el intento del HUD sigue validándose.
// Hoja y motor reales sobre los dobles de la oposición; sin Foundry. Base: sonda reviews-claude/sondas-pr61.
import assert from "node:assert/strict";
import test from "node:test";
import { mpOf, openOpposition, state } from "./helpers/opposition-response-fixture.mjs";

const warnings = [];
foundry.appv1 = { sheets: { ActorSheet: class { static get defaultOptions() { return {}; } render() {} } } };
globalThis.ui = { notifications: Object.fromEntries(["info", "warn", "error"].map(type => [type, message => warnings.push(message)])) };
Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));
const { PersonajeSheet } = await import("../scripts/sheets/actors/personaje-sheet.js");

Object.defineProperty(Roll.prototype, "terms", { configurable: true, get() {
  const m = /(\d+)d(\d+)/.exec(this.formula);
  return m ? [{ number: +m[1], faces: +m[2], results: [] }] : [];
} });
const spend = (cost, id) => ({ version: 1, enabled: true, state: "prepared", cost, selectedIds: ["initial:0:0"], transactionId: `${id}-${Math.random()}` });
const DODGE = { useResolution: "legacy", capabilities: ["DODGE", "REACTION"], responseCapability: "DODGE" };

async function respond(t, { hud = 0, native = 0, balance, revalidate = () => true }) {
  const f = await openOpposition(t, { counterSystem: DODGE });
  const mpBefore = mpOf(f.defender);
  f.defender.system.recursos.dharma = balance;
  Object.assign(state, { rolls: [15, 15], rolled: 0 });
  warnings.length = 0;
  game.user.targets = new Set();
  const key = `item:${f.counter.id}`;
  const store = new Map();
  if (native) store.set(key, spend(native, "n"));
  if (hud) store.set(`${key}#I`, spend(hud, "h"));
  const sheet = Object.assign(Object.create(PersonajeSheet.prototype), {
    actor: f.defender, _mtrolPreparedDharmaSpends: store, _getItemFromEvent: () => f.counter, _formulaCompetenciaPorNivel: () => "1d20"
  });
  const dataset = { mtrolActionKey: key };
  if (hud) Object.assign(dataset, { mtrolDharmaIntent: "I", mtrolIntentUserId: game.user.id, mtrolIntentActorUuid: f.defender.uuid });
  const control = { dataset, mtrolRevalidate: revalidate };
  const currentTarget = { dataset: {}, closest: s => s === ".mtrol-dharma-action" ? control : null };
  let result, error = null;
  try { result = await sheet._executeCompetenciaRoll({ currentTarget, preventDefault() {}, stopPropagation() {} }); }
  catch (e) { error = e; }
  const p = f.persisted();
  return { result, error, mp: [mpBefore, mpOf(f.defender)], rolled: state.rolled, dharma: f.defender.system.recursos.dharma,
    status: p.status, attempt: p.responseAttempt?.state, left: [...store.keys()], warnings: [...warnings] };
}

test("HUD: Dharma agotado al responder → la respuesta sale sin Dharma, con aviso, y la oposición no queda trabada", async t => {
  const r = await respond(t, { hud: 1, balance: 0 });
  assert.equal(r.error, null, r.error?.message);
  assert.notEqual(r.status, "recovery-required");
  assert.notEqual(r.attempt, "recovery-required");
  assert.ok(r.rolled > 0, "la tirada sale");
  assert.equal(r.dharma, 0);
  assert.equal(r.warnings.filter(m => /sin Dharma/.test(m)).length, 1, JSON.stringify(r.warnings));
  assert.ok(!r.warnings.some(m => /insuficiente/i.test(m)), JSON.stringify(r.warnings));
  assert.deepEqual(r.left, [], "la preparación del intento se limpia");
});

test("HUD: con saldo suficiente no se descarta el Dharma del intento (sin aviso)", async t => {
  const r = await respond(t, { hud: 1, native: 3, balance: 1 });
  assert.ok(!r.warnings.some(m => /sin Dharma/.test(m)), JSON.stringify(r.warnings));
});

test("HUD: con el saldo agotado, un intento inválido sigue cancelándose (no se convierte en tirada sin Dharma)", async t => {
  const r = await respond(t, { hud: 1, balance: 0, revalidate: () => false });
  assert.ok(r.result === false || r.error?.reasonCode === "MTROL_DHARMA_INTENT_INVALID" || r.warnings.some(m => /Se canceló el Dharma del HUD/.test(m)),
    JSON.stringify({ result: r.result, error: r.error?.message, warnings: r.warnings }));
  assert.equal(r.rolled, 0, "no tira");
  assert.deepEqual(r.mp, [r.mp[0], r.mp[0]], "no cobra MP");
});

test("hoja sin intento: el Dharma nativo agotado también sale sin Dharma y con aviso", async t => {
  const r = await respond(t, { native: 1, balance: 0 });
  assert.equal(r.error, null, r.error?.message);
  assert.notEqual(r.status, "recovery-required");
  assert.equal(r.warnings.filter(m => /sin Dharma/.test(m)).length, 1, JSON.stringify(r.warnings));
});
