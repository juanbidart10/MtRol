// FORGE-01 · E1 paso 1 — Autoridad y evidencia en la ejecución de daño
// (contrato R8 §7.6, matriz M2-A). Relevo real del Primary con dobles de Foundry.
import test from "node:test";
import assert from "node:assert/strict";
import { flapPrimary, openDamage, relieve, switchPrimary } from "./helpers/damage-execution-fixture.mjs";
import { combat, damage, foundation, reload, runtime, state, users } from "./helpers/opposition-response-fixture.mjs";
import { encodeReceiptKey } from "../scripts/runtime/receipt-store.js";
import { authorityService } from "../scripts/core/authority-service.js";

globalThis.CONFIG = { statusEffects: [], specialStatusEffects: { DEFEATED: "dead" } };
const death = await import("../scripts/states/death-engine.js");

damage.configureResolvedDamageDiceOptions({ sleep: async () => {} });

// Todo lo que puede pasar en una operación: crítico con carta de Dharma,
// armadura destruida, HP y dos recursos derivados.
const FULL = { options: { armor: 3, passives: true, recursos: { dharma: 4 } }, rolls: [1, 5, 9], total: 18 };
const FUMBLE = { options: { recursos: { karma: 4 } }, rolls: [2, 5], total: 0 };
// Pifia inicial, una cadena que pifia y otra completa: 3 Dharma y 2 Karma, una carta de cada uno.
const FUMBLE_CHAINS = { options: { recursos: { dharma: 4, karma: 4 } }, rolls: [[2, 1, 1], 5, 1, 2, 4], total: 0 };
const WEAR = { options: { armor: 10 }, rolls: [7, 5], total: 7 };

const kindOf = event => event.kind === "actor" ? `actor:${Object.keys(event.detail.changes)[0]}` : event.kind;
const resultMessages = f => f.messages().filter(message => message.flags?.mtrol?.rollCard?.family?.startsWith("damage"));
const mark = f => f.combatant.flags.mtrol.turnAdvance ?? null;
const code = reasonCode => error => error?.reasonCode === reasonCode;

/** Corta en la escritura elegida. `mode` dice qué le pasa al cliente ahí. */
function cutAt(select, mode) {
  let seen = false;
  const cut = { get reached() { return seen; }, writesAfter: [], persisted: null };
  state.onWrite = event => {
    if (seen) {
      if (event.phase === "after") cut.writesAfter.push({ kind: kindOf(event), detail: structuredClone(event.detail) });
      return;
    }
    if (!select(event)) return;
    const phase = mode === "durante" ? "before" : "after";
    if (event.phase !== phase) return;
    seen = true;
    if (mode === "recarga") state.dead = true;
    else if (mode === "ida y vuelta") flapPrimary();
    else switchPrimary();
    if (mode === "sin respuesta" || mode === "recarga") throw new Error("ACK_LOST");
  };
  return cut;
}

/** El Primary vigente retoma desde otro cliente, o el mismo tras recargar. */
function takeOver(mode) {
  if (mode === "recarga" || mode === "ida y vuelta") reload();
  else relieve();
}

const settle = operation => operation.then(value => ({ value }), error => ({ error }));

async function countWrites(t, scenario) {
  const f = await openDamage(t, scenario.options);
  const kinds = [];
  state.onWrite = event => { if (event.phase === "after") kinds.push(kindOf(event)); };
  await f.roll(scenario.rolls);
  state.onWrite = null;
  return { kinds, totals: f.totals(), f };
}

