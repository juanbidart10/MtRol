// El cierre de una oposición o de un daño pasa el turno de su propio Combat,
// no el del Combat que el Primary GM tenga a la vista.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, combat, damage, openOpposition, receiptOf, reload, runtime, state, users } from "./helpers/opposition-response-fixture.mjs";
import { openDamage } from "./helpers/damage-execution-fixture.mjs";
import { dispatchOppositionSocketCommand } from "../scripts/runtime/opposition-commands.js";

/** Otro Combat iniciado: un turno pasado acá sería un efecto sobre el combate equivocado. */
function lookAtOther(t) {
  const other = { id: "combat-other", started: true, round: 1, turn: 0, combatant: null, combatants: [], turns: [], flags: {}, nextTurnCalls: 0,
    writes: [], async nextTurn() { this.nextTurnCalls += 1; },
    async update(changes) {
      (this.flags.mtrol ??= {}).runtime = structuredClone(changes["flags.mtrol.runtime"]);
      this.writes.push(this.flags.mtrol.runtime);
      return this;
    } };
  game.combats.set(other.id, other);
  game.combat = other;
  t.after(() => { game.combat = combat; game.combats.delete(other.id); });
  return other;
}
const spendTurn = f => Object.assign(f.combatant.flags.mtrol.turnState, { actionConsumed: true, baseMovementRemaining: 0, extraMovementRemaining: 0 });

for (const elsewhere of [false, true]) {
  const where = elsewhere ? "con el Primary GM en otro combate" : "con el Primary GM en su combate";

  test(`cancelar el daño pasa el turno una sola vez, ${where}`, async t => {
    const f = await openDamage(t);
    const before = f.totals();
    const other = elsewhere ? lookAtOther(t) : null;
    await damage.cancelResolvedDamageAuthoritative(f.id, { requestingUserId: users.gm.id });
    assert.equal(f.right().status, "cancelled");
    assert.deepEqual(f.totals(), { ...before, turns: before.turns + 1 });
    assert.equal(other?.nextTurnCalls ?? 0, 0);
  });

  test(`cancelar una oposición en espera pasa el turno una sola vez, ${where}`, async t => {
    const f = await openOpposition(t);
    spendTurn(f);
    const other = elsewhere ? lookAtOther(t) : null;
    await actions.clearPendingActionAuthoritative(f.id, { requestingUserId: users.gm.id });
    assert.equal(runtime().pendingActions[f.id].status, "cancelled");
    assert.equal(combat.nextTurnCalls, 1);
    assert.equal(other?.nextTurnCalls ?? 0, 0);
  });

  test(`renunciar al movimiento de la Esquiva pasa el turno una sola vez, ${where}`, async t => {
    const f = await openOpposition(t);
    state.rolls = [20];
    await f.respond("r1", { item: f.dodge });
    assert.equal(runtime().pendingActions[f.id].reactionMovement?.status, "available");
    spendTurn(f);
    const other = elsewhere ? lookAtOther(t) : null;
    await actions.completeReactionMovementAuthoritative(f.id, { requestingUserId: users.gm.id });
    assert.equal(combat.nextTurnCalls, 1);
    assert.equal(other?.nextTurnCalls ?? 0, 0);
  });
}

test("si el Combat de la oposición ya no existe, no se pasa el turno de otro", async t => {
  const f = await openDamage(t);
  const turns = f.totals().turns;
  const other = lookAtOther(t);
  other.combatant = f.combatant;
  other.combatants = other.turns = [f.combatant];
  const { completeResolvedTurnAction } = await import("../scripts/combat/turn-system.js");
  assert.equal(await completeResolvedTurnAction(f.attacker, { resolutionId: f.id }, { combat: null }), null);
  assert.deepEqual([f.totals().turns, other.nextTurnCalls], [turns, 0]);
});

