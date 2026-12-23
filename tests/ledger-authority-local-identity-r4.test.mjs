// LEDGER-AUTH-01 R4 — identidad local del Primary en AuthorityScope.
//
// Hallazgo (QA V145-PARALLEL-QA-01, PR #24 @0dbb240): un contexto emitido por
// `createWriteContext()` captura al Primary vigente, no al cliente que lo pide.
// Un cliente que NO es el Primary (GM secundario o jugador) obtenía así un
// contexto «válido» y `AuthorityScope.assert()` lo aceptaba, porque sólo
// comparaba el contexto con el Primary vigente. En el ledger, la comprobación
// local por `authorityContext` dependía de que el servicio expusiera
// `getCurrentUser` (fallo abierto), y un scope sin contexto (sólo `assert`)
// pasaba como autoridad.
//
// Invariante: escribe sólo el cliente cuya identidad local == autoridad
// capturada == Primary vigente (misma época). Sin CAS ni fencing servidor.
import test from "node:test";
import assert from "node:assert/strict";

const users = new Map([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }],
  ["gm-b", { id: "gm-b", isGM: true, active: true }],
  ["player", { id: "player", isGM: false, active: true }]
]);
let localUserId = "gm";
let stored = null;
const sets = [];

globalThis.game = {
  users,
  get user() { return users.get(localUserId); },
  settings: {
    get: () => stored,
    async set(namespace, key, value) { sets.push({ namespace, key }); stored = structuredClone(value); return value; }
  }
};

const { AuthorityService } = await import("../scripts/core/authority-service.js");
const { createAuthorityScope, resolveAuthorityScope, authoritativeWrite, isAuthorityLoss } =
  await import("../scripts/runtime/authority-boundary.js");
const { TradeRuntimeRepository, createDefaultTradeRuntime } = await import("../scripts/trade/trade-runtime-repository.js");
const { SharedReservationLedger } = await import("../scripts/runtime/shared-reservation-ledger.js");

const service = new AuthorityService({ getUsers: () => users, getCurrentUser: () => users.get(localUserId) });
// Servicio sin `getCurrentUser` (forma usada por dobles y adaptadores): la
// identidad local sale del proceso (game.user), nunca se omite.
const serviceWithoutLocal = {
  createWriteContext: () => service.createWriteContext(),
  validateWriteContext: context => service.validateWriteContext(context)
};

const ACTOR = "Actor.a";
const ITEM = "Actor.a.Item.i";

function reset() {
  localUserId = "gm";
  users.get("a-gm").active = false;
  users.get("gm").active = true;
  stored = createDefaultTradeRuntime();
  stored.revision = 1;
  sets.length = 0;
}

function ledger(authority = service) {
  return new SharedReservationLedger({ repository: new TradeRuntimeRepository(), authority });
}

function reserveInput(id = "trade:x") {
  return { operationId: id, domain: "trade", actorUuid: ACTOR, itemUuid: ITEM, quantity: 1 };
}

const realQuantity = async () => 5;

async function rejectsWith(promise, codes) {
  await assert.rejects(promise, error => {
    assert.equal(error?.name, "AuthorityBoundaryError", `esperaba AuthorityBoundaryError, obtuvo ${error?.name}: ${error?.message}`);
    assert.ok(codes.includes(error.reasonCode), `reasonCode ${error.reasonCode} ∉ ${codes.join("|")}`);
    return true;
  });
}

test.beforeEach(reset);

// ---------- AuthorityScope ----------

test("LI-01 un GM secundario con contexto del Primary vigente no puede escribir (AuthorityScope)", async () => {
  localUserId = "gm-b";
  const context = service.createWriteContext(); // captura "gm", el Primary vigente
  assert.equal(context.authorityUserId, "gm");
  const scope = createAuthorityScope(context, { service });
  let wrote = false;
  await rejectsWith(authoritativeWrite(scope, "test:secondary", async () => { wrote = true; }), ["NOT_PRIMARY_GM"]);
  assert.equal(wrote, false);
  assert.equal(scope.holds(), false);
});

test("LI-02 un jugador con contexto del Primary vigente no puede escribir (AuthorityScope)", async () => {
  localUserId = "player";
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  await rejectsWith(authoritativeWrite(scope, "test:player", async () => assert.fail("no debe escribir")), ["NOT_PRIMARY_GM"]);
});

