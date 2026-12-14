// PLAT-01A — lock, registro de proceso propio, start/stop y confirmación S0 (contrato §3, I4).
import { pass, fail, blocked, skip } from "./report.mjs";
import { pathOps, isNotFound } from "./paths.mjs";
import { foundryArgs, parseFoundryArgs } from "./config.mjs";
import { evaluateC3H } from "./sha.mjs";

const LOCK = "plat01a.lock";
const REGISTRY = "foundry.json";

// ---------- lock ----------
// Creación exclusiva (wx). La recuperación de un lock huérfano es exclusiva: se toma un lock de
// recuperación (wx), se relee el lock principal y sólo se reemplaza si sigue siendo EXACTAMENTE el
// huérfano observado. Ante cualquier incertidumbre se bloquea (nunca se borra un lock ajeno vivo).
export async function acquireLock(env, ctx, command) {
  const file = env.path.join(ctx.stateDir, LOCK);
  const recoverFile = `${file}.recover`;
  await env.fs.mkdir(ctx.stateDir, { recursive: true });
  const self = await env.proc.getProcess(env.proc.selfPid);
  const body = JSON.stringify({ pid: env.proc.selfPid, createdAt: self?.createdAt ?? null, command, at: new Date(env.clock.now()).toISOString() });
  const ok = () => ({ check: pass("LOCK", { lock: file }), release: () => releaseLock(env, file, body) });
  const busy = (evidence, code = "LOCKED", action = "Otra corrida de plat01a está activa; esperar a que termine.") => ({ check: blocked("LOCK", code, action, evidence) });

  if (await tryCreate(env, file, body)) return ok();
  let observed;
  try {
    observed = String(await env.fs.readFile(file));
  } catch (error) {
    if (isNotFound(error)) return busy({ lock: file, note: "el lock cambió durante la lectura" });
    throw error;
  }
  let holder;
  try {
    holder = JSON.parse(observed);
  } catch {
    return busy({ lock: file }, "LOCK_UNREADABLE", "Revisar manualmente el lock ilegible (no se borra).");
  }
  const live = await env.proc.getProcess(holder?.pid);
  if (live && live.createdAt === holder.createdAt) return busy({ holder });

  // Huérfano observado: recuperación exclusiva.
  if (!(await tryCreate(env, recoverFile, body))) {
    return busy({ lock: file, recover: recoverFile }, "LOCKED", "Otra corrida está recuperando el lock; si no hay ninguna activa, eliminar plat01a.lock.recover manualmente.");
  }
  try {
    let current = null;
    try { current = String(await env.fs.readFile(file)); } catch (error) { if (!isNotFound(error)) throw error; }
    if (current !== null && current !== observed) return busy({ lock: file, note: "el lock fue reemplazado por otra corrida" });
    if (current !== null) await env.fs.unlink(file);
    if (!(await tryCreate(env, file, body))) return busy({ lock: file, note: "el lock fue tomado por otra corrida" });
    return { ...ok(), check: pass("LOCK", { lock: file, replacedOrphan: holder }) };
  } finally {
    await releaseLock(env, recoverFile, body);
  }
}

async function tryCreate(env, file, body) {
  try {
    await env.fs.writeFile(file, body, { flag: "wx" });
    return true;
  } catch (error) {
    if (error?.code === "EEXIST") return false;
    throw error;
  }
}

async function releaseLock(env, file, body) {
  try {
    if (String(await env.fs.readFile(file)) === body) await env.fs.unlink(file);
  } catch { /* nada que liberar */ }
}

// ---------- registro ----------
export async function readRegistry(env, ctx) {
  if (!ctx?.stateDir) return null;
  try {
    return JSON.parse(String(await env.fs.readFile(env.path.join(ctx.stateDir, REGISTRY))));
  } catch (error) {
    if (isNotFound(error)) return null;
    return { corrupt: true, error: String(error.message ?? error) };
  }
}

export async function writeRegistry(env, ctx, reg) {
  const file = env.path.join(ctx.stateDir, REGISTRY);
  const tmp = `${file}.tmp-${env.proc.selfPid}`;
  await env.fs.writeFile(tmp, JSON.stringify(reg, null, 2), { flag: "w" });
  await env.fs.rename(tmp, file, { replace: true });
}

