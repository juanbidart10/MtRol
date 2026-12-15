// PLAT-01B — escenario de movimiento R12 reproducible (contrato docs/briefs/wave2-plat01b-movement-r12.md R3).
// Reutiliza PLAT-01A (config, lock, prepare, CDP, adopción, informe). Único autor de efectos de juego: P1.
import { buildReport, aggregate, collectBlockers, check, pass } from "./report.mjs";
import { evaluateConfig } from "./config.mjs";
import { acquireLock } from "./process.mjs";
import { runCommand } from "./harness.mjs";
import { collectClients, adoptBrowser } from "./clients.mjs";

export const SCHEMA = "plat01b/1";
export const SCENARIO_ID = "movement-r12";
// Valores fijos del contrato (§2, §3.1): no configurables.
export const MOVER_PROFILE = "P1";
export const ACTOR_NAME = "Runtime A";
export const ALLOWANCE = 2;
export const ORIGIN_X = 800;
export const TRACE_TAG = "[MTROL][MOVEMENT-TRACE]";
const VIS_BINDING = "__plat01bVisibility";
const SCENARIO_KEYS = ["originY", "stepTimeoutMs"];
const TERMINAL = new Set(["completed", "failed"]);
const STEP_IDS = ["F", "B", "M1", "M2", "M3", "V"];

// Estado de cada código (§4/§5): FAIL = defecto o fixture inválido; BLOCKED = no concluyente o requiere persona.
const FAIL_CODES = new Set(["FIXTURE_INVALID", "MOVE_DIVERGENT", "MOVE_NOT_REJECTED", "RECOVERY_REQUIRED"]);
// Códigos cuya resolución exige una acción humana (métricas §6.6). El resto de los bloqueos son evidencia
// no concluyente o defectos y se reportan en metrics.blockingCodes, no como intervenciones.
const HUMAN_CODES = new Set(["FIXTURE_NOT_READY", "FIXTURE_INVALID", "AUTH_REQUIRED", "PAUSED", "LOCK_UNREADABLE", "RECOVERY_REQUIRED",
  "CLEANUP_UNCONFIRMED", "SCENE_MISMATCH", "PRIMARY_INACTIVE", "CDP_FOREIGN", "CDP_DOWN", "IDENTITY_MISMATCH", "SERVER_RUNNING", "NO_SESSION"]);
const PROFILE_COUNT = 5;

class StepAbort extends Error {
  constructor(code, action, evidence = {}, status = null) {
    super(code);
    this.code = code;
    this.action = action;
    this.evidence = evidence;
    this.status = status ?? (FAIL_CODES.has(code) ? "FAIL" : "BLOCKED");
  }
}
const abort = (code, action, evidence, status) => { throw new StepAbort(code, action, evidence, status); };

const isMover = p => String(p?.name ?? "").toLowerCase() === MOVER_PROFILE.toLowerCase();

// §3.1: bloque scenarios.movementR12 = { originY, stepTimeoutMs }. Cualquier otra clave (allowance, actorName,
// originX, mover…) es un intento de cambiar valores fijos → FIXTURE_INVALID.
export function validateScenarioConfig(config) {
  const errors = [];
  const block = config?.scenarios?.movementR12;
  if (!block || typeof block !== "object" || Array.isArray(block)) errors.push("scenarios.movementR12: objeto requerido");
  else {
    for (const k of Object.keys(block)) if (!SCENARIO_KEYS.includes(k)) errors.push(`scenarios.movementR12.${k}: no configurable (valor fijo del contrato)`);
    if (!Number.isInteger(block.originY) || block.originY < 0) errors.push("scenarios.movementR12.originY: entero ≥ 0");
    if (!Number.isInteger(block.stepTimeoutMs) || block.stepTimeoutMs <= 0) errors.push("scenarios.movementR12.stepTimeoutMs: entero positivo");
  }
  const profiles = Array.isArray(config?.profiles) ? config.profiles : [];
  if (profiles.length !== PROFILE_COUNT) errors.push(`profiles: exactamente ${PROFILE_COUNT} identidades requeridas (Gm-A, Gm-B, P1, P2, P3)`);
  if (profiles.filter(p => p?.role === "gm").length < 1) errors.push("profiles: al menos un GM");
  const movers = profiles.filter(isMover);
  if (movers.length !== 1) errors.push(`perfil ${MOVER_PROFILE}: exactamente uno requerido`);
  else if (movers[0].role !== "player") errors.push(`perfil ${MOVER_PROFILE}: role debe ser player (un GM no puede ser el mover)`);
  return { errors, cfg: errors.length ? null : { originX: ORIGIN_X, originY: block.originY, stepTimeoutMs: block.stepTimeoutMs } };
}

// ---------- Expresiones de cliente ----------
// Lectura pura del estado del escenario en un cliente (mismo criterio de Primary que PLAT-01A).
export function scenarioSnapshotExpr({ sceneId, moverUserId }) {
  const P = JSON.stringify({ sceneId, moverUserId, actorName: ACTOR_NAME });
  return `(() => { const __plat01bScenario = ${P};
  const P = __plat01bScenario;
  const out = { visibilityState: document.visibilityState };
  try {
    const g = globalThis.game;
    if (!g || !g.ready) return { ...out, ready: false };
    const activeGMIds = Array.from(g.users ?? []).filter(u => u?.isGM === true && u?.active === true).map(u => String(u.id)).sort((a, b) => a.localeCompare(b));
    Object.assign(out, { ready: true, userId: g.user?.id ?? null, isGM: g.user?.isGM ?? null, worldId: g.world?.id ?? null,
      activeGMIds, primaryId: activeGMIds[0] ?? null, paused: typeof g.paused === "boolean" ? g.paused : null,
      viewedSceneId: globalThis.canvas?.scene?.id ?? null });
    const scene = g.scenes?.get?.(P.sceneId) ?? null;
    const d = scene?.dimensions ?? {};
    out.scene = scene ? { id: scene.id, gridSize: Number(scene.grid?.size ?? 0), rect: { x: d.sceneX ?? null, y: d.sceneY ?? null, width: d.sceneWidth ?? null, height: d.sceneHeight ?? null } } : null;
    const actors = Array.from(g.actors ?? []).filter(a => a?.name === P.actorName);
    out.actorCount = actors.length;
    const actor = actors.length === 1 ? actors[0] : null;
    const mover = g.users?.get?.(P.moverUserId) ?? null;
    out.actor = actor ? { id: actor.id, moverIsOwner: mover ? actor.testUserPermission(mover, "OWNER") === true : null } : null;
    const tokens = scene && actor ? Array.from(scene.tokens ?? []).filter(t => t?.actorId === actor.id) : [];
    out.tokenCount = tokens.length;
    const token = tokens.length === 1 ? tokens[0] : null;
    out.token = token ? { id: token.id, uuid: token.uuid, sourceX: token._source?.x ?? null, sourceY: token._source?.y ?? null, preparedX: token.x ?? null, preparedY: token.y ?? null } : null;
    if (token && out.scene.gridSize > 0) {
      const tx = token._source.x + out.scene.gridSize, ty = token._source.y;
      out.cell = { x: tx, y: ty, occupied: Array.from(scene.tokens ?? []).some(o => o.id !== token.id && o._source?.x === tx && o._source?.y === ty) };
    }
    const c = g.combat ?? null;
    if (c) {
      const combatants = token ? Array.from(c.combatants ?? []).filter(x => x?.tokenId === token.id) : [];
      const cb = combatants.length === 1 ? combatants[0] : null;
      out.combat = { id: c.id ?? null, sceneId: c.scene?.id ?? null, active: c.active === true, round: Number(c.round), turn: Number(c.turn),
        currentCombatantId: c.combatant?.id ?? null, combatantCount: combatants.length, combatantId: cb?.id ?? null,
        turnState: cb ? (cb.flags?.mtrol?.turnState ?? null) : null, grantedMovement: cb ? (cb.flags?.mtrol?.grantedMovement ?? null) : null,
        receipts: (() => {
          // Ilegible (null) ≠ vacío ([]): sin runtime o sin receipts aún = vacío; fuente presente pero no objeto,
          // o entradas sin transactionId legible = ilegible. Se valida ANTES de normalizar.
          const rt = c.flags?.mtrol?.runtime;
          if (rt == null) return [];
          if (typeof rt !== "object") return null;
          const src = rt.receipts;
          if (src === undefined) return [];
          if (!src || typeof src !== "object" || Array.isArray(src)) return null;
          const out = [];
          for (const r of Object.values(src)) {
            if (!r || typeof r !== "object" || typeof r.transactionId !== "string" || !r.transactionId) return null;
            out.push({ transactionId: r.transactionId, command: r.command ?? null, status: r.status ?? null });
          }
          return out;
        })() };
    } else out.combat = null;
    return out;
  } catch (e) { return { ...out, ready: false, error: String(e) }; }
})()`;
}

