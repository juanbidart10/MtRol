// FG-H12 — Recibos de MP ilegibles, contradictorios o múltiples (QA P1-01 y P1-02).
import test from "node:test";
import assert from "node:assert/strict";
import { encodeReceiptKey } from "../scripts/runtime/receipt-store.js";
import { actions, combat, foundation, mpOf, openOpposition, receiptOf, reload, runtime, state, turn } from "./helpers/opposition-response-fixture.mjs";

const COST = "r1:activation:mp";
const code = reasonCode => error => {
  assert.equal(error.reasonCode, reasonCode, error.message);
  return true;
};
const put = (transactionId, value) => { runtime().receipts[encodeReceiptKey(transactionId)] = value; };
const buttons = card => [...card.matchAll(/<button[^>]*data-action="mtrol-response-decision"[^>]*>/g)].map(([tag]) =>
  Object.fromEntries([...tag.matchAll(/data-([a-z-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])));

test("QA P1-01: recibo de MP ilegible tras un débito real no vuelve a cobrar", async t => {
  const f = await openOpposition(t);
  state.rolls = [15, 17];
  await f.interrupt("response-cost");
  assert.equal(mpOf(f.defender), 5);
  Object.assign(receiptOf(COST), { status: "recovery-required", checkpoints: "unreadable", result: null });
  await f.recover();
  assert.equal(f.persisted().responseReview.classification, "DEBIT_AMBIGUOUS");
  assert.equal(f.persisted().responseReview.mp, "ambiguous");
  assert.equal(f.persisted().responseReview.needsMpDecision, true);
  await assert.rejects(f.decide({ decision: "resume" }), code("RESPONSE_MP_DECISION_REQUIRED"));
  await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
  await f.decide({ decision: "resume", mpDecision: "debited" });
  await f.respond("r2");
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 1);
  assert.equal(f.persisted().status, "resolved");
});

// Cada caso parte del recibo completo de un débito real y lo daña.
const pick = (receipt, name) => ({ [name]: receipt.checkpoints[name] });
const DAMAGED = {
  "checkpoints ausentes": r => { r.status = "recovery-required"; r.result = null; delete r.checkpoints; },
  "checkpoints ausentes y sin fase": r => { r.status = "recovery-required"; r.result = null; delete r.checkpoints; delete r.prepared; },
  "checkpoints nulos": r => { r.status = "recovery-required"; r.result = null; r.checkpoints = null; },
  "checkpoints en lista": r => { r.status = "applying"; r.result = null; r.checkpoints = []; },
  "checkpoint de intención inválido": r => { r.status = "recovery-required"; r.result = null; r.checkpoints = { "resource-write-intent": null }; },
  "checkpoint aplicado inválido": r => { r.status = "recovery-required"; r.result = null; r.checkpoints["resource-applied"] = true; },
  "aplicado parcial, sin importe": r => { r.status = "recovery-required"; r.result = null; r.checkpoints["resource-applied"] = { at: 1 }; },
  "aplicado sin intención": r => { r.status = "recovery-required"; r.result = null; r.checkpoints = pick(r, "resource-applied"); },
  "aplicado sin resultado ni checkpoint": r => { r.status = "applied"; r.result = null; r.checkpoints = pick(r, "resource-write-intent"); },
  "sin intención, contra el checkpoint de la respuesta": r => { r.status = "recovery-required"; r.result = null; r.checkpoints = {}; },
  "completo con resultado nulo": r => { r.result = null; },
  "completo con checkpoints ilegibles": r => { r.checkpoints = "unreadable"; },
  "completo con importes distintos": r => { r.result.costoTotal = 1; },
  "fallido sin efectos con débito aplicado": r => { r.status = "failed"; r.failureSafety = "no-effects"; },
  "fallido sin efectos con resultado exitoso": r => { r.status = "failed"; r.failureSafety = "no-effects"; r.checkpoints = {}; },
  "estado desconocido": r => { r.status = "???"; },
  "estado ausente": r => { delete r.status; r.checkpoints = {}; r.result = null; },
  "versión desconocida": r => { r.receiptSchemaVersion = 99; },
  "otra identidad": r => { r.transactionId = "otra:mp"; },
  "otro comando": r => { r.command = "resource.mp-refund"; },
  "otro personaje": r => { r.actorUuid = "Actor.otro"; }
};
for (const [name, damage] of Object.entries(DAMAGED)) {
  test(`recibo de MP dañado (${name}): revisión con decisión durable, sin doble débito`, async t => {
    for (const [mpDecision, after] of [["debited", 5], ["not-debited", 0]]) {
      const f = await openOpposition(t);
      state.rolls = [15];
      await f.interrupt("response-cost");
      damage(receiptOf(COST));
      const damaged = structuredClone(receiptOf(COST));
      await f.recover();
      const review = f.persisted().responseReview;
      assert.equal(review.mp, "ambiguous");
      assert.equal(review.needsMpDecision, true);
      const before = structuredClone(receiptOf(COST));
      await assert.rejects(f.decide({ decision: "resume" }), code("RESPONSE_MP_DECISION_REQUIRED"));
      assert.deepEqual(receiptOf(COST), before);
      assert.equal(mpOf(f.defender), 5);
      await f.decide({ decision: "resume", mpDecision });
      assert.equal(mpOf(f.defender), 5);
      const [cost] = f.persisted().responseDecisions.g1.costs;
      assert.equal(cost.transactionId, COST);
      assert.equal(cost.mp, mpDecision);
      assert.deepEqual(cost.previous, before);
      assert.deepEqual(cost.previous.checkpoints, damaged.checkpoints);
      reload();
      await f.recover();
      assert.equal(f.persisted().status, "waiting-defense");
      await f.respond("r2");
      assert.equal(mpOf(f.defender), after);
      assert.equal(state.rolled, 1);
      assert.equal(f.persisted().status, "resolved");
    }
  });
}

for (const [name, value] of [["nulo", null], ["texto", "unreadable"], ["lista", []], ["inexistente", undefined]]) {
  test(`el recibo de MP entero es ${name}, con response-cost persistido: no equivale a "no cobrado"`, async t => {
    const f = await openOpposition(t);
    state.rolls = [15];
    await f.interrupt("response-cost");
    if (value === undefined) delete runtime().receipts[encodeReceiptKey(COST)];
    else put(COST, value);
    await f.recover();
    assert.equal(f.persisted().responseReview.classification, "DEBIT_AMBIGUOUS");
    await f.decide({ decision: "resume", mpDecision: "debited" });
    await f.respond("r2");
    assert.equal(mpOf(f.defender), 5);
    assert.equal(f.persisted().status, "resolved");
  });
}

// QA P1-03: sin el recibo ni `response-cost`, la intención sola no dice si se cobró.
async function lostCostEvidence(t) {
  const f = await openOpposition(t);
  state.rolls = [15];
  await f.interrupt("response-cost");
  assert.equal(mpOf(f.defender), 5);
  delete f.activation("r1").checkpoints["response-cost"];
  delete runtime().receipts[encodeReceiptKey(COST)];
  reload();
  await f.recover();
  return f;
}

test("QA P1-03: pérdida conjunta de la evidencia tras un débito real, revisión sin segundo cobro", async t => {
  const f = await lostCostEvidence(t);
  const review = f.persisted().responseReview;
  assert.equal(review.classification, "DEBIT_AMBIGUOUS");
  assert.equal(review.mp, "ambiguous");
  assert.equal(review.needsMpDecision, true);
  assert.deepEqual(review.ambiguousCosts, [{ transactionId: COST, issue: "missing", costoTotal: 5 }]);
  assert.match(f.card(), /recibo ausente/);
  for (const decision of ["resume", "cancel"]) {
    await assert.rejects(f.decide({ decision }), code("RESPONSE_MP_DECISION_REQUIRED"));
  }
  await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
  assert.equal(mpOf(f.defender), 5);

  await f.decide({ decision: "resume", generation: 1, mpDecision: "debited" });
  const saved = structuredClone(runtime());
  assert.equal((await f.decide({ decision: "resume", generation: 1, mpDecision: "debited" })).replayed, true);
  assert.deepEqual(runtime(), saved, "repetir la decisión no escribe");
  await assert.rejects(f.decide({ decision: "resume", generation: 1, mpDecision: "not-debited" }), code("RESPONSE_DECISION_CONFLICT"));
  reload();
  await f.recover();
  assert.equal(f.persisted().status, "waiting-defense");
  await f.respond("r2");
  reload();
  await f.recover();
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 1);
  assert.equal(f.persisted().status, "resolved");
});

