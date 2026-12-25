// TRADE-AUTH-01 R2 (P1-H5-02): una ejecución interrumpida sólo continúa si el
// plan, la sesión durable y las reservas canónicas describen lo mismo. Puro: no
// escribe ni corrige; la contradicción queda como está para revisión.
import { getItemQuantity } from "../items/item-invariants.js";
import { getReceiptFromRuntime } from "../runtime/receipt-store.js";

export const TRADE_RESERVATION_MISMATCH = "TRADE_RESERVATION_MISMATCH";

// Estados de reserva compatibles con cada momento de la ejecución.
export const EXECUTION_RESERVATION_STATES = Object.freeze({
  inProgress: Object.freeze(["COMMITTING", "RECOVERY_REQUIRED"]),
  applied: Object.freeze(["COMMITTING", "RECOVERY_REQUIRED", "COMMITTED"]),
  withoutEffects: Object.freeze(["COMMITTING", "RECOVERY_REQUIRED", "ROLLED_BACK"])
});

export const TRADE_EVIDENCE_INSUFFICIENT = "TRADE_EVIDENCE_INSUFFICIENT";
const TRADE_COMMAND = "trade.commit";

export function insufficientEvidence(message, detail = null) {
  return Object.assign(new Error(message), { reasonCode: TRADE_EVIDENCE_INSUFFICIENT, detail });
}

function mismatch(field, expected, actual, operationId = null) {
  return { field, operationId, expected: expected ?? null, actual: actual ?? null };
}

function firstDifference(pairs, operationId = null) {
  const found = pairs.find(([, expected, actual]) => String(expected ?? "") !== String(actual ?? ""));
  return found ? mismatch(...found, operationId) : null;
}

// Devuelve null o la primera contradicción { field, operationId, expected, actual }.
export function findExecutionMismatch(runtime, { sessionId, executionId, states }) {
  const session = runtime?.sessions?.[sessionId];
  if (!session) return mismatch("sessionId", sessionId, null);
  const execution = firstDifference([
    ["executionId", executionId, session.execution?.executionId],
    ["revision", session.revision, session.execution?.revision]
  ]);
  if (execution) return execution;

  const expected = new Map();
  for (const [participantKey, participant] of Object.entries(session.participants ?? {})) {
    for (const offer of session.offers?.[participantKey] ?? []) {
      expected.set(`trade:${sessionId}:${participantKey}:${offer.itemUuid}`, {
        participantKey, actorUuid: participant.actorUuid, itemUuid: offer.itemUuid,
        itemId: offer.itemId, quantity: Number(offer.quantity)
      });
    }
  }

  const plan = getReceiptFromRuntime(runtime, executionId)?.prepared?.plan ?? null;
  if (plan) {
    const header = firstDifference([
      ["sessionId", sessionId, plan.sessionId],
      ["executionId", executionId, plan.executionId],
      ["revision", session.revision, plan.revision],
      ["entries", expected.size, plan.entries?.length ?? 0]
    ]);
    if (header) return header;
    const planned = new Set();
    for (const entry of plan.entries) {
      const operationId = `trade:${sessionId}:${entry.participantKey}:${entry.itemUuid}`;
      const wanted = expected.get(operationId);
      if (!wanted || planned.has(operationId)) return mismatch("entries", null, operationId, operationId);
      planned.add(operationId);
      const different = firstDifference([
        ["actorUuid", wanted.actorUuid, entry.sourceActorUuid],
        ["itemId", wanted.itemId, entry.itemId],
        ["quantity", wanted.quantity, entry.quantity]
      ], operationId);
      if (different) return different;
    }
  }

  const reservations = Object.values(runtime.reservations ?? {});
  for (const [operationId, wanted] of expected) {
    const record = runtime.reservations?.[operationId];
    if (!record) return mismatch("reservation", operationId, null, operationId);
    const different = firstDifference([
      ["operationId", operationId, record.operationId],
      ["domain", "trade", record.domain],
      ["sessionId", sessionId, record.evidence?.sessionId],
      ["participantKey", wanted.participantKey, record.evidence?.participantKey],
      ["actorUuid", wanted.actorUuid, record.actorUuid],
      ["itemUuid", wanted.itemUuid, record.itemUuid],
      ["quantity", wanted.quantity, record.quantity],
      ["executionId", executionId, record.evidence?.executionId]
    ], operationId);
    if (different) return different;
    if (!states.includes(record.state)) return mismatch("state", states.join("|"), record.state, operationId);
    const quarantined = Object.values(runtime.resourceCapacityQuarantines ?? {}).some(entry =>
      entry.state === "ACTIVE" && entry.actorUuid === wanted.actorUuid && entry.itemUuid === wanted.itemUuid);
    if (quarantined) return mismatch("quarantine", null, "ACTIVE", operationId);
  }

  const unexpected = reservations.find(record =>
    record.domain === "trade" && record.evidence?.sessionId === sessionId &&
    record.state !== "RELEASED" && !expected.has(record.operationId));
  return unexpected
    ? mismatch("unexpectedReservation", null, unexpected.operationId, unexpected.operationId)
    : null;
}

