// ST-H1 (wave3-st-fix-01.md, «Plan de tests RED/GREEN», H1-01…H1-10).
// Fidelidad de Trade: reconstrucción compartida con lista cerrada de cambios.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    randomID: () => "constantRandomId"
  }
};
globalThis.game = { user: { id: "gm", isGM: true } };
globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };

const { prepareTradeTransferPlan, TradeTransferCoordinator } = await import("../scripts/trade/trade-transfer-service.js");
const { reconstructItemTransferData, createItemTransferSnapshot, MTROL_TRANSIENT_ITEM_FLAGS } =
  await import("../scripts/items/item-transfer-data.js");
const { equiparObjeto } = await import("../scripts/items/equipment-engine.js");
const { createEquipmentAuthorityHarness } = await import("./equipment-authority-fixture.mjs");
const { makeTradeActor, readyTradeSession, tradeOffer, MemoryTransactionCoordinator } =
  await import("./helpers/trade-item-double.mjs");

const equipmentAuthority = createEquipmentAuthorityHarness();

function swordSource(actorUuid = "Actor.src") {
  return {
    _id: "swordSource00001",
    name: "Espada",
    img: "icons/sword.webp",
    type: "objeto",
    sort: 100,
    folder: null,
    ownership: { default: 0 },
    system: {
      tipoObjeto: "arma", equipable: true, slot: "manoDer", equipado: false, equipadaCombate: true,
      cantidad: 1, peso: 2, valor: 15, danio: 3, material: "acero", defensa: 0, defensaBase: 0,
      descripcion: "<p>Filo</p>"
    },
    _stats: {
      compendiumSource: "Compendium.mtrol.armas.Item.abc",
      duplicateSource: "Item.dup0000000000001",
      createdTime: 1, modifiedTime: 2, lastModifiedBy: "gm", systemId: "mtrol", systemVersion: "1.4.3", coreVersion: "14"
    },
    flags: {
      mtrol: {
        cooldown: { remaining: 2, round: 4 },
        specialAbilityKey: "x",
        specialAbilityHandler: "h",
        tradeTransfer: { executionId: "old-exec", entryKey: "0:participantA:old" },
        consumableDebit: { transactionId: "old-tx", quantityBefore: 2, quantityAfter: 1 },
        groundPickup: { transactionId: "g-old" }
      },
      core: { sourceId: "Compendium.mtrol.armas.abc" },
      "otro-modulo": { k: 1 },
      "item-piles": { item: { hidden: false } }
    },
    effects: [
      { _id: "effectSelf000001", name: "Filo", origin: `${actorUuid}.Item.swordSource00001`, changes: [{ key: "system.danio", value: "1", mode: 2 }],
        disabled: false, duration: { rounds: 2 }, flags: { x: 1 }, _stats: { createdTime: 1 } },
      { _id: "effectOther00001", name: "Bendición", origin: "Actor.otro.Item.ajeno0000000001", changes: [], disabled: true,
        duration: {}, flags: {}, _stats: { createdTime: 1 } }
    ]
  };
}

async function tradeSword({ executionId = "exec-h1" } = {}) {
  const source = makeTradeActor("src", [swordSource()]);
  const target = equipmentAuthority.register(makeTradeActor("dst", [], { ownerIds: ["owner"] }));
  const item = source.items.get("swordSource00001");
  const plan = await prepareTradeTransferPlan({
    session: readyTradeSession(source, target, [tradeOffer(item, 1)]),
    executionId,
    resolveActor: async uuid => [source, target].find(actor => actor.uuid === uuid) ?? null
  });
  const tc = new MemoryTransactionCoordinator();
  const result = await new TradeTransferCoordinator({ coordinator: tc }).executePlan(plan);
  const created = target.items[0];
  return { source, target, plan, result, created, tc };
}

const TRANSIENT = ["tradeTransfer", "groundPickup", "stackCredits", "stackDebits", "stackSplit", "groundDebits", "consumableDebit"];

