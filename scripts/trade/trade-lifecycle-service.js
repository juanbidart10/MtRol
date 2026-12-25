import {
  getItemQuantity,
  isItemActuallyEquipped,
  normalizeEquippedFlag
} from "../items/item-invariants.js";

import {
  isPrimaryActiveGM
} from "../core/socket-requests.js";

import {
  publishTradeSession,
  tradeSessionStore
} from "./trade-authority.js";

import {
  tradeMovementLocks
} from "./trade-proximity-service.js";

import { findSourceShortfall, TRADE_RESERVATION_MISMATCH } from "./trade-execution-correspondence.js";
import { tradeAuditService } from "./trade-audit-service.js";
import { logger } from "../utils/logger.js";

function isOwnTradeMutation(options) {
  return Boolean(options?.mtrolTradeExecutionId || options?.mtrolTradeRollback);
}

function participantKeyForActor(session, actorUuid) {
  return Object.entries(session?.participants ?? {}).find(([, participant]) =>
    participant.actorUuid === String(actorUuid ?? "")
  )?.[0] ?? null;
}

function offerForItem(session, participantKey, item) {
  return (session?.offers?.[participantKey] ?? []).find(entry =>
    entry.itemUuid === String(item?.uuid ?? "") || entry.itemId === String(item?.id ?? "")
  ) ?? null;
}

function sessionForActor(actorUuid) {
  const sessionId = tradeSessionStore.getActiveSessionIdForActor(actorUuid);
  return sessionId ? tradeSessionStore.getSession(sessionId) : null;
}

// R7 (U1): el store rechaza cerrar o renegociar un intercambio ya iniciado y
// deja la revisión registrada. Para estos hooks no es una falla: queda retenido.
async function unlessBegun(session, order) {
  try {
    return await order;
  } catch (error) {
    if (error.reasonCode !== TRADE_RESERVATION_MISMATCH) throw error;
    logger.warn("RECOVERY", "trade session kept for review: its execution had begun", {
      tradeId: session.id, status: session.state, transactionId: error.executionId ?? null, detail: error.detail
    });
    return null;
  }
}

async function invalidateOfferedItem(session, participantKey, offer, reason) {
  const updated = await unlessBegun(session, tradeSessionStore.invalidateOfferEntry({
    sessionId: session.id,
    authorityUserId: game.user.id,
    participantKey,
    itemUuid: offer.itemUuid,
    itemId: offer.itemId,
    reason,
    operationId: `external-${session.id}-${session.revision}-${offer.itemId}-${reason}`
  }));
  if (!updated) return null;
  publishTradeSession(updated, { reason: "offer-entry-invalidated" });
  tradeAuditService.recordEvent(updated, "externalMutation", {
    participantKey,
    itemUuid: offer.itemUuid,
    quantity: offer.quantity,
    message: reason
  });
  return updated;
}

// R5 (P1-H5-08): si alguien ajeno al comercio baja un Item de origen antes de
// que la ejecución termine, reponerlo después no demuestra la reversión.
async function recordSourceShortfall(session, item, quantity) {
  const detail = findSourceShortfall(session, { itemUuid: item.uuid, itemId: item.id, quantity });
  if (!detail || session.execution.discrepancy) return null;
  const { executionId } = session.execution;
  return tradeSessionStore.recordInventoryDiscrepancy({
    sessionId: session.id,
    authorityUserId: game.user.id,
    executionId,
    detail,
    operationId: `discrepancy-${executionId}`
  });
}

export async function handleTradeItemMutation(item, {
  deleted = false,
  options = {}
} = {}) {
  if (!game.user?.isGM || !isPrimaryActiveGM() || isOwnTradeMutation(options)) return null;
  const actorUuid = String(item?.parent?.uuid ?? item?.actor?.uuid ?? "");
  const session = sessionForActor(actorUuid);
  if (!session) return null;
  if (["EXECUTING", "RECOVERY_REQUIRED"].includes(session.state)) {
    return recordSourceShortfall(session, item, deleted ? 0 : getItemQuantity(item));
  }
  const participantKey = participantKeyForActor(session, actorUuid);
  const offer = participantKey ? offerForItem(session, participantKey, item) : null;
  if (!offer) return null;

  if (deleted) return invalidateOfferedItem(session, participantKey, offer, "Objeto eliminado");
  const actor = item.parent ?? item.actor;
  if (isItemActuallyEquipped(actor, item) || normalizeEquippedFlag(item.system?.equipado)) {
    return invalidateOfferedItem(session, participantKey, offer, "Objeto equipado");
  }
  if (getItemQuantity(item) < offer.quantity) {
    return invalidateOfferedItem(session, participantKey, offer, "Cantidad insuficiente");
  }
  return null;
}

async function finishLifecycleSession(session, state, reason, operationId) {
  if (!session || session.state === "EXECUTING") return null;
  const terminal = await unlessBegun(session, tradeSessionStore.finishForLifecycle({
    sessionId: session.id,
    authorityUserId: game.user.id,
    state,
    reason,
    operationId
  }));
  if (!terminal) return null;
  tradeMovementLocks.releaseSession(terminal.id);
  publishTradeSession(terminal, { reason });
  tradeAuditService.recordEvent(terminal,
    reason === "participant-disconnected" ? "disconnect" : "invalidation",
    { message: reason }
  );
  try {
    await tradeAuditService.persistTerminal(terminal);
  } catch (error) {
    logger.error("HISTORY", "trade lifecycle audit failed", {
      tradeId: terminal.id,
      status: terminal.state,
      reasonCode: reason,
      error: error.message
    });
  }
  return terminal;
}

export async function handleTradeUserConnection(user, connected) {
  if (connected !== false || !game.user?.isGM || !isPrimaryActiveGM()) return [];
  const affected = tradeSessionStore.listSessions({ activeOnly: true }).filter(session =>
    Object.values(session.participants ?? {}).some(participant => participant.userId === user?.id)
  );
  const results = [];
  for (const session of affected) {
    const result = await finishLifecycleSession(
      session,
      "CANCELLED",
      "participant-disconnected",
      `disconnect-${session.id}-${user.id}-${session.revision}`
    );
    if (result) results.push(result);
  }
  return results;
}

export async function handleTradeActorDeleted(actor) {
  if (!game.user?.isGM || !isPrimaryActiveGM()) return null;
  const session = sessionForActor(actor?.uuid);
  return finishLifecycleSession(
    session,
    "INVALID",
    "participant-actor-deleted",
    `actor-deleted-${session?.id ?? "none"}-${actor?.id ?? "unknown"}`
  );
}

export async function handleTradeTokenDeleted(token) {
  if (!game.user?.isGM || !isPrimaryActiveGM()) return null;
  const session = tradeSessionStore.listSessions({ activeOnly: true }).find(candidate =>
    Object.values(candidate.participants ?? {}).some(participant =>
      participant.tokenUuid === String(token?.uuid ?? "")
    )
  );
  return finishLifecycleSession(
    session,
    "INVALID",
    "participant-token-deleted",
    `token-deleted-${session?.id ?? "none"}-${token?.id ?? "unknown"}`
  );
}