// Único efecto de juego (M1–M3): TokenDocument.update de P1 con su sesión.
export function moveExpr({ sceneId, tokenId, x }) {
  const P = JSON.stringify({ sceneId, tokenId, x });
  return `(async () => { const __plat01bMove = ${P};
  const t = game.scenes?.get?.(__plat01bMove.sceneId)?.tokens?.get?.(__plat01bMove.tokenId);
  if (!t) return { called: false, reason: "NO_TOKEN" };
  const r = await t.update({ x: __plat01bMove.x });
  return { called: true, updated: r != null };
})()`;
}

export const TRACE_READ_EXPR = `(() => { const __plat01bTraceRead = true;
  const d = globalThis.CONFIG?.debug;
  return d && Object.prototype.hasOwnProperty.call(d, "mtrolMovementTrace") ? { had: true, value: d.mtrolMovementTrace } : { had: false };
})()`;
const validTraceState = v => !!v && typeof v === "object" && (v.had === false ? Object.keys(v).length === 1 : v.had === true && "value" in v);
export const TRACE_ON_EXPR = `(() => { const __plat01bTraceOn = true;
  globalThis.CONFIG.debug ??= {};
  const prev = Object.prototype.hasOwnProperty.call(CONFIG.debug, "mtrolMovementTrace") ? { had: true, value: CONFIG.debug.mtrolMovementTrace } : { had: false };
  CONFIG.debug.mtrolMovementTrace = true;
  return prev;
})()`;
export const traceRestoreExpr = prev => `(() => { const __plat01bTraceRestore = ${JSON.stringify(prev ?? { had: false })};
  if (__plat01bTraceRestore.had) CONFIG.debug.mtrolMovementTrace = __plat01bTraceRestore.value; else delete CONFIG.debug.mtrolMovementTrace;
  return true;
})()`;
export const VIS_ON_EXPR = `(() => { const __plat01bVisOn = true;
  const h = () => globalThis.${VIS_BINDING}(document.visibilityState);
  globalThis.__plat01bVisHandler = h;
  document.addEventListener("visibilitychange", h);
  return document.visibilityState;
})()`;
const BINDING_PROBE = "__plat01bProbe__";
export const BINDING_PROBE_EXPR = `(() => { const __plat01bBindingProbe = true;
  try { if (typeof globalThis.${VIS_BINDING} === "function") globalThis.${VIS_BINDING}("${BINDING_PROBE}"); } catch {}
  return true;
})()`;
export const VIS_STATE_EXPR = `(() => { const __plat01bVisState = true; return { handler: typeof globalThis.__plat01bVisHandler === "function" }; })()`;
export const VIS_OFF_EXPR = `(() => { const __plat01bVisOff = true;
  if (globalThis.__plat01bVisHandler) document.removeEventListener("visibilitychange", globalThis.__plat01bVisHandler);
  delete globalThis.__plat01bVisHandler;
  return true;
})()`;

// ---------- Instrumentación local (I5′): traza + consola + visibilidad, restaurada en finally ----------
class Instruments {
  constructor(env) {
    this.env = env;
    this.traces = [];
    this.visibility = [];
    this.sessions = [];
    this.restores = [];
    this.errors = [];
    this.seq = 0;
    this.probes = 0;
    this.probeWaitMs = 500;
  }
  mark() { return this.seq; }
  async attachTrace(profile, ws) {
    const s = await this.env.cdp.openSession(ws);
    this.sessions.push(s);
    s.on("Runtime.consoleAPICalled", p => {
      const args = p?.args ?? [];
      if (args[0]?.value !== TRACE_TAG) return;
      let record;
      try { record = JSON.parse(String(args[1]?.value)); } catch { return; }
      this.traces.push({ seq: ++this.seq, profile, at: this.env.clock.now(), record });
    });
    await s.send("Runtime.enable");
    // La restauración se registra con el valor previo leído ANTES de mutar: un TRACE_ON sin ACK igual se revierte.
    const prev = await s.evaluate(TRACE_READ_EXPR);
    if (!validTraceState(prev)) throw new Error(`lectura previa de traza ilegible en ${profile}; no se muta`);
    // Verificación por estado (no por la respuesta): el valor leído después debe ser exactamente el previo.
    this.restores.push({ what: `trace@${profile}`, run: () => s.evaluate(traceRestoreExpr(prev)),
      verify: async () => { const now = await s.evaluate(TRACE_READ_EXPR); return validTraceState(now) && JSON.stringify(now) === JSON.stringify(prev) ? null : { expected: prev, observed: now ?? null }; } });
    await s.evaluate(TRACE_ON_EXPR);
  }
  async attachVisibility(profile, ws) {
    const s = await this.env.cdp.openSession(ws);
    this.sessions.push(s);
    s.on("Runtime.bindingCalled", p => {
      if (p?.name !== VIS_BINDING) return;
      if (p.payload === BINDING_PROBE) { this.probes++; return; }
      this.visibility.push({ seq: ++this.seq, at: new Date(this.env.clock.now()).toISOString(), state: String(p.payload) });
    });
    await s.send("Runtime.enable");
    // Binding propio: se confirma retirado sondeándolo; una notificación posterior prueba que sigue activo.
    this.restores.push({ what: `binding@${profile}`, run: () => s.send("Runtime.removeBinding", { name: VIS_BINDING }),
      verify: async () => {
        const before = this.probes;
        const ran = await s.evaluate(BINDING_PROBE_EXPR);
        if (ran !== true) return { observed: "sondeo sin evidencia de ejecución" };
        await this.env.clock.sleep(this.probeWaitMs);
        return this.probes === before ? null : { observed: "binding activo tras removeBinding" };
      } });
    await s.send("Runtime.addBinding", { name: VIS_BINDING });
    this.restores.push({ what: `visibility@${profile}`, run: () => s.evaluate(VIS_OFF_EXPR),
      verify: async () => { const st = await s.evaluate(VIS_STATE_EXPR); return st && st.handler === false ? null : { observed: st ?? null }; } });
    const initial = await s.evaluate(VIS_ON_EXPR);
    // Control positivo: el sondeo debe ejecutarse y producir una notificación; si no, el sondeo posterior
    // (binding retirado) no probaría nada.
    const before = this.probes;
    const ran = await s.evaluate(BINDING_PROBE_EXPR);
    await this.env.clock.sleep(this.probeWaitMs);
    if (ran !== true || this.probes === before) throw new Error("binding de visibilidad sin evidencia de funcionamiento");
    this.visibility.push({ seq: ++this.seq, at: new Date(this.env.clock.now()).toISOString(), state: String(initial), initial: true });
    return initial;
  }
  visibleSince(mark) { return this.visibility.filter(v => v.seq > mark && v.state !== "hidden"); }
  tracesSince(mark) { return this.traces.filter(t => t.seq > mark); }
  async restore() {
    let ok = true;
    for (const r of this.restores.splice(0).reverse()) {
      try { await r.run(); } catch (error) { ok = false; this.errors.push({ what: r.what, error: String(error?.message ?? error) }); }
      if (!r.verify) continue;
      try {
        const bad = await r.verify();
        if (bad) { ok = false; this.errors.push({ what: r.what, error: "estado no restaurado", ...bad }); }
      } catch (error) { ok = false; this.errors.push({ what: r.what, error: `verificación ilegible: ${String(error?.message ?? error)}` }); }
    }
    for (const s of this.sessions.splice(0)) { try { s.close(); } catch { /* */ } }
    return ok;
  }
}

