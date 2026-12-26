// HUD Astrolabio · Fase 2 (presentación). Matriz RED/GREEN del plan PLAN-FASE-2 §4:
// T6c/T6d/T6e (proyección `structured`, AST-04), T4d-motor, T8 (escapado), T9 (render sin efectos),
// T10 (guards intactos), T11 (paridad clic/tecla), T12/T12b (una superposición), T17–T17e (rótulos AST-05),
// T18/T19 (bancos y aislamiento), T28/T28c (accesibilidad estructural e hit-testing lógico), T29 parcial
// (geometría del marcado), T33/T34 (contextmenu, DnD), T37 (iconos de utilidades), T7d (SVG por instancia)
// y DEC-F2-02 (Dharma de la ranura existente: bloqueo seguro de la ventana concurrente A-R4-02).
// Las plantillas se renderizan con Handlebars real (devDependency aislada en tools/visual/astrolabio, DEC-F2-01).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const ROOT = new URL("../", import.meta.url);
const source = path => readFileSync(new URL(path, ROOT), "utf8");

function loadHandlebars() {
  try {
    return createRequire(new URL("tools/visual/astrolabio/package.json", ROOT))("handlebars");
  } catch (error) {
    throw new Error(`Falta handlebars para las pruebas de plantilla: ejecutá «npm ci --prefix tools/visual/astrolabio» (${error.message})`);
  }
}
const Handlebars = loadHandlebars();

const storage = await import("../scripts/ui/hud/action-hud-storage.js");
const actions = await import("../scripts/ui/hud/action-hud-actions.js");
const controllerModule = await import("../scripts/ui/hud/action-hud-controller.js");
const model = await import("../scripts/ui/hud/action-hud-model.js");
const gauges = await import("../scripts/ui/hud/astrolabio/astrolabio-gauges.js");
const { ASTROLABIO_GEOMETRY } = await import("../scripts/ui/hud/astrolabio/astrolabio-geometry.js");

const TEMPLATE = source("templates/apps/action-hud.html");
const render = context => Handlebars.compile(TEMPLATE)(context);

// ---------- dobles ----------
function forbidden(name) {
  return () => { throw new Error(`${name} no debe invocarse durante el render`); };
}

function createUser({ id = "user-a", flags = {} } = {}) {
  const writes = [];
  return {
    id, isGM: false, flags: structuredClone(flags), writes,
    getFlag(scope, key) { return key.split(".").reduce((value, part) => value?.[part], this.flags?.[scope]); },
    async setFlag(scope, key, value) {
      writes.push({ scope, key, value: structuredClone(value) });
      const parts = key.split(".");
      let node = (this.flags[scope] ??= {});
      for (const part of parts.slice(0, -1)) node = (node[part] ??= {});
      node[parts.at(-1)] = structuredClone(value);
      return this;
    }
  };
}

function createSettings() {
  const values = new Map([["mtrol.actionHudEnabled", true]]);
  const writes = [];
  return {
    values, writes,
    register() {},
    get(scope, key) { return values.get(`${scope}.${key}`); },
    async set(scope, key, value) { writes.push({ key, value }); values.set(`${scope}.${key}`, value); return value; }
  };
}

function createItem(id, overrides = {}) {
  return Object.freeze({
    id, uuid: `Actor.a1.Item.${id}`, type: "competencia", name: `Acción ${id}`, img: `icons/${id}.webp`,
    system: Object.freeze({ categoria: "combate", descripcion: "Texto.", cooldown: 3, nivel: 1 }),
    update: forbidden("item.update"), setFlag: forbidden("item.setFlag"),
    ...overrides
  });
}

function createSheet() {
  const calls = [];
  const gates = [];
  const sheet = {
    calls,
    gates,
    _mtrolPreparedDharmaSpends: new Map(),
    // Réplica del orden real de PersonajeSheet: el handler lee el gasto preparado DESPUÉS de sus awaits
    // (selectCompetenceExecutionMode, oposición) y limpia la clave completa en `finally`.
    async _onCompetenciaRoll(event) {
      calls.push({ name: "_onCompetenciaRoll", event });
      await new Promise(resolve => gates.push(resolve));
      const spend = this._getPreparedDharmaSpend(event);
      calls.push({ name: "spend-read", itemId: event.currentTarget.dataset.itemId, spend });
      const key = this._getDharmaActionControl(event)?.dataset?.mtrolActionKey;
      if (key) this._mtrolPreparedDharmaSpends.delete(key);
      return true;
    },
    async _onRollAtributo(event) { calls.push({ name: "_onRollAtributo", event }); return true; },
    async _onUseConsumable(event) { calls.push({ name: "_onUseConsumable", event }); return true; },
    async _onPrepareTurn(event) { calls.push({ name: "_onPrepareTurn", event }); return true; },
    selectors: [],
    async _onPrepareDharma(event) {
      calls.push({ name: "_onPrepareDharma", event });
      const control = this._getDharmaActionControl(event);
      const actionKey = control?.dataset?.mtrolActionKey;
      if (!actionKey || event.currentTarget.disabled) return;
      this._updatePreparedDharmaState(actionKey, null);
      const context = await new Promise(resolve => this.selectors.push(resolve));
      this._updatePreparedDharmaState(actionKey, context);
    },
    _getDharmaActionControl(event) { return event?.currentTarget?.closest?.(".mtrol-dharma-action") ?? null; },
    _getPreparedDharmaSpend(event) {
      const key = this._getDharmaActionControl(event)?.dataset?.mtrolActionKey;
      return key ? this._mtrolPreparedDharmaSpends.get(key) ?? null : null;
    },
    _updatePreparedDharmaState(actionKey, context = null) {
      if (context) this._mtrolPreparedDharmaSpends.set(actionKey, context);
      else this._mtrolPreparedDharmaSpends.delete(actionKey);
    }
  };
  return sheet;
}