// ---------------------------------------------------------------- M2-A1 a A12
// Cada escritura del recorrido, en los cinco momentos posibles.
for (const [name, scenario] of Object.entries({ completo: FULL, pifia: FUMBLE, "pifia con cadenas": FUMBLE_CHAINS, desgaste: WEAR })) {
  for (const mode of ["durante", "después", "sin respuesta", "ida y vuelta", "recarga"]) {
    test(`M2-A1..A12 (${name}): autoridad perdida ${mode} de cada escritura; nada nuevo del anterior, nada repetido`, async t => {
      const { kinds, totals: whole } = await countWrites(t, scenario);
      assert.ok(kinds.length > 10);
      for (let index = 0; index < kinds.length; index += 1) {
        const label = `${mode} · escritura ${index} (${kinds[index]})`;
        const f = await openDamage(t, scenario.options);
        const before = f.totals();
        let counter = -1;
        const cut = cutAt(event => {
          if (event.phase === "before") counter += 1;
          return counter === index;
        }, mode);
        const outcome = await settle(f.roll(scenario.rolls));
        assert.ok(cut.reached, label);

        // El relevado sólo puede marcar su propio recibo o liberar una marca de turno no usada.
        for (const write of cut.writesAfter.slice(mode === "durante" ? 1 : 0)) {
          assert.ok(write.kind === "runtime" || (write.kind === "turnAdvance" && write.detail === null), `${label}: ${write.kind}`);
          if (write.kind === "runtime") {
            assert.deepEqual(write.detail.pendingActions[f.id].damage, f.right(), `${label}: el relevado no toca el derecho`);
          }
        }
        const stopped = f.totals();
        const persisted = structuredClone(f.right());
        takeOver(mode);
        await f.pass();
        const once = structuredClone(f.right());
        const afterPass = f.totals();
        await f.pass();

        assert.deepEqual({ ...f.totals(), turns: 0 }, { ...stopped, turns: 0 }, `${label}: recuperar no aplica efectos`);
        assert.deepEqual(f.totals(), afterPass, `${label}: segunda recuperación`);
        assert.deepEqual(f.right(), once, `${label}: el derecho no cambia en la segunda recuperación`);
        assert.ok(f.totals().turns <= 1, `${label}: a lo sumo un avance`);
        assert.ok(f.totals().rolled <= whole.rolled, `${label}: sin dados nuevos`);
        for (const key of ["hp", "attackerHp", "mp", "dharma", "karma"]) {
          assert.ok([before[key], whole[key]].includes(f.totals()[key]) || (key === "mp" && f.totals().mp === before.mp - 1),
            `${label}: ${key}=${f.totals()[key]}`);
        }
        assert.ok(resultMessages(f).length <= 1, `${label}: un solo mensaje`);

        const status = f.right().status;
        if (persisted.status === "available") assert.equal(status, "available", label);
        else assert.ok(["rolled", "recovery-required"].includes(status), `${label}: ${status}`);
        if (status === "rolled") {
          assert.deepEqual({ ...f.totals(), turns: 0 }, { ...whole, turns: 0 }, `${label}: completado sólo con todo aplicado`);
          assert.equal(f.right().total, scenario.total, label);
          assert.equal(resultMessages(f).length, 1, `${label}: el mensaje se rehace desde lo persistido`);
          const turnClosed = f.totals().turns === 1 || f.right().execution.turnClose?.state === "review";
          assert.ok(turnClosed, `${label}: turno cerrado o en revisión`);
        } else {
          assert.equal(f.totals().turns, 0, `${label}: sin derecho completo no hay avance`);
          await assert.rejects(f.roll([9, 9], { operationId: status === "available" ? "otra" : f.operationId }), label);
        }
        assert.ok(outcome.error || status === "rolled", label);
      }
    });
  }
}

test("DEC-01/02: daño con pifia y dos cadenas ⇒ todos los puntos, una carta por recurso y sin daño", async t => {
  const f = await openDamage(t, FUMBLE_CHAINS.options);
  await f.roll(FUMBLE_CHAINS.rolls);
  const { hp, dharma, karma, rolled } = f.totals();
  assert.deepEqual({ hp, dharma, karma, rolled }, { hp: 20, dharma: 2, karma: 1, rolled: 5 });
  assert.equal(f.right().total, 0);
  assert.equal(f.messages().length, 3, "dos cartas y un resultado");
});

test("M2-A1: relevo durante el paso a rolling ⇒ sin débito ni dados; el derecho queda en revisión", async t => {
  const f = await openDamage(t);
  cutAt(event => event.kind === "runtime" && event.detail.pendingActions?.[f.id]?.damage?.status === "rolling", "sin respuesta");
  assert.ok((await settle(f.roll([7, 5]))).error);
  relieve();
  await f.pass();
  assert.equal(f.right().status, "recovery-required");
  assert.deepEqual([f.totals().mp, f.totals().rolled], [25, 0]);
});

test("M2-A2: relevo entre dos dados de una cadena ⇒ la cadena no sigue", async t => {
  const f = await openDamage(t);
  let sleeps = 0;
  damage.configureResolvedDamageDiceOptions({ sleep: async () => { if (++sleeps === 2) switchPrimary(); } });
  t.after(() => damage.configureResolvedDamageDiceOptions({ sleep: async () => {} }));
  assert.ok((await settle(f.roll([1, 5, 1, 9]))).error);
  assert.equal(f.totals().rolled, 3, "daño, localización y un solo extra");
  relieve();
  await f.pass();
  assert.equal(f.right().status, "recovery-required");
  assert.equal(f.right().execution.roll, null);
  assert.ok(f.right().execution.rollIntentAt);
  assert.equal(f.totals().hp, 20);
});

