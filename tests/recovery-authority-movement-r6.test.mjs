// DND-01 R6 — guard de autoridad entre efectos del reconcile de movimiento.
// La pérdida es real: se activa un GM de id menor y el contexto de escritura del
// pase caduca. Ningún efecto (token.update / consumo) iniciado tras la pérdida
// debe ejecutarse, y el receipt queda intacto para el Primary siguiente.
import test from "node:test";
import assert from "node:assert/strict";

class UserCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
}
class Combatants extends Array {
  get(id) { return this.find(value => value.id === id) ?? null; }
}

const users = new UserCollection([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }],
  ["owner", { id: "owner", isGM: false, active: true }]
]);
const documents = new Map();
let id = 0;
let onFromUuid = null;

globalThis.foundry = { utils: {
  deepClone: value => value === undefined ? undefined : structuredClone(value),
  randomID: () => `r6m-${++id}`
} };
globalThis.CONST = { GRID_TYPES: { SQUARE: 1 } };
globalThis.game = {
  user: users.get("gm"), users, combat: null, combats: new Map(),
  mtrol: { actions: { getPendingOppositionForActor: () => null, getReactionMovementForActor: () => null } }
};
globalThis.canvas = { grid: { size: 100 }, scene: { grid: { type: 1, size: 100, distance: 1 } } };
globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };
globalThis.Hooks = { on() {}, callAll() {} };
globalThis.fromUuid = async uuid => { onFromUuid?.(uuid); return documents.get(uuid) ?? null; };

const { executeMovementTransaction } = await import("../scripts/combat/movement-service.js");
const { configureTurnActionIntegration } = await import("../scripts/combat/turn-system.js");
configureTurnActionIntegration(game.mtrol.actions);
const { transactionCoordinator } = await import("../scripts/runtime/runtime-foundation.js");
const { getReceiptFromRuntime } = await import("../scripts/runtime/receipt-store.js");
const { authorityService } = await import("../scripts/core/authority-service.js");

const loseAuthority = () => { users.get("a-gm").active = true; };
const restoreAuthority = () => { users.get("a-gm").active = false; };

function fixture() {
  restoreAuthority();
  onFromUuid = null;
  const actor = { id: `actor-${++id}`, uuid: `Actor.actor-${id}`, ownership: { owner: 3 },
    testUserPermission(user) { return user?.id === "owner" || user?.isGM; } };
  documents.set(actor.uuid, actor);
  const combatId = `combat-r6m-${++id}`;
  const first = {
    id: `combatant-${++id}`, actor,
    flags: { mtrol: { turnState: { combatId, round: 1, turn: 0, baseMovementRemaining: 1,
      extraMovementRemaining: 1, movementSpent: 0, actionConsumed: false } } },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async setFlag(scope, key, value) { this.flags[scope] ??= {}; this.flags[scope][key] = structuredClone(value); return value; }
  };
  const combatants = new Combatants(first);
  const combat = {
    id: combatId, uuid: `Combat.${combatId}`, started: true, round: 1, turn: 0,
    combatant: first, combatants, turns: combatants, flags: { mtrol: {} },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async update(changes) {
      if (Object.hasOwn(changes, "flags.mtrol.runtime")) {
        this.flags.mtrol.runtime = structuredClone(changes["flags.mtrol.runtime"]);
      }
      return this;
    }
  };
  const token = {
    id: `token-${++id}`, uuid: `Scene.scene.Token.token-${id}`, actor,
    parent: { grid: { type: 1, size: 100, distance: 1 } }, x: 0, y: 0, updateCalls: [], onUpdate: null,
    async update(changes, options = {}) {
      this.updateCalls.push({ changes: structuredClone(changes), options: structuredClone(options) });
      Object.assign(this, changes);
      this.onUpdate?.();
      return this;
    }
  };
  documents.set(token.uuid, token);
  game.combat = combat;
  game.combats.set(combat.id, combat);
  return { first, combat, token };
}

function payloadFor(fx, transactionId) {
  const from = { x: 0, y: 0 };
  const to = { x: 100, y: 0 };
  return { transactionId, source: "TURN", combatId: fx.combat.id, combatantId: fx.first.id,
    tokenUuid: fx.token.uuid, from, to,
    movement: { transactionId, source: "TURN", combatId: fx.combat.id, combatantId: fx.first.id,
      round: 1, turn: 0, from, to } };
}

