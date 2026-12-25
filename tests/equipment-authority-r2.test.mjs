// DND-01 R2 (Ola 1): autoridad de equipamiento en el Primary GM.
// Convierte en tests permanentes las reproducciones de QA Codex: exclusión por
// Actor, concurrencia GM/Owner y Owner/Owner, reservas Trade/Ground visibles
// solo en el GM, fallos de mutación, liberación del bloqueo y Primary GM
// ausente o cambiante. Cada "cliente" es una instancia propia del módulo
// equipment-engine (su propio Map de exclusión); el GM ejecuta con su propio
// TransactionCoordinator sobre un ReceiptStore compartido (flags durables).
import test from "node:test";
import assert from "node:assert/strict";

class MockActorSheet {
  constructor(actor) {
    this.actor = actor;
    this.options = {};
    this.position = {};
  }

  static get defaultOptions() { return {}; }
  render() {}
}

let randomCounter = 0;
globalThis.foundry = {
  appv1: { sheets: { ActorSheet: MockActorSheet } },
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source),
    randomID: () => `r2-${++randomCounter}`
  }
};

const warnings = [];
const errors = [];
globalThis.ui = {
  notifications: {
    warn(message) { warnings.push(message); },
    info() {},
    error(message) { errors.push(message); }
  }
};

const USERS = {
  gm: { id: "gm", isGM: true, active: true, targets: new Set() },
  gm2: { id: "gm2", isGM: true, active: false, targets: new Set() },
  owner: { id: "owner", isGM: false, active: true, targets: new Set() },
  owner2: { id: "owner2", isGM: false, active: true, targets: new Set() },
  observer: { id: "observer", isGM: false, active: true, targets: new Set() }
};
const USER_LIST = Object.values(USERS);

globalThis.game = {
  user: USERS.gm,
  users: USER_LIST,
  system: { id: "mtrol", version: "1.2.5" },
  socket: { emit() {}, on() {} }
};
globalThis.Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));
globalThis.Item = { implementation: { async fromDropData() { return null; } } };

const gmEngine = await import("../scripts/items/equipment-engine.js");
const gm2Engine = await import("../scripts/items/equipment-engine.js?instance=gm2");
const ownerEngine = await import("../scripts/items/equipment-engine.js?instance=owner");
const owner2Engine = await import("../scripts/items/equipment-engine.js?instance=owner2");
const { dispatchEquipmentSocketCommand } = await import("../scripts/runtime/equipment-commands.js");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { ReceiptStore } = await import("../scripts/runtime/receipt-store.js");
const { ActorRuntimeRepository } = await import("../scripts/runtime/actor-runtime-repository.js");
const { AuthorityService } = await import("../scripts/core/authority-service.js");
const { MTROL_GM_REQUIRED_MESSAGE } = await import("../scripts/core/socket-requests.js");
const { SharedReservationLedger, RESERVATION_STATES } =
  await import("../scripts/runtime/shared-reservation-ledger.js");
const { configureTradeReservationBoundary } =
  await import("../scripts/trade/trade-reservation-boundary.js");
const { PersonajeSheet, buildInternalItemDragData } =
  await import("../scripts/sheets/actors/personaje-sheet.js");

const SLOT_IDS = [
  "cabeza", "cuello", "hombros", "brazos", "pecho",
  "piernas", "pies", "manoIzq", "manoDer", "extra"
];

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

let world;

