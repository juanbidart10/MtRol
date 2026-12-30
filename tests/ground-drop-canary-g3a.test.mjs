import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { AuthorityService } from "../scripts/core/authority-service.js";
import { CommandRegistry } from "../scripts/runtime/command-registry.js";
import { ReceiptIdentityConflictError, ReceiptStore } from "../scripts/runtime/receipt-store.js";
import { TransactionCoordinator } from "../scripts/runtime/transaction-coordinator.js";
import { SharedReservationLedger } from "../scripts/runtime/shared-reservation-ledger.js";
import {
  GROUND_AUTHORITY_FLAG,
  GROUND_PUBLIC_FLAG,
  GroundPersistencePrimitive,
  GroundSceneFlagStorage
} from "../scripts/ground/ground-repository.js";
import { GroundSceneReceiptRepository, createGroundReceiptScope } from "../scripts/ground/ground-receipt-scope.js";
import { reconstructItemTransferData } from "../scripts/items/item-transfer-data.js";
import {
  GROUND_COMMAND,
  GROUND_SOCKET_ACTION,
  dispatchGroundSocketCommand,
  getGroundCommandForSocketAction,
  recoverGroundDropTransaction,
  registerGroundCommands
} from "../scripts/runtime/ground-commands.js";
import {
  buildGroundDropIntent,
  createGroundDropCanvasHandler,
  createItemPilesGroundDropVeto,
  registerGroundDropAdapterHooks,
  shouldClaimGroundDrop
} from "../scripts/ground/ground-drop-adapter.js";
import { preventReservedTradeItemDeletion } from "../scripts/trade/trade-hooks.js";
import { configureTradeReservationBoundary } from "../scripts/trade/trade-reservation-boundary.js";

const GROUND_ID = "ground:world-one:G3ACanaryGround000000001";
const ACTOR_UUID = "Actor.source";
const ITEM_UUID = `${ACTOR_UUID}.Item.source-item`;

const clone = value => structuredClone(value);

class FakeScene {
  constructor(id = "scene-a") { this.id = id; this.flags = {}; this.writes = []; }
  getFlag(scope, key) { return this.flags[scope]?.[key] ?? null; }
  async setFlag(scope, key, value) {
    this.flags[scope] ??= {};
    this.flags[scope][key] = clone(value);
    this.writes.push(key);
    return this;
  }
}

function makeItem({ id = "source-item", type = "objeto", parent = null, quantity = 1 } = {}) {
  const item = {
    id,
    _id: id,
    uuid: parent ? `${parent.uuid}.Item.${id}` : `Item.${id}`,
    documentName: "Item",
    name: "Espada Canary",
    type,
    img: "items/real-sword.webp",
    parent,
    system: { cantidad: quantity, equipado: false, slot: "", marker: "server-real" },
    flags: { mtrol: { source: "real" } },
    effects: [{ _id: "effect", name: "Real effect" }],
    updateCalls: 0,
    deleteCalls: 0,
    update() { this.updateCalls += 1; throw new Error("source update forbidden"); },
    delete() { this.deleteCalls += 1; throw new Error("source delete forbidden"); },
    toObject() {
      return clone({
        _id: this.id, name: this.name, type: this.type, img: this.img,
        system: this.system, flags: this.flags, effects: this.effects
      });
    }
  };
  return item;
}

function makeActor({ id = "source", type = "personaje", ownerIds = ["owner"] } = {}) {
  const actor = {
    id,
    uuid: `Actor.${id}`,
    documentName: "Actor",
    type,
    isToken: false,
    system: { equipamiento: {} },
    items: new Map(),
    ownership: Object.fromEntries(ownerIds.map(userId => [userId, 3])),
    itemMutationCalls: 0,
    testUserPermission(user, level) { return level === "OWNER" && ownerIds.includes(user?.id); },
    updateEmbeddedDocuments() { this.itemMutationCalls += 1; throw new Error("source mutation forbidden"); },
    async deleteEmbeddedDocuments(documentName, ids, options = {}) {
      this.itemMutationCalls += 1;
      if (typeof this.deleteHook === "function") return this.deleteHook(documentName, ids, options);
      if (documentName !== "Item") throw new Error("unexpected embedded document type");
      for (const itemId of ids) this.items.delete(itemId);
      return ids;
    }
  };
  const item = makeItem({ parent: actor });
  actor.items.set(item.id, item);
  return { actor, item };
}

function realDrag(item, extra = {}) {
  return {
    type: "Item",
    uuid: item.uuid,
    actorId: item.parent.id,
    itemId: item.id,
    mtrolInternal: {
      source: "mtrol-personaje-sheet",
      actorId: item.parent.id,
      itemId: item.id,
      slotOrigin: ""
    },
    x: 123.5,
    y: 456.25,
    ...extra
  };
}

function usersFixture() {
  const users = [
    { id: "gm", isGM: true, active: true, viewedScene: "scene-a" },
    { id: "owner", isGM: false, active: true, viewedScene: "scene-a" },
    { id: "observer", isGM: false, active: true, viewedScene: "scene-a" },
    { id: "limited", isGM: false, active: true, viewedScene: "scene-a" },
    { id: "none", isGM: false, active: true, viewedScene: "scene-a" }
  ];
  users.get = id => users.find(user => user.id === id) ?? null;
  return users;
}

