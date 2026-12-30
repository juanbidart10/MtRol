// DND-01 R4 (Ola 1) — F1 runtime: relevo REAL de Primary con GM-B ya conectado.
// Este proceso es GM-B: cableado de producción de init.js (registerEquipmentCommands)
// y de ready.js (readyMtrol instala los hooks reales). GM-A es otro proceso
// (instancia propia del motor/TC/ReceiptStore) que muere tras persistir el slot
// y antes del flag, dejando el receipt en `applying`. Luego se reproduce la
// secuencia que Foundry v14 entrega a GM-B cuando GM-A se desconecta
// (socket `userActivity` → `Users._handleUserActivity`: `user.active = false`
// y `Hooks.callAll("userConnected", user, false)`). Nunca se invoca el
// reconciliador ni recoverActorTransactions directamente.
import test from "node:test";
import assert from "node:assert/strict";

let randomCounter = 0;
globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source),
    randomID: () => `r4relay-${++randomCounter}`
  }
};
const warnings = [];
globalThis.ui = { notifications: { warn(m) { warnings.push(m); }, info() {}, error(m) { warnings.push(m); } } };

// Hooks mínimos con la semántica de Foundry (callAll síncrono, handlers en orden).
const hookHandlers = new Map();
globalThis.Hooks = {
  on(name, fn) { if (!hookHandlers.has(name)) hookHandlers.set(name, []); hookHandlers.get(name).push(fn); return hookHandlers.get(name).length; },
  once(name, fn) { return this.on(name, fn); },
  off() {},
  call(name, ...args) { for (const fn of hookHandlers.get(name) ?? []) if (fn(...args) === false) return false; return true; },
  callAll(name, ...args) { for (const fn of hookHandlers.get(name) ?? []) fn(...args); return true; }
};

const USERS = {
  gm: { id: "gm", isGM: true, active: true },   // GM-A (Primary: id menor)
  gm2: { id: "gm2", isGM: true, active: true }, // GM-B (este cliente)
  gm3: { id: "gm3", isGM: true, active: false },
  owner: { id: "owner", isGM: false, active: true }
};
const users = Object.values(USERS);
users.get = id => users.find(user => user.id === id) ?? null;
const worldActors = [];
globalThis.game = {
  user: USERS.gm2, users, actors: worldActors, scenes: [], combat: null,
  system: { id: "mtrol" }, socket: { emit() {}, on() {} }
};
const documents = new Map();
globalThis.fromUuid = async uuid => documents.get(String(uuid)) ?? null;

const engine = await import("../scripts/items/equipment-engine.js");
const oldGmEngine = await import("../scripts/items/equipment-engine.js?instance=r4-gm-a");
const { registerEquipmentCommands } = await import("../scripts/runtime/equipment-commands.js");
const { recoveryCoordinator } = await import("../scripts/runtime/runtime-foundation.js");
const { AuthorityService, authorityService } = await import("../scripts/core/authority-service.js");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { ReceiptStore } = await import("../scripts/runtime/receipt-store.js");
const { ActorRuntimeRepository } = await import("../scripts/runtime/actor-runtime-repository.js");
const { sharedReservationLedger, tradeRuntimeRepository } =
  await import("../scripts/trade/trade-runtime-repository.js");
const { readyMtrol } = await import("../scripts/core/ready.js");

// GM-B arranca mientras GM-A es Primary: init + ready reales, sin recovery.
registerEquipmentCommands();
await readyMtrol();

const SLOT_IDS = ["cabeza", "cuello", "hombros", "brazos", "pecho", "piernas", "pies", "manoIzq", "manoDer", "extra"];
// Ventana acotada en tiempo real (no en número de vueltas) para que la carga del
// runner completo no altere el resultado; waitFor sale en cuanto se cumple.
const tick = () => new Promise(done => setImmediate(done));
const settle = async (ms = 40) => { const end = Date.now() + ms; do await tick(); while (Date.now() < end); };
const waitFor = async (predicate, ms = 2000) => { const end = Date.now() + ms; while (!predicate() && Date.now() < end) await tick(); await settle(); };
let actorCounter = 0;

