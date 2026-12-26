// HUD-ENGINE-API (Wave 3, contrato docs/briefs/wave3-hud-01.md + Delta R3 · QA Codex API-01).
// Preparación pura común (`prepareActionEvaluation`) consumida por la ejecución y por la
// lectura (`describeAction`). Paridad sobre la misma representación normalizada,
// factores conocidos vs condicionales, costes, cooldown, disponibilidad, invalidación y
// dobles que fallan ante cualquier efecto durante la lectura.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

class MockActorSheet {
  constructor(actor) { this.actor = actor; this.options = {}; this.position = {}; }
  static get defaultOptions() { return {}; }
  render() {}
}

const ROLL_CAPTURE = Symbol("roll-capture");
const captured = [];
let rollMode = "capture"; // "capture" | "fail"

class CapturingRoll {
  constructor(formula, data = {}) {
    if (rollMode === "fail") throw new Error("Roll prohibido durante la lectura.");
    captured.push({ formula, data: { ...data } });
    const error = new Error("captura de fórmula");
    error[ROLL_CAPTURE] = true;
    throw error;
  }
  static validate() { return true; }
}

const notifications = [];
globalThis.Roll = CapturingRoll;
globalThis.foundry = {
  appv1: { sheets: { ActorSheet: MockActorSheet } },
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source),
    randomID: () => "hud-engine-api"
  }
};
globalThis.game = {
  user: { id: "gm", isGM: true, active: true, targets: new Set() },
  users: [],
  modules: { get: () => null },
  system: { id: "mtrol", version: "1.4.3" },
  socket: { emit() {}, on() {} },
  combat: null
};
globalThis.ui = {
  notifications: {
    warn(message) { notifications.push({ level: "warn", message }); },
    info(message) { notifications.push({ level: "info", message }); },
    error(message) { notifications.push({ level: "error", message }); }
  }
};
globalThis.ChatMessage = { getSpeaker: () => ({}), async create() { throw new Error("ChatMessage prohibido"); } };
globalThis.Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));
globalThis.Item = { implementation: { fromDropData: async () => null } };

const {
  prepareActionEvaluation,
  normalizeRollRepresentation,
  isPreparedActionCurrent
} = await import("../scripts/actions/action-evaluation.js");
const {
  describeAction,
  installActionEvaluationInvalidation,
  ACTION_DESCRIPTION_REASON_CODES: CODES
} = await import("../scripts/actions/action-description.js");
const { resolverCompetencia } = await import("../scripts/combat/competencia-engine.js");
const { PersonajeSheet } = await import("../scripts/sheets/actors/personaje-sheet.js");

// =========================
// FIXTURES
// =========================

function collection(entries = []) {
  const list = [...entries];
  list.get = id => list.find(entry => entry.id === id) ?? null;
  return list;
}

const WRITE_METHODS = [
  "update", "setFlag", "unsetFlag", "delete",
  "createEmbeddedDocuments", "updateEmbeddedDocuments", "deleteEmbeddedDocuments"
];

function armWrites(document, writes) {
  for (const method of WRITE_METHODS) {
    document[method] = async () => {
      writes.push(`${document.documentName}.${method}`);
      throw new Error(`${document.documentName}.${method} prohibido durante la lectura`);
    };
  }
  return document;
}

function makeItem(id, system = {}, { type = "competencia", name = id, effects = [], flags = {} } = {}) {
  const item = {
    id,
    uuid: `Actor.hero.Item.${id}`,
    documentName: "Item",
    type,
    name,
    img: `${id}.webp`,
    system: { nivel: 1, ...system },
    flags: { mtrol: { ...flags } },
    effects: collection(effects),
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; }
  };
  item._source = { system: structuredClone(item.system) };
  return item;
}

