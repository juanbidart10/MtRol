import {
  acceptTradeSessionAuthoritative,
  cancelTradeSessionAuthoritative,
  cancelTradeSessionByGMAuthoritative,
  confirmTradeSessionAuthoritative,
  createTradeSessionAuthoritative,
  pauseTradeSessionAuthoritative,
  recoverTradeSessionByGMAuthoritative,
  resumeTradeSessionAuthoritative,
  setTradeOfferAuthoritative
} from "../trade/trade-authority.js";
import { buildPublicTradeSessionView } from "../trade/trade-view-model.js";
import { bindTradeReceiptScope, tradeReceiptScope } from "../trade/trade-runtime-repository.js";
import { isPrimaryActiveGM } from "../core/socket-requests.js";
import { liveAuthorityScope } from "./authority-boundary.js";
import { commandRegistry } from "./runtime-foundation.js";

const SOCKET_COMMANDS = Object.freeze({
  mtrolTradeCreateSession: "trade.create",
  mtrolTradeAcceptSession: "trade.accept",
  mtrolTradeSetOffer: "trade.offer-set",
  mtrolTradeConfirm: "trade.confirm",
  mtrolTradeCancel: "trade.cancel",
  mtrolTradeGMCancel: "trade.gm-cancel",
  mtrolTradePause: "trade.pause",
  mtrolTradeResume: "trade.resume"
});

let registered = false;

function registration({ idempotent = true } = {}) {
  return {
    idempotent,
    scope: "world",
    receiptTarget: (_payload, context) => bindTradeReceiptScope(tradeReceiptScope, context.authority)
  };
}

function wrap(handler) {
  return async (payload, context, envelope) => {
    const session = buildPublicTradeSessionView(await handler(payload, {
      requestingUserId: context.requestingUserId,
      authority: context.authority
    }));
    return {
      ok: true,
      transactionId: envelope.transactionId,
      status: "completed",
      changed: true,
      reasonCode: null,
      session,
      result: { session }
    };
  };
}

// TRADE-GM-RECOVERY-01: sólo local. No figura en SOCKET_COMMANDS, así que ningún
// otro cliente puede pedirlo.
async function recoverByGM(payload, context, envelope) {
  const recovery = await recoverTradeSessionByGMAuthoritative(payload, {
    requestingUserId: context.requestingUserId,
    authority: context.authority
  });
  return {
    ok: recovery.outcome === "closed",
    transactionId: envelope.transactionId,
    status: "completed",
    changed: recovery.outcome === "closed" || recovery.itemsChanged === true,
    reasonCode: recovery.reasonCode,
    result: recovery
  };
}

export function registerTradeCommands() {
  if (registered) return commandRegistry;
  registered = true;
  commandRegistry.register("trade.create", wrap(createTradeSessionAuthoritative), registration());
  commandRegistry.register("trade.accept", wrap(acceptTradeSessionAuthoritative), registration());
  commandRegistry.register("trade.offer-set", wrap(setTradeOfferAuthoritative), registration());
  commandRegistry.register("trade.confirm", wrap(confirmTradeSessionAuthoritative), registration());
  commandRegistry.register("trade.cancel", wrap(cancelTradeSessionAuthoritative), registration());
  commandRegistry.register("trade.gm-cancel", wrap(cancelTradeSessionByGMAuthoritative), registration());
  commandRegistry.register("trade.pause", wrap(pauseTradeSessionAuthoritative), registration());
  commandRegistry.register("trade.resume", wrap(resumeTradeSessionAuthoritative), registration());
  commandRegistry.register("trade.gm-recover", recoverByGM, registration());
  return commandRegistry;
}

export function getTradeCommandForSocketAction(action) {
  return SOCKET_COMMANDS[action] ?? null;
}

export async function dispatchTradeSocketCommand(data = {}) {
  const command = getTradeCommandForSocketAction(data.action);
  if (!command) return { handled: false, result: null };
  registerTradeCommands();
  const payload = { ...(data.payload ?? {}) };
  const transactionId = String(
    data.transactionId ?? payload.transactionId ?? payload.operationId ??
    `legacy:${data.action}:${data.requestId ?? foundry.utils.randomID()}`
  );
  // TRADE-AUTH-01: un único scope por comando, capturado al entrar, para el
  // receipt del comando y para todas las escrituras de la operación.
  const isPrimaryGM = isPrimaryActiveGM();
  const result = await commandRegistry.dispatch({ command, transactionId, payload }, {
    requestingUserId: data.requestingUserId,
    isPrimaryGM,
    authority: isPrimaryGM ? liveAuthorityScope() : null
  });
  return { handled: true, result };
}

/** Devuelve la respuesta de §5.3: `closed` o `held`. Un rechazo previo lanza. */
export async function dispatchTradeRecoveryLocal(payload = {}) {
  if (!game.user?.isGM || !isPrimaryActiveGM()) {
    throw Object.assign(new Error("Sólo el GM principal puede cerrar un comercio en revisión."), { reasonCode: "NOT_PRIMARY_GM" });
  }
  registerTradeCommands();
  const { sessionId, executionId, expectedVerdict, evidence, operationId } = payload;
  const response = await commandRegistry.dispatch({
    command: "trade.gm-recover",
    transactionId: String(operationId ?? ""),
    payload: { sessionId, executionId, expectedVerdict, evidence, operationId }
  }, {
    requestingUserId: game.user.id,
    isPrimaryGM: true,
    authority: liveAuthorityScope()
  });
  return response.result;
}

export async function dispatchTradeCommandLocal(action, payload = {}, requestingUserId = game.user?.id) {
  return (await dispatchTradeSocketCommand({
    action,
    transactionId: payload.transactionId ?? payload.operationId,
    requestingUserId,
    payload
  })).result;
}
