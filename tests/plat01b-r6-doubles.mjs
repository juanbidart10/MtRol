// PLAT-01B R6 — dobles locales (R2.1 §6): sesión CDP con contrato A-S1 (closeState/kind, close() idempotente
// que resuelve), evento Runtime.executionContextCreated, sondeo del binding ejecutado de verdad (vm) con la
// expresión que envía el escenario, marcadores [PLAT01B][BARRIER] y utilidades de lock/fs. Extiende el doble
// compartido sin modificarlo (tools/qa/lib/test-doubles.mjs queda congelado).
import vm from "node:vm";
import { buildMovementFixture as buildBaseMovementFixture } from "../tools/qa/lib/test-doubles.mjs";

export * from "../tools/qa/lib/test-doubles.mjs";

const VIS_BINDING = "__plat01bVisibility";
const BARRIER_TAG = "[PLAT01B][BARRIER]";
export const LOCK_PATH = "/qa/state/plat01a.lock";
const typedError = (kind, message) => Object.assign(new Error(message), { kind });

// fx.r6: controles de inyección.
//   probe[A|C|R]: "normal" | "absent" | "throw" | "noEvent" | "late" | "afterResponse" | "afterClose" | "reject" | "empty" | "disconnect"
//   close[idx]: "unconfirmed" (idx = orden de apertura: 0 traza P1, 1 traza Primary, 2 visibilidad P1)
//   barrier[P1|Primary]: "normal" | "drop" | "foreign"; onBarrier(stream, tab) antes de emitir el marcador
//   onProbe(purpose, rec) antes de ejecutar un sondeo; visRead: "normal" | "reject"; removeNoop: removeBinding sin efecto
//   R7: closeLag[idx] = ms entre requestedAt y closedAt (el reloj avanza); closeArgs por sesión (argumento de close())
export function installR6Cdp(fx) {
  const { cdp, clock } = fx.env;
  const r6 = fx.r6 = { sessions: [], probe: {}, close: {}, barrier: {}, probes: [], barriers: [], visReads: 0, removeNoop: false, visRead: "normal", onBarrier: null, onProbe: null, closeLag: {}, ctx: new Map(), nextCtx: 100, current: null };
  const ctxOf = tab => { if (!r6.ctx.has(tab.id)) r6.ctx.set(tab.id, r6.nextCtx++); return r6.ctx.get(tab.id); };
  const onceTick = f => { let done = false; clock.onTick(async () => { if (!done) { done = true; f(); } }); };
  const baseOpen = cdp.openSession.bind(cdp);

  cdp.openSession = async ws => {
    const api = await baseOpen(ws);
    const raw = cdp.sessions[cdp.sessions.length - 1];
    const st = { requested: false, requestedAt: null, closed: false, closedAt: null, code: null, reason: null, wasClean: null, kind: null };
    const rec = { idx: r6.sessions.length, raw, tab: raw.tab, st, closeP: null, pendingOnClose: [], removed: false, closeCalls: 0 };
    r6.sessions.push(rec);
    const closedErr = m => typedError("CLOSED", `CDP cerrado (${m})`);
    rec.deliver = (event, params) => { for (const fn of raw.listeners.get(event) ?? []) fn(params); };
    rec.disconnect = () => {
      if (st.closed) return;
      Object.assign(st, { closed: true, closedAt: clock.now(), code: 1006, reason: "", wasClean: false, kind: "PREMATURE_DISCONNECT" });
      raw.closed = true;
    };
    rec.session = {
      get closeState() { return { ...st }; },
      async send(method, params = {}) {
        if (st.closed || st.requested) throw closedErr(method);
        if (method === "Runtime.removeBinding") { if (r6.removeNoop) return {}; rec.removed = true; }
        if (method === "Runtime.addBinding") rec.tab.r6Binding = true; // la función global queda instalada en la pestaña
        const r = await api.send(method, params);
        if (method === "Runtime.enable") rec.deliver("Runtime.executionContextCreated", { context: { id: ctxOf(rec.tab), origin: "", name: "", auxData: { isDefault: true, type: "default" } } });
        return r;
      },
      on: api.on,
      async evaluate(expr) {
        if (st.closed || st.requested) throw closedErr("Runtime.evaluate");
        r6.current = rec;
        try {
          const v = await api.evaluate(expr);
          if (st.closed && !st.requested) throw closedErr("Runtime.evaluate");
          return v;
        } finally { r6.current = null; }
      },
      close(opts) {
        rec.closeCalls++;
        rec.closeArgs ??= opts === undefined ? null : { ...opts };
        rec.closeP ??= (async () => {
          if (!st.closed) {
            st.requested = true;
            st.requestedAt = clock.now();
            if (r6.closeLag[rec.idx]) clock.t += r6.closeLag[rec.idx];
            for (const f of rec.pendingOnClose.splice(0)) f(); // eventos en vuelo antes del evento close
            if (r6.close[rec.idx] === "unconfirmed") { st.kind = "CLOSE_UNCONFIRMED"; raw.closed = true; }
            else { Object.assign(st, { closed: true, closedAt: clock.now(), code: 1000, reason: "", wasClean: true, kind: "REQUESTED_CLOSE_CONFIRMED" }); raw.closed = true; }
          } else if (!st.requested) { st.requested = true; st.requestedAt = clock.now(); }
          return { ...st };
        })();
        return rec.closeP;
      }
    };
    return rec.session;
  };

  const runProbe = (t, expr) => {
    const m = /__plat01bBindingProbe = ("(?:[^"\\]|\\.)*")/.exec(expr);
    const nonce = m ? JSON.parse(m[1]) : null;
    const rec = r6.current ?? r6.sessions.find(s => s.tab === t && s.tab.r6Binding);
    const purpose = nonce ? (/:(A|C|R)$/.exec(nonce)?.[1] ?? "?") : (rec?.removed ? "R" : "A");
    r6.probes.push({ purpose, nonce });
    if (r6.onProbe) r6.onProbe(purpose, rec);
    const mode = r6.probe[purpose] ?? "normal";
    if (mode === "reject") throw typedError("PROTOCOL", "Runtime.evaluate: error de protocolo");
    if (mode === "disconnect") { rec?.disconnect(); throw typedError("CLOSED", "CDP cerrado (Runtime.evaluate)"); }
    if (mode === "empty") return undefined;
    const ctx = ctxOf(t);
    const params = payload => ({ name: VIS_BINDING, payload: String(payload), executionContextId: ctx });
    const emitNow = payload => cdp.emit(t, "Runtime.bindingCalled", params(payload));
    let fn;
    if (t.r6Binding !== true || mode === "absent") fn = undefined;
    else if (mode === "throw") fn = () => { throw new Error("la función del binding lanzó"); };
    else if (mode === "noEvent") fn = () => {};
    else if (mode === "late") fn = payload => onceTick(() => emitNow(payload));
    else if (mode === "afterResponse") fn = payload => onceTick(() => rec.deliver("Runtime.bindingCalled", params(payload)));
    else if (mode === "afterClose") fn = payload => { rec.pendingOnClose.push(() => rec.deliver("Runtime.bindingCalled", params(payload))); };
    else fn = emitNow;
    const res = vm.runInNewContext(expr, { [VIS_BINDING]: fn });
    return res === undefined ? undefined : JSON.parse(JSON.stringify(res));
  };

  const runBarrier = (t, expr) => {
    const p = JSON.parse(/__plat01bBarrier = (\{[^}]*\})/.exec(expr)[1]);
    r6.barriers.push(p);
    if (r6.onBarrier) r6.onBarrier(p.stream, t);
    const mode = r6.barrier[p.stream] ?? "normal";
    if (mode === "drop") return true;
    const vals = [BARRIER_TAG, mode === "foreign" ? "otra-corrida" : p.runId, p.stream, mode === "foreign" ? "otro-nonce" : p.nonce];
    cdp.emit(t, "Runtime.consoleAPICalled", { type: "info", args: vals.map(value => ({ type: "string", value })) });
    return true;
  };

  const mvHandler = cdp.handler;
  cdp.handler = async (t, expr) => {
    if (expr.includes("__plat01bBindingProbe")) return runProbe(t, expr);
    if (expr.includes("__plat01bBarrier")) return runBarrier(t, expr);
    if (expr.includes("__plat01bVisRead")) {
      r6.visReads++;
      if (r6.visRead === "reject") throw typedError("PROTOCOL", "Runtime.evaluate: error de protocolo (lectura final)");
      return { visibilityState: fx.mv.p1Visibility, handler: fx.mv.visListener === true };
    }
    return mvHandler(t, expr);
  };

  // Nuevo contexto por defecto en una pestaña (recarga o navegación): destruye el anterior y crea otro.
  fx.r6.newContext = t => {
    const old = ctxOf(t);
    r6.ctx.set(t.id, r6.nextCtx++);
    for (const rec of r6.sessions) {
      if (rec.tab !== t || rec.raw.closed) continue;
      rec.deliver("Runtime.executionContextDestroyed", { executionContextId: old });
      rec.deliver("Runtime.executionContextCreated", { context: { id: ctxOf(t), auxData: { isDefault: true, type: "default" } } });
    }
  };
  fx.p1GameTab = () => [...cdp.tabs.get(9224)].find(t => new URL(t.url).pathname === "/game");
  return fx;
}

