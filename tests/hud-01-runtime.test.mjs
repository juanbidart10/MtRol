import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const storage = await import("../scripts/ui/hud/action-hud-storage.js");
const keys = await import("../scripts/ui/hud/action-hud-keybindings.js");
const actions = await import("../scripts/ui/hud/action-hud-actions.js");
const tooltip = await import("../scripts/ui/hud/action-hud-tooltip.js");
const controllerModule = await import("../scripts/ui/hud/action-hud-controller.js");
const model = await import("../scripts/ui/hud/action-hud-model.js");
const hudI18n = await import("../scripts/ui/hud/action-hud-i18n.js");

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// ---------- doubles ----------
function createUser({ id = "user-a", isGM = false, flags = {} } = {}) {
  const writes = [];
  const user = {
    id, isGM, flags: structuredClone(flags), writes,
    getFlag(scope, key) {
      return key.split(".").reduce((value, part) => value?.[part], this.flags?.[scope]);
    },
    async setFlag(scope, key, value) {
      writes.push({ scope, key, value: structuredClone(value) });
      const parts = key.split(".");
      let node = (this.flags[scope] ??= {});
      for (const part of parts.slice(0, -1)) node = (node[part] ??= {});
      node[parts.at(-1)] = structuredClone(value);
      return this;
    }
  };
  return user;
}

function createSettings() {
  const registered = new Map();
  const values = new Map();
  const writes = [];
  return {
    registered, values, writes,
    register(scope, key, config) { registered.set(`${scope}.${key}`, config); values.set(`${scope}.${key}`, config.default); },
    get(scope, key) { return values.get(`${scope}.${key}`); },
    async set(scope, key, value) { writes.push({ key, value }); values.set(`${scope}.${key}`, value); return value; }
  };
}

function forbidden(name) {
  return () => { throw new Error(`${name} no debe invocarse durante una consulta`); };
}

function createItem(overrides = {}) {
  return Object.freeze({
    id: "comp1", uuid: "Actor.a1.Item.comp1", type: "competencia", name: "Tajo", img: "icons/tajo.webp",
    system: Object.freeze({ categoria: "combate", descripcion: "Un corte <b>rápido</b>.", cooldown: 2, nivel: 2 }),
    update: forbidden("item.update"), setFlag: forbidden("item.setFlag"),
    ...overrides
  });
}

function createActor({ items = [createItem()], isOwner = true, sheet = null } = {}) {
  const list = [...items];
  const actor = {
    id: "a1", uuid: "Actor.a1", type: "personaje", name: "Aria", isOwner,
    system: { identidad: { classId: "guerrero" }, atributos: { fuerza: 3 } },
    items: Object.assign(list, { get: id => list.find(item => item.id === id) ?? null }),
    update: forbidden("actor.update"), setFlag: forbidden("actor.setFlag"),
    sheet
  };
  return actor;
}

function createEngine(overrides = {}) {
  const calls = [];
  const spy = (name, impl) => (...args) => { calls.push({ name, args }); return impl(...args); };
  const engine = {
    calls,
    getSheet: spy("getSheet", actor => actor.sheet),
    prepareExecutableItemData: spy("prepareExecutableItemData", item => ({
      mtrolRollFormula: "1d10 + @atributos.fuerza", mtrolMpCost: 5, mtrolMpStackable: false, mtrolMpStack: 0,
      mtrolRoleLabel: "Ofensiva", mtrolActionAvailable: true, mtrolActionUnavailableReason: "Acción no disponible.",
      mtrolDharmaEligible: true
    })),
    getTurnContext: spy("getTurnContext", () => ({ combatId: "c1", round: 3 })),
    getItemCooldownStatus: spy("getItemCooldownStatus", () => ({ configured: 2, available: false, availableAtRound: 5, roundsRemaining: 2 })),
    getActionDefinition: spy("getActionDefinition", () => ({ requiresOpposition: true, capabilities: [] })),
    getDamageFormula: spy("getDamageFormula", () => "2d6"),
    findSpecialAbilitySlotForItem: spy("findSpecialAbilitySlotForItem", () => null),
    classifyCombatActionNature: spy("classifyCombatActionNature", () => "physical"),
    getConsumableConfiguration: spy("getConsumableConfiguration", () => ({
      valid: true, errors: [], effect: { operation: "restaurar", resource: "hp", amount: 10 }, quantity: 3
    })),
    canUserUseConsumable: spy("canUserUseConsumable", () => true),
    getPrepareGuard: spy("getPrepareGuard", () => ({ allowed: false, reason: "Prepararse sólo puede usarse durante un turno de combate." })),
    getActionGuard: spy("getActionGuard", () => ({ allowed: true, kind: "normal", reason: null, reactive: false })),
    endTurn: spy("endTurn", async () => ({ combatId: "c1", advanced: true })),
    classifyItemDropData: spy("classifyItemDropData", (actor, data) => {
      const item = actor.items.get(data.itemId);
      return item ? { kind: "internal", item } : { kind: "external", item: null };
    }),
    ...overrides
  };
  return engine;
}

