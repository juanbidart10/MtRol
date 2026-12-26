import test from "node:test";
import assert from "node:assert/strict";

const warnings = [];
class UserCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
}
const users = new UserCollection([
  ["gm", { id: "gm", isGM: true, active: true }],
  ["owner-a", { id: "owner-a", isGM: false, active: true }],
  ["owner-b", { id: "owner-b", isGM: false, active: true }]
]);

globalThis.game = {
  user: users.get("gm"),
  users,
  combat: null,
  mtrol: { actions: {} }
};
globalThis.ui = { notifications: { warn: message => warnings.push(message) } };
globalThis.Hooks = { on() {}, callAll() {} };
globalThis.canvas = { grid: { size: 100 }, scene: { grid: { size: 100, distance: 1 } } };

const documents = new Map();
globalThis.fromUuid = async uuid => documents.get(uuid) ?? null;

let reactiveOpposition = null;
let reactionMovement = null;
game.mtrol.actions.getPendingOppositionForActor = actor =>
  reactiveOpposition && (
    reactiveOpposition.targetActorId === actor?.id ||
    reactiveOpposition.targetActorUuid === actor?.uuid
  ) ? reactiveOpposition : null;
game.mtrol.actions.getReactionMovementForActor = actor =>
  reactionMovement?.actorUuid === actor?.uuid ? reactionMovement : null;

const {
  applyCanonicalMovementGrantAuthoritative,
  canMove,
  canPrepare,
  completeResolvedTurnAction,
  configureTurnActionIntegration,
  consumePreparation,
  getActionGuard,
  getAttributeFollowUpTargetGuard,
  getAvailableMovement,
  getCombatantTurnState,
  getGrantedMovement,
  getPreparation,
  getPrepareGuard,
  getTurnResolutionState,
  prepare,
  setPreparation,
  startCombatantTurnAuthoritative,
  turnSocketOperations,
  validateTurnMovement
} = await import("../scripts/combat/turn-system.js");

configureTurnActionIntegration({
  getPendingOppositionForActor: game.mtrol.actions.getPendingOppositionForActor,
  getReactionMovementForActor: game.mtrol.actions.getReactionMovementForActor
});

class Combatants extends Array {
  get(id) { return this.find(value => value.id === id) ?? null; }
}

function actor(id, ownerId) {
  const items = new Map();
  const value = {
    id,
    uuid: `Actor.${id}`,
    items,
    system: { identidad: { classId: "guerrero" } },
    flags: { mtrol: {} },
    ownership: { [ownerId]: 3 },
    testUserPermission(user) { return user.id === ownerId || user.isGM; },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async update(changes) {
      for (const [path, next] of Object.entries(changes)) {
        const [, scope, key] = path.split(".");
        this.flags[scope] ??= {};
        this.flags[scope][key] = structuredClone(next);
      }
      return this;
    }
  };
  documents.set(value.uuid, value);
  return value;
}

function item(owner, id, actionType, cooldown = 0) {
  const value = {
    id,
    uuid: `${owner.uuid}.Item.${id}`,
    type: "competencia",
    name: id,
    system: { actionType, cooldown },
    flags: {},
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async setFlag(scope, key, data) {
      this.flags[scope] ??= {};
      this.flags[scope][key] = structuredClone(data);
      return data;
    }
  };
  owner.items.set(id, value);
  documents.set(value.uuid, value);
  return value;
}

function combatant(id, owner, turn) {
  return {
    id,
    actor: owner,
    flags: { mtrol: { turnState: {
      combatId: "combat",
      round: 1,
      turn,
      baseMovementRemaining: 1,
      extraMovementRemaining: 0,
      actionConsumed: false
    } } },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async setFlag(scope, key, data) {
      this.flags[scope] ??= {};
      this.flags[scope][key] = structuredClone(data);
      return data;
    }
  };
}

function scenario() {
  reactiveOpposition = null;
  reactionMovement = null;
  const attacker = actor(`attacker-${Math.random()}`, "owner-a");
  const defender = actor(`defender-${Math.random()}`, "owner-b");
  const scenarioId = Math.random().toString(36).slice(2);
  const first = combatant(`first-${scenarioId}`, attacker, 0);
  const second = combatant(`second-${scenarioId}`, defender, 1);
  const combatants = new Combatants(first, second);
  const combat = {
    id: "combat",
    started: true,
    round: 1,
    turn: 0,
    combatant: first,
    combatants,
    turns: combatants,
    nextTurnCalls: 0,
    async nextTurn() { this.nextTurnCalls++; }
  };
  game.combat = combat;
  return { attacker, defender, first, second, combat };
}


