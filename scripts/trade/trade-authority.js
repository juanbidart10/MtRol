import {
  analyzeItemQuantity,
  getItemQuantity,
  isItemActuallyEquipped,
  isMtrolObject,
  normalizeEquippedFlag
} from "../items/item-invariants.js";

import {
  getPrimaryActiveGM,
  isPrimaryActiveGM
} from "../core/socket-requests.js";
import { authorityService } from "../core/authority-service.js";
import { AuthorityScope, isAuthorityLoss, liveAuthorityScope } from "../runtime/authority-boundary.js";
import { logger } from "../utils/logger.js";

import {
  TradeSessionStore
} from "./trade-session-service.js";
import {
  tradeRuntimeRepository,
  sharedReservationLedger
} from "./trade-runtime-repository.js";
import { configureTradeReservationBoundary } from "./trade-reservation-boundary.js";

import {
  buildPublicTradeItemSnapshot
} from "./trade-item-presentation.js";

import {
  buildGMTradeView,
  buildPublicTradeSessionView
} from "./trade-view-model.js";

import {
  assertExecutionCorrespondence,
  EXECUTION_RESERVATION_STATES,
  findBegunExecution,
  insufficientEvidence,
  isInventoryDiscrepancy,
  terminalEvidence,
  TRADE_EVIDENCE_INSUFFICIENT,
  TRADE_RESERVATION_MISMATCH
} from "./trade-execution-correspondence.js";

import {
  prepareTradeTransferPlan,
  TRADE_EVIDENCE_CHANGED,
  tradeTransferCoordinator
} from "./trade-transfer-service.js";

import {
  describeClosingWrite,
  diagnoseTradeSession,
  evidenceChanged,
  findEvidenceChange,
  findFinalState,
  hasPendingFullDelivery,
  isTradeUnderReview,
  listTradesUnderReview,
  readTradeEvidence,
  RECOVERY_VERDICTS
} from "./trade-recovery-diagnosis.js";

import {
  tradeMovementLocks,
  validateTradeTokenProximity
} from "./trade-proximity-service.js";

import {
  tradeAuditService
} from "./trade-audit-service.js";

import {
  buildGMTradeMonitorView,
  buildTradeRecoveryList,
  buildTradeRecoveryReport,
  buildTradeRecoveryView
} from "./trade-gm-view-model.js";

const LOCAL_AUTHORITY_EPOCH =
  globalThis.foundry?.utils?.randomID?.() ?? crypto.randomUUID();

async function resolveTradeItem(reference = {}) {
  const actor = reference.actorUuid
    ? await fromUuid(String(reference.actorUuid))
    : null;
  if (!actor) throw new Error("No se encontró el Actor de la reserva.");

  let item = null;
  if (reference.itemUuid) item = await fromUuid(String(reference.itemUuid));
  if (!item && reference.itemId) item = actor.items?.get?.(String(reference.itemId)) ?? null;
  if (!item) throw new Error("No se encontró el Item de la reserva.");

  if (reference.itemId && String(item.id) !== String(reference.itemId)) {
    throw new Error("itemId no corresponde al Item UUID ofrecido.");
  }

  const parentUuid = String(item.parent?.uuid ?? item.actor?.uuid ?? "");
  if (parentUuid !== String(actor.uuid)) {
    throw new Error("El Item no pertenece al Actor participante.");
  }

  return { actor, item };
}

async function resolveRealTradeQuantity(reference) {
  const { item } = await resolveTradeItem(reference);
  return getItemQuantity(item);
}

async function resolveOfferTradeItem(reference) {
  const { actor, item } = await resolveTradeItem(reference);
  if (!isMtrolObject(item)) {
    throw new Error("Sólo los Items de inventario MTROL pueden ofrecerse.");
  }
  if (isItemActuallyEquipped(actor, item) || normalizeEquippedFlag(item.system?.equipado)) {
    throw new Error("El Item está equipado y debe desequiparse manualmente antes de ofrecerlo.");
  }

  const quantityAnalysis = analyzeItemQuantity(item);
  if (!quantityAnalysis.valid || !Number.isInteger(quantityAnalysis.effectiveValue)) {
    throw new Error("El Item no admite una cantidad comerciable válida.");
  }
  if (quantityAnalysis.effectiveValue <= 0) {
    throw new Error("El Item no tiene cantidad disponible para comerciar.");
  }

  return {
    realQuantity: quantityAnalysis.effectiveValue,
    itemUuid: item.uuid,
    itemId: item.id,
    publicSnapshot: buildPublicTradeItemSnapshot(item, reference.quantity)
  };
}

export const tradeSessionStore = new TradeSessionStore({
  resolveRealQuantity: resolveRealTradeQuantity,
  resolveOfferItem: resolveOfferTradeItem,
  repository: tradeRuntimeRepository,
  reservationLedger: sharedReservationLedger,
  authorityService
});

sharedReservationLedger.setAuthorityService(authorityService);

configureTradeReservationBoundary({
  getGlobalReservedQuantity: (actorUuid, itemReference) =>
    sharedReservationLedger.reservedQuantity(actorUuid, itemReference?.itemUuid ?? itemReference?.itemId),
  isAuthorizedReservationOwnerDelete: (actorUuid, itemReference, options) =>
    sharedReservationLedger.consumeReservationOwnerDeleteAuthorization(
      options?.mtrolReservationOwnerDeleteToken,
      { actorUuid, itemUuid: itemReference?.itemUuid ?? itemReference?.itemId }
    )
});

function requirePrimaryGM() {
  if (!authorityService.isPrimaryGM()) {
    throw new Error("La operación de comercio requiere al GM primario.");
  }
  return game.user;
}

// TRADE-AUTH-01: scope de la entrada, capturado antes de cualquier espera. Con
// uno heredado (comando) se conserva: nunca se renueva a mitad de la operación.
function enterAuthority(authority = null) {
  requirePrimaryGM();
  return authority instanceof AuthorityScope ? authority : liveAuthorityScope();
}

