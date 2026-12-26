import {
  MTROL_GRANTED_MOVEMENT_FLAG,
  MTROL_PREPARATION_FLAG,
  MTROL_PREPARATION_MAX,
  MTROL_PREPARATION_RESERVATION_FLAG,
  MTROL_TURN_FLAG,
  MTROL_TURN_RESOLUTION_FLAG,
  classifyTurnAction,
  consumeOffensiveAction,
  consumeTurnForPreparation,
  createTurnState,
  grantExtraMovement,
  measureGridSpaces,
  movementFromFinalResult,
  movementRemaining,
  normalizeTurnState,
  sanitizePreparation,
  spendMovement
} from "./turn-state.js";

import {
  getActionCooldownStatus,
  markActionCooldownUsed
} from "../actions/action-cooldown-service.js";

export { getActionCooldownStatus as getItemCooldownStatus } from "../actions/action-cooldown-service.js";

import {
  assertActionUse,
  getActionUseReason,
  getContextualUse,
  resolveActionUse
} from "../actions/opposition-policy.js";

import {
  getPrimaryActiveGM,
  isPrimaryActiveGM,
  requestPrimaryGM
} from "../core/socket-requests.js";

import {
  findSpecialAbilitySlotForItem,
  MTROL_ORB_CONTEXTUAL_HANDLER,
  validateSpecialAbilityExecution
} from "./special-ability-service.js";

import {
  evaluateAttributeFollowUpTarget,
  getActorTurnToken,
  getEnemiesInAttackRange as resolveEnemiesInAttackRange,
  isAttributeFollowUpAttack,
  resolveAttributeMovementFollowUp,
  tokenDocument
} from "./follow-up-policy.js";

import { logger } from "../utils/logger.js";
import {
  authoritativeWrite,
  liveAuthorityScope,
  resolveAuthorityScope
} from "../runtime/authority-boundary.js";
import { traceMovement } from "./movement-trace.js";
import { persistedPoint } from "./token-position.js";
import { installCombatTracker } from "./turn-tracker-adapter.js";
import { advanceTurnOnce, clearTurnAdvanceLocks } from "./turn-advance-service.js";
import {
  readCombatantFlag,
  readTurnState,
  writeCombatantFlag,
  writeTurnState
} from "./turn-state-repository.js";
import {
  preUpdateActorDispatcher,
  preUpdateTokenDispatcher,
  updateActorDispatcher,
  updateItemDispatcher,
  updateTokenDispatcher
} from "../core/hook-dispatcher.js";

const localMovementReservations = new Map();
const localGrantedMovementReservations = new Map();
const movementWarningReceipts = new Map();
const preparationOperationLocks = new Set();
const PREPARATION_RESERVATION_TTL_MS = 120000;
const PREPARATION_LAST_CONSUMPTION_FLAG = "preparationLastConsumption";
const MOVEMENT_WARNING_DEDUP_MS = 750;
let actionIntegration = Object.freeze({
  getPendingOppositionForActor: () => null,
  getReactionMovementForActor: () => null,
  completeReactionMovementAuthoritative: async () => null
});
let movementTransactionIntegration = Object.freeze({
  execute: null,
  renounce: null
});

export function configureTurnActionIntegration(adapter = {}) {
  actionIntegration = Object.freeze({ ...actionIntegration, ...adapter });
  return actionIntegration;
}

export function configureMovementTransactionIntegration({ execute, renounce } = {}) {
  if (typeof execute !== "function" || typeof renounce !== "function") {
    throw new TypeError("La integración transaccional de movimiento requiere execute y renounce.");
  }
  movementTransactionIntegration = Object.freeze({ execute, renounce });
}

function requireMovementTransaction(operation) {
  const executor = movementTransactionIntegration[operation];
  if (typeof executor !== "function") {
    throw new Error("La integración transaccional de movimiento no fue configurada durante init.");
  }
  return executor;
}

function getUsers() {
  return Array.from(game.users ?? []);
}

function getUser(userId) {
  return game.users?.get?.(userId) ??
    getUsers().find(user => user.id === userId) ??
    null;
}

function userOwnsActor(actor, userId) {
  const user = getUser(userId);
  if (user?.isGM) return true;
  if (!actor || !user) return false;
  if (typeof actor.testUserPermission === "function") {
    return actor.testUserPermission(user, "OWNER");
  }
  return Number(actor.ownership?.[userId] ?? 0) >= 3;
}

function activeCombat(combat = game.combat) {
  return combat?.started || Number(combat?.round ?? 0) > 0 ? combat : null;
}

export function getTurnContext(combat = game.combat) {
  const current = activeCombat(combat);
  const combatant = current?.combatant ??
    current?.turns?.[Number(current?.turn ?? -1)] ??
    null;

  return {
    combat: current,
    combatId: current?.id ?? null,
    round: Number(current?.round ?? 0),
    turn: Number(current?.turn ?? -1),
    combatant,
    actor: combatant?.actor ?? null
  };
}

export function getCombatantForActor(actor, combat = game.combat) {
  if (!actor || !activeCombat(combat)) return null;
  const current = combat.combatant;
  if (current?.actor?.uuid === actor.uuid || current?.actor?.id === actor.id) return current;
  return Array.from(combat.combatants ?? combat.turns ?? []).find(combatant =>
    combatant?.actor?.uuid === actor.uuid || combatant?.actor?.id === actor.id
  ) ?? null;
}

function getCombatantForToken(tokenDocument, combat = game.combat) {
  const combatants = Array.from(combat?.combatants ?? combat?.turns ?? []);
  return combatants.find(combatant =>
    (tokenDocument?.id && combatant?.tokenId === tokenDocument.id) ||
    (tokenDocument?.uuid && combatant?.token?.uuid === tokenDocument.uuid)
  ) ?? getCombatantForActor(tokenDocument?.actor, combat);
}

export function getCombatantTurnState(combatant) {
  return readTurnState(combatant);
}

function isCurrentState(context, combatant, state) {
  return context.combatant?.id === combatant?.id &&
    state.combatId === context.combatId &&
    state.round === context.round &&
    state.turn === context.turn;
}

function actorFlag(actor, key) {
  return actor?.getFlag?.("mtrol", key) ?? actor?.flags?.mtrol?.[key] ?? null;
}

function combatantFlag(combatant, key) {
  return readCombatantFlag(combatant, key);
}

function getReactiveOpposition(actor) {
  if (!actor) return null;
  return actionIntegration.getPendingOppositionForActor(actor) ?? null;
}

function getReactionMovement(actor) {
  if (!actor) return null;
  return actionIntegration.getReactionMovementForActor(actor) ?? null;
}

function sameActor(actor, actorUuid) {
  return Boolean(actor && actorUuid && (actor.uuid === actorUuid || actor.id === actorUuid));
}

function isTransferableMovementBuff(item) {
  return item?.system?.categoria === "hechizo" &&
    item?.system?.rol === "mobility" &&
    item?.system?.actionType === "movement" &&
    item?.system?.effect === "buff";
}

function isGrantedMovementCurrent(movement, context = getTurnContext()) {
  return movement?.status === "available" &&
    movement.combatId === context.combatId &&
    Number(movement.round) === context.round &&
    Number(movement.turn) === context.turn &&
    movement.sourceCombatantId === context.combatant?.id &&
    Number(movement.remaining ?? 0) > 0;
}

function readMovementGrantLedger(combatant) {
  const stored = combatantFlag(combatant, MTROL_GRANTED_MOVEMENT_FLAG);
  if (!stored) return {};
  if (stored.version === 2 && stored.grants && typeof stored.grants === "object") {
    return { ...stored.grants };
  }
  return stored.id ? { [stored.id]: stored } : {};
}

async function writeMovementGrantLedger(combatant, grants) {
  const entries = Object.entries(grants ?? {}).filter(([, grant]) => grant?.id);
  return setGrantedMovement(combatant, entries.length
    ? { version: 2, grants: Object.fromEntries(entries) }
    : null);
}

function currentExternalGrants(actor = null, context = getTurnContext()) {
  return Object.values(readMovementGrantLedger(context.combatant))
    .filter(grant => grant.kind !== "self" && isGrantedMovementCurrent(grant, context))
    .filter(grant => !actor || sameActor(actor, grant.targetActorUuid))
    .sort((a, b) => Number(a.grantedAt ?? 0) - Number(b.grantedAt ?? 0) ||
      String(a.id).localeCompare(String(b.id)));
}

export function getGrantedMovement(actor = null, context = getTurnContext()) {
  const grants = currentExternalGrants(actor, context);
  if (!grants.length) return null;
  const targetActorUuid = actor?.uuid ?? grants[0].targetActorUuid;
  const selected = actor
    ? grants
    : grants.filter(grant => grant.targetActorUuid === targetActorUuid);
  return {
    id: selected.length === 1
      ? selected[0].id
      : `grant-bundle:${context.combatId}:${context.round}:${context.turn}:${targetActorUuid}`,
    grantIds: selected.map(grant => grant.id),
    targetActorUuid,
    targetTokenUuid: selected.every(grant => grant.targetTokenUuid === selected[0].targetTokenUuid)
      ? selected[0].targetTokenUuid
      : null,
    sourceCombatantId: context.combatant?.id,
    combatId: context.combatId,
    round: context.round,
    turn: context.turn,
    granted: selected.reduce((sum, grant) => sum + Number(grant.granted ?? 0), 0),
    remaining: selected.reduce((sum, grant) => sum + Number(grant.remaining ?? 0), 0),
    spent: selected.reduce((sum, grant) => sum + Number(grant.spent ?? 0), 0),
    status: "available"
  };
}

export function getEnemiesInAttackRange(actor, token = null, context = getTurnContext()) {
  return resolveEnemiesInAttackRange(actor, token, context);
}