const receiptIds = data => Object.values(data?.receipts ?? {}).map(receipt => receipt.transactionId);
/** Pedido de cancelación por la ruta pública: el botón del GM o el socket de un jugador. */
const cancelVia = {
  GM: f => actions.clearPendingAction(f.id),
  socket: async f => (await dispatchOppositionSocketCommand({ action: "mtrolClearPendingAction", requestId: "q1",
    transactionId: `opposition.cancel:${f.id}`, combatId: game.combat.id, requestingUserId: users.attacker.id,
    payload: { pendingActionId: f.id, reason: "cancelled", transactionId: `opposition.cancel:${f.id}` } })).handled
};

for (const [via, cancel] of Object.entries(cancelVia)) for (const cold of [false, true]) {
  test(`cancelar por ${via} mirando otro combate, ${cold ? "recién recargado" : "con la acción en memoria"}: cancela en el propio y repetir no agrega nada`, async t => {
    const f = await openOpposition(t);
    spendTurn(f);
    const other = lookAtOther(t);
    if (cold) reload();
    assert.equal(await cancel(f), true);
    assert.equal(f.persisted().status, "cancelled");
    assert.equal(receiptOf(`opposition.cancel:${f.id}`)?.status, "completed", "el recibo queda en el combate de la oposición");
    assert.equal(combat.nextTurnCalls, 1);

    if (cold) reload();
    assert.equal(await cancel(f), true, "repetir devuelve el mismo resultado");
    game.combat = combat;
    assert.equal(await cancel(f), true, "y también al volver");
    assert.equal(combat.nextTurnCalls, 1);
    assert.equal(other.nextTurnCalls, 0);
    assert.deepEqual(other.writes, [], "el otro combate no se escribe");
  });

  if (!cold) test(`cancelar por ${via} una oposición que no existe se rechaza sin recibo`, async t => {
    const f = await openOpposition(t);
    const other = lookAtOther(t);
    await assert.rejects(Promise.resolve().then(() => cancel({ id: "inexistente" })), /ya no existe/i);
    assert.ok(![...receiptIds(runtime()), ...receiptIds(other.flags.mtrol?.runtime)].some(id => id.includes("inexistente")));
    assert.equal(f.persisted().status, "waiting-defense");
  });
}

test("renunciar a la Esquiva mirando otro combate, recién recargado: cierra en el propio y no escribe en el otro", async t => {
  const f = await openOpposition(t);
  state.rolls = [20];
  await f.respond("r1", { item: f.dodge });
  spendTurn(f);
  const other = lookAtOther(t);
  reload();
  await actions.completeReactionMovement(f.id);
  assert.equal(f.persisted().reactionMovement.status, "skipped");
  assert.equal(receiptOf(`opposition.reaction-complete:${f.id}`)?.status, "completed");
  assert.equal(combat.nextTurnCalls, 1);
  assert.deepEqual(other.writes, []);
});

test("cancelar desde otro combate con movimiento pendiente cancela, pero no adelanta el turno", async t => {
  const f = await openOpposition(t);
  Object.assign(f.combatant.flags.mtrol.turnState, { actionConsumed: true, baseMovementRemaining: 1, extraMovementRemaining: 0 });
  lookAtOther(t);
  reload();
  await actions.clearPendingAction(f.id);
  assert.equal(f.persisted().status, "cancelled");
  assert.equal(combat.nextTurnCalls, 0);
});

test("una copia de la oposición en un Combat duplicado no la vuelve suya", async t => {
  const f = await openOpposition(t);
  spendTurn(f);
  const other = lookAtOther(t);
  other.flags.mtrol = { runtime: structuredClone(runtime()) };
  reload();
  await actions.clearPendingAction(f.id);
  assert.equal(f.persisted().status, "cancelled");
  assert.equal(combat.nextTurnCalls, 1);
  assert.deepEqual(other.writes, []);
});

