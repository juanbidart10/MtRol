import {
  mtrolEvaluarDadosMtrol,
  mtrolCalcularTotalBaseSinCriticos
} from "../rolls/dice-engine.js";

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
  mtrolPrepareChatRolls
} from "../rolls/chat-rolls.js";

import {
  isPrimaryActiveGM,
  requestPrimaryGM,
  SOCKET_TIMEOUT_REASON_CODE
} from "../core/socket-requests.js";
import { transactionCoordinator } from "../runtime/runtime-foundation.js";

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
import { logger } from "../utils/logger.js";

import { createEffectContext } from "../effects/effect-context.js";
import { resolveEffects } from "../effects/effect-resolver.js";
import {
  MTROL_EFFECT_ATTRIBUTE_KEYS,
  MTROL_EFFECT_PHASES
} from "../effects/effect-types.js";
import {
  appendModifiersToFormula,
  getCanonicalDamageFormula,
  normalizeContextualModifiers,
  validateCanonicalFormula
} from "./combat-ability-policy.js";
import {
  MTROL_BODY_ROLL_TABLE,
  MTROL_BODY_SLOT_LABELS
} from "../constants/body-slots.js";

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
  if (!pendingAction?.id) return null;
  return pendingAction.damage?.transactionId ??
    `damage:${pendingAction.id}:${pendingAction.damage?.id ?? "1"}`;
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

async function publishPendingDamageState(pendingAction) {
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

  await actions().persistPendingActionRuntime(pendingAction);
  actions().broadcastPendingAction(pendingAction);

  try {
    await actions().updateResolutionMessage(pendingAction);
  } catch (error) {
    logger.warn("DAMAGE", "resolved damage presentation update failed", {
      pendingActionId: pendingAction.id,
      transactionId: pendingAction.damage?.transactionId ?? null,
      status: pendingAction.damage?.status ?? null,
      reasonCode: "PRESENTATION_UPDATE_FAILED",
      error: error.message
    });
  }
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
    : MTROL_EFFECT_ATTRIBUTE_KEYS.includes(damage.item?.system?.damageSourceAttribute)
      ? damage.item.system.damageSourceAttribute
      : null;
  const context = createEffectContext({
    phase: MTROL_EFFECT_PHASES.DAMAGE_FORMULA_BUILD,
    sourceActor: actor,
    targetActor,
    action: damage.item ?? null,
    actionType: damage.actionType ?? null,
    actionDomain: damage.actionDomain ?? damage.damageDomain ?? null,
    damageType: damage.damageType ?? null,
    damageSourceAttribute,
    formula: effectiveFormula,
    formulaData: rollData,
    isCombat: Boolean(combatId),
    combatId,
    metadata: { sourceItemUuid: damage.item?.uuid ?? damage.competenciaUuid ?? null }
  });
  const resolution = resolveEffects(context);
  return {
    context,
    formulaData: resolution.formulaData,
    resolution,
    effectiveFormula,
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
  rollData = {}
} = {}) {
  if (isValidFormula(formula)) {
    return new Roll(
      formula,
      rollData
    ).evaluate();
  }

  if (isValidFlatDamage(flatValue)) {
    return new Roll(
      String(toNumber(flatValue)),
      rollData
    ).evaluate();
  }

  throw new Error("Formula de dano vacia o invalida.");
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
    rolls: chatRolls.rolls,
    mtrolCard: {
      family: "damage",
      state: "fumble",
      title: damageContext.title ?? "Tirada de Daño",
      categoryLabel: "Daño",
      formula: damageRoll.formula ?? "",
      total: 0,
      icon: damageContext.icon ?? actor.img ?? ""
    },
    content: `
      <div class="mtrol-chat-card mtrol-chat-pifia">
        <h2>PIFIA EN DANO</h2>

        ${chatRolls.html}

        <p>${foundry.utils.escapeHTML(evaluacionDanio.motivo)}</p>

        <p>Daño inicial: <strong>0</strong>.</p>
        <p>Localización: <strong>${damageContext.locationLabel ?? "determinada sin consecuencias"}</strong>.</p>
      </div>
    `
  });
}