function createSheet() {
  const calls = [];
  return {
    calls,
    async _onCompetenciaRoll(event) { calls.push({ name: "_onCompetenciaRoll", event }); event.preventDefault(); return { ok: true }; },
    async _onUseConsumable(event) { calls.push({ name: "_onUseConsumable", event }); return true; },
    async _onPrepareTurn(event) { calls.push({ name: "_onPrepareTurn", event }); return true; },
    async _onRollAtributo(event) { calls.push({ name: "_onRollAtributo", event }); event.preventDefault(); return undefined; },
    // Réplica mínima del estado transitorio de Dharma de PersonajeSheet (mismos nombres y semántica).
    async _onPrepareDharma(event) {
      calls.push({ name: "_onPrepareDharma", event });
      const control = this._getDharmaActionControl(event);
      const actionKey = control?.dataset?.mtrolActionKey;
      if (!actionKey || !control?.dataset?.mtrolFormula || event.currentTarget.disabled) return;
      this._updatePreparedDharmaState(actionKey, null);
      const context = await this.selectDharma({ formula: control.dataset.mtrolFormula });
      this._updatePreparedDharmaState(actionKey, context);
    },
    selectDharma: async ({ formula }) => ({ cost: 1, formula, selectedDice: ["d0"] }),
    _getDharmaActionControl(event) { return event?.currentTarget?.closest?.(".mtrol-dharma-action") ?? null; },
    _getPreparedDharmaSpend(event) {
      const actionKey = this._getDharmaActionControl(event)?.dataset?.mtrolActionKey;
      return actionKey ? this._mtrolPreparedDharmaSpends?.get(actionKey) ?? null : null;
    },
    _updatePreparedDharmaState(actionKey, context = null) {
      if (!actionKey) return;
      if (context) this._mtrolPreparedDharmaSpends.set(actionKey, context);
      else this._mtrolPreparedDharmaSpends.delete(actionKey);
    }
  };
}

const notifications = () => {
  const list = [];
  return { list, warn: message => list.push(["warn", message]), info: message => list.push(["info", message]) };
};

// ---------- storage ----------
test("HUD-01 persistencia: clave por actor en el flag del User actual", async () => {
  assert.equal(storage.ACTION_HUD_FLAG_SCOPE, "mtrol");
  assert.equal(storage.actionHudActorFlagKey("a1"), "actionHud.actors.a1");
  assert.throws(() => storage.actionHudActorFlagKey("a.b"), TypeError);
  assert.throws(() => storage.actionHudActorFlagKey(""), TypeError);

  const user = createUser();
  const config = model.setSlot(model.createDefaultActionHudConfig(), 0, 0, { kind: "attribute", attribute: "fuerza" });
  await storage.writeActionHudActorConfig(user, "a1", config, { currentUser: user });
  assert.deepEqual(user.writes.map(write => [write.scope, write.key]), [["mtrol", "actionHud.actors.a1"]]);
  assert.deepEqual(storage.readActionHudActorConfig(user, "a1"), config);
  assert.deepEqual(storage.readActionHudActorConfig(user, "otro"), model.createDefaultActionHudConfig());
});

test("HUD-01 persistencia: nunca escribe en otro User", async () => {
  const user = createUser();
  const other = createUser({ id: "user-b" });
  await assert.rejects(
    storage.writeActionHudActorConfig(other, "a1", model.createDefaultActionHudConfig(), { currentUser: user }),
    /usuario actual/
  );
  assert.equal(other.writes.length, 0);
});

test("HUD-01 settings: scope user si el núcleo lo ofrece, client si no; posición saneada", async () => {
  assert.equal(storage.resolveUserSettingScope({ SETTING_SCOPES: { WORLD: "world", CLIENT: "client", USER: "user" } }), "user");
  assert.equal(storage.resolveUserSettingScope({ SETTING_SCOPES: { WORLD: "world", CLIENT: "client" } }), "client");
  assert.equal(storage.resolveUserSettingScope(undefined), "client");

  const settings = createSettings();
  storage.registerActionHudSettings(settings, { scope: "user", onChange: () => {} });
  const enabled = settings.registered.get("mtrol.actionHudEnabled");
  const position = settings.registered.get("mtrol.actionHudPosition");
  assert.equal(enabled.scope, "user");
  assert.equal(enabled.config, true);
  assert.equal(enabled.type, Boolean);
  assert.equal(enabled.default, true);
  assert.equal(position.scope, "user");
  assert.equal(position.config, false);

  assert.equal(storage.readActionHudEnabled(settings), true);
  await storage.writeActionHudEnabled(settings, false);
  assert.equal(storage.readActionHudEnabled(settings), false);

  assert.equal(storage.readActionHudPosition(settings), null);
  await storage.writeActionHudPosition(settings, { left: 120.7, top: "44", width: 999, junk: true });
  assert.deepEqual(storage.readActionHudPosition(settings), { left: 121, top: 44 });
  await storage.writeActionHudPosition(settings, { left: "x", top: 1 });
  assert.deepEqual(settings.writes.at(-1), { key: "actionHudPosition", value: null });
});

// ---------- keybindings ----------
test("HUD-01 atajos: 1–0, bancos, ciclo y toggle registrados y editables", () => {
  const registered = new Map();
  const keybindings = { register: (scope, name, config) => registered.set(`${scope}.${name}`, config) };
  const received = [];
  keys.registerActionHudKeybindings(keybindings, {
    activateSlot: index => { received.push(["slot", index]); return true; },
    selectBank: index => { received.push(["bank", index]); return true; },
    cycleBank: delta => { received.push(["cycle", delta]); return true; },
    toggle: () => { received.push(["toggle"]); return true; }
  }, { precedence: 1 });

  const expectedCodes = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0"];
  expectedCodes.forEach((code, index) => {
    const binding = registered.get(`mtrol.actionHudSlot${index + 1}`);
    assert.ok(binding, `slot ${index + 1}`);
    assert.deepEqual(binding.editable, [{ key: code, modifiers: [] }]);
    assert.equal(binding.restricted, false);
    assert.equal(binding.precedence, 1);
    assert.equal(binding.onDown({}), true);
  });
  [1, 2, 3].forEach(number => {
    const binding = registered.get(`mtrol.actionHudBank${number}`);
    assert.deepEqual(binding.editable, [{ key: `Digit${number}`, modifiers: ["Alt"] }]);
    binding.onDown({});
  });
  registered.get("mtrol.actionHudPrevBank").onDown({});
  registered.get("mtrol.actionHudNextBank").onDown({});
  registered.get("mtrol.actionHudToggle").onDown({});
  assert.deepEqual(received, [
    ...expectedCodes.map((_, index) => ["slot", index]),
    ["bank", 0], ["bank", 1], ["bank", 2], ["cycle", -1], ["cycle", 1], ["toggle"]
  ]);
  assert.equal(registered.size, 16);
  assert.deepEqual([...registered.keys()].map(key => key.replace("mtrol.", "")).sort(), [...keys.ACTION_HUD_KEYBINDING_NAMES].sort());
});

