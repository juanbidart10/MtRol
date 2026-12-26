// PLAT-01A — QA R3 Gate 2 (Windows): Get-NetTCPConnection sin filas = puerto libre, no excepción.
import test from "node:test";
import assert from "node:assert/strict";
import { windowsProc, windowsListenerScript } from "../tools/qa/lib/real-env.mjs";

test("listener Windows: la consulta trata CmdletizationQuery_NotFound como lista vacía y relanza otros errores", () => {
  const script = windowsListenerScript(30001);
  assert.match(script, /-ErrorAction Stop/);
  assert.match(script, /CmdletizationQuery_NotFound/);
  assert.match(script, /throw/);
  assert.doesNotMatch(script, /SilentlyContinue/);
});

test("listener Windows: puerto libre (salida '[]', exit 0) → []", async () => {
  const proc = windowsProc(async () => "[]\r\n");
  assert.deepEqual(await proc.listeners(30001), []);
});

test("listener Windows: una o varias filas se normalizan", async () => {
  assert.deepEqual(await windowsProc(async () => '[{"pid":10,"address":"::"}]').listeners(30001), [{ pid: 10, address: "::" }]);
  assert.deepEqual(await windowsProc(async () => '{"pid":10,"address":"127.0.0.1"}').listeners(9222), [{ pid: 10, address: "127.0.0.1" }]);
});

test("listener Windows: un error real de consulta se propaga (no se convierte en puerto libre)", async () => {
  const proc = windowsProc(async () => { throw Object.assign(new Error("Command failed"), { code: 1, stderr: "Access denied" }); });
  await assert.rejects(proc.listeners(30001), /Command failed/);
});

// ---------- QA R4 Gate 2: directorio de validación de Codex no servido por Foundry ----------
import { isServable } from "../tools/qa/lib/sha.mjs";
import { buildFixture, COMMIT_FILES, SHA } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";

test("C3-H: .codex-spell-v9-validation/ es no servible (excepción acotada); el resto sigue servible", () => {
  assert.equal(isServable(".codex-spell-v9-validation/mtrol-card-spell-complete-v9/README.md"), false);
  assert.equal(isServable("assets/.codex-spell-v9-validation/x.png"), true, "sólo el directorio raíz");
  assert.equal(isServable(".codex-other/README.md"), true, "no se infiere de cualquier punto");
  assert.equal(isServable("scripts/core/init.js"), true);
});

test("C3-H: con el directorio de validación en el commit, start READY sin pedirlo; un 404 servible sigue fallando", async () => {
  const extra = { ".codex-spell-v9-validation/mtrol-card-spell-complete-v9/README.md": "# v9\n" };
  const setup = () => {
    const fx = buildFixture();
    fx.env.git.commit(SHA, { ...COMMIT_FILES, ...extra });
    for (const [p, c] of Object.entries(extra)) fx.env.fs.file(`${fx.deploy}/${p}`, c);
    return fx;
  };
  const run = (fx, command) => runCommand(fx.env, { command, config: fx.config, authorized: fx.authorized }).then(r => r.report);
  const fx = setup();
  await run(fx, "backup");
  const r = await run(fx, "start");
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  const c3h = r.checks.find(c => c.id === "C3-H");
  assert.equal(c3h.evidence.notServed, 5);
  assert.ok(!fx.env.http.requests.some(q => q.url.includes(".codex-spell-v9-validation")));

  const fx2 = setup();
  await run(fx2, "backup");
  fx2.server.servedOverride = { "system.json": { status: 404 } };
  const r2 = await run(fx2, "start");
  assert.equal(r2.checks.find(c => c.id === "C3-H").code, "HTTP_CONTENT_MISMATCH");
});