function createWorld() {
  for (const user of USER_LIST) user.active = user.id !== "gm2";
  const ledger = new SharedReservationLedger();
  const store = new ReceiptStore({ repository: new ActorRuntimeRepository() });
  const actors = new Map();
  const authorityFor = id => new AuthorityService({
    getUsers: () => USER_LIST,
    getCurrentUser: () => USERS[id]
  });
  const gmAuthority = authorityFor("gm");
  const gm2Authority = authorityFor("gm2");
  const coordinatorFor = authority => new TransactionCoordinator({
    combatReceiptStore: store,
    actorReceiptStore: store,
    authority
  });
  const state = {
    ledger,
    store,
    actors,
    gmContext: 0,
    reservationReads: [],
    dispatched: [],
    remoteOverride: null
  };
  let counter = 0;
  const resolveActor = async uuid => actors.get(uuid) ?? null;

  configureTradeReservationBoundary({
    getGlobalReservedQuantity: (actorUuid, reference) => {
      state.reservationReads.push(state.gmContext > 0 ? "gm" : "client");
      return ledger.reservedQuantity(actorUuid, reference?.itemUuid ?? reference?.itemId);
    }
  });

  async function runOnPrimary(action, payload, options, requestingUserId) {
    const gmAuthorityView = gmAuthority.resolvePrimaryGM();
    state.dispatched.push({ requestingUserId, primary: gmAuthorityView?.id ?? null });
    if (gmAuthorityView?.id === "gm") {
      return (await dispatchEquipmentSocketCommand({
        action, payload, requestingUserId,
        transactionId: options.transactionId ?? payload.transactionId
      }, { isPrimaryGM: gmAuthority.isPrimaryGM("gm") })).result;
    }
    return gm2Engine.runEquipmentTransitionCommand(
      { ...payload, transactionId: options.transactionId ?? payload.transactionId },
      { requestingUserId, isPrimaryGM: gm2Authority.isPrimaryGM("gm2") }
    );
  }

  const loopback = requestingUserId => async (action, payload, options = {}) => {
    if (state.remoteOverride) return state.remoteOverride(action, payload, options);
    if (!gmAuthority.resolvePrimaryGM()) {
      return { ok: false, error: MTROL_GM_REQUIRED_MESSAGE, result: null };
    }
    state.gmContext += 1;
    try {
      const result = await runOnPrimary(action, payload, options, requestingUserId);
      return { ok: true, error: null, result };
    } catch (error) {
      return { ok: false, error: error.message, reasonCode: error.reasonCode ?? "COMMAND_REJECTED", result: null };
    } finally {
      state.gmContext -= 1;
    }
  };

  const base = {
    reservationLedger: ledger,
    resolveActor,
    createTransactionId: () => `tx-${++counter}`
  };
  gmEngine.resetEquipmentAuthorityForTests();
  gmEngine.configureEquipmentAuthorityForTests({
    ...base,
    authority: gmAuthority,
    transactionCoordinator: coordinatorFor(gmAuthority),
    getCurrentUser: () => game.user,
    requestPrimaryGM: loopback("gm")
  });
  gm2Engine.resetEquipmentAuthorityForTests();
  gm2Engine.configureEquipmentAuthorityForTests({
    ...base,
    authority: gm2Authority,
    transactionCoordinator: coordinatorFor(gm2Authority),
    getCurrentUser: () => USERS.gm2,
    requestPrimaryGM: loopback("gm2")
  });
  for (const [engine, id] of [[ownerEngine, "owner"], [owner2Engine, "owner2"]]) {
    engine.resetEquipmentAuthorityForTests();
    engine.configureEquipmentAuthorityForTests({
      ...base,
      // El cliente no ve el ledger del GM: ninguna lectura de reservas local.
      reservationLedger: null,
      authority: authorityFor(id),
      getCurrentUser: () => USERS[id],
      requestPrimaryGM: loopback(id)
    });
  }
  return state;
}

function createItem(id, { slot = "cabeza", equipado = false, cantidad = 1, actorUuid = "Actor.r2" } = {}) {
  return {
    id,
    uuid: `${actorUuid}.Item.${id}`,
    name: id,
    img: "icons/svg/item-bag.svg",
    type: "objeto",
    system: { slot, equipable: true, equipado, cantidad, peso: 1, tipoObjeto: "armadura" },
    toObject() { return structuredClone({ ...this, parent: undefined }); }
  };
}

