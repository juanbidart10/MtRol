// FG-H12 — Recuperación segura de respuestas de oposición interrumpidas.
import test from "node:test";
import assert from "node:assert/strict";
import { encodeReceiptKey } from "../scripts/runtime/receipt-store.js";
import { actions, combat, forgetLocalOperations, foundation, mpOf, openOpposition, receiptOf, relieve, reload, runtime, state, turn, users } from "./helpers/opposition-response-fixture.mjs";

const code = reasonCode => error => {
  assert.equal(error.reasonCode, reasonCode, error.message);
  return true;
};

for (const cut of ["response-cost", "response-roll"]) {
  test(`FG-H12 repro: corte en ${cut}; una respuesta nueva no vuelve a cobrar ni a tirar`, async t => {
    const f = await openOpposition(t);
    state.rolls = [15, 17];
    await f.interruptAndRecover(cut);
    assert.equal(mpOf(f.defender), 5);
    const rolled = state.rolled;
    await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
    assert.equal(mpOf(f.defender), 5);
    assert.equal(state.rolled, rolled);
    assert.equal(f.persisted().status, "recovery-required");
    assert.equal(f.activation("r2"), null);
  });
}

test("sin pasar por recovery, una identidad nueva también queda bloqueada", async t => {
  const f = await openOpposition(t);
  await f.interrupt("response-cost");
  await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
  assert.equal(mpOf(f.defender), 5);
  assert.equal(f.persisted().status, "recovery-required");
});

test("la intención se persiste antes del débito y de la tirada", async t => {
  const f = await openOpposition(t);
  await f.interrupt("opened");
  const attempt = f.persisted().responseAttempt;
  assert.equal(attempt.attemptId, "r1:activation");
  assert.equal(attempt.itemId, f.counter.id);
  assert.equal(attempt.selectedCapability, "COUNTERATTACK");
  assert.equal(attempt.executorUserId, users.gm.id);
  assert.equal(mpOf(f.defender), 10);
  assert.equal(state.rolled, 0);
});

const CLASSIFICATION = [
  ["opened", "NO_EFFECTS", 10, 0],
  ["response-write-intent", "DEBIT_AMBIGUOUS", 10, 0],
  ["mp-write-intent", "DEBIT_AMBIGUOUS", 10, 0],
  ["response-cost", "DEBITED_NOT_ROLLED", 5, 0],
  ["response-roll-intent", "ROLL_AMBIGUOUS", 5, 0],
  ["response-roll", "ROLL_DURABLE", 5, 1]
];
for (const [cut, classification, mp, rolled] of CLASSIFICATION) {
  test(`recovery tras ${cut}: ${classification}, sin efectos e idempotente`, async t => {
    const f = await openOpposition(t);
    state.rolls = [15];
    await f.interruptAndRecover(cut);
    const first = structuredClone(f.persisted());
    assert.equal(first.status, "recovery-required");
    assert.equal(first.responseReview.classification, classification);
    await f.recover();
    reload();
    await f.recover();
    assert.deepEqual(f.persisted(), first);
    assert.equal(mpOf(f.defender), mp);
    assert.equal(state.rolled, rolled);
  });
}

test("retomar un débito ya hecho tira una vez y no vuelve a cobrar, aun con MP justo", async t => {
  const f = await openOpposition(t, { mp: 5 });
  state.rolls = [15];
  await f.interruptAndRecover("response-cost");
  assert.equal(mpOf(f.defender), 0);
  const { pendingAction } = await f.decide({ decision: "resume", reason: "corte de luz" });
  assert.equal(pendingAction.status, "waiting-defense");
  assert.equal(state.rolled, 0);
  await f.respond("r2");
  assert.equal(mpOf(f.defender), 0);
  assert.equal(state.rolled, 1);
  const done = f.persisted();
  assert.equal(done.status, "resolved");
  assert.equal(done.responseCostTransactionId, "r1:activation:mp");
  assert.equal(done.responseDamage?.costoTotal ?? done.damage.costoTotal, 5);
  assert.equal(done.responseDecisions.g1.decidedByUserId, users.gm.id);
  assert.equal(done.responseDecisions.g1.reason, "corte de luz");
  await f.recover();
  assert.equal(f.persisted().status, "resolved");
});

test("sin efectos: nada se libera solo; el GM autoriza y la respuesta cobra una vez", async t => {
  const f = await openOpposition(t);
  state.rolls = [15];
  await f.interruptAndRecover("opened");
  await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
  await f.decide({ decision: "resume" });
  await f.respond("r3");
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 1);
  assert.equal(f.persisted().status, "resolved");
});

