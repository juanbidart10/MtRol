// PLAT-01B R7 — A-P1-01 (Codex Gate 1): plazo de cierre de flujos y de cierre confirmado de sesiones.
// El plazo de cada barrera empieza ANTES de su despacho y la llegada del marcador se valida contra
// confirmTimeoutMs (≤, límite incluido); el cierre confirmado de las 3 sesiones se valida con el presupuesto
// configurado del escenario (closedAt − requestedAt ≤ confirmTimeoutMs). Clase: R = falla sobre R6 2afd993
// (reproducción de Codex); N = capacidad nueva; C = control.
import test from "node:test";
import assert from "node:assert/strict";
import { setupR6, USERS } from "./plat01b-r6-doubles.mjs";
import * as S from "../tools/qa/lib/scenario-movement-r12.mjs";
import { openCdpSession } from "../tools/qa/lib/real-env.mjs";

const go = fx => S.runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const scen = r => r.checks.find(c => c.id === "SCENARIO");
const cleanupCheck = r => r.checks.find(c => c.id === "CLEANUP");
const ev = (r, kind) => r.scenario.evidence.find(e => e.kind === kind);
const LIMIT = 3000; // confirmTimeoutMs del fixture

test("R7-01a [R] Codex A-P1-01: onBarrier avanza el reloj 4000 ms con confirmTimeoutMs=3000 → no READY, REJECTION_UNPROVEN", async () => {
  const fx = await setupR6();
  assert.equal(fx.config.timeouts.confirmTimeoutMs, LIMIT);
  fx.r6.onBarrier = () => { fx.env.clock.t += 4000; };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
  assert.equal(fx.mv.moves.length, 3, "sin llamada extra");
});

test("R7-01b [R] marcador fuera de plazo sólo en el flujo del Primary (4000 ms) → REJECTION_UNPROVEN", async () => {
  const fx = await setupR6();
  fx.r6.onBarrier = stream => { if (stream === "Primary") fx.env.clock.t += 4000; };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
});

test("R7-01c [C] marcadores exactamente en el límite (3000 ms por flujo, ≤) → READY", async () => {
  const fx = await setupR6();
  fx.r6.onBarrier = () => { fx.env.clock.t += LIMIT; };
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
});

test("R7-01d [N] M3_REJECTION registra despacho y llegada por flujo, con la llegada dentro del plazo", async () => {
  const fx = await setupR6();
  fx.r6.onBarrier = () => { fx.env.clock.t += 1000; };
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  const b = ev(r, "M3_REJECTION").value.barrier;
  for (const k of ["P1", "Primary"]) {
    assert.ok(Number.isFinite(b?.[k]?.dispatchAt), `${k}: dispatchAt`);
    assert.ok(Number.isFinite(b[k].arrivedAt), `${k}: arrivedAt`);
    assert.equal(b[k].arrivedAt - b[k].dispatchAt, 1000, `${k}: llegada medida desde el despacho`);
    assert.equal(b[k].budgetMs, LIMIT);
  }
});

test("R7-01e [N] verifyRun: marcador con llegada fuera de plazo en la evidencia → no READY (BARRIER_LATE)", async () => {
  const fx = await setupR6();
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  const e = structuredClone(r.scenario.evidence);
  const m3 = e.find(x => x.kind === "M3_REJECTION");
  m3.value.barrier.P1.arrivedAt = m3.value.barrier.P1.dispatchAt + LIMIT + 1;
  const v = S.verifyRun(e);
  assert.equal(v.ready, false);
  assert.ok(v.causes.some(c => c.reason === "BARRIER_LATE" && c.code === "REJECTION_UNPROVEN"), JSON.stringify(v.causes));
});

test("R7-02a [R] Codex A-P1-01: las 3 sesiones cierran con closedAt−requestedAt=4000 (kind favorable) → CLEANUP_UNCONFIRMED, no READY", async () => {
  const fx = await setupR6();
  fx.r6.closeLag = { 0: 4000, 1: 4000, 2: 4000 };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(cleanupCheck(r).code, "CLEANUP_UNCONFIRMED");
  for (const s of r.scenario.residual.cdp.sessions) assert.notEqual(s.kind, "REQUESTED_CLOSE_CONFIRMED", s.name);
});

test("R7-02b [R] una sola sesión (traza del Primary) cierra 4000 ms después del pedido → CLEANUP_UNCONFIRMED", async () => {
  const fx = await setupR6();
  fx.r6.closeLag = { 1: 4000 };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(cleanupCheck(r).code, "CLEANUP_UNCONFIRMED");
  const s = r.scenario.residual.cdp.sessions.find(x => x.name === "trace@gm-a");
  assert.equal(s.kind, "CLOSE_UNCONFIRMED");
});

