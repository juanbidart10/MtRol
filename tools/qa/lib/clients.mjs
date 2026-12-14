// PLAT-01A — CDP (I7), sesiones por perfil (C6), preflight S1 (C2, C4-S1, C7–C10) y --unpause (§7).
import { pass, fail, blocked, skip } from "./report.mjs";
import { pathOps } from "./paths.mjs";
import { listenerOwners } from "./process.mjs";

// Lectura pura del estado del cliente. El Primary se calcula con el mismo criterio que
// authority-service.resolvePrimaryGM (GM activo de menor id, localeCompare).
export const SNAPSHOT_EXPR = `(() => {
  const base = { path: location.pathname, href: location.href, visibilityState: document.visibilityState };
  try {
    const g = globalThis.game;
    if (!g || !g.ready) return { ...base, ready: false };
    const users = Array.from(g.users ?? []);
    const activeGMIds = users.filter(u => u?.isGM === true && u?.active === true).map(u => String(u.id)).sort((a, b) => a.localeCompare(b));
    const fn = g.mtrol?.integration?.getPrimaryGMId;
    let resolverPrimaryId = null, resolverError = null;
    if (typeof fn === "function") { try { resolverPrimaryId = fn() ?? null; } catch (e) { resolverError = String(e); } }
    return { ...base, ready: true, userId: g.user?.id ?? null, isGM: g.user?.isGM ?? null,
      worldId: g.world?.id ?? null, generation: g.release?.generation ?? null, build: g.release?.build ?? null,
      activeGMIds, primaryId: activeGMIds[0] ?? null, resolverExposed: typeof fn === "function", resolverPrimaryId, resolverError,
      paused: typeof g.paused === "boolean" ? g.paused : null,
      sceneId: globalThis.canvas?.scene?.id ?? null,
      combat: g.combat ? { id: g.combat.id ?? null, round: g.combat.round ?? null, turn: g.combat.turn ?? null } : null };
  } catch (e) { return { ...base, ready: false, error: String(e) }; }
})()`;
export const UNPAUSE_EXPR = `(async () => { await game.togglePause(false, { broadcast: true }); return { paused: game.paused }; })()`;

const isLoopback = a => a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";

function userDataDirOf(args) {
  for (const a of args ?? []) {
    const m = /^--user-data-dir=(.*)$/.exec(String(a));
    if (m) return m[1].replace(/^"(.*)"$/, "$1");
  }
  return null;
}

// Adopta (o, en prepare, abre) el navegador del perfil. Devuelve { ok, code?, evidence }.
export async function adoptBrowser(env, ctx, profile, { allowLaunch }) {
  const ops = pathOps(env);
  let listeners = await env.proc.listeners(profile.cdpPort);
  let launched = false;
  if (!listeners.length && allowLaunch) {
    const url = `${ctx.origin}/game`;
    await env.proc.spawn(ctx.chromeExecutable, [`--user-data-dir=${profile.profileDir}`, `--remote-debugging-port=${profile.cdpPort}`, "--remote-debugging-address=127.0.0.1", "--no-first-run", "--no-default-browser-check", url], { detached: true });
    launched = true;
    const deadline = env.clock.now() + ctx.timeouts.readyTimeoutMs;
    while (!listeners.length && env.clock.now() < deadline) {
      await env.clock.sleep(ctx.timeouts.pollMs);
      listeners = await env.proc.listeners(profile.cdpPort);
    }
  }
  if (!listeners.length) {
    return { ok: false, status: "BLOCKED", code: "CDP_DOWN", action: allowLaunch ? "Chrome no abrió CDP: cerrar el Chrome de ese perfil y reintentar `prepare`." : "Ejecutar `plat01a prepare` (abre el perfil).", evidence: { cdpPort: profile.cdpPort, launched } };
  }
  const owners = listenerOwners(listeners);
  const foreign = action => ({ ok: false, status: "BLOCKED", code: "CDP_FOREIGN", action, evidence: { cdpPort: profile.cdpPort, owners, addresses: listeners.map(l => l.address) } });
  if (owners.length !== 1) return foreign("Varios procesos escuchan el puerto CDP; liberar el puerto.");
  if (!listeners.every(l => isLoopback(l.address))) return foreign("El puerto CDP no es sólo loopback; cerrar ese navegador.");
  const owner = await env.proc.getProcess(owners[0]);
  if (!owner || !owner.executable || !ops.same(owner.executable, ctx.chromeExecutable)) return foreign("El puerto CDP pertenece a otro ejecutable.");
  const udd = userDataDirOf(owner.args);
  let uddCanon = null;
  if (udd) { try { uddCanon = (await ops.canonical(udd)).path; } catch { uddCanon = null; } }
  if (!uddCanon || !ops.same(uddCanon, profile.profileDir)) return foreign("El puerto CDP es de otro perfil de Chrome.");
  return { ok: true, evidence: { cdpPort: profile.cdpPort, pid: owner.pid, launched } };
}