export function getAvailableMovement(actor, token = null, {
  context = getTurnContext(),
  includeLocalReservation = false,
  includeGmBypass = false
} = {}) {
  if (includeGmBypass && game.user?.isGM) {
    return { kind: "gm", remaining: Infinity, state: null };
  }
  if (!context.combat) return { kind: "free", remaining: Infinity, state: null };
  const granted = getGrantedMovement(actor, context);
  if (granted && (!token || !granted.targetTokenUuid || granted.targetTokenUuid === tokenDocument(token)?.uuid)) {
    const state = includeLocalReservation
      ? localGrantedMovementReservations.get(granted.id) ?? granted
      : granted;
    return { kind: "granted", remaining: Math.max(0, Number(state.remaining ?? 0)), state };
  }
  const reaction = getReactionMovement(actor);
  if (reaction && (!token || !reaction.tokenUuid || reaction.tokenUuid === tokenDocument(token)?.uuid)) {
    return {
      kind: "reaction",
      remaining: Math.max(0, Number(reaction.remaining ?? reaction.allowance ?? 0)),
      state: reaction
    };
  }
  const combatant = getCombatantForActor(actor, context.combat);
  if (combatant?.id === context.combatant?.id) {
    const reservation = includeLocalReservation
      ? localMovementReservations.get(combatant.id)
      : null;
    const state = includeLocalReservation
      ? reservation?.state ?? reservation ?? getCombatantTurnState(combatant)
      : getCombatantTurnState(combatant);
    if (isCurrentState(context, combatant, state)) {
      return { kind: "turn", remaining: movementRemaining(state), state, combatant };
    }
    return { kind: "sync", remaining: 0, state, combatant };
  }
  return { kind: "none", remaining: 0, state: null };
}

async function setGrantedMovement(combatant, movement) {
  return writeCombatantFlag(combatant, MTROL_GRANTED_MOVEMENT_FLAG, movement);
}

export async function applyCanonicalMovementGrantAuthoritative({
  sourceActorUuid,
  targetActorUuid = null,
  targetTokenUuid = null,
  sourceItemUuid = null,
  resolution = {},
  grantId
} = {}, {
  requestingUserId = game.user?.id
} = {}) {
  if (!isPrimaryActiveGM()) throw new Error("La concesión de movimiento requiere al Primary GM.");
  const sourceActor = await resolveActorByUuid(sourceActorUuid);
  if (!sourceActor || !userOwnsActor(sourceActor, requestingUserId)) {
    throw new Error("El usuario no controla al Actor que concede movimiento.");
  }
  const context = getTurnContext();
  if (!context.combat || !sameActor(context.actor, sourceActorUuid)) {
    throw new Error("La concesión no pertenece al turno activo.");
  }
  const stableGrantId = String(grantId ?? "").trim();
  if (!stableGrantId) throw new Error("La concesión de movimiento requiere grantId estable.");
  const targetUuid = targetActorUuid ?? sourceActorUuid;
  const targetActor = await resolveActorByUuid(targetUuid);
  if (!targetActor) throw new Error("No se encontró el Actor destinatario del movimiento.");
  const ledger = readMovementGrantLedger(context.combatant);
  const existing = ledger[stableGrantId];
  if (existing) return { changed: false, movementGrant: { ...existing } };

  const granted = movementFromFinalResult(resolution);
  const self = sameActor(sourceActor, targetUuid);
  const record = {
    id: stableGrantId,
    grantId: stableGrantId,
    kind: self ? "self" : "target",
    sourceActorUuid: sourceActor.uuid,
    sourceCombatantId: context.combatant.id,
    targetActorUuid: targetActor.uuid,
    targetActorName: targetActor.name ?? "Actor",
    targetTokenUuid,
    sourceItemUuid,
    combatId: context.combatId,
    round: context.round,
    turn: context.turn,
    granted,
    remaining: granted,
    spent: 0,
    status: granted > 0 ? "available" : "empty",
    grantedAt: Date.now()
  };

  if (self) {
    const current = getCombatantTurnState(context.combatant);
    const next = grantExtraMovement(current, resolution, {
      fullAction: true,
      source: "movement-action"
    }).state;
    await writeTurnState(context.combatant, next);
  } else {
    const current = getCombatantTurnState(context.combatant);
    if (!current.actionConsumed) {
      await writeTurnState(context.combatant, { ...current, actionConsumed: true });
    }
  }

  ledger[stableGrantId] = record;
  await writeMovementGrantLedger(context.combatant, ledger);
  return { changed: true, movementGrant: { ...record } };
}

function warnMovementOnce(tokenDocument, userId, code, message) {
  const key = `${userId ?? ""}:${tokenDocument?.uuid ?? tokenDocument?.id ?? ""}:${code}`;
  const now = Date.now();
  const previous = Number(movementWarningReceipts.get(key) ?? 0);
  if (now - previous < MOVEMENT_WARNING_DEDUP_MS) return;
  movementWarningReceipts.set(key, now);
  ui.notifications.warn(message);
}

export function getTurnResolutionState(combatant = getTurnContext().combatant) {
  const value = combatantFlag(combatant, MTROL_TURN_RESOLUTION_FLAG);
  return value && typeof value === "object" ? value : null;
}

async function setTurnResolutionState(combatant, value) {
  return writeCombatantFlag(combatant, MTROL_TURN_RESOLUTION_FLAG, value);
}

async function advanceCurrentTurnOnce(context, {
  reason = "completed-action",
  completionId = null,
  authority = null,
  keepMarkIfSent = false
} = {}) {
  return advanceTurnOnce(context, { reason, completionId, authority, keepMarkIfSent });
}

// R7: scope autoritativo de las rutas de movimiento. Heredado (`{ authority }` o
// las formas R5/R6) o, en un punto de entrada sin contexto heredado, el Primary
// vigente (`liveAuthorityScope`, lanza si este cliente no es Primary). Nunca se
// escribe en silencio sin scope: cada frontera efectiva lo revalida.
function movementAuthority(options = {}) {
  return resolveAuthorityScope(options) ?? liveAuthorityScope();
}

export function getPreparation(actor) {
  return sanitizePreparation(actorFlag(actor, MTROL_PREPARATION_FLAG));
}

function getPreparationReservation(actor) {
  const reservation = actorFlag(actor, MTROL_PREPARATION_RESERVATION_FLAG);
  return reservation && typeof reservation === "object" ? reservation : null;
}

async function updatePreparationFlags(actor, changes) {
  const update = {};
  for (const [key, value] of Object.entries(changes)) {
    update[`flags.mtrol.${key}`] = value;
  }
  await actor.update(update);
}

export function getPrepareGuard(actor, userId = game.user?.id) {
  const context = getTurnContext();
  if (!context.combat || !context.combatant) {
    return { allowed: false, reason: "Prepararse sólo puede usarse durante un turno de combate." };
  }
  if (!userOwnsActor(actor, userId)) {
    return { allowed: false, reason: "El usuario no controla al Actor." };
  }
  if (context.actor?.uuid !== actor?.uuid && context.actor?.id !== actor?.id) {
    return { allowed: false, reason: "No es el turno de este personaje." };
  }
  const state = getCombatantTurnState(context.combatant);
  if (!isCurrentState(context, context.combatant, state)) {
    return { allowed: false, reason: "El estado del turno todavía se está sincronizando." };
  }
  if (state.actionConsumed) {
    return { allowed: false, reason: "La acción de este turno ya fue consumida." };
  }
  if (state.movementSpent > 0) {
    return { allowed: false, reason: "No puedes Prepararte después de haberte movido." };
  }
  if (getPreparation(actor) >= MTROL_PREPARATION_MAX) {
    return { allowed: false, reason: "La Preparación ya alcanzó su máximo de +5." };
  }
  if (getPreparationReservation(actor)) {
    return { allowed: false, reason: "La Preparación está siendo aplicada a una fórmula." };
  }
  return { allowed: true, reason: null };
}

export function canPrepare(actor, userId = game.user?.id) {
  return getPrepareGuard(actor, userId).allowed;
}

async function prepareAuthoritative({ actorUuid } = {}, {
  requestingUserId = game.user?.id
} = {}) {
  if (!game.user?.isGM) throw new Error("Prepararse requiere autoridad GM.");
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor) throw new Error("No se encontró el Actor.");
  const lockKey = actor.uuid;
  if (preparationOperationLocks.has(lockKey)) throw new Error("Prepararse ya está en curso.");
  preparationOperationLocks.add(lockKey);
  try {
    const guard = getPrepareGuard(actor, requestingUserId);
    if (!guard.allowed) throw new Error(guard.reason);
    const context = getTurnContext();
    const previous = getPreparation(actor);
    const next = sanitizePreparation(previous + 1);
    await updatePreparationFlags(actor, { [MTROL_PREPARATION_FLAG]: next });
    try {
      await writeTurnState(context.combatant,
        consumeTurnForPreparation(getCombatantTurnState(context.combatant)));
    } catch (error) {
      await updatePreparationFlags(actor, { [MTROL_PREPARATION_FLAG]: previous });
      throw error;
    }
    await advanceCurrentTurnOnce(context, {
      reason: "prepare",
      completionId: `prepare:${actor.uuid}:${context.round}:${context.turn}`
    });
    return { previous, value: next, combatId: context.combatId };
  } finally {
    preparationOperationLocks.delete(lockKey);
  }
}

export async function prepare(actor) {
  if (!actor) throw new Error("No se encontró el Actor.");
  if (game.user?.isGM && isPrimaryActiveGM()) {
    return prepareAuthoritative({ actorUuid: actor.uuid });
  }
  const response = await requestPrimaryGM("mtrolPrepareTurn", { actorUuid: actor.uuid });
  if (!response.ok) throw new Error(response.error ?? "No se pudo Preparar al personaje.");
  return response.result;
}

async function setPreparationAuthoritative({ actorUuid, value } = {}, {
  requestingUserId = game.user?.id
} = {}) {
  if (!game.user?.isGM || !getUser(requestingUserId)?.isGM) {
    throw new Error("Sólo el GM puede modificar Preparación manualmente.");
  }
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor) throw new Error("No se encontró el Actor.");
  const sanitized = sanitizePreparation(value);
  await updatePreparationFlags(actor, {
    [MTROL_PREPARATION_FLAG]: sanitized,
    [MTROL_PREPARATION_RESERVATION_FLAG]: null
  });
  return { value: sanitized };
}

export async function setPreparation(actor, value) {
  if (!actor) throw new Error("No se encontró el Actor.");
  if (game.user?.isGM && isPrimaryActiveGM()) {
    return setPreparationAuthoritative({ actorUuid: actor.uuid, value });
  }
  const response = await requestPrimaryGM("mtrolSetPreparation", { actorUuid: actor.uuid, value });
  if (!response.ok) throw new Error(response.error ?? "No se pudo modificar Preparación.");
  return response.result;
}

