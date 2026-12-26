// DND-01 (Ola 1): auditoría y cierre del Drag & Drop interno de la hoja de personaje.
import test from "node:test";
import assert from "node:assert/strict";

class MockActorSheet {
  constructor(actor) {
    this.actor = actor;
    this.options = {};
    this.position = {};
    this.renderCount = 0;
  }

  static get defaultOptions() { return {}; }
  render() { this.renderCount += 1; }
}

globalThis.foundry = {
  appv1: { sheets: { ActorSheet: MockActorSheet } },
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source),
    randomID: () => "dnd-internal"
  }
};

const warnings = [];
const infos = [];

globalThis.game = {
  user: { id: "gm", isGM: true, targets: new Set() },
  users: [],
  system: { id: "mtrol", version: "1.2.5" },
  socket: { emit() {}, on() {} }
};

globalThis.ui = {
  notifications: {
    warn(message) { warnings.push(message); },
    info(message) { infos.push(message); },
    error(message) { warnings.push(message); }
  }
};

globalThis.Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));

let fromDropDataImpl = async () => null;
globalThis.Item = {
  implementation: {
    fromDropData(data) { return fromDropDataImpl(data); }
  }
};

const {
  PersonajeSheet,
  buildInternalItemDragData
} = await import("../scripts/sheets/actors/personaje-sheet.js");

const { configureTradeReservationBoundary } =
  await import("../scripts/trade/trade-reservation-boundary.js");

// DND-01 R2: las mutaciones de equipamiento pasan por el Primary GM.
const { createEquipmentAuthorityHarness } =
  await import("./equipment-authority-fixture.mjs");
const equipmentAuthority = createEquipmentAuthorityHarness();

const SLOT_IDS = [
  "cabeza", "cuello", "hombros", "brazos", "pecho",
  "piernas", "pies", "manoIzq", "manoDer", "extra"
];

function setUser(id, isGM = false) {
  game.user = { id, isGM, targets: new Set() };
  warnings.length = 0;
  infos.length = 0;
}

function createItem(id, {
  name = id,
  type = "objeto",
  slot = "cabeza",
  equipable = true,
  equipado = false,
  cantidad = 1,
  peso = 2,
  tipoObjeto = "armadura",
  actorUuid = "Actor.dnd"
} = {}) {
  return {
    id,
    uuid: `${actorUuid}.Item.${id}`,
    name,
    img: "icons/svg/item-bag.svg",
    type,
    system: { slot, equipable, equipado, cantidad, peso, tipoObjeto },
    toObject() { return structuredClone(this); }
  };
}

function createActor(items, equipped = {}, { id = "dnd", uuid = "Actor.dnd", delayMs = 0 } = {}) {
  const collection = [...items];
  collection.get = itemId => collection.find(item => item.id === itemId) ?? null;
  const wait = () => delayMs ? new Promise(resolve => setTimeout(resolve, delayMs)) : null;

  const actor = {
    id,
    uuid,
    name: "DnD",
    type: "personaje",
    items: collection,
    creates: 0,
    writes: 0,
    system: {
      atributos: { fuerza: 3 },
      equipamiento: Object.fromEntries(SLOT_IDS.map(slot => [slot, equipped[slot] ?? ""]))
    },
    testUserPermission(user, permission) {
      return permission === "OWNER" && user?.id === "owner";
    },
    async update(changes) {
      this.writes += 1;
      await wait();
      for (const [path, value] of Object.entries(changes)) {
        if (!path.startsWith("system.equipamiento.")) continue;
        this.system.equipamiento[path.slice("system.equipamiento.".length)] = value;
      }
    },
    async updateEmbeddedDocuments(_type, updates) {
      this.writes += 1;
      await wait();
      for (const update of updates) {
        const item = collection.get(update._id);
        if (item && Object.hasOwn(update, "system.equipado")) {
          item.system.equipado = update["system.equipado"];
        }
      }
    },
    async createEmbeddedDocuments(_type, documents) {
      this.creates += documents.length;
      return documents;
    }
  };

  for (const item of items) item.parent = actor;
  return equipmentAuthority.register(actor);
}

