import {
  resolveOpposedAction
} from "./resolution-engine.js";

import {
  applyResolvedActionStateAuthoritative
} from "../states/state-engine.js";

import {
  getEquippedShields
} from "../items/equipment-engine.js";

import {
  applyShieldWear
} from "../items/shield-wear-engine.js";

import {
  isPrimaryActiveGM,
  requestPrimaryGM
} from "../core/socket-requests.js";

import {
  mtrolSerializeRoll,
  mtrolSerializeRolls
} from "../rolls/chat-rolls.js";

import {
  buildResolutionContent,
  createInvalidDefenseMessage,
  createPendingActionMessage,
  createResolutionMessage,
  escapeHTML,
  findPendingActionMessage,
  prepareResolutionChatRolls,
  REACTION_MOVEMENT_ACTION,
  RESPONSE_DECISION_ACTION
} from "./pending-action-presentation.js";

import {
  resolveActionDefinition as getActionDefinitionFromItem,
  resolveCanonicalDamageContext as getCanonicalDamageContext
} from "./action-definition-resolver.js";

export { resolveActionDefinition as getActionDefinitionFromItem } from "./action-definition-resolver.js";

import {
  applyCanonicalMovementGrantAuthoritative,
  completeResolvedTurnAction,
  finalizeResolvedCompetenciaUse,
  getActionGuard,
  getAttributeFollowUpTargetGuard
} from "../combat/turn-system.js";

import {
  aplicarConsumoMP,
  calcularConsumoMP,
  validarConsumoMP
} from "../combat/mp-engine.js";

import {
  commandRegistry,
  receiptStore,
  runtimeRepository,
  transactionCoordinator
} from "../runtime/runtime-foundation.js";
import { resolverCompetencia } from "../combat/competencia-engine.js";
import { hasConsolidatedActivation, hasConsolidatedOpposition } from "./action-lifecycle-evidence.js";
import { getReceiptFromRuntime } from "../runtime/receipt-store.js";
import {
  authoritativeWrite,
  documentedException,
  liveAuthorityScope,
  resolveAuthorityScope
} from "../runtime/authority-boundary.js";
import {
  applyResponseDecision,
  assertAuthorizedResponse,
  classifyResponseAttempt,
  findLateEvidence,
  getAuthorizedResponseAttempt,
  getOpenResponseAttempt,
  hasExternalCost,
  markResponseReview,
  openResponseAttempt,
  ownsResponseAttempt,
  reopenForLateEvidence,
  RESPONSE_ACTIVATION_COMMAND,
  responseAttemptError
} from "./response-attempt.js";
import { findSpecialAbilitySlotForItem, validateSpecialAbilityExecution } from "../combat/special-ability-service.js";

import {
  logger
} from "../utils/logger.js";

import {
  assertActionUse,
  evaluateOppositionResponseEligibility,
  getContextualUse,
  getUseResolution,
  OPPOSITION_CAPABILITIES,
  resolveActionUse,
  USE_RESOLUTIONS
} from "./opposition-policy.js";

import { pendingActionCache } from "./pending-action-cache.js";
import {
  assertCanonicalOffensiveConfiguration,
  normalizeContextualModifiers,
  validateCanonicalFormula,
  findTechnicallyCompatibleResponses
} from "./combat-ability-policy.js";
import {
  OPPOSITION_RULES_VERSION,
  damageVariantOf,
  resolveDamageRule,
  usesDamageVariants
} from "./opposition-rules.js";

import {
  configureActionDamageDependencies
} from "./action-damage-engine.js";

import {
  configureOppositionActionOperations,
  registerOppositionCommands
} from "../runtime/opposition-commands.js";

// Aliases de compatibilidad interna; caches reconstruibles desde RuntimeRepository.
const pendingActions = pendingActionCache.actions;
const resolvingActions = pendingActionCache.resolving;
const attachingDefenseActions = pendingActionCache.attachingDefense;

const PENDING_ACTION_TERMINAL_RETENTION_MS =
  10 * 60 * 1000;

let pendingActionsCleanupTimer =
  null;

let oppositionChatHandlerRegistered =
  false;

function createOperationId(prefix, stableId = null) {
  const id = stableId ?? foundry.utils.randomID();
  return `${prefix}:${id}`;
}

function getRuntimeCombat(combatId = null) {
  return runtimeRepository.resolveCombat(combatId ?? game.combat?.id ?? null);
}

/**
 * Combat dueño de la oposición, aunque el GM mire otro o su memoria esté vacía.
 * Una copia dentro de un Combat que no es el suyo (p. ej. duplicado) no cuenta;
 * con más de un dueño posible no se elige.
 */
function findPendingActionCombat(pendingActionId) {
  const combats = new Set([...(game.combats?.values?.() ?? []), ...(game.combat ? [game.combat] : [])]);
  const owners = Array.from(combats).filter(combat => {
    try {
      const persisted = runtimeRepository.read(combat)?.pendingActions?.[pendingActionId];
      return Boolean(persisted) && (persisted.combatId ?? combat.id) === combat.id;
    } catch (error) {
      logger.warn("OPPOSITION", "combat runtime unreadable while locating opposition", {
        combatId: combat.id, pendingActionId, reasonCode: "RUNTIME_UNREADABLE", error: error.message
      });
      return false;
    }
  });
  if (owners.length > 1) {
    throw responseAttemptError("La oposición figura en más de un combate; requiere revisión del GM.", "PENDING_ACTION_AMBIGUOUS");
  }
  return owners[0] ?? null;
}

/** Se exige antes de abrir un recibo: sin dueño no hay Combat donde escribir. */
function assertReactionMovementOwned(pendingActionId) {
  const combat = findPendingActionCombat(pendingActionId);
  if (!combat) throw responseAttemptError("El movimiento reactivo ya no está disponible.", "NO_PENDING_ACTION");
  return combat;
}

function getPendingActionCombatId(pendingActionId) {
  return findPendingActionCombat(pendingActionId)?.id ?? game.combat?.id ?? null;
}

async function dispatchLocalOppositionCommand(
  command,
  transactionId,
  payload,
  requestingUserId = game.user?.id ?? null
) {
  if (!commandRegistry.has(command)) {
    registerOppositionCommands();
  }
  const combatId = payload?.combatId ?? game.combat?.id ?? null;
  return commandRegistry.dispatch({
    command,
    transactionId,
    combatId,
    payload
  }, {
    requestingUserId,
    isPrimaryGM: isPrimaryActiveGM()
  });
}

async function ensurePendingActionCache(combatId = null) {
  const combat = getRuntimeCombat(combatId);
  if (!combat) return null;
  const runtime = await runtimeRepository.ensure(combat);
  await hydratePendingActionsFromRuntime(runtime, combat);
  return { combat, runtime };
}

// R6 autoridad: `writeGuard` (opcional) se valida antes de encolar y dentro de
// la cola del repositorio justo antes de escribir (en el mutator y, con PR #6,
// también por el repositorio). Sin guard, comportamiento previo.
async function persistPendingAction(pendingAction, { writeGuard = null } = {}) {
  if (!pendingAction?.id) throw new Error("PendingAction sin ID estable.");
  const combat = getRuntimeCombat(pendingAction.combatId);
  if (!combat) throw new Error("No existe Combat activo para persistir pendingAction.");
  writeGuard?.();
  pendingAction.combatId = combat.id;
  const serialized = serializePendingAction(pendingAction);
  const mutation = await runtimeRepository.mutate(combat, draft => {
    writeGuard?.();
    draft.pendingActions[pendingAction.id] = serialized;
  }, writeGuard ? { writeGuard } : {});
  pendingActions.set(pendingAction.id, pendingAction);
  return mutation.runtime.pendingActions[pendingAction.id];
}

// R7: con `authority` la persistencia se valida antes de encolar y dentro de la
// cola del runtime (writeGuard del scope). Sin authority: contrato previo.
export async function persistPendingActionRuntime(pendingAction, { authority = null } = {}) {
  return persistPendingAction(pendingAction, authority ? authority.guarded : {});
}

// R7: tras una pérdida de autoridad en una ruta autoritativa, la vista local del
// PendingAction vuelve al último estado persistido (fuente durable del Primary
// siguiente). Sólo memoria: no escribe.
export function restorePendingActionFromRuntime(pendingActionId, combatId = null) {
  const combat = getRuntimeCombat(combatId);
  const persisted = combat ? runtimeRepository.read(combat)?.pendingActions?.[pendingActionId] : null;
  const existing = pendingActions.get(pendingActionId);
  if (!persisted || !existing) return null;
  Object.assign(existing, foundry.utils.deepClone(persisted));
  return existing;
}

export async function hydratePendingActionsFromRuntime(runtime = null, combat = null) {
  const combatId = combat?.id ?? null;
  const runtimeIds = new Set(Object.keys(runtime?.pendingActions ?? {}));
  if (combatId) {
    for (const [id, pendingAction] of pendingActions.entries()) {
      if (
        (pendingAction.combatId === combatId || !pendingAction.combatId) &&
        !runtimeIds.has(id)
      ) {
        pendingActions.delete(id);
      }
    }
  } else {
    pendingActions.clear();
  }
  for (const value of Object.values(runtime?.pendingActions ?? {})) {
    if (!value?.id) continue;
    const incoming = foundry.utils.deepClone(value);
    const existing = pendingActions.get(value.id);
    if (existing) Object.assign(existing, incoming);
    else pendingActions.set(value.id, incoming);
  }
  return Array.from(pendingActions.values());
}

function getTokenId(token) {
  return token?.document?.id ?? token?.id ?? null;
}

function getTokenUuid(token) {
  return token?.document?.uuid ?? token?.uuid ?? null;
}

function rollToData(rollData = {}) {
  const roll =
    rollData.roll ?? null;

  const rolls =
    Array.isArray(rollData.rolls) && rollData.rolls.length
      ? rollData.rolls
      : roll
        ? [roll]
        : [];

  return {
    total: Number(rollData.total ?? roll?.total ?? 0),
    isFumble: rollData.isFumble === true || rollData.pifia === true,
    isCritical: rollData.isCritical === true || rollData.critico === true,
    formula: rollData.formula ?? roll?.formula ?? "",
    chatMessageId: rollData.chatMessageId ?? null,
    rolls: mtrolSerializeRolls(rolls)
  };
}

function isValidRollData(rollData = {}) {
  if (!rollData || (rollData.total == null && rollData.roll?.total == null)) return false;
  const normalized =
    rollToData(rollData);

  return (
    Number.isFinite(normalized.total) &&
    typeof normalized.isFumble === "boolean"
  );
}

export function userCanControlActor(actor, userId) {
  const user =
    game.users.get(userId);

  if (!user || !actor) return false;
  if (user.isGM) return true;

  return actor.testUserPermission?.(user, "OWNER") === true;
}

function serializeResolutionResult(result = null) {
  if (!result) return null;

  return {
    success: result.success === true,
    reason: result.reason ?? null,
    attackerTotal: Number(result.attackerTotal ?? 0),
    defenderTotal: Number(result.defenderTotal ?? 0),
    tieBreaker: result.tieBreaker
      ? {
          total: Number(result.tieBreaker.total ?? 0),
          winner: result.tieBreaker.winner ?? null,
          rollData:
            mtrolSerializeRoll(result.tieBreaker.roll) ??
            result.tieBreaker.rollData ??
            null
        }
      : null
  };
}

function serializeShieldWear(shieldWear = null) {
  if (!shieldWear) return null;

  const {
    wearRoll,
    ...serializable
  } = shieldWear;

  return foundry.utils.deepClone({
    ...serializable,
    wearRollData:
      mtrolSerializeRoll(wearRoll) ??
      serializable.wearRollData ??
      null
  });
}

export function serializePendingAction(pendingAction) {
  if (!pendingAction) return null;

  const {
    result,
    shieldWear,
    ...plainPendingAction
  } = pendingAction;

  return {
    ...foundry.utils.deepClone(plainPendingAction),
    result: serializeResolutionResult(result),
    shieldWear: serializeShieldWear(shieldWear)
  };
}

export function broadcastPendingAction(pendingAction) {
  if (!game.user?.isGM || !pendingAction) return;

  const targetActor = game.actors?.get?.(pendingAction.targetActorId) ?? null;
  if (targetActor?.sheet?.rendered) targetActor.sheet.render(false);

  game.socket.emit("system.mtrol", {
    action: "mtrolPendingActionSync",
    pendingAction: serializePendingAction(pendingAction)
  });
}

function broadcastPendingActionCleared(pendingActionId) {
  if (!game.user?.isGM || !pendingActionId) return;

  game.socket.emit("system.mtrol", {
    action: "mtrolPendingActionCleared",
    pendingActionId
  });
}

async function cleanupExpiredPendingActions() {
  if (!game.user?.isGM) return;
  const now =
    Date.now();

  for (const [id, pendingAction] of pendingActions.entries()) {
    const terminal =
      ["resolved", "cancelled"].includes(pendingAction.status);

    if (!terminal) continue;
    if (
      pendingAction.winnerResolutionResult === "damage" &&
      pendingAction.damage?.status === "available"
    ) continue;
    const expiresAt = Number(pendingAction.resolvedAt ?? pendingAction.cancelledAt ?? 0) +
      PENDING_ACTION_TERMINAL_RETENTION_MS;

    if (!expiresAt || expiresAt > now || pendingAction.terminalHandledAt) continue;

    if (pendingAction.reactionMovement?.status === "available") {
      pendingAction.reactionMovement.status = "skipped";
      pendingAction.reactionMovement.reason = "timeout";
      pendingAction.reactionMovement.closedAt = now;
      pendingAction.updatedAt = now;
    }

    pendingAction.terminalHandledAt = now;
    await persistPendingAction(pendingAction);
    broadcastPendingAction(pendingAction);
    await updateResolutionMessage(pendingAction);

    if (game.user?.isGM && pendingAction.sourceActorUuid) {
      try {
        const sourceActor = await fromUuid(pendingAction.sourceActorUuid);
        if (sourceActor) await completeResolvedTurnAction(sourceActor, {
          resolutionId: pendingAction.id,
          completionId: `opposition-expired:${pendingAction.id}`,
          requirePendingResolution: true
        }, { combat: getRuntimeCombat(pendingAction.combatId) });
      } catch (error) {
        logger.error("OPPOSITION", "expired opposition could not close turn", {
          pendingActionId: pendingAction.id,
          error: error.message
        });
      }
    }
  }
}

