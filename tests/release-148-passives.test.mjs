// v1.4.8 — PASSIVE-CORE-01, Inquebrantable, Sed de Batalla (Orco) y Elemental (Gnomo).
// Pruebas automáticas con dobles de Foundry: no reemplazan la certificación en runtime.
import assert from "node:assert/strict";
import test from "node:test";
import { combat, damage, openOpposition, state, users } from "./helpers/opposition-response-fixture.mjs";
import { attack, awaken, equip, joinCombat, prepareAttack, strike } from "./helpers/release-148-fixture.mjs";

const { prepareDamageFormulaContext } = damage;
const { aplicarDanioCanonicoAutorizado } = await import("../scripts/combat/damage-authorized.js");
const { getCombatantForActor } = await import("../scripts/combat/turn-system.js");
const attributeFormula = await import("../scripts/rolls/attribute-roll-formula.js");

// ------------------------------------------------------------------ Orco y Gnomo
const TABLE = [[9, 5, 15, 36], [8, 5, 18, 37], [7, 4, 10, 26], [6, 3, 12, 25], [4, 2, 0, 9], [5, 5, 20, 35], [3, 1, 5, 11]];

for (const [race, attribute] of [["orco", "fuerza"], ["gnomo", "aura"]]) {
  for (const [die, bonus, weapon, expected] of TABLE) {
    for (const root of ["atributos", "atributosTirada"]) {
      const formula = root === "atributos" ? `1d10 + @atributos.${attribute} + @armas` : `@atributosTirada.${attribute} + @armas`;
      test(`${race}: ${formula} con dado ${die}, bonificador ${bonus} y armas ${weapon} = ${expected}`, async t => {
        const f = await attack(t, { formula, race, attributes: { [attribute]: bonus }, weapons: weapon ? [weapon] : [] }, [die]);
        assert.equal(f.total, expected);
        assert.equal(f.dealt, expected, "lo aplicado es lo mostrado");
        assert.deepEqual(state.used.map(({ faces }) => faces), [10, 10], "un dado de atributo y la localización: nada se vuelve a tirar");
      });
    }
  }
}

test("dos armas: se suman enteras después del multiplicador", async t => {
  assert.equal((await attack(t, { formula: "1d10 + @atributos.fuerza + @armas", race: "orco", attributes: { fuerza: 5 }, weapons: [10, 8] }, [8])).total, 37);
});

const TWO = "1d10 + @atributos.fuerza + 1d10 + @atributos.aura + @armas";
for (const [label, race, awakening, expected] of [
  ["sin pasivas", "", null, 35], ["Orco", "orco", null, 41], ["Gnomo", "gnomo", null, 40], ["Orco con Despertar Gnomo", "orco", "elemental", 46],
  ["Gnomo con Despertar Orco", "gnomo", "sed_de_batalla", 46], ["Humano con Despertar Orco", "humano", "sed_de_batalla", 41], ["Humano con Despertar Gnomo", "humano", "elemental", 40]
]) {
  for (const formula of [TWO, "@atributosTirada.fuerza + @atributosTirada.aura + @armas"]) {
    test(`Fuerza 8+5, Aura 6+4 y arma 12, ${label}: ${expected} (${formula.includes("Tirada") ? "Forja" : "fórmula anterior"})`, async t => {
      const f = await attack(t, { formula, race, awakening, attributes: { fuerza: 5, aura: 4 }, weapons: [12] }, [8, 6]);
      assert.equal(f.total, expected);
    });
  }
}

test("la pasiva no alcanza al otro atributo: Gnomo con Fuerza y Orco con Aura quedan sin ajuste", async t => {
  assert.equal((await attack(t, { formula: "1d10 + @atributos.fuerza", race: "gnomo", attributes: { fuerza: 5 } }, [8])).total, 13);
  assert.equal((await attack(t, { formula: "1d10 + @atributos.aura", race: "orco", attributes: { aura: 5 } }, [8])).total, 13);
  assert.equal((await attack(t, { formula: "1d10 + 7", race: "gnomo" }, [8])).total, 15);
});

test("raza y Despertar con la misma pasiva aplican una sola vez", async t => {
  assert.equal((await attack(t, { formula: "1d10 + @atributos.fuerza", race: "orco", awakening: "sed_de_batalla", attributes: { fuerza: 5 } }, [8])).total, 19);
});