function rawDropEvent(raw, { slot = "", inventory = false } = {}) {
  const slotElement = slot ? { dataset: { slot } } : null;
  const inventoryElement = inventory ? { className: "mtrol-inventory-list-region" } : null;

  return {
    preventDefault() {},
    dataTransfer: { getData() { return raw; } },
    target: {
      closest(selector) {
        if (selector.includes("equipment-slot")) return slotElement;
        if (selector.includes("inventory-list-region")) return inventoryElement;
        return null;
      }
    }
  };
}

function dropEvent(data, options) {
  return rawDropEvent(JSON.stringify(data), options);
}

function snapshot(actor) {
  return JSON.stringify({
    equipamiento: actor.system.equipamiento,
    items: Array.from(actor.items).map(item => ({
      id: item.id, uuid: item.uuid, system: item.system
    }))
  });
}

function createClassList() {
  const classes = new Set();
  return {
    classes,
    add: (...names) => names.forEach(name => classes.add(name)),
    remove: (...names) => names.forEach(name => classes.delete(name)),
    toggle(name, force) {
      if (force) classes.add(name);
      else classes.delete(name);
    },
    contains: name => classes.has(name)
  };
}

function createSheetRoot() {
  const slots = SLOT_IDS.map(slot => ({ dataset: { slot }, classList: createClassList() }));
  const inventoryRegion = { classList: createClassList() };
  const root = {
    classList: createClassList(),
    slots,
    inventoryRegion,
    querySelectorAll(selector) {
      if (selector.includes("equipment-slot")) return slots;
      return [...slots, inventoryRegion].filter(element =>
        ["is-drop-compatible", "is-drop-incompatible", "is-drop-unequip"]
          .some(name => element.classList.contains(name))
      );
    },
    querySelector(selector) {
      return selector.includes("inventory-list-region") ? inventoryRegion : null;
    }
  };
  return root;
}

function dragStartEvent(itemId, { slot = "", fromButton = false } = {}) {
  const slotElement = slot ? { dataset: { slot } } : null;
  const source = {
    dataset: { itemId },
    closest(selector) { return selector === "[data-slot]" ? slotElement : null; }
  };
  const transfer = { data: null, effectAllowed: "", setData(_type, value) { this.data = value; } };
  return {
    transfer,
    dataTransfer: transfer,
    currentTarget: { closest: selector => selector === "[data-item-id]" ? source : null },
    target: {
      closest(selector) {
        if (selector.startsWith("button")) return fromButton ? {} : null;
        return selector === "[data-item-id]" ? source : null;
      }
    }
  };
}

test.beforeEach(() => {
  setUser("gm", true);
  fromDropDataImpl = async () => null;
  configureTradeReservationBoundary({});
});

test("DND-01 dragstart: Owner arma payload interno con slotOrigin; observador y botones no inician drag", () => {
  const helmet = createItem("helmet", { equipado: true });
  const actor = createActor([helmet], { cabeza: helmet.id });
  const sheet = new PersonajeSheet(actor);

  setUser("owner");
  const event = dragStartEvent(helmet.id, { slot: "cabeza" });
  assert.equal(sheet._onDragStart(event), true);
  assert.equal(event.transfer.effectAllowed, "move");
  const payload = JSON.parse(event.transfer.data);
  assert.deepEqual(payload.mtrolInternal, {
    source: "mtrol-personaje-sheet",
    actorId: actor.id,
    itemId: helmet.id,
    slotOrigin: "cabeza"
  });
  assert.equal(payload.uuid, helmet.uuid);

  const fromButton = dragStartEvent(helmet.id, { fromButton: true });
  assert.equal(sheet._onDragStart(fromButton), false);
  assert.equal(fromButton.transfer.data, null);

  setUser("observer");
  const denied = dragStartEvent(helmet.id);
  assert.equal(sheet._onDragStart(denied), false);
  assert.equal(denied.transfer.data, null);
  assert.equal(sheet._canDragStart(), false);
  assert.equal(sheet._canDragDrop(), false);

  setUser("owner");
  assert.equal(sheet._onDragStart(dragStartEvent("missing")), false);
});

