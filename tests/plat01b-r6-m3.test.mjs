// PLAT-01B R6 — M3: recálculo único sobre la ventana completa con cierre por marcador de cada flujo
// (R2.1 A.4, §4 R6-01..R6-04). Clase: R = falla sobre R5 7069232; N = capacidad nueva; C = control.
import test from "node:test";
import assert from "node:assert/strict";
import { setupR6, USERS } from "./plat01b-r6-doubles.mjs";
import { runMovementR12 } from "../tools/qa/lib/scenario-movement-r12.mjs";

const go = fx => runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const scen = r => r.checks.find(c => c.id === "SCENARIO");
const step = (r, id) => r.scenario.steps.find(s => s.id === id);
const noException = r => {
  assert.doesNotMatch(JSON.stringify(r), /TypeError|ReferenceError|Excepción inesperada/);
  assert.ok(!r.blockers.some(b => b.code === "NO_EVIDENCE"), "sin NO_EVIDENCE genérico");
};
const ctx = fx => ({ userId: USERS.p1, initiatingUserId: USERS.p1, tokenUuid: fx.tokenUuid, combatId: fx.mv.combat.id, round: fx.mv.combat.round, turn: fx.mv.combat.turn });
const pre = (fx, extra = {}) => fx.traceOut("P1", { ...ctx(fx), stage: "MOVEMENT_PREUPDATE_ENTER", originX: 800, originY: 800, destinationX: 900, destinationY: 800, ...extra });
const val = (fx, extra = {}) => fx.traceOut("P1", { ...ctx(fx), stage: "MOVEMENT_VALIDATE_RESULT", allowed: false, reason: "MOVEMENT_INSUFFICIENT", distance: 1, available: 0, ...extra });
// Programa una emisión `ms` después de la llamada M3 (reloj del doble).
function afterM3(fx, ms, emit) {
  const prev = fx.mv.afterMove;
  fx.mv.afterMove = async n => {
    if (prev) await prev(n);
    if (n !== 2) return;
    const at = fx.env.clock.now() + ms;
    let done = false;
    fx.env.clock.onTick(async t => { if (!done && t >= at) { done = true; emit(); } });
  };
}

test("R6-01a [R] par completo adicional a +500 ms tras el rechazo → REJECTION_UNPROVEN, sin llamada extra, trazas en el informe", async () => {
  const fx = await setupR6();
  afterM3(fx, 500, () => { pre(fx); val(fx); });
  const r = await go(fx);
  noException(r);
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
  assert.equal(fx.mv.moves.length, 3, "M3 llamado una sola vez");
  const stages = step(r, "M3").trace.map(t => t.stage);
  assert.equal(stages.filter(s => s === "MOVEMENT_PREUPDATE_ENTER").length, 2, "las dos PREUPDATE quedan en el informe");
});

test("R6-01b [R] par adicional en el límite +2000 ms (stepTimeoutMs del fixture R5) → REJECTION_UNPROVEN", async () => {
  const fx = await setupR6({ stepTimeoutMs: 2000 });
  afterM3(fx, 2000, () => { pre(fx); val(fx); });
  const r = await go(fx);
  noException(r);
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
  assert.equal(fx.mv.moves.length, 3);
});

test("R6-01c [R] PREUPDATE aislado adicional → REJECTION_UNPROVEN", async () => {
  const fx = await setupR6();
  afterM3(fx, 500, () => pre(fx));
  const r = await go(fx);
  noException(r);
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
});

test("R6-01d [R] VALIDATE contradictorio (allowed: true) adicional → REJECTION_UNPROVEN", async () => {
  const fx = await setupR6();
  afterM3(fx, 500, () => val(fx, { allowed: true, reason: null }));
  const r = await go(fx);
  noException(r);
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
});

test("R6-01e [R] segundo trayecto distinto del mismo usuario y token → REJECTION_UNPROVEN", async () => {
  const fx = await setupR6();
  afterM3(fx, 500, () => { pre(fx, { destinationX: 700 }); val(fx); });
  const r = await go(fx);
  noException(r);
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
});