function makeActor({
  atributos = { fuerza: 8, destreza: 3, aura: 2 },
  items = [],
  effects = [],
  mp = 30,
  orbs = []
} = {}) {
  const actor = {
    id: "hero",
    uuid: "Actor.hero",
    documentName: "Actor",
    name: "Heroe",
    img: "hero.webp",
    type: "personaje",
    isOwner: true,
    system: {
      atributos: { ...atributos },
      recursos: { dharma: 2, karma: 0 },
      vitales: { mp: { value: mp, max: 30 }, hp: { value: 20, max: 20 } },
      equipamiento: {},
      orbs
    },
    flags: { mtrol: {} },
    items: collection(items),
    effects: collection(effects),
    statuses: new Set(),
    // Como en Foundry: getRollData devuelve `this.system`.
    getRollData() { return this.system; },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; },
    testUserPermission: () => true
  };
  for (const item of actor.items) item.parent = actor;
  return actor;
}

function competency(technicalId, nivel) {
  return makeItem(`comp-${technicalId}`, { categoria: "competencia", technicalId, nivel });
}

const CODEX_FORMULA = "1d20 + @competenciasDado.combate_con_armas + 1d10 + @atributos.fuerza";
const CODEX_BASE = "1d20 + 1d12 + 1d10 + 8";
const TARGET = { uuid: "Scene.s.Token.t", document: { uuid: "Scene.s.Token.t" }, actor: { uuid: "Actor.enemy", id: "enemy" } };
const PLUS_TWO = Object.freeze([{ sourceId: "flank", sourceType: "contextual", label: "Flanqueo", value: 2 }]);

function codexActor() {
  const attack = makeItem("attack", {
    categoria: "combate",
    formula: CODEX_FORMULA,
    damageFormula: "@mano + 2",
    requiresTarget: true,
    cooldown: 2
  });
  return { actor: makeActor({ items: [attack, competency("combate_con_armas", 5)] }), item: attack };
}

async function captureExecution(run) {
  captured.length = 0;
  notifications.length = 0;
  rollMode = "capture";
  try {
    await run();
  } catch (error) {
    if (!error[ROLL_CAPTURE]) throw error;
  }
  return captured.at(-1) ?? null;
}

function executionNormalized(capture) {
  assert.ok(capture, "la ejecución debe llegar a Roll");
  return normalizeRollRepresentation(capture.formula, capture.data);
}

// =========================
// PARIDAD · CASO CODEX
// =========================

test("API-01: caso Codex — lectura y ejecución comparten la misma representación normalizada (dos contextos)", async () => {
  for (const [rollModifiers, expected] of [[[], CODEX_BASE], [PLUS_TWO, `${CODEX_BASE} + 2`]]) {
    const { actor, item } = codexActor();
    const read = describeAction({ actor, item, targetToken: TARGET, rollModifiers, user: game.user });
    assert.equal(read.formula.resolved, expected);
    assert.equal(read.formula.configured, CODEX_FORMULA);
    assert.deepEqual(read.formula.references.map(entry => entry.reference),
      ["@competenciasDado.combate_con_armas", "@atributos.fuerza"]);
    assert.deepEqual(read.formula.normalized.data, { "atributos.fuerza": 8, "competenciasDado.combate_con_armas": "1d12" });

    const capture = await captureExecution(() => resolverCompetencia({
      actor, item, targetToken: TARGET, rollModifiers
    }));
    // La ejecución recibe la cadena con referencias; la paridad compara la forma normalizada.
    assert.equal(capture.formula, read.formula.effective);
    assert.deepEqual(executionNormalized(capture), read.formula.normalized);
  }
});

test("API-01: entradas efectivas congeladas — modo, objetivo, modificadores, fallback y fuentes", () => {
  const { actor, item } = codexActor();
  game.user.targets = new Set([{ uuid: "Scene.s.Token.implicit", actor: { uuid: "Actor.other" } }]);
  try {
    const prepared = prepareActionEvaluation({
      actor, item, mode: "attack", rollModifiers: PLUS_TWO, formulaFallback: "1d4 + 1",
      user: game.user, turnContext: null
    });
    assert.equal(prepared.inputs.target, null, "nunca lee game.user.targets implícitamente");
    assert.equal(prepared.inputs.mode, "attack");
    assert.equal(prepared.inputs.formulaFallback, "1d4 + 1");
    assert.deepEqual(prepared.inputs.rollModifiers.map(entry => entry.value), [2]);
    assert.deepEqual(Object.keys(prepared.inputs.sources).sort(),
      ["actor", "attributes", "competencies", "contextual", "effects", "equipment", "states"]);
    assert.ok(Object.isFrozen(prepared) && Object.isFrozen(prepared.inputs) &&
      Object.isFrozen(prepared.inputs.sources.attributes) && Object.isFrozen(prepared.inputs.rollModifiers[0]));
    const withTarget = prepareActionEvaluation({ actor, item, targetToken: TARGET, user: game.user });
    assert.deepEqual(withTarget.inputs.target, { tokenUuid: "Scene.s.Token.t", actorUuid: "Actor.enemy" });
    assert.notEqual(withTarget.revisionKey, prepared.revisionKey);
  } finally {
    game.user.targets = new Set();
  }
});

