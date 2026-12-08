// DND-01 R3 (Ola 1) — recovery automático de equipment.transition.
// El "nuevo Primary" usa el cableado de producción: registerEquipmentCommands,
// recoveryCoordinator, transactionCoordinator, actorReceiptStore,
// authorityService y sharedReservationLedger singletons. El "GM anterior" es
// otra instancia del motor con su propio TransactionCoordinator/ReceiptStore
// (otro proceso); ambos comparten solo el estado durable del Actor (flags).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let randomCounter = 0;
globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source),
    randomID: () => `r3rec-${++randomCounter}`
  }
};
const warnings = [];
globalThis.ui = { notifications: { warn(m) { warnings.push(m); }, info() {}, error(m) { warnings.push(m); } } };

const USERS = {
  gm: { id: "gm", isGM: true, active: true },
  gm2: { id: "gm2", isGM: true, active: false },
  gm3: { id: "gm3", isGM: true, active: false },
  owner: { id: "owner", isGM: false, active: true }
};
const users = Object.values(USERS);
users.get = id => users.find(user => user.id === id) ?? null;
globalThis.game = { user: USERS.gm, users, system: { id: "mtrol" }, socket: { emit() {}, on() {} } };
const documents = new Map();
globalThis.fromUuid = async uuid => documents.get(String(uuid)) ?? null;

const engine = await import("../scripts/items/equipment-engine.js");
const oldGmEngine = await import("../scripts/items/equipment-engine.js?instance=old-gm");
const ownerEngine = await import("../scripts/items/equipment-engine.js?instance=owner");
const { registerEquipmentCommands, dispatchEquipmentSocketCommand, EQUIPMENT_SOCKET_ACTION } =
  await import("../scripts/runtime/equipment-commands.js");
const { recoveryCoordinator } = await import("../scripts/runtime/runtime-foundation.js");
const { authorityService, AuthorityService } = await import("../scripts/core/authority-service.js");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { ReceiptStore } = await import("../scripts/runtime/receipt-store.js");
const { ActorRuntimeRepository } = await import("../scripts/runtime/actor-runtime-repository.js");
const { sharedReservationLedger, tradeRuntimeRepository } =
  await import("../scripts/trade/trade-runtime-repository.js");

// Cableado de producción (init.js).
registerEquipmentCommands();

const SLOT_IDS = ["cabeza", "cuello", "hombros", "brazos", "pecho", "piernas", "pies", "manoIzq", "manoDer", "extra"];
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
let actorCounter = 0;

function setPrimary(id) {
  for (const user of users) if (user.isGM) user.active = user.id === id;
  game.user = USERS[id];
}

function makeActor({ equipped = {}, items: itemSpecs = [] } = {}) {
  actorCounter += 1;
  const items = [];
  items.get = id => items.find(item => item.id === id) ?? null;
  const actor = {
    id: `rec-${actorCounter}`,
    uuid: `Actor.rec-${actorCounter}`,
    documentName: "Actor",
    type: "personaje",
    name: "R3",
    flags: {},
    hooks: {},
    log: [],
    items,
    system: { atributos: { fuerza: 3 }, equipamiento: Object.fromEntries(SLOT_IDS.map(slot => [slot, equipped[slot] ?? ""])) },
    testUserPermission(user, permission) { return permission === "OWNER" && user?.id === "owner"; },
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
      system: { slot: spec.slot ?? "cabeza", equipable: true, equipado: spec.equipado ?? false, cantidad: spec.cantidad ?? 1, peso: 1, tipoObjeto: "armadura" },
      toObject() { return structuredClone({ _id: this.id, system: this.system }); }
    };
    items.push(item);
    documents.set(item.uuid, item);
  }
  documents.set(actor.uuid, actor);
  return actor;
}

function receipts(actor) {
  return Object.values(actor.flags?.mtrol?.transactionRuntime?.receipts ?? {});
}

