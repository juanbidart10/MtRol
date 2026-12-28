// MTROL-UI-UNIFICATION-01: biblioteca visual, tooltip, configurador del Astrolabio, editor de objetos y Comercio.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
globalThis.foundry ??= { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: Base => Base } } };
globalThis.ui ??= { notifications: { warn() {}, info() {}, error() {} } };

const { computeTooltipPlacement, createMtTooltipPresenter } = await import("../scripts/ui/library/mt-tooltip.js");
const { describeObject, describeObjectItem, renderObjectTooltip } = await import("../scripts/ui/library/mt-object-tooltip.js");
const { MT_ICONS, MT_ACTION_CATEGORY_ICONS } = await import("../scripts/ui/library/mt-icons.js");
const { chooseTargetSlot, matchesLibraryFilter, normalizeSearchText } = await import("../scripts/ui/hud/action-hud-library-filter.js");
const { renderActionHudTooltip } = await import("../scripts/ui/hud/action-hud-tooltip.js");
const { createActionHudController } = await import("../scripts/ui/hud/action-hud-controller.js");
const { createActionHudService } = await import("../scripts/ui/hud/action-hud-actions.js");
const { describeConsumableEffect, isSectionOpen, withCurrentOption } = await import("../scripts/sheets/items/objeto-presentation.js");
const { applyPendingQuantities, buildTradeAppRenderContext } = await import("../scripts/trade/trade-app-view-model.js");

// ---------- Biblioteca ----------
test("LIB-01 los íconos de la biblioteca existen en el repositorio", () => {
  for (const path of [...Object.values(MT_ICONS), ...Object.values(MT_ACTION_CATEGORY_ICONS)]) {
    const file = path.replace(/^\/?systems\/mtrol\//, "");
    assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), path);
  }
});

test("LIB-02 las imágenes citadas por los estilos nuevos existen", () => {
  for (const file of ["styles/ui/biblioteca.css", "styles/ui/action-hud-config.css", "styles/sheets/objeto.css", "styles/ui/trade-dialog.css"]) {
    for (const [, path] of source(file).matchAll(/url\("(\.[^"]+)"\)/g)) {
      assert.ok(existsSync(new URL(path, new URL(`../${file}`, import.meta.url))), `${file}: ${path}`);
    }
  }
});

