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
  }

  resolveUser(userId) {
    const users = this.getUsers();
    return users?.get?.(userId) ?? values(users).find(user => user.id === userId) ?? null;
  }

  // R8: toda observación de la autoridad (resolvePrimaryGM, isPrimaryGM,
  // createWriteContext, validateWriteContext) registra la firma vigente y avanza
  // la generación si cambió. Así un relevo A→B→A observado en cualquier punto
  // caduca los contextos emitidos en A antes del relevo.
  #observeAuthority() {
    const activeGMs = values(this.getUsers())
      .filter(user => user?.isGM === true && user?.active === true)
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const primary = activeGMs[0] ?? null;
    const signature = primary ? `${primary.id}:${activeGMs.map(user => user.id).join(",")}` : null;
    if (signature !== this._authoritySignature) {
      this._authoritySignature = signature;
      this._authorityGeneration += 1;
    }
    return { primary, signature, generation: signature ? `${this._authorityGeneration}:${signature}` : null };
  }

  resolvePrimaryGM() {
    return this.#observeAuthority().primary;
  }

  isPrimaryGM(userId = this.getCurrentUser()?.id) {
    return Boolean(userId && this.resolvePrimaryGM()?.id === userId);
  }

  createWriteContext() {
    const { primary, generation } = this.#observeAuthority();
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
    const { primary, generation } = this.#observeAuthority();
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
