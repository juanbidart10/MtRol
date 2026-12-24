// HUD-VISUAL (Wave 3): integración visual del HUD sobre HUD-ENGINE-API.
// El tooltip/descripción del HUD consume `describeAction` (sin fórmula paralela): fórmula
// completa y resuelta, desglose conocido/condicional, costes, cooldown, restricciones y
// disponibilidad; se vuelve a pintar ante invalidación y es de solo lectura (dobles que
// fallan ante Roll, escrituras, recursos, Preparación, Dharma, turno, sockets y avisos).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

class MockActorSheet {
  constructor(actor) { this.actor = actor; this.options = {}; this.position = {}; }
  static get defaultOptions() { return {}; }
  render() {}
}

const effects = [];
const fail = name => (..._args) => {
  effects.push(name);
  throw new Error(`${name} prohibido durante hover/render`);
};

class ForbiddenRoll {
  constructor() { fail("Roll")(); }
  static validate() { return true; }
}

globalThis.Roll = ForbiddenRoll;
globalThis.foundry = {
  appv1: { sheets: { ActorSheet: MockActorSheet } },
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, src) => Object.assign(target, src),
    randomID: () => "hud-visual"
  }
};
globalThis.game = {
  user: { id: "player", isGM: false, active: true, targets: new Set(), setFlag: fail("user.setFlag"), update: fail("user.update") },
  users: [{ id: "gm", isGM: true, active: true }],
  modules: { get: () => null },
  system: { id: "mtrol", version: "1.4.3" },
  socket: { emit: fail("socket.emit"), on() {} },
  settings: { get: () => undefined, set: fail("settings.set") },
  combat: null
};
globalThis.ui = { notifications: { warn: fail("ui.warn"), info: fail("ui.info"), error: fail("ui.error") } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: fail("ChatMessage.create") };
globalThis.Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));
globalThis.Item = { implementation: { fromDropData: async () => null } };

const actions = await import("../scripts/ui/hud/action-hud-actions.js");
const tooltip = await import("../scripts/ui/hud/action-hud-tooltip.js");
const controllerModule = await import("../scripts/ui/hud/action-hud-controller.js");
const { createNativeActionHudEngine } = await import("../scripts/ui/hud/action-hud-engine.js");
const { describeAction } = await import("../scripts/actions/action-description.js");
const model = await import("../scripts/ui/hud/action-hud-model.js");

// =========================
// FIXTURES
// =========================

function collection(entries = []) {
  const list = [...entries];
  list.get = id => list.find(entry => entry.id === id) ?? null;
  return list;
}

const WRITE_METHODS = ["update", "setFlag", "unsetFlag", "delete",
  "createEmbeddedDocuments", "updateEmbeddedDocuments", "deleteEmbeddedDocuments"];

function armWrites(document) {
  for (const method of WRITE_METHODS) document[method] = fail(`${document.documentName}.${method}`);
  return document;
}

function makeItem(id, system = {}, { type = "competencia", name = id } = {}) {
  const item = armWrites({
    id, uuid: `Actor.hero.Item.${id}`, documentName: "Item", type, name, img: `${id}.webp`,
    system: { nivel: 1, ...system }, flags: { mtrol: {} }, effects: collection([]),
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; }
  });
  item._source = { system: structuredClone(item.system) };
  return item;
}

function forbiddenSheet() {
  return {
    _onCompetenciaRoll: fail("sheet._onCompetenciaRoll"),
    _onRollAtributo: fail("sheet._onRollAtributo"),
    _onUseConsumable: fail("sheet._onUseConsumable"),
    _onPrepareTurn: fail("sheet._onPrepareTurn"),
    _onPrepareDharma: fail("sheet._onPrepareDharma"),
    _getPreparedDharmaSpend: fail("sheet._getPreparedDharmaSpend")
  };
}

function makeActor({ items = [], atributos = { fuerza: 8, destreza: 3, aura: 2 } } = {}) {
  const actor = armWrites({
    id: "hero", uuid: "Actor.hero", documentName: "Actor", name: "Heroe", img: "hero.webp", type: "personaje",
    isOwner: true,
    system: {
      atributos: { ...atributos },
      recursos: { dharma: 2, karma: 0 },
      vitales: { mp: { value: 30, max: 30 }, hp: { value: 20, max: 20 } },
      equipamiento: {}, orbs: [], identidad: { classId: "guerrero" }
    },
    flags: { mtrol: {} },
    items: collection(items),
    effects: collection([]),
    statuses: new Set(),
    getRollData() { return this.system; },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    testUserPermission: () => true
  });
  for (const item of actor.items) item.parent = actor;
  actor.sheet = forbiddenSheet();
  return actor;
}

