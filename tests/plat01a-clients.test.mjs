// PLAT-01A — CDP, sesiones (C6), preflight S1 (C2, C4-S1, C7–C10) y --unpause (contrato §3/§6/§7).
import test from "node:test";
import assert from "node:assert/strict";
import { buildFixture, USERS } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";

const run = (fx, command, extra = {}) => runCommand(fx.env, { command, config: fx.config, authorized: fx.authorized, ...extra }).then(r => r.report);
const byId = (report, id) => report.checks.find(c => c.id === id);
const S1 = ["C2", "C4-S1", "C6", "C7", "C8", "C9", "C10"];

async function serverUp(fx) {
  await run(fx, "backup");
  const s = await run(fx, "start");
  assert.equal(s.verdict, "READY", JSON.stringify(s.blockers));
}

test("prepare con el entorno listo termina READY sin intervención (abre perfiles)", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  const r = await run(fx, "prepare");
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  for (const id of S1) assert.equal(byId(r, id).status, "PASS", id);
  assert.equal(r.clients.length, 5);
  assert.equal(byId(r, "C8").evidence.primaryId, USERS["gm-a"]);
  const chrome = fx.env.proc.spawned.filter(s => s.executable === "/usr/bin/chrome");
  assert.equal(chrome.length, 5);
  assert.ok(chrome.every(s => s.args.includes("--remote-debugging-address=127.0.0.1")));
  assert.ok(chrome[0].args.includes("--user-data-dir=/qa/profiles/gm-a"));
});

test("prepare reutiliza navegadores y sesiones existentes sin navegar", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.openAllBrowsers();
  const r = await run(fx, "prepare");
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(fx.env.cdp.navigations.length, 0);
  assert.equal(fx.env.proc.spawned.filter(s => s.executable === "/usr/bin/chrome").length, 0);
});

test("servidor sano sin sesión → AUTH_REQUIRED (nunca START_INCOMPLETE); recuperación tras login → READY", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  for (const n of Object.keys(USERS)) fx.loggedIn[n] = false;
  const r = await run(fx, "prepare");
  assert.equal(byId(r, "START").status, "PASS");
  assert.equal(byId(r, "C6").code, "AUTH_REQUIRED");
  for (const id of ["C2", "C4-S1", "C7", "C8", "C9", "C10"]) assert.equal(byId(r, id).code, "AUTH_REQUIRED", id);
  assert.equal(r.verdict, "BLOCKED");
  assert.ok(!r.blockers.some(b => b.code === "START_INCOMPLETE"));
  assert.equal(r.blockers.filter(b => b.check === "C6").length, 5);

  // Login manual en todos los perfiles: el siguiente prepare navega una pestaña a /game y pasa.
  for (const n of Object.keys(USERS)) fx.loggedIn[n] = true;
  const again = await run(fx, "prepare");
  assert.equal(again.verdict, "READY", JSON.stringify(again.blockers));
  assert.ok(fx.env.cdp.navigations.length >= 5);
});

test("un perfil sin sesión: BLOCKED AUTH_REQUIRED sólo para ese perfil", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.loggedIn.p2 = false;
  fx.openAllBrowsers();
  const r = await run(fx, "prepare");
  const b = r.blockers.filter(x => x.check === "C6");
  assert.deepEqual(b.map(x => [x.code, x.profile]), [["AUTH_REQUIRED", "p2"]]);
  assert.equal(r.verdict, "BLOCKED");
});

test("varias pestañas por perfil: prioriza /game válida (la más reciente), reporta duplicadas, no navega la de login", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.openAllBrowsers();
  const login = fx.openTab("gm-a", "/join");
  const dup = fx.openTab("gm-a", "/game");
  const r = await run(fx, "prepare");
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  const ev = byId(r, "C6").evidence["gm-a"];
  assert.deepEqual(ev.duplicate, [dup.id]);
  assert.ok(!fx.env.cdp.navigations.some(n => n.id === login.id));
  assert.equal(login.url, "http://localhost:30001/join");
});

