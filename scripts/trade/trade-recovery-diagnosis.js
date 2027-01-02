// TRADE-GM-RECOVERY-01 (contrato R4): qué demuestra lo durable sobre un comercio
// retenido y si sigue siendo lo que el GM confirmó. Puro: recibe el runtime y los
// Actors ya resueltos, y no escribe nada. Las reglas de cierre son las de
// `trade-execution-correspondence.js`; acá sólo se componen.
import { getItemQuantity } from "../items/item-invariants.js";
import { canonicalizeReceiptPayload, getReceiptFromRuntime } from "../runtime/receipt-store.js";
import {
  EXECUTION_RESERVATION_STATES,
  findBegunExecution,
  findExecutionMismatch,
  findResidualEffect,
  terminalEvidence
} from "./trade-execution-correspondence.js";
import { confirmedCheckpoint, TRADE_EVIDENCE_CHANGED } from "./trade-transfer-service.js";

export const RECOVERY_VERDICTS = Object.freeze({
  completed: "COMPLETED_PROVEN",
  reverted: "REVERTED_PROVEN",
  resumable: "RESUMABLE",
  insufficient: "INSUFFICIENT"
});

export const RECOVERY_ACTIONS = Object.freeze({
  [RECOVERY_VERDICTS.completed]: "close-completed",
  [RECOVERY_VERDICTS.reverted]: "close-reverted",
  [RECOVERY_VERDICTS.resumable]: "retry"
});

const RELEASED_STATES = Object.freeze(["COMMITTED", "ROLLED_BACK", "RELEASED"]);

function difference(field, expected, actual, operationId = null, extra = {}) {
  return { field, operationId, expected: expected ?? null, actual: actual ?? null, ...extra };
}

const same = (left, right) =>
  canonicalizeReceiptPayload({ value: left ?? null }) === canonicalizeReceiptPayload({ value: right ?? null });

export function evidenceChanged(detail, message = "La evidencia del comercio cambió; hay que volver a revisarla.") {
  return Object.assign(new Error(message), { reasonCode: TRADE_EVIDENCE_CHANGED, detail: detail ?? null });
}

const itemsOf = actor => Array.from(actor?.items ?? []);

function sourceItem(actor, { itemUuid, itemId }) {
  return itemsOf(actor).find(item => item.uuid === itemUuid || (itemId && item.id === itemId)) ?? null;
}

const transferMark = item => item.flags?.mtrol?.tradeTransfer ?? null;

// Incluye una sesión que todavía figura READY: si el inicio se cortó entre las
// reservas y la sesión, #41 la retiene con su revisión (R7).
export function isTradeUnderReview(runtime, session) {
  return session?.state === "RECOVERY_REQUIRED" || Boolean(session && runtime?.recovery?.reviews?.[session.id]);
}

// La lista sale de las sesiones: una revisión sin sesión viva no se muestra.
export function listTradesUnderReview(runtime) {
  return Object.values(runtime?.sessions ?? {}).filter(session => isTradeUnderReview(runtime, session));
}