async function reservePreparationAuthoritative({ actorUuid, consumptionId } = {}, {
  requestingUserId = game.user?.id
} = {}) {
  if (!game.user?.isGM) throw new Error("Consumir Preparación requiere autoridad GM.");
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor || !userOwnsActor(actor, requestingUserId)) throw new Error("El usuario no controla al Actor.");
  const lockKey = actor.uuid;
  if (preparationOperationLocks.has(lockKey)) throw new Error("La Preparación ya está siendo modificada.");
  preparationOperationLocks.add(lockKey);
  try {
    const last = actorFlag(actor, PREPARATION_LAST_CONSUMPTION_FLAG);
    if (last?.id === consumptionId) return { bonus: 0, duplicate: true, consumptionId };
    const existing = getPreparationReservation(actor);
    if (existing) {
      const stale = Date.now() - Number(existing.createdAt ?? 0) > PREPARATION_RESERVATION_TTL_MS;
      if (!stale) throw new Error("La Preparación ya está reservada por otra fórmula.");
      await updatePreparationFlags(actor, {
        [MTROL_PREPARATION_FLAG]: 0,
        [MTROL_PREPARATION_RESERVATION_FLAG]: null,
        [PREPARATION_LAST_CONSUMPTION_FLAG]: {
          id: existing.id,
          value: sanitizePreparation(existing.value),
          completedAt: Date.now(),
          recoveredAsConsumed: true
        }
      });
      return { bonus: 0, duplicate: false, consumptionId: null };
    }
    const bonus = getPreparation(actor);
    if (bonus <= 0) return { bonus: 0, duplicate: false, consumptionId: null };
    const reservation = {
      id: String(consumptionId),
      value: bonus,
      createdAt: Date.now(),
      requestingUserId
    };
    await updatePreparationFlags(actor, {
      [MTROL_PREPARATION_RESERVATION_FLAG]: reservation
    });
    return { bonus, duplicate: false, consumptionId: reservation.id };
  } finally {
    preparationOperationLocks.delete(lockKey);
  }
}

async function completePreparationAuthoritative({ actorUuid, consumptionId } = {}, {
  requestingUserId = game.user?.id
} = {}) {
  if (!game.user?.isGM) throw new Error("Consumir Preparación requiere autoridad GM.");
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor || !userOwnsActor(actor, requestingUserId)) throw new Error("El usuario no controla al Actor.");
  const reservation = getPreparationReservation(actor);
  const last = actorFlag(actor, PREPARATION_LAST_CONSUMPTION_FLAG);
  if (!reservation) return { consumed: last?.id === consumptionId, value: 0 };
  if (reservation.id !== consumptionId) throw new Error("La reserva de Preparación no coincide con esta fórmula.");
  const value = sanitizePreparation(reservation.value);
  await updatePreparationFlags(actor, {
    [MTROL_PREPARATION_FLAG]: 0,
    [MTROL_PREPARATION_RESERVATION_FLAG]: null,
    [PREPARATION_LAST_CONSUMPTION_FLAG]: {
      id: reservation.id,
      value,
      completedAt: Date.now()
    }
  });
  return { consumed: true, value };
}

async function cancelPreparationReservationAuthoritative({ actorUuid, consumptionId } = {}, {
  requestingUserId = game.user?.id
} = {}) {
  if (!game.user?.isGM) throw new Error("Cancelar la reserva requiere autoridad GM.");
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor || !userOwnsActor(actor, requestingUserId)) throw new Error("El usuario no controla al Actor.");
  const reservation = getPreparationReservation(actor);
  if (!reservation || reservation.id !== consumptionId) return { cancelled: false };
  await updatePreparationFlags(actor, { [MTROL_PREPARATION_RESERVATION_FLAG]: null });
  return { cancelled: true };
}