async function seedApplying(fx, payload) {
  const store = transactionCoordinator.combatReceiptStore;
  await store.begin(fx.combat, payload.transactionId, { command: "movement.commit" });
  await store.transition(fx.combat, payload.transactionId, "prepared", {
    combatId: fx.combat.id, combatantId: fx.first.id, tokenUuid: fx.token.uuid, source: "TURN",
    from: payload.from, to: payload.to, requestingUserId: "owner"
  });
  await store.transition(fx.combat, payload.transactionId, "applying", {
    prepared: { source: "TURN", from: payload.from, to: payload.to, measuredDistance: 1,
      movementBefore: 2, movementAfter: 1, stateId: null, pendingActionId: null, combatantId: fx.first.id },
    checkpoints: { "position-applied": { at: Date.now() } }
  });
}

const receiptOf = (fx, transactionId) => getReceiptFromRuntime(fx.combat.flags.mtrol.runtime, transactionId);
const isStale = error => error?.name === "AuthorityBoundaryError" && error?.reasonCode === "AUTHORITY_CONTEXT_STALE";

test("R6-M1: pérdida durante la resolución del Token (fromUuid) no ejecuta token.update ni consumo", async () => {
  const fx = fixture();
  const payload = payloadFor(fx, "movement:r6-m1");
  await seedApplying(fx, payload);
  const authorityContext = authorityService.createWriteContext();
  onFromUuid = uuid => { if (uuid === fx.token.uuid) loseAuthority(); };
  // Tras la pérdida este cliente ya no es Primary: el chequeo de entrada lo rechaza
  // o el guard del reconcile lo detiene; en ningún caso hay efectos.
  await assert.rejects(executeMovementTransaction(payload, { requestingUserId: "owner", authorityContext }));
  assert.equal(fx.token.updateCalls.length, 0, "sin token.update tras la pérdida");
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 0, "sin consumo tras la pérdida");
  assert.equal(receiptOf(fx, payload.transactionId).status, "applying", "receipt intacto");
});

test("R6-M2: pérdida durante token.update del reconcile-both no inicia el consumo", async () => {
  const fx = fixture();
  const payload = payloadFor(fx, "movement:r6-m2");
  await seedApplying(fx, payload);
  const authorityContext = authorityService.createWriteContext();
  fx.token.onUpdate = () => loseAuthority();
  await assert.rejects(
    executeMovementTransaction(payload, { requestingUserId: "owner", authorityContext }),
    isStale
  );
  assert.equal(fx.token.updateCalls.length, 1, "el token.update ya enviado no se deshace");
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 0, "el consumo no se inicia tras la pérdida");
  assert.equal(fx.first.flags.mtrol.turnState.baseMovementRemaining, 1);
  assert.equal(receiptOf(fx, payload.transactionId).status, "applying", "receipt intacto, sin recovery-required");
});

test("R6-M3: el Primary siguiente recupera el receipt intacto sin doble movimiento ni doble consumo", async () => {
  const fx = fixture();
  const payload = payloadFor(fx, "movement:r6-m3");
  await seedApplying(fx, payload);
  const stale = authorityService.createWriteContext();
  fx.token.onUpdate = () => loseAuthority();
  await assert.rejects(executeMovementTransaction(payload, { requestingUserId: "owner", authorityContext: stale }), isStale);
  fx.token.onUpdate = null;
  // Nueva primacía legítima para este cliente (el GM de id menor se desconecta).
  restoreAuthority();
  const fresh = authorityService.createWriteContext();
  const result = await executeMovementTransaction(payload, { requestingUserId: "owner", authorityContext: fresh });
  assert.equal(result.result.reconciled, "consumption-completed");
  assert.equal(fx.token.updateCalls.length, 1, "no se repite el token.update");
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 1, "consumo exactamente una vez");
  assert.equal(receiptOf(fx, payload.transactionId).status, "completed");
});

test("R6-M4: sin contexto de recovery el reconcile legítimo no cambia", async () => {
  const fx = fixture();
  const payload = payloadFor(fx, "movement:r6-m4");
  await seedApplying(fx, payload);
  const result = await executeMovementTransaction(payload, { requestingUserId: "owner" });
  assert.equal(result.result.reconciled, "position-and-consumption-completed");
  assert.equal(fx.token.updateCalls.length, 1);
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 1);
});