test("QA P1-03: cancelar con la evidencia perdida también exige decidir el MP y no lo toca", async t => {
  const f = await lostCostEvidence(t);
  await f.decide({ decision: "cancel", mpDecision: "debited" });
  assert.equal(f.persisted().status, "cancelled");
  assert.equal(receiptOf(COST).status, "completed");
  assert.equal(receiptOf(COST).result.costoTotal, 5);
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 0);
});

test("intención escrita sin llegar a cobrar: el GM declara que no se cobró y se cobra una vez", async t => {
  const f = await openOpposition(t);
  state.rolls = [15];
  await f.interruptAndRecover("response-write-intent");
  assert.equal(f.persisted().responseReview.mp, "ambiguous");
  await f.decide({ decision: "resume", mpDecision: "not-debited" });
  await f.respond("r2");
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 1);
  assert.equal(f.persisted().status, "resolved");
});

test("ausencia válida: antes de la intención, o con recibo sin escritura, consta como no cobrado", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("opened");
  assert.equal(f.persisted().responseReview.mp, "not-debited");
  const base = { receiptSchemaVersion: 1, kind: "full", transactionId: COST, command: "resource.mp-cost", createdAt: 1, updatedAt: 1, error: null };
  const actorUuid = f.defender.uuid;
  for (const receipt of [
    { ...base, status: "processing", result: null },
    { ...base, status: "prepared", actorUuid, result: null },
    { ...base, status: "applying", actorUuid, prepared: null, checkpoints: {}, result: null },
    { ...base, status: "recovery-required", actorUuid, prepared: null, checkpoints: {}, result: null },
    { ...base, status: "failed", failureSafety: "no-effects", actorUuid, prepared: null, checkpoints: {}, result: { ok: false } }
  ]) {
    const { classifyResponseAttempt } = await import("../scripts/actions/response-attempt.js");
    const draft = structuredClone(runtime());
    draft.receipts[encodeReceiptKey(COST)] = receipt;
    const review = classifyResponseAttempt(draft.pendingActions[f.id], draft);
    assert.equal(review.mp, "not-debited", receipt.status);
    assert.equal(review.classification, "NO_EFFECTS");
  }
});

