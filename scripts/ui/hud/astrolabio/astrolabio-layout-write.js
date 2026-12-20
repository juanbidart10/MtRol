// HUD Astrolabio · escritura acotada del layout por usuario+actor (Fase 1, funciones puras; AST-01 nivel puro).
// Subclave aprobada (D-04): flags.mtrol.actionHud.layout.<actorId> en el User, separada de las asignaciones
// (actionHud.actors.<actorId>). Cada gesto escribe SOLO sus campos: una posición obsoleta nunca pisa escala ni
// bloqueo cambiados por otro cliente. Sin CAS: entre clientes del mismo usuario rige la última confirmación válida
// por campo (limitación documentada de Foundry). La interacción y la escritura efectiva son Fase 3.
import { clampAstrolabioScale } from "./astrolabio-placement.js";

const DOCUMENT_ID = /^[A-Za-z0-9]{16}$/;
const FLAG_ROOT = "flags.mtrol";
const LAYOUT_KEY = "actionHud.layout";
export const ASTROLABIO_LAYOUT_CHANGE_KINDS = Object.freeze(["position", "scale", "lock"]);

const isNumber = value => typeof value === "number" && Number.isFinite(value);
const clamp01 = value => Math.min(1, Math.max(0, value));
const invalidChange = detail => {
  const error = new TypeError(`buildAstrolabioLayoutUpdate: cambio inválido (${detail})`);
  error.code = "ASTROLABIO_LAYOUT_INVALID_CHANGE";
  return error;
};
// Dirección 20/12: solo actor.id / user.id con ^[A-Za-z0-9]{16}$. Nunca uuid de actor/token ni concatenaciones.
// Falla cerrada en persistencia con diagnóstico; la lectura/render de entradas legacy no pasa por acá.
const assertDocumentId = (value, field) => {
  if (typeof value !== "string" || !DOCUMENT_ID.test(value)) {
    const error = new TypeError(`astrolabioLayout: ${field} inválido (se requiere id de documento de 16 alfanuméricos)`);
    error.code = "ASTROLABIO_LAYOUT_INVALID_IDENTITY";
    error.field = field;
    throw error;
  }
  return value;
};

/** Captura la identidad al comenzar el gesto. Devuelve un objeto nuevo congelado `{userId, actorId}`. */
export function captureAstrolabioLayoutIdentity({ userId, actorId } = {}) {
  return Object.freeze({ userId: assertDocumentId(userId, "userId"), actorId: assertDocumentId(actorId, "actorId") });
}

/** Clave para `User#setFlag("mtrol", …)` / `getFlag`. */
export function astrolabioLayoutFlagPath(actorId) {
  return `${LAYOUT_KEY}.${assertDocumentId(actorId, "actorId")}`;
}

/**
 * Payload de `User#update` con claves punteadas, acotado al tipo de cambio:
 * position → {x,y} · scale → {scale} · lock → {lock}. Cambio inválido → TypeError code ASTROLABIO_LAYOUT_INVALID_CHANGE.
 */
export function buildAstrolabioLayoutUpdate({ identity, change } = {}) {
  const { userId, actorId } = captureAstrolabioLayoutIdentity(identity ?? {});
  const prefix = `${FLAG_ROOT}.${astrolabioLayoutFlagPath(actorId)}`;
  const update = {};
  switch (change?.kind) {
    case "position":
      if (!isNumber(change.x) || !isNumber(change.y)) throw invalidChange("position requiere x,y numéricos");
      update[`${prefix}.x`] = clamp01(change.x);
      update[`${prefix}.y`] = clamp01(change.y);
      break;
    case "scale":
      if (!isNumber(change.scale)) throw invalidChange("scale requiere número");
      update[`${prefix}.scale`] = clampAstrolabioScale(change.scale);
      break;
    case "lock":
      // B-R2-04: solo booleanos; cualquier otro valor se rechaza sin payload.
      if (typeof change.lock !== "boolean") throw invalidChange("lock requiere booleano");
      update[`${prefix}.lock`] = change.lock;
      break;
    default:
      throw invalidChange(`tipo ${String(change?.kind)}`);
  }
  return Object.freeze({ userId, update: Object.freeze(update) });
}

/**
 * Revalida al confirmar (B-R2-03): valida el patrón estricto de usuario y actor, capturados y actuales, y luego
 * la igualdad. Cualquier fallo cancela el gesto (cero escrituras cruzadas).
 * @returns {{ok:true} | {ok:false, reason:"IDENTITY_UNAVAILABLE"|"INVALID_IDENTITY"|"USER_CHANGED"|"ACTOR_CHANGED", field?:string}}
 */
export function revalidateAstrolabioLayoutIdentity(captured, current) {
  if (!captured || !current || typeof captured !== "object" || typeof current !== "object") {
    return { ok: false, reason: "IDENTITY_UNAVAILABLE" };
  }
  for (const [source, identity] of [["captured", captured], ["current", current]]) {
    for (const field of ["userId", "actorId"]) {
      const value = identity[field];
      if (typeof value !== "string" || !DOCUMENT_ID.test(value)) return { ok: false, reason: "INVALID_IDENTITY", field: `${source}.${field}` };
    }
  }
  if (current.userId !== captured.userId) return { ok: false, reason: "USER_CHANGED" };
  if (current.actorId !== captured.actorId) return { ok: false, reason: "ACTOR_CHANGED" };
  return { ok: true };
}
