import { saveCompetenceForgeAuthoritative } from "../competencies/competence-forge-save-service.js";
import { COMPETENCE_IMPORT_SOCKET_ACTION, importCompetenceAuthoritative } from "../competencies/competence-import-service.js";
import { commandRegistry } from "./runtime-foundation.js";
import { authorityService } from "../core/authority-service.js";

const SOCKET_COMMANDS = Object.freeze({
  mtrolSaveCompetenceForge: "competence.forge-save",
  [COMPETENCE_IMPORT_SOCKET_ACTION]: "competence.import"
});

export function registerCompetenceCommands(registry = commandRegistry) {
  if (!registry.has("competence.forge-save")) {
    // Sin recibo: un reenvío se reconoce por contenido (contrato §21.3).
    registry.register("competence.forge-save", (payload, context) =>
      saveCompetenceForgeAuthoritative(payload, { requestingUserId: context.requestingUserId }),
    { scope: "world", idempotent: false });
  }
  if (!registry.has("competence.import")) {
    // Sin recibo: repetir el pedido se rechaza porque la competencia ya está.
    registry.register("competence.import", (payload, context) =>
      importCompetenceAuthoritative(payload, { requestingUserId: context.requestingUserId }),
    { scope: "world", idempotent: false });
  }
  return registry;
}

export function getCompetenceCommandForSocketAction(action) {
  return Object.hasOwn(SOCKET_COMMANDS, action) ? SOCKET_COMMANDS[action] : null;
}

export async function dispatchCompetenceSocketCommand(request = {}) {
  const command = getCompetenceCommandForSocketAction(request.action);
  if (!command) return { handled: false, result: null };
  registerCompetenceCommands();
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
