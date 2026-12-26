// DND-01 R2 — wiring de transporte del command autoritativo de equipamiento.
// La lógica de dominio vive en scripts/items/equipment-engine.js (A2).
import { commandRegistry, recoveryCoordinator } from "./runtime-foundation.js";
import { authorityService } from "../core/authority-service.js";
import {
  EQUIPMENT_COMMAND,
  EQUIPMENT_SOCKET_ACTION,
  recoverEquipmentTransaction,
  registerEquipmentReservationGuard,
  runEquipmentTransitionCommand
} from "../items/equipment-engine.js";

export { EQUIPMENT_COMMAND, EQUIPMENT_SOCKET_ACTION };

export function registerEquipmentCommands() {
  if (!commandRegistry.has(EQUIPMENT_COMMAND)) {
    commandRegistry.register(EQUIPMENT_COMMAND, (payload, context, envelope) =>
      runEquipmentTransitionCommand({ ...payload, transactionId: envelope.transactionId }, {
        requestingUserId: context.requestingUserId,
        isPrimaryGM: context.isPrimaryGM === true
      }),
    // El dominio persiste su receipt de Actor vía TransactionCoordinator.
    { scope: "world", idempotent: false });
  }
  // R3: reconciliador de dominio (RecoveryCoordinator, arranque y cambio de
  // Primary) y guard del ledger compartido (frontera de adquisición).
  if (!recoveryCoordinator.hasActorReconciler(EQUIPMENT_COMMAND)) {
    recoveryCoordinator.registerActorReconciler(EQUIPMENT_COMMAND,
      // R7: el scope del pase (`{ authority }`) llega hasta la frontera efectiva.
      (actor, transactionId, options = {}) => recoverEquipmentTransaction(actor, transactionId, options));
  }
  registerEquipmentReservationGuard();
  return commandRegistry;
}

export function getEquipmentCommandForSocketAction(action) {
  return action === EQUIPMENT_SOCKET_ACTION ? EQUIPMENT_COMMAND : null;
}

/** Traducción de transporte. No acepta autorización mecánica del cliente. */
export async function dispatchEquipmentSocketCommand(request = {}, {
  isPrimaryGM = authorityService.isPrimaryGM()
} = {}) {
  const command = getEquipmentCommandForSocketAction(request.action);
  if (!command) return { handled: false, result: null };
  registerEquipmentCommands();
  const payload = request.payload ?? {};
  const result = await commandRegistry.dispatch({
    command,
    payload,
    transactionId: String(request.transactionId ?? payload.transactionId ?? "")
  }, {
    requestingUserId: request.requestingUserId,
    isPrimaryGM
  });
  return { handled: true, result };
}