function createActor(items, equipped = {}, {
  uuid = "Actor.r2",
  delayMs = 0,
  blockReservedFlags = false,
  failFlags = 0,
  failSlots = 0,
  onSlotWrite = null,
  onFlagWrite = null
} = {}) {
  const collection = [...items];
  collection.get = id => collection.find(item => item.id === id) ?? null;
  const log = [];
  const actor = {
    id: uuid.split(".").at(-1),
    uuid,
    name: "R2",
    type: "personaje",
    items: collection,
    log,
    system: {
      atributos: { fuerza: 3 },
      equipamiento: Object.fromEntries(SLOT_IDS.map(slot => [slot, equipped[slot] ?? ""]))
    },
    testUserPermission(user, permission) {
      return permission === "OWNER" && ["owner", "owner2"].includes(user?.id);
    },
    async update(changes) {
      log.push({ kind: "slots", changes: structuredClone(changes) });
      await onSlotWrite?.(changes);
      if (delayMs) await tick(delayMs);
      if (failSlots > 0) { failSlots -= 1; throw new Error("fallo simulado de slots"); }
      for (const [path, value] of Object.entries(changes)) {
        if (!path.startsWith("system.equipamiento.")) continue;
        this.system.equipamiento[path.slice("system.equipamiento.".length)] = value;
      }
    },
    async updateEmbeddedDocuments(_type, updates) {
      log.push({ kind: "flags", updates: structuredClone(updates) });
      await onFlagWrite?.(updates);
      if (delayMs) await tick(delayMs);
      if (failFlags > 0) { failFlags -= 1; throw new Error("fallo simulado de flags"); }
      for (const update of updates) {
        const item = collection.get(update._id);
        if (!item || !Object.hasOwn(update, "system.equipado")) continue;
        // Simula el hook preUpdateItem de reservas Trade en el GM: cancela en
        // silencio equipado=true sobre un Item reservado.
        if (blockReservedFlags && update["system.equipado"] === true &&
            world.ledger.reservedQuantity(uuid, item.uuid) > 0) continue;
        item.system.equipado = update["system.equipado"];
      }
      return updates;
    }
  };
  for (const item of items) item.parent = actor;
  world.actors.set(uuid, actor);
  return actor;
}

function referencedIds(actor) {
  return new Set(Object.values(actor.system.equipamiento).filter(Boolean));
}

function assertConsistent(actor) {
  const referenced = referencedIds(actor);
  for (const item of actor.items) {
    assert.equal(item.system.equipado === true, referenced.has(item.id), `flag de ${item.id}`);
  }
}

function assertNotInterleaved(actor) {
  // Cada transición escribe slots y luego flags; nunca dos transiciones mezcladas.
  const kinds = actor.log.map(entry => entry.kind);
  for (let index = 1; index < kinds.length; index += 1) {
    assert.notDeepEqual([kinds[index - 1], kinds[index]], ["slots", "slots"], kinds.join(","));
  }
}

function receipts(actor) {
  return Object.values(world.store.repository.read(actor)?.receipts ?? {});
}

function dropEvent(data, { slot = "", inventory = false } = {}) {
  const slotElement = slot ? { dataset: { slot } } : null;
  const inventoryElement = inventory ? { className: "mtrol-inventory-list-region" } : null;
  return {
    preventDefault() {},
    dataTransfer: { getData() { return JSON.stringify(data); } },
    target: {
      closest(selector) {
        if (selector.includes("equipment-slot")) return slotElement;
        if (selector.includes("inventory-list-region")) return inventoryElement;
        return null;
      }
    }
  };
}

async function reserve(actor, item, domain) {
  return world.ledger.reserve({
    operationId: `${domain}:${item.id}`,
    domain,
    actorUuid: actor.uuid,
    itemUuid: item.uuid,
    quantity: 1
  }, { realQuantity: async () => Number(item.system.cantidad) });
}

