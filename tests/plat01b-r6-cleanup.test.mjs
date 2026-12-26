// PLAT-01B R6 — limpieza verificable de la instrumentación CDP (R2.1 A.1 y R2.2 A1): sondeo estructurado,
// estados EXECUTED_REMOVED / FAILED / INCONCLUSIVE, cierre confirmado de las 3 sesiones instrumentadas (A-S1),
// VIS_CUTOFF separado de I_BIND. Clase: R = falla sobre R5 7069232; N = capacidad nueva; C = control.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { setupR6 } from "./plat01b-r6-doubles.mjs";
import * as S from "../tools/qa/lib/scenario-movement-r12.mjs";
import { openCdpSession } from "../tools/qa/lib/real-env.mjs";

const go = fx => S.runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const scen = r => r.checks.find(c => c.id === "SCENARIO");
const noException = r => assert.doesNotMatch(JSON.stringify(r), /TypeError|ReferenceError|Excepción inesperada/);
const cleanupBlocked = r => r.blockers.some(b => b.check === "CLEANUP" && b.code === "CLEANUP_UNCONFIRMED");
const binding = r => r.scenario.residual.binding ?? {};
const sessions = r => r.scenario.residual.cdp?.sessions ?? [];
const SESSION_NAMES = ["trace@P1", "trace@gm-a", "visibility@P1"];
const allConfirmed = r => sessions(r).length === 3 && sessions(r).every(s => s.kind === "REQUESTED_CLOSE_CONFIRMED");

function assertInconclusive(r, label) {
  noException(r);
  assert.notEqual(r.verdict, "READY", label);
  assert.ok(cleanupBlocked(r), `${label}: CLEANUP_UNCONFIRMED`);
  assert.equal(binding(r).state, "INCONCLUSIVE", `${label}: binding INCONCLUSIVE`);
}

// ---------- R6-05 control y sondeo estructurado ----------
test("R6-05a [N] control nonceC sin evento → INCONCLUSIVE (CLEANUP_UNCONFIRMED), las 3 sesiones cerradas y confirmadas", async () => {
  const fx = await setupR6();
  fx.r6.probe.C = "noEvent";
  const r = await go(fx);
  assertInconclusive(r, "05a");
  assert.ok(allConfirmed(r), JSON.stringify(sessions(r)));
});

test("R6-05b [R] fnPresent false en el sondeo negativo (control de alta válido) → no confirma la retirada", async () => {
  const fx = await setupR6();
  fx.r6.probe.R = "absent";
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY", "R5 devolvía true y emitía READY");
  assert.ok(cleanupBlocked(r));
  assert.equal(binding(r).state, "INCONCLUSIVE");
  assert.equal(r.scenario.residual.bindingStub?.fnPresent, false, "stub registrado según observación");
});

test("R6-05c [R] la función lanza tras un control inicial válido → INCONCLUSIVE", async () => {
  const fx = await setupR6();
  fx.r6.probe.C = "throw";
  fx.r6.probe.R = "throw";
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.ok(cleanupBlocked(r));
  assert.equal(binding(r).state, "INCONCLUSIVE");
});

test("R6-05d [R] expresión de sondeo real: sin función no puede confirmar la retirada (resultado estructurado)", () => {
  const expr = typeof S.bindingProbeExpr === "function" ? S.bindingProbeExpr("__plat01bProbe__:run:R") : S.BINDING_PROBE_EXPR;
  const absent = JSON.parse(JSON.stringify(vm.runInNewContext(expr, {})));
  assert.equal(typeof absent, "object", "R5 devolvía `true` sin ejecutar nada");
  assert.equal(absent.fnPresent, false);
  assert.equal(absent.invoked, false);
  const throwing = JSON.parse(JSON.stringify(vm.runInNewContext(expr, { __plat01bVisibility: () => { throw new Error("x"); } })));
  assert.equal(throwing.invoked, false);
  assert.match(String(throwing.threw), /x/);
  const calls = [];
  const ok = JSON.parse(JSON.stringify(vm.runInNewContext(expr, { __plat01bVisibility: p => calls.push(p) })));
  assert.deepEqual([ok.fnPresent, ok.invoked, ok.threw ?? null, ok.nonce], [true, true, null, "__plat01bProbe__:run:R"]);
  assert.deepEqual(calls, ["__plat01bProbe__:run:R"]);
});