// Época cuyo pase de recovery terminó y dejó su marcador durable. Un pase en
// curso, interrumpido o con fallos reintentables no la consume.
let recoveredGeneration = null;
let recoveryInProgress = null; // { generation, pass, manual }

// Sólo una decisión humana los resuelve: repetir el pase no aporta nada.
const REVIEW_REASONS = Object.freeze([
  TRADE_RESERVATION_MISMATCH, TRADE_EVIDENCE_INSUFFICIENT, "TRADE_STATE_AMBIGUOUS", "RESERVATION_DELETE_OWNER_MISMATCH"
]);

// Ejecuciones vivas de este cliente (executionId → scope). El recovery no toca
// una cuyo scope sigue vigente: la cierra la propia operación.
const liveExecutionScopes = new Map();

function requireUser(userId) {
  const user = game.users?.get?.(String(userId ?? "")) ?? null;
  if (!user) throw new Error("El usuario participante no existe.");
  if (user.isGM) throw new Error("El GM observa comercios, pero no participa en ellos.");
  if (!user.active) throw new Error("El usuario participante no está conectado.");
  return user;
}

async function requireOwnedActor(actorUuid, user) {
  const actor = actorUuid ? await fromUuid(String(actorUuid)) : null;
  if (!actor) throw new Error("El Actor participante no existe.");
  try {
    authorityService.assertActorOwnership(actor, user);
  } catch (_error) {
    throw new Error("El usuario no posee OWNER sobre el Actor participante.");
  }
  return actor;
}

async function requireParticipantToken(tokenUuid, actor) {
  const token = tokenUuid ? await fromUuid(String(tokenUuid)) : null;
  if (!token) throw new Error("El Token participante no existe.");
  if (String(token.actor?.uuid ?? token.actorUuid ?? "") !== String(actor.uuid)) {
    throw new Error("El Token participante no corresponde al Actor indicado.");
  }
  return token;
}

async function resolveSessionTokens(session) {
  const tokens = {};
  for (const [key, participant] of Object.entries(session?.participants ?? {})) {
    const actor = await fromUuid(participant.actorUuid);
    if (!actor) throw new Error("El Actor participante no existe.");
    tokens[key] = await requireParticipantToken(participant.tokenUuid, actor);
  }
  return tokens;
}

async function requireParticipantAuthorization(sessionId, participantKey, requestingUserId) {
  const session = tradeSessionStore.getSession(sessionId);
  if (!session) throw new Error("La sesión de comercio no existe.");
  const participant = session.participants?.[participantKey];
  if (!participant || participant.userId !== String(requestingUserId ?? "")) {
    throw new Error("El usuario no puede actuar como ese participante.");
  }
  const user = requireUser(requestingUserId);
  await requireOwnedActor(participant.actorUuid, user);
  return { session, participant, user };
}

function sessionUserIds(session) {
  return Object.values(session?.participants ?? {})
    .map(participant => participant.userId)
    .filter(Boolean);
}

function activeGMUserIds() {
  return Array.from(game.users ?? []).filter(user => user.isGM && user.active).map(user => user.id);
}

function auditEvent(session, type, details = {}) {
  tradeAuditService.recordEvent(session, type, details);
}

async function persistTerminalAudit(session, options = {}) {
  try {
    return await tradeAuditService.persistTerminal(session, options);
  } catch (error) {
    logger.error("HISTORY", "trade terminal audit failed", {
      tradeId: session?.id ?? null,
      status: session?.state ?? null,
      error: error.message
    });
    return null;
  }
}

export function publishTradeSession(session, { reason = "session-updated" } = {}) {
  if (!session) return false;
  const publicSession = buildPublicTradeSessionView(session);
  const targetGMUserIds = activeGMUserIds();
  if (targetGMUserIds.length) game.socket?.emit?.("system.mtrol", {
    action: "mtrolTradeGMSessionSync",
    targetGMUserIds,
    session: publicSession,
    reason
  });
  game.socket?.emit?.("system.mtrol", {
    action: "mtrolTradeSessionSync",
    targetUserIds: sessionUserIds(session),
    session: publicSession,
    reason
  });
  if (game.user?.isGM) globalThis.Hooks?.callAll?.("mtrolTradeGMSessionUpdated", publicSession, reason);
  return true;
}

export function publishTradeAuthorityReset({ invalidated = [], authority = null } = {}) {
  game.socket?.emit?.("system.mtrol", {
    action: "mtrolTradeAuthorityReset",
    invalidatedSessionIds: invalidated.map(session => session.id),
    authority
  });
}

export async function initializeTradeAuthority() {
  const primary = getPrimaryActiveGM();

  if (game.user?.isGM && primary?.id === game.user.id) {
    const scope = liveAuthorityScope();
    let recovered;
    try {
      await tradeSessionStore.hydrateFromPersistence({ authority: scope });
      recovered = await tradeSessionStore.adoptAuthority({
        gmUserId: game.user.id,
        epoch: LOCAL_AUTHORITY_EPOCH
      }, { authority: scope });
    } catch (error) {
      // Otra adopción se adelantó: la próxima orden de este cliente recarga.
      if (!isAuthorityLoss(error) && error?.reasonCode !== "TRADE_RUNTIME_SUPERSEDED") throw error;
      logger.warn("AUTHORITY", "trade adoption stopped: authority expired or superseded", { reasonCode: error.reasonCode });
      return { primary: false, invalidated: [], recovered: [], authorityLost: true };
    }
    for (const session of recovered) {
      try {
        const tokens = await resolveSessionTokens(session);
        tradeMovementLocks.releaseSession(session.id);
        tradeMovementLocks.lockSession(session, tokens);
        publishTradeSession(session, { reason: "authority-recovered" });
      } catch (error) {
        logger.warn("RECOVERY", "trade movement lock could not be rebuilt", {
          tradeId: session.id,
          status: session.state,
          error: error.message
        });
      }
    }
    publishTradeAuthorityReset({
      invalidated: [],
      authority: { gmUserId: game.user.id, epoch: LOCAL_AUTHORITY_EPOCH }
    });
    return { primary: true, invalidated: [], recovered };
  }

  publishTradeAuthorityReset({
    invalidated: [],
    authority: primary ? { gmUserId: primary.id, epoch: `remote:${primary.id}` } : null
  });
  return { primary: false, invalidated: [], recovered: [] };
}