// ---------- Lecturas ----------
async function readClient(env, client, expr) {
  try {
    return (await env.cdp.evaluate(client.ws, expr)) ?? { ready: false };
  } catch (error) {
    return { ready: false, error: String(error?.message ?? error) };
  }
}
async function readAll(env, run) {
  const out = {};
  for (const c of run.clients) out[c.profile] = await readClient(env, c, run.snapExpr);
  return out;
}
const ts = s => s?.combat?.turnState ?? null;
const hasGrant = g => {
  if (g == null) return false;
  if (typeof g === "object" && g.version === 2 && g.grants && typeof g.grants === "object") return Object.keys(g.grants).length > 0;
  return true;
};
const balanceOf = s => {
  const t = ts(s);
  if (!t) return null;
  return { base: t.baseMovementRemaining ?? null, extra: t.extraMovementRemaining ?? null, spent: t.movementSpent ?? null, granted: hasGrant(s?.combat?.grantedMovement) };
};
const clientRows = snaps => Object.entries(snaps).map(([profile, s]) => ({
  profile, sourceX: s?.token?.sourceX ?? null, sourceY: s?.token?.sourceY ?? null, preparedX: s?.token?.preparedX ?? null,
  preparedY: s?.token?.preparedY ?? null, movementSpent: ts(s)?.movementSpent ?? null, visibilityState: s?.visibilityState ?? null
}));
const receiptsOf = s => s?.combat?.receipts ?? null;
const movementReceipts = list => (list ?? []).filter(r => String(r.command ?? "").startsWith("movement."));
function delta(baseIds, list) {
  return (list ?? []).filter(r => !baseIds.has(r.transactionId)).map(r => ({ transactionId: r.transactionId, command: r.command, status: r.status }));
}

// ---------- Fixture (F) ----------
function verifyFixture(run, snaps) {
  const { cfg, ctx } = run;
  const p1 = snaps[run.mover.profile];
  const pr = snaps[run.primary.profile];
  const both = [["P1", p1], ["Primary", pr]];
  for (const [who, s] of both) {
    if (!s?.ready) abort("FIXTURE_NOT_READY", `Cliente ${who} sin sesión lista.`, { who, error: s?.error ?? null });
    if (s.actorCount !== 1) abort("FIXTURE_INVALID", `Debe existir exactamente 1 actor "${ACTOR_NAME}".`, { who, actorCount: s.actorCount });
    if (!s.scene) abort("FIXTURE_NOT_READY", "La escena esperada no existe.", { who, sceneId: ctx.config.expectedSceneId });
    if (s.tokenCount !== 1) abort("FIXTURE_INVALID", `Debe haber exactamente 1 token de "${ACTOR_NAME}" en la escena esperada.`, { who, tokenCount: s.tokenCount });
    if (!s.combat) abort("FIXTURE_NOT_READY", "Iniciar el combate en la escena esperada.", { who, field: "combat" });
    if (s.combat.combatantCount !== 1) abort("FIXTURE_INVALID", `El token de "${ACTOR_NAME}" debe tener exactamente 1 combatiente.`, { who, combatantCount: s.combat.combatantCount });
  }
  if (p1.isGM !== false) abort("FIXTURE_INVALID", `El mover ${MOVER_PROFILE} debe ser jugador (isGM === false).`, { isGM: p1.isGM });
  // Identidades fijadas (I8): cada cliente es el usuario verificado de su perfil; Primary = GM activo.
  for (const c of run.clients) {
    const s = snaps[c.profile];
    if (s?.userId !== c.expectedUserId) abort("BINDING_DRIFT", `La sesión del perfil ${c.profile} no es el usuario verificado.`, { profile: c.profile, userId: s?.userId ?? null, expected: c.expectedUserId });
    if (s?.worldId !== ctx.worldId) abort("BINDING_DRIFT", "Mundo ajeno: sin efectos (I2/I8).", { profile: c.profile, worldId: s?.worldId ?? null }, "FAIL");
  }
  if (pr.isGM !== true || pr.userId !== run.primaryId) abort("BINDING_DRIFT", "El Primary no es un GM verificado.", { userId: pr.userId, isGM: pr.isGM });
  const need = (cond, field, action, ev = {}) => { if (!cond) abort("FIXTURE_NOT_READY", action, { field, ...ev }); };
  for (const [who, s] of both) {
    const c = s.combat;
    need(s.viewedSceneId === ctx.config.expectedSceneId, "viewedSceneId", "Ver la escena esperada en P1 y en el Primary.", { who, viewedSceneId: s.viewedSceneId });
    need(c.active === true && c.sceneId === ctx.config.expectedSceneId, "combat", "Activar el combate de la escena esperada.", { who, combat: { id: c.id, sceneId: c.sceneId, active: c.active } });
    need(c.currentCombatantId === c.combatantId, "combat.combatant", `Poner el turno en el combatiente de "${ACTOR_NAME}".`, { who, current: c.currentCombatantId, expected: c.combatantId });
    need(s.actor.moverIsOwner === true, "actor.ownership", `Dar a ${MOVER_PROFILE} permiso Owner sobre "${ACTOR_NAME}".`, { who });
    need(s.token.sourceX === cfg.originX && s.token.sourceY === cfg.originY, "token._source", `Ubicar el token en (${cfg.originX}, ${cfg.originY}).`, { who, sourceX: s.token.sourceX, sourceY: s.token.sourceY });
    const b = balanceOf(s);
    need(b && b.spent === 0 && b.base === ALLOWANCE && b.extra === 0 && !b.granted, "flags.mtrol.turnState",
      `Resetear el turno: movementSpent 0, baseMovementRemaining ${ALLOWANCE}, extraMovementRemaining 0, sin grantedMovement.`, { who, balance: b });
    const g = s.scene.gridSize, r = s.scene.rect;
    const inside = g > 0 && r.x != null && r.width != null && s.cell && s.cell.x >= r.x && s.cell.x + g <= r.x + r.width && s.cell.y >= r.y && s.cell.y + g <= r.y + r.height;
    need(inside && s.cell && !s.cell.occupied, "cell", "Liberar la celda +g (y debe estar dentro de la escena).", { who, cell: s.cell ?? null, rect: r, gridSize: g });
  }
  const sameKeys = [["token.id", s => s.token.id], ["actor.id", s => s.actor.id], ["combat.id", s => s.combat.id], ["combatantId", s => s.combat.combatantId],
    ["round", s => s.combat.round], ["turn", s => s.combat.turn], ["gridSize", s => s.scene.gridSize], ["balance", s => JSON.stringify(balanceOf(s))]];
  for (const [field, f] of sameKeys) need(f(p1) === f(pr), field, "P1 y el Primary no coinciden; recargar los clientes.", { p1: f(p1), primary: f(pr) });
  for (const [profile, s] of Object.entries(snaps)) {
    need(s?.ready && s.token?.sourceX === cfg.originX && s.token?.sourceY === cfg.originY, "token._source", "Algún cliente no ve el token en el origen; recargar.", { profile, sourceX: s?.token?.sourceX ?? null });
  }
  return {
    userId: run.mover.expectedUserId, targetId: run.mover.targetId, sceneId: ctx.config.expectedSceneId, actorId: p1.actor.id, tokenId: p1.token.id,
    combatId: p1.combat.id, combatantId: p1.combat.combatantId, round: p1.combat.round, turn: p1.combat.turn,
    primaryId: run.primaryId, worldId: ctx.worldId
  };
}

