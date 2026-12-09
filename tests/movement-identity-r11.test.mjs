// R11 (Codex runtime @5fb050f): una solicitud ordinaria autorizada de P1 generaba
// dos recibos (MOV-02) y ambos vencían en POSITION_SYNC_TIMEOUT con
// document.x=900 / _source.x=800 y movementSpent=0 (MOV-03).
// MOV-02: el socket de P1 viajaba con un transactionId aleatorio del envelope
// (requestPrimaryGM) distinto de movement.transactionId, que el hook updateToken
// del Primary ya estaba ejecutando: dos operaciones lógicas para un gesto.
// MOV-03: en Foundry v13+/v14 los valores preparados x/y del TokenDocument están
// animados; la posición persistida (autoritativa) es `_source`. La espera y el
// rollback comparaban el valor animado.
import test from "node:test";
import assert from "node:assert/strict";

class UserCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
}

class Combatants extends Array {
  get(id) { return this.find(value => value.id === id) ?? null; }
}

const users = new UserCollection([
  ["gm", { id: "gm", isGM: true, active: true }],
  ["owner", { id: "owner", isGM: false, active: true }]
]);
const documents = new Map();
const warnings = [];
let id = 0;
let reactionMovement = null;

globalThis.foundry = { utils: {
  deepClone: value => value === undefined ? undefined : structuredClone(value),
  randomID: () => `test-${++id}`
} };
globalThis.CONST = { GRID_TYPES: { SQUARE: 1 } };
globalThis.game = {
  user: users.get("gm"),
  users,
  combat: null,
  combats: new Map(),
  mtrol: { actions: {
    getPendingOppositionForActor: () => null,
    getReactionMovementForActor: actor => reactionMovement?.actorUuid === actor?.uuid ? reactionMovement : null,
    async completeReactionMovementAuthoritative(pendingActionId, payload) {
      if (reactionMovement?.pendingActionId !== pendingActionId) return null;
      reactionMovement = null;
      return { pendingActionId, ...payload };
    }
  } }
};
globalThis.canvas = { grid: { size: 100 }, scene: { grid: { type: 1, size: 100, distance: 1 } } };
globalThis.ui = { notifications: { warn: message => warnings.push(message), error() {} } };
globalThis.Hooks = { on() {}, callAll() {} };
globalThis.fromUuid = async uuid => documents.get(uuid) ?? null;

const {
  executeMovementRenounceTransaction,
  executeMovementTransaction,
  recoverMovementTransactions
} = await import("../scripts/combat/movement-service.js");
const {
  commitTurnMovement,
  configureTurnActionIntegration,
  getAvailableMovement,
  validateTurnMovement
} = await import("../scripts/combat/turn-system.js");
configureTurnActionIntegration(game.mtrol.actions);
const { transactionCoordinator } = await import("../scripts/runtime/runtime-foundation.js");
const { dispatchTransactionSocketCommand } = await import("../scripts/runtime/transaction-commands.js");
const { handleSocketResponse } = await import("../scripts/core/socket-requests.js");
const { getReceiptFromRuntime } = await import("../scripts/runtime/receipt-store.js");
function makeActor() {
  const actor = {
    id: `actor-${++id}`,
    uuid: `Actor.actor-${id}`,
    ownership: { owner: 3 },
    testUserPermission(user) { return user?.id === "owner" || user?.isGM; }
  };
  documents.set(actor.uuid, actor);
  return actor;
}

function makeCombatant(actor, combatId, turn = 0) {
  return {
    id: `combatant-${++id}`,
    actor,
    flags: { mtrol: { turnState: {
      combatId,
      round: 1,
      turn,
      baseMovementRemaining: 1,
      extraMovementRemaining: 1,
      movementSpent: 0,
      actionConsumed: false
    } } },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async setFlag(scope, key, value) {
      this.flags[scope] ??= {};
      this.flags[scope][key] = structuredClone(value);
      return value;
    }
  };
}