test("R7-02c [C] cierre exactamente en el límite (closedAt−requestedAt=3000, ≤) en las 3 sesiones → READY", async () => {
  const fx = await setupR6();
  fx.r6.closeLag = { 0: LIMIT, 1: LIMIT, 2: LIMIT };
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
});

test("R7-02d [N] el escenario pasa su presupuesto configurado a close() del adaptador ({confirmTimeoutMs})", async () => {
  const fx = await setupR6();
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(fx.r6.sessions.length, 3);
  for (const s of fx.r6.sessions) assert.deepEqual(s.closeArgs, { confirmTimeoutMs: LIMIT });
});

test("R7-02e [N] verifyRun: sesión con cierre fuera de plazo en la evidencia CLEANUP → no READY (CLOSE_LATE)", async () => {
  const fx = await setupR6();
  const r = await go(fx);
  const e = structuredClone(r.scenario.evidence);
  const s = e.find(x => x.kind === "CLEANUP").value.sessions[2];
  s.closedAt = s.requestedAt + LIMIT + 1;
  const v = S.verifyRun(e);
  assert.equal(v.ready, false);
  assert.ok(v.causes.some(c => c.reason === "CLOSE_LATE" && c.code === "CLEANUP_UNCONFIRMED"), JSON.stringify(v.causes));
});

// ---------- Adaptador real (sólo openCdpSession): close() acepta el presupuesto del escenario ----------
class HangWs {
  constructor() { this.handlers = {}; queueMicrotask(() => this.fire("open", {})); }
  addEventListener(ev, fn) { (this.handlers[ev] ??= []).push(fn); }
  fire(ev, data) { for (const fn of this.handlers[ev] ?? []) fn(data); }
  send() {}
  close() { /* nunca emite close */ }
}

test("R7-02f [N] openCdpSession: close({confirmTimeoutMs}) usa el presupuesto recibido, no el de apertura (5000 por defecto)", async () => {
  const s = await openCdpSession("ws://127.0.0.1:9224/devtools/page/X", { WebSocketImpl: HangWs, timeoutMs: 200 });
  const t0 = Date.now();
  const st = await s.close({ confirmTimeoutMs: 40 });
  const dt = Date.now() - t0;
  assert.equal(st.kind, "CLOSE_UNCONFIRMED");
  assert.ok(dt < 2000, `resolvió con el presupuesto recibido (${dt} ms)`);
});

// ---------- Dictamen de desviaciones 4 y 6 ----------
const ctx = fx => ({ userId: USERS.p1, initiatingUserId: USERS.p1, tokenUuid: fx.tokenUuid, combatId: fx.mv.combat.id, round: fx.mv.combat.round, turn: fx.mv.combat.turn });
const commitTrace = fx => fx.traceOut("P1", { ...ctx(fx), stage: "MOVEMENT_TX_BEGIN", transactionId: "movement:intruso" });

test("R7-D4a [C] desviación 4: traza de commit en la ventana de M3 CON efecto observado → MOVE_NOT_REJECTED (FAIL)", async () => {
  const fx = await setupR6();
  fx.r6.onBarrier = stream => { if (stream === "P1") { commitTrace(fx); fx.mv.token.x = 900; fx.mv.turnState.movementSpent = 3; } };
  const r = await go(fx);
  assert.equal(r.verdict, "FAIL");
  assert.equal(scen(r).code, "MOVE_NOT_REJECTED");
});

test("R7-D4b [C] desviación 4: traza de commit en la ventana de M3 SIN efecto observado → REJECTION_UNPROVEN", async () => {
  const fx = await setupR6();
  fx.r6.onBarrier = stream => { if (stream === "P1") commitTrace(fx); };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "REJECTION_UNPROVEN");
});

test("R7-D6a [C] desviación 6: S1 sin contexto por defecto informado (contexto inconcluso) → nunca READY", async () => {
  const fx = await setupR6();
  const open = fx.env.cdp.openSession;
  fx.env.cdp.openSession = async ws => {
    const s = await open(ws);
    const on = s.on;
    s.on = (event, fn) => on(event, event === "Runtime.executionContextCreated" ? () => {} : fn);
    return s;
  };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
});

test("R7-D6b [C] desviación 6: contexto por defecto sin id legible → nunca READY", async () => {
  const fx = await setupR6();
  const open = fx.env.cdp.openSession;
  fx.env.cdp.openSession = async ws => {
    const s = await open(ws);
    const on = s.on;
    s.on = (event, fn) => on(event, event === "Runtime.executionContextCreated" ? p => fn({ context: { ...p?.context, id: undefined } }) : fn);
    return s;
  };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
});