export async function reconcileTradeAuthority() {
  const result = await initializeTradeAuthority();
  // Una primacía nueva hereda las ejecuciones que el Primary anterior ya no
  // puede cerrar. Las reconexiones ordinarias no abren época y no recuperan.
  if (result.primary && authorityService.isPrimaryGM() &&
      authorityService.createWriteContext().generation !== recoveredGeneration) {
    await recoverTradeTransactionsAuthoritative();
  }
  return result;
}

function authorityDescriptor() {
  const gm = requirePrimaryGM();
  return {
    gmUserId: gm.id,
    epoch: LOCAL_AUTHORITY_EPOCH
  };
}

export async function createTradeSessionAuthoritative(payload = {}, {
  requestingUserId,
  authority = null
} = {}) {
  const scope = enterAuthority(authority);
  const participantAUser = requireUser(requestingUserId);
  const participantBUser = requireUser(payload.participantBUserId);
  const actorA = await requireOwnedActor(payload.participantAActorUuid, participantAUser);
  const actorB = await requireOwnedActor(payload.participantBActorUuid, participantBUser);
  const tokenA = await requireParticipantToken(payload.participantATokenUuid, actorA);
  const tokenB = await requireParticipantToken(payload.participantBTokenUuid, actorB);
  validateTradeTokenProximity({ tokenA, tokenB, grid: globalThis.canvas?.grid });

  const session = await tradeSessionStore.createSession({
    participantA: {
      userId: participantAUser.id,
      actorUuid: actorA.uuid,
      actorName: String(actorA.name ?? ""),
      actorImg: String(actorA.img ?? "icons/svg/mystery-man.svg"),
      tokenUuid: payload.participantATokenUuid ?? null
    },
    participantB: {
      userId: participantBUser.id,
      actorUuid: actorB.uuid,
      actorName: String(actorB.name ?? ""),
      actorImg: String(actorB.img ?? "icons/svg/mystery-man.svg"),
      tokenUuid: payload.participantBTokenUuid ?? null
    },
    authority: authorityDescriptor(),
    operationId: payload.operationId
  }, { authority: scope });

  publishTradeSession(session, { reason: "session-requested" });
  auditEvent(session, "create", { message: "Solicitud creada" });
  return session;
}

export async function acceptTradeSessionAuthoritative(payload = {}, {
  requestingUserId,
  authority = null
} = {}) {
  const scope = enterAuthority(authority);
  await requireParticipantAuthorization(
    payload.sessionId,
    payload.participantKey ?? "participantB",
    requestingUserId
  );
  const pending = tradeSessionStore.getSession(payload.sessionId);
  const tokens = await resolveSessionTokens(pending);
  const session = await tradeSessionStore.acceptSession({
    sessionId: payload.sessionId,
    participantKey: payload.participantKey ?? "participantB",
    requestingUserId,
    operationId: payload.operationId
  }, { authority: scope });
  try {
    tradeMovementLocks.lockSession(session, tokens);
  } catch (error) {
    const invalid = await tradeSessionStore.invalidateSession({
      sessionId: session.id,
      authorityUserId: game.user.id,
      reason: `movement-lock-failed:${error.message}`,
      operationId: `lock-failed-${payload.operationId}`
    }, { authority: scope });
    publishTradeSession(invalid, { reason: "movement-lock-failed" });
    auditEvent(invalid, "invalidation", { message: error.message });
    await persistTerminalAudit(invalid);
    throw error;
  }
  publishTradeSession(session, { reason: "session-accepted" });
  auditEvent(session, "accept", { participantKey: payload.participantKey ?? "participantB", message: "Solicitud aceptada" });
  return session;
}

export async function setTradeOfferAuthoritative(payload = {}, {
  requestingUserId,
  authority = null
} = {}) {
  const scope = enterAuthority(authority);
  await requireParticipantAuthorization(
    payload.sessionId,
    payload.participantKey,
    requestingUserId
  );
  const session = await tradeSessionStore.setOffer({
    sessionId: payload.sessionId,
    participantKey: payload.participantKey,
    requestingUserId,
    entries: payload.entries ?? [],
    revision: payload.revision ?? null,
    operationId: payload.operationId
  }, { authority: scope });
  publishTradeSession(session, { reason: "offer-updated" });
  await tradeAuditService.captureCanonicalOffers(session);
  auditEvent(session, "setOffer", {
    participantKey: payload.participantKey,
    message: `Oferta actualizada (${(payload.entries ?? []).length} entradas)`
  });
  return session;
}

export async function confirmTradeSessionAuthoritative(payload = {}, {
  requestingUserId,
  authority = null
} = {}) {
  const scope = enterAuthority(authority);
  await requireParticipantAuthorization(
    payload.sessionId,
    payload.participantKey,
    requestingUserId
  );
  const session = await tradeSessionStore.confirmSession({
    sessionId: payload.sessionId,
    participantKey: payload.participantKey,
    requestingUserId,
    revision: payload.revision,
    operationId: payload.operationId
  }, { authority: scope });
  publishTradeSession(session, { reason: "confirmation-updated" });
  auditEvent(session, "confirm", {
    participantKey: payload.participantKey,
    message: `Confirmó revisión ${session.revision}`
  });
  if (session.state !== "READY") return session;

  return executeTradeSessionAuthoritative({
    sessionId: session.id,
    revision: session.revision,
    executionId: `trade:${session.id}:${session.revision}`
  }, { authority: scope });
}