function makeActor({ items: itemSpecs = [] } = {}) {
  actorCounter += 1;
  const items = [];
  items.get = id => items.find(item => item.id === id) ?? null;
  const actor = {
    id: `relay-${actorCounter}`,
    uuid: `Actor.relay-${actorCounter}`,
    documentName: "Actor",
    type: "personaje",
    name: "R4",
    flags: {},
    hooks: {},
    log: [],
    items,
    system: { atributos: { fuerza: 3 }, equipamiento: Object.fromEntries(SLOT_IDS.map(slot => [slot, ""])) },
    testUserPermission(user, permission) { return permission === "OWNER" && user?.id === "owner"; },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = structuredClone(value); return this; },
    async update(changes) {
      this.log.push({ kind: "slots", changes: structuredClone(changes) });
      for (const [path, value] of Object.entries(changes)) {
        if (path.startsWith("system.equipamiento.")) this.system.equipamiento[path.slice(20)] = value;
      }
      await this.hooks.afterSlots?.(changes);
      return this;
    },
    async updateEmbeddedDocuments(_type, updates) {
      this.log.push({ kind: "flags", updates: structuredClone(updates) });
      for (const update of updates) {
        const item = items.get(update._id);
        if (item && Object.hasOwn(update, "system.equipado")) item.system.equipado = update["system.equipado"];
      }
      return updates;
    }
  };
  for (const spec of itemSpecs) {
    const item = {
      id: spec.id,
      uuid: `${actor.uuid}.Item.${spec.id}`,
      name: spec.id,
      type: "objeto",
      parent: actor,
      system: { slot: spec.slot ?? "manoIzq", equipable: spec.equipable ?? true, equipado: false, cantidad: spec.cantidad ?? 1, peso: 1, tipoObjeto: spec.tipoObjeto ?? "escudo" },
      toObject() { return structuredClone({ _id: this.id, system: this.system }); }
    };
    items.push(item);
    documents.set(item.uuid, item);
  }
  documents.set(actor.uuid, actor);
  worldActors.push(actor);
  return actor;
}

const receipts = actor => Object.values(actor.flags?.mtrol?.transactionRuntime?.receipts ?? {});

function assertConsistent(actor) {
  const referenced = new Set(Object.values(actor.system.equipamiento).filter(Boolean));
  for (const item of actor.items) assert.equal(item.system.equipado === true, referenced.has(item.id), `flag de ${item.id}`);
}

function configureGmA() {
  // Proceso de GM-A: se cree Primary con su propio TC/ReceiptStore.
  const authority = new AuthorityService({ getUsers: () => users, getCurrentUser: () => USERS.gm });
  const store = new ReceiptStore({ repository: new ActorRuntimeRepository() });
  let counter = 0;
  oldGmEngine.resetEquipmentAuthorityForTests();
  oldGmEngine.configureEquipmentAuthorityForTests({
    authority,
    transactionCoordinator: new TransactionCoordinator({ combatReceiptStore: store, actorReceiptStore: store, authority }),
    reservationLedger: sharedReservationLedger,
    resolveActor: async uuid => documents.get(uuid) ?? null,
    getCurrentUser: () => USERS.gm,
    createTransactionId: () => `gm-a-tx-${actorCounter}-${++counter}`
  });
}

// F1: el Owner equipa el Escudo vía GM-A; GM-A persiste manoIzq y su pestaña
// se va (hook updateActor) antes de escribir equipado=true: receipt `applying`.
async function shieldInterruptedByGmADeath(extraItems = []) {
  const actor = makeActor({ items: [{ id: "shield", slot: "manoIzq" }, ...extraItems] });
  let slotWritten;
  const slotPersisted = new Promise(done => { slotWritten = done; });
  actor.hooks.afterSlots = () => { slotWritten(); return new Promise(() => {}); }; // GM-A nunca continúa
  void oldGmEngine.equiparObjeto(actor, actor.items.get("shield"));
  await slotPersisted;
  await settle();
  assert.equal(actor.system.equipamiento.manoIzq, "shield", "slot persistido por GM-A");
  assert.equal(actor.items.get("shield").system.equipado, false, "flag sin escribir");
  const [receipt] = receipts(actor);
  assert.equal(receipt.status, "applying", "receipt huérfano del Primary anterior");
  actor.hooks.afterSlots = null;
  return { actor, transactionId: receipt.transactionId, writes: actor.log.length };
}

// Lo que GM-B observa cuando GM-A se desconecta (Foundry v14).
function gmADisconnects({ flagBeforeHook = true } = {}) {
  if (flagBeforeHook) USERS.gm.active = false;
  Hooks.callAll("userConnected", USERS.gm, false);
  if (!flagBeforeHook) USERS.gm.active = false;
}

