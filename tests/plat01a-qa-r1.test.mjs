// PLAT-01A — regresiones QA R1 (Gate 1): exclusión del lock, backup en vivo, I2 sin navegación, I4 listener.
import test from "node:test";
import assert from "node:assert/strict";
import { buildFixture, USERS } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";
import { evaluateConfig } from "../tools/qa/lib/config.mjs";
import { acquireLock } from "../tools/qa/lib/process.mjs";

const run = (fx, command, extra = {}) => runCommand(fx.env, { command, config: fx.config, authorized: fx.authorized, ...extra }).then(r => r.report);
const byId = (report, id) => report.checks.find(c => c.id === id);
function gate() {
  let open;
  const p = new Promise(r => { open = r; });
  return { wait: () => p, open };
}

test("QA R1 P1 §3: recuperación de lock huérfano exclusiva (A suspendida no borra el lock de B)", async () => {
  const fx = buildFixture();
  const { ctx } = await evaluateConfig(fx.env, fx.config, fx.authorized);
  fx.env.fs.file("/qa/state/plat01a.lock", JSON.stringify({ pid: 777, createdAt: "original", command: "old" }));
  const g = gate();
  let calls = 0;
  fx.env.proc.beforeGetProcess = async pid => { if (pid === 777 && ++calls === 1) await g.wait(); };
  const pA = acquireLock(fx.env, ctx, "backup");
  await new Promise(r => setImmediate(r));
  const b = await acquireLock(fx.env, ctx, "start");
  assert.equal(b.check.status, "PASS");
  const held = String(await fx.env.fs.readFile("/qa/state/plat01a.lock"));
  g.open();
  const a = await pA;
  assert.equal(a.check.status, "BLOCKED");
  assert.equal(a.release, undefined);
  assert.equal(String(await fx.env.fs.readFile("/qa/state/plat01a.lock")), held, "el lock de B sigue intacto");
  await b.release();
});

test("QA R1 P1 §3: backup relee el registro bajo lock → SERVER_RUNNING si start dejó un proceso vivo", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  fx.env.clock.t += 1000;
  fx.server.listens = false;
  const g = gate();
  let armed = true;
  fx.env.proc.beforeGetProcess = async pid => { if (armed && pid === fx.env.proc.selfPid) { armed = false; await g.wait(); } };
  const pA = run(fx, "backup");
  await new Promise(r => setImmediate(r));
  const s = await run(fx, "start");
  assert.equal(byId(s, "START").code, "START_INCOMPLETE");
  g.open();
  const a = await pA;
  assert.equal(byId(a, "BACKUP").code, "SERVER_RUNNING");
  assert.equal(a.verdict, "BLOCKED");
});

test("QA R1 P1 I2: mundo ajeno detectado → cero navegaciones y sin abrir perfiles", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  await run(fx, "start");
  fx.game.worldId = "original-campaign";
  fx.loggedIn.p3 = false;
  fx.openAllBrowsers();
  const r = await run(fx, "prepare");
  assert.equal(byId(r, "C4-S1").code, "FOREIGN_WORLD");
  assert.equal(fx.env.cdp.navigations.length, 0);
  assert.equal(fx.env.cdp.created.length, 0);
  assert.equal(fx.env.proc.spawned.filter(x => x.executable === "/usr/bin/chrome").length, 0);
});

test("QA R1 P1 I2: mundo ajeno en un perfil sin abrir aún → no se abren los demás", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  await run(fx, "start");
  fx.game.worldId = "original-campaign";
  fx.openBrowser("gm-a");
  const r = await run(fx, "prepare");
  assert.equal(byId(r, "C4-S1").code, "FOREIGN_WORLD");
  assert.equal(fx.env.cdp.navigations.length, 0);
  assert.equal(fx.env.proc.spawned.filter(x => x.executable === "/usr/bin/chrome").length, 0);
});

test("QA R1 P1 I4: registro con listener y listener desaparecido → stop no actúa", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  const s = await run(fx, "start");
  assert.equal(s.verdict, "READY");
  fx.env.proc.unlisten(30001, fx.server.pid);
  const r = await run(fx, "stop");
  assert.equal(byId(r, "STOP").code, "PID_MISMATCH");
  assert.equal(fx.env.proc.terminated.length, 0);
  assert.ok(fx.env.proc.procs.has(fx.server.pid));
});

test("QA R1 P1 I4: excepción conservada — incomplete sin listener previo se cierra", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  fx.server.listens = false;
  await run(fx, "start");
  const r = await run(fx, "stop");
  assert.equal(byId(r, "STOP").status, "PASS");
  assert.equal(fx.env.proc.terminated.length, 1);
});

test("QA R1: stop revalida C4-D bajo lock con el registro releído", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  await run(fx, "start");
  const reg = JSON.parse(String(await fx.env.fs.readFile("/qa/state/foundry.json")));
  const g = gate();
  let armed = true;
  fx.env.proc.beforeGetProcess = async pid => { if (armed && pid === fx.env.proc.selfPid) { armed = false; await g.wait(); } };
  const p = run(fx, "stop");
  await new Promise(r => setImmediate(r));
  const foreign = { ...reg, args: reg.args.map(a => a.startsWith("--world=") ? "--world=other-world" : a) };
  fx.env.fs.file("/qa/state/foundry.json", JSON.stringify(foreign));
  g.open();
  const r = await p;
  assert.equal(r.checks.filter(c => c.id === "C4-D").at(-1).code, "FOREIGN_WORLD");
  assert.equal(fx.env.proc.terminated.length, 0);
  void USERS;
});

// ---------- QA R2 (I2 abierto): mundo ajeno en cualquier /game lista, también duplicadas ----------
test("QA R2 P1 I2: /game duplicada con mundo ajeno → FOREIGN_WORLD (no READY)", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  await run(fx, "start");
  fx.openAllBrowsers();
  const t = fx.openTab("gm-a");
  t.snap = () => ({ ...fx.snapFor("gm-a")(), worldId: "other" });
  const r = await run(fx, "prepare", { unpause: true });
  assert.equal(byId(r, "C4-S1").code, "FOREIGN_WORLD");
  assert.equal(r.verdict, "FAIL");
  assert.match(JSON.stringify(byId(r, "C4-S1").evidence), new RegExp(t.id));
  assert.equal(fx.env.cdp.navigations.length, 0);
  assert.equal(fx.env.cdp.unpauseCalls, 0);
});

test("QA R2 P1 I2: duplicada ajena + perfil sin sesión → cero navegaciones", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  await run(fx, "start");
  fx.loggedIn.p3 = false;
  fx.openAllBrowsers();
  const t = fx.openTab("gm-a");
  t.snap = () => ({ ...fx.snapFor("gm-a")(), worldId: "other" });
  const r = await run(fx, "prepare");
  assert.equal(byId(r, "C4-S1").code, "FOREIGN_WORLD");
  assert.equal(fx.env.cdp.navigations.length, 0);
  assert.equal(fx.env.proc.spawned.filter(x => x.executable === "/usr/bin/chrome").length, 0);
});

test("QA R2 P1 I2: perfiles abiertos con mundo ajeno antes de arrancar → prepare no inicia Foundry", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  fx.game.worldId = "original-campaign";
  fx.openAllBrowsers();
  const r = await run(fx, "prepare");
  assert.equal(byId(r, "C4-S1").code, "FOREIGN_WORLD");
  assert.equal(fx.env.proc.spawned.length, 0);
  assert.equal(fx.env.cdp.navigations.length, 0);
  assert.equal(r.verdict, "FAIL");
});
