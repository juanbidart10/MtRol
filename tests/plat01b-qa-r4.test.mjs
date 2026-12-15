// PLAT-01B — regresiones QA R4 (review 6344037682): variantes de Codex como L0, con código funcional esperado.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { buildMovementFixture, USERS } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";
import { runMovementR12, scenarioSnapshotExpr } from "../tools/qa/lib/scenario-movement-r12.mjs";
import { main } from "../tools/qa/plat01b.mjs";

async function setup() {
  const fx = buildMovementFixture();
  await runCommand(fx.env, { command: "backup", config: fx.config, authorized: fx.authorized });
  fx.env.clock.t += 1000;
  return fx;
}
const go = fx => runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const code = r => r.checks.find(c => c.id === "SCENARIO")?.code;
const noException = r => assert.doesNotMatch(JSON.stringify(r), /TypeError|ReferenceError|Excepción inesperada/);
const duringClose = (fx, fn) => { const c = fx.env.cdp; const orig = c.closeTarget.bind(c); c.closeTarget = async (...a) => { const r = await orig(...a); fn(fx.mv); return r; }; };

test("P1-01: P3 ve el token en 900 en la lectura final → RESIDUAL BINDING_DRIFT (estado final 5/5)", async () => {
  const fx = await setup();
  duringClose(fx, m => { m.view.p3 = s => ({ ...s, token: { ...s.token, sourceX: 900 } }); });
  const r = await go(fx);
  noException(r);
  assert.notEqual(r.verdict, "READY");
  const res = r.checks.find(c => c.id === "RESIDUAL");
  assert.equal(res?.code, "BINDING_DRIFT");
});

test("P1-02: receipt duplicado sólo en la lectura de F → RECEIPT_MISMATCH, cero llamadas", async () => {
  const fx = await setup();
  const m = fx.mv;
  m.view["gm-a"] = s => { delete m.view["gm-a"]; s.combat.receipts.push(s.combat.receipts[0]); return s; };
  const r = await go(fx);
  noException(r);
  assert.equal(code(r), "RECEIPT_MISMATCH");
  assert.equal(m.moves.length, 0);
});

test("P1-02: operación abierta (recovery-required) observada sólo en F → RECOVERY_REQUIRED, cero llamadas", async () => {
  const fx = await setup();
  const m = fx.mv;
  m.view["gm-a"] = s => { delete m.view["gm-a"]; s.combat.receipts.push({ transactionId: "pending", command: "movement.commit", status: "recovery-required" }); return s; };
  const r = await go(fx);
  noException(r);
  assert.equal(code(r), "RECOVERY_REQUIRED");
  assert.equal(m.moves.length, 0);
});

function runSnapshot(runtime) {
  const combat = { id: "C1", scene: { id: "S1" }, active: true, round: 1, turn: 0, combatant: { id: "CB1" }, combatants: [], flags: { mtrol: runtime === undefined ? {} : { runtime } } };
  const ctx = { document: { visibilityState: "hidden" }, canvas: { scene: { id: "S1" } },
    game: { ready: true, users: [], user: { id: "U", isGM: false }, world: { id: "W" }, paused: false, scenes: { get: () => null }, actors: [], combat } };
  // JSON: normaliza objetos del contexto vm (otro realm) para comparar valores, no prototipos.
  return JSON.parse(JSON.stringify(vm.runInNewContext(scenarioSnapshotExpr({ sceneId: "S1", moverUserId: "U" }), ctx)));
}
test("P1-02: la expresión real distingue receipts ilegibles (null) de inventario vacío", () => {
  assert.equal(runSnapshot({ receipts: null }).combat.receipts, null, "runtime.receipts=null → ilegible");
  assert.equal(runSnapshot({ receipts: "x" }).combat.receipts, null);
  assert.deepEqual(runSnapshot({ receipts: {} }).combat.receipts, [], "objeto vacío → inventario vacío");
  assert.deepEqual(runSnapshot(undefined).combat.receipts, [], "sin runtime → sin receipts");
  assert.equal(runSnapshot({ receipts: { a: null } }).combat.receipts, null, "entrada ilegible → colección ilegible");
});

test("P1-02: receipts ilegibles reales en F (fuente null) → sin efectos", async () => {
  const fx = await setup();
  fx.mv.view["gm-a"] = s => ({ ...s, combat: { ...s.combat, receipts: null } });
  const r = await go(fx);
  noException(r);
  assert.equal(code(r), "RECEIPT_MISMATCH");
  assert.equal(fx.mv.moves.length, 0);
});

test("P1-03: lectura previa y restauración de traza indefinidas → sin mutar, no READY", async () => {
  const fx = await setup();
  const c = fx.env.cdp;
  const orig = c.handler;
  c.handler = async (t, expr) => (expr.includes("__plat01bTraceRead") || expr.includes("__plat01bTraceRestore") ? undefined : orig(t, expr));
  const r = await go(fx);
  noException(r);
  assert.notEqual(r.verdict, "READY");
  assert.equal(code(r), "TRACE_MISSING");
  assert.deepEqual(fx.mv.trace, {}, "nunca se activó la traza sin valor previo legible");
  assert.equal(fx.mv.moves.length, 0);
});

