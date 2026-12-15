// PLAT-01B R3 — matriz de fallos por fase (brief MASTER R3 §8): deriva transitoria/persistente/restaurada,
// integridad de receipts admitidos, limpieza, lecturas ambiguas y combinaciones. Cada caso: fixture nuevo.
import test from "node:test";
import assert from "node:assert/strict";
import { buildMovementFixture } from "../tools/qa/lib/test-doubles.mjs";
import { runCommand } from "../tools/qa/lib/harness.mjs";
import { runMovementR12 } from "../tools/qa/lib/scenario-movement-r12.mjs";

async function setup() {
  const fx = buildMovementFixture();
  await runCommand(fx.env, { command: "backup", config: fx.config, authorized: fx.authorized });
  fx.env.clock.t += 1000;
  return fx;
}
const go = fx => runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized }).then(r => r.report);
const calls = fx => fx.mv.moves.length;
// Vista de un solo uso (deriva transitoria que luego "se restaura").
const once = (m, profile, fn) => { m.view[profile] = s => { delete m.view[profile]; return fn(s); }; };
// Punto de inyección: "B" (tras crear la about:blank) o "M1".."M3" (tras la llamada n).
function at(fx, point, inject) {
  if (point === "B") {
    const prev = fx.env.cdp.onCreateTarget;
    fx.env.cdp.onCreateTarget = async t => { await prev(t); inject(fx); };
    return 0;
  }
  const n = Number(point.slice(1)) - 1;
  const prev = fx.mv.afterMove;
  fx.mv.afterMove = async k => { if (prev) await prev(k); if (k === n) inject(fx); };
  return n + 1;
}
// Calidad (QA R3): el resultado se juzga por el código funcional esperado y por resultados observables;
// una excepción inesperada del harness (NO_EVIDENCE / TypeError) nunca cuenta como cobertura.
function assertNoUnexpectedException(r, label) {
  assert.ok(r && typeof r === "object" && r.scenario && Array.isArray(r.checks), `${label}: informe completo`);
  const text = JSON.stringify(r);
  assert.doesNotMatch(text, /TypeError|ReferenceError|Excepción inesperada/, `${label}: sin excepción inesperada`);
  assert.ok(!r.blockers.some(b => b.code === "NO_EVIDENCE" && b.check === "SCENARIO"), `${label}: sin NO_EVIDENCE de escenario`);
}
function assertNotReadyClean(fx, r, expectedCalls, label, codes) {
  assertNoUnexpectedException(r, label);
  assert.notEqual(r.verdict, "READY", label);
  if (codes) assert.ok(codes.includes(r.checks.find(c => c.id === "SCENARIO")?.code), `${label}: código ${r.checks.find(c => c.id === "SCENARIO")?.code} ∉ ${codes}`);
  assert.ok(Array.isArray(r.scenario.anomalies), `${label}: registro de anomalías presente`);
  assert.equal(calls(fx), expectedCalls, `${label}: sin efectos tras la anomalía`);
  assert.ok(r.scenario.anomalies.length >= 1, `${label}: anomalía registrada`);
  assert.equal(r.scenario.residual.instrumentationRestored, true, label);
  // QA R3: sin tautología. Si el harness creó su about:blank, su cierre debe estar confirmado; si no, null.
  const created = fx.env.cdp.created.filter(c => c.own).length;
  assert.equal(r.scenario.residual.blankTabClosed, created ? true : null, label);
  assert.ok("receipts" in r.scenario.residual, label);
}

const DRIFTS = {
  "turno P1 transitorio": fx => once(fx.mv, "P1", s => ({ ...s, combat: { ...s.combat, turn: s.combat.turn + 1 } })),
  "ronda Primary transitoria": fx => once(fx.mv, "gm-a", s => ({ ...s, combat: { ...s.combat, round: s.combat.round + 1 } })),
  "rol P3 GM transitorio": fx => once(fx.mv, "p3", s => ({ ...s, isGM: true })),
  "escena vista Gm-B transitoria": fx => once(fx.mv, "gm-b", s => ({ ...s, viewedSceneId: "OTHERSCENE00001" })),
  "lectura ilegible P2": fx => once(fx.mv, "p2", s => ({ ready: false, error: "timeout" })),
  "mundo ajeno P3 transitorio": fx => once(fx.mv, "p3", s => ({ ...s, worldId: "other-world" })),
  "combate inactivo persistente": fx => { fx.mv.combat.active = false; },
  "Owner perdido persistente": fx => { fx.mv.owners = []; }
};
for (const [kind, inject] of Object.entries(DRIFTS)) {
  for (const point of ["B", "M1", "M2", "M3"]) {
    test(`matriz deriva: ${kind} @${point} → no READY, cero efectos posteriores`, async () => {
      const fx = await setup();
      const expected = at(fx, point, inject);
      const r = await go(fx);
      assertNotReadyClean(fx, r, expected, `${kind}@${point}`, ["BINDING_DRIFT"]);
      if (kind.startsWith("mundo")) assert.equal(r.verdict, "FAIL");
    });
  }
}