async function validateExecutionParticipants(session) {
  for (const participant of Object.values(session.participants ?? {})) {
    const user = requireUser(participant.userId);
    await requireOwnedActor(participant.actorUuid, user);
  }
  const tokens = await resolveSessionTokens(session);
  validateTradeTokenProximity({
    tokenA: tokens.participantA,
    tokenB: tokens.participantB,
    grid: globalThis.canvas?.grid
  });
}

async function createTradeCompletionMessage(session, receipt) {
  if (!globalThis.ChatMessage?.create) return false;
  const names = Object.values(session.participants ?? {})
    .map(participant => participant.actorName || "Personaje")
    .join(" ↔ ");
  try {
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker?.({ user: game.user }) ?? {},
      content: `<div class="mtrol-trade-chat"><strong>Intercambio completado</strong><p>${names}</p></div>`,
      flags: {
        mtrol: {
          trade: {
            sessionId: session.id,
            executionId: receipt.executionId
          }
        }
      }
    });
    return true;
  } catch (error) {
    logger.error("TRADE", "Comercio completado, pero falló el ChatMessage", {
      sessionId: session.id,
      executionId: receipt.executionId,
      error: error?.message ?? String(error)
    });
    return false;
  }
}

export async function executeTradeSessionAuthoritative(payload = {}, { authority = null } = {}) {
  const scope = enterAuthority(authority);
  const session = tradeSessionStore.getSession(payload.sessionId);
  if (!session) throw new Error("La sesión de comercio no existe.");

  const executionId = String(payload.executionId ?? "").trim();
  const previousReceipt = tradeTransferCoordinator.getReceipt(executionId);
  if (previousReceipt) {
    if (
      previousReceipt.sessionId !== session.id ||
      previousReceipt.revision !== Number(payload.revision)
    ) {
      throw new Error("El executionId ya fue utilizado con otro payload.");
    }
    if (["EXECUTING", "RECOVERY_REQUIRED"].includes(session.state)) {
      const completed = await tradeSessionStore.completeSession({
        sessionId: session.id,
        authorityUserId: scope.context.authorityUserId,
        executionId,
        operationId: `complete-${executionId}`
      }, { authority: scope });
      tradeMovementLocks.releaseSession(completed.id);
      publishTradeSession(completed, { reason: "execution-recovered-completed" });
      await persistTerminalAudit(completed, { executionResult: previousReceipt });
      return completed;
    }
    return tradeSessionStore.getSession(session.id);
  }
  if (session.state === "COMPLETED") {
    throw new Error("Una sesión COMPLETED no puede volver a ejecutarse.");
  }

  await validateExecutionParticipants(session);

  let plan;
  try {
    await tradeAuditService.captureCanonicalOffers(session);
    plan = await prepareTradeTransferPlan({
      session,
      executionId,
      resolveActor: actorUuid => fromUuid(actorUuid)
    });
  } catch (error) {
    let invalid;
    try {
      invalid = await tradeSessionStore.invalidateSession({
        sessionId: session.id,
        authorityUserId: scope.context.authorityUserId,
        reason: `execution-prevalidation-failed:${error.message}`,
        operationId: `invalidate-${executionId}`
      }, { authority: scope });
    } catch (rejection) {
      // Ya iniciada: queda retenida, y quien confirmó recibe el motivo real.
      throw rejection.reasonCode === TRADE_RESERVATION_MISMATCH ? error : rejection;
    }
    tradeMovementLocks.releaseSession(invalid.id);
    publishTradeSession(invalid, { reason: "execution-prevalidation-failed" });
    auditEvent(invalid, "invalidation", { message: error.message });
    await persistTerminalAudit(invalid, {
      executionResult: { success: false, error: String(error.message ?? "prevalidation-failed").slice(0, 500) }
    });
    throw error;
  }

  liveExecutionScopes.set(executionId, scope);
  try {
    return await runTradeExecution({ session, plan, executionId, revision: payload.revision, scope });
  } finally {
    if (liveExecutionScopes.get(executionId) === scope) liveExecutionScopes.delete(executionId);
  }
}

async function failProvenExecution(session, executionId, scope, error) {
  try {
    return await tradeSessionStore.failExecution({
      sessionId: session.id,
      authorityUserId: scope.context.authorityUserId,
      executionId,
      reason: `execution-rolled-back:${error.cause?.message ?? error.message}`,
      operationId: `fail-${executionId}`
    }, { authority: scope });
  } catch (rejection) {
    if (!REVIEW_REASONS.includes(rejection.reasonCode)) throw rejection;
    return null;
  }
}

