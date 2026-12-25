import { AuthorityBoundaryError } from "../core/authority-service.js";
import { AuthorityScope, liveAuthorityScope } from "../runtime/authority-boundary.js";
import {
  assertExecutionCorrespondence,
  EXECUTION_RESERVATION_STATES,
  findBegunExecution,
  findExecutionMismatch,
  findResidualEffect,
  insufficientEvidence,
  isInventoryDiscrepancy,
  terminalEvidence,
  TRADE_EVIDENCE_INSUFFICIENT,
  TRADE_RESERVATION_MISMATCH
} from "./trade-execution-correspondence.js";

export const TRADE_SESSION_STATES = Object.freeze({
  REQUESTED: "REQUESTED",
  NEGOTIATING: "NEGOTIATING",
  READY: "READY",
  EXECUTING: "EXECUTING",
  PAUSED: "PAUSED",
  RECOVERY_REQUIRED: "RECOVERY_REQUIRED",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
  INVALID: "INVALID"
});

export const TRADE_PARTICIPANT_KEYS = Object.freeze([
  "participantA",
  "participantB"
]);

const ACTIVE_STATES = new Set([
  TRADE_SESSION_STATES.REQUESTED,
  TRADE_SESSION_STATES.NEGOTIATING,
  TRADE_SESSION_STATES.READY,
  TRADE_SESSION_STATES.EXECUTING,
  TRADE_SESSION_STATES.PAUSED,
  TRADE_SESSION_STATES.RECOVERY_REQUIRED
]);

// Sólo salen de estos estados con evidencia terminal demostrada.
const EXECUTION_STATES = Object.freeze([
  TRADE_SESSION_STATES.EXECUTING,
  TRADE_SESSION_STATES.RECOVERY_REQUIRED
]);

const REJECTED_TERMINAL_REASONS = Object.freeze([TRADE_EVIDENCE_INSUFFICIENT, TRADE_RESERVATION_MISMATCH]);

const MUTABLE_OFFER_STATES = new Set([
  TRADE_SESSION_STATES.NEGOTIATING,
  TRADE_SESSION_STATES.READY
]);

function clone(value) {
  if (value === undefined) return undefined;
  return globalThis.foundry?.utils?.deepClone?.(value) ??
    globalThis.foundry?.utils?.duplicate?.(value) ??
    structuredClone(value);
}

function defaultIdFactory() {
  return globalThis.foundry?.utils?.randomID?.() ?? crypto.randomUUID();
}

function defaultNow() {
  return Date.now();
}

function normalizeRequiredString(value, label) {
  const normalized = String(value ?? "").trim();
  if (!normalized) throw new TypeError(`Falta ${label}.`);
  return normalized;
}

function normalizeQuantity(value) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || !Number.isInteger(quantity) || quantity <= 0) {
    throw new RangeError("La cantidad reservada debe ser un entero mayor que cero.");
  }
  return quantity;
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;

  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map(key => [key, stableValue(value[key])])
  );
}

function operationFingerprint(action, payload) {
  return JSON.stringify(stableValue({ action, payload }));
}

function itemReferenceKey(reference) {
  const actorUuid = normalizeRequiredString(reference?.actorUuid, "actorUuid de la reserva");
  const itemUuid = String(reference?.itemUuid ?? "").trim();
  const itemId = String(reference?.itemId ?? "").trim();

  if (!itemUuid && !itemId) {
    throw new TypeError("La reserva necesita itemUuid o itemId.");
  }

  return itemUuid || `${actorUuid}::${itemId}`;
}

function normalizeParticipant(participant, key) {
  return {
    key,
    userId: normalizeRequiredString(participant?.userId, `userId de ${key}`),
    actorUuid: normalizeRequiredString(participant?.actorUuid, `actorUuid de ${key}`),
    actorName: String(participant?.actorName ?? "").trim(),
    actorImg: String(participant?.actorImg ?? "").trim() || "icons/svg/mystery-man.svg",
    tokenUuid: String(participant?.tokenUuid ?? "").trim() || null
  };
}

function emptyConfirmation() {
  return {
    confirmed: false,
    revision: null,
    confirmedAt: null
  };
}

function normalizeOfferEntries(entries, participant) {
  if (!Array.isArray(entries)) throw new TypeError("La oferta debe ser un arreglo.");

  const aggregated = new Map();

  for (const rawEntry of entries) {
    const reference = {
      actorUuid: participant.actorUuid,
      itemUuid: String(rawEntry?.itemUuid ?? "").trim() || null,
      itemId: String(rawEntry?.itemId ?? "").trim() || null
    };
    const key = itemReferenceKey(reference);
    const quantity = normalizeQuantity(rawEntry?.quantity);
    const current = aggregated.get(key);

    if (current) {
      current.quantity += quantity;
    } else {
      aggregated.set(key, {
        ...reference,
        quantity
      });
    }
  }

  return [...aggregated.values()].sort((left, right) =>
    itemReferenceKey(left).localeCompare(itemReferenceKey(right))
  );
}

function adoptionOf(authority) {
  return { gmUserId: authority?.gmUserId ?? null, epoch: authority?.epoch ?? null };
}

function sameAdoption(left, right) {
  const a = adoptionOf(left);
  const b = adoptionOf(right);
  return a.gmUserId === b.gmUserId && a.epoch === b.epoch;
}

// Una ejecución ya iniciada saca su propia reserva de RESERVED: no es un
// conflicto legacy. Ponerla en cuarentena impediría terminar el intercambio.
function isExecutionReservation(session, canonical, legacy, quantity) {
  return [TRADE_SESSION_STATES.EXECUTING, TRADE_SESSION_STATES.RECOVERY_REQUIRED].includes(session.state) &&
    canonical.domain === "trade" &&
    canonical.actorUuid === legacy.actorUuid &&
    canonical.itemUuid === legacy.itemUuid &&
    Number(canonical.quantity) === quantity &&
    ["RESERVED", "COMMITTING", "RECOVERY_REQUIRED", "COMMITTED", "ROLLED_BACK"].includes(canonical.state);
}

function offersEqual(left, right) {
  return operationFingerprint("offer", left) === operationFingerprint("offer", right);
}

export class TradeSession {
  constructor({
    id,
    authority,
    participantA,
    participantB,
    createdAt
  }) {
    this.id = normalizeRequiredString(id, "sessionId");
    this.schemaVersion = 1;
    this.state = TRADE_SESSION_STATES.REQUESTED;
    this.authority = {
      gmUserId: normalizeRequiredString(authority?.gmUserId, "GM autoritativo"),
      epoch: normalizeRequiredString(authority?.epoch, "epoch de autoridad")
    };
    this.participants = {
      participantA: normalizeParticipant(participantA, "participantA"),
      participantB: normalizeParticipant(participantB, "participantB")
    };
    this.revision = 0;
    this.offers = {
      participantA: [],
      participantB: []
    };
    this.publicOffers = {
      participantA: [],
      participantB: []
    };
    this.confirmations = {
      participantA: emptyConfirmation(),
      participantB: emptyConfirmation()
    };
    this.reservations = [];
    this.invalidEntries = [];
    this.appliedOperations = [];
    this.createdAt = createdAt;
    this.updatedAt = createdAt;
    this.completedAt = null;
    this.cancelledAt = null;
    this.cancelledByUserId = null;
    this.cancelledByRole = null;
    this.cancelReason = null;
    this.invalidatedAt = null;
    this.invalidReason = null;
    this.execution = {
      executionId: null,
      revision: null,
      status: null,
      startedAt: null,
      completedAt: null,
      failedAt: null,
      failureReason: null
    };
    this.pauseState = {
      paused: false,
      previousState: null,
      pausedAt: null,
      pausedByUserId: null,
      resumedAt: null,
      resumedByUserId: null
    };
    this.recovery = {
      required: false,
      reasonCode: null,
      updatedAt: null
    };
  }

