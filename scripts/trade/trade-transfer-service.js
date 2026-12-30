import {
  getItemQuantity,
  getItemWeightContribution,
  isItemActuallyEquipped,
  isMtrolObject,
  normalizeEquippedFlag
} from "../items/item-invariants.js";
import { createItemTransferSnapshot, reconstructItemTransferData } from "../items/item-transfer-data.js";
import { transactionCoordinator } from "../runtime/runtime-foundation.js";
import { authorityService } from "../core/authority-service.js";
import { isAuthorityLoss } from "../runtime/authority-boundary.js";
import {
  assertExecutionCorrespondence,
  EXECUTION_RESERVATION_STATES,
  TRADE_RESERVATION_MISMATCH
} from "./trade-execution-correspondence.js";
import {
  bindTradeReceiptScope,
  sharedReservationLedger,
  tradeReceiptScope,
  tradeRuntimeRepository
} from "./trade-runtime-repository.js";

const PARTICIPANT_KEYS = Object.freeze(["participantA", "participantB"]);

// TRADE-GM-RECOVERY-01: lo que el GM confirmó dejó de ser cierto.
export const TRADE_EVIDENCE_CHANGED = "TRADE_EVIDENCE_CHANGED";

function clone(value) {
  if (value === undefined) return undefined;
  return globalThis.foundry?.utils?.deepClone?.(value) ??
    globalThis.foundry?.utils?.duplicate?.(value) ??
    structuredClone(value);
}

function requiredString(value, label) {
  const result = String(value ?? "").trim();
  if (!result) throw new Error(`Falta ${label}.`);
  return result;
}

function tradeReservationOperationId(plan, entry) {
  return `trade:${requiredString(plan?.sessionId, "sessionId")}:${requiredString(entry?.participantKey, "participantKey")}:${requiredString(entry?.item?.uuid, "itemUuid")}`;
}

async function authorizeCanonicalTradeSourceDelete(plan, entry, deleteEffect, { authority = null } = {}) {
  const operationId = tradeReservationOperationId(plan, entry);
  const reservation = sharedReservationLedger.get(operationId);
  const authorityContext = authority?.context ?? authorityService.createWriteContext();
  return sharedReservationLedger.withReservationOwnerDeleteAuthorization({
    operationId,
    domain: "trade",
    actorUuid: entry.sourceActor.uuid,
    itemUuid: entry.item.uuid,
    fingerprint: reservation?.fingerprint,
    authorityContext
  }, deleteEffect);
}

function findItem(actor, reference) {
  const itemId = String(reference?.itemId ?? "").trim();
  const itemUuid = String(reference?.itemUuid ?? "").trim();
  const byId = itemId ? actor?.items?.get?.(itemId) : null;
  if (byId && (!itemUuid || String(byId.uuid) === itemUuid)) return byId;
  return Array.from(actor?.items ?? []).find(item =>
    (!itemId || String(item.id) === itemId) && (!itemUuid || String(item.uuid) === itemUuid)
  ) ?? null;
}

function confirmationIsCurrent(session, participantKey) {
  const confirmation = session?.confirmations?.[participantKey];
  return confirmation?.confirmed === true && confirmation.revision === session.revision;
}

function reservationMatches(session, participantKey, entry) {
  return (session?.reservations ?? []).some(reservation =>
    reservation.sessionId === session.id &&
    reservation.participantKey === participantKey &&
    reservation.actorUuid === session.participants[participantKey].actorUuid &&
    reservation.itemUuid === entry.itemUuid &&
    reservation.itemId === entry.itemId &&
    reservation.quantity === entry.quantity
  );
}

// ST-H1: reconstrucción compartida (item-transfer-data.js) con lista cerrada de
// cambios: cantidad, estado de uso a false, remapeo sólo de efectos
// autorreferentes, metadatos de documento omitidos (salvo procedencia) y
// marcas transitorias omitidas. slot, cooldown, procedencia y flags de
// terceros viajan verbatim.
const INCOMING_DATA_VERSION = 2;

function transferableItemData(item, quantity, destinationItemUuid) {
  const snapshot = createItemTransferSnapshot(item);
  const { data } = reconstructItemTransferData(snapshot, {
    destinationItemUuid,
    preserveProvenanceStats: true,
    stripTransientFlags: true
  });
  // Sin system.cantidad y q = 1 se omite (misma regla que el snapshot Ground).
  // La cantidad ya se validó contra la fuente en prepare.
  if (Object.hasOwn(data.system, "cantidad") || quantity !== 1) data.system.cantidad = quantity;
  return data;
}

// FX-INV-3: _id destino determinista por (executionId, entryKey), elegido en
// prepare y persistido en el plan antes de cualquier efecto.
const ID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function hash53(text, seed) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

function base62(value, length) {
  let rest = value;
  let out = "";
  for (let index = 0; index < length; index += 1) {
    out += ID_ALPHABET[rest % 62];
    rest = Math.floor(rest / 62);
  }
  return out;
}

function deterministicItemId(key, salt = 0) {
  return base62(hash53(key, 1 + salt), 8) + base62(hash53(key, 7919 + salt), 8);
}

