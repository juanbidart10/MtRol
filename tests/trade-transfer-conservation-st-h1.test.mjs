// ST-H1 (wave3-st-fix-01.md, H1-C1…H1-C7): conservación de cantidades Trade
// (FX-INV-2), id determinista del destino (FX-INV-3), ACK perdido, replay con
// plan persistido y receipt legacy sin incomingDataVersion.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    randomID: () => "constantRandomId"
  }
};

const { prepareTradeTransferPlan, TradeTransferCoordinator } = await import("../scripts/trade/trade-transfer-service.js");
const { makeTradeActor, readyTradeSession, tradeOffer, MemoryTransactionCoordinator } =
  await import("./helpers/trade-item-double.mjs");

function potion(id, cantidad, extra = {}) {
  return {
    _id: id, name: `Poción ${id}`, type: "objeto",
    system: { tipoObjeto: "consumible", cantidad, peso: 1, equipado: false, ...extra.system },
    flags: { mtrol: { cooldown: { remaining: 1 } }, "otro-modulo": { k: id } },
    effects: [],
    ...extra.root
  };
}

const actorsBy = (...actors) => async uuid => actors.find(actor => actor.uuid === uuid) ?? null;

function installFromUuid(...actors) {
  globalThis.fromUuid = async uuid => actors.find(actor => actor.uuid === uuid) ?? null;
}

async function plan(source, target, offers, executionId, reverse = []) {
  return prepareTradeTransferPlan({
    session: readyTradeSession(source, target, offers, reverse),
    executionId,
    resolveActor: actorsBy(source, target)
  });
}

function marked(actor, executionId) {
  return actor.items.filter(item => item.flags?.mtrol?.tradeTransfer?.executionId === executionId);
}

function total(actors, name) {
  return actors.flatMap(actor => actor.items).filter(item => item.name === name)
    .reduce((sum, item) => sum + Number(item.system.cantidad ?? 1), 0);
}

test("H1-C1 parcial: S=5, q=2 → fuente 3, destino 2", async () => {
  const a = makeTradeActor("c1a", [potion("potionC1aaaaaaaa", 5)]); const b = makeTradeActor("c1b");
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-c1");
  await new TradeTransferCoordinator({ coordinator: new MemoryTransactionCoordinator() }).executePlan(p);
  assert.equal(a.items[0].system.cantidad, 3);
  assert.equal(b.items.length, 1);
  assert.equal(b.items[0].system.cantidad, 2);
  assert.equal(b.items[0].id, p.entries[0].targetItemId);
  assert.equal(total([a, b], "Poción potionC1aaaaaaaa"), 5);
});

test("H1-C2 total: S=3, q=3 → fuente borrada, destino 3", async () => {
  const a = makeTradeActor("c2a", [potion("potionC2aaaaaaaa", 3)]); const b = makeTradeActor("c2b");
  const p = await plan(a, b, [tradeOffer(a.items[0], 3)], "exec-c2");
  await new TradeTransferCoordinator({ coordinator: new MemoryTransactionCoordinator() }).executePlan(p);
  assert.equal(a.items.length, 0);
  assert.equal(b.items[0].system.cantidad, 3);
});

test("H1-C3 bidireccional: conservación por entrada y ids destino distintos", async () => {
  const a = makeTradeActor("c3a", [potion("potionC3aaaaaaaa", 4)]);
  const b = makeTradeActor("c3b", [{ ...potion("swordC3bbbbbbbbb", 1), name: "Espada", system: { tipoObjeto: "arma", cantidad: 1, slot: "manoDer", equipable: true, equipado: false } }]);
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-c3", [tradeOffer(b.items[0], 1)]);
  await new TradeTransferCoordinator({ coordinator: new MemoryTransactionCoordinator() }).executePlan(p);
  assert.equal(total([a, b], "Poción potionC3aaaaaaaa"), 4);
  assert.equal(total([a, b], "Espada"), 1);
  assert.equal(a.items.find(item => item.name === "Espada").system.slot, "manoDer");
  assert.notEqual(p.entries[0].targetItemId, p.entries[1].targetItemId);
});