export function assertExecutionCorrespondence(runtime, options) {
  const detail = findExecutionMismatch(runtime, options);
  if (!detail) return true;
  const error = new Error(`Las reservas del comercio contradicen la ejecución (${detail.field}); requiere revisión.`);
  error.reasonCode = TRADE_RESERVATION_MISMATCH;
  error.detail = detail;
  throw error;
}

// R7 (U1): iniciar el intercambio son dos escrituras, primero las reservas y
// después la sesión. Si se corta entre ambas, la sesión parece no haber empezado
// pero su capacidad ya es de la ejecución. Devuelve null o el rechazo que
// corresponde a cualquier orden que la cierre o cambie su revisión.
export function findBegunExecution(reservations, sessionId) {
  const record = Array.from(reservations).find(({ domain, state, evidence }) =>
    domain === "trade" && evidence?.sessionId === sessionId && !["RESERVED", "RELEASED"].includes(state));
  if (!record) return null;
  const error = new Error("El estado durable de las reservas indica que el intercambio ya había empezado; requiere revisión.");
  return Object.assign(error, {
    reasonCode: TRADE_RESERVATION_MISMATCH,
    detail: mismatch("state", "RESERVED", record.state, record.operationId),
    executionId: record.evidence.executionId ?? null
  });
}

// R4 (P1-H5-05/06): frontera terminal. Única definición de qué demuestra lo
// durable sobre una ejecución; la usan el recovery y el store, y se vuelve a
// evaluar en cada escritura que cierra la sesión o sus reservas.

// Estar bajo la clave de la ejecución no identifica al receipt: su contenido
// debe nombrar esa ejecución, sesión y revisión. Sin plan ni metadatos sólo la
// forma canónica del executionId nombra sesión y revisión.
function receiptIdentityMismatch(receipt, { sessionId, executionId, revision }) {
  const plan = receipt.prepared?.plan ?? null;
  const canonical = executionId === `trade:${sessionId}:${revision}`;
  return firstDifference([
    ["receipt.transactionId", executionId, receipt.transactionId],
    ["receipt.command", TRADE_COMMAND, receipt.command],
    ["receipt.sessionId", sessionId, receipt.sessionId ?? plan?.sessionId ?? (canonical ? sessionId : null)],
    ["receipt.revision", revision, receipt.revision ?? plan?.revision ?? (canonical ? revision : null)],
    ...(receipt.result ? [["result.transactionId", executionId, receipt.result.transactionId]] : [])
  ]);
}

// R5 y R6 (P1-H5-07): la oferta, la línea de base que guardó `beginExecution` y
// el plan nombran los mismos Items de origen, uno a uno. Si algo falta, sobra o
// se repite, ninguno sirve para demostrar que se restituyó lo que había.
function findOneToOneMismatch(known, listed, fields) {
  if (listed.length !== known.length) return mismatch("baseline.entries", known.length, listed.length);
  const seen = new Set();
  for (const entry of listed) {
    const expected = known.find(candidate => candidate.itemUuid === entry.itemUuid);
    if (!expected || seen.has(entry.itemUuid)) {
      return mismatch("baseline.entries", expected ? 1 : null, expected ? "repeated" : entry.itemUuid, entry.itemUuid);
    }
    seen.add(entry.itemUuid);
    const different = firstDifference(
      fields.map(field => [`baseline.${field}`, expected[field], entry[field]]), entry.itemUuid);
    if (different) return different;
  }
  return null;
}

function findSourcesMismatch(session, baseline, planned) {
  const offered = Object.entries(session.participants ?? {}).flatMap(([key, { actorUuid }]) =>
    (session.offers?.[key] ?? []).map(({ itemUuid, itemId, quantity }) => ({ actorUuid, itemUuid, itemId, quantity })));
  const uncovered = findOneToOneMismatch(offered, baseline, ["actorUuid", "itemId"]);
  if (uncovered) return uncovered;
  // Nadie pudo ofrecer más de lo que tenía: una cantidad inicial menor o ilegible no es un dato.
  const short = offered.find(({ itemUuid, quantity }) =>
    !(Number(baseline.find(entry => entry.itemUuid === itemUuid).quantity) >= Number(quantity)));
  if (short) {
    const { quantity } = baseline.find(entry => entry.itemUuid === short.itemUuid);
    return mismatch("baseline.quantity", short.quantity, quantity, short.itemUuid);
  }
  return planned ? findOneToOneMismatch(baseline, planned, ["actorUuid", "itemId", "quantity"]) : null;
}

// R5 (P1-H5-08): lo que el inventario contradijo una vez. Que después las
// cantidades coincidan no dice quién las corrigió, así que no lo desmiente.
const INVENTORY_DISCREPANCIES = Object.freeze(["debit", "credit"]);
export function isInventoryDiscrepancy(detail) {
  return INVENTORY_DISCREPANCIES.includes(detail?.field);
}