// ---------- Revalidación inmediata antes de cada efecto (§2) ----------
async function revalidate(env, run, { step, expect, requireHidden }) {
  const { binding: b, instruments } = run;
  const targets = await env.cdp.listTargets(run.mover.cdpPort).catch(() => []);
  if (!targets.some(t => t.id === b.targetId)) abort("BINDING_DRIFT", "La pestaña /game de P1 ya no existe.", { step, targetId: b.targetId });
  const snaps = await readAll(env, run);
  const p1 = snaps[run.mover.profile];
  const pr = snaps[run.primary.profile];
  assertClients(run, snaps, step);
  if (requireHidden) {
    const lost = instruments.visibleSince(run.hiddenMark);
    if (p1.visibilityState !== "hidden" || lost.length) abort("BACKGROUND_LOST", "La pestaña /game de P1 volvió a visible; sin efectos.", { step, visibilityState: p1.visibilityState, transitions: lost });
  }
  if (expect) {
    const want = { x: expect.x, y: run.cfg.originY, spent: expect.spent, base: expect.remaining, extra: 0 };
    for (const [who, s] of [["P1", p1], ["Primary", pr]]) {
      const bal = balanceOf(s);
      const got = { x: s.token.sourceX, y: s.token.sourceY, spent: bal?.spent ?? null, base: bal?.base ?? null, extra: bal?.extra ?? null };
      const effective = (bal?.base ?? NaN) + (bal?.extra ?? NaN);
      if (got.x !== want.x || got.y !== want.y || got.spent !== want.spent || effective !== expect.remaining || got.extra !== 0 || bal?.granted) {
        abort("BINDING_DRIFT", "Estado previo inesperado (posición, gasto o saldo efectivo); sin efectos.", { step, who, expected: want, got: { ...got, effective, granted: bal?.granted ?? null } });
      }
    }
  }
  const receipts = receiptsOf(pr);
  if (!receipts) abort("BINDING_DRIFT", "Sin lectura de receipts en el Primary.", { step });
  assertAdmitted(run, receipts, step);
  assertAdmittedIntact(run, receipts, step);
  const open = movementReceipts(receipts).filter(r => !TERMINAL.has(r.status));
  if (open.some(r => r.status === "recovery-required")) abort("RECOVERY_REQUIRED", "Hay receipts movement.* en recovery-required; recuperar manualmente.", { step, receipts: open });
  if (open.length) abort("SCENARIO_PENDING", "Hay operaciones de movimiento pendientes; sin efectos.", { step, receipts: open });
  return { snaps, receipts };
}

// Delta acumulado desde F (§5): los únicos receipts nuevos admitidos son los transactionId ya aceptados.
// Un receipt extra (p. ej. duplicado absorbido por una lectura vieja) bloquea antes del siguiente efecto y en V.
function assertAdmitted(run, receipts, step) {
  const extra = (receipts ?? []).filter(r => !run.baselineIds.has(r.transactionId) && !run.txIds.has(r.transactionId));
  if (!extra.length) return;
  const linked = extra.filter(r => run.instruments.traces.some(({ record: t }) => t.transactionId === r.transactionId &&
    (t.initiatingUserId ?? t.userId ?? t.requestingUserId) === run.binding.userId && t.tokenUuid === run.tokenUuid));
  abort("RECEIPT_MISMATCH", linked.length ? "Receipt extra vinculado al movimiento de P1 (duplicado, MOV-02)." : "Receipts nuevos no admitidos desde F.",
    { step, admitted: [...run.txIds], extra, linked: linked.map(r => r.transactionId) }, linked.length ? "FAIL" : "BLOCKED");
}
// 5/5 clientes contra el vínculo de F en CADA lectura (revalidación y ventana): usuario, rol, mundo, escena vista,
// Primary, pausa e identidades del combate. Una deriva observada invalida la corrida aunque luego revierta.
function assertClients(run, snaps, step) {
  const b = run.binding;
  for (const c of run.clients) {
    const s = snaps[c.profile];
    const who = c.profile;
    if (!s?.ready) abort("BINDING_DRIFT", `Cliente ${who} no responde.`, { step, who, error: s?.error ?? null });
    if (s.worldId !== b.worldId) abort("BINDING_DRIFT", "Mundo ajeno: sin efectos (I2/I8).", { step, who, worldId: s.worldId }, "FAIL");
    if (s.userId !== c.expectedUserId) abort("BINDING_DRIFT", `La sesión de ${who} no es el usuario verificado.`, { step, who, userId: s.userId });
    if (s.isGM !== (c.role === "gm")) abort("BINDING_DRIFT", `El rol de ${who} cambió.`, { step, who, isGM: s.isGM, role: c.role });
    if (s.primaryId !== b.primaryId || !s.activeGMIds?.includes(b.primaryId)) abort("PRIMARY_CHANGED", "El Primary cambió o está inactivo; sin efectos.", { step, who, primaryId: s.primaryId });
    if (s.paused !== false) abort("PAUSED", "El juego está pausado; sin efectos.", { step, who, paused: s.paused });
    const ids = { sceneId: s.scene?.id, actorId: s.actor?.id, tokenId: s.token?.id, combatId: s.combat?.id, combatantId: s.combat?.combatantId, round: s.combat?.round, turn: s.combat?.turn };
    const drift = Object.entries(ids).filter(([k, v]) => v !== b[k]);
    if (s.combat?.currentCombatantId !== b.combatantId) drift.push(["currentCombatantId", s.combat?.currentCombatantId ?? null]);
    if (s.viewedSceneId !== b.sceneId) drift.push(["viewedSceneId", s.viewedSceneId ?? null]);
    if (s.combat?.active !== true) drift.push(["combat.active", s.combat?.active ?? null]);
    if (s.combat?.sceneId !== b.sceneId) drift.push(["combat.sceneId", s.combat?.sceneId ?? null]);
    if (drift.length) abort("BINDING_DRIFT", "Identidades del escenario cambiaron (turno, ronda, combatiente, escena, rol…); sin efectos.", { step, who, drift: Object.fromEntries(drift) });
    if (s.actor?.moverIsOwner !== true) abort("BINDING_DRIFT", "P1 ya no es Owner del actor.", { step, who });
  }
}
// Cada transactionId admitido sigue presente como movement.commit completed en el Primary.
// Validación central de toda lista de receipts leída del Primary (antes de usarla): legible, IDs string únicos y
// sin operaciones movement.* abiertas ya observadas. allowOpen: IDs nuevos del paso en curso (ventana M1–M3).
export function validateReceiptList(run, receipts, step, { allowOpen = () => false } = {}) {
  if (!Array.isArray(receipts)) abort("RECEIPT_MISMATCH", "Receipts del Primary ilegibles; no se distingue de vacío.", { step }, "BLOCKED");
  if (receipts.some(r => !r || typeof r.transactionId !== "string" || !r.transactionId)) abort("RECEIPT_MISMATCH", "Receipt sin transactionId legible.", { step }, "BLOCKED");
  const ids = receipts.map(r => r.transactionId);
  const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupIds.length) abort("RECEIPT_MISMATCH", "transactionId repetido en receipts del Primary.", { step, duplicated: [...new Set(dupIds)] }, "BLOCKED");
  const open = movementReceipts(receipts).filter(r => !TERMINAL.has(r.status) && !allowOpen(r));
  if (open.some(r => r.status === "recovery-required")) abort("RECOVERY_REQUIRED", "Hay receipts movement.* en recovery-required; recuperar manualmente.", { step, receipts: open });
  if (open.length) abort("SCENARIO_PENDING", "Hay operaciones de movimiento abiertas; sin efectos.", { step, receipts: open });
}
function assertAdmittedIntact(run, receipts, step, opts) {
  validateReceiptList(run, receipts, step, opts);
  const byId = new Map((receipts ?? []).map(r => [r.transactionId, r]));
  const broken = [...run.txIds].map(id => ({ transactionId: id, now: byId.get(id) ?? null })).filter(x => !x.now || x.now.command !== "movement.commit" || x.now.status !== "completed");
  if (broken.length) abort("RECEIPT_MISMATCH", "Un receipt admitido desapareció o cambió de comando/estado.", { step, broken }, "BLOCKED");
}
// Identidad, mundo y visibilidad en cada lectura de la ventana de observación.
function assertWindow(run, snaps, step) {
  assertClients(run, snaps, step);
  assertAdmittedIntact(run, receiptsOf(snaps[run.primary.profile]), step,
    { allowOpen: r => !run.baselineIds.has(r.transactionId) && !run.txIds.has(r.transactionId) });
  const lost = run.instruments.visibleSince(run.hiddenMark);
  const vis = snaps[run.mover.profile]?.visibilityState;
  if (lost.length || vis !== "hidden") abort("BACKGROUND_LOST", "La pestaña /game de P1 dejó de estar hidden durante el paso.", { step, visibilityState: vis ?? null, transitions: lost });
}

