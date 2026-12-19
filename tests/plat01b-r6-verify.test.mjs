// PLAT-01B R6 — verificador final de evidencia positiva (R2.1 A.4): READY sólo desde verifyRun sobre la
// evidencia inmutable, contradicción posterior invalida, receipts ilegibles nunca son []. R6-12, R6-13.
import test from "node:test";
import assert from "node:assert/strict";
import { setupR6 } from "./plat01b-r6-doubles.mjs";
import * as S from "../tools/qa/lib/scenario-movement-r12.mjs";

const go = fx => S.runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const scen = r => r.checks.find(c => c.id === "SCENARIO");
const step = (r, id) => r.scenario.steps.find(s => s.id === id);
const needVerify = () => assert.equal(typeof S.verifyRun, "function", "verifyRun exportado (capacidad nueva)");

test("R6-12a [R] receipts del Primary null en la revalidación de M2 (flujo público) → error tipado, BLOCKED RECEIPT_MISMATCH, nunca []", async () => {
  const fx = await setupR6();
  const c = fx.env.cdp;
  const orig = c.listTargets.bind(c);
  let armed = false;
  c.listTargets = async port => {
    if (!armed && fx.mv.moves.length === 1) { armed = true; fx.mv.view["gm-a"] = s => ({ ...s, combat: { ...s.combat, receipts: null } }); }
    return orig(port);
  };
  const r = await go(fx);
  assert.equal(r.verdict, "BLOCKED");
  assert.equal(scen(r).code, "RECEIPT_MISMATCH", "R5 lo reportaba como BINDING_DRIFT");
  assert.equal(scen(r).status, "BLOCKED");
  assert.equal(step(r, "M2").status, "BLOCKED");
  assert.equal(fx.mv.moves.length, 1);
});

test("R6-12b [C] colección vacía válida en F → baseline vacío aceptado", async () => {
  const fx = await setupR6();
  delete fx.mv.receipts["old-1"];
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(r.scenario.residual.receipts.status, "ATTRIBUTED_EMPTY_BASELINE");
});

test("R6-13j [C] corrida feliz completa → READY", async () => {
  const fx = await setupR6();
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.ok(r.scenario.steps.every(s => s.status === "PASS"));
});

test("R6-13j-N [N] corrida feliz → verifyRun recalcula todos los contenidos de A.4 sobre evidencia inmutable", async () => {
  needVerify();
  const fx = await setupR6();
  const r = await go(fx);
  const v = r.scenario.verification;
  assert.equal(v?.ready, true, JSON.stringify(v?.causes));
  for (const k of ["phase0", "fixture", "blank", "visibility", "m1", "m2", "m3", "v", "cleanup", "residual", "receipts", "lock"]) assert.equal(v.contents[k], true, k);
  const again = S.verifyRun(r.scenario.evidence);
  assert.equal(again.ready, true, "recalculable desde el informe");
  const e = r.scenario.evidence;
  assert.ok(e.length > 0);
  for (const x of e) for (const k of ["runId", "seq", "step", "phase", "kind", "target", "session", "at", "readable", "value"]) assert.ok(k in x, `${x.kind}: ${k}`);
  assert.equal(new Set(e.map(x => x.runId)).size, 1);
  const m1 = e.find(x => x.kind === "MOVE" && x.step === "M1");
  const m2 = e.find(x => x.kind === "MOVE" && x.step === "M2");
  assert.notEqual(m1.value.transactionId, m2.value.transactionId);
  assert.equal(r.scenario.visCutoff.reached, true);
});

test("R6-13 [N] la evidencia es una copia congelada: mutar el informe no altera el recálculo en vivo", async () => {
  needVerify();
  const fx = await setupR6();
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  // La evidencia del informe es JSON propio (sin referencias vivas a estados del doble).
  fx.mv.token.x = 1234;
  const m1 = r.scenario.evidence.find(x => x.kind === "MOVE" && x.step === "M1");
  assert.equal(m1.value.route.to.x, 900);
});

const REMOVALS = [
  ["R6-13a", "F", x => x.kind === "F_BASELINE"],
  ["R6-13b", "B", x => x.kind === "B_HIDDEN"],
  ["R6-13c", "M1", x => x.kind === "MOVE" && x.step === "M1"],
  ["R6-13d", "M2", x => x.kind === "MOVE" && x.step === "M2"],
  ["R6-13e", "M3", x => x.kind === "M3_REJECTION"],
  ["R6-13f", "V", x => x.kind === "V"],
  ["R6-13g", "CLEANUP", x => x.kind === "CLEANUP"],
  ["R6-13h", "RESIDUAL", x => x.kind === "RESIDUAL"],
  ["R6-13k", "PHASE0", x => x.kind === "PHASE0"]
];
for (const [id, stepId, drop] of REMOVALS) {
  test(`${id} [N] evidencia de ${stepId} retirada con los pasos COMPLETED_NO_ABORT → no READY con la causa concreta`, async () => {
    needVerify();
    const fx = await setupR6();
    const r = await go(fx);
    assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
    assert.ok(r.scenario.steps.every(s => s.status === "PASS"), "pasos completados sin aborto");
    const ev = r.scenario.evidence.filter(x => !drop(x));
    assert.ok(ev.length < r.scenario.evidence.length, "había evidencia que retirar");
    const v = S.verifyRun(ev);
    assert.equal(v.ready, false);
    assert.ok(v.causes.some(c => c.step === stepId), `causa de ${stepId}: ${JSON.stringify(v.causes)}`);
  });
}

test("R6-13i [N] contradicción posterior a un paso favorable (receipt extra vinculado a M2 tras V) → el paso se invalida", async () => {
  needVerify();
  const fx = await setupR6();
  // Tras V (inicio del desmontaje, trazas aún activas): aparece un segundo receipt vinculado a la ruta de M2.
  let armed = false;
  fx.r6.onProbe = purpose => { if (purpose === "C" && !armed) { armed = true; fx.addLinkedReceipt("movement:dupM2", { originX: 900, originY: 800, destinationX: 800, destinationY: 800 }); } };
  const r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(step(r, "M2").invalidated?.code, "RECEIPT_MISMATCH");
  assert.ok(r.scenario.verification.invalidated.some(i => i.step === "M2"));
});

test("R6-13k-b [N] Fase 0 con excepción → nunca READY y sin evidencia PHASE0", async () => {
  const fx = await setupR6();
  fx.env.git.readBlobs = async () => { throw new Error("read failed"); };
  const r = await go(fx);
  assert.equal(r.verdict, "FAIL");
  assert.ok(Array.isArray(r.scenario.evidence), "evidencia presente");
  assert.equal(r.scenario.evidence.some(x => x.kind === "PHASE0"), false);
  assert.equal(r.failure?.phase, "PHASE0");
});