async function runTradeExecution({ session, plan, executionId, revision, scope }) {
  const executing = await tradeSessionStore.beginExecution({
    sessionId: session.id,
    authorityUserId: scope.context.authorityUserId,
    executionId,
    revision,
    operationId: `begin-${executionId}`
  }, { authority: scope });
  publishTradeSession(executing, { reason: "execution-started" });
  auditEvent(executing, "execute", { message: `Ejecución ${executionId} iniciada` });

  let receipt;
  try {
    receipt = await tradeTransferCoordinator.executePlan(plan, { authority: scope });
  } catch (error) {
    // Sin primacía no hay cierre local: la ejecución queda para el Primary vigente.
    if (isAuthorityLoss(error)) throw error;
    // Revertida en memoria no alcanza: si lo durable no lo demuestra, a revisión.
    const invalid = error.transactionRolledBack === true
      ? await failProvenExecution(session, executionId, scope, error)
      : null;
    if (!invalid) {
      const recoveryRequired = await tradeSessionStore.markRecoveryRequired({
        sessionId: session.id,
        authorityUserId: scope.context.authorityUserId,
        reasonCode: error.reasonCode ?? "TRADE_COMMIT_INTERRUPTED",
        operationId: `recovery-required-${executionId}`
      }, { authority: scope });
      publishTradeSession(recoveryRequired, { reason: "execution-recovery-required" });
      logger.error("RECOVERY", "trade commit requires recovery", {
        tradeId: session.id,
        transactionId: executionId,
        status: recoveryRequired.state,
        reasonCode: recoveryRequired.recovery?.reasonCode ?? null,
        error: error.message
      });
      throw error;
    }
    tradeMovementLocks.releaseSession(invalid.id);
    publishTradeSession(invalid, { reason: "execution-failed" });
    auditEvent(invalid, "rollback", {
      message: error.rollbackSucceeded ? "Rollback completado" : "Rollback incompleto"
    });
    await persistTerminalAudit(invalid, {
      executionResult: { success: false, error: String(error.cause?.message ?? error.message).slice(0, 500) },
      rollback: {
        attempted: true,
        succeeded: error.rollbackSucceeded === true,
        error: error.rollbackError?.message ?? null
      }
    });
    throw error;
  }

  const completed = await tradeSessionStore.completeSession({
    sessionId: session.id,
    authorityUserId: scope.context.authorityUserId,
    executionId,
    operationId: `complete-${executionId}`
  }, { authority: scope });
  tradeMovementLocks.releaseSession(completed.id);
  publishTradeSession(completed, { reason: "execution-completed" });
  auditEvent(completed, "complete", { message: "Transferencia completada" });
  await persistTerminalAudit(completed, { executionResult: receipt });
  await createTradeCompletionMessage(completed, receipt);
  return completed;
}

// Ningún Item cambió, o todo se revirtió: la sesión no puede quedar EXECUTING
// para siempre ni darse por completada.
async function closeWithoutEffects(session, executionId, scope, reason) {
  const invalid = await tradeSessionStore.failExecution({
    sessionId: session.id,
    authorityUserId: scope.context.authorityUserId,
    executionId,
    reason,
    operationId: `fail-${executionId}`
  }, { authority: scope });
  tradeMovementLocks.releaseSession(invalid.id);
  publishTradeSession(invalid, { reason: "execution-failed" });
  await persistTerminalAudit(invalid, {
    executionResult: { success: false, error: reason }
  });
}

// En A→B→A la ejecución caducada de este mismo cliente puede seguir en vuelo y
// el recovery se une a ella: si cae por autoridad y este pase sigue vigente, se
// reconcilia una vez más desde el receipt durable.
async function recoverInterruptedExecution(executionId, scope, beforeEffect) {
  const recover = () => beforeEffect
    ? tradeTransferCoordinator.recoverExecution(executionId, { authority: scope, beforeEffect })
    : tradeTransferCoordinator.recoverExecution(executionId, { authority: scope });
  try {
    return await recover();
  } catch (error) {
    if (!isAuthorityLoss(error) || !scope.holds()) throw error;
    return recover();
  }
}

function assertReservations(session, executionId, states) {
  assertExecutionCorrespondence(tradeRuntimeRepository.read(), { sessionId: session.id, executionId, states });
}

// Lo durable decide el camino; la evidencia terminal la exige el store.
async function recoverSession(session, executionId, scope, { beforeEffect = null } = {}) {
  const { inProgress, applied } = EXECUTION_RESERVATION_STATES;
  const { outcome, detail, receipt: durable } =
    terminalEvidence(tradeRuntimeRepository.read(), { sessionId: session.id, executionId });
  if (outcome === "withoutEffects") {
    return closeWithoutEffects(session, executionId, scope,
      durable?.status === "failed" ? "execution-rolled-back" : "execution-interrupted-before-effects");
  }
  if (!outcome) {
    throw insufficientEvidence("Lo durable no demuestra cómo terminó el intercambio.", detail);
  }
  assertReservations(session, executionId, outcome === "succeeded" || durable.result?.ok ? applied : inProgress);
  const receipt = await recoverInterruptedExecution(executionId, scope, beforeEffect);
  assertReservations(session, executionId, applied);
  const completed = await tradeSessionStore.completeSession({
    sessionId: session.id,
    authorityUserId: scope.context.authorityUserId,
    executionId,
    operationId: `complete-${executionId}`
  }, { authority: scope });
  tradeMovementLocks.releaseSession(completed.id);
  publishTradeSession(completed, { reason: "execution-recovered" });
  await persistTerminalAudit(completed, { executionResult: receipt });
}

// Sin evidencia de cómo terminó, la sesión no sigue EXECUTING: queda retenida
// con su capacidad hasta que alguien la revise.
async function holdForReview(session, executionId, scope) {
  if (session.state !== "EXECUTING") return;
  try {
    const held = await tradeSessionStore.markRecoveryRequired({
      sessionId: session.id,
      authorityUserId: scope.context.authorityUserId,
      reasonCode: TRADE_EVIDENCE_INSUFFICIENT,
      operationId: `review-${executionId}`
    }, { authority: scope });
    publishTradeSession(held, { reason: "execution-recovery-required" });
  } catch (error) {
    // Reservas incompatibles con la transición: se conserva todo como está.
    logger.warn("RECOVERY", "trade session kept as is for review", {
      tradeId: session.id, transactionId: executionId, reasonCode: error.reasonCode ?? null, error: error.message
    });
  }
}

// Los pases de una misma época no se solapan: el segundo se une al que está en
// curso. Una época nueva abre el suyo.
export async function recoverTradeTransactionsAuthoritative({ authority = null } = {}) {
  const scope = enterAuthority(authority);
  const { generation } = scope.context;
  // Una acción del GM no es un pase: se la espera y después se corre completo.
  while (recoveryInProgress?.generation === generation && recoveryInProgress.manual) {
    await recoveryInProgress.pass.catch(() => undefined);
  }
  if (recoveryInProgress?.generation === generation) return recoveryInProgress.pass;
  const current = { generation, pass: runRecoveryPass(scope) };
  recoveryInProgress = current;
  try {
    return await current.pass;
  } finally {
    if (recoveryInProgress === current) recoveryInProgress = null;
  }
}

