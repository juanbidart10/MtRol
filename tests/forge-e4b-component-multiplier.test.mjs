// FORGE-01 E3 (integración) + E4b — `@atributosTirada` habilitado y multiplicador
// por componente (contrato §9, §9.1, §10 y §10.2; matriz M5; AC-13, 14, 16 y 38).
// Dobles de FG-H12 con un Roll que respeta etiquetas y paréntesis. Como en Foundry 14,
// `actor.system` es un DataModel: `getRollData` lo devuelve tal cual y `deepClone` no lo copia.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, damage, mpOf, openOpposition, state, users } from "./helpers/opposition-response-fixture.mjs";

const { validateCanonicalFormula } = await import("../scripts/actions/combat-ability-policy.js");
const { mtrolPrepararRollData } = await import("../scripts/rolls/formula-parser.js");
const { mtrolCrearFormulaVisual } = await import("../scripts/rolls/roll-formatter.js");
const { mtrolRoll } = await import("../scripts/rolls/mtrol-rolls.js");

const evaluated = [];
const sleeps = [];
let distort = dice => dice;
/** Suma de primer nivel con dados etiquetados y sustitución de datos, como Roll. */
class SumRoll extends globalThis.Roll {
  constructor(formula, data = {}) {
    const text = String(formula).replace(/@([a-zA-Z.]+)/g, (_match, path) => path.split(".").reduce((value, key) => value?.[key], data) ?? 0);
    super(text);
    this.dice = distort([...text.matchAll(/(\d+)d(\d+)(?:\[([^\]]+)\])?/g)].map(([, number, faces, flavor]) =>
      ({ number: Number(number), faces: Number(faces), options: flavor ? { flavor } : {}, results: [] })));
  }
  async evaluate() {
    evaluated.push(this.formula);
    for (const die of this.dice) {
      for (let index = 0; index < die.number; index++) {
        const result = state.rolls.shift();
        assert.notEqual(result, undefined, `Falta un dado para ${this.formula}`);
        die.results.push({ result, active: true });
      }
    }
    const values = this.dice.flatMap(die => die.results.map(({ result }) => result));
    // eslint-disable-next-line no-new-func
    this.total = Function(`return ${this.formula.replace(/\d+d\d+(\[[^\]]+\])?/g, () => `(${values.shift()})`)}`)();
    return this;
  }
}
SumRoll.validate = () => true;
globalThis.Roll = SumRoll;
damage.configureResolvedDamageDiceOptions({ sleep: async ms => { sleeps.push(ms); } });

/** `deepClone` de Foundry: un objeto que no es plano se devuelve sin copiar. */
const isPlain = value => [Object.prototype, null].includes(Object.getPrototypeOf(value));
globalThis.foundry.utils.deepClone = function deepClone(value) {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map(deepClone);
  return isPlain(value) ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, deepClone(entry)])) : value;
};
class SystemModel { constructor(data) { Object.assign(this, data); } }
function useDataModel(actor) {
  actor.system = new SystemModel(actor.system);
  actor.getRollData = () => actor.system;
}

const warnings = [];
globalThis.ui.notifications.warn = message => warnings.push(message);
test.beforeEach(() => { evaluated.length = 0; sleeps.length = 0; warnings.length = 0; distort = dice => dice; });

/** Daño del atacante (Fuerza 5, Aura 3). La localización se tira junto con la base, antes de los extras. */
async function launch(t, formula, dice, { raceId = "orco", attackSystem = {}, prepare = () => {} } = {}) {
  const f = await openOpposition(t, { attackSystem: { damageFormula: formula, danio: formula, ...attackSystem } });
  Object.assign(f.attacker.system.atributos, { fuerza: 5, aura: 3 });
  f.attacker.system.identidad.raceId = raceId;
  f.defender.system.vitales.hp = { value: 200, max: 200 };
  useDataModel(f.attacker);
  state.rolls = [3];
  await f.respond("r1", { item: f.dodge });
  prepare(f);
  evaluated.length = 0;
  const base = (formula.match(/1d|@atributosTirada/g) ?? []).length;
  state.rolls = [...dice.slice(0, base), 5, ...dice.slice(base)];
  await damage.executeResolvedDamageAuthoritative(f.id, { requestingUserId: users.attacker.id });
  assert.equal(state.rolls.length, 0, "quedaron dados sin tirar");
  return Object.assign(f, { total: f.persisted().damage.total, dealt: 200 - f.defender.system.vitales.hp.value });
}

