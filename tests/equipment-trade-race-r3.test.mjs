// DND-01 R3 (Ola 1) — carrera Trade/Ground ↔ equipamiento.
// Servicios reales: TradeSessionStore + trade-authority (resolvedores de
// producción), comando ground.drop real, SharedReservationLedger singleton de
// producción y motor de equipamiento con el TransactionCoordinator de
// producción. Las barreras usan seams existentes (resolvedor de oferta,
// resolveUuid de Ground, escrituras de Actor y del runtime Trade); ninguna
// sustituye la comprobación de equipado.
import test from "node:test";
import assert from "node:assert/strict";

let randomCounter = 0;
globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source),
    randomID: () => `r3race${String(++randomCounter).padStart(10, "0")}`
  }
};
const warnings = [];
globalThis.ui = {
  notifications: {
    warn(message) { warnings.push(message); },
    info() {},
    error(message) { warnings.push(message); }
  }
};

const gm = { id: "gm", isGM: true, active: true, viewedScene: "scene-a" };
const playerA = { id: "player-a", isGM: false, active: true, viewedScene: "scene-a" };
const playerB = { id: "player-b", isGM: false, active: true, viewedScene: "scene-a" };
const users = [gm, playerA, playerB];
users.get = id => users.find(user => user.id === id) ?? null;
globalThis.game = { user: gm, users, system: { id: "mtrol" }, socket: { emit() {}, on() {} } };
globalThis.CONST = { GRID_TYPES: { SQUARE: 1 } };
globalThis.canvas = { grid: { type: 1, size: 100 } };
const documents = new Map();
globalThis.fromUuid = async uuid => documents.get(String(uuid)) ?? null;

const {
  acceptTradeSessionAuthoritative,
  createTradeSessionAuthoritative,
  initializeTradeAuthority,
  setTradeOfferAuthoritative,
  tradeSessionStore
} = await import("../scripts/trade/trade-authority.js");
const { tradeMovementLocks } = await import("../scripts/trade/trade-proximity-service.js");
const { sharedReservationLedger, tradeRuntimeRepository } =
  await import("../scripts/trade/trade-runtime-repository.js");
const engine = await import("../scripts/items/equipment-engine.js");
const { registerEquipmentCommands } = await import("../scripts/runtime/equipment-commands.js");
const { authorityService } = await import("../scripts/core/authority-service.js");
const { CommandRegistry } = await import("../scripts/runtime/command-registry.js");
const { ReceiptStore } = await import("../scripts/runtime/receipt-store.js");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { GROUND_COMMAND, registerGroundCommands } = await import("../scripts/runtime/ground-commands.js");
const { GROUND_AUTHORITY_FLAG, GROUND_PUBLIC_FLAG, GroundPersistencePrimitive, GroundSceneFlagStorage } =
  await import("../scripts/ground/ground-repository.js");
const { GroundSceneReceiptRepository, createGroundReceiptScope } =
  await import("../scripts/ground/ground-receipt-scope.js");
const { GroundLifecycleService } = await import("../scripts/ground/ground-lifecycle-service.js");

// Cableado de producción (init.js): comando + contratos de equipamiento.
registerEquipmentCommands();

const SLOT_IDS = ["cabeza", "cuello", "hombros", "brazos", "pecho", "piernas", "pies", "manoIzq", "manoDer", "extra"];
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
let worldCounter = 0;

