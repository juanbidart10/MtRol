import {
  getItemQuantity,
  getItemUnitWeight,
  isItemActuallyEquipped,
  normalizeEquippedFlag
} from "../items/item-invariants.js";
import { RECOVERY_VERDICTS } from "./trade-recovery-diagnosis.js";
import { confirmedCheckpoint } from "./trade-transfer-service.js";

function requireGM(user) {
  if (!user?.isGM) throw new Error("La supervisión de comercio es exclusiva para GM.");
}

function text(value, fallback = "") {
  const normalized = String(value ?? "").trim();
  return normalized || fallback;
}

function reservationQuantity(reservations, item) {
  return reservations.filter(entry =>
    entry.itemUuid === item.uuid || entry.itemId === item.id
  ).reduce((total, entry) => total + (Number(entry.quantity) || 0), 0);
}

function invalidFor(session, key, item) {
  return (session.invalidEntries ?? []).find(entry =>
    entry.participantKey === key && (entry.itemUuid === item.uuid || entry.itemId === item.id)
  ) ?? null;
}

function inventoryItem(actor, item, reservations, session, key) {
  const realQuantity = getItemQuantity(item);
  const reservedQuantity = reservationQuantity(reservations, item);
  const invalid = invalidFor(session, key, item);
  const equipped = isItemActuallyEquipped(actor, item) || normalizeEquippedFlag(item.system?.equipado);
  return {
    itemUuid: text(item.uuid),
    itemId: text(item.id),
    name: text(item.name, "Objeto"),
    img: text(item.img, "icons/svg/item-bag.svg"),
    type: text(item.type),
    tipoObjeto: text(item.system?.tipoObjeto, "general"),
    realQuantity,
    reservedQuantity,
    availableQuantity: Math.max(0, realQuantity - reservedQuantity),
    equipped,
    unitWeight: getItemUnitWeight(item),
    invalid: Boolean(invalid),
    invalidReason: invalid?.reason ?? null
  };
}

export async function buildGMTradeMonitorView({
  session,
  user = globalThis.game?.user,
  resolveActor = uuid => globalThis.fromUuid?.(uuid),
  reservations = session?.reservations ?? [],
  timeline = []
} = {}) {
  requireGM(user);
  if (!session?.id) throw new Error("La sesión de comercio no existe.");
  const sides = {};
  for (const key of ["participantA", "participantB"]) {
    const participant = session.participants?.[key];
    const actor = await resolveActor(participant?.actorUuid);
    if (!actor) throw new Error(`No se encontró el Actor de ${key}.`);
    const inventory = Array.from(actor.items ?? []).map(item =>
      inventoryItem(actor, item, reservations, session, key)
    );
    const byUuid = new Map(inventory.map(item => [item.itemUuid, item]));
    sides[key] = {
      key,
      participant: { ...participant },
      inventory,
      offer: (session.publicOffers?.[key] ?? []).map(entry => {
        const real = byUuid.get(entry.itemUuid);
        const invalid = invalidFor(session, key, { uuid: entry.itemUuid, id: entry.itemId });
        return {
          ...entry,
          realQuantity: real?.realQuantity ?? 0,
          reservedQuantity: real?.reservedQuantity ?? 0,
          availableQuantity: real?.availableQuantity ?? 0,
          valid: !invalid && Number(entry.quantity) <= Number(real?.realQuantity ?? 0),
          invalidReason: invalid?.reason ?? (Number(entry.quantity) > Number(real?.realQuantity ?? 0)
            ? "Cantidad ofertada superior a la real"
            : null)
        };
      }),
      confirmation: {
        confirmed: session.confirmations?.[key]?.confirmed === true,
        revision: session.confirmations?.[key]?.revision ?? null,
        current: session.confirmations?.[key]?.confirmed === true &&
          session.confirmations?.[key]?.revision === session.revision
      }
    };
  }

  return {
    gmOnly: true,
    readOnlyOffers: true,
    sessionId: session.id,
    executionId: session.execution?.executionId ?? null,
    authority: { ...session.authority },
    state: session.state,
    revision: session.revision,
    timestamps: {
      createdAt: session.createdAt ?? null,
      updatedAt: session.updatedAt ?? null,
      completedAt: session.completedAt ?? null,
      cancelledAt: session.cancelledAt ?? null,
      invalidatedAt: session.invalidatedAt ?? null
    },
    participantA: sides.participantA,
    participantB: sides.participantB,
    sides: [sides.participantA, sides.participantB],
    reservations: reservations.map(entry => ({
      actorUuid: entry.actorUuid,
      itemUuid: entry.itemUuid,
      itemId: entry.itemId,
      quantity: Number(entry.quantity) || 0,
      sessionId: entry.sessionId ?? session.id,
      participantKey: entry.participantKey
    })),
    timeline: [...timeline],
    paused: session.state === "PAUSED",
    canPause: ["NEGOTIATING", "READY"].includes(session.state),
    canResume: session.state === "PAUSED",
    canCancel: !["EXECUTING", "RECOVERY_REQUIRED", "COMPLETED", "CANCELLED", "INVALID"].includes(session.state),
    // GMR-H1: el store nunca acepta cancelar un comercio en revisión.
    canReview: session.state === "RECOVERY_REQUIRED",
    cancelDisabledReason: {
      EXECUTING: "Una transferencia en ejecución no puede interrumpirse.",
      RECOVERY_REQUIRED: "Está en revisión: no se cancela, se resuelve desde Comercios en revisión."
    }[session.state] ?? null
  };
}

