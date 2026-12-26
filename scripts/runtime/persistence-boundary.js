// R7 — Adaptador de repositorios al contrato de authority-boundary.js.
// Cada repositorio con cola (runtime de Combat, receipts de Actor, receipts
// Ground) persiste a través de esta función, DENTRO de su cola y justo antes
// de la escritura efectiva. Con `authority` (AuthorityScope) o `writeGuard`
// la escritura cruza `authoritativeWrite` (validación + probe); sin ninguno de
// los dos es el contrato ordinario sin contexto, idéntico al previo.
// No es un coordinador ni un ledger: no guarda estado.
import { AuthorityScope, authoritativeWrite, resolveAuthorityScope } from "./authority-boundary.js";

export function boundaryScopeFrom({ authority = null, writeGuard = null } = {}) {
  if (authority instanceof AuthorityScope) return authority;
  return typeof writeGuard === "function" ? resolveAuthorityScope({ assertAuthority: writeGuard }) : null;
}

export async function persistAtBoundary(options, label, write) {
  const scope = boundaryScopeFrom(options ?? {});
  return scope ? authoritativeWrite(scope, label, write) : write();
}