/** Todo lo que el GM confirma (§5.1). Un Actor o Item ausente es un dato. */
export function readTradeEvidence(runtime, { sessionId, actors }) {
  const session = runtime?.sessions?.[sessionId] ?? null;
  if (!session) return null;
  const executionId = session.execution?.executionId ?? null;
  const receipt = getReceiptFromRuntime(runtime, executionId);
  const credited = new Set(Object.entries(receipt?.checkpoints ?? {})
    .filter(([name]) => name.startsWith("credit:")).map(([, checkpoint]) => checkpoint?.itemId).filter(Boolean));
  const participants = Object.entries(session.participants ?? {});
  return {
    session: {
      id: session.id,
      state: session.state,
      revision: session.revision,
      executionId,
      offers: session.offers ?? null,
      baseline: session.execution?.sourceQuantities ?? null,
      discrepancy: session.execution?.discrepancy ?? null
    },
    receipt: receipt && {
      transactionId: receipt.transactionId ?? null,
      command: receipt.command ?? null,
      sessionId: receipt.sessionId ?? null,
      revision: receipt.revision ?? null,
      status: receipt.status ?? null,
      failureSafety: receipt.failureSafety ?? null,
      result: receipt.result ?? null,
      plan: receipt.prepared?.plan ?? null,
      checkpoints: receipt.checkpoints ?? {}
    },
    reservations: Object.values(runtime.reservations ?? {})
      .filter(record => record.domain === "trade" && record.evidence?.sessionId === sessionId)
      .map(({ operationId, actorUuid, itemUuid, quantity, state, evidence }) => ({
        operationId, actorUuid, itemUuid, quantity, state, executionId: evidence.executionId ?? null
      }))
      .sort((left, right) => String(left.operationId).localeCompare(String(right.operationId))),
    items: {
      actors: participants.map(([, { actorUuid }]) => ({ actorUuid, present: Boolean(actors.get(actorUuid)) })),
      sources: participants.flatMap(([key, { actorUuid }]) => (session.offers?.[key] ?? []).map(offer => {
        const item = sourceItem(actors.get(actorUuid), offer);
        return { actorUuid, itemUuid: offer.itemUuid, quantity: item ? getItemQuantity(item) : null };
      })),
      credits: participants.flatMap(([, { actorUuid }]) => itemsOf(actors.get(actorUuid))
        .filter(item => transferMark(item)?.executionId === executionId || credited.has(item.id))
        .map(item => ({
          actorUuid, itemId: item.id, quantity: getItemQuantity(item), entryKey: transferMark(item)?.entryKey ?? null
        })))
    }
  };
}

/**
 * Cada Item tiene un único valor esperado, el de la etapa durable de su entrada.
 * `settled` exige además que ninguna entrada haya quedado a mitad de camino.
 * `ownDebits`: entradas cuyo débito acaba de aplicar y releer esta misma acción,
 * aunque su checkpoint no haya llegado a guardarse.
 */
export function findStageMismatch(evidence, { actors, settled = false, ownDebits = null }) {
  const { receipt, session } = evidence;
  const { plan, checkpoints } = receipt;
  const absent = evidence.items.actors.find(({ present }) => !present);
  if (absent) return difference("actor", absent.actorUuid, null);

  const attributed = new Set();
  for (const entry of plan.entries) {
    const { entryKey, itemUuid, sourceQuantity, remainingQuantity, quantity } = entry;
    const credit = confirmedCheckpoint(checkpoints, `credit:${entryKey}`);
    const debit = confirmedCheckpoint(checkpoints, `debit:${entryKey}`) ?? ownDebits?.has(entryKey);
    if ((debit && !credit) || (settled && !debit)) {
      return difference("receipt.checkpoints", settled ? "credit|debit" : "credit", null, itemUuid);
    }
    const recorded = checkpoints[`credit:${entryKey}`]?.itemId ?? null;
    const found = evidence.items.credits.filter(item => item.actorUuid === entry.targetActorUuid &&
      (item.entryKey === entryKey || (recorded && item.itemId === recorded)));
    for (const item of found) attributed.add(`${item.actorUuid}:${item.itemId}`);
    const wrong = found.find(item => item.quantity !== quantity || (credit && item.itemId !== credit.itemId));
    if (wrong || found.length > 1) {
      return difference("credit", quantity, wrong?.quantity ?? found.length * quantity, itemUuid);
    }
    if (credit && !found.length) return difference("credit", quantity, 0, itemUuid);

    const expected = debit ? remainingQuantity : sourceQuantity;
    const source = sourceItem(actors.get(entry.sourceActorUuid), entry);
    const actual = source ? getItemQuantity(source) : 0;
    // Una entrega total borra el Item: que reaparezca vacío tampoco es lo esperado.
    if (actual !== expected || (expected === 0 && source)) {
      return difference("debit", expected, actual, itemUuid, { before: sourceQuantity });
    }
  }
  const foreign = evidence.items.credits.find(item => !attributed.has(`${item.actorUuid}:${item.itemId}`));
  return foreign ? difference("credit", null, foreign.quantity, foreign.itemId, { executionId: session.executionId }) : null;
}

