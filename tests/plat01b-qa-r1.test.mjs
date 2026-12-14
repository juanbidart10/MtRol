// PLAT-01B — regresiones QA implementación R1 (review 6335466458): sondas de Codex como L0.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMovementFixture } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";
import { runMovementR12 } from "../tools/qa/lib/scenario-movement-r12.mjs";

async function setup(opts, pre) {
  const fx = buildMovementFixture(opts);
  if (pre) pre(fx);
  await runCommand(fx.env, { command: "backup", config: fx.config, authorized: fx.authorized });
  fx.env.clock.t += 1000;
  return fx;
}
const go = fx => runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const scen = r => r.checks.find(c => c.id === "SCENARIO");
const calls = fx => fx.mv.moves.length;

test("P1 I8: config con 2 perfiles (gm-a, P1) → FIXTURE_INVALID sin efectos (5/5 obligatorio)", async () => {
  const fx = await setup(undefined, f => { f.config.profiles = f.config.profiles.filter(p => ["gm-a", "P1"].includes(p.name)); });
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "FIXTURE_INVALID");
  assert.equal(calls(fx), 0);
});

test("P1 I8: la sesión de P1 cambia de usuario tras la selección → sin vínculo ni M1", async () => {
  const fx = await setup();
  fx.mv.view.P1 = s => ({ ...s, userId: "other" });
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(calls(fx), 0);
  assert.equal(r.scenario.residual.tokenX, 800);
});

for (const [name, mutate] of [
  ["escena vista de P1", fx => { fx.mv.view.P1 = s => ({ ...s, viewedSceneId: "OTHERSCENE00001" }); }],
  ["P1 pasa a GM", fx => { fx.mv.view.P1 = s => ({ ...s, isGM: true }); }],
  ["combate inactivo", fx => { fx.mv.combat.active = false; }]
]) {
  test(`P1 §2: deriva tras M1 (${name}) → BINDING_DRIFT, cero llamadas posteriores`, async () => {
    const fx = await setup();
    fx.mv.afterMove = async n => { if (n === 0) mutate(fx); };
    const r = await go(fx);
    assert.notEqual(r.verdict, "READY");
    assert.equal(scen(r).code, "BINDING_DRIFT");
    assert.equal(calls(fx), 1);
  });
}

test("P1 §5: duplicado tardío absorbido por una lectura vieja → RECEIPT_MISMATCH antes de M2", async () => {
  const fx = await setup();
  fx.mv.afterMove = async n => {
    if (n !== 0) return;
    let first = true;
    fx.mv.view["gm-a"] = s => {
      if (!first) return s;
      first = false;
      fx.addLinkedReceipt("movement:late-dup", { originX: 800, originY: 800, destinationX: 900, destinationY: 800 });
      return s; // instantánea previa al duplicado, sólo esta vez
    };
  };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "RECEIPT_MISMATCH");
  assert.equal(calls(fx), 1, "M2 no se envía");
});

test("P1 Q3: P1 visible sin evento de cambio durante M3 → BACKGROUND_LOST", async () => {
  const fx = await setup();
  fx.mv.afterMove = async n => { if (n === 2) fx.mv.p1Visibility = "visible"; };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "BACKGROUND_LOST");
});

test("P1 §6.5: closeTarget falla → no READY (limpieza no confirmada)", async () => {
  const fx = await setup();
  fx.env.cdp.onCloseTarget = async () => { throw new Error("close falló"); };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(r.scenario.residual.blankTabClosed, false);
  assert.ok(r.blockers.some(b => b.check === "CLEANUP"));
});

test("P1 §6.5: restauración de traza falla → no READY", async () => {
  const fx = await setup();
  fx.mv.failRestore = true;
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(r.scenario.residual.instrumentationRestored, false);
  assert.ok(r.blockers.some(b => b.check === "CLEANUP"));
});

for (const n of [0, 1, 2]) {
  test(`P2 tiempos: la llamada M${n + 1} consume 3000 ms con stepTimeoutMs 2000 → no PASS`, async () => {
    const fx = await setup({ stepTimeoutMs: 2000 });
    fx.mv.behavior[n] = { advanceMs: 3000 };
    const r = await go(fx);
    assert.notEqual(r.verdict, "READY");
    assert.equal(r.scenario.steps.find(s => s.id === `M${n + 1}`).status, "BLOCKED");
    assert.equal(calls(fx), n + 1);
  });
}

test("P2 M3: la ventana de observación tras el rechazo no se recorta", async () => {
  const fx = await setup({ stepTimeoutMs: 2000 });
  fx.mv.behavior[2] = { delayMs: 1500 };
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.ok(r.scenario.steps.find(s => s.id === "M3").after.observedMs >= 2000);
});

test("P2 métricas: intervenciones humanas separadas de los códigos de bloqueo", async () => {
  let fx = await setup();
  fx.mv.behavior[0] = { noTrace: true };
  let r = await go(fx);
  assert.equal(scen(r).code, "TRACE_MISSING");
  assert.deepEqual(r.metrics.humanInterventions, [], "evidencia no concluyente no es intervención humana");
  assert.deepEqual(r.metrics.blockingCodes, ["TRACE_MISSING"]);
  fx = await setup();
  fx.mv.turnState.movementSpent = 1;
  r = await go(fx);
  assert.deepEqual(r.metrics.humanInterventions.map(h => h.code), ["FIXTURE_NOT_READY"]);
});
