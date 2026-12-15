// PLAT-01B — L0 del escenario movement-r12 (contrato R3 §8) con dobles de CDP, token, turnState, receipts y traza.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMovementFixture, USERS } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";
import { runMovementR12, validateScenarioConfig } from "../tools/qa/lib/scenario-movement-r12.mjs";

async function setup(opts) {
  const fx = buildMovementFixture(opts);
  const b = await runCommand(fx.env, { command: "backup", config: fx.config, authorized: fx.authorized });
  assert.equal(b.report.verdict, "READY", JSON.stringify(b.report.blockers));
  fx.env.clock.t += 1000;
  return fx;
}
const go = fx => runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const scen = r => r.checks.find(c => c.id === "SCENARIO");
const step = (r, id) => r.scenario.steps.find(s => s.id === id);
const moveCalls = fx => fx.mv.moves.length;
function assertCleanResidual(fx, r) {
  assert.equal(r.scenario.residual.blankTabClosed, true, "about:blank cerrada");
  assert.equal(r.scenario.residual.instrumentationRestored, true);
  assert.deepEqual(fx.mv.trace, {}, "traza restaurada a su valor previo");
  assert.equal(fx.mv.visListener, false, "listener de visibilidad retirado");
  for (const k of ["tokenX", "tokenY", "movementSpent", "scenarioReceipts", "blankTabClosed"]) assert.ok(k in r.scenario.residual, k);
}

test("camino feliz: READY, 800→900→800, 2 receipts vinculados, M3 rechazado, sin intervenciones", async () => {
  const fx = await setup();
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(r.schema, "plat01b/1");
  assert.equal(r.command, "movement-r12");
  assert.deepEqual(r.scenario.steps.map(s => [s.id, s.status]), [["F", "PASS"], ["B", "PASS"], ["M1", "PASS"], ["M2", "PASS"], ["M3", "PASS"], ["V", "PASS"]]);
  const b = r.scenario.binding;
  assert.equal(b.userId, USERS.p1);
  assert.equal(b.primaryId, USERS["gm-a"]);
  for (const k of ["userId", "targetId", "sceneId", "actorId", "tokenId", "combatId", "combatantId", "round", "turn", "primaryId", "worldId"]) assert.ok(b[k] !== undefined && b[k] !== null, k);
  assert.deepEqual(fx.mv.moves.map(m => [m.profile, m.x]), [["P1", 900], ["P1", 800], ["P1", 900]]);
  assert.equal(step(r, "M1").receiptsDelta.length, 1);
  assert.notEqual(step(r, "M1").after.transactionId, step(r, "M2").after.transactionId);
  assert.ok(step(r, "M1").trace.some(t => t.stage === "MOVEMENT_RESERVATION_CREATED"));
  assert.ok(step(r, "M3").trace.some(t => t.stage === "MOVEMENT_VALIDATE_RESULT" && t.reason === "MOVEMENT_INSUFFICIENT"));
  assert.equal(step(r, "M3").receiptsDelta.length, 0);
  assert.equal(step(r, "M2").clients.length, 5);
  assert.ok(step(r, "M2").clients.every(c => c.sourceX === 800 && c.movementSpent === 2));
  assert.deepEqual(r.metrics.humanInterventions, []);
  for (const k of ["totalMs", "phase0Ms", "scenarioMs"]) assert.equal(typeof r.metrics[k], "number", k);
  assert.ok(r.scenario.visibility.some(v => v.state === "hidden"));
  assert.ok(!r.scenario.visibility.some(v => !v.initial && v.state === "visible" && v.at < step(r, "V").startedAt));
  assert.equal(r.scenario.residual.tokenX, 800);
  assert.equal(r.scenario.residual.movementSpent, 2);
  assert.equal(r.scenario.residual.scenarioReceipts.length, 2);
  assert.equal(fx.env.cdp.created.filter(c => c.own).length, 1, "una sola about:blank propia");
  assert.equal(fx.env.cdp.unpauseCalls, 0, "--unpause no disponible");
  assertCleanResidual(fx, r);
});

test("lock retenido sin huecos: stop/prepare/movement-r12 concurrentes → LOCKED desde Fase 0 hasta la limpieza", async () => {
  const fx = await setup();
  const seen = [];
  const probe = async () => {
    for (const command of ["stop", "prepare", "backup"]) {
      const c = await runCommand(fx.env, { command, config: fx.config, authorized: fx.authorized });
      seen.push([command, c.report.checks.find(x => x.id === "LOCK")?.code]);
    }
    const other = await runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized });
    seen.push(["movement-r12", other.report.checks.find(x => x.id === "LOCK")?.code]);
  };
  fx.mv.afterMove = async n => { if (n === 0) await probe(); };
  const origStart = fx.env.proc.onSpawn;
  let probed0 = false;
  fx.env.proc.onSpawn = async p => { await origStart(p); if (!probed0 && p.executable === "/usr/bin/node") { probed0 = true; await probe(); } };
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.ok(seen.length >= 8);
  assert.ok(seen.every(([, code]) => code === "LOCKED"), JSON.stringify(seen));
  assert.equal(r.checks.find(c => c.id === "LOCK").status, "PASS");
  await assert.rejects(fx.env.fs.readFile("/qa/state/plat01a.lock"), "lock liberado al final");
});