async function commandFixture({ authorityOverride = {}, lifecycleOverride = null, configureDependencies = null } = {}) {
  const scene = new FakeScene();
  const scenes = new Map([[scene.id, scene]]);
  const { actor, item } = makeActor();
  const foreign = makeActor({ id: "foreign", ownerIds: [] });
  const documents = new Map([
    [actor.uuid, actor], [item.uuid, item],
    [foreign.actor.uuid, foreign.actor], [foreign.item.uuid, foreign.item]
  ]);
  const users = usersFixture();
  const authorityService = {
    resolveUser: id => users.get(id),
    isPrimaryGM: () => true,
    createWriteContext: () => ({ authorityUserId: "gm", generation: "1:gm" }),
    validateWriteContext: () => true,
    assertActorOwnership(candidate, userId) {
      const user = users.get(userId);
      if (user?.isGM) return true;
      if (!candidate.testUserPermission(user, "OWNER")) {
        throw Object.assign(new Error("not owner"), { reasonCode: "ACTOR_NOT_OWNED" });
      }
      return true;
    },
    ...authorityOverride
  };
  const resolveScene = id => scenes.get(id) ?? null;
  const repository = new GroundPersistencePrimitive({
    publicStorage: new GroundSceneFlagStorage({ flagKey: GROUND_PUBLIC_FLAG, recordKind: "public", resolveScene }),
    authorityStorage: new GroundSceneFlagStorage({ flagKey: GROUND_AUTHORITY_FLAG, recordKind: "authority", resolveScene })
  });
  const receiptRepository = new GroundSceneReceiptRepository({ resolveScene });
  const receiptStore = new ReceiptStore({ repository: receiptRepository });
  const registry = new CommandRegistry({ receiptStore, observability: null });
  const transactionCoordinator = new TransactionCoordinator({ combatReceiptStore: receiptStore, authority: authorityService });
  const reservationLedger = new SharedReservationLedger({ authority: authorityService });
  let pendingCalls = 0;
  let activationCalls = 0;
  let publicationCalls = 0;
  const lifecycleTrace = { pendingInputs: [], publicPatches: [] };
  const createLifecycle = assertAuthority => lifecycleOverride ?? {
    async createPendingGround(input) {
      pendingCalls += 1;
      lifecycleTrace.pendingInputs.push(clone(input));
      const { GroundLifecycleService } = await import("../scripts/ground/ground-lifecycle-service.js");
      return new GroundLifecycleService({ repository, idFactory: () => GROUND_ID, assertAuthority })
        .createPendingGround(input);
    },
    async activateGround(...args) {
      activationCalls += 1;
      const { GroundLifecycleService } = await import("../scripts/ground/ground-lifecycle-service.js");
      return new GroundLifecycleService({ repository, idFactory: () => GROUND_ID, assertAuthority })
        .activateGround(...args);
    },
    async updateGroundPublicState(...args) {
      publicationCalls += 1;
      lifecycleTrace.publicPatches.push(clone(args[2]));
      const { GroundLifecycleService } = await import("../scripts/ground/ground-lifecycle-service.js");
      return new GroundLifecycleService({ repository, idFactory: () => GROUND_ID, assertAuthority })
        .updateGroundPublicState(...args);
    },
    async markRecoveryRequired(...args) {
      const { GroundLifecycleService } = await import("../scripts/ground/ground-lifecycle-service.js");
      return new GroundLifecycleService({ repository, idFactory: () => GROUND_ID, assertAuthority })
        .markRecoveryRequired(...args);
    },
    async tombstoneGround(...args) {
      const { GroundLifecycleService } = await import("../scripts/ground/ground-lifecycle-service.js");
      return new GroundLifecycleService({ repository, idFactory: () => GROUND_ID, assertAuthority })
        .tombstoneGround(...args);
    }
  };
  const dependencies = {
    authorityService,
    repository,
    resolveScene,
    resolveUuid: uuid => {
      const document = documents.get(uuid) ?? null;
      if (document?.documentName === "Item" && document.parent?.items?.get?.(document.id) !== document) return Promise.resolve(null);
      return Promise.resolve(document);
    },
    createReceiptTarget: sceneId => createGroundReceiptScope(sceneId, { repository: receiptRepository }),
    transactionCoordinator,
    reservationLedger,
    createGroundId: () => GROUND_ID,
    createLifecycle,
    now: () => 1700000000000,
    logger: { warn() {}, error() {}, info() {} }
  };
  configureDependencies?.(dependencies, { actor, item, repository, authorityService, scene });
  registerGroundCommands(registry, dependencies);
  return {
    scene, scenes, actor, item, foreign, users, documents, repository, registry,
    receiptStore, authorityService, reservationLedger, dependencies,
    counts: () => ({ pendingCalls, activationCalls, publicationCalls }), lifecycleTrace
  };
}

const dropPayload = (overrides = {}) => ({
  sourceActorUuid: ACTOR_UUID,
  sourceItemUuid: ITEM_UUID,
  sceneId: "scene-a",
  position: { x: 123.5, y: 456.25 },
  ...overrides
});

const envelope = (transactionId, payload = dropPayload()) => ({
  command: GROUND_COMMAND.DROP,
  transactionId,
  payload
});

const context = (requestingUserId = "owner", isPrimaryGM = true) => ({ requestingUserId, isPrimaryGM });

function sourceFingerprint(actor, item) {
  return JSON.stringify({
    inventory: [...actor.items.values()].map(entry => entry.toObject()),
    item: item.toObject(),
    quantity: item.system.cantidad,
    equipped: item.system.equipado,
    slot: item.system.slot,
    effects: item.effects
  });
}

test("G3A claim reconoce sólo Item embebido objeto/item de Actor MTROL", () => {
  for (const type of ["objeto", "item"]) {
    const { actor, item } = makeActor();
    item.type = type;
    assert.equal(shouldClaimGroundDrop(realDrag(item), { resolveUuid: uuid => uuid === item.uuid ? item : null }), true);
    assert.deepEqual(buildGroundDropIntent({ scene: { id: "scene-a" } }, realDrag(item), {
      resolveUuid: uuid => uuid === item.uuid ? item : null
    }), {
      sourceActorUuid: actor.uuid,
      sourceItemUuid: item.uuid,
      sceneId: "scene-a",
      position: { x: 123.5, y: 456.25 }
    });
  }
  const { actor, item } = makeActor();
  item.type = "competencia";
  assert.equal(shouldClaimGroundDrop(realDrag(item), { resolveUuid: () => item }), false);
  item.type = "objeto";
  assert.equal(shouldClaimGroundDrop({ ...realDrag(item), type: "Actor" }, { resolveUuid: () => item }), false);
  assert.equal(shouldClaimGroundDrop({ type: "Item", uuid: "Item.world" }, { resolveUuid: () => makeItem() }), false);
  assert.equal(shouldClaimGroundDrop({ type: "Item", uuid: "Compendium.x.y.Item.i" }, { resolveUuid: () => makeItem() }), false);
  assert.equal(shouldClaimGroundDrop(null, { resolveUuid: () => item }), false);
  assert.equal(shouldClaimGroundDrop({ type: "Item" }, { resolveUuid: () => item }), false);
  assert.equal(actor.items.get(item.id), item);
});