function createActor({ id = "a1", items = [createItem("comp1"), createItem("comp2")], classId = "guerrero", name = "Aria", vitales } = {}) {
  const list = [...items];
  return {
    id, uuid: `Actor.${id}`, type: "personaje", name, img: "portraits/aria.webp", isOwner: true,
    system: {
      identidad: { classId }, atributos: { fuerza: 3 }, recursos: { dharma: 2 },
      vitales: vitales ?? { hp: { value: 84, max: 100 }, mp: { value: 62, max: 90 } }
    },
    items: Object.assign(list, { get: itemId => list.find(item => item.id === itemId) ?? null }),
    update: forbidden("actor.update"), setFlag: forbidden("actor.setFlag"),
    sheet: null
  };
}

function makeRead({ cooldown = null, availability = { allowed: true, reasonCode: null, humanReason: null } } = {}) {
  return {
    formula: { effective: "1d10 + @atributos.fuerza", resolved: "1d10 + 3" },
    bonuses: { known: [], conditional: [], knownTotal: 0 },
    costs: { mp: { total: 4 }, hp: { total: 0 } },
    damage: { formula: "2d6", resolved: "2d6", nature: "physical" },
    restrictions: [],
    availability,
    cooldown,
    dharma: { eligible: true, actionKey: "item:comp1", previewFormula: "1d10 + 3" }
  };
}

function createEngine({ reads = {}, describeAction } = {}) {
  const calls = [];
  const spy = (name, impl) => (...args) => { calls.push({ name, args }); return impl(...args); };
  return {
    calls,
    getSheet: spy("getSheet", actor => actor.sheet),
    prepareExecutableItemData: spy("prepareExecutableItemData", () => ({
      mtrolRollFormula: "1d10 + @atributos.fuerza", mtrolMpCost: 4, mtrolRoleLabel: "Ofensiva",
      mtrolActionAvailable: true, mtrolDharmaEligible: true
    })),
    getTurnContext: spy("getTurnContext", () => ({ combatId: "c1", round: 3 })),
    getItemCooldownStatus: spy("getItemCooldownStatus", () => ({ configured: 3, available: true, roundsRemaining: 0 })),
    getActionDefinition: spy("getActionDefinition", () => ({ requiresOpposition: false, capabilities: [] })),
    getDamageFormula: spy("getDamageFormula", () => "2d6"),
    findSpecialAbilitySlotForItem: spy("findSpecialAbilitySlotForItem", () => null),
    classifyCombatActionNature: spy("classifyCombatActionNature", () => "physical"),
    getActionGuard: spy("getActionGuard", () => ({ allowed: true, reason: null, reactive: false })),
    getPrepareGuard: spy("getPrepareGuard", () => ({ allowed: true, reason: null })),
    getTargetToken: spy("getTargetToken", () => null),
    describeAction: describeAction ?? spy("describeAction", input => {
      const key = input.item?.id ?? `attr:${input.attribute}`;
      return reads[key] ?? makeRead();
    }),
    endTurn: forbidden("engine.endTurn")
  };
}

function createFixture({ actor = createActor(), engine = createEngine(), user = createUser(), flags = null } = {}) {
  if (flags) user.flags = structuredClone(flags);
  const settings = createSettings();
  const notes = [];
  const notify = { warn: message => notes.push(["warn", message]), info: message => notes.push(["info", message]) };
  // Copia mutable del servicio real: los tests espían `activate` sin tocar la implementación.
  const service = { ...actions.createActionHudService({ engine, notify, user }) };
  const app = { rendered: true, renders: 0, render() { this.renders += 1; }, close() {}, refreshTooltip() {} };
  const controller = controllerModule.createActionHudController({
    user, settings, service, resolveActor: () => actor, createApp: () => app, notify
  });
  controller.refresh();
  const assign = (bank, index, descriptor) => controller.assignFromDrop(bank, index, JSON.stringify({ type: "MtrolHudAction", descriptor }));
  return { actor, engine, user, settings, notes, service, app, controller, assign };
}

const COOLDOWN_READ = makeRead({
  cooldown: { configured: 3, roundsRemaining: 2, availableAtRound: 6, available: false },
  availability: { allowed: false, reasonCode: "COOLDOWN", humanReason: "En enfriamiento: 2 rondas." }
});
const NO_COOLDOWN_LOCK_READ = makeRead({ availability: { allowed: false, reasonCode: "TARGET_REQUIRED", humanReason: "Necesitás un objetivo." } });