async function executeCompetenciaDamage({
  actor,
  targetActor = null,
  targetToken = null,
  formula = "",
  flatValue = null,
  costoTotal = 0,
  damageContext = {},
  progress = { effectsStarted: false }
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
  let localizationRoll = null;

  try {
    [damageRoll, localizationRoll] =
      await Promise.all([rollDamage({
        actor,
        formula: formulaEffects.effectiveFormula,
        flatValue,
        rollData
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
        resolvedDamageDiceOptions ?? {}
      );
  } catch (error) {
    if (error?.mtrolEvaluationPartial === true) progress.effectsStarted = true;
    throw error;
  }
  progress.effectsStarted = true;

  // Id hijo estable: un replay nunca vuelve a sumar Dharma/Karma.
  await mtrolAplicarDharmaKarma(
    actor,
    evaluacionDanio.cantidadDharma,
    evaluacionDanio.cantidadKarma,
    damageContext.transactionId
      ? { transactionId: `${damageContext.transactionId}:destiny` }
      : undefined
  );

  if (evaluacionDanio.pifia) {
    await createDamageFumbleMessage(
      actor,
      damageRoll,
      evaluacionDanio,
      localizationRoll,
      {
        ...damageContext,
        locationLabel: MTROL_BODY_SLOT_LABELS[
          MTROL_BODY_ROLL_TABLE[Number(localizationRoll.total ?? 0)]
        ] ?? "No determinada"
      }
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

  const totalBaseDanio =
    mtrolCalcularTotalBaseSinCriticos(
      damageRoll
    );

  const totalBeforeOrbPassives =
    totalBaseDanio +
    evaluacionDanio.totalExtra +
    Number(evaluacionDanio.dharmaBonus ?? 0);

  const sourceItem =
    damageContext.item ??
    actor.items?.get?.(damageContext.competenciaId) ??
    null;

  const orbPassiveDamage =
    applyOrbDamagePassives({
      damage: totalBeforeOrbPassives,
      sourceActor: actor,
      targetActor,
      sourceItem
    });

  const totalFinalDanio =
    orbPassiveDamage.damage;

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
      cardContext: damageContext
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
        breakdown: formulaEffects.breakdown
      }
    });
  } catch (error) {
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

// CORE-01 R4: el débito MP de la resolución usa el recibo resource.mp-cost
// existente con una identidad derivada de damage.transactionId. Evidencia:
// none (sin efecto), applied (completado), confirmed (resultado durable sin
// confirmar) o ambiguous (escritura posible sin resultado).
const MP_RECEIPT_EVIDENCE = Object.freeze({
  NONE: "none", APPLIED: "applied", CONFIRMED: "confirmed", AMBIGUOUS: "ambiguous"
});
const MP_ATTEMPT_LIMIT = 20;

function classifyMpReceipt(receipt) {
  if (!receipt) return MP_RECEIPT_EVIDENCE.NONE;
  if (receipt.status === "failed" &&
      ["no-effects", "rolled-back"].includes(receipt.failureSafety)) return MP_RECEIPT_EVIDENCE.NONE;
  if (receipt.status === "completed") return MP_RECEIPT_EVIDENCE.APPLIED;
  if ((receipt.status === "applied" && receipt.result != null) ||
      receipt.checkpoints?.["resource-applied"]) return MP_RECEIPT_EVIDENCE.CONFIRMED;
  return MP_RECEIPT_EVIDENCE.AMBIGUOUS;
}

// `<transactionId>:mp`, o `<transactionId>:mp:<n>` cuando los intentos previos
// quedaron sin efecto (fallo seguro) o reembolsados. Un recibo con débito
// vigente o ambiguo se reutiliza: nunca se genera otro id sobre él.
function resolveDamageMpTransactionId(pendingAction, actor) {
  const base = `${getDamageOperationId(pendingAction)}:mp`;
  for (let attempt = 1; attempt <= MP_ATTEMPT_LIMIT; attempt += 1) {
    const id = attempt === 1 ? base : `${base}:${attempt}`;
    const receipt = readDamageApplyReceipt(pendingAction, actor, id);
    const evidence = classifyMpReceipt(receipt);
    if (evidence === MP_RECEIPT_EVIDENCE.NONE && receipt) continue;
    if (evidence === MP_RECEIPT_EVIDENCE.APPLIED &&
        readDamageApplyReceipt(pendingAction, actor, `${id}:refund`)?.status === "completed") continue;
    return id;
  }
  throw new Error("Se agotaron los intentos de consumo MP de esta resolución de daño.");
}

async function applyDamageResolutionMp(pendingAction, actor, costReceipt) {
  try {
    return await aplicarConsumoMP(actor, costReceipt);
  } catch (error) {
    const id = costReceipt.transactionId;
    let evidence = classifyMpReceipt(readDamageApplyReceipt(pendingAction, actor, id));
    if (evidence === MP_RECEIPT_EVIDENCE.APPLIED) {
      // ACK perdido: el débito está confirmado; se reutiliza su resultado.
      const receipt = readDamageApplyReceipt(pendingAction, actor, id);
      logger.warn("RESOURCE", "damage MP debit reconciled from completed receipt", {
        transactionId: id, pendingActionId: pendingAction.id, error: error.message
      });
      return { ...(receipt.result ?? {}), transactionId: id, replayed: true };
    }
    if (evidence === MP_RECEIPT_EVIDENCE.CONFIRMED) {
      // Mismo id: el coordinador completa el recibo sin volver a aplicar.
      try { return await aplicarConsumoMP(actor, costReceipt); } catch (reconcileError) {
        error = reconcileError;
        evidence = MP_RECEIPT_EVIDENCE.AMBIGUOUS;
      }
    }
    if (evidence !== MP_RECEIPT_EVIDENCE.NONE) {
      error.mpDebitAmbiguous = true;
      error.mpTransactionId = id;
    }
    throw error;
  }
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
// ejecutaba se perdió (cambio de Primary, recarga del GM). Sólo se completa
// con evidencia durable (recibo damage.apply completado); si no, queda
// recovery-required y nunca se repite automáticamente.
async function reconcileOrphanedDamageOperation(pendingAction) {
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
    ? classifyMpReceipt(readDamageApplyReceipt(pendingAction, costActor, damage.additionalCostTransactionId))
    : MP_RECEIPT_EVIDENCE.NONE;
  // Re-leer tras el await: otra consulta pudo reconciliar en paralelo.
  if (damage.status !== "rolling" || ownInFlightDamage(pendingAction.id)) {
    return describeDamageOperation(pendingAction);
  }

  const receiptDomain = receipt?.result?.result ?? receipt?.result ?? null;
  // Sólo un recibo completado Y con los efectos post-daño confirmados prueba
  // que todos los efectos mecánicos ocurrieron (MP → dados → Dharma/Karma →
  // damage.apply → after-damage); cualquier otro estado es ambiguo.
  if (receipt?.status === "completed" && receiptDomain?.afterDamageEffects) {
    const domain = receiptDomain;
    const total = Number(domain?.danioOriginal ?? 0);
    damage.status = "rolled";
    damage.rolled = true;
    damage.rolledAt = Date.now();
    damage.total = total;
    damage.fumble = false;
    damage.reconciledAt = damage.rolledAt;
    damage.reconciledByUserId = game.user?.id ?? null;
    damage.operationResult = serializeResolvedDamageResult({
      success: true,
      fumble: false,
      totalFinalDanio: total,
      resultadoDanio: domain
    });
    await publishPendingDamageState(pendingAction);
    try {
      const turnActor = pendingAction.sourceActorUuid
        ? await fromUuid(pendingAction.sourceActorUuid)
        : null;
      if (turnActor) {
        await completeResolvedTurnAction(turnActor, {
          resolutionId: pendingAction.id,
          completionId: `damage:${pendingAction.id}`
        });
      }
    } catch (turnError) {
      logger.error("TURN", "turn advance after reconciled damage failed", {
        transactionId: damage.transactionId ?? null,
        pendingActionId: pendingAction.id,
        reasonCode: turnError.reasonCode ?? "TURN_ADVANCE_FAILED",
        error: turnError.message
      });
    }
    logger.info("DAMAGE", "orphaned damage operation reconciled from durable receipt", {
      transactionId: damage.transactionId ?? null,
      pendingActionId: pendingAction.id,
      reasonCode: DAMAGE_OPERATION_REASON_CODES.RECONCILED
    });
    return describeDamageOperation(pendingAction);
  }

  damage.status = "recovery-required";
  damage.recoveryReason = !receipt
    ? mpEvidence === MP_RECEIPT_EVIDENCE.NONE
      ? "damage-authority-lost-before-damage-receipt"
      : mpEvidence === MP_RECEIPT_EVIDENCE.AMBIGUOUS
        ? "damage-authority-lost-mp-debit-ambiguous"
        : "damage-authority-lost-after-mp-debit"
    : receipt.status === "completed"
      ? "after-damage-effects-unconfirmed"
      : `damage-receipt-${receipt.status}`;
  damage.error = "Resultado del daño desconocido: la autoridad que lo ejecutaba se perdió.";
  await publishPendingDamageState(pendingAction);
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

  const entry = {
    operationId: getDamageOperationId(pendingAction),
    executorUserId: game.user?.id ?? null,
    promise: null
  };
  executingResolvedDamageActions.set(pendingActionId, entry);
  entry.promise = runResolvedDamageOperation(pendingAction, { requestingUserId });

  try {
    return await entry.promise;
  } finally {
    if (executingResolvedDamageActions.get(pendingActionId) === entry) {
      executingResolvedDamageActions.delete(pendingActionId);
    }
  }
}

async function runResolvedDamageOperation(pendingAction, { requestingUserId }) {
  const pendingActionId = pendingAction.id;
  const damage =
    pendingAction.damage;
  const progress = { effectsStarted: false };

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
    damage.formula = getCanonicalDamageFormula(sourceItem, damage.declaredMode ?? null);
    damage.damageFormula = damage.formula;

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

    damage.status =
      "rolling";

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
      game.user?.id ?? null;

    damage.operationStartedAt =
      Date.now();

    // CORE-01 R4: intención de débito MP con identidad estable, persistida
    // antes de escribir para que la consulta/recovery encuentre su recibo.
    if (additionalCostReceipt.costoTotal > 0) {
      additionalCostReceipt.transactionId = resolveDamageMpTransactionId(pendingAction, actor);
      damage.additionalCostTransactionId = additionalCostReceipt.transactionId;
      damage.additionalCostApplied = false;
    }

    await publishPendingDamageState(pendingAction);

    if (additionalCostReceipt.costoTotal > 0) {
      await applyDamageResolutionMp(pendingAction, actor, additionalCostReceipt);
      damage.additionalCostApplied = true;
    }

    const result =
      await executeCompetenciaDamage({
        actor,
        targetActor,
        targetToken,
        formula: damage.formula,
        flatValue: damage.flatValue,
        costoTotal: damage.costoTotal + additionalCostReceipt.costoTotal,
        damageContext: damage
          ? {
              ...damage,
              combatId: pendingAction.combatId ?? null,
              item: sourceItem
            }
          : damage,
        progress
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

    await publishPendingDamageState(pendingAction);

    try {
      const turnActor = pendingAction.sourceActorUuid
        ? await fromUuid(pendingAction.sourceActorUuid)
        : actor;
      await completeResolvedTurnAction(turnActor, {
        resolutionId: pendingAction.id,
        completionId: `damage:${pendingAction.id}`
      });
    } catch (turnError) {
      logger.error("TURN", "turn advance after resolved damage failed", {
        transactionId: damage.transactionId ?? null,
        pendingActionId,
        actorUuid: damage.sourceActorUuid ?? null,
        reasonCode: turnError.reasonCode ?? "TURN_ADVANCE_FAILED",
        error: turnError.message
      });
    }

    return result;
  } catch (error) {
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
        });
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
      damage.recoveryReason = progress.effectsStarted
        ? error?.mtrolEvaluationPartial === true
          ? "critical-chain-partially-emitted"
          : "damage-operation-partial-effects"
        : error.mpRefundError ? "mp-refund-failed" : "mp-debit-ambiguous";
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
        await publishPendingDamageState(pendingAction);
      } catch (publishError) {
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
    }

    if (damage.status === "available") {
      await publishPendingDamageState(pendingAction);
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

export async function cancelResolvedDamageAuthoritative(
  pendingActionId,
  { requestingUserId = game.user?.id } = {}
) {
  if (!game.user?.isGM) throw new Error("Sólo el Primary GM puede cancelar daño.");
  const requestingUser = game.users?.get?.(requestingUserId);
  if (!requestingUser?.isGM) throw new Error("Sólo un GM puede cancelar daño.");
  const pendingAction = actions().getPendingAction(pendingActionId);
  // CORE-01 R3: un daño recovery-required sólo se cierra por el GM tras
  // revisión manual; nunca se re-ejecuta.
  const closingRecovery = pendingAction?.damage?.status === "recovery-required";
  if (!closingRecovery) assertCanExecuteResolvedDamage(pendingAction);
  const damage = pendingAction.damage;
  if (closingRecovery) damage.previousStatus = "recovery-required";
  damage.status = "cancelled";
  damage.available = false;
  damage.cancelledAt = Date.now();
  damage.cancelledByUserId = requestingUserId;
  damage.cancellationReason = closingRecovery ? "gm-recovery-closed" : "gm-cancelled";
  await publishPendingDamageState(pendingAction);

  const turnActor = pendingAction.sourceActorUuid
    ? await fromUuid(pendingAction.sourceActorUuid)
    : null;
  if (turnActor) {
    await completeResolvedTurnAction(turnActor, {
      resolutionId: pendingAction.id,
      completionId: `damage-cancelled:${pendingAction.id}`
    });
  }
  return pendingAction;
}

export async function cancelResolvedDamage(pendingActionId) {
  if (game.user?.isGM && isPrimaryActiveGM()) {
    return cancelResolvedDamageAuthoritative(pendingActionId, { requestingUserId: game.user.id });
  }
  const response = await requestPrimaryGM("mtrolCancelResolvedDamage", { pendingActionId });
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
    await cancelResolvedDamage(button.dataset.pendingActionId);
  } catch (error) {
    ui.notifications.warn(error.message);
    button.disabled = false;
  }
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

  button.disabled =
    true;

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

    const pendingAction =
      actions().getPendingAction(pendingActionId);

    if (pendingAction?.damage?.status === "available") {
      button.disabled =
        false;
    }
  }
}

export function registerResolvedDamageChatHandler() {
  if (chatHandlerRegistered) return;

  chatHandlerRegistered =
    true;

  Hooks.on("renderChatMessage", async (_message, html) => {
    const selector =
      `[data-action="${RESOLVED_DAMAGE_ACTION}"]`;

    if (typeof html?.find === "function") {
      const damageButtons = html.find(selector);
      for (const button of damageButtons?.toArray?.() ?? []) {
        const pending = actions().getPendingAction(button.dataset.pendingActionId);
        const source = pending?.damage?.sourceActorUuid
          ? await fromUuid(pending.damage.sourceActorUuid)
          : null;
        if (!actions().userCanControlActor(source, game.user?.id)) button.remove();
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
        const pending = actions().getPendingAction(button.dataset.pendingActionId);
        const source = pending?.damage?.sourceActorUuid
          ? await fromUuid(pending.damage.sourceActorUuid)
          : null;
        if (!actions().userCanControlActor(source, game.user?.id)) {
          button.remove();
          continue;
        }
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
