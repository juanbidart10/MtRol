// LEDGER-AUTH-01 R3.1 · Q-C4 — toda ruta mutante del SharedReservationLedger
// exige autoridad Primary legítima (AuthorityScope o authorityContext).
//
// Por cada entrypoint mutante del ledger:
//   N  sin contexto ⇒ AUTHORITY_CONTEXT_REQUIRED antes de encolar, cero
//      escrituras, sin ejecutar realQuantity ni guards de dominio;
//   S  contexto A caducado (relevo A→B antes de la llamada) ⇒ rechazo, 0 sets;
//   R  relevo A→B en microtask tras el mutator (traza Codex) ⇒ rechazo en la
//      frontera, 0 sets después del relevo;
//   V  contexto Primary válido ⇒ persiste (1 set).
// Además: la excepción sin contexto del repositorio (escritores Trade legados)
// no autoriza al ledger, y el doble `isolatedTestDouble` no transporta
// autorización a un repositorio de producción.
// Límite: ventana lógica con dobles; sin CAS ni fencing servidor.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const users = new Map([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }],
  ["player", { id: "player", isGM: false, active: true }]
]);
let localUserId = "gm";
let stored = null;
const sets = [];
let injector = null;

globalThis.game = {
  users,
  get user() { return users.get(localUserId); },
  settings: {
    get: () => stored,
    async set(namespace, key, value) {
      sets.push({ namespace, key, relayed: injector?.relayed ?? false });
      stored = structuredClone(value);
      return value;
    }
  }
};

const { AuthorityService, authorityService: defaultAuthorityService } = await import("../scripts/core/authority-service.js");
const { createAuthorityScope } = await import("../scripts/runtime/authority-boundary.js");
const {
  TradeRuntimeRepository, createDefaultTradeRuntime, tradeRuntimeRepository, sharedReservationLedger
} = await import("../scripts/trade/trade-runtime-repository.js");
const { SharedReservationLedger } = await import("../scripts/runtime/shared-reservation-ledger.js");
const { createAuthorityFaultInjector } = await import("./helpers/authority-fault-injection.mjs");

injector = createAuthorityFaultInjector({ users, lowerGMId: "a-gm" });
const service = new AuthorityService({ getUsers: () => users, getCurrentUser: () => users.get(localUserId) });
let uninstall = null;

class InjectingRepository extends TradeRuntimeRepository {
  constructor() { super(); this.afterMutator = null; }
  async mutate(target, mutator, options) {
    return super.mutate(target, async (draft, meta) => {
      const value = await mutator(draft, meta);
      const hook = this.afterMutator;
      if (hook) { this.afterMutator = null; hook(); }
      return value;
    }, options);
  }
}

const ACTOR = "Actor.a";
const ITEM = "Actor.a.Item.i";

function seed() {
  stored = createDefaultTradeRuntime();
  stored.revision = 3;
  for (const [id, state] of [["ground:t", "RESERVED"], ["ground:c", "COMMITTING"], ["ground:r", "RELEASED"]]) {
    stored.reservations[id] = {
      operationId: id, domain: "ground", actorUuid: ACTOR, itemUuid: ITEM, quantity: 1,
      state, fingerprint: `fp-${id}`, revision: 1, evidence: {}, createdAt: 1, updatedAt: 1
    };
  }
  return structuredClone(stored);
}

let realQuantityCalls = 0;
const realQuantity = async () => { realQuantityCalls += 1; return 10; };

