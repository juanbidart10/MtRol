// PLAT-01B R8 — A-P1-02 (Codex Gate 1, abierto tras R7): verifyRun admite evidencia no equivalente.
// Cierra: PROFILE_COUNT fijo (5) sin reducción derivada de la evidencia, M2 como trayectoria inversa de M1,
// secuencias únicas y coherentes de ambos marcadores, y tiempos de barrera ligados al intervalo efectivo de M3.
// Reproducciones "4/4", "ruta", "seq" y "tiempo": derivadas del brief (texto literal de Codex no disponible), en el
// estilo de las reproducciones de A-P1-02: structuredClone(report.scenario.evidence) de una corrida favorable,
// una sola mutación por copia, verifyRun(e).ready === false con causa específica (reason).
// Clase: R = reproducción (READY sobre R7 67e3e33); N = borde/capacidad nueva; C = control.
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

test("R8-00 [C] control: evidencia favorable sin modificar (copia profunda y registro congelado) → READY", async () => {
  const e = await base();
  const v = S.verifyRun(e);
  assert.equal(v.ready, true, JSON.stringify(v.causes));
  assert.equal(S.verifyRun(favorable.scenario.evidence).ready, true, "sobre el registro congelado del informe");
  assert.ok(Object.isFrozen(favorable.scenario.evidence[0]), "registro congelado");
  assert.equal(find(e, "RUN_CONFIG").value.profiles, 5);
});

// ---------- (4/4) PROFILE_COUNT fijo ----------
test("R8-01 [R] reproducción \"4/4\" (derivada del brief): evidencia reducida a cuatro perfiles coherentes (4/4 en todas partes) → no READY (PROFILE_COUNT_MISMATCH)", async () => {
  const e = await base();
  const drop = rows => rows.filter(c => c.profile !== "p3");
  find(e, "RUN_CONFIG").value.profiles = 4;
  find(e, "F_BASELINE").value.clients = drop(find(e, "F_BASELINE").value.clients);
  find(e, "V").value.clients = drop(find(e, "V").value.clients);
  find(e, "RESIDUAL").value.clients = drop(find(e, "RESIDUAL").value.clients);
  find(e, "MOVE", "M1").value.converged = 4;
  find(e, "MOVE", "M2").value.converged = 4;
  rejected(S.verifyRun(e), "PROFILE_COUNT_MISMATCH", "NO_EVIDENCE");
});

test("R8-01b [N] 4/4 borde: sólo RUN_CONFIG.profiles = 4 → PROFILE_COUNT_MISMATCH", async () => {
  const e = await base();
  find(e, "RUN_CONFIG").value.profiles = 4;
  rejected(S.verifyRun(e), "PROFILE_COUNT_MISMATCH", "NO_EVIDENCE");
});

test("R8-01c [N] 4/4 borde: RUN_CONFIG.profiles = 6 → PROFILE_COUNT_MISMATCH", async () => {
  const e = await base();
  find(e, "RUN_CONFIG").value.profiles = 6;
  rejected(S.verifyRun(e), "PROFILE_COUNT_MISMATCH", "NO_EVIDENCE");
});

test("R8-01d [N] 4/4 borde: V con cuatro clientes (resto 5/5) → V_PROFILES_MISMATCH", async () => {
  const e = await base();
  find(e, "V").value.clients = find(e, "V").value.clients.slice(0, 4);
  rejected(S.verifyRun(e), "V_PROFILES_MISMATCH", "NO_EVIDENCE");
});

test("R8-01e [C] 4/4 borde (cierre R7 preservado): F y RESIDUAL con cuatro perfiles coherentes (config 5) → RESIDUAL_PROFILES_MISMATCH", async () => {
  const e = await base();
  for (const k of ["F_BASELINE", "RESIDUAL"]) find(e, k).value.clients = find(e, k).value.clients.slice(0, 4);
  rejected(S.verifyRun(e), "RESIDUAL_PROFILES_MISMATCH", "BINDING_DRIFT");
});

// ---------- (ruta) M2 inversa de M1 ----------
test("R8-02 [R] reproducción \"ruta\" (derivada del brief): M2.route = copia de M1.route (repite M1, no es inversa) → no READY (M2_ROUTE_NOT_INVERSE)", async () => {
  const e = await base();
  find(e, "MOVE", "M2").value.route = structuredClone(find(e, "MOVE", "M1").value.route);
  rejected(S.verifyRun(e), "M2_ROUTE_NOT_INVERSE", "NO_EVIDENCE");
});

test("R8-02b [N] ruta borde: M2 parte de M1.to pero termina en otra celda (700,800) → M2_ROUTE_NOT_INVERSE", async () => {
  const e = await base();
  find(e, "MOVE", "M2").value.route.to = { x: 700, y: 800 };
  rejected(S.verifyRun(e), "M2_ROUTE_NOT_INVERSE", "NO_EVIDENCE");
});

test("R8-02c [N] ruta borde: M2 diagonal (from.y alterado) → M2_ROUTE_NOT_INVERSE", async () => {
  const e = await base();
  find(e, "MOVE", "M2").value.route.from = { x: 900, y: 900 };
  rejected(S.verifyRun(e), "M2_ROUTE_NOT_INVERSE", "NO_EVIDENCE");
});

