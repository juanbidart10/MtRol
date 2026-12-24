// FORGE-01 · E3 parcial — Dados de atributo y parser (contrato R5 §9.1, §10.2, matriz M5).
// Funciones puras más el evaluador real. La integración está en forge-e4b.
import test from "node:test";
import assert from "node:assert/strict";

const queue = [];
const events = [];

class MockRoll {
  constructor(formula) { this.formula = formula; }
  async evaluate() {
    const next = queue.shift();
    assert.ok(next, `Falta resultado para ${this.formula}`);
    assert.equal(this.formula, `1d${next.faces}`);
    events.push(`roll:${this.formula}`);
    this.total = next.value;
    this.dice = [{ faces: next.faces, results: [{ result: next.value, active: true }] }];
    return this;
  }
}
globalThis.Roll = MockRoll;
globalThis.game = { user: { id: "gm", isGM: true }, dice3d: null };

const { mtrolEvaluarDadosMtrol, mtrolCalcularTotalBaseSinCriticos } = await import("../scripts/rolls/dice-engine.js");
const { validateCanonicalFormula } = await import("../scripts/actions/combat-ability-policy.js");
const forge = await import("../scripts/rolls/attribute-roll-formula.js").catch(() => ({}));

const STATS = { fuerza: 5, aura: 3 };
const die = (faces, values, flavor = null) => ({
  faces, number: values.length, options: flavor ? { flavor } : {},
  results: values.map(result => ({ result, active: true }))
});
const extras = (faces, ...values) => values.forEach(value => queue.push({ faces, value }));

function baseRoll(dice, bonus = 0) {
  return { dice, total: bonus + dice.flatMap(entry => entry.results).filter(entry => entry.active).reduce((sum, entry) => sum + entry.result, 0) };
}

async function evaluate(roll) {
  events.length = 0;
  return mtrolEvaluarDadosMtrol(roll, { sleep: async ms => { events.push(`sleep:${ms}`); } });
}

async function resolve(formula, dice, multipliers = { fuerza: 1.5 }) {
  const expanded = forge.expandAttributeRollFormula(formula, STATS);
  const roll = baseRoll(dice, expanded.components.reduce((sum, component) => sum + component.bonus, 0));
  const identity = forge.verifyAttributeComponents(roll, expanded.components);
  const evaluation = await evaluate(roll);
  const outcome = forge.resolveAttributeComponents({ components: expanded.components, identity, evaluation, multipliers });
  const total = evaluation.pifia ? 0 : mtrolCalcularTotalBaseSinCriticos(roll) + evaluation.totalExtra + outcome.adjustment;
  return { expanded, evaluation, outcome, total };
}

test.beforeEach(() => { queue.length = 0; });
test.afterEach(() => { assert.equal(queue.length, 0, "quedaron dados sin tirar"); });

test("§9.1: acepta sólo sumandos positivos de primer nivel y con coeficiente 1", () => {
  for (const [formula, attributes] of [
    ["@atributosTirada.fuerza", ["fuerza"]],
    ["1d8 + @atributosTirada.fuerza", ["fuerza"]],
    ["1d8+@atributosTirada.fuerza-2", ["fuerza"]],
    ["@atributosTirada.fuerza + @atributosTirada.aura", ["fuerza", "aura"]],
    ["@atributos.fuerza + @atributosTirada.fuerza", ["fuerza"]],
    ["2 * @atributos.fuerza + @atributosTirada.aura", ["aura"]],
    ["(1d6 + 2) * 2 + @atributosTirada.aura", ["aura"]],
    ["4d6kh3 + 1d10cs>=7[filo + veneno] + @atributosTirada.aura", ["aura"]],
    ["max(1d6, 1d8) - 1 + @atributosTirada.fuerza", ["fuerza"]]
  ]) {
    const parsed = forge.parseAttributeRollFormula(formula);
    assert.equal(parsed.valid, true, `${formula}: ${parsed.errors}`);
    assert.deepEqual(parsed.attributes, attributes, formula);
  }
});