function chooseTargetItemId(executionId, entryKey, targetActor, taken) {
  for (let salt = 0; salt < 32; salt += 1) {
    const candidate = deterministicItemId(`${executionId}|${entryKey}`, salt);
    if (!taken.has(candidate) && !targetActor.items?.get?.(candidate)) {
      taken.add(candidate);
      return candidate;
    }
  }
  throw new Error("No se pudo elegir un id estable para el Item destino.");
}

function tradeMarkMatches(item, executionId, entryKey) {
  const mark = item?.flags?.mtrol?.tradeTransfer;
  return mark?.executionId === executionId && mark?.entryKey === entryKey;
}

function stateAmbiguous(message) {
  const error = new Error(message);
  error.reasonCode = "TRADE_STATE_AMBIGUOUS";
  return error;
}

// v2: el crédito se localiza por el _id persistido y se acepta sólo con la
// marca de esta ejecución (nunca por id solo).
function creditedItemV2(entry, executionId, entryKey, checkpointItemId = null) {
  // El id del checkpoint `credit:` es evidencia durable de lo creado; ambos
  // candidatos exigen la marca de esta ejecución.
  const item = entry.targetActor.items?.get?.(entry.targetItemId) ??
    (checkpointItemId ? entry.targetActor.items?.get?.(checkpointItemId) : null) ?? null;
  if (!item) return null;
  if (!tradeMarkMatches(item, executionId, entryKey)) {
    throw stateAmbiguous("El Item destino con el id del plan no lleva la marca de esta ejecución.");
  }
  return item;
}

// H1-QA-02: igualdad funcional bidireccional normalizada. Se omiten sólo los
// metadatos que el destino asigna (lista DOCUMENT_FIELDS de item-transfer-data,
// salvo la procedencia de _stats), la marca de esta ejecución y los _id/_stats
// de efectos embebidos.
const DESTINATION_METADATA = ["_id", "id", "uuid", "parent", "actor", "ownership", "folder", "sort"];
const PROVENANCE_STATS = ["compendiumSource", "duplicateSource"];

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function functionalItemData(doc) {
  const data = JSON.parse(JSON.stringify(doc?.toObject?.() ?? doc ?? {}));
  for (const field of DESTINATION_METADATA) delete data[field];
  if (data._stats && typeof data._stats === "object") {
    const provenance = Object.fromEntries(PROVENANCE_STATS
      .filter(key => data._stats[key] !== undefined && data._stats[key] !== null)
      .map(key => [key, data._stats[key]]));
    if (Object.keys(provenance).length) data._stats = provenance;
    else delete data._stats;
  }
  if (data.flags?.mtrol && typeof data.flags.mtrol === "object") {
    delete data.flags.mtrol.tradeTransfer;
    if (!Object.keys(data.flags.mtrol).length) delete data.flags.mtrol;
  }
  if (data.flags && typeof data.flags === "object" && !Object.keys(data.flags).length) delete data.flags;
  for (const effect of Array.isArray(data.effects) ? data.effects : []) {
    if (effect && typeof effect === "object") {
      delete effect._id;
      delete effect._stats;
    }
  }
  return canonicalJson(data);
}

function creditDivergence(message, reasonCode = "TRADE_STATE_AMBIGUOUS") {
  const error = new Error(message);
  error.reasonCode = reasonCode;
  error.creditDivergence = true;
  return error;
}

function referencedByEquipment(actor, itemId) {
  return Object.values(actor?.system?.equipamiento ?? {}).some(value =>
    value === itemId || (value && typeof value === "object" && Object.values(value).includes(itemId))
  );
}

// H1-QA-03: el receipt legacy (sin incomingDataVersion) conserva la
// verificación previa (cantidad, c415215) y nunca entra en los requisitos v2.
function assertCreditFidelity(entry, credit) {
  if (entry.incomingDataVersion !== INCOMING_DATA_VERSION) return;
  if (normalizeEquippedFlag(credit.system?.equipado) || credit.system?.equipadaCombate === true ||
      referencedByEquipment(entry.targetActor, credit.id)) {
    throw creditDivergence("El Item destino conserva referencias de equipamiento.");
  }
  if (functionalItemData(entry.incomingData) !== functionalItemData(credit)) {
    throw creditDivergence("El Item destino no coincide con los datos transferidos.", "TRADE_ITEM_FIDELITY_MISMATCH");
  }
}