test("G3A dropCanvasData reclama sincrónicamente y envía sólo el intent permitido", async () => {
  const { item } = makeActor();
  const calls = [];
  const handler = createGroundDropCanvasHandler({
    resolveUuid: () => item,
    transactionIdFactory: () => "drop-tx",
    requestPrimary: (...args) => { calls.push(args); return Promise.resolve({ ok: true }); },
    notifyError: () => {}
  });
  assert.equal(handler.constructor.name, "Function");
  const result = handler({ scene: { id: "scene-a" } }, realDrag(item));
  assert.equal(result, false);
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], GROUND_SOCKET_ACTION.DROP);
  assert.deepEqual(calls[0][1], dropPayload());
  assert.deepEqual(calls[0][2], { transactionId: "drop-tx", notifyOnTimeout: false });
  assert.deepEqual(Object.keys(calls[0][1]).sort(), ["position", "sceneId", "sourceActorUuid", "sourceItemUuid"]);
  assert.doesNotMatch(JSON.stringify(calls[0][1]), /system|flags|effects|itemSnapshot|requestingUserId|quantity/);
});

test("G3B.0 timeout de ACK reintenta una vez con el mismo transactionId", async () => {
  const { item } = makeActor();
  const calls = [];
  const errors = [];
  const handler = createGroundDropCanvasHandler({
    resolveUuid: () => item,
    transactionIdFactory: () => "ack-retry-tx",
    requestPrimary: async (...args) => {
      calls.push(args);
      return calls.length === 1
        ? { ok: false, reasonCode: "SOCKET_TIMEOUT", error: "late" }
        : { ok: true, result: { groundId: GROUND_ID } };
    },
    notifyError: error => errors.push(error)
  });
  assert.equal(handler({ scene: { id: "scene-a" } }, realDrag(item)), false);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(calls.length, 2);
  assert.equal(calls[0][2].transactionId, "ack-retry-tx");
  assert.equal(calls[1][2].transactionId, "ack-retry-tx");
  assert.deepEqual(errors, []);
});

test("G3A Item Piles veto comparte elegibilidad, es síncrono y no llama su API", () => {
  const { actor, item } = makeActor();
  const veto = createItemPilesGroundDropVeto({ resolveUuid: () => item });
  assert.equal(veto.constructor.name, "Function");
  assert.equal(veto(actor, false, { uuid: item.uuid, item: item.toObject(), quantity: 1 }, false), false);
  assert.equal(veto(false, false, { uuid: item.uuid, item: item.toObject(), quantity: 1 }, false), false);
  item.type = "competencia";
  assert.equal(veto(actor, false, { uuid: item.uuid, item: item.toObject(), quantity: 1 }, false), undefined);
});

test("G3A hook registration funciona con y sin Item Piles y registra una sola frontera", () => {
  const { item } = makeActor();
  const registrations = [];
  const Hooks = { on(name, callback) { registrations.push({ name, callback }); } };
  assert.equal(registerGroundDropAdapterHooks({ Hooks, game: { modules: new Map() }, resolveUuid: () => item }), true);
  assert.deepEqual(registrations.map(entry => entry.name), ["dropCanvasData"]);
  registrations.length = 0;
  const game = {
    modules: new Map([["item-piles", { active: true }]]),
    itempiles: { hooks: { ITEM: { PRE_DROP_DETERMINED: "item-piles.preDropItemDetermined" } } }
  };
  assert.equal(registerGroundDropAdapterHooks({ Hooks, game, resolveUuid: () => item, force: true }), true);
  assert.deepEqual(registrations.map(entry => entry.name), ["dropCanvasData", "item-piles.preDropItemDetermined"]);
  assert.equal(registrations[1].callback(item.parent, false, { uuid: item.uuid, item: item.toObject() }, false), false);
  assert.equal("API" in game.itempiles, false);
});

test("G3B.0 ground.drop delega el receipt exclusivamente a TransactionCoordinator", async () => {
  const fx = await commandFixture();
  const definition = fx.registry.handlers.get("ground.drop");
  assert.ok(definition);
  assert.equal(definition.scope, "world");
  assert.equal(definition.idempotent, false);
  assert.equal(getGroundCommandForSocketAction(GROUND_SOCKET_ACTION.DROP), GROUND_COMMAND.DROP);
  const dispatched = await dispatchGroundSocketCommand({
    action: GROUND_SOCKET_ACTION.DROP,
    transactionId: "socket-drop",
    requestingUserId: "owner",
    payload: dropPayload()
  }, { registry: fx.registry, dependencies: fx.dependencies, isPrimaryGM: () => true });
  assert.equal(dispatched.handled, true);
  assert.equal(dispatched.result.lifecycle, "ACTIVE");
});

test("G3A strict payload rechaza campos privilegiados, position extra y números no finitos", async () => {
  const fx = await commandFixture();
  for (const field of ["actorId", "itemId", "name", "img", "system", "flags", "effects", "quantity",
    "itemSnapshot", "lifecycle", "visibility", "pickupEnabled", "appearance", "createdBy", "provenance",
    "requestingUserId", "authorityUserId", "reservationOwner", "bypassReservedDelete", "internalMutation",
    "groundMutation", "tradeMutation", "mtrolReservationOwnerDeleteToken", "unknown"]) {
    await assert.rejects(fx.registry.dispatch(envelope(`bad-${field}`, dropPayload({ [field]: "forged" })), context()),
      error => error.reasonCode === "GROUND_COMMAND_PAYLOAD_INVALID");
  }
  for (const position of [
    { x: NaN, y: 1 }, { x: Infinity, y: 1 }, { x: -Infinity, y: 1 }, { x: "10", y: 1 },
    { x: 1, y: 2, z: 3 }
  ]) {
    await assert.rejects(fx.registry.dispatch(envelope(`bad-position-${String(position.x)}`, dropPayload({ position })), context()),
      error => error.reasonCode === "GROUND_COMMAND_PAYLOAD_INVALID");
  }
});

test("G3A valida Primary, Scene y viewedScene antes de resolver/mutar source", async () => {
  const fx = await commandFixture();
  const before = sourceFingerprint(fx.actor, fx.item);
  await assert.rejects(fx.registry.dispatch(envelope("no-primary"), context("owner", false)), /Primary GM/);
  await assert.rejects(fx.registry.dispatch(envelope("missing-scene", dropPayload({ sceneId: "missing" })), context()),
    error => error.reasonCode === "GROUND_SCENE_NOT_FOUND");
  fx.users.get("owner").viewedScene = "other";
  await assert.rejects(fx.registry.dispatch(envelope("stale-scene"), context()),
    error => error.reasonCode === "GROUND_DROP_SCENE_STALE");
  assert.equal(sourceFingerprint(fx.actor, fx.item), before);
});