test("una tirada persistida se conserva: retomar resuelve sin Roll nuevo ni segundo cierre de uso", async t => {
  const f = await openOpposition(t);
  state.rolls = [15];
  await f.interruptAndRecover("response-roll");
  f.counter.system.enfriamiento = 1;
  f.counter.flags = { mtrol: { cooldown: { combatId: combat.id, usedAtRound: 1, availableAtRound: 9 } } };
  const cooldown = structuredClone(f.counter.flags);
  const { pendingAction } = await f.decide({ decision: "resume" });
  assert.equal(pendingAction.status, "resolved");
  assert.equal(pendingAction.defenderRoll.total, 15);
  assert.equal(state.rolled, 1);
  assert.equal(mpOf(f.defender), 5);
  assert.deepEqual(f.counter.flags, cooldown);
});

test("una tirada entregada por el cliente queda en el intento y no se pide otra", async t => {
  const f = await openOpposition(t);
  // FORGE-01 E1 (§7.3): con una tirada ya hecha, el Contraataque debe estar declarado.
  await actions.declareOppositionResponseAuthoritative({ pendingActionId: f.id, defenderActorUuid: f.defender.uuid,
    responseItemId: f.counter.id, requestingUserId: users.defender.id });
  await f.interruptAndRecover("opened", "r1", { defenderRoll: { total: 13 } });
  assert.equal(f.persisted().responseReview.classification, "ROLL_DURABLE");
  const { pendingAction } = await f.decide({ decision: "resume" });
  assert.equal(pendingAction.defenderRoll.total, 13);
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 0);
});

test("tirada ambigua: no admite continuar, sólo una tirada nueva autorizada o cancelar", async t => {
  const f = await openOpposition(t);
  state.rolls = [15];
  await f.interruptAndRecover("response-roll-intent");
  await assert.rejects(f.decide({ decision: "resume" }), code("RESPONSE_DECISION_NOT_ALLOWED"));
  await f.decide({ decision: "reroll" });
  await f.respond("r2");
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 1);
});

test("débito ambiguo: exige declarar el MP y respeta cada respuesta", async t => {
  for (const [mpDecision, before, after] of [["debited", 5, 5], ["not-debited", 10, 5]]) {
    const f = await openOpposition(t);
    state.rolls = [15];
    await f.interruptAndRecover("mp-write-intent");
    f.defender.system.vitales.mp.value = before;
    await assert.rejects(f.decide({ decision: "resume" }), code("RESPONSE_MP_DECISION_REQUIRED"));
    await f.decide({ decision: "resume", mpDecision });
    assert.equal(mpOf(f.defender), before);
    await f.respond("r2");
    assert.equal(mpOf(f.defender), after);
    assert.equal(f.persisted().status, "resolved");
  }
});

test("cancelar es durable, no reembolsa, libera al defensor y sobrevive a recovery", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("response-cost");
  assert.equal((await f.decide({ decision: "cancel" })).pendingAction.status, "cancelled");
  assert.equal(mpOf(f.defender), 5);
  assert.equal(combat.nextTurnCalls, 1);
  reload();
  await f.recover();
  assert.equal(f.persisted().status, "cancelled");
  await assert.rejects(f.respond("r2"));
  assert.equal(mpOf(f.defender), 5);
  combat.combatant = { ...f.combatant, actor: f.defender, flags: { mtrol: {} } };
  assert.doesNotMatch(turn.getActionGuard(f.defender, f.counter).reason ?? "", /pendiente o requiere revisión/);
});

test("la misma decisión se repite sin efecto; otra distinta choca con la primera", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("response-cost");
  const results = await Promise.allSettled([
    f.decide({ decision: "resume", generation: 1 }), f.decide({ decision: "cancel", generation: 1 })
  ]);
  assert.deepEqual(results.map(result => result.status), ["fulfilled", "rejected"]);
  assert.equal(results[1].reason.reasonCode, "RESPONSE_DECISION_CONFLICT");
  const saved = structuredClone(f.persisted());
  assert.equal((await f.decide({ decision: "resume", generation: 1 })).replayed, true);
  assert.deepEqual(f.persisted(), saved);
});

