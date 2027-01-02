// LEDGER-AUTH-01 — la reserva compartida sólo se persiste si quien escribe
// sigue siendo el Primary GM en el instante de `game.settings.set`.
// El relevo se inyecta cuando el mutator ya terminó: después de la última
// comprobación previa del ledger y antes de la escritura.
// Límite: exclusión local con dobles; sin CAS ni fencing servidor.
import test from "node:test";
import assert from "node:assert/strict";

const users = new Map();
let local = "b-gm";
let stored = null;
let writes = [];
globalThis.game = {
  users,
  get user() { return users.get(local); },
  settings: {
    get: () => stored,
    async set(_namespace, _key, value) {
      writes.push(local);
      stored = structuredClone(value);
    }
  }
};

const { AuthorityService } = await import("../scripts/core/authority-service.js");
const { SharedReservationLedger } = await import("../scripts/runtime/shared-reservation-ledger.js");
const { TradeRuntimeRepository, sharedReservationLedger } = await import("../scripts/trade/trade-runtime-repository.js");

const ACTOR = "Actor.a";
const ITEM = "Actor.a.Item.i";
const realQuantity = async () => 1;
const relevo = () => { users.get("a-gm").active = true; };

class Repo extends TradeRuntimeRepository {
  afterMutator = null;
  mutate(target, mutator, options) {
    return super.mutate(target, async (draft, meta) => {
      const value = await mutator(draft, meta);
      this.afterMutator?.();
      return value;
    }, options);
  }
}

function fixture() {
  users.clear();
  users.set("a-gm", { id: "a-gm", isGM: true, active: false });
  users.set("b-gm", { id: "b-gm", isGM: true, active: true });
  users.set("c-gm", { id: "c-gm", isGM: true, active: true });
  local = "b-gm"; stored = null; writes = [];
  const authority = new AuthorityService();
  const repository = new Repo();
  const ledger = new SharedReservationLedger({ repository, authority });
  return { authority, repository, ledger, context: () => authority.createWriteContext() };
}

const create = (id = "op") => ({ type: "CREATE", operationId: id, domain: "ground", actorUuid: ACTOR, itemUuid: ITEM, quantity: 1 });
const set = (ledger, operations, options, id = "m") => ledger.mutateReservationSet(
  { mutationId: id, mutationFingerprint: id, operations }, { realQuantity, ...options });
const seed = async f => { await set(f.ledger, [create()], { authorityContext: f.context() }, "seed"); writes = []; };
const to = (f, state) => f.ledger.transition("op", state, { authorityContext: f.context() });

const OPERATIONS = {
  reserve: { run: (f, o) => f.ledger.reserve(create(), { realQuantity, ...o }) },
  "mutateReservationSet CREATE": { run: (f, o) => set(f.ledger, [create()], o) },
  "mutateReservationSet TRANSITION": { before: seed, run: (f, o) => set(f.ledger, [{ type: "TRANSITION", operationId: "op", expectedRevision: 0, state: "COMMITTING" }], o) },
  replaceReservation: { before: seed, run: (f, o) => f.ledger.replaceReservation({ mutationId: "r", mutationFingerprint: "r", operationId: "op", expectedRevision: 0, quantity: 1 }, { realQuantity, ...o }) },
  replaceReservationsBatch: { before: seed, run: (f, o) => f.ledger.replaceReservationsBatch({ mutationId: "r", mutationFingerprint: "r", entries: [{ operationId: "op", expectedRevision: 0, quantity: 1 }] }, { realQuantity, ...o }) },
  reacquireReservation: { before: async f => { await seed(f); await to(f, "RELEASED"); }, run: (f, o) => f.ledger.reacquireReservation({ mutationId: "q", mutationFingerprint: "q", operationId: "op", expectedRevision: 1, quantity: 1 }, { realQuantity, ...o }) },
  release: { before: seed, run: (f, o) => f.ledger.release("op", o) },
  commit: { before: async f => { await seed(f); await to(f, "COMMITTING"); }, run: (f, o) => f.ledger.commit("op", o) },
  rollback: { before: async f => { await seed(f); await to(f, "COMMITTING"); }, run: (f, o) => f.ledger.rollback("op", o) },
  recoveryRequired: { before: seed, run: (f, o) => f.ledger.recoveryRequired("op", o) },
  quarantineResource: { run: (f, o) => f.ledger.quarantineResource({ actorUuid: ACTOR, itemUuid: ITEM, reason: "LEGACY_RESERVATION_CONFLICT" }, o) }
};