test("LI-03 el Primary vigente con su propio contexto escribe (operación legítima)", async () => {
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  let wrote = 0;
  await authoritativeWrite(scope, "test:primary", async () => { wrote += 1; });
  assert.equal(wrote, 1);
  assert.equal(scope.localUserId, "gm");
});

test("LI-04 servicio sin getCurrentUser: la identidad local sale del proceso y sigue verificándose", async () => {
  localUserId = "gm-b";
  const scope = createAuthorityScope(service.createWriteContext(), { service: serviceWithoutLocal });
  await rejectsWith(authoritativeWrite(scope, "test:no-local", async () => assert.fail("no debe escribir")), ["NOT_PRIMARY_GM"]);
  localUserId = "gm";
  const own = createAuthorityScope(service.createWriteContext(), { service: serviceWithoutLocal });
  let wrote = 0;
  await authoritativeWrite(own, "test:no-local-ok", async () => { wrote += 1; });
  assert.equal(wrote, 1);
});

test("LI-05 identidad local ilegible ⇒ fallo cerrado (pérdida de autoridad)", async () => {
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  localUserId = "nadie"; // game.user === undefined
  await assert.rejects(authoritativeWrite(scope, "test:unreadable", async () => assert.fail("no debe escribir")), error => {
    assert.ok(isAuthorityLoss(error), `${error?.reasonCode} debe contar como pérdida de autoridad`);
    return true;
  });
});

test("LI-06 relevo de GM: el scope de A caduca, y en el nuevo Primary el contexto de A tampoco escribe", async () => {
  const scopeA = createAuthorityScope(service.createWriteContext(), { service });
  users.get("a-gm").active = true; // relevo: "a-gm" (id menor) pasa a ser Primary
  await rejectsWith(authoritativeWrite(scopeA, "test:relay-old", async () => assert.fail("no debe escribir")), ["AUTHORITY_CONTEXT_STALE"]);
  localUserId = "a-gm";
  const replay = createAuthorityScope(scopeA.context, { service });
  await rejectsWith(authoritativeWrite(replay, "test:relay-replay", async () => assert.fail("no debe escribir")), ["AUTHORITY_CONTEXT_STALE"]);
  const fresh = createAuthorityScope(service.createWriteContext(), { service });
  let wrote = 0;
  await authoritativeWrite(fresh, "test:relay-new", async () => { wrote += 1; });
  assert.equal(wrote, 1);
});

test("LI-07 relevo A→B→A: el contexto de la primera época de A nunca vuelve a valer", async () => {
  const first = createAuthorityScope(service.createWriteContext(), { service });
  users.get("a-gm").active = true;
  service.observeAuthority();
  users.get("a-gm").active = false;
  await rejectsWith(authoritativeWrite(first, "test:aba", async () => assert.fail("no debe escribir")), ["AUTHORITY_CONTEXT_STALE"]);
});

// ---------- SharedReservationLedger ----------

test("LI-08 ledger.reserve con AuthorityScope desde un GM secundario ⇒ rechazo, 0 escrituras", async () => {
  localUserId = "gm-b";
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  await rejectsWith(ledger().reserve(reserveInput(), { realQuantity, authority: scope }), ["NOT_PRIMARY_GM"]);
  assert.equal(sets.length, 0);
});

test("LI-09 ledger con authorityContext y servicio sin getCurrentUser ⇒ verifica igual la identidad local (sin fallo abierto)", async () => {
  localUserId = "gm-b";
  const context = service.createWriteContext();
  await rejectsWith(ledger(serviceWithoutLocal).reserve(reserveInput(), { realQuantity, authorityContext: context }), ["NOT_PRIMARY_GM"]);
  assert.equal(sets.length, 0);
});

test("LI-10 ledger rechaza un scope sin autoridad capturada (sólo assert) aunque el assert pase", async () => {
  const assertOnly = resolveAuthorityScope({ assertAuthority: () => true });
  await rejectsWith(ledger().reserve(reserveInput(), { realQuantity, authority: assertOnly }), ["AUTHORITY_CONTEXT_REQUIRED"]);
  assert.equal(sets.length, 0);
});

test("LI-11 ledger: relevo entre la captura del scope y la escritura ⇒ rechazo en la frontera, 0 escrituras", async () => {
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  const relayingQuantity = async () => { users.get("a-gm").active = true; return 5; };
  await rejectsWith(ledger().reserve(reserveInput(), { realQuantity: relayingQuantity, authority: scope }), ["AUTHORITY_CONTEXT_STALE"]);
  assert.equal(sets.length, 0);
});