test.beforeEach(() => {
  world = createWorld();
  game.user = USERS.gm;
  warnings.length = 0;
  errors.length = 0;
});

test("R2 D01 dos hojas del mismo Actor comparten la exclusión por Actor (GM local y Owner remoto)", async () => {
  for (const user of [USERS.gm, USERS.owner]) {
    world = createWorld();
    game.user = user;
    const helmetA = createItem("helmet-a");
    const helmetB = createItem("helmet-b");
    const actor = createActor([helmetA, helmetB], {}, { delayMs: 3 });
    const sheetOne = new PersonajeSheet(actor);
    const sheetTwo = new PersonajeSheet(actor);
    // El motor (y no la hoja) usa el UUID canónico del Actor como clave.
    gmEngine.configureEquipmentAuthorityForTests({
      authority: new AuthorityService({ getUsers: () => USER_LIST, getCurrentUser: () => USERS.gm }),
      transactionCoordinator: new TransactionCoordinator({
        combatReceiptStore: world.store,
        actorReceiptStore: world.store,
        authority: null
      }),
      reservationLedger: world.ledger,
      resolveActor: async uuid => world.actors.get(uuid) ?? null,
      getCurrentUser: () => game.user,
      createTransactionId: () => `sheet-${++randomCounter}`,
      requestPrimaryGM: async (action, payload, options = {}) => ({
        ok: true,
        error: null,
        result: (await dispatchEquipmentSocketCommand({
          action, payload, requestingUserId: game.user.id, transactionId: options.transactionId
        }, { isPrimaryGM: true })).result
      })
    });

    const results = await Promise.all([
      sheetOne._onDrop(dropEvent(buildInternalItemDragData(actor, helmetA), { slot: "cabeza" })),
      sheetTwo._onDrop(dropEvent(buildInternalItemDragData(actor, helmetB), { slot: "cabeza" }))
    ]);

    assert.deepEqual(results, [true, false], user.id);
    assert.equal(actor.system.equipamiento.cabeza, helmetA.id);
    assertConsistent(actor);
    assert.match(warnings.join("|"), /Espera a que termine/);
    assert.equal(gmEngine.isEquipmentTransitionInFlight(actor), false);
    assert.equal(gmEngine.isEquipmentTransitionInFlight(actor.uuid), false);
    warnings.length = 0;
  }
});

test("R2 D01 equipar y desequipar simultáneos en el mismo cliente comparten exclusión", async () => {
  const helmetA = createItem("helmet-a", { equipado: true });
  const boots = createItem("boots", { slot: "pies" });
  const actor = createActor([helmetA, boots], { cabeza: helmetA.id }, { delayMs: 3 });

  const results = await Promise.all([
    gmEngine.equiparObjeto(actor, boots),
    gmEngine.desequiparObjeto(actor, helmetA)
  ]);

  assert.deepEqual(results, [true, false]);
  assert.equal(actor.system.equipamiento.pies, boots.id);
  assert.equal(actor.system.equipamiento.cabeza, helmetA.id);
  assertConsistent(actor);
  assert.equal(gmEngine.isEquipmentTransitionInFlight(actor), false);
});

test("R2 D02 GM local y Owner remoto concurrentes: una sola transición gana y no hay estado mixto", async () => {
  const helmetA = createItem("helmet-a");
  const helmetB = createItem("helmet-b");
  const actor = createActor([helmetA, helmetB], {}, { delayMs: 3 });

  const results = await Promise.all([
    ownerEngine.equiparObjeto(actor, helmetA),
    gmEngine.equiparObjeto(actor, helmetB)
  ]);

  // Resolución válida: una se rechaza (exclusión) o ambas se serializan en el
  // GM; nunca un estado mixto ni escrituras intercaladas.
  const successes = results.filter(Boolean).length;
  assert.ok(successes >= 1, JSON.stringify(results));
  assert.equal(actor.log.length, successes * 2);
  assertNotInterleaved(actor);
  assertConsistent(actor);
  assert.equal(referencedIds(actor).size, 1);
  const lastSlots = actor.log.filter(entry => entry.kind === "slots").at(-1).changes;
  assert.equal(actor.system.equipamiento.cabeza, lastSlots["system.equipamiento.cabeza"]);
  // El Owner nunca escribió: su única vía fue el Primary GM.
  assert.ok(world.dispatched.every(entry => entry.primary === "gm"));
  assert.equal(ownerEngine.isEquipmentTransitionInFlight(actor), false);
  assert.equal(gmEngine.isEquipmentTransitionInFlight(actor), false);
});