test("M5-09: rechaza coeficientes, signos, anidamiento, duplicados y nombres ajenos", () => {
  for (const formula of [
    "2 * @atributosTirada.fuerza", "@atributosTirada.fuerza * 2", "@atributosTirada.fuerza / 2",
    "@atributosTirada.fuerza % 2", "2 * +@atributosTirada.fuerza", "2 * -@atributosTirada.fuerza",
    "1d8 - @atributosTirada.fuerza", "-@atributosTirada.fuerza", "1d8 + -@atributosTirada.fuerza",
    "1d8 - +@atributosTirada.fuerza", "1d8 - -@atributosTirada.fuerza",
    "floor(@atributosTirada.fuerza)", "(1d8 + @atributosTirada.fuerza)", "(@atributosTirada.fuerza)",
    "{@atributosTirada.fuerza, 1d6}kh", "(@atributosTirada.fuerza)d6", "@atributosTirada.fuerzad6",
    "1d8 > 3 + @atributosTirada.fuerza", "@atributos.fuerza>3 + @atributosTirada.fuerza",
    "1 ? 2 : 3 + @atributosTirada.fuerza",
    "@atributosTirada.fuerza + @atributosTirada.fuerza",
    "@atributosTirada.fuerza[mío]", "@atributosTirada.fuerza.total", "@atributosTirada", "@atributosTirada.",
    "@atributosTirada.magia", "@atributosTirada.constructor", "@atributosTirada.fuerza @atributosTirada.aura",
    "1d8 (2 + @atributosTirada.fuerza", "1d8) + @atributosTirada.fuerza", "1d8 + @atributosTirada.fuerza +",
    "1d6[mtrol:attr:fuerza] + @atributosTirada.fuerza"
  ]) {
    const parsed = forge.parseAttributeRollFormula(formula);
    assert.equal(parsed.valid, false, formula);
    assert.ok(parsed.errors.length, formula);
    assert.throws(() => forge.expandAttributeRollFormula(formula, STATS), error => error.reasonCode === "ATTRIBUTE_ROLL_FORMULA_INVALID", formula);
  }
});

test("una fórmula sin la referencia nueva no se analiza ni cambia, salvo la etiqueta reservada", () => {
  for (const formula of ["2 * @atributos.fuerza", "-@atributos.fuerza", "floor(@atributos.fuerza)", "1d8 > 3", "", "  1d20 +  4 "]) {
    assert.equal(forge.parseAttributeRollFormula(formula).valid, true, formula);
    assert.deepEqual(forge.expandAttributeRollFormula(formula, STATS), { formula, components: [] });
  }
  assert.equal(forge.parseAttributeRollFormula("1d10[ MTROL:attr:fuerza]").valid, false);
});

test("§10.2: la expansión etiqueta el dado y escribe el bonificador como número", () => {
  const expanded = forge.expandAttributeRollFormula("1d8 + @atributosTirada.fuerza + @atributosTirada.aura - @atributos.fuerza", STATS);
  assert.equal(expanded.formula, "1d8 + (1d10[mtrol:attr:fuerza] + 5) + (1d10[mtrol:attr:aura] + 3) - @atributos.fuerza");
  assert.deepEqual(expanded.components, [
    { componentId: "attr:fuerza", attribute: "fuerza", bonus: 5 },
    { componentId: "attr:aura", attribute: "aura", bonus: 3 }
  ]);
  assert.equal(forge.expandAttributeRollFormula("@atributosTirada.fuerza", { fuerza: -2 }).formula, "(1d10[mtrol:attr:fuerza] - 2)");
  assert.throws(() => forge.expandAttributeRollFormula("@atributosTirada.suerte", STATS), /suerte/);
});

test("M5-03: d10 = 4 con Fuerza 5 y ×1,5 da 13", async () => {
  const { outcome, total } = await resolve("@atributosTirada.fuerza", [die(10, [4], "mtrol:attr:fuerza")]);
  assert.deepEqual(outcome.components.map(entry => [entry.value, entry.adjusted, entry.adjustment]), [[9, 13, 4]]);
  assert.equal(total, 13);
});

test("M5-04: crítico con extra 6 da C = 17 y 25", async () => {
  extras(10, 6);
  const { outcome, total, evaluation } = await resolve("@atributosTirada.fuerza", [die(10, [1], "mtrol:attr:fuerza")]);
  assert.equal(outcome.components[0].value, 17);
  assert.equal(total, 25);
  assert.deepEqual(evaluation.diceTrace, [
    { componentId: "attr:fuerza", dieIndex: 0, resultIndex: 0, initial: 1, extraIndexes: [0], chainValue: 12 }
  ]);
});

test("M5-05: cadena 1, 1, 6 da C = 23 y 34", async () => {
  extras(10, 1, 6);
  const { outcome, total, evaluation } = await resolve("@atributosTirada.fuerza", [die(10, [1], "mtrol:attr:fuerza")]);
  assert.equal(outcome.components[0].value, 23);
  assert.equal(total, 34);
  assert.deepEqual(evaluation.diceTrace[0].extraIndexes, [0, 1]);
});

test("M5-06: una pifia de cualquier dado, inicial o en la cadena, da 0 y no ajusta", async () => {
  const attribute = value => die(10, [value], "mtrol:attr:fuerza");
  for (const [dice, chain] of [
    [[die(8, [2]), attribute(4)], []], [[die(8, [5]), attribute(2)], []],
    [[attribute(1)], [2]], [[attribute(4), die(8, [1])], [2]]
  ]) {
    chain.forEach(value => extras(dice.at(-1).faces, value));
    const { outcome, total } = await resolve("1d8 + @atributosTirada.fuerza", dice);
    assert.equal(total, 0);
    assert.equal(outcome.adjustment, 0);
    assert.ok(outcome.components.every(entry => entry.adjustment === 0));
  }
});

