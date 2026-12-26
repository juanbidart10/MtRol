// FORGE-01 V1b — Envío del guardado de la Forja.
//
// Única puerta de la interfaz hacia la autoridad: el Primary GM despacha el
// mismo comando que recibe por socket y los demás se lo piden.
import { isPrimaryActiveGM, requestPrimaryGM } from "../core/socket-requests.js";
import { dispatchCompetenceSocketCommand } from "../runtime/competence-commands.js";

const SAVE_ACTION = "mtrolSaveCompetenceForge";

export async function requestCompetenceForgeSave(itemUuid, changes) {
  const payload = { itemUuid, changes };
  if (isPrimaryActiveGM()) {
    const { result } = await dispatchCompetenceSocketCommand({
      action: SAVE_ACTION, requestId: foundry.utils.randomID(), requestingUserId: game.user.id, payload
    });
    return result;
  }
  const response = await requestPrimaryGM(SAVE_ACTION, payload, { notifyOnTimeout: false });
  if (!response?.ok) throw new Error(response?.error ?? "No se pudo guardar la habilidad.");
  return response.result;
}