test("G3A resuelve Actor/Item autoritativos, exige ownership y relación exacta", async () => {
  const fx = await commandFixture();
  for (const userId of ["observer", "limited", "none"]) {
    await assert.rejects(fx.registry.dispatch(envelope(`ownership-${userId}`), context(userId)),
      error => error.reasonCode === "ACTOR_NOT_OWNED");
  }
  await assert.rejects(fx.registry.dispatch(envelope("actor-missing", dropPayload({ sourceActorUuid: "Actor.missing" })), context()),
    error => error.reasonCode === "GROUND_SOURCE_ACTOR_NOT_FOUND");
  await assert.rejects(fx.registry.dispatch(envelope("item-missing", dropPayload({ sourceItemUuid: `${ACTOR_UUID}.Item.missing` })), context()),
    error => error.reasonCode === "GROUND_SOURCE_ITEM_NOT_FOUND");
  await assert.rejects(fx.registry.dispatch(envelope("item-mismatch", dropPayload({ sourceItemUuid: fx.foreign.item.uuid })), context()),
    error => error.reasonCode === "GROUND_SOURCE_ITEM_MISMATCH");
  fx.item.type = "competencia";
  await assert.rejects(fx.registry.dispatch(envelope("unsupported"), context()),
    error => error.reasonCode === "GROUND_SOURCE_ITEM_UNSUPPORTED");
  fx.item.type = "objeto";
  fx.item.system.cantidad = 0;
  await assert.rejects(fx.registry.dispatch(envelope("no-quantity"), context()),
    error => error.reasonCode === "GROUND_SOURCE_QUANTITY_UNSUPPORTED");
});

test("G3B.0 rechaza equipado por flag o slot real y rechaza Actor synthetic", async () => {
  for (const state of ["flag", "slot", "synthetic"]) {
    const fx = await commandFixture();
    if (state === "flag") fx.item.system.equipado = "true";
    if (state === "slot") fx.actor.system.equipamiento.manoDer = fx.item.id;
    if (state === "synthetic") fx.actor.isToken = true;
    await assert.rejects(
      fx.registry.dispatch(envelope(`policy-${state}`), context()),
      error => error.reasonCode === (state === "synthetic"
        ? "GROUND_SYNTHETIC_SOURCE_UNSUPPORTED"
        : "GROUND_SOURCE_ITEM_EQUIPPED")
    );
    assert.deepEqual(fx.counts(), { pendingCalls: 0, activationCalls: 0, publicationCalls: 0 });
  }
});

test("G3B.1 crea PENDING invisible, debita source y recién entonces publica REVEALED", async () => {
  const fx = await commandFixture();
  const result = await fx.registry.dispatch(envelope("create-one"), context());
  const pair = fx.repository.read("scene-a", result.groundId);
  assert.equal(result.transactionId, "create-one");
  assert.equal(result.groundId, GROUND_ID);
  assert.equal(result.sceneId, "scene-a");
  assert.equal(result.lifecycle, "ACTIVE");
  assert.deepEqual(result.publicProjection.position, { x: 123.5, y: 456.25 });
  assert.equal(result.publicProjection.visibility, "REVEALED");
  assert.equal(result.publicProjection.pickupEnabled, false);
  assert.equal(fx.lifecycleTrace.pendingInputs[0].visibility, "INVISIBLE");
  assert.equal(fx.lifecycleTrace.pendingInputs[0].pickupEnabled, false);
  assert.deepEqual(fx.lifecycleTrace.publicPatches, [{ visibility: "REVEALED", pickupEnabled: false }]);
  assert.deepEqual(result.publicProjection.appearance, { mode: "REAL", img: fx.item.img });
  assert.equal(pair.authorityRecord.quantity, 1);
  assert.equal(pair.authorityRecord.lifecycle, "ACTIVE");
  assert.deepEqual(pair.authorityRecord.provenance, {
    sourceActorUuid: fx.actor.uuid,
    sourceItemUuid: fx.item.uuid,
    createdBy: "owner",
    createdAt: 1700000000000,
    operationId: "create-one"
  });
  assert.equal(pair.authorityRecord.itemSnapshot.item.system.marker, "server-real");
  assert.doesNotThrow(() => reconstructItemTransferData(pair.authorityRecord.itemSnapshot, {
    quantity: 1,
    destinationItemUuid: "Actor.destination.Item.destination"
  }));
  assert.equal("authorityRecord" in result, false);
  assert.doesNotMatch(JSON.stringify(result), /server-real|itemSnapshot|effects|system/);
  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(fx.item.updateCalls, 0);
  assert.equal(fx.item.deleteCalls, 0);
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.deepEqual(fx.counts(), { pendingCalls: 1, activationCalls: 1, publicationCalls: 1 });
});

test("G3B.1 qty=1 elimina exactamente el source y compromete una reserva compartida", async () => {
  const fx = await commandFixture();
  const result = await fx.registry.dispatch(envelope("destructive-one"), context());
  const pair = fx.repository.read("scene-a", result.groundId);
  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.equal(pair.authorityRecord.lifecycle, "ACTIVE");
  assert.equal(pair.authorityRecord.quantity, 1);
  assert.doesNotThrow(() => reconstructItemTransferData(pair.authorityRecord.itemSnapshot, {
    quantity: 1,
    destinationItemUuid: "Actor.destination.Item.destination"
  }));
  const reservation = fx.reservationLedger.get("ground:destructive-one");
  assert.equal(reservation?.state, "COMMITTED");
  assert.equal(reservation?.quantity, 1);
});

test("G3B.1 rechaza cantidad distinta de uno antes de Ground o debit", async () => {
  const fx = await commandFixture();
  fx.item.system.cantidad = 2;
  await assert.rejects(
    fx.registry.dispatch(envelope("qty-two"), context()),
    error => error.reasonCode === "GROUND_SOURCE_QUANTITY_UNSUPPORTED"
  );
  assert.equal(fx.actor.items.has(fx.item.id), true);
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.equal(fx.repository.getGroundForScene("scene-a").length, 0);
});

