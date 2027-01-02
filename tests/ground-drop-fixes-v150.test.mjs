// Fallas de soltar objetos halladas en Foundry 14.365 (G3B1-CERT-01, 30/12/2026):
// PK-H2 (el Primary GM no puede soltar), reserva huérfana tras una confirmación
// perdida, éxito falso al repetir un pedido fallido y dibujo de un Ground cerrado.
// Servicios reales; Scene, Actor e Item son dobles en memoria.
import test from "node:test";
import assert from "node:assert/strict";

const settings = { value: null, failAfterWrite: 0, failWrites: false, writes: 0 };
const users = [
  { id: "gm", isGM: true, active: true, viewedScene: "scene-a" },
  { id: "gm-2", isGM: true, active: true, viewedScene: "scene-a" },
  { id: "owner", isGM: false, active: true, viewedScene: "scene-a" }
];
users.get = id => users.find(user => user.id === id) ?? null;
const emitted = [];
globalThis.game = {
  user: users[0], users, world: { id: "world-one" },
  socket: { emit: (...args) => emitted.push(args) },
  settings: {
    get: () => settings.value,
    async set(_scope, _key, value) {
      if (settings.failWrites) throw new Error("servidor no disponible");
      settings.writes += 1;
      settings.value = structuredClone(value);
      if (settings.failAfterWrite > 0) { settings.failAfterWrite -= 1; throw new Error("confirmación perdida"); }
    }
  }
};

const { AuthorityService } = await import("../scripts/core/authority-service.js");
const { CommandRegistry } = await import("../scripts/runtime/command-registry.js");
const { ReceiptStore } = await import("../scripts/runtime/receipt-store.js");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { SharedReservationLedger } = await import("../scripts/runtime/shared-reservation-ledger.js");
const { TradeRuntimeRepository } = await import("../scripts/trade/trade-runtime-repository.js");
const {
  GROUND_AUTHORITY_FLAG, GROUND_PUBLIC_FLAG, GroundClosedReader, GroundPersistencePrimitive,
  GroundPublicProjectionReader, GroundSceneFlagStorage
} = await import("../scripts/ground/ground-repository.js");
const { GroundSceneReceiptRepository, createGroundReceiptScope } = await import("../scripts/ground/ground-receipt-scope.js");
const { GroundLifecycleService } = await import("../scripts/ground/ground-lifecycle-service.js");
const { createGroundCanvasLayerClass } = await import("../scripts/ground/ground-canvas-renderer.js");
const { GROUND_COMMAND, GROUND_SOCKET_ACTION, dispatchGroundCommandLocal, dispatchGroundSocketCommand, registerGroundCommands } =
  await import("../scripts/runtime/ground-commands.js");
const { createGroundDropCanvasHandler, requestGroundCommand } = await import("../scripts/ground/ground-drop-adapter.js");

const ITEM_UUID = "Actor.source.Item.source-item";
const payload = () => ({ sourceActorUuid: "Actor.source", sourceItemUuid: ITEM_UUID, sceneId: "scene-a", position: { x: 10, y: 20 } });

class FakeScene {
  constructor() { this.id = "scene-a"; this.flags = { mtrol: {} }; this.beforeWrite = null; }
  getFlag(_scope, key) { return this.flags.mtrol[key] ?? null; }
  async setFlag(_scope, key, value) {
    this.beforeWrite?.(key, value);
    this.flags.mtrol[key] = structuredClone(value);
    return this;
  }
}

