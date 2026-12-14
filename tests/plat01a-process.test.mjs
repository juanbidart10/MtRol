// PLAT-01A — lock, registro, start/stop y confirmación S0 (contrato §3, I4).
import test from "node:test";
import assert from "node:assert/strict";
import { buildFixture } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";

const run = (fx, command, extra = {}) => runCommand(fx.env, { command, config: fx.config, authorized: fx.authorized, ...extra }).then(r => r.report);
const byId = (report, id) => report.checks.find(c => c.id === id);
const registry = async fx => JSON.parse(String(await fx.env.fs.readFile("/qa/state/foundry.json")));
const ARGS = ["/qa/foundry/main.js", "--dataPath=/qa/data", "--port=30001", "--world=mtrol-qa"];

async function ready(fx) {
  await run(fx, "backup");
}

test("start sin HTTP previo (Fase D) y confirmado por S0 sin sesión → READY", async () => {
  const fx = buildFixture();
  await ready(fx);
  const r = await run(fx, "start");
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  for (const id of ["C0", "C3-D", "C4-D", "C5", "LOCK", "START", "C1", "C3-H", "C4-S0"]) assert.equal(byId(r, id)?.status, "PASS", id);
  for (const id of ["C2", "C4-S1", "C6", "C7"]) assert.equal(byId(r, id), undefined, `${id} no forma parte de start`);
  assert.equal(fx.env.proc.spawned.length, 1);
  assert.deepEqual(fx.env.proc.spawned[0].args, ARGS);
  assert.equal(fx.env.proc.spawned[0].opts.detached, true);
  const reg = await registry(fx);
  assert.equal(reg.state, "running");
  assert.equal(reg.listenerPid, reg.pid);
  assert.deepEqual(reg.args, ARGS);
  assert.equal(fx.env.cdp.navigations.length, 0);
});

test("start con Fase D incompleta (sin respaldo) no arranca", async () => {
  const fx = buildFixture();
  const r = await run(fx, "start");
  assert.equal(byId(r, "C5").code, "NO_VALID_BACKUP");
  assert.equal(r.verdict, "BLOCKED");
  assert.equal(fx.env.proc.spawned.length, 0);
});

test("start con puerto ocupado por proceso ajeno → PORT_BUSY con dueño, sin spawn ni stop", async () => {
  const fx = buildFixture();
  await ready(fx);
  fx.env.proc.add({ pid: 321, createdAt: "z", executable: "/opt/FoundryVTT/foundry" }).listen(30001, 321);
  const r = await run(fx, "start");
  const c = byId(r, "START");
  assert.equal(c.code, "PORT_BUSY");
  assert.equal(c.evidence.owner.pid, 321);
  assert.equal(c.evidence.owner.executable, "/opt/FoundryVTT/foundry");
  assert.equal(fx.env.proc.spawned.length, 0);
  assert.equal(fx.env.proc.terminated.length, 0);
});

test("start idempotente con el proceso propio vivo: no lanza otro", async () => {
  const fx = buildFixture();
  await ready(fx);
  await run(fx, "start");
  const r = await run(fx, "start");
  assert.equal(r.verdict, "READY");
  assert.equal(byId(r, "START").evidence.reused, true);
  assert.equal(fx.env.proc.spawned.length, 1);
});

test("START_INCOMPLETE sin listener; registro incomplete; stop lo cierra con salida confirmada", async () => {
  const fx = buildFixture();
  await ready(fx);
  fx.server.listens = false;
  const r = await run(fx, "start");
  assert.equal(byId(r, "START").code, "START_INCOMPLETE");
  assert.equal(r.verdict, "FAIL");
  let reg = await registry(fx);
  assert.equal(reg.state, "incomplete");
  assert.equal(reg.listenerPid, null);
  const s = await run(fx, "stop");
  assert.equal(byId(s, "STOP").status, "PASS", JSON.stringify(byId(s, "STOP")));
  assert.deepEqual(fx.env.proc.terminated, [{ pid: reg.pid, forced: false }]);
  assert.equal(fx.env.proc.procs.has(reg.pid), false);
  reg = await registry(fx);
  assert.equal(reg.state, "stopped");
});

test("START_INCOMPLETE si /join nunca responde 200 (mundo no activo)", async () => {
  const fx = buildFixture();
  await ready(fx);
  fx.server.joinStatus = 302;
  const r = await run(fx, "start");
  assert.equal(byId(r, "START").code, "START_INCOMPLETE");
  assert.match(JSON.stringify(byId(r, "START").evidence.last), /WORLD_NOT_ACTIVE/);
});

test("C1: redirección a otro origin → FAIL ORIGIN_REDIRECT", async () => {
  const fx = buildFixture();
  await ready(fx);
  fx.server.joinStatus = 302;
  fx.server.joinLocation = "http://evil.example/join";
  const r = await run(fx, "start");
  assert.equal(byId(r, "C1").code, "ORIGIN_REDIRECT");
  assert.equal(r.verdict, "FAIL");
});