test("P1-03: valor preexistente (true) con lectura previa indefinida → no se toca", async () => {
  const fx = await setup();
  const p1Tab = [...fx.env.cdp.tabs.get(9224)].find(t => t.url.endsWith("/game"));
  fx.mv.trace[p1Tab.id] = true;
  const c = fx.env.cdp;
  const orig = c.handler;
  c.handler = async (t, expr) => (expr.includes("__plat01bTraceRead") ? undefined : orig(t, expr));
  const r = await go(fx);
  assert.equal(code(r), "TRACE_MISSING");
  assert.equal(fx.mv.trace[p1Tab.id], true);
});

test("P1-03: removeBinding sin efecto y sondeo sin resultado ni emisión → no READY", async () => {
  const fx = await setup();
  const c = fx.env.cdp;
  const origOpen = c.openSession.bind(c);
  c.openSession = async ws => { const sess = await origOpen(ws); const send = sess.send; sess.send = async (mth, p) => (mth === "Runtime.removeBinding" ? {} : send(mth, p)); return sess; };
  const orig = c.handler;
  let removed = false;
  c.handler = async (t, expr) => {
    if (expr.includes("__plat01bVisOff")) removed = true;
    if (expr.includes("__plat01bBindingProbe") && removed) return undefined;
    return orig(t, expr);
  };
  const r = await go(fx);
  noException(r);
  assert.notEqual(r.verdict, "READY");
  assert.equal(r.scenario.residual.instrumentationRestored, false);
});

test("P1-03: binding sin evidencia de funcionamiento al instalar (sondeo de control sin evento) → TRACE_MISSING sin efectos", async () => {
  const fx = await setup();
  const c = fx.env.cdp;
  const orig = c.handler;
  c.handler = async (t, expr) => (expr.includes("__plat01bBindingProbe") ? true : orig(t, expr));
  const r = await go(fx);
  assert.equal(code(r), "TRACE_MISSING");
  assert.equal(fx.mv.moves.length, 0);
});

function m3With(fx, emit) {
  fx.mv.behavior[2] = { noTrace: true };
  const c = fx.env.cdp;
  const orig = c.handler;
  c.handler = async (t, expr) => {
    const res = await orig(t, expr);
    if (expr.includes("__plat01bMove") && fx.mv.moves.length === 3) emit();
    return res;
  };
}
const base = fx => ({ userId: USERS.p1, initiatingUserId: USERS.p1, tokenUuid: fx.tokenUuid, combatId: fx.mv.combat.id, round: fx.mv.combat.round, turn: fx.mv.combat.turn });
const pre = (fx, dx, extra = {}) => fx.traceOut("P1", { ...base(fx), stage: "MOVEMENT_PREUPDATE_ENTER", originX: 800, originY: 800, destinationX: dx, destinationY: 800, ...extra });
const rej = (fx, extra = {}) => fx.traceOut("P1", { ...base(fx), stage: "MOVEMENT_VALIDATE_RESULT", allowed: false, reason: "MOVEMENT_INSUFFICIENT", distance: 1, ...extra });

test("P1-04: dos PREUPDATE (800→900 y 800→700) y un rechazo → emparejamiento ambiguo, REJECTION_UNPROVEN", async () => {
  const fx = await setup();
  m3With(fx, () => { pre(fx, 900); pre(fx, 700); rej(fx); });
  const r = await go(fx);
  assert.equal(code(r), "REJECTION_UNPROVEN");
});

test("P1-04: turno ausente (null) con turno real 0 → no se convierte en 0, REJECTION_UNPROVEN", async () => {
  const fx = await setup();
  m3With(fx, () => { pre(fx, 900, { turn: null }); rej(fx, { turn: null }); });
  const r = await go(fx);
  assert.equal(code(r), "REJECTION_UNPROVEN");
});

test("P1-04: timestamps 60 s anteriores a la llamada entregados tras la marca → REJECTION_UNPROVEN", async () => {
  const fx = await setup();
  m3With(fx, () => { const old = new Date(fx.env.clock.now() - 60000).toISOString(); pre(fx, 900, { timestamp: old }); rej(fx, { timestamp: old }); });
  const r = await go(fx);
  assert.equal(code(r), "REJECTION_UNPROVEN");
});

test("P1-04: par correcto y único emitido tras la llamada → READY (control)", async () => {
  const fx = await setup();
  m3With(fx, () => { pre(fx, 900); rej(fx); });
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
});

test("P2: excepción en Fase 0 (git.readBlobs) → informe con FAIL, escenario no iniciado, residual desconocido", async () => {
  const fx = await setup();
  fx.env.git.readBlobs = async () => { throw new Error("read failed"); };
  const r = await go(fx);
  assert.equal(r.verdict, "FAIL");
  assert.equal(r.scenario.residual.scenarioStarted, false);
  assert.equal(r.scenario.residual.receipts, null);
  assert.ok(r.blockers.some(b => b.check === "PHASE0"));
  assert.equal(fx.mv.moves.length, 0);
  await assert.rejects(fx.env.fs.readFile("/qa/state/plat01a.lock"), "lock liberado");
  fx.env.fs.file("/home/qa/plat01a.config.json", JSON.stringify(fx.config));
  fx.env.fs.file("/repo/tools/qa/plat01a.authorized.json", JSON.stringify(fx.authorized));
  let out = "";
  const exit = await main(["movement-r12"], { env: fx.env, envVars: { PLAT01A_CONFIG: "/home/qa/plat01a.config.json" }, authorizedFile: "/repo/tools/qa/plat01a.authorized.json", stdout: s => { out += s; }, stderr: () => {} });
  assert.equal(exit, 1);
  assert.equal(JSON.parse(out).schema, "plat01b/1");
});