// Entrypoints mutantes públicos del ledger (auditoría R3.1). `options` se
// fusiona con el contexto/scope de cada caso.
const ENTRYPOINTS = Object.freeze([
  ["reserve", (ledger, options) => ledger.reserve({
    operationId: "ground:new", domain: "ground", actorUuid: ACTOR, itemUuid: ITEM, quantity: 1
  }, { realQuantity, ...options })],
  ["mutateReservationSet", (ledger, options) => ledger.mutateReservationSet({
    mutationId: "m:set", mutationFingerprint: "f:set",
    operations: [{ type: "CREATE", operationId: "ground:set", domain: "ground", actorUuid: ACTOR, itemUuid: ITEM, quantity: 1 }]
  }, { realQuantity, ...options })],
  ["reacquireReservation", (ledger, options) => ledger.reacquireReservation({
    mutationId: "m:re", mutationFingerprint: "f:re", operationId: "ground:r", expectedRevision: 1, quantity: 1
  }, { realQuantity, ...options })],
  ["replaceReservation", (ledger, options) => ledger.replaceReservation({
    mutationId: "m:rp", mutationFingerprint: "f:rp", operationId: "ground:t", expectedRevision: 1, quantity: 2
  }, { realQuantity, ...options })],
  ["replaceReservationsBatch", (ledger, options) => ledger.replaceReservationsBatch({
    mutationId: "m:rb", mutationFingerprint: "f:rb", entries: [{ operationId: "ground:t", expectedRevision: 1, quantity: 2 }]
  }, { realQuantity, ...options })],
  ["quarantineResource", (ledger, options) => ledger.quarantineResource({
    actorUuid: ACTOR, itemUuid: ITEM, reason: "LEGACY_RESERVATION_CONFLICT", evidence: { k: 1 }
  }, options)],
  ["transition", (ledger, options) => ledger.transition("ground:t", "COMMITTING", options)],
  ["release", (ledger, options) => ledger.release("ground:t", options)],
  ["commit", (ledger, options) => ledger.commit("ground:c", options)],
  ["rollback", (ledger, options) => ledger.rollback("ground:c", options)],
  ["recoveryRequired", (ledger, options) => ledger.recoveryRequired("ground:t", options)]
]);

function guardedLedger(repository) {
  const ledger = new SharedReservationLedger({ repository, authority: service });
  const guardCalls = [];
  ledger.registerReservationGuard("qc4-probe", candidate => { guardCalls.push(candidate.type); });
  return { ledger, guardCalls };
}

test.beforeEach(() => {
  injector.reset();
  sets.length = 0;
  realQuantityCalls = 0;
  localUserId = "gm";
  service.resolvePrimaryGM();
  defaultAuthorityService.resolvePrimaryGM();
  uninstall = injector.install();
});
test.afterEach(() => { uninstall?.(); injector.restore(); });

