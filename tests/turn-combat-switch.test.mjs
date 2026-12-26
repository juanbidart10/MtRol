// Activar otro Combat no reinicia el turno del que se deja. Comprobado en
// Foundry 14.365: el cliente dispara `preUpdateCombat` sólo para el que se
// activa; al otro lo desactiva el servidor, y de ése llega sólo `updateCombat`.
import assert from "node:assert/strict";
import test from "node:test";
import { combat, state, turn } from "./helpers/opposition-response-fixture.mjs";
import { openDamage } from "./helpers/damage-execution-fixture.mjs";

const events = [];
Hooks.callAll = (name, data) => { events.push([name, data?.combat?.id]); };
turn.registerMtrolTurnHooks();

const flush = () => new Promise(resolve => setImmediate(resolve));

/** Una operación de Foundry: `cascade` marca lo que cambia el servidor por su cuenta. */
async function updateTogether(entries) {
  const options = {};
  for (const [document, changes, { cascade = false } = {}] of entries) {
    if (!cascade) for (const hook of state.hooks.get("preUpdateCombat")) hook(document, changes, options);
  }
  // `options` viaja por el socket antes de llegar a los demás clientes.
  const received = JSON.parse(JSON.stringify(options));
  for (const [document, changes] of entries) {
    Object.assign(document, changes);
    for (const hook of state.hooks.get("updateCombat")) hook(document, changes, received);
  }
  await flush();
}

function makeOther({ round = 0, turn: index = 0 } = {}) {
  const combatant = { id: "otro-combatiente", actor: null, flags: {}, async setFlag() {}, async unsetFlag() {}, async update() {}, getFlag: () => null };
  return { id: "combat-otro", started: round > 0, active: false, round, turn: index, turns: [combatant], combatant };
}

const turnState = f => structuredClone(f.combatant.flags.mtrol.turnState);

for (const other of [{ round: 0, turn: 0 }, { round: 1, turn: 0 }, { round: 5, turn: 3 }]) {
  for (const order of ["primero el que se activa", "primero el que se deja"]) {
    test(`activar otro combate (ronda ${other.round}, ${order}) y volver: el turno sigue igual y el daño lo avanza`, async t => {
      const f = await openDamage(t);
      const second = makeOther(other);
      const before = turnState(f);
      assert.equal(before.actionConsumed, true);
      const mark = events.length;
      const switchTo = (next, previous) => {
        const entries = [[next, { active: true }], [previous, { active: false }, { cascade: true }]];
        return updateTogether(order === "primero el que se activa" ? entries : entries.reverse());
      };
      await switchTo(second, combat);
      await switchTo(combat, second);
      assert.deepEqual(turnState(f), before);
      assert.deepEqual(events.slice(mark), [], "nadie empezó ni terminó un turno");

      const { turns } = f.totals();
      await f.roll([7, 5]);
      assert.equal(f.totals().turns, turns + 1);
    });
  }
}

test("iniciar y borrar otro combate no toca el turno del que queda", async t => {
  const f = await openDamage(t);
  const second = makeOther();
  const before = turnState(f);
  await updateTogether([[second, { active: true }], [combat, { active: false }, { cascade: true }]]);
  second.started = true;
  await updateTogether([[second, { round: 1, turn: 0 }]]);
  for (const hook of state.hooks.get("deleteCombat")) hook(second);
  await updateTogether([[combat, { active: true }, { cascade: true }]]);
  assert.deepEqual(turnState(f), before);
});

test("un avance real de turno se sigue detectando, también junto a otro Combat", async t => {
  const f = await openDamage(t);
  const second = makeOther({ round: 9, turn: 9 });
  const round = combat.round;
  t.after(() => { combat.round = round; });
  const mark = events.length;
  await updateTogether([[combat, { round: round + 1 }], [second, { active: false }, { cascade: true }]]);
  assert.deepEqual(events.slice(mark).map(([name]) => name), ["mtrolTurnEnd", "mtrolRoundEnd", "mtrolRoundStart", "mtrolTurnStart"]);
  assert.ok(events.slice(mark).every(([, id]) => id === combat.id));
  assert.equal(turnState(f).actionConsumed, false, "el turno nuevo nace limpio");
});