test("H1-01 flags preservadas verbatim (mtrol no transitorias, core, terceros opacas)", async () => {
  const { created } = await tradeSword();
  const fixture = swordSource();
  assert.deepEqual(created.flags.mtrol.cooldown, fixture.flags.mtrol.cooldown);
  assert.equal(created.flags.mtrol.specialAbilityKey, "x");
  assert.equal(created.flags.mtrol.specialAbilityHandler, "h");
  assert.deepEqual(created.flags.core, fixture.flags.core);
  assert.deepEqual(created.flags["otro-modulo"], fixture.flags["otro-modulo"]);
  assert.deepEqual(created.flags["item-piles"], fixture.flags["item-piles"]);
});

test("H1-02 marcas transitorias omitidas; tradeTransfer es la de esta ejecución", async () => {
  const { created } = await tradeSword({ executionId: "exec-h1-02" });
  assert.deepEqual([...MTROL_TRANSIENT_ITEM_FLAGS].sort(), [...TRANSIENT].sort());
  assert.equal(created.flags.mtrol.consumableDebit, undefined);
  assert.equal(created.flags.mtrol.groundPickup, undefined);
  assert.equal(created.flags.mtrol.tradeTransfer.executionId, "exec-h1-02");
});

test("H1-03 system.slot declarado se conserva", async () => {
  const { created, plan } = await tradeSword();
  assert.equal(created.system.slot, "manoDer");
  assert.equal(plan.entries[0].incomingData.system.slot, "manoDer");
});

test("H1-04 el destinatario OWNER equipa tras Trade sin intervención manual del GM (Primary conectado)", async () => {
  const { target, created } = await tradeSword({ executionId: "exec-h1-04" });
  game.user = { id: "owner", isGM: false };
  try {
    const outcome = await equiparObjeto(target, target.items.get(created.id));
    assert.notEqual(outcome, false);
    assert.equal(target.system.equipamiento.manoDer, created.id);
  } finally {
    game.user = { id: "gm", isGM: true };
  }
});

test("H1-05 effect.origin autorreferente remapeado al Item destino con id determinista", async () => {
  const { created, plan, target } = await tradeSword();
  const entry = plan.entries[0];
  assert.match(entry.targetItemId, /^[A-Za-z0-9]{16}$/);
  assert.equal(entry.targetItemUuid, `${target.uuid}.Item.${entry.targetItemId}`);
  assert.equal(created.id, entry.targetItemId);
  assert.equal(created.effects[0].origin, entry.targetItemUuid);
});

test("H1-06 effect.origin ajeno verbatim", async () => {
  const { created } = await tradeSword();
  assert.equal(created.effects[1].origin, "Actor.otro.Item.ajeno0000000001");
});

test("H1-07 _stats: procedencia verbatim, resto omitido; effects[]._stats ausente", async () => {
  const { created } = await tradeSword();
  assert.equal(created._stats?.compendiumSource, "Compendium.mtrol.armas.Item.abc");
  assert.equal(created._stats?.duplicateSource, "Item.dup0000000000001");
  assert.equal(created._stats?.createdTime, undefined);
  assert.equal(created._stats?.systemVersion, undefined);
  for (const effect of created.effects) assert.equal(Object.hasOwn(effect, "_stats"), false);
});

test("H1-08 estado de uso reiniciado; equipamiento del destino sin escrituras", async () => {
  const { created, target } = await tradeSword();
  assert.equal(created.system.equipado, false);
  assert.equal(created.system.equipadaCombate, false);
  assert.equal(Object.values(target.system.equipamiento).every(value => value === ""), true);
  assert.equal(target.writes.some(([kind]) => kind === "actor.update"), false);
});

function leaves(value, prefix = "", out = new Map()) {
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) leaves(child, prefix ? `${prefix}.${key}` : key, out);
    if (!Object.keys(value).length) out.set(prefix, Array.isArray(value) ? "[]" : "{}");
  } else out.set(prefix, value);
  return out;
}

