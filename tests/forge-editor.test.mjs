// DEC-FORGE-UI-01 — La Forja como único editor de habilidades.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const users = new Map([
  ["gm", { id: "gm", isGM: true, active: true }],
  ["gm-2", { id: "gm-2", isGM: true, active: true }],
  ["player", { id: "player", isGM: false, active: true }]
]);
const documents = new Map(), notices = [], dialogs = [], emitted = [];
let dialogChoice = null;

class MockItemSheet {
  constructor(item) { this.item = item; this.closed = 0; this.isEditable = true; }
  static get defaultOptions() { return { classes: [], submitOnChange: true, submitOnClose: true, closeOnSubmit: false }; }
  _getHeaderButtons() { return [{ class: "configure-sheet" }, { class: "otro-modulo" }, { class: "close" }]; }
  activateListeners() {}
  async close() { this.closed += 1; }
}
globalThis.foundry = {
  appv1: { sheets: { ItemSheet: MockItemSheet } },
  applications: { api: { DialogV2: { async wait(config) { dialogs.push(config); return dialogChoice; } } } },
  utils: {
    randomID: () => "forge-editor", deepClone: structuredClone, duplicate: structuredClone,
    mergeObject: (target, source) => ({ ...target, ...source }),
    escapeHTML: value => String(value).replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char])
  }
};
globalThis.game = {
  user: users.get("gm"), users, combat: null, system: { id: "mtrol" },
  socket: { emit: (_channel, request) => emitted.push(request) }
};
globalThis.ui = { notifications: Object.fromEntries(["info", "warn", "error"].map(type => [type, message => notices.push([type, message])])) };
globalThis.fromUuid = async uuid => documents.get(uuid) ?? null;

const { CompetenceForgeSession } = await import("../scripts/sheets/items/competencia-forge-session.js");
const { CompetenciaForgeSheet } = await import("../scripts/sheets/items/competencia-forge-sheet.js");
const { buildCompetenceForgeViewModel } = await import("../scripts/sheets/items/competencia-forge-view-model.js");
const { requestCompetenceForgeSave } = await import("../scripts/competencies/competence-forge-client.js");
const { handleSocketResponse } = await import("../scripts/core/socket-requests.js");
const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const BASE = Object.freeze({
  nivel: 2, categoria: "competencia", rol: null, orbType: null, actionIdentity: "combat", actionType: "combatSkill",
  capabilities: ["OFFENSIVE"], allowedResponses: ["DEFENSE", "DODGE"], actionDomain: "PHYSICAL", responseDomain: null,
  responseCapability: null, useResolution: "legacy", formula: "1d20 + @atributos.fuerza", damageFormula: "1d8",
  counterDamageFormula: "", damageSourceAttribute: "fuerza", resolutionResult: "damage", requiresOpposition: true,
  ejecutaDanio: true, damageCostType: "none", executionModes: [], banner: "", descripcion: "", fx: { autocast: "", duracion: 5000 }
});
function item(system = {}) {
  const source = { ...structuredClone(BASE), ...structuredClone(system) };
  const current = {
    id: "i1", uuid: "Item.i1", type: "competencia", name: "Tajo", img: "a.webp", parent: null,
    system: source, _source: { name: "Tajo", img: "a.webp", system: source }, updates: [],
    async update(changes) {
      this.updates.push(structuredClone(changes));
      for (const [path, value] of Object.entries(changes)) {
        const [root, key, child] = path.split(".");
        if (!key) this[root] = this._source[root] = value;
        else if (child) source[key][child] = value;
        else source[key] = structuredClone(value);
      }
      return this;
    }
  };
  documents.set(current.uuid, current);
  return current;
}

