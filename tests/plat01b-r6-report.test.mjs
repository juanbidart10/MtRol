// PLAT-01B R6 — envoltorio total del informe en dos niveles (R2.1 A.2 + notas de Gate 1 de R2.2): escenario
// (PRECONFIG, C0, LOCK, CLEANUP, REPORT) y CLI (CLI_CONFIG, CLI_JSON_PATH, CLI_RUN, CLI_SERIALIZE), exit 64/2/1/0.
import test from "node:test";
import assert from "node:assert/strict";
import { setupR6, runCli, fsError, LOCK_PATH } from "./plat01b-r6-doubles.mjs";
import { runMovementR12 } from "../tools/qa/lib/scenario-movement-r12.mjs";
import { main } from "../tools/qa/plat01b.mjs";

const go = fx => runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
function assertEnvelope(r, phase, label) {
  assert.ok(r && typeof r === "object", `${label}: informe`);
  assert.equal(r.schema, "plat01b/1", label);
  assert.equal(r.verdict, "FAIL", label);
  assert.equal(r.failure?.phase, phase, `${label}: fase`);
  assert.equal(r.failure?.original, true, label);
  assert.equal(typeof r.failure?.error?.message, "string", `${label}: error original`);
  assert.ok(Array.isArray(r.effectsStarted), `${label}: effectsStarted`);
  assert.ok(Array.isArray(r.obligations), `${label}: obligations`);
  assert.equal(typeof r.scenario?.residual?.scenarioStarted, "boolean", `${label}: scenarioStarted`);
}

test("R6-08a [R] excepción que escapa de validateScenarioConfig → plat01b/1, phase PRECONFIG, error original, residual.unknown", async () => {
  const fx = await setupR6();
  fx.config.scenarios = { get movementR12() { throw new Error("config envenenada"); } };
  const r = await go(fx).catch(e => ({ escaped: String(e) }));
  assertEnvelope(r, "PRECONFIG", "08a");
  assert.equal(r.failure.error.message, "config envenenada");
  assert.equal(r.scenario.residual.unknown, true);
  assert.deepEqual(r.effectsStarted, []);
  assert.equal(fx.mv.moves.length, 0);
});

test("R6-08b [C] evaluateConfig que gestiona C0 → se conserva el C0 específico (no NO_EVIDENCE)", async () => {
  const fx = await setupR6();
  delete fx.config.dataPath;
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  const c0 = r.checks.find(c => c.id === "C0");
  assert.equal(c0.status, "FAIL");
  assert.notEqual(c0.code, "NO_EVIDENCE");
  assert.ok(!r.blockers.some(b => b.code === "NO_EVIDENCE"));
});

test("R6-08c [R] EACCES al crear el lock (process.mjs:17–20) → phase LOCK, informe completo", async () => {
  const fx = await setupR6();
  const mk = fx.env.fs.mkdir.bind(fx.env.fs);
  fx.env.fs.mkdir = async (p, o) => { if (p === "/qa/state") throw fsError("EACCES", p); return mk(p, o); };
  const r = await go(fx).catch(e => ({ escaped: String(e) }));
  assertEnvelope(r, "LOCK", "08c");
  assert.equal(r.failure.error.code, "EACCES");
  assert.deepEqual(r.effectsStarted, []);
  assert.equal(fx.env.proc.spawned.length, 0, "sin prepare");
});

test("R6-08d [N] excepción en la limpieza → phase CLEANUP más obligations", async () => {
  const fx = await setupR6();
  const prev = fx.env.cdp.onCloseTarget;
  fx.env.cdp.onCloseTarget = async (...a) => { await prev(...a); fx.mv.view.p3 = s => ({ ...s, get token() { throw new Error("lectura envenenada"); } }); };
  const r = await go(fx);
  assertEnvelope(r, "CLEANUP", "08d");
  assert.ok(r.obligations.length >= 1, "obligaciones declaradas");
  assert.ok(r.effectsStarted.includes("M3"));
});

