// DND-01 R5 — cierre Ground (A3) y movimiento (A5) del contrato de autoridad del
// recovery. La pérdida de autoridad es real: se activa un GM de id menor y el
// `authorityService` deja de reconocer a este cliente como Primary (la firma del
// contexto de escritura caduca). Ninguna escritura iniciada tras la pérdida persiste.
import test from "node:test";
import assert from "node:assert/strict";

class UserCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
}

const users = new UserCollection([
  ["a-gm", { id: "a-gm", isGM: true, active: false }], // GM de id menor: al activarse toma la primacía
  ["gm", { id: "gm", isGM: true, active: true }],       // este cliente
  ["owner", { id: "owner", isGM: false, active: true }]
]);
const warnings = [];
let fromUuidCalls = 0;
let onFromUuid = null;
globalThis.foundry = { utils: {
  deepClone: value => value === undefined ? undefined : structuredClone(value),
  randomID: () => `r5gm-${Math.random().toString(36).slice(2)}`
} };
globalThis.CONST = { GRID_TYPES: { SQUARE: 1 } };
globalThis.game = { user: users.get("gm"), users, combat: null, combats: new Map(), scenes: [] };
globalThis.canvas = { grid: { size: 100 }, scene: { grid: { type: 1, size: 100, distance: 1 } } };
globalThis.ui = { notifications: { warn: message => warnings.push(message), error() {}, info() {} } };
globalThis.Hooks = { on() {}, callAll() {} };
globalThis.fromUuid = async () => { fromUuidCalls += 1; onFromUuid?.(fromUuidCalls); return null; };

const { recoverMovementTransactions } = await import("../scripts/combat/movement-service.js");
const { transactionCoordinator } = await import("../scripts/runtime/runtime-foundation.js");
const { authorityService } = await import("../scripts/core/authority-service.js");
const { encodeReceiptKey } = await import("../scripts/runtime/receipt-store.js");
const { GroundSceneReceiptRepository } = await import("../scripts/ground/ground-receipt-scope.js");

const loseAuthority = () => { users.get("a-gm").active = true; };
const restoreAuthority = () => { users.get("a-gm").active = false; };
const guardFor = context => () => authorityService.validateWriteContext(context);
function gate() {
  let open;
  const promise = new Promise(resolve => { open = resolve; });
  return { promise, open };
}

let combatCounter = 0;
function makeCombat(receiptSpecs = []) {
  combatCounter += 1;
  const id = `r5gm-combat-${combatCounter}`;
  const receipts = {};
  for (const spec of receiptSpecs) {
    receipts[encodeReceiptKey(spec.transactionId)] = {
      transactionId: spec.transactionId,
      command: spec.command ?? "movement.commit",
      status: spec.status ?? "applying",
      combatId: id,
      tokenUuid: spec.tokenUuid ?? `Scene.s.Token.${spec.transactionId}`,
      source: "TURN",
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      movementId: spec.movementId ?? null,
      reason: "skipped",
      prepared: spec.prepared ?? {},
      requestingUserId: "owner"
    };
  }
  const combat = {
    id,
    uuid: `Combat.${id}`,
    started: true,
    round: 1,
    turn: 0,
    combatant: null,
    turns: [],
    updates: 0,
    flags: { mtrol: { runtime: {
      schemaVersion: 1,
      revision: 1,
      pendingActions: {},
      receipts,
      recovery: { requiredTransactionIds: [], notifiedTransactionIds: [], requiredPendingActionIds: [], notifiedPendingActionIds: [] },
      authority: {}
    } } },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    async update(changes) {
      this.updates += 1;
      if (Object.hasOwn(changes, "flags.mtrol.runtime")) {
        this.flags.mtrol.runtime = structuredClone(changes["flags.mtrol.runtime"]);
      }
      return this;
    }
  };
  game.combat = combat;
  game.combats.set(id, combat);
  return combat;
}

test.beforeEach(() => {
  restoreAuthority();
  onFromUuid = null;
  fromUuidCalls = 0;
  warnings.length = 0;
});

// ---------------------------------------------------------------- Ground (A3)

function makeScene(id = "r5gm-scene") {
  return {
    id,
    flags: {},
    writes: 0,
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) {
      this.writes += 1;
      (this.flags[scope] ??= {})[key] = structuredClone(value);
      return this;
    }
  };
}

test("Ground: la escritura encolada de receipts no persiste si la autoridad caduca en cola", async () => {
  const scene = makeScene();
  const repository = new GroundSceneReceiptRepository({ resolveScene: () => scene });
  const context = authorityService.createWriteContext();
  const blocker = gate();
  const first = repository.mutate(scene.id, async draft => {
    await blocker.promise;
    draft.receipts.first = { transactionId: "first", status: "completed" };
  });
  const queued = repository.mutate(scene.id, draft => {
    draft.receipts.second = { transactionId: "second", status: "completed" };
  }, { writeGuard: guardFor(context) });
  loseAuthority(); // la segunda escritura se encoló con autoridad vigente
  blocker.open();
  await first;
  await assert.rejects(queued, error => error?.name === "AuthorityBoundaryError");
  assert.equal(scene.writes, 1, "sólo la escritura previa a la pérdida persiste");
  assert.equal(scene.flags.mtrol.groundCommandReceipts.receipts.second, undefined);
});

