import {
  bindLegacyAttributeDice,
  expandAttributeRollFormula,
  resolveAttributeComponents,
  verifyAttributeComponents
} from "../rolls/attribute-roll-formula.js";
import { describeModifierSources } from "../rolls/modifier-labels.js";
import {
  mtrolEvaluarDadosMtrol,
  mtrolCalcularTotalBaseSinCriticos
} from "../rolls/dice-engine.js";

import { canShowDamageButton, DAMAGE_TURN_DECISION_ACTION } from "./pending-action-presentation.js";

import {
  mtrolAplicarDharmaKarma
} from "../rolls/mtrol-dharma-karma.js";

import {
  mtrolPrepararRollData
} from "../rolls/formula-parser.js";

import {
  aplicarDanioLocalizado
} from "../combat/damage-localized.js";

import {
  crearCombatCard
} from "../combat/combat-card.js";

import {
  mtrolCreateRollMessage,
  mtrolPrepareChatRolls,
  mtrolRestoreRoll,
  mtrolRestoreRolls,
  mtrolSerializeRoll,
  mtrolSerializeRolls
} from "../rolls/chat-rolls.js";

import {
  isPrimaryActiveGM,
  requestPrimaryGM,
  SOCKET_TIMEOUT_REASON_CODE
} from "../core/socket-requests.js";
import { runtimeRepository, transactionCoordinator } from "../runtime/runtime-foundation.js";
import { encodeReceiptKey } from "../runtime/receipt-store.js";
import {
  authoritativeWrite,
  isAuthorityLoss,
  liveAuthorityScope,
  resolveAuthorityScope
} from "../runtime/authority-boundary.js";

import {
  applyOrbDamagePassives
} from "../progression/orb-passive-effects.js";

import {
  aplicarConsumoMP,
  reembolsarCostoResolucionMP,
  validarCostoResolucionMP
} from "../combat/mp-engine.js";

import {
  completeResolvedTurnAction,
  getCombatantForActor,
  getTurnContext
} from "../combat/turn-system.js";
import { MTROL_TURN_ADVANCE_FLAG } from "../combat/turn-state.js";
import { readCombatantFlag, writeCombatantFlag } from "../combat/turn-state-repository.js";
import { isTurnAdvanceInFlight } from "../combat/turn-advance-service.js";
import { convergeDeathState } from "../states/death-engine.js";
import { logger } from "../utils/logger.js";

import { createEffectContext } from "../effects/effect-context.js";
import { resolveEffects } from "../effects/effect-resolver.js";
import {
  MTROL_EFFECT_ATTRIBUTE_KEYS,
  MTROL_EFFECT_PHASES,
  MTROL_EFFECT_TYPES
} from "../effects/effect-types.js";
import {
  appendModifiersToFormula,
  getCanonicalDamageFormula,
  normalizeContextualModifiers,
  validateCanonicalFormula
} from "./combat-ability-policy.js";
import { isDamageRuleError, isDamageVariant, resolveDamageRule, usesDamageVariants } from "./opposition-rules.js";
import {
  MTROL_BODY_ROLL_TABLE,
  MTROL_BODY_SLOT_LABELS
} from "../constants/body-slots.js";

import {
  buildDamageExecution,
  classifyDamageOrigin,
  classifyDamageTurn,
  DAMAGE_EXECUTION_VERSION,
  DAMAGE_OPERATION_ORIGIN,
  DamageExecutionScope,
  damageOperationIdOf,
  ensureDamageExecutionRegistry,
  isUsableDamageRoll,
  needsDamageExecutionRegistry,
  reviewDamageReceipt,
  turnSignatureOf
} from "./damage-execution.js";
import { closeCost, costEvidence, hasReceiptEntry } from "./response-attempt.js";

const RESOLVED_DAMAGE_ACTION =
  "mtrol-resolved-damage";
const CANCEL_DAMAGE_ACTION = "mtrol-cancel-damage";

let chatHandlerRegistered =
  false;

// pendingActionId -> { operationId, executorUserId, promise }. Sólo contiene
// ejecuciones de ESTE proceso (Primary GM local); no es un ledger.
const executingResolvedDamageActions =
  new Map();

// CORE-01 R3 (P1): identidad lógica estable de la operación de daño. Es el
// mismo id que ya usaba el dominio como transactionId del recibo durable
// "damage.apply" (TransactionCoordinator): no se crea otro ledger.
export const DAMAGE_OPERATION_STATES = Object.freeze({
  PENDING: "pending",
  COMPLETED: "completed",
  REJECTED: "rejected",
  UNKNOWN: "unknown"
});

export const DAMAGE_OPERATION_REASON_CODES = Object.freeze({
  TIMEOUT: "DAMAGE_OPERATION_TIMEOUT",
  PENDING: "DAMAGE_OPERATION_PENDING",
  PREVIOUS_AUTHORITY_ACTIVE: "DAMAGE_OPERATION_PREVIOUS_AUTHORITY_ACTIVE",
  RECOVERY_REQUIRED: "DAMAGE_OPERATION_RECOVERY_REQUIRED",
  RECONCILED: "DAMAGE_OPERATION_RECONCILED",
  NOT_STARTED: "DAMAGE_OPERATION_NOT_STARTED",
  REJECTED: "DAMAGE_OPERATION_REJECTED",
  CANCELLED: "DAMAGE_OPERATION_CANCELLED",
  NOT_FOUND: "DAMAGE_OPERATION_NOT_FOUND",
  MISMATCH: "DAMAGE_OPERATION_MISMATCH",
  FORBIDDEN: "DAMAGE_OPERATION_FORBIDDEN",
  CLOSE_PENDING: "DAMAGE_OPERATION_CLOSE_PENDING",
  UNKNOWN: "DAMAGE_OPERATION_UNKNOWN"
});

const DAMAGE_QUERY_SOCKET_ACTION = "mtrolQueryDamageOperation";

// Opciones del motor de dados para el daño autoritativo (sleep/now/timers).
// Sólo para tests y entornos aislados; null = valores reales del motor.
let resolvedDamageDiceOptions = null;

export function configureResolvedDamageDiceOptions(options = null) {
  resolvedDamageDiceOptions = options && typeof options === "object" ? { ...options } : null;
}

export function getDamageOperationId(pendingAction) {
  return damageOperationIdOf(pendingAction);
}

function damageOperationError(message, reasonCode, extra = {}) {
  const error = new Error(message);
  error.reasonCode = reasonCode;
  Object.assign(error, extra);
  return error;
}

/** Wire projection of a resolved damage result (also stored for replays). */
export function serializeResolvedDamageResult(result) {
  return {
    success: result?.success === true,
    fumble: result?.fumble === true,
    totalBaseDanio: Number(result?.totalBaseDanio ?? 0),
    totalFinalDanio: Number(result?.totalFinalDanio ?? 0),
    resultadoDanio: result?.resultadoDanio
      ? {
          numeroLocalizacion: Number(result.resultadoDanio.numeroLocalizacion ?? 0),
          slot: result.resultadoDanio.slot ?? null,
          zona: result.resultadoDanio.zona ?? null,
          item: result.resultadoDanio.item ?? null,
          defensaInicial: Number(result.resultadoDanio.defensaInicial ?? 0),
          defensaFinal: Number(result.resultadoDanio.defensaFinal ?? 0),
          danioOriginal: Number(result.resultadoDanio.danioOriginal ?? 0),
          danioAbsorbido: Number(result.resultadoDanio.danioAbsorbido ?? 0),
          hpPerdido: Number(result.resultadoDanio.hpPerdido ?? 0),
          hpAnterior: Number(result.resultadoDanio.hpAnterior ?? 0),
          hpNuevo: Number(result.resultadoDanio.hpNuevo ?? 0),
          itemDestruido: result.resultadoDanio.itemDestruido === true,
          aplicacion: result.resultadoDanio.aplicacion ?? null
        }
      : null
  };
}

let actionDependencies = null;

export function configureActionDamageDependencies(dependencies = {}) {
  const required = [
    "assertActivationConsolidated",
    "broadcastPendingAction",
    "getPendingAction",
    "persistPendingActionRuntime",
    "receivePendingActionSync",
    "updateResolutionMessage",
    "userCanControlActor"
  ];
  for (const name of required) {
    if (typeof dependencies[name] !== "function") {
      throw new TypeError(`Action Damage requiere la dependencia ${name}.`);
    }
  }
  actionDependencies = Object.freeze({ ...dependencies });
}

function actions() {
  if (!actionDependencies) {
    throw new Error("Action Damage no fue integrado con Action Engine durante init.");
  }
  return actionDependencies;
}

function toNumber(value, fallback = 0) {
  const number =
    Number(value);

  return Number.isFinite(number) ? number : fallback;
}

