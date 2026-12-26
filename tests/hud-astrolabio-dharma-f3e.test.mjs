// HUD Astrolabio · Fase 3E · hoja de personaje acotada (PLAN-INTEGRACION A-R4-02, R2.5, R2.6).
// Clave con dueño `${actionKey}#${intentId}`, generación por clave en _onPrepareDharma, sin borrado ajeno,
// limpieza selectiva y `_assertDharmaIntent` en las fronteras (entry, after-mode, before-declare,
// before-consume, before-dispatch). Sin cambios en reglas, fórmulas, selector nativo ni motor.
// Las pruebas dinámicas usan los métodos reales del prototipo de PersonajeSheet con un `this` mínimo;
// el selector se inyecta con `_mtrolSelectDharmaSpend` (indirección de la hoja, mismo selector nativo).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

class MockActorSheet {
  constructor(actor) { this.actor = actor; this.options = {}; this.position = {}; }
  static get defaultOptions() { return {}; }
  render() {}
}
const notifications = [];
globalThis.Roll ??= class { static validate() { return true; } };
globalThis.foundry ??= {
  appv1: { sheets: { ActorSheet: MockActorSheet } },
  utils: {
    deepClone: value => structuredClone(value), duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""), mergeObject: (t, s) => Object.assign(t, s), randomID: () => "f3e-random-id00"
  }
};
globalThis.game ??= {
  user: { id: "user-a", isGM: false, active: true, targets: new Set() },
  users: [], modules: { get: () => null }, system: { id: "mtrol", version: "1.4.3" },
  socket: { emit() {}, on() {} }, combat: null
};
globalThis.ui ??= { notifications: { warn: m => notifications.push(["warn", m]), info: m => notifications.push(["info", m]), error: m => notifications.push(["error", m]) } };
globalThis.ChatMessage ??= { getSpeaker: () => ({}), async create() { throw new Error("ChatMessage prohibido"); } };
globalThis.Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));
globalThis.Item ??= { implementation: { fromDropData: async () => null } };

const { PersonajeSheet } = await import("../scripts/sheets/actors/personaje-sheet.js");
const P = PersonajeSheet.prototype;
const sheetSource = await readFile(new URL("../scripts/sheets/actors/personaje-sheet.js", import.meta.url), "utf8");

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const spend = cost => ({ cost, selectedDice: ["d10-1"] });

function makeActor() {
  return {
    id: "aaaaaaaaaaaaaaa1", uuid: "Actor.aaaaaaaaaaaaaaa1",
    system: { recursos: { dharma: 3 }, atributos: { fuerza: 3 } },
    testUserPermission: (user, level) => level === "OWNER" && user?.id === game.user.id,
    items: Object.assign([], { get: () => null })
  };
}

// `this` mínimo con los métodos reales del prototipo. El selector queda controlado por la prueba.
function makeSheet() {
  const sheet = Object.create(P);
  sheet.actor = makeActor();
  sheet._mtrolPreparedDharmaSpends = new Map();
  sheet._mtrolDharmaRoot = null;
  sheet.selectorCalls = [];
  sheet._mtrolSelectDharmaSpend = function (args) {
    const gate = deferred();
    this.selectorCalls.push({ args, gate });
    return gate.promise;
  };
  return sheet;
}

