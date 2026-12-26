// HUD-01 R4: atajos por defecto conservados (decisión de Dirección 2026-12-19) con
// 1) prioridad contextual (solo consumen la tecla si el contexto aplica; si no, pasa al núcleo),
// 2) reasignación completa de los 16 atajos y
// 3) protección contra activaciones accidentales al escribir (guard puro) y por repetición de tecla.
// Sin Foundry: dobles mínimos.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const keys = await import("../scripts/ui/hud/action-hud-keybindings.js");
const constants = await import("../scripts/ui/hud/action-hud-constants.js");
const { createActionHudController } = await import("../scripts/ui/hud/action-hud-controller.js");
const loadGuard = () => import("../scripts/ui/hud/action-hud-key-guard.js");

// ---------- dobles DOM mínimos (duck typing, como los usa el guard) ----------
function element(tagName, { isContentEditable = false, attributes = {}, classes = [], dataset = {}, parent = null, type } = {}) {
  const node = {
    tagName: tagName.toUpperCase(), isContentEditable, dataset, parentElement: parent, type,
    classList: { contains: name => classes.includes(name) },
    getAttribute: name => (name in attributes ? attributes[name] : null),
    hasAttribute: name => name in attributes,
    closest(selector) {
      for (let current = this; current; current = current.parentElement) {
        if (matches(current, selector)) return current;
      }
      return null;
    }
  };
  return node;
}
function matches(node, selector) {
  return selector.split(",").map(part => part.trim()).some(part => {
    if (part === ".ProseMirror") return node.classList.contains("ProseMirror");
    if (part === "prose-mirror") return node.tagName === "PROSE-MIRROR";
    if (part === "[contenteditable]") return node.hasAttribute("contenteditable") && node.getAttribute("contenteditable") !== "false";
    if (part.startsWith("[contenteditable")) return node.hasAttribute("contenteditable") && node.getAttribute("contenteditable") !== "false";
    if (part === "#chat-message") return node.attributes?.id === "chat-message";
    return node.tagName === part.toUpperCase();
  });
}
const keyContext = (target, { repeat = false } = {}) => ({ event: { target, repeat }, repeat, up: false });

// ---------- controlador con HUD visible ----------
function createConfig(slots = []) {
  const bank = label => ({ label, slots: Array.from({ length: 10 }, (_, index) => slots[index] ?? null) });
  return { version: 1, activeBank: 0, theme: "auto", banks: [bank("Banco 1"), bank("Banco 2"), bank("Banco 3")] };
}
function createFixture({ enabled = true, owner = true, slots = [{ kind: "attribute", attribute: "fuerza" }], render = true } = {}) {
  const actor = owner === null ? null : { id: "a1", uuid: "Actor.a1", type: "personaje", name: "Aria", isOwner: owner, system: { identidad: {} } };
  const writes = [];
  const activations = [];
  const user = {
    id: "u1",
    flags: { mtrol: { actionHud: { actors: { a1: createConfig(slots) } } } },
    getFlag(scope, key) { return key.split(".").reduce((value, part) => value?.[part], this.flags?.[scope]); },
    async setFlag(scope, key, value) {
      writes.push({ scope, key, value });
      const parts = key.split(".");
      let node = (this.flags[scope] ??= {});
      for (const part of parts.slice(0, -1)) node = (node[part] ??= {});
      node[parts.at(-1)] = structuredClone(value);
    }
  };
  const values = new Map([["mtrol.actionHudEnabled", enabled]]);
  const settings = {
    get: (scope, key) => values.get(`${scope}.${key}`),
    async set(scope, key, value) { writes.push({ key, value }); values.set(`${scope}.${key}`, value); return value; }
  };
  const service = {
    resolveSlot: () => ({ status: "ready", label: "Fuerza", img: "x.webp", typeLabel: "Atributo", category: "attribute" }),
    describe: () => ({ available: true, fields: [] }),
    listPaletteEntries: () => [],
    activate: async (target, descriptor) => { activations.push(descriptor); return true; },
    descriptorFromDrop: () => null
  };
  const app = { rendered: false, render() { this.rendered = true; }, close() { this.rendered = false; } };
  const controller = createActionHudController({ user, settings, service, resolveActor: () => actor, createApp: () => app });
  if (render) controller.refresh();
  return { controller, app, user, writes, activations, actor };
}
function registerAll(handlers, options = { precedence: 0 }) {
  const registered = new Map();
  keys.registerActionHudKeybindings({ register: (scope, name, config) => registered.set(`${scope}.${name}`, config) }, handlers, options);
  return registered;
}