  toObject() {
    return clone(this);
  }
}

export class TradeSessionStore {
  constructor({
    idFactory = defaultIdFactory,
    now = defaultNow,
    resolveRealQuantity = null,
    resolveOfferItem = null,
    resolveActor = actorUuid => globalThis.fromUuid?.(actorUuid) ?? null,
    onSessionCreated = null,
    repository = null,
    reservationLedger = null,
    authorityService = null
  } = {}) {
    this.idFactory = idFactory;
    this.now = now;
    this.resolveRealQuantity = resolveRealQuantity;
    this.resolveOfferItem = resolveOfferItem;
    this.resolveActor = resolveActor;
    this.onSessionCreated = onSessionCreated;
    this.repository = repository;
    this.reservationLedger = reservationLedger;
    this.authorityService = authorityService;
    this.sessions = new Map();
    this.activeSessionByActor = new Map();
    this.reservationsByItem = new Map();
    this.operationReceipts = new Map();
    this.authority = { gmUserId: null, epoch: null };
    // TRADE-AUTH-01: adopción durable de la que proviene esta memoria, y
    // descriptor propio de este cliente (null hasta su primera adopción).
    this.sourceAuthority = { gmUserId: null, epoch: null };
    this.ownAuthority = null;
    this.mutationQueue = Promise.resolve();
    // Baja de la guarda terminal de la orden en curso; la cola admite una.
    this.releaseTerminalProof = null;
  }

  hydrateRuntime(runtime = {}) {
    this.sessions.clear();
    this.activeSessionByActor.clear();
    this.reservationsByItem.clear();
    this.operationReceipts = new Map(Object.entries(runtime.operationReceipts ?? {}));
    this.authority = clone(runtime.authority ?? { gmUserId: null, epoch: null });
    for (const raw of Object.values(runtime.sessions ?? {})) {
      if (!raw?.id || !ACTIVE_STATES.has(raw.state)) continue;
      const session = Object.assign(Object.create(TradeSession.prototype), clone(raw));
      session.schemaVersion ??= 1;
      session.pauseState ??= {
        paused: session.state === TRADE_SESSION_STATES.PAUSED,
        previousState: null,
        pausedAt: null,
        pausedByUserId: null,
        resumedAt: null,
        resumedByUserId: null
      };
      session.recovery ??= { required: false, reasonCode: null, updatedAt: null };
      this.sessions.set(session.id, session);
      for (const participant of Object.values(session.participants ?? {})) {
        this.activeSessionByActor.set(participant.actorUuid, session.id);
      }
      this.#rebuildSessionReservations(session);
    }
    return this.listSessions({ activeOnly: true });
  }

  // TRADE-AUTH-01: serializada con las órdenes. Una orden en curso no puede
  // restaurar ni persistir memoria anterior a la hidratación.
  async hydrateFromPersistence({ authority = null } = {}) {
    if (!this.repository) return this.listSessions({ activeOnly: true });
    const scope = this.#scopeFor(authority);
    return this.#enqueue(() => this.#hydrate(scope));
  }

