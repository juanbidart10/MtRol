// FORGE-01 V2 — Usos y daño en contraataque en la lectura del motor y en el HUD (contrato §11).
// Motor, lectura y servicio del HUD reales; sin Foundry.
import assert from "node:assert/strict";
import test from "node:test";

const captured = [];
globalThis.Roll = class {
  constructor(formula) { captured.push(formula); throw new Error("captura de fórmula"); }
  static validate() { return true; }
};
globalThis.foundry = {
  appv1: { sheets: { ActorSheet: class { static get defaultOptions() { return {}; } render() {} } } },
  utils: { deepClone: structuredClone, duplicate: structuredClone, escapeHTML: String, mergeObject: Object.assign, randomID: () => "v2" }
};
globalThis.game = {
  user: { id: "gm", isGM: true, active: true, targets: new Set() }, users: [], modules: { get: () => null },
  system: { id: "mtrol" }, socket: { emit() {}, on() {} }, settings: { get: () => undefined }, combat: null
};
const warnings = [];
globalThis.ui = { notifications: Object.fromEntries(["warn", "info", "error"].map(type => [type, message => warnings.push(message)])) };
globalThis.ChatMessage = { getSpeaker: () => ({}), async create() {} };
globalThis.Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));
globalThis.Item = { implementation: { fromDropData: async () => null } };

const { ACTION_EVALUATION_VERSION, prepareActionEvaluation } = await import("../scripts/actions/action-evaluation.js");
const { describeAction, ACTION_DESCRIPTION_REASON_CODES: CODES } = await import("../scripts/actions/action-description.js");
const { resolverCompetencia } = await import("../scripts/combat/competencia-engine.js");
const { createActionHudService } = await import("../scripts/ui/hud/action-hud-actions.js");
const { createNativeActionHudEngine } = await import("../scripts/ui/hud/action-hud-engine.js");

const TARGET = { uuid: "Scene.s.Token.t", document: { uuid: "Scene.s.Token.t" }, actor: { uuid: "Actor.enemy", id: "enemy" } };
const REACTIVE = { deps: { getActionGuard: () => ({ allowed: true, kind: "reaction", reason: null, reactive: true, opposition: { id: "p1" } }) } };

function collection(entries) {
  const list = [...entries];
  list.get = id => list.find(entry => entry.id === id) ?? null;
  return list;
}

function fixture(system = {}) {
  const item = {
    id: "skill", uuid: "Actor.hero.Item.skill", documentName: "Item", type: "competencia", name: "Paso cortante", img: "skill.webp",
    system: {
      nivel: 1, categoria: "combate", formula: "1d20 + @atributos.fuerza", damageFormula: "3 + @atributos.fuerza",
      resolutionResult: "damage", requiresOpposition: true, actionDomain: "PHYSICAL",
      capabilities: ["OFFENSIVE"], executionModes: [], ...system
    },
    flags: { mtrol: {} }, effects: collection([]), getFlag: () => undefined
  };
  item._source = { system: structuredClone(item.system) };
  const actor = {
    id: "hero", uuid: "Actor.hero", documentName: "Actor", name: "Héroe", img: "hero.webp", type: "personaje", isOwner: true,
    system: {
      atributos: { fuerza: 8 }, recursos: { dharma: 2, karma: 0 }, equipamiento: {}, orbs: [],
      vitales: { mp: { value: 30, max: 30 }, hp: { value: 20, max: 20 } }, identidad: { classId: "guerrero" }
    },
    flags: { mtrol: {} }, items: collection([item]), effects: collection([]), statuses: new Set(),
    getRollData() { return this.system; }, getFlag: () => undefined, testUserPermission: () => true
  };
  item.parent = actor;
  return { actor, item, user: game.user };
}
const byUse = (capabilities, system = {}) => fixture({ useResolution: "by-use", capabilities, ...system });
const codes = (read, blocking) => read.restrictions.filter(entry => entry.blocking === blocking).map(entry => entry.code);

