import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hojaRule, readHojaCss } from "./helpers/hoja-css.mjs";

class MockActorSheet {
  constructor(actor) {
    this.actor = actor;
    this.options = {};
    this.position = {};
  }

  static get defaultOptions() { return {}; }
  getData() { return {}; }
  activateListeners() {}
  render() {}
}

globalThis.foundry = {
  appv1: { sheets: { ActorSheet: MockActorSheet } },
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source),
    randomID: () => "phase5b"
  }
};

globalThis.game = {
  user: { id: "gm", isGM: true, targets: new Set() },
  users: [],
  system: { id: "mtrol", version: "1.2.5" },
  socket: { emit() {}, on() {} }
};

globalThis.ui = {
  notifications: { warn() {}, info() {}, error() {} }
};

globalThis.Math.clamp ??= (value, min, max) =>
  Math.min(max, Math.max(min, value));

const { PersonajeSheet } = await import("../scripts/sheets/actors/personaje-sheet.js");
const { buildInventoryViewModel } = await import("../scripts/items/inventory-view-model.js");

const templatePath = new URL("../templates/actors/personaje-sheet.html", import.meta.url);
const sheetPath = new URL("../scripts/sheets/actors/personaje-sheet.js", import.meta.url);

function createCollection(items = []) {
  const collection = [...items];
  collection.get = id => collection.find(item => item.id === id) ?? null;
  return collection;
}

function createViewActor() {
  return {
    id: "geometry",
    uuid: "Actor.geometry",
    type: "personaje",
    items: createCollection(),
    system: {
      atributos: { fuerza: 3 },
      equipamiento: {}
    }
  };
}

function createSelectable(itemId) {
  const classes = new Set();
  return {
    dataset: itemId ? { itemId } : {},
    classList: {
      toggle(name, active) {
        if (active) classes.add(name);
        else classes.delete(name);
      },
      contains(name) { return classes.has(name); }
    }
  };
}

test("grid declara laterales fijos y personaje central flexible", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-equipo"), /display:grid;grid-template-columns:90px minmax\(0,1fr\) 90px/);
  assert.match(hojaRule(css, ".mt-equipo .mt-lado"), /display:grid;grid-auto-rows:117px;row-gap:25px/);
});

test("ViewModel conserva diez IDs y perspectiva visual de ambas manos", () => {
  const slots = buildInventoryViewModel(createViewActor()).slots;
  const labels = Object.fromEntries(slots.map(slot => [slot.id, slot.label]));

  assert.equal(slots.length, 10);
  assert.deepEqual(slots.map(slot => slot.id), [
    "cabeza", "cuello", "hombros", "brazos", "pecho",
    "piernas", "pies", "manoIzq", "manoDer", "extra"
  ]);
  assert.equal(labels.manoDer, "Arma I");
  assert.equal(labels.manoIzq, "Arma II");
  assert.equal(labels.pies, "Botas");
  assert.equal(labels.extra, "Capa");
  assert.equal(labels.brazos, "Guantes");
  assert.equal(labels.piernas, "Pantalón");
});

