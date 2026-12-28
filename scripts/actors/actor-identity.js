// Identidad de Actors de MTROL: qué tipo es y si dos referencias son el mismo personaje.
// No autoriza ni valida la estructura: el permiso y la disponibilidad se comprueban aparte.
export { isMtrolActor } from "../items/item-invariants.js";

/** Actor de un token no vinculado: comparte `id` con su Actor base y con sus otros tokens. */
export function isSyntheticActor(actor) {
  return actor?.isToken === true || /(?:^|\.)Token\./.test(String(actor?.uuid ?? ""));
}

/**
 * ¿`candidate` ({ id, uuid }) es este Actor? Manda el uuid. Un token no vinculado
 * sólo coincide por id con datos anteriores que no guardaron uuid; el Actor base
 * conserva la coincidencia por id, porque su ficha puede manejar a su token.
 */
export function representsActor(actor, candidate) {
  if (!actor || !candidate) return false;
  if (actor.uuid && actor.uuid === candidate.uuid) return true;
  if (!actor.id || actor.id !== candidate.id) return false;
  return !isSyntheticActor(actor) || !candidate.uuid;
}

/** Objetivo de una acción pendiente, con la misma regla. */
export function isPendingActionTarget(pendingAction, actor) {
  return representsActor(actor, { id: pendingAction?.targetActorId, uuid: pendingAction?.targetActorUuid });
}

/** Resuelve un uuid sin esperar. Nunca reemplaza un token no vinculado por su Actor base. */
export function getActorByUuidSync(uuid) {
  const text = String(uuid ?? "");
  let actor = null;
  try { actor = globalThis.fromUuidSync?.(text) ?? null; } catch { /* referencia que no se puede resolver */ }
  if (actor || isSyntheticActor({ uuid: text })) return actor;
  return globalThis.game?.actors?.get?.(text.split(".").at(-1)) ?? null;
}
