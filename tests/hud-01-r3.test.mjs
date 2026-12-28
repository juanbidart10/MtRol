// HUD-01 R3: i18n (HUD-F04), constantes centralizadas (HUD-F03), conflictos de atajos con el
// núcleo documentados (HUD-F07) y accesibilidad. Sin Foundry: dobles mínimos.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const readJson = path => JSON.parse(source(path));

const HUD_SOURCES = Object.freeze([
  "scripts/ui/hud.js",
  "scripts/ui/hud/action-hud-actions.js",
  "scripts/ui/hud/action-hud-app.js",
  "scripts/ui/hud/action-hud-constants.js",
  "scripts/ui/hud/action-hud-controller.js",
  "scripts/ui/hud/action-hud-engine.js",
  "scripts/ui/hud/action-hud-i18n.js",
  "scripts/ui/hud/action-hud-key-guard.js",
  "scripts/ui/hud/action-hud-keybindings.js",
  "scripts/ui/hud/action-hud-model.js",
  "scripts/ui/hud/action-hud-storage.js",
  "scripts/ui/hud/action-hud-theme.js",
  "scripts/ui/hud/action-hud-tooltip.js"
]);
const TEMPLATE = "templates/apps/action-hud.html";
const KEY_PATTERN = /["'`](MTROL\.ActionHud\.[A-Za-z0-9_.]+)["'`]/g;

function flatten(object, prefix = "", out = {}) {
  for (const [key, value] of Object.entries(object ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") flatten(value, path, out);
    else out[path] = value;
  }
  return out;
}

function usedKeys() {
  const keys = new Set();
  for (const file of [...HUD_SOURCES, TEMPLATE]) {
    for (const match of source(file).matchAll(KEY_PATTERN)) keys.add(match[1]);
  }
  return keys;
}

function placeholders(value) {
  return [...String(value).matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
}

function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

// ---------- HUD-F04: i18n ----------
test("HUD-01 R3 F04: toda clave i18n usada por el HUD existe en lang/es.json y lang/en.json", () => {
  const languages = readJson("system.json").languages.map(entry => entry.path).sort();
  assert.deepEqual(languages, ["lang/en.json", "lang/es.json"]);
  const es = flatten(readJson("lang/es.json"));
  const en = flatten(readJson("lang/en.json"));
  const keys = usedKeys();
  assert.ok(keys.size >= 60, `se esperaban las cadenas del HUD como claves (hay ${keys.size})`);
  for (const key of keys) {
    assert.equal(typeof es[key], "string", `falta en es.json: ${key}`);
    assert.ok(es[key].trim(), `vacía en es.json: ${key}`);
    assert.equal(typeof en[key], "string", `falta en en.json: ${key}`);
    assert.ok(en[key].trim(), `vacía en en.json: ${key}`);
    assert.deepEqual(placeholders(en[key]), placeholders(es[key]), `placeholders distintos: ${key}`);
  }
  const hudEs = Object.keys(es).filter(key => key.startsWith("MTROL.ActionHud."));
  assert.deepEqual(hudEs.filter(key => !keys.has(key)), [], "claves huérfanas en es.json");
});

test("HUD-01 R3 F04: la tabla de respaldo en español es idéntica a lang/es.json", async () => {
  const i18n = await import("../scripts/ui/hud/action-hud-i18n.js");
  const es = flatten(readJson("lang/es.json"));
  const hudEs = Object.fromEntries(Object.entries(es).filter(([key]) => key.startsWith("MTROL.ActionHud.")));
  assert.deepEqual({ ...i18n.ACTION_HUD_I18N_FALLBACK }, hudEs);
  assert.ok(Object.isFrozen(i18n.ACTION_HUD_I18N_FALLBACK));
});

test("HUD-01 R3 F04: helper con respaldo seguro sin game.i18n y delegación cuando existe", async () => {
  const i18n = await import("../scripts/ui/hud/action-hud-i18n.js");
  const previous = globalThis.game;
  try {
    delete globalThis.game;
    assert.equal(i18n.hudLocalize("MTROL.ActionHud.Field.Formula"), "Fórmula");
    assert.equal(i18n.hudFormat("MTROL.ActionHud.Warn.NotActiveTurn", { name: "Aria" }), "No es el turno activo de Aria.");
    assert.equal(i18n.hudLocalize("MTROL.ActionHud.NoExiste"), "MTROL.ActionHud.NoExiste");

    const calls = [];
    globalThis.game = {
      i18n: {
        has: key => key !== "MTROL.ActionHud.Field.Damage",
        localize: key => { calls.push(["localize", key]); return `EN:${key}`; },
        format: (key, data) => { calls.push(["format", key, data]); return `EN:${key}:${data.name}`; }
      }
    };
    assert.equal(i18n.hudLocalize("MTROL.ActionHud.Field.Formula"), "EN:MTROL.ActionHud.Field.Formula");
    assert.equal(i18n.hudFormat("MTROL.ActionHud.Warn.NotActiveTurn", { name: "Aria" }), "EN:MTROL.ActionHud.Warn.NotActiveTurn:Aria");
    assert.equal(i18n.hudLocalize("MTROL.ActionHud.Field.Damage"), "Daño", "clave ausente en el idioma activo: respaldo español");

    globalThis.game = { i18n: { has: () => { throw new Error("i18n sin inicializar"); } } };
    assert.equal(i18n.hudLocalize("MTROL.ActionHud.Field.Formula"), "Fórmula", "i18n roto no rompe el HUD");
  } finally {
    if (previous === undefined) delete globalThis.game;
    else globalThis.game = previous;
  }
});

test("HUD-01 R3 F04: el HUD usa el idioma activo en tooltip, paleta y avisos", async () => {
  const actions = await import("../scripts/ui/hud/action-hud-actions.js");
  const previous = globalThis.game;
  try {
    globalThis.game = { i18n: { has: () => true, localize: key => `«${key}»`, format: key => `«${key}»` } };
    const warnings = [];
    const service = actions.createActionHudService({ engine: { getActionGuard: () => ({ allowed: true }) }, notify: { warn: message => warnings.push(message) } });
    const actor = { id: "a1", uuid: "Actor.a1", name: "Aria", isOwner: true, system: { atributos: { fuerza: 3 } }, items: Object.assign([], { get: () => null }) };
    const description = service.describe(actor, { kind: "attribute", attribute: "fuerza" });
    assert.equal(description.typeLabel, "«MTROL.ActionHud.Category.Attribute»");
    assert.equal(description.fields.find(entry => entry.id === "formula").label, "«MTROL.ActionHud.Field.Formula»");
    const groups = service.listPaletteEntries(actor);
    assert.equal(groups.find(group => group.id === "utility").label, "«MTROL.ActionHud.Category.Utility»");
    assert.ok(groups.find(group => group.id === "utility").entries.every(entry => entry.label.startsWith("«MTROL.ActionHud.Utility.")));
    assert.equal(await service.activate(actor, { kind: "item", itemId: "ghost" }), false);
    assert.deepEqual(warnings, ["«MTROL.ActionHud.Slot.MissingReason»"]);
  } finally {
    if (previous === undefined) delete globalThis.game;
    else globalThis.game = previous;
  }
});

test("HUD-01 R3 F04: sin cadenas visibles en español fijas en el código ni en la plantilla del HUD", () => {
  const accented = /["'`][^"'`\n]*[áéíóúñÁÉÍÓÚÑ¿¡«»][^"'`\n]*["'`]/;
  for (const file of HUD_SOURCES.filter(file => !file.endsWith("action-hud-i18n.js"))) {
    const lines = stripComments(source(file)).split("\n");
    lines.forEach((line, index) => assert.doesNotMatch(line, accented, `${file}:${index + 1}`));
  }
  const template = source(TEMPLATE).replace(/\{\{[\s\S]*?\}\}/g, "");
  const textNodes = [...template.matchAll(/>([^<]+)</g)].map(match => match[1].trim()).filter(Boolean);
  assert.deepEqual(textNodes.filter(text => /[A-Za-zÁ-ú]/.test(text)), [], "texto fijo en la plantilla");
  const attributes = [...template.matchAll(/\b(title|aria-label|placeholder|alt)="([^"]*)"/g)].map(match => match[2]).filter(Boolean);
  assert.deepEqual(attributes.filter(text => /[A-Za-zÁ-ú]/.test(text)), [], "atributos visibles fijos en la plantilla");
});

test("HUD-01 R3 F04: settings y atajos se registran con claves i18n (Foundry las localiza al mostrarlas)", async () => {
  const storage = await import("../scripts/ui/hud/action-hud-storage.js");
  const keys = await import("../scripts/ui/hud/action-hud-keybindings.js");
  const es = flatten(readJson("lang/es.json"));
  const registeredSettings = new Map();
  storage.registerActionHudSettings({ register: (scope, key, config) => registeredSettings.set(key, config) }, { scope: "user" });
  for (const config of registeredSettings.values()) {
    assert.ok(es[config.name], `setting name: ${config.name}`);
    if (config.hint !== undefined) assert.ok(es[config.hint], `setting hint: ${config.hint}`);
  }
  const registeredKeys = new Map();
  keys.registerActionHudKeybindings({ register: (_scope, name, config) => registeredKeys.set(name, config) }, {
    activateSlot: () => true, selectBank: () => true, cycleBank: () => true, toggle: () => true
  }, { precedence: 1 });
  assert.equal(registeredKeys.size, 16);
  const names = new Set();
  for (const config of registeredKeys.values()) {
    assert.ok(es[config.name], `keybinding name: ${config.name}`);
    assert.ok(es[config.hint], `keybinding hint: ${config.hint}`);
    names.add(es[config.name]);
  }
  assert.equal(names.size, 16, "cada atajo tiene un nombre distinto");
  assert.equal(es[registeredKeys.get("actionHudSlot10").name], "MT Action HUD | Ranura 0");
});

// ---------- HUD-F03: constantes ----------
test("HUD-01 R3 F03: constantes del HUD centralizadas y reexportadas sin romper imports", async () => {
  const constants = await import("../scripts/ui/hud/action-hud-constants.js");
  const model = await import("../scripts/ui/hud/action-hud-model.js");
  const storage = await import("../scripts/ui/hud/action-hud-storage.js");
  const keys = await import("../scripts/ui/hud/action-hud-keybindings.js");
  const theme = await import("../scripts/ui/hud/action-hud-theme.js");

  assert.equal(constants.ACTION_HUD_BANK_COUNT, 3);
  assert.equal(constants.ACTION_HUD_SLOT_COUNT, 10);
  assert.equal(constants.ACTION_HUD_FLAG_SCOPE, "mtrol");
  assert.equal(constants.ACTION_HUD_FLAG_KEY, "actionHud");
  assert.deepEqual({ ...constants.ACTION_HUD_SETTINGS }, { ENABLED: "actionHudEnabled", POSITION: "actionHudPosition" });
  assert.equal(model.ACTION_HUD_BANK_COUNT, constants.ACTION_HUD_BANK_COUNT);
  assert.equal(model.ACTION_HUD_SLOT_COUNT, constants.ACTION_HUD_SLOT_COUNT);
  assert.equal(model.ACTION_HUD_UTILITIES, constants.ACTION_HUD_UTILITIES);
  assert.equal(model.ACTION_HUD_DRAG_TYPES, constants.ACTION_HUD_DRAG_TYPES);
  assert.equal(storage.ACTION_HUD_SETTINGS, constants.ACTION_HUD_SETTINGS);
  assert.equal(storage.ACTION_HUD_FLAG_KEY, constants.ACTION_HUD_FLAG_KEY);
  assert.equal(keys.ACTION_HUD_KEYBINDING_NAMES, constants.ACTION_HUD_KEYBINDING_NAMES);
  assert.deepEqual(Object.keys(constants.ACTION_HUD_DEFAULT_KEYBINDINGS).sort(), [...constants.ACTION_HUD_KEYBINDING_NAMES].sort());
  assert.deepEqual({ ...constants.ACTION_HUD_THEME_BY_DOMAIN }, { physical: "physical", magical: "magical", hybrid: "hybrid" });
  assert.equal(theme.resolveActionHudTheme({ system: { identidad: { classId: "mago" } } }), "magical");

  const registered = new Map();
  keys.registerActionHudKeybindings({ register: (_scope, name, config) => registered.set(name, config) }, {
    activateSlot: () => true, selectBank: () => true, cycleBank: () => true, toggle: () => true
  }, { precedence: 1 });
  for (const [name, bindings] of Object.entries(constants.ACTION_HUD_DEFAULT_KEYBINDINGS)) {
    assert.deepEqual(registered.get(name).editable, bindings, name);
  }

  // Ningún módulo del HUD redefine los literales: todos importan del módulo de constantes.
  for (const file of ["action-hud-model.js", "action-hud-storage.js", "action-hud-keybindings.js", "action-hud-theme.js"]) {
    const text = source(`scripts/ui/hud/${file}`);
    assert.match(text, /from "\.\/action-hud-constants\.js"/, file);
    assert.doesNotMatch(text, /=\s*Object\.freeze\(\{\s*ENABLED|ACTION_HUD_BANK_COUNT\s*=\s*3|ACTION_HUD_SLOT_COUNT\s*=\s*10|"Digit1",\s*"Digit2"/, file);
  }
});

// ---------- HUD-F07: atajos del núcleo ----------
test("HUD-01 R3 F07: conflictos con atajos del núcleo documentados y todos los atajos reasignables", async () => {
  const constants = await import("../scripts/ui/hud/action-hud-constants.js");
  const conflicts = constants.ACTION_HUD_CORE_KEYBINDING_CONFLICTS;
  assert.ok(Object.isFrozen(conflicts));
  const signature = binding => `${binding.modifiers.join("+")}${binding.modifiers.length ? "+" : ""}${binding.key}`;
  const documented = new Map(conflicts.map(entry => [entry.hudAction, entry]));
  // 1–0: «Activate Hotbar Slot»; Alt+1..5: «Swap to Hotbar Page by Number»; [ ]: «Send to Back/Bring to Front».
  for (const name of [...constants.ACTION_HUD_KEYBINDING_NAMES]) {
    if (name === "actionHudToggle") continue;
    const entry = documented.get(name);
    assert.ok(entry, `conflicto documentado: ${name}`);
    assert.equal(entry.keys, signature(constants.ACTION_HUD_DEFAULT_KEYBINDINGS[name][0]), name);
    assert.ok(entry.coreAction && entry.source, name);
  }
  assert.equal(documented.has("actionHudToggle"), false, "Alt+H no figura en los controles del núcleo");
  const brief = source("docs/briefs/wave3-hud-01.md");
  assert.match(brief, /HUD-F07/);
  assert.match(brief, /Swap to Hotbar Page by Number/);
});

// ---------- accesibilidad ----------
test("HUD-01 R3 a11y: botones con aria-label, ranuras descritas por el tooltip y foco muestra el tooltip", () => {
  const template = source(TEMPLATE);
  const buttons = [...template.matchAll(/<button\b[^>]*>/g)].map(match => match[0]);
  assert.ok(buttons.length >= 8);
  for (const button of buttons) assert.match(button, /aria-label="/, button);
  assert.match(template, /class="mtrol-action-hud__tooltip[^"]*"[^>]*id="mtrol-action-hud-tooltip"|id="mtrol-action-hud-tooltip"[^>]*class="mtrol-action-hud__tooltip[^"]*"/);
  assert.match(template, /aria-describedby="mtrol-action-hud-tooltip"/);
  assert.match(template, /class="mtrol-action-hud__handle"[^>]*aria-label=/);
  assert.match(template, /<ol class="mtrol-action-hud__slots"[^>]*aria-label=/);
  // El enganche con mouse y foco es el mismo para todas las interfaces.
  assert.match(source("scripts/ui/hud/action-hud-app.js"), /bindMtTooltip\(this\.tooltip, slot/);
  const tooltip = source("scripts/ui/library/mt-tooltip.js");
  assert.match(tooltip, /"focusin"/);
  assert.match(tooltip, /"focusout"/);
  assert.match(source("styles/ui/action-hud.css"), /:focus-visible/);
});

function createControllerFixture({ actor }) {
  const writes = [];
  const user = { id: "u1", flags: {}, getFlag: () => null, async setFlag(...args) { writes.push(args); } };
  const values = new Map([["mtrol.actionHudEnabled", true]]);
  const settings = { get: (scope, key) => values.get(`${scope}.${key}`), async set(scope, key, value) { writes.push([scope, key, value]); values.set(`${scope}.${key}`, value); } };
  const service = {
    resolveSlot: () => ({ status: "ready", label: "Tajo", img: "x.webp", typeLabel: "Ataque", category: "attack" }),
    describe: () => ({ available: true, fields: [] }),
    listPaletteEntries: () => [],
    activate: async () => { throw new Error("no debe ejecutar"); },
    descriptorFromDrop: () => ({ kind: "attribute", attribute: "fuerza" })
  };
  return { writes, controller: null, user, settings, service, actor };
}

test("HUD-01 R3 a11y: el contexto expone etiquetas accesibles de bancos y ranuras", async () => {
  const { createActionHudController } = await import("../scripts/ui/hud/action-hud-controller.js");
  const fixture = createControllerFixture({ actor: { id: "a1", uuid: "Actor.a1", name: "Aria", isOwner: true, system: { identidad: {} } } });
  const user = {
    id: "u1",
    flags: { mtrol: { actionHud: { actors: { a1: { banks: [{ label: "Combate", slots: [{ kind: "attribute", attribute: "fuerza" }] }] } } } } },
    getFlag(scope, key) { return key.split(".").reduce((value, part) => value?.[part], this.flags?.[scope]); },
    async setFlag() {}
  };
  const controller = createActionHudController({ user, settings: fixture.settings, service: fixture.service, resolveActor: () => fixture.actor, createApp: () => null });
  const context = controller.buildContext();
  assert.equal(context.banks[0].ariaLabel, "Banco 1: Combate");
  assert.equal(context.slots[0].ariaLabel, "Ranura 1: Tajo (Ataque)");
  assert.equal(context.slots[1].ariaLabel, "Ranura 2 vacía");
  assert.equal(context.slots[9].ariaLabel, "Ranura 0 vacía");
  assert.ok(context.dharmaTitle);
});

test("HUD-01 R3 robustez: sin personaje propio todas las operaciones del controlador son no-op", async () => {
  const { createActionHudController } = await import("../scripts/ui/hud/action-hud-controller.js");
  for (const actor of [null, { id: "a1", uuid: "Actor.a1", name: "Ajeno", isOwner: false }]) {
    const fixture = createControllerFixture({ actor });
    const controller = createActionHudController({ user: fixture.user, settings: fixture.settings, service: fixture.service, resolveActor: () => actor, createApp: () => null });
    assert.equal(await controller.activateSlot(0), false);
    assert.equal(await controller.selectBank(1), false);
    assert.equal(await controller.cycleBank(1), false);
    assert.equal(await controller.clearSlot(0, 0), false);
    assert.equal(await controller.renameBank(0, "x"), false);
    assert.equal(await controller.setTheme("magical"), false);
    assert.equal(await controller.assignFromDrop(0, 0, JSON.stringify({ type: "MtrolHudAction", descriptor: { kind: "attribute", attribute: "fuerza" } })), false);
    assert.equal(controller.toggleDharma(true), false);
    assert.equal(controller.describeSlot(0), null);
    assert.equal(controller.handleSlotKey(0), false);
    assert.equal(controller.handleBankKey(0), false);
    assert.equal(controller.handleCycleKey(1), false);
    assert.equal(controller.buildContext().hasActor, false);
    assert.ok(controller.buildContext().emptyLabel, "mensaje localizado para el estado sin personaje");
    assert.deepEqual(fixture.writes, [], "sin escrituras");
  }
});

test("HUD-01 R3 guardrail: constantes e i18n del HUD no importan motor ni escriben documentos", () => {
  for (const file of ["scripts/ui/hud/action-hud-constants.js", "scripts/ui/hud/action-hud-i18n.js"]) {
    const text = source(file);
    assert.doesNotMatch(text, /\bgame\.mtrol\b|\bnew Roll\b|\.evaluate\s*\(|setFlag|\.update\s*\(/, file);
    assert.doesNotMatch(text, /from\s+["'][^"']*\/(runtime|rolls|trade|ground|combat|actions|items|sheets)\//, file);
  }
  assert.doesNotMatch(source("scripts/ui/hud/action-hud-i18n.js"), /^import /m, "el helper i18n no depende de nada");
});
