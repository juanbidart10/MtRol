// =========================
// MTROL - ACTION DESCRIPTION (HUD-ENGINE-API · lectura)
// =========================
// `describeAction` es una proyección de presentación de `prepareActionEvaluation`
// (misma preparación que la ejecución) más las mismas puertas nativas que recorre la
// ejecución (`getActionGuard`, cooldown, `calcularConsumoMP`, slot especial, GM
// requerido), en el mismo orden. Sólo lectura: sin Roll, sin escrituras, sin consumo,
// sin turno, sin sockets ni notificaciones.
// =========================

import {
  deepFreeze,
  prepareActionEvaluation,
  snapshotTurnContext
} from "./action-evaluation.js";
import { resolveActionDefinition } from "./action-definition-resolver.js";
import { getCompetenceExecutionModes } from "./competence-mode-service.js";
import { getUseResolution, isReactiveUse, USE_RESOLUTIONS } from "./opposition-policy.js";
import { MTROL_CATEGORIES } from "../core/categories.js";
import {
  getActionGuard,
  getAttributeFollowUpTargetGuard,
  getItemCooldownStatus,
  getTurnContext
} from "../combat/turn-system.js";
import { calcularConsumoMP } from "../combat/mp-engine.js";
import {
  findSpecialAbilitySlotForItem,
  MTROL_ORB_CONTEXTUAL_HANDLER,
  validateSpecialAbilityExecution
} from "../combat/special-ability-service.js";
import { classifyCombatActionNature } from "../combat/combat-library-view-model.js";
import { getPrimaryActiveGM, MTROL_GM_REQUIRED_MESSAGE } from "../core/socket-requests.js";
import { formulaHasDharmaEligibleDice } from "../rolls/dharma-engine.js";
import { FX_ATRIBUTOS } from "../constants/attribute-fx.js";

export const ACTION_DESCRIPTION_REASON_CODES = Object.freeze({
  ITEM_TYPE_INVALID: "ITEM_TYPE_INVALID",
  ATTRIBUTE_UNKNOWN: "ATTRIBUTE_UNKNOWN",
  SPECIAL_LOCKED: "SPECIAL_LOCKED",
  SPECIAL_SLOT_REQUIRED: "SPECIAL_SLOT_REQUIRED",
  SPECIAL_INVALID: "SPECIAL_INVALID",
  TURN_CONTEXT_STALE: "TURN_CONTEXT_STALE",
  COOLDOWN: "COOLDOWN",
  TURN_GUARD: "TURN_GUARD",
  REACTION_ONLY: "REACTION_ONLY",
  FOLLOW_UP_TARGET: "FOLLOW_UP_TARGET",
  GM_REQUIRED: "GM_REQUIRED",
  MODIFIERS_INVALID: "MODIFIERS_INVALID",
  FORMULA_INVALID: "FORMULA_INVALID",
  PASSIVE: "PASSIVE",
  TARGET_REQUIRED: "TARGET_REQUIRED",
  MP_INSUFFICIENT: "MP_INSUFFICIENT",
  NO_FORMULA: "NO_FORMULA",
  USE_SELECTION_REQUIRED: "USE_SELECTION_REQUIRED"
});

const CODES = ACTION_DESCRIPTION_REASON_CODES;

export const DEFAULT_ACTION_DESCRIPTION_DEPS = Object.freeze({
  getActionGuard,
  getAttributeFollowUpTargetGuard,
  getItemCooldownStatus,
  getTurnContext,
  calcularConsumoMP,
  findSpecialAbilitySlotForItem,
  validateSpecialAbilityExecution,
  getPrimaryActiveGM
});

function kindOverrideForMode(mode) {
  if (mode === "movement") return "movement";
  if (mode === "attack") return "offensive";
  return null;
}

function sameTurn(a, b) {
  if (!a || !b) return true;
  return a.combatId === b.combatId && a.round === b.round && a.turn === b.turn &&
    a.combatantId === b.combatantId;
}

function restriction(code, humanReason, { blocking = true } = {}) {
  return { code, humanReason, blocking };
}