test("stop: PID reutilizado (misma cifra, otra hora de creación) no se detiene", async () => {
  const fx = buildFixture();
  await ready(fx);
  await run(fx, "start");
  const reg = await registry(fx);
  fx.env.proc.exit(reg.pid);
  fx.env.proc.add({ pid: reg.pid, createdAt: "otro-proceso", executable: "/usr/bin/node", args: ARGS }).listen(30001, reg.pid);
  const r = await run(fx, "stop");
  assert.equal(byId(r, "STOP").code, "PID_STALE");
  assert.equal(fx.env.proc.terminated.length, 0);
  assert.ok(fx.env.proc.procs.has(reg.pid));
});

test("stop: mismo PID y hora pero argumentos distintos → PID_MISMATCH sin actuar", async () => {
  const fx = buildFixture();
  await ready(fx);
  await run(fx, "start");
  const reg = await registry(fx);
  fx.env.proc.procs.get(reg.pid).args = [...ARGS.slice(0, 3), "--world=mtrol-qa", "--extra"];
  const r = await run(fx, "stop");
  assert.equal(byId(r, "STOP").code, "PID_MISMATCH");
  assert.equal(fx.env.proc.terminated.length, 0);
});

test("stop: sin salida en stopTimeoutMs → BLOCKED STOP_TIMEOUT, nunca forzado", async () => {
  const fx = buildFixture();
  await ready(fx);
  await run(fx, "start");
  fx.server.exitsOnTerminate = false;
  const r = await run(fx, "stop");
  assert.equal(byId(r, "STOP").code, "STOP_TIMEOUT");
  assert.equal(fx.env.proc.terminated.length, 1);
  assert.ok(fx.env.proc.terminated.every(t => t.forced === false));
  assert.equal((await registry(fx)).state, "running");
});

test("stop sin registro: nada que detener", async () => {
  const fx = buildFixture();
  const r = await run(fx, "stop");
  assert.equal(r.verdict, "READY");
  assert.equal(fx.env.proc.terminated.length, 0);
});

test("start reemplaza un registro obsoleto cuyo proceso ya no existe", async () => {
  const fx = buildFixture();
  await ready(fx);
  fx.env.fs.file("/qa/state/foundry.json", JSON.stringify({ pid: 4444, createdAt: "old", executable: "/usr/bin/node", args: ARGS, port: 30001, listenerPid: 4444, state: "running" }));
  const r = await run(fx, "start");
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(r.processes.replacedStale.pid, 4444);
});

test("lock tomado por una corrida viva → LOCKED en start/stop/backup sin efectos", async () => {
  const fx = buildFixture();
  await ready(fx);
  fx.env.proc.add({ pid: 777, createdAt: "live" });
  fx.env.fs.file("/qa/state/plat01a.lock", JSON.stringify({ pid: 777, createdAt: "live", command: "prepare" }));
  for (const cmd of ["start", "stop", "backup", "prepare"]) {
    const r = await run(fx, cmd);
    assert.equal(byId(r, "LOCK").code, "LOCKED", cmd);
    assert.equal(r.verdict, "BLOCKED");
  }
  assert.equal(fx.env.proc.spawned.length, 0);
  assert.equal(fx.env.proc.terminated.length, 0);
  assert.ok(fx.env.fs.nodes.has("/qa/state/plat01a.lock"));
});

test("lock huérfano (PID inexistente con esa hora) se reemplaza y se libera al terminar", async () => {
  const fx = buildFixture();
  await ready(fx);
  fx.env.proc.add({ pid: 777, createdAt: "reused-later" });
  fx.env.fs.file("/qa/state/plat01a.lock", JSON.stringify({ pid: 777, createdAt: "original", command: "start" }));
  const r = await run(fx, "start");
  assert.equal(byId(r, "LOCK").status, "PASS");
  assert.equal(r.verdict, "READY");
  assert.equal(fx.env.fs.nodes.has("/qa/state/plat01a.lock"), false);
});

test("carrera start/stop/backup serializada por el lock", async () => {
  const fx = buildFixture();
  await ready(fx);
  const [a, b, c] = await Promise.all([run(fx, "start"), run(fx, "backup"), run(fx, "stop")]);
  const locked = [a, b, c].filter(r => byId(r, "LOCK")?.code === "LOCKED");
  const ran = [a, b, c].filter(r => byId(r, "LOCK")?.status === "PASS");
  assert.ok(locked.length >= 1, "al menos una corrida bloqueada por el lock");
  assert.ok(ran.length >= 1);
  assert.ok(fx.env.proc.spawned.length <= 1);
});

test("lock ilegible no se borra → LOCK_UNREADABLE", async () => {
  const fx = buildFixture();
  await ready(fx);
  fx.env.fs.file("/qa/state/plat01a.lock", "{corrupt");
  const r = await run(fx, "start");
  assert.equal(byId(r, "LOCK").code, "LOCK_UNREADABLE");
  assert.equal(String(await fx.env.fs.readFile("/qa/state/plat01a.lock")), "{corrupt");
});
