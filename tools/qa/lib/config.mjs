// PLAT-01A — configuración local, entorno autorizado y confinamiento (C0) + mundo en disco (C4-D).
import { pass, fail } from "./report.mjs";
import { pathOps, isNotFound } from "./paths.mjs";

const STRING_FIELDS = ["foundryAppDir", "nodeExecutable", "dataPath", "origin", "worldId", "expectedSceneId",
  "backupRoot", "reportRoot", "stateDir", "profilesRoot", "chromeExecutable"];
export const DEFAULT_TIMEOUTS = Object.freeze({
  startTimeoutMs: 120000, stopTimeoutMs: 60000, readyTimeoutMs: 60000, confirmTimeoutMs: 15000,
  httpTimeoutMs: 10000, pollMs: 500
});
const CDP_PORTS = [9222, 9223, 9224, 9225, 9226];
const ROLES = ["gm", "player"];

export function validateConfigShape(config) {
  const errors = [];
  if (!config || typeof config !== "object" || Array.isArray(config)) return ["config no es un objeto JSON"];
  for (const key of STRING_FIELDS) {
    if (typeof config[key] !== "string" || !config[key].trim()) errors.push(`${key}: string requerido`);
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) errors.push("port: entero requerido");
  const exp = config.expected;
  if (!exp || typeof exp !== "object") errors.push("expected: objeto requerido");
  else {
    if (exp.generation !== 14) errors.push("expected.generation debe ser 14");
    if (exp.build !== 365) errors.push("expected.build debe ser 365");
    if (typeof exp.sha !== "string" || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(exp.sha)) errors.push("expected.sha: SHA completo en minúsculas requerido");
  }
  if (!Array.isArray(config.syntheticWorldIds) || !config.syntheticWorldIds.length || config.syntheticWorldIds.some(id => typeof id !== "string" || !id)) {
    errors.push("syntheticWorldIds: lista no vacía de strings requerida");
  } else if (typeof config.worldId === "string" && !config.syntheticWorldIds.includes(config.worldId)) {
    errors.push("worldId debe pertenecer a syntheticWorldIds");
  }
  for (const id of [config.worldId, ...(Array.isArray(config.syntheticWorldIds) ? config.syntheticWorldIds : [])]) {
    if (typeof id === "string" && !/^[A-Za-z0-9_-]+$/.test(id)) errors.push(`worldId inválido: ${id}`);
  }
  if (typeof config.origin === "string") {
    try {
      const u = new URL(config.origin);
      if (u.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(u.hostname)) errors.push("origin: debe ser http://localhost|127.0.0.1");
      if (Number(u.port) !== config.port) errors.push("origin: el puerto debe ser port");
      if (u.origin !== config.origin) errors.push("origin: sin ruta ni barra final");
    } catch {
      errors.push("origin: URL inválida");
    }
  }
  if (!Array.isArray(config.profiles) || !config.profiles.length) errors.push("profiles: lista no vacía requerida");
  else {
    const seen = { name: new Set(), cdpPort: new Set(), expectedUserId: new Set(), profileDir: new Set() };
    config.profiles.forEach((p, i) => {
      if (!p || typeof p !== "object") return errors.push(`profiles[${i}]: objeto requerido`);
      for (const key of ["name", "profileDir", "expectedUserId"]) {
        if (typeof p[key] !== "string" || !p[key]) errors.push(`profiles[${i}].${key}: string requerido`);
      }
      if (!CDP_PORTS.includes(p.cdpPort)) errors.push(`profiles[${i}].cdpPort: debe estar en 9222–9226`);
      if (!ROLES.includes(p.role)) errors.push(`profiles[${i}].role: gm|player`);
      for (const key of Object.keys(seen)) {
        if (p[key] === undefined) continue;
        const v = key === "profileDir" ? String(p[key]).toLowerCase() : p[key];
        if (seen[key].has(v)) errors.push(`profiles: ${key} duplicado (${p[key]})`);
        seen[key].add(v);
      }
    });
  }
  if (config.timeouts !== undefined) {
    if (!config.timeouts || typeof config.timeouts !== "object") errors.push("timeouts: objeto");
    else for (const [k, v] of Object.entries(config.timeouts)) {
      if (!(k in DEFAULT_TIMEOUTS)) errors.push(`timeouts.${k}: desconocido`);
      else if (!Number.isInteger(v) || v <= 0) errors.push(`timeouts.${k}: entero positivo`);
    }
  }
  return errors;
}

