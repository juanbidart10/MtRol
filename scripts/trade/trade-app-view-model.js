import { getMaterialLabel, getObjectTypeLabel } from "../sheets/items/objeto-presentation.js";

const STATE_LABELS = Object.freeze({
  REQUESTED: "solicitud pendiente", READY: "lista para intercambiar", EXECUTING: "procesando", PAUSED: "en pausa",
  RECOVERY_REQUIRED: "en revisión del GM"
});

// Una sola frase con lo que falta para cerrar el intercambio.
function buildHint({ session, view, otherName, editingConfirmedOffer }) {
  if (session.state === "REQUESTED") {
    return view.participantKey === "participantA" ? `Esperando que ${otherName} acepte la solicitud` : `${view.initiatorName} quiere comerciar con vos`;
  }
  if (session.state === "EXECUTING") return "Procesando el intercambio";
  if (view.hasInvalidEntry) return "Corregí la oferta para poder confirmar";
  if (session.state === "READY" || (view.confirmations.own && view.confirmations.rival)) return "Ambos confirmaron";
  if (view.canEditOffer !== true) return "";
  if (view.confirmations.own) return editingConfirmedOffer ? "Si cambiás tu oferta, se anulan las confirmaciones" : `Confirmaste. Falta ${otherName}`;
  return view.confirmations.rival ? `${otherName} ya confirmó. Revisá ambas ofertas` : "Revisá ambas ofertas";
}

export function buildOwnOfferEntries(session, participantKey) {
  return (session?.publicOffers?.[participantKey] ?? []).map(entry => ({
    itemUuid: entry.itemUuid,
    itemId: entry.itemId,
    quantity: entry.quantity
  }));
}

/** Aplica cantidades elegidas con − y + que todavía no se enviaron. Sólo toca entradas que siguen en la oferta. */
export function applyPendingQuantities(entries, pending) {
  return entries.map(entry => (pending.has(entry.itemUuid) ? { ...entry, quantity: pending.get(entry.itemUuid) } : entry));
}

export function upsertOwnOfferEntry(entries, nextEntry) {
  return [
    ...entries.filter(entry => entry.itemUuid !== nextEntry.itemUuid),
    {
      itemUuid: nextEntry.itemUuid,
      itemId: nextEntry.itemId,
      quantity: nextEntry.quantity
    }
  ];
}

export function removeOwnOfferEntry(entries, itemUuid) {
  return entries.filter(entry => entry.itemUuid !== itemUuid);
}

export function buildTradeAppRenderContext({
  session,
  view,
  inspector = null,
  busy = false,
  editingConfirmedOffer = false
}) {
  const ownParticipant = session.participants[view.participantKey];
  const otherParticipant = session.participants[view.rivalKey];
  const availabilityByUuid = new Map(
    view.privateInventory.items.map(item => [item.itemUuid, item.availableIncludingSession])
  );

  return {
    session: {
      id: session.id,
      state: session.state,
      revision: session.revision,
      participants: session.participants
    },
    myInventory: view.privateInventory,
    myOffer: view.ownOffer.map(entry => ({
      ...entry,
      typeLabel: getObjectTypeLabel(entry.tipoObjeto),
      maximum: availabilityByUuid.get(entry.itemUuid) ?? entry.quantity,
      atMinimum: entry.quantity <= 1,
      atMaximum: entry.quantity >= (availabilityByUuid.get(entry.itemUuid) ?? entry.quantity)
    })),
    otherOffer: view.rivalOffer.map(entry => ({ ...entry, typeLabel: getObjectTypeLabel(entry.tipoObjeto) })),
    confirmations: view.confirmations,
    inspector: inspector?.selected ? {
      ...inspector,
      typeLabel: getObjectTypeLabel(inspector.tipoObjeto),
      stats: (inspector.stats ?? []).map(stat => (stat.label === "Material" ? { ...stat, value: getMaterialLabel(stat.value) || "—" } : stat))
    } : inspector,
    uiState: {
      participantKey: view.participantKey,
      ownName: ownParticipant.actorName || "Mi personaje",
      otherName: otherParticipant.actorName || "Otro personaje",
      stateLabel: STATE_LABELS[session.state] ?? "",
      hint: buildHint({
        session,
        view: { ...view, initiatorName: session.participants.participantA?.actorName || "Otro personaje" },
        otherName: otherParticipant.actorName || "el otro personaje",
        editingConfirmedOffer
      }),
      ownImg: ownParticipant.actorImg || "icons/svg/mystery-man.svg",
      otherImg: otherParticipant.actorImg || "icons/svg/mystery-man.svg",
      requested: session.state === "REQUESTED",
      waitingAcceptance: session.state === "REQUESTED" && view.participantKey === "participantA",
      canAccept: session.state === "REQUESTED" && view.participantKey === "participantB",
      busy,
      executing: session.state === "EXECUTING",
      invalid: view.hasInvalidEntry,
      canEdit: view.canEditOffer && !busy && (!view.confirmations.own || editingConfirmedOffer),
      canUnlockConfirmedOffer: view.canEditOffer && view.confirmations.own && !editingConfirmedOffer && !busy,
      canConfirm: view.canEditOffer && !view.confirmations.own && !view.hasInvalidEntry && !busy,
      ownConfirmed: view.confirmations.own,
      otherConfirmed: view.confirmations.rival,
      ready: session.state === "READY",
      interactionDisabled: busy || session.state === "EXECUTING"
    }
  };
}
