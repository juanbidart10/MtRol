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

export class AuthorityScope {
  constructor(context, { service = authorityService, origin = "recovery" } = {}) {
    if (!context?.authorityUserId || !context?.generation) {
      throw new AuthorityBoundaryError("Falta contexto de escritura autoritativo.", "WRITE_CONTEXT_MISSING");
    }
    this.context = context;
    this.service = service;
    this.origin = origin;
    this.assert = this.assert.bind(this);
    this.writeGuard = this.assert;
  }

  assert() {
    this.service.validateWriteContext(this.context);
    return true;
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
    ["AUTHORITY_CONTEXT_STALE", "NOT_PRIMARY_GM", "WRITE_CONTEXT_MISSING"].includes(error?.reasonCode);
}