// =========================
// POR CATEGORÍA
// =========================

test("categoría atributo: fórmula, dos contextos, disponibilidad, desglose y paridad con _executeAtributoRoll", async () => {
  const actor = makeActor({ atributos: { fuerza: 8, destreza: 3 } });
  const read = describeAction({ actor, attribute: "fuerza", user: game.user });
  assert.equal(read.formula.effective, "1d10 + 8");
  assert.equal(read.formula.resolved, "1d10 + 8");
  assert.deepEqual(read.formula.references, []);
  assert.equal(read.availability.allowed, true);
  assert.deepEqual(read.bonuses.known.map(entry => [entry.source, entry.value]), [["formula", 8]]);
  assert.equal(read.bonuses.total, null);
  assert.ok(read.bonuses.conditional.some(entry => entry.id === "preparation"));
  assert.equal(read.dharma.actionKey, "attribute:fuerza");
  assert.equal(read.dharma.eligible, true);
  assert.equal(read.costs.mp.total, 0);

  const capture = await captureExecution(() =>
    PersonajeSheet.prototype._executeAtributoRoll.call({ actor, async _playAtributoFX() {} }, "fuerza"));
  assert.deepEqual(executionNormalized(capture), read.formula.normalized);

  // Segundo contexto: atributo distinto y FX inexistente.
  actor.system.atributos.fuerza = 5;
  assert.equal(describeAction({ actor, attribute: "fuerza" }).formula.resolved, "1d10 + 5");
  assert.notEqual(describeAction({ actor, attribute: "fuerza" }).revisionKey, read.revisionKey);
  const unknown = describeAction({ actor, attribute: "inexistente" });
  assert.equal(unknown.availability.allowed, false);
  assert.equal(unknown.availability.reasonCode, CODES.ATTRIBUTE_UNKNOWN);
});

test("categoría competencia: fallback por nivel, referencia @competencias, dos contextos y paridad", async () => {
  const skill = makeItem("skill", { categoria: "competencia", nivel: 3 });
  const actor = makeActor({ items: [skill] });
  const fallback = "1d8 + 3";
  const read = describeAction({ actor, item: skill, formulaFallback: fallback, user: game.user });
  assert.equal(read.formula.configured, fallback);
  assert.equal(read.formula.resolved, "1d8 + 3");
  assert.equal(read.availability.allowed, true);
  assert.equal(read.costs.mp.total, 1, "competencia: coste stack 1 + 0");
  assert.equal(read.costs.mp.stackable, true);
  assert.equal(read.costs.hp.total, 0);
  const capture = await captureExecution(() => resolverCompetencia({ actor, item: skill, formulaFallback: fallback }));
  assert.deepEqual(executionNormalized(capture), read.formula.normalized);

  // Segundo contexto: fórmula con @competencias resuelta con el contexto de competencias.
  const ref = makeItem("ref", { categoria: "competencia", formula: "@competencias.evasion + @atributos.destreza" });
  const actor2 = makeActor({ items: [ref, competency("evasion", 2)] });
  const read2 = describeAction({ actor: actor2, item: ref, rollModifiers: PLUS_TWO, user: game.user });
  assert.equal(read2.formula.resolved, "(1d6 + 2) + 3 + 2");
  assert.deepEqual(read2.bonuses.known.map(entry => entry.source), ["attribute", "contextual"]);
  assert.equal(read2.bonuses.knownTotal, 5);
  assert.equal(read2.formula.terms[0].kind, "dice-reference");
  const capture2 = await captureExecution(() => resolverCompetencia({ actor: actor2, item: ref, rollModifiers: PLUS_TWO }));
  assert.deepEqual(executionNormalized(capture2), read2.formula.normalized);
});