function isValidFormula(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidFlatDamage(value) {
  if (value === null || value === undefined || value === "") return false;

  const number =
    Number(value);

  return Number.isFinite(number);
}

function hasUsableDamage(damage = {}) {
  return (
    damage.available === true &&
    (
      isValidFormula(damage.formula) ||
      isValidFlatDamage(damage.flatValue)
    )
  );
}

function assertCanExecuteResolvedDamage(pendingAction) {
  if (!pendingAction) {
    throw new Error("La accion resuelta ya no existe en memoria.");
  }

  if (pendingAction.status !== "resolved") {
    throw new Error("La accion todavia no esta resuelta.");
  }

  if (pendingAction.winnerResolutionResult !== "damage") {
    throw new Error("La consecuencia ganadora no concede daño.");
  }

  if (!hasUsableDamage(pendingAction.damage)) {
    throw new Error("La accion resuelta no tiene dano valido.");
  }

  if (
    pendingAction.damage.status !== "available" ||
    pendingAction.damage.rolled === true
  ) {
    throw new Error("El dano ya esta en ejecucion, fallo o ya fue ejecutado.");
  }
}

function validateUserCanExecuteDamage(actor, userId) {
  if (actions().userCanControlActor(actor, userId)) return;

  throw new Error("No tenes permisos para ejecutar este dano.");
}

// R7: cada publicación es una frontera efectiva: persistencia del PendingAction
// (validada también dentro de la cola del runtime), difusión y tarjeta. Una
// pérdida de autoridad no se traga: detiene la operación.
// FORGE-01 E1: la ejecución y la reconciliación también exigen `authority`.
async function publishPendingDamageState(pendingAction, { authority = null } = {}) {
  if (pendingAction.damage?.id) {
    const others = Array.from(pendingAction.damageEntitlements ?? [])
      .filter(entitlement => entitlement?.id !== pendingAction.damage.id);
    pendingAction.damageEntitlements = [pendingAction.damage, ...others];
  }
  pendingAction.updatedAt =
    Math.max(
      Date.now(),
      Number(pendingAction.updatedAt ?? 0) + 1
    );

  await authoritativeWrite(authority, "pendingAction:runtime",
    () => actions().persistPendingActionRuntime(pendingAction, { authority }));
  if (authority instanceof DamageExecutionScope) {
    authority.expect(pendingAction.damage.status, {
      transactionId: pendingAction.damage.transactionId ?? null,
      executorUserId: pendingAction.damage.executorUserId ?? null
    });
  }
  await authoritativeWrite(authority, "pendingAction:broadcast",
    () => actions().broadcastPendingAction(pendingAction));

  try {
    await actions().updateResolutionMessage(pendingAction, { authority });
  } catch (error) {
    if (isAuthorityLoss(error)) throw error;
    logger.warn("DAMAGE", "resolved damage presentation update failed", {
      pendingActionId: pendingAction.id,
      transactionId: pendingAction.damage?.transactionId ?? null,
      status: pendingAction.damage?.status ?? null,
      reasonCode: "PRESENTATION_UPDATE_FAILED",
      error: error.message
    });
  }
}

// ---- FORGE-01 E1: autoridad y evidencia de la ejecución (contrato §7.6) ----

function damageCombat(pendingAction) {
  return runtimeRepository.resolveCombat(pendingAction?.combatId ?? null);
}

// Lectura directa del estado persistido: se consulta antes de cada escritura.
function readPersistedDamage(pendingAction) {
  const combat = damageCombat(pendingAction);
  const runtime = combat?.flags?.mtrol?.runtime ?? combat?.getFlag?.("mtrol", "runtime") ?? null;
  return runtime?.pendingActions?.[pendingAction.id]?.damage ?? null;
}

function openDamageScope(pendingAction, base) {
  const { damage, id, combatId } = pendingAction;
  return new DamageExecutionScope(base, {
    readDamage: () => readPersistedDamage({ id, combatId }),
    expected: damage.status,
    transactionId: damage.transactionId ?? null,
    executorUserId: damage.executorUserId ?? null
  });
}

/** Guarda `execution` sin difundir ni tocar la tarjeta: es evidencia, no estado visible. */
async function persistDamageExecution(pendingAction, damage, authority) {
  pendingAction.damage = damage;
  await authoritativeWrite(authority, "pendingAction:damage-execution",
    () => actions().persistPendingActionRuntime(pendingAction, { authority }));
}

async function ensureExecutionRegistry(pendingAction, authority) {
  const combat = damageCombat(pendingAction);
  if (!combat || !needsDamageExecutionRegistry(runtimeRepository.read(combat))) return;
  await authoritativeWrite(authority, "runtime:damage-execution-registry",
    () => runtimeRepository.mutate(combat, ensureDamageExecutionRegistry, { ...authority.guarded, authority }));
}

/** Turno que corresponde cerrar, fijado antes de cualquier efecto. */
function captureDamageTurn(pendingAction) {
  const context = getTurnContext(damageCombat(pendingAction));
  const target = {
    combatId: context.combatId,
    round: context.round,
    turn: context.turn,
    combatantId: context.combatant?.id ?? null
  };
  return {
    applicable: Boolean(context.combat && context.actor && context.actor.uuid === pendingAction.sourceActorUuid),
    ...target,
    signature: turnSignatureOf(target),
    completionId: `damage:${pendingAction.id}`
  };
}

function damageDiceOptions(authority) {
  const options = resolvedDamageDiceOptions ?? {};
  const wait = options.sleep ?? defaultReconcileSleep;
  return {
    ...options,
    // La cadena crítica conserva sus pausas; al terminar cada una se revalida,
    // justo antes de tirar el dado siguiente.
    sleep: async ms => {
      await wait(ms);
      authority.assert();
    }
  };
}

function listCombatants(combat) {
  const source = combat?.combatants ?? combat?.turns ?? [];
  return Array.from(source.values?.() ?? source);
}

function reviewDamageTurn(pendingAction) {
  const turn = pendingAction.damage?.execution?.turn ?? null;
  const combat = turn?.combatId ? game.combats?.get?.(turn.combatId) ?? damageCombat(pendingAction) : damageCombat(pendingAction);
  const combatant = listCombatants(combat).find(entry => entry?.id === turn?.combatantId) ?? null;
  const context = getTurnContext(combat);
  return {
    combat,
    combatant,
    ...classifyDamageTurn({
      turn,
      mark: combatant ? readCombatantFlag(combatant, MTROL_TURN_ADVANCE_FLAG) : null,
      currentSignature: context.combat
        ? turnSignatureOf({ ...context, combatantId: context.combatant?.id ?? null }) : null
    })
  };
}

async function markDamageTurn(pendingAction, turnClose, authority) {
  const { damage } = pendingAction;
  damage.execution = {
    ...damage.execution,
    turnClose: { reason: null, decision: null, decidedByUserId: null, decidedAt: null, at: Date.now(), ...turnClose }
  };
  if (turnClose.state === "review") {
    logger.warn("TURN", "turn advance after damage requires GM review", {
      transactionId: damage.transactionId ?? null,
      pendingActionId: pendingAction.id,
      reasonCode: "DAMAGE_TURN_REVIEW",
      reason: turnClose.reason
    });
  }
  await publishPendingDamageState(pendingAction, { authority });
}

/**
 * Cierra el turno de un daño ya completado: como mucho un avance. Ante un avance
 * incierto no se vuelve a enviar; queda para que lo confirme el GM. Un fallo acá
 * no cambia el daño.
 */
async function closeDamageTurn(pendingAction, { authority }) {
  try {
    if (pendingAction.damage?.execution?.turnClose) return;
    const review = reviewDamageTurn(pendingAction);
    if (review.action === "review") {
      // Otro cierre de este cliente está avanzando ese mismo turno.
      if (isTurnAdvanceInFlight(pendingAction.damage.execution?.turn?.signature)) return;
      await markDamageTurn(pendingAction, { state: "review", reason: review.reason }, authority);
      return;
    }
    if (review.action !== "advance") return;
    const turnActor = await fromUuid(pendingAction.sourceActorUuid);
    let outcome;
    try {
      outcome = await authoritativeWrite(authority, "turn:complete-resolved-action", () => completeResolvedTurnAction(turnActor, {
        resolutionId: pendingAction.id,
        completionId: `damage:${pendingAction.id}`
      }, { authority, combat: review.combat, keepMarkIfSent: true }));
    } catch (error) {
      if (authority.holds() && reviewDamageTurn(pendingAction).action === "review") {
        await markDamageTurn(pendingAction, { state: "review", reason: "turn-advance-unconfirmed" }, authority);
      }
      throw error;
    }
    // Queda movimiento u otra resolución: ese flujo cierra el turno.
    if (outcome?.pending) await markDamageTurn(pendingAction, { state: "deferred", reason: outcome.reason ?? "other-resolutions-pending" }, authority);
  } catch (turnError) {
    logger.error("TURN", "turn advance after resolved damage failed", {
      transactionId: pendingAction.damage?.transactionId ?? null,
      pendingActionId: pendingAction.id,
      actorUuid: pendingAction.sourceActorUuid ?? null,
      reasonCode: turnError.reasonCode ?? "TURN_ADVANCE_FAILED",
      error: turnError.message
    });
    if (isAuthorityLoss(turnError) || !authority.holds()) restoreDamageView(pendingAction);
  }
}

function restoreDamageView(pendingAction) {
  actions().restorePendingActionFromRuntime?.(pendingAction.id, pendingAction.combatId ?? null);
}

const TURN_DECISIONS = Object.freeze(["advanced", "not-advanced"]);

/**
 * El Primary GM confirma si el turno avanzó. No reabre el daño ni avanza por su
 * cuenta: si no avanzó, libera la marca y el turno se cierra a mano.
 */
export async function resolveDamageTurnReviewAuthoritative(pendingActionId, {
  decision,
  requestingUserId = game.user?.id,
  authority: inheritedAuthority = null
} = {}) {
  if (!TURN_DECISIONS.includes(decision)) {
    throw damageOperationError("Decisión inválida: usar \"advanced\" o \"not-advanced\".", "DAMAGE_TURN_DECISION_INVALID");
  }
  if (!isPrimaryActiveGM() || game.users?.get?.(requestingUserId)?.isGM !== true) {
    throw damageOperationError("Sólo el GM puede confirmar el avance del turno.", "NOT_PRIMARY_GM");
  }
  const pendingAction = actions().getPendingAction(pendingActionId);
  const turnClose = pendingAction?.damage?.execution?.turnClose ?? null;
  if (!["review", "decided"].includes(turnClose?.state)) {
    throw damageOperationError("El turno de este daño no está en revisión.", "DAMAGE_TURN_NOT_IN_REVIEW");
  }
  if (turnClose.decision && turnClose.decision !== decision) {
    throw damageOperationError("Ya hay otra decisión registrada para este turno.", "DAMAGE_TURN_DECISION_CONFLICT");
  }
  const authority = openDamageScope(pendingAction, inheritedAuthority ?? liveAuthorityScope());
  try {
    if (!turnClose.decision) {
      await markDamageTurn(pendingAction, {
        ...turnClose, state: "decided", decision, decidedByUserId: requestingUserId, decidedAt: Date.now()
      }, authority);
    }
    // La decisión se guarda primero: repetirla termina de aplicar la marca.
    const { combatant, action, reason } = reviewDamageTurn(pendingAction);
    if (action === "review" && reason !== "turn-target-missing") {
      const { signature, completionId } = pendingAction.damage.execution.turn;
      await authoritativeWrite(authority, "turnAdvance:gm-decision", () => writeCombatantFlag(combatant, MTROL_TURN_ADVANCE_FLAG,
        decision === "advanced" ? { signature, status: "complete", reason: "gm-decision", completionId, advancedAt: Date.now() } : null));
    }
    return pendingAction;
  } catch (error) {
    if (isAuthorityLoss(error) || !authority.holds()) restoreDamageView(pendingAction);
    throw error;
  }
}

/**
 * Evidencia del débito de una ejecución nueva. La intención es
 * `additionalCostTransactionId`: con ella y sin recibo legible, es ambiguo.
 */
function readDamageCost(pendingAction, actor) {
  const transactionId = pendingAction.damage?.additionalCostTransactionId ?? null;
  if (!transactionId) return { state: "none", issue: null };
  let readError = null;
  for (const scope of damageReceiptScopes(pendingAction, actor)) {
    try {
      const { store, target } = transactionCoordinator.resolveStore(scope);
      const { repository, target: owner } = store.resolve(target);
      const runtime = repository.read(owner);
      if (hasReceiptEntry(runtime, transactionId)) {
        return costEvidence(runtime, transactionId, pendingAction.damage.sourceActorUuid);
      }
    } catch (error) {
      readError ??= error;
    }
  }
  return readError ? { state: "unreadable", issue: "unreadable" } : { state: "ambiguous", issue: "missing" };
}

/** Todo lo que consta de la operación. Sólo lee. */
async function collectDamageEvidence(pendingAction) {
  const { damage } = pendingAction;
  const [source, target] = await Promise.all([damage.sourceActorUuid, damage.targetActorUuid]
    .map(uuid => uuid ? fromUuid(uuid) : null));
  const roll = isUsableDamageRoll(damage.execution?.roll) ? damage.execution.roll : null;
  const receipt = readDamageApplyReceipt(pendingAction, target, damage.transactionId);
  const review = reviewDamageReceipt(receipt, { transactionId: damage.transactionId, targetActorUuid: damage.targetActorUuid });
  const destinyDue = roll ? roll.dharma > 0 || roll.karma > 0 : null;
  const destinyReceipt = destinyDue && source
    ? readDamageApplyReceipt(pendingAction, source, `${damage.transactionId}:destiny`) : null;
  const destiny = destinyDue === null ? "unknown" : !destinyDue ? "not-applicable"
    : destinyReceipt?.command === "resource.destiny-adjust" && destinyReceipt.status === "completed" &&
      destinyReceipt.actorUuid === source.uuid ? "applied" : destinyReceipt ? "unconfirmed" : "not-started";
  const cost = readDamageCost(pendingAction, source);
  return {
    source, target, roll, receipt, review, cost,
    summary: {
      mp: cost.state,
      mpIssue: cost.issue ?? null,
      roll: roll ? "durable" : damage.execution?.rollIntentAt ? "unconfirmed" : "not-started",
      total: roll?.total ?? null,
      fumble: roll?.fumble ?? null,
      steps: { destiny, ...review.steps }
    }
  };
}

function findDamageMessage(transactionId) {
  const messages = game.messages?.contents ?? (game.messages?.[Symbol.iterator] ? Array.from(game.messages) : []);
  return messages.find(message => message.flags?.mtrol?.damageTransactionId === transactionId) ?? null;
}

// Rehace el mensaje final desde la tirada persistida: nunca tira ni anima dados.
async function rebuildDamageMessage(pendingAction, { source, target, roll, review }, authority) {
  const { damage } = pendingAction;
  if (findDamageMessage(damage.transactionId)) return;
  try {
    const damageRoll = mtrolRestoreRoll(roll.damageRoll);
    const localizationRoll = mtrolRestoreRoll(roll.localizationRoll);
    if (!source || !damageRoll) throw new Error("La tirada guardada no se puede mostrar.");
    const evaluacionDanio = {
      extraRolls: mtrolRestoreRolls(roll.extraRolls), detalles: roll.details, totalExtra: roll.extra, motivo: roll.reason
    };
    const context = { ...damageCardContext(damage), breakdown: roll.breakdown, authority, rebuilt: true };
    if (roll.fumble) {
      await createDamageFumbleMessage(source, damageRoll, evaluacionDanio, localizationRoll, context);
      return;
    }
    await crearCombatCard({
      actor: source, targetActor: target, damageRoll, evaluacionDanio, authority,
      resultadoDanio: { ...review.domain, localizacionRoll: localizationRoll },
      costoTotal: roll.costoTotal, totalBaseDanio: roll.base, totalFinalDanio: roll.total,
      cardContext: context, flags: damageMessageFlags(damage.transactionId, true)
    });
  } catch (error) {
    if (isAuthorityLoss(error) || !authority.holds()) throw error;
    logger.warn("DAMAGE", "damage presentation rebuild failed", {
      transactionId: damage.transactionId, pendingActionId: pendingAction.id,
      reasonCode: "PRESENTATION_CREATE_FAILED", error: error.message
    });
  }
}

function damageCardContext(damage) {
  const { execution: _execution, recoveryEvidence: _evidence, ...context } = damage;
  return context;
}

function damageMessageFlags(transactionId, rebuilt = false) {
  return {
    ...(transactionId ? { mtrol: { damageTransactionId: transactionId } } : {}),
    ...(rebuilt ? { "dice-so-nice": { skip: true } } : {})
  };
}

function resolveDamageCombatId(actor, damage = {}) {
  if (Object.hasOwn(damage, "combatId")) return damage.combatId || null;
  const context = getTurnContext();
  return getCombatantForActor(actor, context.combat) ? context.combatId : null;
}

export function prepareDamageFormulaContext({
  actor,
  targetActor = null,
  formula = "",
  damage = {}
} = {}) {
  const validation = validateCanonicalFormula(formula, {
    allowWeapons: true,
    label: "damageFormula"
  });
  if (!validation.valid) throw new Error(validation.errors.join(" "));
  const modifiers = normalizeContextualModifiers(damage.modifiers ?? [], { allowGmOnly: true });
  const effectiveFormula = appendModifiersToFormula(validation.formula, modifiers);
  const { data: preparedData, etiquetas, armas } = mtrolPrepararRollData(actor, {
    includeWeapons: validation.formula.includes("@armas")
  });
  const rollData = foundry.utils.deepClone(preparedData);

  if (damage.rollData && typeof damage.rollData === "object") {
    foundry.utils.mergeObject(
      rollData,
      damage.rollData,
      {
        inplace: true,
        overwrite: false
      }
    );
  }

  const combatId = resolveDamageCombatId(actor, damage);
  const damageSourceAttribute = MTROL_EFFECT_ATTRIBUTE_KEYS.includes(damage.damageSourceAttribute)
    ? damage.damageSourceAttribute
    : isDamageVariant(damage.damageVariant) ? null // ya resuelto al conceder o al lanzar
    : MTROL_EFFECT_ATTRIBUTE_KEYS.includes(damage.item?.system?.damageSourceAttribute)
      ? damage.item.system.damageSourceAttribute
      : null;
  const contextFor = currentFormula => createEffectContext({
    phase: MTROL_EFFECT_PHASES.DAMAGE_FORMULA_BUILD,
    sourceActor: actor,
    targetActor,
    action: damage.item ?? null,
    actionType: damage.actionType ?? null,
    actionDomain: damage.actionDomain ?? damage.damageDomain ?? null,
    damageType: damage.damageType ?? null,
    damageSourceAttribute,
    formula: currentFormula,
    formulaData: rollData,
    isCombat: Boolean(combatId),
    combatId,
    metadata: { sourceItemUuid: damage.item?.uuid ?? damage.competenciaUuid ?? null }
  });
  const context = contextFor(effectiveFormula);
  let resolution = resolveEffects(context);
  // v1.4.8: en una fórmula anterior la pasiva alcanza el resultado completo del
  // atributo, dado incluido. Se identifica ese dado y se resuelve con él.
  const multiplied = resolution.appliedEffects
    .filter(effect => effect.effectType === MTROL_EFFECT_TYPES.ATTRIBUTE_DAMAGE_MULTIPLIER)
    .map(effect => effect.attribute);
  const boundFormula = bindLegacyAttributeDice(validation.formula, multiplied);
  const resolvedFormula = boundFormula === validation.formula
    ? effectiveFormula : appendModifiersToFormula(boundFormula, modifiers);
  if (resolvedFormula !== effectiveFormula) resolution = resolveEffects(contextFor(resolvedFormula));
  // La fórmula que se tira lleva cada dado de atributo etiquetado (§10.2).
  const { formula: rollFormula, components } = expandAttributeRollFormula(resolvedFormula, actor?.system?.atributos);
  return {
    context,
    rollFormula,
    components,
    formulaData: resolution.formulaData,
    resolution,
    effectiveFormula,
    // Sólo para la tarjeta: no entra en el registro de la ejecución.
    modifierSources: describeModifierSources(resolvedFormula, resolution.formulaData, etiquetas),
    breakdown: {
      labels: etiquetas,
      weapons: armas,
      modifiers
    }
  };
}

async function rollDamage({
  actor,
  formula = "",
  flatValue = null,
  rollData = {},
  components = []
} = {}) {
  if (isValidFormula(formula)) {
    const roll = new Roll(
      formula,
      rollData
    );
    // La identidad de cada dado se comprueba antes de evaluar.
    const identity = verifyAttributeComponents(roll, components);
    return { roll: await roll.evaluate(), identity };
  }

  if (isValidFlatDamage(flatValue)) {
    return { roll: await new Roll(
      String(toNumber(flatValue)),
      rollData
    ).evaluate(), identity: {} };
  }

  throw new Error("Formula de dano vacia o invalida.");
}

/** Ajuste de las pasivas sobre los dados de atributo. Uno ambiguo no se multiplica y se avisa. */
function resolveDamageComponents({ formulaEffects, identity, evaluation, actor, transactionId }) {
  const outcome = resolveAttributeComponents({
    components: formulaEffects.components, identity, evaluation,
    multipliers: formulaEffects.resolution.componentMultipliers
  });
  for (const { code, attribute } of outcome.diagnostics) {
    logger.warn("DAMAGE", "attribute component not identified", { actorUuid: actor.uuid ?? null, transactionId, reasonCode: code, attribute });
    ui.notifications?.warn?.(`${actor.name}: no se pudo identificar el dado de ${attribute}. El daño se aplica sin multiplicar ese atributo.`);
  }
  const adjusted = outcome.components.filter(component => component.adjustment !== 0)
    .map(({ attribute, value, adjusted, adjustment, bonus, multiplier }) =>
      ({ attribute, value, adjusted, adjustment, die: value - bonus, bonus, multiplier }));
  if (adjusted.length) formulaEffects.breakdown.attributeAdjustments = adjusted;
  return outcome.adjustment;
}

async function createDamageFumbleMessage(
  actor,
  damageRoll,
  evaluacionDanio,
  localizationRoll,
  damageContext = {}
) {
  const chatRolls =
    await mtrolPrepareChatRolls([
      {
        roll: damageRoll,
        label: "Tirada de Dano"
      },
      ...(evaluacionDanio.extraRolls ?? []).map((extraRoll, index) => ({
        roll: extraRoll,
        label: `Cadena critica de dano ${index + 1}`
      })),
      ...(localizationRoll ? [{ roll: localizationRoll, label: "Tirada de Localización" }] : [])
    ]);

  await mtrolCreateRollMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flags: damageMessageFlags(damageContext.transactionId, damageContext.rebuilt),
    rolls: chatRolls.rolls,
    mtrolCard: {
      family: "damage",
      state: "fumble",
      title: damageContext.title ?? "Tirada de Daño",
      categoryLabel: "Daño",
      formula: damageRoll.formula ?? "",
      total: 0,
      competenciaUuid: damageContext.competenciaUuid ?? null,
      icon: damageContext.icon ?? actor.img ?? ""
    },
    content: `
      <div class="mtrol-chat-card mtrol-chat-pifia">
        <h2>PIFIA EN DANO</h2>

        ${chatRolls.html}

        <p>${foundry.utils.escapeHTML(evaluacionDanio.motivo)}</p>

        <p>Daño inicial: <strong>0</strong>.</p>
        <p>Localización: <strong>${damageLocationLabel(localizationRoll)}</strong>.</p>
      </div>
    `
  }, { mtrolAuthority: damageContext.authority ?? null });
}