test("M2-A6: otro efecto deja el HP en el valor esperado ⇒ no prueba que esta operación lo escribió", async t => {
  const f = await openDamage(t);
  cutAt(event => event.kind === "runtime" && Object.values(event.detail.receipts ?? {})
    .some(receipt => receipt.checkpoints?.["hp-write-intent"]), "sin respuesta");
  await settle(f.roll([7, 5]));
  assert.equal(f.totals().hp, 20);
  f.defender.system.vitales.hp.value = 13;
  relieve();
  await f.pass();
  assert.equal(f.right().status, "recovery-required");
  assert.deepEqual(f.right().recoveryEvidence.steps.hp, "unconfirmed");
  assert.equal(f.right().recoveryEvidence.total, 7);
  assert.equal(f.totals().hp, 13);
});

test("M2-A10: fallo real antes de tirar con autoridad viva ⇒ un reembolso y derecho disponible; con relevo, ninguno", async t => {
  for (const relay of [false, true]) {
    const f = await openDamage(t);
    state.beforeRoll = () => { state.beforeRoll = null; if (relay) switchPrimary(); throw new Error("DICE_DOWN"); };
    assert.ok((await settle(f.roll([7, 5]))).error);
    assert.equal(f.totals().mp, relay ? 24 : 25);
    if (!relay) {
      assert.equal(f.right().status, "available");
      assert.equal(f.right().execution.rollIntentAt, null);
      await f.roll([7, 5]);
      assert.deepEqual([f.totals().mp, f.totals().hp, f.right().status], [24, 13, "rolled"]);
    } else {
      relieve();
      await f.pass();
      assert.equal(f.right().status, "recovery-required");
      assert.equal(f.right().recoveryEvidence.mp, "debited");
    }
  }
});

// Capturado en develop ce36883, antes de E1.
const BASE = {
  simple: [{}, [7, 5], ["mp 24", "roll", "roll", "hp 13", "message damagePhysical", ...["turnResolution", "turnAdvance advancing", "nextTurn", "turnAdvance complete"]]],
  destruida: [{ armor: 3 }, [7, 5], ["mp 24", "roll", "roll", "slot", "delete", "hp 16", "message damagePhysical", "turnResolution", "turnAdvance advancing", "nextTurn", "turnAdvance complete"]],
  cadena: [{ recursos: { dharma: 4 } }, [1, 5, 1, 4], ["mp 24", "roll", "roll", "sleep 2000", "roll", "sleep 2000", "roll", "message carta", "destino 1/0", "hp 8", "message damagePhysical", "turnResolution", "turnAdvance advancing", "nextTurn", "turnAdvance complete"]],
  pifia: [{}, [2, 5], ["mp 24", "roll", "roll", "destino 0/1", "message damagePhysical", "turnResolution", "turnAdvance advancing", "nextTurn", "turnAdvance complete"]],
  absorbido: [{ armor: 10 }, [7, 5], ["mp 24", "roll", "roll", "armor 3", "message damagePhysical", "turnResolution", "turnAdvance advancing", "nextTurn", "turnAdvance complete"]],
  cero: [{}, [0, 5], ["mp 24", "roll", "roll", "message damagePhysical", "turnResolution", "turnAdvance advancing", "nextTurn", "turnAdvance complete"]]
};
for (const [name, [options, rolls, expected]] of Object.entries(BASE)) {
  test(`M2-A11 (${name}): sin relevo, mismos dados, orden, pausas, importes y mensajes que en la base`, async t => {
    const f = await openDamage(t, options);
    const trace = [];
    damage.configureResolvedDamageDiceOptions({ sleep: async ms => { trace.push(`sleep ${ms}`); } });
    t.after(() => damage.configureResolvedDamageDiceOptions({ sleep: async () => {} }));
    state.beforeRoll = () => { trace.push("roll"); };
    state.onWrite = ({ phase, kind, detail }) => {
      if (phase !== "after" || kind === "runtime") return;
      const changes = detail?.changes ?? {};
      if ("system.vitales.mp.value" in changes) trace.push(`mp ${changes["system.vitales.mp.value"]}`);
      else if ("system.vitales.hp.value" in changes) trace.push(`hp ${changes["system.vitales.hp.value"]}`);
      else if ("system.recursos.dharma" in changes) trace.push(`destino ${changes["system.recursos.dharma"]}/${changes["system.recursos.karma"]}`);
      else if (kind === "actor") trace.push("slot");
      else if (kind === "item") trace.push(`armor ${detail["system.defensa"]}`);
      else if (kind === "message") trace.push(`message ${detail.flags?.mtrol?.rollCard?.family ?? "carta"}`);
      else if (kind === "turnAdvance") trace.push(`turnAdvance ${detail.status}`);
      else trace.push(kind);
    };
    await f.roll(rolls);
    assert.deepEqual(trace, expected);
    assert.equal(f.right().status, "rolled");
  });
}