function describeItemGates({ actor, item, prepared, mode, specialSlot, user, turnContext, deps }) {
  const restrictions = [];
  const byUse = getUseResolution(item) === USE_RESOLUTIONS.BY_USE;

  // 1. Slot de Habilidad Especial (misma comprobación que `_executeCompetenciaRoll`).
  if (specialSlot === null || specialSlot === undefined) {
    const assigned = deps.findSpecialAbilitySlotForItem(actor, item);
    if (assigned?.locked) restrictions.push(restriction(CODES.SPECIAL_LOCKED, `${assigned.label} está bloqueada.`));
    else if (assigned?.handler === MTROL_ORB_CONTEXTUAL_HANDLER) {
      restrictions.push(restriction(CODES.SPECIAL_SLOT_REQUIRED,
        `${item.name} debe ejecutarse desde su slot de Habilidad Especial.`));
    }
  } else {
    try {
      deps.validateSpecialAbilityExecution(actor, item, { slot: specialSlot, mode });
    } catch (error) {
      restrictions.push(restriction(CODES.SPECIAL_INVALID, error.message));
    }
  }

  // 2. Turno y cooldown (mismo guard que la ejecución).
  const live = snapshotTurnContext(deps.getTurnContext());
  if (!sameTurn(prepared.inputs.turnContext, live)) {
    restrictions.push(restriction(CODES.TURN_CONTEXT_STALE, "El contexto de turno cambió; vuelve a consultar."));
  }
  const cooldown = deps.getItemCooldownStatus(item, turnContext);
  const guard = deps.getActionGuard(actor, item, {
    kindOverride: kindOverrideForMode(mode), ...(byUse ? { actionUse: { use: prepared.inputs.use } } : {})
  });
  // Con `by-use` cuentan los usos de este momento: los reactivos al responder, los propios si no.
  const currentUses = prepared.uses.filter(entry => entry.reactive === (guard.reactive === true));
  const responding = byUse && guard.reactive === true;
  // El uso implícito del turno propio no describe una respuesta.
  const use = responding && !isReactiveUse(prepared.inputs.use) ? null : prepared.inputs.use;
  const definition = resolveActionDefinition(item, { declaredMode: mode, use });
  const canMove = currentUses.some(entry => entry.use === "MOVEMENT");
  const useOpen = byUse && !use && currentUses.length > 1;
  const reactionOnly = byUse
    ? !guard.reactive && currentUses.length === 0 && prepared.uses.length > 0
    : definition.capabilities?.includes("DODGE") && definition.capabilities?.includes("REACTION") && !guard.reactive;
  if (!guard.allowed && !(byUse && reactionOnly)) {
    restrictions.push(restriction(cooldown?.available === false ? CODES.COOLDOWN : CODES.TURN_GUARD,
      guard.reason ?? "Acción no disponible."));
  }

  // 3. Sólo reacción.
  if (reactionOnly) {
    restrictions.push(restriction(CODES.REACTION_ONLY,
      `${item.name} sólo puede usarse para responder una oposición activa.`));
  }

  // 4. Ataque de seguimiento por atributo.
  if (guard.attributeFollowUp) {
    const followUp = deps.getAttributeFollowUpTargetGuard(actor, prepared.inputs.target
      ? { uuid: prepared.inputs.target.tokenUuid, actor: { uuid: prepared.inputs.target.actorUuid } }
      : null);
    if (!followUp?.allowed) restrictions.push(restriction(CODES.FOLLOW_UP_TARGET, followUp?.reason ?? ""));
  }

  // 5. Coste MP y GM requerido.
  const mp = deps.calcularConsumoMP(actor, item);
  if (user?.isGM !== true && Number(mp.costoTotal) > 0 && !deps.getPrimaryActiveGM()) {
    restrictions.push(restriction(CODES.GM_REQUIRED, MTROL_GM_REQUIRED_MESSAGE));
  }

  // 6. Validaciones de `resolverCompetencia`, en su orden.
  if (prepared.formula.configured && !prepared.formula.valid) {
    restrictions.push(restriction(CODES.FORMULA_INVALID,
      `Configuración inválida de ${item.name}: ${prepared.formula.errors.join(" ")}`));
  }
  if (prepared.categoria === MTROL_CATEGORIES.PASIVA) {
    restrictions.push(restriction(CODES.PASSIVE, `${item.name} es una habilidad pasiva.`));
  }
  if (prepared.requiresTarget && !prepared.inputs.target && !responding && !(byUse && reactionOnly)) {
    restrictions.push(useOpen && canMove
      ? restriction(CODES.TARGET_REQUIRED, `Seleccioná un objetivo para atacar con ${item.name}.`, { blocking: false })
      : restriction(CODES.TARGET_REQUIRED, `Seleccioná un objetivo antes de usar ${item.name}.`));
  }
  if (Number(mp.mpActual) < Number(mp.costoTotal)) {
    restrictions.push(restriction(CODES.MP_INSUFFICIENT,
      `${actor.name} no tiene suficiente MP. Necesita ${mp.costoTotal} MP.`));
  }
  if (!prepared.formula.effective && !prepared.damage.formula) {
    restrictions.push(restriction(CODES.NO_FORMULA,
      `${item.name} no tiene Fórmula de Tirada ni Fórmula de Daño configurada.`));
  }

  // Informativas (no bloquean).
  if (definition.requiresOpposition && !responding && !(useOpen && canMove)) {
    restrictions.push(restriction("OPPOSITION_REQUIRED", "Requiere oposición del objetivo.", { blocking: false }));
  }
  if (getCompetenceExecutionModes(item).length > 0 && !mode) {
    restrictions.push(restriction("MODE_SELECTION_REQUIRED", "Se elegirá un modo de ejecución.", { blocking: false }));
  }
  if (useOpen) {
    restrictions.push(restriction(CODES.USE_SELECTION_REQUIRED, "Se elegirá el uso al ejecutar.", { blocking: false }));
  }

  return {
    restrictions,
    guard,
    cooldown,
    mp,
    definition
  };
}