test("categoría combate: objetivo requerido, coste 5, cooldown en combate y paridad en dos contextos", async () => {
  const { actor, item } = codexActor();
  const noTarget = describeAction({ actor, item, user: game.user });
  assert.equal(noTarget.availability.allowed, false);
  assert.equal(noTarget.availability.reasonCode, CODES.TARGET_REQUIRED);
  const execNoTarget = await captureExecution(() => resolverCompetencia({ actor, item }));
  assert.equal(execNoTarget, null, "la ejecución tampoco tira");
  assert.deepEqual(notifications.map(entry => entry.message), [noTarget.availability.humanReason]);

  const read = describeAction({ actor, item, targetToken: TARGET, user: game.user });
  assert.equal(read.availability.allowed, true);
  assert.equal(read.costs.mp.total, 5);
  assert.equal(read.damage.formula, "@mano + 2");
  assert.equal(read.damage.nature, "physical");
  assert.equal(read.cooldown.configured, 2);
  assert.equal(read.cooldown.roundsRemaining, 0);

  // Segundo contexto: en combate, turno propio, cooldown vigente.
  const combatant = { id: "c1", actor, flags: {}, getFlag() { return null; } };
  const combat = { id: "combat1", started: true, round: 3, turn: 0, combatant, turns: [combatant], flags: {}, getFlag() { return null; } };
  item.flags.mtrol.cooldown = { combatId: "combat1", usedAtRound: 2, cooldownRounds: 2 };
  game.combat = combat;
  try {
    const cooled = describeAction({ actor, item, targetToken: TARGET, user: game.user });
    assert.equal(cooled.availability.allowed, false);
    assert.equal(cooled.availability.reasonCode, CODES.COOLDOWN);
    assert.equal(cooled.cooldown.availableAtRound, 5);
    assert.equal(cooled.cooldown.roundsRemaining, 2);
    assert.deepEqual(cooled.inputs.turnContext, { combatId: "combat1", round: 3, turn: 0, combatantId: "c1", actorUuid: "Actor.hero" });
    const exec = await captureExecution(() => resolverCompetencia({ actor, item, targetToken: TARGET }));
    assert.equal(exec, null);
    assert.deepEqual(notifications.map(entry => entry.message), [cooled.availability.humanReason]);
  } finally {
    game.combat = null;
    delete item.flags.mtrol.cooldown;
  }
});

test("categoría hechizo: coste por nivel, bono de orbe conocido y paridad", async () => {
  const spell = makeItem("spell", {
    categoria: "hechizo", nivel: 3, formula: "1d20 + @atributos.aura", damageFormula: "2d6",
    orbType: "ignis", requiresTarget: true, damageType: "magical"
  });
  const actor = makeActor({ items: [spell], orbs: [{ type: "ignis", level: 4 }] });
  const read = describeAction({ actor, item: spell, targetToken: TARGET, user: game.user });
  assert.equal(read.formula.resolved, "1d20 + 2");
  assert.equal(read.costs.mp.total, 3);
  assert.equal(read.damage.nature, "magical");
  const orb = read.bonuses.known.find(entry => entry.source === "orb");
  assert.equal(orb.value, 2, "orbe nivel IV: +2 conocido antes de tirar");
  assert.equal(orb.appliesUnless, "fumble");
  assert.equal(read.bonuses.knownTotal, 4);
  const capture = await captureExecution(() => resolverCompetencia({ actor, item: spell, targetToken: TARGET }));
  assert.deepEqual(executionNormalized(capture), read.formula.normalized);
  // Segundo contexto: jugador sin GM conectado y coste MP > 0 → GM requerido.
  const player = { id: "p1", isGM: false };
  const asPlayer = describeAction({ actor, item: spell, targetToken: TARGET, user: player });
  assert.equal(asPlayer.availability.reasonCode, CODES.GM_REQUIRED);
});