function snapshot(actor) {
  return JSON.stringify({
    slots: actor.system.equipamiento,
    items: actor.items.map(item => ({ id: item.id, equipado: item.system.equipado, cantidad: item.system.cantidad }))
  });
}

function assertConsistent(actor) {
  const referenced = new Set(Object.values(actor.system.equipamiento).filter(Boolean));
  for (const item of actor.items) assert.equal(item.system.equipado === true, referenced.has(item.id), `flag de ${item.id}`);
}

function configureOldGm() {
  // Proceso del GM anterior: autoridad propia (cree ser gm) y TC/stores propios.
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
    createTransactionId: () => `old-tx-${actorCounter}-${++counter}`
  });
}

const runRecovery = () => recoveryCoordinator.recoverActorTransactions([...documents.values()].filter(doc => doc.documentName === "Actor"), {
  isPrimaryGM: authorityService.isPrimaryGM(),
  notify: message => warnings.push(message)
});

async function interruptedBetweenSlotAndFlags() {
  // A equipado; equipar B. El Primary cambia tras escribir el slot y antes del flag.
  const actor = makeActor({ equipped: { cabeza: "helmet-a" }, items: [{ id: "helmet-a", equipado: true }, { id: "helmet-b" }] });
  actor.hooks.afterSlots = async () => { actor.hooks.afterSlots = null; setPrimary("gm2"); };
  assert.equal(await oldGmEngine.equiparObjeto(actor, actor.items.get("helmet-b")), false);
  assert.deepEqual(actor.log.map(entry => entry.kind), ["slots"], "sin escrituras con autoridad caducada");
  assert.equal(actor.system.equipamiento.cabeza, "helmet-b");
  assert.equal(actor.items.get("helmet-b").system.equipado, false, "estado parcial: slot sin flag");
  const [receipt] = receipts(actor);
  assert.equal(receipt.status, "recovery-required");
  return { actor, transactionId: receipt.transactionId };
}

test.beforeEach(() => {
  documents.clear();
  warnings.length = 0;
  setPrimary("gm");
  tradeRuntimeRepository.resetForTests();
  sharedReservationLedger.hydrate({});
  engine.resetEquipmentAuthorityForTests();
  engine.configureEquipmentAuthorityForTests({ resolveActor: async uuid => documents.get(uuid) ?? null });
  configureOldGm();
});

test("R3 cambio de Primary entre slot y flags: el nuevo Primary reconcilia sin otra operación de equipamiento", async () => {
  const { actor, transactionId } = await interruptedBetweenSlotAndFlags();
  const result = await runRecovery();
  assert.deepEqual(result.completedIds, [transactionId]);
  assert.deepEqual(result.requiredIds, []);
  assertConsistent(actor);
  assert.equal(actor.system.equipamiento.cabeza, "helmet-b");
  assert.equal(actor.items.get("helmet-b").system.equipado, true);
  assert.equal(actor.items.get("helmet-a").system.equipado, false);
  assert.ok(actor.log.slice(1).every(entry => entry.kind === "flags"), "recovery deriva flags, no reescribe slots");
  const receipt = receipts(actor).find(entry => entry.transactionId === transactionId);
  assert.equal(receipt.status, "completed");
  assert.equal(receipt.result.recovered, true);
  assert.deepEqual(actor.items.map(item => [item.id, item.system.cantidad]), [["helmet-a", 1], ["helmet-b", 1]]);
});

test("R3 reinicio del GM a mitad de la transición: el arranque reconcilia el receipt durable", async () => {
  const actor = makeActor({ items: [{ id: "helmet" }] });
  const slotApplied = deferred();
  actor.hooks.afterSlots = async () => { slotApplied.resolve(); await new Promise(() => {}); };
  oldGmEngine.equiparObjeto(actor, actor.items.get("helmet")); // el proceso muere aquí
  await slotApplied.promise;
  const [receipt] = receipts(actor);
  assert.equal(receipt.status, "applying");
  assert.ok(receipt.checkpoints?.["equipment-planned"]);
  actor.hooks.afterSlots = null;

  // Nuevo proceso del mismo GM: solo existe el estado durable.
  const result = await runRecovery();
  assert.deepEqual(result.completedIds, [receipt.transactionId]);
  assertConsistent(actor);
  assert.equal(actor.items.get("helmet").system.equipado, true);
  assert.equal(receipts(actor)[0].status, "completed");
});