function makeActor(id, ownerId) {
  const items = [];
  items.get = itemId => items.find(item => item.id === itemId) ?? null;
  const actor = {
    id,
    uuid: `Actor.${id}`,
    documentName: "Actor",
    isToken: false,
    type: "personaje",
    name: id,
    flags: {},
    hooks: {},
    log: [],
    items,
    ownership: { [ownerId]: 3 },
    system: { atributos: { fuerza: 3 }, equipamiento: Object.fromEntries(SLOT_IDS.map(slot => [slot, ""])) },
    testUserPermission(user, permission) { return permission === "OWNER" && user?.id === ownerId; },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = structuredClone(value); return this; },
    async update(changes) {
      this.log.push({ kind: "slots", changes: structuredClone(changes) });
      await this.hooks.beforeSlots?.(changes);
      for (const [path, value] of Object.entries(changes)) {
        if (path.startsWith("system.equipamiento.")) this.system.equipamiento[path.slice(20)] = value;
      }
      await this.hooks.afterSlots?.(changes);
      return this;
    },
    async updateEmbeddedDocuments(_type, updates) {
      this.log.push({ kind: "flags", updates: structuredClone(updates) });
      await this.hooks.beforeFlags?.(updates);
      for (const update of updates) {
        const item = items.get(update._id);
        if (item && Object.hasOwn(update, "system.equipado")) item.system.equipado = update["system.equipado"];
      }
      await this.hooks.afterFlags?.(updates);
      return updates;
    },
    async deleteEmbeddedDocuments(_type, ids) {
      this.log.push({ kind: "delete", ids: [...ids] });
      for (const itemId of ids) {
        const index = items.findIndex(item => item.id === itemId);
        if (index >= 0) documents.delete(items.splice(index, 1)[0].uuid);
      }
      return ids;
    }
  };
  documents.set(actor.uuid, actor);
  return actor;
}

function addItem(actor, id, { slot = "cabeza" } = {}) {
  const item = {
    id,
    _id: id,
    uuid: `${actor.uuid}.Item.${id}`,
    documentName: "Item",
    name: id,
    img: "icons/svg/item-bag.svg",
    type: "objeto",
    parent: actor,
    system: { slot, equipable: true, equipado: false, cantidad: 1, peso: 1, tipoObjeto: "armadura" },
    toObject() {
      return structuredClone({ _id: this.id, name: this.name, type: this.type, img: this.img, system: this.system, flags: {} });
    }
  };
  actor.items.push(item);
  documents.set(item.uuid, item);
  return item;
}

function isEquipped(actor, item) {
  return item.system.equipado === true || Object.values(actor.system.equipamiento).includes(item.id);
}

function activeReserved(actor, item) {
  return sharedReservationLedger.reservedQuantity(actor.uuid, item.uuid);
}

// Invariante R3: ningún Item queda a la vez equipado (slot o flag) y reservado.
function assertInvariant(actor) {
  for (const item of actor.items) {
    assert.ok(!(isEquipped(actor, item) && activeReserved(actor, item) > 0),
      `${item.id} equipado y reservado a la vez`);
    assert.equal(item.system.equipado === true, Object.values(actor.system.equipamiento).includes(item.id),
      `flag/slot coherentes para ${item.id}`);
  }
}

async function resetWorld() {
  tradeRuntimeRepository.resetForTests();
  sharedReservationLedger.hydrate({});
  tradeSessionStore.reset();
  tradeMovementLocks.clear();
  await initializeTradeAuthority();
  engine.resetEquipmentAuthorityForTests();
  engine.configureEquipmentAuthorityForTests({ resolveActor: async uuid => documents.get(uuid) ?? null });
  warnings.length = 0;
  worldCounter += 1;
  const actorA = makeActor(`race-a-${worldCounter}`, playerA.id);
  const actorB = makeActor(`race-b-${worldCounter}`, playerB.id);
  const helmet = addItem(actorA, `helmet-${worldCounter}`);
  const scene = { uuid: `Scene.trade-${worldCounter}`, grid: { type: 1, size: 100 } };
  const tokenA = { uuid: `${scene.uuid}.Token.a`, actor: actorA, parent: scene, x: 0, y: 0, width: 1, height: 1, elevation: 0 };
  const tokenB = { uuid: `${scene.uuid}.Token.b`, actor: actorB, parent: scene, x: 100, y: 0, width: 1, height: 1, elevation: 0 };
  documents.set(tokenA.uuid, tokenA);
  documents.set(tokenB.uuid, tokenB);
  return { actorA, actorB, helmet, tokenA, tokenB };
}