test("DND-01 realce: solo el slot declarado es compatible y el realce coincide con la validación del drop", async () => {
  const boots = createItem("boots", { slot: "pies" });
  const ring = createItem("ring", { slot: "extra", equipable: false });
  const actor = createActor([boots, ring]);
  const sheet = new PersonajeSheet(actor);
  const root = createSheetRoot();
  sheet.element = [root];

  sheet._applyInternalDragFeedback(boots);
  const compatible = root.slots.filter(slot => slot.classList.contains("is-drop-compatible"))
    .map(slot => slot.dataset.slot);
  assert.deepEqual(compatible, ["pies"]);
  assert.equal(root.inventoryRegion.classList.contains("is-drop-unequip"), false);

  for (const slot of SLOT_IDS) {
    const expected = slot === "pies";
    const result = await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, boots), { slot }));
    assert.equal(result, expected, `slot ${slot}`);
    if (expected) await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, boots), { inventory: true }));
  }
  assert.equal(root.classList.contains("is-dragging-internal-item"), false);
  assert.equal(root.slots.some(slot => slot.classList.contains("is-drop-compatible")), false);

  sheet._applyInternalDragFeedback(ring);
  assert.equal(root.slots.some(slot => slot.classList.contains("is-drop-compatible")), false);
});

test("DND-01 slot→slot: referencia legacy en slot ajeno se mueve al slot declarado sin duplicar", async () => {
  const helmet = createItem("helmet", { slot: "cabeza", equipado: true, cantidad: 2 });
  const actor = createActor([helmet], { extra: helmet.id });
  const sheet = new PersonajeSheet(actor);

  const payload = buildInternalItemDragData(actor, helmet, "extra");
  assert.equal(await sheet._onDrop(dropEvent(payload, { slot: "cabeza" })), true);
  assert.equal(actor.system.equipamiento.cabeza, helmet.id);
  assert.equal(actor.system.equipamiento.extra, "");
  assert.equal(helmet.system.equipado, true);
  assert.equal(helmet.system.cantidad, 2);
  assert.equal(actor.items.length, 1);
  assert.equal(actor.creates, 0);
});

test("DND-01 slot→slot incompatible: equipado arrastrado a otro slot es rechazado sin mutar", async () => {
  const helmet = createItem("helmet", { equipado: true });
  const actor = createActor([helmet], { cabeza: helmet.id });
  const sheet = new PersonajeSheet(actor);
  const before = snapshot(actor);

  const payload = buildInternalItemDragData(actor, helmet, "cabeza");
  assert.equal(await sheet._onDrop(dropEvent(payload, { slot: "pies" })), false);
  assert.equal(snapshot(actor), before);
  assert.equal(actor.writes, 0);
  assert.match(warnings.join("|"), /no es compatible/);
});

test("DND-01 datos malformados se rechazan sin excepción ni escrituras", async () => {
  const helmet = createItem("helmet");
  const actor = createActor([helmet]);
  const sheet = new PersonajeSheet(actor);
  const before = snapshot(actor);

  for (const raw of ["", "{no-json", "null", "42", "\"Item\"", JSON.stringify({ type: "Actor", uuid: "Actor.x" })]) {
    assert.equal(await sheet._onDrop(rawDropEvent(raw, { slot: "cabeza" })), false, raw);
  }
  assert.equal(snapshot(actor), before);
  assert.equal(actor.writes + actor.creates, 0);
});

test("DND-01 drop externo ilegible (GM) se rechaza con aviso y sin rechazo no controlado", async () => {
  const actor = createActor([]);
  const sheet = new PersonajeSheet(actor);

  fromDropDataImpl = async () => null;
  assert.equal(await sheet._onDrop(dropEvent({ type: "Item" })), false);

  fromDropDataImpl = async () => { throw new Error("uuid inexistente"); };
  assert.equal(await sheet._onDrop(dropEvent({ type: "Item", uuid: "Compendium.x.Item.gone" })), false);

  assert.equal(actor.creates, 0);
  assert.equal(warnings.length, 2);
  assert.equal(infos.length, 0);
});

test("DND-01 Item de otro Actor con id coincidente nunca se trata como interno", async () => {
  const mine = createItem("shared-id", { equipado: false });
  const actor = createActor([mine]);
  const otherItem = createItem("shared-id", { actorUuid: "Actor.other" });
  const otherActor = createActor([otherItem], {}, { id: "other", uuid: "Actor.other" });
  const sheet = new PersonajeSheet(actor);
  const before = snapshot(actor);

  // Payload construido por la hoja del otro Actor.
  assert.equal(await sheet._onDrop(dropEvent(buildInternalItemDragData(otherActor, otherItem), { slot: "cabeza" })), false);
  // Token sintético: mismo actorId e itemId pero uuid de otro documento.
  const synthetic = buildInternalItemDragData(actor, mine);
  synthetic.uuid = "Scene.s.Token.t.Actor.dnd.Item.shared-id";
  assert.equal(await sheet._onDrop(dropEvent(synthetic, { slot: "cabeza" })), false);

  assert.equal(snapshot(actor), before);
  assert.equal(actor.writes + actor.creates, 0);
});

