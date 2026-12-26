// E1 — Oposición ya resuelta a favor del atacante, con el derecho de daño
// disponible y el turno listo para cerrarse. Los dobles son los de FG-H12.
import assert from "node:assert/strict";
import { authorityService } from "../../scripts/core/authority-service.js";
import { combat, damage, forgetLocalOperations, openOpposition, relieve, runtime, state, users } from "./opposition-response-fixture.mjs";
import { getReceiptFromRuntime } from "../../scripts/runtime/receipt-store.js";

export const BASIC_COST = { damageResolution: "onOppositionWin", damageMode: "enabled", damageCostType: "basic" };

// Con daño de resolución básico: MP −1. HP 20, dado 7 al pecho: HP 13.
export async function openDamage(t, { armor = 0, hp = 20, attackSystem = {}, passives = false, recursos = {}, cost = true } = {}) {
  const f = await openOpposition(t, { attackSystem: { ...(cost ? BASIC_COST : {}), damageSourceAttribute: "aura", ...attackSystem } });
  if (passives) {
    // Virtus (racial) devuelve MP y Maldición (Despertar) devuelve HP.
    f.attacker.system.identidad.raceId = "hada";
    f.attacker.system.recursos.nivel = 5;
    f.attacker.system.vitales.hp.value = 10;
    f.attacker.system.awakening = {
      grants: [{ grantId: "gm:one", source: "normalNarrative", sourcePassiveId: null, grantedAtLevel: 1, grantedBy: "gm", grantedAt: 1, reason: "" }],
      selections: [{ passiveId: "maldicion", grantId: "gm:one", selectedAt: 1, selectedAtLevel: 5, selectedBy: "gm", reason: "", activationVersion: 1 }]
    };
  }
  Object.assign(f.attacker.system.recursos, recursos);
  f.defender.system.vitales.hp.value = hp;
  if (armor > 0) {
    const item = { id: `armor-${f.id}`, uuid: `Item.armor-${f.id}`, name: "Peto", type: "objeto",
      system: { tipoObjeto: "armadura", equipado: true, slot: "pecho", defensa: armor }, flags: {},
      async update(changes) {
        if (state.dead) throw new Error("CLIENT_GONE");
        await state.onWrite?.({ phase: "before", kind: "item", detail: changes });
        item.system.defensa = changes["system.defensa"];
        await state.onWrite?.({ phase: "after", kind: "item", detail: changes });
      } };
    f.defender.items.set(item.id, item);
    f.defender.system.equipamiento.pecho = item.id;
    f.armor = item;
  }
  state.rolls = [3];
  await f.respond("r1", { item: f.dodge });
  state.rolled = 0;
  Object.assign(f.combatant.flags.mtrol.turnState, {
    actionConsumed: true, baseMovementRemaining: 0, extraMovementRemaining: 0
  });
  const right = () => runtime().pendingActions[f.id].damage;
  assert.equal(right().status, "available");
  const mark = state.messages.length;
  return Object.assign(f, {
    right, operationId: damage.getDamageOperationId(f.persisted()),
    roll: (rolls, options = {}) => {
      state.rolls = [...rolls];
      return damage.executeResolvedDamageAuthoritative(f.id, { requestingUserId: users.attacker.id, ...options });
    },
    receipt: suffix => getReceiptFromRuntime(runtime(), `${damage.getDamageOperationId(f.persisted())}${suffix ?? ""}`),
    messages: () => state.messages.slice(mark),
    totals: () => ({
      hp: f.defender.system.vitales.hp.value, mp: f.attacker.system.vitales.mp.value,
      attackerHp: f.attacker.system.vitales.hp.value,
      dharma: f.attacker.system.recursos.dharma, karma: f.attacker.system.recursos.karma,
      armor: f.armor && f.defender.items.has(f.armor.id) ? f.armor.system.defensa : null,
      turns: combat.nextTurnCalls, rolled: state.rolled
    }),
    query: () => damage.queryDamageOperationAuthoritative(f.id, { requestingUserId: game.user.id }),
    /** Pase completo del Primary vigente, como al adquirir la primacía. */
    pass: async () => {
      await f.recover();
      return damage.recoverDamageExecutions?.(null, { combats: [combat] });
    }
  });
}

/** Releva al Primary sin cambiar de cliente: el anterior sigue ejecutando. */
export function switchPrimary() {
  users.relief.active = true;
  authorityService.observeAuthority();
}

/** El mismo GM pierde y recupera la primacía. */
export function flapPrimary() {
  switchPrimary();
  users.relief.active = false;
  authorityService.observeAuthority();
}

export { forgetLocalOperations, relieve };