test("sólo el Primary GM decide", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("response-cost");
  for (const user of [users.attacker, users.defender, users.secondary]) {
    game.user = user;
    await assert.rejects(f.decide({ decision: "cancel" }));
    game.user = users.gm;
    await assert.rejects(actions.decideResponseAttemptAuthoritative(f.id, { decision: "cancel", requestingUserId: user.id }));
  }
  assert.equal(f.persisted().status, "recovery-required");
});

test("el atacante no puede cancelar una respuesta interrumpida ni una ya autorizada", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("response-cost");
  const cancel = () => actions.clearPendingActionAuthoritative(f.id, { requestingUserId: users.attacker.id });
  await assert.rejects(cancel(), code("RESPONSE_ATTEMPT_OPEN"));
  await f.decide({ decision: "resume" });
  await assert.rejects(cancel(), code("RESPONSE_ATTEMPT_OPEN"));
  assert.equal(f.persisted().status, "waiting-defense");
});

test("reenvío con otra capacidad: bloqueado antes y después de la decisión", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("response-cost");
  await assert.rejects(f.respond("r2", { item: f.dodge }), code("RESPONSE_ATTEMPT_OPEN"));
  await f.decide({ decision: "resume" });
  await assert.rejects(f.respond("r3", { item: f.dodge }), code("RESPONSE_ATTEMPT_MISMATCH"));
  await assert.rejects(f.respond("r3", { selectedCapability: "DODGE" }), code("RESPONSE_ATTEMPT_MISMATCH"));
  await assert.rejects(actions.declareOppositionResponseAuthoritative({ pendingActionId: f.id, responseItemId: f.dodge.id,
    requestingUserId: users.defender.id }), code("RESPONSE_ATTEMPT_MISMATCH"));
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 0);
  assert.equal(f.persisted().responseAttempt.state, "authorized");
});

test("la identidad cerrada por el GM no se reejecuta", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("response-cost");
  await f.decide({ decision: "resume" });
  await assert.rejects(f.respond("r1"), code("RESPONSE_ATTEMPT_CLOSED"));
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 0);
});

test("oposición legacy: un recibo de respuesta abierto protege aunque no exista intento", async t => {
  for (const [cut, classification] of [["response-cost", "DEBITED_NOT_ROLLED"], ["response-roll-intent", "ROLL_AMBIGUOUS"]]) {
    const f = await openOpposition(t);
    state.rolls = [15];
    await f.interrupt(cut);
    delete f.persisted().responseAttempt;
    await f.recover();
    assert.equal(f.persisted().responseReview.classification, classification);
    await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
    const decision = cut === "response-cost" ? "resume" : "reroll";
    // Sin intento no consta quién ejecutaba: hace falta la confirmación del GM.
    await assert.rejects(f.decide({ decision }), code("RESPONSE_PREVIOUS_AUTHORITY_ACTIVE"));
    await f.decide({ decision, previousAuthorityStopped: true });
    await f.respond("r2");
    assert.equal(mpOf(f.defender), 5);
    assert.equal(f.persisted().status, "resolved");
  }
});

test("sin un único intento reconstruible sólo se puede cancelar: recibos múltiples o débito en otro combate", async t => {
  const f = await openOpposition(t);
  await f.interrupt("response-cost");
  delete f.persisted().responseAttempt;
  const second = structuredClone(f.activation("r1"));
  second.transactionId = "r2:activation";
  second.checkpoints["response-cost"].costTransactionId = "r2:activation:mp";
  runtime().receipts[encodeReceiptKey("r2:activation")] = second;
  await f.recover();
  assert.deepEqual(f.persisted().responseReview.allowed, ["cancel"]);
  // r2 dejó `response-cost` y su recibo no está: ese débito lo confirma el GM.
  await f.decide({ decision: "cancel", mpDecision: "debited", previousAuthorityStopped: true });
  assert.equal(f.activation("r1").status, "completed");
  assert.equal(f.activation("r2").status, "completed");

  const g = await openOpposition(t);
  await g.interrupt("response-cost");
  const key = encodeReceiptKey("r1:activation:mp");
  const other = { id: "other-combat", flags: { mtrol: { runtime: { receipts: { [key]: runtime().receipts[key] } } } } };
  delete runtime().receipts[key];
  game.combats.set(other.id, other);
  t.after(() => game.combats.delete(other.id));
  await g.recover();
  assert.deepEqual(g.persisted().responseReview.allowed, ["cancel"]);
  await assert.rejects(g.decide({ decision: "resume" }), code("RESPONSE_DECISION_NOT_ALLOWED"));
});