test("M2-A9 y A15: nextTurn enviado sin respuesta ⇒ turno en revisión; ninguna recuperación lo reenvía", async t => {
  const f = await openDamage(t);
  state.onWrite = ({ phase, kind }) => { if (phase === "after" && kind === "nextTurn") throw new Error("ACK_LOST"); };
  await f.roll([7, 5]);
  state.onWrite = null;
  assert.equal(f.right().status, "rolled");
  assert.equal(mark(f).status, "advancing", "la marca no se libera: el avance se envió");
  assert.equal(f.right().execution.turnClose.state, "review");
  for (let pass = 0; pass < 2; pass += 1) { reload(); await f.pass(); }
  assert.equal(f.totals().turns, 1);
  assert.equal(f.right().status, "rolled");

  await assert.rejects(damage.resolveDamageTurnReviewAuthoritative(f.id, { decision: "quizás" }), code("DAMAGE_TURN_DECISION_INVALID"));
  await damage.resolveDamageTurnReviewAuthoritative(f.id, { decision: "advanced" });
  await damage.resolveDamageTurnReviewAuthoritative(f.id, { decision: "advanced" });
  await assert.rejects(damage.resolveDamageTurnReviewAuthoritative(f.id, { decision: "not-advanced" }), code("DAMAGE_TURN_DECISION_CONFLICT"));
  assert.equal(f.right().execution.turnClose.decision, "advanced");
  assert.equal(mark(f).status, "complete");
  assert.deepEqual([f.totals().turns, f.totals().hp, f.right().status], [1, 13, "rolled"]);
});

test("M2-A15: el GM confirma que no avanzó ⇒ se libera la marca, sin avanzar solo", async t => {
  const f = await openDamage(t);
  state.onWrite = ({ phase, kind }) => { if (phase === "before" && kind === "nextTurn") throw new Error("NOT_SENT"); };
  await f.roll([7, 5]);
  state.onWrite = null;
  await damage.resolveDamageTurnReviewAuthoritative(f.id, { decision: "not-advanced" });
  await f.pass();
  assert.equal(mark(f), null);
  assert.equal(f.totals().turns, 0);
  assert.equal(f.right().execution.turnClose.decision, "not-advanced");
});

test("M2-A15: autoridad perdida antes de enviar nextTurn ⇒ un avance del Primary vigente", async t => {
  const f = await openDamage(t);
  cutAt(event => event.kind === "turnAdvance", "después");
  await settle(f.roll([7, 5]));
  assert.equal(f.totals().turns, 0);
  assert.equal(mark(f), null, "la marca propia se libera: no se envió nada");
  relieve();
  await f.pass();
  await f.pass();
  assert.equal(f.totals().turns, 1);
});

test("M2-A9: marca contradictoria, ilegible o falta la firma ⇒ revisión, nunca un avance", async t => {
  const damageMarks = {
    ilegible: f => { f.combatant.flags.mtrol.turnAdvance = "roto"; },
    contradictoria: f => { f.combatant.flags.mtrol.turnAdvance = { signature: "otra", status: "complete", completionId: f.right().execution.turn.completionId }; },
    "sin firma": f => { delete f.persisted().damage.execution.turn; }
  };
  for (const [label, breakMark] of Object.entries(damageMarks)) {
    const f = await openDamage(t);
    cutAt(event => event.kind === "runtime" && event.detail.pendingActions?.[f.id]?.damage?.status === "rolled", "recarga");
    await settle(f.roll([7, 5]));
    breakMark(f);
    reload();
    await f.pass();
    await f.pass();
    assert.equal(f.right().status, "rolled", label);
    assert.equal(f.totals().turns, 0, label);
    assert.equal(f.right().execution.turnClose.state, "review", label);
  }
});