function describeAttributeGates({ actor, attribute, prepared, deps }) {
  const restrictions = [];
  const live = snapshotTurnContext(deps.getTurnContext());
  if (!sameTurn(prepared.inputs.turnContext, live)) {
    restrictions.push(restriction(CODES.TURN_CONTEXT_STALE, "El contexto de turno cambió; vuelve a consultar."));
  }
  const guard = deps.getActionGuard(actor);
  if (!guard.allowed) restrictions.push(restriction(CODES.TURN_GUARD, guard.reason ?? "Acción no disponible."));
  if (!FX_ATRIBUTOS[attribute]) {
    restrictions.push(restriction(CODES.ATTRIBUTE_UNKNOWN, `No existe configuración FX para: ${attribute}`));
  }
  return { restrictions, guard, cooldown: null, mp: null, definition: null };
}

// Lectura pública del HUD-ENGINE-API.
export function describeAction({
  actor,
  item = null,
  attribute = null,
  mode = null,
  use = null,
  specialSlot = null,
  targetToken = null,
  rollModifiers = [],
  formulaFallback = null,
  user = globalThis.game?.user ?? null,
  turnContext = undefined
} = {}, { deps = DEFAULT_ACTION_DESCRIPTION_DEPS } = {}) {
  const resolvedDeps = { ...DEFAULT_ACTION_DESCRIPTION_DEPS, ...deps };
  const context = turnContext === undefined ? resolvedDeps.getTurnContext() : turnContext;
  if (item && item.type !== "competencia") {
    return deepFreeze({
      kind: "item",
      prepared: null,
      availability: {
        allowed: false, reasonCode: CODES.ITEM_TYPE_INVALID,
        humanReason: "El objeto no es una acción ejecutable.", reactive: false
      },
      restrictions: [restriction(CODES.ITEM_TYPE_INVALID, "El objeto no es una acción ejecutable.")]
    });
  }

  let prepared;
  try {
    prepared = prepareActionEvaluation({
      actor, item, attribute, mode, use, specialSlot, targetToken, rollModifiers,
      formulaFallback, turnContext: context, user
    });
  } catch (error) {
    return deepFreeze({
      kind: item ? "item" : "attribute",
      prepared: null,
      availability: { allowed: false, reasonCode: CODES.MODIFIERS_INVALID, humanReason: error.message, reactive: false },
      restrictions: [restriction(CODES.MODIFIERS_INVALID, error.message)]
    });
  }

  const gates = item
    ? describeItemGates({ actor, item, prepared, mode, specialSlot, user, turnContext: context, deps: resolvedDeps })
    : describeAttributeGates({ actor, attribute, prepared, deps: resolvedDeps });
  const blocking = gates.restrictions.find(entry => entry.blocking);
  const formula = prepared.formula;

  return deepFreeze({
    kind: prepared.kind,
    revisionKey: prepared.revisionKey,
    inputs: prepared.inputs,
    formula: {
      configured: formula.configured,
      effective: formula.effective,
      resolved: formula.resolved,
      normalized: formula.normalized,
      references: formula.references,
      terms: prepared.breakdown.terms
    },
    bonuses: {
      known: prepared.breakdown.known,
      conditional: prepared.breakdown.conditional,
      knownTotal: prepared.breakdown.knownTotal,
      total: prepared.breakdown.total
    },
    damage: item
      ? { ...prepared.damage, nature: classifyCombatActionNature(item) }
      : null,
    uses: prepared.uses,
    costs: {
      mp: gates.mp
        ? {
            total: gates.mp.costoTotal, base: gates.mp.costoBase ?? 0, basic: gates.mp.costoBasico ?? 0,
            stack: gates.mp.costoStack ?? 0, stackable: gates.mp.stackea === true,
            current: gates.mp.mpActual, sufficient: Number(gates.mp.mpActual) >= Number(gates.mp.costoTotal)
          }
        : { total: 0, base: 0, basic: 0, stack: 0, stackable: false, current: null, sufficient: true },
      hp: { total: 0 }
    },
    cooldown: gates.cooldown
      ? {
          configured: gates.cooldown.configured ?? 0,
          roundsRemaining: gates.cooldown.roundsRemaining ?? 0,
          availableAtRound: gates.cooldown.availableAtRound ?? null,
          available: gates.cooldown.available !== false
        }
      : { configured: 0, roundsRemaining: 0, availableAtRound: null, available: true },
    availability: {
      allowed: !blocking,
      reasonCode: blocking?.code ?? null,
      humanReason: blocking?.humanReason ?? null,
      reactive: gates.guard?.reactive === true
    },
    restrictions: gates.restrictions,
    dharma: {
      eligible: formulaHasDharmaEligibleDice(formula.effective),
      actionKey: item ? `item:${item.id}` : `attribute:${attribute}`,
      previewFormula: formula.effective
    }
  });
}