export function receivePendingActionSync(serializedPendingAction) {
  if (!serializedPendingAction?.id) return null;

  const existing =
    pendingActions.get(serializedPendingAction.id);

  const incomingUpdatedAt =
    Number(serializedPendingAction.updatedAt ?? serializedPendingAction.createdAt ?? 0);

  const existingUpdatedAt =
    Number(existing?.updatedAt ?? existing?.createdAt ?? 0);

  if (existing && existingUpdatedAt > incomingUpdatedAt) {
    return existing;
  }

  const pendingAction = existing ?? {};
  Object.assign(pendingAction, foundry.utils.deepClone(serializedPendingAction));
  pendingActions.set(pendingAction.id, pendingAction);

  const targetActor = game.actors?.get?.(pendingAction.targetActorId) ?? null;
  if (targetActor?.sheet?.rendered) targetActor.sheet.render(false);

  return pendingAction;
}

export function receivePendingActionCleared(pendingActionId) {
  if (!pendingActionId) return false;
  const pendingAction = pendingActions.get(pendingActionId);
  const removed = pendingActions.delete(pendingActionId);
  const targetActor = game.actors?.get?.(pendingAction?.targetActorId) ?? null;
  if (targetActor?.sheet?.rendered) targetActor.sheet.render(false);
  return removed;
}

function normalizeDamageContext(data = {}) {
  data =
    data ?? {};

  const formula =
    typeof data.formula === "string"
      ? data.formula.trim()
      : "";

  const flatValue =
    data.flatValue ?? null;

  const hasFlatValue =
    flatValue !== null &&
    flatValue !== undefined &&
    flatValue !== "" &&
    Number.isFinite(Number(flatValue));

  const available =
    Boolean(data.available) &&
    (formula.length > 0 || hasFlatValue);

  return {
    id: data.id ?? null,
    available,
    rolled: false,
    status: available ? "available" : "unavailable",
    formula,
    damageFormula: data.damageFormula ?? formula,
    flatValue: hasFlatValue ? Number(flatValue) : null,
    damageSourceAttribute: data.damageSourceAttribute ?? null,
    damageVariant: data.damageVariant ?? null,
    inherited: data.inherited === true,
    grantedFormula: data.grantedFormula ?? null,
    sourceActorUuid: data.sourceActorUuid ?? null,
    sourceTokenUuid: data.sourceTokenUuid ?? null,
    targetActorUuid: data.targetActorUuid ?? null,
    targetTokenUuid: data.targetTokenUuid ?? null,
    competenciaUuid: data.competenciaUuid ?? null,
    competenciaId: data.competenciaId ?? null,
    competenciaName: data.competenciaName ?? null,
    title: data.title ?? data.competenciaName ?? null,
    icon: data.icon ?? "",
    localized: data.localized !== false,
    costoTotal: Number(data.costoTotal ?? 0),
    resolution: data.resolution ?? "onOppositionWin",
    mode: data.mode ?? "enabled",
    costType: data.costType ?? "none",
    basicCostIncludedInActivation:
      data.basicCostIncludedInActivation === true,
    additionalMpCost:
      data.costType === "basic" &&
      data.basicCostIncludedInActivation !== true
        ? 1
        : 0,
    additionalCostApplied: false,
    rollData: foundry.utils.deepClone(data.rollData ?? {}),
    modifiers: foundry.utils.deepClone(data.modifiers ?? []),
    declaredMode: data.declaredMode ?? null,
    actionModifiers: Array.from(data.actionModifiers ?? []),
    createdFromPendingActionId: data.createdFromPendingActionId ?? null,
    receiptLinkage: data.receiptLinkage ?? null,
    total: null,
    fumble: false,
    error: null,
    rolledAt: null,
    lastUserId: null
  };
}

const presentationInFlight = new Map();
/**
 * R6 autoridad — contrato con RecoveryCoordinator (PR #6):
 * `recoverPendingActionPresentation(pendingAction, combat?, { assertAuthority }?)`
 * (también `(pendingAction, { assertAuthority })`). `assertAuthority` lanza si
 * la autoridad del pase caducó; se valida al entrar, tras cada await previo a
 * una escritura, justo antes de cada ChatMessage.create/update y dentro de la
 * cola de persistPendingAction. Ante pérdida se propaga el error (detener el
 * pase; sin recovery-required ni notificaciones). Sin guard: flujo legítimo
 * sin cambios.
 */
export async function recoverPendingActionPresentation(pendingAction, combatOrOptions = null, maybeOptions = null) {
  if (!pendingAction) return null;
  const options = typeof combatOrOptions?.assertAuthority === "function" ? combatOrOptions : (maybeOptions ?? {});
  const assertAuthority = typeof options.assertAuthority === "function" ? options.assertAuthority : null;
  const inFlight = presentationInFlight.get(pendingAction.id);
  if (inFlight) {
    // Mismo contexto de autoridad (o ambos sin contexto): se comparte.
    if (inFlight.assertAuthority === assertAuthority) return inFlight.operation;
    // Otro contexto: no heredar el resultado de un pase ajeno (p.ej. caducado).
    await inFlight.operation.catch(() => undefined);
    return recoverPendingActionPresentation(pendingAction, assertAuthority ? { assertAuthority } : {});
  }
  const operation = restorePendingActionPresentation(pendingAction, assertAuthority);
  presentationInFlight.set(pendingAction.id, { operation, assertAuthority });
  try { return await operation; }
  finally {
    if (presentationInFlight.get(pendingAction.id)?.operation === operation) presentationInFlight.delete(pendingAction.id);
  }
}

async function restorePendingActionPresentation(pendingAction, assertAuthority = null) {
  if (!pendingAction) return null;
  assertAuthority?.();
  await updateResolutionMessage(pendingAction, { assertAuthority });
  assertAuthority?.();
  const waiting = pendingAction.status === "waiting-defense";
  const resolvedInteraction = pendingAction.status === "resolved" &&
    pendingAction.result &&
    (
      (
        pendingAction.damage?.available === true &&
        pendingAction.damage?.rolled !== true &&
        pendingAction.damage?.mode === "enabled"
      ) ||
      pendingAction.reactionMovement?.status === "available"
    );
  if (!waiting && !resolvedInteraction) return null;

  const messageId = waiting
    ? pendingAction.pendingMessageId
    : pendingAction.resolutionMessageId;
  const presentationType = waiting
    ? "opposition-pending"
    : "opposition-resolution";
  const existing = (
    messageId
      ? game.messages?.get?.(messageId) ?? null
      : null
  ) ?? findPendingActionMessage(pendingAction.id, presentationType);
  if (existing) {
    if (messageId !== existing.id) {
      if (waiting) pendingAction.pendingMessageId = existing.id;
      else pendingAction.resolutionMessageId = existing.id;
      pendingAction.updatedAt = Date.now();
      await persistPendingAction(pendingAction, { writeGuard: assertAuthority });
    }
    return existing;
  }

  const message = waiting
    ? await createPendingActionMessage(pendingAction, { assertAuthority })
    : await createResolutionMessage(pendingAction, pendingAction.result, { assertAuthority });
  if (waiting) pendingAction.pendingMessageId = message?.id ?? null;
  pendingAction.presentationRecoveredAt = Date.now();
  pendingAction.updatedAt = pendingAction.presentationRecoveredAt;
  await persistPendingAction(pendingAction, { writeGuard: assertAuthority });
  logger.warn("RECOVERY", "opposition presentation recreated", {
    combatId: pendingAction.combatId,
    pendingActionId: pendingAction.id,
    messageId: waiting
      ? pendingAction.pendingMessageId
      : pendingAction.resolutionMessageId,
    presentationType
  });
  return message;
}

function buildPendingAction(data = {}) {
  const now =
    Date.now();

  const id =
    data.id ?? foundry.utils.randomID();

  const pendingAction = {
    id,
    combatId: data.combatId ?? game.combat?.id ?? null,
    createTransactionId: data.createTransactionId ?? null,
    activationTransactionId: data.activationTransactionId ?? null,
    activationCostTransactionId: data.activationCostTransactionId ?? null,
    resolutionTransactionId: data.resolutionTransactionId ?? null,
    sourceUserId: data.sourceUserId ?? null,
    sourceActorId: data.sourceActorId ?? null,
    sourceActorUuid: data.sourceActorUuid ?? null,
    sourceActorName: data.sourceActorName ?? null,
    sourceTokenId: data.sourceTokenId ?? null,
    sourceTokenUuid: data.sourceTokenUuid ?? null,
    targetActorId: data.targetActorId ?? null,
    targetActorUuid: data.targetActorUuid ?? null,
    targetActorName: data.targetActorName ?? null,
    targetTokenId: data.targetTokenId ?? null,
    targetTokenUuid: data.targetTokenUuid ?? null,
    sourceItemId: data.sourceItemId ?? null,
    sourceItemName: data.sourceItemName ?? "Accion",
    actionType: data.actionType ?? "opposed",
    actionBehavior: data.actionBehavior ?? null,
    resolutionResult: data.resolutionResult ?? "utility",
    declaredMode: data.declaredMode ?? null,
    capabilities: Array.from(data.capabilities ?? []),
    actionDomain: data.actionDomain ?? null,
    allowedResponses: Array.from(data.allowedResponses ?? []),
    effect: data.effect ?? "none",
    defenseType: data.defenseType ?? "custom",
    defenseItemId: data.defenseItemId ?? null,
    defenseItemName: data.defenseItemName ?? null,
    defenseActionType: data.defenseActionType ?? null,
    defenseEffect: data.defenseEffect ?? null,
    responseItemId: data.responseItemId ?? null,
    responseItemName: data.responseItemName ?? null,
    responseActionType: data.responseActionType ?? null,
    responseEffect: data.responseEffect ?? null,
    responseResolutionResult: data.responseResolutionResult ?? null,
    responseDamage: data.responseDamage ?? null,
    responseDeclaration: data.responseDeclaration ?? null,
    reactionMovement: data.reactionMovement ?? null,
    movementGrant: data.movementGrant ?? null,
    shieldItemId: data.shieldItemId ?? null,
    shieldItemUuid: data.shieldItemUuid ?? null,
    shieldSlot: data.shieldSlot ?? null,
    effectDuration: Number(data.effectDuration ?? 1),
    effectIntensity: Number(data.effectIntensity ?? 0),
    oppositionType: data.oppositionType ?? "free",
    requiresOpposition: data.requiresOpposition === true,
    attackerRoll: rollToData(data.attackerRoll),
    defenderRoll: data.defenderRoll ? rollToData(data.defenderRoll) : null,
    damage: normalizeDamageContext(data.damage),
    damageEntitlements: [],
    status: "waiting-defense",
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
    expiresAt: null,
    resolvedAt: data.resolvedAt ?? null,
    cancelledAt: data.cancelledAt ?? null,
    cancellationReason: data.cancellationReason ?? null,
    recoveryReason: data.recoveryReason ?? null,
    pendingMessageId: data.pendingMessageId ?? null,
    resolutionMessageId: data.resolutionMessageId ?? null,
    result: data.result ?? null,
    shieldWear: data.shieldWear ?? null,
    // Ausente (no nulo) identifica a las oposiciones anteriores a E1.
    ...(data.rulesVersion === undefined ? {} : {
      rulesVersion: data.rulesVersion,
      sourceUseResolution: data.sourceUseResolution,
      sourceSelectedCapability: data.sourceSelectedCapability
    })
  };
  if (pendingAction.damage.available) {
    pendingAction.damage.id ??= `damage:${id}:1`;
    pendingAction.damage.createdFromPendingActionId = id;
    pendingAction.damageEntitlements = [pendingAction.damage];
  }
  return pendingAction;
}