function damageLocationLabel(localizationRoll) {
  return MTROL_BODY_SLOT_LABELS[MTROL_BODY_ROLL_TABLE[Number(localizationRoll?.total ?? 0)]] ?? "No determinada";
}

async function executeCompetenciaDamage({
  actor,
  targetActor = null,
  targetToken = null,
  formula = "",
  flatValue = null,
  costoTotal = 0,
  damageContext = {},
  progress = { effectsStarted: false },
  authority,
  recordExecution
} = {}) {
  if (!actor) {
    throw new Error("No hay actor atacante para ejecutar dano.");
  }

  const formulaEffects = prepareDamageFormulaContext({
    actor,
    targetActor,
    formula,
    damage: damageContext
  });
  const rollData = formulaEffects.formulaData;

  let damageRoll = null;
  let identity = {};
  let localizationRoll = null;

  // La intención se guarda antes de tirar: una tirada interrumpida no se repite.
  await recordExecution({ rollIntentAt: Date.now() });
  authority.assert();

  try {
    [{ roll: damageRoll, identity }, localizationRoll] =
      await Promise.all([rollDamage({
        actor,
        formula: formulaEffects.rollFormula,
        flatValue,
        rollData,
        components: formulaEffects.components
      }), new Roll("1d10").evaluate()]);
  } catch (error) {
    logger.error("DAMAGE", "damage formula evaluation failed", {
      actorUuid: actor?.uuid ?? null,
      formula,
      flatValue,
      reasonCode: "DAMAGE_FORMULA_INVALID",
      error: error.message
    });

    throw new Error(`Formula de dano invalida: ${formula || flatValue}`);
  }

  // CORE-01 R3: desde que la cadena se emite (o se evalúa un dado extra) la
  // operación tiene efectos visibles/mecánicos; un fallo posterior ya no es
  // un rechazo seguro y no se reintenta automáticamente.
  let evaluacionDanio;
  try {
    evaluacionDanio =
      await mtrolEvaluarDadosMtrol(
        damageRoll,
        damageDiceOptions(authority)
      );
  } catch (error) {
    if (error?.mtrolEvaluationPartial === true) progress.effectsStarted = true;
    throw error;
  }
  progress.effectsStarted = true;

  // El total es cálculo puro: se resuelve antes de Dharma/Karma sólo para poder
  // guardar la tirada completa antes de cualquier efecto.
  const totalBaseDanio =
    evaluacionDanio.pifia ? 0 : mtrolCalcularTotalBaseSinCriticos(
      damageRoll
    );

  const totalBeforeOrbPassives =
    totalBaseDanio +
    evaluacionDanio.totalExtra +
    Number(evaluacionDanio.dharmaBonus ?? 0) +
    resolveDamageComponents({
      formulaEffects, identity, evaluation: evaluacionDanio, actor,
      transactionId: damageContext.transactionId ?? null
    });

  const sourceItem =
    damageContext.item ??
    actor.items?.get?.(damageContext.competenciaId) ??
    null;

  const orbPassiveDamage = evaluacionDanio.pifia ? null :
    applyOrbDamagePassives({
      damage: totalBeforeOrbPassives,
      sourceActor: actor,
      targetActor,
      sourceItem
    });

  const totalFinalDanio =
    orbPassiveDamage?.damage ?? 0;

  await recordExecution({ roll: {
    total: totalFinalDanio,
    base: totalBaseDanio,
    extra: Number(evaluacionDanio.totalExtra ?? 0),
    fumble: evaluacionDanio.pifia === true,
    reason: evaluacionDanio.motivo ?? null,
    details: [...(evaluacionDanio.detalles ?? [])],
    dharma: Number(evaluacionDanio.cantidadDharma ?? 0),
    karma: Number(evaluacionDanio.cantidadKarma ?? 0),
    location: Number(localizationRoll.total ?? 0),
    costoTotal,
    breakdown: formulaEffects.breakdown,
    damageRoll: mtrolSerializeRoll(damageRoll),
    extraRolls: mtrolSerializeRolls(evaluacionDanio.extraRolls ?? []),
    localizationRoll: mtrolSerializeRoll(localizationRoll)
  } });

  // Id hijo estable: un replay nunca vuelve a sumar Dharma/Karma.
  await mtrolAplicarDharmaKarma(
    actor,
    evaluacionDanio.cantidadDharma,
    evaluacionDanio.cantidadKarma,
    {
      ...(damageContext.transactionId ? { transactionId: `${damageContext.transactionId}:destiny` } : {}),
      authority
    }
  );

  if (evaluacionDanio.pifia) {
    await createDamageFumbleMessage(
      actor,
      damageRoll,
      evaluacionDanio,
      localizationRoll,
      { ...damageContext, authority }
    );

    return {
      success: false,
      fumble: true,
      damageRoll,
      evaluacionDanio,
      totalBaseDanio: 0,
      totalFinalDanio: 0,
      formulaEffects: formulaEffects.resolution,
      breakdown: formulaEffects.breakdown,
      localizationRoll,
      resultadoDanio: null
    };
  }

  const resultadoDanio =
    await aplicarDanioLocalizado({
      actor,
      targetActor,
      targetTokenDocument: targetToken?.document ?? targetToken,
      damageRoll,
      danio: totalFinalDanio,
      costoTotal,
      evaluacionDanio,
      totalBaseDanio,
      totalFinalDanio,
      combatId: formulaEffects.context.combatId,
      damageSourceAttribute: formulaEffects.context.damageSourceAttribute,
      localizacionRoll: localizationRoll,
      transactionId: damageContext.transactionId ?? null,
      cardContext: damageContext,
      authority,
      execution: {
        version: DAMAGE_EXECUTION_VERSION,
        damageVariant: damageContext.damageVariant ?? null,
        formula,
        inherited: damageContext.inherited === true
      }
    });

  if (!resultadoDanio) {
    throw new Error("No se pudo aplicar el dano localizado.");
  }

  resultadoDanio.danioOriginal =
    totalFinalDanio;

  try {
    await crearCombatCard({
      actor,
      targetActor,
      damageRoll,
      resultadoDanio,
      costoTotal,
      evaluacionDanio,
      totalBaseDanio,
      totalFinalDanio,
      cardContext: {
        ...damageContext,
        modifierSources: formulaEffects.modifierSources,
        breakdown: formulaEffects.breakdown
      },
      flags: damageMessageFlags(damageContext.transactionId),
      authority
    });
  } catch (error) {
    if (isAuthorityLoss(error) || !authority.holds()) throw error;
    logger.warn("DAMAGE", "damage presentation creation failed", {
      actorUuid: actor?.uuid ?? null,
      targetActorUuid: targetActor?.uuid ?? null,
      reasonCode: "PRESENTATION_CREATE_FAILED",
      error: error.message
    });
  }

  return {
    success: true,
    fumble: false,
    damageRoll,
    evaluacionDanio,
    totalBaseDanio,
    totalFinalDanio,
    orbPassiveDamage,
    formulaEffects: formulaEffects.resolution,
    breakdown: formulaEffects.breakdown,
    resultadoDanio
  };
}

async function assertCanAccessDamageOperation(pendingAction, requestingUserId) {
  const requestingUser = game.users?.get?.(requestingUserId) ?? null;
  if (requestingUser?.isGM === true) return;
  const source = pendingAction?.damage?.sourceActorUuid
    ? await fromUuid(pendingAction.damage.sourceActorUuid)
    : null;
  if (source && actions().userCanControlActor(source, requestingUserId)) return;
  throw damageOperationError(
    "No tenes permisos sobre esta operación de daño.",
    DAMAGE_OPERATION_REASON_CODES.FORBIDDEN
  );
}

function assertDamageOperationIdentity(pendingAction, operationId) {
  const expected = getDamageOperationId(pendingAction);
  if (operationId && operationId !== expected) {
    throw damageOperationError(
      "El identificador no corresponde a la operación de daño de esta acción.",
      DAMAGE_OPERATION_REASON_CODES.MISMATCH
    );
  }
  return expected;
}

function ownInFlightDamage(pendingActionId) {
  const entry = executingResolvedDamageActions.get(pendingActionId);
  return entry && entry.executorUserId === (game.user?.id ?? null) ? entry : null;
}

function damageReceiptScopes(pendingAction, targetActor) {
  const combats = [
    pendingAction?.combatId ? game.combats?.get?.(pendingAction.combatId) : null,
    game.combat ?? null
  ].filter(Boolean);
  return [
    ...Array.from(new Set(combats)).map(combat => ({ combat, actor: targetActor })),
    { actor: targetActor }
  ];
}

function readDamageApplyReceipt(pendingAction, targetActor, transactionId) {
  if (!targetActor || !transactionId) return null;
  for (const scope of damageReceiptScopes(pendingAction, targetActor)) {
    try {
      const receipt = transactionCoordinator.get(scope, transactionId);
      if (receipt) return receipt;
    } catch {
      // Scope sin repositorio persistente: probar el siguiente.
    }
  }
  return null;
}

