// PLAT-01B — escenario de movimiento R12 reproducible (contrato docs/briefs/wave2-plat01b-movement-r12.md R3).
// Reutiliza PLAT-01A (config, lock, prepare, CDP, adopción, informe). Único autor de efectos de juego: P1.
import { buildReport, aggregate, collectBlockers, check, pass } from "./report.mjs";
import { evaluateConfig } from "./config.mjs";
import { acquireLock } from "./process.mjs";
import { runCommand } from "./harness.mjs";
import { collectClients, adoptBrowser } from "./clients.mjs";
import { randomUUID } from "node:crypto";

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
// R6 (R2.1 A.1/A.4, R2.2 A1): marcador de cierre por flujo, prefijo de nonce del sondeo y alcance CDP declarado.
export const BARRIER_TAG = "[PLAT01B][BARRIER]";
export const PROBE_PREFIX = "__plat01bProbe__";
export const CDP_SCOPE = "three-instrumented-sessions";
const LOCK_FILE = "plat01a.lock";
// Confirmación interna de close() en openCdpSession (A-S1); el escenario agrega un plazo de respaldo propio.
const SESSION_CONFIRM_MS = 5000;
// Etapas de traza que implican reserva o commit de un intento (contradicen un rechazo en M3).
const COMMIT_STAGE = /^MOVEMENT_(RESERVATION_CREATED|SOCKET_SEND|SOCKET_RECEIVE|TX_BEGIN|SPEND_|TURNSTATE_WRITE_|RECEIPT_)/;
const FAILURE_ACTION = "Excepción del harness: el informe conserva fase, error original, efectos iniciados y obligaciones; revisar el residual antes de repetir.";

// Estado de cada código (§4/§5): FAIL = defecto o fixture inválido; BLOCKED = no concluyente o requiere persona.
const FAIL_CODES = new Set(["FIXTURE_INVALID", "MOVE_DIVERGENT", "MOVE_NOT_REJECTED", "RECOVERY_REQUIRED"]);
// Códigos cuya resolución exige una acción humana (métricas §6.6). El resto de los bloqueos son evidencia
// no concluyente o defectos y se reportan en metrics.blockingCodes, no como intervenciones.
const HUMAN_CODES = new Set(["FIXTURE_NOT_READY", "FIXTURE_INVALID", "AUTH_REQUIRED", "PAUSED", "LOCK_UNREADABLE", "RECOVERY_REQUIRED",
  "CLEANUP_UNCONFIRMED", "SCENE_MISMATCH", "PRIMARY_INACTIVE", "CDP_FOREIGN", "CDP_DOWN", "IDENTITY_MISMATCH", "SERVER_RUNNING", "NO_SESSION",
  "LOCK_OWNERSHIP_UNPROVEN", "LOCK_STATE_UNREADABLE"]);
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
// R6 (R2.1 A.1 paso 5): sondeo estructurado. Reemplaza al BINDING_PROBE_EXPR de R5, que devolvía true aunque la
// función faltara o lanzara. Devuelve {fnPresent, invoked, threw, nonce}; el evento bindingCalled lleva el nonce.
export const bindingProbeExpr = nonce => `(() => { const __plat01bBindingProbe = ${JSON.stringify(String(nonce))};
  const out = { fnPresent: false, invoked: false, threw: null, nonce: __plat01bBindingProbe };
  try {
    out.fnPresent = typeof globalThis.${VIS_BINDING} === "function";
    if (out.fnPresent) { globalThis.${VIS_BINDING}(__plat01bBindingProbe); out.invoked = true; }
  } catch (e) { out.threw = String((e && e.message) || e); }
  return out;
})()`;
export const VIS_STATE_EXPR = `(() => { const __plat01bVisState = true; return { handler: typeof globalThis.__plat01bVisHandler === "function" }; })()`;
// Lectura final de VIS_CUTOFF (R2.2 A1.3.3): estado y oyente todavía activo, por S1.
export const VIS_READ_EXPR = `(() => { const __plat01bVisRead = true; return { visibilityState: document.visibilityState, handler: typeof globalThis.__plat01bVisHandler === "function" }; })()`;
// Marcador único de cierre de un flujo de traza (A.4): se emite en la propia sesión del flujo.
export const barrierExpr = ({ runId, stream, nonce }) => `(() => { const __plat01bBarrier = ${JSON.stringify({ runId: String(runId), stream: String(stream), nonce: String(nonce) })};
  console.info("${BARRIER_TAG}", __plat01bBarrier.runId, __plat01bBarrier.stream, __plat01bBarrier.nonce);
  return true;
})()`;
export const VIS_OFF_EXPR = `(() => { const __plat01bVisOff = true;
  if (globalThis.__plat01bVisHandler) document.removeEventListener("visibilitychange", globalThis.__plat01bVisHandler);
  delete globalThis.__plat01bVisHandler;
  return true;
})()`;

// ---------- Utilidades de evidencia (R2.1 A.4): copias profundas congeladas, sin referencias vivas ----------
const safeIso = env => { try { return new Date(env.clock.now()).toISOString(); } catch { return null; } };
function deepFreeze(v) {
  if (v && typeof v === "object" && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) deepFreeze(v[k]); }
  return v;
}
const frozenCopy = v => (v === undefined ? null : deepFreeze(structuredClone(v)));
// Copia JSON de un valor devuelto por CDP (returnByValue): undefined se conserva como undefined.
const plain = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export function describeError(error) {
  const field = f => { try { const x = error?.[f]; return x == null ? null : String(x); } catch { return null; } };
  let message = field("message");
  if (message == null) { try { message = String(error); } catch { message = "error ilegible"; } }
  return { name: field("name"), message, code: field("code"), kind: field("kind"), stack: field("stack") };
}
const errInfo = e => { const d = describeError(e); return { kind: d.kind, code: d.code, message: d.message }; };
const failureOf = (phase, error) => ({ phase, error: describeError(error), original: true });

// Registro de evidencia inmutable: {runId, seq, step, phase, kind, target:{profile,targetId}, session:{id,contextId}, at, readable, value}.
function makeEvidence(env, runId, list) {
  let seq = 0;
  const record = (kind, { step = null, phase = null, target = null, session = null, readable = true, value = null } = {}) => {
    const entry = deepFreeze({ runId, seq: ++seq, step, phase: phase ?? step, kind,
      target: { profile: target?.profile ?? null, targetId: target?.targetId ?? null },
      session: { id: session?.id ?? null, contextId: session?.contextId ?? null },
      at: safeIso(env), readable: readable === true, value: frozenCopy(value) });
    list.push(entry);
    return entry;
  };
  return { list, record };
}

const isPremature = st => !!st && st.closed === true && st.requested !== true;
const probeOk = (res, nonce) => !!res && typeof res === "object" && res.fnPresent === true && res.invoked === true && res.threw == null && res.nonce === nonce;

// Cierre confirmado (A-S1): sólo REQUESTED_CLOSE_CONFIRMED cuenta como cierre. close() debe devolver una promesa que
// resuelve con closeState; sin ella, o sin resolución dentro del plazo de respaldo, CLOSE_UNCONFIRMED.
async function closeConfirmed(env, s, backstopMs, pollMs, budgetMs) {
  const current = () => { try { return plain(s?.closeState) ?? {}; } catch { return {}; } };
  if (!s) return { kind: "OPEN_FAILED" };
  let p;
  // R7 (A-P1-01): el presupuesto configurado del escenario viaja al adaptador (close({confirmTimeoutMs})).
  try { p = Number.isFinite(budgetMs) ? s.close({ confirmTimeoutMs: budgetMs }) : s.close(); } catch (error) { return { ...current(), kind: isPremature(current()) ? "PREMATURE_DISCONNECT" : "CLOSE_UNCONFIRMED", error: errInfo(error) }; }
  if (!p || typeof p.then !== "function") {
    const st = current();
    return { ...st, kind: isPremature(st) ? "PREMATURE_DISCONNECT" : "CLOSE_UNCONFIRMED", note: "close() sin promesa de confirmación (contrato A-S1 ausente)" };
  }
  let st = null, done = false;
  Promise.resolve(p).then(v => { st = v; done = true; }, () => { done = true; });
  for (let i = 0; i < 5 && !done; i++) await null;
  const deadline = env.clock.now() + backstopMs;
  while (!done && env.clock.now() < deadline) await env.clock.sleep(pollMs);
  if (!done || !st || typeof st !== "object" || typeof st.kind !== "string") return { ...current(), kind: "CLOSE_UNCONFIRMED", note: "sin confirmación dentro del plazo" };
  const out = plain(st);
  if (out.kind === "REQUESTED_CLOSE_CONFIRMED" && !(out.closed === true && out.requested === true)) return { ...out, kind: "CLOSE_UNCONFIRMED", note: "closeState incoherente" };
  // Puntualidad (R7, A-P1-01): el plazo de respaldo no la acredita; sólo closedAt − requestedAt ≤ presupuesto configurado.
  if (out.kind === "REQUESTED_CLOSE_CONFIRMED" && Number.isFinite(budgetMs)) {
    const lag = Number.isFinite(out.closedAt) && Number.isFinite(out.requestedAt) ? out.closedAt - out.requestedAt : null;
    if (lag == null || lag < 0 || lag > budgetMs) return { ...out, kind: "CLOSE_UNCONFIRMED", budgetMs, note: lag == null ? "cierre sin requestedAt/closedAt legibles (puntualidad no probada)" : `cierre fuera de plazo (${lag} ms > ${budgetMs} ms)` };
    return { ...out, budgetMs };
  }
  return out;
}