// ---------- actions service ----------
test("HUD-01 activación: competencia delega una vez en _onCompetenciaRoll de la hoja nativa", async () => {
  const sheet = createSheet();
  const actor = createActor({ sheet });
  const engine = createEngine();
  const service = actions.createActionHudService({ engine, notify: notifications() });
  const result = await service.activate(actor, { kind: "item", itemId: "comp1" }, { shiftKey: true });
  assert.deepEqual(result, { ok: true });
  assert.equal(sheet.calls.length, 1);
  const event = sheet.calls[0].event;
  assert.equal(event.currentTarget.dataset.itemId, "comp1");
  assert.equal(event.currentTarget.dataset.specialSlot, undefined);
  assert.equal(event.shiftKey, true);
  assert.equal(event.currentTarget.closest("[data-item-id]"), event.currentTarget);
  assert.equal(event.currentTarget.closest(".mtrol-dharma-action"), null);
});

test("HUD-01 activación: habilidad especial asignada usa la ruta del slot especial", async () => {
  const sheet = createSheet();
  const actor = createActor({ sheet });
  const engine = createEngine({ findSpecialAbilitySlotForItem: () => ({ slot: 2, label: "Habilidad Especial II" }) });
  const service = actions.createActionHudService({ engine, notify: notifications() });
  await service.activate(actor, { kind: "item", itemId: "comp1" });
  assert.equal(sheet.calls[0].event.currentTarget.dataset.specialSlot, "2");
  assert.equal(service.resolveSlot(actor, { kind: "item", itemId: "comp1" }).category, "special");
});

test("HUD-01 activación: consumible y Preparar delegan en sus handlers nativos", async () => {
  const sheet = createSheet();
  const potion = createItem({ id: "pot1", uuid: "Actor.a1.Item.pot1", type: "objeto", name: "Poción",
    system: Object.freeze({ tipoObjeto: "consumible" }) });
  const actor = createActor({ sheet, items: [potion] });
  const service = actions.createActionHudService({ engine: createEngine(), notify: notifications() });
  await service.activate(actor, { kind: "item", itemId: "pot1" });
  await service.activate(actor, { kind: "utility", utility: "prepare-turn" });
  assert.deepEqual(sheet.calls.map(call => call.name), ["_onUseConsumable", "_onPrepareTurn"]);
  assert.equal(sheet.calls[0].event.currentTarget.dataset.itemId, "pot1");
});

test("HUD-01 activación: ítem ausente, objeto no admitido, hoja incompatible y actor ajeno no llaman al motor", async () => {
  const sheet = createSheet();
  const notify = notifications();
  const actor = createActor({ sheet });
  const service = actions.createActionHudService({ engine: createEngine(), notify });
  assert.equal(await service.activate(actor, { kind: "item", itemId: "ghost" }), false);
  const objectActor = createActor({ sheet, items: [createItem({ id: "sword", type: "objeto", system: Object.freeze({ tipoObjeto: "arma" }) })] });
  assert.equal(await service.activate(objectActor, { kind: "item", itemId: "sword" }), false);
  const bareActor = createActor({ sheet: {} });
  assert.equal(await service.activate(bareActor, { kind: "item", itemId: "comp1" }), false);
  const foreign = createActor({ sheet, isOwner: false });
  assert.equal(await service.activate(foreign, { kind: "item", itemId: "comp1" }), false);
  assert.equal(sheet.calls.length, 0);
  assert.equal(notify.list.length, 4);
  assert.match(notify.list[0][1], /ya no está en el personaje/);
});

test("HUD-01 activación: doble disparo concurrente de la misma ranura ejecuta una sola vez", async () => {
  let release;
  const sheet = createSheet();
  sheet._onCompetenciaRoll = async event => { sheet.calls.push({ name: "_onCompetenciaRoll", event }); await new Promise(resolve => { release = resolve; }); return true; };
  const actor = createActor({ sheet });
  const service = actions.createActionHudService({ engine: createEngine(), notify: notifications() });
  const first = service.activate(actor, { kind: "item", itemId: "comp1" }, { lockKey: "k" });
  const second = await service.activate(actor, { kind: "item", itemId: "comp1" }, { lockKey: "k" });
  assert.equal(second, false);
  release();
  assert.equal(await first, true);
  assert.equal(sheet.calls.length, 1);
});

