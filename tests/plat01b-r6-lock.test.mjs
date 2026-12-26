// PLAT-01B R6 — propiedad y diagnóstico del lock en solo lectura (R2.1 A.3 sustituido por R2.2 A3) y
// terminación externa simulada (A.5, R6-14). PLAT-01A sin cambios: se observa por fs del doble.
import test from "node:test";
import assert from "node:assert/strict";
import { setupR6, runCli, hookFs, fsError, LOCK_PATH } from "./plat01b-r6-doubles.mjs";
import { runMovementR12 } from "../tools/qa/lib/scenario-movement-r12.mjs";
import { main } from "../tools/qa/plat01b.mjs";

const go = fx => runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const lockCheck = (r, code) => r.checks.find(c => c.code === code);
const lk = r => r.scenario.lock ?? {};
const successor = JSON.stringify({ pid: 4242, createdAt: "otro", command: "prepare", at: "2026-12-14T10:30:00.000Z" });

test("R6-10a [R] EPERM en unlink; el body propio queda → RESIDUAL_SELF → BLOCKED CLEANUP_UNCONFIRMED", async () => {
  const fx = await setupR6();
  hookFs(fx, LOCK_PATH, { unlink: () => { throw fsError("EPERM"); } });
  const r = await go(fx);
  assert.equal(r.verdict, "BLOCKED", "R5 emitía READY con el lock propio residual");
  assert.ok(r.blockers.some(b => b.code === "CLEANUP_UNCONFIRMED"));
  assert.ok(String(await fx.env.fs.readFile(LOCK_PATH)).includes("movement-r12"), "el archivo no se borra por otra vía");
});

test("R6-10b [N] sucesor legítimo toma el lock tras la liberación (corrida por lo demás READY) → BLOCKED LOCK_HELD_BY_SUCCESSOR, exit 2, archivo intacto", async () => {
  const fx = await setupR6();
  const log = hookFs(fx, LOCK_PATH, { unlink: async (n, real) => { await real(); await fx.env.fs.writeFile(LOCK_PATH, successor, { flag: "wx" }); return true; } });
  const c = await runCli(fx, main, ["movement-r12"]);
  assert.equal(c.code, 2, c.err);
  assert.equal(c.report.verdict, "BLOCKED");
  assert.ok(lockCheck(c.report, "LOCK_HELD_BY_SUCCESSOR"), JSON.stringify(c.report.blockers));
  assert.equal(c.report.scenario.lock.diagnosis.state, "HELD_BY_OTHER");
  assert.equal(c.report.scenario.lock.diagnosis.holder.pid, 4242);
  assert.equal(String(await fx.env.fs.readFile(LOCK_PATH)), successor, "el lock del sucesor no se toca");
  assert.equal(log.unlinks, 1, "sin unlink adicional");
});

test("R6-10b2 [N] sucesor con un FAIL previo (MOVE_NOT_REJECTED) → FAIL conservado, exit 1, sucesor registrado", async () => {
  const fx = await setupR6();
  fx.mv.behavior[2] = { accept: true };
  hookFs(fx, LOCK_PATH, { unlink: async (n, real) => { await real(); await fx.env.fs.writeFile(LOCK_PATH, successor, { flag: "wx" }); return true; } });
  const c = await runCli(fx, main, ["movement-r12"]);
  assert.equal(c.code, 1);
  assert.equal(c.report.verdict, "FAIL");
  assert.equal(c.report.checks.find(x => x.id === "SCENARIO").code, "MOVE_NOT_REJECTED");
  assert.equal(c.report.scenario.lock.diagnosis.state, "HELD_BY_OTHER");
  assert.equal(c.report.scenario.lock.diagnosis.holder.pid, 4242);
});

test("R6-10c [C] salida normal → lock liberado (READY)", async () => {
  const fx = await setupR6();
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  await assert.rejects(fx.env.fs.readFile(LOCK_PATH));
});

test("R6-10c-N [N] salida normal → lockOwnership PROVEN y diagnóstico RELEASED en el informe", async () => {
  const fx = await setupR6();
  const r = await go(fx);
  assert.equal(lk(r).ownership, "PROVEN");
  assert.equal(typeof lk(r).ownBody, "string");
  assert.equal(lk(r).diagnosis?.state, "RELEASED");
});

function unprovenAssertions(fx, r, log, label) {
  assert.equal(r.verdict, "BLOCKED", label);
  assert.ok(r.blockers.some(b => b.code === "LOCK_OWNERSHIP_UNPROVEN"), `${label}: ${JSON.stringify(r.blockers)}`);
  assert.equal(fx.env.proc.spawned.length, 0, `${label}: 0 prepare`);
  assert.equal(fx.mv.moves.length, 0, label);
  assert.equal(fx.env.cdp.created.filter(c => c.own).length, 0, `${label}: sin about:blank`);
  assert.equal(log.unlinks, 0, `${label}: 0 release`);
  assert.equal(lk(r).releaseCalls, 0, `${label}: release no llamado`);
  assert.equal(r.scenario.residual.lock?.state, "POSSIBLY_OWN_RESIDUAL", label);
  assert.ok(r.obligations.some(o => /plat01a status/.test(o)), `${label}: obligación de verificación declarada`);
}

for (const [name, mutate] of [["pid distinto", b => ({ ...b, pid: 999 })], ["command distinto", b => ({ ...b, command: "prepare" })]]) {
  test(`R6-10d [N] identidad del lock propio no coincide al adquirir (${name}) → BLOCKED LOCK_OWNERSHIP_UNPROVEN, 0 prepare, 0 release`, async () => {
    const fx = await setupR6();
    const log = hookFs(fx, LOCK_PATH, { write: async (n, d, o, real) => { if (o?.flag === "wx") { await real(JSON.stringify(mutate(JSON.parse(String(d))))); return true; } } });
    const r = await go(fx);
    unprovenAssertions(fx, r, log, name);
  });
}

