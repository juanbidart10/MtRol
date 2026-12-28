// v1.4.8 — Escenario de daño real (pendingAction → tirada → daño canónico) sobre los dobles de FG-H12.
// El Roll suma términos de primer nivel y respeta etiquetas, paréntesis y datos. No es evidencia de runtime.
import assert from "node:assert/strict";
import { combat, damage, openOpposition, state, users } from "./opposition-response-fixture.mjs";

export class SumRoll extends globalThis.Roll {
  constructor(formula, data = {}) {
    const text = String(formula).replace(/@([a-zA-Z.]+)/g, (_match, path) =>
      path.split(".").reduce((value, key) => value?.[key], data) ?? 0);
    super(text);
    this.dice = [...text.matchAll(/(\d*)d(\d+)(?:\[([^\]]+)\])?/gi)].map(([, number, faces, flavor]) =>
      ({ number: Number(number || 1), faces: Number(faces), options: flavor ? { flavor } : {}, results: [] }));
  }
  async evaluate() {
    for (const die of this.dice) {
      for (let index = 0; index < die.number; index++) {
        const result = state.rolls.shift();
        assert.notEqual(result, undefined, `Falta un dado para ${this.formula}`);
        state.used.push({ faces: die.faces, result });
        die.results.push({ result, active: true });
      }
    }
    const totals = this.dice.map(die => die.results.reduce((sum, { result }) => sum + result, 0));
    // eslint-disable-next-line no-new-func
    this.total = Function(`return ${this.formula.replace(/\d*d\d+(\[[^\]]+\])?/gi, () => `(${totals.shift()})`)}`)();
    return this;
  }
}
SumRoll.validate = () => true;
globalThis.Roll = SumRoll;
damage.configureResolvedDamageDiceOptions({ sleep: async () => {} });

/** Despertar activo: cupo del GM y selección confirmada. */
export function awaken(actor, passiveId) {
  actor.system.recursos.nivel = 10;
  actor.system.awakening = {
    grants: [{ id: "g1", source: "gmOverride" }],
    selections: [{ grantId: "g1", passiveId, activationVersion: 1, selectedAt: 1 }]
  };
}

export function equip(actor, slot, system, id = `${slot}-${actor.id}`) {
  const item = {
    id, uuid: `${actor.uuid}.Item.${id}`, name: id, type: "objeto", flags: {}, parent: actor, system: { defensa: 0, ...system },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async update(changes) {
      for (const [path, value] of Object.entries(changes)) if (path === "system.defensa") item.system.defensa = value;
      return item;
    }
  };
  actor.items.set(id, item);
  actor.system.equipamiento[slot] = id;
  return item;
}

/** Suma al objetivo al combate: `requiresCombat` exige que participe. */
export function joinCombat(actor) {
  const combatant = { id: `combatant-${actor.id}`, actor, flags: {} };
  combat.combatants.push(combatant);
  return combatant;
}

/**
 * Prepara un ataque con daño concedido. `dice` van en el orden de tirada; la
 * localización se tira junto con la base, antes de los extras de una cadena.
 */
export async function prepareAttack(t, {
  formula, race = "", awakening = null, attributes = {}, weapons = [], attackSystem = {}, prepare = () => {}
}) {
  state.used = [];
  const f = await openOpposition(t, { attackSystem: { damageFormula: formula, danio: formula, ...attackSystem } });
  Object.assign(f.attacker.system.atributos, attributes);
  f.attacker.system.identidad.raceId = race;
  if (awakening) awaken(f.attacker, awakening);
  weapons.forEach((danio, index) => equip(f.attacker, ["manoDer", "manoIzq"][index], { tipoObjeto: "arma", danio }));
  f.defender.system.vitales.hp = { value: 200, max: 200 };
  state.rolls = [3];
  await f.respond("r1", { item: f.dodge });
  await prepare(f);
  state.used = [];
  return f;
}

export async function strike(f, base, { chain = [], location = 5 } = {}) {
  state.rolls = [...base, location, ...chain];
  await damage.executeResolvedDamageAuthoritative(f.id, { requestingUserId: users.attacker.id });
  assert.equal(state.rolls.length, 0, "quedaron dados sin tirar");
  return Object.assign(f, {
    total: f.persisted().damage.total,
    dealt: 200 - f.defender.system.vitales.hp.value,
    breakdown: f.persisted().damage.execution.roll.breakdown
  });
}

export const attack = async (t, options, base, rolls) => strike(await prepareAttack(t, options), base, rolls);