test("H1-C4a create rechazado: rollback sin Items destino, fuente intacta", async () => {
  const a = makeTradeActor("c4a", [potion("potionC4aaaaaaaa", 5)]); const b = makeTradeActor("c4b");
  b.faults.create.push({ at: 1, mode: "reject" });
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-c4a");
  const error = await new TradeTransferCoordinator({ coordinator: new MemoryTransactionCoordinator() }).executePlan(p).catch(value => value);
  assert.equal(error.transactionRolledBack, true);
  assert.equal(b.items.length, 0);
  assert.equal(a.items[0].system.cantidad, 5);
});

test("H1-C4b create aplicado con ACK perdido: el rollback encuentra el Item por id+marca (sin huérfano)", async () => {
  const a = makeTradeActor("c4ba", [potion("potionC4bbbbbbbb", 5)]); const b = makeTradeActor("c4bb");
  b.faults.create.push({ at: 1, mode: "ack-lost" });
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-c4b");
  const error = await new TradeTransferCoordinator({ coordinator: new MemoryTransactionCoordinator() }).executePlan(p).catch(value => value);
  assert.equal(error.transactionRolledBack, true);
  assert.equal(b.items.length, 0, "el Item acreditado con ACK perdido no queda huérfano");
  assert.equal(total([a, b], "Poción potionC4bbbbbbbb"), 5);
});

test("H1-C4c corte tras create y antes del checkpoint credit: recovery no crea un segundo Item", async () => {
  const a = makeTradeActor("c4ca", [potion("potionC4cccccccc", 5)]); const b = makeTradeActor("c4cb");
  installFromUuid(a, b);
  const tc = new MemoryTransactionCoordinator();
  tc.hangAt = "credit:";
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-c4c");
  void new TradeTransferCoordinator({ coordinator: tc }).executePlan(p);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.items.length, 1);
  tc.hangAt = null;
  // FX-INV-2 en el punto durable: fuente S + destino marcado q, D = q (staging).
  assert.equal(a.items[0].system.cantidad + b.items[0].system.cantidad - 2, 5);
  const result = await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-c4c");
  assert.equal(result.ok, true);
  assert.equal(marked(b, "exec-c4c").length, 1);
  assert.equal(b.items.length, 1);
  assert.equal(a.items[0].system.cantidad, 3);
});

test("H1-C4d update de la fuente con ACK perdido + corte: recovery completa sin re-debitar", async () => {
  const a = makeTradeActor("c4da", [potion("potionC4dddddddd", 5)]); const b = makeTradeActor("c4db");
  installFromUuid(a, b);
  const tc = new MemoryTransactionCoordinator();
  tc.hangAt = "debit:";
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-c4d");
  void new TradeTransferCoordinator({ coordinator: tc }).executePlan(p);
  await new Promise(resolve => setImmediate(resolve));
  tc.hangAt = null;
  const result = await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-c4d");
  assert.equal(result.ok, true);
  assert.equal(a.items[0].system.cantidad, 3);
  assert.equal(b.items.length, 1);
  assert.equal(total([a, b], "Poción potionC4dddddddd"), 5);
});

test("H1-C4e Item con el _id determinista pero sin la marca de esta ejecución → ambiguo, sin segundo Item", async () => {
  const a = makeTradeActor("c4ea", [potion("potionC4eeeeeeee", 5)]); const b = makeTradeActor("c4eb");
  installFromUuid(a, b);
  const tc = new MemoryTransactionCoordinator();
  tc.hangAt = "credit:";
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-c4e");
  void new TradeTransferCoordinator({ coordinator: tc }).executePlan(p);
  await new Promise(resolve => setImmediate(resolve));
  tc.hangAt = null;
  delete b.items[0].flags.mtrol.tradeTransfer; // la marca no coincide: no se verifica sólo por id
  const error = await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-c4e").catch(value => value);
  assert.ok(error instanceof Error);
  assert.equal(b.items.length, 1);
  assert.equal(a.items[0].system.cantidad, 5);
});

