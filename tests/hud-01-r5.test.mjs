// HUD-01 R5 (QA Codex Wave 3, HUD-01 P1): un atajo del HUD no debe actuar mientras el foco está en un
// formulario, en un control de formulario (incluido un BUTTON dentro de un FORM) o heredado de un
// contenedor de edición, mirando tanto event.target como document.activeElement. Sin anular el clic
// propio del HUD ni los atajos con foco en controles del HUD. Sin Foundry: dobles mínimos.
import test from "node:test";
import assert from "node:assert/strict";

const keys = await import("../scripts/ui/hud/action-hud-keybindings.js");
const guard = await import("../scripts/ui/hud/action-hud-key-guard.js");
const { createActionHudController } = await import("../scripts/ui/hud/action-hud-controller.js");

// ---------- dobles DOM mínimos (duck typing) ----------
function element(tagName, { isContentEditable = false, attributes = {}, classes = [], dataset = {}, parent = null, type, form } = {}) {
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
  if (form !== undefined) node.form = form;
  return node;
}
function matches(node, selector) {
  return selector.split(",").map(part => part.trim()).some(part => {
    if (part.startsWith(".")) return node.classList.contains(part.slice(1));
    if (part.startsWith("#")) return node.getAttribute("id") === part.slice(1);
    if (part === "prose-mirror") return node.tagName === "PROSE-MIRROR";
    if (part.startsWith("[contenteditable")) return node.hasAttribute("contenteditable") && node.getAttribute("contenteditable") !== "false";
    return node.tagName === part.toUpperCase();
  });
}
const keyContext = (target, { repeat = false } = {}) => ({ event: { target, repeat }, repeat, up: false });