test("G3B.1 ausencia contractual de system.cantidad usa cantidad efectiva uno", async () => {
  const fx = await commandFixture();
  delete fx.item.system.cantidad;
  const result = await fx.registry.dispatch(envelope("quantity-absent"), context());
  assert.equal(result.lifecycle, "ACTIVE");
  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(fx.repository.read("scene-a", result.groundId).authorityRecord.quantity, 1);
});

test("G3B.1-P0 flujo completo atraviesa preDelete sólo con autorización de la reserva propietaria", async () => {
  const fx = await commandFixture();
  configureTradeReservationBoundary({
    getGlobalReservedQuantity: (actorUuid, reference) =>
      fx.reservationLedger.reservedQuantity(actorUuid, reference?.itemUuid ?? reference?.itemId),
    isAuthorizedReservationOwnerDelete: (actorUuid, reference, options) =>
      fx.reservationLedger.consumeReservationOwnerDeleteAuthorization(
        options?.mtrolReservationOwnerDeleteToken,
        { actorUuid, itemUuid: reference?.itemUuid ?? reference?.itemId }
      )
  });
  fx.actor.deleteHook = async (documentName, ids, options) => {
    assert.equal(documentName, "Item");
    assert.equal(preventReservedTradeItemDeletion(fx.item, options), true);
    for (const id of ids) fx.actor.items.delete(id);
    return ids;
  };

  const result = await fx.registry.dispatch(envelope("reservation-owner-delete"), context());

  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(result.lifecycle, "ACTIVE");
  assert.equal(result.publicProjection.visibility, "REVEALED");
  assert.equal(fx.reservationLedger.get("ground:reservation-owner-delete")?.state, "COMMITTED");
  assert.equal(fx.receiptStore.get(fx.scene, "reservation-owner-delete")?.status, "completed");
});

test("G3A GM y Owner permitidos; replay/lost ACK no crea segundo Ground y payload cambiado conflictúa", async () => {
  const fx = await commandFixture();
  const request = envelope("lost-ack");
  const first = await fx.registry.dispatch(request, context("owner"));
  const replay = await fx.registry.dispatch(request, context("owner"));
  assert.deepEqual(replay, first);
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.equal(fx.repository.getGroundForScene("scene-a").length, 1);
  assert.equal(fx.reservationLedger.list().length, 1);
  assert.deepEqual(fx.counts(), { pendingCalls: 1, activationCalls: 1, publicationCalls: 1 });
  await assert.rejects(fx.registry.dispatch(envelope("lost-ack", dropPayload({ position: { x: 1, y: 2 } })), context("owner")),
    ReceiptIdentityConflictError);

  const gmFx = await commandFixture();
  const gmResult = await gmFx.registry.dispatch(envelope("gm-drop"), context("gm"));
  assert.equal(gmResult.lifecycle, "ACTIVE");
});

test("G3B.1 dos Ground concurrentes tienen un único ganador global de capacidad", async () => {
  const fx = await commandFixture();
  const outcomes = await Promise.allSettled([
    fx.registry.dispatch(envelope("ground-race-a"), context()),
    fx.registry.dispatch(envelope("ground-race-b"), context())
  ]);
  const successes = outcomes.filter(outcome => outcome.status === "fulfilled");
  const failures = outcomes.filter(outcome => outcome.status === "rejected");
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].reason.reasonCode, "RESERVATION_CAPACITY_CONFLICT");
  const winner = successes[0].value;
  assert.equal(winner.lifecycle, "ACTIVE");
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.equal(fx.repository.getGroundForScene("scene-a").length, 1);
  const reservations = fx.reservationLedger.list();
  assert.equal(reservations.length, 1);
  assert.equal(reservations[0].state, "COMMITTED");
});

test("G3B.1 Trade reservado bloquea Ground sin tocar source", async () => {
  const fx = await commandFixture();
  const authorityContext = fx.authorityService.createWriteContext();
  await fx.reservationLedger.reserve({
    operationId: "trade:session:participant:item",
    domain: "trade",
    actorUuid: fx.actor.uuid,
    itemUuid: fx.item.uuid,
    quantity: 1,
    fingerprint: "trade-capacity"
  }, { authorityContext, realQuantity: async () => 1 });
  await assert.rejects(
    fx.registry.dispatch(envelope("ground-loses-to-trade"), context()),
    error => error.reasonCode === "RESERVATION_CAPACITY_CONFLICT"
  );
  assert.equal(fx.actor.items.has(fx.item.id), true);
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.equal(fx.repository.getGroundForScene("scene-a").length, 0);
});

test("G3B.1 Ground reservado bloquea Trade antes del debit", async () => {
  const fx = await commandFixture();
  await fx.reservationLedger.mutateReservationSet({
    mutationId: "ground-wins-trade-race-mutation",
    mutationFingerprint: "ground-wins-trade-race-fingerprint",
    operations: [{
      type: "CREATE",
      operationId: "ground:ground-wins-trade-race",
      domain: "ground",
      actorUuid: fx.actor.uuid,
      itemUuid: fx.item.uuid,
      quantity: 1,
      fingerprint: "ground-wins-trade-race"
    }]
  }, {
    authorityContext: fx.authorityService.createWriteContext(),
    realQuantity: async () => 1
  });
  await assert.rejects(
    fx.reservationLedger.mutateReservationSet({
      mutationId: "trade-race-mutation",
      mutationFingerprint: "trade-race-fingerprint",
      operations: [{
        type: "CREATE",
        operationId: "trade:race",
        domain: "trade",
        actorUuid: fx.actor.uuid,
        itemUuid: fx.item.uuid,
        quantity: 1,
        fingerprint: "trade-race"
      }]
    }, {
      authorityContext: fx.authorityService.createWriteContext(),
      realQuantity: async () => 1
    }),
    error => error.reasonCode === "RESERVATION_CAPACITY_CONFLICT"
  );
  assert.equal(fx.reservationLedger.get("trade:race"), null);
  assert.equal(fx.reservationLedger.get("ground:ground-wins-trade-race")?.state, "RESERVED");
});

test("G3B.1 delete aplicado con respuesta perdida recupera forward", async () => {
  const fx = await commandFixture();
  fx.actor.deleteHook = async (_documentName, ids) => {
    for (const id of ids) fx.actor.items.delete(id);
    throw new Error("lost delete response");
  };
  const result = await fx.registry.dispatch(envelope("delete-response-lost"), context());
  assert.equal(result.lifecycle, "ACTIVE");
  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(fx.reservationLedger.get("ground:delete-response-lost")?.state, "COMMITTED");
  assert.equal(fx.receiptStore.get(fx.scene, "delete-response-lost")?.status, "completed");
});