test("relevo: ausencia de response-roll-intent no libera; exige confirmar que el Primary anterior paró", async t => {
  const f = await openOpposition(t);
  await f.interrupt("response-cost");
  relieve();
  await f.recover();
  assert.equal(f.persisted().responseReview.needsStopConfirmation, true);
  await assert.rejects(f.decide({ decision: "resume" }), code("RESPONSE_PREVIOUS_AUTHORITY_ACTIVE"));
  users.gm.active = false; // Desconectado tampoco prueba que haya parado.
  await assert.rejects(f.decide({ decision: "resume" }), code("RESPONSE_PREVIOUS_AUTHORITY_ACTIVE"));
  users.gm.active = true;
  const { decision } = await f.decide({ decision: "resume", previousAuthorityStopped: true });
  assert.equal(decision.previousAuthorityStopped, "gm-confirmed");
});

/** Deja al Primary original detenido en `await`, releva y devuelve cómo soltarlo. */
async function pauseOldPrimary(f, where) {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let reached;
  const paused = new Promise(resolve => { reached = resolve; });
  if (where === "roll") state.beforeRoll = async () => { state.beforeRoll = null; reached(); await gate; };
  else {
    const execute = foundation.transactionCoordinator.execute;
    foundation.transactionCoordinator.execute = async function(scope, options) {
      if (options.command !== "resource.mp-cost") return execute.call(this, scope, options);
      foundation.transactionCoordinator.execute = execute;
      reached();
      await gate;
      return execute.call(this, scope, options);
    };
  }
  const old = f.respond("r1").then(() => null, error => error);
  await paused;
  users.relief.active = true;
  game.user = users.relief;
  forgetLocalOperations();
  return async () => { release(); return old; };
}

test("Primary anterior activo antes del débito: no cobra después del relevo ni de la decisión", async t => {
  const f = await openOpposition(t);
  state.rolls = [15];
  const release = await pauseOldPrimary(f, "debit");
  await f.recover();
  assert.equal(f.persisted().responseReview.classification, "DEBIT_AMBIGUOUS");
  await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
  await f.decide({ decision: "resume", mpDecision: "not-debited", previousAuthorityStopped: true });
  assert.ok(await release());
  assert.equal(mpOf(f.defender), 10);
  assert.equal(state.rolled, 0);
  assert.equal(f.persisted().responseAttempt.state, "authorized");
  await f.respond("r3");
  assert.equal(mpOf(f.defender), 5);
  assert.equal(state.rolled, 1);
  assert.equal(f.persisted().status, "resolved");
});

test("Primary anterior termina la tirada tras la decisión: se conserva esa tirada y vuelve a revisión", async t => {
  const f = await openOpposition(t);
  state.rolls = [19, 3];
  const release = await pauseOldPrimary(f, "roll");
  await f.recover();
  assert.equal(f.persisted().responseReview.classification, "ROLL_AMBIGUOUS");
  await f.decide({ decision: "reroll", previousAuthorityStopped: true });
  assert.ok(await release());
  await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
  assert.equal(f.persisted().responseReview.classification, "ROLL_DURABLE");
  const { pendingAction } = await f.decide({ decision: "resume" });
  assert.equal(pendingAction.defenderRoll.total, 19);
  assert.equal(pendingAction.status, "resolved");
  assert.equal(state.rolled, 1);
  assert.equal(mpOf(f.defender), 5);
  await f.recover();
  assert.equal(f.persisted().status, "resolved");
});

test("Primary anterior termina la tirada antes de la decisión: queda como evidencia", async t => {
  const f = await openOpposition(t);
  state.rolls = [19];
  const release = await pauseOldPrimary(f, "roll");
  await f.recover();
  assert.ok(await release());
  await f.recover();
  assert.equal(f.persisted().responseReview.classification, "ROLL_DURABLE");
  assert.equal(f.persisted().responseReview.needsStopConfirmation, false);
  assert.equal((await f.decide({ decision: "resume" })).pendingAction.defenderRoll.total, 19);
});

test("un escritor tardío que repone el estado viejo no revive el intento cerrado", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("response-cost");
  const stale = structuredClone(runtime());
  await f.decide({ decision: "resume" });
  await combat.update({ "flags.mtrol.runtime": { ...stale, revision: runtime().revision + 1 } });
  reload();
  await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
  await f.recover();
  assert.equal(f.persisted().responseReview.generation, 2);
  assert.equal(mpOf(f.defender), 5);
});