// Traza vinculada (§5.2): mismo transactionId + P1 + token + combate/ronda/turno + trayecto + distancia 1.
// Datos ausentes nunca se convierten en 0; evidencia con timestamp anterior al inicio de la llamada no cuenta.
const TS_TOLERANCE_MS = 1000;
const isInt = v => typeof v === "number" && Number.isInteger(v);
const tsOf = r => { const t = typeof r?.timestamp === "string" ? Date.parse(r.timestamp) : NaN; return Number.isFinite(t) ? t : null; };
const freshSince = (r, since) => { const t = tsOf(r); return t !== null && since != null && t >= since - TS_TOLERANCE_MS; };
const boundCtx = (run, r) => r.tokenUuid === run.tokenUuid && r.combatId === run.binding.combatId &&
  isInt(r.round) && r.round === run.binding.round && isInt(r.turn) && r.turn === run.binding.turn;
function linkedTrace(run, tx, from, to, traces, since) {
  const b = run.binding;
  return traces.filter(({ record: r }) => r.transactionId === tx && freshSince(r, since) &&
    (r.initiatingUserId ?? r.userId ?? r.requestingUserId) === b.userId && boundCtx(run, r) &&
    Number(r.originX) === from.x && Number(r.originY) === from.y && Number(r.destinationX) === to.x && Number(r.destinationY) === to.y &&
    Number(r.distance) === 1);
}
const traceRows = list => list.map(({ profile, record: r }) => ({ profile, stage: r.stage, transactionId: r.transactionId ?? null, initiatingUserId: r.initiatingUserId ?? null,
  tokenUuid: r.tokenUuid ?? null, originX: r.originX, originY: r.originY, destinationX: r.destinationX, destinationY: r.destinationY, distance: r.distance,
  allowed: r.allowed, reason: r.reason }));

// ---------- M1/M2 ----------
async function moveStep(env, run, def, rec) {
  const { cfg, binding: b, instruments } = run;
  const { snaps: before, receipts } = await revalidate(env, run, { step: def.id, expect: def.before, requireHidden: true });
  rec.before = { clients: clientRows(before), receipts: movementReceipts(receipts).length };
  const baseIds = new Set([...run.baselineIds, ...run.txIds]);
  const mark = instruments.mark();
  const from = { x: def.before.x, y: cfg.originY }, to = { x: def.toX, y: cfg.originY };
  const deadline = env.clock.now() + cfg.stepTimeoutMs; // el plazo incluye la llamada
  run.stepStart = env.clock.now();
  run.calls.push(def.id);
  let callResult;
  try {
    callResult = await env.cdp.evaluate(run.mover.ws, moveExpr({ sceneId: b.sceneId, tokenId: b.tokenId, x: def.toX }));
  } catch (error) {
    abort("MOVE_NOT_CONVERGED", "Resultado ambiguo de la llamada (sin reintento, I9).", { step: def.id, error: String(error?.message ?? error) });
  }
  rec.call = callResult ?? null;
  if (callResult?.called !== true) abort("MOVE_NOT_CONVERGED", "La llamada de movimiento no se confirmó (sin reintento, I9).", { step: def.id, call: rec.call });
  let last;
  while (true) {
    const snaps = await readAll(env, run);
    const d = delta(baseIds, receiptsOf(snaps[run.primary.profile]));
    const traces = instruments.tracesSince(mark);
      last = { snaps, d, traces };
    rec.receiptsDelta = d;
    rec.trace = traceRows(traces);
    rec.clients = clientRows(snaps);
    assertWindow(run, snaps, def.id);
    const linked = d.filter(r => linkedTrace(run, r.transactionId, from, to, traces, run.stepStart).length);
    if (d.length > 1) {
      const dup = linked.length > 1;
      abort("RECEIPT_MISMATCH", dup ? "Receipts duplicados vinculados al mismo movimiento (MOV-02)." : "Receipts nuevos sin vínculo con el movimiento de P1; no cuentan como éxito.",
        { step: def.id, receiptsDelta: d, linked: linked.map(r => r.transactionId) }, dup ? "FAIL" : "BLOCKED");
    }
    if (d.some(r => r.status === "recovery-required")) abort("RECOVERY_REQUIRED", "El receipt del paso quedó en recovery-required.", { step: def.id, receiptsDelta: d });
    const done = d.length === 1 && d[0].status === "completed" && d[0].command === "movement.commit";
    const converged = Object.values(snaps).every(s => s?.token?.sourceX === to.x && s?.token?.sourceY === to.y && ts(s)?.movementSpent === def.after.spent);
    if (done && converged && linked.length === 1 && !run.txIds.has(d[0].transactionId) && env.clock.now() <= deadline) {
      run.txIds.add(d[0].transactionId);
      rec.after = { transactionId: d[0].transactionId, x: to.x, y: to.y, movementSpent: def.after.spent };
      return;
    }
    if (env.clock.now() >= deadline) break;
    await env.clock.sleep(run.pollMs);
  }
  // Clasificación de evidencia no concluyente o divergente (sin reintento).
  const { snaps, d, traces } = last;
  const at = Object.entries(snaps).map(([p, s]) => ({ p, ok: s?.token?.sourceX === to.x && s?.token?.sourceY === to.y, spent: ts(s)?.movementSpent ?? null }));
  const ev = { step: def.id, receiptsDelta: d, clients: clientRows(snaps), elapsedMs: env.clock.now() - (deadline - cfg.stepTimeoutMs), stepTimeoutMs: cfg.stepTimeoutMs };
  if (d.length === 1 && d[0].status === "completed" && d[0].command === "movement.commit") {
    if (at.every(c => c.ok && c.spent === def.after.spent) && linkedTrace(run, d[0].transactionId, from, to, traces, run.stepStart).length) {
      abort("MOVE_NOT_CONVERGED", "El paso se completó fuera de stepTimeoutMs (la llamada cuenta en el plazo).", ev);
    }
    if (at.some(c => c.ok) && at.some(c => !c.ok)) abort("MOVE_DIVERGENT", "Los clientes no convergen en la misma posición persistida (MOV-03).", ev);
    if (at.some(c => c.spent !== def.after.spent)) abort("MOVE_DIVERGENT", "movementSpent persistido difiere del esperado.", ev);
    if (!linkedTrace(run, d[0].transactionId, from, to, traces, run.stepStart).length) abort("TRACE_MISSING", "Sin traza vinculada al transactionId del receipt.", { ...ev, trace: traceRows(traces) });
    if (run.txIds.has(d[0].transactionId)) abort("RECEIPT_MISMATCH", "El receipt repite el transactionId de otro paso.", ev);
  }
  if (d.length === 1 && !TERMINAL.has(d[0].status)) abort("SCENARIO_PENDING", "El receipt del paso no terminó en stepTimeoutMs.", ev);
  if (d.length === 1 && d[0].command !== "movement.commit") abort("RECEIPT_MISMATCH", "El receipt nuevo no es movement.commit.", ev);
  if (d.length === 1 && d[0].status === "failed") abort("RECEIPT_MISMATCH", "El receipt del paso terminó en failed.", ev);
  if (at.some(c => c.ok) && at.some(c => !c.ok)) abort("MOVE_DIVERGENT", "Los clientes no convergen en la misma posición persistida (MOV-03).", ev);
  abort("MOVE_NOT_CONVERGED", "Sin receipt/posición/gasto esperados en stepTimeoutMs.", ev);
}