test("/game no lista espera hasta readyTimeoutMs y luego pasa", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.openAllBrowsers();
  const t = fx.env.cdp.tabs.get(9224)[0];
  let calls = 0;
  const real = t.snap;
  t.snap = () => (++calls < 3 ? { path: "/game", ready: false } : real());
  const r = await run(fx, "prepare");
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(fx.env.cdp.navigations.length, 0);
});

test("CDP ajeno: otro ejecutable, otro perfil o no-loopback → CDP_FOREIGN sin navegar ese perfil", async () => {
  const cases = [
    fx => fx.env.proc.add({ pid: 9001, createdAt: "x", executable: "/usr/bin/other-browser", args: ["--user-data-dir=/qa/profiles/gm-a"] }).listen(9222, 9001),
    fx => fx.env.proc.add({ pid: 9001, createdAt: "x", executable: "/usr/bin/chrome", args: ["--user-data-dir=/home/user/.config/chrome"] }).listen(9222, 9001),
    fx => fx.env.proc.add({ pid: 9001, createdAt: "x", executable: "/usr/bin/chrome", args: ["--user-data-dir=/qa/profiles/gm-a"] }).listen(9222, 9001, "0.0.0.0")
  ];
  for (const mutate of cases) {
    const fx = buildFixture();
    await serverUp(fx);
    for (const n of ["gm-b", "p1", "p2", "p3"]) fx.openBrowser(n);
    mutate(fx);
    fx.env.cdp.tab(9222, { url: "http://localhost:30001/join" });
    const r = await run(fx, "prepare");
    const b = r.blockers.find(x => x.check === "C6");
    assert.equal(b.code, "CDP_FOREIGN");
    assert.equal(b.profile, "gm-a");
    assert.equal(fx.env.cdp.navigations.length, 0);
    assert.equal(fx.env.proc.spawned.filter(s => s.executable === "/usr/bin/chrome").length, 0);
  }
});

test("targets sólo del origin exacto (ignora otros sitios y otro puerto)", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.openAllBrowsers();
  fx.env.cdp.tab(9222, { url: "http://localhost:30002/game", snap: () => { throw new Error("no debe evaluarse"); } });
  fx.env.cdp.tab(9222, { url: "https://example.com/game", snap: () => { throw new Error("no debe evaluarse"); } });
  const r = await run(fx, "prepare");
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
});

test("identidad: usuario distinto o duplicado → C7 FAIL", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.userOverride.p1 = USERS.p2;
  fx.openAllBrowsers();
  const r = await run(fx, "prepare");
  assert.equal(byId(r, "C7").status, "FAIL");
  assert.equal(r.verdict, "FAIL");
});

test("C2: build distinto → FAIL VERSION_MISMATCH", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.game.build = 351;
  fx.openAllBrowsers();
  const r = await run(fx, "prepare");
  assert.equal(byId(r, "C2").code, "VERSION_MISMATCH");
});

test("C4-S1: cliente en otro mundo → FAIL FOREIGN_WORLD y --unpause no se ejecuta", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.game.worldId = "original-campaign";
  fx.game.paused = true;
  fx.openAllBrowsers();
  const r = await run(fx, "prepare", { unpause: true });
  assert.equal(byId(r, "C4-S1").code, "FOREIGN_WORLD");
  assert.equal(fx.env.cdp.unpauseCalls, 0);
  assert.equal(byId(r, "UNPAUSE"), undefined);
});

test("C8: resolver MTROL distinto del GM activo de menor id → PRIMARY_DIVERGENT", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.game.resolverOverride = USERS["gm-b"];
  fx.openAllBrowsers();
  const r = await run(fx, "prepare");
  assert.equal(byId(r, "C8").code, "PRIMARY_DIVERGENT");
});