test("R6-05e [N] control nonceC recibido después de la respuesta del evaluate → INCONCLUSIVE, no READY", async () => {
  const fx = await setupR6();
  fx.r6.probe.C = "late";
  const r = await go(fx);
  assertInconclusive(r, "05e");
});

// ---------- R6-06 negativo, éxito y cierre ----------
test("R6-06a [N] S1 recibe nonceR (removeBinding sin efecto) → FAILED, CLEANUP_UNCONFIRMED", async () => {
  const fx = await setupR6();
  fx.r6.removeNoop = true;
  const r = await go(fx);
  noException(r);
  assert.notEqual(r.verdict, "READY");
  assert.ok(cleanupBlocked(r));
  assert.equal(binding(r).state, "FAILED");
});

test("R6-06b [C] éxito legítimo → READY, instrumentación restaurada y oyente retirado", async () => {
  const fx = await setupR6();
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(r.scenario.residual.instrumentationRestored, true);
  assert.equal(fx.mv.visListener, false);
  assert.deepEqual(fx.mv.trace, {});
});

test("R6-06b-N [N] éxito legítimo → EXECUTED_REMOVED, stub según fnPresent, 3 cierres confirmados y cdpScope", async () => {
  const fx = await setupR6();
  const r = await go(fx);
  assert.equal(binding(r).state, "EXECUTED_REMOVED");
  assert.deepEqual(r.scenario.residual.bindingStub, { fnPresent: true });
  assert.deepEqual(sessions(r).map(s => s.name), SESSION_NAMES);
  assert.ok(allConfirmed(r));
  assert.equal(r.scenario.cdpScope, "three-instrumented-sessions");
  assert.deepEqual(fx.r6.sessions.map(s => s.closeCalls), [1, 1, 1], "un cierre solicitado por sesión");
  assert.deepEqual(fx.r6.probes.map(p => p.purpose), ["A", "C", "R"], "alta, control inmediato y negativo");
});

for (const idx of [0, 1, 2]) {
  test(`R6-06c-${idx + 1} [N] cierre sin confirmación de ${SESSION_NAMES[idx]} → CLEANUP_UNCONFIRMED con la sesión identificada`, async () => {
    const fx = await setupR6();
    fx.r6.close[idx] = "unconfirmed";
    const r = await go(fx);
    noException(r);
    assert.notEqual(r.verdict, "READY");
    assert.ok(cleanupBlocked(r));
    const ss = sessions(r);
    assert.equal(ss.length, 3);
    for (let i = 0; i < 3; i++) assert.equal(ss[i].kind, i === idx ? "CLOSE_UNCONFIRMED" : "REQUESTED_CLOSE_CONFIRMED", ss[i].name);
    const cl = r.checks.find(c => c.id === "CLEANUP");
    assert.ok(JSON.stringify(cl.evidence).includes(SESSION_NAMES[idx]), "la sesión sin confirmación aparece en la evidencia");
  });
}

test("R6-06d [N] nonceR llega entre la respuesta del sondeo y el pedido de cierre → FAILED", async () => {
  const fx = await setupR6();
  fx.r6.probe.R = "afterResponse";
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.ok(cleanupBlocked(r));
  assert.equal(binding(r).state, "FAILED");
});

test("R6-06e [N] nonceR llega después de pedir el cierre de S1 y antes del evento close → FAILED", async () => {
  const fx = await setupR6();
  fx.r6.probe.R = "afterClose";
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.ok(cleanupBlocked(r));
  assert.equal(binding(r).state, "FAILED");
});

for (const idx of [0, 1, 2]) {
  test(`R6-06f-${idx + 1} [N] evento close sin close() previo en ${SESSION_NAMES[idx]} → PREMATURE_DISCONNECT, nunca limpieza, obligación de recarga`, async () => {
    const fx = await setupR6();
    fx.r6.onProbe = purpose => { if (purpose === "C") fx.r6.sessions[idx].disconnect(); };
    const r = await go(fx);
    noException(r);
    assert.notEqual(r.verdict, "READY");
    assert.ok(cleanupBlocked(r));
    assert.equal(sessions(r)[idx]?.kind, "PREMATURE_DISCONNECT");
    assert.ok((r.scenario.residual.recovery ?? []).some(a => /Recargar/.test(a)), "obligación de recarga");
    assert.ok((r.obligations ?? []).some(a => /Recargar/.test(a)), "obligación declarada en el informe");
  });
}