function hud(input, { engine = {}, target = null } = {}) {
  const service = createActionHudService({
    engine: { ...createNativeActionHudEngine(), getTargetToken: () => target, ...engine }, user: game.user
  });
  const description = service.describe(input.actor, { kind: "item", itemId: "skill" });
  return { description, value: id => description.fields.find(entry => entry.id === id)?.value };
}

// =========================
// PREPARACIÓN COMÚN
// =========================

test("V2 preparación: ambas variantes de daño resueltas; la vacía hereda y el cero es explícito", () => {
  assert.equal(ACTION_EVALUATION_VERSION, 2);
  const own = prepareActionEvaluation(fixture({ counterDamageFormula: "1 + @atributos.fuerza" }));
  assert.deepEqual(own.damage.variants, {
    normal: { formula: "3 + @atributos.fuerza", resolved: "3 + 8", inherited: false },
    counterattack: { formula: "1 + @atributos.fuerza", resolved: "1 + 8", inherited: false, available: true }
  });
  const inherited = prepareActionEvaluation(fixture({ counterDamageFormula: "" })).damage.variants.counterattack;
  assert.deepEqual([inherited.formula, inherited.inherited], ["3 + @atributos.fuerza", true]);
  const zero = prepareActionEvaluation(fixture({ counterDamageFormula: "0" })).damage.variants.counterattack;
  assert.deepEqual([zero.formula, zero.resolved, zero.inherited], ["0", "0", false]);
});

test("V2 preparación: la modalidad usa su propia fórmula de contraataque", () => {
  const input = fixture({
    counterDamageFormula: "1",
    executionModes: [{ modeId: "fuerte", label: "Fuerte", damageFormula: "9", counterDamageFormula: "7" }]
  });
  const { normal, counterattack } = prepareActionEvaluation({ ...input, mode: "fuerte" }).damage.variants;
  assert.deepEqual([normal.formula, counterattack.formula], ["9", "7"]);
});

test("V2 preparación: la segunda fórmula no está disponible si la habilidad no puede dañar", () => {
  const available = input => prepareActionEvaluation(input).damage.variants.counterattack.available;
  assert.equal(available(byUse(["DODGE", "REACTION"], { counterDamageFormula: "5" })), false);
  assert.equal(available(byUse(["MOVEMENT", "COUNTERATTACK", "REACTION"], { counterDamageFormula: "5" })), true);
  assert.equal(available(fixture({ damageFormula: "", counterDamageFormula: "5" })), false);
});

test("V2 preparación: usos con su turno y consecuencia; la consecuencia única no declara usos", () => {
  assert.deepEqual(prepareActionEvaluation(byUse(["OFFENSIVE", "DODGE", "REACTION"])).uses, [
    { use: "OFFENSIVE", reactive: false, resolutionResult: "damage" },
    { use: "DODGE", reactive: true, resolutionResult: "movement" }
  ]);
  assert.deepEqual(prepareActionEvaluation(fixture({ capabilities: ["OFFENSIVE", "DODGE", "REACTION"] })).uses, []);
});

test("V2 invalidación: uso, regla, segunda fórmula y sus atributos cambian la revisión", () => {
  const base = byUse(["OFFENSIVE", "MOVEMENT"], { counterDamageFormula: "1" });
  const key = extra => prepareActionEvaluation({ ...base, ...extra }).revisionKey;
  const before = key();
  assert.notEqual(key({ use: "MOVEMENT" }), before);
  for (const [field, value] of Object.entries({
    useResolution: "legacy", counterDamageFormula: "2", damageSourceAttribute: "fuerza", counterDamageSourceAttribute: "aura"
  })) {
    const previous = { ...base.item.system };
    base.item.system[field] = value;
    assert.notEqual(key(), before, field);
    base.item.system = previous;
  }
  assert.equal(key(), before);
});

