import {
  MTROL_BODY_SLOTS
} from "../constants/body-slots.js";

import {
  getDocumentById,
  getEquipmentItemForSlot,
  getEquipmentState,
  getReferencedSlotsForItem,
  isItemActuallyEquipped,
  isMtrolObject,
  normalizeEquippedFlag,
  toDocumentArray
} from "./item-invariants.js";
import { logger } from "../utils/logger.js";
import { getTradeReservedQuantity } from "../trade/trade-reservation-boundary.js";
import { sharedReservationLedger } from "../trade/trade-runtime-repository.js";
import { authorityService } from "../core/authority-service.js";
import { AuthorityScope, authoritativeWrite, resolveAuthorityScope } from "../runtime/authority-boundary.js";
import {
  MTROL_GM_REQUIRED_MESSAGE,
  SOCKET_TIMEOUT_REASON_CODE,
  requestPrimaryGM
} from "../core/socket-requests.js";
import { transactionCoordinator } from "../runtime/runtime-foundation.js";
import { createReceiptFingerprint } from "../runtime/receipt-store.js";

export const MTROL_HAND_SLOTS = [
  "manoIzq",
  "manoDer"
];

function notifyWarning(message) {
  globalThis.ui?.notifications?.warn?.(message);
}

function notifyError(message) {
  globalThis.ui?.notifications?.error?.(message);
}

export function canUserManageEquipment(
  actor,
  user = globalThis.game?.user
) {
  if (!actor || !user) return false;
  if (user.isGM === true) return true;

  if (typeof actor.testUserPermission === "function") {
    return actor.testUserPermission(user, "OWNER") === true;
  }

  return actor.isOwner === true;
}

function buildFlagUpdates(actor, equipmentState) {
  const referencedIds = new Set(
    equipmentState.entries
      .map(entry => entry.resolvedItemId)
      .filter(Boolean)
  );

  return toDocumentArray(actor.items)
    .filter(isMtrolObject)
    .map(item => ({
      item,
      desired: referencedIds.has(item.id),
      original: item.system?.equipado
    }))
    .filter(entry => entry.original !== entry.desired);
}

// R7: escritura efectiva de flags de Items embebidos; siempre cruza la frontera.
async function updateItemFlags(actor, entries, valueSelector, scope, label = "equipment:item-flags") {
  if (!entries.length) return;
  await authoritativeWrite(scope, label, () => writeItemFlags(actor, entries, valueSelector));
}

async function writeItemFlags(actor, entries, valueSelector) {

  const updates = entries.map(entry => ({
    _id: entry.item.id,
    "system.equipado": valueSelector(entry)
  }));

  if (typeof actor.updateEmbeddedDocuments === "function") {
    await actor.updateEmbeddedDocuments("Item", updates, { render: false });
    return;
  }

  await Promise.all(entries.map(entry =>
    entry.item.update(
      { "system.equipado": valueSelector(entry) },
      { render: false }
    )
  ));
}

// =========================
// Autoridad de equipamiento (DND-01 R2)
// =========================
//
// Contrato: toda mutación de slots/flags de equipamiento se ejecuta en el
// Primary GM dentro de TransactionCoordinator (receipt durable del Actor,
// serializationKey "equipment"). Los clientes no escriben: solicitan.
// Garantías: fencing local (cola del TransactionCoordinator + exclusión por
// Actor + validateWriteContext) y recovery durable (receipt + reconciliación
// slots→flags). Foundry no ofrece CAS ni fencing de servidor.

export const EQUIPMENT_SOCKET_ACTION = "mtrolEquipmentTransition";
export const EQUIPMENT_COMMAND = "equipment.transition";
export const EQUIPMENT_SERIALIZATION_KEY = "equipment";
export const EQUIPMENT_OPERATIONS = Object.freeze(["equip", "unequip"]);

export const EQUIPMENT_REASON = Object.freeze({
  IN_FLIGHT: "EQUIPMENT_TRANSITION_IN_FLIGHT",
  PAYLOAD_INVALID: "EQUIPMENT_PAYLOAD_INVALID",
  NOT_PRIMARY: "EQUIPMENT_NOT_PRIMARY_GM",
  AUTHORITY_UNAVAILABLE: "EQUIPMENT_AUTHORITY_UNAVAILABLE",
  AUTHORITY_TIMEOUT: "EQUIPMENT_AUTHORITY_TIMEOUT",
  ACTOR_NOT_FOUND: "EQUIPMENT_ACTOR_NOT_FOUND",
  PERMISSION_DENIED: "EQUIPMENT_PERMISSION_DENIED",
  ITEM_NOT_FOUND: "EQUIPMENT_ITEM_NOT_FOUND",
  NOT_EQUIPABLE: "EQUIPMENT_ITEM_NOT_EQUIPABLE",
  SLOT_INVALID: "EQUIPMENT_SLOT_INVALID",
  ITEM_RESERVED: "EQUIPMENT_ITEM_RESERVED",
  WRITE_REJECTED: "EQUIPMENT_WRITE_REJECTED",
  UPDATE_FAILED: "EQUIPMENT_UPDATE_FAILED",
  ROLLBACK_INCOMPLETE: "EQUIPMENT_ROLLBACK_INCOMPLETE",
  RECEIPT_NOT_FOUND: "EQUIPMENT_RECEIPT_NOT_FOUND",
  // R3: rechazo del guard del ledger (reserva sobre un Item equipado).
  RESERVATION_ITEM_EQUIPPED: "RESERVATION_ITEM_EQUIPPED",
  RECOVERY_REQUIRED: "RECOVERY_REQUIRED"
});