for (const [name, { before, run }] of Object.entries(OPERATIONS)) {
  test(`${name}: con autoridad vigente escribe una vez`, async () => {
    const f = fixture(); await before?.(f); writes = [];
    await run(f, { authorityContext: f.context() });
    assert.deepEqual(writes, ["b-gm"]);
  });

  test(`${name}: relevo justo antes de escribir → cero escrituras y memoria intacta`, async () => {
    const f = fixture(); await before?.(f); writes = [];
    const disk = structuredClone(stored);
    const memory = f.ledger.list();
    const authorityContext = f.context();
    f.repository.afterMutator = relevo;
    await assert.rejects(run(f, { authorityContext }), { reasonCode: "AUTHORITY_CONTEXT_STALE" });
    assert.deepEqual(writes, []);
    assert.deepEqual(stored, disk);
    assert.deepEqual(f.ledger.list(), memory);
  });

  test(`${name}: sin contexto de autoridad se rechaza antes de escribir`, async () => {
    const f = fixture(); await before?.(f); writes = [];
    await assert.rejects(run(f, {}), { reasonCode: "AUTHORITY_CONTEXT_REQUIRED" });
    assert.deepEqual(writes, []);
  });

  test(`${name}: un GM que no es el Primary no escribe con el contexto del Primary`, async () => {
    const f = fixture(); await before?.(f); writes = [];
    const authorityContext = f.context();
    local = "c-gm";
    await assert.rejects(run(f, { authorityContext }), { reasonCode: "NOT_PRIMARY_GM" });
    assert.deepEqual(writes, []);
  });
}

test("relevo A→B→A: un contexto anterior no vuelve a valer", async () => {
  const f = fixture(); const authorityContext = f.context();
  f.repository.afterMutator = () => { relevo(); f.authority.observeAuthority(); users.get("a-gm").active = false; };
  await assert.rejects(set(f.ledger, [create()], { authorityContext }), { reasonCode: "AUTHORITY_CONTEXT_STALE" });
  assert.deepEqual(writes, []);
});

test("una mutación en cola pierde la autoridad mientras espera", async () => {
  const f = fixture(); const authorityContext = f.context();
  let calls = 0;
  f.repository.afterMutator = () => { if (++calls === 2) relevo(); };
  const first = set(f.ledger, [create()], { authorityContext });
  const second = f.ledger.release("op", { authorityContext });
  await first;
  await assert.rejects(second, { reasonCode: "AUTHORITY_CONTEXT_STALE" });
  assert.deepEqual(writes, ["b-gm"]);
  assert.equal(stored.reservations.op.state, "RESERVED");
});

test("el nuevo Primary reserva después del rechazo y la cola no queda trabada", async () => {
  const f = fixture(); const authorityContext = f.context();
  f.repository.afterMutator = relevo;
  await assert.rejects(set(f.ledger, [create()], { authorityContext }));
  f.repository.afterMutator = null;
  local = "a-gm";
  await set(f.ledger, [create("nuevo")], { authorityContext: f.context() });
  assert.deepEqual(writes, ["a-gm"]);
  assert.deepEqual(Object.keys(stored.reservations), ["nuevo"]);
});

test("un ledger persistente sin servicio configurado usa el servicio por defecto, no omite el control", async () => {
  const f = fixture();
  const ledger = new SharedReservationLedger({ repository: f.repository });
  await assert.rejects(ledger.reserve(create(), {
    realQuantity, authorityContext: { authorityUserId: "a-gm", generation: "1:a-gm" }
  }), { reasonCode: "AUTHORITY_CONTEXT_STALE" });
  assert.deepEqual(writes, []);
});

test("la instancia compartida de producción exige contexto", async () => {
  fixture();
  await assert.rejects(sharedReservationLedger.reserve(create(), { realQuantity }), { reasonCode: "AUTHORITY_CONTEXT_REQUIRED" });
  assert.deepEqual(writes, []);
});