// TURN-EXPIRED-01: la limpieza de oposiciones vencidas (10 min) cerraba el turno con el
// resolutionId viejo. Si el atacante volvió a estar en turno, ya consumió su acción y no le
// queda movimiento ni resolución pendiente, ese cierre tardío avanzaba un turno que no le
// correspondía. Con requirePendingResolution sólo cierra si esa resolución sigue pendiente.
function laterTurnOfAttacker() {
  const ctx = scenario();
  ctx.combat.round = 2;
  ctx.first.flags.mtrol.turnState = {
    combatId: "combat", round: 2, turn: 0,
    baseMovementRemaining: 0, extraMovementRemaining: 0, actionConsumed: true
  };
  return ctx;
}

test("TURN-EXPIRED-01 · el cierre vencido no avanza un turno posterior del atacante", async () => {
  const { attacker, combat } = laterTurnOfAttacker();
  const result = await turnSocketOperations.completeResolvedTurnActionAuthoritative({
    actorUuid: attacker.uuid,
    resolutionId: "opposition-old",
    completionId: "opposition-expired:opposition-old",
    requirePendingResolution: true
  }, { requestingUserId: "gm" });
  assert.equal(combat.nextTurnCalls, 0);
  assert.equal(result.advanced, false);
  assert.equal(result.reason, "resolution-not-pending");
});

test("TURN-EXPIRED-01 · el cierre vencido sí cierra el turno que sigue esperando esa resolución", async () => {
  const { attacker, first, combat } = laterTurnOfAttacker();
  first.flags.mtrol.turnResolution = {
    ids: ["opposition-live"], actorUuid: attacker.uuid, combatId: "combat", round: 2, turn: 0, pending: true
  };
  await turnSocketOperations.completeResolvedTurnActionAuthoritative({
    actorUuid: attacker.uuid,
    resolutionId: "opposition-live",
    completionId: "opposition-expired:opposition-live",
    requirePendingResolution: true
  }, { requestingUserId: "gm" });
  assert.equal(combat.nextTurnCalls, 1);
});

test("TURN-EXPIRED-01 · sin la opción, el cierre normal conserva su comportamiento", async () => {
  const { attacker, combat } = laterTurnOfAttacker();
  await turnSocketOperations.completeResolvedTurnActionAuthoritative({
    actorUuid: attacker.uuid, completionId: "normal-close"
  }, { requestingUserId: "gm" });
  assert.equal(combat.nextTurnCalls, 1);
});

test("TURN-EXPIRED-01 · la limpieza de oposiciones vencidas pide requirePendingResolution", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../scripts/actions/action-engine.js", import.meta.url), "utf8");
  const block = source.slice(source.indexOf("async function cleanupExpiredPendingActions"), source.indexOf("export function receivePendingActionSync"));
  assert.match(block, /completionId: `opposition-expired:\$\{pendingAction\.id\}`,\s*requirePendingResolution: true/);
});

test("TURN-EXPIRED-01 · el cierre vencido con la acción nueva sin usar no avanza ni lanza", async () => {
  const { attacker, first, combat } = laterTurnOfAttacker();
  first.flags.mtrol.turnState.actionConsumed = false;
  first.flags.mtrol.turnState.baseMovementRemaining = 1;
  const result = await turnSocketOperations.completeResolvedTurnActionAuthoritative({
    actorUuid: attacker.uuid,
    resolutionId: "opposition-old",
    completionId: "opposition-expired:opposition-old",
    requirePendingResolution: true
  }, { requestingUserId: "gm" });
  assert.equal(result.reason, "resolution-not-pending");
  assert.equal(combat.nextTurnCalls, 0);
});

test("TURN-EXPIRED-01 · el pedido al Primary GM transmite requirePendingResolution", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../scripts/combat/turn-system.js", import.meta.url), "utf8");
  assert.match(source, /requestPrimaryGM\("mtrolCompleteTurnAction", \{[^}]*requirePendingResolution: options\.requirePendingResolution === true/);
});

test("TURN-EXPIRED-01 · cerrar una Esquiva tardía no avanza un turno posterior del atacante", async t => {
  const { actions, combat, openOpposition, runtime, state, turn, users } = await import("./helpers/opposition-response-fixture.mjs");
  const previousCombat = game.combat;
  t.after(() => { game.combat = previousCombat; });
  game.combat = combat;
  const f = await openOpposition(t);
  state.rolls = [20];
  await f.respond("r1", { item: f.dodge });
  assert.equal(runtime().pendingActions[f.id].reactionMovement?.status, "available");
  // El GM pasa el turno a mano; vuelve a ser del atacante en la ronda siguiente y ya actuó.
  combat.round = 2;
  await turn.startCombatantTurnAuthoritative(f.combatant, turn.getTurnContext(combat));
  Object.assign(f.combatant.flags.mtrol.turnState, { actionConsumed: true, baseMovementRemaining: 0, extraMovementRemaining: 0 });
  const before = combat.nextTurnCalls;
  await actions.completeReactionMovementAuthoritative(f.id, { requestingUserId: users.gm.id });
  assert.equal(runtime().pendingActions[f.id].reactionMovement?.status, "skipped");
  assert.equal(combat.nextTurnCalls, before, "no se adelanta el turno nuevo del atacante");
});
