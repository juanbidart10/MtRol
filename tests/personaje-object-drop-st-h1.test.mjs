// ST-H1 · H1-B: el objeto que un GM arrastra a la ficha llega completo.
import assert from "node:assert/strict";
import test from "node:test";

const clone = value => structuredClone(value);
let ids = 0;
let dropped = null;
globalThis.foundry = { utils: { deepClone: clone, randomID: () => `copy${String(++ids).padStart(12, "0")}` } };
const gm = { id: "gm-a", isGM: true, active: true };
globalThis.game = { user: gm, users: [gm], socket: { emit() {} } };
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.Item = { implementation: { async fromDropData() { return dropped; } } };

const { importDroppedItem } = await import("../scripts/sheets/actors/personaje-inventory-controller.js");

// Todos los campos de models/objeto-model.js, con valores distintos del inicial.
const POTION = {
  tipoObjeto: "consumible", cantidad: 4, consumible: { operacion: "restore", recurso: "hp", valor: 10 },
  material: "vidrio", slots: 2, peso: 3, equipable: true, equipado: false, slot: "manoDer", defensa: 5, defensaBase: 8,
  danio: 6, valor: 25, descripcion: "<p>Cura</p>", roto: false
};

function makeItem({ uuid = "Item.source", type = "objeto", system = POTION, ...rest } = {}) {
  const source = { _id: "source", name: "Poción", type, img: "pocion.webp", folder: "carpeta", sort: 9,
    ownership: { default: 3 }, _stats: { systemVersion: "1.4.11", compendiumSource: "Compendium.mtrol.objetos.Item.p1" },
    effects: [], flags: {}, system: clone(system), ...rest };
  return { id: source._id, uuid, name: source.name, type, system: source.system, flags: source.flags,
    toObject: () => clone(source), source };
}

async function drop(item) {
  dropped = item;
  const writes = [];
  const actor = { id: "pj", uuid: "Actor.pj", items: [], system: { equipamiento: {} },
    async createEmbeddedDocuments(kind, data, options = {}) { writes.push({ kind, data: clone(data), options }); return data; } };
  const result = await importDroppedItem(actor, { type: "Item", uuid: item.uuid });
  assert.equal(writes.length, 1);
  return { data: writes[0].data[0], options: writes[0].options, result };
}

for (const [origin, uuid] of [["barra lateral", "Item.source"], ["compendio", "Compendium.mtrol.objetos.Item.source"],
  ["ficha de otro personaje", "Actor.otro.Item.source"]]) {
  test(`${origin}: la copia conserva todos los campos del objeto, incluidos consumible y slots`, async () => {
    const { data, result } = await drop(makeItem({ uuid }));
    assert.deepEqual(data.system, POTION);
    assert.deepEqual([data.name, data.type, data.img], ["Poción", "objeto", "pocion.webp"]);
    assert.equal(result.sourceName, "Poción");
  });
}

test("copia sin equipar, con identidad propia y sin modificar el origen", async () => {
  const item = makeItem({ system: { ...POTION, equipado: true } });
  const before = clone(item.source);
  const { data, options } = await drop(item);
  assert.equal(data.system.equipado, false);
  assert.equal(data.system.slot, "manoDer", "el lugar donde se equipa es un dato del objeto");
  assert.notEqual(data._id, "source");
  assert.equal(options.keepId, true);
  for (const field of ["folder", "ownership", "sort"]) assert.equal(Object.hasOwn(data, field), false, field);
  assert.deepEqual(item.source, before);
  assert.notEqual((await drop(item)).data._id, data._id);
});

test("conserva flags y procedencia; omite las marcas de otras operaciones", async () => {
  const { data } = await drop(makeItem({ flags: {
    mtrol: { mejora: 2, tradeTransfer: { executionId: "viejo" }, consumableDebit: { transactionId: "t" } }, otro: { k: 1 }
  } }));
  assert.deepEqual(data.flags, { mtrol: { mejora: 2 }, otro: { k: 1 } });
  assert.deepEqual(data._stats, { compendiumSource: "Compendium.mtrol.objetos.Item.p1" });
});

test("el efecto propio apunta a la copia; uno ajeno queda igual", async () => {
  const uuid = "Actor.otro.Item.source";
  const { data } = await drop(makeItem({ uuid, effects: [
    { _id: "e1", name: "Filo", origin: uuid, _stats: { modifiedTime: 1 } }, { _id: "e2", name: "Aura", origin: "Actor.otro" }
  ] }));
  assert.deepEqual(data.effects, [
    { _id: "e1", name: "Filo", origin: `Actor.pj.Item.${data._id}` }, { _id: "e2", name: "Aura", origin: "Actor.otro" }
  ]);
});

test("un objeto heredado de tipo «item» se convierte y completa los campos que faltan, como hasta ahora", async () => {
  const { data } = await drop(makeItem({ type: "item", system: { description: "Vieja", peso: "2", defensa: 3 } }));
  assert.equal(data.type, "objeto");
  const { tipoObjeto, cantidad, material, peso, equipable, equipado, slot, defensa, defensaBase, danio, valor, descripcion } = data.system;
  assert.deepEqual({ tipoObjeto, cantidad, material, peso, equipable, equipado, slot, defensa, defensaBase, danio, valor, descripcion }, {
    tipoObjeto: "general", cantidad: 1, material: "", peso: 2, equipable: false, equipado: false, slot: "", defensa: 3,
    defensaBase: 3, danio: "", valor: 0, descripcion: "Vieja"
  });
});

test("un permiso perdido mientras se lee el origen no crea nada", async () => {
  const item = makeItem();
  globalThis.Item.implementation.fromDropData = async () => { gm.isGM = false; return item; };
  let writes = 0;
  try {
    await assert.rejects(importDroppedItem({ uuid: "Actor.pj", items: [], async createEmbeddedDocuments() { writes += 1; } }, {}, { user: { id: gm.id, isGM: true } }),
      error => error.reasonCode === "COMPETENCE_IMPORT_FORBIDDEN");
  } finally {
    gm.isGM = true;
    globalThis.Item.implementation.fromDropData = async () => dropped;
  }
  assert.equal(writes, 0);
});