test("Ground: con autoridad vigente la escritura guardada persiste (operación legítima)", async () => {
  const scene = makeScene("r5gm-scene-legit");
  const repository = new GroundSceneReceiptRepository({ resolveScene: () => scene });
  const context = authorityService.createWriteContext();
  let guardCalls = 0;
  const result = await repository.mutate(scene.id, draft => {
    draft.receipts.ok = { transactionId: "ok", status: "completed" };
  }, { writeGuard: () => { guardCalls += 1; return guardFor(context)(); } });
  assert.equal(scene.writes, 1);
  assert.equal(guardCalls, 1, "el guard se evalúa dentro de la cola, antes de setFlag");
  assert.equal(result.runtime.receipts.ok.status, "completed");
});

// ------------------------------------------------------------ Movimiento (A5)

test("Movimiento: el contexto del pase llega a la transacción y se detiene tras perder autoridad", async () => {
  const combat = makeCombat([
    { transactionId: "move-renounce-1", command: "movement.renounce", movementId: "grant:1", status: "applying" },
    { transactionId: "move-renounce-2", command: "movement.renounce", movementId: "grant:2", status: "applying" }
  ]);
  const context = authorityService.createWriteContext();
  const seen = [];
  const original = transactionCoordinator.execute;
  transactionCoordinator.execute = async (_scope, options) => {
    seen.push({ transactionId: options.transactionId, authorityContext: options.authorityContext ?? null });
    loseAuthority(); // la primacía se pierde tras la primera transacción
    return { ok: true };
  };
  try {
    const result = await recoverMovementTransactions(combat, { authorityContext: context });
    assert.equal(seen.length, 1, "no se inicia otra transacción tras perder autoridad");
    assert.equal(seen[0].authorityContext?.generation, context.generation);
    assert.equal(result.authorityLost, true);
    assert.deepEqual(result.requiredIds, []);
    assert.equal(combat.updates, 0, "sin escrituras de recovery-required ni notificados");
    assert.deepEqual(warnings, []);
  } finally {
    transactionCoordinator.execute = original;
  }
});

test("Movimiento: pérdida entre receipts no convierte el siguiente en recovery-required", async () => {
  const combat = makeCombat([
    { transactionId: "move-commit-1" },
    { transactionId: "move-commit-2" }
  ]);
  const context = authorityService.createWriteContext();
  onFromUuid = calls => { if (calls === 1) loseAuthority(); };
  const result = await recoverMovementTransactions(combat, { authorityContext: context });
  assert.equal(fromUuidCalls, 1, "el segundo receipt no se procesa");
  assert.equal(result.authorityLost, true);
  assert.equal(combat.updates, 0);
  assert.deepEqual(combat.flags.mtrol.runtime.recovery.notifiedTransactionIds, []);
  assert.deepEqual(warnings, []);
});

test("Movimiento: la escritura de notificados encolada no persiste si la autoridad caduca en cola", async () => {
  const combat = makeCombat([{ transactionId: "move-commit-q" }]);
  const repository = transactionCoordinator.combatReceiptStore.repository;
  const context = authorityService.createWriteContext();
  const blocker = gate();
  const occupying = repository.mutate(combat, async () => { await blocker.promise; });
  const recovery = recoverMovementTransactions(combat, { authorityContext: context });
  await new Promise(resolve => setImmediate(resolve));
  loseAuthority(); // la escritura de notificados ya espera en la cola del repositorio
  blocker.open();
  await occupying;
  const updatesBefore = combat.updates;
  const result = await recovery;
  assert.equal(result.authorityLost, true);
  assert.equal(combat.updates, updatesBefore, "sin escritura de notificados tras la pérdida");
  assert.deepEqual(combat.flags.mtrol.runtime.recovery.notifiedTransactionIds, []);
  assert.deepEqual(warnings, [], "sin aviso de revisión manual");
});

test("Movimiento: con autoridad vigente se conservan las escrituras legítimas (idempotente)", async () => {
  const combat = makeCombat([{ transactionId: "move-commit-legit" }]);
  const context = authorityService.createWriteContext();
  const first = await recoverMovementTransactions(combat, { authorityContext: context });
  assert.deepEqual(first.requiredIds, ["move-commit-legit"]);
  assert.notEqual(first.authorityLost, true);
  assert.deepEqual(combat.flags.mtrol.runtime.recovery.notifiedTransactionIds, ["move-commit-legit"]);
  assert.equal(warnings.length, 1);
  await recoverMovementTransactions(combat, { authorityContext: context });
  assert.equal(warnings.length, 1, "la alerta persistida no se repite");
});
