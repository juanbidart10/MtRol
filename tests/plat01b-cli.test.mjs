// PLAT-01B — CLI (uso, --json confinado, exit) y sesión CDP persistente del adaptador real.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMovementFixture } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";
import { main, parseArgs } from "../tools/qa/plat01b.mjs";
import { openCdpSession } from "../tools/qa/lib/real-env.mjs";

async function cli(fx, argv) {
  fx.env.fs.file("/home/qa/plat01a.config.json", JSON.stringify(fx.config));
  fx.env.fs.file("/repo/tools/qa/plat01a.authorized.json", JSON.stringify(fx.authorized));
  let out = "", err = "";
  const code = await main(argv, { env: fx.env, envVars: { PLAT01A_CONFIG: "/home/qa/plat01a.config.json" }, authorizedFile: "/repo/tools/qa/plat01a.authorized.json", stdout: s => { out += s; }, stderr: s => { err += s; } });
  return { code, out, err, report: out ? JSON.parse(out) : null };
}
async function ready() {
  const fx = buildMovementFixture();
  await runCommand(fx.env, { command: "backup", config: fx.config, authorized: fx.authorized });
  fx.env.clock.t += 1000;
  return fx;
}

test("uso: escenario desconocido, --unpause u opción desconocida → 64 sin efectos", async () => {
  assert.match(parseArgs([]).error, /escenario/);
  assert.match(parseArgs(["movement-r13"]).error, /escenario/);
  assert.match(parseArgs(["movement-r12", "--unpause"]).error, /desconocida/);
  const fx = await ready();
  const r = await cli(fx, ["movement-r12", "--unpause"]);
  assert.equal(r.code, 64);
  assert.equal(fx.mv.moves.length, 0);
});

test("CLI READY → exit 0, informe plat01b/1 y --json en reportRoot (wx)", async () => {
  const fx = await ready();
  const r = await cli(fx, ["movement-r12", "--json", "/qa/reports/m1.json"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.report.schema, "plat01b/1");
  for (const k of ["scenario", "metrics", "checks", "blockers", "clients"]) assert.ok(k in r.report, k);
  assert.equal(JSON.parse(String(await fx.env.fs.readFile("/qa/reports/m1.json"))).verdict, "READY");
  assert.match(r.err, /plat01b movement-r12: READY/);
});

test("--json fuera de reportRoot → 64 sin escenario", async () => {
  for (const target of ["/tmp/r.json", "/repo/r.json", "/qa/state/r.json"]) {
    const fx = await ready();
    const r = await cli(fx, ["movement-r12", "--json", target]);
    assert.equal(r.code, 64, target);
    assert.equal(fx.mv.moves.length, 0);
  }
});

test("BLOCKED → 2, FAIL → 1", async () => {
  let fx = await ready();
  fx.mv.turnState.movementSpent = 2;
  assert.equal((await cli(fx, ["movement-r12"])).code, 2);
  fx = await ready();
  fx.mv.behavior[2] = { accept: true };
  assert.equal((await cli(fx, ["movement-r12"])).code, 1);
});

class FakeWs {
  constructor(url) { this.url = url; this.handlers = {}; this.sent = []; FakeWs.last = this; queueMicrotask(() => this.fire("open", {})); }
  addEventListener(ev, fn) { (this.handlers[ev] ??= []).push(fn); }
  fire(ev, data) { for (const fn of this.handlers[ev] ?? []) fn(data); }
  send(text) { const m = JSON.parse(text); this.sent.push(m); queueMicrotask(() => this.fire("message", { data: JSON.stringify(m.method === "Runtime.evaluate" ? { id: m.id, result: { result: { value: 42 } } } : { id: m.id, result: {} }) })); }
  close() { this.closed = true; }
}

test("openCdpSession: respuestas por id, eventos a oyentes, evaluate y cierre", async () => {
  const s = await openCdpSession("ws://127.0.0.1:9224/devtools/page/X", { WebSocketImpl: FakeWs, timeoutMs: 1000 });
  const events = [];
  s.on("Runtime.consoleAPICalled", p => events.push(p));
  await s.send("Runtime.enable");
  assert.equal(await s.evaluate("1"), 42);
  FakeWs.last.fire("message", { data: JSON.stringify({ method: "Runtime.consoleAPICalled", params: { args: [{ value: "[MTROL][MOVEMENT-TRACE]" }] } }) });
  assert.equal(events.length, 1);
  s.close();
  assert.equal(FakeWs.last.closed, true);
  await assert.rejects(s.send("Runtime.enable"), /cerrado/);
});

test("guardrail: plat01b y el escenario no importan dobles ni código de juego, sin --unpause", async () => {
  const { readFile } = await import("node:fs/promises");
  const nodePath = (await import("node:path")).default;
  const ROOT = nodePath.resolve(import.meta.dirname, "..");
  for (const f of ["tools/qa/plat01b.mjs", "tools/qa/lib/scenario-movement-r12.mjs"]) {
    const src = await readFile(nodePath.join(ROOT, f), "utf8");
    assert.doesNotMatch(src, /test-doubles/, f);
    assert.doesNotMatch(src, /from\s+["'][./]*scripts\//, `${f}: no importa scripts/`);
    assert.doesNotMatch(src, /togglePause|UNPAUSE_EXPR/, `${f}: sin despausa`);
    assert.doesNotMatch(src, /setFlag|\.delete\(|createEmbeddedDocuments|game\.settings\.set/, `${f}: sin escrituras directas`);
  }
});