function control({ actionKey = "attribute:fuerza", intent = null, revalidate = () => true, userId = game.user.id, actorUuid = "Actor.aaaaaaaaaaaaaaa1" } = {}) {
  const dataset = { mtrolActionKey: actionKey, mtrolFormula: "1d10 + 3", mtrolSection: "atributos", mtrolDharmaEligible: "true" };
  if (intent) Object.assign(dataset, { mtrolDharmaIntent: intent, mtrolIntentUserId: userId, mtrolIntentActorUuid: actorUuid });
  return { dataset, querySelector: () => null, ...(intent ? { mtrolRevalidate: revalidate } : {}) };
}
function event(ctrl, dataset = {}) {
  const target = {
    dataset: { ...dataset }, disabled: false, isConnected: false,
    closest: selector => (selector === ".mtrol-dharma-action" ? ctrl : (selector === "[data-item-id]" && dataset.itemId ? target : null)),
    setAttribute() {}, removeAttribute() {}
  };
  return { currentTarget: target, target, preventDefault() {}, stopPropagation() {} };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test("F3E _preparedDharmaKey: sin intento la clave nativa no cambia; con intento es `${actionKey}#${intentId}`", () => {
  const sheet = makeSheet();
  assert.equal(sheet._preparedDharmaKey(control()), "attribute:fuerza");
  assert.equal(sheet._preparedDharmaKey(control({ intent: "I1" })), "attribute:fuerza#I1");
  assert.equal(sheet._preparedDharmaKey(null), null);
});

test("F3E T31m: doble clic nativo — la resolución tardía del primero no pisa al segundo (ambos órdenes)", async () => {
  for (const order of ["second-first", "first-second"]) {
    const sheet = makeSheet();
    const ctrl = control();
    const p1 = sheet._onPrepareDharma(event(ctrl));
    const p2 = sheet._onPrepareDharma(event(ctrl));
    await tick();
    assert.equal(sheet.selectorCalls.length, 2);
    const [first, second] = sheet.selectorCalls;
    if (order === "second-first") { second.gate.resolve(spend(2)); await p2; first.gate.resolve(spend(1)); await p1; }
    else { first.gate.resolve(spend(1)); await p1; second.gate.resolve(spend(2)); await p2; }
    assert.deepEqual(sheet._getPreparedDharmaSpend(event(ctrl)), spend(2), order);
    assert.deepEqual([...sheet._mtrolPreparedDharmaSpends.keys()], ["attribute:fuerza"], "ruta nativa: misma clave de siempre");
  }
});

test("F3E T31l: la preparación del intento no borra la nativa N, y su limpieza solo quita `#I`", async () => {
  const sheet = makeSheet();
  sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza", spend(5));
  const ctrl = control({ intent: "I1" });
  const p = sheet._onPrepareDharma(event(ctrl));
  await tick();
  assert.deepEqual(sheet._mtrolPreparedDharmaSpends.get("attribute:fuerza"), spend(5), "sin borrado ajeno al empezar");
  sheet.selectorCalls[0].gate.resolve(spend(2));
  await p;
  assert.deepEqual(sheet._mtrolPreparedDharmaSpends.get("attribute:fuerza#I1"), spend(2));
  assert.deepEqual(sheet._getPreparedDharmaSpend(event(ctrl)), spend(2), "con intento se lee solo su entrada");
  sheet._updatePreparedDharmaState("attribute:fuerza#I1", null);
  assert.deepEqual(sheet._mtrolPreparedDharmaSpends.get("attribute:fuerza"), spend(5), "N intacta");
});

test("F3E: resolución con el intento ya inválido → no se escribe la preparación", async () => {
  const sheet = makeSheet();
  let valid = true;
  const ctrl = control({ intent: "I1", revalidate: () => valid });
  const p = sheet._onPrepareDharma(event(ctrl));
  await tick();
  valid = false;
  sheet.selectorCalls[0].gate.resolve(spend(2));
  await p;
  assert.equal(sheet._mtrolPreparedDharmaSpends.has("attribute:fuerza#I1"), false);
});

test("F3E _assertDharmaIntent: sin intento pasa; con intento exige revalidación, preparación propia, usuario, actor, OWNER y clave", () => {
  const sheet = makeSheet();
  assert.equal(sheet._assertDharmaIntent(event(control()), "entry", "attribute:fuerza"), true, "ruta nativa sin fronteras");
  const ok = control({ intent: "I1" });
  sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza#I1", spend(1));
  assert.equal(sheet._assertDharmaIntent(event(ok), "entry", "attribute:fuerza"), true);

  const cases = [
    ["revalidación falsa", control({ intent: "I1", revalidate: () => false }), "attribute:fuerza"],
    ["sin preparación propia", control({ intent: "I2" }), "attribute:fuerza"],
    ["otro usuario", control({ intent: "I1", userId: "otro" }), "attribute:fuerza"],
    ["otro actor", control({ intent: "I1", actorUuid: "Actor.otro" }), "attribute:fuerza"],
    ["clave de otra acción", control({ intent: "I1" }), "attribute:agilidad"]
  ];
  for (const [label, ctrl, expected] of cases) {
    sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza", spend(5));
    sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza#I1", spend(1));
    assert.throws(() => sheet._assertDharmaIntent(event(ctrl), "before-consume", expected),
      error => error.reasonCode === "MTROL_DHARMA_INTENT_INVALID", label);
    assert.deepEqual(sheet._mtrolPreparedDharmaSpends.get("attribute:fuerza"), spend(5), `${label}: N intacta`);
  }
  sheet.actor.testUserPermission = () => false;
  assert.throws(() => sheet._assertDharmaIntent(event(ok), "entry", "attribute:fuerza"),
    error => error.reasonCode === "MTROL_DHARMA_INTENT_INVALID", "sin OWNER");
  assert.equal(sheet._mtrolPreparedDharmaSpends.has("attribute:fuerza#I1"), false, "la falla limpia solo K#I");
});

test("F3E _onRollAtributo con intento válido: una tirada con el gasto del intento y limpieza solo de `#I`", async () => {
  const sheet = makeSheet();
  const rolls = [];
  sheet._executeAtributoRoll = async (attr, options) => { rolls.push({ attr, options }); };
  sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza", spend(5));
  sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza#I1", spend(2));
  await sheet._onRollAtributo(event(control({ intent: "I1" }), { atributo: "fuerza" }));
  assert.deepEqual(rolls, [{ attr: "fuerza", options: { dharmaSpend: spend(2) } }], "nunca lee N");
  assert.equal(sheet._mtrolPreparedDharmaSpends.has("attribute:fuerza#I1"), false);
  assert.deepEqual(sheet._mtrolPreparedDharmaSpends.get("attribute:fuerza"), spend(5));
});

test("F3E _onRollAtributo con intento inválido: MTROL_DHARMA_INTENT_INVALID, 0 tiradas, N intacta", async () => {
  const sheet = makeSheet();
  const rolls = [];
  sheet._executeAtributoRoll = async () => { rolls.push(1); };
  sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza", spend(5));
  sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza#I1", spend(2));
  await assert.rejects(sheet._onRollAtributo(event(control({ intent: "I1", revalidate: () => false }), { atributo: "fuerza" })),
    error => error.reasonCode === "MTROL_DHARMA_INTENT_INVALID");
  assert.equal(rolls.length, 0);
  assert.deepEqual(sheet._mtrolPreparedDharmaSpends.get("attribute:fuerza"), spend(5));
});

test("F3E T31m snapshot: _onRollAtributo nativo lee y limpia la clave nativa como hoy", async () => {
  const sheet = makeSheet();
  const rolls = [];
  sheet._executeAtributoRoll = async (attr, options) => { rolls.push(options.dharmaSpend); };
  sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza", spend(5));
  await sheet._onRollAtributo(event(control(), { atributo: "fuerza" }));
  assert.deepEqual(rolls, [spend(5)]);
  assert.equal(sheet._mtrolPreparedDharmaSpends.size, 0);
});

test("F3E T31n entry: _executeCompetenciaRoll con intento inválido falla antes de cualquier espera o guard", async () => {
  const sheet = makeSheet();
  const item = { id: "comp1", type: "competencia", name: "Tajo", system: {} };
  sheet._getItemFromEvent = () => item;
  sheet._mtrolPreparedDharmaSpends.set("item:comp1#I1", spend(1));
  await assert.rejects(sheet._executeCompetenciaRoll(event(control({ actionKey: "item:comp1", intent: "I1", revalidate: () => false }), { itemId: "comp1" })),
    error => error.reasonCode === "MTROL_DHARMA_INTENT_INVALID");
  assert.equal(sheet._mtrolPreparedDharmaSpends.has("item:comp1#I1"), false);
});

// Orden de las fronteras dentro de _executeCompetenciaRoll (R2.5/R2.6). Estructural: el handler real
// depende de módulos de motor que esta suite no sustituye; los escenarios T31n-1…18 son de diseño (UAT).
test("F3E R2.5/R2.6: orden de las fronteras respecto de cada espera en _executeCompetenciaRoll", () => {
  const start = sheetSource.indexOf("async _executeCompetenciaRoll(");
  const body = sheetSource.slice(start, sheetSource.indexOf("\n  async ", start + 10));
  const at = needle => { const i = body.indexOf(needle); assert.ok(i >= 0, needle); return i; };
  const entry = at('_assertDharmaIntent(event, "entry"');
  assert.ok(entry < at("getActionGuard("), "entry antes del guard y de toda espera");
  const afterMode = [...body.matchAll(/_assertDharmaIntent\(event, "after-mode"/g)].map(m => m.index);
  assert.equal(afterMode.length, 2, "after-mode tras cada espera de modalidad");
  assert.ok(afterMode[0] > at("await selectCompetenceExecutionMode(") && afterMode[0] < at("await prepareCompetenceModeIntent("));
  assert.ok(afterMode[1] > at("await prepareCompetenceModeIntent("));
  const beforeDeclare = at('_assertDharmaIntent(event, "before-declare"');
  assert.ok(beforeDeclare > at("await fromUuid(") && beforeDeclare < at("await declareOppositionResponse("));
  const beforeConsume = at('_assertDharmaIntent(event, "before-consume"');
  assert.ok(beforeConsume < at("this._getPreparedDharmaSpend(event)"));
  assert.ok(beforeConsume > at("await declareOppositionResponse("));
  const dispatches = [...body.matchAll(/_assertDharmaIntent\(event, "before-dispatch"/g)].map(m => m.index);
  assert.equal(dispatches.length, 2, "before-dispatch en cada rama");
  const adjudicate = at("await adjudicateLevelDifferenceModifier(");
  assert.ok(dispatches.every(i => i > adjudicate), "después de la última espera");
  assert.ok(dispatches[0] < at("this._mtrolOppositionAttempts.get("), "antes de leer/crear attemptId");
  assert.ok(dispatches[1] < at("resolverCompetencia({") && dispatches[1] > at("this._mtrolOppositionAttempts.get("));
  assert.doesNotMatch(body, /_updatePreparedDharmaState\(actionKey, null\)/, "limpieza selectiva por _preparedDharmaKey");
});

test("F3E: _onRollAtributo y _onPrepareDharma sin limpieza de la clave entera; selector nativo sin cambios", () => {
  const roll = sheetSource.slice(sheetSource.indexOf("async _onRollAtributo("), sheetSource.indexOf("async _onPrepareTurn("));
  assert.match(roll, /_assertDharmaIntent\(event, "entry"/);
  assert.match(roll, /_assertDharmaIntent\(event, "before-consume"/);
  assert.doesNotMatch(roll, /_updatePreparedDharmaState\(actionKey, null\)/);
  assert.match(sheetSource, /_mtrolSelectDharmaSpend\(\{ actor, formula, data \}\) \{\s*return selectDharmaSpendForRoll\(\{ actor, formula, data \}\);/);
});

// R2 (revisión de Claude sobre d1c9482, P1): T31n-17 dinámico con el `_installDharmaBurnControls` real.
// Un rerender del mismo Actor (difusión de la oposición, diálogo de modo abierto) no invalida el intento.
test("F3E R2 T31n-17: redibujar la hoja conserva la preparación del intento (K#I) y la frontera siguiente pasa", () => {
  const sheet = makeSheet();
  const ctrl = control({ intent: "I1" });
  sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza#I1", spend(2));
  sheet._mtrolPreparedDharmaSpends.set("attribute:fuerza", spend(5));
  const html = { find: () => ({ each() {} }) };
  sheet._installDharmaBurnControls(html);
  assert.deepEqual(sheet._mtrolPreparedDharmaSpends.get("attribute:fuerza#I1"), spend(2), "K#I sobrevive al rerender");
  assert.equal(sheet._mtrolPreparedDharmaSpends.has("attribute:fuerza"), false, "la preparación nativa se reinicia como antes");
  assert.equal(sheet._assertDharmaIntent(event(ctrl), "before-consume", "attribute:fuerza"), true);
  assert.deepEqual(sheet._getPreparedDharmaSpend(event(ctrl)), spend(2));
});