export function buildMovementFixture(opts) {
  return installR6Cdp(buildBaseMovementFixture(opts));
}

// Espía/inyección sobre el fs del doble para una ruta concreta.
export function hookFs(fx, file, { read, unlink, write } = {}) {
  const fs = fx.env.fs;
  const log = { reads: 0, unlinks: 0, writes: 0 };
  const oRead = fs.readFile.bind(fs), oUnlink = fs.unlink.bind(fs), oWrite = fs.writeFile.bind(fs);
  fs.readFile = async p => { if (p === file) { log.reads++; if (read) { const r = await read(log.reads, () => oRead(p)); if (r !== undefined) return r; } } return oRead(p); };
  fs.unlink = async p => { if (p === file) { log.unlinks++; if (unlink) { const r = await unlink(log.unlinks, () => oUnlink(p)); if (r !== undefined) return r; } } return oUnlink(p); };
  fs.writeFile = async (p, d, o) => { if (p === file) { log.writes++; if (write) { const r = await write(log.writes, d, o, (dd = d) => oWrite(p, dd, o)); if (r !== undefined) return r; } } return oWrite(p, d, o); };
  return log;
}
export const fsError = (code, p = LOCK_PATH) => Object.assign(new Error(`${code}: ${p}`), { code });

// Preparación común de las variantes R6: fixture con CDP R6, backup READY y reloj avanzado (como R5).
import { runCommand } from "../tools/qa/lib/harness.mjs";
export async function setupR6(opts) {
  const fx = buildMovementFixture(opts);
  const b = await runCommand(fx.env, { command: "backup", config: fx.config, authorized: fx.authorized });
  if (b.report.verdict !== "READY") throw new Error(`backup no READY: ${JSON.stringify(b.report.blockers)}`);
  fx.env.clock.t += 1000;
  return fx;
}
// Rutas de la CLI con config fuera del repo y autorizado versionado del doble.
export async function runCli(fx, main, argv) {
  fx.env.fs.file("/home/qa/plat01a.config.json", JSON.stringify(fx.config));
  fx.env.fs.file("/repo/tools/qa/plat01a.authorized.json", JSON.stringify(fx.authorized));
  let out = "", err = "";
  const writesBefore = fx.env.fs.writes.length;
  const code = await main(argv, { env: fx.env, envVars: { PLAT01A_CONFIG: "/home/qa/plat01a.config.json" }, authorizedFile: "/repo/tools/qa/plat01a.authorized.json", stdout: s => { out += s; }, stderr: s => { err += s; } });
  let report = null;
  try { report = out ? JSON.parse(out) : null; } catch { report = { unparseable: out }; }
  return { code, out, err, report, writes: fx.env.fs.writes.slice(writesBefore) };
}