test("mover GM o config que intenta allowance 3 → FIXTURE_INVALID sin efectos", async () => {
  for (const mutate of [
    fx => { fx.config.scenarios.movementR12.allowance = 3; },
    fx => { fx.config.scenarios.movementR12.originX = 900; },
    fx => { fx.config.profiles.find(p => p.name === "P1").role = "gm"; }
  ]) {
    const fx = await setup();
    mutate(fx);
    const r = await go(fx);
    assert.equal(r.verdict, "FAIL");
    assert.equal(scen(r).code, "FIXTURE_INVALID");
    assert.equal(moveCalls(fx), 0);
    assert.equal(fx.env.proc.spawned.length, 0, "sin prepare ni lock");
  }
  assert.ok(validateScenarioConfig({ scenarios: { movementR12: { originY: 1, stepTimeoutMs: 1, allowance: 2 } }, profiles: [{ name: "P1", role: "player" }] }).errors.length);
});

test("sesión de P1 con isGM → FIXTURE_INVALID antes de B", async () => {
  const fx = await setup();
  fx.mv.view.P1 = s => ({ ...s, isGM: true });
  const r = await go(fx);
  assert.equal(scen(r).code, "FIXTURE_INVALID");
  assert.equal(moveCalls(fx), 0);
  assert.equal(fx.env.cdp.created.filter(c => c.own).length, 0);
});

test("actor ambiguo (2 tokens) → FIXTURE_INVALID; fixture sucio → FIXTURE_NOT_READY con campo y acción", async () => {
  let fx = await setup();
  fx.mv.tokens = 2;
  let r = await go(fx);
  assert.equal(scen(r).code, "FIXTURE_INVALID");
  fx = await setup();
  fx.mv.turnState.movementSpent = 1;
  r = await go(fx);
  assert.equal(r.verdict, "BLOCKED");
  assert.equal(scen(r).code, "FIXTURE_NOT_READY");
  assert.equal(scen(r).evidence.field, "flags.mtrol.turnState");
  assert.match(scen(r).action, /movementSpent 0/);
  fx = await setup();
  fx.mv.granted = { version: 2, grants: { g1: { remaining: 0 } } };
  r = await go(fx);
  assert.equal(scen(r).code, "FIXTURE_NOT_READY");
  assert.equal(moveCalls(fx), 0);
  assert.ok(r.metrics.humanInterventions.some(h => h.code === "FIXTURE_NOT_READY"));
});

test("cambio de turno tras M1 → BINDING_DRIFT sin M2", async () => {
  const fx = await setup();
  fx.mv.afterMove = async n => { if (n === 0) { fx.mv.combat.turn = 1; fx.mv.combat.current = "OTHER0000000001"; } };
  const r = await go(fx);
  assert.equal(r.verdict, "BLOCKED");
  assert.equal(scen(r).code, "BINDING_DRIFT");
  // R3: la deriva se detecta ya en la ventana de observación de M1 (antes que en la revalidación de M2).
  assert.equal(step(r, "M1").status, "BLOCKED");
  assert.equal(step(r, "M2"), undefined, "M2 nunca empieza");
  assert.equal(moveCalls(fx), 1);
  assertCleanResidual(fx, r);
});

test("R3: tras M2, concesión completada (base 0, extra 1, gasto 2) → BINDING_DRIFT, cero llamadas M3, residual", async () => {
  const fx = await setup();
  // La concesión se completa tras M2 sin operaciones pendientes: origen, turno e identidades intactos.
  fx.mv.afterMove = async n => { if (n === 1) fx.mv.turnState.extraMovementRemaining = 1; };
  const r = await go(fx);
  assert.equal(scen(r).code, "BINDING_DRIFT");
  assert.equal(scen(r).status, "BLOCKED");
  assert.equal(step(r, "M3").status, "BLOCKED");
  assert.equal(moveCalls(fx), 2, "M3 nunca se envía");
  assert.equal(scen(r).evidence.got.extra, 1);
  assert.equal(r.scenario.residual.tokenX, 800);
  assert.equal(r.scenario.residual.movementSpent, 2);
  assert.equal(r.scenario.residual.scenarioReceipts.length, 2);
  assertCleanResidual(fx, r);
});

test("dos receipts ajenos sin vínculo → no PASS (RECEIPT_MISMATCH BLOCKED)", async () => {
  const fx = await setup();
  fx.mv.behavior[0] = { noTrace: true, foreignPair: true };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "RECEIPT_MISMATCH");
  assert.equal(scen(r).status, "BLOCKED");
  assert.equal(moveCalls(fx), 1);
});

test("receipt sin traza vinculada → TRACE_MISSING sin M2", async () => {
  const fx = await setup();
  fx.mv.behavior[0] = { noTrace: true };
  const r = await go(fx);
  assert.equal(scen(r).code, "TRACE_MISSING");
  assert.equal(moveCalls(fx), 1);
});