test("matriz deriva desde F (P3 escena/rol, P2 ilegible) → cero efectos, sin about:blank", async () => {
  for (const inject of [fx => { fx.mv.view.p3 = s => ({ ...s, viewedSceneId: "x" }); }, fx => { fx.mv.view.p3 = s => ({ ...s, isGM: true }); }, fx => once(fx.mv, "p2", () => ({ ready: false }))]) {
    const fx = await setup();
    inject(fx);
    const r = await go(fx);
    assertNoUnexpectedException(r, "deriva desde F");
    assert.equal(r.checks.find(c => c.id === "SCENARIO").code, "BINDING_DRIFT");
    assert.equal(r.scenario.steps.find(st => st.id === "F").status, "BLOCKED");
    assert.equal(calls(fx), 0);
    assert.equal(fx.env.cdp.created.filter(c => c.own).length, 0);
  }
});

const RECEIPTS = {
  "admitido desaparece": m => { delete m.receipts["movement:fake1"]; },
  "admitido → failed": m => { m.receipts["movement:fake1"].status = "failed"; },
  "admitido cambia de comando": m => { m.receipts["movement:fake1"].command = "movement.renounce"; },
  "admitido → recovery-required": m => { m.receipts["movement:fake1"].status = "recovery-required"; },
  "duplicado vinculado": (m, fx) => fx.addLinkedReceipt("movement:dupX", { originX: 800, originY: 800, destinationX: 900, destinationY: 800 }),
  "receipt ajeno sin vínculo": m => { m.receipts["movement:alien"] = { transactionId: "movement:alien", command: "movement.commit", status: "completed" }; }
};
// Códigos funcionales aceptados por tipo (en M1 el cambio cae dentro de la ventana del propio paso).
const RECEIPT_CODES = {
  "admitido desaparece": ["RECEIPT_MISMATCH", "MOVE_NOT_CONVERGED"],
  "admitido → failed": ["RECEIPT_MISMATCH"],
  "admitido cambia de comando": ["RECEIPT_MISMATCH"],
  "admitido → recovery-required": ["RECEIPT_MISMATCH", "RECOVERY_REQUIRED"],
  "duplicado vinculado": ["RECEIPT_MISMATCH", "MOVE_NOT_REJECTED"],
  "receipt ajeno sin vínculo": ["RECEIPT_MISMATCH", "MOVE_NOT_REJECTED"]
};
for (const [kind, mutate] of Object.entries(RECEIPTS)) {
  for (const point of ["M1", "M2", "M3"]) {
    test(`matriz receipts: ${kind} @${point} (lectura vieja previa) → no READY`, async () => {
      const fx = await setup();
      // Primero se devuelve la instantánea previa del Primary y recién después se aplica el cambio.
      const expected = at(fx, point, f => once(f.mv, "gm-a", s => { mutate(f.mv, f); return s; }));
      const r = await go(fx);
      assertNotReadyClean(fx, r, expected, `${kind}@${point}`, RECEIPT_CODES[kind]);
    });
  }
}

const CLEANUPS = {
  "closeTarget lanza": fx => { const prev = fx.env.cdp.onCloseTarget; fx.env.cdp.onCloseTarget = async (...a) => { await prev(...a); throw new Error("x"); }; },
  "closeTarget success:false": fx => { fx.env.cdp.closeTarget = async () => ({ success: false }); },
  "closeTarget ok pero la pestaña sigue": fx => { fx.env.cdp.closeTarget = async () => ({ success: true }); },
  "listTargets falla al confirmar": fx => { const orig = fx.env.cdp.closeTarget.bind(fx.env.cdp); fx.env.cdp.closeTarget = async (p, id) => { const r = await orig(p, id); fx.env.cdp.listTargets = async () => { throw new Error("cdp caído"); }; return r; }; },
  "restore de traza lanza": fx => { fx.mv.failRestore = true; },
  "removeBinding lanza": fx => { fx.env.cdp.failRemoveBinding = true; },
  "TRACE_ON sin ACK": fx => { fx.mv.throwAfterTraceOn = true; }
};
for (const [kind, inject] of Object.entries(CLEANUPS)) {
  test(`matriz limpieza: ${kind} → no READY`, async () => {
    const fx = await setup();
    inject(fx);
    const r = await go(fx);
    assertNoUnexpectedException(r, kind);
    assert.notEqual(r.verdict, "READY", kind);
    if (kind !== "TRACE_ON sin ACK") {
      assert.ok(r.blockers.some(b => b.check === "CLEANUP" && b.code === "CLEANUP_UNCONFIRMED"), kind);
      assert.equal(r.checks.find(c => c.id === "SCENARIO").status, "PASS", `${kind}: el bloqueo viene sólo de la limpieza`);
      const res = r.scenario.residual;
      if (kind.startsWith("closeTarget") || kind.startsWith("listTargets")) assert.equal(res.blankTabClosed, false, kind);
      else assert.equal(res.instrumentationRestored, false, kind);
    } else {
      assert.equal(r.checks.find(c => c.id === "SCENARIO").code, "TRACE_MISSING");
      assert.equal(calls(fx), 0);
      assert.deepEqual(fx.mv.trace, {});
    }
    assert.ok(Array.isArray(r.scenario.residual.recovery) || kind === "TRACE_ON sin ACK", `${kind}: acción de recuperación registrada`);
  });
}