// CORE-01 R4/R5: el débito MP de la resolución usa el recibo resource.mp-cost
// existente con una identidad derivada de damage.transactionId. Evidencia
// explícita (R5): absent (ningún scope legible lo tiene), no-effects (fallo
// seguro), applied (completado), confirmed (resultado durable sin confirmar),
// ambiguous (escritura posible sin resultado) y unreadable (la consulta
// falló: nunca es evidencia de ausencia de efectos).
const MP_RECEIPT_EVIDENCE = Object.freeze({
  ABSENT: "absent",
  NO_EFFECTS: "no-effects",
  APPLIED: "applied",
  CONFIRMED: "confirmed",
  AMBIGUOUS: "ambiguous",
  UNREADABLE: "unreadable"
});
export const DAMAGE_MP_RECEIPT_EVIDENCE = MP_RECEIPT_EVIDENCE;
const MP_ATTEMPT_LIMIT = 20;
const MP_RECEIPT_UNREADABLE_REASON = "DAMAGE_MP_RECEIPT_UNREADABLE";

// Igual que readDamageApplyReceipt, pero sin tragar errores de lectura: un
// scope que lanza deja la evidencia en "unreadable" salvo que otro scope
// legible tenga el recibo.
function locateDamageReceipt(pendingAction, actor, transactionId) {
  if (!transactionId) return { receipt: null, scope: null, readError: null };
  const scopes = actor
    ? damageReceiptScopes(pendingAction, actor)
    : damageReceiptScopes(pendingAction, null).filter(scope => scope.combat);
  let readError = null;
  for (const scope of scopes) {
    let receipt;
    try {
      receipt = transactionCoordinator.get(scope, transactionId);
    } catch (error) {
      readError ??= error;
      continue;
    }
    if (receipt) return { receipt, scope, readError: null };
  }
  return { receipt: null, scope: null, readError };
}

function classifyMpEvidence({ receipt, readError } = {}) {
  if (!receipt) return readError ? MP_RECEIPT_EVIDENCE.UNREADABLE : MP_RECEIPT_EVIDENCE.ABSENT;
  if (receipt.status === "failed" &&
      ["no-effects", "rolled-back"].includes(receipt.failureSafety)) return MP_RECEIPT_EVIDENCE.NO_EFFECTS;
  if (receipt.status === "completed") return MP_RECEIPT_EVIDENCE.APPLIED;
  if ((receipt.status === "applied" && receipt.result != null) ||
      receipt.checkpoints?.["resource-applied"]) return MP_RECEIPT_EVIDENCE.CONFIRMED;
  return MP_RECEIPT_EVIDENCE.AMBIGUOUS;
}

function mpReceiptUnreadableError(transactionId, cause) {
  return damageOperationError(
    `No se pudo leer el recibo MP ${transactionId}; no se escribirá MP sin evidencia.`,
    MP_RECEIPT_UNREADABLE_REASON,
    { mpTransactionId: transactionId, cause: cause?.message ?? null }
  );
}

// `<transactionId>:mp`, o `<transactionId>:mp:<n>` cuando los intentos previos
// quedaron sin efecto (fallo seguro) o reembolsados. Un recibo con débito
// vigente o ambiguo se reutiliza: nunca se genera otro id sobre él. Un recibo
// ilegible detiene la selección antes de escribir (R5).
function resolveDamageMpTransactionId(pendingAction, actor) {
  const base = `${getDamageOperationId(pendingAction)}:mp`;
  for (let attempt = 1; attempt <= MP_ATTEMPT_LIMIT; attempt += 1) {
    const id = attempt === 1 ? base : `${base}:${attempt}`;
    const located = locateDamageReceipt(pendingAction, actor, id);
    const evidence = classifyMpEvidence(located);
    if (evidence === MP_RECEIPT_EVIDENCE.UNREADABLE) throw mpReceiptUnreadableError(id, located.readError);
    if (evidence === MP_RECEIPT_EVIDENCE.NO_EFFECTS) continue;
    if (evidence === MP_RECEIPT_EVIDENCE.APPLIED) {
      const refund = locateDamageReceipt(pendingAction, actor, `${id}:refund`);
      if (refund.readError) throw mpReceiptUnreadableError(`${id}:refund`, refund.readError);
      if (refund.receipt?.status === "completed") continue;
    }
    return id;
  }
  throw new Error("Se agotaron los intentos de consumo MP de esta resolución de daño.");
}

async function applyDamageResolutionMp(pendingAction, actor, costReceipt, authority) {
  try {
    return await aplicarConsumoMP(actor, costReceipt, { authority });
  } catch (error) {
    const id = costReceipt.transactionId;
    const located = locateDamageReceipt(pendingAction, actor, id);
    let evidence = classifyMpEvidence(located);
    if (evidence === MP_RECEIPT_EVIDENCE.APPLIED) {
      // ACK perdido: el débito está confirmado; se reutiliza su resultado.
      logger.warn("RESOURCE", "damage MP debit reconciled from completed receipt", {
        transactionId: id, pendingActionId: pendingAction.id, error: error.message
      });
      return { ...(located.receipt.result ?? {}), transactionId: id, replayed: true };
    }
    if (evidence === MP_RECEIPT_EVIDENCE.CONFIRMED) {
      // Mismo id: el coordinador completa el recibo sin volver a aplicar.
      try { return await aplicarConsumoMP(actor, costReceipt, { authority }); } catch (reconcileError) {
        error = reconcileError;
        evidence = MP_RECEIPT_EVIDENCE.AMBIGUOUS;
      }
    }
    // ABSENT sólo es "sin efectos" porque el protocolo lo prueba: el
    // TransactionCoordinator persiste el recibo (begin) antes de apply y
    // runActorResourceTransaction persiste "resource-write-intent" antes de
    // canonicalActor.update; sin recibo en ningún scope legible no hubo
    // escritura. UNREADABLE nunca lo es (R5 P1-B).
    if (evidence !== MP_RECEIPT_EVIDENCE.ABSENT &&
        evidence !== MP_RECEIPT_EVIDENCE.NO_EFFECTS) {
      error.mpDebitAmbiguous = true;
      error.mpTransactionId = id;
      error.mpEvidence = evidence;
    }
    throw error;
  }
}

// ---- R5: cierre del daño ligado a su dependencia MP ----
const MP_CLOSE_DECISIONS = Object.freeze(["debited", "not-debited"]);
const MP_NON_TERMINAL_STATUSES = Object.freeze(["processing", "prepared", "applying", "recovery-required"]);

function mpReceiptInFlight(transactionId) {
  for (const key of transactionCoordinator.inFlight?.keys?.() ?? []) {
    if (String(key).endsWith(`:${transactionId}`)) return true;
  }
  return false;
}

// Evidencia de cierre: además de la de ejecución, un recibo no terminal sin
// checkpoint "resource-write-intent" ni "resource-applied" prueba ausencia de
// escritura (mp-cost/mp-refund usan tracksWrites: el checkpoint se persiste
// antes de canonicalActor.update).
function classifyMpCloseEvidence(located, transactionId) {
  const evidence = classifyMpEvidence(located);
  if (evidence !== MP_RECEIPT_EVIDENCE.AMBIGUOUS) return evidence;
  const receipt = located.receipt;
  const checkpoints = receipt.checkpoints ?? {};
  if (MP_NON_TERMINAL_STATUSES.includes(receipt.status) &&
      !checkpoints["resource-write-intent"] && !checkpoints["resource-applied"] &&
      !mpReceiptInFlight(transactionId)) return "no-write-intent";
  return evidence;
}

// Reconciliación existente: TransactionCoordinator.execute con el mismo id y
// la regla de runActorResourceTransaction (checkpoint resource-applied o
// applied+result ⇒ completed sin re-aplicar). apply nunca se invoca porque el
// recibo existe.
async function reconcileMpReceipt(located, transactionId, actorUuid, origin, { authority = null } = {}) {
  return authoritativeWrite(authority, "receipt:mp-reconcile", () => transactionCoordinator.execute(located.scope, {
    transactionId,
    command: `resource.${origin}`,
    // R7: el TC revalida antes de cada escritura del recibo y dentro de su cola.
    ...(authority?.context ? { authorityContext: authority.context } : {}),
    metadata: { actorUuid, origin },
    apply: async () => {
      throw Object.assign(new Error("Reconciliación MP sin recibo previo."), { transactionNoEffects: true });
    },
    reconcile: async persisted => {
      const applied = persisted.checkpoints?.["resource-applied"];
      if (!applied) return { resolved: false };
      return {
        resolved: true,
        result: persisted.result ?? { ...applied, actorUuid, transactionId, origin, replayed: true }
      };
    }
  }));
}

// Resolución administrativa trazable (evidencia o decisión del GM). Nunca
// borra el recibo ni escribe MP: sólo fija su estado terminal.
async function resolveMpReceiptRecord(located, transactionId, {
  applied, source, decision = null, decidedByUserId = null, decidedAt = null,
  resolvedByUserId, evidence, pendingAction, actorUuid, origin, authority = null
}) {
  const { store, target } = transactionCoordinator.resolveStore(located.scope);
  const now = Date.now();
  // R7: frontera del recibo con validación dentro de la cola (writeGuard).
  return authoritativeWrite(authority, "receipt:mp-resolution", () => store.update(target, transactionId, receipt => {
    if (receipt.status === "completed" || (receipt.status === "failed" &&
        ["no-effects", "rolled-back"].includes(receipt.failureSafety))) return receipt;
    receipt.resolution = {
      source,
      decision,
      resolvedAs: applied ? "applied" : "not-applied",
      decidedByUserId: decidedByUserId ?? resolvedByUserId,
      decidedAt: decidedAt ?? now,
      resolvedByUserId,
      resolvedAt: now,
      ...(origin === "mp-cost" ? { mp: applied ? "debited" : "not-debited" } : {}),
      checkpointNames: Object.keys(receipt.checkpoints ?? {}),
      previousStatus: receipt.status,
      evidence,
      evidenceCheckpoints: Object.keys(receipt.checkpoints ?? {}).sort(),
      pendingActionId: pendingAction.id,
      damageTransactionId: getDamageOperationId(pendingAction)
    };
    if (applied) {
      receipt.status = "completed";
      receipt.completedAt = now;
      receipt.failureSafety = null;
      receipt.error = null;
      receipt.result = {
        ...(receipt.checkpoints?.["resource-applied"] ?? {}),
        ...(origin === "mp-cost" ? { exito: true } : {}),
        actorUuid, transactionId, origin, replayed: false, administrativeResolution: source
      };
    } else {
      receipt.status = "failed";
      receipt.failedAt = now;
      receipt.failureSafety = "no-effects";
      receipt.error = `Resuelto sin efectos (${source}).`;
      receipt.result = {
        ok: false, transactionId, status: "failed", changed: false, result: null,
        reasonCode: "TRANSACTION_FAILED", administrativeResolution: source
      };
    }
    return receipt;
  }, authority?.guarded ?? {}));
}

// Registra la decisión del GM sobre un débito sin recibo legible, igual que en las
// respuestas (FG-H12): conserva lo que decía y no escribe MP.
async function adjudicateUnreadableCost(pendingAction, entry, { applied, actor, actorUuid, userId, authority }) {
  const scopes = damageReceiptScopes(pendingAction, actor).map(scope => {
    const { store, target } = transactionCoordinator.resolveStore(scope);
    return store.resolve(target);
  });
  const holder = scopes.find(({ repository, target }) => hasReceiptEntry(repository.read(target), entry.transactionId)) ?? scopes[0];
  await authoritativeWrite(authority, "receipt:mp-adjudication", () => holder.repository.mutate(holder.target, draft => {
    closeCost(draft, { transactionId: entry.transactionId, ...entry.unreadableCost }, {
      mp: applied ? "debited" : "not-debited", byDecision: true, userId, now: Date.now(),
      pendingActionId: pendingAction.id, actorUuid,
      fallbackCost: null
    });
  }, { ...authority.guarded, authority }));
}