function fixture() {
  Object.assign(settings, { value: null, failAfterWrite: 0, failWrites: false, writes: 0 });
  emitted.length = 0;
  game.user = users[0];
  const scene = new FakeScene();
  const actor = {
    id: "source", uuid: "Actor.source", documentName: "Actor", type: "personaje", isToken: false,
    system: { equipamiento: {} }, items: new Map(), rejectDelete: false,
    testUserPermission: (user, level) => level === "OWNER" && user?.id === "owner",
    async deleteEmbeddedDocuments(_name, ids) {
      if (this.rejectDelete) throw new Error("rechazado");
      for (const id of ids) this.items.delete(id);
      return ids;
    }
  };
  const item = {
    id: "source-item", uuid: ITEM_UUID, documentName: "Item", name: "Espada", type: "objeto", img: "items/espada.webp", parent: actor,
    system: { cantidad: 1, equipado: false, slot: "" }, flags: {}, effects: [],
    toObject() { return structuredClone({ _id: this.id, name: this.name, type: this.type, img: this.img, system: this.system, flags: this.flags, effects: this.effects }); }
  };
  actor.items.set(item.id, item);
  const resolveScene = id => id === scene.id ? scene : null;
  const publicStorage = new GroundSceneFlagStorage({ flagKey: GROUND_PUBLIC_FLAG, recordKind: "public", resolveScene });
  const authorityStorage = new GroundSceneFlagStorage({ flagKey: GROUND_AUTHORITY_FLAG, recordKind: "authority", resolveScene });
  const repository = new GroundPersistencePrimitive({ publicStorage, authorityStorage });
  const receiptRepository = new GroundSceneReceiptRepository({ resolveScene });
  const receiptStore = new ReceiptStore({ repository: receiptRepository });
  const authority = new AuthorityService();
  const ledger = new SharedReservationLedger({ repository: new TradeRuntimeRepository(), authority });
  const registry = new CommandRegistry({ receiptStore, observability: null });
  let grounds = 0;
  registerGroundCommands(registry, {
    authorityService: authority, repository, resolveScene,
    resolveUuid: async uuid => uuid === actor.uuid ? actor : uuid === item.uuid ? actor.items.get(item.id) ?? null : null,
    createReceiptTarget: sceneId => createGroundReceiptScope(sceneId, { repository: receiptRepository }),
    transactionCoordinator: new TransactionCoordinator({ combatReceiptStore: receiptStore, authority }),
    reservationLedger: ledger,
    createGroundId: () => `ground:world-one:${String(++grounds).padStart(24, "0")}`,
    createLifecycle: assertAuthority => new GroundLifecycleService({ repository, assertAuthority }),
    logger: { warn() {}, error() {}, info() {} }
  });
  const drop = (transactionId, userId = "owner") => registry.dispatch(
    { command: GROUND_COMMAND.DROP, transactionId, payload: payload() }, { requestingUserId: userId, isPrimaryGM: true });
  const receipt = id => Object.values(scene.flags.mtrol.groundCommandReceipts?.receipts ?? {}).find(entry => entry.transactionId === id);
  return {
    scene, actor, item, repository, registry, ledger, drop, receipt, publicStorage, authorityStorage,
    reservations: () => Object.values(settings.value?.reservations ?? {}).map(entry => entry.state)
  };
}

const dispatchWith = registry => (action, data, userId, { transactionId } = {}) =>
  dispatchGroundSocketCommand({ action, transactionId, requestingUserId: userId ?? game.user.id, payload: data }, { registry, isPrimaryGM: () => true })
    .then(response => response.result);
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

test("PK-H2 el Primary GM suelta en su propio cliente, sin socket", async () => {
  const fx = fixture();
  const errors = [];
  const handler = createGroundDropCanvasHandler({
    resolveUuid: () => fx.item,
    transactionIdFactory: () => "gm-drop",
    requestPrimary: (action, data, options) => requestGroundCommand(action, data, options, { dispatchLocal: dispatchWith(fx.registry) }),
    notifyError: message => errors.push(message)
  });
  assert.equal(handler({ scene: { id: "scene-a" } }, { type: "Item", uuid: ITEM_UUID, x: 10, y: 20 }), false);
  await settle();
  assert.deepEqual(errors, []);
  assert.deepEqual(emitted, []);
  assert.equal(fx.actor.items.size, 0);
  const [ground] = fx.repository.getGroundForScene("scene-a");
  assert.equal(ground.authorityRecord.lifecycle, "ACTIVE");
  assert.equal(ground.publicProjection.visibility, "REVEALED");
});

test("PK-H2 el adaptador por defecto elige despacho local sólo para el Primary", async () => {
  const calls = [];
  const ports = { dispatchLocal: async () => { calls.push("local"); return { groundId: "g" }; }, requestRemote: async () => { calls.push("socket"); return { ok: true }; } };
  fixture();
  assert.deepEqual(await requestGroundCommand("x", {}, { transactionId: "t" }, ports), { ok: true, error: null, result: { groundId: "g" } });
  game.user = users[1];
  await requestGroundCommand("x", {}, { transactionId: "t" }, ports);
  game.user = users[2];
  await requestGroundCommand("x", {}, { transactionId: "t" }, ports);
  assert.deepEqual(calls, ["local", "socket", "socket"]);
  game.user = users[0];
});

