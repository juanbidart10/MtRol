// PLAT-01A — CLI, agregación, status sin escrituras, adaptadores puros y guardrails (contrato §5/§6/§8, I1/I5/I6).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import nodePath from "node:path";
import { buildFixture } from "../tools/qa/lib/test-doubles.mjs";
import { main, parseArgs } from "../tools/qa/plat01a.mjs";
import { aggregate, exitCodeFor, pass, blocked, fail, skip } from "../tools/qa/lib/report.mjs";
import { parseWindowsCommandLine, quoteWindowsArg } from "../tools/qa/lib/real-env.mjs";

const ROOT = nodePath.resolve(import.meta.dirname, "..");

async function cli(fx, argv) {
  fx.env.fs.file("/home/qa/plat01a.config.json", JSON.stringify(fx.config));
  fx.env.fs.file("/repo/tools/qa/plat01a.authorized.json", JSON.stringify(fx.authorized));
  fx.env.fs.writes.length = 0;
  let out = "", err = "";
  const code = await main(argv, { env: fx.env, envVars: { PLAT01A_CONFIG: "/home/qa/plat01a.config.json" }, authorizedFile: "/repo/tools/qa/plat01a.authorized.json", stdout: s => { out += s; }, stderr: s => { err += s; } });
  return { code, out, err, report: out ? JSON.parse(out) : null };
}

test("agregación FAIL > BLOCKED > READY y códigos de salida", () => {
  assert.equal(aggregate([pass("C0"), skip("C1", "x")]), "READY");
  assert.equal(aggregate([pass("C0"), blocked("C9", "PAUSED", "a")]), "BLOCKED");
  assert.equal(aggregate([blocked("C9", "PAUSED", "a"), fail("C2", "VERSION_MISMATCH", "b")]), "FAIL");
  assert.deepEqual(["READY", "BLOCKED", "FAIL"].map(exitCodeFor), [0, 2, 1]);
});

test("uso: status --unpause, comando desconocido, opción desconocida → 64", async () => {
  assert.match(parseArgs(["status", "--unpause"]).error, /--unpause/);
  assert.match(parseArgs(["deploy"]).error, /comando/);
  assert.match(parseArgs(["status", "--force"]).error, /desconocida/);
  const fx = buildFixture();
  const r = await cli(fx, ["status", "--unpause"]);
  assert.equal(r.code, 64);
  assert.equal(fx.env.fs.writes.length, 0);
});

test("status no escribe nada (sin --json): snapshot del fs idéntico", async () => {
  const fx = buildFixture();
  fx.env.fs.file("/home/qa/plat01a.config.json", JSON.stringify(fx.config));
  fx.env.fs.file("/repo/tools/qa/plat01a.authorized.json", JSON.stringify(fx.authorized));
  const before = fx.env.fs.snapshot();
  let out = "";
  const code = await main(["status"], { env: fx.env, envVars: { PLAT01A_CONFIG: "/home/qa/plat01a.config.json" }, authorizedFile: "/repo/tools/qa/plat01a.authorized.json", stdout: s => { out += s; }, stderr: () => {} });
  assert.equal(fx.env.fs.snapshot(), before);
  assert.equal(code, 2);
  const report = JSON.parse(out);
  assert.equal(report.schema, "plat01a/2");
  for (const k of ["command", "startedAt", "finishedAt", "config", "verdict", "checks", "blockers", "clients", "processes", "backups"]) assert.ok(k in report, k);
  assert.ok(report.checks.every(c => ["id", "status", "evidence", "gates"].every(k => k in c)));
});

test("--json sólo dentro de reportRoot (wx); fuera, en repo o stateDir → 64 sin efectos", async () => {
  for (const target of ["/tmp/r.json", "/repo/r.json", "/qa/state/r.json", "/qa/backups/r.json", "/qa/reports"]) {
    const fx = buildFixture();
    const r = await cli(fx, ["status", "--json", target]);
    assert.equal(r.code, 64, target);
    assert.equal(fx.env.fs.writes.length, 0, target);
  }
  const fx = buildFixture();
  const r = await cli(fx, ["status", "--json", "/qa/reports/run1.json"]);
  assert.equal(r.code, 2);
  assert.deepEqual(fx.env.fs.writes.map(w => w.path), ["/qa/reports", "/qa/reports/run1.json"]);
  const again = await cli(fx, ["status", "--json", "/qa/reports/run1.json"]);
  assert.match(again.err, /no se sobrescribe/);
});

test("config dentro del repo → 64; sin config → 64", async () => {
  const fx = buildFixture();
  fx.env.fs.file("/repo/local.config.json", JSON.stringify(fx.config));
  let err = "";
  const code = await main(["status", "--config", "/repo/local.config.json"], { env: fx.env, envVars: {}, authorizedFile: "/x", stdout: () => {}, stderr: s => { err += s; } });
  assert.equal(code, 64);
  assert.match(err, /fuera del repo/);
  const code2 = await main(["status"], { env: fx.env, envVars: {}, stdout: () => {}, stderr: () => {} });
  assert.equal(code2, 64);
});