// Resuelve los recibos MP de la operación (`:mp`, `:mp:<n>` y sus `:refund`).
// Devuelve { resolved, state, outcome, source, entries }. Sin escritura MP.
async function resolveDamageMpDependency(pendingAction, { closure, requestingUserId, authority }) {
  const damage = pendingAction.damage;
  const actor = damage.sourceActorUuid ? await fromUuid(damage.sourceActorUuid) : null;
  const actorUuid = actor?.uuid ?? damage.sourceActorUuid ?? null;
  const base = `${getDamageOperationId(pendingAction)}:mp`;
  const ids = [];
  for (let attempt = 1; attempt <= MP_ATTEMPT_LIMIT; attempt += 1) {
    const id = attempt === 1 ? base : `${base}:${attempt}`;
    ids.push(id);
    const located = locateDamageReceipt(pendingAction, actor, id);
    if (!located.receipt) break;
  }
  if (damage.additionalCostTransactionId && !ids.includes(damage.additionalCostTransactionId)) {
    ids.push(damage.additionalCostTransactionId);
  }

  const entries = [];
  for (const id of ids) {
    for (const [kind, transactionId, origin] of [["cost", id, "mp-cost"], ["refund", `${id}:refund`, "mp-refund"]]) {
      const located = locateDamageReceipt(pendingAction, actor, transactionId);
      entries.push({ kind, attemptId: id, transactionId, origin, located,
        evidence: classifyMpCloseEvidence(located, transactionId) });
    }
  }
  // FORGE-01 E1: el débito que pidió la ejecución se valida por su contenido. Si
  // su recibo falta, es nulo o se contradice, no prueba nada: decide el GM.
  const own = damage.execution
    ? entries.find(entry => entry.kind === "cost" && entry.transactionId === damage.additionalCostTransactionId) : null;
  if (own && [MP_RECEIPT_EVIDENCE.ABSENT, MP_RECEIPT_EVIDENCE.NO_EFFECTS, MP_RECEIPT_EVIDENCE.APPLIED, MP_RECEIPT_EVIDENCE.CONFIRMED].includes(own.evidence)) {
    const cost = readDamageCost(pendingAction, actor);
    if (cost.state === "ambiguous") Object.assign(own, { evidence: MP_RECEIPT_EVIDENCE.AMBIGUOUS, unreadableCost: cost });
  }
  const summary = () => entries
    .filter(entry => entry.evidence !== MP_RECEIPT_EVIDENCE.ABSENT || entry.transactionId === damage.additionalCostTransactionId)
    .map(entry => ({ transactionId: entry.transactionId, kind: entry.kind, evidence: entry.evidence }));

  if (entries.some(entry => entry.evidence === MP_RECEIPT_EVIDENCE.UNREADABLE)) {
    return { resolved: false, state: "mp-receipt-unreadable", entries: summary() };
  }

  // Evidencia durable suficiente: se resuelve sin decisión.
  for (const entry of entries) {
    if (entry.evidence === MP_RECEIPT_EVIDENCE.CONFIRMED) {
      try {
        await reconcileMpReceipt(entry.located, entry.transactionId, actorUuid, entry.origin, { authority });
        entry.evidence = MP_RECEIPT_EVIDENCE.APPLIED;
      } catch (error) {
        entry.located = locateDamageReceipt(pendingAction, actor, entry.transactionId);
        entry.evidence = classifyMpEvidence(entry.located) === MP_RECEIPT_EVIDENCE.APPLIED
          ? MP_RECEIPT_EVIDENCE.APPLIED
          : MP_RECEIPT_EVIDENCE.AMBIGUOUS;
        entry.reconcileError = error.message;
      }
    } else if (entry.evidence === "no-write-intent") {
      await resolveMpReceiptRecord(entry.located, entry.transactionId, {
        applied: false, source: "durable-evidence", evidence: "no-write-intent-checkpoint",
        resolvedByUserId: requestingUserId, pendingAction, actorUuid, origin: entry.origin, authority
      });
      entry.evidence = MP_RECEIPT_EVIDENCE.NO_EFFECTS;
    }
  }

  const ambiguous = entries.filter(entry => entry.evidence === MP_RECEIPT_EVIDENCE.AMBIGUOUS);
  let source = "durable-evidence";
  if (ambiguous.length > 1) return { resolved: false, state: "mp-multiple-ambiguous", entries: summary() };
  if (ambiguous.length === 1) {
    const entry = ambiguous[0];
    if (!closure.decision) return { resolved: false, state: "awaiting-gm-mp-decision", entries: summary() };
    // La decisión es sobre el débito NETO de la operación: "debited" ⇒ el
    // consumo se aplicó y su reembolso no; "not-debited" ⇒ lo contrario.
    const applied = entry.kind === "cost"
      ? closure.decision === "debited"
      : closure.decision === "not-debited";
    if (entry.unreadableCost) await adjudicateUnreadableCost(pendingAction, entry, {
      applied, actor, actorUuid, userId: closure.decidedByUserId, authority
    });
    else await resolveMpReceiptRecord(entry.located, entry.transactionId, {
      applied, source: "gm-decision", decision: closure.decision,
      decidedByUserId: closure.decidedByUserId, decidedAt: closure.decidedAt,
      resolvedByUserId: requestingUserId, evidence: entry.reconcileError ? "reconcile-failed" : "write-intent-without-result",
      pendingAction, actorUuid, origin: entry.origin, authority
    });
    entry.evidence = applied ? MP_RECEIPT_EVIDENCE.APPLIED : MP_RECEIPT_EVIDENCE.NO_EFFECTS;
    source = "gm-decision";
  }

  const isApplied = (attemptId, kind) => entries.some(entry =>
    entry.attemptId === attemptId && entry.kind === kind && entry.evidence === MP_RECEIPT_EVIDENCE.APPLIED);
  const debited = ids.some(id => isApplied(id, "cost") && !isApplied(id, "refund"));
  return { resolved: true, outcome: debited ? "debited" : "not-debited", source, entries: summary() };
}

function describeDamageOperation(pendingAction, extra = {}) {
  const damage = pendingAction?.damage ?? {};
  const operationId = getDamageOperationId(pendingAction);
  let state = DAMAGE_OPERATION_STATES.UNKNOWN;
  let reasonCode = DAMAGE_OPERATION_REASON_CODES.UNKNOWN;
  let retryable = false;
  let recoveryRequired = false;
  if (damage.status === "rolled") {
    state = DAMAGE_OPERATION_STATES.COMPLETED;
    reasonCode = damage.reconciledAt ? DAMAGE_OPERATION_REASON_CODES.RECONCILED : null;
  } else if (damage.status === "cancelled") {
    state = DAMAGE_OPERATION_STATES.REJECTED;
    reasonCode = DAMAGE_OPERATION_REASON_CODES.CANCELLED;
  } else if (damage.status === "available") {
    state = DAMAGE_OPERATION_STATES.REJECTED;
    reasonCode = damage.error
      ? DAMAGE_OPERATION_REASON_CODES.REJECTED
      : DAMAGE_OPERATION_REASON_CODES.NOT_STARTED;
    retryable = true;
  } else if (damage.status === "rolling") {
    state = DAMAGE_OPERATION_STATES.PENDING;
    reasonCode = DAMAGE_OPERATION_REASON_CODES.PENDING;
  } else if (damage.status === "recovery-required") {
    recoveryRequired = true;
    reasonCode = DAMAGE_OPERATION_REASON_CODES.RECOVERY_REQUIRED;
  } else if (damage.status === "close-pending") {
    // R5: cierre del GM iniciado con la dependencia MP sin resolver.
    recoveryRequired = true;
    reasonCode = DAMAGE_OPERATION_REASON_CODES.CLOSE_PENDING;
  }
  return {
    operationId,
    state,
    reasonCode,
    retryable,
    recoveryRequired,
    error: damage.error ?? null,
    damageResult: state === DAMAGE_OPERATION_STATES.COMPLETED
      ? damage.operationResult ?? null
      : null,
    ...extra
  };
}

// Una operación "rolling" sin ejecución local viva: la autoridad que la
// ejecutaba se perdió (cambio de Primary, recarga del GM). Se completa sólo con
// evidencia durable; si no, queda recovery-required y nunca se repite. Los
// efectos ya enviados se leen, jamás se vuelven a aplicar.
async function reconcileOrphanedDamageOperation(pendingAction, { authority: inheritedAuthority = null } = {}) {
  const base = inheritedAuthority ?? liveAuthorityScope();
  restoreDamageView(pendingAction);
  if (pendingAction.damage?.status !== "rolling") return describeDamageOperation(pendingAction);
  const authority = openDamageScope(pendingAction, base);
  try {
    await ensureExecutionRegistry(pendingAction, authority);
    const origin = classifyDamageOrigin(pendingAction, runtimeRepository.read(damageCombat(pendingAction)));
    return origin === DAMAGE_OPERATION_ORIGIN.LEGACY
      ? await reconcileLegacyDamageOperation(pendingAction, authority)
      : await reconcileDamageExecution(pendingAction, origin, authority);
  } catch (error) {
    if (isAuthorityLoss(error) || !authority.holds()) restoreDamageView(pendingAction);
    throw error;
  }
}

// Con `execution`, el Primary anterior ya no puede seguir escribiendo aunque
// continúe conectado: la clasificación no necesita esperarlo.
async function reconcileDamageExecution(pendingAction, origin, authority) {
  const evidence = await collectDamageEvidence(pendingAction);
  const { damage } = pendingAction;
  // Re-leer tras el await: otra consulta pudo reconciliar en paralelo.
  if (damage.status !== "rolling" || ownInFlightDamage(pendingAction.id)) return describeDamageOperation(pendingAction);
  const { roll, review, summary } = evidence;
  // El estado de muerte depende sólo del HP persistido: se recalcula una vez.
  if (["applied", "unconfirmed"].includes(review.steps.hp) && evidence.target) {
    await convergeDeathState(evidence.target).catch(error => logger.warn("DEATH", "death state could not be recalculated", {
      transactionId: damage.transactionId, error: error.message
    }));
  }
  const fumbleDone = roll?.fumble === true && !evidence.receipt &&
    ["applied", "not-applicable"].includes(summary.steps.destiny);
  const damageDone = roll?.fumble === false && review.complete && Number(review.domain.danioOriginal) === roll.total;
  if (origin === DAMAGE_OPERATION_ORIGIN.FENCED && (fumbleDone || damageDone)) {
    await rebuildDamageMessage(pendingAction, evidence, authority);
    completeDamageEntitlement(damage, {
      success: !fumbleDone, fumble: fumbleDone,
      totalBaseDanio: roll.base, totalFinalDanio: roll.total,
      resultadoDanio: fumbleDone ? null : review.domain
    });
    await publishPendingDamageState(pendingAction, { authority });
    await closeDamageTurn(pendingAction, { authority });
    logReconciledDamage(pendingAction);
    return describeDamageOperation(pendingAction);
  }
  const reason = origin === DAMAGE_OPERATION_ORIGIN.DAMAGED ? "damage-execution-evidence-damaged"
    : evidence.receipt ? review.reason ?? "damage-evidence-contradictory"
      : recoveryReasonWithoutReceipt(summary.mp === "none" ? MP_RECEIPT_EVIDENCE.ABSENT
        : { debited: MP_RECEIPT_EVIDENCE.APPLIED, "not-debited": MP_RECEIPT_EVIDENCE.NO_EFFECTS }[summary.mp] ?? summary.mp);
  return requireDamageReview(pendingAction, reason, authority, summary);
}

function completeDamageEntitlement(damage, result) {
  damage.status = "rolled";
  damage.rolled = true;
  damage.rolledAt = Date.now();
  damage.total = result.totalFinalDanio;
  damage.fumble = result.fumble === true;
  damage.reconciledAt = damage.rolledAt;
  damage.reconciledByUserId = game.user?.id ?? null;
  damage.operationResult = serializeResolvedDamageResult(result);
}

function logReconciledDamage(pendingAction) {
  logger.info("DAMAGE", "orphaned damage operation reconciled from durable receipt", {
    transactionId: pendingAction.damage.transactionId ?? null,
    pendingActionId: pendingAction.id,
    reasonCode: DAMAGE_OPERATION_REASON_CODES.RECONCILED
  });
}

function recoveryReasonWithoutReceipt(mpEvidence) {
  return [MP_RECEIPT_EVIDENCE.ABSENT, MP_RECEIPT_EVIDENCE.NO_EFFECTS].includes(mpEvidence)
    ? "damage-authority-lost-before-damage-receipt"
    : mpEvidence === MP_RECEIPT_EVIDENCE.UNREADABLE
      ? "damage-authority-lost-mp-receipt-unreadable"
      : mpEvidence === MP_RECEIPT_EVIDENCE.AMBIGUOUS
        ? "damage-authority-lost-mp-debit-ambiguous"
        : "damage-authority-lost-after-mp-debit";
}

async function requireDamageReview(pendingAction, reason, authority, evidence = null) {
  const { damage } = pendingAction;
  damage.status = "recovery-required";
  damage.recoveryReason = reason;
  damage.recoveryEvidence = evidence;
  damage.error = "Resultado del daño desconocido: la autoridad que lo ejecutaba se perdió.";
  await publishPendingDamageState(pendingAction, { authority });
  logger.warn("RECOVERY", "orphaned damage operation requires GM review", {
    transactionId: damage.transactionId ?? null,
    pendingActionId: pendingAction.id,
    status: "recovery-required",
    reasonCode: DAMAGE_OPERATION_REASON_CODES.RECOVERY_REQUIRED,
    recoveryReason: damage.recoveryReason
  });
  return describeDamageOperation(pendingAction);
}

/**
 * Pase del Primary vigente: reconcilia las ejecuciones huérfanas y termina de
 * cerrar los turnos de daños ya completados. Las anteriores a E1 se reconcilian
 * sólo cuando alguien las consulta, como hasta ahora.
 */
export async function recoverDamageExecutions(authority = null, { combats = [] } = {}) {
  const base = authority ?? liveAuthorityScope();
  const recovered = [];
  for (const combat of combats) {
    const runtime = runtimeRepository.read(combat);
    for (const { id } of Object.values(runtime?.pendingActions ?? {})) {
      const pendingAction = id ? actions().getPendingAction(id) : null;
      const status = pendingAction?.damage?.status;
      if (!["rolling", "rolled"].includes(status) || ownInFlightDamage(id)) continue;
      if (classifyDamageOrigin(pendingAction, runtime) === DAMAGE_OPERATION_ORIGIN.LEGACY) continue;
      if (status === "rolling") await reconcileOrphanedDamageOperation(pendingAction, { authority: base });
      else if (pendingAction.damage.execution) {
        await closeDamageTurn(pendingAction, { authority: openDamageScope(pendingAction, base) });
      }
      recovered.push(id);
    }
  }
  return { recovered };
}