// H1-QA-02: el crédito se relee SIEMPRE desde la colección del Actor destino
// (nunca el objeto devuelto por create). v2: por el _id del plan, con la marca
// de la entrada, la cantidad vigente y la igualdad funcional. Legacy: por el id
// creado (o la marca) y la cantidad vigente, como en c415215.
function currentCredit(entry, executionId, entryKey, legacyItemId = null) {
  if (entry.incomingDataVersion === INCOMING_DATA_VERSION) {
    const credit = entry.targetActor.items?.get?.(entry.targetItemId) ?? null;
    if (!credit) throw creditDivergence("El Item destino del plan no está en el Actor.");
    if (!tradeMarkMatches(credit, executionId, entryKey)) {
      throw creditDivergence("El Item destino con el id del plan no lleva la marca de esta ejecución.");
    }
    if (getItemQuantity(credit) !== entry.quantity) {
      throw creditDivergence("La cantidad final del Item destino no coincide con el plan.");
    }
    assertCreditFidelity(entry, credit);
    return credit;
  }
  const credit = transferredItem(entry.targetActor, executionId, entryKey, legacyItemId);
  if (!credit || !tradeMarkMatches(credit, executionId, entryKey) || getItemQuantity(credit) !== entry.quantity) {
    throw creditDivergence("La cantidad final del Item destino no coincide con el plan.");
  }
  return credit;
}

function sourceSnapshot(item) {
  return clone(item.toObject?.() ?? item);
}

function planFingerprint(plan) {
  return JSON.stringify({
    sessionId: plan.sessionId,
    executionId: plan.executionId,
    revision: plan.revision,
    entries: plan.entries.map(entry => ({
      participantKey: entry.participantKey,
      sourceActorUuid: entry.sourceActor.uuid,
      targetActorUuid: entry.targetActor.uuid,
      itemUuid: entry.item.uuid,
      quantity: entry.quantity,
      sourceQuantity: entry.sourceQuantity
    }))
  });
}

function serializePlan(plan) {
  return {
    sessionId: plan.sessionId,
    executionId: plan.executionId,
    revision: plan.revision,
    entries: plan.entries.map((entry, index) => ({
      entryKey: `${index}:${entry.participantKey}:${entry.item.uuid}`,
      participantKey: entry.participantKey,
      sourceActorUuid: entry.sourceActor.uuid,
      targetActorUuid: entry.targetActor.uuid,
      itemId: entry.item.id,
      itemUuid: entry.item.uuid,
      quantity: entry.quantity,
      sourceQuantity: entry.sourceQuantity,
      remainingQuantity: entry.remainingQuantity,
      snapshot: clone(entry.snapshot),
      incomingData: clone(entry.incomingData),
      ...(entry.incomingDataVersion === INCOMING_DATA_VERSION ? {
        incomingDataVersion: entry.incomingDataVersion,
        targetItemId: entry.targetItemId,
        targetItemUuid: entry.targetItemUuid
      } : {})
    }))
  };
}

async function hydratePlan(serialized) {
  const actors = {};
  const entries = [];
  for (const raw of serialized?.entries ?? []) {
    const sourceActor = await fromUuid(raw.sourceActorUuid);
    const targetActor = await fromUuid(raw.targetActorUuid);
    if (!sourceActor || !targetActor) throw new Error("No se pudieron recuperar los Actors del comercio.");
    const item = sourceActor.items?.get?.(raw.itemId) ?? {
      id: raw.itemId,
      uuid: raw.itemUuid,
      system: clone(raw.snapshot?.system ?? {})
    };
    actors[raw.participantKey] = sourceActor;
    entries.push({ ...clone(raw), sourceActor, targetActor, item });
  }
  return { ...clone(serialized), entries, actors };
}

function transferredItem(actor, executionId, entryKey, itemId = null) {
  return Array.from(actor?.items ?? []).find(item =>
    (itemId && item.id === itemId) || (
      item.flags?.mtrol?.tradeTransfer?.executionId === executionId &&
      item.flags?.mtrol?.tradeTransfer?.entryKey === entryKey
    )
  ) ?? null;
}

