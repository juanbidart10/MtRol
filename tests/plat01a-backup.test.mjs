// PLAT-01A — respaldos atómicos verificados y C5 (contrato §2, I3).
import test from "node:test";
import assert from "node:assert/strict";
import { buildFixture } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";

const run = (fx, command, extra = {}) => runCommand(fx.env, { command, config: fx.config, authorized: fx.authorized, ...extra }).then(r => r.report);
const byId = (report, id) => report.checks.find(c => c.id === id);

test("primer backup sin respaldo previo: permitido (no exige C5) y deja C5 PASS", async () => {
  const fx = buildFixture();
  const before = await run(fx, "status");
  assert.equal(byId(before, "C5").code, "NO_VALID_BACKUP");
  const r = await run(fx, "backup");
  assert.equal(byId(r, "BACKUP").status, "PASS", JSON.stringify(byId(r, "BACKUP")));
  assert.equal(r.verdict, "READY");
  const name = byId(r, "BACKUP").evidence.backup;
  assert.match(name, /^mtrol-qa-2026-12-14T10-00-00-000Z$/);
  const manifest = JSON.parse(String(await fx.env.fs.readFile(`/qa/backups/${name}/manifest.json`)));
  assert.deepEqual(manifest.files.map(f => f.path), ["data/actors/000003.ldb", "data/scenes/CURRENT", "world.json"]);
  assert.equal(manifest.expectedSha, fx.config.expected.sha);
  const after = await run(fx, "status");
  assert.equal(byId(after, "C5").status, "PASS");
  assert.equal(after.backups.latest, name);
  assert.equal(after.backups.verified, true);
});

test("backup no toca el mundo original", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  assert.ok(fx.env.fs.writes.every(w => !w.path.startsWith(fx.worldDir) && !(w.to ?? "").startsWith(fx.worldDir)));
});

test("respaldo parcial no cuenta, no se borra y se reporta", async () => {
  const fx = buildFixture();
  fx.env.fs.file("/qa/backups/.partial-mtrol-qa-2026-12-13T09-00-00-000Z/world/world.json", "{}");
  const r = await run(fx, "status");
  assert.equal(byId(r, "C5").code, "NO_VALID_BACKUP");
  assert.deepEqual(r.backups.partials, [".partial-mtrol-qa-2026-12-13T09-00-00-000Z"]);
  await run(fx, "backup");
  assert.ok(fx.env.fs.nodes.has("/qa/backups/.partial-mtrol-qa-2026-12-13T09-00-00-000Z/world/world.json"));
});

test("backup con destino existente → BACKUP_EXISTS sin sobrescribir", async () => {
  const fx = buildFixture();
  fx.env.fs.file("/qa/backups/mtrol-qa-2026-12-14T10-00-00-000Z/manifest.json", "ORIGINAL");
  const r = await run(fx, "backup");
  assert.equal(byId(r, "BACKUP").code, "BACKUP_EXISTS");
  assert.equal(String(await fx.env.fs.readFile("/qa/backups/mtrol-qa-2026-12-14T10-00-00-000Z/manifest.json")), "ORIGINAL");
});

test("respaldo con archivo extra, faltante, modificado o enlace → inválido (reportado, no tocado)", async () => {
  const cases = {
    extra: fs => fs.file("/qa/backups/B/world/extra.txt", "x"),
    missing: fs => fs.nodes.delete("/qa/backups/B/world/world.json"),
    modified: fs => fs.file("/qa/backups/B/world/world.json", "tampered"),
    link: fs => fs.link("/qa/backups/B/world/data/evil", "/etc"),
    extraTop: fs => fs.file("/qa/backups/B/notes.txt", "x")
  };
  for (const [label, mutate] of Object.entries(cases)) {
    const fx = buildFixture();
    const b = await run(fx, "backup");
    const name = byId(b, "BACKUP").evidence.backup;
    const fs = fx.env.fs;
    const real = `/qa/backups/${name}`;
    mutate({ file: (p, c) => fs.file(p.replace("/qa/backups/B", real), c), link: (p, t) => fs.link(p.replace("/qa/backups/B", real), t), nodes: { delete: p => fs.nodes.delete(p.replace("/qa/backups/B", real)) } });
    const snapshot = fs.snapshot();
    const r = await run(fx, "status");
    assert.equal(byId(r, "C5").code, "NO_VALID_BACKUP", label);
    assert.equal(r.backups.invalid[0].name, name, label);
    assert.equal(fs.snapshot(), snapshot, `${label}: status no modifica respaldos`);
  }
});

test("respaldo de OTRO worldId no cuenta para C5", async () => {
  const fx = buildFixture();
  const b = await run(fx, "backup");
  const name = byId(b, "BACKUP").evidence.backup;
  await fx.env.fs.rename(`/qa/backups/${name}`, "/qa/backups/other-world-2026-12-14T10-00-00-000Z");
  const r = await run(fx, "status");
  assert.equal(byId(r, "C5").code, "NO_VALID_BACKUP");
});

test("backup rechazado con proceso registrado vivo o listener en el puerto → SERVER_RUNNING", async () => {
  const fx = buildFixture();
  await run(fx, "backup");
  const s = await run(fx, "start");
  assert.equal(s.verdict, "READY", JSON.stringify(s.blockers));
  fx.env.clock.t += 1000;
  const r = await run(fx, "backup");
  assert.equal(byId(r, "BACKUP").code, "SERVER_RUNNING");

  const fx2 = buildFixture();
  fx2.env.proc.add({ pid: 99, createdAt: "x", executable: "/opt/other" }).listen(30001, 99);
  const r2 = await run(fx2, "backup");
  assert.equal(byId(r2, "BACKUP").code, "SERVER_RUNNING");
  assert.equal(fx2.env.proc.terminated.length, 0);
});

test("mundo con enlace interno → backup FAIL LINK_IN_WORLD; el parcial queda y no cuenta", async () => {
  const fx = buildFixture();
  fx.env.fs.link(`${fx.worldDir}/data/link`, "/etc");
  const r = await run(fx, "backup");
  assert.equal(byId(r, "BACKUP").code, "LINK_IN_WORLD");
  const st = await run(fx, "status");
  assert.equal(byId(st, "C5").code, "NO_VALID_BACKUP");
  assert.equal(st.backups.partials.length, 1);
});