  async #hydrate(scope) {
    let runtime = await this.repository.ensure();
    this.reservationLedger?.hydrate?.(runtime);
    if (this.reservationLedger) {
      await this.#reconcileLegacyReservations(runtime, scope);
      runtime = await this.repository.ensure();
      this.reservationLedger.hydrate(runtime);
      await this.#reconcileCanonicalReservationLifecycle(runtime, scope);
      runtime = await this.repository.ensure();
      this.reservationLedger.hydrate(runtime);
    }
    this.sourceAuthority = adoptionOf(runtime.authority);
    return this.hydrateRuntime(runtime);
  }

  // Scope explícito de la entrada o, en su defecto, el Primary local vigente al
  // llamar. Sin AuthorityService (store aislado) rige el contrato ordinario.
  #scopeFor(authority) {
    if (authority instanceof AuthorityScope) return authority;
    return this.authorityService ? liveAuthorityScope({ service: this.authorityService }) : null;
  }

  #writeContext(scope) {
    return scope?.context ?? this.authorityService?.createWriteContext?.() ?? null;
  }

  #enqueue(run) {
    const queued = this.mutationQueue.catch(() => undefined).then(run);
    this.mutationQueue = queued;
    return queued;
  }

  // Otro Primary adoptó el registro después de cargar esta memoria (relevo
  // A→B→A u otra pestaña): se recarga y se vuelve a adoptar antes de operar.
  async #refreshIfSuperseded(scope) {
    if (!this.repository || !scope || !this.ownAuthority) return;
    if (sameAdoption(this.repository.read().authority, this.sourceAuthority)) return;
    await this.#adopt(this.ownAuthority, scope);
  }

  async #persistRuntime(authority = null, amend = null) {
    if (!this.repository) return null;
    const sessions = Object.fromEntries(
      [...this.sessions.values()]
        .filter(session => ACTIVE_STATES.has(session.state))
        .map(session => [session.id, session.toObject?.() ?? clone(session)])
    );
    const operationReceipts = Object.fromEntries(this.operationReceipts);
    const adoption = clone(this.authority);
    const result = await this.repository.mutate(this.repository.target, draft => {
      // Las sesiones se reemplazan enteras: sólo pueden venir de la adopción vigente.
      if (authority && !sameAdoption(draft.authority, this.sourceAuthority)) {
        throw new AuthorityBoundaryError(
          "Otro GM adoptó el registro de comercio; esta memoria quedó obsoleta.",
          "TRADE_RUNTIME_SUPERSEDED"
        );
      }
      draft.sessions = clone(sessions);
      draft.operationReceipts = clone(operationReceipts);
      draft.authority = {
        ...draft.authority,
        ...adoption,
        updatedAt: this.now()
      };
      // Una sesión cerrada ya no tiene nada que revisar.
      for (const id of Object.keys(draft.recovery?.reviews ?? {})) {
        if (sessions[id]) continue;
        delete draft.recovery.reviews[id];
        draft.recovery.requiredTradeIds = draft.recovery.requiredTradeIds.filter(required => required !== id);
      }
      amend?.(draft);
    }, authority ? { authority } : {});
    this.sourceAuthority = adoptionOf(result.runtime.authority);
    return result;
  }

  setQuantityResolver(resolveRealQuantity) {
    this.resolveRealQuantity = resolveRealQuantity;
  }

  setOfferItemResolver(resolveOfferItem) {
    this.resolveOfferItem = resolveOfferItem;
  }

  getSession(sessionId) {
    const session = this.sessions.get(String(sessionId ?? ""));
    return session?.toObject?.() ?? clone(session) ?? null;
  }

  listSessions({ activeOnly = false } = {}) {
    return [...this.sessions.values()]
      .filter(session => !activeOnly || ACTIVE_STATES.has(session.state))
      .map(session => session.toObject());
  }

  getActiveSessionIdForActor(actorUuid) {
    return this.activeSessionByActor.get(String(actorUuid ?? "")) ?? null;
  }

  getReservationsForSession(sessionId) {
    return clone(this.sessions.get(String(sessionId ?? ""))?.reservations ?? []);
  }

  getReservationsForActorItem(actorUuid, itemReference) {
    const reference = {
      actorUuid,
      itemUuid: itemReference?.itemUuid,
      itemId: itemReference?.itemId
    };
    const key = itemReferenceKey(reference);
    const reservations = this.reservationsByItem.get(key);
    return reservations
      ? clone([...reservations.values()].filter(reservation =>
          reservation.actorUuid === String(actorUuid ?? "")
        ))
      : [];
  }

  getReservedQuantity(actorUuid, itemReference, { excludeSessionId = null } = {}) {
    return this.getReservationsForActorItem(actorUuid, itemReference)
      .filter(reservation => reservation.sessionId !== excludeSessionId)
      .reduce((total, reservation) => total + reservation.quantity, 0);
  }

  async getAvailability(actorUuid, itemReference, { sessionId = null } = {}) {
    if (typeof this.resolveRealQuantity !== "function") {
      throw new Error("No existe un resolvedor de cantidad real para el comercio.");
    }

    const reference = {
      actorUuid,
      itemUuid: itemReference?.itemUuid,
      itemId: itemReference?.itemId
    };
    const real = Number(await this.resolveRealQuantity(reference));
    if (!Number.isFinite(real) || real < 0) {
      throw new RangeError("La cantidad real del Item no es válida.");
    }

    const reservations = this.getReservationsForActorItem(actorUuid, reference);
    const reserved = reservations.reduce(
      (total, reservation) => total + reservation.quantity,
      0
    );
    const reservedBySession = reservations
      .filter(reservation => reservation.sessionId === sessionId)
      .reduce((total, reservation) => total + reservation.quantity, 0);

    return {
      actorUuid: String(actorUuid),
      itemUuid: reference.itemUuid ?? null,
      itemId: reference.itemId ?? null,
      real,
      reserved,
      reservedBySession,
      available: Math.max(0, real - reserved),
      availableIncludingSession: Math.max(0, real - reserved + reservedBySession)
    };
  }

  async createSession({
    participantA,
    participantB,
    authority,
    operationId
  }, { authority: scope = null } = {}) {
    return this.#runIdempotent("create-session", operationId, {
      participantA,
      participantB,
      authority
    }, async () => {
      const normalizedA = normalizeParticipant(participantA, "participantA");
      const normalizedB = normalizeParticipant(participantB, "participantB");

      if (normalizedA.actorUuid === normalizedB.actorUuid) {
        throw new Error("Los participantes deben utilizar Actors distintos.");
      }
      if (normalizedA.userId === normalizedB.userId) {
        throw new Error("Los participantes deben ser usuarios distintos.");
      }

      for (const participant of [normalizedA, normalizedB]) {
        if (this.activeSessionByActor.has(participant.actorUuid)) {
          throw new Error("Uno de los Actors ya participa de un comercio activo.");
        }
      }

      const session = new TradeSession({
        id: this.idFactory(),
        authority,
        participantA: normalizedA,
        participantB: normalizedB,
        createdAt: this.now()
      });

      try {
        this.sessions.set(session.id, session);
        this.activeSessionByActor.set(normalizedA.actorUuid, session.id);
        this.activeSessionByActor.set(normalizedB.actorUuid, session.id);
        await this.onSessionCreated?.(session.toObject());
        this.#recordOperation(session, operationId);
        return session.toObject();
      } catch (error) {
        this.sessions.delete(session.id);
        this.#releaseSessionResources(session);
        throw error;
      }
    }, scope);
  }

  async acceptSession({ sessionId, participantKey = "participantB", requestingUserId, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("accept-session", operationId, {
      sessionId,
      participantKey,
      requestingUserId
    }, async (session, scope) => {
      this.#assertParticipant(session, participantKey, requestingUserId);
      if (participantKey !== "participantB") {
        throw new Error("La solicitud debe aceptarla participantB.");
      }
      if (session.state !== TRADE_SESSION_STATES.REQUESTED) {
        throw new Error("La sesión ya no está pendiente de aceptación.");
      }

      session.state = TRADE_SESSION_STATES.NEGOTIATING;
      session.updatedAt = this.now();
      return session.toObject();
    }, authority);
  }

  async setOffer({ sessionId, participantKey, requestingUserId, entries, revision = null, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("set-offer", operationId, {
      sessionId,
      participantKey,
      requestingUserId,
      entries,
      revision
    }, async (session, scope) => {
      const participant = this.#assertParticipant(session, participantKey, requestingUserId);
      if (!MUTABLE_OFFER_STATES.has(session.state)) {
        throw new Error("La sesión no admite cambios de oferta en su estado actual.");
      }
      await this.#assertExecutionNotBegun(session);
      if (revision !== null && revision !== undefined && Number(revision) !== session.revision) {
        throw new Error("La oferta no corresponde a la revisión vigente.");
      }

      const normalizedEntries = normalizeOfferEntries(entries, participant);
      const publicEntries = [];
      const hadInvalidEntries = session.invalidEntries.some(entry =>
        entry.participantKey === participantKey
      );

      for (const entry of normalizedEntries) {
        const resolved = typeof this.resolveOfferItem === "function"
          ? await this.resolveOfferItem({
              actorUuid: participant.actorUuid,
              itemUuid: entry.itemUuid,
              itemId: entry.itemId,
              quantity: entry.quantity
            })
          : null;
        if (resolved?.itemUuid) entry.itemUuid = String(resolved.itemUuid);
        if (resolved?.itemId) entry.itemId = String(resolved.itemId);
        if (!entry.itemUuid && this.reservationLedger) {
          throw new Error("No se pudo determinar el itemUuid canónico de la reserva Trade.");
        }
        const realQuantity = Number(await this.resolveRealQuantity?.({
          actorUuid: participant.actorUuid,
          itemUuid: entry.itemUuid,
          itemId: entry.itemId
        }));
        if (!Number.isFinite(realQuantity) || realQuantity < 0) {
          throw new RangeError("La cantidad real del Item no es válida.");
        }
        if (entry.quantity > realQuantity) {
          throw new Error("La cantidad ofrecida supera la disponibilidad real del Item.");
        }
        if (resolved?.publicSnapshot) publicEntries.push(clone(resolved.publicSnapshot));
      }

      if (offersEqual(session.offers[participantKey], normalizedEntries) && !hadInvalidEntries) {
        return session.toObject();
      }

      await this.#mutateOfferCapacity({
        session,
        participantKey,
        participant,
        desiredEntries: normalizedEntries,
        commandOperationId: operationId,
        scope
      });

      session.offers[participantKey] = clone(normalizedEntries);
      session.publicOffers[participantKey] = publicEntries;
      session.invalidEntries = session.invalidEntries.filter(entry =>
        entry.participantKey !== participantKey
      );
      session.revision += 1;
      session.state = TRADE_SESSION_STATES.NEGOTIATING;
      session.confirmations.participantA = emptyConfirmation();
      session.confirmations.participantB = emptyConfirmation();
      session.updatedAt = this.now();
      this.#rebuildSessionReservations(session);

      return session.toObject();
    }, authority);
  }

  async confirmSession({
    sessionId,
    participantKey,
    requestingUserId,
    revision,
    operationId
  }, { authority = null } = {}) {
    return this.#runSessionMutation("confirm-session", operationId, {
      sessionId,
      participantKey,
      requestingUserId,
      revision
    }, async (session, scope) => {
      this.#assertParticipant(session, participantKey, requestingUserId);
      if (![TRADE_SESSION_STATES.NEGOTIATING, TRADE_SESSION_STATES.READY].includes(session.state)) {
        throw new Error("La sesión no admite confirmaciones en su estado actual.");
      }
      if (session.invalidEntries.length) {
        throw new Error("La oferta contiene entradas inválidas que deben corregirse.");
      }
      if (Number(revision) !== session.revision) {
        throw new Error("La confirmación no corresponde a la revisión vigente.");
      }

      session.confirmations[participantKey] = {
        confirmed: true,
        revision: session.revision,
        confirmedAt: this.now()
      };

      const bothCurrent = TRADE_PARTICIPANT_KEYS.every(key => {
        const confirmation = session.confirmations[key];
        return confirmation.confirmed === true && confirmation.revision === session.revision;
      });

      session.state = bothCurrent
        ? TRADE_SESSION_STATES.READY
        : TRADE_SESSION_STATES.NEGOTIATING;
      session.updatedAt = this.now();
      return session.toObject();
    }, authority);
  }

  async cancelSession({ sessionId, participantKey, requestingUserId, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("cancel-session", operationId, {
      sessionId,
      participantKey,
      requestingUserId
    }, async (session, scope) => {
      this.#assertParticipant(session, participantKey, requestingUserId);
      if (session.state === TRADE_SESSION_STATES.CANCELLED) return session.toObject();
      if (session.state === TRADE_SESSION_STATES.EXECUTING) {
        throw new Error("Una ejecución en curso no puede cancelarse manualmente.");
      }
      if (session.state === TRADE_SESSION_STATES.RECOVERY_REQUIRED) {
        throw new Error("Una sesión en recovery no puede liberar reservas automáticamente.");
      }
      if ([TRADE_SESSION_STATES.COMPLETED, TRADE_SESSION_STATES.INVALID].includes(session.state)) {
        throw new Error("La sesión ya terminó y no puede cancelarse.");
      }

      await this.#releaseCanonicalCapacity(session, operationId, scope);
      this.#finishSession(session, TRADE_SESSION_STATES.CANCELLED);
      session.cancelledByUserId = String(requestingUserId);
      session.cancelledByRole = "PLAYER";
      session.cancelReason = "participant-cancelled";
      return session.toObject();
    }, authority);
  }

  async cancelSessionByGM({ sessionId, authorityUserId, requestingUserId, reason, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("cancel-session-by-gm", operationId, {
      sessionId,
      authorityUserId,
      requestingUserId,
      reason: String(reason ?? "Cancelado por GM")
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (session.state === TRADE_SESSION_STATES.CANCELLED) return session.toObject();
      if (session.state === TRADE_SESSION_STATES.EXECUTING) {
        throw new Error("Una ejecución en curso no puede cancelarse manualmente.");
      }
      if (session.state === TRADE_SESSION_STATES.RECOVERY_REQUIRED) {
        throw new Error("Una sesión en recovery no puede liberar reservas automáticamente.");
      }
      if ([TRADE_SESSION_STATES.COMPLETED, TRADE_SESSION_STATES.INVALID].includes(session.state)) {
        throw new Error("La sesión ya terminó y no puede cancelarse.");
      }
      await this.#releaseCanonicalCapacity(session, operationId, scope);
      this.#finishSession(session, TRADE_SESSION_STATES.CANCELLED);
      session.cancelledByUserId = normalizeRequiredString(requestingUserId, "GM que cancela");
      session.cancelledByRole = "GM";
      session.cancelReason = String(reason ?? "Cancelado por GM").trim().slice(0, 500) || "Cancelado por GM";
      return session.toObject();
    }, authority);
  }

  async pauseSession({ sessionId, authorityUserId, requestingUserId, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("pause-session", operationId, {
      sessionId, authorityUserId, requestingUserId
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (session.state === TRADE_SESSION_STATES.PAUSED) return session.toObject();
      if (![TRADE_SESSION_STATES.NEGOTIATING, TRADE_SESSION_STATES.READY].includes(session.state)) {
        throw new Error("La sesión no admite pausa en su estado actual.");
      }
      session.pauseState = {
        ...session.pauseState,
        paused: true,
        previousState: session.state,
        pausedAt: this.now(),
        pausedByUserId: normalizeRequiredString(requestingUserId, "GM que pausa")
      };
      session.state = TRADE_SESSION_STATES.PAUSED;
      session.updatedAt = this.now();
      return session.toObject();
    }, authority);
  }

  async resumeSession({ sessionId, authorityUserId, requestingUserId, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("resume-session", operationId, {
      sessionId, authorityUserId, requestingUserId
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (session.state !== TRADE_SESSION_STATES.PAUSED) {
        throw new Error("Sólo una sesión pausada puede reanudarse.");
      }
      const previous = session.pauseState?.previousState;
      session.state = [TRADE_SESSION_STATES.NEGOTIATING, TRADE_SESSION_STATES.READY].includes(previous)
        ? previous
        : TRADE_SESSION_STATES.NEGOTIATING;
      session.pauseState = {
        ...session.pauseState,
        paused: false,
        resumedAt: this.now(),
        resumedByUserId: normalizeRequiredString(requestingUserId, "GM que reanuda")
      };
      session.updatedAt = this.now();
      return session.toObject();
    }, authority);
  }

  async markRecoveryRequired({ sessionId, authorityUserId, reasonCode, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("mark-recovery-required", operationId, {
      sessionId, authorityUserId, reasonCode
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (session.state === TRADE_SESSION_STATES.RECOVERY_REQUIRED) return session.toObject();
      await this.#transitionCanonicalCapacity(session, "RECOVERY_REQUIRED", operationId, {
        reasonCode: String(reasonCode ?? "TRADE_STATE_AMBIGUOUS")
      }, scope);
      session.state = TRADE_SESSION_STATES.RECOVERY_REQUIRED;
      session.recovery = {
        required: true,
        reasonCode: String(reasonCode ?? "TRADE_STATE_AMBIGUOUS"),
        updatedAt: this.now()
      };
      session.updatedAt = this.now();
      return session.toObject();
    }, authority);
  }

  async beginExecution({ sessionId, authorityUserId, executionId, revision, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("begin-execution", operationId, {
      sessionId,
      authorityUserId,
      executionId,
      revision
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (session.state !== TRADE_SESSION_STATES.READY) {
        throw new Error("Solo una sesión READY puede comenzar a ejecutarse.");
      }
      if (Number(revision) !== session.revision) {
        throw new Error("La ejecución no corresponde a la revisión vigente.");
      }
      const bothCurrent = TRADE_PARTICIPANT_KEYS.every(key => {
        const confirmation = session.confirmations[key];
        return confirmation.confirmed === true && confirmation.revision === session.revision;
      });
      if (!bothCurrent) throw new Error("Ambos participantes deben confirmar la revisión vigente.");

      await this.#assertBegunCorresponds(session, normalizeRequiredString(executionId, "executionId"));
      const sourceQuantities = await this.#readSourceQuantities(session);
      await this.#transitionCanonicalCapacity(session, "COMMITTING", operationId, {
        executionId: normalizeRequiredString(executionId, "executionId")
      }, scope);
      session.state = TRADE_SESSION_STATES.EXECUTING;
      session.updatedAt = this.now();
      session.execution = {
        executionId: normalizeRequiredString(executionId, "executionId"),
        revision: session.revision,
        status: TRADE_SESSION_STATES.EXECUTING,
        startedAt: session.updatedAt,
        sourceQuantities,
        completedAt: null,
        failedAt: null,
        failureReason: null
      };
      return session.toObject();
    }, authority);
  }

  async completeSession({ sessionId, authorityUserId, executionId, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("complete-session", operationId, {
      sessionId,
      authorityUserId,
      executionId
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (session.state === TRADE_SESSION_STATES.COMPLETED) return session.toObject();
      if (![TRADE_SESSION_STATES.EXECUTING, TRADE_SESSION_STATES.RECOVERY_REQUIRED].includes(session.state)) {
        throw new Error("Solo una sesión EXECUTING o RECOVERY_REQUIRED puede completarse.");
      }
      if (session.execution?.executionId !== String(executionId ?? "")) {
        throw new Error("El executionId no corresponde a la ejecución activa.");
      }
      await this.#holdTerminalProof(session, "succeeded");
      await this.#transitionCanonicalCapacity(session, "COMMITTED", operationId, {
        executionId: String(executionId)
      }, scope);
      session.execution.status = TRADE_SESSION_STATES.COMPLETED;
      session.execution.completedAt = this.now();
      this.#finishSession(session, TRADE_SESSION_STATES.COMPLETED);
      return session.toObject();
    }, authority);
  }

  async failExecution({ sessionId, authorityUserId, executionId, reason, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("fail-execution", operationId, {
      sessionId,
      authorityUserId,
      executionId,
      reason
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (![TRADE_SESSION_STATES.EXECUTING, TRADE_SESSION_STATES.RECOVERY_REQUIRED].includes(session.state)) {
        throw new Error("Solo una sesión EXECUTING o RECOVERY_REQUIRED puede registrar un fallo.");
      }
      if (session.execution?.executionId !== String(executionId ?? "")) {
        throw new Error("El executionId no corresponde a la ejecución activa.");
      }
      await this.#holdTerminalProof(session, "withoutEffects");
      await this.#transitionCanonicalCapacity(session, "ROLLED_BACK", operationId, {
        executionId: String(executionId), reason: String(reason ?? "execution-failed")
      }, scope);
      session.execution.status = TRADE_SESSION_STATES.INVALID;
      session.execution.failedAt = this.now();
      session.execution.failureReason = String(reason ?? "execution-failed");
      this.#finishSession(session, TRADE_SESSION_STATES.INVALID, reason ?? "execution-failed");
      return session.toObject();
    }, authority);
  }

  async invalidateOfferEntry({
    sessionId,
    authorityUserId,
    participantKey,
    itemUuid,
    itemId,
    reason,
    operationId
  }, { authority = null } = {}) {
    return this.#runSessionMutation("invalidate-offer-entry", operationId, {
      sessionId,
      authorityUserId,
      participantKey,
      itemUuid,
      itemId,
      reason
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (![TRADE_SESSION_STATES.NEGOTIATING, TRADE_SESSION_STATES.READY].includes(session.state)) {
        return session.toObject();
      }
      const offer = (session.offers?.[participantKey] ?? []).find(entry =>
        (itemUuid && entry.itemUuid === itemUuid) || (itemId && entry.itemId === itemId)
      );
      if (!offer) return session.toObject();
      const alreadyInvalid = session.invalidEntries.some(entry =>
        entry.participantKey === participantKey &&
        entry.itemUuid === offer.itemUuid &&
        entry.itemId === offer.itemId &&
        entry.reason === String(reason ?? "external-mutation")
      );
      if (alreadyInvalid) return session.toObject();
      await this.#assertExecutionNotBegun(session);

      session.invalidEntries = session.invalidEntries.filter(entry => !(
        entry.participantKey === participantKey &&
        entry.itemUuid === offer.itemUuid &&
        entry.itemId === offer.itemId
      ));
      session.invalidEntries.push({
        participantKey,
        itemUuid: offer.itemUuid,
        itemId: offer.itemId,
        quantity: offer.quantity,
        reason: String(reason ?? "external-mutation"),
        invalidatedAt: this.now()
      });
      session.revision += 1;
      session.state = TRADE_SESSION_STATES.NEGOTIATING;
      session.confirmations.participantA = emptyConfirmation();
      session.confirmations.participantB = emptyConfirmation();
      session.updatedAt = this.now();
      this.#rebuildSessionReservations(session);
      return session.toObject();
    }, authority);
  }

  async finishForLifecycle({ sessionId, authorityUserId, state, reason, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("finish-for-lifecycle", operationId, {
      sessionId,
      authorityUserId,
      state,
      reason
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (!ACTIVE_STATES.has(session.state)) return session.toObject();
      if (session.state === TRADE_SESSION_STATES.EXECUTING) {
        throw new Error("Una sesión EXECUTING debe resolverse por su coordinador transaccional.");
      }
      if (session.state === TRADE_SESSION_STATES.RECOVERY_REQUIRED) {
        throw new Error("Una sesión en recovery no puede liberar reservas automáticamente.");
      }
      const terminalState = state === TRADE_SESSION_STATES.CANCELLED
        ? TRADE_SESSION_STATES.CANCELLED
        : TRADE_SESSION_STATES.INVALID;
      await this.#releaseCanonicalCapacity(session, operationId, scope);
      this.#finishSession(session, terminalState, reason);
      return session.toObject();
    }, authority);
  }

  async invalidateSession({ sessionId, authorityUserId, reason, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("invalidate-session", operationId, {
      sessionId,
      authorityUserId,
      reason
    }, async (session, scope) => {
      this.#assertAuthority(session, authorityUserId);
      if (session.state === TRADE_SESSION_STATES.INVALID) return session.toObject();
      if ([TRADE_SESSION_STATES.COMPLETED, TRADE_SESSION_STATES.CANCELLED].includes(session.state)) {
        throw new Error("La sesión ya terminó y no puede invalidarse.");
      }
      if ([TRADE_SESSION_STATES.EXECUTING, TRADE_SESSION_STATES.RECOVERY_REQUIRED].includes(session.state)) {
        throw new Error("La sesión requiere resolución transaccional y no puede liberar reservas automáticamente.");
      }
      await this.#releaseCanonicalCapacity(session, operationId, scope);
      this.#finishSession(session, TRADE_SESSION_STATES.INVALID, reason);
      return session.toObject();
    }, authority);
  }

  reconcileAuthority({ gmUserId, epoch, reason = "authority-changed" } = {}) {
    const normalizedGmId = String(gmUserId ?? "").trim() || null;
    const normalizedEpoch = String(epoch ?? "").trim() || null;
    const unchanged = this.authority.gmUserId === normalizedGmId &&
      this.authority.epoch === normalizedEpoch;
    if (unchanged) return [];

    const invalidated = [];
    for (const session of this.sessions.values()) {
      if (!ACTIVE_STATES.has(session.state)) continue;
      // Una ejecución pendiente sólo termina por la frontera terminal.
      if (this.repository && EXECUTION_STATES.includes(session.state)) continue;
      this.#finishSession(session, TRADE_SESSION_STATES.INVALID, reason);
      invalidated.push(session.toObject());
    }

    this.authority = {
      gmUserId: normalizedGmId,
      epoch: normalizedEpoch
    };
    return invalidated;
  }

  async adoptAuthority({ gmUserId, epoch } = {}, { authority = null } = {}) {
    const descriptor = {
      gmUserId: normalizeRequiredString(gmUserId, "GM autoritativo"),
      epoch: normalizeRequiredString(epoch, "epoch de autoridad")
    };
    const scope = this.#scopeFor(authority);
    return this.#enqueue(() => this.#adopt(descriptor, scope));
  }

  async #adopt(descriptor, scope) {
    scope?.assert();
    // Se adopta siempre desde el registro vigente, nunca desde memoria anterior.
    if (scope && this.repository && !sameAdoption(this.repository.read().authority, this.sourceAuthority)) {
      await this.#hydrate(scope);
    }
    for (const session of this.sessions.values()) {
      if (!ACTIVE_STATES.has(session.state)) continue;
      session.authority = { ...descriptor };
      session.updatedAt = this.now();
    }
    this.authority = { ...descriptor };
    this.ownAuthority = { ...descriptor };
    await this.#persistRuntime(scope);
    return this.listSessions({ activeOnly: true });
  }

  reset() {
    this.sessions.clear();
    this.activeSessionByActor.clear();
    this.reservationsByItem.clear();
    this.operationReceipts.clear();
    this.authority = { gmUserId: null, epoch: null };
    this.sourceAuthority = { gmUserId: null, epoch: null };
    this.ownAuthority = null;
    this.mutationQueue = Promise.resolve();
    this.repository?.resetForTests?.();
  }

  async #runSessionMutation(action, operationId, payload, operation, authority = null) {
    return this.#runIdempotent(action, operationId, payload, async scope => {
      const session = this.sessions.get(normalizeRequiredString(payload.sessionId, "sessionId"));
      if (!session) throw new Error("La sesión de comercio no existe.");
      await operation(session, scope);
      this.#recordOperation(session, operationId);
      return session.toObject();
    }, authority);
  }

  async #runIdempotent(action, operationId, payload, operation, authority = null) {
    // El scope se fija al llamar, no cuando la cola llega a esta orden.
    const scope = this.#scopeFor(authority);
    return this.#enqueue(async () => {
      await this.#refreshIfSuperseded(scope);
      const normalizedOperationId = normalizeRequiredString(operationId, "operationId");
      const fingerprint = operationFingerprint(action, payload);
      const previous = this.operationReceipts.get(normalizedOperationId);

      if (previous) {
        if (previous.fingerprint !== fingerprint) {
          throw new Error("El operationId ya fue utilizado con otro payload.");
        }
        return clone(previous.result);
      }

      const before = {
        sessions: Object.fromEntries([...this.sessions].map(([id, session]) => [
          id,
          session.toObject?.() ?? clone(session)
        ])),
        operationReceipts: Object.fromEntries(this.operationReceipts),
        authority: clone(this.authority)
      };
      try {
        const result = await operation(scope);
        this.operationReceipts.set(normalizedOperationId, {
          action,
          fingerprint,
          result: clone(result)
        });
        await this.#persistRuntime(scope);
        return clone(result);
      } catch (error) {
        this.hydrateRuntime(before);
        if (REJECTED_TERMINAL_REASONS.includes(error.reasonCode)) await this.#recordRejection(payload.sessionId, error, scope);
        throw error;
      } finally {
        this.releaseTerminalProof?.();
        this.releaseTerminalProof = null;
      }
    });
  }

  // R5 (P1-H5-06/08): un cierre rechazado deja su motivo en el momento, sin
  // esperar al recovery. No cambia estado, reservas ni receipts. Quien llamó
  // recibe siempre el rechazo original, aunque el registro no pueda guardarse.
  async #recordRejection(sessionId, { reasonCode, detail, executionId: begunExecutionId = null }, scope) {
    const session = this.sessions.get(String(sessionId ?? ""));
    if (!this.repository || !session) return;
    const executionId = session.execution.executionId ?? begunExecutionId;
    const recorded = this.repository.read().recovery.reviews[session.id];
    const known = recorded?.executionId === executionId && recorded.reasonCode === reasonCode &&
      JSON.stringify(recorded.detail) === JSON.stringify(detail);
    const discovered = this.#rememberDiscrepancy(session, detail);
    if (known && !discovered) return;
    try {
      await this.#persistRuntime(scope, draft => {
        draft.recovery.reviews[session.id] = { executionId, reasonCode, detail, at: this.now() };
        draft.recovery.requiredTradeIds = [...new Set([...draft.recovery.requiredTradeIds, session.id])];
      });
    } catch { /* La memoria conserva la discrepancia y sigue impidiendo el cierre. */ }
  }

  // La primera discrepancia es la que cuenta: no se reemplaza ni se borra.
  #rememberDiscrepancy(session, detail) {
    if (!isInventoryDiscrepancy(detail) || session.execution.discrepancy) return false;
    session.execution.discrepancy = { ...detail, at: this.now() };
    return true;
  }

  // Cambio ajeno al comercio que contradice la línea de base mientras la
  // ejecución no terminó. Sólo se anota: no decide ni cierra nada.
  async recordInventoryDiscrepancy({ sessionId, authorityUserId, executionId, detail, operationId }, { authority = null } = {}) {
    return this.#runSessionMutation("record-inventory-discrepancy", operationId, {
      sessionId, authorityUserId, executionId, detail
    }, async session => {
      this.#assertAuthority(session, authorityUserId);
      if (!EXECUTION_STATES.includes(session.state) || session.execution?.executionId !== executionId) return;
      this.#rememberDiscrepancy(session, detail);
    }, authority);
  }

  #assertParticipant(session, participantKey, requestingUserId) {
    if (!TRADE_PARTICIPANT_KEYS.includes(participantKey)) {
      throw new Error("Participante de comercio inválido.");
    }
    const participant = session.participants[participantKey];
    if (participant.userId !== String(requestingUserId ?? "")) {
      throw new Error("El usuario no puede actuar como ese participante.");
    }
    return participant;
  }

  // Cantidades de origen antes de cualquier efecto: demuestran que no los hubo
  // cuando la ejecución se interrumpe antes de guardar su plan.
  async #readSourceQuantities(session) {
    if (!this.repository || typeof this.resolveRealQuantity !== "function") return null;
    const quantities = [];
    for (const { actorUuid, itemUuid, itemId } of session.reservations) {
      quantities.push({
        actorUuid, itemUuid, itemId,
        quantity: Number(await this.resolveRealQuantity({ actorUuid, itemUuid, itemId }))
      });
    }
    return quantities;
  }

  // R4 (P1-H5-05/06): frontera terminal única. Exige la evidencia ahora y la
  // mantiene hasta la escritura efectiva de las reservas y de la sesión, sea
  // cual sea quien llame. Los Items se releen al liberar la capacidad; una vez
  // liberada, sus dueños pueden cambiarlos. `#runIdempotent` da la baja.
  // Sin repositorio no hay registro durable que demostrar: store en memoria.
  async #holdTerminalProof(session, outcome) {
    if (!this.repository) {
      if (outcome === "withoutEffects" && session.state === TRADE_SESSION_STATES.RECOVERY_REQUIRED) {
        throw insufficientEvidence("Falta evidencia de que el intercambio no dejó efectos.");
      }
      return;
    }
    const { id: sessionId, execution: { executionId } } = session;
    const succeeded = outcome === "succeeded";
    const targetState = succeeded ? "COMMITTED" : "ROLLED_BACK";
    const states = succeeded ? EXECUTION_RESERVATION_STATES.applied : EXECUTION_RESERVATION_STATES.withoutEffects;
    const actors = new Map();
    if (!succeeded) {
      for (const { actorUuid } of Object.values(session.participants)) {
        actors.set(actorUuid, await this.resolveActor(actorUuid));
      }
    }
    const prove = (runtime, { items }) => {
      if (!succeeded && session.execution.discrepancy) {
        throw insufficientEvidence("El inventario contradijo la reversión del intercambio.", session.execution.discrepancy);
      }
      const evidence = terminalEvidence(runtime, { sessionId, executionId });
      if (evidence.outcome !== outcome) {
        throw insufficientEvidence(succeeded
          ? "El receipt no demuestra que el intercambio se haya transferido."
          : "Falta evidencia de que el intercambio no dejó efectos.",
        evidence.detail ?? { field: "outcome", operationId: null, expected: outcome, actual: evidence.outcome });
      }
      assertExecutionCorrespondence(runtime, { sessionId, executionId, states });
      const residual = succeeded || !items ? null : findResidualEffect({ session, executionId, actors, ...evidence });
      if (residual) throw insufficientEvidence("El inventario contradice que el intercambio se haya revertido.", residual);
    };
    prove(this.repository.read(), { items: true });

    let released = false;
    this.releaseTerminalProof = this.repository.holdTransitionGuard((current, next) => {
      const releases = Object.values(next.reservations).some(record =>
        record.domain === "trade" && record.evidence?.sessionId === sessionId &&
        record.state === targetState && current.reservations[record.operationId]?.state !== targetState);
      const closes = Boolean(current.sessions[sessionId]) && !next.sessions[sessionId];
      if (!releases && !closes) return;
      prove(current, { items: !released });
      released ||= releases;
    });
  }

  #assertAuthority(session, authorityUserId) {
    if (session.authority.gmUserId !== String(authorityUserId ?? "")) {
      throw new Error("El usuario no es la autoridad de esta sesión.");
    }
  }

  #recordOperation(session, operationId) {
    if (!session.appliedOperations.includes(operationId)) {
      session.appliedOperations.push(operationId);
    }
  }

  async #mutateOfferCapacity({ session, participantKey, participant, desiredEntries, commandOperationId, scope }) {
    if (!this.reservationLedger) return null;

    await this.reservationLedger.hydrateFromPersistence?.();
    const prefix = `trade:${session.id}:${participantKey}:`;
    const current = this.reservationLedger.list().filter(record =>
      record.domain === "trade" &&
      record.actorUuid === participant.actorUuid &&
      (record.evidence?.sessionId === session.id && record.evidence?.participantKey === participantKey ||
        record.operationId.startsWith(prefix))
    );
    const currentByItem = new Map(current.map(record => [record.itemUuid, record]));
    const desiredByItem = new Map(desiredEntries.map(entry => [entry.itemUuid, entry]));
    const operations = [];
    const evidence = { sessionId: session.id, participantKey };

    for (const entry of desiredEntries) {
      const operationId = `${prefix}${entry.itemUuid}`;
      const record = currentByItem.get(entry.itemUuid) ?? this.reservationLedger.get(operationId);
      if (!record) {
        operations.push({
          type: "CREATE", operationId, domain: "trade",
          actorUuid: participant.actorUuid, itemUuid: entry.itemUuid,
          quantity: entry.quantity, evidence
        });
      } else if (record.state === "RESERVED" && Number(record.quantity) !== entry.quantity) {
        operations.push({ type: "REPLACE", operationId, expectedRevision: record.revision, quantity: entry.quantity, evidence });
      } else if (record.state === "RELEASED") {
        operations.push({ type: "REACQUIRE", operationId, expectedRevision: record.revision, quantity: entry.quantity, evidence });
      } else if (record.state !== "RESERVED") {
        const error = new Error("El estado durable de la reserva no permite modificar la oferta.");
        error.reasonCode = "RESERVATION_STATE_CONFLICT";
        throw error;
      }
    }

    for (const record of current) {
      if (desiredByItem.has(record.itemUuid) || record.state === "RELEASED") continue;
      if (record.state !== "RESERVED") {
        const error = new Error("El estado durable de la reserva no permite modificar la oferta.");
        error.reasonCode = "RESERVATION_STATE_CONFLICT";
        throw error;
      }
      operations.push({
        type: "RELEASE", operationId: record.operationId,
        expectedRevision: record.revision, evidence
      });
    }

    if (!operations.length) return { changed: false, idempotent: true, reservations: [] };
    operations.sort((left, right) => left.operationId.localeCompare(right.operationId));
    const desiredIntent = desiredEntries.map(entry => ({ itemUuid: entry.itemUuid, quantity: entry.quantity }));
    const mutationFingerprint = operationFingerprint("trade-offer-capacity", {
      sessionId: session.id,
      participantKey,
      actorUuid: participant.actorUuid,
      desired: desiredIntent
    });
    const authorityContext = this.#writeContext(scope);
    return this.reservationLedger.mutateReservationSet({
      mutationId: `trade-offer:${session.id}:${participantKey}:${normalizeRequiredString(commandOperationId, "operationId")}`,
      mutationFingerprint,
      operations
    }, {
      authorityContext,
      realQuantity: (actorUuid, itemUuid) => this.resolveRealQuantity({ actorUuid, itemUuid })
    });
  }

  async #assertExecutionNotBegun(session) {
    if (!this.reservationLedger) return;
    await this.reservationLedger.hydrateFromPersistence?.();
    const begun = findBegunExecution(this.reservationLedger.list(), session.id);
    if (begun) throw begun;
  }

  // Volver a iniciar lo que quedó a medias sólo vale si las reservas ya tomadas
  // son las de esta misma ejecución y nada las contradice (cuarentena incluida).
  async #assertBegunCorresponds(session, executionId) {
    if (!this.reservationLedger || !this.repository) return;
    await this.reservationLedger.hydrateFromPersistence?.();
    const begun = findBegunExecution(this.reservationLedger.list(), session.id);
    if (!begun) return;
    const { id: sessionId, revision } = session;
    const started = { ...session.toObject(), execution: { executionId, revision } };
    const detail = findExecutionMismatch(
      { ...this.repository.read(), sessions: { [sessionId]: started } },
      { sessionId, executionId, states: ["COMMITTING"] }
    );
    if (detail) throw Object.assign(begun, { detail });
  }

  // Todo cierre sin ejecución pasa por acá: libera la capacidad completa o se rechaza.
  async #releaseCanonicalCapacity(session, commandOperationId, scope = null) {
    if (!this.reservationLedger) return null;
    await this.#assertExecutionNotBegun(session);
    const records = this.reservationLedger.list().filter(record =>
      record.domain === "trade" &&
      record.evidence?.sessionId === session.id &&
      record.state === "RESERVED"
    );
    if (!records.length) return { changed: false, idempotent: true, reservations: [] };
    const operations = records
      .map(record => ({
        type: "RELEASE",
        operationId: record.operationId,
        expectedRevision: record.revision,
        evidence: { sessionId: session.id, releaseReason: "trade-session-cancelled" }
      }))
      .sort((left, right) => left.operationId.localeCompare(right.operationId));
    const mutationId = `trade-cancel:${session.id}:${normalizeRequiredString(commandOperationId, "operationId")}`;
    const authorityContext = this.#writeContext(scope);
    return this.reservationLedger.mutateReservationSet({
      mutationId,
      mutationFingerprint: operationFingerprint("trade-cancel-capacity", {
        sessionId: session.id,
        reservationIds: operations.map(operation => operation.operationId)
      }),
      operations
    }, {
      authorityContext,
      realQuantity: (actorUuid, itemUuid) => this.resolveRealQuantity({ actorUuid, itemUuid })
    });
  }

  async #transitionCanonicalCapacity(session, targetState, commandOperationId, evidence = {}, scope = null) {
    if (!this.reservationLedger) return null;
    await this.reservationLedger.hydrateFromPersistence?.();
    const records = this.reservationLedger.list().filter(record =>
      record.domain === "trade" &&
      record.evidence?.sessionId === session.id &&
      record.state !== "RELEASED" &&
      record.state !== targetState
    );
    const allowedSources = {
      COMMITTING: new Set(["RESERVED"]),
      RECOVERY_REQUIRED: new Set(["RESERVED", "COMMITTING"]),
      COMMITTED: new Set(["COMMITTING", "RECOVERY_REQUIRED"]),
      ROLLED_BACK: new Set(["COMMITTING", "RECOVERY_REQUIRED"])
    }[targetState];
    const eligible = records.filter(record => allowedSources?.has(record.state));
    if (!eligible.length) return { changed: false, idempotent: true, reservations: [] };
    if (eligible.length !== records.length) {
      const error = new Error("El estado durable de las reservas Trade no permite la transición de ejecución.");
      error.reasonCode = "RESERVATION_STATE_CONFLICT";
      throw error;
    }
    const operations = eligible
      .map(record => ({
        type: "TRANSITION",
        operationId: record.operationId,
        expectedRevision: record.revision,
        state: targetState,
        evidence: { sessionId: session.id, ...clone(evidence) }
      }))
      .sort((left, right) => left.operationId.localeCompare(right.operationId));
    const mutationId = `trade-capacity:${session.id}:${normalizeRequiredString(commandOperationId, "operationId")}:${targetState}`;
    const authorityContext = this.#writeContext(scope);
    return this.reservationLedger.mutateReservationSet({
      mutationId,
      mutationFingerprint: operationFingerprint("trade-capacity-transition", {
        sessionId: session.id,
        targetState,
        reservationIds: operations.map(operation => operation.operationId),
        evidence
      }),
      operations
    }, { authorityContext });
  }

  async #reconcileCanonicalReservationLifecycle(runtime, scope = null) {
    const sessionIds = new Set(
      this.reservationLedger.list({ activeOnly: true })
        .filter(record => record.domain === "trade" && record.evidence?.sessionId)
        .map(record => record.evidence.sessionId)
    );
    for (const sessionId of sessionIds) {
      const session = runtime.sessions?.[sessionId] ?? null;
      let targetState = null;
      let reasonCode = null;
      if (!session) {
        targetState = "RECOVERY_REQUIRED";
        reasonCode = "ORPHANED_TRADE_RESERVATION";
      } else if (session.state === TRADE_SESSION_STATES.EXECUTING) {
        // El ledger ya registró recovery y la sesión no llegó a hacerlo.
        if (this.reservationLedger.list({ activeOnly: true }).some(record =>
          record.evidence?.sessionId === sessionId && record.state === "RECOVERY_REQUIRED")) continue;
        targetState = "COMMITTING";
        reasonCode = "TRADE_EXECUTION_RELOADED";
      } else if (session.state === TRADE_SESSION_STATES.RECOVERY_REQUIRED) {
        targetState = "RECOVERY_REQUIRED";
        reasonCode = session.recovery?.reasonCode ?? "TRADE_RECOVERY_RELOADED";
      }
      if (!targetState) continue;
      await this.#transitionCanonicalCapacity(
        { id: sessionId },
        targetState,
        `hydrate-${targetState}`,
        { reasonCode, reconciledFromRuntime: true },
        scope
      );
    }
  }

  async #reconcileLegacyReservations(runtime, scope = null) {
    const authorityContext = this.#writeContext(scope);
    for (const rawSession of Object.values(runtime.sessions ?? {})) {
      if (!rawSession?.id || !ACTIVE_STATES.has(rawSession.state)) continue;
      for (const legacy of rawSession.reservations ?? []) {
        const participantKey = String(legacy?.participantKey ?? "");
        const participant = rawSession.participants?.[participantKey];
        const itemUuid = String(legacy?.itemUuid ?? "").trim();
        const quantity = Number(legacy?.quantity);
        const offer = rawSession.offers?.[participantKey]?.find(entry =>
          String(entry?.itemUuid ?? "") === itemUuid && Number(entry?.quantity) === quantity
        );
        const unequivocal = TRADE_PARTICIPANT_KEYS.includes(participantKey) &&
          participant?.actorUuid === legacy?.actorUuid && itemUuid &&
          Number.isInteger(quantity) && quantity > 0 && Boolean(offer);
        if (!unequivocal) continue;

        const operationId = `trade:${rawSession.id}:${participantKey}:${itemUuid}`;
        const canonical = this.reservationLedger.get(operationId);
        if (canonical) {
          if (isExecutionReservation(rawSession, canonical, legacy, quantity)) continue;
          if (canonical.domain !== "trade" || canonical.actorUuid !== legacy.actorUuid ||
              canonical.itemUuid !== itemUuid || canonical.state !== "RESERVED" ||
              Number(canonical.quantity) !== quantity) {
            await this.reservationLedger.quarantineResource({
              actorUuid: legacy.actorUuid,
              itemUuid,
              reason: "LEGACY_RESERVATION_CONFLICT",
              evidence: {
                sessionId: rawSession.id,
                participantKey,
                legacyQuantity: quantity,
                ledgerQuantity: canonical.quantity,
                ledgerState: canonical.state
              }
            }, { authorityContext });
          }
          continue;
        }

        const mutationId = `trade-legacy-import:${rawSession.id}:${participantKey}:${itemUuid}`;
        const mutationFingerprint = operationFingerprint("trade-legacy-import", {
          sessionId: rawSession.id, participantKey,
          actorUuid: legacy.actorUuid, itemUuid, quantity
        });
        try {
          await this.reservationLedger.mutateReservationSet({
            mutationId,
            mutationFingerprint,
            operations: [{
              type: "CREATE", operationId, domain: "trade",
              actorUuid: legacy.actorUuid, itemUuid, quantity,
              evidence: { sessionId: rawSession.id, participantKey, migratedFromLegacyProjection: true }
            }]
          }, {
            authorityContext,
            realQuantity: (actorUuid, canonicalItemUuid) =>
              this.resolveRealQuantity({ actorUuid, itemUuid: canonicalItemUuid })
          });
        } catch (error) {
          // R3: el guard de equipamiento del ledger también cuarentena el
          // import legacy de una reserva sobre un Item equipado.
          if (error?.reasonCode !== "RESERVATION_CAPACITY_CONFLICT" &&
              error?.reasonCode !== "RESERVATION_ITEM_EQUIPPED" &&
              !/Cantidad no disponible/i.test(error?.message ?? "")) throw error;
          await this.reservationLedger.quarantineResource({
            actorUuid: legacy.actorUuid,
            itemUuid,
            reason: "LEGACY_RESERVATION_CONFLICT",
            evidence: {
              sessionId: rawSession.id,
              participantKey,
              legacyQuantity: quantity,
              importFailure: error.reasonCode ?? "RESERVATION_CAPACITY_CONFLICT"
            }
          }, { authorityContext });
        }
      }
    }
  }

  #rebuildSessionReservations(session) {
    this.#removeReservationsForSession(session.id);
    session.reservations = [];

    for (const participantKey of TRADE_PARTICIPANT_KEYS) {
      for (const entry of session.offers[participantKey]) {
        const invalid = session.invalidEntries.some(candidate =>
          candidate.participantKey === participantKey &&
          candidate.itemUuid === entry.itemUuid &&
          candidate.itemId === entry.itemId
        );
        if (invalid) continue;
        const reservation = {
          sessionId: session.id,
          participantKey,
          actorUuid: session.participants[participantKey].actorUuid,
          itemUuid: entry.itemUuid ?? null,
          itemId: entry.itemId ?? null,
          quantity: entry.quantity
        };
        const key = itemReferenceKey(reservation);
        const itemReservations = this.reservationsByItem.get(key) ?? new Map();
        itemReservations.set(session.id, reservation);
        this.reservationsByItem.set(key, itemReservations);
        session.reservations.push(reservation);
      }
    }
  }

  #removeReservationsForSession(sessionId) {
    for (const [key, reservations] of this.reservationsByItem.entries()) {
      reservations.delete(sessionId);
      if (!reservations.size) this.reservationsByItem.delete(key);
    }
  }

  #releaseSessionResources(session) {
    for (const participant of Object.values(session.participants ?? {})) {
      if (this.activeSessionByActor.get(participant.actorUuid) === session.id) {
        this.activeSessionByActor.delete(participant.actorUuid);
      }
    }
    this.#removeReservationsForSession(session.id);
    session.reservations = [];
  }

  #finishSession(session, state, reason = null) {
    session.state = state;
    session.updatedAt = this.now();
    session.confirmations.participantA = emptyConfirmation();
    session.confirmations.participantB = emptyConfirmation();

    if (state === TRADE_SESSION_STATES.COMPLETED) session.completedAt = session.updatedAt;
    if (state === TRADE_SESSION_STATES.CANCELLED) session.cancelledAt = session.updatedAt;
    if (state === TRADE_SESSION_STATES.INVALID) {
      session.invalidatedAt = session.updatedAt;
      session.invalidReason = String(reason ?? "invalid-session");
    }

    this.#releaseSessionResources(session);
  }
}