test("recibo de la respuesta ilegible: la tirada y el MP van a revisión", async t => {
  for (const damage of [r => { r.checkpoints = "unreadable"; }, r => { delete r.checkpoints; }, r => { r.checkpoints["response-roll-intent"] = null; }]) {
    const f = await openOpposition(t);
    await f.interrupt("response-roll-intent");
    damage(f.activation("r1"));
    await f.recover();
    assert.equal(f.persisted().responseReview.classification, "ROLL_AMBIGUOUS");
    await assert.rejects(f.decide({ decision: "resume" }), code("RESPONSE_DECISION_NOT_ALLOWED"));
  }
});

test("si el recibo de la respuesta desaparece, reenviar la misma identidad no vuelve a tirar", async t => {
  const f = await openOpposition(t);
  state.rolls = [15, 17];
  await f.interrupt("response-roll");
  delete runtime().receipts[encodeReceiptKey("r1:activation")];
  await assert.rejects(f.respond("r1"), code("RESPONSE_ATTEMPT_OPEN"));
  assert.equal(state.rolled, 1);
  assert.equal(mpOf(f.defender), 5);
});

/** Oposición legacy (sin intento) con varias respuestas cortadas al escribir el MP. */
async function legacyAmbiguous(t, count = 2) {
  const f = await openOpposition(t);
  await f.interrupt("mp-write-intent");
  delete f.persisted().responseAttempt;
  for (let index = 2; index <= count; index += 1) {
    const activation = structuredClone(f.activation("r1"));
    activation.transactionId = `r${index}:activation`;
    activation.checkpoints["response-write-intent"].costTransactionId = `r${index}:activation:mp`;
    put(activation.transactionId, activation);
    put(`r${index}:activation:mp`, { ...structuredClone(receiptOf(COST)), transactionId: `r${index}:activation:mp` });
  }
  await f.recover();
  return f;
}
const adjudicate = (f, index, mpDecision, extra = {}) => f.decide({ decision: "adjudicate", generation: 1,
  costTransactionId: `r${index}:activation:mp`, mpDecision, previousAuthorityStopped: true, ...extra });