function withActiveElement(activeElement, fn) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: { activeElement }, configurable: true, writable: true });
  const restore = () => {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else delete globalThis.document;
  };
  try {
    const result = fn();
    if (result && typeof result.then === "function") return result.finally(restore);
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

// ---------- controlador con HUD visible, personaje propio y ranura 1 = fuerza ----------
function createConfig(slots = []) {
  const bank = label => ({ label, slots: Array.from({ length: 10 }, (_, index) => slots[index] ?? null) });
  return { version: 1, activeBank: 0, theme: "auto", banks: [bank("Banco 1"), bank("Banco 2"), bank("Banco 3")] };
}
function createFixture() {
  const actor = { id: "a1", uuid: "Actor.a1", type: "personaje", name: "Aria", isOwner: true, system: { identidad: {} } };
  const writes = [];
  const activations = [];
  const user = {
    id: "u1",
    flags: { mtrol: { actionHud: { actors: { a1: createConfig([{ kind: "attribute", attribute: "fuerza" }]) } } } },
    getFlag(scope, key) { return key.split(".").reduce((value, part) => value?.[part], this.flags?.[scope]); },
    async setFlag(scope, key, value) { writes.push({ scope, key, value }); }
  };
  const values = new Map([["mtrol.actionHudEnabled", true]]);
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
  controller.refresh();
  const registered = new Map();
  keys.registerActionHudKeybindings({ register: (scope, name, config) => registered.set(`${scope}.${name}`, config) },
    keys.createActionHudKeyHandlers(() => controller), { precedence: 0 });
  return { controller, registered, writes, activations };
}

// Árboles DOM representativos.
const body = () => element("body");
function sheetForm() {
  const form = element("form", { parent: element("div", { classes: ["application"], parent: body() }) });
  return form;
}
function hudTree() {
  const section = element("section", { attributes: { id: "mtrol-action-hud" }, classes: ["mtrol-action-hud-app"], parent: body() });
  const root = element("div", { classes: ["mtrol-action-hud"], parent: section });
  return element("button", { type: "button", classes: ["mtrol-action-hud__slot-button"], parent: root });
}

// ---------- RED: los tres focos de la sonda Codex ----------
const CODEX_FORM_CASES = [
  ["FORM enfocado", () => { const form = sheetForm(); return { target: form, active: form }; }],
  ["BUTTON dentro de un FORM", () => { const form = sheetForm(); const button = element("button", { type: "button", parent: form, form }); return { target: button, active: button }; }],
  ["target BODY con document.activeElement FORM", () => ({ target: body(), active: sheetForm() })]
];

for (const [label, build] of CODEX_FORM_CASES) {
  test(`HUD-01 R5 foco de formulario: ${label} con ranura asignada → onDown false, cero acciones y escrituras`, async () => {
    const fixture = createFixture();
    const { target, active } = build();
    await withActiveElement(active, async () => {
      for (const [name, config] of fixture.registered) {
        assert.equal(config.onDown(keyContext(target)), false, `${name} con ${label}`);
        assert.equal(config.onDown(keyContext(target, { repeat: true })), false, `${name} repetido con ${label}`);
      }
      await fixture.controller.idle();
    });
    assert.deepEqual(fixture.activations, [], "ninguna acción");
    assert.deepEqual(fixture.writes, [], "ninguna escritura (banco, alternado, config)");
    assert.equal(fixture.controller.isEnabled(), true, "Alt+H no alternó");
    assert.equal(fixture.controller.getConfig().activeBank, 0, "el banco no cambió");
  });
}

test("HUD-01 R5 guard puro: formulario, controles asociados y foco heredado de contenedor de edición", () => {
  const form = sheetForm();
  assert.equal(guard.isHudTypingTarget(form), true, "FORM");
  assert.equal(guard.isHudTypingTarget(element("button", { parent: form, form })), true, "BUTTON de formulario");
  assert.equal(guard.isHudTypingTarget(element("button", { parent: element("fieldset", { parent: form }) })), true, "BUTTON descendiente de FORM sin propiedad form");
  assert.equal(guard.isHudTypingTarget(element("button", { parent: body(), form })), true, "BUTTON asociado a un FORM por atributo form=");
  assert.equal(guard.isHudTypingTarget(element("a", { parent: element("div", { parent: form }) })), true, "enlace dentro de FORM");
  assert.equal(guard.isHudTypingTarget(element("button", { parent: element("div", { attributes: { contenteditable: "true" } }) })), true, "foco heredado de contenedor editable");
  assert.equal(guard.isHudTypingTarget(element("button", { parent: element("div", { classes: ["ProseMirror"] }) })), true, "botón dentro de editor ProseMirror");
  assert.equal(guard.isHudTypingContext(keyContext(body()), { activeElement: form }), true, "target BODY + activeElement FORM");
  assert.equal(guard.isHudTypingContext(keyContext(form), { activeElement: body() }), true, "target FORM + activeElement BODY");
  // Positivos: controles del HUD, body y botones sueltos fuera de formularios no bloquean.
  assert.equal(guard.isHudTypingTarget(hudTree()), false, "botón de ranura del HUD");
  assert.equal(guard.isHudTypingTarget(body()), false, "body");
  assert.equal(guard.isHudTypingTarget(element("button", { parent: body(), form: null })), false, "botón suelto con form=null");
  assert.equal(guard.isHudTypingContext(keyContext(body()), { activeElement: hudTree() }), false, "foco en control del HUD");
});

// ---------- positivos conservados ----------
test("HUD-01 R5 positivo: con foco en un control del HUD o en BODY el atajo de ranura actúa una vez", async () => {
  for (const [label, target, active] of [
    ["botón del HUD", hudTree(), hudTree()],
    ["BODY", body(), body()],
    ["sin document.activeElement", body(), null]
  ]) {
    const fixture = createFixture();
    await withActiveElement(active, async () => {
      assert.equal(fixture.registered.get("mtrol.actionHudSlot1").onDown(keyContext(target)), true, label);
      await fixture.controller.idle();
    });
    assert.deepEqual(fixture.activations, [{ kind: "attribute", attribute: "fuerza" }], `${label}: una activación`);
  }
});

test("HUD-01 R5 positivo: el clic propio del HUD no pasa por el guard y ejecuta aunque el foco esté en un formulario", async () => {
  const fixture = createFixture();
  const form = sheetForm();
  await withActiveElement(element("button", { parent: form, form }), async () => {
    assert.equal(await fixture.controller.activateSlot(0), true);
  });
  assert.equal(fixture.activations.length, 1, "el clic (activateSlot) ejecuta una vez");
});

// ---------- negativos de chat conservados ----------
test("HUD-01 R5 negativo: chat (textarea / ProseMirror dentro de form#chat-form) sigue bloqueado", async () => {
  const chatForm = element("form", { attributes: { id: "chat-form" }, parent: body() });
  const textarea = element("textarea", { attributes: { id: "chat-message" }, parent: chatForm, form: chatForm });
  const prose = element("p", { parent: element("prose-mirror", { attributes: { id: "chat-message" }, parent: chatForm }) });
  for (const [label, target, active] of [["textarea", textarea, textarea], ["prose-mirror", prose, prose], ["BODY + activo textarea", body(), textarea]]) {
    const fixture = createFixture();
    await withActiveElement(active, async () => {
      assert.equal(fixture.registered.get("mtrol.actionHudSlot1").onDown(keyContext(target)), false, label);
      await fixture.controller.idle();
    });
    assert.deepEqual(fixture.activations, [], `${label}: sin acción`);
    assert.deepEqual(fixture.writes, [], `${label}: sin escrituras`);
  }
});