function allowedDiff(path) {
  return path === "_id" || path.startsWith("sort") || path.startsWith("folder") || path.startsWith("ownership") ||
    path === "system.equipadaCombate" || path === "effects.0.origin" || /^effects\.\d+\._stats/.test(path) ||
    (path.startsWith("_stats.") && !/^_stats\.(compendiumSource|duplicateSource)$/.test(path)) ||
    TRANSIENT.some(flag => path.startsWith(`flags.mtrol.${flag}`));
}

test("H1-09 oráculo de diff: sólo cambian rutas de la lista cerrada; mutación de cada hoja se refleja", async () => {
  const { created } = await tradeSword();
  const before = leaves(swordSource());
  const after = leaves(created.toObject());
  for (const [path, value] of before) {
    if (allowedDiff(path)) continue;
    assert.deepEqual(after.get(path), value, `ruta alterada: ${path}`);
  }
  for (const path of after.keys()) {
    if (allowedDiff(path)) continue;
    assert.ok(before.has(path), `ruta agregada: ${path}`);
  }
  // Mutación: cada hoja conservada del fixture viaja idéntica a la reconstrucción.
  const conserved = [...before.keys()].filter(path => !allowedDiff(path) && !["type", "system.cantidad", "system.equipado"].includes(path));
  assert.ok(conserved.length > 30, "la mutación cubre las hojas conservadas del fixture");
  for (const path of conserved) {
    const mutated = swordSource();
    const keys = path.split(".");
    let cursor = mutated;
    for (const key of keys.slice(0, -1)) cursor = cursor[key];
    const last = keys.at(-1);
    cursor[last] = typeof cursor[last] === "number" ? cursor[last] + 7 : `${cursor[last]}-mut`;
    const snapshot = createItemTransferSnapshot({ ...mutated, uuid: "Actor.src.Item.swordSource00001" });
    const { data } = reconstructItemTransferData(snapshot, {
      quantity: 1, destinationItemUuid: "Actor.dst.Item.destination00001",
      preserveProvenanceStats: true, stripTransientFlags: true
    });
    assert.deepEqual(leaves(data).get(path), cursor[last], `mutación no reflejada: ${path}`);
  }
});

test("H1-10 verificación: acepta slot declarado y rechaza si equipamiento del destino referencia el Item", async () => {
  await assert.doesNotReject(tradeSword({ executionId: "exec-h1-10a" }));
  const source = makeTradeActor("src10", [swordSource("Actor.src10")]);
  const target = makeTradeActor("dst10");
  const item = source.items.get("swordSource00001");
  const plan = await prepareTradeTransferPlan({
    session: readyTradeSession(source, target, [tradeOffer(item, 1)]),
    executionId: "exec-h1-10b",
    resolveActor: async uuid => [source, target].find(actor => actor.uuid === uuid) ?? null
  });
  // Un tercero referencia el id determinista en el equipamiento del destino.
  const originalCreate = target.createEmbeddedDocuments.bind(target);
  target.createEmbeddedDocuments = async (...args) => {
    const created = await originalCreate(...args);
    target.system.equipamiento.manoDer = created[0].id;
    return created;
  };
  const error = await new TradeTransferCoordinator({ coordinator: new MemoryTransactionCoordinator() })
    .executePlan(plan).catch(value => value);
  assert.ok(error instanceof Error);
  assert.equal(error.transactionRolledBack, true);
  assert.equal(source.items.get("swordSource00001")?.system.cantidad, 1);
});

test("H1-11 sin opciones nuevas, reconstructItemTransferData conserva el resultado previo (Ground drop)", () => {
  const snapshot = createItemTransferSnapshot({ ...swordSource(), uuid: "Actor.src.Item.swordSource00001" });
  const { data, changes } = reconstructItemTransferData(snapshot, { destinationItemUuid: "Actor.dst.Item.destination00001" });
  assert.equal(Object.hasOwn(data, "_stats"), false);
  assert.deepEqual(data.flags, swordSource().flags);
  assert.equal(changes.some(change => change.reason === "provenance-preserved"), false);
});