// C0. Devuelve { c0, ctx } — ctx sólo existe si C0 PASS.
export async function evaluateConfig(env, config, authorized) {
  const ops = pathOps(env);
  const { path } = ops;
  const errors = [];
  let code = null;
  const flag = (c, msg) => { errors.push(msg); code ??= c; };

  const shape = validateConfigShape(config);
  if (shape.length) {
    return { c0: fail("C0", "CONFIG_INVALID", "Corregir la config local (ver evidencia).", { errors: shape }), ctx: null };
  }

  const ctx = {
    config,
    timeouts: { ...DEFAULT_TIMEOUTS, ...(config.timeouts ?? {}) },
    worldId: config.worldId,
    origin: config.origin,
    port: config.port
  };

  // Entorno autorizado (versionado).
  const auth = authorized ?? {};
  const authOk = typeof auth.authorizedDataPath === "string" && auth.authorizedDataPath &&
    typeof auth.profilesRoot === "string" && auth.profilesRoot &&
    auth.authorizedWorlds && typeof auth.authorizedWorlds === "object";
  if (!authOk) {
    flag("UNAUTHORIZED_ENVIRONMENT", "plat01a.authorized.json sin authorizedDataPath/profilesRoot/authorizedWorlds (requiere PR + QA)");
  }

  async function real(p, label) {
    try {
      return await env.fs.realpath(path.resolve(p));
    } catch (error) {
      flag(isNotFound(error) ? "CONFIG_INVALID" : "PATH_CONFINEMENT", `${label}: no resoluble (${error.code ?? error.message})`);
      return null;
    }
  }

  if (authOk) {
    const dataPath = await real(config.dataPath, "dataPath");
    const authData = await real(auth.authorizedDataPath, "authorizedDataPath");
    if (authData && !ops.same(authData, auth.authorizedDataPath)) flag("UNAUTHORIZED_ENVIRONMENT", "authorizedDataPath no es canónica");
    if (dataPath && authData && !ops.same(dataPath, authData)) flag("UNAUTHORIZED_ENVIRONMENT", `dataPath ${dataPath} ≠ autorizado ${authData}`);
    ctx.dataPath = dataPath;

    const profilesRoot = await real(config.profilesRoot, "profilesRoot");
    const authProfiles = await real(auth.profilesRoot, "authorized.profilesRoot");
    if (authProfiles && !ops.same(authProfiles, auth.profilesRoot)) flag("UNAUTHORIZED_ENVIRONMENT", "authorized.profilesRoot no es canónica");
    if (profilesRoot && authProfiles && !ops.same(profilesRoot, authProfiles)) flag("UNAUTHORIZED_ENVIRONMENT", `profilesRoot ${profilesRoot} ≠ autorizado ${authProfiles}`);
    ctx.profilesRoot = profilesRoot;

    // La config local no puede ampliar la allowlist de mundos.
    const worldDirs = {};
    for (const id of config.syntheticWorldIds) {
      if (!Object.prototype.hasOwnProperty.call(auth.authorizedWorlds, id)) {
        flag("UNAUTHORIZED_ENVIRONMENT", `mundo ${id} no está en authorizedWorlds`);
      }
    }
    // Comprobación léxica aquí; la resolución real (enlaces/junctions) la hace C4-D con lstat por tramo.
    for (const [id, dir] of Object.entries(auth.authorizedWorlds)) {
      if (typeof dir !== "string" || !path.isAbsolute(dir)) { flag("UNAUTHORIZED_ENVIRONMENT", `authorizedWorlds.${id}: ruta absoluta requerida`); continue; }
      const key = path.resolve(dir);
      const other = Object.entries(worldDirs).find(([, d]) => ops.same(d, key));
      if (other) flag("UNAUTHORIZED_ENVIRONMENT", `authorizedWorlds: ${id} y ${other[0]} comparten directorio`);
      worldDirs[id] = key;
      if (authData && !ops.inside(key, authData, { strict: true })) flag("PATH_CONFINEMENT", `authorizedWorlds.${id} fuera del DataPath autorizado`);
    }
    ctx.authorizedWorldDirs = worldDirs;

    if (dataPath) {
      // Data/systems/mtrol debe resolver dentro del DataPath autorizado.
      const deploy = path.join(dataPath, "Data", "systems", "mtrol");
      ctx.deployDir = deploy;
      try {
        await env.fs.lstat(deploy);
        const canon = await env.fs.realpath(deploy);
        if (!ops.inside(canon, dataPath, { strict: true })) flag("PATH_CONFINEMENT", `Data/systems/mtrol resuelve fuera del DataPath (${canon})`);
        else ctx.deployDir = canon;
      } catch (error) {
        if (!isNotFound(error)) flag("PATH_CONFINEMENT", `Data/systems/mtrol: ${error.code ?? error.message}`);
        // Inexistente: lo informa C3-D.
      }
    }

    if (profilesRoot) {
      ctx.profiles = [];
      for (const p of config.profiles) {
        const canon = await ops.canonical(p.profileDir);
        if (!ops.inside(canon.path, profilesRoot, { strict: true })) flag("PATH_CONFINEMENT", `profiles.${p.name}.profileDir fuera de profilesRoot`);
        ctx.profiles.push({ ...p, profileDir: canon.path, profileDirExists: canon.exists });
      }
    }

    const roots = {};
    for (const key of ["backupRoot", "reportRoot", "stateDir"]) roots[key] = (await ops.canonical(config[key])).path;
    const keys = Object.keys(roots);
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        if (ops.overlap(roots[keys[i]], roots[keys[j]])) flag("PATH_CONFINEMENT", `${keys[i]} y ${keys[j]} se solapan`);
      }
      const forbidden = { dataPath, repo: env.repoRoot, ...Object.fromEntries(Object.entries(worldDirs).map(([id, d]) => [`world:${id}`, d])) };
      for (const [label, dir] of Object.entries(forbidden)) {
        if (dir && ops.overlap(roots[keys[i]], dir)) flag("PATH_CONFINEMENT", `${keys[i]} se solapa con ${label}`);
      }
    }
    Object.assign(ctx, roots);

    for (const key of ["foundryAppDir", "nodeExecutable", "chromeExecutable"]) {
      ctx[key] = (await ops.canonical(config[key])).path;
    }
    ctx.foundryMain = path.join(ctx.foundryAppDir, "main.js");
  }
  ctx.repoRoot = env.repoRoot;

  const c0 = errors.length
    ? fail("C0", code, "Corregir config/entorno autorizado; ninguna acción ejecutada.", { errors })
    : pass("C0", { dataPath: ctx.dataPath, profilesRoot: ctx.profilesRoot, deployDir: ctx.deployDir, backupRoot: ctx.backupRoot, reportRoot: ctx.reportRoot, stateDir: ctx.stateDir });
  ctx.authorized = auth;
  return { c0, ctx: errors.length ? null : ctx };
}