test("magia y daño híbrido: Aura se multiplica igual y los otros dados no", async t => {
  const magical = { categoria: "hechizo", damageType: "magical" };
  assert.equal((await attack(t, { formula: "1d10 + @atributos.aura + 2d6", race: "gnomo", attributes: { aura: 5 }, attackSystem: magical }, [9, 4, 3])).total, 21 + 7);
  assert.equal((await attack(t, { formula: "1d8 + 1d10 + @atributos.aura + 3", race: "gnomo", attributes: { aura: 5 } }, [6, 9])).total, 6 + 21 + 3);
});

test("varios d10 de distinto origen: sólo el que acompaña al atributo", async t => {
  const extra = await attack(t, { formula: "1d10 + @atributos.fuerza + 1d10", race: "orco", attributes: { fuerza: 5 } }, [8, 9]);
  assert.equal(extra.total, 19 + 9);
  const reversed = await attack(t, { formula: "@atributos.fuerza + 1d10 + @armas", race: "orco", attributes: { fuerza: 5 }, weapons: [18] }, [8]);
  assert.equal(reversed.total, 37);
});

test("fórmula dudosa: la pasiva toma el primer d10 y el bonificador (decisión de Juan, 28/12/2026)", async t => {
  const two = { formula: "2d10 + @atributos.aura", attributes: { aura: 5 } };
  assert.equal((await attack(t, { ...two, race: "gnomo" }, [9, 4])).total, 21 + 4);
  assert.equal((await attack(t, { ...two, race: "" }, [9, 4])).total, 18);
  // Crítico en el segundo d10: 6 × 2 = 12, sin multiplicar. Pifia en cualquiera: 0.
  assert.equal((await attack(t, { ...two, race: "gnomo" }, [9, 1], { chain: [6] })).total, 21 + 12);
  assert.equal((await attack(t, { ...two, race: "gnomo" }, [9, 2])).total, 0);
  // Un solo d10 para dos atributos: acompaña al que tiene la pasiva, y nunca a los dos.
  const shared = { formula: "1d10 + @atributos.fuerza + @atributos.aura", attributes: { fuerza: 5, aura: 4 } };
  assert.equal((await attack(t, { ...shared, race: "orco" }, [8])).total, 19 + 4);
  assert.equal((await attack(t, { ...shared, race: "gnomo" }, [8])).total, 5 + 18);
  assert.equal((await attack(t, { ...shared, race: "orco", awakening: "elemental" }, [8])).total, 19 + 6);
  // Dentro de una multiplicación no hay un sumando que tomar: sólo el bonificador.
  assert.equal((await attack(t, { formula: "2 * (1d10 + @atributos.fuerza)", race: "orco", attributes: { fuerza: 5 } }, [8])).total, 2 * (8 + 7));
});

test("crítico y pifia: la cadena del dado del atributo entra al ×1.5; la de otro dado no; la pifia da 0", async t => {
  const options = { formula: "1d10 + @atributos.fuerza + @armas", race: "orco", attributes: { fuerza: 5 }, weapons: [10] };
  // 1 natural + extra 6 × 2 = 12; (12 + 5) × 1.5 = 25.5 → 25.
  assert.equal((await attack(t, options, [1], { chain: [6] })).total, 25 + 10);
  // 1 + 1 + 6: 6 × 3 = 18 → (18 + 5) × 1.5 = 34.5 → 34.
  const plain = await attack(t, { ...options, race: "" }, [1], { chain: [1, 6] });
  const orc = await attack(t, options, [1], { chain: [1, 6] });
  assert.equal(orc.total - 10, Math.floor((plain.total - 10) * 1.5));
  assert.equal((await attack(t, options, [2])).total, 0);
  assert.equal((await attack(t, options, [1], { chain: [2] })).total, 0);
  // Crítico en un d8 aparte: 5 × 2 = 10 sin multiplicar.
  assert.equal((await attack(t, { formula: "1d8 + 1d10 + @atributos.fuerza", race: "orco", attributes: { fuerza: 5 } }, [1, 8], { chain: [5] })).total, 10 + 19);
});