// Operación iniciada antes de E1: regla anterior, con el recibo completado y sus
// efectos posteriores como única prueba.
async function reconcileLegacyDamageOperation(pendingAction, authority) {
  const damage = pendingAction.damage;
  const executorId = damage.executorUserId ?? null;
  const executor = executorId ? game.users?.get?.(executorId) ?? null : null;
  if (executorId && executorId !== game.user?.id && executor?.active === true) {
    return describeDamageOperation(pendingAction, {
      reasonCode: DAMAGE_OPERATION_REASON_CODES.PREVIOUS_AUTHORITY_ACTIVE
    });
  }

  const targetActor = damage.targetActorUuid ? await fromUuid(damage.targetActorUuid) : null;
  const receipt = readDamageApplyReceipt(pendingAction, targetActor, damage.transactionId);
  // CORE-01 R4: evidencia del débito MP (mismo recibo resource.mp-cost).
  const costActor = damage.additionalCostTransactionId && damage.sourceActorUuid
    ? await fromUuid(damage.sourceActorUuid)
    : null;
  const mpEvidence = costActor
    ? classifyMpEvidence(locateDamageReceipt(pendingAction, costActor, damage.additionalCostTransactionId))
    : MP_RECEIPT_EVIDENCE.ABSENT;
  // Re-leer tras el await: otra consulta pudo reconciliar en paralelo.
  if (damage.status !== "rolling" || ownInFlightDamage(pendingAction.id)) {
    return describeDamageOperation(pendingAction);
  }

  const receiptDomain = receipt?.result?.result ?? receipt?.result ?? null;
  // Sólo un recibo completado Y con los efectos post-daño confirmados prueba
  // que todos los efectos mecánicos ocurrieron (MP → dados → Dharma/Karma →
  // damage.apply → after-damage); cualquier otro estado es ambiguo.
  if (receipt?.status === "completed" && receiptDomain?.afterDamageEffects) {
    completeDamageEntitlement(damage, {
      success: true,
      fumble: false,
      totalFinalDanio: Number(receiptDomain.danioOriginal ?? 0),
      resultadoDanio: receiptDomain
    });
    await publishPendingDamageState(pendingAction, { authority });
    try {
      const turnActor = pendingAction.sourceActorUuid
        ? await fromUuid(pendingAction.sourceActorUuid)
        : null;
      if (turnActor) {
        await authoritativeWrite(authority, "turn:complete-resolved-action", () => completeResolvedTurnAction(turnActor, {
          resolutionId: pendingAction.id,
          completionId: `damage:${pendingAction.id}`
        }, { authority, combat: damageCombat(pendingAction) }));
      }
    } catch (turnError) {
      logger.error("TURN", "turn advance after reconciled damage failed", {
        transactionId: damage.transactionId ?? null,
        pendingActionId: pendingAction.id,
        reasonCode: turnError.reasonCode ?? "TURN_ADVANCE_FAILED",
        error: turnError.message
      });
    }
    logReconciledDamage(pendingAction);
    return describeDamageOperation(pendingAction);
  }

  return requireDamageReview(pendingAction, !receipt
    ? recoveryReasonWithoutReceipt(mpEvidence)
    : receipt.status === "completed"
      ? "after-damage-effects-unconfirmed"
      : `damage-receipt-${receipt.status}`, authority);
}

/**
 * Consulta autoritativa (Primary GM) del resultado de la operación de daño.
 * Sólo escribe para reconciliar una operación huérfana (idempotente).
 */
export async function queryDamageOperationAuthoritative(
  pendingActionId,
  { requestingUserId = game.user?.id, operationId = null } = {}
) {
  if (!isPrimaryActiveGM()) {
    throw damageOperationError(
      "Solo el Primary GM puede consultar el dano resuelto.",
      "NOT_PRIMARY_GM"
    );
  }
  const pendingAction = actions().getPendingAction(pendingActionId);
  if (!pendingAction?.damage) {
    // Sin la acción (p. ej. retención expirada) no hay evidencia para afirmar
    // nada: desconocido, nunca rechazo.
    if (!game.users?.get?.(requestingUserId)) {
      throw damageOperationError("Usuario desconocido.", DAMAGE_OPERATION_REASON_CODES.FORBIDDEN);
    }
    return {
      operationId,
      state: DAMAGE_OPERATION_STATES.UNKNOWN,
      reasonCode: DAMAGE_OPERATION_REASON_CODES.NOT_FOUND,
      retryable: false,
      recoveryRequired: false,
      error: null,
      damageResult: null,
      pendingAction: null
    };
  }
  await assertCanAccessDamageOperation(pendingAction, requestingUserId);
  assertDamageOperationIdentity(pendingAction, operationId);

  let description;
  if (pendingAction.damage.status === "rolling" && !ownInFlightDamage(pendingActionId)) {
    description = await reconcileOrphanedDamageOperation(pendingAction);
  } else {
    description = describeDamageOperation(pendingAction);
  }
  return {
    ...description,
    pendingAction: actions().getPendingAction(pendingActionId) ?? pendingAction
  };
}

// Reenvío con la misma identidad: une la ejecución en curso, devuelve el
// resultado almacenado o reconcilia; null = no hay operación previa (ejecutar).
async function resolveDamageOperationReplay(pendingAction, operationId, requestingUserId) {
  if (!pendingAction?.damage) {
    throw damageOperationError(
      "La accion resuelta ya no existe en memoria.",
      DAMAGE_OPERATION_REASON_CODES.NOT_FOUND
    );
  }
  assertDamageOperationIdentity(pendingAction, operationId);
  await assertCanAccessDamageOperation(pendingAction, requestingUserId);

  const inFlight = ownInFlightDamage(pendingAction.id);
  if (inFlight) return { joined: inFlight.promise };

  let description = describeDamageOperation(pendingAction);
  if (pendingAction.damage.status === "rolling") {
    description = await reconcileOrphanedDamageOperation(pendingAction);
  }
  if (description.state === DAMAGE_OPERATION_STATES.COMPLETED) {
    return { replayed: description.damageResult };
  }
  if (description.state === DAMAGE_OPERATION_STATES.PENDING) {
    throw damageOperationError(
      "El daño sigue en ejecución por la autoridad anterior.",
      description.reasonCode
    );
  }
  if (description.recoveryRequired) {
    throw damageOperationError(
      "El daño requiere revisión del GM; no se repetirá automáticamente.",
      DAMAGE_OPERATION_REASON_CODES.RECOVERY_REQUIRED
    );
  }
  if (pendingAction.damage.status === "cancelled") {
    throw damageOperationError("El daño fue cancelado.", DAMAGE_OPERATION_REASON_CODES.CANCELLED);
  }
  return null;
}

export async function executeResolvedDamageAuthoritative(
  pendingActionId,
  {
    requestingUserId = game.user?.id,
    operationId = null
  } = {}
) {
  if (!isPrimaryActiveGM()) {
    throw new Error("Solo el Primary GM puede ejecutar el dano resuelto.");
  }

  let pendingAction =
    actions().getPendingAction(pendingActionId);

  if (operationId) {
    const replay = await resolveDamageOperationReplay(pendingAction, operationId, requestingUserId);
    if (replay?.joined) return replay.joined;
    if (replay) return replay.replayed;
    pendingAction = actions().getPendingAction(pendingActionId);
  }

  const inFlight = executingResolvedDamageActions.get(pendingActionId);
  if (inFlight) {
    // Reenvío con la misma identidad que llegó mientras se validaba: unir.
    if (operationId && inFlight.operationId === operationId &&
        inFlight.executorUserId === (game.user?.id ?? null)) {
      return inFlight.promise;
    }
    throw new Error("El dano ya esta en ejecucion.");
  }

  assertCanExecuteResolvedDamage(pendingAction);
  actions().assertActivationConsolidated(pendingAction);
  const versioned = usesDamageVariants(pendingAction);

  // E1: un único alcance por operación, desde acá hasta la última escritura.
  const authority = openDamageScope(pendingAction, liveAuthorityScope());
  if (versioned && !isDamageVariant(pendingAction.damage.damageVariant)) {
    // Sin una variante legible no se adivina la fórmula: decide el GM.
    await requireDamageReview(pendingAction, "damage-variant-invalid", authority);
    throw damageOperationError("El daño no tiene una variante válida; requiere revisión del GM.",
      DAMAGE_OPERATION_REASON_CODES.RECOVERY_REQUIRED, { recoveryRequired: true });
  }
  const entry = {
    operationId: getDamageOperationId(pendingAction),
    executorUserId: game.user?.id ?? null,
    promise: null
  };
  executingResolvedDamageActions.set(pendingActionId, entry);
  entry.promise = Promise.resolve().then(() => runResolvedDamageOperation(pendingAction, { requestingUserId, authority }));

  try {
    return await entry.promise;
  } finally {
    if (executingResolvedDamageActions.get(pendingActionId) === entry) {
      executingResolvedDamageActions.delete(pendingActionId);
    }
  }
}

async function runResolvedDamageOperation(pendingAction, { requestingUserId, authority }) {
  const pendingActionId = pendingAction.id;
  const damage =
    pendingAction.damage;
  const progress = { effectsStarted: false };
  const executorUserId = game.user?.id ?? null;
  let result = null;
  const publish = () => {
    // Una sincronización pudo reemplazar el objeto en memoria.
    pendingAction.damage = damage;
    return publishPendingDamageState(pendingAction, { authority });
  };

  try {
    const actor =
      damage.sourceActorUuid
        ? await fromUuid(damage.sourceActorUuid)
        : null;

    const targetActor =
      damage.targetActorUuid
        ? await fromUuid(damage.targetActorUuid)
        : null;

    const targetToken =
      damage.targetTokenUuid
        ? await fromUuid(damage.targetTokenUuid)
        : null;

    if (!actor) {
      throw new Error("No se encontro el actor atacante.");
    }

    if (!targetActor) {
      throw new Error("No se encontro el objetivo.");
    }

    const sourceItem = actor.items?.get?.(damage.competenciaId) ?? null;
    if (!sourceItem) throw new Error("La habilidad que concede el daño ya no existe.");
    // La variante concedida no cambia; su fórmula se relee y se valida antes de
    // cobrar, y queda fija en la misma escritura que pasa a `rolling` (§7.5).
    const formula = usesDamageVariants(pendingAction) ? null
      : getCanonicalDamageFormula(sourceItem, damage.declaredMode ?? null);
    const rule = formula !== null ? { formula, damageFormula: formula }
      : resolveDamageRule(sourceItem, { declaredMode: damage.declaredMode ?? null, variant: damage.damageVariant });

    validateUserCanExecuteDamage(
      actor,
      requestingUserId
    );

    const additionalCostReceipt =
      validarCostoResolucionMP(
        actor,
        damage.basicCostIncludedInActivation === true
          ? "none"
          : damage.costType ?? "none"
      );

    if (!additionalCostReceipt?.exito) {
      throw new Error("No hay MP suficiente para ejecutar la resolución de daño.");
    }

    await ensureExecutionRegistry(pendingAction, authority);

    if (rule.damageVariant) damage.grantedFormula ??= damage.formula;
    Object.assign(damage, rule);

    damage.status =
      "rolling";

    damage.execution =
      buildDamageExecution({ turn: captureDamageTurn(pendingAction) });

    damage.transactionId ??= `damage:${pendingAction.id}:${damage.id ?? "1"}`;

    damage.rolled =
      false;

    damage.lastUserId =
      requestingUserId;

    damage.error =
      null;

    // Autoridad que ejecuta: permite a un nuevo Primary distinguir una
    // operación huérfana de una que la autoridad anterior aún procesa.
    damage.executorUserId =
      executorUserId;

    damage.operationStartedAt =
      Date.now();

    // CORE-01 R4: intención de débito MP con identidad estable, persistida
    // antes de escribir para que la consulta/recovery encuentre su recibo.
    if (additionalCostReceipt.costoTotal > 0) {
      additionalCostReceipt.transactionId = resolveDamageMpTransactionId(pendingAction, actor);
      damage.additionalCostTransactionId = additionalCostReceipt.transactionId;
      damage.additionalCostApplied = false;
    } else if (damage.additionalCostTransactionId) {
      damage.additionalCostTransactionId = null;
    }

    await publish();

    if (additionalCostReceipt.costoTotal > 0) {
      await applyDamageResolutionMp(pendingAction, actor, additionalCostReceipt, authority);
      damage.additionalCostApplied = true;
    }

    result =
      await executeCompetenciaDamage({
        actor,
        targetActor,
        targetToken,
        formula: damage.formula,
        flatValue: damage.flatValue,
        costoTotal: damage.costoTotal + additionalCostReceipt.costoTotal,
        damageContext: {
          ...damageCardContext(damage),
          combatId: pendingAction.combatId ?? null,
          item: sourceItem
        },
        progress,
        authority,
        recordExecution: patch => {
          damage.execution = { ...damage.execution, ...patch };
          return persistDamageExecution(pendingAction, damage, authority);
        }
      });

    damage.status =
      "rolled";

    damage.rolled =
      true;

    damage.rolledAt =
      Date.now();

    damage.total =
      result.totalFinalDanio;

    damage.fumble =
      result.fumble === true;

    damage.operationResult =
      serializeResolvedDamageResult(result);

    await publish();
    await closeDamageTurn(pendingAction, { authority });

    return result;
  } catch (error) {
    // Reembolsar, devolver el derecho o marcar revisión son decisiones del
    // Primary vigente. Relevado, este cliente no escribe nada más.
    const standing = authority.settle({ transactionId: damage.transactionId ?? null, executorUserId });
    if (standing === null) {
      restoreDamageView(pendingAction);
      throw error;
    }
    if (standing === "rolled" && result) {
      // El resultado quedó guardado; sólo falló su confirmación o presentación.
      logger.warn("DAMAGE", "resolved damage persisted despite publish failure", {
        transactionId: damage.transactionId, pendingActionId, error: error.message
      });
      restoreDamageView(pendingAction);
      await closeDamageTurn(pendingAction, { authority });
      return result;
    }
    if (standing === "rolling" && damage.status === "rolled") {
      // Todo se aplicó y no se pudo guardar el derecho: se completa desde los
      // recibos en la próxima consulta, sin pasar por revisión.
      restoreDamageView(pendingAction);
      throw error;
    }
    pendingAction.damage = damage;
    if (damage.status === "rolling" && damage.additionalCostApplied === true &&
        damage.rolled !== true && !progress.effectsStarted) {
      // Débito confirmado y fallo antes de efectos: reembolso idempotente
      // (`<mpId>:refund`). Si el reembolso falla, el MP queda ambiguo.
      try {
        const costActor = damage.sourceActorUuid
          ? await fromUuid(damage.sourceActorUuid)
          : null;
        const refunded = await reembolsarCostoResolucionMP(costActor, {
          transactionId: damage.additionalCostTransactionId
        }, { authority });
        if (!refunded) throw new Error("No se pudo reembolsar el MP de la resolución.");
        damage.additionalCostApplied = false;
        damage.additionalCostTransactionId = null;
      } catch (refundError) {
        error.mpDebitAmbiguous = true;
        error.mpRefundError = refundError.message;
      }
    }

    if ((progress.effectsStarted || error?.mpDebitAmbiguous === true) && damage.status === "rolling") {
      // Fallo entre efectos (cadena emitida, Dharma/Karma o daño en curso) o
      // débito MP aplicado/ambiguo sin reconciliar: resultado no reconciliable
      // con garantías ⇒ recovery-required. Sin reembolso ni reintento
      // automáticos: el GM revisa.
      damage.status = "recovery-required";
      damage.rolled = false;
      damage.error = error.message;
      damage.recoveryEvidence = (await collectDamageEvidence(pendingAction)).summary;
      damage.recoveryReason = progress.effectsStarted
        ? error?.mtrolEvaluationPartial === true
          ? "critical-chain-partially-emitted"
          : "damage-operation-partial-effects"
        : error.mpRefundError ? "mp-refund-failed"
          : error.mpEvidence === MP_RECEIPT_EVIDENCE.UNREADABLE ? "mp-receipt-unreadable" : "mp-debit-ambiguous";
      error.damageOperationState = DAMAGE_OPERATION_STATES.UNKNOWN;
      error.recoveryRequired = true;
      logger.error("RECOVERY", "damage operation failed after effects started", {
        transactionId: damage.transactionId ?? null,
        pendingActionId,
        status: "recovery-required",
        reasonCode: DAMAGE_OPERATION_REASON_CODES.RECOVERY_REQUIRED,
        recoveryReason: damage.recoveryReason,
        error: error.message
      });
      try {
        await publish();
      } catch (publishError) {
        if (!authority.holds()) restoreDamageView(pendingAction);
        logger.error("RECOVERY", "damage recovery state could not be persisted", {
          transactionId: damage.transactionId ?? null,
          pendingActionId,
          error: publishError.message
        });
      }
      throw error;
    }

    if (damage.status === "rolling") {
      damage.status =
        "available";

      damage.rolled =
        false;

      damage.error =
        error.message;

      if (damage.execution) damage.execution = buildDamageExecution({ turn: damage.execution.turn });
    }

    if (damage.status === "available") {
      if (isDamageRuleError(error)) damage.error = error.message;
      try {
        await publish();
      } catch (publishError) {
        if (!authority.holds()) restoreDamageView(pendingAction);
        throw publishError;
      }
    }

    throw error;
  }
}