async function originTargets(env, ctx, port) {
  const all = await env.cdp.listTargets(port);
  const out = [];
  for (const t of all) {
    if (t?.type !== "page") continue;
    let u;
    try { u = new URL(t.url); } catch { continue; }
    if (u.origin !== ctx.origin) continue;
    let ws;
    try { ws = new URL(t.webSocketDebuggerUrl); } catch { continue; }
    if (!["127.0.0.1", "localhost"].includes(ws.hostname) || Number(ws.port) !== port) continue;
    out.push({ id: t.id, url: t.url, path: u.pathname, ws: t.webSocketDebuggerUrl });
  }
  return out;
}

async function snap(env, target) {
  try {
    return (await env.cdp.evaluate(target.ws, SNAPSHOT_EXPR)) ?? { ready: false };
  } catch (error) {
    return { ready: false, error: String(error?.message ?? error) };
  }
}

// C6 por perfil. Devuelve { session, status, code?, action?, evidence }.
export async function selectSession(env, ctx, profile, { allowNavigate, wait = true }) {
  let navigated = false;
  let deadline = env.clock.now() + ctx.timeouts.readyTimeoutMs;
  while (true) {
    const targets = await originTargets(env, ctx, profile.cdpPort);
    const games = targets.filter(t => t.path === "/game");
    const evaluated = [];
    for (const t of games) evaluated.push({ target: t, snap: await snap(env, t) });
    const valid = evaluated.filter(e => e.snap.ready && e.snap.userId === profile.expectedUserId);
    const wrong = evaluated.filter(e => e.snap.ready && e.snap.userId !== profile.expectedUserId);
    const notReady = evaluated.filter(e => !e.snap.ready);
    // Evidencia de mundo de TODAS las /game listas (incluidas duplicadas y de otro usuario).
    const observed = evaluated.filter(e => e.snap.ready).map(e => ({ tab: e.target.id, userId: e.snap.userId ?? null, worldId: e.snap.worldId ?? null }));
    const ev = { tabs: targets.map(t => ({ id: t.id, path: t.path })), navigated, observed };
    const alien = observed.filter(o => o.worldId && o.worldId !== ctx.worldId);
    if (alien.length) {
      const chosen = valid[0] ?? evaluated.find(e => e.snap.ready);
      return { status: "FAIL", code: "FOREIGN_WORLD", action: "Una pestaña del origin muestra otro mundo; sin acciones.", observed, session: chosen ? { target: chosen.target, snap: chosen.snap } : null, evidence: { ...ev, foreign: alien } };
    }
    if (valid.length) {
      const [chosen, ...dups] = valid;
      return { status: "PASS", observed, session: { target: chosen.target, snap: chosen.snap }, evidence: { ...ev, selected: chosen.target.id, duplicate: dups.map(d => d.target.id) } };
    }
    if (wrong.length && !notReady.length) {
      return { status: "FAIL", code: "IDENTITY_MISMATCH", observed, action: "La sesión del perfil es de otro usuario; cerrar sesión e ingresar con el usuario esperado.", session: { target: wrong[0].target, snap: wrong[0].snap }, evidence: { ...ev, userId: wrong[0].snap.userId } };
    }
    if (notReady.length && wait && env.clock.now() < deadline) {
      await env.clock.sleep(ctx.timeouts.pollMs);
      continue;
    }
    if (allowNavigate && !navigated && !wrong.length) {
      // Sólo una pestaña del origen, nunca una /game válida (no hay ninguna en este punto).
      const candidate = targets.find(t => t.path !== "/game") ?? notReady[0]?.target ?? null;
      const url = `${ctx.origin}/game`;
      if (candidate) await env.cdp.navigate(candidate.ws, url);
      else await env.cdp.newTarget(profile.cdpPort, url);
      navigated = true;
      deadline = env.clock.now() + ctx.timeouts.readyTimeoutMs;
      await env.clock.sleep(ctx.timeouts.pollMs);
      continue;
    }
    if (targets.some(t => t.path === "/join" || t.path === "/auth")) {
      return { status: "BLOCKED", code: "AUTH_REQUIRED", action: `Iniciar sesión manualmente en el perfil ${profile.name} y re-ejecutar.`, evidence: ev };
    }
    if (notReady.length) return { status: "BLOCKED", code: "SESSION_NOT_READY", action: "La pestaña /game no terminó de cargar; re-ejecutar.", evidence: ev };
    if (!targets.length) return { status: "BLOCKED", code: "NO_SESSION", action: "Sin pestañas del origin: ejecutar `plat01a prepare`.", evidence: ev };
    return { status: "BLOCKED", code: "AUTH_REQUIRED", action: `Iniciar sesión en el perfil ${profile.name}.`, evidence: ev };
  }
}