test("PK-H2 un rechazo local llega como respuesta fallida, con su motivo", async () => {
  const fx = fixture();
  fx.item.system.equipado = true;
  const response = await requestGroundCommand(GROUND_SOCKET_ACTION.DROP, payload(), { transactionId: "gm-eq" }, { dispatchLocal: dispatchWith(fx.registry) });
  assert.equal(response.ok, false);
  assert.equal(response.reasonCode, "GROUND_SOURCE_ITEM_EQUIPPED");
  assert.equal(fx.actor.items.size, 1);
});

test("PK-H2 dispatchGroundCommandLocal lleva el transactionId fuera del payload", async () => {
  fixture();
  // La Scene no existe para el registro global: se llega a la validación del
  // dominio, no al rechazo por transactionId ausente ni por campo no permitido.
  await assert.rejects(
    dispatchGroundCommandLocal(GROUND_SOCKET_ACTION.DROP, payload(), "gm", { transactionId: "tx-local" }),
    { reasonCode: "GROUND_SCENE_NOT_FOUND" }
  );
});

test("reserva guardada con confirmación perdida: se libera y el objeto se puede volver a soltar", async () => {
  const fx = fixture();
  settings.failAfterWrite = 1;
  await assert.rejects(fx.drop("ack"), /confirmación perdida/);
  assert.deepEqual(fx.reservations(), ["RELEASED"]);
  assert.equal(fx.receipt("ack").status, "failed");
  assert.equal(fx.receipt("ack").failureSafety, "rolled-back");
  assert.equal(fx.actor.items.size, 1);
  assert.equal(fx.repository.getGroundForScene("scene-a").length, 0);
  const result = await fx.drop("nuevo");
  assert.equal(result.lifecycle, "ACTIVE");
  assert.equal(fx.actor.items.size, 0);
});

test("reserva que no llegó a guardarse: sigue siendo una falla sin efectos", async () => {
  const fx = fixture();
  settings.failWrites = true;
  await assert.rejects(fx.drop("nada"), /servidor no disponible/);
  settings.failWrites = false;
  assert.deepEqual(fx.reservations(), []);
  assert.equal(fx.receipt("nada").failureSafety, "no-effects");
  assert.equal((await fx.drop("despues")).lifecycle, "ACTIVE");
});

test("reserva guardada que no puede liberarse: queda para revisión, no «sin efectos»", async () => {
  const fx = fixture();
  settings.failAfterWrite = 1;
  const release = fx.ledger.release;
  fx.ledger.release = async () => { throw new Error("sin conexión"); };
  await assert.rejects(fx.drop("trabada"));
  fx.ledger.release = release;
  assert.equal(fx.receipt("trabada").status, "recovery-required");
  assert.deepEqual(fx.reservations(), ["RESERVED"]);
  assert.equal(fx.actor.items.size, 1);
});

test("una reserva ajena no se toca al fallar la propia por capacidad", async () => {
  const fx = fixture();
  await fx.ledger.reserve({ operationId: "trade:ajena", domain: "trade", actorUuid: fx.actor.uuid, itemUuid: ITEM_UUID, quantity: 1 },
    { realQuantity: async () => 1, authorityContext: new AuthorityService().createWriteContext() });
  await assert.rejects(fx.drop("choque"), { reasonCode: "RESERVATION_CAPACITY_CONFLICT" });
  assert.deepEqual(fx.reservations(), ["RESERVED"]);
  assert.equal(fx.receipt("choque").failureSafety, "no-effects");
});

for (const [name, lose] of [["rechazada", false], ["aplicada con respuesta perdida", true]]) {
  test(`marca capacity-reserved ${name}: compensa la reserva y el objeto se puede volver a soltar`, async () => {
    const fx = fixture();
    let armed = true;
    fx.scene.beforeWrite = (key, value) => {
      if (!armed || key !== "groundCommandReceipts") return;
      if (!Object.values(value.receipts).some(entry => entry.checkpoints?.["capacity-reserved"])) return;
      armed = false;
      if (lose) fx.scene.flags.mtrol[key] = structuredClone(value);
      throw new Error("corte");
    };
    await assert.rejects(fx.drop("marca"), /corte/);
    assert.deepEqual(fx.reservations(), ["RELEASED"]);
    assert.equal(fx.receipt("marca").failureSafety, "rolled-back");
    assert.equal((await fx.drop("otra")).lifecycle, "ACTIVE");
  });
}