async function canonicalizePendingActionData(data, requestingUserId, actionAttemptId = null) {
  const sourceActor =
    data.sourceActorUuid
      ? await fromUuid(data.sourceActorUuid)
      : game.actors?.get?.(data.sourceActorId) ?? null;

  const targetActor =
    data.targetActorUuid
      ? await fromUuid(data.targetActorUuid)
      : game.actors?.get?.(data.targetActorId) ?? null;

  if (!sourceActor || !targetActor) {
    throw new Error("La acción enfrentada no contiene actores válidos.");
  }

  if (!userCanControlActor(sourceActor, requestingUserId)) {
    throw new Error("El usuario no controla al actor atacante.");
  }

  const sourceItem =
    sourceActor.items.get(data.sourceItemId);

  if (!sourceItem || sourceItem.type !== "competencia") {
    throw new Error("La competencia atacante ya no existe.");
  }

  // Uso y regla de consecuencia los fija el Primary GM; del cliente sólo sale el uso pedido.
  const declaredMode = data.declaredMode ?? null;
  const sourceUse = resolveActionUse({ item: sourceItem, declaredMode,
    use: data.selectedCapability ?? getContextualUse(data.specialContext?.mode) });
  assertActionUse(sourceItem, sourceUse);
  const turnGuard = getActionGuard(sourceActor, sourceItem, { actionAttemptId, actionUse: { use: sourceUse?.use } });
  if (!turnGuard.allowed) throw new Error(turnGuard.reason);
  if (turnGuard.reactive) throw new Error("Una respuesta debe ejecutarse sobre la oposición existente.");
  if (data.specialContext?.slot) validateSpecialAbilityExecution(sourceActor, sourceItem, data.specialContext);
  else {
    const special = findSpecialAbilitySlotForItem(sourceActor, sourceItem);
    if (special?.locked) throw new Error(`${special.label} está bloqueada.`);
    if (special?.handler === "orb-contextual") throw new Error("Usá el slot contextual de la habilidad.");
  }

  const definition =
    getActionDefinitionFromItem(sourceItem, { declaredMode, use: sourceUse?.use });
  const initialFormula = validateCanonicalFormula(sourceItem.system?.formula || sourceItem.system?.formulaTirada, { label: "formula" });
  if (!initialFormula.valid) throw new Error(initialFormula.errors.join(" "));
  const targetToken = data.targetTokenUuid ? await fromUuid(data.targetTokenUuid) : null;
  if (data.targetTokenUuid && targetToken?.actor?.uuid !== targetActor.uuid) throw new Error("El Token no coincide con el objetivo.");
  if (turnGuard.attributeFollowUp) {
    const followUp = getAttributeFollowUpTargetGuard(sourceActor, targetToken);
    if (!followUp.allowed) throw new Error(followUp.reason);
  }



  if (!definition.requiresOpposition) {
    throw new Error("La competencia no requiere una resolución enfrentada.");
  }

  if (!definition.capabilities.includes(OPPOSITION_CAPABILITIES.OFFENSIVE)) {
    throw new Error("La acción enfrentada no declara capability OFFENSIVE.");
  }

  if (!definition.actionDomain) {
    ui.notifications?.warn?.(
      `MTROL | Configuración inválida: ${sourceItem.name} requiere un dominio PHYSICAL o MAGICAL.`
    );
    throw new Error("La acción ofensiva enfrentada no tiene actionDomain válido.");
  }

  if (!definition.allowedResponses?.length || !findTechnicallyCompatibleResponses(targetActor, definition).length) {
    throw new Error("El objetivo no tiene respuestas compatibles con la acción.");
  }

  assertCanonicalOffensiveConfiguration({
    item: sourceItem,
    targetActor,
    definition,
    declaredMode: data.declaredMode ?? null,
    strictMode: true
  });

  if (!data.executeRoll && !isValidRollData(data.attackerRoll)) {
    throw new Error("La tirada atacante no es válida.");
  }

  const requestingUser = game.users?.get?.(requestingUserId);
  const suppliedModifiers = requestingUser?.isGM === true
    ? normalizeContextualModifiers(data.damage?.modifiers ?? [], { allowGmOnly: true })
    : [];
  const pendingAction = {
    ...data,
    sourceUserId: requestingUserId,
    sourceActorId: sourceActor.id,
    sourceActorUuid: sourceActor.uuid,
    sourceActorName: sourceActor.name,
    targetActorId: targetActor.id,
    targetActorUuid: targetActor.uuid,
    targetActorName: targetActor.name,
    sourceItemId: sourceItem.id,
    sourceItemName: sourceItem.name,
    actionType: definition.actionType,
    actionBehavior: definition.actionBehavior,
    resolutionResult: definition.resolutionResult,
    declaredMode: data.declaredMode ?? null,
    actionModifiers: requestingUser?.isGM === true
      ? normalizeContextualModifiers(data.actionModifiers ?? [], { allowGmOnly: true })
      : [],
    capabilities: definition.capabilities,
    actionDomain: definition.actionDomain,
    allowedResponses: definition.allowedResponses,
    effect: definition.effect,
    defenseType: definition.defenseType,
    effectDuration: definition.effectDuration,
    effectIntensity: definition.effectIntensity,
    oppositionType: definition.oppositionType,
    requiresOpposition: true,
    // Lo decide el Primary GM al crear; lo que mande el cliente se ignora.
    rulesVersion: OPPOSITION_RULES_VERSION,
    sourceUseResolution: getUseResolution(sourceItem),
    sourceSelectedCapability: sourceUse?.use ?? null,
    damage: getCanonicalDamageContext({
      definition,
      sourceActor,
      sourceItem,
      targetActor,
      requiresOpposition: true,
      data: {
        ...(data.damage ?? {}),
        declaredMode: data.declaredMode ?? null,
        modifiers: suppliedModifiers
      }
    })
  };
  return pendingAction;
}

export async function createPendingActionAuthoritative(
  data = {},
  {
    requestingUserId = game.user?.id,
    transactionId = null
  } = {}
) {
  if (!isPrimaryActiveGM()) throw new Error("Sólo el Primary GM puede iniciar una oposición.");
  const runtimeContext = await ensurePendingActionCache(data.combatId ?? null);
  if (!runtimeContext) throw new Error("No existe Combat activo para crear la oposición.");
  const actor = data.sourceActorUuid ? await fromUuid(data.sourceActorUuid) : game.actors?.get?.(data.sourceActorId);
  if (!actor || !userCanControlActor(actor, requestingUserId)) throw new Error("El usuario no controla al iniciador.");
  const stableId = data.id ?? foundry.utils.randomID();
  transactionId ??= createOperationId("opposition.create", stableId);
  const activationId = `${transactionId}:activation`;
  const scope = { combat: runtimeContext.combat };
  const previous = transactionCoordinator.get(scope, activationId);
  if (previous && (previous.actorUuid !== actor.uuid || previous.itemId !== data.sourceItemId ||
      previous.targetActorUuid !== data.targetActorUuid || previous.pendingActionId !== stableId)) {
    throw new Error("La identidad del intento pertenece a otra acción.");
  }
  const snapshot = await transactionCoordinator.execute(scope, {
    transactionId: activationId, command: "opposition.activation",
    serializationKey: `main-action:${actor.uuid}`,
    metadata: { actorUuid: actor.uuid, itemId: data.sourceItemId, targetActorUuid: data.targetActorUuid,
      pendingActionId: stableId, requestingUserId },
    prepare: async () => {
      const canonical = await canonicalizePendingActionData({ ...data, id: stableId,
        combatId: runtimeContext.combat.id, createTransactionId: transactionId }, requestingUserId, activationId);
      const consumption = validarConsumoMP(actor, actor.items.get(canonical.sourceItemId));
      if (!consumption?.exito) throw new Error("No hay MP suficiente para iniciar la acción.");
      return canonical;
    },
    apply: async ({ prepared, checkpoint }) => {
      if (!isPrimaryActiveGM()) throw new Error("Cambió el Primary GM; el intento requiere revisión.");
      const item = actor.items.get(prepared.sourceItemId);
      const actionUse = { use: prepared.sourceSelectedCapability, useResolution: prepared.sourceUseResolution };
      const consumption = validarConsumoMP(actor, item);
      if (!consumption?.exito) throw Object.assign(new Error("No hay MP suficiente."), { transactionNoEffects: true });
      consumption.transactionId = `${activationId}:mp`;
      await checkpoint("activation-write-intent", { costTransactionId: consumption.transactionId });
      const cost = await aplicarConsumoMP(actor, consumption, { item });
      await checkpoint("activation-cost", { costTransactionId: consumption.transactionId, cost });
      if (!isPrimaryActiveGM()) throw new Error("Cambió el Primary GM; el intento requiere revisión.");
      let roll = prepared.attackerRoll;
      if (prepared.executeRoll) {
        await checkpoint("initial-roll-intent");
        const target = prepared.targetTokenUuid ? await fromUuid(prepared.targetTokenUuid) : null;
        const resolution = await resolverCompetencia({ actor, item,
          targetToken: target ?? { actor: await fromUuid(prepared.targetActorUuid) },
          dharmaSpend: prepared.dharmaSpend ?? null, actionMode: prepared.declaredMode,
          actionAttemptId: activationId, paidConsumption: consumption, actionUse,
          rollModifiers: prepared.actionModifiers ?? [] });
        roll = resolution?.resultadoCompetencia;
      }
      if (!isValidRollData(roll)) throw new Error("La tirada inicial no pudo consolidarse; requiere revisión.");
      roll = rollToData(roll);
      await checkpoint("initial-roll", { roll });
      if (!isPrimaryActiveGM()) throw new Error("Cambió el Primary GM; el intento requiere revisión.");
      await finalizeResolvedCompetenciaUse(actor, item, roll, {
        specialContext: prepared.specialContext, pendingResolutionId: stableId, actionAttemptId: activationId, actionUse
      });
      await checkpoint("main-action-consumed");
      const pending = buildPendingAction({ ...prepared, attackerRoll: roll,
        damage: { ...prepared.damage, costoTotal: cost.costoTotal },
        activationTransactionId: activationId, activationCostTransactionId: consumption.transactionId });
      await persistPendingAction(pending);
      await checkpoint("pending-persisted", { pendingActionId: stableId });
      return serializePendingAction(pending);
    }
  });
  if (snapshot?.ok === false) throw new Error(snapshot.reasonCode === "RECOVERY_REQUIRED"
    ? "El intento requiere revisión del GM." : "El intento anterior fue rechazado; iniciá uno nuevo.");
  if (!isPrimaryActiveGM()) throw new Error("La activación fue consolidada; recuperá el intento con el Primary GM actual.");
  const current = runtimeRepository.read(runtimeContext.combat)?.pendingActions?.[stableId];
  const pendingAction = receivePendingActionSync(current ?? snapshot);
  try { await recoverPendingActionPresentation(pendingAction); }
  catch (error) { logger.warn("RECOVERY", "pending action persisted without presentation", { error: error.message }); }
  broadcastPendingAction(pendingAction);
  return pendingAction;
}

export async function createPendingAction(data = {}) {
  const id = data.id ?? foundry.utils.randomID();
  const transactionId = data.transactionId ?? createOperationId("opposition.create", id);
  data = { ...data, id, combatId: data.combatId ?? game.combat?.id ?? null };
  if (game.user?.isGM && isPrimaryActiveGM()) {
    const result = await dispatchLocalOppositionCommand(
      "opposition.create",
      transactionId,
      { transactionId, combatId: data.combatId, pendingAction: data }
    );
    return receivePendingActionSync(result?.pendingAction);
  }

  const response =
    await requestPrimaryGM(
      "mtrolCreatePendingAction",
      {
        transactionId,
        pendingAction: {
          ...data,
          attackerRoll: rollToData(data.attackerRoll)
        }
      }
    );

  if (!response.ok) {
    if (data.executeRoll) throw Object.assign(new Error(response.error ?? "No se pudo confirmar la acción."), {
      reasonCode: response.reasonCode ?? "ACK_UNKNOWN"
    });
    return null;
  }

  return receivePendingActionSync(
    response.result?.pendingAction
  );
}

export async function createPendingActionFromCompetencia({
  actor,
  item,
  targetToken,
  attackerRoll,
  damage = null,
    selectedCapability = null,
    declaredMode = null,
    actionModifiers = [],
    id = null,
    executeRoll = false,
    dharmaSpend = null,
    specialContext = null
} = {}) {
  const definition =
    getActionDefinitionFromItem(item, { declaredMode, use: selectedCapability ?? getContextualUse(specialContext?.mode) });

  if (!definition.requiresOpposition) return null;

  if (!targetToken?.actor) {
    ui.notifications.warn("MTROL | La accion enfrentada necesita un objetivo.");
    return null;
  }

  return createPendingAction({
    ...(id ? { id } : {}), executeRoll, dharmaSpend, specialContext, selectedCapability,
    sourceActorId: actor?.id ?? null,
    sourceActorUuid: actor?.uuid ?? null,
    sourceTokenId: getTokenId(actor?.getActiveTokens?.()[0]),
    sourceTokenUuid: getTokenUuid(actor?.getActiveTokens?.()[0]),
    targetActorId: targetToken.actor.id,
    targetActorUuid: targetToken.actor.uuid,
    targetTokenId: getTokenId(targetToken),
    targetTokenUuid: getTokenUuid(targetToken),
    sourceItemId: item?.id ?? null,
    sourceItemName: item?.name ?? "Accion",
    actionType: definition.actionType,
    actionBehavior: definition.actionBehavior,
    resolutionResult: definition.resolutionResult,
    declaredMode,
    actionModifiers,
    capabilities: definition.capabilities,
    actionDomain: definition.actionDomain,
    allowedResponses: definition.allowedResponses,
    effect: definition.effect,
    defenseType: definition.defenseType,
    effectDuration: definition.effectDuration,
    effectIntensity: definition.effectIntensity,
    oppositionType: definition.oppositionType,
    requiresOpposition: true,
    attackerRoll,
    damage: damage
      ? {
          ...damage,
          sourceActorUuid: actor?.uuid ?? damage.sourceActorUuid ?? null,
          sourceTokenUuid: getTokenUuid(actor?.getActiveTokens?.()[0]) ?? damage.sourceTokenUuid ?? null,
          targetActorUuid: targetToken.actor.uuid,
          targetTokenUuid: getTokenUuid(targetToken),
          competenciaUuid: item?.uuid ?? null,
          competenciaId: item?.id ?? null,
          competenciaName: item?.name ?? null
        }
      : null
  });
}

export async function createReadyDamageActionAuthoritative(data = {}, {
  requestingUserId = game.user?.id
} = {}) {
  void data;
  void requestingUserId;
  throw new Error("El daño directo está deshabilitado: toda acción ofensiva debe resolver una oposición.");
}

export async function createReadyDamageAction(data = {}) {
  if (game.user?.isGM) return createReadyDamageActionAuthoritative(data);

  const response = await requestPrimaryGM("mtrolCreateReadyDamageAction", {
    pendingAction: {
      ...data,
      attackerRoll: rollToData(data.attackerRoll)
    }
  });

  if (!response.ok) return null;
  return receivePendingActionSync(response.result?.pendingAction);
}

export async function createReadyDamageActionFromCompetencia({
  actor,
  item,
  targetToken,
  attackerRoll,
  damage = null
} = {}) {
  if (!targetToken?.actor) {
    ui.notifications.warn("MTROL | La resolución de daño necesita un objetivo.");
    return null;
  }

  return createReadyDamageAction({
    sourceActorId: actor?.id ?? null,
    sourceActorUuid: actor?.uuid ?? null,
    sourceTokenUuid: getTokenUuid(actor?.getActiveTokens?.()[0]),
    targetActorId: targetToken.actor.id,
    targetActorUuid: targetToken.actor.uuid,
    targetTokenUuid: getTokenUuid(targetToken),
    sourceItemId: item?.id ?? null,
    sourceItemName: item?.name ?? "Acción",
    attackerRoll,
    damage: damage
      ? {
          ...damage,
          sourceActorUuid: actor?.uuid ?? null,
          targetActorUuid: targetToken.actor.uuid,
          targetTokenUuid: getTokenUuid(targetToken)
        }
      : null
  });
}