export function clientRow(profile, session) {
  const s = session?.snap ?? {};
  return {
    profile: profile.name, cdpPort: profile.cdpPort, userId: s.userId ?? null, url: session?.target?.url ?? null,
    ready: s.ready === true, worldId: s.worldId ?? null, primaryId: s.primaryId ?? null, paused: s.paused ?? null,
    sceneId: s.sceneId ?? null, visibilityState: s.visibilityState ?? null, combat: s.combat ?? null
  };
}

// C6–C10 + C2 + C4-S1 a partir de las sesiones. results: [{ profile, adopt, sel }]
export function evaluateS1(ctx, results) {
  const checks = [];
  const blockersC6 = [];
  for (const r of results) {
    if (!r.adopt.ok) blockersC6.push({ code: r.adopt.code, profile: r.profile.name, action: r.adopt.action, status: r.adopt.status });
    else if (r.sel.status !== "PASS") blockersC6.push({ code: r.sel.code, profile: r.profile.name, action: r.sel.action, status: r.sel.status });
  }
  const c6ev = Object.fromEntries(results.map(r => [r.profile.name, r.adopt.ok ? r.sel.evidence : r.adopt.evidence]));
  const c6fail = blockersC6.some(b => b.status === "FAIL");
  checks.push(blockersC6.length
    ? (c6fail ? fail : blocked)("C6", blockersC6[0].code, blockersC6[0].action, c6ev, blockersC6.map(({ status, ...b }) => b))
    : pass("C6", c6ev));

  const sessions = results.filter(r => r.adopt.ok && r.sel.session?.snap?.ready).map(r => ({ profile: r.profile, snap: r.sel.session.snap, status: r.sel.status }));
  const verified = sessions.filter(s => s.status === "PASS");
  const authBlock = (id, code = "AUTH_REQUIRED") => blocked(id, code, "Sin cliente autenticado verificable; ver C6.", { clients: verified.length });

  // C2 versión
  if (!verified.length) checks.push(authBlock("C2"));
  else {
    const bad = verified.filter(s => s.snap.generation !== ctx.config.expected.generation || s.snap.build !== ctx.config.expected.build);
    const ev = { clients: verified.map(s => ({ profile: s.profile.name, generation: s.snap.generation, build: s.snap.build })) };
    if (verified.some(s => s.snap.generation == null || s.snap.build == null)) checks.push(blocked("C2", "NO_EVIDENCE", "game.release sin generation/build.", ev));
    else checks.push(bad.length ? fail("C2", "VERSION_MISMATCH", `Usar Foundry ${ctx.config.expected.generation}.${ctx.config.expected.build}.`, ev) : pass("C2", ev));
  }

  // C4-S1 mundo (cualquier sesión, incluso de identidad errónea, aporta evidencia de mundo ajeno)
  const observedAll = results.flatMap(r => (r.sel?.observed ?? []).map(o => ({ profile: r.profile.name, ...o })));
  const worldEv = { clients: sessions.map(s => ({ profile: s.profile.name, worldId: s.snap.worldId })), observed: observedAll };
  if (observedAll.some(o => o.worldId && o.worldId !== ctx.worldId) || sessions.some(s => s.snap.worldId && s.snap.worldId !== ctx.worldId)) {
    checks.push(fail("C4-S1", "FOREIGN_WORLD", "Un cliente está en otro mundo; sin acciones.", worldEv));
  }
  else if (!verified.length) checks.push(authBlock("C4-S1"));
  else if (verified.some(s => !s.snap.worldId)) checks.push(blocked("C4-S1", "NO_EVIDENCE", "game.world.id ausente.", worldEv));
  else checks.push(pass("C4-S1", worldEv));

  // C7 identidad
  const idBlockers = [];
  for (const r of results) {
    const s = sessions.find(x => x.profile === r.profile);
    if (!s) { idBlockers.push({ code: "AUTH_REQUIRED", profile: r.profile.name, action: "Sin sesión verificada para el perfil.", status: "BLOCKED" }); continue; }
    if (s.snap.userId !== r.profile.expectedUserId) idBlockers.push({ code: "IDENTITY_MISMATCH", profile: r.profile.name, action: "Usuario distinto del esperado.", status: "FAIL" });
    else if ((r.profile.role === "gm") !== (s.snap.isGM === true)) idBlockers.push({ code: "IDENTITY_MISMATCH", profile: r.profile.name, action: `Rol esperado ${r.profile.role}.`, status: "FAIL" });
  }
  const ids = sessions.map(s => s.snap.userId);
  if (new Set(ids).size !== ids.length) idBlockers.push({ code: "DUPLICATE_USER", action: "Dos perfiles con el mismo usuario.", status: "FAIL" });
  const worlds = new Set(sessions.map(s => s.snap.worldId));
  if (worlds.size > 1) idBlockers.push({ code: "FOREIGN_WORLD", action: "Clientes en mundos distintos.", status: "FAIL" });
  const c7ev = { clients: sessions.map(s => ({ profile: s.profile.name, userId: s.snap.userId, isGM: s.snap.isGM })) };
  checks.push(idBlockers.length
    ? (idBlockers.some(b => b.status === "FAIL") ? fail : blocked)("C7", idBlockers.find(b => b.status === "FAIL")?.code ?? idBlockers[0].code, idBlockers[0].action, c7ev, idBlockers.map(({ status, ...b }) => b))
    : pass("C7", c7ev));

  // C8 Primary
  if (!verified.length) checks.push(authBlock("C8"));
  else {
    const prim = verified.map(s => ({ profile: s.profile.name, primaryId: s.snap.primaryId, resolverExposed: s.snap.resolverExposed, resolverPrimaryId: s.snap.resolverPrimaryId, resolverError: s.snap.resolverError ?? null }));
    const values = new Set(prim.map(p => p.primaryId));
    const resolverBad = prim.filter(p => p.resolverExposed && (p.resolverError || p.resolverPrimaryId !== p.primaryId));
    const ev = { clients: prim };
    if (prim.some(p => !p.primaryId)) checks.push(blocked("C8", "PRIMARY_INACTIVE", "No hay GM activo; abrir un perfil GM.", ev));
    else if (values.size !== 1 || resolverBad.length) checks.push(fail("C8", "PRIMARY_DIVERGENT", "Los clientes no coinciden en el Primary (o el resolver MTROL difiere).", ev));
    else checks.push(pass("C8", { primaryId: [...values][0], ...ev }));
  }

  // C9 pausa
  if (!verified.length) checks.push(authBlock("C9"));
  else {
    const ev = { clients: verified.map(s => ({ profile: s.profile.name, paused: s.snap.paused })) };
    if (verified.some(s => typeof s.snap.paused !== "boolean")) checks.push(blocked("C9", "NO_EVIDENCE", "game.paused ilegible.", ev));
    else if (verified.some(s => s.snap.paused)) checks.push(blocked("C9", "PAUSED", "`plat01a prepare --unpause` o despausar manualmente.", ev));
    else checks.push(pass("C9", ev));
  }

  // C10 escena (combate y visibilidad sólo se reportan)
  if (!verified.length) checks.push(authBlock("C10"));
  else {
    const ev = { expectedSceneId: ctx.config.expectedSceneId, clients: verified.map(s => ({ profile: s.profile.name, sceneId: s.snap.sceneId, visibilityState: s.snap.visibilityState, combat: s.snap.combat })) };
    if (verified.some(s => !s.snap.sceneId)) checks.push(blocked("C10", "NO_EVIDENCE", "Sin escena visible en algún cliente.", ev));
    else if (verified.some(s => s.snap.sceneId !== ctx.config.expectedSceneId)) checks.push(blocked("C10", "SCENE_MISMATCH", "Activar/ver la escena esperada en todos los clientes.", ev));
    else checks.push(pass("C10", ev));
  }
  return checks;
}