async function negotiating(world) {
  let session = await createTradeSessionAuthoritative({
    participantAActorUuid: world.actorA.uuid,
    participantATokenUuid: world.tokenA.uuid,
    participantBActorUuid: world.actorB.uuid,
    participantBTokenUuid: world.tokenB.uuid,
    participantBUserId: playerB.id,
    operationId: `create-${worldCounter}`
  }, { requestingUserId: playerA.id });
  session = await acceptTradeSessionAuthoritative({
    sessionId: session.id, participantKey: "participantB", operationId: `accept-${worldCounter}`
  }, { requestingUserId: playerB.id });
  return session;
}

const offerHelmet = (world, session, operationId) => setTradeOfferAuthoritative({
  sessionId: session.id,
  participantKey: "participantA",
  entries: [{ itemUuid: world.helmet.uuid, itemId: world.helmet.id, quantity: 1 }],
  operationId
}, { requestingUserId: playerA.id });

function withOfferResolverBarrier(onFirstValidation) {
  const original = tradeSessionStore.resolveOfferItem;
  let calls = 0;
  tradeSessionStore.setOfferItemResolver(async reference => {
    calls += 1;
    const resolved = await original(reference);
    if (calls === 1) await onFirstValidation();
    return resolved;
  });
  return () => tradeSessionStore.setOfferItemResolver(original);
}

test("R3 reproducción Codex: Trade valida → equipamiento completa → Trade adquiere: la adquisición se rechaza", async () => {
  const world = await resetWorld();
  const session = await negotiating(world);
  let equipped = null;
  const restore = withOfferResolverBarrier(async () => {
    // Trade ya validó "no equipado" fuera de la cola del ledger.
    equipped = await engine.equiparObjeto(world.actorA, world.helmet);
  });
  try {
    await assert.rejects(offerHelmet(world, session, "codex-race"), /equipad/i);
  } finally {
    restore();
  }
  assert.equal(equipped, true);
  assert.equal(world.actorA.system.equipamiento.cabeza, world.helmet.id);
  assert.equal(world.helmet.system.equipado, true);
  assert.equal(activeReserved(world.actorA, world.helmet), 0, "sin reserva activa");
  assert.deepEqual(tradeSessionStore.getSession(session.id).offers.participantA, []);
  assert.equal(world.helmet.system.cantidad, 1);
  assertInvariant(world.actorA);
});

test("R3 orden inverso: Trade adquiere la reserva → equipar se rechaza (backstop R2 vigente)", async () => {
  const world = await resetWorld();
  const session = await negotiating(world);
  await offerHelmet(world, session, "trade-first");
  assert.equal(activeReserved(world.actorA, world.helmet), 1);
  assert.equal(await engine.equiparObjeto(world.actorA, world.helmet), false);
  assert.match(warnings.join("|"), /reservado/);
  assert.equal(world.actorA.system.equipamiento.cabeza, "");
  assert.equal(world.helmet.system.equipado, false);
  assert.equal(activeReserved(world.actorA, world.helmet), 1, "la reserva sigue intacta");
  assertInvariant(world.actorA);
});

test("R3 barrera lectura: Trade valida antes del slot y adquiere con el slot escrito (flags pendientes): el ledger rechaza", async () => {
  const world = await resetWorld();
  const session = await negotiating(world);
  const slotApplied = deferred();
  const flagGate = deferred();
  world.actorA.hooks.afterSlots = async () => { slotApplied.resolve(); };
  world.actorA.hooks.beforeFlags = async () => { await flagGate.promise; };
  let equipPromise = null;
  const restore = withOfferResolverBarrier(async () => {
    // Validación fuera de la cola ya pasó; el equipamiento escribe el slot.
    equipPromise = engine.equiparObjeto(world.actorA, world.helmet);
    await slotApplied.promise;
  });
  let tradeOutcome;
  try {
    tradeOutcome = await offerHelmet(world, session, "read-after-slot").then(() => "reserved", error => error);
    assert.equal(activeReserved(world.actorA, world.helmet), 0, "slot ocupado y reserva activa a la vez");
  } finally {
    restore();
    flagGate.resolve();
  }
  assert.ok(tradeOutcome instanceof Error, `Trade debía rechazar, obtuvo ${tradeOutcome}`);
  assert.match(tradeOutcome.message, /equipad/i);
  assert.equal(await equipPromise, true);
  assert.equal(world.helmet.system.equipado, true);
  assertInvariant(world.actorA);
});