function fixture() {
  reactionMovement = null;
  const actor = makeActor();
  const other = makeActor();
  const combatId = `combat-${++id}`;
  const first = makeCombatant(actor, combatId, 0);
  const second = makeCombatant(other, combatId, 1);
  const combatants = new Combatants(first, second);
  const combat = {
    id: combatId,
    uuid: `Combat.${combatId}`,
    started: true,
    round: 1,
    turn: 0,
    combatant: first,
    combatants,
    turns: combatants,
    flags: { mtrol: {} },
    nextTurnCalls: 0,
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async update(changes) {
      if (Object.hasOwn(changes, "flags.mtrol.runtime")) {
        this.flags.mtrol.runtime = structuredClone(changes["flags.mtrol.runtime"]);
      }
      return this;
    },
    async nextTurn() {
      this.nextTurnCalls += 1;
      this.turn = 1;
      this.combatant = second;
    }
  };
  const token = {
    id: `token-${++id}`,
    uuid: `Scene.scene.Token.token-${id}`,
    actor,
    parent: { grid: { type: 1, size: 100, distance: 1 } },
    x: 0,
    y: 0,
    updateCalls: [],
    async update(changes, options = {}) {
      this.updateCalls.push({ changes: structuredClone(changes), options: structuredClone(options) });
      Object.assign(this, changes);
      return this;
    }
  };
  documents.set(token.uuid, token);
  game.combat = combat;
  game.combats.set(combat.id, combat);
  return { actor, other, first, second, combat, token };
}

function movementPayload(fx, transactionId, from = { x: 0, y: 0 }, to = { x: 100, y: 0 }) {
  return {
    transactionId,
    source: "TURN",
    combatId: fx.combat.id,
    combatantId: fx.first.id,
    tokenUuid: fx.token.uuid,
    from,
    to,
    movement: {
      transactionId,
      source: "TURN",
      combatId: fx.combat.id,
      combatantId: fx.first.id,
      round: 1,
      turn: 0,
      from,
      to
    }
  };
}


const emitted = [];
game.socket = { emit: (_channel, data) => emitted.push(structuredClone(data)), on() {} };

function receiptsOf(fx) {
  return Object.values(fx.combat.flags.mtrol.runtime?.receipts ?? {}).filter(r => r?.command === "movement.commit");
}

test("MOV-02-1 el socket de P1 transporta la identidad lógica del movimiento", async () => {
  const fx = fixture();
  const options = {};
  assert.equal(validateTurnMovement(fx.token, { x: 100 }, options, "owner"), true);
  fx.token.x = 100;
  emitted.length = 0;
  game.user = users.get("owner");
  try {
    const pending = commitTurnMovement(fx.token, options, "owner", { x: 100 });
    await new Promise(done => setImmediate(done));
    const request = emitted.find(data => data.action === "mtrolCommitTurnMovement");
    assert.ok(request, "P1 envía la solicitud al Primary");
    // Responder siempre (también en RED) para no dejar el timeout del socket vivo.
    handleSocketResponse({ action: "mtrolSocketResponse", targetUserId: "owner", requestId: request.requestId,
      ok: true, result: { commandResult: { ok: true } } });
    await pending;
    assert.equal(request.transactionId, options.mtrolTurnMovement.transactionId);
  } finally {
    game.user = users.get("gm");
  }
});

test("MOV-02-2 hook del Primary + socket de P1 (envelope legado distinto): una operación, un consumo", async () => {
  const fx = fixture();
  const options = {};
  assert.equal(validateTurnMovement(fx.token, { x: 100 }, options, "owner"), true);
  fx.token.x = 100;
  const movement = options.mtrolTurnMovement;
  // Primary: updateToken con metadata.
  await commitTurnMovement(fx.token, options, "owner", { x: 100 });
  // Primary: socket de P1 con el envelope aleatorio que generaba requestPrimaryGM.
  const response = await dispatchTransactionSocketCommand({
    action: "mtrolCommitTurnMovement",
    requestId: "req-1",
    transactionId: "random-envelope-id",
    combatId: fx.combat.id,
    requestingUserId: "owner",
    payload: { tokenUuid: fx.token.uuid, movement }
  });
  assert.notEqual(response?.result?.commandResult?.ok, false);
  const receipts = receiptsOf(fx);
  assert.deepEqual(receipts.map(r => r.transactionId), [movement.transactionId]);
  assert.equal(receipts[0].status, "completed");
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 1);
  assert.equal(fx.first.flags.mtrol.turnState.baseMovementRemaining, 0);
  assert.equal(fx.first.flags.mtrol.turnState.extraMovementRemaining, 1);
});