test("H1-C5 replay con plan re-preparado usa targetItemId e incomingData del receipt", async () => {
  const a = makeTradeActor("c5a", [potion("potionC5aaaaaaaa", 5)]); const b = makeTradeActor("c5b");
  installFromUuid(a, b);
  const tc = new MemoryTransactionCoordinator();
  tc.hangAt = "credit:";
  const first = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-c5");
  const persistedId = first.entries[0].targetItemId;
  void new TradeTransferCoordinator({ coordinator: tc }).executePlan(first);
  await new Promise(resolve => setImmediate(resolve));
  tc.hangAt = null;
  assert.equal(tc.get(null, "exec-c5").prepared.plan.entries[0].targetItemId, persistedId);
  const second = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-c5");
  second.entries[0].targetItemId = "otherTargetId001";
  second.entries[0].incomingData._id = "otherTargetId001";
  await new TradeTransferCoordinator({ coordinator: tc }).executePlan(second);
  assert.deepEqual(b.items.map(item => item.id), [persistedId]);
});

test("H1-C6 receipt legacy (sin incomingDataVersion) recupera por el camino previo sin re-derivar datos", async () => {
  const a = makeTradeActor("c6a", [potion("potionC6aaaaaaaa", 5)]); const b = makeTradeActor("c6b");
  installFromUuid(a, b);
  const tc = new MemoryTransactionCoordinator();
  const legacyIncoming = { name: "Poción potionC6aaaaaaaa", type: "objeto", system: { tipoObjeto: "consumible", cantidad: 2, peso: 1, equipado: false, slot: "" } };
  tc.receipts.set("exec-c6", {
    transactionId: "exec-c6", status: "applying", checkpoints: {},
    prepared: { fingerprint: "legacy", plan: {
      sessionId: "trade-h1", executionId: "exec-c6", revision: 3,
      entries: [{
        entryKey: `0:participantA:${a.items[0].uuid}`, participantKey: "participantA",
        sourceActorUuid: a.uuid, targetActorUuid: b.uuid, itemId: a.items[0].id, itemUuid: a.items[0].uuid,
        quantity: 2, sourceQuantity: 5, remainingQuantity: 3,
        snapshot: a.items[0].toObject(), incomingData: legacyIncoming
      }]
    } }
  });
  const result = await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-c6");
  assert.equal(result.ok, true);
  assert.equal(b.items.length, 1);
  assert.equal(b.items[0].system.slot, "");
  assert.equal(b.items[0].flags.mtrol.tradeTransfer.executionId, "exec-c6");
  assert.equal(b.items[0].flags["otro-modulo"], undefined, "legacy: datos guardados, sin re-derivar");
  assert.notEqual(b.writes[0][2].keepId, true);
  assert.equal(a.items[0].system.cantidad, 3);
});

test("H1-C7 Item sin system.cantidad y q=1: crea sin cantidad, sin RangeError", async () => {
  const a = makeTradeActor("c7a", [{ _id: "amuletC7aaaaaaaa", name: "Amuleto", type: "objeto", system: { tipoObjeto: "general", peso: 0 }, flags: {}, effects: [] }]);
  const b = makeTradeActor("c7b");
  const p = await plan(a, b, [tradeOffer(a.items[0], 1)], "exec-c7");
  assert.equal(Object.hasOwn(p.entries[0].incomingData.system, "cantidad"), false);
  await new TradeTransferCoordinator({ coordinator: new MemoryTransactionCoordinator() }).executePlan(p);
  assert.equal(a.items.length, 0);
  assert.equal(b.items.length, 1);
  assert.equal(b.items[0].name, "Amuleto");
});