test("matriz limpieza: duplicado o desaparición durante closeTarget → RESIDUAL no READY", async () => {
  for (const mutate of [m => { m.receipts["movement:late"] = { transactionId: "movement:late", command: "movement.commit", status: "completed" }; }, m => { delete m.receipts["movement:fake2"]; }, m => { m.token.x = 900; }]) {
    const fx = await setup();
    const prev = fx.env.cdp.onCloseTarget;
    fx.env.cdp.onCloseTarget = async (...a) => { await prev(...a); mutate(fx.mv); };
    const r = await go(fx);
    assertNoUnexpectedException(r, "limpieza→residual");
    assert.equal(r.checks.find(c => c.id === "SCENARIO").status, "PASS", "los pasos pasaron: el bloqueo viene sólo del residual");
    assert.notEqual(r.verdict, "READY");
    assert.ok(r.blockers.some(b => b.check === "RESIDUAL"));
  }
});

test("combinada: deriva en M2 + cierre fallido → BINDING_DRIFT y CLEANUP; deriva + receipt → primera anomalía", async () => {
  let fx = await setup();
  at(fx, "M2", f => once(f.mv, "P1", s => ({ ...s, combat: { ...s.combat, turn: 9 } })));
  fx.env.cdp.closeTarget = async () => ({ success: false });
  let r = await go(fx);
  assert.equal(r.checks.find(c => c.id === "SCENARIO").code, "BINDING_DRIFT");
  assert.ok(r.blockers.some(b => b.check === "CLEANUP"));
  assert.equal(calls(fx), 2);
  fx = await setup();
  at(fx, "M1", f => { f.mv.receipts["movement:alien"] = { transactionId: "movement:alien", command: "x", status: "completed" }; f.mv.combat.turn = 3; });
  r = await go(fx);
  assert.notEqual(r.verdict, "READY");
  assert.equal(calls(fx), 1);
});

test("residual: aborto antes de F (sin baseline) vs después de F (baseline con histórico)", async () => {
  let fx = await setup();
  fx.mv.turnState.movementSpent = 1;
  let r = await go(fx);
  assert.equal(r.scenario.residual.baselineAvailable, false);
  assert.equal(r.scenario.residual.receipts.status, "BASELINE_UNAVAILABLE");
  assert.equal(r.scenario.residual.scenarioReceipts, null);
  fx = await setup();
  at(fx, "M1", f => { f.mv.combat.turn = 2; });
  r = await go(fx);
  assert.equal(r.scenario.residual.baselineAvailable, true);
  assert.deepEqual(r.scenario.residual.receipts.historical, ["old-1"]);
  assert.equal(r.scenario.residual.receipts.scenario.length, 0, "M1 no admitido: su receipt queda como desconocido");
  assert.equal(r.scenario.residual.receipts.unknown.length, 1);
  fx = await setup();
  delete fx.mv.receipts["old-1"];
  r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.equal(r.scenario.residual.receipts.status, "ATTRIBUTED_EMPTY_BASELINE");
  assert.equal(r.scenario.residual.receipts.scenario.length, 2);
});

test("camino feliz intacto tras R3: READY sin anomalías, limpieza confirmada, residual atribuido", async () => {
  const fx = await setup();
  const r = await go(fx);
  assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
  assert.deepEqual(r.scenario.anomalies, []);
  assert.equal(r.scenario.residual.blankTabClosed, true);
  assert.equal(r.scenario.residual.blankTabPresent, false);
  assert.equal(r.scenario.residual.receipts.status, "ATTRIBUTED");
  assert.deepEqual(r.scenario.residual.receipts.unknown, []);
  assert.equal(r.scenario.residual.receipts.scenario.length, 2);
});