test("con dos dueños posibles se rechaza sin cancelar, sin recibo y sin pasar el turno", async t => {
  const f = await openOpposition(t);
  spendTurn(f);
  const other = lookAtOther(t);
  other.flags.mtrol = { runtime: structuredClone(runtime()) };
  other.flags.mtrol.runtime.pendingActions[f.id].combatId = other.id;
  for (const cold of [false, true]) {
    if (cold) reload();
    await assert.rejects(actions.clearPendingAction(f.id), /más de un combate/i);
  }
  assert.equal(f.persisted().status, "waiting-defense");
  assert.equal(receiptOf(`opposition.cancel:${f.id}`), null);
  assert.deepEqual([combat.nextTurnCalls, other.nextTurnCalls, other.writes.length], [0, 0, 0]);
});

test("si la cancelación no llega a persistir, no queda un recibo completado", async t => {
  const f = await openOpposition(t);
  spendTurn(f);
  lookAtOther(t);
  reload();
  let failed = false;
  state.onWrite = ({ phase, kind, detail }) => {
    if (!failed && phase === "before" && kind === "runtime" && detail?.pendingActions?.[f.id]?.status === "cancelled") {
      failed = true;
      throw new Error("WRITE_FAILED");
    }
  };
  await assert.rejects(actions.clearPendingAction(f.id));
  state.onWrite = null;
  assert.equal(failed, true);
  assert.equal(f.persisted().status, "waiting-defense");
  assert.notEqual(receiptOf(`opposition.cancel:${f.id}`)?.status, "completed");
  assert.equal(combat.nextTurnCalls, 0);
});

/** Cierre de la Esquiva por la ruta del GM, por el socket de un jugador y por la operación autoritativa directa. */
const completeReactionVia = {
  GM: id => actions.completeReactionMovement(id),
  socket: id => dispatchOppositionSocketCommand({ action: "mtrolCompleteReactionMovement", requestId: "q1",
    transactionId: `opposition.reaction-complete:${id}`, combatId: game.combat.id, requestingUserId: users.defender.id,
    payload: { pendingActionId: id, transactionId: `opposition.reaction-complete:${id}` } }),
  directa: id => actions.completeReactionMovementAuthoritative(id)
};

for (const [via, complete] of Object.entries(completeReactionVia)) {
  test(`cerrar una Esquiva sin Combat propietario (${via}) se rechaza sin escrituras ni recibos`, async t => {
    const f = await openOpposition(t);
    const before = structuredClone(runtime());
    const other = lookAtOther(t);
    for (const cold of [false, true]) {
      if (cold) reload();
      await assert.rejects(Promise.resolve().then(() => complete("missing")), /ya no está disponible/i);
    }
    assert.deepEqual(other.writes, []);
    assert.equal(other.flags.mtrol, undefined, "el Combat visible no recibe runtime");
    assert.deepEqual(runtime(), before);
    assert.equal(f.persisted().status, "waiting-defense");
  });
}

test("cancelar directamente una oposición sin Combat propietario no escribe en el visible", async t => {
  await openOpposition(t);
  const other = lookAtOther(t);
  reload();
  assert.equal(await actions.clearPendingActionAuthoritative("missing"), false);
  assert.deepEqual(other.writes, []);
});

test("cerrar una Esquiva con dos dueños posibles se rechaza sin escrituras", async t => {
  const f = await openOpposition(t);
  state.rolls = [20];
  await f.respond("r1", { item: f.dodge });
  spendTurn(f);
  const other = lookAtOther(t);
  other.flags.mtrol = { runtime: structuredClone(runtime()) };
  other.flags.mtrol.runtime.pendingActions[f.id].combatId = other.id;
  const before = structuredClone(runtime());
  reload();
  for (const complete of Object.values(completeReactionVia)) {
    await assert.rejects(Promise.resolve().then(() => complete(f.id)), /más de un combate/i);
  }
  assert.deepEqual(runtime(), before);
  assert.deepEqual([combat.nextTurnCalls, other.nextTurnCalls, other.writes.length], [0, 0, 0]);
});