function randomConsumptionId() {
  return globalThis.foundry?.utils?.randomID?.() ??
    globalThis.crypto?.randomUUID?.() ??
    `prep-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function requestPreparationOperation(action, authoritative, actor, payload = {}) {
  if (game.user?.isGM && isPrimaryActiveGM()) {
    return authoritative({ actorUuid: actor.uuid, ...payload });
  }
  const response = await requestPrimaryGM(action, { actorUuid: actor.uuid, ...payload });
  if (!response.ok) throw new Error(response.error ?? "No se pudo actualizar Preparación.");
  return response.result;
}

export async function consumePreparation(actor, executeFormula) {
  if (typeof executeFormula !== "function") throw new TypeError("La fórmula a ejecutar es obligatoria.");
  if (!getPrimaryActiveGM()) {
    if (getPreparation(actor) > 0) {
      throw new Error("Se requiere un GM conectado para aplicar Preparación.");
    }
    return { result: await executeFormula(0), preparationBonus: 0 };
  }
  const consumptionId = randomConsumptionId();
  const reservation = await requestPreparationOperation(
    "mtrolReservePreparation",
    reservePreparationAuthoritative,
    actor,
    { consumptionId }
  );
  const bonus = sanitizePreparation(reservation?.bonus);
  if (!reservation?.consumptionId) {
    return { result: await executeFormula(0), preparationBonus: 0 };
  }
  try {
    const result = await executeFormula(bonus);
    await requestPreparationOperation(
      "mtrolCompletePreparation",
      completePreparationAuthoritative,
      actor,
      { consumptionId }
    );
    return { result, preparationBonus: bonus };
  } catch (error) {
    try {
      await requestPreparationOperation(
        "mtrolCancelPreparationReservation",
        cancelPreparationReservationAuthoritative,
        actor,
        { consumptionId }
      );
    } catch (cancelError) {
      logger.error("TURN", "preparation reservation release failed", { error: cancelError });
    }
    throw error;
  }
}

export async function startCombatantTurnAuthoritative(combatant, context = getTurnContext()) {
  if (!game.user?.isGM || !combatant) return null;
  const state = createTurnState({
    combatId: context.combatId,
    round: context.round,
    turn: context.turn
  });
  localMovementReservations.delete(combatant.id);
  localGrantedMovementReservations.clear();
  await setGrantedMovement(combatant, null);
  await setTurnResolutionState(combatant, null);
  return writeTurnState(combatant, state);
}

export function getActionGuard(actor, item = null, {
  kindOverride = null, actionAttemptId = null, actionUse = {}
} = {}) {
  const context = getTurnContext();
  // Uso del turno propio de una habilidad `by-use`; nulo si tiene consecuencia única.
  const ownUse = item ? resolveActionUse({
    item, use: actionUse.use ?? getContextualUse(kindOverride), useResolution: actionUse.useResolution
  }) : null;
  const kind = ownUse?.kind ?? (["offensive", "movement"].includes(kindOverride)
    ? kindOverride
    : item ? classifyTurnAction(item, actionUse) : "normal");
  const unavailableUse = ownUse?.reasonCode === "ACTION_USE_NOT_AVAILABLE"
    ? { allowed: false, kind, reason: getActionUseReason(item, ownUse), reactive: false } : null;

  if (!context.combat && unavailableUse) return unavailableUse;
  if (!context.combat) return { allowed: true, kind, reason: null, reactive: false };

  const isActiveActor = context.actor?.uuid === actor?.uuid || context.actor?.id === actor?.id;
  const opposition = isActiveActor ? null : getReactiveOpposition(actor);
  const reactive = Boolean(opposition);

  if (!isActiveActor && !reactive) {
    return {
      allowed: false,
      kind,
      reason: "No es tu turno ni estás respondiendo una oposición.",
      reactive: false
    };
  }

  if (unavailableUse && !reactive) return unavailableUse;

  const cooldown = getItemCooldownStatus(item, context);
  if (!cooldown.available) {
    return {
      allowed: false,
      kind,
      reason: `En cooldown hasta la ronda ${cooldown.availableAtRound}.`,
      reactive,
      opposition
    };
  }

  if (reactive) {
    return { allowed: true, kind, reason: null, reactive: true, opposition };
  }

  const runtime = context.combat.getFlag?.("mtrol", "runtime") ?? context.combat.flags?.mtrol?.runtime ?? {};
  const reserved = Object.values(runtime.receipts ?? {}).some(receipt =>
    ["opposition.activation", "opposition.response-activation"].includes(receipt.command) && receipt.actorUuid === actor?.uuid &&
    receipt.transactionId !== actionAttemptId &&
    !["completed"].includes(receipt.status) &&
    !(receipt.status === "failed" && ["no-effects", "rolled-back"].includes(receipt.failureSafety))
  );
  const pendingMain = Object.values(runtime.pendingActions ?? {}).some(pending =>
    pending.sourceActorUuid === actor?.uuid && (!actionAttemptId || pending.activationTransactionId !== actionAttemptId) &&
    (["waiting-defense", "resolving", "recovery-required"].includes(pending.status) ||
      (pending.status === "resolved" && pending.damage?.available === true &&
        ["available", "rolling"].includes(pending.damage?.status)))
  );
  if (reserved || pendingMain) return {
    allowed: false, kind, reactive: false,
    reason: "La acción anterior todavía está pendiente o requiere revisión del GM."
  };

  const state = getCombatantTurnState(context.combatant);
  if (!isCurrentState(context, context.combatant, state)) {
    return { allowed: false, kind, reason: "El estado del turno todavía se está sincronizando." };
  }

  if (state.actionConsumed) {
    if (
      state.followUpAttackAvailable &&
      kind === "offensive" &&
      !state.followUpAttackConsumed &&
      isAttributeFollowUpAttack(item)
    ) {
      return {
        allowed: true,
        kind,
        reason: null,
        reactive: false,
        attributeFollowUp: true
      };
    }
    if (state.followUpAttackAvailable) {
      return {
        allowed: false,
        kind,
        reason: "El movimiento por atributo sólo habilita un ataque físico posterior.",
        reactive: false
      };
    }
    return { allowed: false, kind, reason: "La acción de este turno ya fue consumida." };
  }

  // Con más de un uso posible la acción se ofrece, pero hay que elegir antes de ejecutar.
  return {
    allowed: true, kind, reason: null, reactive: false,
    ...(ownUse?.reasonCode === "ACTION_USE_REQUIRED" ? { availableUses: ownUse.available } : {})
  };
}

export const canAct = actor => getActionGuard(actor).allowed;
export const canAttack = actor => getActionGuard(actor, { system: { actionType: "attack" } }).allowed;
export const canUseFullAction = actor => getActionGuard(actor, { system: { actionType: "movement" } }).allowed;
export const canUseMovementRoll = actor => getActionGuard(actor).allowed;

export function canMove(actor) {
  return getAvailableMovement(actor, null, {
    includeLocalReservation: true,
    includeGmBypass: true
  }).remaining > 0;
}

export function getAttributeFollowUpTargetGuard(actor, targetToken) {
  const context = getTurnContext();
  const state = getCombatantTurnState(context.combatant);
  return evaluateAttributeFollowUpTarget({ actor, targetToken, context, state });
}

const getItemCooldownStatus = (item, context = getTurnContext()) =>
  getActionCooldownStatus(item, context);

function resolveActorByUuid(actorUuid) {
  return fromUuid(actorUuid);
}

async function finalizeTurnUseAuthoritative({
  actorUuid,
  itemId,
  resolution,
  specialContext = null,
  pendingResolutionId = null,
  pendingResolutionIds = [],
  targetActorUuid = null,
  targetTokenUuid = null,
  actionAttemptId = null,
  actionUse = null
} = {}, {
  requestingUserId = game.user?.id,
  // Regla ya fijada por la autoridad; por socket sólo viaja el uso.
  useResolution = undefined
} = {}) {
  if (!game.user?.isGM) throw new Error("La operación de turno requiere autoridad GM.");
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor || !userOwnsActor(actor, requestingUserId)) throw new Error("El usuario no controla al Actor.");
  const item = actor.items?.get?.(itemId) ?? null;
  if (!item) throw new Error("No se encontró la acción usada.");

  // La modalidad elegida viaja en este mismo contexto sin slot: sólo con slot es una Habilidad Especial.
  const slotContext = (specialContext?.slot ?? null) === null ? null : specialContext;
  let kindOverride = null;
  if (slotContext) {
    validateSpecialAbilityExecution(actor, item, slotContext);
    kindOverride = slotContext.mode === "movement"
      ? "movement"
      : slotContext.mode === "attack" ? "offensive" : null;
  } else {
    const assignedSpecial = findSpecialAbilitySlotForItem(actor, item);
    if (assignedSpecial?.locked) throw new Error(`${assignedSpecial.label} está bloqueada.`);
    if (assignedSpecial?.handler === MTROL_ORB_CONTEXTUAL_HANDLER) {
      throw new Error(`${item.name} debe ejecutarse desde su slot de Habilidad Especial.`);
    }
  }

  const use = actionUse?.use ?? getContextualUse(kindOverride);
  const ownUse = resolveActionUse({ item, use, useResolution });
  if (!ownUse && !kindOverride && item.system?.resolutionResult === "movement") {
    kindOverride = "movement";
  }

  const guard = getActionGuard(actor, item, { kindOverride, actionAttemptId, actionUse: { use, useResolution } });
  if (!guard.allowed) throw new Error(guard.reason);
  if (!guard.reactive) assertActionUse(item, ownUse);

  const context = getTurnContext();
  await markActionCooldownUsed(item, context);

  if (guard.reactive || !context.combat) {
    return {
      kind: guard.kind,
      reactive: guard.reactive === true,
      resolutionId: guard.opposition?.id ?? null
    };
  }

  const combatant = context.combatant;
  const state = getCombatantTurnState(combatant);
  const resolutionIds = [pendingResolutionId, ...pendingResolutionIds]
    .filter(Boolean)
    .map(String)
    .filter((value, index, values) => values.indexOf(value) === index);
  if (guard.kind === "movement" && resolutionIds.length) {
    const next = consumeOffensiveAction(state);
    await writeTurnState(combatant, next);
    await setTurnResolutionState(combatant, {
      ids: resolutionIds,
      actorUuid: actor.uuid,
      itemUuid: item.uuid,
      combatId: context.combatId,
      round: context.round,
      turn: context.turn,
      pending: true
    });
    return { kind: guard.kind, state: next, deferredMovementGrant: true };
  }
  if (guard.kind === "movement") {
    const targetIsSelf = !isTransferableMovementBuff(item) ||
      !targetActorUuid || sameActor(actor, targetActorUuid);
    const grantedAmount = movementFromFinalResult(resolution);
    const movementSource = slotContext?.mode === "movement"
      ? "orb"
      : isTransferableMovementBuff(item) ? "spell" : "movement-action";
    const grantId = `movement:${pendingResolutionId ?? actionAttemptId ?? item.uuid}:${context.combatId}:${context.round}:${context.turn}`;
    const applied = await applyCanonicalMovementGrantAuthoritative({
      sourceActorUuid: actor.uuid,
      targetActorUuid: targetIsSelf ? actor.uuid : targetActorUuid,
      targetTokenUuid,
      sourceItemUuid: item.uuid,
      resolution,
      grantId
    }, { requestingUserId });
    const nextState = getCombatantTurnState(combatant);
    const ended = grantedAmount === 0;
    if (ended) await advanceCurrentTurnOnce(context, {
      reason: "movement-action-empty",
      completionId: `movement:${item.uuid}:${context.round}:${context.turn}`
    });
    return {
      kind: guard.kind,
      granted: grantedAmount,
      grantedTo: targetIsSelf ? actor.uuid : targetActorUuid,
      grantType: targetIsSelf ? "turn" : "granted",
      movementGrant: applied.movementGrant,
      state: nextState,
      ended
    };
  }

  if (guard.kind === "offensive" || guard.kind === "normal") {
    const next = consumeOffensiveAction(state);
    await writeTurnState(combatant, next);
    await setTurnResolutionState(combatant, resolutionIds.length
      ? {
          ids: resolutionIds,
          actorUuid: actor.uuid,
          itemUuid: item.uuid,
          combatId: context.combatId,
          round: context.round,
          turn: context.turn,
          pending: true
        }
      : null);
    return { kind: guard.kind, state: next };
  }

  return { kind: guard.kind, state };
}

export async function finalizeResolvedCompetenciaUse(actor, item, resolution, {
  specialContext = null,
  pendingResolutionId = null,
  pendingResolutionIds = [],
  targetActorUuid = null,
  targetTokenUuid = null,
  actionAttemptId = null,
  actionUse = null
} = {}) {
  if (!activeCombat()) return null;
  if (game.user?.isGM) {
    return finalizeTurnUseAuthoritative({
      actorUuid: actor.uuid,
      itemId: item.id,
      resolution,
      specialContext,
      pendingResolutionId,
      pendingResolutionIds,
      targetActorUuid,
      targetTokenUuid,
      actionAttemptId,
      actionUse
    }, { useResolution: actionUse?.useResolution });
  }
  const response = await requestPrimaryGM("mtrolFinalizeTurnUse", {
    actorUuid: actor.uuid,
    itemId: item.id,
    resolution: {
      finalResult: Number(resolution?.total ?? resolution?.finalResult ?? 0),
      pifia: resolution?.pifia === true,
      failed: resolution?.failed === true,
      success: resolution?.success
    },
    specialContext,
    pendingResolutionId,
    pendingResolutionIds,
    targetActorUuid,
    targetTokenUuid,
    ...(actionUse?.use ? { actionUse: { use: actionUse.use } } : {})
  });
  if (!response.ok) throw new Error(response.error ?? "No se pudo registrar la acción del turno.");
  return response.result;
}

async function completeResolvedTurnActionAuthoritative({
  actorUuid,
  resolutionId = null,
  completionId = null,
  requirePendingResolution = false
} = {}, {
  requestingUserId = game.user?.id,
  combat = game.combat,
  authority = null,
  keepMarkIfSent = false
} = {}) {
  if (!game.user?.isGM) throw new Error("Cerrar una acción requiere autoridad GM.");
  const boundary = (label, write) => authority ? authoritativeWrite(authority, label, write) : write();
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor || !userOwnsActor(actor, requestingUserId)) throw new Error("El usuario no controla al Actor.");
  const context = getTurnContext(combat);
  if (context.actor?.uuid !== actor.uuid && context.actor?.id !== actor.id) {
    return { advanced: false, duplicate: true, reason: "turn-already-changed" };
  }
  const state = getCombatantTurnState(context.combatant);
  if (!isCurrentState(context, context.combatant, state)) {
    throw new Error("El estado del turno todavía se está sincronizando.");
  }
  const pending = getTurnResolutionState(context.combatant);
  const pendingIds = Array.isArray(pending?.ids)
    ? pending.ids.map(String)
    : pending?.id ? [String(pending.id)] : [];
  // TURN-EXPIRED-01: un cierre tardío (oposición vencida) sólo vale si el turno actual
  // sigue esperando esa misma resolución; si no, el turno es otro y no se toca.
  if (requirePendingResolution === true &&
      !(pending?.pending && resolutionId && pendingIds.includes(String(resolutionId)))) {
    return { advanced: false, duplicate: true, reason: "resolution-not-pending" };
  }
  if (!state.actionConsumed) throw new Error("La acción todavía no fue consumida.");
  if (getGrantedMovement(null, context)) {
    return { advanced: false, duplicate: false, pending: true, reason: "granted-movement-pending" };
  }
  if (movementRemaining(state) > 0) {
    return { advanced: false, duplicate: false, pending: true, reason: "turn-movement-pending" };
  }
  if (pending?.pending && !resolutionId) throw new Error("La resolución de la acción todavía está pendiente.");
  if (pending?.pending && !pendingIds.includes(String(resolutionId))) {
    throw new Error("La resolución cerrada no coincide con la acción pendiente.");
  }
  const remainingIds = pendingIds.filter(id => id !== String(resolutionId));
  if (remainingIds.length > 0) {
    await boundary("turnResolution:setFlag",
      () => setTurnResolutionState(context.combatant, { ...pending, ids: remainingIds }));
    return { advanced: false, duplicate: false, pending: true, remainingIds };
  }
  await boundary("turnResolution:setFlag", () => setTurnResolutionState(context.combatant, null));
  return advanceCurrentTurnOnce(context, {
    reason: "resolved-action",
    completionId: completionId ?? resolutionId ?? `action:${actor.uuid}:${context.round}:${context.turn}`,
    authority,
    keepMarkIfSent
  });
}

// `internal` ({ authority, combat, keepMarkIfSent }) es del cierre por daño y
// nunca viaja por socket: con autoridad, la operación ya corre en el Primary GM.
export async function completeResolvedTurnAction(actor, options = {}, internal = {}) {
  // `combat: null`: el combate de la acción ya no existe; nunca se usa otro.
  const combat = internal.combat === undefined ? game.combat : internal.combat;
  if (!actor || !activeCombat(combat)) return null;
  if (internal.authority) {
    return completeResolvedTurnActionAuthoritative({ actorUuid: actor.uuid, ...options }, internal);
  }
  if (game.user?.isGM && isPrimaryActiveGM()) {
    return completeResolvedTurnActionAuthoritative({ actorUuid: actor.uuid, ...options }, { combat });
  }
  const response = await requestPrimaryGM("mtrolCompleteTurnAction", {
    actorUuid: actor.uuid,
    resolutionId: options.resolutionId ?? null,
    completionId: options.completionId ?? null,
    requirePendingResolution: options.requirePendingResolution === true
  });
  if (!response.ok) throw new Error(response.error ?? "No se pudo avanzar el turno.");
  return response.result;
}

async function grantMovementAuthoritative({ actorUuid, resolution } = {}, {
  requestingUserId = game.user?.id
} = {}) {
  if (!game.user?.isGM) throw new Error("La operación de movimiento requiere autoridad GM.");
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor || !userOwnsActor(actor, requestingUserId)) throw new Error("El usuario no controla al Actor.");
  const guard = getActionGuard(actor);
  if (!guard.allowed) throw new Error(guard.reason);
  const context = getTurnContext();
  const attributeMovementFollowUp = resolveAttributeMovementFollowUp(actor);
  const result = grantExtraMovement(getCombatantTurnState(context.combatant), resolution, {
    source: "attribute",
    attributeMovementFollowUp
  });
  const state = result.granted > 0
    ? result.state
    : {
        ...result.state,
        baseMovementRemaining: 0,
        extraMovementRemaining: 0,
        followUpAttackAvailable: false,
        followUpAttackConsumed: false
      };
  await writeTurnState(context.combatant, state);
  if (result.granted === 0) {
    const advance = await advanceCurrentTurnOnce(context, {
      reason: "attribute-movement-empty",
      completionId: `attribute:${actor.uuid}:${context.combatId}:${context.round}:${context.turn}`
    });
    return { ...result, state, attributeMovementFollowUp, ended: true, ...advance };
  }
  return { ...result, state, attributeMovementFollowUp, ended: false };
}

export async function grantMovementFromResolvedRoll(actor, resolution) {
  if (!activeCombat() || getTurnContext().actor?.uuid !== actor?.uuid) return null;
  if (game.user?.isGM) return grantMovementAuthoritative({ actorUuid: actor.uuid, resolution });
  const response = await requestPrimaryGM("mtrolGrantTurnMovement", {
    actorUuid: actor.uuid,
    resolution: {
      finalResult: Number(resolution?.total ?? resolution?.finalResult ?? 0),
      pifia: resolution?.pifia === true,
      failed: resolution?.failed === true,
      success: resolution?.success
    }
  });
  if (!response.ok) throw new Error(response.error ?? "No se pudo otorgar movimiento.");
  return response.result;
}

function movementCost(tokenDocument, changes = {}) {
  const grid = tokenDocument?.parent?.grid ?? globalThis.canvas?.scene?.grid ?? {};
  // R12: desde la posición persistida, no desde el valor animado.
  const origin = persistedPoint(tokenDocument);
  return measureGridSpaces({
    fromX: origin.x,
    fromY: origin.y,
    toX: changes.x ?? origin.x,
    toY: changes.y ?? origin.y,
    gridSize: grid.size ?? globalThis.canvas?.grid?.size ?? 1
  });
}

function movementCollides(tokenDocument, changes = {}) {
  const token = tokenDocument?.object;
  if (!token?.checkCollision || !token?.center) return false;
  // R12: origen y destino desde la posición persistida (x/y preparados están
  // animados). Con TokenDocument#getCenterPoint se calculan con datos explícitos;
  // sin él (dobles), se traslada el centro del objeto. El origin sólo se explicita
  // cuando lo animado difiere de lo persistido: si coinciden, el origen por
  // defecto de Foundry ya es el mismo punto.
  const persisted = persistedPoint(tokenDocument);
  const to = { x: Number(changes.x ?? persisted.x), y: Number(changes.y ?? persisted.y) };
  const animated = persisted.x !== Number(tokenDocument.x) || persisted.y !== Number(tokenDocument.y);
  let origin;
  let destination;
  if (typeof tokenDocument.getCenterPoint === "function") {
    const center = point => tokenDocument.getCenterPoint({ x: point.x, y: point.y });
    origin = center(persisted);
    destination = center(to);
    origin = { x: Number(origin.x), y: Number(origin.y) };
    destination = { x: Number(destination.x), y: Number(destination.y) };
  } else {
    origin = {
      x: Number(token.center.x) + persisted.x - Number(tokenDocument.x),
      y: Number(token.center.y) + persisted.y - Number(tokenDocument.y)
    };
    destination = { x: origin.x + to.x - persisted.x, y: origin.y + to.y - persisted.y };
  }
  const collisionOptions = animated ? { origin, type: "move", mode: "any" } : { type: "move", mode: "any" };
  try {
    return token.checkCollision(destination, collisionOptions) === true;
  } catch (error) {
    logger.warn("MOVEMENT", "Foundry movement collision check failed", { error });
    return false;
  }
}

export function validateTurnMovement(tokenDocument, changes, options = {}, userId = game.user?.id) {
  const contextAtEntry = getTurnContext();
  const origin = persistedPoint(tokenDocument);
  const entryState = getCombatantTurnState(contextAtEntry.combatant);
  traceMovement("MOVEMENT_PREUPDATE_ENTER", {
    userId, actorUuid: tokenDocument?.actor?.uuid, tokenUuid: tokenDocument?.uuid,
    originX: origin.x, originY: origin.y, preparedX: tokenDocument?.x, preparedY: tokenDocument?.y,
    destinationX: changes?.x ?? origin.x, destinationY: changes?.y ?? origin.y,
    baseBefore: entryState.baseMovementRemaining, extraBefore: entryState.extraMovementRemaining,
    movementSpentBefore: entryState.movementSpent,
    metadataFound: Boolean(options?.mtrolTurnMovement), internal: options?.mtrolMovementInternal === true
  });
  if (options?.mtrolMovementInternal === true && getUser(userId)?.isGM) {
    traceMovement("MOVEMENT_INTERNAL_UPDATE_IGNORED", {
      userId, tokenUuid: tokenDocument?.uuid, actorUuid: tokenDocument?.actor?.uuid,
      transactionId: options?.mtrolMovementTransactionId ?? null,
      reason: options?.mtrolMovementOperation ?? "authoritative-internal-update"
    });
    return true;
  }
  const cost = movementCost(tokenDocument, changes);
  if (cost <= 0) return true;
  if (getUser(userId)?.isGM) return true;

  if (movementCollides(tokenDocument, changes)) {
    warnMovementOnce(tokenDocument, userId, "collision", "El recorrido está bloqueado por una pared o columna.");
    return false;
  }

  const context = getTurnContext();
  if (!context.combat) return true;
  if (!userOwnsActor(tokenDocument?.actor, userId)) {
    warnMovementOnce(tokenDocument, userId, "wrong-owner", "El usuario no controla la ficha desplazada.");
    return false;
  }
  const available = getAvailableMovement(tokenDocument?.actor, tokenDocument, {
    context,
    includeLocalReservation: true
  });
  if (available.kind === "granted") {
    if (cost > available.remaining) {
      warnMovementOnce(tokenDocument, userId, "granted-insufficient",
        `Movimiento concedido insuficiente: quedan ${available.remaining} cuadro(s).`);
      return false;
    }
    localGrantedMovementReservations.set(available.state.id, {
      ...available.state,
      remaining: available.remaining - cost,
      spent: Number(available.state.spent ?? 0) + cost
    });
    options.mtrolGrantedMovement = {
      transactionId: `movement:${globalThis.foundry?.utils?.randomID?.() ?? crypto.randomUUID()}`,
      source: "GRANTED",
      id: available.state.id,
      combatId: context.combatId,
      sourceCombatantId: context.combatant?.id,
      round: context.round,
      turn: context.turn,
      actorUuid: tokenDocument.actor.uuid,
      tokenUuid: tokenDocument.uuid,
      from: { x: origin.x, y: origin.y },
      to: { x: Number(changes.x ?? origin.x), y: Number(changes.y ?? origin.y) },
      cost
    };
    return true;
  }
  if (available.kind === "reaction") {
    if (cost > available.remaining) {
      warnMovementOnce(tokenDocument, userId, "reaction-insufficient", "La Esquiva permite mover como máximo 1 cuadro.");
      return false;
    }
    options.mtrolReactionMovement = {
      transactionId: `movement:${globalThis.foundry?.utils?.randomID?.() ?? crypto.randomUUID()}`,
      source: "REACTION",
      combatId: context.combatId,
      pendingActionId: available.state.pendingActionId,
      actorUuid: tokenDocument.actor.uuid,
      tokenUuid: tokenDocument.uuid,
      from: { x: origin.x, y: origin.y },
      to: { x: Number(changes.x ?? origin.x), y: Number(changes.y ?? origin.y) },
      cost
    };
    return true;
  }
  if (available.kind === "sync") {
    warnMovementOnce(tokenDocument, userId, "turn-sync", "El movimiento del turno todavía se está sincronizando.");
    return false;
  }
  if (available.kind !== "turn") {
    warnMovementOnce(tokenDocument, userId, "wrong-actor", "Sólo puedes mover la ficha de tu turno activo.");
    return false;
  }
  const spent = spendMovement(available.state, cost);
  traceMovement("MOVEMENT_VALIDATE_RESULT", {
    userId, actorUuid: tokenDocument?.actor?.uuid, tokenUuid: tokenDocument?.uuid,
    allowed: spent.allowed, distance: cost,
    movementSource: available.state?.movementSource === "attribute" ? "ATTRIBUTE" : "TURN",
    available: available.remaining, reason: spent.allowed ? null : "MOVEMENT_INSUFFICIENT"
  });
  if (!spent.allowed) {
    logger.warnOnce("MOVEMENT", "movement validation rejected", {
      tokenUuid: tokenDocument?.uuid ?? null,
      userId,
      source: available.state?.movementSource === "attribute" ? "ATTRIBUTE" : "TURN",
      command: "movement.validate",
      cost,
      remaining: Number(available.remaining ?? 0),
      status: "rejected",
      reasonCode: "MOVEMENT_INSUFFICIENT"
    }, { key: `movement-validation:${tokenDocument?.uuid ?? "unknown"}:${userId}` });
    warnMovementOnce(tokenDocument, userId, "turn-insufficient",
      `Movimiento insuficiente: quedan ${available.remaining} cuadro(s).`);
    return false;
  }

  const movement = {
    transactionId: `movement:${globalThis.foundry?.utils?.randomID?.() ?? crypto.randomUUID()}`,
    source: available.state?.movementSource === "attribute" ? "ATTRIBUTE" : "TURN",
    combatId: context.combatId,
    combatantId: available.combatant.id,
    round: context.round,
    turn: context.turn,
    from: { x: origin.x, y: origin.y },
    to: { x: Number(changes.x ?? origin.x), y: Number(changes.y ?? origin.y) },
    cost
  };
  localMovementReservations.set(available.combatant.id, {
    state: spent.state,
    movement,
    tokenUuid: tokenDocument.uuid,
    userId
  });
  traceMovement("MOVEMENT_RESERVATION_CREATED", {
    transactionId: movement.transactionId, userId, actorUuid: tokenDocument.actor.uuid,
    tokenUuid: tokenDocument.uuid, reservationKey: available.combatant.id,
    originX: movement.from.x, originY: movement.from.y,
    destinationX: movement.to.x, destinationY: movement.to.y,
    distance: cost, round: context.round, turn: context.turn
  });
  options.mtrolTurnMovement = movement;
  traceMovement("MOVEMENT_METADATA_ATTACHED", {
    transactionId: movement.transactionId, userId, actorUuid: tokenDocument.actor.uuid,
    tokenUuid: tokenDocument.uuid, metadataFound: true, movement: { ...movement }
  });
  return true;
}

function getReservedTurnMovement(tokenDocument, changes = {}, userId = game.user?.id) {
  if (!Object.prototype.hasOwnProperty.call(changes ?? {}, "x") &&
      !Object.prototype.hasOwnProperty.call(changes ?? {}, "y")) return null;
  const context = getTurnContext();
  const combatant = getCombatantForToken(tokenDocument, context.combat);
  const reservation = combatant?.id ? localMovementReservations.get(combatant.id) : null;
  const movement = reservation?.movement;
  if (!movement || reservation.tokenUuid !== tokenDocument?.uuid || reservation.userId !== userId) return null;
  if (movement.combatId !== context.combatId || movement.combatantId !== combatant.id ||
      movement.round !== context.round || movement.turn !== context.turn) return null;
  const persisted = persistedPoint(tokenDocument);
  const destinationX = Number(changes.x ?? persisted.x);
  const destinationY = Number(changes.y ?? persisted.y);
  if (destinationX !== Number(movement.to?.x) || destinationY !== Number(movement.to?.y)) return null;
  return movement;
}

async function resolveAttributeMovementEndAuthoritative({
  context,
  actor,
  token,
  state,
  reason = "exhausted",
  authority = null
} = {}) {
  const closedMovement = {
    ...normalizeTurnState(state),
    baseMovementRemaining: 0,
    extraMovementRemaining: 0,
    followUpAttackAvailable: false
  };
  const canFollowUp = closedMovement.attributeMovementFollowUp === "attack-if-in-range" &&
    getEnemiesInAttackRange(actor, token, context).length > 0;
  if (canFollowUp) {
    const followUpState = {
      ...closedMovement,
      followUpAttackAvailable: true,
      followUpAttackConsumed: false
    };
    await authoritativeWrite(authority, "turnState:setFlag", () => writeTurnState(context.combatant, followUpState));
    return { advanced: false, followUpAttackAvailable: true, state: followUpState };
  }
  const persisted = await authoritativeWrite(authority, "turnState:setFlag",
    () => writeTurnState(context.combatant, closedMovement));
  const advance = await advanceCurrentTurnOnce(context, {
    reason: `attribute-movement-${reason}`,
    completionId: `attribute:${actor.uuid}:${context.combatId}:${context.round}:${context.turn}`,
    authority
  });
  return { ...advance, followUpAttackAvailable: false, state: persisted };
}

async function completeAttributeMovementAuthoritative({ actorUuid, tokenUuid = null } = {}, {
  requestingUserId = game.user?.id,
  ...authorityOptions
} = {}) {
  if (!game.user?.isGM) throw new Error("Cerrar movimiento por atributo requiere autoridad GM.");
  const authority = movementAuthority(authorityOptions);
  const actor = await resolveActorByUuid(actorUuid);
  if (!actor || !userOwnsActor(actor, requestingUserId)) {
    throw new Error("El usuario no controla al Actor.");
  }
  const context = getTurnContext();
  if (!sameActor(context.actor, actor.uuid)) {
    return { advanced: false, duplicate: true, reason: "turn-already-changed" };
  }
  const state = getCombatantTurnState(context.combatant);
  if (state.movementSource !== "attribute" || state.followUpAttackAvailable) {
    return { advanced: false, duplicate: true, reason: "attribute-movement-already-closed" };
  }
  const token = tokenUuid ? await fromUuid(tokenUuid) : getActorTurnToken(actor, context);
  return resolveAttributeMovementEndAuthoritative({
    context,
    actor,
    token,
    state,
    reason: "finished",
    authority
  });
}

export async function completeAttributeMovement(actor) {
  if (!actor || !activeCombat()) return null;
  const token = getActorTurnToken(actor);
  if (game.user?.isGM && isPrimaryActiveGM()) {
    return completeAttributeMovementAuthoritative({
      actorUuid: actor.uuid,
      tokenUuid: token?.uuid ?? null
    });
  }
  const response = await requestPrimaryGM("mtrolCompleteAttributeMovement", {
    actorUuid: actor.uuid,
    tokenUuid: token?.uuid ?? null
  });
  if (!response.ok) throw new Error(response.error ?? "No se pudo cerrar el movimiento por atributo.");
  return response.result;
}

async function commitTurnMovementAuthoritative({ tokenUuid, movement } = {}, {
  requestingUserId = game.user?.id,
  ...authorityOptions
} = {}) {
  if (!game.user?.isGM) throw new Error("La operación de movimiento requiere autoridad GM.");
  if (!movement || getUser(requestingUserId)?.isGM) return null;
  const authority = movementAuthority(authorityOptions);
  const tokenDocument = await fromUuid(tokenUuid);
  if (!tokenDocument || !userOwnsActor(tokenDocument.actor, requestingUserId)) {
    throw new Error("El usuario no controla el Token desplazado.");
  }
  const context = getTurnContext();
  const combatant = context.combat?.combatants?.get?.(movement.combatantId) ??
    Array.from(context.combat?.combatants ?? []).find(value => value.id === movement.combatantId);
  if (!combatant || combatant.actor?.uuid !== tokenDocument?.actor?.uuid ||
      movement.combatId !== context.combatId || movement.round !== context.round || movement.turn !== context.turn) {
    return null;
  }
  const before = getCombatantTurnState(combatant);
  traceMovement("MOVEMENT_SPEND_BEGIN", {
    transactionId: movement.transactionId, requestingUserId, actorUuid: tokenDocument.actor.uuid,
    tokenUuid, distance: movement.cost, source: movement.source,
    baseBefore: before.baseMovementRemaining, extraBefore: before.extraMovementRemaining,
    movementSpentBefore: before.movementSpent
  });
  const spent = spendMovement(before, movement.cost);
  if (!spent.allowed) throw new Error("El movimiento supera los cuadros restantes.");
  traceMovement("MOVEMENT_SPEND_RESULT", {
    transactionId: movement.transactionId, requestingUserId, actorUuid: tokenDocument.actor.uuid,
    tokenUuid, baseAfter: spent.state.baseMovementRemaining,
    extraAfter: spent.state.extraMovementRemaining,
    movementSpentAfter: spent.state.movementSpent
  });
  traceMovement("MOVEMENT_TURNSTATE_WRITE_BEGIN", {
    transactionId: movement.transactionId, requestingUserId, actorUuid: tokenDocument.actor.uuid,
    tokenUuid, baseAfter: spent.state.baseMovementRemaining,
    extraAfter: spent.state.extraMovementRemaining,
    movementSpentAfter: spent.state.movementSpent
  });
  // R7: frontera efectiva tras los awaits previos (fromUuid): un relevo durante
  // la resolución del Token no permite que el GM anterior persista el consumo.
  const persisted = await authoritativeWrite(authority, "turnState:setFlag",
    () => writeTurnState(combatant, spent.state));
  const readBack = getCombatantTurnState(combatant);
  traceMovement("MOVEMENT_TURNSTATE_WRITE_DONE", {
    transactionId: movement.transactionId, requestingUserId, actorUuid: tokenDocument.actor.uuid,
    tokenUuid, baseAfter: readBack.baseMovementRemaining,
    extraAfter: readBack.extraMovementRemaining,
    movementSpentAfter: readBack.movementSpent,
    roundTripMatches: readBack.baseMovementRemaining === persisted.baseMovementRemaining &&
      readBack.extraMovementRemaining === persisted.extraMovementRemaining &&
      readBack.movementSpent === persisted.movementSpent
  });
  if (persisted.actionConsumed && movementRemaining(persisted) === 0 && !getGrantedMovement(null, context)) {
    if (persisted.movementSource === "attribute") {
      return resolveAttributeMovementEndAuthoritative({
        context,
        actor: tokenDocument.actor,
        token: tokenDocument,
        state: persisted,
        reason: "exhausted",
        authority
      });
    }
    await advanceCurrentTurnOnce(context, {
      reason: "movement-exhausted",
      completionId: `movement:${tokenDocument.uuid}:${movement.round}:${movement.turn}`,
      authority
    });
  }
  return persisted;
}

async function commitGrantedMovementAuthoritative({ tokenUuid, movement } = {}, {
  requestingUserId = game.user?.id,
  ...authorityOptions
} = {}) {
  if (!game.user?.isGM) throw new Error("El movimiento concedido requiere autoridad GM.");
  if (!movement) return null;
  const authority = movementAuthority(authorityOptions);
  const tokenDocument = await fromUuid(tokenUuid);
  if (!tokenDocument || !userOwnsActor(tokenDocument.actor, requestingUserId)) {
    throw new Error("El usuario no controla el Token con movimiento concedido.");
  }
  const context = getTurnContext();
  const current = getGrantedMovement(tokenDocument.actor, context);
  if (!current || (current.id !== movement.id && !current.grantIds?.includes(movement.id)) ||
      movement.combatId !== context.combatId || movement.round !== context.round ||
      movement.turn !== context.turn || movement.sourceCombatantId !== context.combatant?.id) {
    throw new Error("La concesión de movimiento ya no está disponible.");
  }
  if (current.targetTokenUuid && current.targetTokenUuid !== tokenDocument.uuid) {
    throw new Error("El Token no coincide con la concesión de movimiento.");
  }
  const cost = Math.max(0, Math.trunc(Number(movement.cost) || 0));
  if (cost > Number(current.remaining ?? 0)) {
    throw new Error("El movimiento supera los cuadros concedidos restantes.");
  }
  const ledger = readMovementGrantLedger(context.combatant);
  let pendingCost = cost;
  for (const grant of currentExternalGrants(tokenDocument.actor, context)) {
    if (pendingCost <= 0) break;
    const spent = Math.min(Number(grant.remaining ?? 0), pendingCost);
    const remaining = Number(grant.remaining ?? 0) - spent;
    if (remaining > 0) {
      ledger[grant.id] = {
        ...grant,
        remaining,
        spent: Number(grant.spent ?? 0) + spent,
        status: "available",
        updatedAt: Date.now()
      };
    } else {
      delete ledger[grant.id];
    }
    pendingCost -= spent;
  }
  await authoritativeWrite(authority, "grantedMovement:setFlag",
    () => writeMovementGrantLedger(context.combatant, ledger));
  const next = getGrantedMovement(tokenDocument.actor, context);
  if (!getGrantedMovement(null, context)) {
    await advanceCurrentTurnOnce(context, {
      reason: "granted-movement-exhausted",
      completionId: current.id,
      authority
    });
  }
  return next ?? { ...current, remaining: 0, spent: Number(current.spent ?? 0) + cost, status: "used" };
}

export async function completeGrantedMovementAuthoritative({ movementId = null, reason = "skipped" } = {}, {
  requestingUserId = game.user?.id,
  ...authorityOptions
} = {}) {
  if (!game.user?.isGM) throw new Error("Cerrar movimiento concedido requiere autoridad GM.");
  const authority = movementAuthority(authorityOptions);
  const context = getTurnContext();
  const current = getGrantedMovement(null, context);
  if (!current || (movementId && current.id !== movementId)) {
    return { advanced: false, duplicate: true, reason: "grant-already-closed" };
  }
  const targetActor = await resolveActorByUuid(current.targetActorUuid);
  if (!getUser(requestingUserId)?.isGM && !userOwnsActor(targetActor, requestingUserId)) {
    throw new Error("Sólo el Actor autorizado o el GM pueden cerrar este movimiento.");
  }
  const ledger = readMovementGrantLedger(context.combatant);
  for (const grant of currentExternalGrants(null, context)) {
    delete ledger[grant.id];
  }
  await authoritativeWrite(authority, "grantedMovement:setFlag",
    () => writeMovementGrantLedger(context.combatant, ledger));
  localGrantedMovementReservations.delete(current.id);
  return advanceCurrentTurnOnce(context, {
    reason: `granted-movement-${reason}`,
    completionId: current.id,
    authority
  });
}

export async function ensureGrantedMovementAdvanceAuthoritative({ movementId, reason = "skipped" } = {}, options = {}) {
  if (!game.user?.isGM) throw new Error("El avance de movimiento concedido requiere autoridad GM.");
  if (!movementId) throw new Error("El cierre requiere movementId.");
  const authority = movementAuthority(options);
  const context = getTurnContext();
  return advanceCurrentTurnOnce(context, {
    reason: `granted-movement-${reason}`,
    completionId: movementId,
    authority
  });
}

export async function completeGrantedMovement(options = {}) {
  const current = getGrantedMovement();
  if (!current) return null;
  const transactionId = options.transactionId ?? `movement-renounce:${current.id}:${foundry.utils.randomID()}`;
  if (game.user?.isGM && isPrimaryActiveGM()) {
    return requireMovementTransaction("renounce")({
      transactionId,
      combatId: current.combatId,
      movementId: current.id,
      reason: options.reason ?? "skipped"
    }, { requestingUserId: game.user.id });
  }
  const response = await requestPrimaryGM("mtrolCompleteGrantedMovement", {
    transactionId,
    combatId: current.combatId,
    movementId: current.id,
    reason: options.reason ?? "skipped"
  });
  if (!response.ok || response.result?.commandResult?.ok === false) {
    throw new Error(response.error ?? response.result?.commandResult?.humanReason ?? "No se pudo cerrar el movimiento concedido.");
  }
  return response.result?.commandResult ?? response.result;
}

async function commitReactionMovementAuthoritative({ tokenUuid, movement } = {}, {
  requestingUserId = game.user?.id,
  ...authorityOptions
} = {}) {
  if (!game.user?.isGM) throw new Error("El movimiento reactivo requiere autoridad GM.");
  if (!movement) return null;
  const authority = movementAuthority(authorityOptions);
  const tokenDocument = await fromUuid(tokenUuid);
  if (!tokenDocument || !userOwnsActor(tokenDocument.actor, requestingUserId)) {
    throw new Error("El usuario no controla el Token desplazado.");
  }
  // R7: delegación al motor de acciones (CORE). Se revalida tras el fromUuid y el
  // scope viaja como `authority`: la escritura efectiva del PendingAction se
  // valida allí, dentro de la cola del runtime.
  return await authoritativeWrite(authority, "pendingAction:reaction-movement",
    () => actionIntegration.completeReactionMovementAuthoritative(
      movement.pendingActionId,
      {
        actorUuid: tokenDocument.actor.uuid,
        tokenUuid: tokenDocument.uuid,
        cost: movement.cost,
        requestingUserId,
        reason: "used"
      },
      { authority }
    )) ?? null;
}

export async function applyMovementConsumptionAuthoritative({
  tokenUuid,
  source,
  movement,
  transactionId = null
} = {}, { requestingUserId = game.user?.id, ...authorityOptions } = {}) {
  // R7: el scope se fija al entrar y viaja hasta cada frontera efectiva.
  const options = { requestingUserId, authority: movementAuthority(authorityOptions) };
  if (source === "GRANTED") return commitGrantedMovementAuthoritative({ tokenUuid, movement }, options);
  if (source === "REACTION") return commitReactionMovementAuthoritative({ tokenUuid, movement }, options);
  if (["TURN", "ATTRIBUTE"].includes(source)) {
    return commitTurnMovementAuthoritative({ tokenUuid, movement, transactionId }, options);
  }
  throw new Error(`Origen de movimiento no soportado: ${source}.`);
}

export async function commitTurnMovement(tokenDocument, options = {}, userId = game.user?.id, changes = {}) {
  const metadataFound = Boolean(options?.mtrolTurnMovement);
  const context = getTurnContext();
  const combatant = getCombatantForToken(tokenDocument, context.combat);
  const reservationFound = Boolean(combatant?.id && localMovementReservations.get(combatant.id));
  traceMovement("MOVEMENT_UPDATE_HOOK_ENTER", {
    transactionId: options?.mtrolTurnMovement?.transactionId ?? options?.mtrolMovementTransactionId ?? null,
    userId, actorUuid: tokenDocument?.actor?.uuid, tokenUuid: tokenDocument?.uuid,
    destinationX: changes?.x ?? tokenDocument?.x, destinationY: changes?.y ?? tokenDocument?.y,
    tokenLocalX: tokenDocument?.x, tokenLocalY: tokenDocument?.y,
    tokenDocumentX: tokenDocument?._source?.x ?? tokenDocument?.x,
    tokenDocumentY: tokenDocument?._source?.y ?? tokenDocument?.y,
    metadataFound, reservationFound, internal: options?.mtrolMovementInternal === true
  });
  if (options?.mtrolMovementInternal === true && getUser(userId)?.isGM) {
    traceMovement("MOVEMENT_INTERNAL_UPDATE_IGNORED", {
      transactionId: options?.mtrolMovementTransactionId ?? null, userId,
      actorUuid: tokenDocument?.actor?.uuid, tokenUuid: tokenDocument?.uuid,
      reason: options?.mtrolMovementOperation ?? "authoritative-internal-update"
    });
    return null;
  }
  const grantedMovement = options?.mtrolGrantedMovement;
  if (grantedMovement) {
    if (game.user?.isGM && isPrimaryActiveGM()) {
      return requireMovementTransaction("execute")({ tokenUuid: tokenDocument.uuid, movement: grantedMovement }, {
        requestingUserId: userId
      });
    }
    if (game.user?.id !== userId) return null;
    try {
      const response = await requestPrimaryGM("mtrolCommitGrantedMovement", {
        tokenUuid: tokenDocument.uuid,
        movement: grantedMovement
      }, { transactionId: grantedMovement.transactionId });
      if (!response.ok || response.result?.commandResult?.ok === false) {
        throw new Error(response.error ?? response.result?.commandResult?.humanReason ?? "No se pudo persistir el movimiento concedido.");
      }
      return response.result?.commandResult ?? response.result;
    } catch (error) {
      localGrantedMovementReservations.delete(grantedMovement.id);
      throw error;
    }
  }
  const reactionMovement = options?.mtrolReactionMovement;
  if (reactionMovement) {
    try {
      if (game.user?.isGM && isPrimaryActiveGM()) {
        return await requireMovementTransaction("execute")({ tokenUuid: tokenDocument.uuid, movement: reactionMovement }, {
          requestingUserId: userId
        });
      }
      if (game.user?.id !== userId) return null;
      const response = await requestPrimaryGM("mtrolCommitReactionMovement", {
        tokenUuid: tokenDocument.uuid,
        movement: reactionMovement
      }, { transactionId: reactionMovement.transactionId });
      if (!response.ok || response.result?.commandResult?.ok === false) {
        throw new Error(response.error ?? response.result?.commandResult?.humanReason ?? "No se pudo cerrar el movimiento reactivo.");
      }
      return response.result?.commandResult ?? response.result;
    } finally {
      localGrantedMovementReservations.delete(reactionMovement.id);
    }
  }
  if (!metadataFound) traceMovement("MOVEMENT_METADATA_MISSING", {
    userId, actorUuid: tokenDocument?.actor?.uuid, tokenUuid: tokenDocument?.uuid, reservationFound
  });
  const reservedMovement = metadataFound ? null : getReservedTurnMovement(tokenDocument, changes, userId);
  if (!metadataFound) traceMovement("MOVEMENT_RESERVATION_LOOKUP", {
    transactionId: reservedMovement?.transactionId ?? null, userId,
    actorUuid: tokenDocument?.actor?.uuid, tokenUuid: tokenDocument?.uuid,
    reservationKey: combatant?.id ?? null, found: Boolean(reservedMovement)
  });
  const movement = options?.mtrolTurnMovement ?? reservedMovement;
  if (!movement || getUser(userId)?.isGM) return null;
  try {
    if (game.user?.isGM && isPrimaryActiveGM()) {
      return await requireMovementTransaction("execute")({ tokenUuid: tokenDocument.uuid, movement }, {
        requestingUserId: userId
      });
    }
    if (game.user?.id !== userId) return null;
    traceMovement("MOVEMENT_SOCKET_SEND", {
      transactionId: movement.transactionId, userId, actorUuid: tokenDocument.actor?.uuid,
      tokenUuid: tokenDocument.uuid, originX: movement.from?.x, originY: movement.from?.y,
      destinationX: movement.to?.x, destinationY: movement.to?.y, distance: movement.cost
    });
    // R11 MOV-02: el envelope viaja con la identidad lógica del movimiento (la
    // misma que ejecuta el hook updateToken del Primary), no con un id aleatorio.
    const response = await requestPrimaryGM("mtrolCommitTurnMovement", {
      tokenUuid: tokenDocument.uuid,
      movement
    }, { transactionId: movement.transactionId });
    if (!response.ok || response.result?.commandResult?.ok === false) {
      throw new Error(response.error ?? response.result?.commandResult?.humanReason ?? "No se pudo persistir el movimiento.");
    }
    return response.result?.commandResult ?? response.result;
  } catch (error) {
    traceMovement("MOVEMENT_SOCKET_FAIL", {
      transactionId: movement.transactionId, userId, actorUuid: tokenDocument.actor?.uuid,
      tokenUuid: tokenDocument.uuid, failureReason: error?.reasonCode ?? error?.message ?? String(error)
    });
    throw error;
  } finally {
    localMovementReservations.delete(movement.combatantId);
  }
}

export function clearLocalMovementReservations() {
  localMovementReservations.clear();
  localGrantedMovementReservations.clear();
}

export async function endTurnAuthoritative({ combatId = null } = {}, {
  requestingUserId = game.user?.id
} = {}) {
  if (!game.user?.isGM) throw new Error("Sólo el GM puede avanzar el Combat.");
  const context = getTurnContext();
  if (!context.combat || (combatId && combatId !== context.combatId)) throw new Error("No hay un combate activo.");
  if (!getUser(requestingUserId)?.isGM && !userOwnsActor(context.actor, requestingUserId)) {
    throw new Error("Sólo puedes finalizar tu propio turno activo.");
  }
  if (getTurnResolutionState(context.combatant)?.pending) {
    throw new Error("La resolución de la acción todavía está pendiente.");
  }
  await setGrantedMovement(context.combatant, null);
  const receipt = await advanceCurrentTurnOnce(context, {
    reason: "manual-end",
    completionId: `manual:${context.combatId}:${context.round}:${context.turn}`
  });
  return { combatId: context.combatId, ...receipt };
}

export async function endTurn() {
  const context = getTurnContext();
  if (!context.combat) return null;
  if (game.user?.isGM && isPrimaryActiveGM()) return endTurnAuthoritative({ combatId: context.combatId });
  const response = await requestPrimaryGM("mtrolEndTurn", { combatId: context.combatId });
  if (!response.ok) throw new Error(response.error ?? "No se pudo finalizar el turno.");
  return response.result;
}

function emitSemanticEvent(name, context, combatant) {
  Hooks.callAll(`mtrol${name}`, {
    combat: context.combat,
    combatant,
    actor: combatant?.actor ?? null,
    round: context.round,
    turn: context.turn
  });
}

async function handleCombatTransition(combat, changes, options = {}) {
  if (!game.user?.isGM || !isPrimaryActiveGM()) return;
  // Sólo ronda o turno abren un turno. Elegir otro Combat cambia `active` en los
  // dos, y del que se deja Foundry no informa la posición previa.
  if (!("round" in changes) && !("turn" in changes)) return;
  const previous = options.mtrolPreviousCombat?.[combat.id] ?? {};
  const context = getTurnContext(combat);
  const oldTurn = Number(previous.turn ?? -1);
  const oldRound = Number(previous.round ?? 0);
  const oldCombatant = combat.turns?.[oldTurn] ?? null;
  const changedTurn = oldTurn !== context.turn || oldRound !== context.round;
  if (!changedTurn || !context.combatant) return;

  if (oldCombatant) emitSemanticEvent("TurnEnd", { ...context, round: oldRound, turn: oldTurn }, oldCombatant);
  if (oldRound > 0 && oldRound !== context.round) emitSemanticEvent("RoundEnd", { ...context, round: oldRound }, oldCombatant);
  if (oldRound !== context.round) emitSemanticEvent("RoundStart", context, context.combatant);
  await startCombatantTurnAuthoritative(context.combatant, context);
  emitSemanticEvent("TurnStart", context, context.combatant);
}

function installCombatTrackerButton(_app, html) {
  return installCombatTracker(_app, html, {
    getTurnContext,
    getCombatantTurnState,
    getGrantedMovement,
    getAvailableMovement,
    getItemCooldownStatus,
    getPreparation,
    setPreparation,
    sameActor,
    userCanControl: actor => game.user?.isGM || userOwnsActor(actor, game.user?.id),
    completeAttributeMovement,
    completeGrantedMovement,
    endTurn
  });
}

export function registerMtrolTurnHooks() {
  const refreshCombatTracker = () => ui.combat?.render?.({ force: true });
  Hooks.on("createCombat", combat => {
    Hooks.callAll("mtrolCombatCreated", { combat });
  });
  Hooks.on("preUpdateCombat", (combat, _changes, options) => {
    // Una operación puede tocar varios Combat con el mismo `options`: cada uno
    // guarda su posición previa por ID.
    options.mtrolPreviousCombat = {
      ...options.mtrolPreviousCombat,
      [combat.id]: { round: combat.round, turn: combat.turn }
    };
  });
  Hooks.on("updateCombat", (combat, changes, options) => {
    handleCombatTransition(combat, changes, options).catch(error =>
      logger.error("TURN", "combat transition synchronization failed", { error }));
  });
  Hooks.on("deleteCombat", combat => {
    localMovementReservations.clear();
    localGrantedMovementReservations.clear();
    movementWarningReceipts.clear();
    clearTurnAdvanceLocks();
    Hooks.callAll("mtrolCombatEnd", { combat });
  });
  preUpdateActorDispatcher.subscribe("turn.preparation-guard", (_actor, changes, _options, userId) => {
    const dottedKey = `flags.mtrol.${MTROL_PREPARATION_FLAG}`;
    const hasDotted = Object.prototype.hasOwnProperty.call(changes ?? {}, dottedKey);
    const hasNested = Object.prototype.hasOwnProperty.call(
      changes?.flags?.mtrol ?? {},
      MTROL_PREPARATION_FLAG
    );
    if (!hasDotted && !hasNested) return true;
    if (!getUser(userId)?.isGM) {
      ui.notifications.warn("Sólo el GM puede modificar Preparación manualmente.");
      return false;
    }
    if (hasDotted) changes[dottedKey] = sanitizePreparation(changes[dottedKey]);
    if (hasNested) {
      changes.flags.mtrol[MTROL_PREPARATION_FLAG] =
        sanitizePreparation(changes.flags.mtrol[MTROL_PREPARATION_FLAG]);
    }
    return true;
  }, { priority: 40, critical: true });
  updateActorDispatcher.subscribe("turn.preparation-render", (actor, changes) => {
    const dottedKey = `flags.mtrol.${MTROL_PREPARATION_FLAG}`;
    const preparationChanged = Object.prototype.hasOwnProperty.call(changes ?? {}, dottedKey) ||
      Object.prototype.hasOwnProperty.call(changes?.flags?.mtrol ?? {}, MTROL_PREPARATION_FLAG);
    if (preparationChanged && actor?.sheet?.rendered) actor.sheet.render(false);
    if (preparationChanged) refreshCombatTracker();
  }, { priority: 150, critical: false });
  Hooks.on("updateCombatant", (combatant, changes) => {
    const dottedKey = `flags.mtrol.${MTROL_TURN_FLAG}`;
    const turnStateChanged = Object.prototype.hasOwnProperty.call(changes ?? {}, dottedKey) ||
      Object.prototype.hasOwnProperty.call(changes?.flags?.mtrol ?? {}, MTROL_TURN_FLAG);
    if (turnStateChanged && combatant?.actor?.sheet?.rendered) {
      combatant.actor.sheet.render(false);
    }
    const grantedKey = `flags.mtrol.${MTROL_GRANTED_MOVEMENT_FLAG}`;
    const grantedChanged = Object.prototype.hasOwnProperty.call(changes ?? {}, grantedKey) ||
      Object.prototype.hasOwnProperty.call(changes?.flags?.mtrol ?? {}, MTROL_GRANTED_MOVEMENT_FLAG);
    if (turnStateChanged) localMovementReservations.delete(combatant.id);
    if (grantedChanged) localGrantedMovementReservations.clear();
    if (turnStateChanged || grantedChanged) refreshCombatTracker();
  });
  updateItemDispatcher.subscribe("turn.item-render", item => {
    if (item?.parent?.type === "personaje" || item?.parent?.type === "character") refreshCombatTracker();
  }, { priority: 150, critical: false });
  preUpdateTokenDispatcher.subscribe("turn.movement-guard", (token, changes, options, userId) =>
    validateTurnMovement(token, changes, options, userId), { priority: 20, critical: true });
  updateTokenDispatcher.subscribe("turn.movement-commit", (token, changes, options, userId) =>
    commitTurnMovement(token, options, userId, changes), { priority: 20, critical: true });
  Hooks.on("renderCombatTracker", installCombatTrackerButton);
}

export function installMtrolTurnApi() {
  game.mtrol = game.mtrol || {};
  game.mtrol.turns = {
    getTurnContext,
    getCombatantTurnState,
    getGrantedMovement,
    getAvailableMovement,
    getEnemiesInAttackRange,
    getAttributeFollowUpTargetGuard,
    canAct,
    canMove,
    canAttack,
    canUseMovementRoll,
    canUseFullAction,
    getActionGuard,
    getItemCooldownStatus,
    getPreparation,
    getPrepareGuard,
    canPrepare,
    prepare,
    setPreparation,
    consumePreparation,
    completeResolvedTurnAction,
    grantMovementFromResolvedRoll,
    completeAttributeMovement,
    completeGrantedMovement,
    endTurn
  };
}

export async function reconcileActiveTurn() {
  if (!game.user?.isGM || !isPrimaryActiveGM()) return null;
  const context = getTurnContext();
  if (!context.combatant) return null;
  const state = getCombatantTurnState(context.combatant);
  if (isCurrentState(context, context.combatant, state)) return state;
  return startCombatantTurnAuthoritative(context.combatant, context);
}

export const turnSocketOperations = {
  prepareAuthoritative,
  setPreparationAuthoritative,
  reservePreparationAuthoritative,
  completePreparationAuthoritative,
  completeResolvedTurnActionAuthoritative,
  cancelPreparationReservationAuthoritative,
  finalizeTurnUseAuthoritative,
  grantMovementAuthoritative,
  commitTurnMovementAuthoritative,
  completeAttributeMovementAuthoritative,
  commitGrantedMovementAuthoritative,
  completeGrantedMovementAuthoritative,
  commitReactionMovementAuthoritative,
  endTurnAuthoritative
};