test("R6-01f [C] ambigüedad más movimiento, gasto o receipt nuevo → MOVE_NOT_REJECTED (FAIL)", async () => {
  const fx = await setupR6();
  afterM3(fx, 500, () => { pre(fx); val(fx); fx.mv.token.x = 900; fx.mv.turnState.movementSpent = 3; fx.mv.receipts["movement:late"] = { transactionId: "movement:late", command: "movement.commit", status: "completed" }; });
  const r = await go(fx);
  assert.equal(r.verdict, "FAIL");
  assert.equal(scen(r).code, "MOVE_NOT_REJECTED");
  assert.equal(fx.mv.moves.length, 3);
});

test("R6-02a [N] traza extra entre el fin de la observación y el marcador de cierre → REJECTION_UNPROVEN, una sola llamada M3", async () => {
  const fx = await setupR6();
  fx.r6.onBarrier = stream => { if (stream === "P1") { pre(fx); val(fx); } };
  const r = await go(fx);
  noException(r);
  assert.ok(fx.r6.barriers.length >= 1, "el escenario emite marcadores de cierre por flujo");
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
  assert.equal(fx.mv.moves.length, 3);
  assert.equal(r.scenario.calls.filter(c => c === "M3").length, 1);
});

test("R6-02b [C] traza extra con ruta defectuosa (campos ausentes) en la ventana de M3 → código específico, no NO_EVIDENCE", async () => {
  const fx = await setupR6();
  fx.mv.afterMove = async n => { if (n === 2) fx.traceOut("P1", { ...ctx(fx), stage: "MOVEMENT_PREUPDATE_ENTER" }); };
  const r = await go(fx);
  noException(r);
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
  assert.equal(r.verdict, "BLOCKED");
});

for (const [id, stream, mode] of [["R6-03a", "P1", "drop"], ["R6-03b", "Primary", "drop"], ["R6-03c", "P1", "foreign"]]) {
  test(`${id} [N] marcador de cierre ${mode === "drop" ? "perdido" : "ajeno (otro runId/nonce)"} en el flujo ${stream} → REJECTION_UNPROVEN, timeout identificable, sin reintento`, async () => {
    const fx = await setupR6();
    fx.r6.barrier[stream] = mode;
    const r = await go(fx);
    noException(r);
    assert.equal(scen(r).code, "REJECTION_UNPROVEN");
    assert.deepEqual(scen(r).evidence.markerTimeout, [stream], "flujo sin marcador identificado");
    assert.equal(fx.r6.barriers.filter(b => b.stream === stream).length, 1, "un único marcador por flujo (sin reintento)");
    assert.equal(fx.mv.moves.length, 3);
  });
}

test("R6-04a [C] receipt con el mismo ID de M1 duplicado en la lista → RECEIPT_MISMATCH", async () => {
  const fx = await setupR6();
  const c = fx.env.cdp;
  const orig = c.listTargets.bind(c);
  let armed = false;
  c.listTargets = async port => {
    if (!armed && fx.mv.moves.length === 3) { armed = true; fx.mv.view["gm-a"] = s => ({ ...s, combat: { ...s.combat, receipts: [...s.combat.receipts, { ...s.combat.receipts.find(x => x.transactionId === "movement:fake1") }] } }); }
    return orig(port);
  };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "RECEIPT_MISMATCH");
});

test("R6-04b [R] segundo ID vinculado a M1 observado recién en V → FAIL RECEIPT_MISMATCH y M1 recalculado (invalidado)", async () => {
  const fx = await setupR6();
  const c = fx.env.cdp;
  const orig = c.listTargets.bind(c);
  let armed = false;
  c.listTargets = async port => {
    if (!armed && fx.mv.moves.length === 3) { armed = true; fx.addLinkedReceipt("movement:dupM1", { originX: 800, originY: 800, destinationX: 900, destinationY: 800 }); }
    return orig(port);
  };
  const r = await go(fx);
  noException(r);
  assert.equal(r.verdict, "FAIL");
  assert.ok(r.blockers.some(b => b.code === "RECEIPT_MISMATCH"));
  assert.equal(step(r, "M1").invalidated?.code, "RECEIPT_MISMATCH", "el paso favorable anterior queda invalidado");
});