test("CLI prepare --unpause end-to-end en el entorno simulado → exit 0", async () => {
  const fx = buildFixture();
  assert.equal((await cli(fx, ["backup"])).code, 0);
  fx.game.paused = true;
  const r = await cli(fx, ["prepare", "--unpause"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.report.verdict, "READY");
  assert.equal(fx.env.cdp.unpauseCalls, 1);
});

test("parseWindowsCommandLine respeta comillas y barras (CommandLineToArgvW)", () => {
  assert.deepEqual(
    parseWindowsCommandLine('"C:\\Program Files\\nodejs\\node.exe" "C:\\Program Files\\Foundry Virtual Tabletop\\resources\\app\\main.js" --dataPath=C:\\FoundryRuntime\\MtRolR3 --port=30001 --world=mtrol-qa'),
    ["C:\\Program Files\\nodejs\\node.exe", "C:\\Program Files\\Foundry Virtual Tabletop\\resources\\app\\main.js", "--dataPath=C:\\FoundryRuntime\\MtRolR3", "--port=30001", "--world=mtrol-qa"]
  );
  assert.deepEqual(parseWindowsCommandLine('chrome.exe "--user-data-dir=C:\\A B\\P1" a\\\\"b c"'), ["chrome.exe", "--user-data-dir=C:\\A B\\P1", "a\\b c"]);
});

test("quoteWindowsArg es el inverso de parseWindowsCommandLine (registro de argumentos estable en Windows)", () => {
  for (const a of ["simple", "C:\\Program Files\\x", "a\"b", "trail\\", "tr ail\\", "--user-data-dir=C:\\A B\\P1", ""]) {
    assert.equal(parseWindowsCommandLine(`exe ${quoteWindowsArg(a)}`)[1] ?? "", a);
  }
});

// ---------- guardrails (I1, I6) ----------
async function listFiles(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = nodePath.join(dir, e.name);
    if (e.isDirectory()) out.push(...await listFiles(p));
    else out.push(p);
  }
  return out;
}

test("guardrail I6: tools/qa no importa scripts/ ni paquetes externos", async () => {
  const files = (await listFiles(nodePath.join(ROOT, "tools/qa"))).filter(f => f.endsWith(".mjs"));
  assert.ok(files.length >= 9);
  for (const f of files) {
    const src = await readFile(f, "utf8");
    for (const m of src.matchAll(/(?:import\s[^"']*|import\()\s*["']([^"']+)["']/g)) {
      const spec = m[1];
      assert.ok(spec.startsWith("node:") || spec.startsWith("./") || spec.startsWith("../"), `${f}: import externo ${spec}`);
      if (!spec.startsWith("node:")) {
        const resolved = nodePath.resolve(nodePath.dirname(f), spec);
        assert.ok(resolved.startsWith(nodePath.join(ROOT, "tools/qa")), `${f}: import fuera de tools/qa (${spec})`);
      }
    }
  }
  const pkg = JSON.parse(await readFile(nodePath.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
});

test("guardrail I1: el repo no contiene config real, credenciales ni rutas personales en tools/qa", async () => {
  const files = await listFiles(nodePath.join(ROOT, "tools/qa"));
  const jsons = files.filter(f => f.endsWith(".json")).map(f => nodePath.basename(f)).sort();
  assert.deepEqual(jsons, ["plat01a.authorized.json", "plat01a.config.example.json"]);
  for (const f of files) {
    const src = await readFile(f, "utf8");
    assert.doesNotMatch(src, /C:\\\\Users\\\\|\/home\/(?!qa\/|user\/|someone\/)|\/Users\//i, `${f}: ruta personal`);
    assert.doesNotMatch(src, /"(password|passwd|token|secret|cookie)"\s*:/i, `${f}: credencial`);
  }
  const example = JSON.parse(await readFile(nodePath.join(ROOT, "tools/qa/plat01a.config.example.json"), "utf8"));
  assert.match(example.expected.sha, /^</, "el ejemplo no fija un SHA real");
  assert.match(example.worldId, /^</);
  const authorized = JSON.parse(await readFile(nodePath.join(ROOT, "tools/qa/plat01a.authorized.json"), "utf8"));
  assert.deepEqual(Object.keys(authorized).sort(), ["authorizedDataPath", "authorizedWorlds", "profilesRoot", "schema"]);
});

test("guardrail: el CLI no importa los dobles de prueba", async () => {
  for (const f of ["tools/qa/plat01a.mjs", "tools/qa/lib/harness.mjs", "tools/qa/lib/real-env.mjs"]) {
    assert.doesNotMatch(await readFile(nodePath.join(ROOT, f), "utf8"), /test-doubles/);
  }
});