function competency(technicalId, nivel) {
  return makeItem(`comp-${technicalId}`, { categoria: "competencia", technicalId, nivel });
}

const FORMULA = "1d20 + @competenciasDado.combate_con_armas + 1d10 + @atributos.fuerza";

function attackFixture({ name = "Tajo", descripcion = "Corte." } = {}) {
  const attack = makeItem("attack", {
    categoria: "combate", formula: FORMULA, damageFormula: "@mano + 2", requiresTarget: true, cooldown: 2, descripcion
  }, { name });
  const actor = makeActor({ items: [attack, competency("combate_con_armas", 5)] });
  return { actor, item: attack };
}

function nativeEngine(overrides = {}) {
  return { ...createNativeActionHudEngine(), endTurn: fail("engine.endTurn"), ...overrides };
}

const fieldOf = (description, id) => description.fields.find(entry => entry.id === id);

// =========================
// MOTOR NATIVO
// =========================

test("HUD-VISUAL: el motor nativo del HUD expone describeAction y la invalidación del HUD-ENGINE-API", () => {
  const engine = createNativeActionHudEngine();
  assert.equal(typeof engine.describeAction, "function");
  assert.equal(typeof engine.installInvalidation, "function");
  assert.equal(typeof engine.getTargetToken, "function");
  const text = source("scripts/ui/hud/action-hud-engine.js");
  assert.match(text, /import\s*\{[^}]*\bdescribeAction\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/actions\/action-description\.js["']/);
  assert.match(text, /\binstallActionEvaluationInvalidation\b/);
});

// =========================
// ÍTEM
// =========================

test("HUD-VISUAL ítem: el tooltip presenta describeAction (fórmula, desglose, costes, cooldown, restricciones) sin pendientes", () => {
  effects.length = 0;
  const { actor, item } = attackFixture();
  const service = actions.createActionHudService({ engine: nativeEngine(), user: game.user });
  const description = service.describe(actor, { kind: "item", itemId: "attack" });
  const read = describeAction({ actor, item, user: game.user });

  assert.equal(fieldOf(description, "formula").value, read.formula.effective);
  assert.equal(fieldOf(description, "formula").value, FORMULA);
  assert.equal(fieldOf(description, "formulaResolved").value, read.formula.resolved);
  assert.equal(fieldOf(description, "formulaResolved").value, "1d20 + 1d12 + 1d10 + 8");
  assert.equal(fieldOf(description, "formulaResolved").status, "ok");

  const bonuses = fieldOf(description, "bonuses");
  assert.equal(bonuses.status, "ok");
  assert.deepEqual(bonuses.items.map(entry => entry.id), read.bonuses.known.map(entry => entry.id));
  assert.ok(bonuses.items.some(entry => entry.value === "+8"), "el atributo resuelto aparece como bono conocido");
  const conditional = fieldOf(description, "conditional");
  assert.deepEqual(conditional.items.map(entry => entry.id), read.bonuses.conditional.map(entry => entry.id));
  assert.ok(conditional.items.some(entry => entry.id === "preparation"));
  assert.ok(conditional.items.some(entry => entry.id === "dharma"));

  assert.match(fieldOf(description, "damage").value, /@mano \+ 2/);
  assert.equal(fieldOf(description, "mpCost").value, `${read.costs.mp.total} MP`);
  assert.equal(fieldOf(description, "hpCost").status, "na");
  assert.match(fieldOf(description, "cooldown").value, /2 rondas/);

  // Sin objetivo: misma restricción bloqueante que la ejecución nativa.
  assert.equal(read.availability.allowed, false);
  assert.equal(description.available, false);
  assert.equal(description.unavailableReason, read.availability.humanReason);
  const restrictions = fieldOf(description, "restrictions");
  assert.deepEqual(restrictions.items.map(entry => entry.id), read.restrictions.map(entry => entry.code));

  for (const entry of description.fields) assert.notEqual(entry.status, "pending", entry.id);
  assert.doesNotMatch(JSON.stringify(description), /HUD-ENGINE-API/);
  assert.deepEqual(effects, []);
});

test("HUD-VISUAL ítem: con objetivo seleccionado la disponibilidad sigue al motor y se actualiza", () => {
  const { actor } = attackFixture();
  const target = { uuid: "Scene.s.Token.t", document: { uuid: "Scene.s.Token.t" }, actor: { uuid: "Actor.enemy", id: "enemy" } };
  const engine = nativeEngine({ getTargetToken: () => target });
  const service = actions.createActionHudService({ engine, user: game.user });
  const description = service.describe(actor, { kind: "item", itemId: "attack" });
  assert.equal(description.available, true);
  assert.match(fieldOf(description, "availability").value, /Disponible/);
});

test("HUD-VISUAL ítem: la descripción delega en engine.describeAction con las entradas de la ranura", () => {
  const calls = [];
  const { actor } = attackFixture();
  const base = nativeEngine();
  const engine = { ...base, describeAction: input => { calls.push(input); return base.describeAction(input); } };
  const service = actions.createActionHudService({ engine, user: game.user });
  service.describe(actor, { kind: "item", itemId: "attack" });
  service.describe(actor, { kind: "attribute", attribute: "fuerza" });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].item.id, "attack");
  assert.equal(calls[0].actor, actor);
  assert.equal(calls[1].attribute, "fuerza");
  assert.equal(calls[1].item, undefined);
});

