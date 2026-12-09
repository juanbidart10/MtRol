// DND-01 R7 (A5) — fault injection de autoridad en consumo/renuncia de movimiento.
// El relevo es real (se activa un GM de id menor y el contexto firmado caduca) y
// se inyecta en esperas asincrónicas internas. Ninguna escritura nueva debe
// iniciarse desde el contexto caducado; el Primary vigente completa sin duplicar.
import test from "node:test";
import assert from "node:assert/strict";
import { createAuthorityFaultInjector } from "./helpers/authority-fault-injection.mjs";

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
let reactionCalls = [];

globalThis.foundry = { utils: {
  deepClone: value => value === undefined ? undefined : structuredClone(value),
  randomID: () => `r7m-${++id}`
} };
globalThis.CONST = { GRID_TYPES: { SQUARE: 1 } };
globalThis.game = {
  user: users.get("gm"), users, combat: null, combats: new Map(),
  mtrol: { actions: {
    getPendingOppositionForActor: () => null,
    getReactionMovementForActor: () => null,
    async completeReactionMovementAuthoritative(pendingActionId, payload, options = {}) {
      reactionCalls.push({ pendingActionId, payload, options });
      return { pendingActionId, cost: payload.cost };
    }
  } }
};
globalThis.canvas = { grid: { size: 100 }, scene: { grid: { type: 1, size: 100, distance: 1 } } };
globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };
globalThis.Hooks = { on() {}, callAll() {} };
globalThis.fromUuid = async uuid => { onFromUuid?.(uuid); return documents.get(uuid) ?? null; };

const {
  executeMovementRenounceTransaction,
  executeMovementTransaction,
  recoverMovementTransactions
} = await import("../scripts/combat/movement-service.js");
const {
  configureTurnActionIntegration,
  applyMovementConsumptionAuthoritative
} = await import("../scripts/combat/turn-system.js");
configureTurnActionIntegration(game.mtrol.actions);
const { transactionCoordinator } = await import("../scripts/runtime/runtime-foundation.js");
const { getReceiptFromRuntime } = await import("../scripts/runtime/receipt-store.js");
const { authorityService } = await import("../scripts/core/authority-service.js");
const { AuthorityScope, isAuthorityLoss } = await import("../scripts/runtime/authority-boundary.js");

const injector = createAuthorityFaultInjector({ users });
const uninstall = injector.install();
test.after(() => uninstall());

function fixture() {
  injector.reset();
  onFromUuid = null;
  reactionCalls = [];
  const actor = { id: `actor-${++id}`, uuid: `Actor.actor-${id}`, ownership: { owner: 3 },
    testUserPermission(user) { return user?.id === "owner" || user?.isGM; } };
  documents.set(actor.uuid, actor);
  const other = { id: `actor-${++id}`, uuid: `Actor.actor-${id}`, ownership: {}, testUserPermission(user) { return user?.isGM; } };
  documents.set(other.uuid, other);
  const combatId = `combat-r7m-${++id}`;
  const combatant = (owner, turn) => ({
    id: `combatant-${++id}`, actor: owner, setFlagCalls: [], onSetFlag: null,
    flags: { mtrol: { turnState: { combatId, round: 1, turn, baseMovementRemaining: 1,
      extraMovementRemaining: 1, movementSpent: 0, actionConsumed: false } } },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async setFlag(scope, key, value) {
      this.setFlagCalls.push({ key, value: structuredClone(value), afterRelay: injector.relayed });
      this.flags[scope] ??= {}; this.flags[scope][key] = structuredClone(value);
      this.onSetFlag?.(key, value);
      return value;
    }
  });
  const first = combatant(actor, 0);
  const second = combatant(other, 1);
  const combatants = new Combatants(first, second);
  const combat = {
    id: combatId, uuid: `Combat.${combatId}`, started: true, round: 1, turn: 0,
    combatant: first, combatants, turns: combatants, flags: { mtrol: {} }, nextTurnCalls: 0, onUpdate: null,
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async update(changes) {
      if (Object.hasOwn(changes, "flags.mtrol.runtime")) {
        this.flags.mtrol.runtime = structuredClone(changes["flags.mtrol.runtime"]);
      }
      this.onUpdate?.(changes);
      return this;
    },
    async nextTurn() { this.nextTurnCalls += 1; this.turn = 1; this.combatant = second; }
  };
  const token = {
    id: `token-${++id}`, uuid: `Scene.scene.Token.token-${id}`, actor,
    parent: { grid: { type: 1, size: 100, distance: 1 } }, x: 0, y: 0, updateCalls: [], onUpdate: null,
    async update(changes, options = {}) {
      this.updateCalls.push({ changes: structuredClone(changes), options: structuredClone(options), afterRelay: injector.relayed });
      Object.assign(this, changes);
      this.onUpdate?.();
      return this;
    }
  };
  documents.set(token.uuid, token);
  game.combat = combat;
  game.combats.set(combat.id, combat);
  return { actor, other, first, second, combat, token };
}