// ---------- Instrumentación local (I5′, R6 A.1): traza + consola + visibilidad, retirada verificada ----------
// Una sola sesión CDP por target y propósito: traza P1, traza Primary y visibilidad P1 (S1). Sin S2.
class Instruments {
  constructor(env, runId) {
    this.env = env;
    this.runId = runId;
    this.traces = [];
    this.malformed = [];
    this.markers = [];
    this.visibility = [];
    this.probeEvents = [];
    this.sessions = [];
    this.restores = new Map();
    this.errors = [];
    this.seq = 0;
    this.probeWaitMs = 500;
    this.pollMs = 500;
    this.vis = null;
    this.ctxId = null;
    this.ctxFrame = null;
    this.ctxChanges = [];
    this.probes = {};
    this.cutoffSeq = null;
  }
  mark() { return this.seq; }
  lost() { return this.sessions.filter(r => r.s && isPremature(r.s.closeState)); }
  // La sesión se registra antes de abrirse: un OPEN_FAILED queda identificado y da CLEANUP_UNCONFIRMED.
  async openTracked(name, profile, role, stream, targetId, ws) {
    const rec = { name, profile, role, stream, targetId, s: null, closeState: null };
    this.sessions.push(rec);
    try { rec.s = await this.env.cdp.openSession(ws); } catch (error) {
      let st = null;
      try { st = plain(error?.closeState) ?? null; } catch { st = null; }
      rec.closeState = { ...(st ?? {}), kind: "OPEN_FAILED", error: errInfo(error) };
      throw error;
    }
    return rec;
  }
  async attachTrace(profile, ws, stream, targetId) {
    const rec = await this.openTracked(`trace@${profile}`, profile, "trace", stream, targetId, ws);
    const s = rec.s;
    s.on("Runtime.consoleAPICalled", p => {
      const args = Array.isArray(p?.args) ? p.args : null;
      if (!args || !args.length) return;
      const tag = args[0]?.value;
      if (tag === BARRIER_TAG) { this.markers.push({ stream, seq: ++this.seq, at: this.env.clock.now(), runId: args[1]?.value ?? null, markerStream: args[2]?.value ?? null, nonce: args[3]?.value ?? null }); return; }
      if (tag !== TRACE_TAG) return;
      let record;
      try { record = JSON.parse(String(args[1]?.value)); } catch { record = undefined; }
      // Traza ilegible: no se descarta en silencio; en M3 cuenta como ambigüedad dentro de la ventana.
      if (!record || typeof record !== "object" || Array.isArray(record)) { this.malformed.push({ seq: ++this.seq, profile, stream, at: this.env.clock.now() }); return; }
      this.traces.push({ seq: ++this.seq, profile, stream, session: rec.name, at: this.env.clock.now(), record });
    });
    await s.send("Runtime.enable");
    // La restauración se registra con el valor previo leído ANTES de mutar: un TRACE_ON sin ACK igual se revierte.
    const prev = await s.evaluate(TRACE_READ_EXPR);
    if (!validTraceState(prev)) throw new Error(`lectura previa de traza ilegible en ${profile}; no se muta`);
    // Verificación por estado (no por la respuesta): el valor leído después debe ser exactamente el previo.
    this.restores.set(rec.name, { what: rec.name, run: () => s.evaluate(traceRestoreExpr(prev)),
      verify: async () => { const now = await s.evaluate(TRACE_READ_EXPR); return validTraceState(now) && JSON.stringify(now) === JSON.stringify(prev) ? null : { expected: prev, observed: now ?? null }; } });
    await s.evaluate(TRACE_ON_EXPR);
  }
  async attachVisibility(profile, ws, targetId) {
    const rec = await this.openTracked(`visibility@${profile}`, profile, "visibility", null, targetId, ws);
    this.vis = rec;
    const s = rec.s;
    // Suscripciones ANTES de Runtime.enable (A.1 alta 1); contexto por defecto tomado de executionContextCreated.
    s.on("Runtime.executionContextCreated", p => {
      const c = p?.context;
      if (!c || c.auxData?.isDefault !== true) return;
      const frame = c.auxData?.frameId ?? null;
      // Contexto por defecto del marco principal (el primero informado); otro marco (iframe) no es un cambio.
      if (this.ctxId == null) { this.ctxId = c.id; this.ctxFrame = frame; }
      else if (frame === this.ctxFrame && c.id !== this.ctxId) this.ctxChanges.push({ seq: ++this.seq, created: c.id });
    });
    s.on("Runtime.executionContextDestroyed", p => { if (this.ctxId != null && p?.executionContextId === this.ctxId) this.ctxChanges.push({ seq: ++this.seq, destroyed: this.ctxId }); });
    s.on("Runtime.executionContextsCleared", () => { if (this.ctxId != null) this.ctxChanges.push({ seq: ++this.seq, cleared: true }); });
    s.on("Runtime.bindingCalled", p => {
      if (p?.name !== VIS_BINDING) return;
      const payload = String(p.payload);
      if (payload.startsWith(PROBE_PREFIX)) {
        let closeRequested = null;
        try { closeRequested = s.closeState?.requested === true; } catch { closeRequested = null; }
        this.probeEvents.push({ payload, seq: ++this.seq, ctx: p.executionContextId ?? null, closeRequested });
        return;
      }
      this.visibility.push({ seq: ++this.seq, at: new Date(this.env.clock.now()).toISOString(), state: payload, ...(this.cutoffSeq != null ? { afterCutoff: true } : {}) });
    });
    s.on("Runtime.consoleAPICalled", () => { /* S1 no certifica eventos de consola (la barrera es del mismo tipo: bindingCalled) */ });
    await s.send("Runtime.enable");
    if (this.ctxId == null) throw new Error("S1 sin contexto de ejecución por defecto (executionContextCreated)");
    // Restauración registrada antes de cada alta: removeBinding antes de addBinding; VIS_OFF antes de VIS_ON.
    this.restores.set("binding", { what: `binding@${profile}` });
    await s.send("Runtime.addBinding", { name: VIS_BINDING });
    const pa = await this.probe("A");
    this.probes.A = pa;
    if (!(probeOk(pa.result, pa.nonce) && pa.event && pa.orderedBeforeResponse && pa.event.ctx === this.ctxId)) {
      throw new Error("binding de visibilidad sin evidencia de funcionamiento (control de alta nonceA)");
    }
    this.restores.set("visibility", { what: `visibility@${profile}`, run: () => s.evaluate(VIS_OFF_EXPR),
      verify: async () => { const st = await s.evaluate(VIS_STATE_EXPR); return st && st.handler === false ? null : { observed: st ?? null }; } });
    const initial = await s.evaluate(VIS_ON_EXPR);
    this.visibility.push({ seq: ++this.seq, at: new Date(this.env.clock.now()).toISOString(), state: String(initial), initial: true });
    return initial;
  }
  // Sondeo con nonce propio en S1. El evento hallado al reanudar tras la respuesta llegó antes que ella en la
  // misma conexión (orderedBeforeResponse); uno hallado sólo tras la espera llegó después.
  async probe(purpose) {
    const nonce = `${PROBE_PREFIX}:${this.runId}:${purpose}`;
    const out = { purpose, nonce, result: null, error: null, event: null, orderedBeforeResponse: false, ctxAtResponse: null };
    const s = this.vis?.s;
    if (!s) { out.error = { kind: "CLOSED", code: null, message: "S1 no disponible" }; return out; }
    try { out.result = plain(await s.evaluate(bindingProbeExpr(nonce))) ?? null; } catch (error) { out.error = errInfo(error); }
    const ev = this.probeEvents.find(e => e.payload === nonce);
    if (ev) { out.event = { ...ev }; out.orderedBeforeResponse = !out.error; }
    out.ctxAtResponse = this.ctxId;
    await this.env.clock.sleep(this.probeWaitMs);
    if (!out.event) { const late = this.probeEvents.find(e => e.payload === nonce); if (late) out.event = { ...late }; }
    return out;
  }
  visibleSince(mark) { return this.visibility.filter(v => v.seq > mark && v.state !== "hidden" && !v.afterCutoff); }
  tracesSince(mark) { return this.traces.filter(t => t.seq > mark); }
  traceSessions() { return this.sessions.filter(r => r.role === "trace" && r.s); }
  // Cierre de cada flujo de traza por su marcador único (sin reintento), dentro de confirmTimeoutMs (R7, A-P1-01):
  // el plazo de cada barrera empieza ANTES de su despacho; la espera del evaluate y del marcador está acotada por
  // ese plazo; se registra despacho y llegada por flujo y sólo cuenta un marcador llegado en ≤ confirmTimeoutMs.
  async closeStreams(confirmTimeoutMs) {
    const budget = Number(confirmTimeoutMs);
    const want = {}, timing = {};
    const find = stream => this.markers.find(m => m.stream === stream && m.runId === this.runId && m.markerStream === stream && m.nonce === want[stream]) ?? null;
    const waitUntil = async (cond, deadline) => {
      for (let i = 0; i < 5 && !cond(); i++) await null;
      while (!cond() && this.env.clock.now() < deadline) await this.env.clock.sleep(this.pollMs);
    };
    for (const rec of this.traceSessions()) {
      const nonce = `${this.runId}:barrier:${rec.stream}`;
      want[rec.stream] = nonce;
      const dispatchAt = this.env.clock.now();
      const deadline = dispatchAt + budget;
      timing[rec.stream] = { dispatchAt, deadline, arrivedAt: null, budgetMs: budget };
      let settled = false;
      try { Promise.resolve(rec.s.evaluate(barrierExpr({ runId: this.runId, stream: rec.stream, nonce }))).then(() => { settled = true; }, () => { settled = true; }); } catch { settled = true; }
      await waitUntil(() => settled || !!find(rec.stream), deadline);
    }
    const streams = ["P1", "Primary"];
    const last = Math.max(...streams.map(k => timing[k]?.deadline ?? -Infinity));
    await waitUntil(() => streams.every(k => find(k)), Number.isFinite(last) ? last : this.env.clock.now());
    const found = {}, missing = [], late = [];
    for (const k of streams) {
      const m = find(k), t = timing[k];
      if (m && t) t.arrivedAt = m.at;
      const onTime = !!m && !!t && Number.isFinite(budget) && Number.isFinite(m.at) && m.at - t.dispatchAt <= budget;
      found[k] = onTime ? m : null;
      if (!m) missing.push(k);
      else if (!onTime) { late.push(k); missing.push(k); }
    }
    return { found, missing, late, timing };
  }
  // VIS_CUTOFF (R2.2 A1.3.3): tras ambos marcadores, lectura final por S1 con el oyente todavía activo.
  async visCutoff(hiddenMark, markers) {
    const out = { reached: false, markers: { P1: markers?.P1?.seq ?? null, Primary: markers?.Primary?.seq ?? null }, finalRead: null, visibleInIVis: null, transitions: [], error: null, at: null };
    const s = this.vis?.s;
    if (!s || isPremature(s.closeState)) { out.error = { kind: "CLOSED", code: null, message: "S1 perdida antes de VIS_CUTOFF" }; return out; }
    try { out.finalRead = plain(await s.evaluate(VIS_READ_EXPR)) ?? null; } catch (error) { out.error = errInfo(error); return out; }
    const visible = this.visibility.filter(v => v.seq > hiddenMark && v.state !== "hidden");
    out.visibleInIVis = visible.length;
    out.transitions = visible.map(({ at, state }) => ({ at, state }));
    out.reached = out.finalRead?.visibilityState === "hidden" && out.finalRead?.handler === true && visible.length === 0 && out.markers.P1 != null && out.markers.Primary != null && !isPremature(s.closeState);
    if (out.reached) { this.cutoffSeq = ++this.seq; out.at = new Date(this.env.clock.now()).toISOString(); }
    return out;
  }
  async runRestore(r) {
    let ok = true;
    try { await r.run(); } catch (error) { ok = false; this.errors.push({ what: r.what, error: String(error?.message ?? error) }); }
    if (!r.verify) return ok;
    try {
      const bad = await r.verify();
      if (bad) { ok = false; this.errors.push({ what: r.what, error: "estado no restaurado", ...bad }); }
    } catch (error) { ok = false; this.errors.push({ what: r.what, error: `verificación ilegible: ${String(error?.message ?? error)}` }); }
    return ok;
  }
  // Retirada (A.1, en finally): control nonceC → removeBinding → negativo nonceR → VIS_OFF → trazas → cierres.
  async teardown(backstopMs, budgetMs) {
    const out = { binding: null, visOff: null, traceRestored: true, sessions: [], ok: false };
    const b = this.restores.get("binding");
    const probes = { C: null, remove: null, R: null };
    if (b && this.vis?.s) {
      probes.C = await this.probe("C");
      try { await this.vis.s.send("Runtime.removeBinding", { name: VIS_BINDING }); probes.remove = { ok: true }; } catch (error) { probes.remove = { ok: false, error: errInfo(error) }; }
      probes.R = await this.probe("R");
    }
    const vr = this.restores.get("visibility");
    if (vr) out.visOff = await this.runRestore(vr);
    for (const rec of this.sessions.filter(r => r.role === "trace").reverse()) {
      const r = this.restores.get(rec.name);
      if (r) out.traceRestored = (await this.runRestore(r)) && out.traceRestored;
    }
    for (const rec of this.sessions) if (!rec.closeState) rec.closeState = await closeConfirmed(this.env, rec.s, backstopMs, this.pollMs, budgetMs);
    out.sessions = this.sessions.map(r => ({ name: r.name, profile: r.profile, targetId: r.targetId ?? null, ...r.closeState }));
    for (const s of out.sessions) if (s.kind !== "REQUESTED_CLOSE_CONFIRMED") this.errors.push({ what: s.name, error: `sesión CDP sin cierre confirmado (${s.kind})` });
    // I_BIND termina con el cierre confirmado de S1: recién entonces se clasifica el binding.
    if (b) {
      out.binding = this.classifyBinding(probes);
      if (out.binding.state !== "EXECUTED_REMOVED") this.errors.push({ what: b.what, error: `binding ${out.binding.state}`, reasons: out.binding.reasons });
    } else out.binding = { state: "NOT_INSTALLED", reasons: [], probes: {}, stub: null };
    out.ok = ["EXECUTED_REMOVED", "NOT_INSTALLED"].includes(out.binding.state) && out.visOff !== false && out.traceRestored && out.sessions.every(s => s.kind === "REQUESTED_CLOSE_CONFIRMED");
    return out;
  }
  classifyBinding(probes) {
    const reasons = [];
    const { C, remove, R } = probes;
    const stub = { fnPresent: typeof R?.result?.fnPresent === "boolean" ? R.result.fnPresent : null };
    const summary = { A: this.probes.A ?? null, C, remove, R };
    const nR = R?.nonce ?? `${PROBE_PREFIX}:${this.runId}:R`;
    const negatives = this.probeEvents.filter(e => e.payload === nR);
    if (negatives.length) return { state: "FAILED", reasons: ["S1 recibió el evento del sondeo negativo (nonceR) en I_BIND"], events: negatives, probes: summary, stub };
    if (!C) reasons.push("sin sondeo de control (S1 no disponible)");
    else {
      if (C.error) reasons.push(`control nonceC: evaluate rechazado (${C.error.kind ?? "?"})`);
      if (!probeOk(C.result, C.nonce)) reasons.push("control nonceC: resultado no estructurado, función ausente, no invocada o con excepción");
      if (!C.event) reasons.push("control nonceC: sin evento");
      else {
        if (!C.orderedBeforeResponse) reasons.push("control nonceC: evento posterior a la respuesta (orden no probado)");
        if (C.event.ctx !== this.ctxId) reasons.push("control nonceC: contexto distinto");
      }
    }
    if (!remove?.ok) reasons.push("removeBinding sin respuesta confirmada");
    if (!R) reasons.push("sin sondeo negativo");
    else {
      if (R.error) reasons.push(`negativo nonceR: evaluate rechazado (${R.error.kind ?? "?"})`);
      if (!probeOk(R.result, R.nonce)) reasons.push("negativo nonceR: no se ejecutó (fnPresent/invoked/threw/nonce)");
    }
    if (this.ctxChanges.length) reasons.push("el contexto de ejecución por defecto de S1 cambió (executionContextId distinto)");
    const k = this.vis?.closeState?.kind ?? null;
    if (k !== "REQUESTED_CLOSE_CONFIRMED") reasons.push(`S1 sin cierre confirmado (${k}): I_BIND no cerrado`);
    return { state: reasons.length ? "INCONCLUSIVE" : "EXECUTED_REMOVED", reasons, probes: summary, stub };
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
  preparedY: s?.token?.preparedY ?? null, movementSpent: ts(s)?.movementSpent ?? null, visibilityState: s?.visibilityState ?? null,
  // R9 (A-P1-02a/b): identidad y contexto observados por cliente, para ligar gasto y posición al binding y a la configuración.
  userId: s?.userId ?? null, isGM: s?.isGM ?? null, worldId: s?.worldId ?? null, primaryId: s?.primaryId ?? null,
  sceneId: s?.scene?.id ?? null, actorId: s?.actor?.id ?? null, tokenId: s?.token?.id ?? null,
  combatId: s?.combat?.id ?? null, combatantId: s?.combat?.combatantId ?? null
}));
const receiptsOf = s => s?.combat?.receipts ?? null;
// R6 (R2.1 §4 R6-12a): una fuente de receipts ilegible nunca se normaliza a []; error tipado → BLOCKED.
const receiptsUnreadable = step => abort("RECEIPT_MISMATCH", "Receipts del Primary ilegibles; no se distingue de vacío.", { step, readable: false }, "BLOCKED");
const movementReceipts = (list, step = null) => (Array.isArray(list) ? list : receiptsUnreadable(step)).filter(r => String(r.command ?? "").startsWith("movement."));
function delta(baseIds, list, step = null) {
  return (Array.isArray(list) ? list : receiptsUnreadable(step)).filter(r => !baseIds.has(r.transactionId)).map(r => ({ transactionId: r.transactionId, command: r.command, status: r.status }));
}
// Una sesión instrumentada desconectada sin pedido (PREMATURE_DISCONNECT) invalida la evidencia de la ventana.
function assertSessions(run, step) {
  const lost = run.instruments.lost();
  if (lost.length) abort(step === "M3" ? "REJECTION_UNPROVEN" : "TRACE_MISSING", "Una sesión CDP instrumentada se desconectó sin pedido (PREMATURE_DISCONNECT): la evidencia de la ventana se pierde. Recargar /game de P1 y del Primary.", { step, sessions: lost.map(r => r.name) });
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
  assertSessions(run, step);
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
  if (!Array.isArray(receipts)) receiptsUnreadable(step);
  assertAdmitted(run, receipts, step);
  assertAdmittedIntact(run, receipts, step);
  const open = movementReceipts(receipts, step).filter(r => !TERMINAL.has(r.status));
  if (open.some(r => r.status === "recovery-required")) abort("RECOVERY_REQUIRED", "Hay receipts movement.* en recovery-required; recuperar manualmente.", { step, receipts: open });
  if (open.length) abort("SCENARIO_PENDING", "Hay operaciones de movimiento pendientes; sin efectos.", { step, receipts: open });
  return { snaps, receipts };
}