test("G3B.1 reread post-delete ambiguo retiene Ground y capacidad en RECOVERY_REQUIRED", async () => {
  let deleteSent = false;
  const fx = await commandFixture({ configureDependencies(dependencies, { actor, item }) {
    dependencies.inspectSourceState = async () => deleteSent
      ? { status: "UNREADABLE", actor: null, item: null }
      : { status: "EXACT", actor, item };
    dependencies.deleteSourceItem = async (_actor, sourceItem) => {
      deleteSent = true;
      actor.items.delete(sourceItem.id);
    };
  } });
  await assert.rejects(
    fx.registry.dispatch(envelope("ambiguous-delete"), context()),
    error => error.reasonCode === "GROUND_POST_DELETE_AMBIGUOUS"
  );
  const pair = fx.repository.read("scene-a", GROUND_ID);
  assert.equal(pair.authorityRecord.lifecycle, "RECOVERY_REQUIRED");
  assert.equal(pair.publicProjection.visibility, "INVISIBLE");
  assert.equal(pair.publicProjection.pickupEnabled, false);
  assert.equal(fx.reservationLedger.get("ground:ambiguous-delete")?.state, "RECOVERY_REQUIRED");
  assert.equal(fx.receiptStore.get(fx.scene, "ambiguous-delete")?.status, "recovery-required");
});

test("G3B.1 reload/handoff recupera forward un delete confirmado por ausencia", async () => {
  let deleteSent = false;
  const fx = await commandFixture({ configureDependencies(dependencies, { actor, item }) {
    dependencies.inspectSourceState = async () => deleteSent
      ? { status: "UNREADABLE", actor: null, item: null }
      : { status: "EXACT", actor, item };
    dependencies.deleteSourceItem = async (_actor, sourceItem) => {
      deleteSent = true;
      actor.items.delete(sourceItem.id);
    };
  } });
  await assert.rejects(fx.registry.dispatch(envelope("recover-after-handoff"), context()));
  delete fx.dependencies.inspectSourceState;
  delete fx.dependencies.deleteSourceItem;
  const replacementCoordinator = new TransactionCoordinator({
    combatReceiptStore: fx.receiptStore,
    authority: fx.authorityService
  });
  const result = await recoverGroundDropTransaction("scene-a", "recover-after-handoff", {
    ...fx.dependencies,
    transactionCoordinator: replacementCoordinator
  });
  assert.equal(result.lifecycle, "ACTIVE");
  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(fx.reservationLedger.get("ground:recover-after-handoff")?.state, "COMMITTED");
  assert.equal(fx.receiptStore.get(fx.scene, "recover-after-handoff")?.status, "completed");
});

test("G3B.1 cambio de source antes del delete impide el efecto y revierte capacidad", async () => {
  let sourceChanged = false;
  const fx = await commandFixture({ configureDependencies(dependencies, { actor, item }) {
    const baseCreateLifecycle = dependencies.createLifecycle;
    dependencies.createLifecycle = assertAuthority => {
      const lifecycle = baseCreateLifecycle(assertAuthority);
      return {
        ...lifecycle,
        async createPendingGround(input) {
          const pair = await lifecycle.createPendingGround(input);
          sourceChanged = true;
          return pair;
        }
      };
    };
    dependencies.inspectSourceState = async () => sourceChanged
      ? { status: "CHANGED", actor, item }
      : { status: "EXACT", actor, item };
  } });
  await assert.rejects(
    fx.registry.dispatch(envelope("source-changed"), context()),
    error => error.reasonCode === "GROUND_SOURCE_STATE_CHANGED"
  );
  assert.equal(fx.actor.items.has(fx.item.id), true);
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.equal(fx.repository.read("scene-a", GROUND_ID).authorityRecord.lifecycle, "TOMBSTONED");
  assert.equal(fx.reservationLedger.get("ground:source-changed")?.state, "ROLLED_BACK");
});

test("G3B.1 fallo de reserva ocurre sin Ground, debit ni capacity leak", async () => {
  const fx = await commandFixture();
  fx.reservationLedger.mutateReservationSet = async () => {
    throw Object.assign(new Error("capacity unavailable"), { reasonCode: "RESERVATION_CAPACITY_CONFLICT" });
  };
  await assert.rejects(
    fx.registry.dispatch(envelope("fail-before-reservation"), context()),
    error => error.reasonCode === "RESERVATION_CAPACITY_CONFLICT"
  );
  assert.equal(fx.actor.items.has(fx.item.id), true);
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.equal(fx.repository.getGroundForScene("scene-a").length, 0);
  assert.equal(fx.reservationLedger.list().length, 0);
});

test("G3B.1 delete rechazado sin aplicar prueba source intacto y rollback durable", async () => {
  const fx = await commandFixture();
  fx.actor.deleteHook = async () => { throw new Error("delete rejected"); };
  await assert.rejects(
    fx.registry.dispatch(envelope("delete-not-applied"), context()),
    error => error.reasonCode === "GROUND_SOURCE_DELETE_NOT_APPLIED"
  );
  assert.equal(fx.actor.items.has(fx.item.id), true);
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.equal(fx.repository.read("scene-a", GROUND_ID).authorityRecord.lifecycle, "TOMBSTONED");
  assert.equal(fx.reservationLedger.get("ground:delete-not-applied")?.state, "ROLLED_BACK");
  assert.equal(fx.receiptStore.get(fx.scene, "delete-not-applied")?.failureSafety, "rolled-back");
});