test("R6-06f-w [N] desconexión prematura de la traza del Primary durante la ventana de M1 → paso no PASS, sin M2", async () => {
  const fx = await setupR6();
  fx.mv.afterMove = async n => { if (n === 0) fx.r6.sessions[1].disconnect(); };
  const r = await go(fx);
  noException(r);
  assert.notEqual(r.verdict, "READY");
  assert.notEqual(r.scenario.steps.find(s => s.id === "M1").status, "PASS");
  assert.equal(fx.mv.moves.length, 1);
  assert.equal(sessions(r)[1]?.kind, "PREMATURE_DISCONNECT");
});

test("R6-06g [N] executionContextId distinto entre nonceC y nonceR → INCONCLUSIVE", async () => {
  const fx = await setupR6();
  fx.r6.onProbe = purpose => { if (purpose === "R") fx.r6.newContext(fx.p1GameTab()); };
  const r = await go(fx);
  assertInconclusive(r, "06g");
});

// ---------- R6-07 errores del sondeo y visibilidad ----------
test("R6-07a [N] evaluate del sondeo negativo rechazado (error de protocolo) → INCONCLUSIVE con estado verificado", async () => {
  const fx = await setupR6();
  fx.r6.probe.R = "reject";
  const r = await go(fx);
  assertInconclusive(r, "07a");
  assert.equal(binding(r).probes?.R?.error?.kind, "PROTOCOL");
});

test("R6-07b [R] excepción interna absorbida en el sondeo negativo (threw presente) → INCONCLUSIVE", async () => {
  const fx = await setupR6();
  fx.r6.probe.R = "throw";
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY", "R5 absorbía la excepción y confirmaba la retirada");
  assert.ok(cleanupBlocked(r));
  assert.equal(binding(r).state, "INCONCLUSIVE");
});

test("R6-07c [R] resultado vacío (undefined) del sondeo negativo → INCONCLUSIVE", async () => {
  const fx = await setupR6();
  fx.r6.probe.R = "empty";
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.ok(cleanupBlocked(r));
  assert.equal(binding(r).state, "INCONCLUSIVE");
});

test("R6-07d [N] conexión perdida durante el sondeo → INCONCLUSIVE más obligación de recarga", async () => {
  const fx = await setupR6();
  fx.r6.probe.R = "disconnect";
  const r = await go(fx);
  assertInconclusive(r, "07d");
  assert.equal(sessions(r)[2]?.kind, "PREMATURE_DISCONNECT");
  assert.ok((r.scenario.residual.recovery ?? []).some(a => /Recargar/.test(a)));
});

test("R6-07e [N] transición a visible entre los marcadores (B → VIS_CUTOFF) → no READY", async () => {
  const fx = await setupR6();
  fx.r6.onBarrier = stream => { if (stream === "Primary") { fx.setP1Visibility("visible"); fx.setP1Visibility("hidden"); } };
  const r = await go(fx);
  noException(r);
  assert.ok(fx.r6.barriers.length >= 1, "hay marcadores de cierre");
  assert.notEqual(r.verdict, "READY");
  assert.equal(scen(r).code, "BACKGROUND_LOST");
});

test("R6-07f [N] lectura final de VIS_CUTOFF imposible (evaluate rechazado) → no READY", async () => {
  const fx = await setupR6();
  fx.r6.visRead = "reject";
  const r = await go(fx);
  noException(r);
  assert.ok(fx.r6.visReads >= 1, "el escenario intenta la lectura final de VIS_CUTOFF");
  assert.notEqual(r.verdict, "READY");
  assert.equal(r.scenario.visCutoff?.reached, false);
});

test("R6-07g [N] transición a visible después de VIS_CUTOFF y antes de VIS_OFF → visibilityAfterCutoff, sin efecto en el veredicto", async () => {
  const fx = await setupR6();
  fx.r6.onProbe = purpose => { if (purpose === "C") fx.setP1Visibility("visible"); };
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(r.scenario.visCutoff?.reached, true);
  assert.equal(r.scenario.residual.visibilityAfterCutoff?.length, 1);
  assert.equal(r.scenario.residual.visibilityAfterCutoff[0].state, "visible");
});