// ---------- M3 ----------
async function rejectStep(env, run, def, rec) {
  const { cfg, binding: b, instruments } = run;
  const { snaps: before, receipts } = await revalidate(env, run, { step: def.id, expect: def.before, requireHidden: true });
  rec.before = { clients: clientRows(before), receipts: movementReceipts(receipts).length };
  const baseIds = new Set([...run.baselineIds, ...run.txIds]);
  const mark = instruments.mark();
  let deadline = env.clock.now() + cfg.stepTimeoutMs; // el plazo para probar el rechazo incluye la llamada
  run.stepStart = env.clock.now();
  run.calls.push(def.id);
  try {
    rec.call = (await env.cdp.evaluate(run.mover.ws, moveExpr({ sceneId: b.sceneId, tokenId: b.tokenId, x: def.toX }))) ?? null;
    if (rec.call?.called !== true) abort("REJECTION_UNPROVEN", "La llamada M3 no se confirmó; no hay intento que rechazar (sin reintento, I9).", { step: def.id, call: rec.call });
  } catch (error) {
    abort("REJECTION_UNPROVEN", "Resultado ambiguo de la llamada (sin reintento, I9).", { step: def.id, error: String(error?.message ?? error) });
  }
  // Rechazo de ESTA ejecución, sin ambigüedad: después de la llamada hay en P1 exactamente un PREUPDATE y
  // exactamente un VALIDATE_RESULT del token/usuario; el PREUPDATE tiene el trayecto esperado, el VALIDATE es un
  // rechazo MOVEMENT_INSUFFICIENT de distancia 1, ambos con combate/ronda/turno enteros vinculados, timestamps
  // legibles no anteriores a la llamada y en orden.
  const mine = r => (r.userId ?? r.initiatingUserId) === b.userId && r.tokenUuid === run.tokenUuid;
  const proveRejection = () => {
    const ts = instruments.tracesSince(mark).filter(t => t.profile === run.mover.profile && mine(t.record));
    const pres = ts.filter(t => t.record.stage === "MOVEMENT_PREUPDATE_ENTER");
    const vals = ts.filter(t => t.record.stage === "MOVEMENT_VALIDATE_RESULT");
    if (pres.length !== 1 || vals.length !== 1) return false;
    const [p] = pres, [v] = vals, pr = p.record, vr = v.record;
    return p.seq < v.seq && boundCtx(run, pr) && boundCtx(run, vr) &&
      pr.originX === def.before.x && pr.originY === cfg.originY && pr.destinationX === def.toX && pr.destinationY === cfg.originY &&
      vr.allowed === false && vr.reason === "MOVEMENT_INSUFFICIENT" && vr.distance === 1 &&
      freshSince(pr, run.stepStart) && freshSince(vr, run.stepStart) && tsOf(pr) <= tsOf(vr);
  };
  let rejectedAt = null;
  while (true) {
    const snaps = await readAll(env, run);
    const d = delta(baseIds, receiptsOf(snaps[run.primary.profile]));
    const traces = instruments.tracesSince(mark);
    rec.receiptsDelta = d;
    rec.trace = traceRows(traces);
    rec.clients = clientRows(snaps);
    assertWindow(run, snaps, def.id);
    const moved = Object.values(snaps).some(s => s?.token?.sourceX !== def.before.x || s?.token?.sourceY !== cfg.originY || ts(s)?.movementSpent !== def.before.spent);
    const newMovement = movementReceipts(d);
    if (newMovement.length || moved) abort("MOVE_NOT_REJECTED", "El tercer movimiento no fue rechazado (receipt nuevo o estado cambiado).", { step: def.id, receiptsDelta: d, clients: clientRows(snaps) });
    if (rejectedAt == null && proveRejection() && env.clock.now() <= deadline) {
      rejectedAt = env.clock.now();
      deadline = rejectedAt + cfg.stepTimeoutMs; // ventana de observación desde el rechazo
    }
    if (env.clock.now() >= deadline) {
      if (rejectedAt == null) abort("REJECTION_UNPROVEN", "Sin traza MOVEMENT_VALIDATE_RESULT de rechazo en stepTimeoutMs (sin reintento).", { step: def.id, trace: traceRows(traces) });
      if (d.some(r => !TERMINAL.has(r.status))) abort("SCENARIO_PENDING", "Transacciones pendientes tras el rechazo.", { step: def.id, receiptsDelta: d });
      rec.after = { rejected: true, x: def.before.x, y: cfg.originY, movementSpent: def.before.spent, observedMs: env.clock.now() - rejectedAt };
      return;
    }
    await env.clock.sleep(run.pollMs);
  }
}

// ---------- V ----------
async function verifyStep(env, run, rec) {
  const { snaps } = await revalidate(env, run, { step: "V", expect: null, requireHidden: false });
  const pr = snaps[run.primary.profile];
  const mine = (receiptsOf(pr) ?? []).filter(r => run.txIds.has(r.transactionId) || !run.baselineIds.has(r.transactionId));
  rec.after = { scenarioReceipts: mine };
  const bad = mine.filter(r => !TERMINAL.has(r.status));
  if (bad.some(r => r.status === "recovery-required")) abort("RECOVERY_REQUIRED", "Receipts del escenario en recovery-required.", { step: "V", receipts: bad });
  if (bad.length) abort("SCENARIO_PENDING", "Receipts del escenario pendientes.", { step: "V", receipts: bad });
}

// ---------- Orquestación ----------
export async function runMovementR12(env, { config, authorized }) {
  const t0 = env.clock.now();
  const startedAt = new Date(t0).toISOString();
  const metrics = { totalMs: 0, phase0Ms: 0, scenarioMs: 0, humanInterventions: [], blockingCodes: [] };
  const scenario = { id: SCENARIO_ID, binding: null, steps: [], visibility: [], anomalies: [], residual: emptyResidual() };
  const extraChecks = [];
  let base = null;

  const finish = () => {
    const checks = [...(base?.checks ?? []), ...extraChecks];
    const verdict = aggregate(checks);
    const blockers = collectBlockers(checks);
    metrics.totalMs = env.clock.now() - t0;
    metrics.blockingCodes = [...new Set(blockers.map(bk => bk.code))];
    metrics.humanInterventions = blockers.filter(bk => HUMAN_CODES.has(bk.code)).map(bk => ({ code: bk.code, ...(bk.profile ? { profile: bk.profile } : {}) }));
    return {
      ...(base ?? buildReport({ command: SCENARIO_ID, startedAt, finishedAt: null, config, checks: [] })),
      schema: SCHEMA, command: SCENARIO_ID, startedAt, finishedAt: new Date(env.clock.now()).toISOString(),
      verdict, checks, blockers, scenario, metrics
    };
  };
  const scenarioCheck = (status, code, action, evidence) => extraChecks.push({ ...check("SCENARIO", status, { code, action, evidence }), gates: [SCENARIO_ID] });

  const { errors, cfg } = validateScenarioConfig(config);
  const { c0, ctx } = await evaluateConfig(env, config, authorized);
  if (!ctx) { base = { checks: [c0] }; return { report: finish() }; }
  if (errors.length) {
    base = { checks: [c0] };
    scenarioCheck("FAIL", "FIXTURE_INVALID", "Corregir scenarios.movementR12 / perfil P1 (valores fijos del contrato).", { errors });
    return { report: finish() };
  }

  // §1: lock único, tomado una vez y retenido de Fase 0 a la limpieza.
  const lock = await acquireLock(env, ctx, SCENARIO_ID);
  if (!lock.release) { base = { checks: [c0, lock.check] }; return { report: finish() }; }
  try {
    const p0 = env.clock.now();
    let prep;
    try {
      ({ report: prep } = await runCommand(env, { command: "prepare", config, authorized, heldLock: { ...lock, heldBy: SCENARIO_ID } }));
    } catch (error) {
      // Excepción en Fase 0: el informe se conserva; el escenario no comenzó y el residual es desconocido.
      metrics.phase0Ms = env.clock.now() - p0;
      base = { checks: [c0, lock.check, { ...check("PHASE0", "FAIL", { code: "NO_EVIDENCE", action: "prepare falló con una excepción; revisar el entorno y re-ejecutar.", evidence: { error: String(error?.stack ?? error) } }), gates: [SCENARIO_ID] }] };
      return { report: finish() };
    }
    metrics.phase0Ms = env.clock.now() - p0;
    base = prep;
    if (prep.verdict !== "READY") return { report: finish() }; // bloqueos de PLAT-01A, sin escenario
    const s0 = env.clock.now();
    try {
      await runScenario(env, ctx, cfg, scenario, scenarioCheck, c => extraChecks.push(c));
    } finally {
      metrics.scenarioMs = env.clock.now() - s0;
    }
  } finally {
    await lock.release();
  }
  return { report: finish() };
}

function emptyResidual() {
  return { tokenX: null, tokenY: null, movementSpent: null, scenarioReceipts: null, baselineAvailable: null, receipts: null, blankTabClosed: null, instrumentationRestored: null, scenarioStarted: false };
}