test("M5-07: tres d10 con cadena propia; sólo se multiplica Fuerza con sus extras", async () => {
  extras(10, 5, 1, 4, 7);
  const { outcome, total, evaluation } = await resolve(
    "1d10 + @atributosTirada.fuerza + @atributosTirada.aura",
    [die(10, [1]), die(10, [1], "mtrol:attr:fuerza"), die(10, [1], "mtrol:attr:aura")]
  );
  assert.deepEqual(evaluation.diceTrace.map(entry => [entry.componentId, entry.extraIndexes, entry.chainValue]), [
    [null, [0], 10], ["attr:fuerza", [1, 2], 12], ["attr:aura", [3], 14]
  ]);
  assert.deepEqual(outcome.components.map(entry => [entry.attribute, entry.value, entry.adjustment]), [["fuerza", 17, 8], ["aura", 17, 0]]);
  assert.equal(total, 10 + 17 + 17 + 8);
});

test("M5-10: etiqueta perdida, repetida o dado alterado: sin multiplicador y con daño completo", async () => {
  const label = "mtrol:attr:fuerza";
  for (const [dice, expectedTotal] of [
    [[die(10, [4])], 9],
    [[die(10, [4], label), die(10, [3], label)], 12],
    [[die(10, [4, 3], label)], 12],
    [[die(8, [4], label)], 9],
    [[{ ...die(10, [4, 3], label), number: 1 }], 12]
  ]) {
    const { outcome, total } = await resolve("@atributosTirada.fuerza", dice);
    assert.equal(outcome.components[0].ambiguous, true);
    assert.equal(outcome.adjustment, 0);
    assert.equal(total, expectedTotal);
    assert.deepEqual(outcome.diagnostics.map(entry => [entry.code, entry.componentId]), [["ATTRIBUTE_COMPONENT_AMBIGUOUS", "attr:fuerza"]]);
  }
});

test("la ambigüedad de un componente no quita el multiplicador al otro", async () => {
  const { outcome } = await resolve("@atributosTirada.fuerza + @atributosTirada.aura",
    [die(10, [4], "mtrol:attr:fuerza"), die(10, [3])], { fuerza: 1.5, aura: 1.5 });
  assert.deepEqual(outcome.components.map(entry => [entry.ambiguous, entry.adjustment]), [[false, 4], [true, 0]]);
});

test("el piso se aplica una sola vez y no pierde una unidad por coma flotante", () => {
  assert.equal(forge.floorComponentProduct(20, 1.15), 23);
  assert.equal(forge.floorComponentProduct(9, 1.5), 13);
  assert.equal(forge.floorComponentProduct(9, 1), 9);
});

test("la traza es aditiva: mismas tiradas, orden y pausas, y no altera el Roll", async () => {
  const labelled = [die(10, [1], "mtrol:attr:fuerza"), die(8, [1, 5])];
  const plain = [die(10, [1]), die(8, [1, 5])];
  const runs = [];
  for (const dice of [labelled, plain]) {
    extras(10, 1, 6); extras(8, 4);
    const roll = baseRoll(dice), before = structuredClone(roll);
    const { diceTrace, ...evaluation } = await evaluate(roll);
    assert.deepEqual(roll, before);
    assert.equal(diceTrace.length, 3);
    runs.push({ events: [...events], evaluation: JSON.stringify(evaluation) });
  }
  assert.deepEqual(runs[0], runs[1]);
  assert.deepEqual(runs[0].events, ["sleep:2000", "roll:1d10", "sleep:2000", "roll:1d10", "sleep:2000", "roll:1d8"]);
});

test("la traza omite resultados descartados y conserva su posición original", async () => {
  const kept = die(6, [2, 5]);
  kept.results[0].active = false;
  const { diceTrace } = await evaluate(baseRoll([kept]));
  assert.deepEqual(diceTrace, [{ componentId: null, dieIndex: 0, resultIndex: 1, initial: 5, extraIndexes: [], chainValue: null }]);
});

test("M5-11: integrado E3, la autoridad usa este análisis; una raíz desconocida se sigue rechazando", () => {
  assert.equal(validateCanonicalFormula("1d8 + @atributosTirada.fuerza").valid, true);
  assert.equal(validateCanonicalFormula("2 * @atributosTirada.fuerza").valid, false);
  assert.match(validateCanonicalFormula("1d8 + @atributosDado.fuerza").errors.join(" "), /Referencia desconocida: @atributosDado/);
});
