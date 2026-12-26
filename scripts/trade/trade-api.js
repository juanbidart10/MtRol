import {
  requestPrimaryGM
} from "../core/socket-requests.js";

import {
  getGMTradeMonitorViewAuthoritative,
  getTradeRecoveryReport,
  getTradeRecoveryView,
  listTradeReviews,
  observeTradeSessionsAuthoritative
} from "./trade-authority.js";

import {
  buildParticipantTradeView,
  buildPrivateInventoryView,
  buildPublicTradeSessionView,
  buildTradeItemInspectorView,
  findPublicOfferEntry
} from "./trade-view-model.js";

import { buildGMTradeMonitorView } from "./trade-gm-view-model.js";
import { tradeAuditService } from "./trade-audit-service.js";
import { isPrimaryActiveGM } from "../core/socket-requests.js";
import { dispatchTradeCommandLocal, dispatchTradeRecoveryLocal } from "../runtime/trade-commands.js";

const clientSessions = new Map();
const TERMINAL_SESSION_STATES = new Set(["CANCELLED", "COMPLETED", "INVALID"]);
let clientAuthorityKey = null;

function createOperationId() {
  return foundry.utils.randomID?.() ?? crypto.randomUUID();
}

function withOperationId(payload = {}) {
  return {
    ...payload,
    operationId: String(payload.operationId ?? "").trim() || createOperationId()
  };
}

async function requestTrade(action, payload) {
  const normalized = withOperationId(payload);

  if (game.user?.isGM) {
    const result = await dispatchTradeCommandLocal(action, normalized, game.user.id);
    const session = result?.session ?? null;
    if (session?.id) cacheClientSession(session, "local-command");
    return session;
  }

  const response = await requestPrimaryGM(action, normalized);
  if (!response.ok) throw new Error(response.error ?? "La operación de comercio fue rechazada.");
  const session = response.result?.session ?? null;
  if (session?.id) cacheClientSession(session, "request-response");
  return session;
}

function cacheClientSession(rawSession, reason) {
  const session = buildPublicTradeSessionView(rawSession);
  if (!session?.id) return null;
  clientSessions.set(session.id, foundry.utils.deepClone?.(session) ?? structuredClone(session));
  Hooks.callAll("mtrolTradeSessionUpdated", session, reason);
  if (TERMINAL_SESSION_STATES.has(session.state)) clientSessions.delete(session.id);
  return session;
}

export function receiveTradeSessionSync(data = {}) {
  if (!data.targetUserIds?.includes?.(game.user?.id)) return false;
  return Boolean(cacheClientSession(data.session, data.reason ?? "session-updated"));
}

export function receiveTradeGMSessionSync(data = {}) {
  if (!game.user?.isGM || !data.targetGMUserIds?.includes?.(game.user.id)) return false;
  return Boolean(cacheClientSession(data.session, data.reason ?? "gm-session-updated"));
}

export function receiveTradeAuthorityReset(data = {}) {
  const authority = data.authority ?? null;
  const nextAuthorityKey = authority?.gmUserId && authority?.epoch
    ? `${authority.gmUserId}:${authority.epoch}`
    : null;

  if (clientAuthorityKey !== nextAuthorityKey) {
    clientSessions.clear();
    clientAuthorityKey = nextAuthorityKey;
  }

  for (const sessionId of data.invalidatedSessionIds ?? []) {
    clientSessions.delete(sessionId);
  }
  Hooks.callAll("mtrolTradeAuthorityReset", authority);
  return true;
}