// =========================
// ATRIBUTO · HUD-F05 retirado
// =========================

test("HUD-VISUAL atributo: fórmula, desglose y Dharma vienen de describeAction (retira el espejo HUD-F05)", () => {
  const actor = makeActor();
  const service = actions.createActionHudService({ engine: nativeEngine(), user: game.user });
  const description = service.describe(actor, { kind: "attribute", attribute: "fuerza" });
  assert.equal(fieldOf(description, "formula").value, "1d10 + 8");
  assert.equal(fieldOf(description, "formulaResolved").value, "1d10 + 8");
  assert.ok(fieldOf(description, "bonuses").items.some(entry => entry.value === "+8"));
  assert.ok(fieldOf(description, "conditional").items.length > 0);

  // La vista previa Dharma de la activación es la de describeAction, no una copia de plantilla.
  const base = nativeEngine();
  const sentinel = { ...base, describeAction: input => ({ ...base.describeAction(input), dharma: { eligible: true, actionKey: `attribute:${input.attribute}`, previewFormula: "SENTINEL" } }) };
  const sentinelService = actions.createActionHudService({ engine: sentinel, user: game.user });
  const resolved = sentinelService.resolveSlot(actor, { kind: "attribute", attribute: "fuerza" });
  assert.deepEqual(sentinelService.resolveDharmaAction(actor, resolved),
    { actionKey: "attribute:fuerza", formula: "SENTINEL", section: "atributos" });
});

test("HUD-VISUAL paridad: la vista previa Dharma de describeAction coincide con la plantilla de la hoja para cada atributo", () => {
  const template = source("templates/actors/personaje-sheet.html");
  const atributos = Object.fromEntries(model.ACTION_HUD_ATTRIBUTES.map((attribute, index) => [attribute, index + 1]));
  const actor = makeActor({ atributos });
  const service = actions.createActionHudService({ engine: nativeEngine(), user: game.user });
  for (const attribute of model.ACTION_HUD_ATTRIBUTES) {
    // Lo que renderiza la plantilla: data-mtrol-formula="1d10 + {{system.atributos.<attr>}}".
    assert.ok(template.includes(`data-mtrol-action-key="attribute:${attribute}" data-mtrol-formula="1d10 + {{system.atributos.${attribute}}}"`), attribute);
    const rendered = `1d10 + ${atributos[attribute]}`;
    const dharma = service.resolveDharmaAction(actor, service.resolveSlot(actor, { kind: "attribute", attribute }));
    assert.deepEqual(dharma, { actionKey: `attribute:${attribute}`, formula: rendered, section: "atributos" }, attribute);
  }
});

// =========================
// SOLO LECTURA
// =========================