export const isActiveRegistry = reg => reg && !reg.corrupt && (reg.state === "running" || reg.state === "incomplete");

// match | gone (PID inexistente o reutilizado) | mismatch (ejecutable/argumentos distintos)
export async function revalidate(env, ctx, reg) {
  const ops = pathOps(env);
  const live = await env.proc.getProcess(reg.pid);
  if (!live || live.createdAt !== reg.createdAt) return { state: "gone", code: "PID_STALE", live };
  const exeOk = live.executable && ops.same(live.executable, reg.executable);
  const argsOk = JSON.stringify(live.args ?? []) === JSON.stringify(reg.args ?? []);
  if (!exeOk || !argsOk) return { state: "mismatch", code: "PID_MISMATCH", live };
  return { state: "match", live };
}

export function listenerOwners(listeners) {
  return [...new Set((listeners ?? []).map(l => l.pid))];
}

// ---------- S0: C1, C4-S0 (sin autenticación) ----------
export async function probeJoin(env, ctx) {
  try {
    const res = await env.http.fetch(`${ctx.origin}/join`, { redirect: "manual", headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(ctx.timeouts.httpTimeoutMs) });
    const location = res.headers?.get?.("location") ?? null;
    let target = null;
    if (location) target = new URL(location, ctx.origin);
    return { up: true, status: res.status, location, foreign: Boolean(target && target.origin !== ctx.origin) };
  } catch (error) {
    return { up: false, error: String(error?.cause?.code ?? error?.message ?? error) };
  }
}

export function evaluateC1(join) {
  if (!join.up) return blocked("C1", "SERVER_DOWN", "Arrancar con `plat01a start` o `prepare`.", { error: join.error });
  if (join.foreign) return fail("C1", "ORIGIN_REDIRECT", "El origin redirige a otro host; revisar config/proxy.", { status: join.status, location: join.location });
  return pass("C1", { status: join.status, location: join.location });
}

// C4-S0: el listener es el proceso propio revalidado con --world=worldId y /join servido sin redirección.
export async function evaluateC4S0(env, ctx, reg, join) {
  const listeners = await env.proc.listeners(ctx.port);
  const owners = listenerOwners(listeners);
  const ev = { owners, joinStatus: join.status ?? null };
  if (!owners.length) return blocked("C4-S0", "SERVER_DOWN", "Arrancar con `plat01a start`.", ev);
  if (!isActiveRegistry(reg) || owners.length !== 1 || owners[0] !== reg.pid) {
    const owner = owners.length ? await env.proc.getProcess(owners[0]) : null;
    return blocked("C4-S0", "PORT_BUSY", "El puerto lo ocupa un proceso no registrado por plat01a; detenerlo manualmente.", { ...ev, owner: owner ? { pid: owner.pid, executable: owner.executable } : null });
  }
  const rv = await revalidate(env, ctx, reg);
  if (rv.state !== "match") return blocked("C4-S0", rv.code, "El registro no coincide con el proceso vivo; no se actúa.", ev);
  const args = parseFoundryArgs(rv.live.args);
  ev.world = args.world ?? null;
  if (args.world !== ctx.worldId) return fail("C4-S0", "FOREIGN_WORLD", "El servidor corre otro mundo; sin acciones.", ev);
  if (join.status !== 200) return blocked("C4-S0", "WORLD_NOT_ACTIVE", "El mundo aún no está activo (/join no responde 200).", ev);
  return pass("C4-S0", ev);
}