// ------------------------------------------ TRADE-GM-RECOVERY-01 (contrato R4)
const PARTICIPANT_KEYS = Object.freeze(["participantA", "participantB"]);

function participantName(session, key) {
  return text(session.participants?.[key]?.actorName, "Personaje");
}

function reviewTitle(session) {
  return PARTICIPANT_KEYS.map(key => participantName(session, key)).join(" ↔ ");
}

export function buildTradeRecoveryList(sessions, runtime) {
  return sessions.map(session => ({
    sessionId: session.id,
    title: reviewTitle(session),
    since: session.recovery?.updatedAt ?? runtime.recovery?.reviews?.[session.id]?.at ?? session.updatedAt ?? null
  })).sort((left, right) => Number(left.since) - Number(right.since));
}

// Una fila por Item ofrecido: lo acordado, lo que había y lo que hay.
function tradedItems({ session, diagnosis }) {
  const now = new Map((diagnosis.snapshot?.items.sources ?? []).map(entry => [entry.itemUuid, entry.quantity]));
  const before = new Map((session.execution?.sourceQuantities ?? []).map(entry => [entry.itemUuid, entry.quantity]));
  for (const entry of diagnosis.receipt?.plan?.entries ?? []) {
    if (!before.has(entry.itemUuid)) before.set(entry.itemUuid, entry.sourceQuantity);
  }
  return PARTICIPANT_KEYS.flatMap(key => (session.offers?.[key] ?? []).map(offer => ({
    itemUuid: text(offer.itemUuid),
    name: text((session.publicOffers?.[key] ?? []).find(entry => entry.itemUuid === offer.itemUuid)?.name, "Objeto"),
    participantKey: key,
    owner: participantName(session, key),
    receiver: participantName(session, key === "participantA" ? "participantB" : "participantA"),
    agreed: Number(offer.quantity) || 0,
    before: before.get(offer.itemUuid) ?? null,
    now: now.get(offer.itemUuid) ?? null
  })));
}

function quantityText(value) {
  return value === null || value === undefined ? "no está" : String(value);
}

const NO_PROOF = "No se puede demostrar que se haya devuelto o entregado todo.";