// Entregas completas sin confirmar. El ledger sólo autoriza la baja completa de
// un Item con su reserva en COMMITTING, es decir, antes de pasar a revisión.
function pendingFullDeliveries(receipt) {
  return (receipt?.prepared?.plan ?? receipt?.plan)?.entries.filter(({ entryKey, remainingQuantity }) =>
    remainingQuantity === 0 && !confirmedCheckpoint(receipt.checkpoints ?? {}, `debit:${entryKey}`)) ?? [];
}

/** Con una pendiente, pasar la sesión a RECOVERY_REQUIRED la dejaría sin salida. */
export function hasPendingFullDelivery(runtime, executionId) {
  return pendingFullDeliveries(getReceiptFromRuntime(runtime, executionId)).length > 0;
}

// Si la reserva ya pasó a revisión, nadie puede terminar esa entrega: ofrecer el
// reintento sólo haría y desharía los créditos.
function findBlockedDelivery({ receipt, reservations, session }) {
  for (const entry of pendingFullDeliveries(receipt)) {
    const { state } = reservations.find(({ operationId }) =>
      operationId === `trade:${session.id}:${entry.participantKey}:${entry.itemUuid}`);
    if (state !== "COMMITTING") return difference("delivery", "COMMITTING", state, entry.itemUuid);
  }
  return null;
}

/** Diagnóstico de sólo lectura (§4). */
export function diagnoseTradeSession(runtime, { sessionId, actors }) {
  const snapshot = readTradeEvidence(runtime, { sessionId, actors });
  const conclude = (verdict, detail = null) => ({
    verdict,
    action: RECOVERY_ACTIONS[verdict] ?? null,
    detail,
    executionId: snapshot?.session.executionId ?? null,
    receipt: snapshot?.receipt ?? null,
    checkpoints: snapshot?.receipt?.checkpoints ?? {},
    reservations: snapshot?.reservations ?? [],
    snapshot,
    evidence: snapshot && canonicalizeReceiptPayload(snapshot)
  });
  const insufficient = detail => conclude(RECOVERY_VERDICTS.insufficient, detail);
  if (!snapshot) return insufficient(difference("sessionId", sessionId, null));
  const { executionId, discrepancy } = snapshot.session;
  if (!executionId) {
    const begun = findBegunExecution(snapshot.reservations.map(({ operationId, state, executionId: reservedFor }) =>
      ({ domain: "trade", operationId, state, evidence: { sessionId, executionId: reservedFor } })), sessionId);
    return insufficient(begun ? { ...begun.detail, field: "begin" } : difference("executionId", null, null));
  }

  const { outcome, detail, expected, receipt } = terminalEvidence(runtime, { sessionId, executionId });
  if (!outcome) return insufficient(detail);
  // Lo que el inventario contradijo una vez no lo desmiente que hoy coincida.
  if (discrepancy) return insufficient(discrepancy);

  const { inProgress, applied, withoutEffects } = EXECUTION_RESERVATION_STATES;
  const mismatchWith = states => findExecutionMismatch(runtime, { sessionId, executionId, states });
  if (outcome === "succeeded") {
    const mismatch = mismatchWith(applied);
    return mismatch ? insufficient(mismatch) : conclude(RECOVERY_VERDICTS.completed);
  }
  if (outcome === "withoutEffects") {
    const contradiction = mismatchWith(withoutEffects) ?? findResidualEffect({
      session: runtime.sessions[sessionId], executionId, expected, receipt, actors
    });
    return contradiction ? insufficient(contradiction) : conclude(RECOVERY_VERDICTS.reverted);
  }
  const settled = receipt.result?.ok === true;
  const contradiction = mismatchWith(settled ? applied : inProgress) ??
    findStageMismatch(snapshot, { actors, settled }) ??
    findBlockedDelivery(snapshot);
  return contradiction ? insufficient(contradiction) : conclude(RECOVERY_VERDICTS.resumable);
}

// Lo único que la acción agrega al receipt son sus propios checkpoints: los
// vigentes al confirmar no cambian y no aparece ninguno ajeno al plan.
function findCheckpointChange(confirmed, current) {
  const own = new Set(confirmed.plan?.entries.flatMap(({ entryKey }) =>
    [`credit:${entryKey}`, `debit-dispatch:${entryKey}`, `debit:${entryKey}`]));
  const names = new Set([...Object.keys(confirmed.checkpoints), ...Object.keys(current.checkpoints)]);
  for (const name of names) {
    if (same(confirmed.checkpoints[name], current.checkpoints[name])) continue;
    if (own.has(name) && current.checkpoints[name] && !confirmedCheckpoint(confirmed.checkpoints, name)) continue;
    return difference("receipt.checkpoints", name, current.checkpoints[name] ? "changed" : null);
  }
  return null;
}