export const EQUIPMENT_RESERVATION_GUARD = "equipment";

const MESSAGES = Object.freeze({
  inFlight: "Espera a que termine el cambio de equipamiento en curso.",
  permission: "No tienes permiso para modificar el equipamiento de este Actor.",
  notOwned: "El objeto no pertenece al actor seleccionado.",
  notEquipable: "Este objeto no es equipable.",
  noSlot: "Este objeto no tiene un slot asignado.",
  slotInvalid: "El slot asignado al objeto no es valido.",
  reserved: "El objeto esta reservado por un comercio o un drop en curso.",
  timeout: "El GM no confirmo el cambio de equipamiento. Revisa la hoja antes de reintentar."
});

const DEFAULT_EQUIPMENT_AUTHORITY = Object.freeze({
  authority: authorityService,
  transactionCoordinator,
  reservationLedger: sharedReservationLedger,
  requestPrimaryGM: (...args) => requestPrimaryGM(...args),
  resolveActor: uuid => globalThis.fromUuid?.(uuid) ?? null,
  getCurrentUser: () => globalThis.game?.user ?? null,
  createTransactionId: () =>
    globalThis.foundry?.utils?.randomID?.(16) ?? globalThis.crypto?.randomUUID?.()
});

let equipmentAuthority = DEFAULT_EQUIPMENT_AUTHORITY;

/** Seam de tests: inyecta colaboradores (multi-cliente simulado). */
export function configureEquipmentAuthorityForTests(overrides = {}) {
  equipmentAuthority = Object.freeze({ ...DEFAULT_EQUIPMENT_AUTHORITY, ...overrides });
  return equipmentAuthority;
}

export function resetEquipmentAuthorityForTests() {
  equipmentAuthority = DEFAULT_EQUIPMENT_AUTHORITY;
  equipmentTransitionsInFlight.clear();
}

// Cache efímera de exclusión local por Actor (UUID canónico). Comparte equipar
// y desequipar. NO es una autoridad distribuida ni sobrevive a recargas: solo
// impide que dos hojas/llamadas del mismo cliente evalúen a la vez el mismo
// Actor. La consistencia entre clientes la da el Primary GM.
// actorUuid → { token, remote }.
const equipmentTransitionsInFlight = new Map();

// Un pedido al Primary GM ocupa el Actor mientras espera la respuesta, pero no
// escribe: si el Primary cae y este cliente hereda la autoridad, esa espera no
// debe impedirle reconciliar (la cola del TransactionCoordinator serializa).
function recoveryExclusionToken(actorUuid, transactionId) {
  const holder = equipmentTransitionsInFlight.get(actorUuid);
  return holder?.remote ? holder.token : `equipment-recovery:${transactionId}`;
}

function canonicalActorUuid(actor) {
  const uuid = String(actor?.uuid ?? "").trim();
  return uuid || null;
}

function acquireEquipmentExclusion(actorUuid, token, { remote = false } = {}) {
  if (equipmentTransitionsInFlight.has(actorUuid)) {
    return equipmentTransitionsInFlight.get(actorUuid).token === token ? "reentrant" : null;
  }
  equipmentTransitionsInFlight.set(actorUuid, { token, remote });
  return "acquired";
}

function releaseEquipmentExclusion(actorUuid, token, acquisition) {
  if (acquisition !== "acquired") return;
  if (equipmentTransitionsInFlight.get(actorUuid)?.token === token) {
    equipmentTransitionsInFlight.delete(actorUuid);
  }
}

export function isEquipmentTransitionInFlight(actorOrUuid) {
  const uuid = typeof actorOrUuid === "string" ? actorOrUuid : canonicalActorUuid(actorOrUuid);
  return Boolean(uuid && equipmentTransitionsInFlight.has(uuid));
}