test("MOV-02-3 socket y hook concurrentes con la misma identidad se unen en una sola aplicación", async () => {
  const fx = fixture();
  const options = {};
  assert.equal(validateTurnMovement(fx.token, { x: 100 }, options, "owner"), true);
  fx.token.x = 100;
  const movement = options.mtrolTurnMovement;
  await Promise.all([
    commitTurnMovement(fx.token, options, "owner", { x: 100 }),
    dispatchTransactionSocketCommand({
      action: "mtrolCommitTurnMovement", requestId: "req-2", transactionId: movement.transactionId,
      combatId: fx.combat.id, requestingUserId: "owner", payload: { tokenUuid: fx.token.uuid, movement }
    })
  ]);
  assert.equal(receiptsOf(fx).length, 1);
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 1);
});

function animatedToken(fx, { prepared, persisted }) {
  // Foundry v14: x/y preparados animados; `_source` persistido.
  fx.token.x = prepared.x;
  fx.token.y = prepared.y;
  fx.token._source = { x: persisted.x, y: persisted.y };
  fx.token.update = async function (changes, options = {}) {
    this.updateCalls.push({ changes: structuredClone(changes), options: structuredClone(options) });
    Object.assign(this._source, changes); // la animación local no avanza (pestaña en segundo plano)
    return this;
  };
}

test("MOV-03-1 persistido en destino con animación pendiente: confirma y consume una vez, sin timeout", async () => {
  const fx = fixture();
  const payload = movementPayload(fx, "movement:animated-1");
  animatedToken(fx, { prepared: { x: 0, y: 0 }, persisted: { x: 100, y: 0 } });
  const result = await executeMovementTransaction(payload, { requestingUserId: "owner", positionSyncTimeoutMs: 300 });
  assert.equal(result.ok, true);
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 1);
  assert.equal(fx.token.updateCalls.length, 0, "sin rollback ni desplazamientos extra");
  assert.equal(getReceiptFromRuntime(fx.combat.flags.mtrol.runtime, "movement:animated-1").status, "completed");
});

test("MOV-03-2 el timeout no se oculta: si lo persistido no llega, vence sin consumo y sin rollback espurio", async () => {
  const fx = fixture();
  const payload = movementPayload(fx, "movement:animated-2");
  animatedToken(fx, { prepared: { x: 100, y: 0 }, persisted: { x: 0, y: 0 } });
  await assert.rejects(
    executeMovementTransaction(payload, { requestingUserId: "owner", positionSyncTimeoutMs: 120 }),
    error => error.reasonCode === "POSITION_SYNC_TIMEOUT"
  );
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 0);
  assert.equal(fx.token.updateCalls.length, 0, "persistido ya en origen: nada que revertir");
});

test("MOV-03-3 rechazo con persistido fuera de origen revierte aunque el valor animado siga en origen", async () => {
  const fx = fixture();
  const payload = movementPayload(fx, "movement:animated-3");
  fx.combat.turn = 1; fx.combat.combatant = fx.second; // metadata obsoleta → rechazo
  animatedToken(fx, { prepared: { x: 0, y: 0 }, persisted: { x: 100, y: 0 } });
  await assert.rejects(executeMovementTransaction(payload, { requestingUserId: "owner", positionSyncTimeoutMs: 120 }));
  assert.deepEqual(fx.token._source, { x: 0, y: 0 }, "rollback sobre la posición persistida");
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 0);
});