test("categorías básico y contraataque: costes nativos y objetivo con daño", async () => {
  const basic = makeItem("basic", { categoria: "basico", formula: "1d20 + @atributos.destreza", damageFormula: "@mano" });
  const counter = makeItem("counter", { categoria: "contraataque", formula: "1d20 + @atributos.fuerza", damageFormula: "1d6" });
  const actor = makeActor({ items: [basic, counter] });
  for (const [item, cost, resolved] of [[basic, 1, "1d20 + 3"], [counter, 5, "1d20 + 8"]]) {
    const without = describeAction({ actor, item, user: game.user });
    assert.equal(without.availability.reasonCode, CODES.TARGET_REQUIRED);
    const read = describeAction({ actor, item, targetToken: TARGET, user: game.user });
    assert.equal(read.costs.mp.total, cost);
    assert.equal(read.formula.resolved, resolved);
    const capture = await captureExecution(() => resolverCompetencia({ actor, item, targetToken: TARGET }));
    assert.deepEqual(executionNormalized(capture), read.formula.normalized);
  }
});

test("categoría pasiva y sin fórmula: mismos rechazos que la ejecución", async () => {
  const passive = makeItem("passive", { categoria: "pasiva", formula: "1d4" });
  const empty = makeItem("empty", { categoria: "combate" });
  const actor = makeActor({ items: [passive, empty] });
  const readPassive = describeAction({ actor, item: passive, user: game.user });
  assert.equal(readPassive.availability.reasonCode, CODES.PASSIVE);
  await captureExecution(() => resolverCompetencia({ actor, item: passive }));
  assert.deepEqual(notifications.map(entry => entry.message), [readPassive.availability.humanReason]);
  const readEmpty = describeAction({ actor, item: empty, user: game.user });
  assert.equal(readEmpty.availability.reasonCode, CODES.NO_FORMULA);
  await captureExecution(() => resolverCompetencia({ actor, item: empty }));
  assert.deepEqual(notifications.map(entry => entry.message), [readEmpty.availability.humanReason]);
});

test("categoría especial orbe: fuera del slot exige slot; con slot inválido se informa; MP insuficiente", () => {
  const special = makeItem("orb-special", { categoria: "competencia", formula: "1d20 + @atributos.aura" });
  const actor = makeActor({ items: [special], mp: 0 });
  const deps = {
    findSpecialAbilitySlotForItem: () => ({ label: "Habilidad Especial 1", handler: "orb-contextual", locked: false }),
    validateSpecialAbilityExecution: () => { throw new Error("El modo contextual seleccionado no está disponible."); }
  };
  const outside = describeAction({ actor, item: special, user: game.user }, { deps });
  assert.equal(outside.availability.reasonCode, CODES.SPECIAL_SLOT_REQUIRED);
  const inSlot = describeAction({ actor, item: special, specialSlot: 1, mode: "defense", user: game.user }, { deps });
  assert.equal(inSlot.availability.reasonCode, CODES.SPECIAL_INVALID);
  const valid = describeAction({ actor, item: special, specialSlot: 1, mode: "attack", user: game.user }, {
    deps: { ...deps, validateSpecialAbilityExecution: () => ({}) }
  });
  assert.equal(valid.availability.reasonCode, CODES.MP_INSUFFICIENT);
  assert.equal(valid.inputs.specialSlot, 1);
  assert.equal(valid.inputs.mode, "attack");
});

test("categoría consumible: no es una acción de tirada; la lectura lo declara sin inventar datos", () => {
  const potion = makeItem("potion", { cantidad: 1 }, { type: "consumible" });
  const actor = makeActor({ items: [potion] });
  const read = describeAction({ actor, item: potion, user: game.user });
  assert.equal(read.availability.allowed, false);
  assert.equal(read.availability.reasonCode, CODES.ITEM_TYPE_INVALID);
  assert.equal(read.prepared, null);
});