test("R3 barrera adquisición→escritura: Trade comprobó antes del slot y persiste después; equipamiento compensa", async () => {
  const world = await resetWorld();
  const session = await negotiating(world);
  const reservationId = `trade:${session.id}:participantA:${world.helmet.uuid}`;
  const gateReached = deferred();
  const originalWrite = tradeRuntimeRepository.write.bind(tradeRuntimeRepository);
  let gated = false;
  tradeRuntimeRepository.write = async (target, next, options) => {
    if (!gated && next?.reservations?.[reservationId]) {
      gated = true;
      gateReached.resolve();
      await tick(5);
    }
    return originalWrite(target, next, options);
  };
  let tradePromise = null;
  world.actorA.hooks.beforeSlots = async () => {
    world.actorA.hooks.beforeSlots = null;
    tradePromise = offerHelmet(world, session, "acquire-before-write");
    await gateReached.promise;
  };
  let equipped;
  try {
    equipped = await engine.equiparObjeto(world.actorA, world.helmet);
    await tradePromise;
  } finally {
    tradeRuntimeRepository.write = originalWrite;
  }
  assert.equal(equipped, false, "la verificación posterior detecta la reserva y compensa");
  assert.equal(activeReserved(world.actorA, world.helmet), 1);
  assert.equal(world.actorA.system.equipamiento.cabeza, "");
  assert.equal(world.helmet.system.equipado, false);
  assertInvariant(world.actorA);
});

// ---------- Ground real ----------
class FakeScene {
  constructor(id) { this.id = id; this.flags = {}; }
  getFlag(scope, key) { return this.flags[scope]?.[key] ?? null; }
  async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = structuredClone(value); return this; }
}

function groundFixture() {
  const scene = new FakeScene("scene-a");
  const resolveScene = id => (id === scene.id ? scene : null);
  const repository = new GroundPersistencePrimitive({
    publicStorage: new GroundSceneFlagStorage({ flagKey: GROUND_PUBLIC_FLAG, recordKind: "public", resolveScene }),
    authorityStorage: new GroundSceneFlagStorage({ flagKey: GROUND_AUTHORITY_FLAG, recordKind: "authority", resolveScene })
  });
  const receiptRepository = new GroundSceneReceiptRepository({ resolveScene });
  const receiptStore = new ReceiptStore({ repository: receiptRepository });
  const registry = new CommandRegistry({ receiptStore, observability: null });
  const hooks = { beforeResolve: null, beforePending: null };
  const groundId = `ground:world-one:R3RaceGround${String(worldCounter).padStart(12, "0")}`;
  registerGroundCommands(registry, {
    authorityService,
    repository,
    resolveScene,
    resolveUuid: async uuid => { await hooks.beforeResolve?.(uuid); return documents.get(uuid) ?? null; },
    createReceiptTarget: sceneId => createGroundReceiptScope(sceneId, { repository: receiptRepository }),
    transactionCoordinator: new TransactionCoordinator({ combatReceiptStore: receiptStore, authority: authorityService }),
    reservationLedger: sharedReservationLedger,
    createGroundId: () => groundId,
    createLifecycle: assertAuthority => {
      const service = new GroundLifecycleService({ repository, idFactory: () => groundId, assertAuthority });
      return {
        createPendingGround: async input => { await hooks.beforePending?.(); return service.createPendingGround(input); },
        activateGround: (...args) => service.activateGround(...args),
        updateGroundPublicState: (...args) => service.updateGroundPublicState(...args),
        markRecoveryRequired: (...args) => service.markRecoveryRequired(...args),
        tombstoneGround: (...args) => service.tombstoneGround(...args)
      };
    },
    now: () => 1700000000000,
    logger: { warn() {}, error() {}, info() {} }
  });
  return { registry, repository, hooks };
}