async function assertReconciled({ actor, transactionId, writes }) {
  await waitFor(() => receipts(actor).find(entry => entry.transactionId === transactionId)?.status === "completed");
  assertConsistent(actor);
  assert.equal(actor.system.equipamiento.manoIzq, "shield");
  assert.equal(actor.items.get("shield").system.equipado, true);
  assert.ok(actor.log.slice(writes).every(entry => entry.kind === "flags"), "recovery deriva flags; no reescribe slots");
  const receipt = receipts(actor).find(entry => entry.transactionId === transactionId);
  assert.equal(receipt.status, "completed");
  assert.equal(receipt.result.recovered, true);
  assert.deepEqual(actor.items.map(item => [item.id, item.system.cantidad]),
    actor.items.map(item => [item.id, item.id === "potion" ? 3 : 1]), "ids y cantidades intactos");
}

test.beforeEach(async () => {
  documents.clear();
  worldActors.length = 0;
  warnings.length = 0;
  USERS.gm.active = true;
  USERS.gm2.active = true;
  USERS.gm3.active = false;
  game.user = USERS.gm2;
  game.combat = null;
  tradeRuntimeRepository.resetForTests();
  sharedReservationLedger.hydrate({});
  engine.resetEquipmentAuthorityForTests();
  engine.configureEquipmentAuthorityForTests({ resolveActor: async uuid => documents.get(uuid) ?? null });
  configureGmA();
  // R5: el recovery depende del relevo efectivo observado; GM-B observa la
  // reconexión de GM-A como en Foundry (userConnected), no un cambio silencioso.
  Hooks.callAll("userConnected", USERS.gm, true);
  await settle();
});

test("R4 F1 relevo real: GM-B ya conectado asume Primary al desconectarse GM-A y reconcilia sin otro drop", async () => {
  const state = await shieldInterruptedByGmADeath();
  gmADisconnects();
  await settle();
  await assertReconciled(state);
});

test("R4 F1 relevo real: user.active/activeGM recomputado después del hook en el mismo tick", async () => {
  const state = await shieldInterruptedByGmADeath();
  gmADisconnects({ flagBeforeHook: false });
  await settle();
  await assertReconciled(state);
});

test("R4 F1 relevo real: un paso previo de recovery que lanza no aborta el recovery de Actor", async () => {
  const state = await shieldInterruptedByGmADeath();
  const original = recoveryCoordinator.recover;
  recoveryCoordinator.recover = async () => { throw new Error("combat recovery boom"); };
  game.combat = { id: "combat-r4" };
  try {
    gmADisconnects();
    await settle();
  } finally {
    recoveryCoordinator.recover = original;
    game.combat = null;
  }
  await assertReconciled(state);
});

test("R4 F1 relevo real: eventos de relevo repetidos son idempotentes", async () => {
  const state = await shieldInterruptedByGmADeath();
  gmADisconnects();
  Hooks.callAll("userConnected", USERS.gm, false);
  Hooks.callAll("userConnected", USERS.owner, true);
  await settle();
  await assertReconciled(state);
  const writes = state.actor.log.length;
  Hooks.callAll("userConnected", USERS.gm3, false);
  Hooks.callAll("userConnected", USERS.gm, false);
  await settle();
  assert.equal(state.actor.log.length, writes, "sin escrituras adicionales");
  assert.equal(receipts(state.actor).filter(entry => entry.status === "completed").length, 1);
  await assertReconciled(state);
});

test("R4 F1 autoridad caducada: GM-A vuelve antes de que GM-B ejecute → GM-B no escribe", async () => {
  const state = await shieldInterruptedByGmADeath();
  gmADisconnects();
  USERS.gm.active = true; // reconexión en el mismo tick
  await settle();
  assert.equal(state.actor.log.length, state.writes, "ninguna escritura desde GM-B");
  assert.equal(state.actor.items.get("shield").system.equipado, false);
  assert.equal(receipts(state.actor)[0].status, "applying");
});