export async function prepareTradeTransferPlan({
  session,
  executionId,
  resolveActor
}) {
  if (session?.state !== "READY") throw new Error("Solo una sesión READY puede prevalidarse.");
  if (!PARTICIPANT_KEYS.every(key => confirmationIsCurrent(session, key))) {
    throw new Error("Ambas confirmaciones deben corresponder a la revisión vigente.");
  }
  if (typeof resolveActor !== "function") throw new Error("Falta el resolvedor de Actors.");
  requiredString(executionId, "executionId");

  const actors = {};
  for (const key of PARTICIPANT_KEYS) {
    const participant = session.participants?.[key];
    if (!participant?.userId || !participant?.actorUuid) {
      throw new Error("La sesión contiene un participante inválido.");
    }
    const actor = await resolveActor(participant.actorUuid);
    if (!actor || String(actor.uuid) !== String(participant.actorUuid)) {
      throw new Error("No se encontró un Actor participante.");
    }
    actors[key] = actor;
  }

  const entries = [];
  const takenTargetIds = new Set();
  for (const participantKey of PARTICIPANT_KEYS) {
    const rivalKey = participantKey === "participantA" ? "participantB" : "participantA";
    const sourceActor = actors[participantKey];
    const targetActor = actors[rivalKey];

    for (const offer of session.offers?.[participantKey] ?? []) {
      const quantity = Number(offer.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        throw new Error("La oferta contiene una cantidad inválida.");
      }
      if (!reservationMatches(session, participantKey, offer)) {
        throw new Error("La oferta no posee una reserva vigente equivalente.");
      }

      const item = findItem(sourceActor, offer);
      if (!item || !isMtrolObject(item)) throw new Error("Un Item ofrecido ya no existe.");
      const parentUuid = String(item.parent?.uuid ?? item.actor?.uuid ?? sourceActor.uuid ?? "");
      if (parentUuid !== String(sourceActor.uuid)) {
        throw new Error("Un Item ofrecido no pertenece al Actor participante.");
      }
      if (isItemActuallyEquipped(sourceActor, item) || normalizeEquippedFlag(item.system?.equipado)) {
        throw new Error("Un Item ofrecido está equipado.");
      }

      const sourceQuantity = getItemQuantity(item);
      if (!Number.isInteger(sourceQuantity) || sourceQuantity < quantity) {
        throw new Error("La cantidad real ya no cubre la oferta.");
      }

      const entryKey = `${entries.length}:${participantKey}:${item.uuid}`;
      const targetItemId = chooseTargetItemId(executionId, entryKey, targetActor, takenTargetIds);
      const targetItemUuid = `${targetActor.uuid}.Item.${targetItemId}`;
      const incomingData = transferableItemData(item, quantity, targetItemUuid);
      incomingData._id = targetItemId;
      entries.push({
        entryKey,
        participantKey,
        sourceActor,
        targetActor,
        item,
        quantity,
        sourceQuantity,
        remainingQuantity: sourceQuantity - quantity,
        snapshot: sourceSnapshot(item),
        incomingData,
        incomingDataVersion: INCOMING_DATA_VERSION,
        targetItemId,
        targetItemUuid
      });
    }
  }

  return {
    sessionId: requiredString(session.id, "sessionId"),
    executionId: requiredString(executionId, "executionId"),
    revision: session.revision,
    entries,
    actors,
    preparedAt: Date.now()
  };
}

// P1-H5-01: qué se va a compensar queda en el receipt (`rollback`) antes de la
// primera compensación. Un checkpoint de efecto incluido ahí deja de probar que
// el efecto sigue aplicado, salvo que se haya repetido después (`rollback: n`).
export function confirmedCheckpoint(checkpoints, name) {
  const checkpoint = checkpoints[name] ?? null;
  const rollback = checkpoints.rollback;
  if (!checkpoint || !rollback?.names?.includes(name)) return checkpoint;
  return checkpoint.rollback === rollback.n ? checkpoint : null;
}

// Débito enviado cuyo efecto no se pudo confirmar. Se relee el origen: si cambió,
// la diferencia queda como dato, porque un débito no deja marca que lo atribuya.
function unconfirmedDebit(entry, cause = null) {
  const source = entry.sourceActor.items?.get?.(entry.item.id) ?? null;
  const actual = source ? getItemQuantity(source) : 0;
  const detail = cause && actual === entry.sourceQuantity ? null : {
    field: "debit", operationId: entry.itemUuid ?? entry.item.uuid,
    expected: cause ? entry.sourceQuantity : entry.remainingQuantity, actual, before: entry.sourceQuantity
  };
  return Object.assign(new Error("No se pudo confirmar el descuento del Item origen."), {
    reasonCode: TRADE_EVIDENCE_CHANGED, detail, cause
  });
}

// H1-QA-01: restitución por identidad, sin escrituras ciegas. La fuente se
// relee: en S no hay nada que restituir; en S−q (débito aplicado) se vuelve a
// S; ausente con borrado planificado se recrea desde el snapshot; cualquier
// otro estado es ambiguo y queda para recovery sin escribir.
async function restoreSource(entry, authority = null) {
  authority?.assert();
  const current = entry.sourceActor.items?.get?.(entry.item.id) ?? null;
  if (current) {
    const quantity = getItemQuantity(current);
    if (quantity === entry.sourceQuantity) return;
    if (entry.remainingQuantity > 0 && quantity === entry.remainingQuantity) {
      await entry.sourceActor.updateEmbeddedDocuments("Item", [{
        _id: entry.item.id,
        "system.cantidad": entry.sourceQuantity
      }], { render: false, mtrolTradeRollback: true });
      return;
    }
    throw stateAmbiguous("El Item origen no está en S ni en S−q; no se restituye a ciegas.");
  }
  if (entry.remainingQuantity !== 0) {
    throw stateAmbiguous("El Item origen de un débito parcial ya no existe; no se recrea a ciegas.");
  }
  await entry.sourceActor.createEmbeddedDocuments("Item", [entry.snapshot], {
    keepId: true,
    render: false,
    mtrolTradeRollback: true
  });
}