// Delta acumulado desde F (§5): los únicos receipts nuevos admitidos son los transactionId ya aceptados.
// Un receipt extra (p. ej. duplicado absorbido por una lectura vieja) bloquea antes del siguiente efecto y en V.
function assertAdmitted(run, receipts, step) {
  if (!Array.isArray(receipts)) receiptsUnreadable(step);
  const extra = receipts.filter(r => !run.baselineIds.has(r.transactionId) && !run.txIds.has(r.transactionId));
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
  if (!Array.isArray(receipts)) receiptsUnreadable(step);
  if (receipts.some(r => !r || typeof r.transactionId !== "string" || !r.transactionId)) abort("RECEIPT_MISMATCH", "Receipt sin transactionId legible.", { step }, "BLOCKED");
  const ids = receipts.map(r => r.transactionId);
  const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupIds.length) abort("RECEIPT_MISMATCH", "transactionId repetido en receipts del Primary.", { step, duplicated: [...new Set(dupIds)] }, "BLOCKED");
  const open = movementReceipts(receipts, step).filter(r => !TERMINAL.has(r.status) && !allowOpen(r));
  if (open.some(r => r.status === "recovery-required")) abort("RECOVERY_REQUIRED", "Hay receipts movement.* en recovery-required; recuperar manualmente.", { step, receipts: open });
  if (open.length) abort("SCENARIO_PENDING", "Hay operaciones de movimiento abiertas; sin efectos.", { step, receipts: open });
}
function assertAdmittedIntact(run, receipts, step, opts) {
  validateReceiptList(run, receipts, step, opts);
  const byId = new Map(receipts.map(r => [r.transactionId, r]));
  const broken = [...run.txIds].map(id => ({ transactionId: id, now: byId.get(id) ?? null })).filter(x => !x.now || x.now.command !== "movement.commit" || x.now.status !== "completed");
  if (broken.length) abort("RECEIPT_MISMATCH", "Un receipt admitido desapareció o cambió de comando/estado.", { step, broken }, "BLOCKED");
}
// Identidad, mundo y visibilidad en cada lectura de la ventana de observación.
function assertWindow(run, snaps, step) {
  assertClients(run, snaps, step);
  assertSessions(run, step);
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
  run.effects.push(def.id);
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
    const list = receiptsOf(snaps[run.primary.profile]);
    const traces = instruments.tracesSince(mark);
    rec.trace = traceRows(traces);
    rec.clients = clientRows(snaps);
    assertWindow(run, snaps, def.id); // valida la lista de receipts antes de usarla
    const d = delta(baseIds, list, def.id);
    last = { snaps, d, traces };
    rec.receiptsDelta = d;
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
      run.ev.record("MOVE", { step: def.id, target: { profile: run.mover.profile, targetId: run.mover.targetId },
        value: { transactionId: d[0].transactionId, linked: linked.length, converged: Object.values(snaps).filter(s => s?.token?.sourceX === to.x && s?.token?.sourceY === to.y && ts(s)?.movementSpent === def.after.spent).length,
          beforeDeadline: true, spentBefore: def.before.spent, spentAfter: def.after.spent, route: { from, to }, command: d[0].command, status: d[0].status,
          clients: clientRows(snaps) } });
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

// ---------- M3 (R6, R2.1 A.4) ----------
// Marca inicial → llamada única → rechazo provisional dentro de stepTimeoutMs → ventana completa de stepTimeoutMs
// desde el rechazo → cierre de cada flujo por su marcador único → lectura final → recálculo único sobre
// [marca, marcador de cada flujo] → VIS_CUTOFF. La barrera no prueba causalidad absoluta (OBSERVABILITY_LIMITATION).
const traceUser = r => r.userId ?? r.initiatingUserId ?? r.requestingUserId ?? null;
function recalcM3(run, def, mark, markers, timing = null) {
  const { cfg, binding: b, instruments } = run;
  const inWindow = t => !!markers[t.stream] && t.seq > mark && t.seq < markers[t.stream].seq;
  const win = instruments.traces.filter(inWindow);
  const malformed = instruments.malformed.filter(inWindow);
  // Mismo token y mismo usuario (un usuario ilegible con el mismo token también cuenta: ambigüedad).
  const own = win.filter(t => t.record.tokenUuid === run.tokenUuid && (traceUser(t.record) === b.userId || traceUser(t.record) == null));
  const pres = own.filter(t => t.record.stage === "MOVEMENT_PREUPDATE_ENTER");
  const vals = own.filter(t => t.record.stage === "MOVEMENT_VALIDATE_RESULT");
  const contradicting = own.filter(t => COMMIT_STAGE.test(String(t.record.stage)) && !(typeof t.record.transactionId === "string" && run.txIds.has(t.record.transactionId)));
  const value = { pre: pres.length, val: vals.length, extra: Math.max(0, pres.length - 1) + Math.max(0, vals.length - 1), contradicting: contradicting.length,
    malformed: malformed.length, markers: { P1: markers.P1?.seq ?? null, Primary: markers.Primary?.seq ?? null }, mark,
    // Ventana conservada con seq y flujo de cada fila (R7, A-P1-02): verifyRun re-deriva la cardinalidad desde acá.
    window: win.map(t => ({ seq: t.seq, stream: t.stream, ...traceRows([t])[0] })),
    barrier: Object.fromEntries(["P1", "Primary"].map(k => [k, timing?.[k] ? { dispatchAt: timing[k].dispatchAt, arrivedAt: markers[k]?.at ?? timing[k].arrivedAt ?? null, budgetMs: timing[k].budgetMs } : null])),
    result: "UNPROVEN" };
  let ok = pres.length === 1 && vals.length === 1 && contradicting.length === 0 && malformed.length === 0;
  if (ok) {
    const [p] = pres, [v] = vals, pr = p.record, vr = v.record;
    ok = p.stream === "P1" && v.stream === "P1" && traceUser(pr) === b.userId && traceUser(vr) === b.userId && p.seq < v.seq && boundCtx(run, pr) && boundCtx(run, vr) &&
      pr.originX === def.before.x && pr.originY === cfg.originY && pr.destinationX === def.toX && pr.destinationY === cfg.originY &&
      vr.allowed === false && vr.reason === "MOVEMENT_INSUFFICIENT" && vr.distance === 1 &&
      freshSince(pr, run.stepStart) && freshSince(vr, run.stepStart) && tsOf(pr) <= tsOf(vr);
  }
  if (ok) value.result = "REJECTED";
  return { ok, value };
}
async function rejectStep(env, run, def, rec) {
  const { cfg, binding: b, instruments } = run;
  const { snaps: before, receipts } = await revalidate(env, run, { step: def.id, expect: def.before, requireHidden: true });
  rec.before = { clients: clientRows(before), receipts: movementReceipts(receipts, def.id).length };
  const baseIds = new Set([...run.baselineIds, ...run.txIds]);
  const mark = instruments.mark();
  let deadline = env.clock.now() + cfg.stepTimeoutMs; // el plazo para probar el rechazo incluye la llamada
  run.stepStart = env.clock.now();
  run.calls.push(def.id);
  run.effects.push(def.id);
  try {
    rec.call = (await env.cdp.evaluate(run.mover.ws, moveExpr({ sceneId: b.sceneId, tokenId: b.tokenId, x: def.toX }))) ?? null;
    if (rec.call?.called !== true) abort("REJECTION_UNPROVEN", "La llamada M3 no se confirmó; no hay intento que rechazar (sin reintento, I9).", { step: def.id, call: rec.call });
  } catch (error) {
    if (error instanceof StepAbort) throw error;
    abort("REJECTION_UNPROVEN", "Resultado ambiguo de la llamada (sin reintento, I9).", { step: def.id, error: String(error?.message ?? error) });
  }
  run.ev.record("M3_CALL", { step: def.id, target: { profile: run.mover.profile, targetId: run.mover.targetId }, value: { called: true } });
  // Rechazo provisional (abre la ventana): exactamente un PREUPDATE y un VALIDATE de rechazo tras la llamada.
  const mine = r => traceUser(r) === b.userId && r.tokenUuid === run.tokenUuid;
  const proveRejection = () => {
    const tr = instruments.tracesSince(mark).filter(t => t.profile === run.mover.profile && mine(t.record));
    const pres = tr.filter(t => t.record.stage === "MOVEMENT_PREUPDATE_ENTER");
    const vals = tr.filter(t => t.record.stage === "MOVEMENT_VALIDATE_RESULT");
    if (pres.length !== 1 || vals.length !== 1) return false;
    const [p] = pres, [v] = vals, pr = p.record, vr = v.record;
    return p.seq < v.seq && boundCtx(run, pr) && boundCtx(run, vr) &&
      pr.originX === def.before.x && pr.originY === cfg.originY && pr.destinationX === def.toX && pr.destinationY === cfg.originY &&
      vr.allowed === false && vr.reason === "MOVEMENT_INSUFFICIENT" && vr.distance === 1 &&
      freshSince(pr, run.stepStart) && freshSince(vr, run.stepStart) && tsOf(pr) <= tsOf(vr);
  };
  const observe = async () => {
    const snaps = await readAll(env, run);
    const list = receiptsOf(snaps[run.primary.profile]);
    rec.trace = traceRows(instruments.tracesSince(mark));
    rec.clients = clientRows(snaps);
    assertWindow(run, snaps, def.id);
    const d = delta(baseIds, list, def.id);
    rec.receiptsDelta = d;
    const moved = Object.values(snaps).some(s => s?.token?.sourceX !== def.before.x || s?.token?.sourceY !== cfg.originY || ts(s)?.movementSpent !== def.before.spent);
    if (movementReceipts(d, def.id).length || moved) abort("MOVE_NOT_REJECTED", "El tercer movimiento no fue rechazado (receipt nuevo o estado cambiado).", { step: def.id, receiptsDelta: d, clients: clientRows(snaps) });
    return d;
  };
  let rejectedAt = null;
  while (true) {
    await observe();
    if (rejectedAt == null && proveRejection() && env.clock.now() <= deadline) {
      rejectedAt = env.clock.now();
      deadline = rejectedAt + cfg.stepTimeoutMs; // ventana de observación completa desde el rechazo
    }
    if (env.clock.now() >= deadline) {
      if (rejectedAt == null) abort("REJECTION_UNPROVEN", "Sin traza MOVEMENT_VALIDATE_RESULT de rechazo en stepTimeoutMs (sin reintento).", { step: def.id, trace: rec.trace });
      break;
    }
    await env.clock.sleep(run.pollMs);
  }
  // Cierre de flujos por marcador único (traza P1 y traza Primary), sin orden global entre conexiones.
  const streams = await instruments.closeStreams(run.ctx.timeouts.confirmTimeoutMs);
  if (streams.missing.length) abort("REJECTION_UNPROVEN", "Sin marcador de cierre de flujo dentro de confirmTimeoutMs (sin reintento; llegada medida desde el despacho de la barrera).", { step: def.id, markerTimeout: streams.missing, markerLate: streams.late, barrier: streams.timing, trace: rec.trace });
  const d = await observe();
  if (d.some(r => !TERMINAL.has(r.status))) abort("SCENARIO_PENDING", "Transacciones pendientes tras el rechazo.", { step: def.id, receiptsDelta: d });
  // Recálculo único sobre la ventana completa: cualquier PREUPDATE/VALIDATE adicional o traza de commit invalida.
  const m3 = recalcM3(run, def, mark, streams.found, streams.timing);
  rec.trace = m3.value.window;
  run.ev.record("M3_REJECTION", { step: def.id, target: { profile: run.mover.profile, targetId: run.mover.targetId }, value: m3.value });
  if (!m3.ok) abort("REJECTION_UNPROVEN", "Rechazo no demostrado en la ventana completa [marca, marcador de cada flujo] (traza adicional, contradictoria o ilegible).", { step: def.id, recalculation: m3.value });
  const cut = await instruments.visCutoff(run.hiddenMark, streams.found);
  run.visCutoff = cut;
  run.ev.record("VIS_CUTOFF", { step: def.id, target: { profile: run.mover.profile, targetId: run.mover.targetId }, session: { id: instruments.vis?.name ?? null, contextId: instruments.ctxId }, readable: cut.finalRead != null, value: cut });
  if (!cut.reached) {
    if (cut.visibleInIVis) abort("BACKGROUND_LOST", "La pestaña /game de P1 no estuvo hidden en todo I_VIS (B → VIS_CUTOFF).", { step: def.id, visCutoff: cut });
    abort("BACKGROUND_UNCONFIRMED", "No se alcanzó VIS_CUTOFF (lectura final de visibilidad imposible o no hidden).", { step: def.id, visCutoff: cut });
  }
  rec.after = { rejected: true, x: def.before.x, y: cfg.originY, movementSpent: def.before.spent, observedMs: env.clock.now() - rejectedAt, markers: m3.value.markers };
}

// ---------- V ----------
async function verifyStep(env, run, rec) {
  const { snaps, receipts } = await revalidate(env, run, { step: "V", expect: null, requireHidden: false });
  const mine = receipts.filter(r => run.txIds.has(r.transactionId) || !run.baselineIds.has(r.transactionId));
  rec.after = { scenarioReceipts: mine };
  const bad = mine.filter(r => !TERMINAL.has(r.status));
  if (bad.some(r => r.status === "recovery-required")) abort("RECOVERY_REQUIRED", "Receipts del escenario en recovery-required.", { step: "V", receipts: bad });
  if (bad.length) abort("SCENARIO_PENDING", "Receipts del escenario pendientes.", { step: "V", receipts: bad });
  run.ev.record("V", { step: "V", target: { profile: run.primary.profile, targetId: run.primary.targetId }, value: { ok: true, scenarioReceipts: mine, clients: clientRows(snaps) } });
}

// ---------- Orquestación (R6, R2.1 A.2 nivel 1 + R2.2 A3) ----------
// Un único try/catch/finally externo cubre PRECONFIG, C0, LOCK, LOCK_IDENTITY, PHASE0, SCENARIO, CLEANUP y
// LOCK_DIAGNOSIS; si `finish` lanza, minimalReport() (pura) emite el informe con phase REPORT.
export async function runMovementR12(env, { config, authorized } = {}) {
  const ctl = { phase: "PRECONFIG", effectsStarted: [], failure: null, base: null, lock: null, run: null, ev: null, t0: null, startedAt: null };
  const metrics = { totalMs: 0, phase0Ms: 0, scenarioMs: 0, humanInterventions: [], blockingCodes: [] };
  const scenario = { id: SCENARIO_ID, runId: null, cdpScope: CDP_SCOPE, binding: null, steps: [], visibility: [], anomalies: [], residual: emptyResidual(),
    visCutoff: null, lock: null, evidence: [], verification: null };
  const extraChecks = [];
  const scenarioCheck = (status, code, action, evidence) => extraChecks.push({ ...check("SCENARIO", status, { code, action, evidence }), gates: [SCENARIO_ID] });
  try {
    try {
      ctl.t0 = env.clock.now();
      ctl.startedAt = new Date(ctl.t0).toISOString();
      scenario.runId = randomUUID();
      ctl.ev = makeEvidence(env, scenario.runId, scenario.evidence);
      await runBody(env, config, authorized, { ctl, metrics, scenario, scenarioCheck, extraChecks });
    } catch (error) {
      ctl.failure ??= failureOf(ctl.phase, error);
    } finally {
      await releaseAndDiagnose(env, ctl, scenario);
    }
    ctl.phase = "REPORT";
    return { report: finishReport(env, config, { ctl, metrics, scenario, extraChecks }) };
  } catch (error) {
    let snap = {};
    try {
      snap = { startedAt: typeof ctl.startedAt === "string" ? ctl.startedAt : null, effectsStarted: ctl.effectsStarted.map(String),
        scenarioStarted: scenario.residual?.scenarioStarted === true, obligations: [FAILURE_OBLIGATION] };
    } catch { snap = {}; }
    return { report: minimalReport({ ...snap, phase: "REPORT", error }) };
  }
}

const FAILURE_OBLIGATION = "Revisar el residual antes de repetir: receipts movement.* no terminales, saldo y posición 5/5, about:blank propia del perfil P1, trazas y binding (recargar /game de P1 y del Primary) y el lock con `plat01a status`. El reset del fixture es manual.";
const LOCK_UNPROVEN_OBLIGATION = "Lock de propiedad no probada: no se liberó. Al terminar este proceso queda huérfano; verificar con `plat01a status` y el listado de procesos que el pid ya no vive. La próxima adquisición de PLAT-01A lo recupera (plat01a.lock.recover, replacedOrphan). Sin borrado manual.";

async function runBody(env, config, authorized, { ctl, metrics, scenario, scenarioCheck, extraChecks }) {
  const { errors, cfg } = validateScenarioConfig(config);
  ctl.phase = "C0";
  const { c0, ctx } = await evaluateConfig(env, config, authorized);
  ctl.base = { checks: [c0] };
  if (!ctx) return;
  if (errors.length) {
    scenarioCheck("FAIL", "FIXTURE_INVALID", "Corregir scenarios.movementR12 / perfil P1 (valores fijos del contrato).", { errors });
    return;
  }
  ctl.ev.record("RUN_CONFIG", { phase: "PRECONFIG", value: { originX: cfg.originX, originY: cfg.originY, allowance: ALLOWANCE, stepTimeoutMs: cfg.stepTimeoutMs,
    pollMs: ctx.timeouts.pollMs, confirmTimeoutMs: ctx.timeouts.confirmTimeoutMs, profiles: PROFILE_COUNT } });

  // §1: lock único, tomado una vez y retenido de Fase 0 a la limpieza.
  ctl.phase = "LOCK";
  const lock = await acquireLock(env, ctx, SCENARIO_ID);
  ctl.base.checks.push(lock.check);
  if (!lock.release) return; // ocupado o ilegible: no hay lock propio que liberar
  const file = env.path.join(ctx.stateDir, LOCK_FILE);
  ctl.lock = { release: lock.release, file, released: false };
  scenario.lock = { path: file, ownership: null, ownBody: null, reasons: [], releaseCalls: 0, diagnosis: null, orphanRecovered: lock.check?.evidence?.replacedOrphan ?? null };

  // R2.2 A3.3.1: propiedad inicial probada bajo lock, antes de cualquier efecto.
  ctl.phase = "LOCK_IDENTITY";
  const own = await proveLockOwnership(env, file, ctl.t0);
  scenario.lock.ownership = own.proven ? "PROVEN" : "UNPROVEN";
  scenario.lock.reasons = own.reasons;
  if (!own.proven) {
    // A3.3.2: BLOCKED, cero prepare, cero release; posible residual propio declarado con su recuperación.
    scenario.residual.lock = { state: "POSSIBLY_OWN_RESIDUAL", path: file, ...(own.observedBody != null ? { observedBody: own.observedBody } : { readError: own.readError }) };
    return;
  }
  scenario.lock.ownBody = own.ownBody;
  ctl.ev.record("LOCK_OWNERSHIP", { phase: "LOCK_IDENTITY", step: "LOCK", value: { ownership: "PROVEN", body: own.ownBody } });

  ctl.phase = "PHASE0";
  ctl.effectsStarted.push("prepare");
  const p0 = env.clock.now();
  let prep;
  try {
    ({ report: prep } = await runCommand(env, { command: "prepare", config, authorized, heldLock: { ...lock, heldBy: SCENARIO_ID } }));
  } finally {
    metrics.phase0Ms = env.clock.now() - p0;
  }
  ctl.base = prep;
  if (prep?.verdict !== "READY") return; // bloqueos de PLAT-01A, sin escenario
  ctl.ev.record("PHASE0", { phase: "PHASE0", step: "PHASE0", value: { verdict: prep.verdict } });

  ctl.phase = "SCENARIO";
  const s0 = env.clock.now();
  try {
    await runScenario(env, ctx, cfg, scenario, scenarioCheck, c => extraChecks.push(c), ctl);
  } finally {
    metrics.scenarioMs = env.clock.now() - s0;
  }
}

// A3.3.1: propiedad probada sólo si el body leído es JSON completo con pid propio, command movement-r12,
// `at` ISO dentro de [runStart, ahora] y createdAt conocido (no nulo) e igual al del proceso propio.
async function proveLockOwnership(env, file, runStart) {
  const out = { proven: false, reasons: [], ownBody: null, observedBody: null, readError: null };
  let text;
  try { text = String(await env.fs.readFile(file)); } catch (error) { out.readError = errInfo(error); out.reasons.push("lectura del lock fallida"); return out; }
  out.observedBody = text;
  let body;
  try { body = JSON.parse(text); } catch { out.reasons.push("JSON inválido o lectura parcial"); return out; }
  if (!body || typeof body !== "object" || Array.isArray(body)) { out.reasons.push("body no es un objeto"); return out; }
  let self = null;
  try { self = await env.proc.getProcess(env.proc.selfPid); } catch (error) { out.reasons.push(`proceso propio ilegible: ${errInfo(error).message}`); }
  if (body.pid !== env.proc.selfPid) out.reasons.push("pid distinto del proceso propio");
  if (body.command !== SCENARIO_ID) out.reasons.push("command distinto de movement-r12");
  const at = typeof body.at === "string" ? Date.parse(body.at) : NaN;
  const now = env.clock.now();
  if (!(Number.isFinite(at) && new Date(at).toISOString() === body.at && at >= runStart && at <= now)) out.reasons.push("sello `at` inválido o fuera de la corrida");
  if (self?.createdAt == null || body.createdAt == null) out.reasons.push("createdAt desconocido (nulo): no prueba identidad");
  else if (self.createdAt !== body.createdAt) out.reasons.push("createdAt distinto del proceso propio");
  if (!out.reasons.length) { out.proven = true; out.ownBody = text; }
  return out;
}

// A3.3.3: liberación única sólo con propiedad probada y una sola relectura. Sólo ENOENT acredita RELEASED.
async function diagnoseLock(env, file, ownBody) {
  let text;
  try { text = String(await env.fs.readFile(file)); } catch (error) {
    if (error?.code === "ENOENT") return { state: "RELEASED" };
    return { state: "UNREADABLE", error: errInfo(error) };
  }
  if (text === ownBody) return { state: "RESIDUAL_SELF" };
  let body;
  try { body = JSON.parse(text); } catch { return { state: "UNREADABLE", observed: text.slice(0, 500), error: { kind: null, code: null, message: "JSON inválido o lectura parcial" } }; }
  if (body && typeof body === "object" && Number.isInteger(body.pid) && typeof body.command === "string" && body.command && typeof body.at === "string") {
    return { state: "HELD_BY_OTHER", holder: { pid: body.pid, command: body.command, at: body.at } };
  }
  return { state: "UNREADABLE", observed: text.slice(0, 500), error: { kind: null, code: null, message: "body no atribuible a un holder" } };
}
async function releaseAndDiagnose(env, ctl, scenario) {
  const L = ctl.lock;
  if (!L || L.released || scenario.lock?.ownership !== "PROVEN") return;
  L.released = true;
  ctl.phase = "LOCK_DIAGNOSIS";
  try {
    scenario.lock.releaseCalls++;
    try { await L.release(); } catch (error) { scenario.lock.releaseError = errInfo(error); }
    scenario.lock.diagnosis = await diagnoseLock(env, L.file, scenario.lock.ownBody);
    ctl.ev?.record("LOCK_RELEASE", { phase: "LOCK_DIAGNOSIS", step: "LOCK", value: scenario.lock.diagnosis });
  } catch (error) {
    ctl.failure ??= failureOf("LOCK_DIAGNOSIS", error);
  }
}
// A3.3.4: el diagnóstico sólo puede empeorar el veredicto (FAIL previo se conserva por agregación).
function lockChecks(scenario) {
  const out = [];
  const L = scenario.lock;
  if (!L) return out;
  const add = (id, status, code, action, evidence) => out.push({ ...check(id, status, { code, action, evidence }), gates: [SCENARIO_ID] });
  if (L.ownership === "UNPROVEN") add("LOCK_OWNERSHIP", "BLOCKED", "LOCK_OWNERSHIP_UNPROVEN", LOCK_UNPROVEN_OBLIGATION, { path: L.path, reasons: L.reasons, residual: scenario.residual.lock ?? null });
  const d = L.diagnosis;
  if (L.ownership === "PROVEN") {
    if (!d) add("LOCK_RELEASE", "BLOCKED", "LOCK_STATE_UNREADABLE", "El lock no pudo diagnosticarse tras la liberación; revisar con `plat01a status` (sin borrado).", { path: L.path });
    else if (d.state === "RELEASED") out.push({ ...check("LOCK_RELEASE", "PASS", { evidence: { path: L.path, state: d.state } }), gates: [SCENARIO_ID] });
    else if (d.state === "RESIDUAL_SELF") add("LOCK_RELEASE", "BLOCKED", "CLEANUP_UNCONFIRMED", "El lock propio quedó tras la liberación (releaseLock absorbió un error): verificar con `plat01a status`; la recuperación de huérfanos de PLAT-01A lo reemplaza cuando el pid termina. Sin borrado manual.", { path: L.path, state: d.state, releaseError: L.releaseError ?? null });
    else if (d.state === "HELD_BY_OTHER") add("LOCK_RELEASE", "BLOCKED", "LOCK_HELD_BY_SUCCESSOR", "Otra corrida tomó el lock tras la liberación: no es un error de esta corrida; no tocarlo y repetir cuando termine.", { path: L.path, state: d.state, holder: d.holder });
    else add("LOCK_RELEASE", "BLOCKED", "LOCK_STATE_UNREADABLE", "Lock ilegible tras la liberación: revisar manualmente (no se borra).", { path: L.path, ...d });
  }
  return out;
}

function computeObligations(ctl, scenario) {
  const out = [];
  const add = a => { if (typeof a === "string" && !out.includes(a)) out.push(a); };
  const r = scenario.residual;
  for (const a of Array.isArray(r.recovery) ? r.recovery : []) add(a);
  const L = scenario.lock;
  if (L?.ownership === "UNPROVEN") add(LOCK_UNPROVEN_OBLIGATION);
  for (const c of lockChecks(scenario)) if (c.status !== "PASS") add(c.action);
  if (ctl.failure) {
    if (r.scenarioStarted && r.readCompleted !== true) add("Recargar /game de P1 y del Primary (traza y binding pudieron quedar activos) y cerrar a mano la about:blank propia del perfil P1 si quedó abierta.");
    if (ctl.effectsStarted.length || r.scenarioStarted) add(FAILURE_OBLIGATION);
  }
  return out;
}

function finishReport(env, config, { ctl, metrics, scenario, extraChecks }) {
  const failureChecks = ctl.failure ? [{ ...check(ctl.failure.phase, "FAIL", { code: "NO_EVIDENCE", action: FAILURE_ACTION, evidence: { failure: ctl.failure } }), gates: [SCENARIO_ID] }] : [];
  const checks = [...(Array.isArray(ctl.base?.checks) ? ctl.base.checks : []), ...extraChecks, ...lockChecks(scenario), ...failureChecks];
  // Verificador final (A.4): READY sólo si verifyRun recalcula todo el contenido obligatorio desde la evidencia
  // y (R9) verifyGate1 liga esa evidencia a las identidades autorizadas de la configuración.
  let verification;
  try { verification = verifyGate1(scenario.evidence, { runId: scenario.runId, config }); } catch (error) { verification = { ready: false, causes: [{ step: null, code: "NO_EVIDENCE", cause: `verifyRun lanzó: ${errInfo(error).message}` }], invalidated: [], contents: {} }; }
  scenario.verification = verification;
  const invalidatedPass = [];
  for (const inv of verification.invalidated) {
    const st = scenario.steps.find(x => x.id === inv.step);
    if (st && st.status === "PASS") { st.invalidated = { code: inv.code, transactionId: inv.transactionId, reason: inv.cause }; invalidatedPass.push(inv); }
  }
  if (invalidatedPass.length) checks.push({ ...check("VERIFY", "FAIL", { code: "RECEIPT_MISMATCH", action: "Contradicción posterior: un receipt adicional vinculado a un paso ya favorable lo invalida (MOV-02).", evidence: { invalidated: invalidatedPass } }), gates: [SCENARIO_ID] });
  if (aggregate(checks) === "READY" && !verification.ready) {
    checks.push({ ...check("VERIFY", "BLOCKED", { code: verification.causes[0]?.code ?? "NO_EVIDENCE", action: "El verificador final no encontró la evidencia positiva obligatoria; revisar el residual.", evidence: { causes: verification.causes } }), gates: [SCENARIO_ID] });
  }
  const verdict = aggregate(checks);
  const blockers = collectBlockers(checks);
  metrics.totalMs = env.clock.now() - ctl.t0;
  metrics.blockingCodes = [...new Set(blockers.map(bk => bk.code))];
  metrics.humanInterventions = blockers.filter(bk => HUMAN_CODES.has(bk.code)).map(bk => ({ code: bk.code, ...(bk.profile ? { profile: bk.profile } : {}) }));
  scenario.residual.unknown = scenario.residual.readCompleted !== true;
  return {
    ...(ctl.base ?? buildReport({ command: SCENARIO_ID, startedAt: ctl.startedAt, finishedAt: null, config, checks: [] })),
    schema: SCHEMA, command: SCENARIO_ID, startedAt: ctl.startedAt, finishedAt: new Date(env.clock.now()).toISOString(),
    verdict, checks, blockers, scenario, metrics,
    failure: ctl.failure, effectsStarted: [...ctl.effectsStarted], obligations: computeObligations(ctl, scenario)
  };
}

// Informe mínimo puro (A.2): sin estado mutable ni entorno; parseable siempre. Lo usan el escenario (REPORT) y la CLI.
export function minimalReport({ startedAt = null, phase = "REPORT", error = null, effectsStarted = null, obligations = [], scenarioStarted = null } = {}) {
  const failure = { phase: String(phase), error: describeError(error), original: true };
  const action = FAILURE_ACTION;
  return {
    schema: SCHEMA, command: SCENARIO_ID, startedAt: typeof startedAt === "string" ? startedAt : null, finishedAt: null, verdict: "FAIL",
    checks: [{ id: failure.phase, status: "FAIL", code: "NO_EVIDENCE", action, evidence: { failure }, gates: [SCENARIO_ID] }],
    blockers: [{ code: "NO_EVIDENCE", check: failure.phase, action }],
    failure, effectsStarted: Array.isArray(effectsStarted) ? effectsStarted.map(String) : null,
    obligations: Array.isArray(obligations) ? obligations.map(String) : [],
    scenario: { id: SCENARIO_ID, steps: [], residual: { scenarioStarted: typeof scenarioStarted === "boolean" ? scenarioStarted : null, unknown: true } },
    metrics: { totalMs: null, phase0Ms: null, scenarioMs: null, humanInterventions: [], blockingCodes: ["NO_EVIDENCE"] }
  };
}

function emptyResidual() {
  return { tokenX: null, tokenY: null, movementSpent: null, scenarioReceipts: null, baselineAvailable: null, receipts: null, blankTabClosed: null, instrumentationRestored: null, scenarioStarted: false };
}

async function runScenario(env, ctx, cfg, scenario, scenarioCheck, extraCheck, ctl) {
  const instruments = new Instruments(env, scenario.runId);
  instruments.probeWaitMs = ctx.timeouts.pollMs;
  instruments.pollMs = ctx.timeouts.pollMs;
  const run = { cfg, ctx, instruments, calls: [], txIds: new Set(), baselineIds: null, hiddenMark: 0, pollMs: ctx.timeouts.pollMs, blank: null,
    ev: ctl.ev, effects: ctl.effectsStarted, visCutoff: null };
  ctl.run = run;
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
    rf.before = { receipts: movementReceipts(base, "F").length };
    run.ev.record("F_BASELINE", { step: "F", target: { profile: run.primary.profile, targetId: run.primary.targetId },
      value: { ids: base.map(r => r.transactionId), unique: true, open: 0, bindingOk: true, binding: run.binding, clients: rf.clients,
        // R11 (A-R9-P1-01): asignación efectiva perfil → target /game, tomada de la selección verificada 5/5 (no de las filas).
        targets: run.clients.map(c => ({ profile: c.profile, targetId: c.targetId })) } });
    end();

    // B — about:blank propia en el perfil P1 verificado (Q3); /game de P1 → hidden observado.
    const rb = begin("B");
    await revalidate(env, run, { step: "B", expect: { x: cfg.originX, spent: 0, remaining: ALLOWANCE }, requireHidden: false });
    let initial;
    try {
      run.effects.push("instrumentation");
      await instruments.attachTrace(run.mover.profile, run.mover.ws, "P1", run.mover.targetId);
      await instruments.attachTrace(run.primary.profile, run.primary.ws, "Primary", run.primary.targetId);
      initial = await instruments.attachVisibility(run.mover.profile, run.mover.ws, run.mover.targetId);
    } catch (error) {
      // Instrumentación sin ACK: resultado ambiguo; sin efectos de juego y con la restauración ya registrada.
      abort("TRACE_MISSING", "No se confirmó la instrumentación (traza/visibilidad); sin efectos. Re-ejecutar.", { step: "B", error: String(error?.message ?? error) });
    }
    const adopt = await adoptBrowser(env, ctx, run.mover.profileRef, { allowLaunch: false });
    if (!adopt.ok) abort("BINDING_DRIFT", "El navegador del perfil P1 dejó de ser el verificado; no se abre pestaña.", { adopt: adopt.evidence });
    const markB = instruments.mark();
    run.blank = { port: run.mover.cdpPort, id: null, closed: false };
    run.effects.push("about:blank");
    const created = await env.cdp.createTarget(run.mover.cdpPort, "about:blank");
    run.blank.id = created?.id ?? null;
    if (!run.blank.id) abort("BACKGROUND_UNCONFIRMED", "No se pudo crear la pestaña about:blank.", {});
    run.ev.record("B_BLANK", { step: "B", target: { profile: run.mover.profile, targetId: run.blank.id }, value: { blankTargetId: run.blank.id, port: run.blank.port } });
    await env.cdp.activateTarget(run.mover.cdpPort, run.blank.id);
    const dl = env.clock.now() + cfg.stepTimeoutMs;
    let p1;
    while (true) {
      // Toda lectura posterior al vínculo pasa por la misma compuerta (5/5 clientes + receipts admitidos).
      const all = await readAll(env, run);
      assertClients(run, all, "B");
      assertSessions(run, "B");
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
    run.ev.record("B_HIDDEN", { step: "B", target: { profile: run.mover.profile, targetId: run.mover.targetId }, session: { id: instruments.vis?.name ?? null, contextId: instruments.ctxId },
      value: { visibilityState: p1.visibilityState, initial, hiddenMark: run.hiddenMark } });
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
    ctl.phase = "CLEANUP";
    try {
      await cleanup(env, run, scenario, instruments);
    } catch (error) {
      // Excepción en la limpieza: el informe la conserva (phase CLEANUP) con obligaciones; nunca READY.
      ctl.failure ??= failureOf("CLEANUP", error);
      scenario.residual.cleanupError = String(error?.stack ?? error);
      scenario.residual.instrumentationRestored ??= false;
    }
    scenario.visCutoff = run.visCutoff ?? { reached: false, reason: "M3 no completó su ventana; VIS_CUTOFF no alcanzado" };
    let gateChecks;
    try { gateChecks = readyGate(run, scenario); } catch (error) {
      // Una excepción al evaluar las condiciones nunca se convierte en READY ni pierde el informe.
      gateChecks = [{ ...check("RESIDUAL", "BLOCKED", { code: "NO_EVIDENCE", action: "No se pudieron evaluar las condiciones de READY; revisar el residual.", evidence: { error: String(error?.stack ?? error) } }), gates: [SCENARIO_ID] }];
    }
    for (const c of gateChecks) extraCheck(c);
  }
}


// Vista de compuerta (R5, conservada): CLEANUP / RESIDUAL con sus códigos específicos. El veredicto READY además
// exige verifyRun (A.4) en finishReport: ningún camino a READY lo evita.
// Condiciones necesarias para READY (centralizadas). Cualquier condición no demostrada impide READY:
export function readyGate(run, scenario) {
  const out = [];
  const add = (id, code, action, evidence) => out.push({ ...check(id, "BLOCKED", { code, action, evidence }), gates: [SCENARIO_ID] });
  const r = scenario.residual;
  const problems = [];
  if (r.instrumentationRestored !== true) problems.push({ what: "instrumentation", errors: Array.isArray(r.instrumentationErrors) ? r.instrumentationErrors : [], binding: r.binding?.state ?? null,
    sessions: Array.isArray(r.cdp?.sessions) ? r.cdp.sessions.map(x => ({ name: x.name, kind: x.kind })) : null });
  if (run.blank && r.blankTabClosed !== true) problems.push({ what: "about:blank", present: r.blankTabPresent ?? null, error: r.blankTabError ?? null });
  if (problems.length) add("CLEANUP", "CLEANUP_UNCONFIRMED", "Cerrar a mano la about:blank del perfil P1 y/o recargar P1 y el Primary (traza y oyente de visibilidad).", { problems, recovery: Array.isArray(r.recovery) ? r.recovery : [], cdpScope: CDP_SCOPE });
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

// finally (I10, §6.5, R6 A.1): retirada verificada de la instrumentación, cierre confirmado de las 3 sesiones
// instrumentadas (cdpScope acotado: sin afirmación sobre las conexiones transitorias de cdpCall), sólo la pestaña
// propia cerrada, residual siempre declarado.
async function cleanup(env, run, scenario, instruments) {
  const r = scenario.residual;
  const backstop = Math.max(Number(run.ctx.timeouts.confirmTimeoutMs) || 0, SESSION_CONFIRM_MS) + run.pollMs;
  const budget = Number(run.ctx.timeouts.confirmTimeoutMs);
  const t = await instruments.teardown(backstop, Number.isFinite(budget) && budget > 0 ? budget : undefined);
  r.binding = t.binding;
  r.bindingStub = t.binding.stub ?? null;
  r.cdp = { scope: CDP_SCOPE, sessions: t.sessions };
  r.instrumentationRestored = t.ok;
  r.visibilityAfterCutoff = instruments.visibility.filter(v => v.afterCutoff).map(({ at, state }) => ({ at, state }));
  if (instruments.errors.length) {
    r.instrumentationErrors = instruments.errors;
    (r.recovery ??= []).push("Recargar las pestañas /game de P1 y del Primary para descartar traza/oyente/binding activos.");
  }
  const premature = t.sessions.filter(x => x.kind === "PREMATURE_DISCONNECT").map(x => x.name);
  if (premature.length) (r.recovery ??= []).push(`Recargar /game de P1 y del Primary: sesión CDP desconectada sin pedido (${premature.join(", ")}); nunca cuenta como limpieza.`);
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
      try {
        const list = await env.cdp.listTargets(run.blank.port);
        present = list.some(x => x.id === run.blank.id);
        r.p1TargetIds = list.map(x => x?.id ?? null);
      } catch { present = null; }
      if (present === false) { r.blankTabPresent = false; break; }
      if (env.clock.now() >= deadline) { r.blankTabPresent = present; r.blankTabError ??= present === null ? "sin lectura de targets" : "la pestaña sigue abierta"; break; }
      await env.clock.sleep(run.pollMs);
    }
    // Confirmado sólo si el target ya no existe y no hubo respuesta negativa ni excepción (sin ambigüedad).
    r.blankTabClosed = r.blankTabPresent === false && !r.blankTabError;
    if (!r.blankTabClosed) (r.recovery ??= []).push(r.blankTabPresent === false ? "Verificar que el perfil P1 no tenga pestañas about:blank extra." : "Cerrar a mano la about:blank del perfil P1.");
  } else r.blankTabClosed = run.blank ? false : null;
  scenario.visibility = instruments.visibility.map(({ at, state, initial, afterCutoff }) => ({ at, state, ...(initial ? { initial: true } : {}), ...(afterCutoff ? { afterCutoff: true } : {}) }));
  run.ev.record("CLEANUP", { step: "CLEANUP", phase: "CLEANUP", session: { id: instruments.vis?.name ?? null, contextId: instruments.ctxId },
    value: { binding: t.binding.state, bindingReasons: Array.isArray(t.binding.reasons) ? t.binding.reasons : [], stub: r.bindingStub, visOff: t.visOff === true, traceRestored: t.traceRestored === true,
      sessions: t.sessions.map(x => ({ name: x.name, profile: x.profile ?? null, targetId: x.targetId ?? null, kind: x.kind,
        requestedAt: x.requestedAt ?? null, closedAt: x.closedAt ?? null, budgetMs: x.budgetMs ?? null })), blankAbsent: r.blankTabClosed === true, scope: CDP_SCOPE,
      p1TargetIds: r.blankTabClosed === true && Array.isArray(r.p1TargetIds) ? r.p1TargetIds : null } });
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
    let linkedUnknown = [];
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
      // Contradicción posterior (A.4): receipts desconocidos con traza vinculada a P1/token y su trayecto.
      linkedUnknown = r.receipts.unknown.map(u => ({ transactionId: u.transactionId,
        routes: instruments.traces.filter(({ record: x }) => x.transactionId === u.transactionId && traceUser(x) === run.binding?.userId && x.tokenUuid === run.tokenUuid)
          .map(({ record: x }) => ({ originX: Number(x.originX), originY: Number(x.originY), destinationX: Number(x.destinationX), destinationY: Number(x.destinationY) })) }))
        .filter(u => u.routes.length);
    }
    if (!s?.ready) r.readError = s?.error ?? "cliente no listo";
    r.readCompleted = true;
    run.ev.record("RESIDUAL", { step: "RESIDUAL", phase: "CLEANUP", target: { profile: reader.profile, targetId: reader.targetId ?? null }, readable: !!s?.ready,
      value: { provenance: r.provenance, clients: r.clients, tokenX: r.tokenX, tokenY: r.tokenY, movementSpent: r.movementSpent, baselineAvailable: r.baselineAvailable, receipts: r.receipts, linkedUnknown } });
  }
}