// =========================
// INVALIDACIÓN (API-01 §5)
// =========================

const INVALIDATION_HOOKS = Object.freeze([
  "updateActor",
  "createItem", "updateItem", "deleteItem",
  "createActiveEffect", "updateActiveEffect", "deleteActiveEffect",
  "updateCombat", "updateCombatant", "deleteCombat", "createCombat",
  "targetToken"
]);

function actorIdForDocument(hook, document, extra) {
  if (hook === "updateActor") return document?.id ?? null;
  if (hook === "targetToken") return null;
  if (hook.endsWith("Combat") || hook.endsWith("Combatant")) return null;
  if (hook.endsWith("Item")) return document?.parent?.id ?? document?.actor?.id ?? null;
  // ActiveEffect del actor o embebido en un Item del actor.
  const parent = document?.parent ?? null;
  if (parent?.documentName === "Item" || parent?.parent) return parent?.parent?.id ?? parent?.actor?.id ?? null;
  return parent?.id ?? extra?.actorId ?? null;
}

export function installActionEvaluationInvalidation({
  hooks = globalThis.Hooks,
  onInvalidate
} = {}) {
  if (!hooks?.on || typeof onInvalidate !== "function") return { hooks: [], dispose() {} };
  const registered = INVALIDATION_HOOKS.map(hook => {
    const handler = (document, ...rest) => {
      onInvalidate({ hook, actorId: actorIdForDocument(hook, document, rest[0]), global: !actorIdForDocument(hook, document, rest[0]) });
    };
    return { hook, id: hooks.on(hook, handler), handler };
  });
  return {
    hooks: registered.map(entry => entry.hook),
    dispose() {
      for (const entry of registered) hooks.off?.(entry.hook, entry.id ?? entry.handler);
    }
  };
}