async function runScenario(env, ctx, cfg, scenario, scenarioCheck, extraCheck) {
  const instruments = new Instruments(env);
  instruments.probeWaitMs = ctx.timeouts.pollMs;
  const run = { cfg, ctx, instruments, calls: [], txIds: new Set(), baselineIds: null, hiddenMark: 0, pollMs: ctx.timeouts.pollMs, blank: null };
  scenario.calls = run.calls;
  let current = null;
  const begin = id => { current = { id, startedAt: new Date(env.clock.now()).toISOString(), t: env.clock.now(), status: "RUNNING", before: {}, after: {}, receiptsDelta: [], trace: [], clients: [] }; scenario.steps.push(current); return current; };
  const end = () => { current.durationMs = env.clock.now() - current.t; delete current.t; if (current.status === "RUNNING") current.status = "PASS"; };
  scenario.residual.scenarioStarted = true;
  try {
    // F — lectura, identidades fijadas.
    const rf = begin("F");
    const sessions = await collectClients(env, ctx, { allowLaunch: false, allowNavigate: false, wait: false });
    const notReady = sessions.filter(r => !r.adopt.ok || r.sel?.status !== "PASS");
    if (sessions.length !== PROFILE_COUNT) abort("FIXTURE_INVALID", `Se requieren ${PROFILE_COUNT}/${PROFILE_COUNT} identidades verificadas.`, { profiles: sessions.length });
    if (notReady.length) abort("FIXTURE_NOT_READY", "Algún perfil perdió su sesión tras prepare; re-ejecutar.", { profiles: notReady.map(r => r.profile.name) });
    run.clients = sessions.map(r => ({ profile: r.profile.name, ws: r.sel.session.target.ws, targetId: r.sel.session.target.id, cdpPort: r.profile.cdpPort, expectedUserId: r.profile.expectedUserId, profileRef: r.profile }));
    run.mover = run.clients.find(c => isMover(c.profileRef));
    run.primaryId = sessions.find(r => isMover(r.profile)).sel.session.snap.primaryId;
    run.primary = run.clients.find(c => sessions.find(r => r.profile.name === c.profile).sel.session.snap.userId === run.primaryId);
    if (!run.mover || !run.primary) abort("FIXTURE_NOT_READY", "El Primary debe ser uno de los perfiles verificados.", { primaryId: run.primaryId });
    run.snapExpr = scenarioSnapshotExpr({ sceneId: ctx.config.expectedSceneId, moverUserId: run.mover.profileRef.expectedUserId });
    const snaps = await readAll(env, run);
    rf.clients = clientRows(snaps);
    run.binding = verifyFixture(run, snaps);
    for (const c of run.clients) c.role = c.profileRef.role;
    assertClients(run, snaps, "F");
    run.tokenUuid = snaps[run.mover.profile].token.uuid;
    scenario.binding = run.binding;
    const base = receiptsOf(snaps[run.primary.profile]);
    validateReceiptList(run, base, "F"); // baseline legible, único y sin operaciones abiertas
    run.baselineIds = new Set(base.map(r => r.transactionId));
    rf.before = { receipts: movementReceipts(base).length };
    end();

    // B — about:blank propia en el perfil P1 verificado (Q3); /game de P1 → hidden observado.
    const rb = begin("B");
    await revalidate(env, run, { step: "B", expect: { x: cfg.originX, spent: 0, remaining: ALLOWANCE }, requireHidden: false });
    let initial;
    try {
      await instruments.attachTrace(run.mover.profile, run.mover.ws);
      await instruments.attachTrace(run.primary.profile, run.primary.ws);
      initial = await instruments.attachVisibility(run.mover.profile, run.mover.ws);
    } catch (error) {
      // Instrumentación sin ACK: resultado ambiguo; sin efectos de juego y con la restauración ya registrada.
      abort("TRACE_MISSING", "No se confirmó la instrumentación (traza/visibilidad); sin efectos. Re-ejecutar.", { step: "B", error: String(error?.message ?? error) });
    }
    const adopt = await adoptBrowser(env, ctx, run.mover.profileRef, { allowLaunch: false });
    if (!adopt.ok) abort("BINDING_DRIFT", "El navegador del perfil P1 dejó de ser el verificado; no se abre pestaña.", { adopt: adopt.evidence });
    const markB = instruments.mark();
    run.blank = { port: run.mover.cdpPort, id: null, closed: false };
    const created = await env.cdp.createTarget(run.mover.cdpPort, "about:blank");
    run.blank.id = created?.id ?? null;
    if (!run.blank.id) abort("BACKGROUND_UNCONFIRMED", "No se pudo crear la pestaña about:blank.", {});
    await env.cdp.activateTarget(run.mover.cdpPort, run.blank.id);
    const dl = env.clock.now() + cfg.stepTimeoutMs;
    let p1;
    while (true) {
      // Toda lectura posterior al vínculo pasa por la misma compuerta (5/5 clientes + receipts admitidos).
      const all = await readAll(env, run);
      assertClients(run, all, "B");
      assertAdmittedIntact(run, receiptsOf(all[run.primary.profile]), "B");
      assertAdmitted(run, receiptsOf(all[run.primary.profile]), "B");
      p1 = all[run.mover.profile];
      const changed = instruments.visibility.some(v => v.seq > markB && v.state === "hidden");
      if (p1.visibilityState === "hidden" && (changed || initial === "hidden")) break;
      if (env.clock.now() >= dl) abort("BACKGROUND_UNCONFIRMED", "La pestaña /game de P1 no quedó hidden; revisar la ventana del perfil P1.", { visibilityState: p1.visibilityState, initial, events: instruments.visibility });
      await env.clock.sleep(run.pollMs);
    }
    run.hiddenMark = instruments.mark();
    rb.after = { blankTargetId: run.blank.id, visibilityState: p1.visibilityState, initial };
    end();

    // M1–M3.
    const x0 = cfg.originX, g = run.binding && snaps[run.mover.profile].scene.gridSize;
    const defs = [
      { id: "M1", toX: x0 + g, before: { x: x0, spent: 0, remaining: 2 }, after: { spent: 1 } },
      { id: "M2", toX: x0, before: { x: x0 + g, spent: 1, remaining: 1 }, after: { spent: 2 } },
      { id: "M3", toX: x0 + g, before: { x: x0, spent: 2, remaining: 0 }, reject: true }
    ];
    for (const def of defs) {
      const r = begin(def.id);
      if (def.reject) await rejectStep(env, run, def, r);
      else await moveStep(env, run, def, r);
      end();
    }

    // V.
    const rv = begin("V");
    await verifyStep(env, run, rv);
    end();
    scenarioCheck("PASS", null, null, { steps: scenario.steps.map(s => s.id) });
  } catch (error) {
    const e = error instanceof StepAbort ? error : new StepAbort("NO_EVIDENCE", "Excepción inesperada del harness; revisar el residual.", { error: String(error?.stack ?? error) }, "FAIL");
    scenario.anomalies.push({ step: current?.id ?? null, code: e.code, status: e.status, at: new Date(env.clock.now()).toISOString() });
    if (current) { current.status = e.status; current.code = e.code; current.action = e.action; current.evidence = e.evidence; current.durationMs = env.clock.now() - current.t; delete current.t; }
    scenarioCheck(e.status, e.code, e.action, { step: current?.id ?? null, ...e.evidence });
  } finally {
    try {
      await cleanup(env, run, scenario, instruments);
    } catch (error) {
      scenario.residual.cleanupError = String(error?.stack ?? error);
      scenario.residual.instrumentationRestored ??= false;
    }
    let gateChecks;
    try { gateChecks = readyGate(run, scenario); } catch (error) {
      // Una excepción al evaluar las condiciones nunca se convierte en READY ni pierde el informe.
      gateChecks = [{ ...check("RESIDUAL", "BLOCKED", { code: "NO_EVIDENCE", action: "No se pudieron evaluar las condiciones de READY; revisar el residual.", evidence: { error: String(error?.stack ?? error) } }), gates: [SCENARIO_ID] }];
    }
    for (const c of gateChecks) extraCheck(c);
  }
}