function equipmentError(reasonCode, message, { noEffects = false, rolledBack = false, cause = null } = {}) {
  const error = new Error(message);
  error.reasonCode = reasonCode;
  if (noEffects) error.transactionNoEffects = true;
  if (rolledBack) error.transactionRolledBack = true;
  if (cause) error.cause = cause;
  return error;
}

async function withEquipmentExclusion(actorUuid, token, operation) {
  const acquisition = acquireEquipmentExclusion(actorUuid, token);
  if (!acquisition) {
    throw equipmentError(EQUIPMENT_REASON.IN_FLIGHT, MESSAGES.inFlight, { noEffects: true });
  }
  try {
    return await operation();
  } finally {
    releaseEquipmentExclusion(actorUuid, token, acquisition);
  }
}

function isAuthorityError(error) {
  return ["AUTHORITY_CONTEXT_STALE", "WRITE_CONTEXT_MISSING", "NOT_PRIMARY_GM"]
    .includes(error?.reasonCode);
}

async function applyEquipmentTransition(
  actor,
  slotOverrides,
  operation,
  { assertAuthority = null, authority = null } = {}
) {
  // R7: frontera efectiva. Sin scope ni guard no hay escritura silenciosa:
  // authoritativeWrite(null, …) lanza WRITE_CONTEXT_MISSING.
  const scope = authority instanceof AuthorityScope ? authority : resolveAuthorityScope({ assertAuthority });
  const nextState = getEquipmentState(actor, { slotOverrides });
  const actorChanges = {};
  const actorRollback = {};

  for (const [slot, nextReference] of Object.entries(slotOverrides)) {
    const priorReference = actor.system?.equipamiento?.[slot] ?? "";
    if (priorReference === nextReference) continue;
    actorChanges[`system.equipamiento.${slot}`] = nextReference;
    actorRollback[`system.equipamiento.${slot}`] = priorReference;
  }

  const flagUpdates = buildFlagUpdates(actor, nextState);
  const changed = Object.keys(actorChanges).length > 0 || flagUpdates.length > 0;
  let actorWasUpdated = false;
  let flagsAttempted = false;

  try {
    if (Object.keys(actorChanges).length) {
      await authoritativeWrite(scope, "equipment:actor-slots", () => actor.update(actorChanges, { render: false }));
      actorWasUpdated = true;
    }

    if (flagUpdates.length) {
      scope?.assert();
      flagsAttempted = true;
      await updateItemFlags(actor, flagUpdates, entry => entry.desired, scope);
    }
    return { ok: true, changed };
  } catch (error) {
    if (isAuthorityError(error)) {
      // La autoridad cambió: este cliente ya no puede escribir (ni revertir).
      // El nuevo Primary GM reconcilia desde el receipt durable.
      logger.error("EQUIPMENT", "equipment transition lost authority", {
        command: operation,
        actorUuid: actor?.uuid ?? actor?.id,
        status: actorWasUpdated || flagsAttempted ? "recovery-required" : "no-effects",
        reasonCode: error.reasonCode,
        slotOverrides
      });
      return {
        ok: false,
        noEffects: !actorWasUpdated && !flagsAttempted,
        rolledBack: false,
        reasonCode: actorWasUpdated || flagsAttempted ? EQUIPMENT_REASON.RECOVERY_REQUIRED : error.reasonCode,
        humanReason: error.message,
        error
      };
    }

    const rollbackErrors = [];

    if (flagsAttempted) {
      try {
        await updateItemFlags(actor, flagUpdates, entry => entry.original, scope, "equipment:item-flags-rollback");
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }

    if (actorWasUpdated && Object.keys(actorRollback).length) {
      try {
        await authoritativeWrite(scope, "equipment:actor-slots-rollback", () => actor.update(actorRollback, { render: false }));
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }

    const reasonCode = rollbackErrors.length
      ? EQUIPMENT_REASON.ROLLBACK_INCOMPLETE
      : EQUIPMENT_REASON.UPDATE_FAILED;

    logger.error("EQUIPMENT", "equipment transition failed", {
      command: operation,
      actorUuid: actor?.uuid ?? actor?.id,
      status: rollbackErrors.length ? "recovery-required" : "rolled-back",
      reasonCode,
      slotOverrides,
      error: error.message,
      rollbackErrors: rollbackErrors.map(candidate => candidate.message)
    });

    return {
      ok: false,
      noEffects: false,
      rolledBack: rollbackErrors.length === 0,
      reasonCode,
      humanReason: rollbackErrors.length
        ? `No se pudo ${operation} y la restauracion fue incompleta. Revisa la consola del GM.`
        : `No se pudo ${operation}. Se restauro el estado anterior.`,
      error
    };
  }
}

function transitionFailure(transition) {
  return equipmentError(transition.reasonCode, transition.humanReason, {
    noEffects: transition.noEffects === true,
    rolledBack: transition.rolledBack === true,
    cause: transition.error ?? null
  });
}

function validateEquipTarget(actor, item) {
  if (!item || !isMtrolObject(item) || getDocumentById(actor.items, item.id) !== item) {
    return [EQUIPMENT_REASON.ITEM_NOT_FOUND, MESSAGES.notOwned];
  }
  if (!item.system?.equipable) return [EQUIPMENT_REASON.NOT_EQUIPABLE, MESSAGES.notEquipable];
  const slot = item.system?.slot;
  if (!slot) return [EQUIPMENT_REASON.SLOT_INVALID, MESSAGES.noSlot];
  if (!MTROL_BODY_SLOTS.includes(slot)) return [EQUIPMENT_REASON.SLOT_INVALID, MESSAGES.slotInvalid];
  return null;
}

function buildEquipOverrides(actor, item) {
  const slot = item.system.slot;
  const slotOverrides = Object.fromEntries(
    getReferencedSlotsForItem(actor, item)
      .filter(referencedSlot => referencedSlot !== slot)
      .map(referencedSlot => [referencedSlot, ""])
  );
  slotOverrides[slot] = item.id;
  return slotOverrides;
}

function buildUnequipOverrides(actor, item) {
  return Object.fromEntries(getReferencedSlotsForItem(actor, item).map(slot => [slot, ""]));
}

async function settleReservationLedger(ledger) {
  // Lectura: espera mutaciones ya encoladas y rehidrata la copia vigente del
  // ledger del Primary GM. No escribe reservas.
  await ledger?.queue?.catch?.(() => undefined);
  if (ledger?.repository) await ledger.hydrateFromPersistence?.();
}

function isItemReserved(actor, item) {
  return getTradeReservedQuantity(actor.uuid, {
    itemUuid: item?.uuid ?? null,
    itemId: item?.id ?? null
  }) > 0;
}

function inconsistentItems(actor, itemIds) {
  const relevant = new Set(itemIds.filter(Boolean));
  return buildFlagUpdates(actor, getEquipmentState(actor))
    .filter(entry => relevant.has(entry.item.id))
    .map(entry => entry.item.id);
}

function touchedItemIds(actor, slotOverrides, itemId) {
  const ids = new Set([itemId]);
  for (const [slot, next] of Object.entries(slotOverrides)) {
    if (next) ids.add(next);
    const prior = actor.system?.equipamiento?.[slot];
    if (prior) ids.add(prior);
  }
  return [...ids];
}

async function compensateEquipment(actor, priorSlots, label, assertAuthority, authority = null) {
  const transition = await applyEquipmentTransition(actor, priorSlots, `revertir ${label}`, { assertAuthority, authority });
  return transition.ok;
}

async function applyEquipmentOperation(actor, request, { checkpoint, assertAuthority, authority = null }) {
  const deps = equipmentAuthority;
  const item = getDocumentById(actor.items, request.itemId);
  const label = `${request.operation === "equip" ? "equipar" : "desequipar"} ${item?.name ?? "el objeto"}`;

  let slotOverrides;
  if (request.operation === "equip") {
    const invalid = validateEquipTarget(actor, item);
    if (invalid) throw equipmentError(invalid[0], invalid[1], { noEffects: true });
    await settleReservationLedger(deps.reservationLedger);
    if (isItemReserved(actor, item)) {
      throw equipmentError(EQUIPMENT_REASON.ITEM_RESERVED, MESSAGES.reserved, { noEffects: true });
    }
    slotOverrides = buildEquipOverrides(actor, item);
  } else {
    if (!item || !isMtrolObject(item)) {
      throw equipmentError(EQUIPMENT_REASON.ITEM_NOT_FOUND, MESSAGES.notOwned, { noEffects: true });
    }
    slotOverrides = buildUnequipOverrides(actor, item);
  }

  const priorSlots = Object.fromEntries(Object.keys(slotOverrides)
    .map(slot => [slot, actor.system?.equipamiento?.[slot] ?? ""]));
  const verifyIds = touchedItemIds(actor, slotOverrides, item.id);

  // Evidencia durable antes de la primera escritura (recovery).
  await checkpoint("equipment-planned", {
    itemId: item.id,
    operation: request.operation,
    slotOverrides,
    priorSlots
  });

  const transition = await applyEquipmentTransition(actor, slotOverrides, label, { assertAuthority, authority });
  if (!transition.ok) throw transitionFailure(transition);

  // Verificación posterior: un hook (p. ej. reserva Trade en preUpdateItem)
  // puede cancelar en silencio el flag; y una reserva puede haberse adquirido
  // mientras escribíamos. En ambos casos se compensa al estado previo.
  const inconsistent = inconsistentItems(actor, verifyIds);
  let reservedAfter = false;
  if (!inconsistent.length && request.operation === "equip") {
    await settleReservationLedger(deps.reservationLedger);
    reservedAfter = isItemReserved(actor, item);
  }

  if (inconsistent.length || reservedAfter) {
    const reverted = await compensateEquipment(actor, priorSlots, label, assertAuthority, authority);
    const stillInconsistent = inconsistentItems(actor, verifyIds);
    logger.warn("EQUIPMENT", "equipment transition compensated", {
      actorUuid: actor.uuid,
      itemId: item.id,
      operation: request.operation,
      reasonCode: reservedAfter ? EQUIPMENT_REASON.ITEM_RESERVED : EQUIPMENT_REASON.WRITE_REJECTED,
      inconsistent,
      reverted,
      stillInconsistent
    });
    if (!reverted || stillInconsistent.length) {
      throw equipmentError(
        EQUIPMENT_REASON.ROLLBACK_INCOMPLETE,
        `No se pudo ${label} y la restauracion fue incompleta. Revisa la consola del GM.`
      );
    }
    throw equipmentError(
      reservedAfter ? EQUIPMENT_REASON.ITEM_RESERVED : EQUIPMENT_REASON.WRITE_REJECTED,
      reservedAfter ? MESSAGES.reserved : `No se pudo ${label}. Se restauro el estado anterior.`,
      { rolledBack: true }
    );
  }

  return {
    ok: true,
    operation: request.operation,
    actorUuid: actor.uuid,
    itemId: item.id,
    slots: getReferencedSlotsForItem(actor, item),
    changed: transition.changed,
    recovered: false,
    reasonCode: null
  };
}

async function reconcileEquipmentReceipt(actor, receipt, { assertAuthority, authority = null }) {
  // Conservador: slots = fuente canónica; flags se derivan. Nunca re-equipa.
  // Si el Item de la operación quedó referenciado pero reservado, se libera.
  // R3: con autoridad caducada se propaga el error sin escribir (ni siquiera
  // el estado del receipt): el Primary vigente reconcilia después.
  const deps = equipmentAuthority;
  assertAuthority();
  await settleReservationLedger(deps.reservationLedger);
  const itemId = receipt?.itemId ?? receipt?.prepared?.itemId ?? receipt?.checkpoints?.["equipment-planned"]?.itemId ?? null;
  const item = itemId ? getDocumentById(actor.items, itemId) : null;
  const overrides = item && isItemReserved(actor, item) ? buildUnequipOverrides(actor, item) : {};
  const transition = await applyEquipmentTransition(actor, overrides, "reconciliar equipamiento", { assertAuthority, authority });
  if (!transition.ok) {
    if (isAuthorityError(transition.error)) throw transition.error;
    return { resolved: false };
  }
  if (buildFlagUpdates(actor, getEquipmentState(actor)).length) return { resolved: false };
  return {
    resolved: true,
    result: {
      ok: true,
      operation: receipt?.operation ?? null,
      actorUuid: actor.uuid,
      itemId,
      slots: item ? getReferencedSlotsForItem(actor, item) : [],
      changed: transition.changed,
      recovered: true,
      reasonCode: null
    }
  };
}

function isUnresolvedEquipmentReceipt(receipt) {
  if (receipt?.command !== EQUIPMENT_COMMAND) return false;
  if (receipt.status === "completed") return false;
  return !(receipt.status === "failed" && ["no-effects", "rolled-back"].includes(receipt.failureSafety));
}

function equipmentExecuteOptions(actor, { transactionId, fingerprint, authorityContext, authority = null, token, metadata, apply }) {
  return {
    transactionId,
    command: EQUIPMENT_COMMAND,
    fingerprint,
    authorityContext,
    ...(authority ? { authority } : {}),
    serializationKey: EQUIPMENT_SERIALIZATION_KEY,
    metadata,
    apply,
    reconcile: (receipt, { assertAuthority, authority: scope = null }) =>
      withEquipmentExclusion(actor.uuid, token, () =>
        reconcileEquipmentReceipt(actor, receipt, { assertAuthority, authority: scope }))
  };
}

async function recoverInterruptedEquipmentTransitions(actor, { authorityContext, token, excludeTransactionId }) {
  // Recovery perezoso y conservador: antes de una nueva transición sobre el
  // Actor, reconcilia receipts de equipamiento interrumpidos (caída o cambio
  // de Primary GM) mediante el camino estándar execute→reconcile.
  const coordinator = equipmentAuthority.transactionCoordinator;
  const { store, target } = coordinator.resolveStore({ actor });
  const resolved = store.resolve(target);
  const receipts = Object.values(resolved.repository.read(resolved.target)?.receipts ?? {})
    .filter(receipt => receipt.transactionId !== excludeTransactionId && isUnresolvedEquipmentReceipt(receipt))
    // Una transición viva en este GM no está interrumpida: no se reconcilia.
    .filter(receipt => !coordinator.inFlight?.has?.(`${actor.uuid}:${receipt.transactionId}`));
  for (const receipt of receipts) {
    await coordinator.execute({ actor }, equipmentExecuteOptions(actor, {
      transactionId: receipt.transactionId,
      fingerprint: receipt.fingerprint ?? null,
      authorityContext,
      token,
      metadata: { actorUuid: actor.uuid, itemId: receipt.itemId ?? null, operation: receipt.operation ?? null },
      apply: async () => {
        throw equipmentError(EQUIPMENT_REASON.RECOVERY_REQUIRED, "Receipt de equipamiento sin evidencia.", { noEffects: true });
      }
    }));
  }
}

/**
 * R3 — reconciliador de dominio registrado en RecoveryCoordinator. Se ejecuta
 * en el Primary GM al arrancar y al cambiar la autoridad (ready.js), sin
 * requerir otra transición del Actor. Respeta receipts terminales, valida la
 * autoridad antes de cada escritura (TransactionCoordinator + reconcile) y es
 * idempotente: un receipt completado no vuelve a escribirse.
 */
export async function recoverEquipmentTransaction(actor, transactionId, { authority = null } = {}) {
  const deps = equipmentAuthority;
  // R7: con el scope del pase, se valida antes de leer/escribir y viaja hasta
  // las fronteras internas (TC → reconcile → applyEquipmentTransition).
  const scope = authority instanceof AuthorityScope ? authority : null;
  scope?.assert();
  const id = String(transactionId ?? "").trim();
  if (!canonicalActorUuid(actor) || !id) {
    throw equipmentError(EQUIPMENT_REASON.PAYLOAD_INVALID, "Recovery de equipamiento invalido.", { noEffects: true });
  }
  if (!deps.authority.isPrimaryGM()) {
    throw equipmentError(EQUIPMENT_REASON.NOT_PRIMARY, "Solo el Primary GM reconcilia el equipamiento.", { noEffects: true });
  }
  const coordinator = deps.transactionCoordinator;
  const receipt = coordinator.get({ actor }, id);
  if (!receipt || receipt.command !== EQUIPMENT_COMMAND) {
    throw equipmentError(EQUIPMENT_REASON.RECEIPT_NOT_FOUND, "Receipt de equipamiento no encontrado.", { noEffects: true });
  }
  if (!isUnresolvedEquipmentReceipt(receipt)) {
    return { ...(receipt.result ?? {}), transactionId: id, recovered: false, terminal: true };
  }
  const authorityContext = scope?.context ?? deps.authority.createWriteContext();
  try {
    // Si la transición sigue viva en este GM, execute devuelve esa operación.
    return await coordinator.execute({ actor }, equipmentExecuteOptions(actor, {
      transactionId: id,
      fingerprint: receipt.fingerprint ?? null,
      authorityContext,
      authority: scope,
      token: recoveryExclusionToken(actor.uuid, id),
      metadata: { actorUuid: actor.uuid, itemId: receipt.itemId ?? null, operation: receipt.operation ?? null },
      apply: async () => {
        throw equipmentError(EQUIPMENT_REASON.RECOVERY_REQUIRED, "Receipt de equipamiento sin evidencia.", { noEffects: true });
      }
    }));
  } catch (error) {
    // Otra transición local ocupa el Actor: la reconciliará antes de escribir.
    if (error?.reasonCode === EQUIPMENT_REASON.IN_FLIGHT) {
      return { ok: false, deferred: true, transactionId: id, reasonCode: EQUIPMENT_REASON.IN_FLIGHT };
    }
    throw error;
  }
}

function resolveReservationItem(actor, itemReference) {
  const reference = String(itemReference ?? "").trim();
  if (!reference) return null;
  const item = getDocumentById(actor.items, reference.split(".").at(-1)) ??
    toDocumentArray(actor.items).find(candidate => candidate?.uuid === reference) ?? null;
  if (!item || (item.uuid && item.uuid !== reference && item.id !== reference)) return null;
  return item;
}

/**
 * R3 — guard del SharedReservationLedger. Corre dentro de la cola serializada
 * del ledger, sobre el estado vigente, antes de adquirir capacidad Trade/Ground:
 * un Item con slot ocupado o equipado=true no puede reservarse. Junto con la
 * verificación posterior de equiparObjeto (settle + re-lectura de reservas)
 * cierra la ventana check→adquisición en ambos órdenes.
 */
export async function assertItemReservableForEquipment({ actorUuid, itemUuid } = {}) {
  const actor = await equipmentAuthority.resolveActor(String(actorUuid ?? ""));
  if (!actor) return true;
  const item = resolveReservationItem(actor, itemUuid);
  if (!item || !isMtrolObject(item)) return true;
  if (isItemActuallyEquipped(actor, item) || normalizeEquippedFlag(item.system?.equipado)) {
    throw equipmentError(
      EQUIPMENT_REASON.RESERVATION_ITEM_EQUIPPED,
      "El Item está equipado y no puede reservarse; desequípalo antes de ofrecerlo o soltarlo.",
      { noEffects: true }
    );
  }
  return true;
}

export function registerEquipmentReservationGuard(ledger = sharedReservationLedger) {
  ledger?.registerReservationGuard?.(EQUIPMENT_RESERVATION_GUARD, assertItemReservableForEquipment);
  return ledger;
}

function normalizeEquipmentPayload(payload) {
  const allowed = new Set(["actorUuid", "itemId", "operation", "transactionId"]);
  const unexpected = Object.keys(payload ?? {}).filter(key => !allowed.has(key));
  const request = {
    actorUuid: String(payload?.actorUuid ?? "").trim(),
    itemId: String(payload?.itemId ?? "").trim(),
    operation: String(payload?.operation ?? "").trim(),
    transactionId: String(payload?.transactionId ?? "").trim()
  };
  if (unexpected.length || !request.actorUuid || !request.itemId || !request.transactionId ||
      !EQUIPMENT_OPERATIONS.includes(request.operation)) {
    throw equipmentError(EQUIPMENT_REASON.PAYLOAD_INVALID, "Solicitud de equipamiento invalida.");
  }
  return request;
}

/**
 * Ejecuta la transición en el Primary GM. Lanza errores con reasonCode.
 * options.trustedActor / exclusionToken solo para la llamada local del GM.
 */
export async function executeEquipmentTransitionAuthoritative(payload = {}, context = {}, {
  trustedActor = null,
  exclusionToken = null
} = {}) {
  const deps = equipmentAuthority;
  const request = normalizeEquipmentPayload(payload);
  if (context?.isPrimaryGM !== true) {
    throw equipmentError(EQUIPMENT_REASON.NOT_PRIMARY, "Solo el Primary GM puede modificar el equipamiento.");
  }
  const actor = trustedActor && canonicalActorUuid(trustedActor) === request.actorUuid
    ? trustedActor
    : await deps.resolveActor(request.actorUuid);
  if (!actor || canonicalActorUuid(actor) !== request.actorUuid ||
      (actor.documentName && actor.documentName !== "Actor")) {
    throw equipmentError(EQUIPMENT_REASON.ACTOR_NOT_FOUND, "No se encontro el Actor del equipamiento.");
  }
  try {
    deps.authority.assertActorOwnership(actor, context.requestingUserId);
  } catch (error) {
    throw equipmentError(EQUIPMENT_REASON.PERMISSION_DENIED, MESSAGES.permission, { cause: error });
  }

  const authorityContext = deps.authority.createWriteContext();
  const token = exclusionToken ?? request.transactionId;
  await recoverInterruptedEquipmentTransitions(actor, {
    authorityContext,
    token,
    excludeTransactionId: request.transactionId
  });

  const fingerprint = await createReceiptFingerprint(request);
  return deps.transactionCoordinator.execute({ actor }, equipmentExecuteOptions(actor, {
    transactionId: request.transactionId,
    fingerprint,
    authorityContext,
    token,
    metadata: { actorUuid: request.actorUuid, itemId: request.itemId, operation: request.operation },
    apply: ({ checkpoint, assertAuthority, authority }) =>
      withEquipmentExclusion(actor.uuid, token, () =>
        applyEquipmentOperation(actor, request, { checkpoint, assertAuthority, authority }))
  }));
}

/** Igual que la anterior pero nunca lanza: devuelve el resultado del command. */
export async function runEquipmentTransitionCommand(payload = {}, context = {}, options = {}) {
  const transactionId = String(payload?.transactionId ?? "");
  try {
    const result = await executeEquipmentTransitionAuthoritative(payload, context, options);
    return { ...result, transactionId, status: "completed" };
  } catch (error) {
    const reasonCode = error?.reasonCode ?? EQUIPMENT_REASON.UPDATE_FAILED;
    logger.warnOnce("EQUIPMENT", "equipment command rejected", {
      transactionId,
      command: EQUIPMENT_COMMAND,
      actorUuid: payload?.actorUuid ?? null,
      userId: context?.requestingUserId ?? null,
      reasonCode,
      error: error?.message ?? null
    }, { key: `equipment-command:${transactionId}` });
    return {
      ok: false,
      transactionId,
      status: reasonCode === EQUIPMENT_REASON.RECOVERY_REQUIRED || reasonCode === EQUIPMENT_REASON.ROLLBACK_INCOMPLETE
        ? "recovery-required"
        : "failed",
      changed: false,
      result: null,
      reasonCode,
      humanReason: error?.message ?? "No se pudo modificar el equipamiento."
    };
  }
}

function reportEquipmentOutcome(outcome) {
  if (outcome?.ok === true) return true;
  if (outcome?.silent) return false;
  const message = outcome?.humanReason ?? "No se pudo modificar el equipamiento.";
  if ([
    EQUIPMENT_REASON.UPDATE_FAILED,
    EQUIPMENT_REASON.ROLLBACK_INCOMPLETE,
    EQUIPMENT_REASON.RECOVERY_REQUIRED,
    EQUIPMENT_REASON.WRITE_REJECTED
  ].includes(outcome?.reasonCode)) {
    notifyError(message);
  } else {
    notifyWarning(message);
  }
  return false;
}

function remoteOutcome(response) {
  if (response?.ok === true) {
    return response.result ?? { ok: false, reasonCode: EQUIPMENT_REASON.AUTHORITY_UNAVAILABLE };
  }
  if (response?.reasonCode === SOCKET_TIMEOUT_REASON_CODE) {
    // Entrega ambigua: el GM pudo aplicar. No se reintenta automáticamente.
    return { ok: false, reasonCode: EQUIPMENT_REASON.AUTHORITY_TIMEOUT, humanReason: MESSAGES.timeout };
  }
  return {
    ok: false,
    reasonCode: response?.reasonCode ?? EQUIPMENT_REASON.AUTHORITY_UNAVAILABLE,
    humanReason: response?.error ?? MTROL_GM_REQUIRED_MESSAGE,
    // requestPrimaryGM ya notifica la ausencia de GM.
    silent: response?.error === MTROL_GM_REQUIRED_MESSAGE
  };
}

async function requestEquipmentTransition(actor, item, operation) {
  if (!actor || !item || !isMtrolObject(item)) return false;
  const deps = equipmentAuthority;
  const user = deps.getCurrentUser();

  if (!canUserManageEquipment(actor, user)) {
    notifyWarning(MESSAGES.permission);
    return false;
  }

  const actorUuid = canonicalActorUuid(actor);
  if (!actorUuid) return false;
  const transactionId = String(deps.createTransactionId());

  // Adquirir antes de leer el estado mutable del Actor.
  const isPrimary = deps.authority.isPrimaryGM(user?.id);
  const acquisition = acquireEquipmentExclusion(actorUuid, transactionId, { remote: !isPrimary });
  if (!acquisition) {
    notifyWarning(MESSAGES.inFlight);
    return false;
  }

  try {
    // Prevalidación local (UX). La validación vinculante se repite en el GM.
    if (operation === "equip") {
      const invalid = validateEquipTarget(actor, item);
      if (invalid) {
        notifyWarning(invalid[1]);
        return false;
      }
    } else if (getDocumentById(actor.items, item.id) !== item) {
      return false;
    }

    const payload = { actorUuid, itemId: item.id, operation, transactionId };
    let outcome;
    if (isPrimary) {
      outcome = await runEquipmentTransitionCommand(payload, {
        requestingUserId: user.id,
        isPrimaryGM: true
      }, { trustedActor: actor, exclusionToken: transactionId });
    } else {
      let response;
      try {
        response = await deps.requestPrimaryGM(EQUIPMENT_SOCKET_ACTION, payload, {
          transactionId,
          combatId: null,
          notifyOnTimeout: false
        });
      } catch (error) {
        response = { ok: false, error: error?.message ?? null, reasonCode: EQUIPMENT_REASON.AUTHORITY_UNAVAILABLE };
      }
      outcome = remoteOutcome(response);
    }
    return reportEquipmentOutcome(outcome);
  } finally {
    releaseEquipmentExclusion(actorUuid, transactionId, acquisition);
  }
}

export function getEquippedHandItems(actor) {
  return {
    manoIzq: getEquipmentItemForSlot(actor, "manoIzq"),
    manoDer: getEquipmentItemForSlot(actor, "manoDer")
  };
}

export function getEquippedShields(actor) {
  const hands = getEquippedHandItems(actor);

  return MTROL_HAND_SLOTS
    .map(slot => ({ slot, item: hands[slot] }))
    .filter(({ item }) =>
      String(item?.system?.tipoObjeto ?? "")
        .trim()
        .toLowerCase() === "escudo"
    );
}

export async function equiparObjeto(actor, item) {
  return requestEquipmentTransition(actor, item, "equip");
}

export async function desequiparObjeto(actor, item) {
  return requestEquipmentTransition(actor, item, "unequip");
}