test("R2 D02 dos Owners concurrentes se serializan en el GM leyendo el estado vigente", async () => {
  const helmetA = createItem("helmet-a");
  const helmetB = createItem("helmet-b");
  const actor = createActor([helmetA, helmetB], {}, { delayMs: 3 });

  const results = await Promise.all([
    ownerEngine.equiparObjeto(actor, helmetA),
    owner2Engine.equiparObjeto(actor, helmetB)
  ]);

  assert.deepEqual(results, [true, true]);
  assertConsistent(actor);
  assertNotInterleaved(actor);
  assert.deepEqual(actor.log.map(entry => entry.kind), ["slots", "flags", "slots", "flags"]);
  // Qué pedido toma primero la exclusión del Actor no está definido. Sí lo está
  // que cada uno se aplique una vez, que gane el último y que el otro quede desequipado.
  const applied = actor.log.filter(entry => entry.kind === "slots")
    .map(entry => entry.changes["system.equipamiento.cabeza"]);
  assert.deepEqual([...applied].sort(), [helmetA.id, helmetB.id]);
  const [replaced, winner] = applied[1] === helmetB.id ? [helmetA, helmetB] : [helmetB, helmetA];
  assert.equal(actor.system.equipamiento.cabeza, winner.id);
  assert.equal(winner.system.equipado, true);
  assert.equal(replaced.system.equipado, false);
  assert.deepEqual(world.dispatched.map(entry => entry.requestingUserId).sort(), ["owner", "owner2"]);
  assert.ok(receipts(actor).every(receipt => receipt.status === "completed"));
});

test("R2 D02 Owner/Owner equipar y desequipar simultáneos quedan consistentes", async () => {
  const helmetA = createItem("helmet-a", { equipado: true });
  const helmetB = createItem("helmet-b");
  const actor = createActor([helmetA, helmetB], { cabeza: helmetA.id }, { delayMs: 3 });

  const results = await Promise.all([
    ownerEngine.desequiparObjeto(actor, helmetA),
    owner2Engine.equiparObjeto(actor, helmetB)
  ]);

  assert.deepEqual(results, [true, true]);
  assert.equal(actor.system.equipamiento.cabeza, helmetB.id);
  assertConsistent(actor);
  assertNotInterleaved(actor);
});