test("LI-12 ledger: Primary legítimo escribe una vez; el reintento idempotente no duplica ni exige otra escritura de estado", async () => {
  const l = ledger();
  const context = service.createWriteContext();
  const first = await l.reserve(reserveInput("trade:idem"), { realQuantity, authorityContext: context });
  const second = await l.reserve(reserveInput("trade:idem"), { realQuantity, authorityContext: context });
  assert.equal(first.operationId, "trade:idem");
  assert.deepEqual(second, first);
  assert.equal(Object.keys(stored.reservations).length, 1);
});

test("LI-13 ledger: dos mutaciones concurrentes del Primary legítimo se serializan sin perder ninguna", async () => {
  const l = ledger();
  const context = service.createWriteContext();
  await Promise.all([
    l.reserve(reserveInput("trade:c1"), { realQuantity, authorityContext: context }),
    l.reserve(reserveInput("trade:c2"), { realQuantity, authorityContext: context })
  ]);
  assert.deepEqual(Object.keys(stored.reservations).sort(), ["trade:c1", "trade:c2"]);
});

test("LI-14 ledger: concurrencia mixta, la mutación de un GM secundario no persiste y no bloquea la del Primary", async () => {
  const l = ledger();
  const primaryContext = service.createWriteContext();
  localUserId = "gm-b";
  const foreign = createAuthorityScope(service.createWriteContext(), { service });
  localUserId = "gm";
  const results = await Promise.allSettled([
    l.reserve(reserveInput("trade:foreign"), { realQuantity, authority: foreign }),
    l.reserve(reserveInput("trade:own"), { realQuantity, authorityContext: primaryContext })
  ]);
  // El scope ajeno se capturó con identidad local "gm-b"; aunque ahora el
  // proceso sea "gm", la identidad cambió y no escribe.
  assert.equal(results[0].status, "rejected");
  assert.ok(["NOT_PRIMARY_GM", "LOCAL_IDENTITY_CHANGED"].includes(results[0].reason?.reasonCode), results[0].reason?.reasonCode);
  assert.equal(results[1].status, "fulfilled");
  assert.deepEqual(Object.keys(stored.reservations), ["trade:own"]);
});

test("LI-15 ledger.transition (recovery) desde un cliente no Primary ⇒ rechazo; el Primary vigente la completa una vez", async () => {
  const l = ledger();
  await l.reserve(reserveInput("trade:rec"), { realQuantity, authorityContext: service.createWriteContext() });
  const before = sets.length;
  localUserId = "gm-b";
  await rejectsWith(l.recoveryRequired("trade:rec", { authorityContext: service.createWriteContext() }), ["NOT_PRIMARY_GM"]);
  assert.equal(sets.length, before);
  localUserId = "gm";
  const done = await l.recoveryRequired("trade:rec", { authorityContext: service.createWriteContext() });
  assert.equal(done.state, "RECOVERY_REQUIRED");
  const again = await l.recoveryRequired("trade:rec", { authorityContext: service.createWriteContext() });
  assert.equal(again.revision, done.revision, "repetir la transición no duplica efectos");
});

test("LI-16 sin identidad local, el AuthorityService real no atestigua: fallo cerrado aunque el contexto sea válido", async () => {
  const context = service.createWriteContext();
  localUserId = "nadie"; // ni getCurrentUser ni game.user resuelven
  await rejectsWith(ledger().reserve(reserveInput(), { realQuantity, authorityContext: context }), ["LOCAL_IDENTITY_UNAVAILABLE"]);
  assert.equal(sets.length, 0);
});

test("LI-17 el doble aislado sin identidad no transporta autorización a un repositorio de producción", async () => {
  const bare = { validateWriteContext: () => true }; // sin getCurrentUser ni isPrimaryGM
  localUserId = "nadie";
  const l = new SharedReservationLedger({ repository: new TradeRuntimeRepository(), authority: bare, isolatedTestDouble: true });
  await rejectsWith(l.reserve(reserveInput(), { realQuantity, authorityContext: { authorityUserId: "gm", generation: "1:gm" } }), ["LOCAL_IDENTITY_UNAVAILABLE"]);
  assert.equal(sets.length, 0);
});