test("lectura antes del procesamiento de M3 → REJECTION_UNPROVEN sin reintento", async () => {
  const fx = await setup({ stepTimeoutMs: 2000 });
  fx.mv.behavior[2] = { delayMs: 60000 };
  const r = await go(fx);
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
  assert.equal(r.verdict, "BLOCKED");
  assert.equal(moveCalls(fx), 3, "M3 llamado una sola vez");
  assertCleanResidual(fx, r);
});

test("M3 aceptado → MOVE_NOT_REJECTED (FAIL)", async () => {
  const fx = await setup();
  fx.mv.behavior[2] = { accept: true };
  const r = await go(fx);
  assert.equal(r.verdict, "FAIL");
  assert.equal(scen(r).code, "MOVE_NOT_REJECTED");
});

test("receipt duplicado vinculado (MOV-02) → RECEIPT_MISMATCH FAIL", async () => {
  const fx = await setup();
  fx.mv.behavior[0] = { duplicate: true };
  const r = await go(fx);
  assert.equal(r.verdict, "FAIL");
  assert.equal(scen(r).code, "RECEIPT_MISMATCH");
  assert.equal(moveCalls(fx), 1);
});

test("divergencia de _source entre clientes (MOV-03) → MOVE_DIVERGENT", async () => {
  const fx = await setup();
  fx.mv.view["gm-b"] = s => (s.token && s.token.sourceX === 900 ? { ...s, token: { ...s.token, sourceX: 800 } } : s);
  const r = await go(fx);
  assert.equal(scen(r).code, "MOVE_DIVERGENT");
  assert.equal(r.verdict, "FAIL");
  assert.equal(moveCalls(fx), 1);
});

test("pestaña vuelve a visible → BACKGROUND_LOST sin siguiente efecto", async () => {
  const fx = await setup();
  fx.mv.afterMove = async n => { if (n === 0) fx.setP1Visibility("visible"); };
  const r = await go(fx);
  assert.equal(scen(r).code, "BACKGROUND_LOST");
  assert.equal(moveCalls(fx), 1);
  assertCleanResidual(fx, r);
});

test("about:blank no oculta /game → BACKGROUND_UNCONFIRMED sin M1", async () => {
  const fx = await setup();
  fx.mv.noHide = true;
  const r = await go(fx);
  assert.equal(scen(r).code, "BACKGROUND_UNCONFIRMED");
  assert.equal(moveCalls(fx), 0);
  assert.equal(r.scenario.residual.blankTabClosed, true);
});

test("Primary cambiado a mitad → PRIMARY_CHANGED; mundo ajeno a mitad → FAIL sin efectos", async () => {
  let fx = await setup();
  fx.mv.afterMove = async n => { if (n === 0) fx.game.activeGMIds = [USERS["gm-b"]]; };
  let r = await go(fx);
  assert.equal(scen(r).code, "PRIMARY_CHANGED");
  assert.equal(moveCalls(fx), 1);
  fx = await setup();
  fx.mv.afterMove = async n => { if (n === 0) fx.game.worldId = "other-world"; };
  r = await go(fx);
  assert.equal(r.verdict, "FAIL");
  assert.equal(scen(r).code, "BINDING_DRIFT");
  assert.equal(moveCalls(fx), 1);
});

test("pausa a mitad → PAUSED sin efecto", async () => {
  const fx = await setup();
  fx.mv.afterMove = async n => { if (n === 1) fx.game.paused = true; };
  const r = await go(fx);
  assert.equal(scen(r).code, "PAUSED");
  assert.equal(moveCalls(fx), 2);
});

test("receipt en recovery-required → RECOVERY_REQUIRED", async () => {
  const fx = await setup();
  fx.mv.behavior[1] = { status: "recovery-required" };
  const r = await go(fx);
  assert.equal(scen(r).code, "RECOVERY_REQUIRED");
  assert.equal(r.verdict, "FAIL");
  assert.equal(moveCalls(fx), 2);
});

test("excepción del transporte en M1: sin reintento, residual e instrumentación restaurados", async () => {
  const fx = await setup();
  fx.mv.behavior[0] = { throwOnCall: true };
  const r = await go(fx);
  assert.equal(scen(r).code, "MOVE_NOT_CONVERGED");
  assert.equal(moveCalls(fx), 1);
  assertCleanResidual(fx, r);
});

test("Fase 0 no READY (pausado) → bloqueos de PLAT-01A, escenario no corre, residual declarado", async () => {
  const fx = await setup();
  fx.game.paused = true;
  const r = await go(fx);
  assert.equal(r.verdict, "BLOCKED");
  assert.ok(r.blockers.some(b => b.check === "C9" && b.code === "PAUSED"));
  assert.equal(r.checks.find(c => c.id === "SCENARIO"), undefined);
  assert.equal(r.scenario.residual.scenarioStarted, false);
  assert.equal(moveCalls(fx), 0);
  assert.equal(fx.env.cdp.unpauseCalls, 0);
});