test("G3B.1 pérdida de autoridad antes del delete no debita ni compensa a ciegas", async () => {
  let stale = false;
  const fx = await commandFixture({
    authorityOverride: {
      validateWriteContext() {
        if (stale) throw Object.assign(new Error("stale"), { reasonCode: "AUTHORITY_CONTEXT_STALE" });
        return true;
      }
    },
    configureDependencies(dependencies) {
      const baseCreateLifecycle = dependencies.createLifecycle;
      dependencies.createLifecycle = assertAuthority => {
        const lifecycle = baseCreateLifecycle(assertAuthority);
        return {
          ...lifecycle,
          async createPendingGround(input) {
            const pair = await lifecycle.createPendingGround(input);
            stale = true;
            return pair;
          }
        };
      };
    }
  });
  await assert.rejects(
    fx.registry.dispatch(envelope("authority-before-delete"), context()),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.equal(fx.actor.items.has(fx.item.id), true);
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.equal(fx.repository.read("scene-a", GROUND_ID).authorityRecord.lifecycle, "PENDING");
  assert.equal(fx.reservationLedger.get("ground:authority-before-delete")?.state, "RESERVED");
});

test("G3B.1 Authority PENDING sin Public conserva source y evidencia bloqueante", async () => {
  let failPublicOnce = true;
  const fx = await commandFixture({ configureDependencies(_dependencies, { scene }) {
    const setFlag = scene.setFlag.bind(scene);
    scene.setFlag = async (scope, key, value) => {
      if (key === GROUND_PUBLIC_FLAG && failPublicOnce) {
        failPublicOnce = false;
        throw new Error("public pending write failed");
      }
      return setFlag(scope, key, value);
    };
  } });
  await assert.rejects(fx.registry.dispatch(envelope("authority-only-pending"), context()));
  const pair = fx.repository.read("scene-a", GROUND_ID);
  assert.equal(fx.actor.items.has(fx.item.id), true);
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.equal(pair.status, "AUTHORITY_ONLY");
  assert.equal(pair.authorityRecord.lifecycle, "RECOVERY_REQUIRED");
  assert.equal(fx.reservationLedger.get("ground:authority-only-pending")?.state, "RECOVERY_REQUIRED");
});

test("G3B.1 handoff después de delete aplicado recupera forward sin rollback ciego", async () => {
  let stale = false;
  const fx = await commandFixture({
    authorityOverride: {
      validateWriteContext() {
        if (stale) throw Object.assign(new Error("stale"), { reasonCode: "AUTHORITY_CONTEXT_STALE" });
        return true;
      }
    },
    configureDependencies(dependencies, { actor }) {
      dependencies.deleteSourceItem = async (_sourceActor, item) => {
        actor.items.delete(item.id);
        actor.itemMutationCalls += 1;
        stale = true;
      };
    }
  });
  await assert.rejects(
    fx.registry.dispatch(envelope("handoff-after-delete"), context()),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(fx.repository.read("scene-a", GROUND_ID).authorityRecord.lifecycle, "PENDING");
  assert.equal(fx.reservationLedger.get("ground:handoff-after-delete")?.state, "COMMITTING");
  stale = false;
  const replacementCoordinator = new TransactionCoordinator({
    combatReceiptStore: fx.receiptStore,
    authority: fx.authorityService
  });
  const recovered = await recoverGroundDropTransaction("scene-a", "handoff-after-delete", {
    ...fx.dependencies,
    transactionCoordinator: replacementCoordinator
  });
  assert.equal(recovered.lifecycle, "ACTIVE");
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.equal(fx.reservationLedger.get("ground:handoff-after-delete")?.state, "COMMITTED");
});

test("G3B.1 fallo de activación post-debit conserva snapshot y bloquea capacidad", async () => {
  const fx = await commandFixture({ configureDependencies(dependencies) {
    const baseCreateLifecycle = dependencies.createLifecycle;
    dependencies.createLifecycle = assertAuthority => {
      const lifecycle = baseCreateLifecycle(assertAuthority);
      return {
        ...lifecycle,
        async activateGround() {
          throw Object.assign(new Error("activation failed"), { reasonCode: "GROUND_ACTIVATE_FAILED" });
        }
      };
    };
  } });
  await assert.rejects(
    fx.registry.dispatch(envelope("activation-post-debit"), context()),
    error => error.reasonCode === "GROUND_ACTIVATE_FAILED"
  );
  const pair = fx.repository.read("scene-a", GROUND_ID);
  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(pair.authorityRecord.lifecycle, "RECOVERY_REQUIRED");
  assert.equal(pair.publicProjection.visibility, "INVISIBLE");
  assert.ok(pair.authorityRecord.itemSnapshot);
  assert.equal(fx.reservationLedger.get("ground:activation-post-debit")?.state, "RECOVERY_REQUIRED");
});

test("G3B.1 fallo de publicación post-debit permanece recover-forward sin recrear source", async () => {
  const fx = await commandFixture({ configureDependencies(dependencies) {
    const baseCreateLifecycle = dependencies.createLifecycle;
    dependencies.createLifecycle = assertAuthority => {
      const lifecycle = baseCreateLifecycle(assertAuthority);
      return {
        ...lifecycle,
        async updateGroundPublicState() {
          throw Object.assign(new Error("publication failed"), { reasonCode: "GROUND_PUBLIC_WRITE_FAILED" });
        }
      };
    };
  } });
  await assert.rejects(
    fx.registry.dispatch(envelope("publication-post-debit"), context()),
    error => error.reasonCode === "GROUND_PUBLIC_WRITE_FAILED"
  );
  const pair = fx.repository.read("scene-a", GROUND_ID);
  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(pair.authorityRecord.lifecycle, "RECOVERY_REQUIRED");
  assert.equal(pair.publicProjection.visibility, "INVISIBLE");
  assert.equal(fx.reservationLedger.get("ground:publication-post-debit")?.state, "RECOVERY_REQUIRED");
});

test("G3B.1 fallo de commit de reserva retiene capacidad y evidencia post-debit", async () => {
  const fx = await commandFixture();
  fx.reservationLedger.commit = async () => {
    throw Object.assign(new Error("commit lost"), { reasonCode: "RESERVATION_COMMIT_FAILED" });
  };
  await assert.rejects(
    fx.registry.dispatch(envelope("reservation-commit-failed"), context()),
    error => error.reasonCode === "RESERVATION_COMMIT_FAILED"
  );
  assert.equal(fx.actor.items.has(fx.item.id), false);
  assert.equal(fx.repository.read("scene-a", GROUND_ID).authorityRecord.lifecycle, "RECOVERY_REQUIRED");
  assert.equal(fx.reservationLedger.get("ground:reservation-commit-failed")?.state, "RECOVERY_REQUIRED");
});

test("G3B.1 receipt completion perdido reusa resultado aplicado sin segundo delete", async () => {
  const fx = await commandFixture();
  const complete = fx.receiptStore.complete.bind(fx.receiptStore);
  let failOnce = true;
  fx.receiptStore.complete = async (...args) => {
    if (failOnce) {
      failOnce = false;
      throw new Error("receipt ACK lost");
    }
    return complete(...args);
  };
  await assert.rejects(fx.registry.dispatch(envelope("receipt-completion-lost"), context()));
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.equal(fx.receiptStore.get(fx.scene, "receipt-completion-lost")?.status, "applied");
  const replay = await fx.registry.dispatch(envelope("receipt-completion-lost"), context());
  assert.equal(replay.lifecycle, "ACTIVE");
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.equal(fx.repository.getGroundForScene("scene-a").length, 1);
  assert.equal(fx.reservationLedger.list().length, 1);
  assert.equal(fx.receiptStore.get(fx.scene, "receipt-completion-lost")?.status, "completed");
});

test("G3B.1 fallos pre-debit de persistence y authority conservan source", async () => {
  for (const scenario of ["persistence", "authority"]) {
    let pendingCalls = 0;
    const lifecycle = {
      async createPendingGround() {
        pendingCalls += 1;
        if (scenario === "persistence") throw Object.assign(new Error("persist failed"), { reasonCode: "GROUND_CREATE_FAILED" });
        return { status: "MATCHED", authorityRecord: { lifecycle: "PENDING", groundId: GROUND_ID } };
      },
      async activateGround() { throw new Error("unreachable"); },
      async updateGroundPublicState() { throw new Error("unreachable"); },
      async markRecoveryRequired() { throw new Error("unreachable"); },
      async tombstoneGround() { throw new Error("unreachable"); }
    };
    const authorityOverride = scenario === "authority"
      ? { validateWriteContext: () => { throw Object.assign(new Error("stale"), { reasonCode: "AUTHORITY_CONTEXT_STALE" }); } }
      : {};
    const fx = await commandFixture({ authorityOverride, lifecycleOverride: lifecycle });
    const before = sourceFingerprint(fx.actor, fx.item);
    await assert.rejects(fx.registry.dispatch(envelope(`failure-${scenario}`), context()),
      error => ["GROUND_CREATE_FAILED", "AUTHORITY_CONTEXT_STALE"].includes(error.reasonCode));
    assert.equal(sourceFingerprint(fx.actor, fx.item), before);
    assert.equal(fx.item.updateCalls, 0);
    assert.equal(fx.actor.itemMutationCalls, 0);
    assert.equal(pendingCalls, scenario === "authority" ? 0 : 1);
    if (scenario === "persistence") {
      assert.equal(fx.reservationLedger.get(`ground:failure-${scenario}`)?.state, "RELEASED");
    } else {
      assert.equal(fx.reservationLedger.list().length, 0);
    }
  }
});

test("G3B.1 usa sólo la frontera delete y el SharedReservationLedger existente", async () => {
  const [adapter, commands, sockets] = await Promise.all([
    readFile(new URL("../scripts/ground/ground-drop-adapter.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/runtime/ground-commands.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/core/sockets.js", import.meta.url), "utf8")
  ]);
  const product = `${adapter}\n${commands}`;
  for (const forbidden of [
    /\.update\s*\(/, /\.delete\s*\(/, /updateEmbeddedDocuments/,
    /system\.cantidad\s*=/, /new SharedReservationLedger/,
    /GroundDropManager|GroundDropEngine|GroundTransferCoordinator|GroundAuthorityService|GroundReceiptStore/
  ]) assert.doesNotMatch(product, forbidden);
  assert.equal((commands.match(/deleteEmbeddedDocuments\("Item"/g) ?? []).length, 1);
  assert.match(commands, /import \{ sharedReservationLedger \} from "\.\.\/trade\/trade-runtime-repository\.js"/);
  assert.equal((sockets.match(/game\.socket\.on\("system\.mtrol"/g) ?? []).length, 1);
  assert.doesNotMatch(sockets, /system\.mtrol\.ground/);
});

test("PK-H2 Primary usa despacho local con el mismo intent y sin socket", async () => {
  const { item } = makeActor();
  const calls = [];
  const handler = createGroundDropCanvasHandler({
    resolveUuid: () => item, transactionIdFactory: () => "local-1",
    isPrimary: () => true,
    dispatchLocal: async (...args) => { calls.push(args); return { groundId: GROUND_ID }; },
    requestPrimary: async () => { calls.push("socket"); }
  });
  assert.equal(handler({ scene: { id: "scene-a" } }, realDrag(item)), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [[GROUND_SOCKET_ACTION.DROP, { ...dropPayload(), transactionId: "local-1" }]]);
});

test("PK-H3 reserva durable sin ACK exige revisión y no debita", async () => {
  const fx = await commandFixture();
  const reserve = fx.reservationLedger.mutateReservationSet.bind(fx.reservationLedger);
  fx.reservationLedger.mutateReservationSet = async (...args) => {
    await reserve(...args);
    throw new Error("ACK perdido");
  };
  await assert.rejects(fx.registry.dispatch(envelope("lost-reserve"), context()));
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.equal(fx.receiptStore.get(fx.scene, "lost-reserve").status, "recovery-required");
  const result = await recoverGroundDropTransaction("scene-a", "lost-reserve", fx.dependencies);
  assert.equal(result.ok, false);
  assert.equal(fx.reservationLedger.get("ground:lost-reserve").state, "RELEASED");
  assert.equal(fx.actor.itemMutationCalls, 0);
  await assert.rejects(fx.registry.dispatch(envelope("lost-reserve"), context()), e => e.reasonCode === "GROUND_RESERVATION_ABORTED");
});

test("PK-H4 un replay fallido no se presenta como éxito", async () => {
  const fx = await commandFixture();
  fx.actor.deleteHook = async () => { throw new Error("cancelado"); };
  const run = () => fx.registry.dispatch(envelope("reject-replay"), context());
  await assert.rejects(run());
  await assert.rejects(run(), e => e.reasonCode === "TRANSACTION_FAILED");
  assert.equal(fx.actor.itemMutationCalls, 1);
});

test("PK-H5 la proyección revertida no deja sprite para GM", async () => {
  const { buildGroundRenderModel } = await import("../scripts/ground/ground-canvas-renderer.js");
  const fx = await commandFixture();
  fx.actor.deleteHook = async () => { throw new Error("cancelado"); };
  await assert.rejects(fx.registry.dispatch(envelope("residual"), context()));
  const { publicProjection } = fx.repository.read("scene-a", GROUND_ID);
  assert.equal(buildGroundRenderModel(publicProjection, { sceneId: "scene-a", gridSize: 100, isGM: true }), null);
});
