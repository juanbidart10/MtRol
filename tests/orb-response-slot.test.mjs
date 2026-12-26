// ORB-RESP-01 — Responder con un contexto de Habilidad Especial inválido se rechaza antes de tirar, cobrar o
// abrir el intento. Hasta ahora lo rechazaba el cierre del uso y la oposición quedaba en revisión.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, mpOf, openOpposition, state, users } from "./helpers/opposition-response-fixture.mjs";

globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
let attempt = 0;

async function defense(t, kind) {
  const f = await openOpposition(t);
  if (kind !== "común") {
    (f.defender.flags.mtrol ??= {}).specialAbilities = { 1: { unlocked: kind !== "bloqueada", overrideItemUuid: f.counter.uuid } };
  }
  if (kind === "Orbe") f.counter.system.specialAbilityHandler = "orb-contextual";
  return Object.assign(f, {
    answer: specialContext => {
      Object.assign(state, { rolled: 0, rolls: [15] });
      return actions.attachDefenseRollAuthoritative({ pendingActionId: f.id, defenderActorUuid: f.defender.uuid, defenseItemId: f.counter.id,
        executeRoll: true, transactionId: `orb-${++attempt}`, specialContext, requestingUserId: users.defender.id });
    },
    outcome: () => [f.persisted().status, mpOf(f.defender), state.rolled]
  });
}

const NO_SLOT = [null, {}, { mode: "attack" }, { mode: "movement" }, { slot: null, mode: "attack" }, { executionModeIntent: { modeId: "A" } }];
const BAD_SLOT = [{ slot: 0, mode: "attack" }, { slot: "", mode: "attack" }, { slot: 2, mode: "attack" }, { slot: 3, mode: "attack" }];

for (const [kind, contexts] of [
  ["Orbe", [...NO_SLOT, ...BAD_SLOT, { slot: 1 }, { slot: 1, mode: "otro" }]],
  ["bloqueada", [...NO_SLOT, ...BAD_SLOT, { slot: 1, mode: "attack" }]],
  ["especial", BAD_SLOT],
  ["común", [...BAD_SLOT, { slot: 1, mode: "attack" }]]
]) {
  test(`habilidad ${kind}: un contexto inválido no tira, no cobra y no abre la respuesta`, async t => {
    for (const context of contexts) {
      const label = JSON.stringify(context);
      const f = await defense(t, kind);
      const before = structuredClone(f.persisted());
      await assert.rejects(f.answer(context), /slot|bloqueada|asignada|modo contextual/, label);
      assert.deepEqual(f.outcome(), ["waiting-defense", 10, 0], label);
      assert.deepEqual(f.persisted(), before, `${label}: la oposición no cambia`);
      assert.deepEqual(f.counter.flags?.mtrol?.cooldown ?? null, null, label);
    }
  });
}

test("después del rechazo se puede responder desde el slot, con un solo cobro y una sola tirada", async t => {
  for (const mode of ["attack", "movement"]) {
    const f = await defense(t, "Orbe");
    await assert.rejects(f.answer(null), /slot de Habilidad Especial/);
    await f.answer({ slot: 1, mode });
    assert.deepEqual(f.outcome(), ["resolved", 5, 1]);
  }
});

test("sin contexto inválido nada cambia: habilidades comunes y especiales sin manejo contextual", async t => {
  for (const [kind, contexts] of [["común", NO_SLOT], ["especial", [...NO_SLOT, { slot: 1 }, { slot: 1, mode: "attack" }]]]) {
    for (const context of contexts) {
      const f = await defense(t, kind);
      await f.answer(context);
      assert.deepEqual(f.outcome(), ["resolved", 5, 1], `${kind} ${JSON.stringify(context)}`);
    }
  }
});