// ---------- 3) guard de escritura ----------
test("HUD-01 R4 guard: detecta foco de escritura por tipo de elemento", async () => {
  const { isHudTypingTarget } = await loadGuard();
  assert.equal(isHudTypingTarget(element("input", { type: "text" })), true, "input");
  assert.equal(isHudTypingTarget(element("input", { type: "number" })), true, "input numérico");
  assert.equal(isHudTypingTarget(element("textarea")), true, "textarea");
  assert.equal(isHudTypingTarget(element("select")), true, "select");
  assert.equal(isHudTypingTarget(element("div", { isContentEditable: true })), true, "contenteditable (propiedad)");
  assert.equal(isHudTypingTarget(element("div", { attributes: { contenteditable: "true" } })), true, "contenteditable (atributo)");
  assert.equal(isHudTypingTarget(element("p", { parent: element("div", { attributes: { contenteditable: "" } }) })), true, "dentro de contenteditable");
  assert.equal(isHudTypingTarget(element("p", { parent: element("div", { classes: ["ProseMirror"] }) })), true, "editor ProseMirror abierto");
  assert.equal(isHudTypingTarget(element("span", { parent: element("prose-mirror") })), true, "elemento <prose-mirror>");
  assert.equal(isHudTypingTarget(element("div", { dataset: { keyboardFocus: "true" } })), true, "data-keyboard-focus (criterio del núcleo)");
  assert.equal(isHudTypingTarget(element("div", { dataset: { keyboardFocus: "" } })), true, "data-keyboard-focus vacío");
  assert.equal(isHudTypingTarget(element("div", { attributes: { contenteditable: "false" } })), false, "contenteditable=false no es escritura");
  assert.equal(isHudTypingTarget(element("button")), false, "botón del HUD");
  assert.equal(isHudTypingTarget(element("div")), false, "div");
  assert.equal(isHudTypingTarget(element("body")), false, "body");
  assert.equal(isHudTypingTarget(null), false, "sin elemento");
  assert.equal(isHudTypingTarget(undefined), false, "sin elemento");
  assert.equal(isHudTypingTarget({}), false, "objeto sin forma de elemento");
});

test("HUD-01 R4 guard: el contexto de teclado mira el target del evento y el elemento activo", async () => {
  const { isHudTypingContext, isHudKeyRepeat } = await loadGuard();
  assert.equal(isHudTypingContext(keyContext(element("textarea"))), true, "chat / textarea");
  assert.equal(isHudTypingContext(keyContext(element("div"))), false);
  assert.equal(isHudTypingContext(keyContext(element("div")), { activeElement: element("input") }), true, "foco en input aunque el target sea otro");
  assert.equal(isHudTypingContext({}), false, "contexto sin evento (dobles de test) no bloquea");
  assert.equal(isHudTypingContext(undefined), false);
  assert.equal(isHudKeyRepeat({ repeat: true }), true);
  assert.equal(isHudKeyRepeat({ event: { repeat: true } }), true, "event.repeat");
  assert.equal(isHudKeyRepeat({ repeat: false, event: { repeat: false } }), false);
  assert.equal(isHudKeyRepeat(undefined), false);
});

test("HUD-01 R4 atajos: escribiendo en cualquier campo ningún atajo del HUD actúa ni consume la tecla", () => {
  const calls = [];
  const handler = name => (...args) => { calls.push([name, ...args]); return true; };
  const registered = registerAll({ activateSlot: handler("slot"), selectBank: handler("bank"), cycleBank: handler("cycle"), toggle: handler("toggle") });
  const targets = [
    element("input", { type: "text" }), element("textarea"), element("select"),
    element("div", { isContentEditable: true }), element("p", { parent: element("div", { classes: ["ProseMirror"] }) })
  ];
  for (const [name, config] of registered) {
    for (const target of targets) {
      assert.equal(config.onDown(keyContext(target)), false, `${name} con foco en ${target.tagName}`);
    }
  }
  assert.deepEqual(calls, [], "ningún handler se ejecutó");
  // Fuera de un campo de texto, el mismo atajo sí llega al handler.
  assert.equal(registered.get("mtrol.actionHudSlot1").onDown(keyContext(element("div"))), true);
  assert.equal(calls.length, 1);
});

