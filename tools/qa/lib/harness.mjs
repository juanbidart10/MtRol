// PLAT-01A — orquestación de comandos (contrato §3/§5/§6).
import { buildReport, skip, blocked, pass } from "./report.mjs";
import { evaluateConfig, evaluateWorldOnDisk } from "./config.mjs";
import { evaluateC5, createBackup } from "./backup.mjs";
import { evaluateC3D, evaluateC3H } from "./sha.mjs";
import {
  acquireLock, readRegistry, isActiveRegistry, revalidate, probeJoin, evaluateC1, evaluateC4S0,
  startServer, stopServer, serverRunningCheck, serverSkips, listenerOwners
} from "./process.mjs";
import { collectClients, prepareClients, foreignIn, evaluateS1, s1Skips, clientRow, unpause } from "./clients.mjs";

export const COMMANDS = ["status", "backup", "start", "stop", "prepare"];
const ORDER = ["C0", "LOCK", "C3-D", "C4-D", "C5", "BACKUP", "STOP", "START", "C1", "C3-H", "C4-S0", "C2", "C4-S1", "C6", "C7", "C8", "C9", "C10", "UNPAUSE"];
const sortChecks = checks => checks.slice().sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
const isPass = c => c?.status === "PASS";

// heldLock (PLAT-01B §1): lock de entorno ya tomado por el llamador (acquireLock). Si se pasa, el comando
// no adquiere ni libera el lock: lo retiene el llamador sin huecos hasta su propia limpieza.
export async function runCommand(env, { command, config, authorized, unpause: wantUnpause = false, heldLock = null }) {
  const startedAt = new Date(env.clock.now()).toISOString();
  const checks = [];
  let clients = [];
  let processes = {};
  let backups = {};
  const finish = () => buildReport({ command, startedAt, finishedAt: new Date(env.clock.now()).toISOString(), config, checks: sortChecks(checks), clients, processes, backups });

  const { c0, ctx } = await evaluateConfig(env, config, authorized);
  const takeLock = () => heldLock
    ? Promise.resolve({ check: pass("LOCK", { ...heldLock.check?.evidence, heldBy: heldLock.heldBy ?? "caller" }), release: async () => {} })
    : acquireLock(env, ctx, command);
  checks.push(c0);
  if (!ctx) {
    checks.push(skip("C4-D", "prerequisito C0 FAIL"));
    return { report: finish(), ctx: null };
  }

  const reg = await readRegistry(env, ctx);
  processes = { registered: reg, alive: false, revalidated: false };
  const c4d = await evaluateWorldOnDisk(env, ctx, reg);
  checks.push(c4d);
  const foreign = c4d.code === "FOREIGN_WORLD";

  // Fase D (sólo lectura). backup no exige C3-D ni C5.
  const phaseD = async () => {
    const { check: c3d, entries } = await evaluateC3D(env, ctx);
    const c5 = await evaluateC5(env, ctx);
    backups = c5.backups;
    checks.push(c3d, c5.check);
    return { ok: isPass(c0) && isPass(c3d) && isPass(c4d) && isPass(c5.check), entries };
  };

  if (command === "status") {
    const { entries } = await phaseD();
    await statusServerPhase(env, ctx, reg, entries, checks, p => { processes = p; }, c => { clients = c; });
    return { report: finish(), ctx };
  }

  if (!isPass(c4d)) return { report: finish(), ctx }; // C4-D bloquea todo comando con efecto (I2)

  // Bajo lock: releer el registro y revalidar C4-D antes de cualquier efecto (el estado pudo cambiar
  // entre la lectura previa y la toma del lock).
  const recheck = async () => {
    const fresh = await readRegistry(env, ctx);
    const c4 = await evaluateWorldOnDisk(env, ctx, fresh);
    c4.evidence = { ...c4.evidence, underLock: true };
    checks[checks.findIndex(c => c.id === "C4-D")] = c4;
    return { fresh, ok: isPass(c4) };
  };

  if (command === "backup") {
    const lock = await takeLock();
    checks.push(lock.check);
    if (!lock.release) return { report: finish(), ctx };
    try {
      const { fresh, ok } = await recheck();
      if (!ok) return { report: finish(), ctx };
      const running = await serverRunningCheck(env, ctx, fresh);
      if (running) checks.push(running);
      else {
        checks.push(await createBackup(env, ctx));
        backups = (await evaluateC5(env, ctx)).backups;
      }
    } finally {
      await lock.release();
    }
    return { report: finish(), ctx };
  }

  if (command === "stop") {
    const lock = await takeLock();
    checks.push(lock.check);
    if (!lock.release) return { report: finish(), ctx };
    try {
      const { fresh, ok } = await recheck();
      if (!ok) return { report: finish(), ctx };
      const res = await stopServer(env, ctx, fresh);
      checks.push(...res.checks);
      processes = { ...processes, ...res.processes };
    } finally {
      await lock.release();
    }
    return { report: finish(), ctx };
  }

  // start | prepare: Fase D PASS obligatoria.
  const { ok: dOk, entries } = await phaseD();
  if (!dOk || foreign) return { report: finish(), ctx };
  const lock = await takeLock();
  checks.push(lock.check);
  if (!lock.release) return { report: finish(), ctx };
  try {
    const { fresh: current, ok } = await recheck();
    if (!ok) return { report: finish(), ctx };
    if (command === "prepare") {
      // I2: los perfiles ya abiertos se leen antes de cualquier arranque; un mundo ajeno detiene todo.
      const pre = await collectClients(env, ctx, { allowLaunch: false, allowNavigate: false, wait: false });
      if (foreignIn(ctx, pre)) {
        checks.push(...evaluateS1(ctx, pre).map(c => ({ ...c, evidence: { ...c.evidence, phase: "pre-start" } })));
        clients = pre.map(r => clientRow(r.profile, r.sel?.session));
        return { report: finish(), ctx };
      }
    }
    const res = await startServer(env, ctx, current);
    checks.push(...res.checks);
    processes = { ...processes, ...res.processes };
    if (command === "start" || !res.serverUp) return { report: finish(), ctx };

    // prepare: perfiles + S1. Con mundo ajeno o FAIL previo no se navega.
    if (checks.some(c => c.status === "FAIL")) return { report: finish(), ctx };
    const results = await prepareClients(env, ctx);
    const s1 = evaluateS1(ctx, results);
    checks.push(...s1);
    clients = results.map(r => clientRow(r.profile, r.sel?.session));
    if (wantUnpause && !checks.some(c => c.status === "FAIL")) {
      const u = await unpause(env, ctx, results, checks);
      checks.push(u);
      if (isPass(u)) {
        const i = checks.findIndex(c => c.id === "C9");
        checks[i] = pass("C9", { ...checks[i].evidence, unpausedBy: "prepare --unpause", confirm: u.evidence });
        clients = clients.map(c => ({ ...c, paused: false }));
      }
    }
  } finally {
    await lock.release();
  }
  return { report: finish(), ctx };
}