test("contraataque: el Orco que responde ajusta su propio daño con una fórmula anterior", async t => {
  const formula = "1d10 + @atributos.fuerza + @armas";
  const f = await openOpposition(t, { counterSystem: { damageFormula: formula, danio: formula } });
  Object.assign(f.defender.system.atributos, { fuerza: 5 });
  f.defender.system.identidad.raceId = "orco";
  equip(f.defender, "manoDer", { tipoObjeto: "arma", danio: 18 });
  f.attacker.system.vitales.hp = { value: 100, max: 100 };
  state.used = [];
  state.rolls = [15];
  await f.respond("r1");
  state.rolls = [8, 5];
  await damage.executeResolvedDamageAuthoritative(f.id, { requestingUserId: users.defender.id });
  assert.equal(f.persisted().damage.total, 37);
});

test("actor de tipo character: mismas pasivas que un personaje", async t => {
  const f = await prepareAttack(t, { formula: "1d10 + @atributos.fuerza + @armas", race: "orco", attributes: { fuerza: 5 }, weapons: [18], prepare: g => {
    g.attacker.type = "character";
    g.defender.type = "character";
    g.defender.system.identidad.raceId = "enano";
    g.defender.system.atributos.resistencia = 5;
    joinCombat(g.defender);
  } });
  await strike(f, [8]);
  assert.deepEqual([f.total, f.dealt], [37, 27]);
});

test("el desglose guarda dado, bonificador y multiplicador, y la tarjeta los muestra", async t => {
  const f = await attack(t, { formula: "1d10 + @atributos.fuerza + @armas", race: "orco", attributes: { fuerza: 5 }, weapons: [18] }, [8]);
  const expected = [{ attribute: "fuerza", value: 13, adjusted: 19, adjustment: 6, die: 8, bonus: 5, multiplier: 1.5 }];
  assert.deepEqual(f.breakdown.attributeAdjustments, expected);
  const message = state.messages.findLast(entry => entry.flags?.mtrol?.damageTransactionId);
  assert.deepEqual(message.flags.mtrol.rollCard.attributeAdjustments, expected);
  assert.match(message.content, /fuerza: 8 \+ 5 = 13, ×1\.5 = 19/i);
});

test("propiedad: para todo dado y bonificador ordinario, sólo el atributo se multiplica y se redondea hacia abajo", async t => {
  const f = await prepareAttack(t, { formula: "1d10 + @atributos.fuerza + @armas", race: "orco" });
  for (let bonus = 0; bonus <= 20; bonus++) {
    f.attacker.system.atributos.fuerza = bonus;
    const prepared = prepareDamageFormulaContext({ actor: f.attacker, formula: "1d10 + @atributos.fuerza + @armas", damage: { combatId: combat.id } });
    assert.equal(prepared.rollFormula, `(1d10[mtrol:attr:fuerza] + ${bonus}) + @armas`);
    assert.equal(prepared.formulaData.atributos.fuerza, bonus, "el bonificador no se multiplica dos veces");
    for (let die = 3; die <= 10; die++) {
      const { components: [component] } = attributeFormula.resolveAttributeComponents({
        components: prepared.components, identity: { "attr:fuerza": true }, multipliers: prepared.resolution.componentMultipliers,
        evaluation: { diceTrace: [{ componentId: "attr:fuerza", initial: die, chainValue: null }] }
      });
      assert.equal(component.adjusted, Math.floor((die + bonus) * 3 / 2));
      assert.ok(Number.isInteger(component.adjusted) && component.adjusted >= component.value);
    }
  }
});