test("C10: escena distinta → BLOCKED SCENE_MISMATCH; combate/visibilidad sólo se reportan", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.game.sceneId = "OTHER";
  fx.openAllBrowsers();
  const r = await run(fx, "prepare");
  assert.equal(byId(r, "C10").code, "SCENE_MISMATCH");
  assert.equal(r.clients[0].visibilityState, "visible");
});

test("C9 pausado → BLOCKED PAUSED; prepare --unpause: una llamada desde el Primary y confirmación", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.game.paused = true;
  fx.openAllBrowsers();
  const blockedRun = await run(fx, "prepare");
  assert.equal(byId(blockedRun, "C9").code, "PAUSED");
  assert.equal(fx.env.cdp.unpauseCalls, 0);
  const r = await run(fx, "prepare", { unpause: true });
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(fx.env.cdp.unpauseCalls, 1);
  const call = fx.env.cdp.evaluations.find(e => e.expr.includes("togglePause"));
  assert.equal(call.id, fx.env.cdp.tabs.get(9222)[0].id, "desde el Primary (gm-a)");
  assert.match(call.expr, /togglePause\(false, \{ broadcast: true \}\)/);
});

test("--unpause ambiguo (error de transporte) → UNPAUSE_UNCONFIRMED sin reintento", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.game.paused = true;
  fx.openAllBrowsers();
  fx.env.cdp.tabs.get(9222)[0].throwOnUnpause = true;
  const r = await run(fx, "prepare", { unpause: true });
  assert.equal(byId(r, "UNPAUSE").code, "UNPAUSE_UNCONFIRMED");
  assert.equal(fx.env.cdp.unpauseCalls, 1);
});

test("--unpause sin confirmación en confirmTimeoutMs → UNPAUSE_UNCONFIRMED sin reintento", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.game.paused = true;
  fx.openAllBrowsers();
  fx.env.cdp.tabs.get(9222)[0].onUnpause = async () => {};
  const r = await run(fx, "prepare", { unpause: true });
  assert.equal(byId(r, "UNPAUSE").code, "UNPAUSE_UNCONFIRMED");
  assert.equal(fx.env.cdp.unpauseCalls, 1);
  assert.equal(r.verdict, "BLOCKED");
});

test("--unpause no actúa si otra precondición (C10) no pasa", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  fx.game.paused = true;
  fx.game.sceneId = "OTHER";
  fx.openAllBrowsers();
  const r = await run(fx, "prepare", { unpause: true });
  assert.equal(byId(r, "UNPAUSE").code, "NO_EVIDENCE");
  assert.equal(fx.env.cdp.unpauseCalls, 0);
});

test("status: sólo lectura (no navega, no abre perfiles, no arranca); CDP caído → CDP_DOWN", async () => {
  const fx = buildFixture();
  await serverUp(fx);
  for (const n of Object.keys(USERS)) fx.loggedIn[n] = false;
  fx.openBrowser("gm-a");
  const spawned = fx.env.proc.spawned.length;
  const r = await run(fx, "status");
  assert.equal(fx.env.cdp.navigations.length, 0);
  assert.equal(fx.env.cdp.created.length, 0);
  assert.equal(fx.env.proc.spawned.length, spawned);
  const codes = r.blockers.filter(b => b.check === "C6").map(b => [b.profile, b.code]);
  assert.deepEqual(codes[0], ["gm-a", "AUTH_REQUIRED"]);
  assert.ok(codes.slice(1).every(([, c]) => c === "CDP_DOWN"));
});

test("status con servidor apagado: S0/S1 SKIP y BLOCKED SERVER_DOWN (nunca READY)", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  const r = await run(fx, "status");
  assert.equal(byId(r, "C1").code, "SERVER_DOWN");
  for (const id of ["C3-H", "C4-S0", ...S1]) assert.equal(byId(r, id).status, "SKIP", id);
  assert.equal(r.verdict, "BLOCKED");
});