// ---------- tooltip ----------
test("HUD-01 tooltip: solo lectura, sin tirada ni escritura, campos del motor nativo y pendientes marcados", () => {
  const sheet = createSheet();
  sheet._onCompetenciaRoll = forbidden("_onCompetenciaRoll");
  const actor = createActor({ sheet });
  const engine = createEngine();
  const service = actions.createActionHudService({ engine, notify: notifications() });
  const description = service.describe(actor, { kind: "item", itemId: "comp1" });

  assert.equal(description.name, "Tajo");
  assert.equal(description.img, "icons/tajo.webp");
  assert.equal(description.typeLabel, "Ataque");
  const field = id => description.fields.find(entry => entry.id === id);
  assert.equal(field("formula").value, "1d10 + @atributos.fuerza");
  assert.equal(field("formula").status, "ok");
  assert.equal(field("formulaResolved").status, "pending");
  assert.equal(field("bonuses").status, "pending");
  assert.equal(field("hpCost").status, "pending");
  assert.match(field("bonuses").value, /HUD-ENGINE-API/);
  assert.equal(field("damage").value, "2d6");
  assert.equal(field("mpCost").value, "5 MP");
  assert.match(field("cooldown").value, /2 rondas/);
  assert.equal(description.available, false, "el cooldown real con contexto de turno manda");
  assert.match(field("availability").value, /enfriamiento/i);
  assert.match(field("requirements").value, /oposición/i);
  assert.equal(field("description").value, "Un corte <b>rápido</b>.");

  const engineNames = new Set(engine.calls.map(call => call.name));
  assert.ok(engineNames.has("prepareExecutableItemData"));
  assert.ok(engineNames.has("getItemCooldownStatus"));
  const cooldownCall = engine.calls.find(call => call.name === "getItemCooldownStatus");
  assert.deepEqual(cooldownCall.args[1], { combatId: "c1", round: 3 }, "usa el contexto de turno real");
  assert.equal(sheet.calls.length, 0);

  const html = tooltip.renderActionHudTooltip(description);
  assert.match(html, /Un corte &lt;b&gt;rápido&lt;\/b&gt;\./);
  assert.doesNotMatch(html, /<b>rápido/);
  assert.match(html, /is-pending/);
});

test("HUD-01 tooltip: consumible, atributo y utilidad se describen sin efectos", () => {
  const potion = createItem({ id: "pot1", type: "objeto", name: "Poción", system: Object.freeze({ tipoObjeto: "consumible", descripcion: "" }) });
  const actor = createActor({ sheet: createSheet(), items: [potion] });
  const engine = createEngine();
  const service = actions.createActionHudService({ engine, notify: notifications() });
  const consumable = service.describe(actor, { kind: "item", itemId: "pot1" });
  assert.equal(consumable.typeLabel, "Consumible");
  assert.ok(consumable.fields.find(entry => entry.id === "effect").value.includes("10"));
  assert.equal(consumable.available, true);
  const attribute = service.describe(actor, { kind: "attribute", attribute: "fuerza" });
  assert.equal(attribute.typeLabel, "Atributo");
  assert.equal(attribute.available, true, "fuera de combate el guard nativo permite la tirada");
  assert.equal(attribute.fields.find(entry => entry.id === "value").value, "3");
  assert.doesNotMatch(JSON.stringify(attribute.fields), /ATTR-INTERACTION-01/);
  const utility = service.describe(actor, { kind: "utility", utility: "prepare-turn" });
  assert.equal(utility.available, false);
  assert.match(utility.fields.find(entry => entry.id === "availability").value, /turno de combate/);
  assert.equal(service.describe(actor, null), null);
});

test("HUD-01 paleta: lista competencias por categoría, consumibles, atributos y utilidades", () => {
  const items = [
    createItem(),
    createItem({ id: "sp1", name: "Bola", system: Object.freeze({ categoria: "hechizo" }) }),
    createItem({ id: "cp1", name: "Medicina", system: Object.freeze({ categoria: "competencia" }) }),
    createItem({ id: "pot1", type: "objeto", name: "Poción", system: Object.freeze({ tipoObjeto: "consumible" }) }),
    createItem({ id: "sw1", type: "objeto", name: "Espada", system: Object.freeze({ tipoObjeto: "arma" }) })
  ];
  const service = actions.createActionHudService({ engine: createEngine(), notify: notifications() });
  const groups = service.listPaletteEntries(createActor({ items }));
  const byId = Object.fromEntries(groups.map(group => [group.id, group.entries.map(entry => entry.label)]));
  assert.deepEqual(byId.attack, ["Tajo"]);
  assert.deepEqual(byId.spell, ["Bola"]);
  assert.deepEqual(byId.competency, ["Medicina"]);
  assert.deepEqual(byId.consumable, ["Poción"]);
  assert.equal(byId.attribute.length, 9);
  assert.deepEqual(byId.utility, ["Preparar", "Quemar Dharma", "Finalizar turno"]);
  assert.ok(!Object.values(byId).flat().includes("Espada"));
});

test("HUD-01 drop: Item del actor válido se acepta; externo o no soportado se rechaza", () => {
  const items = [createItem(), createItem({ id: "sw1", type: "objeto", system: Object.freeze({ tipoObjeto: "arma" }) })];
  const actor = createActor({ items });
  const service = actions.createActionHudService({ engine: createEngine(), notify: notifications() });
  assert.deepEqual(service.descriptorFromDrop(actor, { type: "item", data: { type: "Item", itemId: "comp1" } }), { kind: "item", itemId: "comp1" });
  assert.equal(service.descriptorFromDrop(actor, { type: "item", data: { type: "Item", itemId: "sw1" } }), null);
  assert.equal(service.descriptorFromDrop(actor, { type: "item", data: { type: "Item", itemId: "nope" } }), null);
  assert.deepEqual(service.descriptorFromDrop(actor, { type: "action", descriptor: { kind: "attribute", attribute: "aura" } }), { kind: "attribute", attribute: "aura" });
});

// ---------- controller ----------
function createControllerFixture({ enabled = true, actor = createActor({ sheet: createSheet() }) } = {}) {
  const user = createUser();
  const settings = createSettings();
  storage.registerActionHudSettings(settings, { scope: "user" });
  settings.values.set("mtrol.actionHudEnabled", enabled);
  const engine = createEngine();
  const service = actions.createActionHudService({ engine, notify: notifications() });
  const app = { renders: 0, closes: 0, rendered: false, render() { this.renders += 1; this.rendered = true; }, close() { this.closes += 1; this.rendered = false; } };
  const controller = controllerModule.createActionHudController({
    user, settings, service, resolveActor: () => actor, createApp: () => app
  });
  return { controller, user, settings, service, app, actor, engine };
}