test("reconocimiento del dado del atributo en fórmulas anteriores", () => {
  const { bindLegacyAttributeDice: bind } = attributeFormula;
  for (const [formula, expected, attributes = ["fuerza"]] of [
    ["1d10 + @atributos.fuerza", "@atributosTirada.fuerza"], ["d10+@atributos.fuerza", "@atributosTirada.fuerza"], ["1D10 + @atributos.fuerza - 2", "@atributosTirada.fuerza - 2"],
    ["(1d10 + @atributos.fuerza) + @armas", "@atributosTirada.fuerza + @armas"], ["-2 + 1d10 + 1d6 + @atributos.fuerza", "-2 + @atributosTirada.fuerza + 1d6"],
    ["1d10 + @atributos.fuerza + 1d10 + @atributos.aura", "@atributosTirada.fuerza + 1d10 + @atributos.aura"],
    ["1d10 + @atributos.fuerza + 1d10 + @atributos.aura", "@atributosTirada.fuerza + @atributosTirada.aura", ["fuerza", "aura"]],
    ["1d10 + @atributos.fuerza + @atributosTirada.aura", "@atributosTirada.fuerza + @atributosTirada.aura"],
    ["2d10 + @atributos.fuerza", "@atributosTirada.fuerza + 1d10"], ["3d10 + @atributos.fuerza + @atributos.aura", "@atributosTirada.fuerza + @atributosTirada.aura + 1d10", ["fuerza", "aura"]],
    ["1d10 + @atributos.fuerza + @atributos.aura", "@atributosTirada.aura + @atributos.fuerza", ["aura"]],
    ["1d10 + @atributos.fuerza + 3 + 2d10 + 1d6 + @atributos.aura", "1d10 + @atributos.fuerza + 3 + @atributosTirada.aura + 1d10 + 1d6", ["aura"]],
    ["@atributos.fuerza + 1d10 + @atributos.aura", "@atributos.fuerza + @atributosTirada.aura", ["fuerza", "aura"]],
    ["1d10 + @atributos.fuerza + @atributos.fuerza", "@atributosTirada.fuerza + @atributos.fuerza"]
  ]) assert.equal(bind(formula, attributes), expected, formula);
  for (const formula of ["", "1d10", "1d10[Espada] + @atributos.fuerza", "1d10 - @atributos.fuerza", "-1d10 + @atributos.fuerza", "1d10 + 2 * @atributos.fuerza",
    "1d10 + @atributos.fuerza + @atributosTirada.fuerza", "2d10[Espada] + @atributos.fuerza", "1d10 + 5 + max(@atributos.fuerza, 3)",
    "1d10 + @atributos.aura", "1d10 + @atributos.fuerza > 5", "1d10 + (@atributos.fuerza"]) assert.equal(bind(formula, ["fuerza"]), formula, formula);
  assert.equal(bind("1d10 + @atributos.fuerza", []), "1d10 + @atributos.fuerza");
});

// ------------------------------------------------------------------ Inquebrantable
let sequence = 0;
async function hit(t, { damage: danio, resistance, armor = 0, slot = "cabeza", race = "enano", awakening = null, transactionId = `inq-${++sequence}`, prepare = () => {}, combatId = combat.id }) {
  const f = await openOpposition(t);
  const target = f.defender;
  target.system.identidad.raceId = race;
  target.system.atributos.resistencia = resistance;
  target.system.vitales.hp = { value: 100, max: 100 };
  if (awakening) awaken(target, awakening);
  if (armor) equip(target, slot, { tipoObjeto: "armadura", defensa: armor });
  joinCombat(target);
  await prepare(f, target);
  const apply = () => aplicarDanioCanonicoAutorizado({ attackerActor: f.attacker, targetActor: target, transactionId,
    payload: { danio, slot, numeroLocalizacion: 1, combatId } });
  const receipt = await apply();
  return { target, receipt, result: receipt.result, apply, lost: 100 - target.system.vitales.hp.value };
}

for (const [danio, resistance, expected] of [[25, 5, 15], [25, 4, 17], [25, 3, 19], [25, 2, 21], [25, 1, 23], [25, 0, 25], [10, 5, 0], [5, 5, 0], [0, 5, 0], [45, 5, 35]]) {
  test(`Inquebrantable: daño ${danio} con Resistencia ${resistance} quita ${expected} HP`, async t => {
    assert.equal((await hit(t, { damage: danio, resistance })).lost, expected);
  });
}

test("Inquebrantable, caso principal: cabeza 45, casco 20, Resistencia 5 → casco roto y 15 HP", async t => {
  const { target, result, lost } = await hit(t, { damage: 45, resistance: 5, armor: 20 });
  assert.deepEqual([result.danioAbsorbido, result.danioMitigadoPasiva, result.hpPerdido, lost], [20, 10, 15, 15]);
  assert.equal(result.itemDestruido, true);
  assert.equal(target.system.equipamiento.cabeza, "");
});