for (const count of [2, 3]) {
  test(`QA P1-02: ${count} débitos ambiguos se confirman uno por uno y la oposición se cierra`, async t => {
    const f = await legacyAmbiguous(t, count);
    f.defender.system.vitales.mp.value = 5;
    assert.deepEqual(f.persisted().responseReview.allowed, ["adjudicate"]);
    for (const mpDecision of [undefined, "debited", "not-debited"]) {
      await assert.rejects(f.decide({ decision: "cancel", mpDecision, previousAuthorityStopped: true }),
        code("RESPONSE_MP_MULTIPLE_AMBIGUOUS"));
    }
    const originals = Array.from({ length: count }, (_, i) => structuredClone(receiptOf(`r${i + 1}:activation:mp`)));
    for (let index = 1; index <= count; index += 1) {
      await adjudicate(f, index, index === 1 ? "debited" : "not-debited");
      if (index < count) {
        assert.equal(receiptOf(`r${index + 1}:activation:mp`).status, "recovery-required", "no se libera sin decisión");
      }
      assert.equal(f.persisted().status, "recovery-required");
      reload();
      await f.recover();
    }
    assert.deepEqual(f.persisted().responseReview.allowed, ["cancel"]);
    assert.equal(f.persisted().responseReview.needsMpDecision, false);
    await f.decide({ decision: "cancel", generation: 1, previousAuthorityStopped: true });
    assert.equal(f.persisted().status, "cancelled");
    assert.deepEqual(f.persisted().responseAdjudications.map(entry => entry.previous), originals);
    assert.deepEqual(f.persisted().responseAdjudications.map(entry => entry.mp),
      originals.map((_, i) => i === 0 ? "debited" : "not-debited"));
    assert.equal(receiptOf("r1:activation:mp").status, "completed");
    assert.equal(receiptOf("r2:activation:mp").failureSafety, "no-effects");
    assert.equal(mpOf(f.defender), 5, "ni débito ni reembolso");
    assert.equal(state.rolled, 0);
    reload();
    await f.recover();
    assert.equal(f.persisted().status, "cancelled");
    assert.equal(combat.nextTurnCalls, 1);
    // El personaje vuelve a poder gastar MP: no queda ningún recibo bloqueante.
    foundation.transactionCoordinator.assertNoBlockingTransaction({ combat }, {
      transactionId: "nuevo", command: "resource.mp-cost", metadata: { actorUuid: f.defender.uuid } });
    combat.combatant = { ...f.combatant, actor: f.defender, flags: { mtrol: {} } };
    assert.doesNotMatch(turn.getActionGuard(f.defender, f.counter).reason ?? "", /pendiente o requiere revisión/);
  });
}

test("la confirmación por débito es durable, idempotente y no admite una contraria", async t => {
  const f = await legacyAmbiguous(t);
  await assert.rejects(adjudicate(f, 1, null), code("RESPONSE_MP_DECISION_REQUIRED"));
  await assert.rejects(adjudicate(f, 9, "debited"), code("RESPONSE_DECISION_INVALID"));
  await assert.rejects(adjudicate(f, 1, "debited", { previousAuthorityStopped: false }), code("RESPONSE_PREVIOUS_AUTHORITY_ACTIVE"));
  const results = await Promise.allSettled([adjudicate(f, 1, "debited"), adjudicate(f, 1, "not-debited")]);
  assert.deepEqual(results.map(result => result.status), ["fulfilled", "rejected"]);
  assert.equal(results[1].reason.reasonCode, "RESPONSE_DECISION_CONFLICT");
  const saved = structuredClone(runtime());
  assert.equal((await adjudicate(f, 1, "debited")).replayed, true);
  assert.deepEqual(runtime(), saved);
  await f.decide({ decision: "cancel", generation: 1, mpDecision: "not-debited", previousAuthorityStopped: true });
  assert.equal(receiptOf("r1:activation:mp").status, "completed");
  assert.equal(receiptOf("r2:activation:mp").status, "failed");
  assert.equal((await adjudicate(f, 1, "debited")).replayed, true);
  await assert.rejects(adjudicate(f, 1, "not-debited"), code("RESPONSE_DECISION_CONFLICT"));
});

test("una escritura tardía sobre un débito ya confirmado lo devuelve a revisión", async t => {
  const f = await legacyAmbiguous(t);
  await adjudicate(f, 1, "not-debited");
  await foundation.receiptStore.update(combat, COST, receipt => {
    receipt.checkpoints["resource-applied"] = { at: 2, costoTotal: 5 };
  });
  await f.recover();
  assert.deepEqual(f.persisted().responseReview.allowed, ["adjudicate"]);
  await adjudicate(f, 1, "debited");
  assert.equal(receiptOf(COST).status, "completed");
  assert.equal(f.persisted().responseAdjudications.length, 2);
});

test("que una respuesta conste detenida no prueba que las otras lo estén", async t => {
  const f = await legacyAmbiguous(t);
  f.activation("r1").error = "corte";
  await f.recover();
  assert.equal(f.persisted().responseReview.needsStopConfirmation, true);
  await assert.rejects(adjudicate(f, 1, "debited", { previousAuthorityStopped: false }), code("RESPONSE_PREVIOUS_AUTHORITY_ACTIVE"));
});

test("la tarjeta permite cerrar varios débitos ambiguos sólo con sus botones", async t => {
  const f = await legacyAmbiguous(t);
  for (let step = 0; step < 5 && f.persisted().status === "recovery-required"; step += 1) {
    const [button] = buttons(f.card());
    assert.ok(button, "la tarjeta no ofrece salida");
    await actions.decideResponseAttempt(button["pending-action-id"], {
      decision: button.decision, mpDecision: button["mp-decision"] || null, generation: Number(button.generation),
      costTransactionId: button["cost-transaction-id"] || null, previousAuthorityStopped: button["previous-stopped"] === "true"
    });
  }
  assert.equal(f.persisted().status, "cancelled");
  assert.equal(mpOf(f.defender), 10);
  assert.equal(state.rolled, 0);
});