test("modificador contextual inválido: la lectura lo informa y la ejecución conserva su error", async () => {
  const { actor, item } = codexActor();
  const bad = [{ sourceId: "gm", sourceType: "gm-level-difference", label: "Dif", value: -5 }];
  const read = describeAction({ actor, item, targetToken: TARGET, rollModifiers: bad, user: { id: "p", isGM: false } });
  assert.equal(read.availability.reasonCode, CODES.MODIFIERS_INVALID);
  game.user = { ...game.user, isGM: false };
  try {
    await assert.rejects(resolverCompetencia({ actor, item, targetToken: TARGET, rollModifiers: bad }),
      new RegExp(read.availability.humanReason));
  } finally {
    game.user = { ...game.user, isGM: true };
  }
});

// =========================
// DESGLOSE
// =========================

test("desglose: conocidos suman knownTotal; condicionales sin valor y total null (nunca inventado)", () => {
  const { actor, item } = codexActor();
  const read = describeAction({ actor, item, targetToken: TARGET, rollModifiers: PLUS_TWO, user: game.user });
  assert.deepEqual(read.bonuses.known.map(entry => [entry.source, entry.value]), [["attribute", 8], ["contextual", 2]]);
  assert.equal(read.bonuses.knownTotal, 10);
  assert.equal(read.bonuses.total, null);
  assert.deepEqual(read.bonuses.conditional.map(entry => entry.id),
    ["preparation", "dharma", "critical-chain", "fumble", "roll-result-effects"]);
  assert.ok(read.bonuses.conditional.every(entry => entry.value === null && entry.trigger));
  assert.deepEqual(read.formula.terms.map(term => term.kind), ["dice", "dice-reference", "dice", "reference"]);
});

// =========================
// INVALIDACIÓN
// =========================

test("invalidación: equipo, atributo, ActiveEffect del actor y embebido cambian revisionKey", () => {
  const embedded = { id: "fx-item", disabled: false, changes: [{ key: "system.atributos.fuerza", value: 1 }] };
  const actorEffect = { id: "fx-actor", disabled: false, changes: [] };
  const { item } = codexActor();
  item.effects = collection([embedded]);
  const sword = makeItem("sword", { danio: 3, equipado: false }, { type: "objeto" });
  const actor = makeActor({ items: [item, competency("combate_con_armas", 5), sword], effects: [actorEffect] });
  const inputs = { actor, item, targetToken: TARGET, user: game.user };
  const base = prepareActionEvaluation(inputs);
  assert.equal(isPreparedActionCurrent(base, inputs), true);
  const keys = new Set([base.revisionKey]);
  const mutations = [
    () => { sword.system.equipado = true; },
    () => { actor.system.atributos.fuerza = 9; },
    () => { actorEffect.disabled = true; },
    () => { embedded.disabled = true; },
    () => { embedded.changes[0].value = 2; }
  ];
  for (const mutate of mutations) {
    mutate();
    const next = prepareActionEvaluation(inputs);
    assert.equal(isPreparedActionCurrent(base, inputs), false);
    assert.ok(!keys.has(next.revisionKey), "cada cambio produce una revisión nueva");
    keys.add(next.revisionKey);
  }
});

test("invalidación: hooks de equipo, atributos, ActiveEffect (incl. embebido), combate y objetivo", () => {
  const registry = new Map();
  const hooks = {
    on(name, handler) { registry.set(name, handler); return name; },
    off(name) { registry.delete(name); }
  };
  const events = [];
  const installer = installActionEvaluationInvalidation({ hooks, onInvalidate: event => events.push(event) });
  for (const name of ["updateActor", "createItem", "updateItem", "deleteItem", "createActiveEffect",
    "updateActiveEffect", "deleteActiveEffect", "updateCombat", "targetToken"]) {
    assert.ok(registry.has(name), name);
  }
  const actor = { id: "hero", documentName: "Actor" };
  const item = { id: "i", documentName: "Item", parent: actor };
  registry.get("updateActor")(actor);
  registry.get("updateItem")(item);
  registry.get("updateActiveEffect")({ id: "e", parent: item });
  registry.get("createActiveEffect")({ id: "e2", parent: actor });
  registry.get("updateCombat")({ id: "c" });
  assert.deepEqual(events.map(event => event.actorId), ["hero", "hero", "hero", "hero", null]);
  assert.equal(events.at(-1).global, true);
  installer.dispose();
  assert.equal(registry.size, 0);
});