test("R2 D02 el GM valida permisos y propiedad: observador y payload ajeno se rechazan sin escrituras", async () => {
  const helmet = createItem("helmet");
  const actor = createActor([helmet]);

  const asObserver = await dispatchEquipmentSocketCommand({
    action: "mtrolEquipmentTransition",
    requestingUserId: "observer",
    transactionId: "forged-1",
    payload: { actorUuid: actor.uuid, itemId: helmet.id, operation: "equip", transactionId: "forged-1" }
  }, { isPrimaryGM: true });
  assert.equal(asObserver.result.ok, false);
  assert.equal(asObserver.result.reasonCode, "EQUIPMENT_PERMISSION_DENIED");

  const injected = await dispatchEquipmentSocketCommand({
    action: "mtrolEquipmentTransition",
    requestingUserId: "owner",
    transactionId: "forged-2",
    payload: { actorUuid: actor.uuid, itemId: helmet.id, operation: "equip", transactionId: "forged-2", slot: "pecho" }
  }, { isPrimaryGM: true });
  assert.equal(injected.result.reasonCode, "EQUIPMENT_PAYLOAD_INVALID");

  const foreignItem = await dispatchEquipmentSocketCommand({
    action: "mtrolEquipmentTransition",
    requestingUserId: "owner",
    transactionId: "forged-3",
    payload: { actorUuid: actor.uuid, itemId: "not-here", operation: "equip", transactionId: "forged-3" }
  }, { isPrimaryGM: true });
  assert.equal(foreignItem.result.reasonCode, "EQUIPMENT_ITEM_NOT_FOUND");

  await assert.rejects(dispatchEquipmentSocketCommand({
    action: "mtrolEquipmentTransition",
    requestingUserId: "owner",
    transactionId: "forged-4",
    payload: { actorUuid: actor.uuid, itemId: helmet.id, operation: "equip", transactionId: "forged-4" }
  }, { isPrimaryGM: false }), /Primary GM/);

  assert.equal(actor.log.length, 0);
  assert.equal(helmet.system.equipado, false);
});

for (const domain of ["trade", "ground"]) {
  test(`R2 D03 reserva ${domain} visible solo en el GM bloquea el equipamiento del Owner`, async () => {
    const helmet = createItem("helmet");
    const actor = createActor([helmet]);
    await reserve(actor, helmet, domain);
    const reservationBefore = structuredClone(world.ledger.list());

    game.user = USERS.owner;
    assert.equal(await ownerEngine.equiparObjeto(actor, helmet), false);

    assert.equal(actor.log.length, 0);
    assert.equal(actor.system.equipamiento.cabeza, "");
    assert.equal(helmet.system.equipado, false);
    assert.equal(helmet.system.cantidad, 1);
    assert.equal(actor.items.length, 1);
    assert.deepEqual(world.ledger.list(), reservationBefore);
    assert.match(warnings.join("|"), /reservado/);
    // La decisión se tomó con el ledger del GM; el cliente no consultó reservas.
    assert.ok(world.reservationReads.length > 0);
    assert.deepEqual([...new Set(world.reservationReads)], ["gm"]);
    assert.equal(ownerEngine.isEquipmentTransitionInFlight(actor), false);
  });
}

test("R2 D03 reserva adquirida durante el equipamiento: el hook bloquea el flag y se compensa sin TOCTOU", async () => {
  const helmetA = createItem("helmet-a", { equipado: true });
  const helmetB = createItem("helmet-b");
  let reservedDuringWrite = false;
  const actor = createActor([helmetA, helmetB], { cabeza: helmetA.id }, {
    blockReservedFlags: true,
    onSlotWrite: async () => {
      if (reservedDuringWrite) return;
      reservedDuringWrite = true;
      await reserve(actor, helmetB, "trade");
    }
  });

  assert.equal(await ownerEngine.equiparObjeto(actor, helmetB), false);

  assert.equal(actor.system.equipamiento.cabeza, helmetA.id);
  assert.equal(helmetA.system.equipado, true);
  assert.equal(helmetB.system.equipado, false);
  assertConsistent(actor);
  const [reservation] = world.ledger.list();
  assert.equal(reservation.state, RESERVATION_STATES.RESERVED);
  assert.equal(reservation.quantity, 1);
  assert.equal(reservation.itemUuid, helmetB.uuid);
  assert.equal(actor.items.length, 2);
  const [receipt] = receipts(actor);
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.failureSafety, "rolled-back");
});

test("R2 D03 reserva confirmada tras escribir flags: la verificación posterior compensa", async () => {
  const helmet = createItem("helmet");
  let reserved = false;
  const actor = createActor([helmet], {}, {
    onFlagWrite: async () => {
      if (reserved) return;
      reserved = true;
      await reserve(actor, helmet, "ground");
    }
  });

  assert.equal(await ownerEngine.equiparObjeto(actor, helmet), false);

  assert.equal(actor.system.equipamiento.cabeza, "");
  assert.equal(helmet.system.equipado, false);
  assertConsistent(actor);
  assert.equal(world.ledger.list()[0].state, RESERVATION_STATES.RESERVED);
  assert.match(warnings.join("|"), /reservado/);
});