// =========================
// LECTURA
// =========================

test("V2 lectura: Ataque + Esquiva por uso no es sólo reacción", () => {
  const input = { ...byUse(["OFFENSIVE", "DODGE", "REACTION"]), targetToken: TARGET };
  const read = describeAction(input);
  assert.equal(read.availability.allowed, true);
  assert.deepEqual(read.uses.map(entry => entry.use), ["OFFENSIVE", "DODGE"]);
  const legacy = describeAction({ ...fixture({ capabilities: ["OFFENSIVE", "DODGE", "REACTION"] }), targetToken: TARGET });
  assert.equal(legacy.availability.reasonCode, CODES.REACTION_ONLY);
});

test("V2 lectura: una habilidad por uso sólo reactiva lo informa en el turno propio y se habilita al responder", () => {
  const input = byUse(["DEFENSE", "DODGE", "REACTION"]);
  const own = describeAction(input);
  assert.deepEqual(codes(own, true), [CODES.REACTION_ONLY]);
  assert.match(own.availability.humanReason, /sólo puede usarse para responder/);
  const reacting = describeAction(input, REACTIVE);
  assert.equal(reacting.availability.allowed, true);
  assert.ok(codes(reacting, false).includes(CODES.USE_SELECTION_REQUIRED));
});

test("V2 lectura: Ataque + Movimiento sin objetivo sigue disponible y avisa; sólo Ataque exige objetivo", () => {
  const both = describeAction(byUse(["OFFENSIVE", "MOVEMENT"]));
  assert.equal(both.availability.allowed, true);
  assert.deepEqual(codes(both, false), [CODES.TARGET_REQUIRED, CODES.USE_SELECTION_REQUIRED]);
  assert.equal(describeAction(byUse(["MOVEMENT"])).restrictions.length, 0);
  assert.equal(describeAction(byUse(["OFFENSIVE"])).availability.reasonCode, CODES.TARGET_REQUIRED);
  assert.equal(describeAction({ ...byUse(["OFFENSIVE", "MOVEMENT"]), use: "OFFENSIVE" }).availability.reasonCode, CODES.TARGET_REQUIRED);
  assert.equal(describeAction({ ...byUse(["OFFENSIVE", "MOVEMENT"]), use: "MOVEMENT" }).restrictions.length, 0);
});

test("V2 paridad: la ejecución coincide con la lectura para cada uso sin objetivo", async () => {
  for (const [use, rolls] of [["MOVEMENT", 1], ["OFFENSIVE", 0]]) {
    const { actor, item, user } = byUse(["OFFENSIVE", "MOVEMENT"]);
    captured.length = warnings.length = 0;
    await resolverCompetencia({ actor, item, actionUse: { use } }).catch(() => {});
    const read = describeAction({ actor, item, user, use });
    assert.equal(captured.length, rolls, use);
    assert.equal(read.availability.allowed, rolls === 1, use);
    if (!rolls) assert.deepEqual(warnings, [read.availability.humanReason]);
  }
});

test("V2 lectura: al responder por uso no se exige objetivo propio", () => {
  const input = byUse(["OFFENSIVE", "COUNTERATTACK", "REACTION"]);
  assert.equal(describeAction(input).availability.reasonCode, CODES.TARGET_REQUIRED);
  assert.equal(describeAction(input, REACTIVE).availability.allowed, true);
});

test("V2 lectura: al responder manda el uso reactivo, no el Ataque del turno propio", () => {
  const input = byUse(["OFFENSIVE", "DODGE", "COUNTERATTACK", "REACTION"]);
  assert.deepEqual(codes(describeAction(input, REACTIVE), false), [CODES.USE_SELECTION_REQUIRED]);
  assert.deepEqual(describeAction({ ...input, use: "DODGE" }, REACTIVE).restrictions, []);
  const own = describeAction({ ...input, targetToken: TARGET, use: "DODGE" });
  assert.equal(own.availability.allowed, false, "Esquiva no vale en el turno propio");
});