/** Qué falta, en palabras, y si puede resolverse desde la ventana (§6). */
export function describeRecoveryDetail(detail, items = []) {
  const field = text(detail?.field, "evidence");
  const item = items.find(entry => entry.itemUuid === detail?.operationId ||
    (detail?.operationId && String(detail.operationId).endsWith(`:${entry.itemUuid}`)));
  const name = item?.name ?? "Un objeto";
  if (field === "actor") {
    return { text: "Falta uno de los personajes del comercio.", hint: "Si vuelve con el mismo identificador, se puede reevaluar." };
  }
  if (field === "debit") {
    const before = item?.before ?? detail.before ?? detail.expected;
    return detail.expected === before
      ? { text: `${name} tenía ${before} antes del comercio y se encontró ${quantityText(detail.actual)}. ${NO_PROOF}`, hint: "Reponerlo a mano no lo demuestra." }
      : { text: `${name} debía quedar en ${detail.expected} después de la entrega y se encontró ${quantityText(detail.actual)}. ${NO_PROOF}`, hint: "Corregirlo a mano no lo demuestra." };
  }
  if (field === "credit") {
    return { text: `Lo recibido por el otro personaje no es lo que corresponde a este intercambio. ${NO_PROOF}`, hint: "Quitarlo o agregarlo a mano no lo demuestra." };
  }
  if (field === "delivery") {
    return {
      text: `Falta entregar ${name} por completo, y su reserva ya está en revisión: así el sistema no permite retirar ese objeto del origen.`,
      hint: "Reintentar no lo resolvería."
    };
  }
  if (field === "outcome") {
    return { text: "El registro demuestra otro resultado que el pedido.", hint: "Reevaluar ofrece la acción que corresponde." };
  }
  if (field === "begin") {
    return { text: "El intercambio se cortó justo al empezar: sus reservas quedaron tomadas y el comercio no llegó a registrarlo.", hint: null };
  }
  if (field === "quarantine") {
    return { text: `${name} está en cuarentena de reservas.`, hint: "Se puede reevaluar cuando esa cuarentena se resuelva." };
  }
  const reason = field.startsWith("baseline")
    ? "Las cantidades iniciales guardadas faltan o no coinciden con el plan."
    : field === "plan" ? "El registro de la operación perdió su plan."
    : field === "receipt" ? "No hay registro de la operación."
    : field === "receipt.checkpoints" ? "Los pasos anotados en el registro no describen este intercambio."
    : field === "failureSafety" ? "La operación falló sin dejar asentado si se revirtió."
    : field.startsWith("receipt.") || field.startsWith("result.") ? "El registro corresponde a otra operación, sesión o revisión."
    : "Las reservas no describen este intercambio.";
  return { text: reason, hint: null };
}

function receiptText(receipt) {
  if (!receipt) return "No hay registro";
  if (receipt.status === "completed") return "Transferencia completada";
  if (receipt.status === "failed") {
    return { "rolled-back": "Falló y se revirtió", "no-effects": "Falló sin mover objetos" }[receipt.failureSafety] ?? "Falló, sin dato de reversión";
  }
  return receipt.plan ? "Quedó a mitad de camino" : "Se interrumpió antes de empezar";
}

function reservationText({ reservations, detail }) {
  if (!reservations.length) return "Ninguna";
  const released = reservations.filter(({ state }) => ["COMMITTED", "ROLLED_BACK", "RELEASED"].includes(state)).length;
  const field = String(detail?.field ?? "");
  const wrong = String(detail?.operationId ?? "").startsWith("trade:") || field === "reservation" || field === "unexpectedReservation";
  return `${reservations.length - released} retenidas${released ? `, ${released} ya resueltas` : ""}, ${wrong ? "no corresponden" : "corresponden"}`;
}

// Lo que le falta a una transferencia interrumpida, según sus checkpoints.
function pendingTransfer(receipt, items) {
  return (receipt?.plan?.entries ?? []).flatMap(entry => {
    const pending = step => !confirmedCheckpoint(receipt.checkpoints, `${step}:${entry.entryKey}`);
    if (!pending("debit")) return [];
    const item = items.find(({ itemUuid }) => itemUuid === entry.itemUuid);
    return [{
      name: item?.name ?? "Objeto",
      quantity: entry.quantity,
      owner: item?.owner ?? "Personaje",
      receiver: item?.receiver ?? "Personaje",
      credited: !pending("credit")
    }];
  });
}

const VERDICT_TEXT = Object.freeze({
  [RECOVERY_VERDICTS.completed]: {
    title: "Se demostró que el intercambio se completó",
    text: "El registro corresponde a esta operación y la transferencia terminó. Al cerrar no se mueve ningún objeto.",
    action: "Cerrar como completada"
  },
  [RECOVERY_VERDICTS.reverted]: {
    title: "Se demostró que el intercambio se revirtió",
    text: "El registro corresponde a esta operación y los objetos están como antes de comerciar. Al cerrar se liberan las reservas.",
    action: "Cerrar como revertida"
  },
  [RECOVERY_VERDICTS.resumable]: {
    title: "El intercambio quedó a mitad de camino y se puede terminar",
    text: "Los objetos están como los dejó el último paso registrado. Reintentar termina la entrega que ambos jugadores confirmaron.",
    action: "Reintentar recuperación"
  }
});