// status: S0 y S1 en sólo lectura. Servidor caído → SKIP + BLOCKED SERVER_DOWN.
async function statusServerPhase(env, ctx, reg, entries, checks, setProcesses, setClients) {
  let alive = false, revalidated = false;
  if (isActiveRegistry(reg)) {
    const rv = await revalidate(env, ctx, reg);
    alive = rv.state !== "gone";
    revalidated = rv.state === "match";
  }
  setProcesses({ registered: reg, alive, revalidated });
  const owners = listenerOwners(await env.proc.listeners(ctx.port));
  const join = await probeJoin(env, ctx);
  if (!join.up && !owners.length) {
    checks.push(...serverSkips("servidor apagado"), ...s1Skips("servidor apagado"));
    checks.push(blocked("C1", "SERVER_DOWN", "Arrancar con `plat01a start` o `prepare`.", { port: ctx.port }));
    const i = checks.findIndex(c => c.id === "C1" && c.status === "SKIP");
    checks.splice(i, 1);
    return;
  }
  const c1 = evaluateC1(join);
  checks.push(c1);
  checks.push(await evaluateC4S0(env, ctx, reg, join));
  checks.push(isPass(c1) ? await evaluateC3H(env, ctx, entries) : skip("C3-H", "C1 sin PASS"));
  const results = await collectClients(env, ctx, { allowLaunch: false, allowNavigate: false });
  checks.push(...evaluateS1(ctx, results));
  setClients(results.map(r => clientRow(r.profile, r.sel?.session)));
}