for (const [name, call] of ENTRYPOINTS) {
  test(`Q-C4 N ${name}: sin contexto rechaza AUTHORITY_CONTEXT_REQUIRED antes de persistir (0 sets, sin efectos)`, async () => {
    const before = seed();
    const { ledger, guardCalls } = guardedLedger(new TradeRuntimeRepository());
    await assert.rejects(call(ledger, {}), error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED");
    assert.equal(sets.length, 0);
    assert.deepEqual(stored, before);
    assert.equal(realQuantityCalls, 0);
    assert.deepEqual(guardCalls, []);
  });

  test(`Q-C4 N ${name}: un objeto 'authority' que no es AuthorityScope ni el marcador legado Trade autorizan`, async () => {
    const before = seed();
    const { ledger } = guardedLedger(new TradeRuntimeRepository());
    await assert.rejects(
      call(ledger, { authority: { assert: () => true, context: { authorityUserId: "gm" } } }),
      error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED"
    );
    await assert.rejects(
      call(ledger, { legacyUnscopedWriter: "trade.session.persistRuntime" }),
      error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED"
    );
    assert.equal(sets.length, 0);
    assert.deepEqual(stored, before);
  });

  test(`Q-C4 N ${name}: ledger en memoria sin doble explícito también rechaza sin contexto`, async () => {
    const ledger = new SharedReservationLedger({ authority: service });
    const snapshot = { reservations: ledger.list(), quarantines: ledger.listResourceQuarantines() };
    await assert.rejects(call(ledger, {}), error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED");
    assert.deepEqual({ reservations: ledger.list(), quarantines: ledger.listResourceQuarantines() }, snapshot);
    assert.equal(realQuantityCalls, 0);
  });

  test(`Q-C4 S ${name}: contexto del escritor A caducado tras relevo A→B se rechaza sin escribir`, async () => {
    const before = seed();
    const { ledger } = guardedLedger(new TradeRuntimeRepository());
    const authorityContext = service.createWriteContext();
    injector.relay();
    service.resolvePrimaryGM();
    await assert.rejects(call(ledger, { authorityContext }), error => error.reasonCode === "AUTHORITY_CONTEXT_STALE");
    assert.equal(sets.length, 0);
    assert.deepEqual(stored, before);
  });

  test(`Q-C4 R ${name}: relevo A→B tras el mutator (traza Codex) se rechaza en la frontera, 0 sets tras el relevo`, async () => {
    const before = seed();
    const repository = new InjectingRepository();
    const { ledger } = guardedLedger(repository);
    const authorityContext = service.createWriteContext();
    repository.afterMutator = () => queueMicrotask(() => { injector.relay(); service.resolvePrimaryGM(); });
    await assert.rejects(call(ledger, { authorityContext }), error => error.reasonCode === "AUTHORITY_CONTEXT_STALE");
    assert.equal(injector.relayed, true);
    assert.deepEqual(sets.filter(entry => entry.relayed), []);
    assert.equal(sets.length, 0);
    assert.deepEqual(stored, before);
  });

  test(`Q-C4 V ${name}: contexto Primary válido persiste una vez`, async () => {
    seed();
    const { ledger } = guardedLedger(new TradeRuntimeRepository());
    await call(ledger, { authorityContext: service.createWriteContext() });
    assert.equal(sets.length, 1);
    assert.equal(stored.revision, 4);
  });
}

test("Q-C4 V AuthorityScope de un pase (recovery) válido persiste; con scope del pase caducado rechaza", async () => {
  seed();
  const ledger = new SharedReservationLedger({ repository: new TradeRuntimeRepository(), authority: service });
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  await ledger.transition("ground:t", "COMMITTING", { authority: scope });
  assert.equal(sets.length, 1);
  injector.relay();
  service.resolvePrimaryGM();
  await assert.rejects(ledger.commit("ground:t", { authority: scope }), error => error.reasonCode === "AUTHORITY_CONTEXT_STALE");
  assert.equal(sets.length, 1);
  assert.equal(stored.reservations["ground:t"].state, "COMMITTING");
});

test("Q-C4 doble aislado: isolatedTestDouble no transporta autorización a un repositorio de producción", async () => {
  const before = seed();
  const ledger = new SharedReservationLedger({ repository: new TradeRuntimeRepository(), isolatedTestDouble: true });
  await assert.rejects(ledger.transition("ground:t", "COMMITTING"), error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED");
  assert.equal(sets.length, 0);
  assert.deepEqual(stored, before);
});

test("Q-C4 doble aislado: sólo ledger + repositorio aislados explícitos conservan el contrato sin contexto (tests)", async () => {
  seed();
  const ledger = new SharedReservationLedger({
    repository: new TradeRuntimeRepository({ isolatedTestDouble: true }), isolatedTestDouble: true
  });
  const record = await ledger.transition("ground:t", "COMMITTING");
  assert.equal(record.state, "COMMITTING");
  assert.equal(sets.length, 1);
});

test("Q-C4 producción: singletons sin doble aislado; el ledger compartido rechaza sin contexto", async () => {
  const before = seed();
  assert.equal(tradeRuntimeRepository.isolatedTestDouble, false);
  assert.equal(sharedReservationLedger.isolatedTestDouble, false);
  sharedReservationLedger.setAuthorityService(service);
  try {
    for (const [, call] of ENTRYPOINTS) {
      await assert.rejects(call(sharedReservationLedger, {}), error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED");
    }
  } finally {
    sharedReservationLedger.setAuthorityService(null);
  }
  assert.equal(sets.length, 0);
  assert.deepEqual(stored, before);
});

test("Q-C4 auditoría: los entrypoints probados cubren todos los métodos mutantes públicos del ledger", () => {
  const mutating = Object.getOwnPropertyNames(SharedReservationLedger.prototype).filter(name => {
    if (name === "constructor") return false;
    const source = String(SharedReservationLedger.prototype[name]);
    return /#mutate\(|this\.(transition|mutateReservationSet|replaceReservationsBatch)\(/.test(source);
  }).sort();
  assert.deepEqual(mutating, ENTRYPOINTS.map(([name]) => name).sort());
});

const scriptsRoot = fileURLToPath(new URL("../scripts/", import.meta.url));
function listScripts(dir = scriptsRoot) {
  return readdirSync(dir).flatMap(entry => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? listScripts(path) : path.endsWith(".js") ? [path] : [];
  });
}

test("Q-C4 guardrail: isolatedTestDouble sólo se declara en los constructores del ledger y del repositorio", () => {
  const hits = listScripts().flatMap(path => {
    const source = readFileSync(path, "utf8");
    return /isolatedTestDouble\s*:\s*true/.test(source) ? [path] : [];
  });
  assert.deepEqual(hits, []);
});