// ---------- A-S1: openCdpSession ----------
class FakeWs {
  constructor(url) {
    this.url = url; this.handlers = {}; this.sent = []; this.closeCalls = 0; FakeWs.last = this;
    const mode = FakeWs.mode;
    queueMicrotask(() => {
      if (mode === "openError") { this.fire("error", { message: "ECONNREFUSED 127.0.0.1:9224" }); this.fire("close", { code: 1006, reason: "", wasClean: false }); }
      else if (mode !== "openHang") this.fire("open", {});
    });
  }
  addEventListener(ev, fn) { (this.handlers[ev] ??= []).push(fn); }
  fire(ev, data) { for (const fn of this.handlers[ev] ?? []) fn(data); }
  send(text) {
    const m = JSON.parse(text); this.sent.push(m);
    if (FakeWs.reply === "error") queueMicrotask(() => this.fire("message", { data: JSON.stringify({ id: m.id, error: { message: "Cannot find context" } }) }));
    else queueMicrotask(() => this.fire("message", { data: JSON.stringify({ id: m.id, result: { result: { value: 7 } } }) }));
  }
  close() { this.closeCalls++; if (FakeWs.closeEvent !== false) queueMicrotask(() => this.fire("close", { code: 1000, reason: "", wasClean: true })); }
}
const reset = (o = {}) => { FakeWs.mode = o.mode ?? "ok"; FakeWs.closeEvent = o.closeEvent ?? true; FakeWs.reply = o.reply ?? "ok"; };

test("R6-S1-a [N] fallo de apertura de openCdpSession → OPEN_FAILED con el error original conservado", async () => {
  reset({ mode: "openError" });
  const e = await openCdpSession("ws://127.0.0.1:9224/devtools/page/X", { WebSocketImpl: FakeWs, timeoutMs: 200 }).then(() => null, x => x);
  assert.ok(e instanceof Error);
  assert.equal(e.closeState?.kind, "OPEN_FAILED");
  assert.match(String(e.message) + JSON.stringify(e.original ?? null), /ECONNREFUSED/);
});

test("R6-S1-b [N] close() llamado dos veces → misma promesa y mismo closeState (REQUESTED_CLOSE_CONFIRMED)", async () => {
  reset();
  const s = await openCdpSession("ws://127.0.0.1:9224/devtools/page/X", { WebSocketImpl: FakeWs, timeoutMs: 200 });
  const p1 = s.close();
  const p2 = s.close();
  assert.equal(p1, p2, "misma promesa");
  const st = await p1;
  assert.equal(st.kind, "REQUESTED_CLOSE_CONFIRMED");
  assert.equal(st.requested, true);
  assert.equal(st.closed, true);
  assert.deepEqual(await p2, st);
  assert.equal(FakeWs.last.closeCalls, 1, "un solo pedido de cierre al websocket");
});

test("R6-S1-c [N] A-S1: close sin evento dentro del plazo → CLOSE_UNCONFIRMED (resuelve, nunca rechaza)", async () => {
  reset({ closeEvent: false });
  const s = await openCdpSession("ws://127.0.0.1:9224/devtools/page/X", { WebSocketImpl: FakeWs, timeoutMs: 200, confirmTimeoutMs: 30 });
  const st = await s.close();
  assert.equal(st.kind, "CLOSE_UNCONFIRMED");
  assert.equal(st.closed, false);
});

test("R6-S1-d [N] A-S1: evento close sin solicitud → PREMATURE_DISCONNECT; envío posterior con error tipado CLOSED", async () => {
  reset();
  const s = await openCdpSession("ws://127.0.0.1:9224/devtools/page/X", { WebSocketImpl: FakeWs, timeoutMs: 200 });
  FakeWs.last.fire("close", { code: 1006, reason: "target closed", wasClean: false });
  assert.equal(s.closeState.kind, "PREMATURE_DISCONNECT");
  assert.equal(s.closeState.requested, false);
  const e = await s.send("Runtime.enable").then(() => null, x => x);
  assert.equal(e?.kind, "CLOSED");
  assert.match(e.message, /cerrado/);
  const st = await s.close();
  assert.equal(st.kind, "PREMATURE_DISCONNECT", "un cierre posterior no convierte la desconexión en limpieza");
});

test("R6-S1-e [N] A-S1: error de protocolo en send/evaluate con tipo PROTOCOL sin cambiar la semántica de rechazo", async () => {
  reset({ reply: "error" });
  const s = await openCdpSession("ws://127.0.0.1:9224/devtools/page/X", { WebSocketImpl: FakeWs, timeoutMs: 200 });
  const e = await s.evaluate("1").then(() => null, x => x);
  assert.ok(e instanceof Error);
  assert.equal(e.kind, "PROTOCOL");
  assert.equal(e.message, "Cannot find context");
  reset();
  await s.close();
});