// ------------------------------------------------------------- Habilitación (E3)
test("M5-09 y M5-11: la autoridad acepta la referencia sólo como sumando; el resto se rechaza sin cobrar", async t => {
  for (const formula of ["1d8 + @atributosTirada.fuerza", "@atributosTirada.fuerza + @atributosTirada.aura", "@atributos.fuerza + @atributosTirada.fuerza"]) {
    assert.deepEqual(validateCanonicalFormula(formula, { allowWeapons: true }).errors, [], formula);
  }
  for (const formula of ["2 * @atributosTirada.fuerza", "1d8 - @atributosTirada.fuerza", "floor(@atributosTirada.fuerza)", "(1d8 + @atributosTirada.fuerza)",
    "@atributosTirada.fuerza + @atributosTirada.fuerza", "@atributosTirada.magia", "@atributosTirada", "1d10[mtrol:attr:fuerza]"]) {
    assert.equal(validateCanonicalFormula(formula, { allowWeapons: true }).valid, false, formula);
    await assert.rejects(openOpposition(t, { attackSystem: { damageFormula: formula, danio: formula } }), /Configuración inválida/, formula);
  }
  const f = await openOpposition(t, { counterSystem: { damageFormula: "3", danio: "3", counterDamageFormula: "2 * @atributosTirada.fuerza" } });
  await assert.rejects(f.respond("r1"), /sólo puede sumarse/);
  assert.equal(mpOf(f.defender), 10);
});

test("AC-13: en la confrontación entra un d10 real, sin multiplicador, y se muestra con su nombre", async t => {
  const f = await openOpposition(t);
  Object.assign(f.attacker.system.atributos, { fuerza: 5 });
  f.attacker.system.identidad.raceId = "orco";
  const { data, etiquetas } = mtrolPrepararRollData(f.attacker);
  assert.equal(data.atributosTirada.fuerza, "(1d10[mtrol:attr:fuerza] + 5)");
  assert.equal(mtrolCrearFormulaVisual("1d20 + @atributosTirada.fuerza + @atributos.fuerza", etiquetas), "1d20 + (1d10 + FUERZA) + FUERZA");
  state.rolls = [12, 4];
  assert.equal((await mtrolRoll("1d20 + @atributosTirada.fuerza", f.attacker)).total, 21);
  state.rolls = [12, 2];
  const fumble = await mtrolRoll("1d20 + @atributosTirada.fuerza", f.attacker);
  assert.deepEqual([fumble.pifia, fumble.total], [true, 0]);
});

// ------------------------------------------------------------ Multiplicador (E4b)
for (const [id, formula, dice, expected] of [
  // v1.4.8: el valor plano también se redondea hacia abajo (5 × 1.5 = 7).
  ["M5-01", "2 * @atributos.fuerza", [], 14],
  ["M5-02a", "@atributos.fuerza + @atributos.fuerza", [], 14],
  ["M5-02b", "10 - @atributos.fuerza", [], 3],
  ["M5-03 (AC-14)", "@atributosTirada.fuerza", [4], 13],
  ["M5-04", "@atributosTirada.fuerza", [1, 6], 25],
  ["M5-05", "@atributosTirada.fuerza", [1, 1, 6], 34],
  ["M5-06 inicial", "@atributosTirada.fuerza", [2], 0],
  ["M5-06 cadena", "@atributosTirada.fuerza", [1, 2], 0],
  ["M5-06 otro dado", "1d10 + @atributosTirada.fuerza", [2, 4], 0],
  // Tres críticos con extras 6, 7 y 5: 12; Fuerza 14 + 5 = 19 → 28; Aura 10 + 3 = 13.
  ["M5-07", "1d10 + @atributosTirada.fuerza + @atributosTirada.aura", [1, 1, 1, 6, 7, 5], 12 + 28 + 13],
  ["M5-08", "@atributos.fuerza + @atributosTirada.fuerza", [4], 20]
]) {
  test(`${id}: ${formula} con [${dice}] = ${expected}`, async t => {
    const f = await launch(t, formula, dice);
    assert.equal(f.total, expected);
    assert.equal(f.attacker.system.atributos.fuerza, 5, "la pasiva no modifica al personaje en memoria");
    if (dice.includes(1)) assert.ok(sleeps.length > 0 && sleeps.every(ms => ms === 2000), "la cadena conserva sus pausas");
  });
}

test("sin la pasiva, o con la de otro atributo, no hay ajuste; Aura ajusta sólo Aura", async t => {
  assert.equal((await launch(t, "@atributosTirada.fuerza", [4], { raceId: "" })).total, 9);
  assert.equal((await launch(t, "@atributosTirada.fuerza + @atributosTirada.aura", [4, 4], { raceId: "gnomo" })).total, 9 + 10);
});