// Único escritor de las revisiones, para el pase y para la acción del GM.
// Devuelve las que todavía no se le avisaron al Primary.
async function persistReviews(scope, describe) {
  let unseen = [];
  await tradeRuntimeRepository.mutate(tradeRuntimeRepository.target, draft => {
    const { reviews, required } = describe(draft.recovery, draft);
    const notified = draft.recovery.notifiedTradeIds;
    unseen = Object.keys(reviews).filter(id => !notified.includes(id));
    draft.recovery.notifiedTradeIds = [...notified.filter(id => required.includes(id)), ...unseen];
    draft.recovery.reviews = reviews;
    draft.recovery.requiredTradeIds = required;
  }, { authority: scope });
  return unseen;
}

async function runRecoveryPass(scope) {
  const recovered = [];
  const required = [];
  const reviews = {};
  let retryable = false;
  for (const session of tradeSessionStore.listSessions({ activeOnly: true })) {
    if (!["EXECUTING", "RECOVERY_REQUIRED"].includes(session.state)) {
      const begun = findBegunExecution(Object.values(tradeRuntimeRepository.read().reservations), session.id);
      if (begun || session.state === "READY") required.push(session.id);
      if (begun && !liveExecutionScopes.get(begun.executionId)?.holds()) {
        const { executionId, reasonCode, detail } = begun;
        reviews[session.id] = { executionId, reasonCode, detail, at: Date.now() };
      }
      continue;
    }
    const executionId = session.execution?.executionId;
    if (!executionId) {
      required.push(session.id);
      continue;
    }
    if (liveExecutionScopes.get(executionId)?.holds()) continue;
    try {
      await recoverSession(session, executionId, scope);
      recovered.push(session.id);
    } catch (error) {
      if (!scope.holds()) return { recovered, required, authorityLost: true };
      const reasonCode = error.reasonCode ?? error.cause?.reasonCode ?? "TRADE_RECOVERY_REQUIRED";
      required.push(session.id);
      if (reasonCode === TRADE_EVIDENCE_INSUFFICIENT) await holdForReview(session, executionId, scope);
      if (!scope.holds()) return { recovered, required, authorityLost: true };
      if (REVIEW_REASONS.includes(reasonCode)) {
        reviews[session.id] = { executionId, reasonCode, detail: error.detail ?? null, at: Date.now() };
      } else retryable = true;
      logger.error("RECOVERY", "trade recovery remains required", {
        tradeId: session.id,
        transactionId: executionId,
        status: session.state,
        reasonCode,
        detail: error.detail ?? null,
        error: error.message
      });
    }
  }
  let unseen = [];
  try {
    unseen = await persistReviews(scope, recovery => {
      recovery.lastRunAt = Date.now();
      recovery.lastResult = required.length ? "recovery-required" : "recovered";
      return { reviews, required };
    });
  } catch (error) {
    if (!isAuthorityLoss(error)) throw error;
    return { recovered, required, authorityLost: true };
  }
  if (unseen.length) globalThis.Hooks?.callAll?.("mtrolTradeReviewRequired", unseen);
  if (!retryable) recoveredGeneration = scope.context.generation;
  return { recovered, required };
}

// ------------------------------------------ TRADE-GM-RECOVERY-01 (contrato R4)
function rejected(reasonCode, message, extra = {}) {
  return Object.assign(new Error(message), { reasonCode, ...extra });
}

function requireGMReader(userId) {
  const user = game.users?.get?.(String(userId ?? ""));
  if (!user?.isGM) throw new Error("La revisión de comercios es exclusiva para GM.");
  return user;
}

async function resolveParticipantActors(session) {
  const actors = new Map();
  for (const { actorUuid } of Object.values(session?.participants ?? {})) {
    // Un personaje que ya no se puede resolver es un dato del diagnóstico.
    actors.set(actorUuid, await Promise.resolve(fromUuid(actorUuid)).catch(() => null));
  }
  return actors;
}

// Diagnosticar no escribe y no requiere ser Primary: lee la setting de mundo.
async function readTradeReview(sessionId) {
  const id = String(sessionId ?? "");
  const actors = await resolveParticipantActors(tradeRuntimeRepository.read().sessions[id]);
  const runtime = tradeRuntimeRepository.read();
  return { runtime, session: runtime.sessions[id] ?? null, actors, diagnosis: diagnoseTradeSession(runtime, { sessionId: id, actors }) };
}

export function listTradeReviews({ requestingUserId = game.user?.id } = {}) {
  requireGMReader(requestingUserId);
  const runtime = tradeRuntimeRepository.read();
  return buildTradeRecoveryList(listTradesUnderReview(runtime), runtime);
}

export async function getTradeRecoveryView(sessionId, { requestingUserId = game.user?.id } = {}) {
  const user = requireGMReader(requestingUserId);
  const review = await readTradeReview(sessionId);
  if (!review.session) {
    return { sessionId: String(sessionId ?? ""), closed: true, finalState: findFinalState(review.runtime, String(sessionId ?? "")) };
  }
  const primary = getPrimaryActiveGM();
  return buildTradeRecoveryView({ ...review, primary, canAct: Boolean(primary) && primary.id === user.id });
}

export async function getTradeRecoveryReport(sessionId, { requestingUserId = game.user?.id } = {}) {
  requireGMReader(requestingUserId);
  const review = await readTradeReview(sessionId);
  if (!review.session) throw rejected("TRADE_SESSION_ALREADY_CLOSED", "El comercio ya no está en revisión.");
  return buildTradeRecoveryReport({ ...review, systemVersion: globalThis.game?.system?.version ?? null });
}