test("HUD-01 enable/disable: desactivado no renderiza ni consume teclas", async () => {
  const { controller, app, actor } = createControllerFixture({ enabled: false });
  controller.refresh();
  assert.equal(app.renders, 0);
  assert.equal(controller.handleSlotKey(0), false);
  assert.equal(controller.handleBankKey(1), false);
  assert.equal(actor.sheet.calls.length, 0);
  await controller.setEnabled(true);
  assert.equal(app.renders, 1);
  await controller.toggle();
  assert.equal(app.closes, 1);
});

test("HUD-01 controlador: atajo de ranura ejecuta el banco activo y el cambio de banco persiste", async () => {
  const fixture = createControllerFixture();
  const { controller, user, actor } = fixture;
  // R4 (prioridad contextual): los atajos solo aplican con el HUD renderizado (visible).
  controller.refresh();
  await controller.assignFromDrop(0, 0, JSON.stringify({ type: "MtrolHudAction", descriptor: { kind: "item", itemId: "comp1" } }));
  await controller.assignFromDrop(1, 0, JSON.stringify({ type: "MtrolHudAction", descriptor: { kind: "utility", utility: "prepare-turn" } }));
  assert.equal(controller.handleSlotKey(0), true);
  await controller.idle();
  assert.equal(actor.sheet.calls.at(-1).name, "_onCompetenciaRoll");
  assert.equal(controller.handleBankKey(1), true);
  await controller.idle();
  assert.equal(storage.readActionHudActorConfig(user, "a1").activeBank, 1);
  controller.handleSlotKey(0);
  await controller.idle();
  assert.equal(actor.sheet.calls.at(-1).name, "_onPrepareTurn");
  assert.equal(controller.handleCycleKey(1), true);
  await controller.idle();
  assert.equal(storage.readActionHudActorConfig(user, "a1").activeBank, 2);
  assert.ok(user.writes.every(write => write.key === "actionHud.actors.a1"));
});