// ---- Cliente: estado de la operación durante la incertidumbre ----
// pendingActionId -> { operationId, state, reasonCode, updatedAt }. Estado de
// UI local (se pierde al recargar); tras recargar se deriva del pendingAction
// sincronizado y se reconcilia consultando al Primary GM.
const clientDamageOperations = new Map();

const DAMAGE_RECONCILE_ATTEMPTS = 6;
const DAMAGE_RECONCILE_INTERVAL_MS = 5000;

function defaultReconcileSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function setClientDamageOperation(pendingActionId, patch) {
  const next = {
    ...(clientDamageOperations.get(pendingActionId) ?? {}),
    ...patch,
    updatedAt: Date.now()
  };
  clientDamageOperations.set(pendingActionId, next);
  return next;
}

export function getDamageOperationClientState(pendingActionId) {
  const local = clientDamageOperations.get(pendingActionId) ?? null;
  if (local) return { ...local };
  const pendingAction = actions().getPendingAction(pendingActionId);
  if (!pendingAction?.damage) return null;
  const derived = describeDamageOperation(pendingAction);
  return {
    operationId: derived.operationId,
    state: derived.state,
    reasonCode: derived.reasonCode,
    derived: true
  };
}

export function resetDamageOperationClientState() {
  clientDamageOperations.clear();
}

function damageOperationUnknownError(pendingActionId, outcome = {}) {
  return damageOperationError(
    outcome.recoveryRequired
      ? "El daño requiere revisión del GM; no se repetirá automáticamente."
      : "El resultado del daño todavía no está confirmado por el GM. No lo repitas: se actualizará al confirmarse.",
    outcome.recoveryRequired
      ? DAMAGE_OPERATION_REASON_CODES.RECOVERY_REQUIRED
      : outcome.reasonCode ?? DAMAGE_OPERATION_REASON_CODES.UNKNOWN,
    {
      pendingActionId,
      operationId: outcome.operationId ?? null,
      damageOperationState: outcome.state ?? DAMAGE_OPERATION_STATES.UNKNOWN,
      recoveryRequired: outcome.recoveryRequired === true
    }
  );
}

/**
 * Consulta al Primary GM el resultado de la operación original (misma
 * identidad). Reintenta sólo la CONSULTA mientras siga pendiente/desconocida;
 * nunca reenvía el daño por sí misma.
 */
export async function reconcileDamageOperation(pendingActionId, {
  operationId = null,
  request = requestPrimaryGM,
  attempts = DAMAGE_RECONCILE_ATTEMPTS,
  intervalMs = DAMAGE_RECONCILE_INTERVAL_MS,
  sleep = defaultReconcileSleep
} = {}) {
  const pendingAction = actions().getPendingAction(pendingActionId);
  const id = operationId ??
    clientDamageOperations.get(pendingActionId)?.operationId ??
    getDamageOperationId(pendingAction ?? { id: pendingActionId });
  let last = { operationId: id, state: DAMAGE_OPERATION_STATES.UNKNOWN, reasonCode: DAMAGE_OPERATION_REASON_CODES.UNKNOWN };

  for (let attempt = 0; attempt < Math.max(1, attempts); attempt += 1) {
    if (attempt > 0) await sleep(intervalMs);
    const response = await request(DAMAGE_QUERY_SOCKET_ACTION, {
      pendingActionId,
      operationId: id
    }, { transactionId: id, notifyOnTimeout: false });

    if (response?.ok) {
      const result = response.result ?? {};
      if (result.pendingAction) actions().receivePendingActionSync(result.pendingAction);
      last = { ...result, operationId: result.operationId ?? id };
      setClientDamageOperation(pendingActionId, {
        operationId: last.operationId,
        state: last.state,
        reasonCode: last.reasonCode ?? null
      });
      if (last.state === DAMAGE_OPERATION_STATES.COMPLETED ||
          last.state === DAMAGE_OPERATION_STATES.REJECTED ||
          last.recoveryRequired === true) return last;
      continue;
    }

    if (response?.reasonCode === DAMAGE_OPERATION_REASON_CODES.FORBIDDEN ||
        response?.reasonCode === DAMAGE_OPERATION_REASON_CODES.MISMATCH) {
      throw damageOperationError(response.error ?? "Consulta de daño rechazada.", response.reasonCode);
    }
    // Timeout de la consulta o GM ausente: seguimos sin saber.
    last = {
      operationId: id,
      state: DAMAGE_OPERATION_STATES.UNKNOWN,
      reasonCode: response?.reasonCode ?? DAMAGE_OPERATION_REASON_CODES.UNKNOWN
    };
    setClientDamageOperation(pendingActionId, {
      operationId: id,
      state: last.state,
      reasonCode: last.reasonCode
    });
  }
  return last;
}

export async function executeResolvedDamage(pendingActionId, options = {}) {
  if (game.user?.isGM) {
    return executeResolvedDamageAuthoritative(
      pendingActionId,
      {
        requestingUserId:
          options.requestingUserId ?? game.user.id,
        operationId: options.operationId ?? null
      }
    );
  }
  return requestResolvedDamageOperation(pendingActionId, options);
}

/** Ruta jugador → Primary GM con identidad estable y reconciliación. */
export async function requestResolvedDamageOperation(pendingActionId, {
  operationId = null,
  request = requestPrimaryGM,
  timeoutMs = undefined,
  reconcile = {}
} = {}) {
  const pendingAction = actions().getPendingAction(pendingActionId);
  const id = operationId ??
    getDamageOperationId(pendingAction ?? { id: pendingActionId });

  setClientDamageOperation(pendingActionId, {
    operationId: id,
    state: DAMAGE_OPERATION_STATES.PENDING,
    reasonCode: null
  });

  const response =
    await request(
      "mtrolExecuteResolvedDamage",
      {
        pendingActionId,
        operationId: id
      },
      {
        transactionId: id,
        notifyOnTimeout: false,
        ...(timeoutMs ? { timeoutMs } : {})
      }
    );

  if (response?.ok) {
    actions().receivePendingActionSync(
      response.result?.pendingAction
    );
    setClientDamageOperation(pendingActionId, {
      operationId: id,
      state: DAMAGE_OPERATION_STATES.COMPLETED,
      reasonCode: null
    });
    return response.result?.damageResult ?? null;
  }

  const ambiguous =
    response?.reasonCode === SOCKET_TIMEOUT_REASON_CODE ||
    response?.reasonCode === DAMAGE_OPERATION_REASON_CODES.PENDING ||
    response?.reasonCode === DAMAGE_OPERATION_REASON_CODES.PREVIOUS_AUTHORITY_ACTIVE ||
    response?.reasonCode === DAMAGE_OPERATION_REASON_CODES.RECOVERY_REQUIRED;

  if (!ambiguous) {
    setClientDamageOperation(pendingActionId, {
      operationId: id,
      state: DAMAGE_OPERATION_STATES.REJECTED,
      reasonCode: response?.reasonCode ?? DAMAGE_OPERATION_REASON_CODES.REJECTED
    });
    throw damageOperationError(
      response?.error ?? "No se pudo ejecutar el dano resuelto.",
      response?.reasonCode ?? DAMAGE_OPERATION_REASON_CODES.REJECTED,
      { damageOperationState: DAMAGE_OPERATION_STATES.REJECTED }
    );
  }

  // SOCKET_TIMEOUT no es un rechazo: el GM pudo (o puede aún) aplicar el daño.
  setClientDamageOperation(pendingActionId, {
    operationId: id,
    state: DAMAGE_OPERATION_STATES.UNKNOWN,
    reasonCode: response?.reasonCode === SOCKET_TIMEOUT_REASON_CODE
      ? DAMAGE_OPERATION_REASON_CODES.TIMEOUT
      : response.reasonCode
  });

  const outcome = await reconcileDamageOperation(pendingActionId, {
    operationId: id,
    request,
    ...reconcile
  });

  if (outcome.state === DAMAGE_OPERATION_STATES.COMPLETED) {
    return outcome.damageResult ?? null;
  }
  if (outcome.state === DAMAGE_OPERATION_STATES.REJECTED) {
    throw damageOperationError(
      outcome.error ?? "El daño no se ejecutó.",
      outcome.reasonCode ?? DAMAGE_OPERATION_REASON_CODES.REJECTED,
      {
        damageOperationState: DAMAGE_OPERATION_STATES.REJECTED,
        retryable: outcome.retryable === true
      }
    );
  }
  throw damageOperationUnknownError(pendingActionId, outcome);
}

// R7: entrada autoritativa del cierre. El scope se hereda (`{ authority }` o las
// formas R5/R6) o, sin contexto, se abre con el Primary vigente; viaja hasta cada
// publicación. Con la autoridad perdida, la vista local vuelve al último estado
// persistido para que cualquier Primary vigente retome desde la evidencia durable.
export async function cancelResolvedDamageAuthoritative(
  pendingActionId,
  {
    requestingUserId = game.user?.id,
    mpDecision = null,
    authority: inheritedAuthority = null,
    authorityContext = null,
    assertAuthority = null
  } = {}
) {
  if (!game.user?.isGM) throw new Error("Sólo el Primary GM puede cancelar daño.");
  const requestingUser = game.users?.get?.(requestingUserId);
  if (!requestingUser?.isGM) throw new Error("Sólo un GM puede cancelar daño.");
  if (mpDecision != null && !MP_CLOSE_DECISIONS.includes(mpDecision)) {
    throw new Error("Decisión MP inválida: usar \"debited\" o \"not-debited\".");
  }
  const pendingAction = actions().getPendingAction(pendingActionId);
  const status = pendingAction?.damage?.status;
  // R5: CANCELAR repetido sobre un daño ya cerrado es idempotente.
  if (status === "cancelled") return pendingAction;
  const authority = resolveAuthorityScope({ authority: inheritedAuthority, authorityContext, assertAuthority }) ??
    liveAuthorityScope();
  try {
    // CORE-01 R3/R5: un daño recovery-required sólo se cierra por el GM tras
    // revisión; nunca se re-ejecuta y su dependencia MP se resuelve antes.
    if (status === "recovery-required" || status === "close-pending") {
      return await closeRecoveryRequiredDamage(pendingAction, { requestingUserId, mpDecision, authority });
    }
    assertCanExecuteResolvedDamage(pendingAction);
    const damage = pendingAction.damage;
    damage.status = "cancelled";
    damage.available = false;
    damage.cancelledAt = Date.now();
    damage.cancelledByUserId = requestingUserId;
    damage.cancellationReason = "gm-cancelled";
    await publishPendingDamageState(pendingAction, { authority });
    await completeCancelledDamageTurn(pendingAction, { authority });
    return pendingAction;
  } catch (error) {
    if (isAuthorityLoss(error) || !authority.holds()) {
      actions().restorePendingActionFromRuntime?.(pendingAction.id, pendingAction.combatId ?? null);
    }
    throw error;
  }
}

async function completeCancelledDamageTurn(pendingAction, { authority = null } = {}) {
  const turnActor = pendingAction.sourceActorUuid
    ? await fromUuid(pendingAction.sourceActorUuid)
    : null;
  if (turnActor) {
    // R7: delegación al cierre de turno, revalidada tras el fromUuid.
    await authoritativeWrite(authority, "turn:complete-resolved-action", () => completeResolvedTurnAction(turnActor, {
      resolutionId: pendingAction.id,
      completionId: `damage-cancelled:${pendingAction.id}`
    }, { authority, combat: damageCombat(pendingAction), keepMarkIfSent: true }));
  }
}

