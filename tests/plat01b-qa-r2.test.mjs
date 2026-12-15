// PLAT-01B — regresiones QA implementación R2 (review 6343825504): variantes de Codex como L0.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMovementFixture } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";
import { runMovementR12 } from "../tools/qa/lib/scenario-movement-r12.mjs";

async function setup(opts) {
  const fx = buildMovementFixture(opts);
  await runCommand(fx.env, { command: "backup", config: fx.config, authorized: fx.authorized });
  fx.env.clock.t += 1000;
  return fx;
}
const go = fx => runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const scen = r => r.checks.find(c => c.id === "SCENARIO");
const calls = fx => fx.mv.moves.length;

test("1: deriva transitoria de turno en la ventana de M1 (luego revierte) → BINDING_DRIFT sin M2", async () => {
  const fx = await setup();
  const m = fx.mv;
  m.afterMove = async n => { if (n === 0) m.view.P1 = s => { delete m.view.P1; return { ...s, combat: { ...s.combat, turn: s.combat.turn + 1 } }; }; };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "BINDING_DRIFT");
  assert.equal(calls(fx), 1);
});

for (const [name, view] of [["escena vista de P3", s => ({ ...s, viewedSceneId: "other" })], ["P3 con isGM", s => ({ ...s, isGM: true })]]) {
  test(`1: ${name} desde F → sin efectos (5/5 roles y escenas)`, async () => {
    const fx = await setup();
    fx.mv.view.p3 = view;
    const r = await go(fx);
    assert.notEqual(r.verdict, "READY");
    assert.equal(calls(fx), 0);
  });
}

for (const [name, mutate] of [
  ["recibo admitido desaparece", m => { delete m.receipts["movement:fake1"]; }],
  ["recibo admitido pasa a failed", m => { m.receipts["movement:fake1"].status = "failed"; }]
]) {
  test(`2: ${name} tras una lectura vieja → RECEIPT_MISMATCH sin M2`, async () => {
    const fx = await setup();
    const m = fx.mv;
    m.afterMove = async n => { if (n === 0) m.view["gm-a"] = s => { delete m.view["gm-a"]; mutate(m); return s; }; };
    const r = await go(fx);
    assert.notEqual(r.verdict, "READY");
    assert.equal(scen(r).code, "RECEIPT_MISMATCH");
    assert.equal(calls(fx), 1);
  });
}

test("2: movement.commit extra durante closeTarget → residual inconsistente, no READY", async () => {
  const fx = await setup();
  const prev = fx.env.cdp.onCloseTarget;
  fx.env.cdp.onCloseTarget = async (...a) => { await prev(...a); fx.mv.receipts["movement:late"] = { transactionId: "movement:late", command: "movement.commit", status: "completed" }; };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.ok(r.blockers.some(b => b.check === "RESIDUAL"));
  assert.equal(r.scenario.residual.scenarioReceipts.length, 3);
});

test("3: closeTarget devuelve success:false y la pestaña sigue abierta → blankTabClosed=false, no READY", async () => {
  const fx = await setup();
  fx.env.cdp.closeTarget = async () => ({ success: false });
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(r.scenario.residual.blankTabClosed, false);
  assert.ok(r.blockers.some(b => b.check === "CLEANUP"));
});

test("3: __plat01bTraceOn aplicado sin ACK → restauración registrada antes, traza restaurada, cero movimientos", async () => {
  const fx = await setup();
  fx.mv.throwAfterTraceOn = true;
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(calls(fx), 0);
  assert.deepEqual(fx.mv.trace, {}, "traza restaurada a su valor previo");
  assert.equal(r.scenario.residual.instrumentationRestored, true);
});

test("4: FIXTURE_NOT_READY antes del baseline → residual sin atribuir recibos históricos", async () => {
  const fx = await setup();
  fx.mv.turnState.movementSpent = 1;
  const r = await go(fx);
  assert.equal(scen(r).code, "FIXTURE_NOT_READY");
  assert.equal(r.scenario.residual.baselineAvailable, false);
  assert.equal(r.scenario.residual.scenarioReceipts, null);
  assert.equal(calls(fx), 0);
});