test("HUD-VISUAL solo lectura: hover/render de todas las categorías sin Roll, escrituras, recursos, Preparación, Dharma, turno, sockets ni avisos", () => {
  effects.length = 0;
  const { actor } = attackFixture();
  const spell = makeItem("spell", { categoria: "hechizo", formula: "1d10 + @atributos.aura", nivel: 2 });
  const potion = makeItem("pot", { tipoObjeto: "consumible", descripcion: "" }, { type: "objeto", name: "Pocion" });
  for (const extra of [spell, potion]) { extra.parent = actor; actor.items.push(extra); }
  const snapshot = structuredClone({ system: actor.system, flags: actor.flags });

  const user = { id: "player", isGM: false, flags: {}, getFlag() { return undefined; }, setFlag: fail("user.setFlag") };
  const slots = [
    { kind: "item", itemId: "attack" }, { kind: "item", itemId: "spell" }, { kind: "item", itemId: "pot" },
    { kind: "attribute", attribute: "fuerza" }, { kind: "utility", utility: "prepare-turn" },
    { kind: "utility", utility: "burn-dharma" }, { kind: "utility", utility: "end-turn" }
  ];
  const config = { version: 1, activeBank: 0, theme: "auto",
    banks: [0, 1, 2].map(bank => ({ label: `B${bank}`, slots: Array.from({ length: 10 }, (_, index) => (bank === 0 ? slots[index] ?? null : null)) })) };
  // Id de documento válido (16 alfanuméricos) para que el HUD lea la configuración de la ranura.
  actor.id = "heroActor0000001";
  user.getFlag = () => config;
  const service = actions.createActionHudService({ engine: nativeEngine(), user, notify: globalThis.ui.notifications });
  const controller = controllerModule.createActionHudController({
    user, settings: { get: () => true, set: fail("settings.set"), register() {} }, service,
    resolveActor: () => actor, createApp: () => ({ rendered: true, render() {}, close() {}, refreshTooltip() {} }),
    notify: globalThis.ui.notifications
  });

  controller.buildContext();
  for (let index = 0; index < slots.length; index += 1) {
    const description = controller.describeSlot(index);
    assert.ok(description, `ranura ${index}`);
    tooltip.renderActionHudTooltip(description);
  }
  assert.deepEqual(effects, []);
  assert.deepEqual(structuredClone({ system: actor.system, flags: actor.flags }), snapshot);
});

// =========================
// RENDER · ESCAPE · ARIA
// =========================

test("HUD-VISUAL render: listas de desglose y restricciones escapadas y accesibles", () => {
  const { actor } = attackFixture({ name: "<img src=x onerror=alert(1)>", descripcion: "<script>x()</script>" });
  const service = actions.createActionHudService({ engine: nativeEngine(), user: game.user });
  const description = service.describe(actor, { kind: "item", itemId: "attack" });
  const html = tooltip.renderActionHudTooltip(description);
  assert.doesNotMatch(html, /<script>|<img src=x/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /role="group"/);
  assert.match(html, /aria-label="&lt;img src=x onerror=alert\(1\)&gt;"/);
  assert.match(html, /<ul class="mtrol-action-hud__tooltip-list" role="list" aria-label="[^"]+">/);
  assert.match(html, /data-field="bonuses"[\s\S]*<li[^>]*data-entry="term:\d+"/);
  assert.match(html, /data-field="conditional"[\s\S]*<li[^>]*data-entry="preparation"/);
  assert.match(html, /data-field="restrictions"[\s\S]*<li[^>]*data-entry="TARGET_REQUIRED"[^>]*data-blocking="true"/);
  assert.match(html, /data-available="false"/);

  // Los textos de las entradas también se escapan.
  const injected = tooltip.renderActionHudTooltip({
    name: "n", img: "i", typeLabel: "t", available: true,
    fields: [{ id: "bonuses", label: "B", value: "v", status: "ok", items: [{ id: "x\"y", label: "<b>L</b>", value: "+1", note: "<i>n</i>" }] }]
  });
  assert.doesNotMatch(injected, /<b>L|<i>n/);
  assert.match(injected, /data-entry="x&quot;y"/);
});

// =========================
// INVALIDACIÓN
// =========================