// =========================
// T6c · T6d · T6e · T4d-motor (AST-04)
// =========================
test("T6c · structured.cooldown es la proyección exacta del mismo read de describeAction; overlay = resolveSlotOverlay", async () => {
  const engine = createEngine({ reads: { comp1: COOLDOWN_READ } });
  const { service, actor, controller, assign } = createFixture({ engine });
  await assign(0, 0, { kind: "item", itemId: "comp1" });
  const before = engine.calls.filter(call => call.name === "describeAction").length;
  const description = service.describe(actor, { kind: "item", itemId: "comp1" });
  assert.equal(engine.calls.filter(call => call.name === "describeAction").length - before, 1, "una sola lectura del motor por describe()");
  assert.deepEqual(description.structured.cooldown, {
    configured: COOLDOWN_READ.cooldown.configured,
    roundsRemaining: COOLDOWN_READ.cooldown.roundsRemaining,
    available: COOLDOWN_READ.cooldown.available,
    humanReason: COOLDOWN_READ.availability.humanReason
  });
  assert.deepEqual(description.structured.availability, { allowed: false, humanReason: "En enfriamiento: 2 rondas." });
  assert.ok(Object.isFrozen(description.structured) && Object.isFrozen(description.structured.cooldown));

  const slot = controller.buildContext().slots[0];
  const expected = gauges.resolveSlotOverlay({ empty: false, cooldown: description.structured.cooldown, availability: description.structured.availability });
  assert.equal(slot.astro.overlay, expected.kind);
  assert.equal(slot.astro.overlay, "cooldown");
  assert.equal(slot.astro.arc, gauges.cooldownDashOffset(COOLDOWN_READ.cooldown));
  assert.equal(slot.astro.arc, 46.08);
  assert.equal(slot.astro.counter, 2, "contador = dato real del motor, no el ejemplo fijo de la maqueta");
});

test("T6d · `fields`, disponibilidad y motivo del tooltip no cambian: `structured` es aditivo", () => {
  const engine = createEngine({ reads: { comp1: COOLDOWN_READ } });
  const { service, actor } = createFixture({ engine });
  const description = service.describe(actor, { kind: "item", itemId: "comp1" });
  const { structured, ...rest } = description;
  assert.ok(structured);
  // Snapshot tomado del `describe()` de #23 (4fbdd77) con este mismo read (sin `structured`).
  assert.equal(createHash("sha256").update(JSON.stringify(rest)).digest("hex"), T6D_SNAPSHOT_SHA256);
});

test("T6e · availability sin cooldown → structured.cooldown=null; candado sin arco con humanReason; sin read → unavailableReason", async () => {
  const engine = createEngine({ reads: { comp1: NO_COOLDOWN_LOCK_READ } });
  const { service, actor, controller, assign } = createFixture({ engine });
  await assign(0, 0, { kind: "item", itemId: "comp1" });
  const description = service.describe(actor, { kind: "item", itemId: "comp1" });
  assert.equal(description.structured.cooldown, null);
  assert.deepEqual(description.structured.availability, { allowed: false, humanReason: "Necesitás un objetivo." });
  const slot = controller.buildContext().slots[0];
  assert.deepEqual([slot.astro.overlay, slot.astro.arc, slot.astro.counter, slot.astro.reason], ["lock", null, null, "Necesitás un objetivo."]);

  // Ruta sin lectura del motor (utilidad): cooldown null, motivo = description.unavailableReason.
  const utility = service.describe(actor, { kind: "utility", utility: "prepare-turn" });
  assert.equal(utility.structured.cooldown, null);
  assert.equal(utility.structured.availability.allowed, utility.available);
  assert.equal(utility.structured.availability.humanReason, utility.unavailableReason ?? null);
});

test("T4d-motor · el override visual no cambia structured, fields, overlay ni los argumentos de service.activate", async () => {
  const snapshots = [];
  for (const theme of ["auto", "physical", "magical", "hybrid"]) {
    const engine = createEngine({ reads: { comp1: COOLDOWN_READ, comp2: makeRead() } });
    const actor = createActor();
    actor.sheet = createSheet();
    const fixture = createFixture({ engine, actor });
    await fixture.assign(0, 0, { kind: "item", itemId: "comp1" });
    await fixture.assign(0, 1, { kind: "item", itemId: "comp2" });
    await fixture.controller.setTheme(theme);
    const activations = [];
    const original = fixture.service.activate;
    fixture.service.activate = (...args) => { activations.push(structuredClone({ descriptor: args[1], options: args[2] })); return Promise.resolve(true); };
    const context = fixture.controller.buildContext();
    await fixture.controller.activateSlot(1);
    fixture.service.activate = original;
    snapshots.push({
      family: context.astrolabio.family,
      data: JSON.stringify({
        slots: context.slots.map(slot => ({ structured: slot.structured ?? null, astro: slot.astro, available: slot.available ?? null })),
        fields: fixture.service.describe(actor, { kind: "item", itemId: "comp1" }).fields,
        activations
      })
    });
  }
  assert.deepEqual(snapshots.map(entry => entry.family), ["carmesi", "carmesi", "violeta", "esmeralda"]);
  for (const entry of snapshots.slice(1)) assert.equal(entry.data, snapshots[0].data);
});

