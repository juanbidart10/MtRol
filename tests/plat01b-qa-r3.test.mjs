// PLAT-01B — regresiones QA R3 (review 6343909384): variantes de Codex como L0.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMovementFixture, USERS } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";
import { runMovementR12 } from "../tools/qa/lib/scenario-movement-r12.mjs";

async function setup() {
  const fx = buildMovementFixture();
  await runCommand(fx.env, { command: "backup", config: fx.config, authorized: fx.authorized });
  fx.env.clock.t += 1000;
  return fx;
}
const go = fx => runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const duringClose = (fx, fn) => { const c = fx.env.cdp; const orig = c.closeTarget.bind(c); c.closeTarget = async (...a) => { const r = await orig(...a); fn(fx.mv); return r; }; };

for (const [name, fn] of [["mundo ajeno en la lectura final del Primary", m => { m.view["gm-a"] = s => ({ ...s, worldId: "other" }); }], ["turno cambiado antes de la lectura final", m => { m.combat.turn++; }]]) {
  test(`1: ${name} → no READY (procedencia del residual)`, async () => {
    const fx = await setup();
    duringClose(fx, fn);
    const r = await go(fx);
    assert.notEqual(r.verdict, "READY");
    assert.ok(r.blockers.some(b => b.check === "RESIDUAL"));
  });
}

test("2: transactionId admitido reescrito durante el cierre (fake2 → fake1) → no READY", async () => {
  const fx = await setup();
  duringClose(fx, m => { m.receipts["movement:fake2"].transactionId = "movement:fake1"; });
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.ok(r.blockers.some(b => b.check === "RESIDUAL"));
});

test("2: receipts ilegibles en la lectura de F (combat.receipts=null) → sin efectos", async () => {
  const fx = await setup();
  fx.mv.receipts = {};
  fx.mv.view["gm-a"] = s => { delete fx.mv.view["gm-a"]; return { ...s, combat: { ...s.combat, receipts: null } }; };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(fx.mv.moves.length, 0);
});

test("2: movement.commit recovery-required nuevo en B (sólo una lectura) → bloquea antes de M1", async () => {
  const fx = await setup();
  const c = fx.env.cdp;
  const prev = c.onCreateTarget;
  c.onCreateTarget = async t => {
    await prev(t);
    fx.mv.view["gm-a"] = s => { delete fx.mv.view["gm-a"]; return { ...s, combat: { ...s.combat, receipts: [...s.combat.receipts, { transactionId: "movement:x", command: "movement.commit", status: "recovery-required" }] } }; };
  };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(fx.mv.moves.length, 0);
});

for (const marker of ["__plat01bTraceRestore", "__plat01bVisOff"]) {
  test(`3: ${marker} contesta sin restaurar → instrumentationRestored=false, no READY`, async () => {
    const fx = await setup();
    const c = fx.env.cdp;
    const orig = c.handler;
    c.handler = async (t, expr) => (expr.includes(marker) ? (marker.includes("Vis") ? false : undefined) : orig(t, expr));
    const r = await go(fx);
    assert.notEqual(r.verdict, "READY");
    assert.equal(r.scenario.residual.instrumentationRestored, false);
    assert.ok(r.blockers.some(b => b.check === "CLEANUP"));
  });
}

test("4: M3 sin llamada efectiva + rechazo ajeno sin combate/turno → REJECTION_UNPROVEN", async () => {
  const fx = await setup();
  const c = fx.env.cdp;
  const orig = c.handler;
  c.handler = async (t, expr) => {
    if (expr.includes("__plat01bMove") && fx.mv.moves.length === 2) {
      fx.traceOut("P1", { stage: "MOVEMENT_VALIDATE_RESULT", allowed: false, reason: "MOVEMENT_INSUFFICIENT", userId: USERS.p1, tokenUuid: fx.tokenUuid });
      return { called: false, reason: "NO_TOKEN" };
    }
    return orig(t, expr);
  };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(r.checks.find(x => x.id === "SCENARIO").code, "REJECTION_UNPROVEN");
});

test("4: rechazo con combate/turno vinculados pero sin PREUPDATE del trayecto → REJECTION_UNPROVEN", async () => {
  const fx = await setup();
  const c = fx.env.cdp;
  const orig = c.handler;
  c.handler = async (t, expr) => {
    if (expr.includes("__plat01bMove") && fx.mv.moves.length === 2) {
      fx.mv.moves.push({ profile: "P1", x: 900 });
      fx.traceOut("P1", { stage: "MOVEMENT_VALIDATE_RESULT", allowed: false, reason: "MOVEMENT_INSUFFICIENT", userId: USERS.p1, initiatingUserId: USERS.p1, tokenUuid: fx.tokenUuid, combatId: fx.mv.combat.id, round: fx.mv.combat.round, turn: fx.mv.combat.turn, distance: 1 });
      return { called: true, updated: false };
    }
    return orig(t, expr);
  };
  const r = await go(fx);
  assert.equal(r.checks.find(x => x.id === "SCENARIO").code, "REJECTION_UNPROVEN");
});

test("5: lectura final del Primary ilegible → BLOCKED con residual desconocido (sin excepción)", async () => {
  const fx = await setup();
  duringClose(fx, m => { m.view["gm-a"] = () => ({ ready: false }); });
  const r = await go(fx);
  assert.equal(r.verdict, "BLOCKED");
  assert.equal(r.scenario.residual.receipts.status, "UNREADABLE");
  assert.ok(r.blockers.some(b => b.check === "RESIDUAL"));
});