// ---------- Verificador final de evidencia positiva (R2.1 A.4) ----------
// Recalcula una sola vez, al final, todo el contenido obligatorio para READY desde la evidencia congelada. No usa
// el estado de los pasos: un paso COMPLETED_NO_ABORT sin su evidencia no es READY. Una contradicción posterior
// (receipt adicional vinculado al trayecto de un paso) invalida ese paso.
// verifyRun es la capa de COHERENCIA INTERNA de la evidencia (R6–R10): no liga la corrida a identidades autorizadas y su
// `ready` no es un READY certificable. El único veredicto de Gate 1 es verifyGate1 (finishReport). Consumidores de
// verifyRun en el repo (R10): finishReport vía verifyGate1 y los tests de coherencia R6–R9; ningún otro módulo.
export function verifyRun(evidence, { runId: expectedRunId = null } = {}) {
  const causes = [];
  const invalidated = [];
  const contents = {};
  if (!Array.isArray(evidence)) return { ready: false, causes: [{ step: null, code: "NO_EVIDENCE", cause: "evidencia ausente" }], invalidated, contents };
  const one = (kind, step) => {
    const xs = evidence.filter(e => e && e.kind === kind && (step === undefined || e.step === step));
    return xs.length === 1 && xs[0].readable === true && xs[0].value && typeof xs[0].value === "object" ? xs[0].value : null;
  };
  const need = (key, ok, step, code, cause) => { contents[key] = !!ok && contents[key] !== false; if (!ok) causes.push({ step, code, cause }); return !!ok; };
  const isInt = v => Number.isInteger(v);
  const cfg = one("RUN_CONFIG");
  need("config", cfg && isInt(cfg.originX) && isInt(cfg.originY) && isInt(cfg.allowance), "RUN", "NO_EVIDENCE", "configuración de la corrida (congelada) ausente");
  need("phase0", one("PHASE0", "PHASE0")?.verdict === "READY", "PHASE0", "NO_EVIDENCE", "Fase 0 READY sin evidencia");
  need("lockOwnership", one("LOCK_OWNERSHIP", "LOCK")?.ownership === "PROVEN", "LOCK", "LOCK_OWNERSHIP_UNPROVEN", "propiedad inicial del lock no probada");
  const f = one("F_BASELINE", "F");
  need("fixture", f && Array.isArray(f.ids) && new Set(f.ids).size === f.ids.length && f.unique === true && f.open === 0 && f.bindingOk === true, "F", "NO_EVIDENCE", "F sin binding y baseline legibles, únicos y sin abiertos");
  const bb = one("B_BLANK", "B"), bh = one("B_HIDDEN", "B");
  need("blank", typeof bb?.blankTargetId === "string" && bb.blankTargetId && bh?.visibilityState === "hidden", "B", "BACKGROUND_UNCONFIRMED", "B sin about:blank propia o sin P1 hidden observado");
  const cut = one("VIS_CUTOFF", "M3");
  need("visibility", cut?.reached === true && cut.visibleInIVis === 0 && cut.finalRead?.visibilityState === "hidden" && cut.finalRead?.handler === true && cut.markers?.P1 != null && cut.markers?.Primary != null,
    "I_VIS", "BACKGROUND_UNCONFIRMED", "visibilidad hidden continua de P1 en I_VIS (B → VIS_CUTOFF) no acreditada");
  const moves = { M1: one("MOVE", "M1"), M2: one("MOVE", "M2") };
  const expectSpent = { M1: [0, 1], M2: [1, 2] };
  for (const id of ["M1", "M2"]) {
    const m = moves[id];
    need(id.toLowerCase(), m && typeof m.transactionId === "string" && m.transactionId && m.linked === 1 && m.converged === PROFILE_COUNT && m.beforeDeadline === true &&
      m.spentBefore === expectSpent[id][0] && m.spentAfter === expectSpent[id][1] && m.command === "movement.commit" && m.status === "completed",
      id, "NO_EVIDENCE", `${id} sin transactionId con traza vinculada, convergencia 5/5 antes del plazo y gasto ${expectSpent[id].join("→")}`);
  }
  if (moves.M1 && moves.M2) need("m2", moves.M1.transactionId !== moves.M2.transactionId, "M2", "RECEIPT_MISMATCH", "M1 y M2 sin transactionId distintos");
  const m3c = one("M3_CALL", "M3"), m3 = one("M3_REJECTION", "M3");
  need("m3", m3c?.called === true && m3?.result === "REJECTED" && m3.pre === 1 && m3.val === 1 && m3.extra === 0 && m3.contradicting === 0 && m3.malformed === 0 &&
    m3.markers?.P1 != null && m3.markers?.Primary != null, "M3", "REJECTION_UNPROVEN", "M3 sin llamada confirmada y rechazo único recalculado con marcadores de ambos flujos");
  need("v", one("V", "V")?.ok === true, "V", "NO_EVIDENCE", "V sin evidencia");
  const cl = one("CLEANUP", "CLEANUP");
  need("cleanup", cl && cl.binding === "EXECUTED_REMOVED" && cl.visOff === true && cl.traceRestored === true && cl.blankAbsent === true && cl.scope === CDP_SCOPE &&
    Array.isArray(cl.sessions) && cl.sessions.length === 3 && cl.sessions.every(x => x.kind === "REQUESTED_CLOSE_CONFIRMED"), "CLEANUP", "CLEANUP_UNCONFIRMED",
    "limpieza no confirmada (binding EXECUTED_REMOVED, VIS_OFF, traza, 3 sesiones REQUESTED_CLOSE_CONFIRMED, about:blank ausente)");
  const res = one("RESIDUAL", "RESIDUAL");
  const rows = Array.isArray(res?.clients) ? res.clients : null;
  need("residual", res && res.provenance?.ok === true && rows && rows.length === PROFILE_COUNT && cfg &&
    res.tokenX === cfg.originX && res.tokenY === cfg.originY && res.movementSpent === cfg.allowance &&
    rows.every(c => c.sourceX === cfg.originX && c.sourceY === cfg.originY && c.movementSpent === cfg.allowance), "RESIDUAL", "BINDING_DRIFT", "residual sin procedencia 5/5 o fuera del estado final (origen, gasto 2)");
  const att = res?.receipts;
  const arr = v => (Array.isArray(v) ? v : null);
  const scen = arr(att?.scenario), unknown = arr(att?.unknown), missing = arr(att?.missingAdmitted), dups = arr(att?.duplicatedIds);
  const txs = [moves.M1?.transactionId, moves.M2?.transactionId].filter(x => typeof x === "string");
  const sIds = scen ? scen.map(x => x.transactionId) : [];
  need("receipts", res && res.baselineAvailable === true && ["ATTRIBUTED", "ATTRIBUTED_EMPTY_BASELINE"].includes(att?.status) && scen && unknown && missing && dups &&
    unknown.length === 0 && missing.length === 0 && dups.length === 0 && txs.length === 2 && sIds.length === 2 && new Set(sIds).size === 2 && txs.every(id => sIds.includes(id)) &&
    scen.every(x => x.command === "movement.commit" && x.status === "completed"), "RESIDUAL", "RECEIPT_MISMATCH", "receipts finales distintos de exactamente los admitidos de M1 y M2");
  // Contradicción posterior: un receipt desconocido con traza vinculada al trayecto de un paso favorable lo invalida.
  for (const u of Array.isArray(res?.linkedUnknown) ? res.linkedUnknown : []) {
    for (const id of ["M1", "M2"]) {
      const route = moves[id]?.route;
      if (!route) continue;
      if (u.routes.some(x => x.originX === route.from.x && x.originY === route.from.y && x.destinationX === route.to.x && x.destinationY === route.to.y)) {
        invalidated.push({ step: id, code: "RECEIPT_MISMATCH", transactionId: u.transactionId, cause: `receipt adicional ${u.transactionId} vinculado al trayecto de ${id}` });
      }
    }
  }
  for (const inv of invalidated) { contents[inv.step.toLowerCase()] = false; causes.push({ step: inv.step, code: inv.code, cause: inv.cause }); }
  need("lock", one("LOCK_RELEASE", "LOCK")?.state === "RELEASED", "LOCK", "CLEANUP_UNCONFIRMED", "lock no RELEASED (sólo ENOENT acredita la liberación)");
  const rejectEq = (key, step, code, reason, cause) => {
    contents[key] = false;
    causes.push({ step, code, reason, cause });
  };
  verifyEquivalence(evidence, { cfg, moves, m3, cut, cl, res, f, expectedRunId }, rejectEq);
  contents.spendChain = verifyChain(evidence, { cfg, moves, res, f }, rejectEq);
  return { ready: causes.length === 0, causes, invalidated, contents };
}