test("R6-08e [R] excepción en finish → informe mínimo phase REPORT", async () => {
  const fx = await setupR6();
  const clock = fx.env.clock;
  const now = clock.now.bind(clock);
  let armed = false;
  hookUnlinkArm(fx, () => { armed = true; });
  clock.now = () => { if (armed) throw new Error("reloj caído al emitir"); return now(); };
  const r = await go(fx).catch(e => ({ escaped: String(e) }));
  clock.now = now;
  assertEnvelope(r, "REPORT", "08e");
});
function hookUnlinkArm(fx, arm) {
  const fs = fx.env.fs;
  const o = fs.unlink.bind(fs);
  fs.unlink = async p => { const r = await o(p); if (p === LOCK_PATH) arm(); return r; };
}

test("R6-09a [R] EACCES en la config del CLI (plat01b.mjs:41) → stdout plat01b/1 parseable, exit 1, cero escrituras", async () => {
  const fx = await setupR6();
  const rp = fx.env.fs.realpath.bind(fx.env.fs);
  fx.env.fs.realpath = async p => { if (p === "/home/qa/plat01a.config.json") throw fsError("EACCES", p); return rp(p); };
  const r = await runCli(fx, main, ["movement-r12"]).catch(e => ({ escaped: String(e) }));
  assert.equal(r.code, 1, r.escaped ?? r.err);
  assertEnvelope(r.report, "CLI_CONFIG", "09a");
  assert.deepEqual(r.writes, [], "cero escrituras");
  assert.equal(fx.mv.moves.length, 0);
});

test("R6-09b [R] fallo al resolver la ruta --json (:53) → stdout plat01b/1, exit 1, sin escritura ni escenario", async () => {
  const fx = await setupR6();
  const rp = fx.env.fs.realpath.bind(fx.env.fs);
  fx.env.fs.realpath = async p => { if (p === "/qa/reports/r6.json") throw fsError("EACCES", p); return rp(p); };
  const r = await runCli(fx, main, ["movement-r12", "--json", "/qa/reports/r6.json"]).catch(e => ({ escaped: String(e) }));
  assert.equal(r.code, 1, r.escaped ?? r.err);
  assertEnvelope(r.report, "CLI_JSON_PATH", "09b");
  assert.deepEqual(r.writes, [], "sin escritura sin confinamiento probado");
  assert.equal(fx.mv.moves.length, 0);
});

test("R6-09c [C] uso inválido → exit 64", async () => {
  const fx = await setupR6();
  for (const argv of [[], ["movement-r13"], ["movement-r12", "--json"], ["movement-r12", "--unpause"]]) {
    const r = await runCli(fx, main, argv);
    assert.equal(r.code, 64, JSON.stringify(argv));
  }
  assert.equal(fx.mv.moves.length, 0);
});

test("R6-09d [R] nota Gate 1: serialización del informe imposible → CLI_SERIALIZE, stdout parseable, exit 1, obligations conservadas", async () => {
  const fx = await setupR6();
  fx.mv.view.p3 = s => ({ ...s, visibilityState: 10n });
  const r = await runCli(fx, main, ["movement-r12", "--json", "/qa/reports/r6s.json"]).catch(e => ({ escaped: String(e) }));
  assert.equal(r.code, 1, r.escaped ?? r.err);
  assertEnvelope(r.report, "CLI_SERIALIZE", "09d");
  assert.ok(r.report.effectsStarted.includes("M3"), "efectos conservados del informe original");
  await assert.rejects(fx.env.fs.readFile("/qa/reports/r6s.json"), "--json no escrito");
});

test("R6-09e [C] exit codes: READY → 0, BLOCKED → 2, FAIL → 1", async () => {
  let fx = await setupR6();
  assert.equal((await runCli(fx, main, ["movement-r12"])).code, 0);
  fx = await setupR6();
  fx.mv.turnState.movementSpent = 2;
  assert.equal((await runCli(fx, main, ["movement-r12"])).code, 2);
  fx = await setupR6();
  fx.mv.behavior[2] = { accept: true };
  assert.equal((await runCli(fx, main, ["movement-r12"])).code, 1);
});
