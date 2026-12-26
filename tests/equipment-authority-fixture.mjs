// Fixture A2 (DND-01 R2). No es un test: instala una autoridad de equipamiento
// en proceso (Primary GM "gm") para suites unitarias que llaman a
// equiparObjeto/desequiparObjeto. Los usuarios no Primary viajan por un
// loopback que reproduce requestPrimaryGM → socket → command registry.
import { TransactionCoordinator } from "../scripts/runtime/transaction-coordinator.js";
import { ReceiptStore } from "../scripts/runtime/receipt-store.js";
import { ActorRuntimeRepository } from "../scripts/runtime/actor-runtime-repository.js";
import { AuthorityService } from "../scripts/core/authority-service.js";
import { configureEquipmentAuthorityForTests } from "../scripts/items/equipment-engine.js";
import { dispatchEquipmentSocketCommand } from "../scripts/runtime/equipment-commands.js";

export function createEquipmentAuthorityHarness({
  gmId = "gm",
  playerIds = ["owner", "observer"],
  getCurrentUser = () => globalThis.game?.user ?? null
} = {}) {
  const actors = new Map();
  const users = [
    { id: gmId, isGM: true, active: true },
    ...playerIds.map(id => ({ id, isGM: false, active: true }))
  ];
  const authority = new AuthorityService({
    getUsers: () => users,
    getCurrentUser: () => users.find(user => user.id === gmId)
  });
  const store = new ReceiptStore({ repository: new ActorRuntimeRepository() });
  const coordinator = new TransactionCoordinator({
    combatReceiptStore: store,
    actorReceiptStore: store,
    authority
  });
  let counter = 0;

  configureEquipmentAuthorityForTests({
    authority,
    transactionCoordinator: coordinator,
    reservationLedger: null,
    resolveActor: async uuid => actors.get(uuid) ?? null,
    getCurrentUser,
    createTransactionId: () => `equipment-tx-${++counter}`,
    requestPrimaryGM: async (action, payload, options = {}) => {
      const requestingUserId = getCurrentUser()?.id ?? null;
      try {
        const dispatched = await dispatchEquipmentSocketCommand({
          action,
          payload,
          transactionId: options.transactionId ?? payload?.transactionId,
          requestingUserId
        }, { isPrimaryGM: true });
        return { ok: true, error: null, result: dispatched.result };
      } catch (error) {
        return { ok: false, error: error.message, reasonCode: error.reasonCode ?? "COMMAND_REJECTED", result: null };
      }
    }
  });

  return {
    users,
    authority,
    store,
    coordinator,
    register(actor) {
      actors.set(actor.uuid, actor);
      return actor;
    }
  };
}
