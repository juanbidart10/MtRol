// Responder mientras el Primary GM tiene activo otro Combat: el recibo del MP
// tiene que quedar en el Combat de la oposición, que es donde se busca al resolver.
import assert from "node:assert/strict";
import test from "node:test";
import { combat, mpOf, openOpposition, runtime, state, users } from "./helpers/opposition-response-fixture.mjs";
import { dispatchOppositionSocketCommand } from "../scripts/runtime/opposition-commands.js";

/** Otro Combat iniciado y a la vista del Primary GM. */
function lookAtOther(t) {
  const other = { id: "combat-other", started: true, round: 1, turn: 0, combatant: null, combatants: [], turns: [], flags: {}, nextTurnCalls: 0,
    async nextTurn() { this.nextTurnCalls += 1; },
    async update(changes) { (this.flags.mtrol ??= {}).runtime = structuredClone(changes["flags.mtrol.runtime"]); return this; } };
  game.combats.set(other.id, other);
  game.combat = other;
  t.after(() => { game.combat = combat; game.combats.delete(other.id); });
  return other;
}
const respond = (f, transactionId = "s1") => dispatchOppositionSocketCommand({
  action: "mtrolAttachDefenseRoll", requestId: `q-${transactionId}`, transactionId, combatId: combat.id, requestingUserId: users.defender.id,
  payload: { transactionId, pendingActionId: f.id, defenderActorUuid: f.defender.uuid, defenseItemId: f.counter.id, executeRoll: true, specialContext: null }
});
const receiptIds = data => Object.values(data?.receipts ?? {}).map(receipt => receipt.transactionId);

for (const elsewhere of [false, true]) {
  test(`la respuesta cobra una vez y resuelve, con el Primary GM en ${elsewhere ? "otro combate" : "su combate"}`, async t => {
    const f = await openOpposition(t);
    const before = mpOf(f.defender);
    const other = elsewhere ? lookAtOther(t) : null;
    state.rolls = [15];
    await respond(f);
    assert.equal(f.persisted().status, "resolved");
    assert.ok(mpOf(f.defender) < before);
    assert.equal(state.rolled, 1);
    const cost = f.persisted().responseCostTransactionId;
    assert.ok(receiptIds(runtime()).includes(cost), "recibo en el Combat de la oposición");
    assert.ok(!receiptIds(other?.flags.mtrol?.runtime).includes(cost), "y no en el que mira el GM");
    assert.equal(other?.nextTurnCalls ?? 0, 0);
  });
}

test("repetir el pedido después de que el Primary GM vuelva no cobra ni tira de nuevo", async t => {
  const f = await openOpposition(t);
  lookAtOther(t);
  state.rolls = [15];
  await respond(f);
  const spent = [mpOf(f.defender), state.rolled];
  game.combat = combat;
  await respond(f).catch(() => null);
  assert.deepEqual([mpOf(f.defender), state.rolled], spent);
  assert.equal(f.persisted().status, "resolved");
});