// C4-D: worldId autorizado, mundo vinculado sin reparse points, world.json propio y argumentos del registro.
export async function evaluateWorldOnDisk(env, ctx, registry) {
  const auth = ctx.authorized;
  const ops = pathOps(env);
  const { path } = ops;
  const worldId = ctx.worldId;
  const ev = { worldId };
  if (!Object.prototype.hasOwnProperty.call(auth.authorizedWorlds ?? {}, worldId)) {
    return fail("C4-D", "UNAUTHORIZED_ENVIRONMENT", "Agregar el mundo a plat01a.authorized.json vía PR.", ev);
  }
  let cur = ctx.dataPath;
  for (const seg of ["Data", "worlds", worldId]) {
    const next = path.join(cur, seg);
    let st;
    try {
      st = await env.fs.lstat(next);
    } catch (error) {
      return fail("C4-D", "WORLD_MISSING", `Crear/restaurar el mundo sintético en ${path.join(ctx.dataPath, "Data", "worlds", worldId)}.`, { ...ev, missing: next, error: error.code });
    }
    if (st.isSymbolicLink()) return fail("C4-D", "WORLD_REPARSE_POINT", "Eliminar el enlace/junction de la ruta del mundo (sin tocar el destino).", { ...ev, link: next });
    const realNext = await env.fs.realpath(next);
    const realCur = await env.fs.realpath(cur);
    if (!ops.same(realNext, path.join(realCur, seg))) return fail("C4-D", "WORLD_REPARSE_POINT", "La ruta del mundo atraviesa un reparse point.", { ...ev, segment: next, resolved: realNext });
    if (!st.isDirectory() && seg === worldId) return fail("C4-D", "WORLD_MISSING", "El mundo no es un directorio.", { ...ev, path: next });
    cur = next;
  }
  const worldReal = await env.fs.realpath(cur);
  const bound = ctx.authorizedWorldDirs?.[worldId];
  if (!bound || !ops.same(worldReal, bound)) {
    return fail("C4-D", "WORLD_REPARSE_POINT", "El directorio del mundo no es el vinculado en authorizedWorlds.", { ...ev, resolved: worldReal, bound: bound ?? null });
  }
  const sharing = [];
  for (const [id, d] of Object.entries(ctx.authorizedWorldDirs)) {
    if (id === worldId) continue;
    let real = d;
    try { real = await env.fs.realpath(d); } catch { /* inexistente: no comparte */ }
    if (ops.same(real, worldReal) || ops.same(d, worldReal)) sharing.push([id]);
  }
  if (sharing.length) return fail("C4-D", "WORLD_REPARSE_POINT", "Otro ID autorizado comparte el directorio.", { ...ev, sharedWith: sharing.map(([id]) => id) });
  ctx.worldDir = worldReal;
  ev.worldDir = worldReal;

  try {
    const meta = JSON.parse(String(await env.fs.readFile(path.join(worldReal, "world.json"))));
    ev.worldJsonId = meta?.id ?? null;
    if (meta?.id !== worldId) return fail("C4-D", "FOREIGN_WORLD", "world.json declara otro mundo; sin acciones.", ev);
  } catch (error) {
    return fail("C4-D", "WORLD_MISSING", "world.json ausente o ilegible.", { ...ev, error: error.code ?? error.message });
  }

  if (registry && (registry.state === "running" || registry.state === "incomplete")) {
    const args = parseFoundryArgs(registry.args ?? []);
    ev.registry = { pid: registry.pid, world: args.world ?? null };
    if (args.world !== worldId) return fail("C4-D", "FOREIGN_WORLD", "El proceso registrado usa otro mundo; sin acciones.", ev);
    if (!args.dataPath || !ops.same(args.dataPath, ctx.dataPath)) return fail("C4-D", "FOREIGN_WORLD", "El proceso registrado usa otro DataPath; sin acciones.", { ...ev, registryDataPath: args.dataPath ?? null });
  }
  return pass("C4-D", ev);
}

export function parseFoundryArgs(args) {
  const out = {};
  for (const a of args) {
    const m = /^--(dataPath|port|world)=(.*)$/.exec(String(a));
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function foundryArgs(ctx) {
  return [ctx.foundryMain, `--dataPath=${ctx.dataPath}`, `--port=${ctx.port}`, `--world=${ctx.worldId}`];
}