/** Una acción por vez en cada época, y nunca a la par de un pase de recovery. */
async function withRecoveryTurn(scope, action) {
  const { generation } = scope.context;
  while (recoveryInProgress?.generation === generation) {
    await recoveryInProgress.pass.catch(() => undefined);
  }
  const current = { generation, manual: true, pass: action() };
  recoveryInProgress = current;
  try {
    return await current.pass;
  } finally {
    if (recoveryInProgress === current) recoveryInProgress = null;
  }
}

export async function recoverTradeSessionByGMAuthoritative(payload = {}, {
  requestingUserId,
  authority = null
} = {}) {
  const requester = game.users?.get?.(String(requestingUserId ?? ""));
  if (!requester?.isGM || !requester.active || requester.id !== game.user?.id || !isPrimaryActiveGM()) {
    throw rejected("NOT_PRIMARY_GM", "Sólo el GM principal puede cerrar un comercio en revisión.");
  }
  const scope = enterAuthority(authority);
  return withRecoveryTurn(scope, () => performGMRecovery(payload, requester, scope));
}

function assertNotLive(executionId) {
  if (liveExecutionScopes.get(executionId)?.holds()) {
    throw rejected("TRADE_EXECUTION_LIVE", "El intercambio todavía se está ejecutando.");
  }
}

async function performGMRecovery(payload, requester, scope) {
  const sessionId = String(payload.sessionId ?? "");
  assertNotLive(String(payload.executionId ?? ""));
  const { runtime, session: durable, actors, diagnosis } = await readTradeReview(sessionId);
  scope.assert();
  if (!durable) {
    throw rejected("TRADE_SESSION_ALREADY_CLOSED", "El comercio ya estaba cerrado.", {
      finalState: findFinalState(runtime, sessionId)
    });
  }
  const { executionId, verdict, snapshot } = diagnosis;
  assertNotLive(executionId);
  if (executionId !== payload.executionId || verdict !== payload.expectedVerdict || diagnosis.evidence !== payload.evidence) {
    throw evidenceChanged(diagnosis.detail);
  }
  const session = tradeSessionStore.getSession(sessionId);
  if (!diagnosis.action || !session || !isTradeUnderReview(runtime, durable)) {
    throw insufficientEvidence("La evidencia no habilita ninguna acción sobre este comercio.", diagnosis.detail);
  }

  const confirm = ({ ownDebits = null } = {}) => {
    const detail = findEvidenceChange(snapshot, tradeRuntimeRepository.read(), { verdict, actors, ownDebits });
    if (detail) throw evidenceChanged(detail);
  };
  let released = false;
  const dropGuard = tradeRuntimeRepository.holdTransitionGuard((current, next) => {
    const { releases, closes } = describeClosingWrite(current, next, sessionId);
    if (!releases && !closes) return;
    const detail = findEvidenceChange(snapshot, current, { verdict, actors, closing: true, items: !released });
    if (detail) throw evidenceChanged(detail);
    released ||= releases;
  });
  auditEvent(session, "recovery", { message: `Recuperación pedida por GM ${requester.id}: ${verdict}` });
  let failure = null;
  try {
    await recoverSession(session, executionId, scope, { beforeEffect: confirm });
  } catch (error) {
    failure = error;
  } finally {
    dropGuard();
  }
  if (failure) await holdGMRecovery({ session, executionId, verdict, failure, scope, operationId: payload.operationId });
  return describeGMRecovery({ sessionId, executionId, snapshot, actors, failure });
}

// Una diferencia de inventario que apareció con la acción en curso queda
// anotada para siempre. En un intercambio ya transferido no contradice nada:
// sus dueños pueden usar lo que recibieron.
function isLastingDiscrepancy(verdict, detail) {
  if (!isInventoryDiscrepancy(detail) || verdict === RECOVERY_VERDICTS.completed) return false;
  return verdict === RECOVERY_VERDICTS.resumable || detail.field === "credit" || Number(detail.actual) < Number(detail.expected);
}

async function holdGMRecovery({ session, executionId, verdict, failure, scope, operationId }) {
  // Sin primacía no hay nada más que escribir: decide el Primary vigente.
  if (!scope.holds()) {
    if (isAuthorityLoss(failure)) throw failure;
    scope.assert();
  }
  const reasonCode = failure.reasonCode ?? failure.cause?.reasonCode ?? "TRADE_RECOVERY_REQUIRED";
  const detail = failure.detail ?? failure.cause?.detail ?? null;
  logger.warn("RECOVERY", "GM trade recovery held", {
    tradeId: session.id, transactionId: executionId, reasonCode, detail, error: failure.message
  });
  if (reasonCode === TRADE_EVIDENCE_CHANGED && isLastingDiscrepancy(verdict, detail)) {
    await tradeSessionStore.recordInventoryDiscrepancy({
      sessionId: session.id,
      authorityUserId: scope.context.authorityUserId,
      executionId,
      detail,
      operationId: `gm-recover-discrepancy-${operationId}`
    }, { authority: scope });
  }
  // Pasar a RECOVERY_REQUIRED cierra la salida de una baja completa pendiente:
  // en ese caso la sesión conserva su estado, con la revisión y la discrepancia.
  if ([TRADE_EVIDENCE_CHANGED, TRADE_EVIDENCE_INSUFFICIENT].includes(reasonCode) && detail &&
      !hasPendingFullDelivery(tradeRuntimeRepository.read(), executionId)) {
    await holdForReview(tradeSessionStore.getSession(session.id) ?? session, executionId, scope);
  }
  if (reasonCode === TRADE_EVIDENCE_CHANGED || REVIEW_REASONS.includes(reasonCode)) {
    await persistReviews(scope, ({ reviews, requiredTradeIds }, { sessions }) => sessions[session.id]
      ? {
        reviews: { ...reviews, [session.id]: { executionId, reasonCode, detail, at: Date.now() } },
        required: [...new Set([...requiredTradeIds, session.id])]
      }
      : { reviews, required: requiredTradeIds });
  }
  auditEvent(session, "recovery", { message: `Sigue en revisión: ${reasonCode}` });
}