test("HUD-VISUAL invalidación: el presentador vuelve a pintar el tooltip abierto con datos nuevos", () => {
  let mp = 5;
  const element = { innerHTML: "", hidden: true };
  const presenter = tooltip.createActionHudTooltipPresenter({
    describe: index => ({ name: `slot-${index}`, img: "", typeLabel: "t", available: true,
      fields: [{ id: "mpCost", label: "MP", value: `${mp} MP`, status: "ok" }] })
  });
  presenter.attach(element);
  presenter.refresh();
  assert.equal(element.hidden, true, "sin tooltip abierto no pinta nada");
  presenter.show(2);
  assert.equal(element.hidden, false);
  assert.match(element.innerHTML, /5 MP/);
  mp = 7;
  presenter.refresh();
  assert.match(element.innerHTML, /7 MP/);
  // Tras un render del HUD el elemento es nuevo: se reengancha y conserva la ranura abierta.
  const next = { innerHTML: "", hidden: true };
  presenter.attach(next);
  assert.equal(next.hidden, false);
  assert.match(next.innerHTML, /slot-2/);
  presenter.hide();
  assert.equal(next.hidden, true);
  assert.equal(presenter.openIndex(), null);
  mp = 9;
  presenter.refresh();
  assert.doesNotMatch(next.innerHTML, /9 MP/);
});

test("HUD-VISUAL invalidación: sólo eventos globales o del personaje del HUD vuelven a pintar", () => {
  const actor = { id: "hero", uuid: "Actor.hero" };
  const relevant = controllerModule.isActionHudInvalidationRelevant;
  assert.equal(relevant({ hook: "updateActor", actorId: "hero", global: false }, actor), true);
  assert.equal(relevant({ hook: "updateActor", actorId: "other", global: false }, actor), false);
  assert.equal(relevant({ hook: "updateActiveEffect", actorId: "hero", global: false }, actor), true);
  assert.equal(relevant({ hook: "updateCombat", actorId: null, global: true }, actor), true);
  assert.equal(relevant({ hook: "targetToken", actorId: null, global: true }, actor), true);
  assert.equal(relevant({ hook: "updateCombat", actorId: null, global: true }, null), false);
});