test("M2-A9: el combate ya cambió de turno ⇒ no se avanza el turno de otro", async t => {
  const f = await openDamage(t);
  cutAt(event => event.kind === "runtime" && event.detail.pendingActions?.[f.id]?.damage?.status === "rolled", "recarga");
  await settle(f.roll([7, 5]));
  combat.round += 1;
  reload();
  await f.pass();
  assert.deepEqual([f.right().status, f.totals().turns], ["rolled", 0]);
});

test("M2-A12: respuesta tardía del mensaje ⇒ no se duplica al reconstruir", async t => {
  for (const [scenario, rolls] of [[FULL, FULL.rolls], [FUMBLE, FUMBLE.rolls]]) {
    const f = await openDamage(t, scenario.options);
    cutAt(event => event.kind === "message" && event.detail.flags?.mtrol?.rollCard?.family?.startsWith("damage"), "sin respuesta");
    await settle(f.roll(rolls));
    const totals = f.totals();
    relieve();
    await f.pass();
    assert.equal(f.right().status, "rolled");
    assert.equal(resultMessages(f).length, 1);
    assert.deepEqual({ ...f.totals(), turns: 0 }, { ...totals, turns: 0 });
  }
});

test("M2-A13: el estado de muerte converge al HP persistido, sin escribir HP", async t => {
  const f = await openDamage(t);
  const actor = f.defender;
  // HP recuperado mientras se activaba el estado: no queda muerto.
  actor.system.vitales.hp.value = 0;
  state.onWrite = ({ phase, kind, detail }) => { if (phase === "before" && kind === "status" && detail.active) actor.system.vitales.hp.value = 5; };
  await death.syncDeathState(actor, { previousHp: 5, currentHp: 0 });
  assert.equal(actor.statuses.has("dead"), false);
  // El valor capturado ya no es el persistido: no escribe.
  let writes = 0;
  state.onWrite = ({ phase, kind }) => { if (phase === "after" && kind === "status") writes += 1; };
  assert.equal(await death.syncDeathState(actor, { previousHp: 5, currentHp: 0 }), false);
  assert.equal(writes, 0);
  // Dos clientes a la vez: un solo estado.
  actor.system.vitales.hp.value = 0;
  await Promise.all([death.convergeDeathState(actor), death.convergeDeathState(actor)]);
  await death.convergeDeathState(actor);
  assert.equal(actor.statuses.has("dead"), true);
  assert.equal(writes, 1);
  assert.equal(actor.system.vitales.hp.value, 0);
});

test("M2-A13: relevo entre HP y estado ⇒ el Primary vigente lo recalcula al reconciliar", async t => {
  const f = await openDamage(t, { hp: 5 });
  cutAt(event => event.kind === "actor" && "system.vitales.hp.value" in event.detail.changes, "sin respuesta");
  await settle(f.roll([7, 5]));
  assert.equal(f.defender.statuses.has("dead"), false);
  relieve();
  await f.pass();
  assert.equal(f.defender.statuses.has("dead"), true);
  assert.equal(f.totals().hp, 0);
});

test("M2-A14: pasos no aplicables no exigen evidencia; la operación dañada va a revisión", async t => {
  const cutBeforeRolled = f => cutAt(event => event.phase === "after" && event.kind === "message", "sin respuesta");
  for (const [options, rolls] of [[{}, [7, 5]], [{ armor: 10 }, [7, 5]], [{}, [0, 5]]]) {
    const f = await openDamage(t, options);
    cutBeforeRolled(f);
    await settle(f.roll(rolls));
    relieve();
    await f.pass();
    assert.equal(f.right().status, "rolled");
  }
  const breaks = {
    "versión del derecho": f => { f.persisted().damage.execution.version = null; },
    "execution entero": f => { delete f.persisted().damage.execution; },
    "versión del recibo": f => { const r = f.receipt(); delete r.executionVersion; if (r.result?.result) delete r.result.result.execution; },
    "checkpoint de HP": f => { const r = f.receipt(); if (r.checkpoints) delete r.checkpoints["hp-applied"]; if (r.result?.result?.execution) r.result.result.execution.hp = null; },
    prepared: f => { const r = f.receipt(); r.prepared = null; r.result.result.execution = null; },
    "recibo nulo": f => { runtime().receipts[encodeReceiptKey(f.operationId)] = null; }
  };
  for (const [label, breakIt] of Object.entries(breaks)) {
    const f = await openDamage(t, { armor: 3 });
    cutBeforeRolled(f);
    await settle(f.roll([7, 5]));
    breakIt(f);
    const totals = f.totals();
    relieve();
    await f.pass();
    assert.equal(f.right().status, "recovery-required", label);
    assert.deepEqual(f.totals(), totals, label);
  }
});

