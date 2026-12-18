// PLAT-01B R7 — A-P1-02 (Codex Gate 1): verifyRun cruza identidades esperadas con observadas, runId, seq y
// procedencia, marcadores de M3 contra VIS_CUTOFF y cardinalidad de M3 re-derivada de la ventana conservada.
// Cada contradicción se rechaza con causa específica (reason) y código de contrato (code).
// Clase: R = falla sobre R6 2afd993 (reproducción de Codex); N = capacidad nueva; C = control.
import test from "node:test";
import assert from "node:assert/strict";
import { setupR6 } from "./plat01b-r6-doubles.mjs";
import * as S from "../tools/qa/lib/scenario-movement-r12.mjs";

let favorable = null;
async function base() {
  if (!favorable) {
    const fx = await setupR6();
    const r = (await S.runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized })).report;
    assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
    favorable = r;
  }
  return structuredClone(favorable.scenario.evidence);
}
const find = (e, kind, step) => e.find(x => x.kind === kind && (step === undefined || x.step === step));
const rejected = (v, reason, code) => {
  assert.equal(v.ready, false, "no READY");
  assert.ok(v.causes.some(c => c.reason === reason && (code === undefined || c.code === code)), `causa ${reason}: ${JSON.stringify(v.causes)}`);
};

test("R7-03c [C] control: evidencia favorable sin modificar (copia profunda) → READY", async () => {
  const e = await base();
  const v = S.verifyRun(e);
  assert.equal(v.ready, true, JSON.stringify(v.causes));
  assert.equal(S.verifyRun(favorable.scenario.evidence).ready, true, "sobre el registro congelado del informe");
  assert.ok(Object.isFrozen(favorable.scenario.evidence[0]), "registro congelado");
});

test("R7-03a [R] Codex A-P1-02 (1): CLEANUP.sessions = la primera fila repetida tres veces → CLEANUP_UNCONFIRMED (SESSION_IDENTITY_MISMATCH)", async () => {
  const e = await base();
  const cl = find(e, "CLEANUP");
  cl.value.sessions = [0, 1, 2].map(() => structuredClone(cl.value.sessions[0]));
  rejected(S.verifyRun(e), "SESSION_IDENTITY_MISMATCH", "CLEANUP_UNCONFIRMED");
});

test("R7-03b [R] Codex A-P1-02 (2): RESIDUAL.clients = el primero repetido cinco veces → BINDING_DRIFT (RESIDUAL_PROFILES_MISMATCH)", async () => {
  const e = await base();
  const res = find(e, "RESIDUAL");
  res.value.clients = [0, 1, 2, 3, 4].map(() => structuredClone(res.value.clients[0]));
  rejected(S.verifyRun(e), "RESIDUAL_PROFILES_MISMATCH", "BINDING_DRIFT");
});

test("R7-03d [R] Codex A-P1-02 (3): runId distinto en MOVE → no READY (RUN_ID_MISMATCH)", async () => {
  const e = await base();
  find(e, "MOVE", "M1").runId = "otra-corrida";
  rejected(S.verifyRun(e), "RUN_ID_MISMATCH", "NO_EVIDENCE");
});

test("R7-03e [R] Codex A-P1-02 (4): M3_REJECTION.window vacía → REJECTION_UNPROVEN (M3_WINDOW_EMPTY)", async () => {
  const e = await base();
  find(e, "M3_REJECTION").value.window = [];
  rejected(S.verifyRun(e), "M3_WINDOW_EMPTY", "REJECTION_UNPROVEN");
});

test("R7-03f [R] Codex A-P1-02 (5): markers.P1 = -999 sólo en M3_REJECTION → REJECTION_UNPROVEN (M3_MARKER_MISMATCH)", async () => {
  const e = await base();
  find(e, "M3_REJECTION").value.markers.P1 = -999;
  rejected(S.verifyRun(e), "M3_MARKER_MISMATCH", "REJECTION_UNPROVEN");
});

