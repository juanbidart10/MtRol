// LEDGER-AUTH-01 (opción A) — frontera de autoridad del ledger compartido.
//
// Reproduce la traza de Codex (B-P1-01, QA Wave 3 §Secuencia 3):
//   [["guard","A"],["relay","B"],["set","B","COMMITTING"],"AUTHORITY_CONTEXT_STALE"]
// La guarda del mutator del ledger pasa, el relevo ocurre en el `await` que
// separa el mutator de la persistencia, y `TradeRuntimeRepository.write` llama
// a `game.settings.set` sin revalidar. Tras la corrección, la escritura cruza
// `persistAtBoundary("tradeRuntime:settings.set")` en el mismo tramo síncrono
// que `settings.set`, de modo que el relevo se rechaza.
//
// Inyección: un repositorio de prueba (subclase de TradeRuntimeRepository, sin
// tocar `write`) encola `relay()` como microtask justo después de que el
// mutator del ledger devuelve, es decir, después de su última guarda y antes de
// la persistencia efectiva. Límite: ventana lógica con dobles; sin CAS ni
// fencing servidor (no se reclama).
import test from "node:test";
import assert from "node:assert/strict";

const users = new Map([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }],
  ["z-gm", { id: "z-gm", isGM: true, active: true }],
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
      const reservations = value?.reservations ?? {};
      sets.push({ namespace, key, relayed: injector?.relayed ?? false, value: structuredClone(value) });
      injector?.log.push({ label: "<settings.set>", phase: "set", afterRelay: injector.relayed, reservations });
      stored = structuredClone(value);
      return value;
    }
  }
};

const { AuthorityService, authorityService: defaultAuthorityService } = await import("../scripts/core/authority-service.js");
const { createAuthorityScope, isAuthorityLoss } = await import("../scripts/runtime/authority-boundary.js");
const { TradeRuntimeRepository, createDefaultTradeRuntime } = await import("../scripts/trade/trade-runtime-repository.js");
const { SharedReservationLedger } = await import("../scripts/runtime/shared-reservation-ledger.js");
const { createRecoveryExtensionRegistry } = await import("../scripts/runtime/recovery-extensions.js");
const { createAuthorityFaultInjector } = await import("./helpers/authority-fault-injection.mjs");

injector = createAuthorityFaultInjector({ users, lowerGMId: "a-gm" });
const service = new AuthorityService({ getUsers: () => users, getCurrentUser: () => users.get(localUserId) });
let uninstall = null;

class InjectingRepository extends TradeRuntimeRepository {
  constructor() {
    super();
    this.afterMutator = null;
    this.mutateOptions = [];
  }

  async mutate(target, mutator, options) {
    this.mutateOptions.push(options);
    return super.mutate(target, async (draft, meta) => {
      const value = await mutator(draft, meta);
      const hook = this.afterMutator;
      if (hook) hook(draft, meta);
      return value;
    }, options);
  }
}

const ACTOR = "Actor.a";
const ITEM = "Actor.a.Item.i";

function seed(reservations = {}) {
  stored = createDefaultTradeRuntime();
  stored.revision = 3;
  for (const [id, state] of Object.entries(reservations)) {
    stored.reservations[id] = {
      operationId: id, domain: "ground", actorUuid: ACTOR, itemUuid: ITEM, quantity: 1,
      state, fingerprint: `fp-${id}`, revision: 1, evidence: {}, createdAt: 1, updatedAt: 1
    };
  }
}

function relayAfterMutator(repository, predicate = () => true) {
  repository.afterMutator = (draft, meta) => {
    if (!predicate(draft, meta)) return;
    repository.afterMutator = null;
    queueMicrotask(() => {
      injector.relay();
      service.resolvePrimaryGM();
    });
  };
}

function setsAfterRelay() { return sets.filter(entry => entry.relayed); }
function boundaryRejected() { return injector.rejected().filter(entry => entry.label === "tradeRuntime:settings.set"); }

function createInput(operationId = "ground:new", overrides = {}) {
  return {
    mutationId: `mutation:${operationId}`,
    mutationFingerprint: `fp:${operationId}`,
    operations: [{
      type: "CREATE", operationId, domain: "ground", actorUuid: ACTOR, itemUuid: ITEM,
      quantity: 1, fingerprint: `fp-${operationId}`, ...overrides
    }]
  };
}

test.beforeEach(() => {
  injector.reset();
  sets.length = 0;
  localUserId = "gm";
  service.resolvePrimaryGM();
  defaultAuthorityService.resolvePrimaryGM();
  uninstall = injector.install();
});
test.afterEach(() => { uninstall?.(); injector.restore(); });

