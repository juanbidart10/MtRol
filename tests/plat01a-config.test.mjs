// PLAT-01A — C0 confinamiento/entorno autorizado y C4-D mundo vinculado (contrato §1).
import test from "node:test";
import assert from "node:assert/strict";
import { buildFixture } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";

const run = (fx, command, extra = {}) => runCommand(fx.env, { command, config: fx.config, authorized: fx.authorized, ...extra }).then(r => r.report);
const byId = (report, id) => report.checks.find(c => c.id === id);
const noEffects = fx => {
  assert.equal(fx.env.proc.spawned.length, 0, "sin procesos");
  assert.equal(fx.env.proc.terminated.length, 0, "sin stop");
  assert.equal(fx.env.cdp.navigations.length, 0, "sin navegación");
  assert.equal(fx.env.fs.writes.length, 0, "sin escrituras");
};

test("C0: config base del fixture pasa y C4-D vincula el mundo", async () => {
  const fx = buildFixture();
  const r = await run(fx, "status");
  assert.equal(byId(r, "C0").status, "PASS");
  assert.equal(byId(r, "C4-D").status, "PASS");
  assert.equal(byId(r, "C4-D").evidence.worldDir, fx.worldDir);
});

test("C0: authorized.json sin DataPath → UNAUTHORIZED_ENVIRONMENT y ninguna acción", async () => {
  const fx = buildFixture();
  fx.authorized = { ...fx.authorized, authorizedDataPath: null };
  for (const cmd of ["start", "prepare", "backup", "stop"]) {
    const r = await run(fx, cmd);
    assert.equal(r.verdict, "FAIL");
    assert.equal(byId(r, "C0").code, "UNAUTHORIZED_ENVIRONMENT");
  }
  noEffects(fx);
});

test("C0: DataPath distinto del autorizado (aunque exista) → UNAUTHORIZED_ENVIRONMENT", async () => {
  const fx = buildFixture();
  fx.env.fs.dir("/qa/other-data");
  fx.config = { ...fx.config, dataPath: "/qa/other-data" };
  const r = await run(fx, "start");
  assert.equal(byId(r, "C0").code, "UNAUTHORIZED_ENVIRONMENT");
  noEffects(fx);
});

test("C0: DataPath vía enlace que resuelve al autorizado es aceptado (comparación canónica)", async () => {
  const fx = buildFixture();
  fx.env.fs.link("/alias/data", "/qa/data");
  fx.config = { ...fx.config, dataPath: "/alias/data" };
  const r = await run(fx, "status");
  assert.equal(byId(r, "C0").status, "PASS");
});

test("C0: la config local no puede ampliar la allowlist de mundos", async () => {
  const fx = buildFixture();
  fx.config = { ...fx.config, syntheticWorldIds: ["mtrol-qa", "other-world"] };
  const r = await run(fx, "start");
  assert.equal(byId(r, "C0").code, "UNAUTHORIZED_ENVIRONMENT");
  noEffects(fx);
});

test("C0: worldId fuera de syntheticWorldIds → CONFIG_INVALID", async () => {
  const fx = buildFixture();
  fx.config = { ...fx.config, worldId: "other-world" };
  const r = await run(fx, "start");
  assert.equal(byId(r, "C0").code, "CONFIG_INVALID");
  noEffects(fx);
});

test("C0: Data/systems/mtrol enlazado fuera del DataPath → PATH_CONFINEMENT", async () => {
  const fx = buildFixture();
  fx.env.fs.nodes.delete("/qa/data/Data/systems/mtrol");
  for (const k of [...fx.env.fs.nodes.keys()]) if (k.startsWith("/qa/data/Data/systems/mtrol/")) fx.env.fs.nodes.delete(k);
  fx.env.fs.dir("/elsewhere/mtrol").link("/qa/data/Data/systems/mtrol", "/elsewhere/mtrol");
  const r = await run(fx, "start");
  assert.equal(byId(r, "C0").code, "PATH_CONFINEMENT");
  noEffects(fx);
});

test("C0: profileDir que escapa de profilesRoot (enlace) → PATH_CONFINEMENT", async () => {
  const fx = buildFixture();
  fx.env.fs.dir("/home/someone/chrome").link("/qa/profiles/escape", "/home/someone/chrome");
  fx.config.profiles[0] = { ...fx.config.profiles[0], profileDir: "/qa/profiles/escape" };
  const r = await run(fx, "status");
  assert.equal(byId(r, "C0").code, "PATH_CONFINEMENT");
});

