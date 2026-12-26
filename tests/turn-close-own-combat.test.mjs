// El cierre de una oposición o de un daño pasa el turno de su propio Combat,
// no el del Combat que el Primary GM tenga a la vista.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, combat, damage, openOpposition, runtime, state, users } from "./helpers/opposition-response-fixture.mjs";
import { openDamage } from "./helpers/damage-execution-fixture.mjs";

/** Otro Combat iniciado: un turno pasado acá sería un efecto sobre el combate equivocado. */
function lookAtOther(t) {
  const other = { id: "combat-other", started: true, round: 1, turn: 0, combatant: null, combatants: [], turns: [], flags: {}, nextTurnCalls: 0,
    async nextTurn() { this.nextTurnCalls += 1; }, async update() { return this; } };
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