// Condiciones necesarias para READY (centralizadas). Cualquier condición no demostrada impide READY:
// 6 pasos PASS sin anomalías observadas, baseline disponible, limpieza confirmada sin ambigüedad y residual
// consistente con los receipts admitidos (presencia, comando, estado) y con el estado final esperado.
export function readyGate(run, scenario) {
  const out = [];
  const add = (id, code, action, evidence) => out.push({ ...check(id, "BLOCKED", { code, action, evidence }), gates: [SCENARIO_ID] });
  const r = scenario.residual;
  const problems = [];
  if (r.instrumentationRestored !== true) problems.push({ what: "instrumentation", errors: r.instrumentationErrors ?? [] });
  if (run.blank && r.blankTabClosed !== true) problems.push({ what: "about:blank", present: r.blankTabPresent ?? null, error: r.blankTabError ?? null });
  if (problems.length) add("CLEANUP", "CLEANUP_UNCONFIRMED", "Cerrar a mano la about:blank del perfil P1 y/o recargar P1 y el Primary (traza y oyente de visibilidad).", { problems, recovery: r.recovery ?? [] });
  // Procedencia del residual: se evalúa siempre que hubo vínculo (también si un paso ya abortó).
  if (run.binding && r.provenance?.ok !== true) add("RESIDUAL", "BINDING_DRIFT", "La lectura final no corresponde al vínculo de F (procedencia no demostrada).", { provenance: r.provenance ?? null });
  const passed = scenario.steps.length === STEP_IDS.length && scenario.steps.every(st => st.status === "PASS") &&
    !scenario.anomalies.some(a => a.step !== "RESIDUAL");
  if (!passed || out.some(c => c.id === "RESIDUAL")) return out;
  const att = r.receipts;
  const arr = v => (Array.isArray(v) ? v : null);
  const scen = arr(att?.scenario), unknown = arr(att?.unknown), missing = arr(att?.missingAdmitted), dups = arr(att?.duplicatedIds);
  const sIds = scen ? scen.map(x => x.transactionId) : [];
  const okReceipts = r.baselineAvailable === true && ["ATTRIBUTED", "ATTRIBUTED_EMPTY_BASELINE"].includes(att?.status) &&
    scen && unknown && missing && dups && unknown.length === 0 && missing.length === 0 && dups.length === 0 &&
    scen.length === run.txIds.size && new Set(sIds).size === sIds.length && [...run.txIds].every(id => sIds.includes(id)) &&
    scen.every(x => x.command === "movement.commit" && x.status === "completed");
  // Estado final en las 5 lecturas (no sólo el Primary): token en el origen y gasto 2 en todos.
  const rows = Array.isArray(r.clients) ? r.clients : [];
  const okState = r.tokenX === run.cfg.originX && r.tokenY === run.cfg.originY && r.movementSpent === ALLOWANCE &&
    rows.length === PROFILE_COUNT && rows.every(c => c.sourceX === run.cfg.originX && c.sourceY === run.cfg.originY && c.movementSpent === ALLOWANCE);
  if (!okReceipts) add("RESIDUAL", "RECEIPT_MISMATCH", "Los receipts finales no coinciden exactamente con los admitidos (o son ilegibles); revisar el residual.", { admitted: [...run.txIds], receipts: att ?? null, baselineAvailable: r.baselineAvailable });
  else if (!okState) add("RESIDUAL", "BINDING_DRIFT", "El estado final no coincide con el escenario certificado; revisar el residual.", { tokenX: r.tokenX, tokenY: r.tokenY, movementSpent: r.movementSpent, clients: rows });
  return out;
}

// finally (I10, §6.5): instrumentación restaurada, sólo la pestaña propia cerrada, residual siempre declarado.
async function cleanup(env, run, scenario, instruments) {
  const r = scenario.residual;
  r.instrumentationRestored = await instruments.restore();
  if (instruments.errors.length) {
    r.instrumentationErrors = instruments.errors;
    (r.recovery ??= []).push("Recargar las pestañas /game de P1 y del Primary para descartar traza/oyente activos.");
  }
  if (run.blank?.id) {
    // Cierre efectivo: la respuesta no alcanza; se confirma que el target ya no existe (sin ambigüedad).
    try {
      const res = await env.cdp.closeTarget(run.blank.port, run.blank.id);
      if (res && res.success === false) r.blankTabError = "closeTarget success:false";
    } catch (error) {
      r.blankTabError = String(error?.message ?? error);
    }
    const deadline = env.clock.now() + run.ctx.timeouts.confirmTimeoutMs;
    r.blankTabPresent = null;
    while (true) {
      let present = null;
      try { present = (await env.cdp.listTargets(run.blank.port)).some(t => t.id === run.blank.id); } catch { present = null; }
      if (present === false) { r.blankTabPresent = false; break; }
      if (env.clock.now() >= deadline) { r.blankTabPresent = present; r.blankTabError ??= present === null ? "sin lectura de targets" : "la pestaña sigue abierta"; break; }
      await env.clock.sleep(run.pollMs);
    }
    // Confirmado sólo si el target ya no existe y no hubo respuesta negativa ni excepción (sin ambigüedad).
    r.blankTabClosed = r.blankTabPresent === false && !r.blankTabError;
    if (!r.blankTabClosed) (r.recovery ??= []).push(r.blankTabPresent === false ? "Verificar que el perfil P1 no tenga pestañas about:blank extra." : "Cerrar a mano la about:blank del perfil P1.");
  } else r.blankTabClosed = run.blank ? false : null;
  scenario.visibility = instruments.visibility.map(({ at, state, initial }) => ({ at, state, ...(initial ? { initial: true } : {}) }));
  const reader = run.primary ?? run.mover;
  if (reader && run.snapExpr) {
    // Procedencia: la lectura final pasa por la misma compuerta 5/5 que el resto de la corrida (si hubo vínculo).
    const all = run.clients ? await readAll(env, run) : { [reader.profile]: await readClient(env, reader, run.snapExpr) };
    const s = all[reader.profile];
    r.provenance = { ok: true };
    r.clients = clientRows(all);
    if (run.binding && run.clients) {
      try { assertClients(run, all, "RESIDUAL"); } catch (error) {
        r.provenance = error instanceof StepAbort ? { ok: false, code: error.code, evidence: error.evidence } : { ok: false, code: "NO_EVIDENCE", evidence: { error: String(error) } };
        scenario.anomalies.push({ step: "RESIDUAL", code: r.provenance.code, status: "BLOCKED", at: new Date(env.clock.now()).toISOString() });
      }
    }
    r.tokenX = s?.token?.sourceX ?? null;
    r.tokenY = s?.token?.sourceY ?? null;
    r.movementSpent = ts(s)?.movementSpent ?? null;
    // Atribución (I10): baseline no disponible ≠ inventario vacío; desconocido nunca se presenta como ausencia.
    const list = receiptsOf(s);
    r.baselineAvailable = run.baselineIds != null;
    if (!r.baselineAvailable) {
      r.receipts = { status: "BASELINE_UNAVAILABLE", observed: list ?? null };
      r.scenarioReceipts = null;
    } else if (!Array.isArray(list) || !s?.ready) {
      r.receipts = { status: "UNREADABLE", historical: null, scenario: null, unknown: null, missingAdmitted: null };
      r.scenarioReceipts = null;
    } else {
      const historical = list.filter(x => run.baselineIds.has(x.transactionId));
      const fresh = list.filter(x => !run.baselineIds.has(x.transactionId));
      const ids = list.map(x => x.transactionId);
      r.receipts = { status: run.baselineIds.size ? "ATTRIBUTED" : "ATTRIBUTED_EMPTY_BASELINE",
        duplicatedIds: [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))], historical: historical.map(x => x.transactionId),
        scenario: fresh.filter(x => run.txIds.has(x.transactionId)), unknown: fresh.filter(x => !run.txIds.has(x.transactionId)),
        missingAdmitted: [...run.txIds].filter(id => !list.some(x => x.transactionId === id)) };
      r.scenarioReceipts = fresh;
    }
    if (!s?.ready) r.readError = s?.error ?? "cliente no listo";
  }
}

export const _internal = { STEP_IDS, StepAbort, hasGrant };