// =========================
// AUSENCIA DE EFECTOS
// =========================

test("lectura sin efectos: dobles que fallan ante Roll, escrituras, recursos, Preparación, Dharma, turno, socket y notificaciones", () => {
  const writes = [];
  const { actor, item } = codexActor();
  armWrites(actor, writes);
  for (const owned of actor.items) armWrites(owned, writes);
  const systemBefore = structuredClone(actor.system);
  const combatant = { id: "c1", actor, flags: {}, getFlag() { return null; } };
  const combat = armWrites({
    id: "combat1", documentName: "Combat", started: true, round: 1, turn: 0, combatant, turns: [combatant], flags: {},
    getFlag() { return null; },
    nextTurn: async () => { writes.push("Combat.nextTurn"); throw new Error("nextTurn prohibido"); },
    nextRound: async () => { writes.push("Combat.nextRound"); throw new Error("nextRound prohibido"); }
  }, writes);
  const sheet = {};
  Object.defineProperty(sheet, "_mtrolPreparedDharmaSpends", {
    get() { writes.push("dharma-state"); throw new Error("estado Dharma prohibido"); },
    set() { writes.push("dharma-state"); throw new Error("estado Dharma prohibido"); }
  });
  actor.sheet = sheet;
  const previous = { ui: globalThis.ui, chat: globalThis.ChatMessage, socket: game.socket, combat: game.combat };
  const fail = name => () => { writes.push(name); throw new Error(`${name} prohibido`); };
  globalThis.ui = { notifications: { warn: fail("ui.warn"), info: fail("ui.info"), error: fail("ui.error") } };
  globalThis.ChatMessage = { create: fail("ChatMessage.create"), getSpeaker: fail("ChatMessage.getSpeaker") };
  game.socket = { emit: fail("socket.emit"), on: fail("socket.on") };
  game.combat = combat;
  rollMode = "fail";
  try {
    for (const inputs of [
      { actor, item, targetToken: TARGET, rollModifiers: PLUS_TWO, user: game.user },
      { actor, item, user: game.user },
      { actor, attribute: "fuerza", user: game.user },
      { actor, item, user: { id: "player", isGM: false } }
    ]) {
      const read = describeAction(inputs);
      assert.ok(read.formula, "la lectura devuelve modelo");
      prepareActionEvaluation(inputs);
    }
  } finally {
    rollMode = "capture";
    globalThis.ui = previous.ui;
    globalThis.ChatMessage = previous.chat;
    game.socket = previous.socket;
    game.combat = previous.combat;
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(actor.system, systemBefore, "la lectura no muta actor.system (getRollData = system)");
});

test("guardrail estático: la preparación y la lectura no importan ni llaman efectos", async () => {
  for (const file of ["action-evaluation.js", "action-description.js"]) {
    const source = await readFile(new URL(`../scripts/actions/${file}`, import.meta.url), "utf8");
    const code = source.replace(/^\s*\/\/.*$/gm, "");
    for (const forbidden of [
      /mtrolRoll\b/, /new Roll\b/, /\.evaluate\(/, /consumePreparation/, /consumeDharma/, /aplicarConsumoMP/,
      /validarConsumoMP/, /\bendTurn\b/, /nextTurn/, /\.setFlag\(/, /\.update\(/, /(?<!Object)\.create\(/,
      /ChatMessage/, /ui\.notifications/, /game\.socket/, /\.emit\(/, /requestPrimaryGM/
    ]) {
      assert.doesNotMatch(code, forbidden, `${file} no debe contener ${forbidden}`);
    }
  }
  const engine = await readFile(new URL("../scripts/combat/competencia-engine.js", import.meta.url), "utf8");
  assert.match(engine, /prepareActionEvaluation\(\{/);
  assert.match(engine, /prepared\.formula\.effective/);
  const sheet = await readFile(new URL("../scripts/sheets/actors/personaje-sheet.js", import.meta.url), "utf8");
  assert.match(sheet, /prepareActionEvaluation\(\{ actor: this\.actor, attribute: attr \}\)\.formula\.effective/);
});