// ---------- 1) prioridad contextual ----------
test("HUD-01 R4 contexto: sin contexto aplicable la tecla NO se consume (pasa al núcleo)", async () => {
  // HUD desactivado.
  let fixture = createFixture({ enabled: false });
  assert.equal(fixture.controller.handleSlotKey(0), false, "desactivado");
  assert.equal(fixture.controller.handleBankKey(1), false);
  assert.equal(fixture.controller.handleCycleKey(1), false);
  // Activado pero sin renderizar (HUD no visible).
  fixture = createFixture({ render: false });
  assert.equal(fixture.controller.handleSlotKey(0), false, "HUD no visible: 1–0 siguen siendo macros del núcleo");
  assert.equal(fixture.controller.handleBankKey(1), false, "HUD no visible: Alt+n cambia la página de macros");
  assert.equal(fixture.controller.handleCycleKey(1), false, "HUD no visible: [ ] ordenan el canvas");
  // Visible pero sin personaje propio.
  for (const owner of [null, false]) {
    fixture = createFixture({ owner });
    assert.equal(fixture.controller.handleSlotKey(0), false, `actor ${owner}`);
    assert.equal(fixture.controller.handleBankKey(1), false, `actor ${owner}`);
    assert.equal(fixture.controller.handleCycleKey(-1), false, `actor ${owner}`);
  }
  // Visible, personaje propio, ranura vacía.
  fixture = createFixture();
  assert.equal(fixture.controller.handleSlotKey(4), false, "ranura vacía: la tecla pasa a la macro del núcleo");
  await fixture.controller.idle();
  assert.deepEqual(fixture.activations, []);
  assert.deepEqual(fixture.writes, [], "sin escrituras cuando no aplica");
});

test("HUD-01 R4 contexto: con HUD visible, personaje propio y ranura asignada el HUD consume y ejecuta una vez", async () => {
  const fixture = createFixture();
  assert.equal(fixture.app.rendered, true);
  assert.equal(fixture.controller.handleSlotKey(0), true);
  await fixture.controller.idle();
  assert.deepEqual(fixture.activations, [{ kind: "attribute", attribute: "fuerza" }]);
  assert.equal(fixture.controller.handleBankKey(1), true);
  await fixture.controller.idle();
  assert.equal(fixture.controller.getConfig().activeBank, 1);
  assert.equal(fixture.controller.handleCycleKey(1), true);
  await fixture.controller.idle();
  assert.equal(fixture.controller.getConfig().activeBank, 2);
  // Alt+H no choca con el núcleo: siempre alterna (salvo escritura/repetición).
  assert.equal(fixture.controller.handleToggleKey(), true);
  await fixture.controller.idle();
  assert.equal(fixture.controller.isEnabled(), false);
  assert.equal(fixture.controller.handleSlotKey(0), false, "tras ocultar, la tecla vuelve al núcleo");
});

test("HUD-01 R4 repetición: mantener la tecla no repite la activación de la ranura", async () => {
  const fixture = createFixture();
  const registered = registerAll(keys.createActionHudKeyHandlers(() => fixture.controller));
  const slot1 = registered.get("mtrol.actionHudSlot1");
  assert.equal(slot1.onDown(keyContext(element("div"))), true);
  await fixture.controller.idle();
  assert.equal(fixture.activations.length, 1);
  for (let index = 0; index < 5; index += 1) {
    assert.equal(slot1.onDown(keyContext(element("div"), { repeat: true })), true, "repetición absorbida, sin filtrarse a la macro");
  }
  await fixture.controller.idle();
  assert.equal(fixture.activations.length, 1, "una sola activación");
  // Repetición sin contexto aplicable: no consume.
  assert.equal(registered.get("mtrol.actionHudSlot5").onDown(keyContext(element("div"), { repeat: true })), false, "ranura vacía");
  // Banco y alternar tampoco actúan por repetición.
  const writesBefore = fixture.writes.length;
  assert.equal(registered.get("mtrol.actionHudNextBank").onDown(keyContext(element("div"), { repeat: true })), true);
  assert.equal(registered.get("mtrol.actionHudToggle").onDown(keyContext(element("div"), { repeat: true })), true);
  await fixture.controller.idle();
  assert.equal(fixture.writes.length, writesBefore, "sin cambio de banco ni alternado por repetición");
  assert.equal(fixture.controller.isEnabled(), true);
});