// La respuesta sale de releer lo durable, no de lo que la acción creyó hacer.
function describeGMRecovery({ sessionId, executionId, snapshot, actors, failure }) {
  const runtime = tradeRuntimeRepository.read();
  const session = runtime.sessions[sessionId] ?? null;
  if (!session) {
    const state = findFinalState(runtime, sessionId);
    if (!state) throw rejected("TRADE_OUTCOME_UNKNOWN", "No se pudo comprobar cómo terminó el comercio.");
    return { outcome: "closed", state, sessionId, executionId, reasonCode: null, detail: null, itemsChanged: null };
  }
  const now = readTradeEvidence(runtime, { sessionId, actors });
  publishTradeSession(tradeSessionStore.getSession(sessionId), { reason: "recovery-held" });
  return {
    outcome: "held",
    state: session.state,
    sessionId,
    executionId,
    reasonCode: failure?.reasonCode ?? failure?.cause?.reasonCode ?? "TRADE_RECOVERY_REQUIRED",
    detail: failure?.detail ?? failure?.cause?.detail ?? null,
    itemsChanged: JSON.stringify(now.items) !== JSON.stringify(snapshot.items)
  };
}

export async function cancelTradeSessionAuthoritative(payload = {}, {
  requestingUserId,
  authority = null
} = {}) {
  const scope = enterAuthority(authority);
  await requireParticipantAuthorization(
    payload.sessionId,
    payload.participantKey,
    requestingUserId
  );
  const session = await tradeSessionStore.cancelSession({
    sessionId: payload.sessionId,
    participantKey: payload.participantKey,
    requestingUserId,
    operationId: payload.operationId
  }, { authority: scope });
  tradeMovementLocks.releaseSession(session.id);
  publishTradeSession(session, { reason: "session-cancelled" });
  auditEvent(session, "cancel", { participantKey: payload.participantKey, message: "Cancelado por participante" });
  await persistTerminalAudit(session);
  return session;
}

export async function cancelTradeSessionByGMAuthoritative(payload = {}, {
  requestingUserId,
  authority = null
} = {}) {
  const scope = enterAuthority(authority);
  const requestingGM = game.users?.get?.(String(requestingUserId ?? ""));
  if (!requestingGM?.isGM || !requestingGM.active) {
    throw new Error("Sólo un GM activo puede cancelar un comercio desde supervisión.");
  }
  const current = tradeSessionStore.getSession(payload.sessionId);
  if (!current) throw new Error("La sesión de comercio no existe.");
  await tradeAuditService.captureCanonicalOffers(current);
  const session = await tradeSessionStore.cancelSessionByGM({
    sessionId: payload.sessionId,
    authorityUserId: scope.context.authorityUserId,
    requestingUserId: requestingGM.id,
    reason: payload.reason,
    operationId: payload.operationId
  }, { authority: scope });
  tradeMovementLocks.releaseSession(session.id);
  publishTradeSession(session, { reason: "session-cancelled-by-gm" });
  auditEvent(session, "cancel", { message: `Cancelado por GM: ${session.cancelReason}` });
  await persistTerminalAudit(session);
  return session;
}

function requireRequestingGM(requestingUserId, inherited = null) {
  const scope = enterAuthority(inherited);
  const requestingGM = game.users?.get?.(String(requestingUserId ?? ""));
  if (!requestingGM?.isGM || !requestingGM.active) {
    throw new Error("La intervención de comercio es exclusiva para un GM activo.");
  }
  return { scope, requestingGM };
}

export async function pauseTradeSessionAuthoritative(payload = {}, { requestingUserId, authority = null } = {}) {
  const { scope, requestingGM } = requireRequestingGM(requestingUserId, authority);
  const session = await tradeSessionStore.pauseSession({
    sessionId: payload.sessionId,
    authorityUserId: scope.context.authorityUserId,
    requestingUserId: requestingGM.id,
    operationId: payload.operationId
  }, { authority: scope });
  publishTradeSession(session, { reason: "session-paused" });
  auditEvent(session, "pause", { message: `Pausado por GM ${requestingGM.id}` });
  return session;
}

export async function resumeTradeSessionAuthoritative(payload = {}, { requestingUserId, authority = null } = {}) {
  const { scope, requestingGM } = requireRequestingGM(requestingUserId, authority);
  const session = await tradeSessionStore.resumeSession({
    sessionId: payload.sessionId,
    authorityUserId: scope.context.authorityUserId,
    requestingUserId: requestingGM.id,
    operationId: payload.operationId
  }, { authority: scope });
  publishTradeSession(session, { reason: "session-resumed" });
  auditEvent(session, "resume", { message: `Reanudado por GM ${requestingGM.id}` });
  return session;
}

export async function getGMTradeMonitorViewAuthoritative(sessionId, {
  requestingUserId = game.user?.id
} = {}) {
  const user = game.users?.get?.(String(requestingUserId ?? ""));
  if (!user?.isGM) throw new Error("La supervisión de comercio es exclusiva para GM.");
  const session = tradeSessionStore.getSession(sessionId);
  if (!session) throw new Error("La sesión de comercio no existe en la autoridad actual.");
  return buildGMTradeMonitorView({
    session,
    user,
    reservations: tradeSessionStore.getReservationsForSession(session.id),
    timeline: tradeAuditService.getTimeline(session.id, user)
  });
}

export function observeTradeSessionsAuthoritative({ activeOnly = true } = {}) {
  requirePrimaryGM();
  return tradeSessionStore.listSessions({ activeOnly }).map(buildGMTradeView);
}