test("HUD-VISUAL invalidación: la instalación nativa registra los hooks del HUD-ENGINE-API y el bootstrap la usa", () => {
  const registered = new Map();
  let nextId = 0;
  const hooks = {
    on(hook, handler) { nextId += 1; registered.set(nextId, { hook, handler }); return nextId; },
    off(_hook, id) { registered.delete(id); }
  };
  const previous = globalThis.Hooks;
  globalThis.Hooks = hooks;
  try {
    const events = [];
    const installer = createNativeActionHudEngine().installInvalidation(event => events.push(event));
    const hookNames = [...registered.values()].map(entry => entry.hook);
    for (const hook of ["updateActor", "updateItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect", "updateCombat", "targetToken"]) {
      assert.ok(hookNames.includes(hook), hook);
    }
    [...registered.values()].find(entry => entry.hook === "updateActiveEffect").handler({ parent: { id: "hero", documentName: "Actor" } });
    assert.deepEqual(events.at(-1), { hook: "updateActiveEffect", actorId: "hero", global: false });
    installer.dispose();
    assert.equal(registered.size, 0);
  } finally {
    globalThis.Hooks = previous;
  }
  const bootstrap = source("scripts/ui/hud.js");
  assert.match(bootstrap, /installInvalidation\(/);
  assert.match(bootstrap, /isActionHudInvalidationRelevant\(/);
  const app = source("scripts/ui/hud/action-hud-app.js");
  assert.match(app, /createActionHudTooltipPresenter\(/);
  assert.match(app, /refreshTooltip\(\)/);
});

test("HUD-VISUAL guardrail: los archivos del HUD siguen sin tiradas, escrituras ni imports de runtime/rolls", () => {
  for (const file of ["scripts/ui/hud.js", "scripts/ui/hud/action-hud-actions.js", "scripts/ui/hud/action-hud-tooltip.js",
    "scripts/ui/hud/action-hud-controller.js", "scripts/ui/hud/action-hud-engine.js", "scripts/ui/hud/action-hud-app.js"]) {
    const text = source(file);
    assert.doesNotMatch(text, /\bnew Roll\b|\.evaluate\s*\(|\bmtrolRoll\b|resolverCompetencia|\bgame\.mtrol\b/, file);
    assert.doesNotMatch(text, /actor\.(update|setFlag|unsetFlag)\s*\(|item\.(update|setFlag|unsetFlag)\s*\(/, file);
    assert.doesNotMatch(text, /from\s+["'][^"']*\/(runtime|rolls|trade|ground)\//, file);
  }
});

// =========================
// HUD-API-01 (Codex, PR #23 comentario 8041854385): API presente que falla ≠ API ausente
// =========================
// Con `describeAction` en el motor, disponibilidad, fórmula y preparación Dharma salen de esa evaluación.
// Si la evaluación lanza o vuelve incompleta (sin `availability`), el HUD muestra «evaluación no disponible»:
// sin disponibilidad afirmativa, sin fórmula reconstruida localmente y sin preparación Dharma.
// Sólo un adaptador antiguo SIN la API conserva el respaldo local.

const API01_BROKEN = [
  ["excepción", { describeAction() { throw new Error("down"); } }],
  ["respuesta incompleta", { describeAction() { return {}; } }]
];

for (const [label, override] of API01_BROKEN) {
  test(`HUD-API-01 atributo: describeAction con ${label} → no disponible, sin fórmula local ni Dharma`, () => {
    const actor = makeActor();
    const slot = { kind: "attribute", attribute: "fuerza" };
    const service = actions.createActionHudService({ engine: nativeEngine(override), user: game.user });
    const d = service.describe(actor, slot);
    assert.equal(d.available, false);
    assert.ok(d.unavailableReason);
    assert.notEqual(fieldOf(d, "formula")?.value, "1d10 + 8", "sin fórmula reconstruida localmente");
    assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot)), null, "sin preparación Dharma");
  });

  test(`HUD-API-01 competencia: describeAction con ${label} → no disponible y sin Dharma (sin respaldo local)`, () => {
    const { actor, item } = attackFixture();
    const slot = { kind: "item", itemId: item.id };
    const service = actions.createActionHudService({ engine: nativeEngine(override), user: game.user });
    const d = service.describe(actor, slot);
    assert.equal(d.available, false);
    assert.ok(d.unavailableReason);
    assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot)), null, "sin preparación Dharma");
  });
}

test("HUD-API-01 control: con describeAction normal el atributo usa la evaluación común (fórmula centinela de la API)", () => {
  const actor = makeActor();
  const slot = { kind: "attribute", attribute: "fuerza" };
  const base = nativeEngine();
  const sentinel = "1d10 + 8 + 0";
  const engine = nativeEngine({ describeAction(input) {
    const read = base.describeAction(input);
    return { ...read, formula: { ...read.formula, effective: sentinel }, dharma: read.dharma ? { ...read.dharma, previewFormula: sentinel } : read.dharma };
  } });
  const service = actions.createActionHudService({ engine, user: game.user });
  const d = service.describe(actor, slot);
  assert.equal(fieldOf(d, "formula")?.value, sentinel);
  assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot))?.formula, sentinel);
});

test("HUD-API-01 adaptador antiguo sin describeAction: conserva el respaldo local de la plantilla", () => {
  const actor = makeActor();
  const slot = { kind: "attribute", attribute: "fuerza" };
  const legacy = nativeEngine();
  delete legacy.describeAction;
  const service = actions.createActionHudService({ engine: legacy, user: game.user });
  const d = service.describe(actor, slot);
  assert.equal(fieldOf(d, "formula")?.value, "1d10 + 8");
  assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot))?.formula, "1d10 + 8");
});

// =========================
// HUD-API-01 R2 (Codex, PR #23 comentario 8043147806): lectura parcial/malformada del motor
// =========================
// Una descripción sólo es lectura válida si `availability.allowed` es booleano. Con la API presente, la
// preparación Dharma sale exclusivamente de `read.dharma` bien formado (eligible booleano, actionKey propia,
// previewFormula); el respaldo local queda limitado al adaptador SIN describeAction.

const API01_MALFORMED = [
  ["availability vacía", () => ({ availability: {} })],
  ["allowed no booleano", () => ({ availability: { allowed: "true" } })],
  ["availability no objeto", () => ({ availability: true })]
];