test("R2 D03 desequipar un Item reservado sigue permitido y no toca la reserva", async () => {
  const helmet = createItem("helmet", { equipado: true });
  const actor = createActor([helmet], { cabeza: helmet.id });
  await reserve(actor, helmet, "trade");
  const before = structuredClone(world.ledger.list());

  assert.equal(await ownerEngine.desequiparObjeto(actor, helmet), true);
  assert.equal(actor.system.equipamiento.cabeza, "");
  assertConsistent(actor);
  assert.deepEqual(world.ledger.list(), before);
});

test("R2 fallo durante la mutación: rollback, receipt rolled-back y bloqueo liberado", async () => {
  const helmetA = createItem("helmet-a", { equipado: true });
  const helmetB = createItem("helmet-b");
  const actor = createActor([helmetA, helmetB], { cabeza: helmetA.id }, { failFlags: 1 });

  assert.equal(await ownerEngine.equiparObjeto(actor, helmetB), false);

  assert.equal(actor.system.equipamiento.cabeza, helmetA.id);
  assertConsistent(actor);
  const [receipt] = receipts(actor);
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.failureSafety, "rolled-back");
  assert.match(errors.join("|"), /Se restauro el estado anterior/);
  assert.equal(ownerEngine.isEquipmentTransitionInFlight(actor), false);
  assert.equal(gmEngine.isEquipmentTransitionInFlight(actor), false);

  // La siguiente operación procede con normalidad.
  assert.equal(await ownerEngine.equiparObjeto(actor, helmetB), true);
  assert.equal(actor.system.equipamiento.cabeza, helmetB.id);
  assertConsistent(actor);
});

test("R2 fallo con rollback incompleto queda recovery-required y se reconcilia de forma durable", async () => {
  const helmetA = createItem("helmet-a", { equipado: true });
  const helmetB = createItem("helmet-b");
  let slotWrites = 0;
  const actor = createActor([helmetA, helmetB], { cabeza: helmetA.id }, {
    failFlags: 1,
    // Falla también la restauración del slot: queda estado parcial.
    onSlotWrite: async () => {
      slotWrites += 1;
      if (slotWrites === 2) throw new Error("fallo simulado del rollback de slots");
    }
  });

  assert.equal(await ownerEngine.equiparObjeto(actor, helmetB), false);
  const [interrupted] = receipts(actor);
  assert.equal(interrupted.status, "recovery-required");
  // Estado parcial: slot escrito sin flags.
  assert.equal(actor.system.equipamiento.cabeza, helmetB.id);
  assert.equal(helmetB.system.equipado, false);

  // Cualquier transición posterior reconcilia primero (slots→flags) el receipt.
  const boots = createItem("boots", { slot: "pies" });
  actor.items.push(boots);
  boots.parent = actor;
  assert.equal(await ownerEngine.equiparObjeto(actor, boots), true);

  assertConsistent(actor);
  assert.equal(actor.system.equipamiento.cabeza, helmetB.id);
  assert.equal(helmetB.system.equipado, true);
  const byId = Object.fromEntries(receipts(actor).map(receipt => [receipt.transactionId, receipt]));
  assert.equal(byId[interrupted.transactionId].status, "completed");
  assert.equal(byId[interrupted.transactionId].result.recovered, true);
});