function getAvailableActionsForActor(actor) {
  if (!actor) return [];

  return Array.from(pendingActions.values())
    .filter(pendingAction =>
      pendingAction.status === "waiting-defense" &&
      hasConsolidatedActivation(pendingAction, runtimeRepository.read(getRuntimeCombat(pendingAction.combatId))) &&
      (
        pendingAction.targetActorId === actor.id ||
        pendingAction.targetActorUuid === actor.uuid
      )
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function getPendingOppositionForActor(actor) {
  return getAvailableActionsForActor(actor)[0] ?? null;
}

export function getReactionMovementForActor(actor) {
  if (!actor) return null;
  const pendingAction = Array.from(pendingActions.values()).find(value =>
    value.status === "resolved" &&
    value.reactionMovement?.status === "available" &&
    (
      value.targetActorId === actor.id ||
      value.targetActorUuid === actor.uuid
    )
  );
  if (!pendingAction) return null;
  return {
    pendingActionId: pendingAction.id,
    allowance: Number(pendingAction.reactionMovement.allowance ?? 0),
    tokenUuid: pendingAction.reactionMovement.tokenUuid ?? pendingAction.targetTokenUuid ?? null
  };
}

/**
 * Regla de consecuencia de quien responde: la persistida al declarar o, si aún no
 * declaró, la del Item. Una oposición anterior a E1 termina con consecuencia única.
 */
function getResponseUseResolution(pendingAction, responseItem, versioned) {
  const declared = pendingAction?.responseDeclaration;
  if (!versioned) return USE_RESOLUTIONS.LEGACY;
  return declared ? declared.useResolution ?? USE_RESOLUTIONS.LEGACY : getUseResolution(responseItem);
}

/** Respuesta declarada, tal como se persiste: antes de cobrar o tirar no cambia más. */
function buildResponseDeclaration(responseItem, eligibility, transactionId) {
  return {
    responseItemId: responseItem.id,
    responseItemName: responseItem.name,
    responseResolutionResult: getResponseDefinition(responseItem, eligibility).resolutionResult,
    responseDeclaration: {
      itemUuid: responseItem.uuid ?? null,
      itemId: responseItem.id,
      actionType: eligibility.metadata.actionType,
      selectedCapability: eligibility.selectedCapability,
      responseDomain: eligibility.metadata.responseDomain,
      mode: eligibility.metadata.mode,
      capabilities: eligibility.metadata.capabilities,
      legacyMapped: eligibility.metadata.legacyMapped,
      useResolution: eligibility.metadata.useResolution ?? USE_RESOLUTIONS.LEGACY,
      declaredAt: Date.now(),
      transactionId
    }
  };
}

function getResponseDefinition(responseItem, eligibility) {
  const { mode, useResolution = USE_RESOLUTIONS.LEGACY } = eligibility.metadata;
  return getActionDefinitionFromItem(responseItem, {
    declaredMode: mode, use: eligibility.selectedCapability, useResolution
  });
}

export async function declareOppositionResponseAuthoritative({
  pendingActionId = null,
  defenderActorUuid = null,
  responseItemId = null,
  selectedCapability = null,
  mode = null,
  requestingUserId = game.user?.id,
  transactionId = null
} = {}) {
  if (!game.user?.isGM) {
    throw new Error("Solo el GM autoritativo puede declarar una respuesta.");
  }
  await ensurePendingActionCache();
  const pendingAction = pendingActions.get(pendingActionId);
  const actor = await resolveDefenderActor(pendingAction, defenderActorUuid);
  const responseItem = actor?.items?.get?.(responseItemId) ?? null;
  if (!hasConsolidatedActivation(pendingAction, runtimeRepository.read(getRuntimeCombat(pendingAction?.combatId)))) {
    throw new Error("La activación requiere revisión del GM.");
  }
  const versioned = usesDamageVariants(pendingAction);
  await assertResponseGate(pendingAction, { itemId: responseItemId, selectedCapability, mode });
  const guard = actor && responseItem ? getActionGuard(actor, responseItem) : null;
  const useResolution = getResponseUseResolution(pendingAction, responseItem, versioned);
  const byUse = useResolution === USE_RESOLUTIONS.BY_USE;
  if (responseItem && !byUse) {
    const responseDefinition = getActionDefinitionFromItem(responseItem, { declaredMode: mode, useResolution });
    const initiatorActor = pendingAction?.sourceActorUuid
      ? await fromUuid(pendingAction.sourceActorUuid)
      : null;
    assertCanonicalOffensiveConfiguration({
      item: responseItem,
      targetActor: null,
      definition: responseDefinition,
      ...(versioned ? { declaredMode: mode, strictMode: true } : {})
    });
  }
  const eligibility = evaluateOppositionResponseEligibility({
    pendingAction,
    actor,
    item: responseItem,
    selectedCapability,
    mode,
    guard,
    useResolution,
    logger
  });
  if (!userCanControlActor(actor, requestingUserId)) {
    eligibility.valid = false;
    eligibility.reasonCode = "ACTOR_NOT_CONTROLLED";
    eligibility.humanReason = "El usuario no controla al actor defensor.";
  }
  if (!eligibility.valid) {
    logger.warn("OPPOSITION", "response declaration rejected", {
      combatId: pendingAction?.combatId ?? null,
      pendingActionId: pendingAction?.id ?? pendingActionId,
      transactionId,
      actionDomain: pendingAction?.actionDomain ?? null,
      selectedCapability: eligibility.selectedCapability,
      responseDomain: eligibility.metadata?.responseDomain ?? null,
      reasonCode: eligibility.reasonCode
    });
    const error = new Error(eligibility.humanReason);
    error.reasonCode = eligibility.reasonCode;
    error.eligibility = eligibility;
    throw error;
  }

  // Con `by-use`, qué fórmulas hacen falta depende del uso ya validado.
  if (byUse) {
    assertCanonicalOffensiveConfiguration({ item: responseItem, targetActor: null,
      definition: getResponseDefinition(responseItem, eligibility), declaredMode: mode, strictMode: true });
  }

  const existing = pendingAction.responseDeclaration;
  if (existing && (
    existing.itemId !== responseItem.id ||
    existing.selectedCapability !== eligibility.selectedCapability ||
    (existing.mode ?? null) !== (eligibility.metadata.mode ?? null)
  )) {
    const error = new Error("La respuesta ya fue declarada y no puede cambiarse durante esta oposición.");
    error.reasonCode = "RESPONSE_ALREADY_DECLARED";
    error.eligibility = {
      ...eligibility,
      valid: false,
      reasonCode: error.reasonCode,
      humanReason: error.message
    };
    throw error;
  }
  if (!existing) {
    Object.assign(pendingAction, buildResponseDeclaration(responseItem, eligibility, transactionId));
    pendingAction.updatedAt = Date.now();
    await persistPendingAction(pendingAction);
    broadcastPendingAction(pendingAction);
    await updateResolutionMessage(pendingAction);
    logger.info("OPPOSITION", "response declared", {
      combatId: pendingAction.combatId,
      pendingActionId: pendingAction.id,
      transactionId,
      selectedCapability: eligibility.selectedCapability,
      responseDomain: eligibility.metadata.responseDomain
    });
  }
  return pendingAction;
}

export async function declareOppositionResponse({
  pendingActionId,
  actor,
  item,
  selectedCapability = null,
  mode = null
} = {}) {
  const transactionId = createOperationId(
    "opposition.declare-response",
    `${pendingActionId}:${item?.id ?? "response"}`
  );
  const payload = {
    pendingActionId,
    defenderActorUuid: actor?.uuid ?? null,
    responseItemId: item?.id ?? null,
    selectedCapability,
    mode,
    transactionId,
    combatId: game.combat?.id ?? null
  };
  if (game.user?.isGM && isPrimaryActiveGM()) {
    const result = await dispatchLocalOppositionCommand(
      "opposition.declare-response",
      transactionId,
      payload
    );
    if (result?.pendingAction) receivePendingActionSync(result.pendingAction);
    if (result?.rejected) {
      ui.notifications.warn(result.humanReason);
      return null;
    }
    return result?.pendingAction ?? null;
  }
  const response = await requestPrimaryGM("mtrolDeclareOppositionResponse", payload);
  if (!response.ok) {
    ui.notifications.warn(response.error);
    return null;
  }
  if (response.result?.pendingAction) receivePendingActionSync(response.result.pendingAction);
  if (response.result?.rejected) {
    ui.notifications.warn(response.result.humanReason);
    return null;
  }
  return response.result?.pendingAction ?? null;
}

async function resolveDefenderActor(pendingAction, defenderActorUuid = null) {
  const actorUuid =
    defenderActorUuid ??
    pendingAction?.targetActorUuid ??
    null;

  return actorUuid
    ? await fromUuid(actorUuid)
    : null;
}

async function validateShieldDefense(actor, defenseItem, { useResolution, selectedCapability } = {}) {
  const definition = getActionDefinitionFromItem(defenseItem);
  const defends = useResolution !== USE_RESOLUTIONS.BY_USE || selectedCapability === OPPOSITION_CAPABILITIES.DEFENSE;
  const isShieldBlock = defends &&
    definition.capabilities.includes(OPPOSITION_CAPABILITIES.DEFENSE) &&
    defenseItem.system?.defenseType === "shield" &&
    defenseItem.system?.effect === "block";

  if (!isShieldBlock) {
    return {
      isShieldBlock: false,
      shield: null
    };
  }

  const shields =
    getEquippedShields(actor);

  if (shields.length === 0) {
    const message =
      `${actor.name} no tiene un escudo equipado para ejecutar Defensa con escudos.`;

    await createInvalidDefenseMessage(actor, message);
    throw new Error(message);
  }

  if (shields.length > 1) {
    const message =
      `${actor.name} tiene más de un escudo equipado. Debe seleccionar cuál utilizar.`;

    await createInvalidDefenseMessage(actor, message);
    throw new Error(message);
  }

  return {
    isShieldBlock: true,
    shield: shields[0]
  };
}

function readPersistedPending(pending) {
  return runtimeRepository.read(getRuntimeCombat(pending?.combatId))?.pendingActions?.[pending?.id] ?? null;
}

// Descarta también los campos que sólo existían en memoria: una operación
// interrumpida no debe filtrarlos en la próxima persistencia.
function reloadPendingAction(pending) {
  const persisted = readPersistedPending(pending);
  if (!persisted) return pending;
  for (const key of Object.keys(pending)) if (!(key in persisted)) delete pending[key];
  return Object.assign(pending, persisted);
}

function summarizeCost(cost) {
  const fields = ["costoTotal", "costoBase", "costoBasico", "costoStack", "categoria", "mpAnterior", "mpNuevo"];
  return Object.fromEntries(fields.map(field => [field, cost?.[field] ?? null]));
}

function isResponseInFlight(pending, runtime) {
  const scope = { combat: getRuntimeCombat(pending.combatId) };
  return attachingDefenseActions.has(pending.id) || Object.values(runtime?.receipts ?? {}).some(receipt =>
    receipt?.command === RESPONSE_ACTIVATION_COMMAND && receipt.pendingActionId === pending.id &&
    transactionCoordinator.isInFlight(scope, receipt.transactionId));
}

function isCostExternal(pending, runtime) {
  const own = getRuntimeCombat(pending.combatId);
  return hasExternalCost(pending, runtime, Array.from(game.combats?.values?.() ?? [])
    .filter(combat => combat !== own).map(combat => runtimeRepository.read(combat)));
}

async function persistResponseReview(pending, { reason = "response-attempt-interrupted", authority = null } = {}) {
  try {
    const scope = authority ?? liveAuthorityScope();
    await runtimeRepository.mutate(getRuntimeCombat(pending.combatId), draft => {
      const target = draft.pendingActions[pending.id];
      const options = { reason, currentUserId: game.user.id, externalCost: isCostExternal(target, draft) };
      return reopenForLateEvidence(target, draft, options) ?? markResponseReview(target, draft, options);
    }, scope.guarded);
    reloadPendingAction(pending);
    broadcastPendingAction(pending);
    await updateResolutionMessage(pending, { authority: scope });
  } catch (error) {
    // Sin autoridad o sin conexión: el Primary siguiente clasifica al recuperar.
    reloadPendingAction(pending);
    logger.warn("RECOVERY", "response review not persisted", { pendingActionId: pending.id, error: error.message });
  }
}

/** Rechaza una respuesta si ya hay otra abierta, ambigua o autorizada distinta. */
async function assertResponseGate(pending, request, { exceptAttemptId = null, authority = null } = {}) {
  const runtime = pending ? runtimeRepository.read(getRuntimeCombat(pending.combatId)) : null;
  const persisted = runtime?.pendingActions?.[pending.id];
  if (!persisted) return;
  const open = getOpenResponseAttempt(persisted, runtime, { exceptAttemptId });
  const late = !open && getAuthorizedResponseAttempt(persisted) && findLateEvidence(persisted, runtime);
  if (open || late) {
    if (!isResponseInFlight(persisted, runtime)) await persistResponseReview(pending, { authority });
    throw responseAttemptError("Ya hay una respuesta a esta oposición en curso o en revisión del GM.", "RESPONSE_ATTEMPT_OPEN");
  }
  assertAuthorizedResponse(persisted, request);
}

function assertPendingActionCancellable(pendingActionId, requestingUserId) {
  const combat = findPendingActionCombat(pendingActionId);
  if (!combat) throw responseAttemptError("La oposición ya no existe; no hay nada que cancelar.", "NO_PENDING_ACTION");
  const runtime = runtimeRepository.read(combat);
  const persisted = runtime.pendingActions[pendingActionId];
  const primaryDecides = isPrimaryActiveGM() && requestingUserId === game.user?.id;
  if (getOpenResponseAttempt(persisted, runtime) || (getAuthorizedResponseAttempt(persisted) && !primaryDecides)) {
    throw responseAttemptError("Hay una respuesta iniciada: sólo el Primary GM puede cerrar esta oposición.", "RESPONSE_ATTEMPT_OPEN");
  }
}

// La tirada de una operación que perdió su lugar es evidencia, no un resultado:
// queda en su propio recibo para que el GM la vea y nadie la repita.
async function recordLateRoll(combat, transactionId, roll) {
  try {
    await documentedException("receipt:response-late-roll", () => receiptStore.update(combat, transactionId, receipt => {
      if (!receipt.checkpoints?.["response-roll"]) receipt.lateEvidence = { roll, at: Date.now() };
      return receipt;
    }));
  } catch (error) {
    logger.warn("RECOVERY", "late response roll not persisted", { transactionId, error: error.message });
  }
}

export async function attachDefenseRollAuthoritative(data = {}) {
  if (!isPrimaryActiveGM()) throw new Error("Sólo el Primary GM puede ejecutar una respuesta.");
  await ensurePendingActionCache();
  const pending = pendingActions.get(data.pendingActionId) ?? getAvailableActionsForActor(
    await fromUuid(data.defenderActorUuid ?? ""))[0];
  if (!pending) throw new Error("No hay acciones pendientes para este defensor.");
  if (!hasConsolidatedActivation(pending, runtimeRepository.read(getRuntimeCombat(pending.combatId)))) {
    throw new Error("La activación requiere revisión del GM.");
  }
  const transactionId = `${data.transactionId ?? `opposition.respond:${pending.id}:${data.defenseItemId}`}:activation`;
  const scope = { combat: game.combats?.get?.(pending.combatId) ?? game.combat };
  const responder = await fromUuid(pending.targetActorUuid);
  if (!userCanControlActor(responder, data.requestingUserId ?? game.user?.id)) throw new Error("El usuario no controla al responder.");
  const previous = transactionCoordinator.get(scope, transactionId);
  if (previous && (previous.actorUuid !== responder.uuid || previous.itemId !== data.defenseItemId || previous.pendingActionId !== pending.id)) {
    throw new Error("La identidad de respuesta pertenece a otra ejecución.");
  }
  const live = liveAuthorityScope();
  if (previous?.status !== "completed") {
    await assertResponseGate(pending, {
      itemId: data.defenseItemId, selectedCapability: data.selectedCapability, mode: data.mode
      // Sin su recibo, el mismo id ya no se reconoce como repetición: volvería a tirar.
    }, { exceptAttemptId: previous ? transactionId : null, authority: live });
  }
  // Cada escritura de esta operación exige la autoridad con la que entró y, una
  // vez abierto el intento, que el GM no lo haya cerrado.
  let opened = false;
  const authority = resolveAuthorityScope({ assertAuthority: () => {
    live.assert();
    if (opened && !ownsResponseAttempt(readPersistedPending(pending), transactionId)) {
      throw responseAttemptError("El GM ya cerró este intento de respuesta.", "RESPONSE_ATTEMPT_CLOSED");
    }
  } });
  let touched = false;
  let rolled = null;
  const result = await transactionCoordinator.execute(scope, {
    transactionId, command: RESPONSE_ACTIVATION_COMMAND, serializationKey: `response:${pending.id}`, authority,
    metadata: { actorUuid: pending.targetActorUuid, pendingActionId: pending.id, itemId: data.defenseItemId },
    apply: async ({ checkpoint }) => {
      try {
        const result = await applyDefenseRollAuthoritative({ ...data, pendingActionId: pending.id, transactionId,
          authority, checkpoint, onRoll: roll => { rolled = roll; },
          openAttempt: async (fields, declaration) => {
            touched = true;
            try {
              // Declaración e intento van en la misma escritura, antes de cualquier efecto.
              await runtimeRepository.mutate(scope.combat, draft => {
                openResponseAttempt(draft, pending.id, { ...fields, attemptId: transactionId });
                Object.assign(draft.pendingActions[pending.id], declaration);
              }, authority.guarded);
            } catch (error) {
              // Rechazado por el estado persistido: no hubo escritura.
              if (["OPPOSITION_NOT_WAITING", "RESPONSE_ATTEMPT_OPEN"].includes(error.reasonCode)) touched = false;
              throw error;
            }
            opened = true;
            reloadPendingAction(pending);
          } });
        return { pendingAction: serializePendingAction(result.pendingAction),
          resolutionResult: serializeResolutionResult(result.resolutionResult) };
      } catch (error) {
        if (!touched) error.transactionNoEffects = true;
        if (rolled) await recordLateRoll(scope.combat, transactionId, rolled);
        throw error;
      }
    }
  }).catch(async error => {
    const receipt = transactionCoordinator.get(scope, transactionId);
    if (receipt && !(receipt.status === "failed" && receipt.failureSafety === "no-effects")) {
      await persistResponseReview(pending, {
        reason: touched ? error.message : "response-activation-not-consolidated", authority: live
      });
    } else reloadPendingAction(pending);
    throw error;
  });
  if (result?.ok === false) {
    throw responseAttemptError("Ese intento de respuesta ya está cerrado; volvé a responder si la oposición sigue en espera.",
      result.reasonCode ?? "RESPONSE_ATTEMPT_CLOSED");
  }
  if (!isPrimaryActiveGM()) throw new Error("La respuesta fue consolidada; recuperá con el Primary GM actual.");
  const latest = runtimeRepository.read(scope.combat)?.pendingActions?.[pending.id] ?? result.pendingAction;
  const current = receivePendingActionSync(latest);
  try {
    await createResolutionMessage(current, current.result);
    await persistPendingAction(current, live.guarded);
  } catch (error) {
    logger.warn("RECOVERY", "response consolidated without presentation", { error: error.message });
  }
  broadcastPendingAction(current);
  return { ...result, pendingAction: serializePendingAction(current) };
}

async function applyDefenseRollAuthoritative({
  pendingActionId = null,
  defenderActorUuid = null,
  defenseItemId = null,
  defenderRoll = null,
  specialContext = null,
  consumeResponse = false,
  executeRoll = false,
  dharmaSpend = null,
  checkpoint = async () => {},
  openAttempt = async () => {},
  onRoll = () => {},
  authority = null,
  selectedCapability = null,
  mode = null,
  requestingUserId = game.user?.id,
  transactionId = null
} = {}) {
  if (!game.user?.isGM) {
    throw new Error("Solo el GM autoritativo puede asociar una defensa.");
  }

  await ensurePendingActionCache();
  await cleanupExpiredPendingActions();

  let pendingAction =
    pendingActionId
      ? pendingActions.get(pendingActionId)
      : null;

  if (!pendingAction && defenderActorUuid) {
    const defenderActor =
      await fromUuid(defenderActorUuid);

    if (defenderActor) {
      pendingAction =
        getAvailableActionsForActor(defenderActor)[0] ?? null;
    }
  }

  if (!pendingAction) {
    throw new Error("No hay acciones pendientes para este defensor.");
  }

  if (pendingAction.status !== "waiting-defense") {
    throw new Error("La acción pendiente ya está siendo resuelta o fue finalizada.");
  }

  if (attachingDefenseActions.has(pendingAction.id)) {
    throw new Error("La acción pendiente ya está recibiendo una defensa.");
  }

  attachingDefenseActions.add(pendingAction.id);

  try {
  const actor =
    await resolveDefenderActor(
      pendingAction,
      defenderActorUuid
    );

  if (!actor) {
    throw new Error("No se encontró el actor defensor.");
  }

  if (
    pendingAction.targetActorId !== actor.id &&
    pendingAction.targetActorUuid !== actor.uuid
  ) {
    throw new Error("El defensor no coincide con la acción pendiente.");
  }

  if (!userCanControlActor(actor, requestingUserId)) {
    throw new Error("El usuario no controla al actor defensor.");
  }

  const defenseItem =
    actor.items.get(defenseItemId);

  if (!defenseItem || defenseItem.type !== "competencia") {
    throw new Error("La acción de oposición no es válida.");
  }
  const versioned = usesDamageVariants(pendingAction);
  const declaredResponse = pendingAction.responseDeclaration ?? null;
  const useResolution = getResponseUseResolution(pendingAction, defenseItem, versioned);
  const byUse = useResolution === USE_RESOLUTIONS.BY_USE;
  const legacyDefinition = byUse ? null : getActionDefinitionFromItem(defenseItem, {
    declaredMode: declaredResponse?.mode ?? mode, useResolution
  });
  const initiatorActor = pendingAction.sourceActorUuid
    ? await fromUuid(pendingAction.sourceActorUuid)
    : null;
  const assertConfiguration = definition => assertCanonicalOffensiveConfiguration({
    item: defenseItem,
    targetActor: null,
    definition,
    ...(versioned ? { declaredMode: declaredResponse?.mode ?? mode, strictMode: true } : {})
  });
  if (!byUse) assertConfiguration(legacyDefinition);

  const authorized = assertAuthorizedResponse(pendingAction, { itemId: defenseItem.id, selectedCapability, mode });
  // Una tirada ya consolidada se conserva: ni Roll nuevo ni otro cierre de uso.
  if (authorized?.durableRoll) {
    defenderRoll = authorized.durableRoll;
    executeRoll = false;
  }
  specialContext ??= authorized?.specialContext ?? null;
  const currentGuard = getActionGuard(actor, defenseItem);
  // El uso original pudo iniciar el cooldown que ahora impediría retomarlo.
  const responseGuard = authorized?.useFinalized ? { ...currentGuard, allowed: true, reason: null } : currentGuard;
  if (declaredResponse && declaredResponse.itemId !== defenseItem.id) {
    throw new Error("La tirada no corresponde al Item de respuesta declarado.");
  }
  if (
    declaredResponse &&
    selectedCapability &&
    declaredResponse.selectedCapability !== String(selectedCapability).toUpperCase()
  ) {
    throw new Error("La capability seleccionada no coincide con la respuesta declarada.");
  }
  const eligibility = evaluateOppositionResponseEligibility({
    pendingAction,
    actor,
    item: defenseItem,
    selectedCapability: declaredResponse?.selectedCapability ?? selectedCapability,
    mode: declaredResponse?.mode ?? mode,
    guard: responseGuard,
    useResolution,
    logger
  });
  if (!eligibility.valid) {
    logger.warn("OPPOSITION", "response rejected", {
      combatId: pendingAction.combatId,
      pendingActionId: pendingAction.id,
      transactionId,
      selectedCapability: eligibility.selectedCapability,
      actionDomain: pendingAction.actionDomain,
      responseDomain: eligibility.metadata.responseDomain,
      classPolicy: eligibility.metadata.classPolicy ?? null,
      reasonCode: eligibility.reasonCode
    });
    const error = new Error(eligibility.humanReason);
    error.reasonCode = eligibility.reasonCode;
    error.eligibility = eligibility;
    throw error;
  }

  const responseDefinition = legacyDefinition ?? getResponseDefinition(defenseItem, eligibility);
  if (byUse) assertConfiguration(responseDefinition);

  if (!executeRoll && !isValidRollData(defenderRoll)) {
    throw new Error("La tirada defensiva no es válida.");
  }
  // Una tirada hecha antes de declarar no puede elegir la variante de daño ni el uso (§7.3).
  if (versioned && !executeRoll && !declaredResponse &&
      (byUse || eligibility.selectedCapability === OPPOSITION_CAPABILITIES.COUNTERATTACK)) {
    throw responseAttemptError("Esta respuesta se declara antes de tirar; usá la habilidad desde la oposición.",
      "RESPONSE_DECLARATION_REQUIRED");
  }

  const shieldValidation =
    await validateShieldDefense(
      actor,
      defenseItem,
      { useResolution, selectedCapability: eligibility.selectedCapability }
    );

  const formulaValidation = validateCanonicalFormula(defenseItem.system?.formula || defenseItem.system?.formulaTirada, { label: "formula" });
  if (!formulaValidation.valid) throw new Error(formulaValidation.errors.join(" "));
  // Lo mismo que exige el cierre del uso, antes de abrir el intento, cobrar o tirar.
  if ((specialContext?.slot ?? null) !== null) validateSpecialAbilityExecution(actor, defenseItem, specialContext);
  else {
    const special = findSpecialAbilitySlotForItem(actor, defenseItem);
    if (special?.locked) throw new Error("La habilidad especial está bloqueada.");
    if (special?.handler === "orb-contextual") throw new Error("Usá el slot contextual de la habilidad.");
  }
  // The caller cannot disable the canonical activation cost.
  const paidCost = authorized?.paid
    ? getReceiptFromRuntime(runtimeRepository.read(getRuntimeCombat(pendingAction.combatId)), authorized.costTransactionId)?.result
    : null;
  if (authorized?.paid && !paidCost?.exito) throw new Error("El débito autorizado no tiene un recibo válido.");
  const consumoMP = paidCost ?? validarConsumoMP(actor, defenseItem);
  if (!consumoMP?.exito) throw new Error("No hay MP suficiente para responder la oposición.");
  consumoMP.transactionId = authorized?.paid ? authorized.costTransactionId : `${transactionId}:mp`;
  await openAttempt({
    itemId: defenseItem.id,
    selectedCapability: eligibility.selectedCapability,
    mode: eligibility.metadata.mode,
    specialContext,
    costTransactionId: consumoMP.transactionId,
    durableRoll: executeRoll ? null : rollToData(defenderRoll),
    executorUserId: game.user.id,
    requestedByUserId: requestingUserId
  }, versioned && !declaredResponse ? buildResponseDeclaration(defenseItem, eligibility, transactionId) : {});
  await checkpoint("response-write-intent", {
    costTransactionId: consumoMP.transactionId, cost: summarizeCost(consumoMP)
  });
  authority?.assert();
  const responseCost = paidCost ?? await aplicarConsumoMP(actor, consumoMP, {
    item: defenseItem, authority, combat: getRuntimeCombat(pendingAction.combatId)
  });
  await checkpoint("response-cost", { costTransactionId: consumoMP.transactionId });
  if (!isPrimaryActiveGM()) throw new Error("Cambió el Primary GM; la respuesta requiere revisión.");
  if (executeRoll) {
    await checkpoint("response-roll-intent");
    authority?.assert();
    const resolution = await resolverCompetencia({ actor, item: defenseItem,
      targetToken: { actor: initiatorActor }, paidConsumption: consumoMP,
      dharmaSpend, actionMode: declaredResponse?.mode ?? mode });
    defenderRoll = resolution?.resultadoCompetencia;
    if (isValidRollData(defenderRoll)) onRoll(rollToData(defenderRoll));
  }
  if (!isValidRollData(defenderRoll)) throw new Error("No se pudo consolidar la tirada de respuesta.");
  await checkpoint("response-roll", { roll: rollToData(defenderRoll) });
  if (!isPrimaryActiveGM()) throw new Error("Cambió el Primary GM; la respuesta requiere revisión.");
  if (!authorized?.useFinalized) {
    await finalizeResolvedCompetenciaUse(actor, defenseItem, defenderRoll, { specialContext });
  }
  pendingAction.responseCostTransactionId = consumoMP.transactionId;
  pendingAction.responseActivationTransactionId = transactionId;

  pendingAction.defenderRoll =
    rollToData(defenderRoll);

  pendingAction.defenseActionType =
    defenseItem.system?.actionType ?? null;

  pendingAction.defenseEffect =
    defenseItem.system?.effect ?? null;

  pendingAction.defenseType =
    defenseItem.system?.defenseType ?? "custom";

  pendingAction.defenseItemId =
    defenseItem.id;

  pendingAction.defenseItemName =
    defenseItem.name;

  if (!versioned) {
    pendingAction.responseItemId = defenseItem.id;
    pendingAction.responseItemName = defenseItem.name;
  }

  pendingAction.responseActionType =
    eligibility.metadata.actionType;

  pendingAction.responseEffect =
    defenseItem.system?.effect ?? "none";

  // Con reglas versionadas la declaración ya está persistida: consolidar sólo
  // agrega resultados.
  if (!versioned) pendingAction.responseResolutionResult = responseDefinition.resolutionResult;
  if (!versioned) pendingAction.responseDeclaration = {
    ...(declaredResponse ?? {}),
    itemUuid: defenseItem.uuid ?? null,
    itemId: defenseItem.id,
    actionType: eligibility.metadata.actionType,
    selectedCapability: eligibility.selectedCapability,
    responseDomain: eligibility.metadata.responseDomain,
    mode: eligibility.metadata.mode,
    capabilities: eligibility.metadata.capabilities,
    legacyMapped: eligibility.metadata.legacyMapped,
    declaredAt: declaredResponse?.declaredAt ?? Date.now()
  };

  pendingAction.responseDamage =
    getCanonicalDamageContext({
      sourceActor: actor,
      sourceItem: defenseItem,
      targetActor: initiatorActor,
      definition: responseDefinition,
      requiresOpposition: true,
      data: {
        declaredMode: declaredResponse?.mode ?? mode,
        costoTotal: responseCost.costoTotal,
        sourceTokenUuid: pendingAction.targetTokenUuid,
        targetTokenUuid: pendingAction.sourceTokenUuid
      }
    });

  pendingAction.shieldItemId =
    shieldValidation.shield?.item?.id ?? null;

  pendingAction.shieldItemUuid =
    shieldValidation.shield?.item?.uuid ?? null;

  pendingAction.shieldSlot =
    shieldValidation.shield?.slot ?? null;

  pendingAction.status =
    "resolving";

  pendingAction.resolutionTransactionId =
    transactionId ?? createOperationId("opposition.respond", pendingAction.id);

  pendingAction.updatedAt =
    Date.now();

  await persistPendingAction(pendingAction, authority?.guarded);
  broadcastPendingAction(pendingAction);
  await updateResolutionMessage(pendingAction, { authority });

  logger.info("OPPOSITION", "defense attached", {
    combatId: pendingAction.combatId,
    pendingActionId: pendingAction.id,
    transactionId: pendingAction.resolutionTransactionId,
    actionDomain: pendingAction.actionDomain,
    allowedResponses: pendingAction.allowedResponses,
    selectedCapability: pendingAction.responseDeclaration.selectedCapability,
    responseDomain: pendingAction.responseDeclaration.responseDomain
  });

  return await resolvePendingActionAuthoritative(
    pendingAction.id,
    {
      requestingUserId, deferPresentation: true, authority
    }
  );
  } finally {
    resolvingActions.delete(pendingAction.id);
    attachingDefenseActions.delete(pendingAction.id);
  }
}

function processAuthoritativeResponse(response) {
  if (!response.ok) {
    if (response.error) {
      ui.notifications.warn(response.error);
    }

    return null;
  }

  receivePendingActionSync(
    response.result?.pendingAction
  );

  if (response.result?.rejected) {
    ui.notifications.warn(response.result.humanReason);
    return null;
  }

  return response.result?.resolutionResult ?? null;
}

export async function attachDefenseRoll(pendingActionId, rollData = {}, options = {}) {
  const pendingAction =
    pendingActions.get(pendingActionId);

  if (!pendingAction) {
    throw new Error(`No existe pendingAction local: ${pendingActionId}`);
  }

  if (game.user?.isGM && isPrimaryActiveGM()) {
    const transactionId = options.transactionId ?? createOperationId(
      "opposition.respond",
      `${pendingActionId}:${rollData.itemId ?? "defense"}:${rollData.chatMessageId ?? rollData.total ?? "roll"}`
    );
    const result = await dispatchLocalOppositionCommand(
      "opposition.respond",
      transactionId,
      {
        pendingActionId,
        defenderActorUuid: pendingAction.targetActorUuid,
        defenseItemId: rollData.itemId,
        defenderRoll: rollData,
        specialContext: options.specialContext ?? null,
        consumeResponse: options.consumeResponse === true,
        executeRoll: options.executeRoll === true,
        dharmaSpend: options.dharmaSpend ?? null,
        selectedCapability: options.selectedCapability ?? null,
        mode: options.mode ?? null,
        transactionId,
        combatId: pendingAction.combatId ?? game.combat?.id ?? null
      }
    );
    receivePendingActionSync(result?.pendingAction);
    if (result?.rejected) {
      ui.notifications.warn(result.humanReason);
      return null;
    }
    return result?.resolutionResult ?? null;
  }

  const response =
    await requestPrimaryGM(
      "mtrolAttachDefenseRoll",
      {
        transactionId: options.transactionId ?? createOperationId(
          "opposition.respond",
          `${pendingActionId}:${rollData.itemId ?? "defense"}:${rollData.chatMessageId ?? rollData.total ?? "roll"}`
        ),
        pendingActionId,
        defenderActorUuid: pendingAction.targetActorUuid,
        defenseItemId: rollData.itemId,
        defenderRoll: rollToData(rollData),
        specialContext: options.specialContext ?? null,
        consumeResponse: options.consumeResponse === true,
        executeRoll: options.executeRoll === true,
        dharmaSpend: options.dharmaSpend ?? null,
        selectedCapability: options.selectedCapability ?? null,
        mode: options.mode ?? null
      }
    );

  if (options.executeRoll && !response.ok) throw Object.assign(new Error(response.error ?? "No se pudo confirmar la respuesta."), {
    reasonCode: response.reasonCode ?? "ACK_UNKNOWN"
  });
  return processAuthoritativeResponse(response);
}

async function selectPendingActionForDefense(pendingForActor = []) {
  if (pendingForActor.length <= 1) {
    return pendingForActor[0]?.id ?? null;
  }

  if (typeof Dialog !== "function") {
    throw new Error(
      "Hay varias acciones pendientes; debe indicarse cuál se está defendiendo."
    );
  }

  const options = pendingForActor
    .map(pendingAction => `
      <option value="${escapeHTML(pendingAction.id)}">
        ${escapeHTML(pendingAction.sourceActorName ?? "Atacante")} ·
        ${escapeHTML(pendingAction.sourceItemName ?? "Acción")} ·
        ${escapeHTML(pendingAction.attackerRoll?.total ?? "-")}
      </option>
    `)
    .join("");

  return new Promise(resolve => {
    let settled = false;

    const finish = value => {
      if (settled) return;
      settled = true;
      resolve(value || null);
    };

    new Dialog({
      title: "Seleccionar ataque a defender",
      content: `
        <form class="mtrol-defense-selection">
          <p>Hay varias acciones pendientes para este defensor.</p>
          <label>
            Ataque
            <select name="pendingActionId">${options}</select>
          </label>
        </form>
      `,
      buttons: {
        confirm: {
          label: "Defender",
          callback: html => {
            const selected =
              typeof html?.find === "function"
                ? html.find('[name="pendingActionId"]').val()
                : html?.querySelector?.('[name="pendingActionId"]')?.value;

            finish(selected);
          }
        },
        cancel: {
          label: "Cancelar",
          callback: () => finish(null)
        }
      },
      default: "confirm",
      close: () => finish(null)
    }).render(true);
  });
}

export async function attachDefenseRollForActor({
  actor,
  item,
  defenderRoll,
  pendingActionId = null,
  specialContext = null,
  consumeResponse = false,
  selectedCapability = null,
  mode = null,
  transactionId = null,
  executeRoll = false,
  dharmaSpend = null
} = {}) {
  if (!actor || !item || item.type !== "competencia") return null;

  let selectedPendingActionId =
    pendingActionId;

  if (!selectedPendingActionId) {
    const pendingForActor =
      await requestPendingActionsForActor(actor);

    selectedPendingActionId =
      await selectPendingActionForDefense(pendingForActor);
  }

  if (!selectedPendingActionId) return null;

  return attachDefenseRoll(
    selectedPendingActionId,
    {
      ...defenderRoll,
      itemId: item.id
    },
    { specialContext, consumeResponse, selectedCapability, mode, transactionId, executeRoll, dharmaSpend }
  );
}

async function completeOppositionTurn(pendingAction) {
  const waitsForManualDamage = pendingAction.winnerResolutionResult === "damage" &&
    pendingAction.damage?.available === true &&
    pendingAction.damage?.mode === "enabled" &&
    pendingAction.damage?.status === "available";
  const waitsForReactionMovement =
    pendingAction.reactionMovement?.status === "available";
  if (!waitsForManualDamage && !waitsForReactionMovement) {
    const sourceActor = pendingAction.sourceActorUuid
      ? await fromUuid(pendingAction.sourceActorUuid)
      : null;
    if (sourceActor) {
      try {
        await completeResolvedTurnAction(sourceActor, {
          resolutionId: pendingAction.id,
          completionId: `opposition:${pendingAction.id}`
        }, { combat: getRuntimeCombat(pendingAction.combatId) });
      } catch (error) {
        logger.error("TURN", "turn advance after opposition failed", { error });
      }
    }
  }
}

/**
 * Fija la variante del derecho y la fórmula vigente de la habilidad ganadora. Si
 * la habilidad ya no sirve, el derecho se conserva con esa variante: lanzarlo
 * falla sin efectos hasta que el GM la corrija.
 */
async function assignDamageVariant(pendingAction, entitlement) {
  const variant = damageVariantOf(pendingAction.responseDeclaration);
  entitlement.damageVariant = variant;
  try {
    const actor = await fromUuid(entitlement.sourceActorUuid);
    Object.assign(entitlement, resolveDamageRule(actor?.items?.get?.(entitlement.competenciaId), {
      declaredMode: entitlement.declaredMode ?? null, variant
    }));
  } catch (error) {
    entitlement.error = error.message;
    logger.warn("OPPOSITION", "damage formula unavailable when granting damage", {
      pendingActionId: pendingAction.id, variant, reasonCode: error.reasonCode ?? null, error: error.message
    });
  }
}

export async function resolvePendingActionAuthoritative(
  pendingActionId,
  {
    requestingUserId = game.user?.id,
    transactionId = null,
    deferPresentation = false,
    authority = null
  } = {}
) {
  if (!isPrimaryActiveGM()) {
    throw new Error("Solo el Primary GM puede resolver acciones pendientes.");
  }

  await ensurePendingActionCache();
  const pendingAction =
    pendingActions.get(pendingActionId);

  if (!pendingAction) {
    throw new Error(`No existe pendingAction: ${pendingActionId}`);
  }

  if (pendingAction.status === "resolved") {
    throw new Error("La acción pendiente ya fue resuelta.");
  }

  if (
    pendingAction.status !== "resolving" ||
    !pendingAction.attackerRoll ||
    !pendingAction.defenderRoll
  ) {
    throw new Error("La acción pendiente no está lista para resolver.");
  }

  const runtime = runtimeRepository.read(getRuntimeCombat(pendingAction.combatId));
  const responseReceipt = getReceiptFromRuntime(runtime, pendingAction.responseActivationTransactionId);
  const paidResponse = getReceiptFromRuntime(runtime, pendingAction.responseCostTransactionId)?.status === "completed" &&
    responseReceipt?.checkpoints?.["response-roll"] &&
    responseReceipt?.checkpoints?.["response-cost"]?.costTransactionId === pendingAction.responseCostTransactionId;
  if (!hasConsolidatedActivation(pendingAction, runtime) || !paidResponse ||
      !(responseReceipt.status === "completed" || (deferPresentation && responseReceipt.status === "applying"))) {
    throw new Error("La oposición no tiene una activación de respuesta válida para resolver.");
  }

  if (resolvingActions.has(pendingActionId)) {
    throw new Error("La acción pendiente ya está siendo resuelta.");
  }

  const versioned = usesDamageVariants(pendingAction);
  resolvingActions.add(pendingActionId);
  pendingAction.resolutionTransactionId = transactionId ??
    pendingAction.resolutionTransactionId ??
    createOperationId("opposition.resolve", pendingAction.id);

  try {
    const defenderActorForPermission =
      pendingAction.targetActorUuid
        ? await fromUuid(pendingAction.targetActorUuid)
        : null;

    if (!userCanControlActor(defenderActorForPermission, requestingUserId)) {
      throw new Error("El usuario no controla al actor defensor.");
    }
    authority?.assert();
  } catch (error) {
    resolvingActions.delete(pendingActionId);
    throw error;
  }

  let result =
    null;

  try {
    result =
      await resolveOpposedAction(pendingAction);

    pendingAction.result =
      result;

    if (
      (
        pendingAction.responseDeclaration?.selectedCapability === OPPOSITION_CAPABILITIES.DEFENSE ||
        (pendingAction.defenseActionType === "defense" &&
          pendingAction.responseDeclaration?.useResolution !== USE_RESOLUTIONS.BY_USE)
      ) &&
      pendingAction.defenseType === "shield" &&
      pendingAction.defenseEffect === "block" &&
      ["defender-higher", "tie-defender"].includes(result.reason)
    ) {
      const defenderActor =
        await fromUuid(pendingAction.targetActorUuid);

      const defenderToken =
        pendingAction.targetTokenUuid
          ? await fromUuid(pendingAction.targetTokenUuid)
          : null;

      pendingAction.shieldWear =
        await applyShieldWear({
          defenderActor,
          defenderToken,
          shieldItemId: pendingAction.shieldItemId,
          shieldItemUuid: pendingAction.shieldItemUuid,
          shieldSlot: pendingAction.shieldSlot,
          pendingAction,
          resolutionResult: result
        });
    }

    if (result.success && pendingAction.effect === "stunned") {
      await applyResolvedActionStateAuthoritative({
        combatId: pendingAction.combatId, pendingActionId,
        resolutionResult: result, requestingUserId
      });
    }

    if (!result.success && pendingAction.responseEffect === "stunned") {
      await applyResolvedActionStateAuthoritative({
        combatId: pendingAction.combatId, pendingActionId,
        resolutionResult: result, requestingUserId
      });
    }

    if (
      !result.success &&
      pendingAction.responseResolutionResult === "movement"
    ) {
      pendingAction.reactionMovement = {
        resolutionId: pendingAction.id,
        actorUuid: pendingAction.targetActorUuid,
        tokenUuid: pendingAction.targetTokenUuid,
        allowance: pendingAction.responseDeclaration?.selectedCapability === OPPOSITION_CAPABILITIES.DODGE
          ? 1
          : Math.max(0, Math.floor(Number(pendingAction.defenderRoll?.total ?? 0) / 10)),
        status: "available",
        grantedAt: Date.now()
      };
    }

    const winnerResolutionResult = result.success
      ? pendingAction.resolutionResult
      : pendingAction.responseResolutionResult ?? "defense";
    pendingAction.winnerResolutionResult = winnerResolutionResult;
    if (result.success && winnerResolutionResult === "movement") {
      const sourceActor = pendingAction.sourceActorUuid
        ? await fromUuid(pendingAction.sourceActorUuid)
        : null;
      const targetActor = pendingAction.targetActorUuid
        ? await fromUuid(pendingAction.targetActorUuid)
        : sourceActor;
      const applied = await applyCanonicalMovementGrantAuthoritative({
        sourceActorUuid: pendingAction.sourceActorUuid,
        targetActorUuid: targetActor?.uuid ?? pendingAction.sourceActorUuid,
        targetTokenUuid: pendingAction.targetTokenUuid ?? null,
        sourceItemUuid: sourceActor?.items?.get?.(pendingAction.sourceItemId)?.uuid ?? null,
        resolution: {
          finalResult: Number(pendingAction.attackerRoll?.total ?? 0),
          pifia: pendingAction.attackerRoll?.pifia === true,
          success: true
        },
        grantId: `movement:${pendingAction.id}`
      }, { requestingUserId: game.user.id });
      pendingAction.movementGrant = applied.movementGrant;
    }
    const entitlement = result.success ? pendingAction.damage : pendingAction.responseDamage;
    if (winnerResolutionResult === "damage" && entitlement?.available === true) {
      entitlement.id ??= `damage:${pendingAction.id}:${pendingAction.damageEntitlements.length + 1}`;
      entitlement.createdFromPendingActionId = pendingAction.id;
      entitlement.status = "available";
      entitlement.rolled = false;
      if (versioned) await assignDamageVariant(pendingAction, entitlement);
      pendingAction.damage = entitlement;
      pendingAction.damageEntitlements = [entitlement];
    } else {
      pendingAction.damage = normalizeDamageContext({ available: false });
      pendingAction.damageEntitlements = [];
    }
  } catch (error) {
    pendingAction.result =
      null;

    pendingAction.shieldWear =
      null;

    pendingAction.status =
      "cancelled";

    pendingAction.cancelledAt =
      Date.now();

    pendingAction.updatedAt =
      pendingAction.cancelledAt;

    pendingAction.cancellationReason =
      error.message;

    await persistPendingAction(pendingAction, authority?.guarded);
    broadcastPendingAction(pendingAction);
    await updateResolutionMessage(pendingAction);

    try {
      const defenderActor =
        pendingAction.targetActorUuid
          ? await fromUuid(pendingAction.targetActorUuid)
          : null;

      await createInvalidDefenseMessage(
        defenderActor,
        `La acción fue cancelada: ${error.message}`
      );
    } catch (messageError) {
      logger.error("OPPOSITION", "action cancellation notification failed", {
        error: messageError
      });
    } finally {
      resolvingActions.delete(pendingActionId);
    }

    throw error;
  }

  pendingAction.status =
    "resolved";

  pendingAction.resolvedAt =
    Date.now();

  pendingAction.updatedAt =
    pendingAction.resolvedAt;

  await persistPendingAction(pendingAction, authority?.guarded);
  broadcastPendingAction(pendingAction);

  try {
    if (!deferPresentation) await createResolutionMessage(
      pendingAction,
      result
    );
    await persistPendingAction(pendingAction, authority?.guarded);
  } catch (error) {
    logger.error("OPPOSITION", "resolved action presentation failed", { error });
  }

  broadcastPendingAction(pendingAction);

  logger.info("OPPOSITION", "opposed action resolved", {
    combatId: pendingAction.combatId,
    pendingActionId,
    transactionId: pendingAction.resolutionTransactionId,
    success: result.success === true,
    reason: result.reason
  });

  await completeOppositionTurn(pendingAction);

  resolvingActions.delete(pendingActionId);

  await persistPendingAction(pendingAction, authority?.guarded);

  return {
    pendingAction,
    resolutionResult: result
  };
}

export async function resolvePendingAction(pendingActionId) {
  const transactionId = createOperationId("opposition.resolve", pendingActionId);
  if (game.user?.isGM && isPrimaryActiveGM()) {
    const result = await dispatchLocalOppositionCommand(
      "opposition.resolve",
      transactionId,
      { pendingActionId, transactionId, combatId: game.combat?.id ?? null }
    );
    receivePendingActionSync(result?.pendingAction);
    return result?.resolutionResult ?? null;
  }

  const response =
    await requestPrimaryGM(
      "mtrolResolvePendingAction",
      {
        pendingActionId,
        transactionId
      }
    );

  return processAuthoritativeResponse(response);
}

export async function requestPendingActionsForActor(
  actorOrUuid,
  {
    requestingUserId = game.user?.id
  } = {}
) {
  const actorUuid =
    typeof actorOrUuid === "string"
      ? actorOrUuid
      : actorOrUuid?.uuid;

  if (!actorUuid) return [];

  if (game.user?.isGM) {
    await ensurePendingActionCache();
    const actor =
      typeof actorOrUuid === "string"
        ? await fromUuid(actorUuid)
        : actorOrUuid;

    if (!userCanControlActor(actor, requestingUserId)) {
      throw new Error("El usuario no controla al actor defensor.");
    }

    return getAvailableActionsForActor(actor);
  }

  const response =
    await requestPrimaryGM(
      "mtrolRequestPendingActionsForActor",
      {
        actorUuid
      }
    );

  if (!response.ok) return [];

  return (response.result?.pendingActions ?? [])
    .map(receivePendingActionSync)
    .filter(Boolean);
}

/**
 * FG-H12 — Decisión del Primary GM sobre una respuesta interrumpida. La primera
 * decisión persistida gana; repetirla devuelve la misma sin nuevos efectos.
 */
export async function decideResponseAttemptAuthoritative(pendingActionId, {
  decision,
  mpDecision = null,
  costTransactionId = null,
  generation = null,
  previousAuthorityStopped = false,
  reason = null,
  requestingUserId = game.user?.id
} = {}) {
  if (!isPrimaryActiveGM() || requestingUserId !== game.user?.id) {
    throw responseAttemptError("Sólo el Primary GM puede decidir sobre una respuesta interrumpida.", "NOT_PRIMARY_GM");
  }
  const authority = liveAuthorityScope();
  await ensurePendingActionCache();
  const pending = pendingActions.get(pendingActionId);
  if (!pending) throw responseAttemptError("No existe la oposición.", "NO_PENDING_ACTION");
  const combat = getRuntimeCombat(pending.combatId);
  const responder = pending.targetActorUuid ? await fromUuid(pending.targetActorUuid) : null;
  const decide = draft => {
    const target = draft.pendingActions[pendingActionId];
    const attempt = getOpenResponseAttempt(target, draft);
    const item = responder?.items?.get?.(attempt?.itemId) ?? null;
    return applyResponseDecision(draft, pendingActionId, {
      decision, mpDecision, costTransactionId, generation, previousAuthorityStopped, reason, userId: game.user.id,
      inFlight: isResponseInFlight(target, draft),
      externalCost: isCostExternal(target, draft),
      fallbackCost: item ? summarizeCost(calcularConsumoMP(responder, item)) : null
    });
  };
  // Una repetición se responde desde lo persistido, sin volver a escribir.
  const preview = decide(runtimeRepository.read(combat));
  const applied = preview.replayed ? preview
    : (await runtimeRepository.mutate(combat, decide, authority.guarded)).value;
  reloadPendingAction(pending);

  if (!applied.replayed) {
    broadcastPendingAction(pending);
    await updateResolutionMessage(pending, { authority });
    logger.info("RECOVERY", "interrupted response decided", {
      combatId: pending.combatId, pendingActionId, decision, outcome: applied.decision.outcome,
      classification: applied.decision.classification, generation: applied.decision.generation
    });
  }
  if (pending.status === "cancelled") {
    const source = pending.sourceActorUuid ? await fromUuid(pending.sourceActorUuid) : null;
    if (source) await closeDecidedTurn(() => completeResolvedTurnAction(source, {
      resolutionId: pending.id, completionId: `opposition-cancelled:${pending.id}`
    }, { combat: getRuntimeCombat(pending.combatId) }));
  } else if (applied.decision.outcome === "confirmed") {
    await closeDecidedTurn(() => completeOppositionTurn(pending));
  }
  const attempt = getAuthorizedResponseAttempt(pending);
  if (attempt?.durableRoll && pending.status === "waiting-defense") {
    await attachDefenseRollAuthoritative({
      pendingActionId, defenderActorUuid: pending.targetActorUuid, defenseItemId: attempt.itemId,
      defenderRoll: attempt.durableRoll, specialContext: attempt.specialContext,
      selectedCapability: attempt.selectedCapability, mode: attempt.mode,
      requestingUserId: game.user.id, transactionId: `opposition.response-resume:${pendingActionId}:g${attempt.generation}`
    });
  }
  return { decision: applied.decision, replayed: applied.replayed, pendingAction: serializePendingAction(pending) };
}

// La decisión ya es durable: un turno que no se pudo cerrar no la deshace.
async function closeDecidedTurn(close) {
  try { await close(); }
  catch (error) { logger.warn("TURN", "turn not advanced after response decision", { error: error.message }); }
}

export async function decideResponseAttempt(pendingActionId, options = {}) {
  if (!isPrimaryActiveGM()) {
    throw responseAttemptError("Sólo el Primary GM puede decidir sobre una respuesta interrumpida.", "NOT_PRIMARY_GM");
  }
  return dispatchLocalOppositionCommand(
    "opposition.response-decision",
    createOperationId("opposition.response-decision", `${pendingActionId}:g${options.generation ?? "current"}`),
    { ...options, pendingActionId, combatId: pendingActions.get(pendingActionId)?.combatId ?? game.combat?.id ?? null }
  );
}

async function onResponseDecisionClick(event) {
  event.preventDefault?.();
  const button = event.currentTarget;
  const { pendingActionId, decision, mpDecision, costTransactionId, generation, previousStopped } = button.dataset;
  button.disabled = true;
  try {
    await decideResponseAttempt(pendingActionId, {
      decision, mpDecision: mpDecision || null, costTransactionId: costTransactionId || null, generation: Number(generation),
      previousAuthorityStopped: previousStopped === "true"
    });
  } catch (error) {
    ui.notifications.warn(error.message);
  } finally {
    button.disabled = false;
  }
}

export async function clearPendingActionAuthoritative(
  pendingActionId,
  {
    requestingUserId = game.user?.id,
    reason = "cancelled",
    transactionId = null
  } = {}
) {
  if (!game.user?.isGM) {
    throw new Error("Solo el GM autoritativo puede limpiar acciones pendientes.");
  }

  const owner = findPendingActionCombat(pendingActionId);
  if (!owner) return false;
  await ensurePendingActionCache(owner.id);
  const pendingAction =
    pendingActions.get(pendingActionId);

  if (!pendingAction) return false;

  const sourceActor =
    pendingAction.sourceActorUuid
      ? await fromUuid(pendingAction.sourceActorUuid)
      : null;

  if (!userCanControlActor(sourceActor, requestingUserId)) {
    throw new Error("El usuario no puede cancelar esta acción.");
  }

  if (pendingAction.status === "resolving") {
    throw new Error("No se puede cancelar una acción que está resolviéndose.");
  }
  assertPendingActionCancellable(pendingActionId, requestingUserId);

  pendingAction.status =
    "cancelled";

  pendingAction.cancelledAt =
    Date.now();

  pendingAction.updatedAt =
    pendingAction.cancelledAt;

  pendingAction.cancellationReason =
    reason;

  pendingAction.cancelTransactionId = transactionId ??
    createOperationId("opposition.cancel", pendingAction.id);
  try {
    // Dentro de la cola: una respuesta pudo abrirse mientras se cancelaba.
    await persistPendingAction(pendingAction, {
      writeGuard: () => assertPendingActionCancellable(pendingActionId, requestingUserId)
    });
  } catch (error) {
    reloadPendingAction(pendingAction);
    throw error;
  }
  broadcastPendingAction(pendingAction);
  await updateResolutionMessage(pendingAction);

  if (sourceActor) {
    await completeResolvedTurnAction(sourceActor, {
      resolutionId: pendingAction.id,
      completionId: `opposition-cancelled:${pendingAction.id}`
    }, { combat: getRuntimeCombat(pendingAction.combatId) });
  }

  return true;
}

export async function clearPendingAction(pendingActionId, reason = "cancelled") {
  const transactionId = createOperationId("opposition.cancel", pendingActionId);
  if (game.user?.isGM && isPrimaryActiveGM()) {
    const result = await dispatchLocalOppositionCommand(
      "opposition.cancel",
      transactionId,
      { pendingActionId, reason, transactionId, combatId: getPendingActionCombatId(pendingActionId) }
    );
    if (result?.pendingAction) receivePendingActionSync(result.pendingAction);
    return true;
  }

  const response =
    await requestPrimaryGM(
      "mtrolClearPendingAction",
      {
        pendingActionId,
        reason,
        transactionId
      }
    );

  if (!response.ok) {
    if (response.error) ui.notifications.warn(response.error);
    return false;
  }

  if (response.result?.pendingAction) {
    receivePendingActionSync(
      response.result.pendingAction
    );
  }

  return true;
}

// R7: `{ authority }` (3.er argumento, desde el consumo de movimiento DND) se
// valida en cada frontera efectiva: PendingAction (también en cola), difusión,
// tarjeta y cierre de turno. Sin authority: contrato previo (comando
// opposition.reaction-complete).
export async function completeReactionMovementAuthoritative(
  pendingActionId,
  {
    actorUuid = null,
    tokenUuid = null,
    cost = 0,
    requestingUserId = game.user?.id,
    reason = "skipped"
  } = {},
  { authority = null } = {}
) {
  if (!game.user?.isGM) {
    throw new Error("Sólo el GM autoritativo puede cerrar el movimiento reactivo.");
  }
  await ensurePendingActionCache(assertReactionMovementOwned(pendingActionId).id);
  const pendingAction = pendingActions.get(pendingActionId);
  const movement = pendingAction?.reactionMovement;
  if (!pendingAction || pendingAction.status !== "resolved" || movement?.status !== "available") {
    throw new Error("El movimiento reactivo ya no está disponible.");
  }
  const actor = movement.actorUuid ? await fromUuid(movement.actorUuid) : null;
  if (!actor || !userCanControlActor(actor, requestingUserId)) {
    throw new Error("El usuario no controla al Actor que obtuvo la Esquiva.");
  }
  if (actorUuid && actor.uuid !== actorUuid) {
    throw new Error("El Actor no coincide con esta Esquiva.");
  }
  if (tokenUuid && movement.tokenUuid && tokenUuid !== movement.tokenUuid) {
    throw new Error("El Token no coincide con esta Esquiva.");
  }
  const spent = Math.max(0, Math.trunc(Number(cost) || 0));
  if (spent > Number(movement.allowance ?? 0)) {
    throw new Error("El movimiento supera el cuadro concedido por Esquiva.");
  }
  // R7: revalidar tras los awaits (cache, fromUuid) antes de tocar la vista local.
  authority?.assert();
  movement.status = spent > 0 ? "used" : "skipped";
  movement.spent = spent;
  movement.closedAt = Date.now();
  movement.reason = reason;
  pendingAction.updatedAt = movement.closedAt;
  const boundary = (label, write) => authority ? authoritativeWrite(authority, label, write) : write();
  try {
    await boundary("pendingAction:runtime", () => persistPendingAction(pendingAction, authority ? authority.guarded : {}));
  } catch (error) {
    // R7: rechazo (p. ej. en cola) ⇒ la vista local vuelve al estado persistido.
    if (authority && !authority.holds()) restorePendingActionFromRuntime(pendingAction.id, pendingAction.combatId ?? null);
    throw error;
  }
  await boundary("pendingAction:broadcast", () => broadcastPendingAction(pendingAction));
  await updateResolutionMessage(pendingAction, authority ? { authority } : undefined);

  const sourceActor = pendingAction.sourceActorUuid
    ? await fromUuid(pendingAction.sourceActorUuid)
    : null;
  if (sourceActor) {
    await boundary("turn:complete-resolved-action", () => completeResolvedTurnAction(sourceActor, {
      resolutionId: pendingAction.id,
      completionId: `reaction-movement:${pendingAction.id}`,
      // TURN-EXPIRED-01: si el turno ya cambió (p. ej. el GM lo pasó a mano), no se toca otro.
      requirePendingResolution: true
    }, { combat: getRuntimeCombat(pendingAction.combatId) }));
  }
  return { pendingAction, movement: foundry.utils.deepClone(movement) };
}

export async function completeReactionMovement(pendingActionId, options = {}) {
  const transactionId = options.transactionId ??
    createOperationId("opposition.reaction-complete", pendingActionId);
  if (game.user?.isGM && isPrimaryActiveGM()) {
    const result = await dispatchLocalOppositionCommand(
      "opposition.reaction-complete",
      transactionId,
      {
        pendingActionId,
        actorUuid: options.actorUuid ?? null,
        tokenUuid: options.tokenUuid ?? null,
        cost: options.cost ?? 0,
        reason: options.reason ?? "skipped",
        transactionId,
        combatId: getPendingActionCombatId(pendingActionId)
      }
    );
    if (result?.pendingAction) receivePendingActionSync(result.pendingAction);
    return result;
  }
  const response = await requestPrimaryGM("mtrolCompleteReactionMovement", {
    pendingActionId,
    actorUuid: options.actorUuid ?? null,
    tokenUuid: options.tokenUuid ?? null,
    cost: options.cost ?? 0,
    reason: options.reason ?? "skipped",
    transactionId
  });
  if (!response.ok) throw new Error(response.error ?? "No se pudo cerrar el movimiento reactivo.");
  if (response.result?.pendingAction) receivePendingActionSync(response.result.pendingAction);
  return response.result;
}

async function onReactionMovementClick(event) {
  const button = event.target.closest?.(`[data-action="${REACTION_MOVEMENT_ACTION}"]`);
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  button.disabled = true;
  try {
    await completeReactionMovement(button.dataset.pendingActionId, { reason: "skipped" });
  } catch (error) {
    ui.notifications.warn(error.message ?? "No se pudo omitir el movimiento reactivo.");
    button.disabled = false;
  }
}

export function registerOppositionChatHandler() {
  if (oppositionChatHandlerRegistered) return;
  oppositionChatHandlerRegistered = true;
  Hooks.on("renderChatMessage", (_message, html) => {
    const selector = `[data-action="${REACTION_MOVEMENT_ACTION}"]`;
    if (typeof html?.find === "function") {
      html.find(selector)
        .off("click.mtrolReactionMovement")
        .on("click.mtrolReactionMovement", onReactionMovementClick);
      return;
    }
    html?.querySelectorAll?.(selector).forEach(button => {
      button.removeEventListener("click", onReactionMovementClick);
      button.addEventListener("click", onReactionMovementClick);
    });
  });
  Hooks.on("renderChatMessage", (_message, html) => {
    const selector = `[data-action="${RESPONSE_DECISION_ACTION}"]`;
    const buttons = html?.querySelectorAll?.(selector) ?? html?.find?.(selector)?.toArray?.() ?? [];
    Array.from(buttons).forEach(button => {
      button.removeEventListener("click", onResponseDecisionClick);
      if (isPrimaryActiveGM()) button.addEventListener("click", onResponseDecisionClick);
      else button.remove();
    });
  });
}

export function listPendingActions() {
  return Array.from(pendingActions.values());
}

export function getPendingAction(pendingActionId) {
  return pendingActions.get(pendingActionId) ?? null;
}

// R7: acepta `{ authority }` (AuthorityScope) además de `assertAuthority` (R6).
export async function updateResolutionMessage(pendingAction, { assertAuthority = null, authority = null } = {}) {
  const scope = resolveAuthorityScope({ authority, assertAuthority });
  try { return await applyResolutionMessageUpdate(pendingAction, scope); }
  catch (error) {
    // R6: con autoridad caducada el fallo no se traga (detener el pase).
    scope?.assert();
    logger.warn("RECOVERY", "opposition presentation update failed", { pendingActionId: pendingAction?.id, error: error.message });
    return null;
  }
}

async function applyResolutionMessageUpdate(pendingAction, scope = null) {
  if (!pendingAction) return null;
  const messageId = pendingAction.resolutionMessageId ?? pendingAction.pendingMessageId;
  if (!messageId) return null;

  const message =
    game.messages?.get(messageId) ?? null;

  if (!message) return null;

  const chatRolls =
    await prepareResolutionChatRolls(
      pendingAction,
      pendingAction.result ?? {}
    );

  const write = () => message.update({
    content: buildResolutionContent(
      pendingAction,
      pendingAction.result,
      chatRolls.html
    ),
    rolls: chatRolls.rolls,
    flags: {
      ...(message.flags ?? {}),
      mtrol: {
        ...(message.flags?.mtrol ?? {}),
        pendingActionId: pendingAction.id,
        damageStatus: pendingAction.damage?.status ?? "unavailable",
        damageRolled: pendingAction.damage?.rolled === true
      }
    }
  });
  // Frontera efectiva tras el await de las tiradas; sin scope: contrato previo.
  return scope ? authoritativeWrite(scope, "chatMessage:update:resolution", write) : write();
}

async function createPendingActionAuthoritativeFacade(data = {}, options = {}) {
  const id = data.id ?? foundry.utils.randomID();
  const transactionId = options.transactionId ??
    createOperationId("opposition.create", id);
  const result = await dispatchLocalOppositionCommand(
    "opposition.create",
    transactionId,
    {
      pendingAction: { ...data, id },
      transactionId,
      combatId: data.combatId ?? game.combat?.id ?? null
    },
    options.requestingUserId ?? game.user?.id ?? null
  );
  return receivePendingActionSync(result?.pendingAction);
}

async function attachDefenseRollAuthoritativeFacade(data = {}) {
  const transactionId = data.transactionId ?? createOperationId(
    "opposition.respond",
    `${data.pendingActionId ?? "unknown"}:${data.defenseItemId ?? "defense"}:` +
    `${data.defenderRoll?.chatMessageId ?? data.defenderRoll?.total ?? foundry.utils.randomID()}`
  );
  const result = await dispatchLocalOppositionCommand(
    "opposition.respond",
    transactionId,
    { ...data, transactionId, combatId: data.combatId ?? game.combat?.id ?? null },
    data.requestingUserId ?? game.user?.id ?? null
  );
  const pendingAction = receivePendingActionSync(result?.pendingAction);
  return {
    pendingAction,
    resolutionResult: result?.resolutionResult ?? null
  };
}

async function resolvePendingActionAuthoritativeFacade(pendingActionId, options = {}) {
  const transactionId = options.transactionId ??
    createOperationId("opposition.resolve", pendingActionId);
  const result = await dispatchLocalOppositionCommand(
    "opposition.resolve",
    transactionId,
    {
      pendingActionId,
      transactionId,
      combatId: options.combatId ?? game.combat?.id ?? null
    },
    options.requestingUserId ?? game.user?.id ?? null
  );
  const pendingAction = receivePendingActionSync(result?.pendingAction);
  return {
    pendingAction,
    resolutionResult: result?.resolutionResult ?? null
  };
}

async function clearPendingActionAuthoritativeFacade(pendingActionId, options = {}) {
  const transactionId = options.transactionId ??
    createOperationId("opposition.cancel", pendingActionId);
  const result = await dispatchLocalOppositionCommand(
    "opposition.cancel",
    transactionId,
    {
      pendingActionId,
      reason: options.reason ?? "cancelled",
      transactionId,
      combatId: options.combatId ?? getPendingActionCombatId(pendingActionId)
    },
    options.requestingUserId ?? game.user?.id ?? null
  );
  if (result?.pendingAction) receivePendingActionSync(result.pendingAction);
  return true;
}

async function completeReactionMovementAuthoritativeFacade(pendingActionId, options = {}) {
  const transactionId = options.transactionId ??
    createOperationId("opposition.reaction-complete", pendingActionId);
  const result = await dispatchLocalOppositionCommand(
    "opposition.reaction-complete",
    transactionId,
    {
      pendingActionId,
      actorUuid: options.actorUuid ?? null,
      tokenUuid: options.tokenUuid ?? null,
      cost: options.cost ?? 0,
      reason: options.reason ?? "skipped",
      transactionId,
      combatId: options.combatId ?? getPendingActionCombatId(pendingActionId)
    },
    options.requestingUserId ?? game.user?.id ?? null
  );
  if (result?.pendingAction) receivePendingActionSync(result.pendingAction);
  return result;
}

export function installMtrolActionsApi() {
  game.mtrol = game.mtrol || {};
  game.mtrol.actions = {
    createPendingAction,
    createPendingActionAuthoritative: createPendingActionAuthoritativeFacade,
    createPendingActionFromCompetencia,
    createReadyDamageAction,
    createReadyDamageActionAuthoritative,
    createReadyDamageActionFromCompetencia,
    attachDefenseRoll,
    attachDefenseRollAuthoritative: attachDefenseRollAuthoritativeFacade,
    attachDefenseRollForActor,
    resolvePendingAction,
    resolvePendingActionAuthoritative: resolvePendingActionAuthoritativeFacade,
    requestPendingActionsForActor,
    getPendingOppositionForActor,
    getReactionMovementForActor,
    completeReactionMovement,
    completeReactionMovementAuthoritative: completeReactionMovementAuthoritativeFacade,
    decideResponseAttempt,
    clearPendingAction,
    clearPendingActionAuthoritative: clearPendingActionAuthoritativeFacade,
    listPendingActions,
    getPendingAction,
    serializePendingAction,
    receivePendingActionSync,
    receivePendingActionCleared
  };

  if (!pendingActionsCleanupTimer) {
    pendingActionsCleanupTimer =
      setInterval(
        () => cleanupExpiredPendingActions().catch(error =>
          logger.error("OPPOSITION", "pending action cleanup failed", {
            error: error.message
          })
        ),
        60 * 1000
      );
  }
}

configureActionDamageDependencies({
  broadcastPendingAction,
  getPendingAction,
  persistPendingActionRuntime,
  restorePendingActionFromRuntime,
  receivePendingActionSync,
  updateResolutionMessage,
  userCanControlActor,
  assertActivationConsolidated: pending => {
    if (!hasConsolidatedOpposition(pending, runtimeRepository.read(getRuntimeCombat(pending.combatId)))) {
      throw new Error("La oposición requiere consolidación o revisión del GM antes del daño.");
    }
  }
});

configureOppositionActionOperations({
  assertPendingActionCancellable,
  assertReactionMovementOwned,
  assertResponseGate: (pendingActionId, request) => assertResponseGate(getPendingAction(pendingActionId), request),
  attachDefenseRollAuthoritative,
  clearPendingActionAuthoritative,
  completeReactionMovementAuthoritative,
  createPendingActionAuthoritative,
  decideResponseAttemptAuthoritative,
  declareOppositionResponseAuthoritative,
  getPendingAction,
  getPendingActionCombatId,
  requestPendingActionsForActor,
  resolvePendingActionAuthoritative,
  serializePendingAction
});