// R9 (A-P1-02a, A-R8-03): coherencia por cliente de saldos, posiciones y receipts, ligada al binding de F.
// Prueba positiva: gasto 0 (F) → 1 (M1) → 2 (M2) → 2 (V, M3 rechazado) en cada uno de los cinco clientes, cada fila con
// el actor, token, escena, combate, combatiente, Primary y mundo del binding. F no puede contener transacciones del
// escenario; V tiene exactamente los receipts de M1 y M2; en el residual la posición preparada coincide con la persistida.
const BINDING_KEYS = ["userId", "targetId", "sceneId", "actorId", "tokenId", "combatId", "combatantId", "primaryId", "worldId"];
const CONTEXT_KEYS = ["sceneId", "actorId", "tokenId", "combatId", "combatantId", "primaryId", "worldId"];
function verifyChain(evidence, { cfg, moves, res, f }, reject) {
  let ok = true;
  const no = (key, step, code, reason, cause) => { ok = false; reject(key, step, code, reason, cause); };
  const str = v => typeof v === "string" && v.length > 0;
  const b = f?.binding ?? null;
  if (!(b && BINDING_KEYS.every(k => str(b[k])) && Number.isInteger(b.round) && Number.isInteger(b.turn)))
    no("fixture", "F", "BINDING_DRIFT", "BINDING_INCOMPLETE", `binding de F incompleto (${BINDING_KEYS.filter(k => !str(b?.[k])).join(", ") || "round/turn"})`);
  // R10 (A-R9-P1-01): binding.targetId es el target efectivo del mover (P1) en todas sus representaciones:
  // B_HIDDEN, M1, M2, M3_CALL, M3_REJECTION, VIS_CUTOFF y las sesiones instrumentadas de P1 (traza y visibilidad);
  // nunca el target del Primary (F, V, RESIDUAL) ni un valor ajeno.
  const tgtOf = (kind, step) => evidence.find(e => e && e.kind === kind && (step === undefined || e.step === step))?.target ?? null;
  const moverTargets = [tgtOf("B_HIDDEN", "B"), tgtOf("MOVE", "M1"), tgtOf("MOVE", "M2"), tgtOf("M3_CALL", "M3"), tgtOf("M3_REJECTION", "M3"), tgtOf("VIS_CUTOFF", "M3")];
  const primaryTargets = [tgtOf("F_BASELINE", "F"), tgtOf("V", "V"), tgtOf("RESIDUAL", "RESIDUAL")];
  const moverProfile = moverTargets[1]?.profile;
  const clean = evidence.find(e => e && e.kind === "CLEANUP" && e.step === "CLEANUP")?.value ?? null;
  const p1Sessions = (Array.isArray(clean?.sessions) ? clean.sessions : []).filter(x => x?.profile === moverProfile);
  const moverOk = !!b && str(b.targetId) && str(moverProfile) && moverTargets.every(t => t && t.profile === moverProfile && t.targetId === b.targetId) &&
    primaryTargets.every(t => t && t.targetId !== b.targetId) && p1Sessions.length === 2 && p1Sessions.every(x => x.targetId === b.targetId);
  if (!moverOk) no("fixture", "F", "BINDING_DRIFT", "MOVER_TARGET_MISMATCH",
    "binding.targetId distinto del target efectivo de P1 (B_HIDDEN, M1–M3, VIS_CUTOFF, sesiones de traza y visibilidad) o igual al del Primary");
  // R11 (A-R9-P1-01 residual): la coincidencia entre representaciones no basta (una sustitución coordinada las
  // mantiene iguales). Se liga además a dos lecturas independientes de las filas verificadas:
  //  (a) F.targets = asignación efectiva perfil → /game de la selección 5/5 (cinco perfiles y targets distintos);
  //      el mover y el Primary deben ser exactamente su fila;
  //  (b) CLEANUP.p1TargetIds = lista del navegador P1 que confirmó la ausencia de la about:blank: el /game del
  //      mover sigue presente y la about:blank no.
  // La about:blank propia queda separada explícitamente: id propio del perfil P1, nunca el mover ni ningún target de F.
  const assigned = Array.isArray(f?.targets) ? f.targets : null;
  const assignedOk = !!assigned && assigned.length === PROFILE_COUNT && assigned.every(x => x && str(x.profile) && str(x.targetId)) &&
    new Set(assigned.map(x => x.profile)).size === PROFILE_COUNT && new Set(assigned.map(x => x.targetId)).size === PROFILE_COUNT;
  const rowOf = profile => (assignedOk ? assigned.find(x => x.profile === profile) : null);
  // R12 (A-P1-02b): el conjunto de perfiles de la asignación es exactamente el de los clientes de F (los cinco,
  // incluidos los tres no protagonistas). verifyGate1 lo cruza además con la configuración autorizada.
  const fClientNames = Array.isArray(f?.clients) ? f.clients.map(r => r?.profile) : [];
  if (!(assignedOk && fClientNames.length === PROFILE_COUNT && new Set(fClientNames).size === PROFILE_COUNT &&
    assigned.every(x => fClientNames.includes(x.profile))))
    no("fixture", "F", "BINDING_DRIFT", "TARGET_ASSIGNMENT_MISMATCH",
      "asignación perfil → /game de F incompleta o con perfiles distintos de los cinco clientes de F");
  const primaryT = primaryTargets[0];
  const listed = Array.isArray(clean?.p1TargetIds) ? clean.p1TargetIds : null;
  if (!(assignedOk && b && rowOf(moverProfile)?.targetId === b.targetId && primaryT && rowOf(primaryT.profile)?.targetId === primaryT.targetId &&
    listed && listed.includes(b.targetId)))
    no("fixture", "F", "BINDING_DRIFT", "MOVER_TARGET_MISMATCH",
      "target del mover no ligado a la asignación efectiva de F (selección 5/5) ni presente en el navegador P1 tras la limpieza");
  const blankEv = evidence.find(e => e && e.kind === "B_BLANK" && e.step === "B") ?? null;
  const blankId = blankEv?.value?.blankTargetId;
  if (!(str(blankId) && blankEv.target?.profile === moverProfile && blankEv.target?.targetId === blankId && b && blankId !== b.targetId &&
    (!assigned || !assigned.some(x => x?.targetId === blankId)) && listed && !listed.includes(blankId)))
    no("blank", "B", "BACKGROUND_UNCONFIRMED", "BLANK_NOT_SEPARATED",
      "about:blank no separada del mover: id igual al binding o a un target de F, de otro perfil, o presente tras la limpieza");
  const txs = [moves.M1?.transactionId, moves.M2?.transactionId].filter(str);
  const fIds = Array.isArray(f?.ids) ? f.ids : [];
  const hist = Array.isArray(res?.receipts?.historical) ? res.receipts.historical : null;
  if (fIds.some(id => txs.includes(id)) || !hist || hist.some(id => txs.includes(id)) || hist.length !== fIds.length || !fIds.every(id => hist.includes(id)))
    no("fixture", "F", "RECEIPT_MISMATCH", "F_BASELINE_HAS_SCENARIO_TX", "baseline de F con transacciones del escenario o distinta del histórico atribuido en el residual");
  const vVal = evidence.find(e => e && e.kind === "V" && e.step === "V")?.value ?? null;
  const steps = [["F", f?.clients, 0], ["M1", moves.M1?.clients, 1], ["M2", moves.M2?.clients, 2], ["V", vVal?.clients, cfg?.allowance], ["RESIDUAL", res?.clients, cfg?.allowance]];
  for (const [step, rows, spent] of steps) {
    const list = Array.isArray(rows) ? rows : [];
    if (list.length !== PROFILE_COUNT || !list.every(r => r && r.movementSpent === spent))
      no("spend", step, "BINDING_DRIFT", "SPEND_CHAIN_MISMATCH", `${step}: gasto por cliente distinto de ${spent} (cadena 0→1→2→2) o sin los cinco clientes`);
    if (b && !list.every(r => r && CONTEXT_KEYS.every(k => r[k] === b[k])))
      no("spend", step, "BINDING_DRIFT", "SPEND_CONTEXT_MISMATCH", `${step}: filas de cliente fuera del contexto del binding (actor, token, escena, combate, Primary o mundo)`);
  }
  const at = (rows, x) => Array.isArray(rows) && rows.length === PROFILE_COUNT && rows.every(r => r && r.sourceX === x && r.sourceY === cfg?.originY);
  if (!(cfg && at(f?.clients, cfg.originX))) no("fixture", "F", "BINDING_DRIFT", "F_POSITION_MISMATCH", "F: algún cliente fuera del origen persistido");
  const r1 = moves.M1?.route?.to;
  if (moves.M1 && !(cfg && r1 && at(moves.M1.clients, r1.x))) no("m1", "M1", "BINDING_DRIFT", "MOVE_POSITION_MISMATCH", "M1: algún cliente fuera del destino persistido");
  if (moves.M2 && !(cfg && at(moves.M2.clients, cfg.originX))) no("m2", "M2", "BINDING_DRIFT", "MOVE_POSITION_MISMATCH", "M2: algún cliente fuera del origen persistido");
  if (!(cfg && at(vVal?.clients, cfg.originX))) no("v", "V", "BINDING_DRIFT", "V_POSITION_MISMATCH", "V: algún cliente fuera del origen persistido");
  const vr = Array.isArray(vVal?.scenarioReceipts) ? vVal.scenarioReceipts : null;
  const vIds = vr ? vr.map(x => x?.transactionId) : [];
  if (!(vr && vr.length === 2 && new Set(vIds).size === 2 && txs.length === 2 && txs.every(id => vIds.includes(id)) && vr.every(x => x.command === "movement.commit" && x.status === "completed")))
    no("v", "V", "RECEIPT_MISMATCH", "V_RECEIPTS_MISMATCH", "V: receipts del escenario distintos de exactamente M1 y M2 (únicos, movement.commit completed)");
  const rr = Array.isArray(res?.clients) ? res.clients : [];
  if (!(rr.length === PROFILE_COUNT && rr.every(r => r && Number.isInteger(r.preparedX) && Number.isInteger(r.preparedY) && r.preparedX === r.sourceX && r.preparedY === r.sourceY)))
    no("residual", "RESIDUAL", "BINDING_DRIFT", "RESIDUAL_PREPARED_MISMATCH", "residual: posición preparada distinta de la persistida en algún cliente");
  return ok;
}