// Discrepancia si este Item de origen quedó por debajo de su cantidad inicial.
export function findSourceShortfall(session, { itemUuid, itemId, quantity }) {
  const source = (session?.execution?.sourceQuantities ?? []).find(entry =>
    entry.itemUuid === itemUuid || (itemId && entry.itemId === itemId));
  return source && !(quantity >= source.quantity)
    ? mismatch("debit", source.quantity, quantity, source.itemUuid)
    : null;
}

// outcome: "succeeded" | "withoutEffects" | "resumable" | null (no demuestra
// nada). `expected` son las cantidades que cada Item de origen debe conservar
// para dar por demostrado que no quedó ningún efecto.
export function terminalEvidence(runtime, reference) {
  const evidence = durableEvidence(runtime, reference);
  const discrepancy = runtime?.sessions?.[reference.sessionId]?.execution?.discrepancy ?? null;
  return evidence.outcome === "withoutEffects" && discrepancy
    ? { outcome: null, detail: discrepancy, expected: null, receipt: null }
    : evidence;
}

function durableEvidence(runtime, { sessionId, executionId }) {
  const nothing = detail => ({ outcome: null, detail, expected: null, receipt: null });
  const session = runtime?.sessions?.[sessionId];
  if (!session) return nothing(mismatch("sessionId", sessionId, null));
  const { revision } = session;
  const baseline = session.execution?.sourceQuantities ?? null;
  const receipt = getReceiptFromRuntime(runtime, executionId);
  const planned = receipt?.prepared?.plan?.entries?.map(entry => ({
    actorUuid: entry.sourceActorUuid, itemUuid: entry.itemUuid, itemId: entry.itemId, quantity: entry.sourceQuantity
  })) ?? null;
  const contradiction =
    (receipt && receiptIdentityMismatch(receipt, { sessionId, executionId, revision })) ||
    (baseline && findSourcesMismatch(session, baseline, planned));
  if (contradiction) return nothing(contradiction);

  // El receipt se crea antes que cualquier efecto. Que falte sólo es compatible
  // con una sesión que no llegó a revisión, y aun así lo confirman los Items.
  if (!receipt) {
    return session.state === "EXECUTING" && baseline
      ? { outcome: "withoutEffects", detail: null, expected: baseline, receipt }
      : nothing(mismatch("receipt", executionId, null));
  }
  const { status, failureSafety, result } = receipt;
  const plan = receipt.prepared?.plan ?? null;
  const effects = Object.keys(receipt.checkpoints ?? {}).length > 0;

  if (status === "completed") {
    const difference = firstDifference([
      ["result.ok", true, result?.ok],
      ["result.sessionId", sessionId, result?.sessionId],
      ["result.executionId", executionId, result?.executionId],
      ["result.revision", revision, result?.revision]
    ]) ?? (plan ? null : mismatch("plan", executionId, null));
    return difference ? nothing(difference) : { outcome: "succeeded", detail: null, expected: null, receipt };
  }
  if (status === "failed") {
    if (planned && !baseline) return nothing(mismatch("baseline", executionId, null));
    // Sólo se revierte lo que tuvo plan; su ausencia es pérdida de evidencia.
    if (failureSafety === "rolled-back" && planned) {
      return { outcome: "withoutEffects", detail: null, expected: planned, receipt };
    }
    if (failureSafety === "no-effects" && !effects && (planned ?? baseline)) {
      return { outcome: "withoutEffects", detail: null, expected: planned ?? baseline, receipt };
    }
    return nothing(mismatch(planned ? "failureSafety" : "plan", "no-effects|rolled-back", failureSafety));
  }
  if (plan) return { outcome: "resumable", detail: null, expected: null, receipt };
  // Interrumpida antes de preparar: el plan se persiste antes de aplicar.
  if (["processing", "prepared"].includes(status) && !effects && baseline && session.state === "EXECUTING") {
    return { outcome: "withoutEffects", detail: null, expected: baseline, receipt };
  }
  return nothing(mismatch("plan", executionId, status));
}

// Relee los Items vivos: null, o el primer efecto que sigue presente.
export function findResidualEffect({ session, executionId, expected, receipt, actors }) {
  const credited = new Set(Object.entries(receipt?.checkpoints ?? {})
    .filter(([name]) => name.startsWith("credit:")).map(([, checkpoint]) => checkpoint?.itemId).filter(Boolean));
  for (const { actorUuid } of Object.values(session.participants ?? {})) {
    const actor = actors.get(actorUuid);
    if (!actor) return mismatch("actor", actorUuid, null);
    const credit = Array.from(actor.items ?? []).find(item =>
      item.flags?.mtrol?.tradeTransfer?.executionId === executionId || credited.has(item.id));
    if (credit) return mismatch("credit", null, credit.uuid ?? credit.id);
  }
  for (const source of expected) {
    const item = Array.from(actors.get(source.actorUuid)?.items ?? []).find(candidate =>
      candidate.uuid === source.itemUuid || (source.itemId && candidate.id === source.itemId));
    const quantity = item ? getItemQuantity(item) : 0;
    if (!(quantity >= source.quantity)) return mismatch("debit", source.quantity, quantity, source.itemUuid);
  }
  return null;
}