test("R8-02d [N] ruta borde: M1 y M2 inversas entre sí pero M1 no parte del origen de la corrida → M1_ROUTE_MISMATCH", async () => {
  const e = await base();
  const m1 = find(e, "MOVE", "M1").value.route, m2 = find(e, "MOVE", "M2").value.route;
  m1.from = { x: 1000, y: 800 };
  m2.to = { x: 1000, y: 800 };
  rejected(S.verifyRun(e), "M1_ROUTE_MISMATCH", "NO_EVIDENCE");
});

// ---------- (seq) marcadores únicos y coherentes ----------
test("R8-03 [R] reproducción \"seq\" (derivada del brief): ambos marcadores con el mismo seq (Primary = P1 = 12, en M3_REJECTION y VIS_CUTOFF) → no READY (M3_SEQ_INCOHERENT)", async () => {
  const e = await base();
  find(e, "M3_REJECTION").value.markers.Primary = 12;
  find(e, "VIS_CUTOFF").value.markers.Primary = 12;
  rejected(S.verifyRun(e), "M3_SEQ_INCOHERENT", "REJECTION_UNPROVEN");
});

test("R8-03b [N] seq borde: marcador Primary reutiliza el seq de una fila de la ventana (11) → M3_SEQ_INCOHERENT", async () => {
  const e = await base();
  find(e, "M3_REJECTION").value.markers.Primary = 11;
  find(e, "VIS_CUTOFF").value.markers.Primary = 11;
  rejected(S.verifyRun(e), "M3_SEQ_INCOHERENT", "REJECTION_UNPROVEN");
});

test("R8-03c [N] seq borde: marcador P1 anterior a las filas P1 de la ventana pero mayor que la marca (10, igual al PREUPDATE) → no READY", async () => {
  const e = await base();
  find(e, "M3_REJECTION").value.markers.P1 = 10;
  find(e, "VIS_CUTOFF").value.markers.P1 = 10;
  rejected(S.verifyRun(e), "M3_SEQ_INCOHERENT", "REJECTION_UNPROVEN");
});

test("R8-03d [N] seq borde: marca de M3 no posterior a la marca hidden de B (hiddenMark = 9 = mark) → M3_SEQ_INCOHERENT", async () => {
  const e = await base();
  find(e, "B_HIDDEN").value.hiddenMark = 9;
  rejected(S.verifyRun(e), "M3_SEQ_INCOHERENT", "REJECTION_UNPROVEN");
});

// ---------- (tiempo) intervalo efectivo de M3 ----------
test("R8-04 [R] reproducción \"tiempo\" (derivada del brief): despacho y llegada de ambas barreras 10 s antes de la llamada M3 (seq y plazo intactos) → no READY (M3_TIME_OUTSIDE_INTERVAL)", async () => {
  const e = await base();
  for (const k of ["P1", "Primary"]) {
    const b = find(e, "M3_REJECTION").value.barrier[k];
    b.dispatchAt -= 10000;
    b.arrivedAt -= 10000;
  }
  rejected(S.verifyRun(e), "M3_TIME_OUTSIDE_INTERVAL", "REJECTION_UNPROVEN");
});

test("R8-04b [N] tiempo borde: despacho de P1 1 ms antes de cerrar la ventana completa (M3_CALL.at + stepTimeoutMs − 1) → M3_TIME_OUTSIDE_INTERVAL", async () => {
  const e = await base();
  const callAt = Date.parse(find(e, "M3_CALL").at), stepMs = find(e, "RUN_CONFIG").value.stepTimeoutMs;
  find(e, "M3_REJECTION").value.barrier.P1.dispatchAt = callAt + stepMs - 1;
  rejected(S.verifyRun(e), "M3_TIME_OUTSIDE_INTERVAL", "REJECTION_UNPROVEN");
});

test("R8-04c [N] tiempo borde: llegada del marcador Primary posterior al registro de M3_REJECTION (dentro de confirmTimeoutMs) → M3_TIME_OUTSIDE_INTERVAL", async () => {
  const e = await base();
  find(e, "M3_REJECTION").value.barrier.Primary.arrivedAt += 1000;
  rejected(S.verifyRun(e), "M3_TIME_OUTSIDE_INTERVAL", "REJECTION_UNPROVEN");
});

test("R8-04d [N] tiempo borde: barrera Primary despachada antes que la de P1 (orden de despacho P1 → Primary) → M3_TIME_OUTSIDE_INTERVAL", async () => {
  const e = await base();
  const b = find(e, "M3_REJECTION").value.barrier;
  b.Primary.dispatchAt = b.P1.dispatchAt - 1; // llegada de Primary intacta (dentro del plazo)
  rejected(S.verifyRun(e), "M3_TIME_OUTSIDE_INTERVAL", "REJECTION_UNPROVEN");
});

test("R8-05 [N] los rechazos R8 no mutan la evidencia: verifyRun sobre el registro congelado sigue READY y la copia mutada conserva sus valores", async () => {
  const e = await base();
  find(e, "MOVE", "M2").value.route = structuredClone(find(e, "MOVE", "M1").value.route);
  const before = JSON.stringify(e);
  assert.equal(S.verifyRun(e).ready, false);
  assert.equal(JSON.stringify(e), before, "verifyRun no modifica la evidencia");
  assert.equal(S.verifyRun(favorable.scenario.evidence).ready, true);
});