test("R3 recovery repetido y concurrente es idempotente: una sola escritura de reconciliación", async () => {
  const { actor, transactionId } = await interruptedBetweenSlotAndFlags();
  const [first, second] = await Promise.all([runRecovery(), runRecovery()]);
  assert.ok([...first.completedIds, ...second.completedIds].includes(transactionId));
  assert.deepEqual([...first.requiredIds, ...second.requiredIds], []);
  const writesAfterFirst = actor.log.length;
  const state = snapshot(actor);
  assert.equal(actor.log.filter(entry => entry.kind === "flags").length, 1);
  const third = await runRecovery();
  const fourth = await runRecovery();
  assert.deepEqual([...third.completedIds, ...fourth.completedIds], []);
  assert.equal(actor.log.length, writesAfterFirst, "sin escrituras adicionales");
  assert.equal(snapshot(actor), state);
  assertConsistent(actor);
});

test("R3 autoridad caducada durante el recovery: no escribe ni cierra el receipt; el Primary vigente completa", async () => {
  const { actor, transactionId } = await interruptedBetweenSlotAndFlags();
  const writes = actor.log.length;
  const original = sharedReservationLedger.hydrateFromPersistence;
  sharedReservationLedger.hydrateFromPersistence = async function (...args) {
    sharedReservationLedger.hydrateFromPersistence = original;
    // gm2 pierde la autoridad mientras reconcilia; gm3 la toma.
    USERS.gm2.active = false;
    USERS.gm3.active = true;
    return original.apply(this, args);
  };
  let result;
  try {
    result = await runRecovery();
  } finally {
    sharedReservationLedger.hydrateFromPersistence = original;
  }
  assert.deepEqual(result.requiredIds, [transactionId]);
  assert.equal(actor.log.length, writes, "ninguna escritura con autoridad caducada");
  assert.equal(receipts(actor)[0].status, "recovery-required");
  assert.equal(actor.items.get("helmet-b").system.equipado, false);

  setPrimary("gm3");
  const retry = await runRecovery();
  assert.deepEqual(retry.completedIds, [transactionId]);
  assertConsistent(actor);
});

test("R3 recovery respeta receipts terminales y no escribe", async () => {
  const actor = makeActor({ items: [{ id: "helmet", equipado: true }] }); // incoherente a propósito
  const base = { command: "equipment.transition", itemId: "helmet", operation: "equip", createdAt: Date.now(), updatedAt: Date.now() };
  await actor.setFlag("mtrol", "transactionRuntime", {
    schemaVersion: 1,
    revision: 1,
    receipts: {
      a: { ...base, transactionId: "done", status: "completed", result: { ok: true } },
      b: { ...base, transactionId: "noop", status: "failed", failureSafety: "no-effects" },
      c: { ...base, transactionId: "back", status: "failed", failureSafety: "rolled-back" }
    }
  });
  const result = await runRecovery();
  assert.deepEqual(result.completedIds, []);
  assert.deepEqual(result.requiredIds, []);
  assert.equal(actor.log.length, 0);
  assert.equal(actor.items.get("helmet").system.equipado, true);
});

test("R3 sin autoridad no hay discovery ni escrituras; la reconciliación directa exige Primary", async () => {
  const { actor, transactionId } = await interruptedBetweenSlotAndFlags();
  const writes = actor.log.length;
  setPrimary("gm2");
  game.user = USERS.owner;
  const result = await runRecovery();
  assert.equal(result.recovered, false);
  await assert.rejects(engine.recoverEquipmentTransaction(actor, transactionId),
    error => error.reasonCode === "EQUIPMENT_NOT_PRIMARY_GM");
  assert.equal(actor.log.length, writes);
  assert.equal(receipts(actor)[0].status, "recovery-required");
});