export function s1Skips(reason) {
  return ["C2", "C4-S1", "C6", "C7", "C8", "C9", "C10"].map(id => skip(id, reason));
}

// Recolecta sesiones de todos los perfiles.
export async function collectClients(env, ctx, { allowLaunch, allowNavigate, wait = true }) {
  const results = [];
  for (const profile of ctx.profiles) {
    const adopt = await adoptBrowser(env, ctx, profile, { allowLaunch });
    const sel = adopt.ok ? await selectSession(env, ctx, profile, { allowNavigate, wait }) : null;
    results.push({ profile, adopt, sel });
  }
  return results;
}

export const foreignIn = (ctx, results) => results.some(r => (r.sel?.observed ?? []).some(o => o.worldId && o.worldId !== ctx.worldId));

// prepare: primero lectura pura de todos los perfiles (sin abrir ni navegar). Si algún cliente ya
// muestra un mundo ajeno → sin acciones (I2). Sólo después se abren/navegan los perfiles sin sesión
// válida, uno por uno, deteniéndose ante el primer mundo ajeno observado.
export async function prepareClients(env, ctx) {
  const results = await collectClients(env, ctx, { allowLaunch: false, allowNavigate: false });
  if (foreignIn(ctx, results)) return results;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.adopt.ok && r.sel?.status === "PASS") continue;
    if (!r.adopt.ok && r.adopt.code !== "CDP_DOWN") continue; // CDP ajeno: no se toca
    if (r.sel?.status === "FAIL") continue; // identidad errónea: no se navega
    const adopt = await adoptBrowser(env, ctx, r.profile, { allowLaunch: true });
    const sel = adopt.ok ? await selectSession(env, ctx, r.profile, { allowNavigate: true }) : null;
    results[i] = { profile: r.profile, adopt, sel };
    if (foreignIn(ctx, results)) break;
  }
  return results;
}