test("C0: roots solapados o dentro del DataPath/repo/mundo → PATH_CONFINEMENT", async () => {
  for (const patch of [
    { reportRoot: "/qa/backups/reports" },
    { stateDir: "/qa/data/state" },
    { backupRoot: "/repo/backups" },
    { backupRoot: "/qa/data/Data/worlds/mtrol-qa/bk" },
    { reportRoot: "/qa" }
  ]) {
    const fx = buildFixture();
    fx.config = { ...fx.config, ...patch };
    const r = await run(fx, "backup");
    assert.equal(byId(r, "C0").code, "PATH_CONFINEMENT", JSON.stringify(patch));
    noEffects(fx);
  }
});

test("C0: cdpPort fuera de 9222–9226 o duplicado → CONFIG_INVALID", async () => {
  const fx = buildFixture();
  fx.config.profiles[1] = { ...fx.config.profiles[1], cdpPort: 9222 };
  fx.config.profiles[2] = { ...fx.config.profiles[2], cdpPort: 9300 };
  const r = await run(fx, "status");
  assert.equal(byId(r, "C0").code, "CONFIG_INVALID");
});

test("C4-D: junction/enlace del worldId hacia otro mundo → WORLD_REPARSE_POINT sin acciones", async () => {
  const fx = buildFixture();
  const fs = fx.env.fs;
  for (const k of [...fs.nodes.keys()]) if (k === fx.worldDir || k.startsWith(fx.worldDir + "/")) fs.nodes.delete(k);
  fs.link(fx.worldDir, "/qa/data/Data/worlds/other-world");
  for (const cmd of ["start", "prepare", "backup", "stop"]) {
    const r = await run(fx, cmd);
    assert.equal(byId(r, "C4-D").code, "WORLD_REPARSE_POINT", cmd);
    assert.equal(r.verdict, "FAIL");
  }
  noEffects(fx);
});

test("C4-D: enlace hacia un árbol interno del DataPath → WORLD_REPARSE_POINT", async () => {
  const fx = buildFixture();
  const fs = fx.env.fs;
  for (const k of [...fs.nodes.keys()]) if (k === fx.worldDir || k.startsWith(fx.worldDir + "/")) fs.nodes.delete(k);
  fs.file("/qa/data/internal/w/world.json", JSON.stringify({ id: "mtrol-qa" }));
  fs.link(fx.worldDir, "/qa/data/internal/w");
  const r = await run(fx, "backup");
  assert.equal(byId(r, "C4-D").code, "WORLD_REPARSE_POINT");
  noEffects(fx);
});

test("C4-D: enlace en un tramo intermedio (Data/worlds) → WORLD_REPARSE_POINT", async () => {
  const fx = buildFixture();
  const fs = fx.env.fs;
  for (const k of [...fs.nodes.keys()]) if (k.startsWith("/qa/data/Data/worlds")) fs.nodes.set(k.replace("/qa/data/Data/worlds", "/qa/data/real-worlds"), fs.nodes.get(k)), fs.nodes.delete(k);
  fs.link("/qa/data/Data/worlds", "/qa/data/real-worlds");
  const r = await run(fx, "start");
  assert.equal(byId(r, "C4-D").code, "WORLD_REPARSE_POINT");
  noEffects(fx);
});

test("C4-D: world.json con otro id → FOREIGN_WORLD sin acciones", async () => {
  const fx = buildFixture();
  fx.env.fs.file(`${fx.worldDir}/world.json`, JSON.stringify({ id: "original-campaign" }));
  for (const cmd of ["start", "prepare", "backup", "stop"]) {
    const r = await run(fx, cmd);
    assert.equal(byId(r, "C4-D").code, "FOREIGN_WORLD");
  }
  noEffects(fx);
});

test("C4-D: registro propio con otro --world → FOREIGN_WORLD; stop no actúa", async () => {
  const fx = buildFixture();
  fx.env.proc.add({ pid: 4242, createdAt: "c1", executable: "/usr/bin/node", args: ["/qa/foundry/main.js", "--dataPath=/qa/data", "--port=30001", "--world=other-world"] });
  fx.env.fs.file("/qa/state/foundry.json", JSON.stringify({ pid: 4242, createdAt: "c1", executable: "/usr/bin/node", args: ["/qa/foundry/main.js", "--dataPath=/qa/data", "--port=30001", "--world=other-world"], port: 30001, listenerPid: 4242, state: "running" }));
  fx.env.fs.writes.length = 0;
  const r = await run(fx, "stop");
  assert.equal(byId(r, "C4-D").code, "FOREIGN_WORLD");
  noEffects(fx);
});