test("HUD-01 R4 handlers: el puente de hud.js pasa el contexto al controlador y sin controlador no consume", async () => {
  const fixture = createFixture();
  const handlers = keys.createActionHudKeyHandlers(() => fixture.controller);
  assert.equal(handlers.activateSlot(0, { repeat: false }), true);
  await fixture.controller.idle();
  assert.equal(fixture.activations.length, 1);
  assert.equal(handlers.activateSlot(0, { repeat: true }), true);
  await fixture.controller.idle();
  assert.equal(fixture.activations.length, 1);
  const none = keys.createActionHudKeyHandlers(() => null);
  assert.equal(none.activateSlot(0, {}), false);
  assert.equal(none.selectBank(0, {}), false);
  assert.equal(none.cycleBank(1, {}), false);
  assert.equal(none.toggle({}), false);
  assert.match(source("scripts/ui/hud.js"), /createActionHudKeyHandlers\(/, "hud.js usa el puente");
});

// ---------- precedencia y reasignación ----------
test("HUD-01 R4 precedencia: PRIORITY del núcleo por defecto y sin repeat nativo", () => {
  const previous = globalThis.CONST;
  globalThis.CONST = { KEYBINDING_PRECEDENCE: { PRIORITY: 0, NORMAL: 1, DEFERRED: 2 } };
  try {
    const registered = registerAll({ activateSlot: () => true, selectBank: () => true, cycleBank: () => true, toggle: () => true }, {});
    assert.equal(registered.size, 16);
    for (const [name, config] of registered) {
      assert.equal(config.precedence, 0, `${name} usa KEYBINDING_PRECEDENCE.PRIORITY`);
      assert.equal(config.repeat, false, `${name} sin repeat nativo`);
    }
    assert.equal(constants.ACTION_HUD_KEYBINDING_PRECEDENCE, "PRIORITY");
    assert.equal(keys.resolveActionHudKeybindingPrecedence(globalThis.CONST), 0);
    assert.equal(keys.resolveActionHudKeybindingPrecedence(null), undefined, "sin CONST: Foundry aplica su valor por defecto");
    assert.equal(keys.resolveActionHudKeybindingPrecedence({}), undefined, "CONST sin KEYBINDING_PRECEDENCE");
  } finally {
    if (previous === undefined) delete globalThis.CONST;
    else globalThis.CONST = previous;
  }
});

test("HUD-01 R4 reasignación: los 16 atajos se registran, son editables y sin combinaciones fijas", () => {
  const registered = registerAll({ activateSlot: () => false, selectBank: () => false, cycleBank: () => false, toggle: () => false });
  assert.deepEqual([...registered.keys()].map(key => key.replace(/^mtrol\./, "")).sort(), [...constants.ACTION_HUD_KEYBINDING_NAMES].sort());
  assert.equal(new Set(constants.ACTION_HUD_KEYBINDING_NAMES).size, 16, "ids únicos");
  for (const [scoped, config] of registered) {
    const name = scoped.replace(/^mtrol\./, "");
    assert.equal(config.restricted, false, `${name} editable por jugadores`);
    assert.equal(config.uneditable, undefined, `${name} sin combinaciones fijas`);
    assert.ok(Array.isArray(config.editable) && config.editable.length >= 1, `${name} editable`);
    assert.deepEqual(config.editable, constants.ACTION_HUD_DEFAULT_KEYBINDINGS[name], `${name} conserva la combinación por defecto`);
    // Editar la combinación registrada (como hace Configurar controles al reasignar) no altera las constantes.
    config.editable[0].key = "KeyZ";
    config.editable[0].modifiers.push("Shift");
    assert.notEqual(constants.ACTION_HUD_DEFAULT_KEYBINDINGS[name][0].key, "KeyZ", `${name} default intacto`);
    assert.ok(!constants.ACTION_HUD_DEFAULT_KEYBINDINGS[name][0].modifiers.includes("Shift"));
    assert.equal(typeof config.onDown, "function");
  }
});

test("HUD-01 R4 guardrail: el guard de teclado es puro (sin Foundry, sin escrituras, sin tiradas)", () => {
  const code = source("scripts/ui/hud/action-hud-key-guard.js");
  assert.doesNotMatch(code, /\bgame\.|\bui\.|Hooks|canvas|setFlag|update\(|Roll|mtrolRoll/);
  assert.doesNotMatch(code, /^import .*from "\.\.\/\.\.\//m, "no importa módulos fuera del HUD");
});