test("LIB-03 las reglas generales del tema no entran en la biblioteca y ninguna regla nueva queda sin raíz", () => {
  for (const file of ["styles/ui/base.css", "styles/ui/buttons.css", "styles/themes/mtrol-dark.css", "styles/themes/mtrol-premium.css"]) {
    assert.doesNotMatch(source(file), /^\.mtrol (?:h[1-4]|p|span|label|div|a|input|select|textarea|button|img)(?=[:, ])(?!:where\(:not\(\.mt-ui \*\)\))/m, file);
  }
  const roots = source("styles/ui/biblioteca.css").replace(/\/\*[\s\S]*?\*\//g, "").match(/^[^\s@}][^{]*(?=\{)/gm).map(text => text.trim());
  assert.deepEqual([...new Set(roots)].sort(), [".mt-tooltip.mt-ui", ".mt-ui", ":is(.mtrol-personaje,.mt-ui)"]);
});

test("LIB-04 todas las interfaces unificadas se suman a la biblioteca", () => {
  for (const file of ["scripts/ui/trade-app.js", "scripts/ui/trade-gm-monitor-app.js", "scripts/ui/trade-audit-history-app.js", "scripts/ui/trade-recovery-app.js", "scripts/sheets/items/objeto-sheet.js"]) {
    assert.match(source(file), /classes: \["mtrol", "mt-ui"/, file);
  }
  assert.match(source("templates/apps/action-hud.html"), /mtrol-action-hud__config mt-ui/);
});

// ---------- Tooltip ----------
const viewport = { width: 1280, height: 720 };
const size = { width: 300, height: 200 };

test("TIP-01 se ubica arriba, después abajo, después al costado, siempre dentro de la pantalla", () => {
  const at = (left, top, own = size) => computeTooltipPlacement({ anchor: { left, top, width: 60, height: 60 }, size: own, viewport });
  assert.equal(at(600, 500).side, "top");
  assert.equal(at(600, 20).side, "bottom");
  assert.equal(at(200, 330, { width: 300, height: 400 }).side, "right");
  assert.equal(at(1200, 330, { width: 300, height: 400 }).side, "left");
  for (const [left, top] of [[0, 0], [1240, 0], [0, 680], [1240, 680], [600, 330]]) {
    const place = at(left, top);
    assert.ok(place.left >= 0 && place.left + size.width <= viewport.width && place.top >= 0 && place.top + size.height <= viewport.height);
  }
});

function presenterFixture() {
  const listeners = new Map();
  const target = {
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type, handler) => { if (listeners.get(type) === handler) listeners.delete(type); }
  };
  const element = { hidden: true, innerHTML: "", dataset: {}, style: { setProperty() {} } };
  const presenter = createMtTooltipPresenter({ describe: key => ({ key }), render: (data, { expanded }) => `${data.key}:${expanded}`, keyTarget: () => target });
  presenter.attach(element);
  return { presenter, element, listeners };
}

test("TIP-02 Shift alterna compacto y ampliado sin consumir la tecla, y al cerrar no quedan oyentes", () => {
  const { presenter, element, listeners } = presenterFixture();
  presenter.show("a");
  assert.equal(element.innerHTML, "a:false");
  const event = { key: "Shift", shiftKey: true, preventDefault: () => assert.fail("consume Shift"), stopPropagation: () => assert.fail("consume Shift") };
  listeners.get("keydown")(event);
  assert.equal(element.innerHTML, "a:true");
  listeners.get("keyup")({ ...event, shiftKey: false });
  assert.equal(element.innerHTML, "a:false");
  listeners.get("keydown")(event);
  listeners.get("blur")();
  assert.equal(presenter.isExpanded(), false);
  presenter.show("b");
  assert.equal(listeners.size, 3);
  presenter.hide();
  assert.equal(listeners.size, 0);
  assert.equal(element.hidden, true);
});

test("TIP-03 el tooltip de acción no intercepta clics: Mayús+clic del GM sigue llegando a la ranura", () => {
  const file = source("scripts/ui/library/mt-tooltip.js");
  assert.doesNotMatch(file, /addEventListener\("(?:click|pointerdown|mousedown)"[^)]*preventDefault/);
  assert.doesNotMatch(file, /preventDefault|stopPropagation/);
  assert.match(source("styles/ui/biblioteca.css"), /\.mt-tooltip\.mt-ui \{[^}]*pointer-events:none/);
});

const describe = (fields, extra = {}) => ({
  name: "Muro <b>", img: "x.webp", category: "attack", typeLabel: "Ataque", available: true, unavailableReason: null,
  fields: fields.map(([id, value, status = "ok"]) => ({ id, label: id, value, status })), structured: null, ...extra
});

test("TIP-04 el compacto omite lo que no aporta y el ampliado muestra todo lo que devuelve el motor", () => {
  const description = describe([
    ["formula", "1d10 + @x"], ["formulaResolved", "1d10 + 5"], ["damage", "1d8"], ["counterDamage", "1d6"], ["mpCost", "0 MP"],
    ["hpCost", "Sin coste", "na"], ["cooldown", "Sin enfriamiento"], ["description", "Texto largo"]
  ], { structured: { summary: { nature: "magical", mpCost: 0, hpCost: 0 }, cooldown: { available: true } } });
  const compact = renderActionHudTooltip(description, { expanded: false });
  assert.match(compact, /1d10 \+ 5/);
  for (const absent of ["@x", "0 MP", "Texto largo", "enfriamiento", "1d8"]) assert.ok(!compact.includes(absent), absent);
  assert.match(compact, /Shift/);
  const expanded = renderActionHudTooltip(description, { expanded: true });
  for (const present of ["@x", "1d10 + 5", "1d8", "1d6", "Texto largo"]) assert.ok(expanded.includes(present), present);
  assert.ok(!compact.includes("<b>") && !expanded.includes("<b>"));
});

test("TIP-05 bloqueo y enfriamiento activo se ven en el compacto", () => {
  const html = renderActionHudTooltip(describe([["cooldown", "faltan 2 rondas", "blocked"], ["mpCost", "5 MP", "blocked"]], {
    available: false, unavailableReason: "Seleccioná un objetivo", structured: { summary: { nature: null, mpCost: 5, hpCost: 0 }, cooldown: { available: false } }
  }), { expanded: false });
  for (const text of ["faltan 2 rondas", "5 MP", "Seleccioná un objetivo"]) assert.ok(html.includes(text), text);
});

test("TIP-06 un objeto y su oferta se describen igual, sin campos de habilidad y con el texto escapado", () => {
  const item = { name: "<i>Espada</i>", img: "e.webp", system: { tipoObjeto: "arma", cantidad: 2, peso: 3, danio: 6, material: "hierro", valor: 40, descripcion: "<script>" } };
  const own = describeObjectItem(item);
  const offered = describeObject({ name: item.name, img: item.img, tipoObjeto: "arma", quantity: 2, description: "<script>", publicData: { unitWeight: 3, damage: 6, material: "hierro", value: 40 } });
  assert.deepEqual(own, offered);
  const html = renderObjectTooltip(own, { expanded: true });
  assert.ok(!html.includes("<script>") && !html.includes("<i>Espada"));
  assert.match(html, /Daño: 6/);
  assert.match(html, /Hierro/);
  assert.match(html, /<dd>6<\/dd>/);
  assert.doesNotMatch(html, /MP|Dharma/);
});

// ---------- Configurador ----------
test("CFG-01 búsqueda sin tildes, categoría, estado y ranura destino", () => {
  const entry = { category: "spell", assigned: false, searchText: normalizeSearchText("Explosión Mágica Hechizo") };
  assert.ok(matchesLibraryFilter(entry, { query: "MAGICA explo" }));
  assert.ok(!matchesLibraryFilter(entry, { query: "agua" }));
  assert.ok(!matchesLibraryFilter(entry, { category: "attack" }));
  assert.ok(matchesLibraryFilter(entry, { state: "free" }));
  assert.ok(!matchesLibraryFilter(entry, { state: "assigned" }));
  assert.equal(chooseTargetSlot([{}, null, null]), 1);
  assert.equal(chooseTargetSlot([{}, null, null], 0), 0);
  assert.equal(chooseTargetSlot([{}, {}]), null);
});

function hudFixture() {
  const items = ["uno", "dos", "tres"].map(id => ({ id, uuid: `Actor.h.Item.${id}`, type: "competencia", name: id, img: `${id}.webp`, system: { categoria: "combate" } }));
  items.get = id => items.find(item => item.id === id) ?? null;
  const actor = { id: "h", uuid: "Actor.h", type: "personaje", name: "H", img: "h.webp", isOwner: true, items, system: { identidad: {}, atributos: {}, recursos: {}, vitales: { hp: { value: 1, max: 1 }, mp: { value: 1, max: 1 } } } };
  const slots = ids => Array.from({ length: 10 }, (_, index) => (ids[index] ? { kind: "item", itemId: ids[index] } : null));
  const flags = { actionHud: { actors: { h: { version: 1, activeBank: 0, theme: "magical", banks: [{ label: "Mío", slots: slots(["uno", "dos"]) }, { label: null, slots: slots(["tres"]) }, { label: null, slots: slots([]) }] } } } };
  const writes = [];
  const user = {
    id: "u", getFlag: (_, key) => key.split(".").reduce((node, part) => node?.[part], flags),
    async setFlag(_, key, value) {
      writes.push(key);
      const path = key.split(".");
      const last = path.pop();
      path.reduce((node, part) => (node[part] ??= {}), flags)[last] = structuredClone(value);
    }
  };
  const engine = {
    getSheet: () => null, getTurnContext: () => ({}), getActionDefinition: () => ({ capabilities: [] }), findSpecialAbilitySlotForItem: () => null,
    prepareExecutableItemData: () => ({}), getItemCooldownStatus: () => null, getActionGuard: () => ({ allowed: true }), getTargetToken: () => null
  };
  const service = createActionHudService({ engine, user, notify: { warn() {}, info() {} } });
  const controller = createActionHudController({ user, settings: { get: () => true, async set() {}, register() {} }, service, resolveActor: () => actor, createApp: () => null });
  controller.toggleConfigMode(true);
  return { controller, writes };
}

test("CFG-02 planDrop avisa antes de tapar una acción y no escribe", () => {
  const { controller, writes } = hudFixture();
  const drag = id => controller.buildContext().palette.flatMap(group => group.entries).find(entry => entry.label === id).dragData;
  const plan = controller.planDrop(0, 0, drag("dos"));
  assert.equal(plan.kind, "occupied");
  assert.deepEqual([plan.currentName, plan.nextName], ["uno", "dos"]);
  assert.equal(controller.planDrop(0, 0, drag("uno")).kind, "same");
  assert.equal(controller.planDrop(0, 5, drag("uno")).kind, "free");
  assert.equal(controller.planDrop(0, 5, "basura").kind, "invalid");
  assert.deepEqual(writes, []);
});

test("CFG-03 vaciar un banco conserva los otros bancos, los nombres y el tema", async () => {
  const { controller } = hudFixture();
  await controller.clearBank(0);
  const config = controller.getConfig();
  assert.ok(config.banks[0].slots.every(slot => slot === null));
  assert.equal(config.banks[0].label, "Mío");
  assert.equal(config.banks[1].slots[0].itemId, "tres");
  assert.equal(config.theme, "magical");
});

test("CFG-04 la biblioteca marca lo asignado y cuenta cada banco", () => {
  const { controller } = hudFixture();
  const { banks, palette } = controller.buildContext();
  assert.deepEqual(banks.map(bank => [bank.occupied, bank.total]), [[2, 10], [1, 10], [0, 10]]);
  const entries = new Map(palette.flatMap(group => group.entries).map(entry => [entry.label, entry]));
  assert.equal(entries.get("uno").assignedHere, true);
  assert.equal(entries.get("tres").assignedHere, false);
  assert.equal(entries.get("tres").assigned, true);
});

// ---------- Objetos ----------
test("OBJ-01 el editor mantiene los mismos campos del modelo, cada uno una sola vez", () => {
  const names = [...source("templates/items/objeto-sheet.html").matchAll(/ name="([^"]+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(names, ["name", "system.cantidad", "system.consumible.operacion", "system.consumible.recurso", "system.consumible.valor", "system.danio",
    "system.defensa", "system.defensaBase", "system.descripcion", "system.equipable", "system.material", "system.peso", "system.slot", "system.tipoObjeto", "system.valor"]);
});

test("OBJ-02 plegar una sección sólo la oculta: nunca deshabilita ni quita campos", () => {
  const template = source("templates/items/objeto-sheet.html");
  assert.match(template, /data-seccion-contenido \{\{#unless secciones\.equipamiento\}\}hidden\{\{\/unless\}\}/);
  assert.doesNotMatch(template, /\{\{#if secciones/);
  const sync = source("scripts/sheets/items/objeto-sheet.js").match(/_syncSection\(form, section\) \{[\s\S]*?\n  \}/)[0];
  assert.doesNotMatch(sync, /disabled|remove\(/);
});

test("OBJ-03 prioriza por tipo y conserva valores que no están en las listas", () => {
  assert.equal(isSectionOpen("equipamiento", { tipoObjeto: "consumible" }), false);
  assert.equal(isSectionOpen("equipamiento", { tipoObjeto: "consumible", equipable: true }), true);
  for (const tipoObjeto of ["arma", "armadura", "escudo"]) assert.equal(isSectionOpen("equipamiento", { tipoObjeto }), true);
  const options = withCurrentOption([{ value: "", label: "-" }], "mithril");
  assert.deepEqual(options.at(-1), { value: "mithril", label: "mithril", selected: true });
});

test("OBJ-04 la vista previa del consumible sólo promete lo que está completo", () => {
  assert.equal(describeConsumableEffect({ operacion: "restore", recurso: "hp", valor: "10" }).text, "Restaura 10 HP al usarlo.");
  for (const bad of [{}, { operacion: "restore", recurso: "hp", valor: 0 }, { operacion: "restore", recurso: "", valor: 5 }]) assert.equal(describeConsumableEffect(bad).valid, false);
});

// ---------- Comercio ----------
const tradeContext = ({ state = "NEGOTIATING", own = false, rival = false, invalid = false, key = "participantA" } = {}) => buildTradeAppRenderContext({
  session: { id: "s", state, revision: 3, participants: { participantA: { actorName: "Ana" }, participantB: { actorName: "Beto" } } },
  view: {
    participantKey: key, rivalKey: key === "participantA" ? "participantB" : "participantA", privateInventory: { items: [{ itemUuid: "i", availableIncludingSession: 4 }] },
    ownOffer: [{ itemUuid: "i", quantity: 4, tipoObjeto: "arma" }], rivalOffer: [], confirmations: { own, rival }, canEditOffer: state === "NEGOTIATING", hasInvalidEntry: invalid
  }
});

test("TRD-01 las cantidades pendientes sólo tocan entradas que siguen en la oferta", () => {
  const entries = [{ itemUuid: "a", itemId: "a", quantity: 1 }];
  assert.deepEqual(applyPendingQuantities(entries, new Map([["a", 3], ["retirado", 9]])), [{ itemUuid: "a", itemId: "a", quantity: 3 }]);
  assert.equal(entries[0].quantity, 1);
});

test("TRD-02 el pie dice qué falta en cada estado y los límites de cantidad salen del inventario", () => {
  assert.equal(tradeContext().uiState.hint, "Revisá ambas ofertas");
  assert.equal(tradeContext({ own: true }).uiState.hint, "Confirmaste. Falta Beto");
  assert.equal(tradeContext({ own: true, rival: true }).uiState.hint, "Ambos confirmaron");
  assert.match(tradeContext({ rival: true }).uiState.hint, /Beto ya confirmó/);
  assert.match(tradeContext({ invalid: true }).uiState.hint, /Corregí la oferta/);
  assert.match(tradeContext({ state: "REQUESTED" }).uiState.hint, /Esperando que Beto/);
  assert.match(tradeContext({ state: "REQUESTED", key: "participantB" }).uiState.hint, /Ana quiere comerciar/);
  assert.deepEqual([tradeContext().myOffer[0].maximum, tradeContext().myOffer[0].atMaximum], [4, true]);
});

test("TRD-03 la ventana sólo habla con la API de Comercio", () => {
  const app = source("scripts/ui/trade-app.js");
  assert.doesNotMatch(app, /socket|\.update\(|createEmbedded|deleteEmbedded|setFlag|ledger/i);
  assert.match(app, /revision: session\.revision/);
});

test("ISO-01 ningún emoji como ícono en las plantillas unificadas", () => {
  for (const file of ["action-hud", "trade-app", "trade-gm-monitor-app", "trade-audit-history-app", "trade-recovery-app"]) {
    assert.doesNotMatch(source(`templates/apps/${file}.html`), /\p{Extended_Pictographic}/u, file);
  }
  assert.ok(readdirSync(new URL("../scripts/ui/library", import.meta.url)).length >= 3);
});
