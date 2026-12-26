// PLAT-01A — C3-D (disco) y C3-H (HTTP) (contrato §4).
import test from "node:test";
import assert from "node:assert/strict";
import { buildFixture, COMMIT_FILES } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";
import { gitBlobId, isServable } from "../tools/qa/lib/sha.mjs";
import { createHash } from "node:crypto";

const run = (fx, command, extra = {}) => runCommand(fx.env, { command, config: fx.config, authorized: fx.authorized, ...extra }).then(r => r.report);
const byId = (report, id) => report.checks.find(c => c.id === id);
async function running(fx) {
  await run(fx, "backup");
  const s = await run(fx, "start");
  assert.equal(s.verdict, "READY", JSON.stringify(s.blockers));
}

test("gitBlobId equivale a git hash-object (vector conocido)", () => {
  // `printf 'hello\\n' | git hash-object --stdin`
  assert.equal(gitBlobId(Buffer.from("hello\n")), "ce013625030ba8dba906f756967f9e9ca394464a");
});

test("servibles: excluye .git*, tests/, docs/, tools/", () => {
  assert.deepEqual(Object.keys(COMMIT_FILES).filter(isServable), ["system.json", "scripts/core/init.js", "assets/ui/frame.webp", "bundle.zip"]);
});

test("C3-D PASS excluye los .zip de la raíz del inventario", async () => {
  const fx = buildFixture();
  fx.env.fs.nodes.delete(`${fx.deploy}/bundle.zip`);
  const r = await run(fx, "status");
  assert.equal(byId(r, "C3-D").status, "PASS", JSON.stringify(byId(r, "C3-D")));
  assert.equal(byId(r, "C3-D").evidence.files, Object.keys(COMMIT_FILES).length - 1);
});

test("C3-D: HEAD distinto, árbol sucio, archivo distinto/faltante → FAIL con lista y start no arranca", async () => {
  const cases = [
    [fx => fx.env.git.heads.set(fx.deploy, "b".repeat(40)), "DEPLOY_HEAD_MISMATCH"],
    [fx => fx.env.git.status.set(fx.deploy, "?? stray.js\n"), "DEPLOY_DIRTY"],
    [fx => fx.env.fs.file(`${fx.deploy}/scripts/core/init.js`, "export const x = 2;\n"), "DEPLOY_CONTENT_MISMATCH"],
    [fx => fx.env.fs.nodes.delete(`${fx.deploy}/system.json`), "DEPLOY_CONTENT_MISMATCH"],
    [fx => fx.env.fs.file(`${fx.deploy}/scripts/core/init.js`, "export const x = 1;\r\n"), "EOL_DIVERGENCE"],
    [fx => { fx.env.fs.nodes.delete(fx.deploy); for (const k of [...fx.env.fs.nodes.keys()]) if (k.startsWith(fx.deploy)) fx.env.fs.nodes.delete(k); }, "DEPLOY_MISSING"],
    [fx => { fx.config = { ...fx.config, expected: { ...fx.config.expected, sha: "c".repeat(40) } }; }, "SHA_UNKNOWN"]
  ];
  for (const [mutate, code] of cases) {
    const fx = buildFixture();
    await run(fx, "backup");
    mutate(fx);
    const r = await run(fx, "start");
    assert.equal(byId(r, "C3-D").code, code);
    assert.equal(r.verdict, "FAIL");
    assert.equal(fx.env.proc.spawned.length, 0, `${code}: no arranca`);
  }
});

test("C3-D: diferencias listadas por ruta", async () => {
  const fx = buildFixture();
  fx.env.fs.file(`${fx.deploy}/scripts/core/init.js`, "x");
  fx.env.fs.nodes.delete(`${fx.deploy}/system.json`);
  const r = await run(fx, "status");
  const ev = byId(r, "C3-D").evidence;
  assert.deepEqual(ev.differ.items, ["scripts/core/init.js"]);
  assert.deepEqual(ev.missing.items, ["system.json"]);
});

test("C3-H PASS con bytes exactos; not-served listado; cabeceras no-cache y redirect error", async () => {
  const fx = buildFixture();
  await running(fx);
  const r = await run(fx, "status");
  const c = byId(r, "C3-H");
  assert.equal(c.status, "PASS", JSON.stringify(c));
  assert.equal(c.evidence.served, 3); // bundle.zip de la raíz excluido del inventario
  assert.equal(c.evidence.notServed, 4);
  const req = fx.env.http.requests.find(q => q.url.endsWith("/systems/mtrol/system.json"));
  assert.equal(req.opts.redirect, "error");
  assert.equal(req.opts.headers["Cache-Control"], "no-cache");
  assert.equal(req.opts.headers.Pragma, "no-cache");
  assert.ok(!fx.env.http.requests.some(q => /\/systems\/mtrol\/(tests|docs|tools)\//.test(q.url)));
});

test("C3-H: contenido divergente, 404, redirección → HTTP_CONTENT_MISMATCH; CRLF → EOL_DIVERGENCE", async () => {
  const cases = [
    [{ "system.json": { status: 200, body: "{\"id\":\"old\"}\n" } }, "HTTP_CONTENT_MISMATCH", "differ"],
    [{ "system.json": { status: 404 } }, "HTTP_CONTENT_MISMATCH", "notFound"],
    [{ "system.json": { status: 302, location: "/elsewhere" } }, "HTTP_CONTENT_MISMATCH", "redirected"],
    [{ "scripts/core/init.js": { status: 200, body: "export const x = 1;\r\n" } }, "EOL_DIVERGENCE", "eol"]
  ];
  for (const [override, code, list] of cases) {
    const fx = buildFixture();
    await running(fx);
    fx.server.servedOverride = override;
    const r = await run(fx, "status");
    const c = byId(r, "C3-H");
    assert.equal(c.code, code);
    assert.equal(c.evidence[list].count, 1, list);
  }
});

test("C3-H compara con SHA-256 de los bytes del blob del commit", async () => {
  const fx = buildFixture();
  const blob = fx.env.git.trees.get(fx.config.expected.sha).find(e => e.path === "system.json").object;
  assert.equal(createHash("sha256").update(fx.env.git.blobs.get(blob)).digest("hex"), createHash("sha256").update(COMMIT_FILES["system.json"]).digest("hex"));
});

test("C3-H en la confirmación de start: bytes divergentes → FAIL con código de C3-H (no READY)", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  fx.server.servedOverride = { "system.json": { status: 200, body: "stale" } };
  const r = await run(fx, "start");
  assert.equal(byId(r, "START").code, "HTTP_CONTENT_MISMATCH");
  assert.equal(byId(r, "C3-H").code, "HTTP_CONTENT_MISMATCH");
  assert.equal(r.verdict, "FAIL");
});
