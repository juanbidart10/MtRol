import {
  createReadyDamageActionAuthoritative,
  getPendingAction,
  serializePendingAction
} from "../actions/action-engine.js";
import {
  cancelResolvedDamageAuthoritative,
  executeResolvedDamageAuthoritative,
  queryDamageOperationAuthoritative,
  serializeResolvedDamageResult
} from "../actions/action-damage-engine.js";
import { commandRegistry } from "./runtime-foundation.js";
import { authorityService } from "../core/authority-service.js";

const SOCKET_COMMANDS = Object.freeze({
  mtrolCreateReadyDamageAction: "action.ready-damage-create",
  mtrolExecuteResolvedDamage: "action.resolved-damage-execute",
  mtrolCancelResolvedDamage: "action.resolved-damage-cancel",
  // CORE-01 R3: consulta/reconciliación de la operación de daño original.
  mtrolQueryDamageOperation: "action.resolved-damage-query"
});
const SERVICES = Object.freeze({
  createReady: createReadyDamageActionAuthoritative,
  executeDamage: executeResolvedDamageAuthoritative,
  cancelDamage: cancelResolvedDamageAuthoritative,
  queryDamage: queryDamageOperationAuthoritative,
  getPending: getPendingAction,
  serialize: serializePendingAction
});

/** Wire projection formerly in sockets.js. Preserve the public response exactly. */
export { serializeResolvedDamageResult };

export function registerActionCommands(registry = commandRegistry, services = SERVICES) {
  // Domain keeps its existing Combat lookup, guards and damage/resource receipts.
  // Routing cleanup does not add a second idempotency layer or change roll timing.
  const options = { scope: "world", idempotent: false };
  if (!registry.has("action.ready-damage-create")) {
    registry.register("action.ready-damage-create", async (payload, context) => ({
      pendingAction: services.serialize(await services.createReady(payload.pendingAction ?? {}, {
        requestingUserId: context.requestingUserId
      }))
    }), options);
  }
  if (!registry.has("action.resolved-damage-execute")) {
    registry.register("action.resolved-damage-execute", async (payload, context) => {
      // operationId: identidad lógica estable (reenvío idempotente, R3).
      const result = await services.executeDamage(payload.pendingActionId, {
        requestingUserId: context.requestingUserId,
        ...(typeof payload.operationId === "string" && payload.operationId
          ? { operationId: payload.operationId }
          : {})
      });
      return {
        pendingAction: services.serialize(services.getPending(payload.pendingActionId)),
        damageResult: serializeResolvedDamageResult(result)
      };
    }, options);
  }
  if (typeof services.cancelDamage === "function" && !registry.has("action.resolved-damage-cancel")) {
    registry.register("action.resolved-damage-cancel", async (payload, context) => ({
      pendingAction: services.serialize(await services.cancelDamage(payload.pendingActionId, {
        requestingUserId: context.requestingUserId,
        // CORE-01 R5: decisión MP explícita del GM al cerrar un daño ambiguo.
        ...(typeof payload.mpDecision === "string" && payload.mpDecision
          ? { mpDecision: payload.mpDecision }
          : {})
      }))
    }), options);
  }
  if (typeof services.queryDamage === "function" && !registry.has("action.resolved-damage-query")) {
    registry.register("action.resolved-damage-query", async (payload, context) => {
      const outcome = await services.queryDamage(payload.pendingActionId, {
        requestingUserId: context.requestingUserId,
        operationId: typeof payload.operationId === "string" ? payload.operationId : null
      });
      return {
        ...outcome,
        pendingAction: services.serialize(outcome.pendingAction ?? null),
        damageResult: outcome.damageResult ? serializeResolvedDamageResult(outcome.damageResult) : null
      };
    }, options);
  }
  return registry;
}

export function getActionCommandForSocketAction(action) {
  return Object.hasOwn(SOCKET_COMMANDS, action) ? SOCKET_COMMANDS[action] : null;
}

export async function dispatchActionSocketCommand(request = {}) {
  const command = getActionCommandForSocketAction(request.action);
  if (!command) return { handled: false, result: null };
  registerActionCommands();
  const payload = request.payload ?? {};
  const result = await commandRegistry.dispatch({
    command,
    transactionId: request.transactionId ?? payload.transactionId ?? request.requestId,
    payload
  }, {
    requestingUserId: request.requestingUserId,
    isPrimaryGM: authorityService.isPrimaryGM()
  });
  return { handled: true, result };
}
