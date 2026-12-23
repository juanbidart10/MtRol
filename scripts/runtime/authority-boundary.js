// R7 — Frontera de escritura autoritativa (CORE/DND, Ola 1).
//
// Contrato único para las rutas autoritativas (recovery, consumo/renuncia de
// movimiento, cierre MP y su presentación). Reutiliza AuthorityService: no es
// un coordinador ni un ledger. Un `AuthorityScope` envuelve el contexto de
// escritura (`createWriteContext`) y viaja explícitamente como `{ authority }`
// por todas las llamadas asincrónicas internas hasta la persistencia efectiva.
//
// Reglas:
// - La autoridad se valida en la frontera (`authoritativeWrite`), justo antes de
//   la escritura, y dentro de la cola del repositorio vía `scope.writeGuard`.
// - En una ruta autoritativa, la ausencia de scope NO escribe en silencio:
//   `authoritativeWrite(null, …)` lanza WRITE_CONTEXT_MISSING. Los puntos de
//   entrada legítimos sin contexto abren un scope vivo con `liveAuthorityScope()`
//   (Primary vigente al entrar), que también se revalida en cada frontera.
// - Excepciones documentadas (G0: marca de la propia operación viva) usan
//   `documentedException(label, write)`, que queda registrada para los guardrails.
// - Garantía: fencing local + recovery durable. Una escritura ya enviada a
//   Foundry antes del relevo no se cancela; no hay CAS ni fencing servidor.
import { AuthorityBoundaryError, authorityService } from "../core/authority-service.js";

let probe = null;

// Hook de pruebas (fault injection). En producción es null y no cuesta nada.
export function setAuthorityWriteProbe(next = null) {
  const previous = probe;
  probe = typeof next === "function" ? next : null;
  return previous;
}

function emit(event) {
  try { probe?.(event); } catch { /* el probe nunca altera la escritura */ }
}

// LEDGER-AUTH-01 R4: identidad local del cliente que escribe, en este orden:
//   1. `service.getCurrentUser()` (AuthorityService real: siempre presente);
//   2. el usuario del proceso (`game.user`), si el servicio no la expone;
//   3. si ninguno existe, sólo el propio servicio puede atestiguarla con
//      `isPrimaryGM()` sobre su propio cliente (dobles sin cliente Foundry).
// Sin ninguna de las tres no hay escritura autoritativa (fallo cerrado).
export function readLocalUserId(service = authorityService) {
  let id = typeof service?.getCurrentUser === "function" ? service.getCurrentUser()?.id : undefined;
  if (id === undefined || id === null || String(id) === "") id = globalThis.game?.user?.id;
  return id === undefined || id === null || String(id) === "" ? null : String(id);
}

// LEDGER-AUTH-01 R4: correspondencia entre la identidad local, la autoridad
// capturada en el contexto y el Primary vigente. `validateWriteContext` prueba
// que el contexto sigue siendo del Primary vigente (misma época); esto prueba
// además que quien escribe ES ese Primary, y que la identidad local no cambió
// desde que se capturó el scope.
export function assertLocalPrimaryIdentity(service, context, capturedLocalUserId = undefined) {
  service.validateWriteContext(context);
  const localUserId = readLocalUserId(service);
  if (!localUserId) {
    if (capturedLocalUserId === undefined && typeof service?.isPrimaryGM === "function" &&
        service.isPrimaryGM() === true) {
      return true;
    }
    throw new AuthorityBoundaryError("No se pudo leer la identidad local del cliente.", "LOCAL_IDENTITY_UNAVAILABLE");
  }
  if (capturedLocalUserId !== undefined && localUserId !== capturedLocalUserId) {
    throw new AuthorityBoundaryError("La identidad local cambió desde que se capturó la autoridad.", "LOCAL_IDENTITY_CHANGED");
  }
  if (localUserId !== String(context.authorityUserId)) {
    throw new AuthorityBoundaryError("Sólo el Primary GM firmante puede escribir en una ruta autoritativa.", "NOT_PRIMARY_GM");
  }
  return true;
}

export class AuthorityScope {
  constructor(context, { service = authorityService, origin = "recovery" } = {}) {
    if (!context?.authorityUserId || !context?.generation) {
      throw new AuthorityBoundaryError("Falta contexto de escritura autoritativo.", "WRITE_CONTEXT_MISSING");
    }
    this.context = context;
    this.service = service;
    this.origin = origin;
    this.localUserId = readLocalUserId(service);
    this.assert = this.assert.bind(this);
    this.writeGuard = this.assert;
  }

  assert() {
    return assertLocalPrimaryIdentity(this.service, this.context, this.localUserId ?? undefined);
  }

  holds() {
    try { return this.assert(); } catch { return false; }
  }

  // Opciones para repositorios/TC existentes (`{ writeGuard }`).
  get guarded() {
    return { writeGuard: this.writeGuard };
  }
}

export function createAuthorityScope(context, options = {}) {
  return new AuthorityScope(context, options);
}

// Scope de una operación viva sin contexto heredado: fija el Primary vigente al
// entrar. Lanza NOT_PRIMARY_GM si este cliente no es el Primary.
export function liveAuthorityScope({ service = authorityService } = {}) {
  const context = service.createWriteContext();
  if (String(context.authorityUserId) !== String(globalThis.game?.user?.id ?? "")) {
    throw new AuthorityBoundaryError("Sólo el Primary GM puede escribir en una ruta autoritativa.", "NOT_PRIMARY_GM");
  }
  return new AuthorityScope(context, { service, origin: "live" });
}

// Normaliza las formas aceptadas: `{ authority }` (AuthorityScope), o las formas
// R5/R6 `{ authorityContext }` / `{ assertAuthority }`. Devuelve null si no hay.
export function resolveAuthorityScope({ authority = null, authorityContext = null, assertAuthority = null } = {}, {
  service = authorityService
} = {}) {
  if (authority instanceof AuthorityScope) return authority;
  if (authorityContext) return new AuthorityScope(authorityContext, { service });
  if (typeof assertAuthority === "function") {
    const scope = Object.create(AuthorityScope.prototype);
    scope.context = null;
    scope.service = service;
    scope.origin = "assert";
    scope.assert = () => { assertAuthority(); return true; };
    scope.writeGuard = scope.assert;
    return scope;
  }
  return null;
}

// Frontera efectiva: valida y escribe. `label` identifica la frontera en el
// inventario y en los guardrails (p. ej. "turnState:setFlag").
export async function authoritativeWrite(scope, label, write) {
  if (!(scope instanceof AuthorityScope)) {
    emit({ label, phase: "rejected", reason: "WRITE_CONTEXT_MISSING" });
    throw new AuthorityBoundaryError(`Escritura autoritativa sin contexto: ${label}.`, "WRITE_CONTEXT_MISSING");
  }
  try {
    scope.assert();
  } catch (error) {
    emit({ label, phase: "rejected", reason: error?.reasonCode ?? "AUTHORITY_REJECTED" });
    throw error;
  }
  emit({ label, phase: "start", origin: scope.origin });
  return write();
}

// Excepción documentada (G0): escritura sin validación de autoridad, registrada.
export async function documentedException(label, write) {
  emit({ label, phase: "start", origin: "exception" });
  return write();
}

export function isAuthorityLoss(error) {
  return error?.name === "AuthorityBoundaryError" &&
    ["AUTHORITY_CONTEXT_STALE", "NOT_PRIMARY_GM", "WRITE_CONTEXT_MISSING",
      "LOCAL_IDENTITY_UNAVAILABLE", "LOCAL_IDENTITY_CHANGED"].includes(error?.reasonCode);
}