test("HUD-01 controlador: mover, vaciar, renombrar y tema; contexto sin efectos", async () => {
  const { controller, user, actor, engine } = createControllerFixture();
  await controller.assignFromDrop(0, 3, JSON.stringify({ type: "MtrolHudAction", descriptor: { kind: "attribute", attribute: "suerte" } }));
  await controller.assignFromDrop(0, 5, JSON.stringify({ type: "MtrolHudSlot", bank: 0, index: 3 }));
  let config = storage.readActionHudActorConfig(user, "a1");
  assert.equal(config.banks[0].slots[3], null);
  assert.deepEqual(config.banks[0].slots[5], { kind: "attribute", attribute: "suerte" });
  assert.equal(await controller.assignFromDrop(0, 1, "basura"), false);
  await controller.clearSlot(0, 5);
  await controller.renameBank(2, "Utilidades");
  await controller.setTheme("hybrid");
  config = storage.readActionHudActorConfig(user, "a1");
  assert.equal(config.banks[0].slots[5], null);
  assert.equal(config.banks[2].label, "Utilidades");

  await controller.assignFromDrop(0, 0, JSON.stringify({ type: "MtrolHudAction", descriptor: { kind: "item", itemId: "comp1" } }));
  const context = controller.buildContext();
  assert.equal(context.hasActor, true);
  assert.equal(context.theme, "hybrid");
  assert.equal(context.slots.length, 10);
  assert.deepEqual(context.slots.map(slot => slot.keyLabel), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"]);
  assert.equal(context.slots[0].name, "Tajo");
  assert.equal(context.slots[0].available, false);
  assert.equal(context.banks.length, 3);
  assert.equal(actor.sheet.calls.length, 0);
  assert.ok(!engine.calls.some(call => /roll|use|prepare$/i.test(call.name)));
});

test("HUD-01 controlador: sin actor propio no hay ejecución y el contexto lo indica", () => {
  const { controller } = createControllerFixture({ actor: null });
  assert.equal(controller.buildContext().hasActor, false);
  assert.equal(controller.handleSlotKey(0), false);
});

// ---------- static guardrails ----------
test("HUD-01 guardrail: el HUD no importa tiradas ni escribe en Actor/Item ni usa game.mtrol", () => {
  const files = [
    "scripts/ui/hud.js",
    "scripts/ui/hud/action-hud-model.js",
    "scripts/ui/hud/action-hud-storage.js",
    "scripts/ui/hud/action-hud-keybindings.js",
    "scripts/ui/hud/action-hud-key-guard.js",
    "scripts/ui/hud/action-hud-keybindings.js",
    "scripts/ui/hud/action-hud-actions.js",
    "scripts/ui/hud/action-hud-tooltip.js",
    "scripts/ui/hud/action-hud-controller.js",
    "scripts/ui/hud/action-hud-engine.js",
    "scripts/ui/hud/action-hud-app.js"
  ];
  for (const file of files) {
    const text = source(file);
    assert.doesNotMatch(text, /\bgame\.mtrol\b/, file);
    assert.doesNotMatch(text, /\bnew Roll\b|\.evaluate\s*\(|\bmtrolRoll\b|resolverCompetencia|createPendingActionFromCompetencia|useConsumable\b|\bprepare\s*\(/, file);
    assert.doesNotMatch(text, /actor\.(update|setFlag|unsetFlag|createEmbeddedDocuments|updateEmbeddedDocuments|deleteEmbeddedDocuments)\s*\(/, file);
    assert.doesNotMatch(text, /item\.(update|setFlag|unsetFlag)\s*\(/, file);
    assert.doesNotMatch(text, /from\s+["'][^"']*\/(runtime|rolls|trade|ground)\//, file);
  }
  const engine = source("scripts/ui/hud/action-hud-engine.js");
  for (const symbol of ["prepareExecutableItemData", "getItemCooldownStatus", "getTurnContext", "getCanonicalDamageFormula",
    "resolveActionDefinition", "findSpecialAbilitySlotForItem", "getConsumableConfiguration", "getPrepareGuard", "classifyItemDropData"]) {
    assert.match(engine, new RegExp(`\\b${symbol}\\b`), symbol);
  }
});

test("HUD-01 guardrail: la hoja nativa expone los handlers que el HUD delega", () => {
  const sheet = source("scripts/sheets/actors/personaje-sheet.js");
  for (const handler of ["_onCompetenciaRoll(event)", "_onUseConsumable(event)", "_onPrepareTurn(event)",
    "_onRollAtributo(event)", "_onPrepareDharma(event)"]) {
    assert.ok(sheet.includes(`async ${handler}`), handler);
  }
});

test("HUD-01 registro: init registra el HUD, CSS importado y plantilla presente", () => {
  assert.match(source("scripts/core/init.js"), /registerMtrolActionHud\(\)/);
  assert.match(source("styles/mtrol.css"), /ui\/action-hud\.css/);
  const css = source("styles/ui/action-hud.css");
  for (const themeName of ["physical", "magical", "hybrid"]) assert.match(css, new RegExp(`data-theme="${themeName}"`));
  assert.match(css, /--mtrol-hud-accent/);
  assert.match(css, /--mtrol-hud-frame-image/);
  const template = source("templates/apps/action-hud.html");
  assert.match(template, /data-slot-index/);
  assert.match(source("scripts/ui/hud/action-hud-app.js"), /ApplicationV2/);
});

// ---------- R2 (DEC-03, DEC-05, DEC-06, DEC-07, DEC-08) ----------
function createR2Fixture({ engine = createEngine(), sheet = createSheet(), items, enabled } = {}) {
  const actor = createActor({ sheet, ...(items ? { items } : {}) });
  actor.system.recursos = { dharma: 2 };
  const notify = notifications();
  const user = createUser();
  const settings = createSettings();
  storage.registerActionHudSettings(settings, { scope: "user" });
  if (enabled !== undefined) settings.values.set("mtrol.actionHudEnabled", enabled);
  const service = actions.createActionHudService({ engine, notify });
  const app = { renders: 0, closes: 0, rendered: false, render() { this.renders += 1; this.rendered = true; }, close() { this.closes += 1; this.rendered = false; } };
  const controller = controllerModule.createActionHudController({ user, settings, service, resolveActor: () => actor, createApp: () => app, notify });
  const assign = (bank, index, descriptor) => controller.assignFromDrop(bank, index, JSON.stringify({ type: "MtrolHudAction", descriptor }));
  return { actor, sheet, engine, notify, user, settings, service, app, controller, assign };
}

test("HUD-01 R2 DEC-05: activado por defecto y desactivable por usuario (setting de alcance user)", async () => {
  const { controller, settings, app } = createR2Fixture();
  assert.equal(settings.registered.get("mtrol.actionHudEnabled").default, true);
  assert.equal(settings.registered.get("mtrol.actionHudEnabled").scope, "user");
  assert.equal(controller.isEnabled(), true, "sin valor guardado el HUD está activo");
  controller.refresh();
  assert.equal(app.renders, 1);
  assert.equal(controller.handleToggleKey(), true);
  await controller.idle();
  assert.equal(controller.isEnabled(), false);
  assert.deepEqual(settings.writes.at(-1), { key: "actionHudEnabled", value: false });
  assert.equal(app.closes, 1);
  assert.equal(controller.handleSlotKey(0), false, "desactivado: la tecla pasa al núcleo");
  assert.equal(controller.handleToggleKey(), true, "Alt+H vuelve a activarlo");
  await controller.idle();
  assert.equal(controller.isEnabled(), true);
});

test("HUD-01 R2 DEC-07: ids de atajos estables y personalizables; Alt+n y [ ] cambian de banco vía el controlador", async () => {
  const registered = new Map();
  const fixture = createR2Fixture();
  // R4 (prioridad contextual): los atajos solo aplican con el HUD renderizado (visible).
  fixture.controller.refresh();
  keys.registerActionHudKeybindings({ register: (scope, name, config) => registered.set(`${scope}.${name}`, config) }, {
    activateSlot: index => fixture.controller.handleSlotKey(index),
    selectBank: index => fixture.controller.handleBankKey(index),
    cycleBank: delta => fixture.controller.handleCycleKey(delta),
    toggle: () => fixture.controller.handleToggleKey()
  }, { precedence: 1 });
  for (const [name, config] of registered) {
    assert.equal(config.restricted, false, name);
    assert.ok(Array.isArray(config.editable) && config.editable.length === 1, `${name} editable por el usuario`);
    assert.equal(config.uneditable, undefined, `${name} sin combinaciones fijas`);
    // R3 (HUD-F04): el nombre se registra como clave i18n (Foundry la localiza en Configurar controles);
    // el texto mostrado sigue siendo «MT Action HUD | …».
    assert.match(config.name, /^MTROL\.ActionHud\.Keybinding\./, name);
    assert.match(hudI18n.hudLocalize(config.name), /^MT Action HUD \| /, name);
  }
  assert.equal(registered.get("mtrol.actionHudBank3").onDown({}), true);
  await fixture.controller.idle();
  assert.equal(fixture.controller.getConfig().activeBank, 2);
  assert.equal(registered.get("mtrol.actionHudNextBank").onDown({}), true);
  await fixture.controller.idle();
  assert.equal(fixture.controller.getConfig().activeBank, 0, "] cicla al primer banco");
  assert.equal(registered.get("mtrol.actionHudPrevBank").onDown({}), true);
  await fixture.controller.idle();
  assert.equal(fixture.controller.getConfig().activeBank, 2, "[ cicla al último banco");
  assert.equal(registered.get("mtrol.actionHudToggle").onDown({}), true);
  await fixture.controller.idle();
  assert.equal(fixture.controller.isEnabled(), false);
  assert.equal(registered.get("mtrol.actionHudBank1").onDown({}), false, "con el HUD apagado no consume Alt+1");
});

test("HUD-01 R2 DEC-03: ranura de atributo delega una vez en _onRollAtributo de la hoja (misma ruta que su botón)", async () => {
  const { actor, sheet, service } = createR2Fixture();
  const resolved = service.resolveSlot(actor, { kind: "attribute", attribute: "fuerza" });
  assert.equal(resolved.status, "ready");
  assert.equal(resolved.method, "_onRollAtributo");
  await service.activate(actor, { kind: "attribute", attribute: "fuerza" }, { shiftKey: true });
  assert.deepEqual(sheet.calls.map(call => call.name), ["_onRollAtributo"]);
  const event = sheet.calls[0].event;
  assert.equal(event.currentTarget.dataset.atributo, "fuerza");
  assert.equal(event.currentTarget.closest(".mtrol-dharma-action"), null, "sin Dharma armado no hay control Dharma");
});

test("HUD-01 R2 DEC-03: el tooltip de atributo usa el guard nativo de turno, sin tirar", () => {
  const engine = createEngine({ getActionGuard: () => ({ allowed: false, reason: "No es tu turno.", reactive: false }) });
  const { actor, sheet, service } = createR2Fixture({ engine });
  sheet._onRollAtributo = forbidden("_onRollAtributo");
  const description = service.describe(actor, { kind: "attribute", attribute: "fuerza" });
  assert.equal(description.available, false);
  assert.match(description.fields.find(entry => entry.id === "availability").value, /No es tu turno/);
  assert.equal(description.fields.find(entry => entry.id === "formula").value, "1d10 + 3");
});

test("HUD-01 R2 DEC-06: Preparar y Finalizar turno usan los puntos de entrada nativos existentes", async () => {
  const engine = createEngine({ getTurnContext: () => ({ combat: {}, combatId: "c1", round: 1, actor: { id: "a1", uuid: "Actor.a1" } }) });
  const { actor, sheet, service } = createR2Fixture({ engine });
  await service.activate(actor, { kind: "utility", utility: "prepare-turn" });
  assert.deepEqual(sheet.calls.map(call => call.name), ["_onPrepareTurn"]);
  const result = await service.activate(actor, { kind: "utility", utility: "end-turn" });
  assert.deepEqual(result, { combatId: "c1", advanced: true });
  assert.equal(engine.calls.filter(call => call.name === "endTurn").length, 1, "misma función que el botón Finalizar turno del tracker");
  const description = service.describe(actor, { kind: "utility", utility: "end-turn" });
  assert.equal(description.available, true);
});

test("HUD-01 R2 DEC-06: Finalizar turno fuera del turno propio no llama al motor", async () => {
  const outOfCombat = createR2Fixture({ engine: createEngine({ getTurnContext: () => ({ combat: null, actor: null }) }) });
  assert.equal(await outOfCombat.service.activate(outOfCombat.actor, { kind: "utility", utility: "end-turn" }), false);
  assert.equal(outOfCombat.engine.calls.filter(call => call.name === "endTurn").length, 0);
  assert.match(outOfCombat.notify.list.at(-1)[1], /combate/);
  const otherTurn = createR2Fixture({ engine: createEngine({ getTurnContext: () => ({ combat: {}, actor: { id: "b2", uuid: "Actor.b2" } }) }) });
  assert.equal(await otherTurn.service.activate(otherTurn.actor, { kind: "utility", utility: "end-turn" }), false);
  assert.equal(otherTurn.engine.calls.filter(call => call.name === "endTurn").length, 0);
  assert.equal(otherTurn.service.describe(otherTurn.actor, { kind: "utility", utility: "end-turn" }).available, false);
});

test("HUD-01 R2 DEC-06/08: Quemar Dharma arma la siguiente ranura y reutiliza _onPrepareDharma + el handler nativo", async () => {
  const { controller, sheet, assign } = createR2Fixture();
  await assign(0, 0, { kind: "utility", utility: "burn-dharma" });
  await assign(0, 1, { kind: "item", itemId: "comp1" });
  assert.equal(await controller.activateSlot(0), true);
  assert.equal(controller.isDharmaArmed(), true);
  assert.equal(controller.buildContext().dharmaArmed, true);
  assert.equal(sheet.calls.length, 0, "armar no ejecuta nada");
  await controller.activateSlot(1);
  assert.deepEqual(sheet.calls.map(call => call.name), ["_onPrepareDharma", "_onCompetenciaRoll"]);
  const [prepareCall, rollCall] = sheet.calls;
  const dharmaControl = prepareCall.event.currentTarget.closest(".mtrol-dharma-action");
  assert.equal(dharmaControl.dataset.mtrolActionKey, "item:comp1", "misma clave de acción que la hoja");
  assert.equal(dharmaControl.dataset.mtrolFormula, "1d10 + @atributos.fuerza", "fórmula de la vista nativa");
  assert.equal(rollCall.event.currentTarget.closest(".mtrol-dharma-action"), dharmaControl);
  assert.equal(rollCall.event.currentTarget.dataset.itemId, "comp1");
  assert.equal(controller.isDharmaArmed(), false, "se desarma tras el intento");
  await controller.activateSlot(1);
  assert.equal(sheet.calls.at(-1).event.currentTarget.closest(".mtrol-dharma-action"), null);
});

test("HUD-01 R2 DEC-08: el gasto preparado por el selector nativo llega al handler de ejecución", async () => {
  const { actor, sheet, service } = createR2Fixture();
  let received = null;
  sheet._onCompetenciaRoll = async event => { sheet.calls.push({ name: "_onCompetenciaRoll", event }); received = sheet._getPreparedDharmaSpend(event); return true; };
  await service.activate(actor, { kind: "item", itemId: "comp1" }, { dharma: true });
  assert.deepEqual(received, { cost: 1, formula: "1d10 + @atributos.fuerza", selectedDice: ["d0"] });
  assert.ok(sheet._mtrolPreparedDharmaSpends instanceof Map, "estado transitorio de la hoja inicializado si la hoja no fue renderizada");
});

test("HUD-01 R2 DEC-08: atributo con Dharma usa la fórmula de la hoja y _onRollAtributo", async () => {
  const { actor, sheet, service } = createR2Fixture();
  await service.activate(actor, { kind: "attribute", attribute: "fuerza" }, { dharma: true });
  assert.deepEqual(sheet.calls.map(call => call.name), ["_onPrepareDharma", "_onRollAtributo"]);
  const control = sheet.calls[0].event.currentTarget.closest(".mtrol-dharma-action");
  assert.equal(control.dataset.mtrolActionKey, "attribute:fuerza");
  assert.equal(control.dataset.mtrolFormula, "1d10 + 3");
});

test("HUD-01 R2 DEC-08: Dharma cancelado o acción no elegible no ejecuta la acción", async () => {
  const cancelled = createR2Fixture();
  cancelled.sheet.selectDharma = async () => null;
  assert.equal(await cancelled.service.activate(cancelled.actor, { kind: "item", itemId: "comp1" }, { dharma: true }), false);
  assert.deepEqual(cancelled.sheet.calls.map(call => call.name), ["_onPrepareDharma"]);

  const potion = createItem({ id: "pot1", type: "objeto", name: "Poción", system: Object.freeze({ tipoObjeto: "consumible" }) });
  const notEligible = createR2Fixture({ items: [potion] });
  assert.equal(await notEligible.service.activate(notEligible.actor, { kind: "item", itemId: "pot1" }, { dharma: true }), false);
  assert.equal(notEligible.sheet.calls.length, 0);
  assert.match(notEligible.notify.list.at(-1)[1], /Dharma/);

  const special = createR2Fixture({ engine: createEngine({ findSpecialAbilitySlotForItem: () => ({ slot: 1, label: "Habilidad Especial I" }) }) });
  assert.equal(await special.service.activate(special.actor, { kind: "item", itemId: "comp1" }, { dharma: true }), false);
  assert.equal(special.sheet.calls.length, 0, "el slot especial de la hoja no tiene control Dharma");

  const noDice = createR2Fixture({ engine: createEngine({ prepareExecutableItemData: () => ({ mtrolRollFormula: "5", mtrolDharmaEligible: false, mtrolActionAvailable: true }) }) });
  assert.equal(await noDice.service.activate(noDice.actor, { kind: "item", itemId: "comp1" }, { dharma: true }), false);
  assert.equal(noDice.sheet.calls.length, 0);
});

test("HUD-01 R2 guardrail: la fórmula de atributo (vía preparación común API-01) y las claves Dharma replican la plantilla de la hoja", () => {
  const template = source("templates/actors/personaje-sheet.html");
  for (const attribute of model.ACTION_HUD_ATTRIBUTES) {
    assert.ok(template.includes(`data-mtrol-action-key="attribute:${attribute}" data-mtrol-formula="1d10 + {{system.atributos.${attribute}}}"`), attribute);
  }
  assert.match(template, /data-mtrol-action-key="item:\{\{this\.id\}\}"\s+data-mtrol-formula="\{\{this\.mtrolRollFormula\}\}"/);
  const sheet = source("scripts/sheets/actors/personaje-sheet.js");
  assert.match(sheet, /_getDharmaActionControl\(event\) \{\s*return event\?\.currentTarget\?\.closest\?\.\("\.mtrol-dharma-action"\)/);
  assert.match(sheet, /this\._mtrolPreparedDharmaSpends = new Map\(\)/);
  // API-01 (Dirección 19/12): la hoja ya no replica el literal; consume la preparación pura común,
  // cuya fórmula base de atributo es la misma que la plantilla (`1d10 + {{system.atributos.X}}`).
  assert.match(sheet, /const formula = prepareActionEvaluation\(\{ actor: this\.actor, attribute: attr \}\)\.formula\.effective;/);
  assert.match(source("scripts/actions/action-evaluation.js"), /baseFormula = `1d10 \+ \$\{value\}`;/);
  assert.match(sheet, /selectDharmaSpendForRoll\(\{/);
});

test("HUD-01 R2 guardrail: Finalizar turno es el mismo endTurn que usa el botón del tracker", () => {
  const tracker = source("scripts/combat/turn-tracker-adapter.js");
  assert.match(tracker, /runControl\(button, api\.endTurn\)/);
  assert.match(source("scripts/combat/turn-system.js"), /export async function endTurn\(\)/);
  const engine = source("scripts/ui/hud/action-hud-engine.js");
  assert.match(engine, /\bendTurn\b/);
  assert.match(engine, /\bgetActionGuard\b/);
});