// §7: una única llamada desde el Primary, revalidando antes C4/C7/C8; sin reintento.
export async function unpause(env, ctx, results, checks) {
  const byId = Object.fromEntries(checks.map(c => [c.id, c]));
  const required = ["C0", "C1", "C2", "C3-D", "C3-H", "C4-D", "C4-S0", "C4-S1", "C5", "C6", "C7", "C8", "C10"];
  const notPass = required.filter(id => byId[id]?.status !== "PASS");
  if (notPass.length) return blocked("UNPAUSE", "NO_EVIDENCE", "Precondiciones de --unpause sin PASS.", { notPass });
  if (byId.C9?.status === "PASS") return pass("UNPAUSE", { note: "ya despausado; sin operación" });
  const primaryId = byId.C8.evidence.primaryId;
  const primary = results.find(r => r.sel?.session?.snap?.userId === primaryId);
  if (!primary) return blocked("UNPAUSE", "NO_EVIDENCE", "El Primary no es uno de los perfiles verificados.", { primaryId });
  const fresh = await snap(env, primary.sel.session.target);
  if (!fresh.ready || fresh.worldId !== ctx.worldId || fresh.userId !== primaryId || fresh.primaryId !== primaryId || fresh.isGM !== true ||
      (fresh.resolverExposed && fresh.resolverPrimaryId !== primaryId)) {
    return blocked("UNPAUSE", "NO_EVIDENCE", "La revalidación del Primary (C4/C7/C8) cambió; no se despausa.", { primaryId, fresh: { worldId: fresh.worldId, userId: fresh.userId, primaryId: fresh.primaryId } });
  }
  try {
    await env.cdp.evaluate(primary.sel.session.target.ws, UNPAUSE_EXPR);
  } catch (error) {
    return blocked("UNPAUSE", "UNPAUSE_UNCONFIRMED", "Resultado ambiguo; verificar manualmente (no se reintenta).", { error: String(error?.message ?? error) });
  }
  const deadline = env.clock.now() + ctx.timeouts.confirmTimeoutMs;
  const verified = results.filter(r => r.sel?.status === "PASS");
  while (true) {
    const states = [];
    for (const r of verified) states.push({ profile: r.profile.name, paused: (await snap(env, r.sel.session.target)).paused ?? null });
    if (states.every(s => s.paused === false)) return pass("UNPAUSE", { primaryId, clients: states });
    if (env.clock.now() >= deadline) return blocked("UNPAUSE", "UNPAUSE_UNCONFIRMED", "No se confirmó la despausa en todos los clientes; verificar manualmente (no se reintenta).", { clients: states });
    await env.clock.sleep(ctx.timeouts.pollMs);
  }
}