function payloadFor(fx, transactionId, source = "TURN") {
  const from = { x: 0, y: 0 };
  const to = { x: 100, y: 0 };
  return { transactionId, source, combatId: fx.combat.id, combatantId: fx.first.id,
    tokenUuid: fx.token.uuid, from, to,
    movement: { transactionId, source, combatId: fx.combat.id, combatantId: fx.first.id,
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

function grant(fx, movementId) {
  fx.first.flags.mtrol.grantedMovement = {
    id: movementId, status: "available", combatId: fx.combat.id, sourceCombatantId: fx.first.id,
    targetActorUuid: fx.actor.uuid, round: 1, turn: 0, remaining: 2, spent: 0
  };
}

const receiptOf = (fx, transactionId) => getReceiptFromRuntime(fx.combat.flags.mtrol.runtime, transactionId);
const turnStateWritesAfterRelay = fx => fx.first.setFlagCalls.filter(call => call.afterRelay);
// Relevo en la próxima resolución interna del Token (fromUuid dentro del consumo).
const relayOnNextTokenFromUuid = fx => { onFromUuid = injector.at(uuid => uuid === fx.token.uuid); };

test("R7-M1 (sonda Codex): token.update con autoridad vigente, relevo durante el fromUuid interno del consumo; el GM anterior no escribe turnState", async () => {
  const fx = fixture();
  const payload = payloadFor(fx, "movement:r7-m1");
  await seedApplying(fx, payload);
  const authorityContext = authorityService.createWriteContext();
  fx.token.onUpdate = () => relayOnNextTokenFromUuid(fx);
  await assert.rejects(executeMovementTransaction(payload, { requestingUserId: "owner", authorityContext }), isAuthorityLoss);
  assert.equal(injector.relayed, true, "el relevo ocurrió dentro de applyMovementConsumptionAuthoritative");
  assert.equal(fx.token.updateCalls.length, 1, "el token.update enviado con autoridad vigente se conserva");
  assert.equal(fx.token.updateCalls[0].afterRelay, false);
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 0, "sin consumo desde el contexto caducado");
  assert.deepEqual(turnStateWritesAfterRelay(fx), [], "cero escrituras de turnState tras el relevo");
  assert.equal(receiptOf(fx, payload.transactionId).status, "applying", "receipt intacto para el Primary siguiente");
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.ok(injector.rejected().some(entry => entry.label === "turnState:setFlag"), "rechazo en la frontera efectiva");
});

test("R7-M2: el Primary vigente recupera la sonda Codex sin duplicar movimiento ni consumo", async () => {
  const fx = fixture();
  const payload = payloadFor(fx, "movement:r7-m2");
  await seedApplying(fx, payload);
  const stale = authorityService.createWriteContext();
  fx.token.onUpdate = () => relayOnNextTokenFromUuid(fx);
  await assert.rejects(executeMovementTransaction(payload, { requestingUserId: "owner", authorityContext: stale }), isAuthorityLoss);
  fx.token.onUpdate = null;
  onFromUuid = null;
  injector.restore();
  const fresh = authorityService.createWriteContext();
  const recovered = await recoverMovementTransactions(fx.combat, { authorityContext: fresh });
  assert.deepEqual(recovered.recoveredIds, [payload.transactionId]);
  assert.equal(fx.token.updateCalls.length, 1, "no se repite el token.update");
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 1, "consumo exactamente una vez");
  assert.equal(receiptOf(fx, payload.transactionId).status, "completed", "evidencia persistida");
});

test("R7-M3: operación viva sin contexto heredado; relevo durante el fromUuid del consumo no escribe turnState", async () => {
  const fx = fixture();
  fx.token.x = 100;
  const payload = payloadFor(fx, "movement:r7-m3");
  fx.combat.onUpdate = () => {
    const receipt = receiptOf(fx, payload.transactionId);
    if (receipt?.checkpoints?.["position-applied"] && !onFromUuid) relayOnNextTokenFromUuid(fx);
  };
  await assert.rejects(executeMovementTransaction(payload, { requestingUserId: "owner" }), isAuthorityLoss);
  assert.equal(injector.relayed, true);
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 0);
  assert.deepEqual(turnStateWritesAfterRelay(fx), []);
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.notEqual(receiptOf(fx, payload.transactionId).status, "completed");
  assert.equal(fx.token.updateCalls.length, 0, "sin rollback de posición desde el contexto caducado");
  // El Primary vigente retoma: posición ya aplicada, consumo una sola vez.
  fx.combat.onUpdate = null;
  onFromUuid = null;
  injector.restore();
  await recoverMovementTransactions(fx.combat, { authorityContext: authorityService.createWriteContext() });
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 1);
  assert.equal(fx.token.updateCalls.length, 0);
  assert.equal(receiptOf(fx, payload.transactionId).status, "completed");
});

