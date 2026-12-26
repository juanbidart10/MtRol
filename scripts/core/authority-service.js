export class AuthorityBoundaryError extends Error {
  constructor(message, reasonCode = "AUTHORITY_REJECTED") {
    super(message);
    this.name = "AuthorityBoundaryError";
    this.reasonCode = reasonCode;
  }
}

function values(collection) {
  if (typeof collection?.values === "function") return Array.from(collection.values());
  return Array.from(collection ?? []);
}

export class AuthorityService {
  constructor({
    getUsers = () => globalThis.game?.users,
    getCurrentUser = () => globalThis.game?.user
  } = {}) {
    this.getUsers = getUsers;
    this.getCurrentUser = getCurrentUser;
    this._authorityGeneration = 0;
    this._authoritySignature = null;
    this._authorityObserved = false;
  }

  resolveUser(userId) {
    const users = this.getUsers();
    return users?.get?.(userId) ?? values(users).find(user => user.id === userId) ?? null;
  }

  // R9: observación centralizada y monotónica. Una época (`authorityEpoch`)
  // avanza en cada transición observada del Primary (incluido "sin GM"), y
  // nunca retrocede: un relevo A→B→A deja los contextos emitidos en A antes del
  // relevo inválidos para siempre, sin que nadie cree o valide nada durante B.
  // Sólo la identidad del Primary cuenta: GMs secundarios o jugadores que
  // entran o salen (presencia ordinaria) no abren una época nueva.
  observeAuthority() {
    const primary = values(this.getUsers())
      .filter(user => user?.isGM === true && user?.active === true)
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))[0] ?? null;
    const primaryId = primary ? String(primary.id) : null;
    if (!this._authorityObserved || primaryId !== this._authoritySignature) {
      this._authorityObserved = true;
      this._authoritySignature = primaryId;
      this._authorityGeneration += 1;
    }
    return {
      primary,
      epoch: this._authorityGeneration,
      generation: primaryId ? `${this._authorityGeneration}:${primaryId}` : null
    };
  }

  get authorityEpoch() {
    return this.observeAuthority().epoch;
  }

  resolvePrimaryGM() {
    return this.observeAuthority().primary;
  }

  isPrimaryGM(userId = this.getCurrentUser()?.id) {
    return Boolean(userId && this.resolvePrimaryGM()?.id === userId);
  }

  createWriteContext() {
    const { primary, generation } = this.observeAuthority();
    if (!primary) throw new AuthorityBoundaryError("No existe Primary GM activo.", "NOT_PRIMARY_GM");
    return Object.freeze({
      authorityUserId: String(primary.id),
      generation,
      issuedAt: Date.now()
    });
  }

  validateWriteContext(context) {
    if (!context?.authorityUserId || !context?.generation) {
      throw new AuthorityBoundaryError("Falta contexto de escritura autoritativo.", "WRITE_CONTEXT_MISSING");
    }
    const { primary, generation } = this.observeAuthority();
    if (!primary || String(primary.id) !== String(context.authorityUserId) || generation !== context.generation) {
      throw new AuthorityBoundaryError("La autoridad cambió; se bloquean nuevos efectos.", "AUTHORITY_CONTEXT_STALE");
    }
    return true;
  }

  ownsActor(actor, userId) {
    const user = typeof userId === "object" ? userId : this.resolveUser(userId);
    if (user?.isGM) return true;
    return Boolean(actor && user && (
      actor.testUserPermission?.(user, "OWNER") === true ||
      Number(actor.ownership?.[user.id] ?? 0) >= 3
    ));
  }

  assertActorOwnership(actor, userId) {
    if (!this.ownsActor(actor, userId)) {
      throw new AuthorityBoundaryError("El usuario no controla el Actor.", "ACTOR_NOT_OWNED");
    }
    return true;
  }

  authenticateSocketRequest(request = {}, { senderUserId = null } = {}) {
    const currentUser = this.getCurrentUser();
    const primaryGM = this.resolvePrimaryGM();
    if (!primaryGM || currentUser?.id !== primaryGM.id) {
      throw new AuthorityBoundaryError("Sólo el Primary GM puede procesar commands autoritativos.", "NOT_PRIMARY_GM");
    }
    if (!senderUserId) {
      throw new AuthorityBoundaryError("Foundry no informó la identidad real del emisor.", "SENDER_MISSING");
    }
    const sender = this.resolveUser(senderUserId);
    if (!sender || sender.active !== true) {
      throw new AuthorityBoundaryError("El emisor no existe o ya no está conectado.", "SENDER_INVALID");
    }
    const claimedUserId = String(request.requestingUserId ?? senderUserId);
    if (claimedUserId !== String(senderUserId)) {
      throw new AuthorityBoundaryError("La identidad declarada no coincide con el emisor real.", "SENDER_SPOOFED");
    }
    if (request.targetGMId && request.targetGMId !== primaryGM.id) {
      throw new AuthorityBoundaryError("El command estaba dirigido a otra autoridad.", "WRONG_AUTHORITY_TARGET");
    }
    return {
      requestingUserId: sender.id,
      requestingUser: sender,
      authorityUserId: primaryGM.id,
      primaryGM,
      authenticated: true
    };
  }

  isPrimaryGMSender(senderUserId) {
    return Boolean(senderUserId && this.resolvePrimaryGM()?.id === senderUserId);
  }
}

export const authorityService = new AuthorityService();