// Sólo se retira un crédito releído de la colección con la marca de esta
// ejecución y entrada; un objeto ajeno (sin marca) nunca se borra.
// La autoridad se revalida antes de cada escritura y al terminar: perderla
// interrumpe la compensación y el resto queda para el Primary vigente.
async function rollbackMutations(mutations, executionId, authority = null) {
  const errors = [];
  const collect = error => {
    authority?.assert();
    errors.push(error);
  };

  for (const mutation of [...mutations.sources].reverse()) {
    try {
      await restoreSource(mutation.entry, authority);
    } catch (error) {
      // ACK perdido de la propia restitución: vale sólo si la relectura la prueba.
      const { entry } = mutation;
      const source = entry.sourceActor.items?.get?.(entry.item.id) ?? null;
      if (!source || getItemQuantity(source) !== entry.sourceQuantity) collect(error);
    }
  }
  // Con una fuente no restituida, retirar el crédito rompería la conservación:
  // se retiene todo para recovery.
  if (errors.length) {
    const error = new Error("El rollback dirigido no pudo restituir la fuente; el crédito se conserva para recovery.");
    error.causes = errors;
    throw error;
  }

  const byActor = new Map();
  for (const created of mutations.created) {
    const current = created.actor.items?.get?.(created.item.id) ?? null;
    if (!current) continue;
    if (!tradeMarkMatches(current, executionId, created.entryKey)) {
      errors.push(stateAmbiguous("El Item destino no lleva la marca de esta ejecución; no se borra."));
      continue;
    }
    const ids = byActor.get(created.actor) ?? [];
    if (!ids.includes(current.id)) ids.push(current.id);
    byActor.set(created.actor, ids);
  }
  for (const [actor, ids] of byActor.entries()) {
    try {
      authority?.assert();
      await actor.deleteEmbeddedDocuments("Item", ids, {
        render: false,
        mtrolTradeRollback: true
      });
    } catch (error) {
      // ACK perdido del retiro: vale sólo si la relectura prueba la ausencia.
      if (ids.some(itemId => actor.items?.get?.(itemId))) collect(error);
    }
  }
  authority?.assert();

  if (errors.length) {
    const error = new Error("El rollback dirigido no pudo restaurar todos los Items afectados.");
    error.causes = errors;
    throw error;
  }
}

// H1-QA-01: `rolled-back` sólo con restitución probada por relectura: cada
// fuente en S y ningún crédito (por id del plan o marca de esta ejecución).
function restitutionProven(plan) {
  return plan.entries.every((entry, index) => {
    const entryKey = entry.entryKey ?? `${index}:${entry.participantKey}:${entry.item.uuid}`;
    const source = entry.sourceActor.items?.get?.(entry.item.id) ?? null;
    if (!source || getItemQuantity(source) !== entry.sourceQuantity) return false;
    if (entry.incomingDataVersion === INCOMING_DATA_VERSION && entry.targetActor.items?.get?.(entry.targetItemId)) {
      return false;
    }
    return !Array.from(entry.targetActor.items ?? []).some(item => tradeMarkMatches(item, plan.executionId, entryKey));
  });
}

async function verifyCommittedPlan(plan, mutations) {
  for (const mutation of mutations.sources) {
    const { entry } = mutation;
    const source = entry.sourceActor.items?.get?.(entry.item.id) ?? null;
    if (entry.remainingQuantity === 0 && source) {
      throw new Error("La transferencia total no eliminó el Item origen.");
    }
    if (entry.remainingQuantity > 0 && getItemQuantity(source) !== entry.remainingQuantity) {
      throw new Error("La cantidad final del Item origen no coincide con el plan.");
    }
  }

  for (const created of mutations.created) {
    const current = created.actor.items?.get?.(created.item.id) ?? created.item;
    if (!current || getItemQuantity(current) !== created.entry.quantity) {
      throw new Error("La cantidad final del Item destino no coincide con el plan.");
    }
    assertCreditFidelity(created.entry, current);
  }

  for (const actor of Object.values(plan.actors)) {
    const weight = Array.from(actor.items ?? []).reduce(
      (total, item) => total + getItemWeightContribution(item),
      0
    );
    if (!Number.isFinite(weight) || weight < 0) {
      throw new Error("El peso final del inventario no es válido.");
    }
  }
}

async function verifyPlanState(plan, checkpoints = {}, createdForEntry = new Map()) {
  for (const [index, entry] of plan.entries.entries()) {
    const entryKey = entry.entryKey ?? `${index}:${entry.participantKey}:${entry.item.uuid}`;
    const source = entry.sourceActor.items?.get?.(entry.item.id) ?? null;
    if (entry.remainingQuantity === 0 && source) {
      throw new Error("La transferencia total no eliminó el Item origen.");
    }
    if (entry.remainingQuantity > 0 && getItemQuantity(source) !== entry.remainingQuantity) {
      throw new Error("La cantidad final del Item origen no coincide con el plan.");
    }
    currentCredit(entry, plan.executionId, entryKey,
      createdForEntry.get(entryKey)?.id ?? checkpoints[`credit:${entryKey}`]?.itemId ?? null);
  }
}

export class TradeTransferCoordinator {
  constructor({
    coordinator = transactionCoordinator,
    receiptScope = tradeReceiptScope,
    authorizeSourceDelete = null,
    assertRecoverable = null
  } = {}) {
    this.coordinator = coordinator;
    this.receiptScope = receiptScope;
    this.authorizeSourceDelete = authorizeSourceDelete;
    this.assertRecoverable = assertRecoverable;
  }