test("template itera slots y conserva vacio, ocupado, broken y fallback de imagen", async () => {
  const template = await readFile(templatePath, "utf8");

  assert.match(template, /#each inventoryView\.slotsLeft as \|slot\|/);
  assert.match(template, /#each inventoryView\.slotsRight as \|slot\|/);
  assert.match(template, /data-slot="{{slot\.id}}"/);
  assert.match(template, /is-equipped[\s\S]*?is-empty[\s\S]*?is-broken/);
  assert.match(template, /src="{{slot\.item\.img}}"[\s\S]*?data-fallback="icons\/svg\/item-bag\.svg"/);
  assert.equal((template.match(/title="{{slot\.tooltip}}/g) ?? []).length, 2);
  assert.equal((template.match(/alt="{{slot\.item\.name}}"/g) ?? []).length, 2);
  assert.equal((template.match(/inventario\/mt-inv-{{slot\.drawing}}\.webp/g) ?? []).length, 2);
  assert.equal((template.match(/{{#if slot\.broken}}: referencia rota/g) ?? []).length, 2);
});

test("personaje central usa exclusivamente el contexto resuelto y no contiene controles", async () => {
  const template = await readFile(templatePath, "utf8");
  const characterBlock = template.match(/<figure title="Imagen recomendada[\s\S]*?<\/figure>/)?.[0] ?? "";

  assert.match(characterBlock, /equipmentCharacterImage\.src/);
  assert.doesNotMatch(characterBlock, /actor\.img|actorImg/);
  assert.doesNotMatch(characterBlock, /button|mtrol-equipment-character-controls/);
  assert.match(template, /class="mt-admin"[\s\S]*?mtrol-equipment-character-change[\s\S]*?mtrol-equipment-character-remove[\s\S]*?<figure/);
});

test("seleccion UI es unica, efimera y un slot vacio la limpia", () => {
  const sheet = new PersonajeSheet({});
  const occupiedSlot = createSelectable("sword");
  const inventoryRow = createSelectable("potion");
  const emptySlot = createSelectable(null);
  const controls = [occupiedSlot, inventoryRow, emptySlot];
  const workspace = {
    querySelectorAll(selector) {
      assert.equal(selector, ".mtrol-inventory-selectable");
      return controls;
    }
  };
  for (const control of controls) control.closest = () => workspace;

  const eventFor = control => ({
    preventDefault() {},
    target: { closest() { return null; } },
    currentTarget: control
  });

  sheet._onInventoryItemSelect(eventFor(occupiedSlot));
  assert.equal(sheet._mtrolSelectedItemId, "sword");
  assert.equal(occupiedSlot.classList.contains("is-selected"), true);
  assert.equal(inventoryRow.classList.contains("is-selected"), false);

  sheet._onInventoryItemSelect(eventFor(inventoryRow));
  assert.equal(sheet._mtrolSelectedItemId, "potion");
  assert.equal(occupiedSlot.classList.contains("is-selected"), false);
  assert.equal(inventoryRow.classList.contains("is-selected"), true);

  sheet._onInventoryItemSelect(eventFor(emptySlot));
  assert.equal(sheet._mtrolSelectedItemId, null);
  assert.equal(controls.some(control => control.classList.contains("is-selected")), false);
});

test("seleccion ignora botones y no registra doble click ni abre ItemSheet", async () => {
  const sheetSource = await readFile(sheetPath, "utf8");
  const sheet = new PersonajeSheet({});
  sheet._mtrolSelectedItemId = "existing";

  sheet._onInventoryItemSelect({
    target: { closest(selector) { return selector === "button, a" ? {} : null; } },
    currentTarget: createSelectable("other"),
    preventDefault() { throw new Error("no debe seleccionar desde una accion"); }
  });

  assert.equal(sheet._mtrolSelectedItemId, "existing");
  assert.match(sheetSource, /html\.find\("\.mtrol-inventory-selectable"\)[\s\S]*?\.on\("click", this\._onInventoryItemSelect/);
  assert.doesNotMatch(sheetSource, /\.mtrol-inventory-selectable[\s\S]{0,160}dblclick/);
  assert.doesNotMatch(sheetSource, /\.mtrol-inventory-selectable[\s\S]{0,240}_onEquipmentSlotOpen/);
});

test("responsive apila antes del colapso y evita desbordes por transformación", async () => {
  const css = await readHojaCss();
  const stage = hojaRule(css, ".mt-equipo");

  assert.match(hojaRule(css, ".mt-inventario .mt-dos", "max-width:940px"), /minmax\(0,1fr\)/);
  assert.match(hojaRule(css, ".mt-equipo figure"), /z-index:-1/);
  assert.doesNotMatch(stage, /overflow/);
  assert.doesNotMatch(css, /\b\d+(?:\.\d+)?vh\b/);
  assert.doesNotMatch(css, /transform:\s*scale/);
});