test("DND-01 doble drop concurrente no deja flags de equipado inconsistentes", async () => {
  const helmetA = createItem("helmet-a");
  const helmetB = createItem("helmet-b");
  const actor = createActor([helmetA, helmetB], {}, { delayMs: 5 });
  const sheet = new PersonajeSheet(actor);

  const results = await Promise.all([
    sheet._onDrop(dropEvent(buildInternalItemDragData(actor, helmetA), { slot: "cabeza" })),
    sheet._onDrop(dropEvent(buildInternalItemDragData(actor, helmetB), { slot: "cabeza" }))
  ]);

  assert.deepEqual(results, [true, false]);
  const referenced = actor.system.equipamiento.cabeza;
  assert.equal(referenced, helmetA.id);
  for (const item of actor.items) {
    assert.equal(item.system.equipado, item.id === referenced, item.id);
  }

  // Tras terminar, el siguiente drop se procesa normalmente.
  assert.equal(await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, helmetB), { slot: "cabeza" })), true);
  assert.equal(actor.system.equipamiento.cabeza, helmetB.id);
  assert.equal(helmetA.system.equipado, false);
  assert.equal(helmetB.system.equipado, true);
  assert.equal(actor.items.length, 2);
});

test("DND-01 Item reservado (comercio o Ground pendiente) no puede equiparse por drop", async () => {
  const helmetA = createItem("helmet-a", { equipado: true });
  const helmetB = createItem("helmet-b");
  const actor = createActor([helmetA, helmetB], { cabeza: helmetA.id });
  const sheet = new PersonajeSheet(actor);
  configureTradeReservationBoundary({
    getReservedQuantity: (actorUuid, reference) =>
      actorUuid === actor.uuid && reference?.itemId === helmetB.id ? 1 : 0
  });
  const before = snapshot(actor);

  assert.equal(await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, helmetB), { slot: "cabeza" })), false);
  assert.equal(snapshot(actor), before);
  assert.equal(actor.writes, 0);
  assert.match(warnings.join("|"), /reservado/);

  // Desequipar un Item no reservado sigue permitido.
  assert.equal(await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, helmetA), { inventory: true })), true);
  assert.equal(actor.system.equipamiento.cabeza, "");
});

test("DND-01 Item no objeto (competencia) se rechaza en slot y es no-op en inventario", async () => {
  const skill = createItem("skill", { type: "competencia", equipable: true, slot: "cabeza" });
  skill.system = { nivel: 1 };
  const actor = createActor([skill]);
  const sheet = new PersonajeSheet(actor);
  const before = snapshot(actor);

  assert.equal(await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, skill), { slot: "cabeza" })), false);
  assert.equal(await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, skill), { inventory: true })), true);
  assert.equal(snapshot(actor), before);
  assert.equal(actor.writes, 0);
});

test("DND-01 inventario→inventario (sin reordenamiento) es no-op sin escrituras", async () => {
  const potion = createItem("potion", { equipable: false, slot: "", cantidad: 5, tipoObjeto: "consumible" });
  const actor = createActor([potion]);
  const sheet = new PersonajeSheet(actor);
  const before = snapshot(actor);

  assert.equal(await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, potion), { inventory: true })), true);
  assert.equal(snapshot(actor), before);
  assert.equal(actor.writes + actor.creates, 0);
});

test("DND-01 jugador sin permiso no puede desequipar ni equipar por drop directo", async () => {
  const helmet = createItem("helmet", { equipado: true });
  const boots = createItem("boots", { slot: "pies" });
  const actor = createActor([helmet, boots], { cabeza: helmet.id });
  const sheet = new PersonajeSheet(actor);
  const before = snapshot(actor);

  setUser("observer");
  assert.equal(await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, helmet, "cabeza"), { inventory: true })), false);
  assert.equal(await sheet._onDrop(dropEvent(buildInternalItemDragData(actor, boots), { slot: "pies" })), false);
  assert.equal(snapshot(actor), before);
  assert.equal(actor.writes + actor.creates, 0);
});