// Formulario mínimo: lo que la hoja escucha, sin simular Foundry entero.
function open(current, sheet = new CompetenciaForgeSheet(current)) {
  const listeners = {};
  const form = {
    querySelector: () => ({ removeAttribute: name => { form.removed = name; } }), querySelectorAll: () => [],
    addEventListener: (type, listener) => { listeners[type] = listener; }
  };
  foundry.applications.handlebars = { renderTemplate: async () => "" };
  sheet.getData();
  sheet.activateListeners([form]);
  return {
    sheet, form, listeners,
    type: (name, value, checked) => listeners.input({ target: { name, value, checked } }),
    press: action => listeners.click({ target: { closest: () => ({ dataset: { action } }) } })
  };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

test.beforeEach(() => {
  documents.clear(); notices.length = dialogs.length = emitted.length = 0;
  dialogChoice = null; game.user = users.get("gm");
});

test("Foundry registra sólo la Forja para habilidades; la hoja anterior queda en el código sin exponerse", async () => {
  const init = await read("scripts/core/init.js");
  assert.match(init, /registerSheet\(\s*"mtrol",\s*CompetenciaForgeSheet,\s*\{\s*types: \["competencia"\],\s*makeDefault: true/);
  assert.doesNotMatch(init, /\bCompetenciaSheet\b/);
  assert.match(await read("scripts/sheets/items/competencia-sheet.js"), /export class CompetenciaSheet/);
});

test("la Forja no ofrece elegir otra hoja y conserva los demás botones", () => {
  assert.deepEqual(new CompetenciaForgeSheet(item())._getHeaderButtons().map(button => button.class), ["otro-modulo", "close"]);
});

test("editar no escribe: sólo Guardar envía los campos cambiados, por la autoridad, y cierra", async () => {
  const current = item(), editor = open(current);
  editor.type("name", "Tajo doble");
  editor.type("system.counterDamageFormula", "1d6");
  editor.type("system.nivel", "3");
  await settle();
  assert.equal(current.updates.length, 0);
  editor.press("save");
  await settle();
  assert.deepEqual(current.updates, [{ name: "Tajo doble", "system.counterDamageFormula": "1d6", "system.nivel": 3 }]);
  assert.equal(editor.sheet.closed, 1);
  assert.deepEqual(notices, [["info", "Habilidad guardada."]]);
  assert.equal(open(current).sheet.getData().counterDamage.value, "1d6");
});

test("una habilidad sólo de Ataque guarda su daño en contraataque sin tocar el normal, y vaciarlo vuelve a heredar", async () => {
  const current = item();
  for (const [value, effective, inherited] of [["1d6", "1d6", false], ["0", "0", false], ["", "1d8", true]]) {
    const editor = open(current);
    assert.equal(editor.sheet.getData().counterDamageDisabled, false);
    editor.type("system.counterDamageFormula", value);
    editor.press("save");
    await settle();
    assert.deepEqual(current.updates.at(-1), { "system.counterDamageFormula": value });
    const { counterDamage, damage } = open(current).sheet.getData();
    assert.deepEqual([counterDamage.effective, counterDamage.inherited, damage.value], [effective, inherited, "1d8"]);
  }
  assert.deepEqual(current.system.capabilities, ["OFFENSIVE"]);
});

test("Cancelar y cerrar descartan el borrador; guardar sin cambios no escribe", async () => {
  const current = item(), editor = open(current);
  editor.type("name", "Otro");
  editor.press("cancel");
  await settle();
  const reopened = open(current, editor.sheet);
  assert.equal(editor.sheet.getData().name, "Tajo");
  reopened.press("save");
  await settle();
  assert.deepEqual([current.updates.length, editor.sheet.closed], [0, 2]);
});

test("Foundry no puede guardar el formulario por su cuenta", async () => {
  const { submitOnChange, submitOnClose, classes } = CompetenciaForgeSheet.defaultOptions;
  assert.deepEqual([submitOnChange, submitOnClose, classes], [false, false, ["mtrol-forja"]]);
  const current = item(), editor = open(current);
  assert.equal(editor.form.removed, "data-edit");
  await editor.sheet._updateObject(null, { name: "Directo", "system.nivel": 5 });
  assert.equal(current.updates.length, 0);
});

test("R3: el envío del formulario no guarda el borrador, tampoco uno viejo tras reabrir", async () => {
  const current = item(), editor = open(current);
  editor.type("name", "Sin guardar");
  assert.equal(await editor.sheet._updateObject(null, { name: "Directo" }), false);
  await settle();
  assert.deepEqual([current.updates.length, editor.sheet.closed, editor.sheet.getData().name, notices], [0, 0, "Sin guardar", []]);
  await editor.sheet.close();
  const reopened = open(current, editor.sheet);
  reopened.type("name", "Nuevo");
  await editor.sheet._updateObject(null, { name: "Viejo" });
  await settle();
  assert.equal(current.updates.length, 0);
  reopened.press("save");
  await settle();
  assert.deepEqual(current.updates, [{ name: "Nuevo" }]);
});

test("una configuración inválida no se envía y la pantalla muestra el motivo", async () => {
  const current = item(), editor = open(current);
  editor.type("system.damageFormula", "1d8 + @atributos.magia");
  const view = editor.sheet.getData();
  assert.deepEqual([view.canSave, view.validation.state], [false, "invalid"]);
  editor.press("save");
  await settle();
  assert.deepEqual([current.updates.length, editor.sheet.closed], [0, 0]);
  editor.type("system.damageFormula", "1d8");
  for (const [field, value, message] of [
    ["system.nivel", "", "Nivel debe ser un número entero entre 1 y 5."], ["system.nivel", "9", "Nivel debe ser un número entero entre 1 y 5."],
    ["system.nivel", "0", "Nivel debe ser un número entero entre 1 y 5."], ["system.nivel", "2.7", "Nivel debe ser un número entero entre 1 y 5."],
    ["system.effectDuration", "-2", "Duración del efecto debe ser un número entero igual o mayor que 0."]
  ]) {
    const next = open(item());
    next.type(field, value);
    const { canSave, validation } = next.sheet.getData();
    assert.deepEqual([canSave, validation.messages], [false, [message]], `${field}=${value}`);
    next.press("save");
    await settle();
    assert.deepEqual([next.sheet.item.updates.length, next.sheet.closed, notices.at(-1)], [0, 0, ["warn", message]]);
  }
});

test("quien no es GM sólo mira: no escucha ediciones ni guarda", async () => {
  game.user = users.get("player");
  const current = item(), editor = open(current);
  assert.deepEqual([editor.listeners.input, editor.sheet.getData().editable], [undefined, false]);
  editor.press("save");
  editor.press("level-up");
  editor.press("cancel");
  await settle();
  assert.deepEqual([current.updates.length, editor.sheet.closed], [0, 1]);
});

test("conflicto: no guarda, muestra ambos valores escapados y respeta la elección", async () => {
  for (const [choice, formula, updates] of [["current", "1d20 + <9>", 1], ["draft", "1d20 + 1", 1], [null, "1d20 + <9>", 0]]) {
    dialogs.length = 0;
    dialogChoice = choice;
    const current = item(), editor = open(current);
    editor.type("system.formula", "1d20 + 1");
    editor.type("system.nivel", "4");
    current.system.formula = "1d20 + <9>";
    editor.press("save");
    await settle();
    assert.deepEqual([current.updates.length, editor.sheet.closed], [0, 0]);
    assert.match(dialogs[0].content, /<strong>Tirada<\/strong><br>Actual: 1d20 \+ &lt;9&gt;<br>Tuyo: 1d20 \+ 1/);
    // La fórmula ajena sería inválida; se corrige para aislar el conflicto.
    if (choice === "current") current.system.formula = "1d20 + 9";
    dialogChoice = null;
    editor.press("save");
    await settle();
    assert.equal(current.updates.length, updates, String(choice));
    if (choice === "current") assert.deepEqual(current.updates, [{ "system.nivel": 4 }]);
    else assert.equal(current.system.formula, formula);
  }
});

test("un GM que no es Primary pide el guardado por socket; un rechazo conserva el borrador", async () => {
  game.user = users.get("gm-2");
  const current = item();
  const pending = requestCompetenceForgeSave(current.uuid, { name: { original: "Tajo", draft: "Otro" } });
  assert.deepEqual([emitted[0].action, emitted[0].targetGMId, emitted[0].requestingUserId], ["mtrolSaveCompetenceForge", "gm", "gm-2"]);
  handleSocketResponse({ action: "mtrolSocketResponse", targetUserId: "gm-2", requestId: "forge-editor", ok: false, error: "Rechazado" });
  await assert.rejects(pending, /Rechazado/);
  game.user = users.get("gm");
  const editor = open(current);
  editor.type("name", "Otro");
  documents.clear();
  editor.press("save");
  await settle();
  assert.deepEqual(notices, [["error", "La habilidad ya no existe."]]);
  assert.deepEqual([editor.sheet.closed, editor.sheet.getData().name], [0, "Otro"]);
});

test("los usos son una sola lista: Reacción acompaña a las respuestas y no se pierde lo no visible", () => {
  const session = new CompetenceForgeSession(item({ capabilities: ["MOVEMENT", "OFFENSIVE"] }));
  session.editControl({ name: "mtrolCapability.DODGE", checked: true });
  assert.deepEqual(session.draft["system.capabilities"], ["MOVEMENT", "OFFENSIVE", "DODGE", "REACTION"]);
  session.editControl({ name: "mtrolCapability.DODGE", checked: false });
  assert.equal(session.dirty, false);
  const preset = new CompetenceForgeSession(item({ capabilities: ["DODGE", "DEFENSE", "REACTION"], responseCapability: "DODGE" }));
  preset.editControl({ name: "mtrolCapability.DODGE", checked: false });
  assert.deepEqual(preset.draft, { "system.capabilities": ["DEFENSE", "REACTION"], "system.responseCapability": null });
});

test("una habilidad anterior sin usos guardados conserva los heredados al editar uno", () => {
  const session = new CompetenceForgeSession(item({ capabilities: [], actionType: "attack" }));
  session.editControl({ name: "mtrolCapability.DEFENSE", checked: true });
  assert.deepEqual(session.changes["system.capabilities"], { original: [], draft: ["OFFENSIVE", "DEFENSE", "REACTION"] });
});

test("volver al valor original deja de ser un cambio, y los campos ajenos se ignoran", () => {
  const session = new CompetenceForgeSession(item());
  session.editControl({ name: "system.rol", value: "support" });
  session.editControl({ name: "system.rol", value: "" });
  session.editControl({ name: "system.technicalId", value: "otro" });
  session.editControl({ name: "ownership", value: "3" });
  assert.equal(session.dirty, false);
});

test("Movimiento se combina sólo si la consecuencia depende del uso; con consecuencia única se conserva", () => {
  const movement = system => buildCompetenceForgeViewModel(item(system), { editable: true }).uses[0].options[1];
  assert.equal(movement({}).disabled, true);
  assert.equal(movement({ useResolution: "by-use" }).disabled, false);
  assert.deepEqual([movement({ capabilities: ["MOVEMENT"] }).disabled, movement({ capabilities: ["MOVEMENT"] }).selected], [true, true]);
  const session = new CompetenceForgeSession(item({ capabilities: ["OFFENSIVE", "MOVEMENT"] }));
  assert.equal(session.editControl({ name: "mtrolCapability.MOVEMENT", checked: false }), false);
  assert.equal(session.dirty, false);
  const byUse = new CompetenceForgeSession(item());
  byUse.editControl({ name: "system.useResolution", value: "by-use" });
  assert.equal(byUse.editControl({ name: "mtrolCapability.MOVEMENT", checked: true }), true);
  assert.deepEqual(byUse.draft, { "system.useResolution": "by-use", "system.capabilities": ["OFFENSIVE", "MOVEMENT"] });
});

test("volver a la consecuencia única quita el Movimiento agregado en el borrador, no el que ya estaba", () => {
  const rule = (session, value) => session.editControl({ name: "system.useResolution", value });
  const added = new CompetenceForgeSession(item());
  rule(added, "by-use");
  added.editControl({ name: "mtrolCapability.MOVEMENT", checked: true });
  rule(added, "legacy");
  assert.deepEqual([added.dirty, added.validate()], [false, []]);
  const stored = new CompetenceForgeSession(item({ capabilities: ["OFFENSIVE", "MOVEMENT"], useResolution: "by-use" }));
  rule(stored, "legacy");
  assert.deepEqual(stored.draft, { "system.useResolution": "legacy" });
});

test("la pantalla avisa lo mismo que la autoridad si Movimiento quedó sin la regla por uso", () => {
  const session = new CompetenceForgeSession(item());
  session.setField("system.capabilities", ["OFFENSIVE", "MOVEMENT"]);
  assert.match(session.validate().join(), /la consecuencia debe depender del uso/);
});

test("una habilidad nueva y vacía se puede guardar, y una modalidad con daño de contraataque sigue siendo válida", () => {
  const blank = item({ capabilities: [], actionType: "utility", resolutionResult: "utility", formula: "", damageFormula: "", actionDomain: null, allowedResponses: [] });
  const session = new CompetenceForgeSession(blank);
  session.editControl({ name: "name", value: "Nueva" });
  assert.deepEqual(session.validate(), []);
  const modes = [{ modeId: "M", label: "Modo", strategy: "narrative", resolutionResult: null, damageFormula: "1d6", counterDamageFormula: "" }];
  assert.deepEqual(new CompetenceForgeSession(item({ executionModes: modes })).validate(), []);
});

// ------------------------------------------------------------------- F5-01
async function assertCleanReopen(sheet, current) {
  await settle();
  const reopened = open(current, sheet);
  assert.deepEqual([sheet.getData().name, sheet.getData().img], ["Tajo", "a.webp"]);
  reopened.press("save");
  await settle();
  assert.equal(current.updates.length, 0);
}

test("F5-01: un cambio que llega al cerrar no recrea el borrador, ni antes ni después de reabrir", async () => {
  const current = item(), editor = open(current);
  editor.type("name", "Descartado");
  await editor.sheet.close();
  editor.type("name", "Descartado");
  editor.listeners.change({ target: { name: "name", value: "Descartado" } });
  editor.press("level-up");
  await assertCleanReopen(editor.sheet, current);
  open(current, editor.sheet);
  editor.type("name", "Descartado");
  editor.press("save");
  await assertCleanReopen(editor.sheet, current);
});

test("F5-01: una imagen elegida después de cerrar se ignora", async () => {
  let choose;
  foundry.applications.apps = { FilePicker: { implementation: class { constructor({ callback }) { choose = callback; } browse() {} } } };
  const current = item(), editor = open(current);
  editor.press("edit-image");
  await editor.sheet.close();
  choose("otra.webp");
  await assertCleanReopen(editor.sheet, current);
  open(current, editor.sheet);
  choose("otra.webp");
  assert.equal(editor.sheet.getData().img, "a.webp");
});

test("F5-01: una respuesta de guardado tardía no cierra ni ensucia la ventana reabierta", async () => {
  game.user = users.get("gm-2");
  for (const [result, notice] of [
    [{ status: "saved" }, "info"], [{ status: "conflict", conflicts: [{ field: "name", original: "Tajo", current: "B", draft: "X" }] }, "warn"]
  ]) {
    notices.length = dialogs.length = 0;
    const current = item(), editor = open(current);
    editor.type("name", "X");
    editor.press("save");
    await editor.sheet.close();
    const reopened = open(current, editor.sheet);
    reopened.type("name", "Nuevo");
    handleSocketResponse({ action: "mtrolSocketResponse", targetUserId: "gm-2", requestId: "forge-editor", ok: true, result });
    await settle();
    assert.deepEqual([editor.sheet.closed, dialogs.length, notices[0][0], editor.sheet.getData().name], [1, 0, notice, "Nuevo"]);
  }
});

test("F5-01: cerrar mientras se elige un conflicto descarta la elección", async () => {
  const wait = foundry.applications.api.DialogV2.wait;
  let choose;
  foundry.applications.api.DialogV2.wait = () => new Promise(resolve => { choose = resolve; });
  const current = item(), editor = open(current);
  editor.type("name", "Mío");
  current.name = current._source.name = "Ajeno";
  editor.press("save");
  await settle();
  await editor.sheet.close();
  const reopened = open(current, editor.sheet);
  choose("draft");
  await settle();
  reopened.press("save");
  await settle();
  foundry.applications.api.DialogV2.wait = wait;
  assert.deepEqual([current.updates.length, editor.sheet.getData().name], [0, "Ajeno"]);
});

test("un cambio ajeno que la pantalla todavía no mostró es conflicto, no se pisa", () => {
  const current = item(), session = new CompetenceForgeSession(current);
  current.system.formula = "1d20 + 9";
  session.editControl({ name: "system.formula", value: "1d20 + 1" });
  assert.equal(session.changes["system.formula"].original, BASE.formula);
  session.discard();
  session.show(session.capture());
  session.editControl({ name: "system.formula", value: "1d20 + 1" });
  assert.equal(session.changes["system.formula"].original, "1d20 + 9");
});