// ---------- start ----------
export async function startServer(env, ctx, reg) {
  const ops = pathOps(env);
  const checks = [];
  const processes = { registered: null, alive: false, revalidated: false };
  if (isActiveRegistry(reg)) {
    const rv = await revalidate(env, ctx, reg);
    if (rv.state === "mismatch") {
      return { checks: [blocked("START", "PID_MISMATCH", "El registro no coincide con el proceso vivo; revisar manualmente.", { pid: reg.pid })], processes: { registered: reg, alive: true, revalidated: false } };
    }
    if (rv.state === "match") return confirmStart(env, ctx, reg, { reused: true });
    // gone: el proceso registrado ya no existe; el registro obsoleto se reemplaza.
    processes.replacedStale = { pid: reg.pid, createdAt: reg.createdAt };
  } else if (reg?.corrupt) {
    return { checks: [blocked("START", "PID_STALE", "Registro de proceso ilegible; revisarlo manualmente.", reg)], processes };
  }
  const listeners = await env.proc.listeners(ctx.port);
  const owners = listenerOwners(listeners);
  if (owners.length) {
    const owner = await env.proc.getProcess(owners[0]);
    return { checks: [blocked("START", "PORT_BUSY", "Liberar el puerto (proceso ajeno); no se detiene.", { owners, owner: owner ? { pid: owner.pid, executable: owner.executable } : null })], processes };
  }
  try {
    await env.fs.lstat(ctx.foundryMain);
  } catch {
    return { checks: [fail("START", "CONFIG_INVALID", "foundryAppDir no contiene main.js.", { main: ctx.foundryMain })], processes };
  }
  const args = foundryArgs(ctx);
  const child = await env.proc.spawn(ctx.nodeExecutable, args, { cwd: ctx.foundryAppDir, detached: true });
  let live = null;
  for (let i = 0; i < 20 && !live; i++) {
    live = await env.proc.getProcess(child.pid);
    if (!live) await env.clock.sleep(100);
  }
  if (!live) return { checks: [fail("START", "START_INCOMPLETE", "Foundry salió inmediatamente; revisar su consola.", { pid: child.pid })], processes };
  const newReg = {
    schema: "plat01a-process/1", pid: child.pid, createdAt: live.createdAt,
    executable: ops.same(live.executable ?? "", ctx.nodeExecutable) ? live.executable : ctx.nodeExecutable,
    args, port: ctx.port, worldId: ctx.worldId, listenerPid: null, state: "incomplete",
    startedAt: new Date(env.clock.now()).toISOString()
  };
  await writeRegistry(env, ctx, newReg);
  const out = await confirmStart(env, ctx, newReg, { reused: false });
  out.processes = { ...processes, ...out.processes };
  return out;
}

// Confirmación S0 dentro de startTimeoutMs: proceso vivo, listener = PID, C1, C4-S0 y C3-H.
export async function confirmStart(env, ctx, reg, { reused }) {
  const deadline = env.clock.now() + ctx.timeouts.startTimeoutMs;
  let last = { reason: "sin listener" };
  while (true) {
    const rv = await revalidate(env, ctx, reg);
    if (rv.state !== "match") {
      return done(fail("START", "START_INCOMPLETE", "El proceso Foundry terminó antes de confirmar el arranque.", { pid: reg.pid, revalidation: rv.state }), false);
    }
    const owners = listenerOwners(await env.proc.listeners(ctx.port));
    if (owners.length === 1 && owners[0] === reg.pid) {
      if (reg.listenerPid !== reg.pid) {
        reg = { ...reg, listenerPid: reg.pid };
        await writeRegistry(env, ctx, reg);
      }
      const join = await probeJoin(env, ctx);
      const c1 = evaluateC1(join);
      const c4 = await evaluateC4S0(env, ctx, reg, join);
      if (c1.status === "FAIL" || c4.status === "FAIL") return finish([c1, c4], false);
      if (c1.status === "PASS" && c4.status === "PASS") {
        const c3h = await evaluateC3H(env, ctx);
        if (c3h.status !== "PASS") return finish([c1, c4, c3h], false, c3h.code);
        reg = { ...reg, state: "running", confirmedAt: new Date(env.clock.now()).toISOString() };
        await writeRegistry(env, ctx, reg);
        return { checks: [pass("START", { pid: reg.pid, reused }), c1, c3h, c4], processes: { registered: reg, alive: true, revalidated: true }, serverUp: true };
      }
      last = { c1: c1.code ?? c1.status, c4: c4.code ?? c4.status };
    } else if (owners.length) {
      last = { reason: "listener ajeno", owners };
    }
    if (env.clock.now() >= deadline) {
      return done(fail("START", "START_INCOMPLETE", "Arranque no confirmado dentro de startTimeoutMs; `plat01a stop` cierra el proceso propio.", { pid: reg.pid, last }), true);
    }
    await env.clock.sleep(ctx.timeouts.pollMs);
  }

  function done(startCheck, alive) {
    return { checks: [startCheck], processes: { registered: reg, alive, revalidated: alive }, serverUp: false };
  }
  function finish(sChecks, alive, code = "START_INCOMPLETE") {
    return { checks: [fail("START", code, "Arranque no confirmado (ver chequeos S0).", { pid: reg.pid }), ...sChecks], processes: { registered: reg, alive: true, revalidated: true }, serverUp: false };
  }
}