// R9 (A-P1-02b): gate final de Gate 1. verifyRun comprueba la coherencia interna de la evidencia; este gate además
// liga los cinco perfiles, el mover, el Primary, el mundo y la escena a las identidades AUTORIZADAS de la configuración
// (externa a la evidencia). Un alias coherente en toda la evidencia pero ajeno a la configuración no es READY.
export function verifyGate1(evidence, { runId = null, config = null } = {}) {
  const v = verifyRun(evidence, { runId });
  const causes = [...v.causes], contents = { ...v.contents };
  const no = (step, code, reason, cause) => { contents.identity = false; causes.push({ step, code, reason, cause }); };
  const profiles = Array.isArray(config?.profiles) ? config.profiles : null;
  if (!profiles || profiles.length !== PROFILE_COUNT || !profiles.every(p => typeof p?.name === "string" && typeof p?.expectedUserId === "string" && ["gm", "player"].includes(p?.role)) ||
    typeof config?.worldId !== "string" || typeof config?.expectedSceneId !== "string") {
    no("RUN", "NO_EVIDENCE", "IDENTITIES_REQUIRED", "identidades autorizadas (configuración) ausentes: el gate no las infiere de la evidencia");
    return { ready: false, causes, invalidated: v.invalidated, contents };
  }
  contents.identity = true;
  const byName = new Map(profiles.map(p => [p.name, p]));
  const rows = Array.isArray(evidence) ? evidence.filter(e => e && typeof e === "object") : [];
  const f = rows.find(e => e.kind === "F_BASELINE" && e.step === "F")?.value ?? null;
  const b = f?.binding ?? {};
  const mover = profiles.find(isMover);
  const gms = profiles.filter(p => p.role === "gm");
  for (const e of rows) {
    const list = Array.isArray(e.value?.clients) ? e.value.clients : null;
    if (!list) continue;
    const names = list.map(r => r?.profile);
    const okSet = names.length === PROFILE_COUNT && new Set(names).size === PROFILE_COUNT && names.every(n => byName.has(n));
    const okIds = list.every(r => byName.has(r?.profile) && r.userId === byName.get(r.profile).expectedUserId && r.isGM === (byName.get(r.profile).role === "gm"));
    if (!okSet || !okIds) no(e.step ?? "RUN", "BINDING_DRIFT", "IDENTITY_NOT_AUTHORIZED", `${e.kind}${e.step ? `/${e.step}` : ""}: perfiles o usuarios distintos de los cinco autorizados en la configuración`);
  }
  // R12 (A-P1-02b): la asignación perfil → /game de F cubre exactamente los cinco perfiles autorizados.
  const assigned = Array.isArray(f?.targets) ? f.targets.map(x => x?.profile) : [];
  if (!(assigned.length === PROFILE_COUNT && new Set(assigned).size === PROFILE_COUNT && assigned.every(n => byName.has(n))))
    no("F", "BINDING_DRIFT", "IDENTITY_NOT_AUTHORIZED", "F.targets: perfiles distintos de los cinco autorizados en la configuración");
  if (!mover || b.userId !== mover.expectedUserId) no("F", "BINDING_DRIFT", "IDENTITY_NOT_AUTHORIZED", "binding.userId distinto del usuario autorizado del mover");
  const primaryTarget = rows.find(e => e.kind === "F_BASELINE" && e.step === "F")?.target?.profile;
  const primaryProfile = byName.get(primaryTarget);
  if (!(primaryProfile && primaryProfile.role === "gm" && gms.some(g => g.expectedUserId === b.primaryId) && primaryProfile.expectedUserId === b.primaryId))
    no("F", "PRIMARY_CHANGED", "PRIMARY_BINDING_MISMATCH", "binding.primaryId distinto del GM autorizado del perfil Primary de la corrida");
  if (b.worldId !== config.worldId || b.sceneId !== config.expectedSceneId)
    no("F", "BINDING_DRIFT", "IDENTITY_NOT_AUTHORIZED", "binding con mundo o escena distintos de los autorizados");
  return { ready: causes.length === 0, causes, invalidated: v.invalidated, contents };
}