// R11b (Codex Gate 2 @9c921a5): con la animación de 800→900 pendiente (x=800,
// _source.x=900), un update ordinario de vuelta a 800 medía costo 0 desde el
// valor animado y salía antes de colisión/reserva: 2 cuadros recorridos, gasto 1.
test("MOV-03-4 validación inicial mide desde la posición persistida con animación pendiente", async () => {
  const fx = fixture();
  fx.token.x = 0; fx.token.y = 0;
  fx.token._source = { x: 100, y: 0 };
  const options = {};
  assert.equal(validateTurnMovement(fx.token, { x: 0 }, options, "owner"), true);
  const movement = options.mtrolTurnMovement;
  assert.ok(movement, "el retorno a la casilla animada es un movimiento real con reserva");
  assert.equal(movement.cost, 1);
  assert.deepEqual(movement.from, { x: 100, y: 0 });
  assert.deepEqual(movement.to, { x: 0, y: 0 });
});

test("MOV-03-5 sin movimiento restante, el retorno desde la posición persistida se rechaza", async () => {
  const fx = fixture();
  Object.assign(fx.first.flags.mtrol.turnState, { baseMovementRemaining: 0, extraMovementRemaining: 0, movementSpent: 2 });
  fx.token.x = 0; fx.token.y = 0;
  fx.token._source = { x: 100, y: 0 };
  assert.equal(validateTurnMovement(fx.token, { x: 0 }, {}, "owner"), false);
});

test("MOV-03-6 la colisión se evalúa desde el centro persistido", async () => {
  const fx = fixture();
  fx.token.x = 0; fx.token.y = 0;
  fx.token._source = { x: 100, y: 0 };
  const calls = [];
  fx.token.object = {
    center: { x: 50, y: 50 }, // centro del valor animado
    checkCollision(destination, opts) { calls.push({ destination, origin: opts?.origin ?? null }); return false; }
  };
  assert.equal(validateTurnMovement(fx.token, { x: 200 }, {}, "owner"), true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].origin, { x: 150, y: 50 });
  assert.deepEqual(calls[0].destination, { x: 250, y: 50 });
});

test("MOV-03-7 con TokenDocument#getCenterPoint, origen y destino se calculan con datos persistidos explícitos", async () => {
  const fx = fixture();
  fx.token.x = 0; fx.token.y = 0;
  fx.token._source = { x: 100, y: 0 };
  fx.token.getCenterPoint = ({ x, y }) => ({ x: x + 50, y: y + 50, elevation: 0 });
  const calls = [];
  fx.token.object = {
    center: { x: 999, y: 999 }, // irrelevante cuando hay getCenterPoint
    checkCollision(destination, opts) { calls.push({ destination, origin: opts?.origin ?? null }); return true; }
  };
  assert.equal(validateTurnMovement(fx.token, { x: 200 }, {}, "owner"), false, "pared en el trayecto persistido");
  assert.deepEqual(calls[0], { destination: { x: 250, y: 50 }, origin: { x: 150, y: 50 } });
});

test("MOV-03-8 movimientos consecutivos con animación pendiente consumen cada cuadro una vez", async () => {
  const fx = fixture();
  fx.token.x = 0; fx.token.y = 0;
  fx.token._source = { x: 0, y: 0 };
  const run = async to => {
    const options = {};
    assert.equal(validateTurnMovement(fx.token, { x: to }, options, "owner"), true);
    fx.token._source.x = to; // Foundry persiste; la animación local no avanza (x sigue en 0)
    await commitTurnMovement(fx.token, options, "owner", { x: to });
    return options.mtrolTurnMovement.transactionId;
  };
  const first = await run(100);
  const second = await run(0);
  assert.notEqual(first, second);
  assert.equal(fx.first.flags.mtrol.turnState.movementSpent, 2);
  assert.equal(fx.first.flags.mtrol.turnState.baseMovementRemaining + fx.first.flags.mtrol.turnState.extraMovementRemaining, 0);
  assert.deepEqual(receiptsOf(fx).map(r => r.status), ["completed", "completed"]);
  assert.equal(validateTurnMovement(fx.token, { x: 100 }, {}, "owner"), false, "límite respetado");
});