test("R3 ACK perdido y replay con el mismo transactionId: sin segunda aplicación; payload distinto conflictúa", async () => {
  const actor = makeActor({ items: [{ id: "helmet" }, { id: "boots", slot: "pies" }] });
  let sent = null;
  ownerEngine.resetEquipmentAuthorityForTests();
  ownerEngine.configureEquipmentAuthorityForTests({
    authority: new AuthorityService({ getUsers: () => users, getCurrentUser: () => USERS.owner }),
    reservationLedger: null,
    resolveActor: async uuid => documents.get(uuid) ?? null,
    getCurrentUser: () => USERS.owner,
    createTransactionId: () => "lost-ack-tx",
    requestPrimaryGM: async (action, payload, options) => {
      sent = { action, payload: structuredClone(payload), transactionId: options.transactionId };
      await dispatchEquipmentSocketCommand({ action, payload, transactionId: options.transactionId, requestingUserId: "owner" }, { isPrimaryGM: true });
      return { ok: false, error: "El GM no respondió a tiempo.", reasonCode: "SOCKET_TIMEOUT", result: null };
    }
  });
  assert.equal(await ownerEngine.equiparObjeto(actor, actor.items.get("helmet")), false);
  assert.match(warnings.join("|"), /no confirmo el cambio/);
  assert.equal(actor.items.get("helmet").system.equipado, true, "el GM sí aplicó");
  const writes = actor.log.length;

  const replay = await dispatchEquipmentSocketCommand({ ...sent, requestingUserId: "owner" }, { isPrimaryGM: true });
  assert.equal(replay.result.ok, true);
  assert.equal(replay.result.transactionId, "lost-ack-tx");
  assert.equal(actor.log.length, writes, "replay sin escrituras");

  const conflicting = await dispatchEquipmentSocketCommand({
    ...sent, payload: { ...sent.payload, itemId: "boots" }, requestingUserId: "owner"
  }, { isPrimaryGM: true });
  assert.equal(conflicting.result.ok, false);
  assert.equal(actor.items.get("boots").system.equipado, false);
  assert.equal(actor.log.length, writes);
  assertConsistent(actor);
});

test("R3 replay del transactionId de una transición interrumpida reconcilia una sola vez", async () => {
  const { actor, transactionId } = await interruptedBetweenSlotAndFlags();
  const payload = { actorUuid: actor.uuid, itemId: "helmet-b", operation: "equip", transactionId };
  const first = await dispatchEquipmentSocketCommand({ action: EQUIPMENT_SOCKET_ACTION, payload, transactionId, requestingUserId: "owner" }, { isPrimaryGM: true });
  assert.equal(first.result.ok, true);
  assert.equal(first.result.recovered, true);
  const writes = actor.log.length;
  const second = await dispatchEquipmentSocketCommand({ action: EQUIPMENT_SOCKET_ACTION, payload, transactionId, requestingUserId: "owner" }, { isPrimaryGM: true });
  assert.equal(second.result.ok, true);
  assert.equal(actor.log.length, writes);
  assertConsistent(actor);
});

test("R3 cableado: equipment.transition queda registrado en RecoveryCoordinator y ready.js lo ejecuta al arrancar y al cambiar Primary", () => {
  assert.equal(recoveryCoordinator.hasActorReconciler?.("equipment.transition"), true);
  const ready = readFileSync(new URL("../scripts/core/ready.js", import.meta.url), "utf8");
  const hook = ready.slice(ready.indexOf("Hooks.on(\"updateUser\""), ready.indexOf("export async function readyMtrol"));
  assert.match(hook, /recoverActorRuntime\(\)/);
  // R5: el arranque usa el mismo pase serializado (startRecoveryPass) que ejecuta recoverActorRuntime().
  assert.match(ready.slice(ready.indexOf("export async function readyMtrol")), /startRecoveryPass\("startup"\)/);
});