// =========================
// T8 · T9 · T10 · T11 · T12 · T12b · T29 parcial
// =========================
test("T8 · nombres de actor, acción y rótulos con HTML salen escapados; sin {{{ }}} ni innerHTML con datos", async () => {
  const hostile = "<img src=x onerror=alert(1)>";
  const actor = createActor({ name: hostile, items: [createItem("comp1", { name: hostile })] });
  const { controller, assign } = createFixture({ actor });
  await assign(0, 0, { kind: "item", itemId: "comp1" });
  await controller.renameBank(1, hostile.slice(0, 24));
  const html = render(controller.buildContext());
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src&#x3D;x onerror&#x3D;alert\(1\)&gt;/);
  assert.doesNotMatch(TEMPLATE, /\{\{\{/);
  for (const file of ["scripts/ui/hud/action-hud-app.js", "scripts/ui/hud/action-hud-controller.js"]) {
    assert.doesNotMatch(source(file), /\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/, file);
  }
});

test("T9 · construir el contexto y renderizar no ejecuta, no escribe, no tira dados ni prepara Dharma", async () => {
  const engine = createEngine({ reads: { comp1: COOLDOWN_READ } });
  const actor = createActor();
  actor.sheet = new Proxy({}, { get: (_, key) => (typeof key === "string" && key.startsWith("_") ? forbidden(`sheet.${key}`) : undefined) });
  const fixture = createFixture({ engine, actor });
  await fixture.assign(0, 0, { kind: "item", itemId: "comp1" });
  await fixture.assign(0, 1, { kind: "utility", utility: "burn-dharma" });
  await fixture.assign(0, 2, { kind: "attribute", attribute: "fuerza" });
  const userWrites = fixture.user.writes.length;
  engine.calls.length = 0;
  fixture.controller.toggleConfigMode(true);
  const html = render(fixture.controller.buildContext());
  assert.ok(html.includes("mtrol-astrolabio"));
  assert.equal(fixture.user.writes.length, userWrites, "sin escrituras de preferencias");
  assert.equal(fixture.settings.writes.length, 0);
  assert.equal(fixture.notes.length, 0, "sin notificaciones");
  assert.equal(fixture.controller.isDharmaArmed(), false);
  const allowed = new Set(["describeAction", "prepareExecutableItemData", "getActionDefinition", "findSpecialAbilitySlotForItem",
    "getTargetToken", "getTurnContext", "getItemCooldownStatus", "getDamageFormula", "classifyCombatActionNature",
    "getActionGuard", "getPrepareGuard"]);
  assert.deepEqual(engine.calls.filter(call => !allowed.has(call.name)).map(call => call.name), [], "solo lecturas del motor");
});

test("T10 · guards existentes intactos: key-guard y keybindings sin cambios respecto de #15/#23", () => {
  const digest = path => createHash("sha256").update(source(path)).digest("hex");
  assert.equal(digest("scripts/ui/hud/action-hud-key-guard.js"), T10_KEY_GUARD_SHA256);
  assert.equal(digest("scripts/ui/hud/action-hud-keybindings.js"), T10_KEYBINDINGS_SHA256);
  assert.equal(digest("scripts/ui/hud/action-hud-engine.js"), T10_ENGINE_SHA256);
});

test("T11 · clic y tecla llegan al mismo service.activate con los mismos argumentos", async () => {
  const fixture = createFixture();
  await fixture.assign(0, 3, { kind: "item", itemId: "comp1" });
  const activations = [];
  fixture.service.activate = (...args) => { activations.push(structuredClone({ actor: args[0].id, descriptor: args[1], options: args[2] })); return Promise.resolve(true); };
  await fixture.controller.activateSlot(3, { shiftKey: false });      // clic (MtrolActionHudApp.#onActivateSlot)
  assert.equal(fixture.controller.handleSlotKey(3), true);           // tecla 4 (DEC-07)
  await fixture.controller.idle();
  assert.equal(activations.length, 2);
  assert.deepEqual(activations[0], activations[1]);
  const html = render(fixture.controller.buildContext());
  const slot = html.match(/<li[^>]*data-slot-index="3"[\s\S]*?<\/li>/)[0];
  assert.match(slot, /data-action="activateSlot"/, "el botón de la ranura usa la acción existente");
});

function slotBlocks(html) {
  return [...html.matchAll(/<li class="mtrol-action-hud__slot[\s\S]*?<\/li>/g)].map(match => match[0]);
}

test("T12 · T12b · una sola superposición por ranura: vacío «+», limpia, candado o arco+contador (nunca dos)", async () => {
  const engine = createEngine({ reads: { comp1: COOLDOWN_READ, comp2: NO_COOLDOWN_LOCK_READ, comp3: makeRead() } });
  const actor = createActor({ items: [createItem("comp1"), createItem("comp2"), createItem("comp3"), createItem("comp4")] });
  const { controller, assign } = createFixture({ engine, actor });
  await assign(0, 0, { kind: "item", itemId: "comp1" });
  await assign(0, 1, { kind: "item", itemId: "comp2" });
  await assign(0, 2, { kind: "item", itemId: "comp3" });
  await assign(0, 3, { kind: "item", itemId: "comp4" });
  actor.items.splice(3, 1); // el ítem de la ranura 4 se elimina del personaje
  const blocks = slotBlocks(render(controller.buildContext()));
  assert.equal(blocks.length, 10);
  const kinds = blocks.map(block => ({
    empty: /overlay--empty/.test(block),
    lock: /mtrol-astrolabio__lock/.test(block),
    cooldown: /mtrol-astrolabio__cooldown/.test(block),
    counter: (block.match(/<b class="mtrol-astrolabio__counter"[^>]*>([^<]*)<\/b>/) ?? [])[1] ?? null
  }));
  assert.deepEqual(kinds[0], { empty: false, lock: false, cooldown: true, counter: "2" });
  assert.match(blocks[0], /data-arc="46.08"/);
  assert.deepEqual(kinds[1], { empty: false, lock: true, cooldown: false, counter: null });
  assert.deepEqual(kinds[2], { empty: false, lock: false, cooldown: false, counter: null });
  assert.deepEqual(kinds[3], { empty: false, lock: true, cooldown: false, counter: null }, "ítem ausente: candado");
  for (const entry of kinds.slice(4)) assert.deepEqual(entry, { empty: true, lock: false, cooldown: false, counter: null });
  for (const entry of kinds) assert.ok([entry.empty, entry.lock, entry.cooldown].filter(Boolean).length <= 1);
  // Estados en texto para lector de pantalla.
  assert.match(blocks[0], /aria-label="[^"]*En enfriamiento: 2 rondas restantes"/);
  assert.match(blocks[1], /aria-label="[^"]*No disponible: Necesitás un objetivo\."/);
});

test("T29 (parcial) · el marcado ubica cada pieza con la geometría exacta y z-index = orden de pintura", async () => {
  const { controller } = createFixture();
  const html = render(controller.buildContext());
  const placed = [...html.matchAll(/style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px;z-index:(\d+)"/g)]
    .map(match => match.slice(1).map(Number))
    .sort((a, b) => a[4] - b[4]);
  const expected = ASTROLABIO_GEOMETRY.map((entry, index) => [entry.x, entry.y, entry.w, entry.h, index + 1]);
  // neutral = sin gema (D-05): el actor guerrero tiene gema; todas las piezas presentes exactamente una vez.
  assert.deepEqual(placed, expected);
});

// =========================
// T17 · T17b–e (AST-05) · T18 · T19
// =========================
test("T17 · sin rótulo → default por índice (Combate/Competencias/Utilidades); con rótulo → escapado y truncado a 24", () => {
  const config = model.createDefaultActionHudConfig();
  assert.deepEqual(config.banks.map(bank => bank.labelSource), ["default", "default", "default"]);
  assert.deepEqual(config.banks.map((bank, index) => model.bankDisplayLabel(bank, index)), ["Combate", "Competencias", "Utilidades"]);
  const long = model.renameBank(config, 2, "x".repeat(40));
  assert.equal(model.bankDisplayLabel(long.banks[2], 2).length, 24);
});

test("T17b · rótulo histórico «Banco 1» persistido por #15 se preserva como custom", () => {
  const config = model.normalizeActionHudConfig({ banks: [{ label: "Banco 1", slots: [] }] });
  assert.equal(config.banks[0].labelSource, "custom");
  assert.equal(model.bankDisplayLabel(config.banks[0], 0), "Banco 1");
  assert.equal(model.bankDisplayLabel(config.banks[1], 1), "Competencias");
});

test("T17c · rótulo explícito igual al default se preserva como custom", () => {
  const config = model.renameBank(model.createDefaultActionHudConfig(), 0, "Combate");
  assert.equal(config.banks[0].labelSource, "custom");
  assert.equal(model.persistedBankLabel(config.banks[0]), "Combate");
});

test("T17d · Restablecer nombre → null/default, sin tocar ranuras ni tema; renombrar vacío equivale", () => {
  let config = model.setSlot(model.createDefaultActionHudConfig(), 1, 4, { kind: "item", itemId: "x1" });
  config = model.setThemeOverride(model.renameBank(config, 1, "Magia"), "hybrid");
  const reset = model.resetBankLabel(config, 1);
  assert.equal(reset.banks[1].labelSource, "default");
  assert.equal(model.persistedBankLabel(reset.banks[1]), null);
  assert.equal(model.bankDisplayLabel(reset.banks[1], 1), "Competencias");
  assert.deepEqual(reset.banks[1].slots, config.banks[1].slots);
  assert.equal(reset.theme, "hybrid");
  assert.equal(model.renameBank(config, 1, "   ").banks[1].labelSource, "default");
  assert.throws(() => model.resetBankLabel(config, 3), RangeError);
});

test("T17e · ida y vuelta de storage: null sigue siendo null; custom se conserva; Restablecer accesible desde el controlador", async () => {
  const fixture = createFixture();
  await fixture.assign(0, 0, { kind: "item", itemId: "comp1" });
  let written = fixture.user.writes.at(-1).value;
  assert.deepEqual(written.banks.map(bank => bank.label), [null, null, null]);
  await fixture.controller.renameBank(2, "Banco 3");
  written = fixture.user.writes.at(-1).value;
  assert.deepEqual(written.banks.map(bank => bank.label), [null, null, "Banco 3"]);
  const reread = storage.readActionHudActorConfig(fixture.user, "a1");
  assert.deepEqual(reread.banks.map(bank => bank.labelSource), ["default", "default", "custom"]);
  await fixture.controller.resetBankLabel(2);
  assert.deepEqual(fixture.user.writes.at(-1).value.banks.map(bank => bank.label), [null, null, null]);
  assert.deepEqual(fixture.user.writes.at(-1).value.banks[0].slots[0], { kind: "item", itemId: "comp1" });
  // Comando accesible por banco en el panel de ajustes.
  fixture.controller.toggleConfigMode(true);
  await fixture.controller.renameBank(0, "Ataques");
  const html = render(fixture.controller.buildContext());
  const resets = [...html.matchAll(/<button[^>]*data-action="resetBankLabel"[^>]*>/g)].map(match => match[0]);
  assert.equal(resets.length, 3);
  assert.match(resets[0], /aria-label="Restablecer nombre del banco 1"/);
  assert.doesNotMatch(resets[0], /disabled/);
  assert.match(resets[1], /disabled/, "sin rótulo propio no hay nada que restablecer");
});

test("T18 · cualquier descriptor admitido en cualquier banco (sin filtro por pestaña)", async () => {
  const fixture = createFixture();
  for (const bank of [0, 1, 2]) {
    await fixture.assign(bank, 0, { kind: "item", itemId: "comp1" });
    await fixture.assign(bank, 1, { kind: "attribute", attribute: "fuerza" });
    await fixture.assign(bank, 2, { kind: "utility", utility: "end-turn" });
  }
  const config = storage.readActionHudActorConfig(fixture.user, "a1");
  for (const bank of config.banks) assert.deepEqual(bank.slots.slice(0, 3).map(slot => slot.kind), ["item", "attribute", "utility"]);
});

test("T19 · aislamiento: rótulos y ranuras del actor A no afectan al actor B ni a otro usuario", async () => {
  const user = createUser();
  const a = createFixture({ user, actor: createActor({ id: "a1" }) });
  await a.controller.renameBank(0, "Solo A");
  await a.assign(0, 0, { kind: "item", itemId: "comp1" });
  const b = createFixture({ user, actor: createActor({ id: "b2" }) });
  const contextB = b.controller.buildContext();
  assert.equal(contextB.banks[0].label, "Combate");
  assert.equal(contextB.slots[0].empty, true);
  const other = createFixture({ user: createUser({ id: "user-b" }), actor: createActor({ id: "a1" }) });
  assert.equal(other.controller.buildContext().banks[0].label, "Combate");
});

// =========================
// T28 · T28c (estructura y geometría) · T33 · T34 · T37
// =========================
test("T28 · controles accesibles: nombre, aria-pressed/expanded/controls, orden de Tab pestañas → ranuras → ajustes → visibilidad", async () => {
  const fixture = createFixture();
  await fixture.assign(0, 0, { kind: "item", itemId: "comp1" });
  let html = render(fixture.controller.buildContext());
  const buttons = [...html.matchAll(/<button\b[^>]*>/g)].map(match => match[0]);
  for (const button of buttons) assert.match(button, /aria-label="[^"]+"/, button);
  const order = buttons.map(button => (button.match(/data-action="(\w+)"/) ?? [])[1]);
  assert.deepEqual(order, ["selectBank", "selectBank", "selectBank", ...Array(10).fill("activateSlot"), "toggleConfig", "hideHud"]);
  assert.match(buttons[0], /aria-pressed="true"/);
  assert.match(buttons[1], /aria-pressed="false"/);
  assert.match(buttons[13], /aria-expanded="false"/);
  assert.match(buttons[13], /aria-controls="mtrol-action-hud-config"/);
  assert.doesNotMatch(html, /tabindex="[1-9]/, "sin tabindex positivo");
  assert.match(html, /role="region" aria-label="MT Action HUD: Aria"/);
  assert.match(html, /aria-label="Vida 84 \/ 100"/);
  assert.match(html, /aria-label="Maná 62 \/ 90"/);
  fixture.controller.toggleConfigMode(true);
  html = render(fixture.controller.buildContext());
  assert.match(html, /id="mtrol-action-hud-config"/);
  assert.match(html, /data-action="toggleConfig" aria-pressed="true" aria-expanded="true"/);
  assert.match(html, /mtrol-action-hud__config-close" data-action="toggleConfig"[^>]*aria-label="Cerrar ajustes \(Escape\)"/);
  const css = source("styles/ui/action-hud-astrolabio.css");
  assert.match(css, /button:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(source("scripts/ui/hud/action-hud-app.js"), /event\.key !== "Escape"/);
});

test("T28c (lógico) · cajas de los controles a 0,5 / 1 / 1,3: sin solape salvo el borde de 2 px entre ranuras de geometria.json", () => {
  const interactive = ASTROLABIO_GEOMETRY.filter(entry => ["slot", "control"].includes(entry.pieza) || entry.pieza.startsWith("tab"));
  for (const scale of [0.5, 1, 1.3]) {
    const boxes = interactive.map(entry => ({ ...entry, x: entry.x * scale, y: entry.y * scale, w: entry.w * scale, h: entry.h * scale }));
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (overlapX > 0 && overlapY > 0) {
          // Única superposición permitida: ranuras contiguas (paso 78 con ancho 80), resuelta por z-index (la de la derecha).
          assert.equal(a.pieza, "slot");
          assert.equal(b.pieza, "slot");
          assert.ok(Math.abs(overlapX - 2 * scale) < 1e-9, `${scale}: ${overlapX}`);
        }
      }
    }
  }
});

test("T33 · contextmenu sobre ranura fuera de configuración: sin preventDefault ni menú propio", () => {
  const app = source("scripts/ui/hud/action-hud-app.js");
  const handler = app.match(/addEventListener\("contextmenu", event => \{([\s\S]*?)\n {6}\}\);/)[1];
  assert.match(handler, /^\s*if \(!this\.controller\.isConfigMode\(\)\) return;/, "la primera sentencia sale sin efecto fuera de configuración");
  assert.doesNotMatch(TEMPLATE, /oncontextmenu|data-action="[^"]*context/i);
});

test("T34 · DnD paleta→ranura y ranura→ranura usan setSlot/moveSlot existentes", async () => {
  const fixture = createFixture();
  assert.equal(await fixture.controller.assignFromDrop(1, 2, JSON.stringify({ type: "MtrolHudAction", descriptor: { kind: "item", itemId: "comp1" } })), true);
  assert.equal(await fixture.controller.assignFromDrop(1, 7, JSON.stringify({ type: "MtrolHudSlot", bank: 1, index: 2 })), true);
  const config = storage.readActionHudActorConfig(fixture.user, "a1");
  assert.equal(config.banks[1].slots[2], null);
  assert.deepEqual(config.banks[1].slots[7], { kind: "item", itemId: "comp1" });
  await fixture.controller.selectBank(1);
  const html = render(fixture.controller.buildContext());
  assert.match(html, /data-slot-index="7" data-empty="false"\s*draggable="true"/);
});

test("T37 · las utilidades usan el icono de su definición existente (sin rutas nuevas)", async () => {
  const fixture = createFixture();
  await fixture.assign(0, 0, { kind: "utility", utility: "prepare-turn" });
  await fixture.assign(0, 1, { kind: "utility", utility: "burn-dharma" });
  await fixture.assign(0, 2, { kind: "utility", utility: "end-turn" });
  const slots = fixture.controller.buildContext().slots;
  assert.deepEqual(slots.slice(0, 3).map(slot => slot.img), ["icons/svg/clockwork.svg", "icons/svg/fire.svg", "icons/svg/door-exit.svg"]);
});

test("Astrolabio · tema por dominio canónico, override solo visual, barras con describeResourceBar y retrato del actor", async () => {
  const fixture = createFixture({ actor: createActor({ vitales: { hp: { value: 0, max: 0 }, mp: { value: 45, max: 90 } } }) });
  let context = fixture.controller.buildContext();
  assert.equal(context.astrolabio.family, "carmesi");
  assert.match(context.astrolabio.assets.gema, /gema-rubi\.webp$/);
  assert.deepEqual([context.astrolabio.hp.transform, context.astrolabio.hp.text], ["translate(0 306)", "0 / —"]);
  assert.deepEqual([context.astrolabio.mp.transform, context.astrolabio.mp.text], ["translate(0 153)", "45 / 90"]);
  assert.equal(context.astrolabio.portrait, "portraits/aria.webp");
  await fixture.controller.setTheme("magical");
  context = fixture.controller.buildContext();
  assert.equal(context.astrolabio.family, "violeta");
  assert.equal(context.theme, "magical");
  const neutral = createFixture({ actor: createActor({ classId: "desconocida" }) }).controller.buildContext();
  assert.equal(neutral.astrolabio.family, "violeta");
  assert.equal(neutral.astrolabio.hasGem, false, "neutral = violeta sin gema (D-05)");
  assert.doesNotMatch(render(neutral), /gema-/);
  // DEC-F2-02: el medallón es arte inerte, no un control.
  assert.doesNotMatch(render(context), /<button[^>]*medall/i);
});

// =========================
// T7d (SVG por instancia, sin DOM real: el recorrido con Chromium está en tools/visual/astrolabio)
// =========================
test("T7d · dos HUD y renders consecutivos: ids SVG únicos, render obsoleto no toca nodos", async () => {
  globalThis.foundry ??= { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: Base => Base } } };
  const { decorateAstrolabioSvgs } = await import("../scripts/ui/hud/action-hud-app.js");
  const svgText = source("assets/ui/hud/astrolabio/barra-hp.svg");
  const parser = { parseFromString: text => fakeSvgDocument(text) };
  const inserted = [];
  const makeRoot = () => {
    const target = {
      dataset: { astrolabioSvg: "hp", src: "barra-hp.svg", barTransform: "translate(0 49)" },
      isConnected: true,
      ownerDocument: { importNode: node => node },
      replaceChildren(node) { inserted.push(node.text); }
    };
    return { querySelectorAll: () => [target] };
  };
  for (const appId of ["mtrol-action-hud", "mtrol-action-hud-2"]) {
    for (const renderNumber of [1, 2]) {
      assert.equal(await decorateAstrolabioSvgs(makeRoot(), { appId, render: renderNumber, loadSvg: async () => svgText, parser }), true);
    }
  }
  const ids = inserted.flatMap(text => [...text.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  assert.equal(ids.length, 8);
  assert.equal(new Set(ids).size, 8, "ningún id repetido entre HUD ni renders");
  for (const text of inserted) {
    const own = [...text.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
    for (const ref of [...text.matchAll(/url\(#([^)]+)\)/g)].map(match => match[1])) assert.ok(own.includes(ref), `referencia ajena ${ref}`);
  }
  assert.ok(inserted.every(text => text.includes('transform="translate(0 49)"') && !/style="transform/.test(text)));
  // Render obsoleto: no inserta.
  const before = inserted.length;
  assert.equal(await decorateAstrolabioSvgs(makeRoot(), { appId: "x", render: 3, loadSvg: async () => svgText, parser, isCurrent: () => false }), false);
  assert.equal(inserted.length, before);
});

// DOM mínimo para T7d: lo justo que usa decorateAstrolabioSvgs (atributos sobre el texto del SVG).
function fakeSvgDocument(text) {
  const state = { text };
  const element = selectorText => ({
    removeAttribute(name) {
      if (selectorText === "rect") state.text = state.text.replace(/(<rect\b[^>]*?)\s+style="[^"]*"/, "$1");
      else if (selectorText === "svg") state.text = state.text.replace(new RegExp(`(<svg\\b[^>]*?)\\s+${name}="[^"]*"`), "$1");
    },
    setAttribute(name, value) {
      const tag = selectorText === "rect" ? "rect" : "svg";
      state.text = state.text.replace(new RegExp(`<${tag}\\b`), `<${tag} ${name}="${value}"`);
    }
  });
  const svg = {
    nodeName: "svg",
    ...element("svg"),
    querySelectorAll: () => [],
    querySelector: selector => (selector === "clipPath rect" ? element("rect") : null),
    get text() { return state.text; }
  };
  return { documentElement: svg, querySelector: () => null };
}

// =========================
// DEC-F2-02 · Dharma por la ranura existente (A-R4-02)
// =========================
async function dharmaFixture() {
  const actor = createActor();
  actor.sheet = createSheet();
  const fixture = createFixture({ actor, engine: createEngine({ reads: { comp1: makeRead() } }) });
  await fixture.assign(0, 0, { kind: "utility", utility: "burn-dharma" });
  await fixture.assign(0, 1, { kind: "item", itemId: "comp1" });
  await fixture.assign(0, 2, { kind: "item", itemId: "comp1" });
  return { ...fixture, sheet: actor.sheet };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test("DEC-F2-02 · flujo secuencial del BURN_DHARMA existente sin cambios: armar → selector → handler con el gasto", async () => {
  const { controller, sheet } = await dharmaFixture();
  assert.equal(await controller.activateSlot(0), true);
  assert.equal(controller.isDharmaArmed(), true);
  const running = controller.activateSlot(1);
  await tick();
  sheet.selectors.shift()({ cost: 1, selectedDice: ["d10-a"] });
  await tick();
  sheet.gates.shift()();
  await running;
  assert.deepEqual(sheet.calls.filter(call => call.name === "spend-read").map(call => call.spend), [{ cost: 1, selectedDice: ["d10-a"] }]);
  assert.equal(controller.isDharmaArmed(), false);
});

test("DEC-F2-02 · con un Dharma del HUD en curso no se puede armar otro: sin selector tardío ni gasto cruzado (A-R4-02)", async () => {
  const { controller, sheet, notes } = await dharmaFixture();
  await controller.activateSlot(0);
  const first = controller.activateSlot(1);            // selector A abierto
  await tick();
  assert.equal(await controller.activateSlot(0), false, "no se rearma mientras A está en curso");
  assert.equal(controller.isDharmaArmed(), false);
  assert.match(notes.at(-1)[1], /Dharma del HUD en curso/);
  assert.equal(controller.toggleDharma(true), false);
  const second = controller.activateSlot(2);           // sin Dharma: ejecuta sin gasto
  await tick();
  assert.equal(sheet.calls.filter(call => call.name === "_onPrepareDharma").length, 1, "un solo selector");
  sheet.selectors.shift()({ cost: 1, selectedDice: ["A"] });
  await tick();
  sheet.gates.shift()();
  sheet.gates.shift()();
  await Promise.all([first, second]);
  const reads = sheet.calls.filter(call => call.name === "spend-read");
  assert.equal(reads.length, 2);
  // La acción sin Dharma no tiene control Dharma: no lee ni limpia el gasto de A.
  const withDharma = reads.filter(call => call.spend);
  assert.deepEqual(withDharma.map(call => call.spend.selectedDice), [["A"]], "A consume exactamente su gasto");
  // Al terminar A se puede armar de nuevo.
  assert.equal(await controller.activateSlot(0), true);
  assert.equal(controller.isDharmaArmed(), true);
});

// ---------- valores fijados ----------
// T6d: SHA-256 de JSON.stringify(describe() sin `structured`) en #23 4fbdd77 con COOLDOWN_READ.
const T6D_SNAPSHOT_SHA256 = "dc3558acd509427a3882235fa513cdd04d068219f58ce4a7db1a054b17348167";
// T10: SHA-256 de los archivos en #23 4fbdd77 (== #15 2eb8e65 para key-guard y keybindings).
const T10_KEY_GUARD_SHA256 = "715fc3a794e844c8dec6a85789ec53b8a7906714ed6987fbacc459c71735a005";
const T10_KEYBINDINGS_SHA256 = "335d7f6ae8e038ea6284d13e55c3f1f4fdbe5aa11ae10804cb4c9754edc5a404";
const T10_ENGINE_SHA256 = "fa18718c678e404210353cd4472d0134fd8b1393b8f5d52c3a103a9b134ed039";