export const tradeClientApi = {
    createSession: payload => requestTrade("mtrolTradeCreateSession", payload),
    acceptSession: payload => requestTrade("mtrolTradeAcceptSession", payload),
    setOffer: payload => requestTrade("mtrolTradeSetOffer", payload),
    confirm: payload => requestTrade("mtrolTradeConfirm", payload),
    cancel: payload => requestTrade("mtrolTradeCancel", payload),
    cancelByGM: payload => {
      if (!game.user?.isGM) return Promise.reject(new Error("La intervención de comercio es exclusiva para GM."));
      const normalized = withOperationId(payload);
      if (isPrimaryActiveGM()) {
        return dispatchTradeCommandLocal("mtrolTradeGMCancel", normalized, game.user.id)
          .then(result => result?.session ?? null);
      }
      return requestPrimaryGM("mtrolTradeGMCancel", normalized).then(response => {
        if (!response.ok) throw new Error(response.error ?? "La cancelación GM fue rechazada.");
        return response.result?.session ?? null;
      });
    },
    pause: payload => {
      if (!game.user?.isGM) return Promise.reject(new Error("La pausa de comercio es exclusiva para GM."));
      const normalized = withOperationId(payload);
      if (isPrimaryActiveGM()) {
        return dispatchTradeCommandLocal("mtrolTradePause", normalized, game.user.id)
          .then(result => result?.session ?? null);
      }
      return requestPrimaryGM("mtrolTradePause", normalized).then(response => {
        if (!response.ok) throw new Error(response.error ?? "La pausa fue rechazada.");
        return response.result?.session ?? null;
      });
    },
    resume: payload => {
      if (!game.user?.isGM) return Promise.reject(new Error("La reanudación de comercio es exclusiva para GM."));
      const normalized = withOperationId(payload);
      if (isPrimaryActiveGM()) {
        return dispatchTradeCommandLocal("mtrolTradeResume", normalized, game.user.id)
          .then(result => result?.session ?? null);
      }
      return requestPrimaryGM("mtrolTradeResume", normalized).then(response => {
        if (!response.ok) throw new Error(response.error ?? "La reanudación fue rechazada.");
        return response.result?.session ?? null;
      });
    },
    getSession: sessionId => {
      const session = clientSessions.get(String(sessionId ?? ""));
      return session
        ? foundry.utils.deepClone?.(session) ?? structuredClone(session)
        : null;
    },
    listSessions: () => [...clientSessions.values()].map(session =>
      foundry.utils.deepClone?.(session) ?? structuredClone(session)
    ),
    getMyInventory: async (sessionId, actor = null) => {
      const session = clientSessions.get(String(sessionId ?? ""));
      if (!session) throw new Error("La sesión de comercio no existe en la caché local.");
      const participant = Object.values(session.participants ?? {}).find(candidate =>
        candidate.userId === game.user?.id
      );
      if (!participant) throw new Error("El usuario no participa de esta sesión.");
      const localActor = actor ?? await fromUuid(participant.actorUuid);
      return buildPrivateInventoryView({ session, actor: localActor, user: game.user });
    },
    getMyTradeView: async (sessionId, actor = null) => {
      const session = clientSessions.get(String(sessionId ?? ""));
      if (!session) throw new Error("La sesión de comercio no existe en la caché local.");
      const participant = Object.values(session.participants ?? {}).find(candidate =>
        candidate.userId === game.user?.id
      );
      if (!participant) throw new Error("El usuario no participa de esta sesión.");
      const localActor = actor ?? await fromUuid(participant.actorUuid);
      return buildParticipantTradeView({ session, actor: localActor, user: game.user });
    },
    inspectOfferItem: (sessionId, itemReference) => {
      const session = clientSessions.get(String(sessionId ?? ""));
      if (!session) throw new Error("La sesión de comercio no existe en la caché local.");
      const participant = Object.values(session.participants ?? {}).some(candidate =>
        candidate.userId === game.user?.id
      );
      if (!participant && !game.user?.isGM) {
        throw new Error("El usuario no puede inspeccionar esta sesión.");
      }
      return buildTradeItemInspectorView(findPublicOfferEntry(session, itemReference));
    },
    observeSessions: options => {
      if (!game.user?.isGM) throw new Error("La supervisión de comercio es exclusiva para GM.");
      if (isPrimaryActiveGM()) return observeTradeSessionsAuthoritative(options);
      return [...clientSessions.values()];
    },
    getGMMonitorView: async sessionId => {
      if (!game.user?.isGM) throw new Error("La supervisión de comercio es exclusiva para GM.");
      if (isPrimaryActiveGM()) return getGMTradeMonitorViewAuthoritative(sessionId);
      const session = clientSessions.get(String(sessionId ?? ""));
      if (!session) throw new Error("La sesión GM no está disponible localmente.");
      const reservations = ["participantA", "participantB"].flatMap(participantKey =>
        (session.publicOffers?.[participantKey] ?? []).map(entry => ({
          actorUuid: session.participants[participantKey].actorUuid,
          itemUuid: entry.itemUuid,
          itemId: entry.itemId,
          quantity: entry.quantity,
          sessionId: session.id,
          participantKey
        }))
      );
      return buildGMTradeMonitorView({ session, user: game.user, reservations, timeline: [] });
    },
    getAuditHistory: filters => tradeAuditService.getHistory(filters, game.user),
    getAuditTimeline: sessionId => tradeAuditService.getTimeline(sessionId, game.user),
    openGMMonitor: async sessionId => {
      if (!game.user?.isGM) throw new Error("La supervisión de comercio es exclusiva para GM.");
      const { openTradeGMMonitor } = await import("./trade-gm-runtime.js");
      return openTradeGMMonitor(sessionId);
    },
    openAuditHistory: async () => {
      if (!game.user?.isGM) throw new Error("El historial de comercio es exclusivo para GM.");
      const { openTradeAuditHistory } = await import("./trade-gm-runtime.js");
      return openTradeAuditHistory();
    },
    // TRADE-GM-RECOVERY-01. Leer puede cualquier GM; actuar, sólo el Primary.
    listReviews: () => listTradeReviews(),
    getRecoveryView: sessionId => getTradeRecoveryView(sessionId),
    getRecoveryReport: sessionId => getTradeRecoveryReport(sessionId),
    recoverByGM: async payload => dispatchTradeRecoveryLocal(withOperationId(payload)),
    openRecovery: async (sessionId = null) => {
      if (!game.user?.isGM) throw new Error("La revisión de comercios es exclusiva para GM.");
      const { openTradeRecovery } = await import("./trade-gm-runtime.js");
      return openTradeRecovery(sessionId);
    }
};

export function installTradeApi() {
  game.mtrol = game.mtrol || {};
  game.mtrol.trade = tradeClientApi;
  return tradeClientApi;
}