test("repetir un pedido que ya falló informa el rechazo, no un éxito", async () => {
  const fx = fixture();
  settings.failAfterWrite = 1;
  await assert.rejects(fx.drop("mismo"));
  await assert.rejects(fx.drop("mismo"), error => error.reasonCode === "GROUND_DROP_FAILED" && /confirmación perdida/.test(error.message));
  assert.equal(fx.actor.items.size, 1);
  assert.deepEqual(fx.reservations(), ["RELEASED"]);
});

test("repetir un pedido completado devuelve el mismo resultado", async () => {
  const fx = fixture();
  const first = await fx.drop("ok");
  assert.deepEqual(await fx.drop("ok"), first);
});

class FakeContainer {
  constructor() { this.children = []; this.position = { set() {} }; }
  addChild(child) { this.children.push(child); child.parent = this; return child; }
  removeChild(child) { this.children = this.children.filter(entry => entry !== child); return child; }
  destroy() {}
}
class FakeSprite { constructor(texture) { this.texture = texture; this.anchor = { set() {} }; this.scale = { set() {} }; } }
class FakeGraphics { lineStyle() { return this; } beginFill() { return this; } drawCircle() { return this; } endFill() { return this; } moveTo() { return this; } lineTo() { return this; } }

function layerFor(fx, isGM, closedReader = new GroundClosedReader({ authorityStorage: fx.authorityStorage })) {
  const warnings = [];
  const Layer = createGroundCanvasLayerClass({
    CanvasLayerClass: FakeContainer, pixi: { Container: FakeContainer, Sprite: FakeSprite, Graphics: FakeGraphics },
    createPublicReader: () => new GroundPublicProjectionReader({ publicStorage: fx.publicStorage }),
    createClosedReader: () => { if (!isGM) throw new Error("un jugador no lee registros de autoridad"); return closedReader; },
    loadTexture: async () => ({ valid: true, width: 100, height: 100 }),
    getCanvas: () => ({ ready: true, scene: { id: "scene-a" }, dimensions: { size: 100 } }),
    getIsGM: () => isGM, log: { warn: (...args) => warnings.push(args), error() {} }
  });
  return { layer: new Layer(), warnings };
}

test("un Ground revertido no se dibuja para el GM, ni en un cliente nuevo", async () => {
  const fx = fixture();
  fx.actor.rejectDelete = true;
  await assert.rejects(fx.drop("revertido"), { reasonCode: "GROUND_SOURCE_DELETE_NOT_APPLIED" });
  const [pair] = fx.repository.getGroundForScene("scene-a");
  assert.equal(pair.authorityRecord.lifecycle, "TOMBSTONED");
  for (const isGM of [true, false]) {
    const { layer, warnings } = layerFor(fx, isGM);
    await layer.sync();
    assert.equal(layer.spriteEntries.size, 0);
    assert.deepEqual(warnings, []);
  }
});

test("un Ground oculto y vigente se sigue dibujando para el GM y se quita al cerrarse", async () => {
  const fx = fixture();
  const { groundId } = await fx.drop("vigente");
  const lifecycle = new GroundLifecycleService({ repository: fx.repository });
  await lifecycle.updateGroundPublicState("scene-a", groundId, { visibility: "INVISIBLE" }, { transactionId: "ocultar" });
  const { layer } = layerFor(fx, true);
  await layer.sync();
  assert.equal(layer.spriteEntries.get(groundId).model.administrative, true);
  await lifecycle.tombstoneGround("scene-a", groundId, { transactionId: "cerrar" });
  await layer.sync();
  assert.equal(layer.spriteEntries.size, 0);
});

test("si no se pueden leer los cerrados, el GM ve todos los ocultos y se registra un aviso", async () => {
  const fx = fixture();
  fx.actor.rejectDelete = true;
  await assert.rejects(fx.drop("ilegible"));
  const { layer, warnings } = layerFor(fx, true, { getClosedGroundIds() { throw new Error("corrupto"); } });
  await layer.sync();
  assert.equal(layer.spriteEntries.size, 1);
  assert.equal(warnings[0][2].reasonCode, "GROUND_CLOSED_READ_FAILED");
});