test("R7-M4: renuncia; relevo durante la resolución del Actor no cierra la concesión ni avanza; el Primary vigente completa una vez", async () => {
  const fx = fixture();
  grant(fx, "grant:r7-m4");
  const payload = { transactionId: "movement-renounce:r7-m4", combatId: fx.combat.id, movementId: "grant:r7-m4", reason: "skipped" };
  onFromUuid = injector.at(uuid => uuid === fx.actor.uuid);
  await assert.rejects(executeMovementRenounceTransaction(payload, { requestingUserId: "owner" }), isAuthorityLoss);
  assert.equal(injector.relayed, true);
  assert.equal(fx.first.flags.mtrol.grantedMovement?.id, "grant:r7-m4", "concesión intacta");
  assert.equal(fx.combat.nextTurnCalls, 0);
  assert.deepEqual(turnStateWritesAfterRelay(fx), []);
  assert.deepEqual(injector.startedAfterRelay(), []);
  onFromUuid = null;
  injector.restore();
  await recoverMovementTransactions(fx.combat, { authorityContext: authorityService.createWriteContext() });
  assert.equal(fx.first.flags.mtrol.grantedMovement, null);
  assert.equal(fx.combat.nextTurnCalls, 1, "avance exactamente una vez");
  assert.equal(receiptOf(fx, payload.transactionId).status, "completed");
});

test("R7-M5: relevo tras cerrar el ledger y antes del avance; el GM anterior no marca turnAdvance ni llama nextTurn", async () => {
  const fx = fixture();
  grant(fx, "grant:r7-m5");
  const payload = { transactionId: "movement-renounce:r7-m5", combatId: fx.combat.id, movementId: "grant:r7-m5", reason: "skipped" };
  fx.first.onSetFlag = key => { if (key === "grantedMovement") injector.relay(); };
  await assert.rejects(executeMovementRenounceTransaction(payload, { requestingUserId: "owner" }), isAuthorityLoss);
  assert.equal(fx.first.flags.mtrol.grantedMovement, null, "el ledger enviado con autoridad vigente se conserva");
  assert.equal(fx.combat.nextTurnCalls, 0, "sin nextTurn desde el contexto caducado");
  assert.deepEqual(turnStateWritesAfterRelay(fx), [], "sin turnAdvance tras el relevo");
  assert.deepEqual(injector.startedAfterRelay(), []);
  fx.first.onSetFlag = null;
  injector.restore();
  await recoverMovementTransactions(fx.combat, { authorityContext: authorityService.createWriteContext() });
  assert.equal(fx.combat.nextTurnCalls, 1, "el Primary vigente avanza exactamente una vez");
  assert.equal(receiptOf(fx, payload.transactionId).status, "completed");
});

test("R7-M6: movimiento reactivo; el scope viaja a completeReactionMovementAuthoritative y el relevo previo lo detiene", async () => {
  const fx = fixture();
  await applyMovementConsumptionAuthoritative({
    tokenUuid: fx.token.uuid, source: "REACTION", movement: { pendingActionId: "reaction:r7", cost: 1 }
  }, { requestingUserId: "owner" });
  assert.equal(reactionCalls.length, 1);
  assert.ok(reactionCalls[0].options.authority instanceof AuthorityScope, "el scope autoritativo llega al motor de acciones");
  reactionCalls = [];
  const authority = new AuthorityScope(authorityService.createWriteContext());
  relayOnNextTokenFromUuid(fx);
  await assert.rejects(applyMovementConsumptionAuthoritative({
    tokenUuid: fx.token.uuid, source: "REACTION", movement: { pendingActionId: "reaction:r7", cost: 1 }
  }, { requestingUserId: "owner", authority }), isAuthorityLoss);
  assert.equal(reactionCalls.length, 0, "sin cierre reactivo desde el contexto caducado");
});

test("R7-M7: movimiento ordinario sin contexto heredado intacto (scope vivo, una escritura por frontera)", async () => {
  const fx = fixture();
  fx.token.x = 100;
  const payload = payloadFor(fx, "movement:r7-m7");
  const result = await executeMovementTransaction(payload, { requestingUserId: "owner" });
  assert.equal(result.ok, true);
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 1);
  assert.equal(receiptOf(fx, payload.transactionId).status, "completed");
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.ok(injector.startedBeforeRelay().some(entry => entry.label === "turnState:setFlag" && entry.origin === "live"));
});

test("R7-M8: una ruta autoritativa sin scope no escribe en silencio cuando el cliente no es Primary", async () => {
  const fx = fixture();
  injector.relay();
  await assert.rejects(applyMovementConsumptionAuthoritative({
    tokenUuid: fx.token.uuid, source: "TURN", movement: { combatId: fx.combat.id, combatantId: fx.first.id, round: 1, turn: 0, cost: 1 }
  }, { requestingUserId: "owner" }), isAuthorityLoss);
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 0);
  assert.deepEqual(fx.first.setFlagCalls, []);
});