test("dos pasivas sobre el mismo atributo se multiplican entre sí y se redondea una vez", async () => {
  const { resolveEffects } = await import("../scripts/effects/effect-resolver.js");
  const { createEffectContext } = await import("../scripts/effects/effect-context.js");
  const effect = { type: "ATTRIBUTE_DAMAGE_MULTIPLIER", attribute: "fuerza", multiplier: 1.5, subject: "source", requiresCombat: false, priority: 100 };
  const run = formula => resolveEffects(createEffectContext({ phase: "DAMAGE_FORMULA_BUILD", sourceActor: { uuid: "Actor.a", system: {} }, formula,
    formulaData: { atributos: { fuerza: 5 } } }), { resolvePassives: actor => ({ passives: actor ? ["a", "b"].map(technicalId => ({ technicalId, effects: [effect] })) : [], diagnostics: [] }) });
  const component = run("@atributosTirada.fuerza");
  assert.deepEqual([component.componentMultipliers, component.formulaData.atributos.fuerza, component.appliedEffects.length], [{ fuerza: 2.25 }, 5, 2]);
  const legacy = run("@atributos.fuerza");
  assert.deepEqual([legacy.componentMultipliers, legacy.formulaData.atributos.fuerza], [{}, 11]);
});

test("M5-10: etiqueta perdida o repetida: daño completo sin multiplicar, y aviso al GM", async t => {
  for (const change of [
    dice => dice.map(die => ({ ...die, options: {} })),
    dice => dice.map(die => die.faces === 6 ? { ...die, options: { flavor: "mtrol:attr:fuerza" } } : die)
  ]) {
    const f = await launch(t, "1d6 + @atributosTirada.fuerza", [3, 4], { prepare: () => { distort = change; } });
    assert.equal(f.total, 12);
    assert.match(warnings.join(" "), /fuerza/i);
    distort = dice => dice;
    warnings.length = 0;
  }
});

test("el modificador contextual queda fuera del componente", async t => {
  const f = await launch(t, "@atributosTirada.fuerza", [4], { prepare: g => {
    for (const pending of [g.persisted(), actions.getPendingAction(g.id)]) pending.damage.modifiers = [{ sourceId: "gm-level-difference", sourceType: "gm-level-difference", label: "Diferencia de nivel", value: -5 }];
  } });
  assert.equal(f.total, 8);
});

test("el ajuste queda en la evidencia y en la tarjeta", async t => {
  const f = await launch(t, "@atributosTirada.fuerza", [4]);
  assert.equal(f.dealt, 13);
  const adjustment = { attribute: "fuerza", value: 9, adjusted: 13, adjustment: 4, die: 4, bonus: 5, multiplier: 1.5 };
  assert.deepEqual(f.persisted().damage.execution.roll.breakdown.attributeAdjustments, [adjustment]);
  const message = state.messages.findLast(entry => entry.flags?.mtrol?.damageTransactionId);
  assert.match(message.content, /Fuerza[^<]*9[^<]*13/i);
  // La tarjeta visible se arma sólo con estos metadatos: el contenido se reemplaza.
  assert.deepEqual(message.flags.mtrol.rollCard.attributeAdjustments, [adjustment]);
  assert.equal(message.flags.mtrol.rollCard.formula, "(1D10 + 5)");
  const plain = await launch(t, "@atributos.fuerza", [], { raceId: "" });
  assert.equal(Object.hasOwn(plain.persisted().damage.execution.roll.breakdown, "attributeAdjustments"), false);
});

test("AC-14 y variante: el contraataque ajusta su propia fórmula", async t => {
  const f = await openOpposition(t, { counterSystem: { damageFormula: "3", danio: "3", counterDamageFormula: "@atributosTirada.fuerza" } });
  Object.assign(f.defender.system.atributos, { fuerza: 5 });
  f.defender.system.identidad.raceId = "orco";
  f.attacker.system.vitales.hp = { value: 50, max: 50 };
  state.rolls = [15];
  await f.respond("r1");
  state.rolls = [4, 5];
  await damage.executeResolvedDamageAuthoritative(f.id, { requestingUserId: users.defender.id });
  assert.deepEqual([f.persisted().damage.total, f.persisted().damage.damageVariant], [13, "COUNTERATTACK"]);
});

test("dos daños seguidos con @atributos dan lo mismo y la Fuerza en memoria no cambia", async t => {
  const f = await launch(t, "2 * @atributos.fuerza", []);
  const { MTROL_EFFECT_PHASES } = await import("../scripts/effects/effect-types.js");
  const { resolveEffects } = await import("../scripts/effects/effect-resolver.js");
  const { createEffectContext } = await import("../scripts/effects/effect-context.js");
  for (let round = 0; round < 3; round++) {
    const { formulaData } = resolveEffects(createEffectContext({ phase: MTROL_EFFECT_PHASES.DAMAGE_FORMULA_BUILD, sourceActor: f.attacker,
      formula: "2 * @atributos.fuerza", formulaData: mtrolPrepararRollData(f.attacker).data, isCombat: true }));
    assert.equal(formulaData.atributos.fuerza, 7);
    assert.equal(formulaData.vitales, f.attacker.system.vitales, "el resto de los datos sigue disponible");
  }
  assert.equal(f.attacker.system.atributos.fuerza, 5);
});