test("R2 liberación del bloqueo tras rechazo, error de transporte y entrega ambigua (timeout)", async () => {
  const helmet = createItem("helmet");
  const actor = createActor([helmet]);

  world.remoteOverride = async () => { throw new Error("socket caído"); };
  assert.equal(await ownerEngine.equiparObjeto(actor, helmet), false);
  assert.equal(ownerEngine.isEquipmentTransitionInFlight(actor), false);

  let calls = 0;
  world.remoteOverride = async () => {
    calls += 1;
    return { ok: false, error: "El GM no respondió a tiempo.", reasonCode: "SOCKET_TIMEOUT", result: null };
  };
  assert.equal(await ownerEngine.equiparObjeto(actor, helmet), false);
  assert.equal(calls, 1, "una entrega ambigua no se reintenta automáticamente");
  assert.match(warnings.join("|"), /no confirmo el cambio/);
  assert.equal(ownerEngine.isEquipmentTransitionInFlight(actor), false);

  world.remoteOverride = null;
  assert.equal(await ownerEngine.equiparObjeto(actor, helmet), true);
  assert.equal(ownerEngine.isEquipmentTransitionInFlight(actor), false);
});

test("R2 Primary GM ausente: rechazo limpio sin escrituras; GM no primario enruta al Primary", async () => {
  const helmet = createItem("helmet");
  const actor = createActor([helmet]);

  USERS.gm.active = false;
  assert.equal(await ownerEngine.equiparObjeto(actor, helmet), false);
  assert.equal(actor.log.length, 0);
  assert.equal(ownerEngine.isEquipmentTransitionInFlight(actor), false);

  // gm2 conectado pero gm es Primary (orden por id): gm2 solicita, no escribe.
  USERS.gm.active = true;
  USERS.gm2.active = true;
  assert.equal(await gm2Engine.equiparObjeto(actor, helmet), true);
  assert.deepEqual(world.dispatched.at(-1), { requestingUserId: "gm2", primary: "gm" });
  assertConsistent(actor);
});

test("R2 cambio de Primary GM durante la mutación: sin escrituras tardías y recovery por el nuevo Primary", async () => {
  const helmetA = createItem("helmet-a", { equipado: true });
  const helmetB = createItem("helmet-b");
  const actor = createActor([helmetA, helmetB], { cabeza: helmetA.id }, {
    onSlotWrite: async () => {
      if (!USERS.gm.active) return;
      // El Primary se desconecta mientras escribe; gm2 toma la autoridad.
      USERS.gm.active = false;
      USERS.gm2.active = true;
    }
  });

  assert.equal(await ownerEngine.equiparObjeto(actor, helmetB), false);
  // El antiguo Primary no escribió flags ni revirtió con autoridad caducada.
  assert.deepEqual(actor.log.map(entry => entry.kind), ["slots"]);
  const [interrupted] = receipts(actor);
  assert.equal(interrupted.status, "recovery-required");

  // El nuevo Primary procesa la siguiente solicitud y reconcilia primero.
  assert.equal(await ownerEngine.desequiparObjeto(actor, helmetA), true);
  assert.equal(world.dispatched.at(-1).primary, "gm2");
  assertConsistent(actor);
  const byId = Object.fromEntries(receipts(actor).map(receipt => [receipt.transactionId, receipt]));
  assert.equal(byId[interrupted.transactionId].status, "completed");
});

test("R2 cadena larga: veinte solicitudes alternadas de dos Owners terminan consistentes", async () => {
  const helmetA = createItem("helmet-a");
  const helmetB = createItem("helmet-b");
  const actor = createActor([helmetA, helmetB], {}, { delayMs: 1 });

  const requests = [];
  for (let index = 0; index < 10; index += 1) {
    requests.push(ownerEngine.equiparObjeto(actor, helmetA));
    requests.push(owner2Engine.equiparObjeto(actor, helmetB));
    await tick(2);
  }
  const results = await Promise.all(requests);

  assert.ok(results.some(Boolean));
  assertConsistent(actor);
  assertNotInterleaved(actor);
  assert.equal(actor.items.length, 2);
  assert.ok(receipts(actor).every(receipt =>
    receipt.status === "completed" || receipt.failureSafety === "no-effects"));
});