test("recovery no toca una respuesta que este mismo Primary sigue ejecutando", async t => {
  const f = await openOpposition(t);
  state.rolls = [15];
  state.beforeRoll = async () => {
    state.beforeRoll = null;
    await f.recover();
    await assert.rejects(f.decide({ decision: "cancel" }), code("RESPONSE_ATTEMPT_RUNNING"));
    await assert.rejects(f.respond("r2"), code("RESPONSE_ATTEMPT_OPEN"));
  };
  await f.respond("r1");
  assert.equal(f.persisted().status, "resolved");
  assert.equal(f.activation("r1").status, "completed");
  assert.equal(mpOf(f.defender), 5);
});

test("Karma ambiguo de la tirada interrumpida impide repetirla; cancelar sigue disponible", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("response-roll-intent");
  const id = "destiny:open";
  await foundation.receiptStore.begin(combat, id, { command: "resource.destiny-adjust" });
  await foundation.receiptStore.transition(combat, id, "recovery-required", { actorUuid: f.defender.uuid });
  await assert.rejects(f.decide({ decision: "reroll" }), code("RESPONSE_RESOURCE_UNRESOLVED"));
  await f.decide({ decision: "cancel" });
  assert.equal(receiptOf(id).status, "recovery-required");
});

test("Dharma, Karma y recibos completos no cambian con la decisión", async t => {
  const f = await openOpposition(t);
  f.defender.system.recursos = { dharma: 2, karma: 3 };
  await f.interruptAndRecover("response-roll-intent");
  const cost = structuredClone(receiptOf("r1:activation:mp"));
  await f.decide({ decision: "reroll" });
  assert.deepEqual(f.defender.system.recursos, { dharma: 2, karma: 3 });
  assert.deepEqual(receiptOf("r1:activation:mp"), cost);
});

test("respuesta resuelta sin ACK: el GM confirma el resultado persistido sin repetir nada", async t => {
  const f = await openOpposition(t);
  state.rolls = [15];
  state.onRuntime = data => { if (data.pendingActions[f.id]?.status === "resolved") state.dead = true; };
  await assert.rejects(f.respond("r1"));
  reload();
  await f.recover();
  assert.equal(f.persisted().responseReview.classification, "RESOLVED_DURABLE");
  const { pendingAction } = await f.decide({ decision: "resume" });
  assert.equal(pendingAction.status, "resolved");
  assert.equal(state.rolled, 1);
  assert.equal(mpOf(f.defender), 5);
  await f.recover();
  assert.equal(f.persisted().status, "resolved");
});

test("corte mientras se resolvía: sólo se puede cancelar", async t => {
  const f = await openOpposition(t);
  state.rolls = [15];
  state.onRuntime = data => { if (data.pendingActions[f.id]?.status === "resolving") state.dead = true; };
  await assert.rejects(f.respond("r1"));
  reload();
  await f.recover();
  assert.deepEqual(f.persisted().responseReview.allowed, ["cancel"]);
});

test("un rechazo previo a efectos no abre intento y la respuesta siguiente procede", async t => {
  const f = await openOpposition(t, { mp: 4 });
  state.rolls = [15];
  await assert.rejects(f.respond("r1"), /MP/);
  assert.equal(f.persisted().responseAttempt ?? null, null);
  assert.equal(f.persisted().status, "waiting-defense");
  f.defender.system.vitales.mp.value = 10;
  await f.respond("r2");
  assert.equal(mpOf(f.defender), 5);
  assert.equal(f.persisted().status, "resolved");
});

test("la tarjeta ofrece las decisiones y sólo el Primary GM conserva los botones", async t => {
  const f = await openOpposition(t);
  await f.interruptAndRecover("mp-write-intent");
  assert.match(f.card(), /data-action="mtrol-response-decision"[^>]*data-decision="resume"[^>]*data-mp-decision="debited"/);
  assert.match(f.card(), /data-decision="cancel"[^>]*data-mp-decision="not-debited"/);
  actions.registerOppositionChatHandler();
  for (const [user, kept] of [[users.gm, true], [users.secondary, false], [users.attacker, false]]) {
    game.user = user;
    const button = { removed: false, listener: null, dataset: {}, remove() { this.removed = true; }, removeEventListener() {},
      addEventListener(_type, fn) { this.listener = fn; } };
    const html = { querySelectorAll: selector => selector.includes("mtrol-response-decision") ? [button] : [] };
    for (const hook of state.hooks.get("renderChatMessage")) hook({}, html);
    assert.equal(button.removed, !kept);
    assert.equal(Boolean(button.listener), kept);
  }
});