test("LA-1 transition COMMITTED: el relevo tras la guarda no persiste y se rechaza AUTHORITY_CONTEXT_STALE", async () => {
  seed({ "ground:t": "COMMITTING" });
  const repository = new InjectingRepository();
  const ledger = new SharedReservationLedger({ repository, authority: service });
  const authorityContext = service.createWriteContext();
  relayAfterMutator(repository, draft => draft.reservations["ground:t"]?.state === "COMMITTED");

  await assert.rejects(
    ledger.transition("ground:t", "COMMITTED", { authorityContext }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.equal(injector.relayed, true);
  assert.deepEqual(setsAfterRelay(), []);
  assert.equal(sets.length, 0);
  assert.equal(stored.reservations["ground:t"].state, "COMMITTING");
  assert.equal(stored.revision, 3);
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.equal(boundaryRejected().length, 1);
});

test("LA-1b traza de Codex: COMMITTING no se escribe después del relevo (guard → relay → sin set)", async () => {
  seed({ "ground:t": "RESERVED" });
  const repository = new InjectingRepository();
  const ledger = new SharedReservationLedger({ repository, authority: service });
  const authorityContext = service.createWriteContext();
  const trace = [];
  const realValidate = service.validateWriteContext.bind(service);
  let armed = true;
  service.validateWriteContext = context => {
    const result = realValidate(context);
    if (armed) {
      armed = false;
      trace.push(["guard", service.resolvePrimaryGM().id]);
      queueMicrotask(() => { injector.relay(); trace.push(["relay", service.resolvePrimaryGM().id]); });
    }
    return result;
  };
  try {
    await assert.rejects(ledger.transition("ground:t", "COMMITTING", { authorityContext }), isAuthorityLoss);
  } finally {
    delete service.validateWriteContext;
  }
  for (const entry of sets) trace.push(["set", service.resolvePrimaryGM().id, entry.value.reservations["ground:t"].state]);
  assert.deepEqual(trace, [["guard", "gm"], ["relay", "a-gm"]]);
  assert.equal(stored.reservations["ground:t"].state, "RESERVED");
  assert.throws(() => service.validateWriteContext(authorityContext), error => error.reasonCode === "AUTHORITY_CONTEXT_STALE");
});

test("LA-2 mutateReservationSet CREATE (patrón W4): relevo tras la guarda sin reserva durable ni mutationId", async () => {
  seed();
  const repository = new InjectingRepository();
  const ledger = new SharedReservationLedger({ repository, authority: service });
  const authorityContext = service.createWriteContext();
  relayAfterMutator(repository, draft => Boolean(draft.reservations["ground:new"]));

  await assert.rejects(
    ledger.mutateReservationSet(createInput(), { realQuantity: async () => 1, authorityContext }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.deepEqual(setsAfterRelay(), []);
  assert.equal(stored.reservations["ground:new"], undefined);
  assert.equal(stored.reservationMutations["mutation:ground:new"], undefined);
  assert.equal(boundaryRejected().length, 1);
});

test("LA-3 patrón Trade: tras el relevo el cliente local (ex Primary) acuña un contexto y se rechaza NOT_PRIMARY_GM", async () => {
  seed();
  const repository = new InjectingRepository();
  const ledger = new SharedReservationLedger({ repository, authority: service });
  injector.relay();
  const authorityContext = service.createWriteContext();
  assert.equal(authorityContext.authorityUserId, "a-gm");
  assert.equal(localUserId, "gm");

  await assert.rejects(
    ledger.mutateReservationSet(createInput("trade:late"), { realQuantity: async () => 1, authorityContext }),
    error => error.reasonCode === "NOT_PRIMARY_GM"
  );
  assert.equal(sets.length, 0);
  assert.equal(stored.reservations["trade:late"], undefined);
});

test("LA-3b (P2) cliente local no Primary con contexto firmado por el Primary: NOT_PRIMARY_GM y 0 escrituras", async () => {
  seed({ "ground:t": "RESERVED" });
  localUserId = "z-gm";
  const ledger = new SharedReservationLedger({ repository: new TradeRuntimeRepository(), authority: service });
  const authorityContext = service.createWriteContext();
  assert.equal(authorityContext.authorityUserId, "gm");

  await assert.rejects(
    ledger.transition("ground:t", "COMMITTING", { authorityContext }),
    error => error.reasonCode === "NOT_PRIMARY_GM"
  );
  assert.equal(sets.length, 0);
  assert.equal(stored.reservations["ground:t"].state, "RESERVED");
});

test("LA-4 (P3) TradeRuntimeRepository.mutate respeta writeGuard y authority: rechazo y 0 escrituras", async () => {
  seed();
  const repository = new TradeRuntimeRepository();
  const guardError = Object.assign(new Error("guard"), { reasonCode: "AUTHORITY_CONTEXT_STALE" });
  await assert.rejects(
    repository.mutate(repository.target, draft => { draft.recovery.lastResult = "x"; }, { writeGuard: () => { throw guardError; } }),
    error => error === guardError
  );
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  injector.relay();
  await assert.rejects(
    repository.mutate(repository.target, draft => { draft.recovery.lastResult = "y"; }, { authority: scope }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.equal(sets.length, 0);
  assert.equal(stored.recovery.lastResult, null);
});

test("LA-5 (P4) ledger con repositorio sin AuthorityService y contexto caducado: fallo cerrado con el servicio por defecto", async () => {
  seed({ "ground:t": "RESERVED" });
  const ledger = new SharedReservationLedger({ repository: new TradeRuntimeRepository() });
  const authorityContext = defaultAuthorityService.createWriteContext();
  injector.relay();
  defaultAuthorityService.resolvePrimaryGM();

  await assert.rejects(
    ledger.transition("ground:t", "COMMITTING", { authorityContext }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.equal(sets.length, 0);
  assert.equal(stored.reservations["ground:t"].state, "RESERVED");
});

test("LA-6 escritura con scope vigente emite probe start tradeRuntime:settings.set antes de settings.set", async () => {
  seed({ "ground:t": "RESERVED" });
  const ledger = new SharedReservationLedger({ repository: new TradeRuntimeRepository(), authority: service });
  await ledger.transition("ground:t", "COMMITTING", { authorityContext: service.createWriteContext() });

  const startIndex = injector.log.findIndex(entry => entry.label === "tradeRuntime:settings.set" && entry.phase === "start");
  const setIndex = injector.log.findIndex(entry => entry.phase === "set");
  assert.ok(startIndex >= 0, "falta el evento start de la frontera");
  assert.ok(setIndex > startIndex, "settings.set debe ocurrir después de la frontera");
  assert.equal(sets.length, 1);
  assert.equal(stored.reservations["ground:t"].state, "COMMITTING");
});

test("LA-7 adyacencia síncrona: un relevo encolado en la llamada de frontera no precede a settings.set", async () => {
  seed({ "ground:t": "RESERVED" });
  const repository = new InjectingRepository();
  const ledger = new SharedReservationLedger({ repository, authority: service });
  const authorityContext = service.createWriteContext();
  let armBoundary = false;
  let boundaryCalls = 0;
  const realValidate = service.validateWriteContext.bind(service);
  service.validateWriteContext = context => {
    const result = realValidate(context);
    if (armBoundary) {
      armBoundary = false;
      boundaryCalls += 1;
      queueMicrotask(() => injector.relay());
    }
    return result;
  };
  repository.afterMutator = () => { repository.afterMutator = null; armBoundary = true; };
  try {
    await ledger.transition("ground:t", "COMMITTING", { authorityContext });
  } finally {
    delete service.validateWriteContext;
  }
  assert.equal(boundaryCalls, 1, "la frontera debe revalidar después del mutator");
  assert.equal(sets.length, 1);
  assert.equal(sets[0].relayed, false);
  assert.equal(injector.relayed, true);
});

test("LA-8 A→B→A observado en microtasks: el contexto anterior queda caducado y no se escribe", async () => {
  seed({ "ground:t": "RESERVED" });
  const repository = new InjectingRepository();
  const ledger = new SharedReservationLedger({ repository, authority: service });
  const authorityContext = service.createWriteContext();
  repository.afterMutator = () => {
    repository.afterMutator = null;
    queueMicrotask(() => {
      injector.relay();
      service.resolvePrimaryGM();
      injector.restore();
      service.resolvePrimaryGM();
    });
  };
  await assert.rejects(
    ledger.transition("ground:t", "COMMITTING", { authorityContext }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.equal(service.resolvePrimaryGM().id, "gm");
  assert.equal(sets.length, 0);
  assert.equal(stored.reservations["ground:t"].state, "RESERVED");
});

test("LA-9 recovery: el ledger acepta { authority: AuthorityScope } del pase; relevo tras la guarda corta el pase", async () => {
  seed({ "ground:t": "RESERVED" });
  const repository = new InjectingRepository();
  const ledger = new SharedReservationLedger({ repository, authority: service });
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  relayAfterMutator(repository, draft => draft.reservations["ground:t"]?.state === "COMMITTING");
  let stepError = null;
  const registry = createRecoveryExtensionRegistry({ logger: null });
  registry.register("ledger-step", async authority => {
    try {
      return await ledger.transition("ground:t", "COMMITTING", { authority });
    } catch (error) {
      stepError = error;
      throw error;
    }
  });
  registry.register("after", async () => { throw new Error("no debe ejecutarse"); });

  const result = await registry.run(scope);
  assert.equal(result.authorityLost, true);
  assert.deepEqual(result.completed, []);
  assert.ok(isAuthorityLoss(stepError));
  assert.equal(repository.mutateOptions.at(-1)?.authority, scope);
  assert.deepEqual(setsAfterRelay(), []);
  assert.equal(stored.reservations["ground:t"].state, "RESERVED");
});

// Controles: verdes antes y después de la corrección.

test("LA-C1 relevo durante await realQuantity dentro del mutator: rechazo y 0 escrituras", async () => {
  seed();
  const ledger = new SharedReservationLedger({ repository: new TradeRuntimeRepository(), authority: service });
  const authorityContext = service.createWriteContext();
  await assert.rejects(
    ledger.mutateReservationSet(createInput(), {
      authorityContext,
      realQuantity: async () => { injector.relay(); await Promise.resolve(); return 1; }
    }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.equal(sets.length, 0);
});

test("LA-C2 sin relevo: una escritura, revision + 1 y estado correcto", async () => {
  seed({ "ground:t": "RESERVED" });
  const ledger = new SharedReservationLedger({ repository: new TradeRuntimeRepository(), authority: service });
  const record = await ledger.transition("ground:t", "COMMITTING", { authorityContext: service.createWriteContext() });
  assert.equal(record.state, "COMMITTING");
  assert.equal(sets.length, 1);
  assert.equal(sets[0].key, "tradeRuntime");
  assert.equal(sets[0].namespace, "mtrol");
  assert.equal(stored.revision, 4);
  assert.equal(stored.reservations["ground:t"].revision, 2);
});

test("LA-C3 conflicto de revisión inyectado re-ejecuta el mutator y termina con una sola escritura", async () => {
  seed({ "ground:t": "RESERVED" });
  const repository = new InjectingRepository();
  const ledger = new SharedReservationLedger({ repository, authority: service });
  let attempts = 0;
  repository.afterMutator = (_draft, meta) => {
    attempts = Math.max(attempts, meta.attempt + 1);
    if (meta.attempt === 0) stored = { ...structuredClone(stored), revision: stored.revision + 1 };
  };
  await ledger.transition("ground:t", "COMMITTING", { authorityContext: service.createWriteContext() });
  assert.equal(attempts, 2);
  assert.equal(sets.length, 1);
  assert.equal(stored.revision, 5);
  assert.equal(stored.reservations["ground:t"].state, "COMMITTING");
});

test("LA-C4 ledger en memoria: contexto vigente transiciona; relevo durante realQuantity rechaza", async () => {
  const ledger = new SharedReservationLedger({ authority: service });
  const authorityContext = service.createWriteContext();
  await ledger.mutateReservationSet(createInput("ground:mem"), { realQuantity: async () => 2, authorityContext });
  const committing = await ledger.transition("ground:mem", "COMMITTING", { authorityContext });
  assert.equal(committing.state, "COMMITTING");
  await assert.rejects(
    ledger.mutateReservationSet(createInput("ground:mem2"), {
      authorityContext,
      realQuantity: async () => { injector.relay(); await Promise.resolve(); return 2; }
    }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.equal(ledger.get("ground:mem2"), null);
  assert.equal(sets.length, 0);
});

// R3.1 (Q-C4, decisión de Dirección): P5 se divide. Las rutas del ledger
// sin contexto se rechazan antes de persistir; el contrato sin contexto sólo
// sobrevive en escritores Trade inventariados y en dobles aislados explícitos
// (tests/ledger-authority-qc4-r31.test.mjs, tests/ledger-auth-legacy-writers-r31.test.mjs).
test("LA-C5 llamada del ledger sin contexto se rechaza AUTHORITY_CONTEXT_REQUIRED sin escribir (P5 R3.1)", async () => {
  seed({ "ground:t": "RESERVED" });
  const ledger = new SharedReservationLedger({ repository: new TradeRuntimeRepository(), authority: service });
  await assert.rejects(ledger.transition("ground:t", "COMMITTING"), error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED");
  assert.equal(stored.reservations["ground:t"].state, "RESERVED");
  assert.equal(sets.length, 0);
  assert.equal(injector.log.filter(entry => entry.label === "tradeRuntime:settings.set").length, 0);
});