// R7 (A-P1-02): equivalencia de la evidencia, no sólo conteo de filas. Cruza identidades esperadas con observadas
// (3 sesiones distintas por perfil+targetId+id, 5 perfiles distintos esperados), runId y seq con su procedencia,
// plazos (barreras y cierres ≤ confirmTimeoutMs), marcadores de M3 contra VIS_CUTOFF y re-deriva la cardinalidad
// de M3 desde la ventana conservada. Cada contradicción tiene su causa específica (reason).
const EVIDENCE_ORDER = [["RUN_CONFIG", null, "PRECONFIG"], ["LOCK_OWNERSHIP", "LOCK", "LOCK_IDENTITY"], ["PHASE0", "PHASE0", "PHASE0"], ["F_BASELINE", "F", "F"],
  ["B_BLANK", "B", "B"], ["B_HIDDEN", "B", "B"], ["MOVE", "M1", "M1"], ["MOVE", "M2", "M2"], ["M3_CALL", "M3", "M3"], ["M3_REJECTION", "M3", "M3"],
  ["VIS_CUTOFF", "M3", "M3"], ["V", "V", "V"], ["CLEANUP", "CLEANUP", "CLEANUP"], ["RESIDUAL", "RESIDUAL", "CLEANUP"], ["LOCK_RELEASE", "LOCK", "LOCK_DIAGNOSIS"]];