  getReceipt(executionId) {
    return clone(this.coordinator.get({ receiptScope: this.receiptScope }, String(executionId ?? ""))?.result ?? null);
  }

  // TRADE-AUTH-01: con `authority`, receipts y efectos de la operación quedan
  // ligados al scope de entrada. Sin él, contrato ordinario previo.
  async executePlan(plan, { authority = null } = {}) {
    const executionId = requiredString(plan?.executionId, "executionId");
    const fingerprint = planFingerprint(plan);
    const scope = { receiptScope: bindTradeReceiptScope(this.receiptScope, authority) };
    const previous = this.coordinator.get(scope, executionId);
    if (previous?.prepared?.fingerprint && previous.prepared.fingerprint !== fingerprint) {
      throw new Error("El executionId ya fue utilizado con otro plan.");
    }
    const serialized = serializePlan(plan);
    return this.coordinator.execute(scope, {
      authority,
      transactionId: executionId,
      command: "trade.commit",
      // Identifica al receipt aunque no llegue a guardar el plan.
      metadata: { sessionId: plan.sessionId, revision: plan.revision },
      serializationKey: `trade:${plan.sessionId}`,
      prepare: async () => ({ fingerprint, plan: serialized }),
      apply: ({ checkpoint }) => this.#commit(plan, checkpoint, { authority }),
      reconcile: (receipt, context) => this.#reconcile(receipt, context, authority)
    });
  }

  // TRADE-GM-RECOVERY-01: `beforeEffect` (síncrono) se suma a `assertRecoverable`
  // en cada punto donde ya corre. Sin él, el comportamiento no cambia.
  async recoverExecution(executionId, { authority = null, beforeEffect = null } = {}) {
    const transactionId = requiredString(executionId, "executionId");
    const receipt = this.coordinator.get({ receiptScope: this.receiptScope }, transactionId);
    if (!receipt) throw new Error("No existe receipt persistente para recuperar el comercio.");
    if (receipt.status === "completed") return clone(receipt.result);
    return this.coordinator.execute({ receiptScope: bindTradeReceiptScope(this.receiptScope, authority) }, {
      authority,
      transactionId,
      command: "trade.commit",
      serializationKey: `trade:${receipt.prepared?.plan?.sessionId ?? "unknown"}`,
      apply: async () => {
        throw new Error("Recovery Trade no puede iniciar una aplicación nueva sin plan preparado.");
      },
      reconcile: (current, context) => this.#reconcile(current, context, authority, beforeEffect)
    });
  }