export function buildTradeRecoveryView({ session, runtime, diagnosis, primary = null, canAct = false }) {
  const items = tradedItems({ session, diagnosis });
  const known = VERDICT_TEXT[diagnosis.verdict] ?? null;
  const explained = known ? null : describeRecoveryDetail(diagnosis.detail, items);
  const discrepancy = session.execution?.discrepancy ?? null;
  // Un débito se marca mientras la cantidad de ahora no sea la esperada; lo ya repuesto queda en la diferencia registrada.
  const isWrong = item => [diagnosis.detail, discrepancy].some(detail => detail?.operationId === item.itemUuid &&
    (detail.field === "credit" || (detail.field === "debit" && (item.now ?? 0) !== (detail.expected ?? 0))));
  return {
    closed: false,
    sessionId: session.id,
    executionId: diagnosis.executionId,
    evidence: diagnosis.evidence,
    title: reviewTitle(session),
    state: session.state,
    revision: session.revision,
    verdict: diagnosis.verdict,
    proven: Boolean(known),
    verdictTitle: known?.title ?? (diagnosis.detail?.field === "delivery"
      ? "No se puede terminar ni cerrar desde acá" : "No se puede cerrar: falta evidencia"),
    verdictText: known?.text ?? `${explained.text} Las reservas se conservan.`,
    verdictHint: explained?.hint ?? null,
    items: items.map(item => ({
      ...item,
      beforeText: item.before === null ? "—" : String(item.before),
      nowText: quantityText(item.now),
      wrong: isWrong(item)
    })),
    receiptText: receiptText(diagnosis.receipt),
    reservationText: reservationText(diagnosis),
    discrepancy: discrepancy && { text: describeRecoveryDetail(discrepancy, items).text, at: discrepancy.at ?? null },
    pending: diagnosis.verdict === RECOVERY_VERDICTS.resumable ? pendingTransfer(diagnosis.receipt, items) : [],
    technical: {
      reasonCode: runtime.recovery?.reviews?.[session.id]?.reasonCode ?? session.recovery?.reasonCode ?? null,
      field: diagnosis.detail?.field ?? null,
      expected: diagnosis.detail?.expected ?? null,
      actual: diagnosis.detail?.actual ?? null,
      checkpoints: Object.keys(diagnosis.checkpoints),
      reservations: diagnosis.reservations.map(({ operationId, quantity, state }) => ({ operationId, quantity, state }))
    },
    action: canAct && diagnosis.action ? { id: diagnosis.action, label: known.action } : null,
    actionNotice: !diagnosis.action
      ? "Sin acción de cierre disponible"
      : canAct ? null : `Sólo puede cerrarlo el GM principal: ${text(primary?.name, "ninguno conectado")}`
  };
}

/** Informe por lista de campos permitidos: nada más sale del mundo. */
export function buildTradeRecoveryReport({ session, runtime, diagnosis, systemVersion = null, now = Date.now() }) {
  const plainDetail = detail => detail && {
    field: detail.field ?? null, operationId: detail.operationId ?? null,
    before: detail.before ?? null, expected: detail.expected ?? null, actual: detail.actual ?? null, at: detail.at ?? null
  };
  const review = runtime.recovery?.reviews?.[session.id] ?? null;
  return {
    report: "mtrol-trade-recovery",
    schemaVersion: 1,
    systemVersion,
    generatedAt: now,
    sessionId: session.id,
    executionId: diagnosis.executionId,
    state: session.state,
    revision: session.revision,
    verdict: diagnosis.verdict,
    detail: plainDetail(diagnosis.detail),
    discrepancy: plainDetail(session.execution?.discrepancy ?? null),
    review: review && { reasonCode: review.reasonCode ?? null, at: review.at ?? null },
    participants: PARTICIPANT_KEYS.map(key => ({
      participantKey: key,
      actorUuid: text(session.participants?.[key]?.actorUuid, null),
      actorName: participantName(session, key)
    })),
    items: tradedItems({ session, diagnosis }).map(({ itemUuid, name, participantKey, agreed, before, now: current }) =>
      ({ itemUuid, name, participantKey, agreed, before, now: current })),
    credits: (diagnosis.snapshot?.items.credits ?? []).map(({ actorUuid, itemId, quantity }) => ({ actorUuid, itemId, quantity })),
    receipt: diagnosis.receipt && {
      status: diagnosis.receipt.status,
      failureSafety: diagnosis.receipt.failureSafety,
      hasPlan: Boolean(diagnosis.receipt.plan),
      checkpoints: Object.entries(diagnosis.checkpoints).map(([name, { at = null } = {}]) => ({ name, at }))
    },
    reservations: diagnosis.reservations.map(({ operationId, actorUuid, itemUuid, quantity, state }) =>
      ({ operationId, actorUuid, itemUuid, quantity, state }))
  };
}
