// R8 QA incremental (Codex P1): relevo A→B→A observado con resolvePrimaryGM().
// Un scope creado en A no debe volver a ser válido tras observar a B como
// Primary, aunque la primacía regrese a A (la generación avanza en cada
// observación de un cambio de Primary/membresía GM).
import test from "node:test";
import assert from "node:assert/strict";

class UserCollection extends Map { [Symbol.iterator]() { return this.values(); } }
const users = new UserCollection([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }]
]);
globalThis.game = { user: users.get("gm"), users };

const { AuthorityService } = await import("../scripts/core/authority-service.js");
const { createAuthorityScope, authoritativeWrite } = await import("../scripts/runtime/authority-boundary.js");
const service = new AuthorityService({ getUsers: () => users, getCurrentUser: () => users.get("gm") });
const isStale = error => error?.name === "AuthorityBoundaryError" && error?.reasonCode === "AUTHORITY_CONTEXT_STALE";

test("R8-ABA1 sonda Codex: scope de A, B observado con resolvePrimaryGM, regreso a A ⇒ escritura rechazada", async () => {
  users.get("a-gm").active = false;
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  users.get("a-gm").active = true;
  assert.equal(service.resolvePrimaryGM().id, "a-gm");
  users.get("a-gm").active = false;
  assert.equal(service.resolvePrimaryGM().id, "gm");
  let writes = 0;
  await assert.rejects(authoritativeWrite(scope, "test:aba", async () => { writes += 1; }), isStale);
  assert.equal(writes, 0);
  assert.throws(() => service.validateWriteContext(scope.context), isStale);
});

test("R8-ABA2 sin cambios observados el scope sigue vigente y un contexto nuevo en A es válido", async () => {
  users.get("a-gm").active = false;
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  service.resolvePrimaryGM();
  service.resolvePrimaryGM();
  let writes = 0;
  await authoritativeWrite(scope, "test:steady", async () => { writes += 1; });
  assert.equal(writes, 1);
});

test("R8-ABA3 A→B→A observado sólo por isPrimaryGM (socket/ready) también caduca el scope", () => {
  users.get("a-gm").active = false;
  const context = service.createWriteContext();
  users.get("a-gm").active = true;
  assert.equal(service.isPrimaryGM("gm"), false);
  users.get("a-gm").active = false;
  assert.equal(service.isPrimaryGM("gm"), true);
  assert.throws(() => service.validateWriteContext(context), isStale);
  assert.doesNotThrow(() => service.validateWriteContext(service.createWriteContext()));
});