for (const [name, read] of [["EACCES", () => { throw fsError("EACCES"); }], ["lectura parcial", () => Buffer.from('{"pid":1,"crea')], ["JSON inválido", () => Buffer.from("no-json")]]) {
  test(`R6-10e [N] identidad inicial ilegible (${name}) → ídem 10d`, async () => {
    const fx = await setupR6();
    const log = hookFs(fx, LOCK_PATH, { read: n => (n === 1 ? read() : undefined) });
    const r = await go(fx);
    unprovenAssertions(fx, r, log, name);
  });
}

test("R6-10f [N] createdAt nulo en el body y en el proceso propio → ídem 10d (null === null no es identidad)", async () => {
  const fx = await setupR6();
  fx.env.proc.procs.get(1).createdAt = null;
  const log = hookFs(fx, LOCK_PATH, {});
  const r = await go(fx);
  unprovenAssertions(fx, r, log, "createdAt nulo");
});

test("R6-10g [N] propiedad probada: release exactamente 1 vez en salida READY y en salida por aborto", async () => {
  for (const abortRun of [false, true]) {
    const fx = await setupR6();
    if (abortRun) fx.mv.afterMove = async n => { if (n === 0) fx.mv.combat.turn = 5; };
    const log = hookFs(fx, LOCK_PATH, {});
    const r = await go(fx);
    assert.equal(r.verdict === "READY", !abortRun);
    assert.equal(lk(r).releaseCalls, 1, `release único (aborto=${abortRun})`);
    assert.equal(log.unlinks, 1);
  }
});

test("R6-10h [R] READY previo con RESIDUAL_SELF (lectura transitoria fallida dentro de releaseLock) → BLOCKED CLEANUP_UNCONFIRMED", async () => {
  const fx = await setupR6();
  const log = hookFs(fx, LOCK_PATH, {});
  // releaseLock de PLAT-01A lee y compara antes de borrar; un EIO en esa lectura se absorbe y el lock queda.
  const fs = fx.env.fs;
  const rf = fs.readFile;
  let failed = false;
  // Primera lectura del lock posterior al cierre de la about:blank (la de releaseLock): EIO transitorio.
  fs.readFile = async p => { if (p === LOCK_PATH && !failed && (fx.env.cdp.closed ?? []).length) { failed = true; throw fsError("EIO"); } return rf(p); };
  const r = await go(fx);
  assert.equal(r.verdict, "BLOCKED", "R5 emitía READY con el lock propio residual");
  assert.equal(log.unlinks, 0, "releaseLock no borró (lectura fallida absorbida)");
  assert.ok(r.blockers.some(b => b.code === "CLEANUP_UNCONFIRMED"));
});

test("R6-11a [N] lectura denegada tras liberar → UNREADABLE → BLOCKED LOCK_STATE_UNREADABLE, sin borrado adicional", async () => {
  const fx = await setupR6();
  let released = false;
  const log = hookFs(fx, LOCK_PATH, { unlink: async (n, real) => { await real(); released = true; return true; }, read: () => { if (released) throw fsError("EACCES"); } });
  const r = await go(fx);
  assert.equal(r.verdict, "BLOCKED");
  assert.ok(r.blockers.some(b => b.code === "LOCK_STATE_UNREADABLE"), JSON.stringify(r.blockers));
  assert.equal(lk(r).diagnosis?.state, "UNREADABLE");
  assert.equal(log.unlinks, 1);
});

test("R6-11b [N] JSON inválido tras liberar → UNREADABLE, el archivo no se elimina", async () => {
  const fx = await setupR6();
  const log = hookFs(fx, LOCK_PATH, { unlink: async (n, real) => { await real(); await fx.env.fs.writeFile(LOCK_PATH, "{basura", { flag: "wx" }); return true; } });
  const r = await go(fx);
  assert.equal(r.verdict, "BLOCKED");
  assert.ok(r.blockers.some(b => b.code === "LOCK_STATE_UNREADABLE"));
  assert.equal(String(await fx.env.fs.readFile(LOCK_PATH)), "{basura");
  assert.equal(log.unlinks, 1);
});

test("R6-14 [N] terminación externa simulada a mitad de M2 (sin finally) → sin informe propio; la siguiente corrida recupera el huérfano y no es READY", async () => {
  const fx = await setupR6();
  fx.mv.afterMove = async n => { if (n === 1) await new Promise(() => {}); }; // el proceso muere dentro de M2
  let settled = false;
  go(fx).then(() => { settled = true; }, () => { settled = true; });
  for (let i = 0; i < 50; i++) await new Promise(r => setImmediate(r));
  assert.equal(settled, false, "el proceso terminado no emite informe");
  const held = JSON.parse(String(await fx.env.fs.readFile(LOCK_PATH)));
  assert.equal(held.pid, 1, "observador externo: el lock sigue con el pid muerto");
  fx.env.proc.exit(1);
  fx.env.proc.add({ pid: 2, createdAt: "self-2", executable: "/usr/bin/node", args: ["plat01b.mjs"] });
  fx.env.proc.selfPid = 2;
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY", "recuperar el lock no restablece el fixture");
  assert.equal(r.checks.find(c => c.id === "LOCK").evidence.replacedOrphan?.pid, 1);
  assert.equal(lk(r).orphanRecovered?.pid, 1, "el informe declara el huérfano recuperado");
});