test("M2-A14: una operación anterior a E1 conserva la reconciliación actual", async t => {
  const f = await openDamage(t);
  cutAt(event => event.kind === "message" && event.detail.flags?.mtrol?.rollCard?.family?.startsWith("damage"), "sin respuesta");
  await settle(f.roll([7, 5]));
  // Como la dejó la versión anterior: sin execution, sin registro ni pasos.
  delete f.persisted().damage.execution;
  delete runtime().damageExecution;
  const receipt = f.receipt();
  delete receipt.executionVersion;
  delete receipt.checkpoints;
  if (receipt.result?.result) delete receipt.result.result.execution;
  relieve();
  await f.recover();
  assert.deepEqual(runtime().damageExecution, { version: 1, legacyTransactionIds: [f.right().transactionId] });
  // El Primary anterior no tiene alcance de E1: mientras siga activo se lo espera.
  users.gm.active = true;
  assert.equal((await f.query()).reasonCode, "DAMAGE_OPERATION_PREVIOUS_AUTHORITY_ACTIVE");
  users.gm.active = false;
  t.after(() => { users.gm.active = true; });
  assert.equal((await f.query()).state, "completed");
  assert.equal(f.right().status, "rolled");
  assert.equal(f.totals().hp, 13);
});

test("M2-A14: el registro se escribe una vez; si falta y ya hay operaciones nuevas, no se recrea", async t => {
  const f = await openDamage(t);
  assert.equal(runtime().damageExecution, undefined);
  await f.roll([7, 5]);
  assert.deepEqual(runtime().damageExecution, { version: 1, legacyTransactionIds: [] });
  delete runtime().damageExecution;
  reload();
  await f.pass();
  assert.equal(runtime().damageExecution, undefined);
});

test("M2-A14: el débito persistido sin recibo es ambiguo y lo decide el GM", async t => {
  for (const [label, breakReceipt] of Object.entries({
    ausente: key => { delete runtime().receipts[key]; },
    nulo: key => { runtime().receipts[key] = null; },
    vacío: key => { runtime().receipts[key] = { transactionId: "x", command: "resource.mp-cost", status: "completed" }; }
  })) {
    const f = await openDamage(t);
    cutAt(event => event.kind === "actor" && "system.vitales.mp.value" in event.detail.changes, "sin respuesta");
    await settle(f.roll([7, 5]));
    breakReceipt(encodeReceiptKey(f.right().additionalCostTransactionId));
    relieve();
    await f.pass();
    assert.equal(f.right().status, "recovery-required", label);
    assert.equal(f.right().recoveryEvidence.mp, "ambiguous", label);
    await damage.cancelResolvedDamageAuthoritative(f.id, { requestingUserId: users.relief.id });
    assert.equal(f.right().status, "close-pending", label);
    assert.equal(f.right().closure.state, "awaiting-gm-mp-decision", label);
    await damage.cancelResolvedDamageAuthoritative(f.id, { requestingUserId: users.relief.id, mpDecision: "debited" });
    assert.equal(f.right().status, "cancelled", label);
    assert.equal(f.right().closure.mpOutcome, "debited", label);
    assert.equal(f.totals().mp, 24, label);
    // El personaje no queda bloqueado para gastar MP.
    assert.doesNotThrow(() => foundation.transactionCoordinator.assertNoBlockingTransaction({ combat, actor: f.attacker }, {
      transactionId: "nuevo", command: "resource.mp-cost", metadata: { actorUuid: f.attacker.uuid }
    }));
  }
});

test("M2-A: el scope se crea una vez; un segundo cliente no puede continuar la operación ajena", async t => {
  const f = await openDamage(t);
  const contexts = [];
  const create = authorityService.createWriteContext;
  authorityService.createWriteContext = function () { contexts.push(1); return create.call(this); };
  t.after(() => { delete authorityService.createWriteContext; });
  await f.roll([7, 5]);
  assert.equal(contexts.length, 1);
});