// R5 P1-A: cierre en dos fases, idempotente y reanudable. (1) Se persiste
// `close-pending` con la intención y, si la hay, la decisión del GM. (2) Se
// resuelven los recibos MP por evidencia durable o por esa decisión. (3) Sólo
// entonces `cancelled`/`gm-recovery-closed`. Si se interrumpe, el daño queda
// `close-pending` y cualquier Primary GM retoma con la decisión persistida.
async function closeRecoveryRequiredDamage(pendingAction, { requestingUserId, mpDecision, authority }) {
  if (!isPrimaryActiveGM()) throw new Error("Sólo el Primary GM puede cerrar el daño.");
  if (ownInFlightDamage(pendingAction.id)) throw new Error("El daño sigue en ejecución.");
  const damage = pendingAction.damage;
  const now = Date.now();
  const closure = damage.closure && typeof damage.closure === "object" ? damage.closure : {
    requestedAt: now,
    requestedByUserId: requestingUserId
  };
  if (mpDecision && closure.decision && closure.decision !== mpDecision) {
    throw new Error(`La decisión MP de este cierre ya fue registrada (${closure.decision}).`);
  }
  if (mpDecision && !closure.decision) {
    closure.decision = mpDecision;
    closure.decidedByUserId = requestingUserId;
    closure.decidedAt = now;
  }
  if (damage.status === "recovery-required") damage.previousStatus = "recovery-required";
  closure.state = "resolving-mp";
  closure.attempts = Number(closure.attempts ?? 0) + 1;
  closure.lastAttemptAt = now;
  closure.lastAttemptByUserId = requestingUserId;
  closure.lastError = null;
  damage.closure = closure;
  damage.status = "close-pending";
  await publishPendingDamageState(pendingAction, { authority });

  let mp;
  try {
    mp = await resolveDamageMpDependency(pendingAction, { closure, requestingUserId, authority });
  } catch (error) {
    closure.lastError = error.message;
    logger.error("RECOVERY", "damage close interrupted while resolving MP receipt", {
      transactionId: damage.transactionId ?? null, pendingActionId: pendingAction.id,
      status: "close-pending", error: error.message
    });
    // R7: la publicación del error también es frontera; con la autoridad
    // caducada se rechaza y el close-pending persistido queda para el Primary.
    try { await publishPendingDamageState(pendingAction, { authority }); } catch { /* sigue close-pending persistido */ }
    throw error;
  }
  closure.mpReceipts = mp.entries;
  if (!mp.resolved) {
    closure.state = mp.state;
    await publishPendingDamageState(pendingAction, { authority });
    logger.warn("RECOVERY", "damage close waiting on MP receipt resolution", {
      transactionId: damage.transactionId ?? null, pendingActionId: pendingAction.id,
      status: "close-pending", reasonCode: DAMAGE_OPERATION_REASON_CODES.CLOSE_PENDING, closureState: mp.state
    });
    return pendingAction;
  }

  const closedAt = Date.now();
  closure.state = "closed";
  closure.mpOutcome = mp.outcome;
  closure.mpResolutionSource = mp.source;
  closure.closedAt = closedAt;
  closure.closedByUserId = requestingUserId;
  damage.status = "cancelled";
  damage.available = false;
  damage.cancelledAt = closedAt;
  damage.cancelledByUserId = requestingUserId;
  damage.cancellationReason = "gm-recovery-closed";
  await publishPendingDamageState(pendingAction, { authority });
  await completeCancelledDamageTurn(pendingAction, { authority });
  return pendingAction;
}

export async function cancelResolvedDamage(pendingActionId, { mpDecision = null } = {}) {
  if (game.user?.isGM && isPrimaryActiveGM()) {
    return cancelResolvedDamageAuthoritative(pendingActionId, { requestingUserId: game.user.id, mpDecision });
  }
  const response = await requestPrimaryGM("mtrolCancelResolvedDamage", {
    pendingActionId,
    ...(mpDecision ? { mpDecision } : {})
  });
  if (!response.ok) throw new Error(response.error ?? "No se pudo cancelar el daño.");
  return actions().receivePendingActionSync(response.result?.pendingAction);
}

async function onCancelDamageClick(event) {
  const button = event.target.closest(`[data-action="${CANCEL_DAMAGE_ACTION}"]`);
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  button.disabled = true;
  try {
    const pending = await cancelResolvedDamage(button.dataset.pendingActionId, {
      mpDecision: button.dataset.mpDecision || null
    });
    const closePending = (pending ?? actions().getPendingAction(button.dataset.pendingActionId))?.damage;
    if (closePending?.status === "close-pending") {
      ui.notifications.info("Cierre pendiente: el MP de la resolución requiere evidencia o decisión del GM.");
      button.disabled = false;
    }
  } catch (error) {
    ui.notifications.warn(error.message);
    button.disabled = false;
  }
}

async function onDamageTurnDecisionClick(event) {
  const button = event.target.closest(`[data-action="${DAMAGE_TURN_DECISION_ACTION}"]`);
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  button.disabled = true;
  try {
    await resolveDamageTurnReviewAuthoritative(button.dataset.pendingActionId, { decision: button.dataset.decision });
  } catch (error) {
    ui.notifications.warn(error.message);
    button.disabled = false;
  }
}

// La confirmación del turno queda activa sólo para el Primary GM.
function activateDamageTurnButtons(html) {
  const selector = `[data-action="${DAMAGE_TURN_DECISION_ACTION}"]`;
  const buttons = html?.querySelectorAll?.(selector) ?? html?.find?.(selector)?.toArray?.() ?? [];
  Array.from(buttons).forEach(button => {
    button.removeEventListener("click", onDamageTurnDecisionClick);
    if (isPrimaryActiveGM()) button.addEventListener("click", onDamageTurnDecisionClick);
    else button.remove();
  });
}

// Al recargar, el chat se dibuja antes de que `ready` cargue la memoria local:
// el derecho se busca en el runtime persistido de los Combat. Sin registro
// persistido, o si éste contradice al Combat que lo contiene, no hay derecho.
// Sólo lectura.
function readPersistedPendingAction(pendingActionId) {
  for (const combat of game.combats?.values?.() ?? []) {
    if (!combat.flags?.mtrol?.runtime?.pendingActions?.[pendingActionId]) continue;
    try {
      const persisted = runtimeRepository.read(combat)?.pendingActions?.[pendingActionId];
      if (persisted?.id === pendingActionId && persisted.combatId === combat.id) return persisted;
    } catch (error) {
      logger.warn("DAMAGE", "persisted damage right unreadable", {
        pendingActionId, combatId: combat.id, reasonCode: "RUNTIME_UNREADABLE", error: error.message
      });
      return null;
    }
  }
  return null;
}

function readAvailableDamageRight(pendingActionId) {
  const persisted = readPersistedPendingAction(pendingActionId);
  if (!persisted || !canShowDamageButton(persisted)) return null;
  // El Primary persiste antes de difundir: una copia local más nueva sólo puede
  // retirar el botón, nunca devolver un derecho que lo persistido niega.
  const local = actions().getPendingAction(pendingActionId);
  if (Number(local?.updatedAt ?? 0) <= Number(persisted.updatedAt ?? 0)) return persisted;
  const agrees = canShowDamageButton(local) && local.combatId === persisted.combatId &&
    getDamageOperationId(local) === getDamageOperationId(persisted);
  return agrees ? persisted : null;
}

const OTHER_COMBAT_LABEL = "VOLVÉ A SU COMBATE PARA LANZAR DAÑO";
const OTHER_COMBAT_REASON = "Estás mirando otro combate. Volvé al combate de esta oposición para lanzar el daño.";

// El GM carga y recupera sólo el combate que tiene a la vista. Los jugadores no
// eligen cuál mirar, así que a ellos no se les pide volver. Antes de `ready`, sin
// combate a la vista, todavía no se sabe cuál va a ser.
function isViewingOtherCombat(right) {
  if (game.user?.isGM !== true || (!game.combat && game.ready !== true)) return false;
  return game.combat?.id !== right.combatId;
}

const NO_RIGHT_LABEL = "DAÑO NO DISPONIBLE";
const NO_RIGHT_REASON = "Este daño ya no se puede lanzar desde esta tarjeta: se canceló, ya se lanzó o está en revisión.";

// Sólo revierte lo que él mismo deshabilitó (`launchLabel`): un lanzamiento en
// curso conserva su botón bloqueado aunque cambien el combate o el derecho.
function syncDamageButton(button) {
  const { pendingActionId, launchLabel } = button.dataset;
  if (button.disabled && launchLabel === undefined) return;
  const right = readAvailableDamageRight(pendingActionId);
  if (!right || isViewingOtherCombat(right)) {
    button.dataset.launchLabel = launchLabel ?? button.textContent;
    button.textContent = right ? OTHER_COMBAT_LABEL : NO_RIGHT_LABEL;
    button.title = right ? OTHER_COMBAT_REASON : NO_RIGHT_REASON;
    button.disabled = true;
    return;
  }
  if (launchLabel === undefined) return;
  // Si el GM recargó mirando otro combate, su memoria no tiene esta oposición.
  // La ejecución sigue validando el derecho persistido y la autoridad.
  if (game.ready === true && !actions().getPendingAction(pendingActionId)) actions().receivePendingActionSync(right);
  delete button.dataset.launchLabel;
  button.textContent = launchLabel;
  button.title = "";
  button.disabled = false;
}

function refreshDamageButtons() {
  const buttons = globalThis.document?.querySelectorAll?.(`[data-action="${RESOLVED_DAMAGE_ACTION}"]`) ?? [];
  for (const button of buttons) syncDamageButton(button);
}

async function canOfferResolvedDamage(pendingActionId) {
  const sourceActorUuid = readAvailableDamageRight(pendingActionId)?.damage?.sourceActorUuid;
  const source = sourceActorUuid ? await fromUuid(sourceActorUuid) : null;
  return actions().userCanControlActor(source, game.user?.id);
}

async function onResolvedDamageClick(event) {
  const button =
    event.target.closest(`[data-action="${RESOLVED_DAMAGE_ACTION}"]`);

  if (!button) return;

  event.preventDefault();
  event.stopPropagation();

  const pendingActionId =
    button.dataset.pendingActionId;

  if (!pendingActionId) return;

  syncDamageButton(button);
  if (button.disabled) return;

  button.disabled =
    true;

  // Un jugador que hace clic antes de `ready` necesita la identidad persistida
  // de la operación; la ejecución sigue siendo exclusiva del Primary GM.
  if (!game.user?.isGM && !actions().getPendingAction(pendingActionId)) {
    actions().receivePendingActionSync(readPersistedPendingAction(pendingActionId));
  }

  try {
    await executeResolvedDamage(pendingActionId);
  } catch (error) {
    if (error?.damageOperationState === DAMAGE_OPERATION_STATES.UNKNOWN ||
        error?.damageOperationState === DAMAGE_OPERATION_STATES.PENDING) {
      // Incertidumbre: ni "falló" ni botón reactivado (evita doble daño).
      logger.warn("DAMAGE", "resolved damage result unknown", {
        pendingActionId,
        status: error.recoveryRequired ? "recovery-required" : "unknown",
        reasonCode: error.reasonCode ?? DAMAGE_OPERATION_REASON_CODES.UNKNOWN,
        error: error.message
      });
      ui.notifications.info(error.message);
      return;
    }
    logger.warn("DAMAGE", "resolved damage request rejected", {
      pendingActionId,
      status: "rejected",
      reasonCode: error.reasonCode ?? "DAMAGE_REQUEST_REJECTED",
      error: error.message
    });
    ui.notifications.warn(error.message ?? "No se pudo ejecutar el dano.");

    // Rechazo cierto: vuelve a ofrecerse sólo si el derecho sigue vigente.
    button.disabled = false;
    syncDamageButton(button);
  }
}

export function registerResolvedDamageChatHandler() {
  if (chatHandlerRegistered) return;

  chatHandlerRegistered =
    true;

  // Cambiar de combate vuelve a dibujar el tracker, no las tarjetas del chat.
  Hooks.on("renderCombatTracker", refreshDamageButtons);
  // El derecho vive en el runtime del Combat: cancelar, lanzar o borrar el
  // combate debe retirar el botón de las tarjetas que ya están en pantalla.
  Hooks.on("updateCombat", (_combat, changes) => {
    if (Object.hasOwn(changes?.flags?.mtrol ?? {}, "runtime")) refreshDamageButtons();
  });
  Hooks.on("deleteCombat", refreshDamageButtons);
  Hooks.on("renderChatMessage", async (_message, html) => {
    activateDamageTurnButtons(html);
    const selector =
      `[data-action="${RESOLVED_DAMAGE_ACTION}"]`;

    if (typeof html?.find === "function") {
      const damageButtons = html.find(selector);
      for (const button of damageButtons?.toArray?.() ?? []) {
        if (!await canOfferResolvedDamage(button.dataset.pendingActionId)) button.remove();
        else syncDamageButton(button);
      }
      damageButtons
        .off("click.mtrolResolvedDamage")
        .on("click.mtrolResolvedDamage", onResolvedDamageClick);

      const cancelButtons = html.find(`[data-action="${CANCEL_DAMAGE_ACTION}"]`);
      if (game.user?.isGM !== true) cancelButtons.remove?.();
      else cancelButtons
        .off("click.mtrolCancelDamage")
        .on("click.mtrolCancelDamage", onCancelDamageClick);

      return;
    }

    for (const button of html?.querySelectorAll?.(selector) ?? []) {
        if (!await canOfferResolvedDamage(button.dataset.pendingActionId)) {
          button.remove();
          continue;
        }
        syncDamageButton(button);
        button.removeEventListener(
          "click",
          onResolvedDamageClick
        );

        button.addEventListener(
          "click",
          onResolvedDamageClick
        );
      }
    html?.querySelectorAll?.(`[data-action="${CANCEL_DAMAGE_ACTION}"]`).forEach(button => {
      if (game.user?.isGM !== true) button.remove();
      else {
        button.removeEventListener("click", onCancelDamageClick);
        button.addEventListener("click", onCancelDamageClick);
      }
    });
  });
}