test("Inquebrantable: absorción total conserva durabilidad y no se aplica; sin pasiva no reduce", async t => {
  const full = await hit(t, { damage: 12, resistance: 5, armor: 20 });
  assert.deepEqual([full.lost, full.result.danioMitigadoPasiva, full.target.items.get(full.target.system.equipamiento.cabeza).system.defensa], [0, 0, 8]);
  assert.equal((await hit(t, { damage: 45, resistance: 5, armor: 20, race: "" })).lost, 25);
});

test("Inquebrantable por Despertar da lo mismo; repetida con la raza no se duplica", async t => {
  assert.equal((await hit(t, { damage: 45, resistance: 5, armor: 20, race: "humano", awakening: "inquebrantable" })).lost, 15);
  assert.equal((await hit(t, { damage: 45, resistance: 5, armor: 20, awakening: "inquebrantable" })).lost, 15);
});

test("Inquebrantable: repetir la misma transacción no vuelve a descontar", async t => {
  const f = await hit(t, { damage: 45, resistance: 5, armor: 20 });
  const again = await f.apply();
  assert.equal(f.target.system.vitales.hp.value, 85);
  assert.equal(again.result.hpPerdido, 15);
});

test("Inquebrantable: el GM mira otro combate y la reducción sigue valiendo", async t => {
  const other = { id: "combat-otro", started: true, round: 1, turn: 0, flags: {}, combatants: [], turns: [], update: combat.update };
  t.after(() => { game.combat = combat; });
  const { lost } = await hit(t, { damage: 25, resistance: 5, prepare: () => { game.combat = other; } });
  assert.equal(lost, 15);
});

test("Inquebrantable: fuera de combate, o si el objetivo no participa, no reduce", async t => {
  assert.equal((await hit(t, { damage: 25, resistance: 5, combatId: "combat-inexistente" })).lost, 25);
  assert.equal((await hit(t, { damage: 25, resistance: 5, prepare: () => { combat.combatants.pop(); } })).lost, 25);
});

test("Inquebrantable: un ataque con dos armas es una sola instancia de daño", async t => {
  const f = await prepareAttack(t, { formula: "1d10 + @atributos.fuerza + @armas", race: "", attributes: { fuerza: 5 }, weapons: [18, 14], prepare: g => {
    g.defender.system.identidad.raceId = "enano";
    g.defender.system.atributos.resistencia = 5;
    equip(g.defender, "cabeza", { tipoObjeto: "armadura", defensa: 20 });
    joinCombat(g.defender);
  } });
  await strike(f, [8], { location: 1 });
  assert.deepEqual([f.total, f.dealt], [45, 15]);
  const { received } = state.messages.findLast(entry => entry.flags?.mtrol?.damageTransactionId).flags.mtrol.rollCard;
  assert.deepEqual(received, { targetActorUuid: f.defender.uuid, initial: 45, armorName: `cabeza-${f.defender.id}`, absorbed: 20, passiveReduction: 10, hpLoss: 15 });
});

test("Inquebrantable: token no vinculado usa su propia Resistencia y su propio HP", async t => {
  let base;
  const { lost, target } = await hit(t, { damage: 25, resistance: 5, prepare: (f, defender) => {
    base = { id: defender.id, uuid: `Actor.${defender.id}`, system: structuredClone({ ...defender.system }) };
    defender.uuid = `Scene.s.Token.t1.Actor.${defender.id}`;
    defender.isToken = true;
    state.registry.set(defender.uuid, defender);
  } });
  assert.equal(lost, 15);
  assert.equal(base.system.vitales.hp.value, 100);
  assert.equal(getCombatantForActor(target, combat)?.actor, target);
});

test("propiedad de Inquebrantable: nunca negativa, monótona y nunca aumenta el daño", async () => {
  const { applyFlatDamageReductionFromAttribute } = await import("../scripts/effects/effect-handlers.js");
  for (let resistance = 0; resistance <= 12; resistance++) {
    let previous = 0;
    for (let danio = 0; danio <= 60; danio++) {
      const { after } = applyFlatDamageReductionFromAttribute(
        { currentDamage: danio, context: { targetActor: { system: { atributos: { resistencia: resistance } } } } },
        { attribute: "resistencia", multiplier: 2 });
      assert.equal(after, Math.max(0, danio - resistance * 2));
      assert.ok(after >= previous && after <= danio);
      previous = after;
    }
  }
});
