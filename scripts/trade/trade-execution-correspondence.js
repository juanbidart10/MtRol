// TRADE-AUTH-01 R2 (P1-H5-02): una ejecución interrumpida sólo continúa si el
// plan, la sesión durable y las reservas canónicas describen lo mismo. Puro: no
// escribe ni corrige; la contradicción queda como está para revisión.
import { getReceiptFromRuntime } from "../runtime/receipt-store.js";

export const TRADE_RESERVATION_MISMATCH = "TRADE_RESERVATION_MISMATCH";

// Estados de reserva compatibles con cada momento de la ejecución.
export const EXECUTION_RESERVATION_STATES = Object.freeze({
  inProgress: Object.freeze(["COMMITTING", "RECOVERY_REQUIRED"]),
  applied: Object.freeze(["COMMITTING", "RECOVERY_REQUIRED", "COMMITTED"]),
  withoutEffects: Object.freeze(["COMMITTING", "RECOVERY_REQUIRED", "ROLLED_BACK"])
});

// P1-H5-04: qué demuestra el receipt durable de la ejecución. `succeeded` y
// `withoutEffects` son evidencia positiva; cualquier otro caso no prueba nada.
export const TRADE_EVIDENCE_INSUFFICIENT = "TRADE_EVIDENCE_INSUFFICIENT";

export function executionEvidence(runtime, { sessionId, executionId, revision = null }) {
  const receipt = getReceiptFromRuntime(runtime, executionId);
  const { status, failureSafety, result } = receipt ?? {};
  return {
    exists: Boolean(receipt),
    succeeded: status === "completed" && result?.ok === true && result.sessionId === sessionId &&
      result.executionId === executionId && (revision === null || result.revision === revision),
    withoutEffects: status === "failed" && ["rolled-back", "no-effects"].includes(failureSafety)
  };
}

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
    for (const entry of plan.entries) {
      const operationId = `trade:${sessionId}:${entry.participantKey}:${entry.itemUuid}`;
      const wanted = expected.get(operationId);
      if (!wanted) return mismatch("entries", null, operationId, operationId);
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