test("V2 invalidación: cada uso reactivo pedido tiene su propia revisión", () => {
  const input = byUse(["OFFENSIVE", "DODGE", "COUNTERATTACK", "REACTION"]);
  const prepared = [undefined, "DODGE", "COUNTERATTACK"].map(use => prepareActionEvaluation({ ...input, use }));
  assert.deepEqual(prepared.map(entry => entry.inputs.use), ["OFFENSIVE", "DODGE", "COUNTERATTACK"]);
  assert.equal(new Set(prepared.map(entry => entry.revisionKey)).size, 3);
});

// =========================
// HUD
// =========================

test("V2 HUD: muestra usos y daño en contraataque sin marcarla como sólo respuesta", () => {
  const { description, value } = hud(byUse(["OFFENSIVE", "DODGE", "REACTION"], { counterDamageFormula: "1 + @atributos.fuerza" }), { target: TARGET });
  assert.equal(description.available, true);
  assert.equal(value("uses"), "En tu turno: Ataque · Al responder: Esquiva");
  assert.equal(value("counterDamage"), "1 + @atributos.fuerza → 1 + 8");
  assert.doesNotMatch(value("requirements"), /Solo como respuesta/);
  const ids = description.fields.map(entry => entry.id);
  assert.equal(ids.indexOf("counterDamage"), ids.indexOf("damage") + 1);
});

test("V2 HUD: cero explícito se muestra; heredada o inutilizable no agrega nada", () => {
  assert.equal(hud(fixture({ counterDamageFormula: "0" })).value("counterDamage"), "0");
  assert.equal(hud(fixture({ counterDamageFormula: "" })).value("counterDamage"), undefined);
  assert.equal(hud(byUse(["DODGE", "REACTION"], { counterDamageFormula: "5" })).value("counterDamage"), undefined);
});

test("V2 HUD: sólo usos reactivos conserva el requisito de respuesta", () => {
  const { value } = hud(byUse(["DEFENSE", "REACTION"]));
  assert.equal(value("uses"), "Al responder: Defensa");
  assert.match(value("requirements"), /Solo como respuesta/);
});

test("V2 HUD: Ataque + Movimiento no se presenta como si siempre exigiera oposición", () => {
  const { description, value } = hud(byUse(["OFFENSIVE", "MOVEMENT"]));
  assert.equal(description.available, true);
  assert.equal(value("uses"), "En tu turno: Ataque, Movimiento");
  assert.doesNotMatch(value("requirements"), /oposición/);
  assert.match(hud(byUse(["OFFENSIVE"])).value("requirements"), /Requiere oposición/);
});

test("V2 HUD: una habilidad de consecuencia única se describe como antes", () => {
  const { description, value } = hud(fixture({ capabilities: ["OFFENSIVE", "DODGE", "REACTION"] }), { target: TARGET });
  assert.deepEqual(description.fields.map(entry => entry.id), ["formula", "formulaResolved", "damage", "bonuses", "conditional",
    "dharma", "mpCost", "hpCost", "cooldown", "availability", "restrictions", "requirements", "description"]);
  assert.match(value("requirements"), /Solo como respuesta/);
  assert.equal(description.available, false);
});

test("V2 HUD: el respaldo sin describeAction tampoco marca por uso como sólo respuesta", () => {
  const engine = { describeAction: undefined };
  assert.doesNotMatch(hud(byUse(["OFFENSIVE", "DODGE", "REACTION"]), { engine }).value("requirements"), /Solo como respuesta/);
  assert.match(hud(byUse(["DODGE", "REACTION"]), { engine }).value("requirements"), /Solo como respuesta/);
  assert.match(hud(fixture({ capabilities: ["OFFENSIVE", "DODGE", "REACTION"] }), { engine }).value("requirements"), /Solo como respuesta/);
});