test("R7-03g [N] identidad de sesión: targetId de la traza del Primary cambiado → SESSION_IDENTITY_MISMATCH", async () => {
  const e = await base();
  const s = find(e, "CLEANUP").value.sessions.find(x => x.name === "trace@gm-a");
  s.targetId = "T9";
  rejected(S.verifyRun(e), "SESSION_IDENTITY_MISMATCH", "CLEANUP_UNCONFIRMED");
});

test("R7-03h [N] RESIDUAL con un perfil esperado reemplazado por uno ajeno (5 distintos) → RESIDUAL_PROFILES_MISMATCH", async () => {
  const e = await base();
  find(e, "RESIDUAL").value.clients[4].profile = "intruso";
  rejected(S.verifyRun(e), "RESIDUAL_PROFILES_MISMATCH", "BINDING_DRIFT");
});

test("R7-03i [N] seq no estrictamente creciente (dos filas intercambiadas) → SEQ_INCONSISTENT", async () => {
  const e = await base();
  const i = e.findIndex(x => x.kind === "MOVE" && x.step === "M1");
  [e[i], e[i + 1]] = [e[i + 1], e[i]];
  rejected(S.verifyRun(e), "SEQ_INCONSISTENT", "NO_EVIDENCE");
});

test("R7-03j [N] procedencia: seq creciente pero orden de pasos contradictorio (V antes de M3) → SEQ_INCONSISTENT", async () => {
  const e = await base();
  const iv = e.findIndex(x => x.kind === "V");
  const im = e.findIndex(x => x.kind === "M3_CALL");
  const [v] = e.splice(iv, 1);
  e.splice(im, 0, v);
  e.forEach((x, k) => { x.seq = k + 1; });
  rejected(S.verifyRun(e), "SEQ_INCONSISTENT", "NO_EVIDENCE");
});

test("R7-03k [N] fase incoherente con el paso (MOVE M2 con phase CLEANUP) → SEQ_INCONSISTENT", async () => {
  const e = await base();
  find(e, "MOVE", "M2").phase = "CLEANUP";
  rejected(S.verifyRun(e), "SEQ_INCONSISTENT", "NO_EVIDENCE");
});

test("R7-03l [N] ventana de M3 con un VALIDATE adicional pero contadores derivados favorables → M3_WINDOW_CONTRADICTION", async () => {
  const e = await base();
  const m3 = find(e, "M3_REJECTION").value;
  const vrow = m3.window.find(x => x.stage === "MOVEMENT_VALIDATE_RESULT");
  m3.window.push({ ...structuredClone(vrow), seq: vrow.seq + 0.5 });
  rejected(S.verifyRun(e), "M3_WINDOW_CONTRADICTION", "REJECTION_UNPROVEN");
});

test("R7-03m [N] fila de la ventana fuera de [marca, marcador del flujo] → M3_WINDOW_CONTRADICTION", async () => {
  const e = await base();
  const m3 = find(e, "M3_REJECTION").value;
  m3.window[0].seq = m3.markers.P1 + 1;
  rejected(S.verifyRun(e), "M3_WINDOW_CONTRADICTION", "REJECTION_UNPROVEN");
});

test("R7-03n [N] marcadores de VIS_CUTOFF alterados (iguales en ambos registros pero ≤ marca de M3) → M3_MARKER_MISMATCH", async () => {
  const e = await base();
  const m3 = find(e, "M3_REJECTION").value, cut = find(e, "VIS_CUTOFF").value;
  m3.markers.P1 = cut.markers.P1 = m3.mark;
  rejected(S.verifyRun(e), "M3_MARKER_MISMATCH", "REJECTION_UNPROVEN");
});

test("R7-03o [N] sesión de visibilidad con contextId distinto del de B_HIDDEN → SESSION_IDENTITY_MISMATCH", async () => {
  const e = await base();
  const cut = find(e, "VIS_CUTOFF");
  cut.session.contextId = 999;
  rejected(S.verifyRun(e), "SESSION_IDENTITY_MISMATCH");
});
