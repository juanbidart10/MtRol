// Copia de una habilidad a un personaje (arrastre a la ficha).
//
// DEC-CATALOG-UNIQUE-01: un personaje no puede tener dos competencias con el
// mismo technicalId canónico, porque las fórmulas que lo citan resuelven a 0
// (competency-formula-context.js). Comprobar y crear ocurre en el Primary GM,
// en una cola por personaje y competencia, para que dos copias simultáneas (del
// mismo GM o de GM distintos) no entren las dos. Nunca se compara por nombre.
import { MTROL_COOLDOWN_FLAG } from "../combat/turn-state.js";
import { authorityService } from "../core/authority-service.js";
import { isPrimaryActiveGM, requestPrimaryGM, SOCKET_TIMEOUT_REASON_CODE } from "../core/socket-requests.js";
import { isMtrolCompetence } from "../items/item-invariants.js";
import { createItemTransferSnapshot, reconstructItemTransferData } from "../items/item-transfer-data.js";
import { authoritativeWrite, liveAuthorityScope } from "../runtime/authority-boundary.js";
import { isCanonicalCompetencyTechnicalId } from "./competency-catalog.js";

export const COMPETENCE_IMPORT_SOCKET_ACTION = "mtrolImportCompetence";

const importQueues = new Map();

// `userMessage`: motivo que la ficha le muestra tal cual al GM.
function fail(reasonCode, message) {
  throw Object.assign(new Error(message), { reasonCode, userMessage: message });
}

async function runInQueue(key, operation) {
  const previous = importQueues.get(key) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  importQueues.set(key, current);
  try {
    return await current;
  } finally {
    if (importQueues.get(key) === current) importQueues.delete(key);
  }
}

function technicalIdOf(item) {
  return String(item?.system?.technicalId ?? "").trim();
}

export function isCatalogCompetence(item) {
  return isMtrolCompetence(item) && isCanonicalCompetencyTechnicalId(technicalIdOf(item));
}

export function assertNoDuplicateCompetency(actor, item) {
  if (!isCatalogCompetence(item)) return;
  const existing = Array.from(actor.items ?? []).find(candidate =>
    isMtrolCompetence(candidate) && technicalIdOf(candidate) === technicalIdOf(item));
  if (!existing) return;
  fail("COMPETENCE_ALREADY_PRESENT", `El personaje ya tiene la competencia ${existing.name}. No se agregó otra: ` +
    "dos iguales anulan las fórmulas que la usan.");
}

// Copia fiel e independiente. No viajan la identidad del documento de origen ni
// su estado de uso: enfriamiento en curso y lugar en la barra de combate.
export async function createCompetenceCopy(actor, item) {
  const id = foundry.utils.randomID();
  const { data } = reconstructItemTransferData(createItemTransferSnapshot(item), {
    destinationItemUuid: `${actor.uuid}.Item.${id}`
  });
  delete data.flags?.mtrol?.[MTROL_COOLDOWN_FLAG];
  return actor.createEmbeddedDocuments("Item", [{ ...data, _id: id }], { keepId: true });
}

// Rol y permiso se leen de nuevo, por ID, en cada frontera: durante una espera
// Foundry puede cambiar el usuario o reemplazar su documento, así que una
// referencia guardada al empezar no sirve como evidencia.
export function assertCanAddItems(userId, actor = null) {
  // Sin conexión Foundry deja la creación en cola y la envía al volver, cuando ya
  // nadie la compara con lo que se agregó mientras tanto.
  if (game.socket?.connected === false) {
    fail("COMPETENCE_IMPORT_OFFLINE", "Se perdió la conexión con el servidor. No se agregó nada: volvé a intentarlo al reconectar.");
  }
  const current = userId ? [
    authorityService.resolveUser(userId),
    game.user?.id === userId ? game.user : null
  ].filter(Boolean) : [];
  if (!current.length || current.some(user => user.isGM !== true)) {
    fail("COMPETENCE_IMPORT_FORBIDDEN", "Sólo un GM puede agregar objetos o habilidades a un personaje.");
  }
  if (typeof actor?.canUserModify === "function" && current.some(user => !actor.canUserModify(user, "update"))) {
    fail("COMPETENCE_IMPORT_FORBIDDEN", "Ya no hay permiso para modificar este personaje. No se agregó nada.");
  }
}

export async function importCompetenceAuthoritative({ actorUuid, dropData } = {}, {
  requestingUserId = game.user?.id
} = {}) {
  assertCanAddItems(requestingUserId);
  // El Primary se fija al recibir el pedido: si cambia durante una espera, este
  // cliente ya no escribe.
  const authority = liveAuthorityScope();
  const item = await Item.implementation.fromDropData(dropData ?? {});
  if (!isCatalogCompetence(item)) fail("COMPETENCE_SOURCE_INVALID", "La competencia arrastrada ya no existe o cambió.");

  return runInQueue(`${actorUuid}|${technicalIdOf(item)}`, async () => {
    const actor = await fromUuid(String(actorUuid ?? ""));
    if (typeof actor?.createEmbeddedDocuments !== "function") fail("ACTOR_NOT_FOUND", "El personaje ya no existe.");
    const created = await authoritativeWrite(authority, "competence:import", () => {
      // Sin esperas entre estas lecturas y el envío.
      assertCanAddItems(requestingUserId, actor);
      assertCanAddItems(game.user?.id, actor);
      assertNoDuplicateCompetency(actor, item);
      return createCompetenceCopy(actor, item);
    });
    if (!created?.length) fail("COMPETENCE_IMPORT_NOT_CONFIRMED", "Foundry no confirmó la copia de la competencia.");
    return { sourceName: item.name, createdIds: created.map(document => document.id ?? document._id) };
  });
}

export async function importCompetence(actor, dropData, { user = game.user } = {}) {
  const { type, uuid, data } = dropData ?? {};
  const payload = { actorUuid: actor.uuid, dropData: { type, uuid, data } };
  if (isPrimaryActiveGM()) return importCompetenceAuthoritative(payload, { requestingUserId: user?.id });
  const response = await requestPrimaryGM(COMPETENCE_IMPORT_SOCKET_ACTION, payload, { notifyOnTimeout: false });
  if (response.ok) return response.result;
  // Sin respuesta no se sabe si llegó a crearse. Repetirlo es seguro.
  if (response.reasonCode === SOCKET_TIMEOUT_REASON_CODE) {
    fail(response.reasonCode, "El GM principal no respondió. Revisá la ficha antes de volver a arrastrar la competencia.");
  }
  return fail(response.reasonCode ?? "COMPETENCE_IMPORT_REJECTED", response.error ?? "No se pudo agregar la competencia.");
}