const drop = (fx, world, transactionId) => fx.registry.dispatch({
  command: GROUND_COMMAND.DROP,
  transactionId,
  payload: {
    sourceActorUuid: world.actorA.uuid,
    sourceItemUuid: world.helmet.uuid,
    sceneId: "scene-a",
    position: { x: 10, y: 20 }
  }
}, { requestingUserId: playerA.id, isPrimaryGM: true });

function onActorResolution(fx, world, index, callback) {
  let count = 0;
  fx.hooks.beforeResolve = async uuid => {
    if (uuid !== world.actorA.uuid) return;
    count += 1;
    if (count === index) await callback();
  };
}

test("R3 Ground real: validación → equipamiento completa → reserva: Ground rechaza sin débito", async () => {
  const world = await resetWorld();
  const fx = groundFixture();
  let equipped = null;
  // 1ª resolución = validación (prepare); 2ª = inspección previa a reservar.
  onActorResolution(fx, world, 2, async () => { equipped = await engine.equiparObjeto(world.actorA, world.helmet); });
  await assert.rejects(drop(fx, world, "ground-after-equip"), error => /GROUND_SOURCE_STATE_CHANGED|RESERVATION_ITEM_EQUIPPED/.test(error.reasonCode));
  assert.equal(equipped, true);
  assert.equal(world.actorA.items.get(world.helmet.id), world.helmet, "el Item no se debita");
  assert.equal(activeReserved(world.actorA, world.helmet), 0);
  assertInvariant(world.actorA);
});

test("R3 Ground real: reserva entre escritura de slot y de flags → el ledger rechaza (slot ocupado)", async () => {
  const world = await resetWorld();
  const fx = groundFixture();
  const slotApplied = deferred();
  const flagGate = deferred();
  world.actorA.hooks.afterSlots = async () => { slotApplied.resolve(); };
  world.actorA.hooks.beforeFlags = async () => {
    // Mientras el slot está escrito y el flag pendiente, el invariante se observa.
    await flagGate.promise;
  };
  let equipPromise = null;
  onActorResolution(fx, world, 2, async () => {
    equipPromise = engine.equiparObjeto(world.actorA, world.helmet);
    await slotApplied.promise;
  });
  let outcome;
  try {
    outcome = await drop(fx, world, "ground-between-writes").then(() => "dropped", error => error);
    assert.equal(activeReserved(world.actorA, world.helmet), 0, "slot ocupado y reserva activa a la vez");
  } finally {
    flagGate.resolve();
  }
  assert.ok(outcome instanceof Error, `Ground debía rechazar, obtuvo ${outcome}`);
  assert.equal(outcome.reasonCode, "RESERVATION_ITEM_EQUIPPED");
  assert.equal(await equipPromise, true);
  assert.equal(world.actorA.items.get(world.helmet.id), world.helmet);
  assertInvariant(world.actorA);
});

test("R3 Ground real orden inverso: Ground reservado → equipar se rechaza y Ground completa", async () => {
  const world = await resetWorld();
  const fx = groundFixture();
  const reserved = deferred();
  const pendingGate = deferred();
  fx.hooks.beforePending = async () => { reserved.resolve(); await pendingGate.promise; };
  const dropPromise = drop(fx, world, "ground-first");
  await reserved.promise;
  assert.equal(activeReserved(world.actorA, world.helmet), 1);
  assert.equal(await engine.equiparObjeto(world.actorA, world.helmet), false);
  assert.match(warnings.join("|"), /reservado/);
  assertInvariant(world.actorA);
  pendingGate.resolve();
  await dropPromise;
  assert.equal(world.actorA.items.get(world.helmet.id), null, "Ground debita el Item no equipado");
  assert.equal(world.actorA.system.equipamiento.cabeza, "");
});

test("R3 contrato: el guard de equipamiento queda registrado en el ledger de producción y no afecta a Items libres", async () => {
  const world = await resetWorld();
  const session = await negotiating(world);
  await offerHelmet(world, session, "free-item");
  assert.equal(activeReserved(world.actorA, world.helmet), 1);
  assert.equal(world.helmet.system.cantidad, 1);
  assert.equal(typeof sharedReservationLedger.registerReservationGuard, "function");
  assert.ok(sharedReservationLedger.reservationGuards?.has?.("equipment"));
});