// ---------- stop (regla única) ----------
export async function stopServer(env, ctx, reg) {
  if (!reg) return { checks: [pass("STOP", { registered: false, note: "sin proceso registrado" })], processes: {} };
  if (reg.corrupt) return { checks: [blocked("STOP", "PID_STALE", "Registro ilegible; no se actúa.", reg)], processes: {} };
  if (!isActiveRegistry(reg)) return { checks: [pass("STOP", { registered: true, state: reg.state, note: "ya detenido" })], processes: { registered: reg } };
  const rv = await revalidate(env, ctx, reg);
  if (rv.state !== "match") {
    return { checks: [blocked("STOP", rv.code, rv.code === "PID_STALE" ? "El proceso registrado ya no existe (o el PID fue reutilizado); no se detiene nada." : "El proceso con ese PID no coincide con el registro; no se detiene.", { pid: reg.pid, createdAt: reg.createdAt })], processes: { registered: reg, alive: rv.state === "mismatch", revalidated: false } };
  }
  if (reg.listenerPid) {
    // El registro tuvo listener: debe seguir siendo exactamente ese PID.
    const owners = listenerOwners(await env.proc.listeners(ctx.port));
    if (owners.length !== 1 || owners[0] !== reg.listenerPid || reg.listenerPid !== reg.pid) {
      return { checks: [blocked("STOP", "PID_MISMATCH", "El listener registrado no coincide con el actual; no se detiene.", { pid: reg.pid, listenerPid: reg.listenerPid, owners })], processes: { registered: reg, alive: true, revalidated: false } };
    }
  }
  await env.proc.terminate(reg.pid);
  const deadline = env.clock.now() + ctx.timeouts.stopTimeoutMs;
  while (true) {
    const live = await env.proc.getProcess(reg.pid);
    const exited = !live || live.createdAt !== reg.createdAt;
    const owners = listenerOwners(await env.proc.listeners(ctx.port));
    if (exited && !owners.includes(reg.pid)) {
      const stopped = { ...reg, state: "stopped", stoppedAt: new Date(env.clock.now()).toISOString() };
      await writeRegistry(env, ctx, stopped);
      return { checks: [pass("STOP", { pid: reg.pid, exited: true })], processes: { registered: stopped, alive: false, revalidated: true } };
    }
    if (env.clock.now() >= deadline) {
      return { checks: [blocked("STOP", "STOP_TIMEOUT", "Foundry no salió con cierre limpio; cerrarlo manualmente (no se fuerza).", { pid: reg.pid, exited, owners })], processes: { registered: reg, alive: !exited, revalidated: true } };
    }
    await env.clock.sleep(ctx.timeouts.pollMs);
  }
}

// backup: ningún proceso registrado vivo y ningún listener en port.
export async function serverRunningCheck(env, ctx, reg) {
  const owners = listenerOwners(await env.proc.listeners(ctx.port));
  let alive = false;
  if (isActiveRegistry(reg)) alive = (await revalidate(env, ctx, reg)).state !== "gone";
  if (alive || owners.length) return blocked("BACKUP", "SERVER_RUNNING", "Detener el servidor (`plat01a stop`) antes del respaldo.", { registeredAlive: alive, owners });
  return null;
}

export const serverSkips = reason => ["C1", "C3-H", "C4-S0"].map(id => skip(id, reason));