  async #reconcile(receipt, context = {}, authority = null, confirmEvidence = null) {
    if (receipt.status === "applied" && receipt.result) {
      return { resolved: true, result: receipt.result };
    }
    if (!receipt.prepared?.plan) return { resolved: false };
    const plan = await hydratePlan(receipt.prepared.plan);
    const result = await this.#commit(plan, context.checkpoint ?? (async () => undefined), {
      existingCheckpoints: receipt.checkpoints ?? {},
      authority,
      confirmEvidence,
      beforeEffect: progress => {
        this.assertRecoverable?.(plan);
        confirmEvidence?.(progress);
      }
    });
    return { resolved: true, result: { ...result, recovered: true } };
  }

  async #commit(plan, persistCheckpoint, {
    existingCheckpoints = {}, authority = null, beforeEffect = () => undefined, confirmEvidence = null
  } = {}) {
    // La autoridad se revalida al empezar y al volver de cada checkpoint, de
    // modo que un relevo durante esa espera no inicia el efecto siguiente.
    const previousRollback = existingCheckpoints.rollback ?? null;
    const checkpoints = { ...existingCheckpoints };
    const confirmed = name => confirmedCheckpoint(checkpoints, name);
    const checkpoint = async (name, data) => {
      const repeated = previousRollback?.names?.includes(name) ? { rollback: previousRollback.n } : {};
      await persistCheckpoint(name, { ...data, ...repeated });
      checkpoints[name] = { ...data, ...repeated };
      authority?.assert();
    };
    const mutations = {
      created: [],
      sources: []
    };
    const createdForEntry = new Map();
    const dispatchedV2 = [];
    const keyOf = (entry, index) => entry.entryKey ?? `${index}:${entry.participantKey}:${entry.item.uuid}`;
    // Débitos propios ya releídos y correctos, tengan o no su checkpoint.
    const ownDebits = new Set();

    try {
      authority?.assert();
      beforeEffect();
      for (const [index, entry] of plan.entries.entries()) {
        const entryKey = keyOf(entry, index);
        const checkpointName = `credit:${entryKey}`;
        const v2 = entry.incomingDataVersion === INCOMING_DATA_VERSION;
        let created = v2
          ? creditedItemV2(entry, plan.executionId, entryKey, existingCheckpoints[checkpointName]?.itemId)
          : transferredItem(
            entry.targetActor,
            plan.executionId,
            entryKey,
            existingCheckpoints[checkpointName]?.itemId
          );
        if (v2 && !created && confirmed(checkpointName)) {
          // Crédito ya confirmado y ausente ahora: ausencia externa, nunca se recrea.
          throw creditDivergence("El Item destino confirmado ya no está en el Actor.");
        }
        const existedBefore = Boolean(created);
        if (!created) {
          // Ya confirmado y ausente ahora: lo quitó otro. Nunca se repite.
          if (confirmed(checkpointName)) {
            throw stateAmbiguous("El Item destino confirmado ya no está en el Actor.");
          }
          beforeEffect();
          const incomingData = clone(entry.incomingData);
          incomingData.flags ??= {};
          incomingData.flags.mtrol ??= {};
          incomingData.flags.mtrol.tradeTransfer = {
            executionId: plan.executionId,
            sessionId: plan.sessionId,
            entryKey,
            sourceItemUuid: entry.item.uuid,
            quantity: entry.quantity
          };
          if (v2) dispatchedV2.push({ entry, entryKey });
          [created] = await entry.targetActor.createEmbeddedDocuments(
            "Item",
            [incomingData],
            v2
              ? { keepId: true, render: false, mtrolTradeExecutionId: plan.executionId }
              : { render: false, mtrolTradeExecutionId: plan.executionId }
          );
        }
        if (!created?.id) throw new Error("Foundry no devolvió el Item destino creado.");
        createdForEntry.set(entryKey, created);
        if (!existedBefore) {
          mutations.created.push({ actor: entry.targetActor, item: created, entry, entryKey });
        }
        if (!confirmed(checkpointName)) {
          await checkpoint(checkpointName, { itemId: created.id, entryKey });
        }
      }

      // H1-QA-02: crédito validado por identidad ANTES de cualquier débito.
      for (const [index, entry] of plan.entries.entries()) {
        const entryKey = keyOf(entry, index);
        currentCredit(entry, plan.executionId, entryKey, createdForEntry.get(entryKey)?.id ?? null);
      }

      for (const [index, entry] of plan.entries.entries()) {
        const entryKey = keyOf(entry, index);
        const checkpointName = `debit:${entryKey}`;
        const intentName = `debit-dispatch:${entryKey}`;
        if (!confirmed(checkpointName)) {
          const current = entry.sourceActor.items?.get?.(entry.item.id) ?? null;
          const currentQuantity = current ? getItemQuantity(current) : 0;
          if (currentQuantity === entry.sourceQuantity) {
            beforeEffect();
            const kind = entry.remainingQuantity === 0 ? "deleted" : "updated";
            // H1-QA-01: intención durable y registro en memoria ANTES del
            // despacho; un ACK perdido nunca deja un débito fuera del rollback.
            if (!existingCheckpoints[intentName]) {
              await checkpoint(intentName, { entryKey, kind, sourceQuantity: entry.sourceQuantity, remainingQuantity: entry.remainingQuantity });
              // Hubo una espera desde la última comprobación.
              if (confirmEvidence) beforeEffect();
            }
            // El checkpoint y el permiso de borrado son esperas independientes.
            // No registrar un débito propio hasta el instante de su despacho.
            const recordDispatch = () => {
              authority?.assert();
              const live = entry.sourceActor.items?.get?.(entry.item.id);
              if (!live || getItemQuantity(live) !== entry.sourceQuantity ||
                  functionalItemData(live) !== functionalItemData(entry.snapshot)) {
                throw stateAmbiguous("El objeto cambió antes de despachar el débito.");
              }
              currentCredit(entry, plan.executionId, entryKey, createdForEntry.get(entryKey)?.id ?? null);
              mutations.sources.push({ kind, entry, entryKey, dispatched: true });
              sent = true;
            };
            let sent = false;
            try {
              if (kind === "deleted") {
                const deleteEffect = authorizationOptions => {
                  // El ledger autoriza de forma asíncrona: se vuelve a comprobar.
                  if (confirmEvidence) beforeEffect();
                  recordDispatch();
                  return entry.sourceActor.deleteEmbeddedDocuments(
                    "Item", [entry.item.id], {
                      render: false,
                      mtrolTradeExecutionId: plan.executionId,
                      ...authorizationOptions
                    }
                  );
                };
                if (this.authorizeSourceDelete) {
                  await this.authorizeSourceDelete(plan, entry, deleteEffect, { authority });
                } else {
                  await deleteEffect({});
                }
              } else {
                recordDispatch();
                await entry.sourceActor.updateEmbeddedDocuments("Item", [{
                  _id: entry.item.id,
                  "system.cantidad": entry.remainingQuantity
                }], { render: false, mtrolTradeExecutionId: plan.executionId });
              }
            } catch (error) {
              throw confirmEvidence && sent ? unconfirmedDebit(entry, error) : error;
            }
            if (confirmEvidence) {
              const source = entry.sourceActor.items?.get?.(entry.item.id) ?? null;
              if ((source ? getItemQuantity(source) : 0) !== entry.remainingQuantity ||
                  (entry.remainingQuantity === 0 && source)) throw unconfirmedDebit(entry);
              ownDebits.add(entryKey);
            }
          } else if (currentQuantity !== entry.remainingQuantity) {
            throw stateAmbiguous("El estado del Item origen es ambiguo durante recovery.");
          } else if (entry.incomingDataVersion === INCOMING_DATA_VERSION && !existingCheckpoints[intentName]) {
            // v2: la fuente en S−q sin intención durable no es evidencia de
            // un débito de esta ejecución (escritor externo).
            throw stateAmbiguous("El Item origen está en S−q sin intención de débito de esta ejecución.");
          }
          await checkpoint(checkpointName, { entryKey, remainingQuantity: entry.remainingQuantity });
        }
      }

      try {
        await verifyPlanState(plan, existingCheckpoints, createdForEntry);
      } catch (error) {
        error.reasonCode ??= "TRADE_STATE_AMBIGUOUS";
        throw error;
      }
      const result = {
        ok: true,
        transactionId: plan.executionId,
        status: "completed",
        changed: true,
        reasonCode: null,
        sessionId: plan.sessionId,
        executionId: plan.executionId,
        revision: plan.revision,
        transferredEntries: plan.entries.length,
        createdItemIds: mutations.created.map(created => created.item.id)
      };
      return result;
    } catch (cause) {
      // Sin primacía no se compensa: el Primary vigente reconcilia desde el
      // receipt y las marcas de los Items. Compensar acá duplicaría o perdería.
      if (authority && !authority.holds()) {
        if (isAuthorityLoss(cause)) throw cause;
        authority.assert();
      }
      // Reservas contradictorias: ni efectos ni compensaciones; decide la revisión.
      // Lo mismo si dejó de ser cierto lo que el GM confirmó, o si por otra falla
      // se descubre ahora: compensar escribiría encima de un cambio ajeno. Un
      // débito propio sin checkpoint no lo es: se compensa como en #41.
      if ([TRADE_RESERVATION_MISMATCH, TRADE_EVIDENCE_CHANGED].includes(cause?.reasonCode)) throw cause;
      if (confirmEvidence) beforeEffect({ ownDebits });
      // ACK perdido del create v2: el Item pudo aplicarse sin retorno. Se relee
      // por id + marca y, si es de esta ejecución, entra en el rollback dirigido.
      for (const { entry, entryKey } of dispatchedV2) {
        if (createdForEntry.has(entryKey)) continue;
        const applied = entry.targetActor.items?.get?.(entry.targetItemId) ?? null;
        if (!applied || !tradeMarkMatches(applied, plan.executionId, entryKey)) continue;
        mutations.created.push({ actor: entry.targetActor, item: applied, entry, entryKey });
      }
      // H1-QA-02: divergencia del crédito con un débito posiblemente aplicado
      // (en esta corrida o según evidencia durable): se retiene para recovery
      // sin compensar contra un objeto ajeno ni borrar.
      const debitPossiblyApplied = mutations.sources.length > 0 || plan.entries.some((entry, index) => {
        const entryKey = keyOf(entry, index);
        return Boolean(existingCheckpoints[`debit:${entryKey}`] || existingCheckpoints[`debit-dispatch:${entryKey}`]);
      });
      const hold = cause?.creditDivergence === true && debitPossiblyApplied;
      let rollbackError = null;
      if (!hold) {
        try {
          const own = [
            ...mutations.created.map(created => `credit:${created.entryKey}`),
            ...mutations.sources.map(source => `debit:${source.entryKey}`)
          ];
          if (own.length) {
            // Lo revertido antes y no repetido sigue revertido.
            const pending = (previousRollback?.names ?? []).filter(name => !confirmed(name));
            const names = [...new Set([...own, ...pending])];
            // Sin este registro no se compensa: el recovery no podría distinguir
            // un efecto revertido de uno vigente.
            await persistCheckpoint("rollback", { n: (previousRollback?.n ?? 0) + 1, names });
            authority?.assert();
          }
          await rollbackMutations(mutations, plan.executionId, authority);
        } catch (error) {
          if (authority && !authority.holds()) {
            if (isAuthorityLoss(error)) throw error;
            authority.assert();
          }
          rollbackError = error;
        }
      }
      const rolledBack = !hold && !rollbackError && restitutionProven(plan);
      const failure = new Error(
        rolledBack
          ? `La transferencia falló y fue revertida: ${cause.message}`
          : hold
            ? `La transferencia requiere recovery (crédito divergente tras el débito): ${cause.message}`
            : `La transferencia falló y el rollback quedó incompleto: ${cause.message}`
      );
      failure.cause = cause;
      failure.rollbackSucceeded = rolledBack;
      failure.rollbackError = rollbackError;
      failure.transactionRolledBack = rolledBack;
      throw failure;
    }
  }
}

export const tradeTransferCoordinator = new TradeTransferCoordinator({
  authorizeSourceDelete: authorizeCanonicalTradeSourceDelete,
  // Contra el registro durable, no contra la memoria de este cliente.
  assertRecoverable: plan => assertExecutionCorrespondence(tradeRuntimeRepository.read(), {
    sessionId: plan.sessionId,
    executionId: plan.executionId,
    states: EXECUTION_RESERVATION_STATES.inProgress
  })
});