function findItemChange(confirmed, current) {
  for (const [index, source] of confirmed.sources.entries()) {
    const now = current.sources[index];
    if (!same(source, now)) return difference("debit", source.quantity, now?.quantity, source.itemUuid);
  }
  if (!same(confirmed.credits, current.credits)) {
    const total = credits => credits.reduce((sum, { quantity }) => sum + quantity, 0);
    return difference("credit", total(confirmed.credits), total(current.credits));
  }
  return same(confirmed.actors, current.actors) ? null : difference("actor", "present", null);
}

/**
 * null, o en qué dejó de valer lo confirmado. `closing`: escritura que libera
 * reservas o cierra la sesión. `items: false` una vez liberada la capacidad,
 * cuando sus dueños ya pueden usarlos.
 */
export function findEvidenceChange(confirmed, runtime, { verdict, actors, closing = false, items = true, ownDebits = null }) {
  const current = readTradeEvidence(runtime, { sessionId: confirmed.session.id, actors });
  if (!current) return difference("sessionId", confirmed.session.id, null);
  const resuming = verdict === RECOVERY_VERDICTS.resumable;

  for (const field of Object.keys(confirmed.session)) {
    if (!same(confirmed.session[field], current.session[field])) return difference(`session.${field}`, "confirmed", "changed");
  }
  if (Boolean(confirmed.receipt) !== Boolean(current.receipt)) return difference("receipt", "confirmed", "changed");
  if (confirmed.receipt) {
    // Al cerrar una reanudación el receipt ya pasó a completado por la propia acción.
    const advanced = resuming && closing && current.receipt.status === "completed";
    const moving = advanced ? ["checkpoints", "status", "result", "failureSafety"] : ["checkpoints"];
    for (const field of Object.keys(confirmed.receipt)) {
      if (!moving.includes(field) && !same(confirmed.receipt[field], current.receipt[field])) {
        return difference(`receipt.${field}`, "confirmed", "changed");
      }
    }
    if (resuming) {
      const checkpoint = findCheckpointChange(confirmed.receipt, current.receipt);
      if (checkpoint) return checkpoint;
    } else if (!same(confirmed.receipt.checkpoints, current.receipt.checkpoints)) {
      return difference("receipt.checkpoints", "confirmed", "changed");
    }
  }

  // Entre las dos escrituras del cierre, las reservas ya figuran liberadas.
  const comparable = (list, reference) => list.map((record, index) => ({
    ...record,
    state: closing && RELEASED_STATES.includes(record.state) ? reference[index]?.state : record.state
  }));
  if (!same(confirmed.reservations, comparable(current.reservations, confirmed.reservations))) {
    return difference("reservation", "confirmed", "changed");
  }
  if (!items) return null;
  return resuming
    ? findStageMismatch(current, { actors, settled: closing, ownDebits })
    : findItemChange(confirmed.items, current.items);
}

/** ¿La escritura libera capacidad de esta sesión o la cierra? */
export function describeClosingWrite(current, next, sessionId) {
  return {
    releases: Object.values(next.reservations ?? {}).some(record =>
      record.domain === "trade" && record.evidence?.sessionId === sessionId &&
      RELEASED_STATES.includes(record.state) &&
      !RELEASED_STATES.includes(current.reservations?.[record.operationId]?.state)),
    closes: Boolean(current.sessions?.[sessionId]) && !next.sessions?.[sessionId]
  };
}

/** Estado con el que terminó una sesión que ya no está abierta, o null. */
export function findFinalState(runtime, sessionId) {
  return Object.values(runtime?.operationReceipts ?? {})
    .map(entry => entry?.result)
    .filter(result => result?.id === sessionId && ["COMPLETED", "INVALID", "CANCELLED"].includes(result.state))
    .at(-1)?.state ?? null;
}