test("R4 F1 autoridad caducada a mitad del recovery: sin escrituras; el siguiente relevo completa", async () => {
  const state = await shieldInterruptedByGmADeath();
  const original = sharedReservationLedger.hydrateFromPersistence;
  sharedReservationLedger.hydrateFromPersistence = async function (...args) {
    sharedReservationLedger.hydrateFromPersistence = original;
    USERS.gm.active = true; // GM-A recupera la primacía mientras GM-B reconcilia
    return original.apply(this, args);
  };
  try {
    gmADisconnects();
    await settle();
  } finally {
    sharedReservationLedger.hydrateFromPersistence = original;
  }
  assert.ok(state.actor.log.slice(state.writes).every(entry => entry.kind !== "flags"), "sin flags con autoridad caducada");
  assert.equal(state.actor.items.get("shield").system.equipado, false);
  assert.notEqual(receipts(state.actor)[0].status, "completed");

  gmADisconnects();
  await settle();
  await assertReconciled(state);
});

test("R4 F1 relevo real preserva reservas Trade/Ground ajenas al Item reconciliado", async () => {
  const potion = { id: "potion", slot: "extra", equipable: false, cantidad: 3, tipoObjeto: "consumible" };
  const state = await shieldInterruptedByGmADeath([potion]);
  const item = state.actor.items.get("potion");
  // LEDGER-AUTH-01: la reserva previa la escribe y la firma GM-A, el Primary de ese momento.
  game.user = USERS.gm;
  try {
    await sharedReservationLedger.reserve({
      operationId: "trade:potion", domain: "trade", actorUuid: state.actor.uuid, itemUuid: item.uuid, quantity: 2
    }, { realQuantity: async () => Number(item.system.cantidad), authorityContext: authorityService.createWriteContext() });
  } finally {
    game.user = USERS.gm2;
  }
  const before = structuredClone(sharedReservationLedger.list());
  gmADisconnects();
  await settle();
  await assertReconciled(state);
  assert.deepEqual(sharedReservationLedger.list(), before);
  assert.equal(item.system.cantidad, 3);
});

// RUNTIME-CRYPTO-01 M9b: GM-B pide la operación, GM-A muere a mitad y GM-B
// hereda la autoridad mientras todavía espera la respuesta de GM-A.
async function gmBRequestInterrupted({ pendingItem = "shield" } = {}) {
  const extra = pendingItem === "shield" ? [] : [{ id: pendingItem, slot: "cabeza" }];
  const actor = makeActor({ items: [{ id: "shield", slot: "manoIzq" }, ...extra] });
  let slotWritten;
  let answer;
  let counter = 0;
  const slotPersisted = new Promise(done => { slotWritten = done; });
  actor.hooks.afterSlots = () => { slotWritten(); return new Promise(() => {}); };
  engine.configureEquipmentAuthorityForTests({
    resolveActor: async uuid => documents.get(uuid) ?? null,
    createTransactionId: () => `gm-b-tx-${actorCounter}-${++counter}`,
    requestPrimaryGM: (_action, payload) => {
      if (pendingItem === "shield") {
        void oldGmEngine.runEquipmentTransitionCommand(payload, { requestingUserId: "gm2", isPrimaryGM: true });
      }
      return new Promise(done => { answer = done; });
    }
  });
  if (pendingItem !== "shield") void oldGmEngine.equiparObjeto(actor, actor.items.get("shield"));
  const request = engine.equiparObjeto(actor, actor.items.get(pendingItem));
  await slotPersisted;
  await settle();
  const [receipt] = receipts(actor);
  assert.equal(receipt.status, "applying");
  actor.hooks.afterSlots = null;
  return {
    actor, transactionId: receipt.transactionId, writes: actor.log.length,
    timeout: () => { answer({ ok: false, reasonCode: "SOCKET_TIMEOUT" }); return request; }
  };
}

for (const [pendingItem, label] of [["shield", "la misma operación"], ["helmet", "otra operación del mismo Actor"]]) {
  test(`RUNTIME-CRYPTO-01 M9b: GM-B hereda la autoridad mientras espera ${label} → reconcilia sin otra acción`, async () => {
    const state = await gmBRequestInterrupted({ pendingItem });
    gmADisconnects();
    await assertReconciled(state); // sin esperar el timeout del pedido
    const writes = state.actor.log.length;

    assert.equal(engine.isEquipmentTransitionInFlight(state.actor), true, "la recuperación no libera la espera ajena");
    assert.equal(await state.timeout(), false);
    assert.equal(engine.isEquipmentTransitionInFlight(state.actor), false);
    assert.equal(state.actor.log.length, writes, "el timeout tardío no escribe");
    assert.equal(await engine.desequiparObjeto(state.actor, state.actor.items.get("shield")), true, warnings.join(" | "));
    assertConsistent(state.actor);
  });
}