function verifyEquivalence(evidence, { cfg, moves, m3, cut, cl, res, f, expectedRunId }, reject) {
  const rows = evidence.filter(e => e && typeof e === "object");
  const str = v => typeof v === "string" && v.length > 0;
  const fin = Number.isFinite;
  const budget = Number(cfg?.confirmTimeoutMs);
  // runId: todas las filas ligadas a la corrida (la del informe si se conoce; si no, la de RUN_CONFIG).
  const runId = str(expectedRunId) ? expectedRunId : rows.find(e => e.kind === "RUN_CONFIG")?.runId;
  const foreign = rows.filter(e => !str(runId) || e.runId !== runId);
  if (rows.length !== evidence.length || foreign.length) reject("provenance", "RUN", "NO_EVIDENCE", "RUN_ID_MISMATCH", `filas de evidencia no ligadas al runId de la corrida (${foreign.map(e => e.kind).join(", ") || "ilegibles"})`);
  // seq estrictamente creciente, `at` no decreciente, y orden/fase coherentes con la procedencia (paso → fase).
  let seqOk = rows.every((e, i) => Number.isInteger(e.seq) && (i === 0 || e.seq > rows[i - 1].seq));
  const ats = rows.map(e => Date.parse(e.at));
  if (!ats.every((t, i) => fin(t) && (i === 0 || t >= ats[i - 1]))) seqOk = false;
  let prev = -Infinity;
  for (const [kind, step, phase] of EVIDENCE_ORDER) {
    const xs = rows.filter(e => e.kind === kind && (kind !== "MOVE" || e.step === step));
    if (xs.length !== 1) continue;
    const [x] = xs;
    if (x.step !== step || x.phase !== phase || !(x.seq > prev)) seqOk = false;
    prev = Math.max(prev, x.seq);
  }
  if (!seqOk) reject("provenance", "RUN", "NO_EVIDENCE", "SEQ_INCONSISTENT", "seq no estrictamente creciente o inconsistente con la procedencia (orden de pasos/fases)");
  const tgt = (kind, step) => rows.find(e => e.kind === kind && (step === undefined || e.step === step))?.target ?? null;
  const mover = tgt("MOVE", "M1"), primary = tgt("F_BASELINE", "F");
  const sameT = (a, b) => !!a && !!b && str(a.profile) && str(a.targetId) && a.profile === b.profile && a.targetId === b.targetId;
  const moverSteps = [tgt("B_HIDDEN", "B"), tgt("MOVE", "M2"), tgt("M3_CALL", "M3"), tgt("M3_REJECTION", "M3"), tgt("VIS_CUTOFF", "M3")];
  const primarySteps = [tgt("V", "V"), tgt("RESIDUAL", "RESIDUAL")];
  const idsOk = sameT(mover, mover) && sameT(primary, primary) && mover.profile !== primary.profile && moverSteps.every(t => sameT(t, mover)) && primarySteps.every(t => sameT(t, primary));
  if (!idsOk) reject("provenance", "RUN", "NO_EVIDENCE", "TARGET_IDENTITY_MISMATCH", "targets de los pasos inconsistentes (P1 en B/M1–M3/VIS_CUTOFF, Primary en F/V/RESIDUAL)");
  // Tres sesiones esperadas, distintas, por perfil+targetId+id; misma S1 (id y contextId) en B_HIDDEN, VIS_CUTOFF y CLEANUP.
  if (cl) {
    const obs = Array.isArray(cl.sessions) ? cl.sessions : [];
    const expected = idsOk ? [[`trace@${mover.profile}`, mover], [`trace@${primary.profile}`, primary], [`visibility@${mover.profile}`, mover]] : null;
    const names = obs.map(x => x?.name);
    const sessOk = !!expected && obs.length === 3 && new Set(names).size === 3 &&
      expected.every(([name, t]) => obs.filter(x => x?.name === name && x.profile === t.profile && x.targetId === t.targetId).length === 1);
    const s1 = rows.filter(e => ["B_HIDDEN", "VIS_CUTOFF", "CLEANUP"].includes(e.kind)).map(e => e.session ?? {});
    const s1Ok = s1.length === 3 && idsOk && s1.every(x => x.id === `visibility@${mover.profile}` && x.contextId != null && x.contextId === s1[0].contextId);
    if (!sessOk || !s1Ok) reject("cleanup", "CLEANUP", "CLEANUP_UNCONFIRMED", "SESSION_IDENTITY_MISMATCH",
      "sesiones observadas distintas de las tres esperadas (traza P1, traza Primary, visibilidad P1/S1) por perfil, targetId e id de sesión");
    const late = obs.filter(x => !(fin(budget) && fin(x?.requestedAt) && fin(x?.closedAt) && x.closedAt - x.requestedAt >= 0 && x.closedAt - x.requestedAt <= budget));
    if (late.length) reject("cleanup", "CLEANUP", "CLEANUP_UNCONFIRMED", "CLOSE_LATE", `cierre confirmado fuera de confirmTimeoutMs o sin tiempos legibles (${late.map(x => x?.name).join(", ")})`);
  }
  // R8 (A-P1-02): PROFILE_COUNT fijo del contrato (Gm-A Primary, Gm-B, P1, P2, P3). La evidencia no puede declarar
  // otra cardinalidad: 4/4 coherente en todas las filas no es 5/5.
  if (cfg?.profiles !== PROFILE_COUNT) reject("config", "RUN", "NO_EVIDENCE", "PROFILE_COUNT_MISMATCH",
    `RUN_CONFIG.profiles = ${cfg?.profiles} distinto del fijo ${PROFILE_COUNT} (Gm-A Primary, Gm-B, P1, P2, P3)`);
  const wantF = Array.isArray(f?.clients) ? f.clients.map(c => c?.profile) : [];
  const vVal = rows.find(e => e.kind === "V" && e.step === "V")?.value;
  const gotV = Array.isArray(vVal?.clients) ? vVal.clients.map(c => c?.profile) : [];
  if (!(gotV.length === PROFILE_COUNT && new Set(gotV).size === PROFILE_COUNT && gotV.every(str) && wantF.length === PROFILE_COUNT && wantF.every(p => gotV.includes(p))))
    reject("v", "V", "NO_EVIDENCE", "V_PROFILES_MISMATCH", `V sin los ${PROFILE_COUNT} perfiles esperados distintos (los de F)`);
  // R8 (A-P1-02): M1 parte del origen de la corrida en horizontal; M2 es exactamente su trayectoria inversa (mismo
  // token/target P1). La distancia 1 la mide el motor: gasto +1 por paso y VALIDATE distance 1 sobre la ruta de M1 en M3.
  const pt = q => !!q && Number.isInteger(q.x) && Number.isInteger(q.y);
  const r1 = moves.M1?.route, r2 = moves.M2?.route;
  const r1Ok = !!cfg && pt(r1?.from) && pt(r1?.to) && r1.from.x === cfg.originX && r1.from.y === cfg.originY && r1.to.y === cfg.originY && r1.to.x !== cfg.originX;
  if (moves.M1 && !r1Ok) reject("m1", "M1", "NO_EVIDENCE", "M1_ROUTE_MISMATCH", "ruta de M1 no parte del origen de la corrida en horizontal");
  if (moves.M2 && !(pt(r1?.from) && pt(r1?.to) && pt(r2?.from) && pt(r2?.to) && r2.from.x === r1.to.x && r2.from.y === r1.to.y && r2.to.x === r1.from.x && r2.to.y === r1.from.y))
    reject("m2", "M2", "NO_EVIDENCE", "M2_ROUTE_NOT_INVERSE", "ruta de M2 distinta de la inversa exacta de M1 (from = M1.to, to = M1.from)");
  // Cobertura 5/5: los cinco perfiles esperados (F) distintos, y exactamente los mismos en RESIDUAL.
  if (res) {
    const want = Array.isArray(f?.clients) ? f.clients.map(c => c?.profile) : [];
    const got = Array.isArray(res.clients) ? res.clients.map(c => c?.profile) : [];
    const n = PROFILE_COUNT; // R8: fijo del contrato, nunca derivado de la evidencia
    const ok = want.length === n && new Set(want).size === n && want.every(str) && got.length === n && new Set(got).size === n && want.every(p => got.includes(p)) &&
      (!idsOk || (want.includes(mover.profile) && want.includes(primary.profile)));
    if (!ok) reject("residual", "RESIDUAL", "BINDING_DRIFT", "RESIDUAL_PROFILES_MISMATCH", "RESIDUAL sin los cinco perfiles esperados distintos (duplicados o ajenos)");
  }
  if (!m3) return;
  // Marcadores de M3 cotejados con VIS_CUTOFF y con la marca de la ventana; llegada dentro del plazo.
  const mk = m3.markers ?? {}, ck = cut?.markers ?? {};
  const markersOk = Number.isInteger(m3.mark) && ["P1", "Primary"].every(k => Number.isInteger(mk[k]) && mk[k] > m3.mark && mk[k] === ck[k]);
  if (!markersOk) reject("m3", "M3", "REJECTION_UNPROVEN", "M3_MARKER_MISMATCH", "marcadores de cierre de M3 inconsistentes con VIS_CUTOFF o con la marca de la ventana");
  const b = m3.barrier ?? {};
  const barrierOk = ["P1", "Primary"].every(k => fin(budget) && fin(b[k]?.dispatchAt) && fin(b[k]?.arrivedAt) && b[k].arrivedAt - b[k].dispatchAt >= 0 && b[k].arrivedAt - b[k].dispatchAt <= budget);
  if (!barrierOk) reject("m3", "M3", "REJECTION_UNPROVEN", "BARRIER_LATE", "marcador de cierre de flujo sin despacho/llegada legibles o llegado fuera de confirmTimeoutMs");
  // R8 (A-P1-02): seq únicos y coherentes. El contador de instrumentos es único (visibilidad, trazas, marcadores):
  // hiddenMark (B) < marca de M3 < filas de cada flujo < su marcador; marcadores distintos entre sí y de toda fila.
  const winRows = Array.isArray(m3.window) ? m3.window : [];
  const winSeqs = winRows.map(r => r?.seq);
  const hidden = rows.find(e => e.kind === "B_HIDDEN" && e.step === "B")?.value?.hiddenMark;
  const seqCoh = Number.isInteger(hidden) && Number.isInteger(m3.mark) && hidden < m3.mark && ["P1", "Primary"].every(k => Number.isInteger(mk[k]) && mk[k] > m3.mark &&
    !winSeqs.includes(mk[k]) && winRows.every(r => r?.stream !== k || (Number.isInteger(r.seq) && r.seq < mk[k]))) && mk.P1 !== mk.Primary && !winSeqs.includes(m3.mark);
  if (!seqCoh) reject("m3", "M3", "REJECTION_UNPROVEN", "M3_SEQ_INCOHERENT",
    "seq de marcadores de M3 repetidos, reutilizados por otra fila o fuera de orden (hiddenMark < marca < filas del flujo < marcador)");
  // R8 (A-P1-02): tiempos ligados al intervalo efectivo de M3: despacho P1 tras la ventana completa (M3_CALL.at +
  // stepTimeoutMs), despacho Primary tras P1, llegadas no anteriores al despacho ni posteriores al registro de M3_REJECTION
  // (≤ VIS_CUTOFF), y orden de llegada coherente con el orden de seq de los marcadores.
  const atOf = kind => Date.parse(rows.find(e => e.kind === kind && e.step === "M3")?.at);
  const callAt = atOf("M3_CALL"), rejAt = atOf("M3_REJECTION"), cutAt = Date.parse(cut?.at), stepMs = Number(cfg?.stepTimeoutMs);
  const dP = b.P1?.dispatchAt, dQ = b.Primary?.dispatchAt, aP = b.P1?.arrivedAt, aQ = b.Primary?.arrivedAt;
  const timeOk = [callAt, rejAt, cutAt, stepMs, dP, dQ, aP, aQ].every(fin) && dP >= callAt + stepMs && dQ >= dP && aP >= dP && aQ >= dQ &&
    Math.max(aP, aQ) <= rejAt && rejAt <= cutAt && (mk.P1 < mk.Primary ? aP <= aQ : aQ <= aP);
  if (!timeOk) reject("m3", "M3", "REJECTION_UNPROVEN", "M3_TIME_OUTSIDE_INTERVAL",
    "despacho/llegada de los marcadores fuera del intervalo efectivo de M3 [M3_CALL.at + stepTimeoutMs, M3_REJECTION.at] o incoherentes con su seq");
  // Cardinalidad re-derivada desde la ventana conservada (no desde los contadores derivados).
  const win = Array.isArray(m3.window) ? m3.window : [];
  if (!win.length) { reject("m3", "M3", "REJECTION_UNPROVEN", "M3_WINDOW_EMPTY", "ventana de M3 vacía: el rechazo no se puede re-derivar"); return; }
  const binding = f?.binding ?? {};
  const token = `Scene.${binding.sceneId}.Token.${binding.tokenId}`;
  const txs = new Set([moves.M1?.transactionId, moves.M2?.transactionId].filter(str));
  const inside = win.every(r => r && Number.isInteger(r.seq) && ["P1", "Primary"].includes(r.stream) && Number.isInteger(m3.mark) && r.seq > m3.mark && Number.isInteger(mk[r.stream]) && r.seq < mk[r.stream]) &&
    new Set(win.map(r => r.seq)).size === win.length;
  const own = win.filter(r => r?.tokenUuid === token && (r.initiatingUserId === binding.userId || r.initiatingUserId == null));
  const pres = own.filter(r => r.stage === "MOVEMENT_PREUPDATE_ENTER"), vals = own.filter(r => r.stage === "MOVEMENT_VALIDATE_RESULT");
  const commits = own.filter(r => COMMIT_STAGE.test(String(r.stage)) && !(str(r.transactionId) && txs.has(r.transactionId)));
  let winOk = inside && pres.length === 1 && vals.length === 1 && commits.length === 0 && m3.pre === 1 && m3.val === 1 && m3.extra === 0 && m3.contradicting === 0;
  if (winOk) {
    const [p] = pres, [v] = vals, to = moves.M1?.route?.to;
    winOk = p.seq < v.seq && p.stream === "P1" && v.stream === "P1" && idsOk && p.profile === mover.profile && v.profile === mover.profile &&
      p.initiatingUserId === binding.userId && v.initiatingUserId === binding.userId && !!cfg && !!to &&
      p.originX === cfg.originX && p.originY === cfg.originY && p.destinationX === to.x && p.destinationY === to.y &&
      v.allowed === false && v.reason === "MOVEMENT_INSUFFICIENT" && v.distance === 1;
  }
  if (!winOk) reject("m3", "M3", "REJECTION_UNPROVEN", "M3_WINDOW_CONTRADICTION", "la ventana conservada de M3 no re-deriva exactamente un PREUPDATE y un VALIDATE de rechazo de P1 dentro de [marca, marcador del flujo]");
}

export const _internal = { STEP_IDS, StepAbort, hasGrant, recalcM3, diagnoseLock, proveLockOwnership };