for (const [label, build] of API01_MALFORMED) {
  test(`HUD-API-01 R2 atributo: ${label} → no disponible, sin fórmula local ni Dharma`, () => {
    const actor = makeActor();
    const slot = { kind: "attribute", attribute: "fuerza" };
    const service = actions.createActionHudService({ engine: nativeEngine({ describeAction: build }), user: game.user });
    const d = service.describe(actor, slot);
    assert.equal(d.available, false);
    assert.equal(d.unavailableReason, "Evaluación del motor no disponible.");
    assert.notEqual(fieldOf(d, "formula")?.value, "1d10 + 8", "sin fórmula reconstruida localmente");
    assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot)), null, "sin preparación Dharma");
  });

  test(`HUD-API-01 R2 ítem: ${label} → no disponible, diagnóstico de lectura fallida y sin Dharma`, () => {
    const { actor, item } = attackFixture();
    const slot = { kind: "item", itemId: item.id };
    const service = actions.createActionHudService({ engine: nativeEngine({ describeAction: build }), user: game.user });
    const d = service.describe(actor, slot);
    assert.equal(d.available, false);
    assert.equal(d.unavailableReason, "Evaluación del motor no disponible.");
    assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot)), null, "sin preparación Dharma");
  });
}

const API01_DHARMA_INCOMPLETE = [
  ["sin dharma", read => { const { dharma, ...rest } = read; return rest; }],
  ["eligible no booleano", read => ({ ...read, dharma: { ...read.dharma, eligible: "true" } })],
  ["actionKey ajena", read => ({ ...read, dharma: { ...read.dharma, actionKey: "attribute:otro" } })],
  ["sin previewFormula", read => ({ ...read, dharma: { ...read.dharma, previewFormula: "" } })]
];

for (const [label, mutate] of API01_DHARMA_INCOMPLETE) {
  test(`HUD-API-01 R2 atributo: lectura válida con Dharma ${label} → sin preparación Dharma (sin respaldo local)`, () => {
    const actor = makeActor();
    const slot = { kind: "attribute", attribute: "fuerza" };
    const base = nativeEngine();
    const service = actions.createActionHudService({ engine: nativeEngine({ describeAction: input => mutate(base.describeAction(input)) }), user: game.user });
    assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot)), null);
  });

  test(`HUD-API-01 R2 ítem: lectura válida con Dharma ${label} → sin preparación Dharma`, () => {
    const { actor, item } = attackFixture();
    const slot = { kind: "item", itemId: item.id };
    const base = nativeEngine();
    const engine = nativeEngine({ describeAction: input => {
      const read = base.describeAction(input);
      return label === "actionKey ajena" ? { ...read, dharma: { ...read.dharma, actionKey: "item:otro" } } : mutate(read);
    } });
    const service = actions.createActionHudService({ engine, user: game.user });
    assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot)), null);
  });
}

test("HUD-API-01 R2 control: lectura válida completa conserva Dharma de atributo e ítem", () => {
  const actor = makeActor();
  const service = actions.createActionHudService({ engine: nativeEngine(), user: game.user });
  assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, { kind: "attribute", attribute: "fuerza" }))?.formula, "1d10 + 8");
  const fx = attackFixture();
  const s2 = actions.createActionHudService({ engine: nativeEngine(), user: game.user });
  assert.ok(s2.resolveDharmaAction(fx.actor, s2.resolveSlot(fx.actor, { kind: "item", itemId: fx.item.id })), "ítem elegible conserva Dharma");
});

// HUD-API-01 R3 (Codex, PR #23 comentario 8050019011): previewFormula no cadena (text() la convertía en texto no vacío).
for (const [label, value] of [["objeto", {}], ["array", ["1d10"]], ["número", 8], ["booleano", true], ["cadena en blanco", "   "]]) {
  test(`HUD-API-01 R3 atributo: previewFormula ${label} → sin preparación Dharma`, () => {
    const actor = makeActor();
    const slot = { kind: "attribute", attribute: "fuerza" };
    const base = nativeEngine();
    const service = actions.createActionHudService({ engine: nativeEngine({ describeAction: input => {
      const read = base.describeAction(input);
      return { ...read, dharma: { ...read.dharma, previewFormula: value } };
    } }), user: game.user });
    assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot)), null);
  });
  test(`HUD-API-01 R3 ítem: previewFormula ${label} → sin preparación Dharma`, () => {
    const { actor, item } = attackFixture();
    const slot = { kind: "item", itemId: item.id };
    const base = nativeEngine();
    const service = actions.createActionHudService({ engine: nativeEngine({ describeAction: input => {
      const read = base.describeAction(input);
      return { ...read, dharma: { ...read.dharma, previewFormula: value } };
    } }), user: game.user });
    assert.equal(service.resolveDharmaAction(actor, service.resolveSlot(actor, slot)), null);
  });
}
