// LEDGER-AUTH-01 (opción A) — regresión Ground sobre el ledger persistente.
//
// Flujo real `ground.drop` (W4 CREATE, W9 RESERVED→COMMITTING, W19 commit) y
// recovery (`recoverGroundTransaction`, PR #20) con ledger respaldado por
// `TradeRuntimeRepository` y `game.settings` falso. El relevo se inyecta justo
// después de que el mutator del ledger devuelve (tras su última guarda y antes
// de `settings.set`). Fixture derivada de `ground-drop-canary-g3a.test.mjs`.
// Límite: ventana lógica con dobles; sin CAS ni fencing servidor.
import test from "node:test";
import assert from "node:assert/strict";

const users = new Map([
  ["a-gm", { id: "a-gm", isGM: true, active: false, viewedScene: "scene-a" }],
  ["gm", { id: "gm", isGM: true, active: true, viewedScene: "scene-a" }],
  ["owner", { id: "owner", isGM: false, active: true, viewedScene: "scene-a" }]
]);
let stored = null;
const sets = [];
let injector = null;
globalThis.game = {
  users,
  get user() { return users.get("gm"); },
  settings: {
    get: () => stored,
    async set(_namespace, _key, value) {
      sets.push({ relayed: injector?.relayed ?? false, value: structuredClone(value) });
      stored = structuredClone(value);
      return value;
    }
  }
};

const { AuthorityService } = await import("../scripts/core/authority-service.js");
const { createAuthorityScope } = await import("../scripts/runtime/authority-boundary.js");
const { CommandRegistry } = await import("../scripts/runtime/command-registry.js");
const { ReceiptStore } = await import("../scripts/runtime/receipt-store.js");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { SharedReservationLedger } = await import("../scripts/runtime/shared-reservation-ledger.js");
const { TradeRuntimeRepository, createDefaultTradeRuntime } = await import("../scripts/trade/trade-runtime-repository.js");
const {
  GROUND_AUTHORITY_FLAG, GROUND_PUBLIC_FLAG, GroundPersistencePrimitive, GroundSceneFlagStorage
} = await import("../scripts/ground/ground-repository.js");
const { GroundSceneReceiptRepository, createGroundReceiptScope } = await import("../scripts/ground/ground-receipt-scope.js");
const { GroundLifecycleService } = await import("../scripts/ground/ground-lifecycle-service.js");
const { GROUND_COMMAND, recoverGroundTransaction, registerGroundCommands } = await import("../scripts/runtime/ground-commands.js");
const { createAuthorityFaultInjector } = await import("./helpers/authority-fault-injection.mjs");

injector = createAuthorityFaultInjector({ users, lowerGMId: "a-gm" });
const realAuthority = new AuthorityService({ getUsers: () => users, getCurrentUser: () => users.get("gm") });
let uninstall = null;

const GROUND_ID = "ground:world-one:GLedgerAuthGround00000001";
const ACTOR_UUID = "Actor.source";
const ITEM_UUID = `${ACTOR_UUID}.Item.source-item`;
const clone = value => structuredClone(value);

class FakeScene {
  constructor(id = "scene-a") { this.id = id; this.flags = {}; }
  getFlag(scope, key) { return this.flags[scope]?.[key] ?? null; }
  async setFlag(scope, key, value) { this.flags[scope] ??= {}; this.flags[scope][key] = clone(value); return this; }
}

class InjectingRepository extends TradeRuntimeRepository {
  constructor() { super(); this.afterMutator = null; }
  async mutate(target, mutator, options) {
    return super.mutate(target, async (draft, meta) => {
      const value = await mutator(draft, meta);
      this.afterMutator?.(draft, meta);
      return value;
    }, options);
  }
}

function makeActor() {
  const actor = {
    id: "source", uuid: ACTOR_UUID, documentName: "Actor", type: "personaje", isToken: false,
    system: { equipamiento: {} }, items: new Map(), ownership: { owner: 3 }, itemMutationCalls: 0,
    testUserPermission(user, level) { return level === "OWNER" && user?.id === "owner"; },
    updateEmbeddedDocuments() { throw new Error("source mutation forbidden"); },
    async deleteEmbeddedDocuments(documentName, ids) {
      this.itemMutationCalls += 1;
      if (documentName !== "Item") throw new Error("unexpected embedded document type");
      for (const itemId of ids) this.items.delete(itemId);
      return ids;
    }
  };
  const item = {
    id: "source-item", _id: "source-item", uuid: ITEM_UUID, documentName: "Item", name: "Espada",
    type: "objeto", img: "items/sword.webp", parent: actor,
    system: { cantidad: 1, equipado: false, slot: "" }, flags: {}, effects: [],
    update() { throw new Error("source update forbidden"); },
    delete() { throw new Error("source delete forbidden"); },
    toObject() { return clone({ _id: this.id, name: this.name, type: this.type, img: this.img, system: this.system, flags: this.flags, effects: this.effects }); }
  };
  actor.items.set(item.id, item);
  return { actor, item };
}

function fixture({ afterPending = null } = {}) {
  const scene = new FakeScene();
  const scenes = new Map([[scene.id, scene]]);
  const { actor, item } = makeActor();
  const documents = new Map([[actor.uuid, actor], [item.uuid, item]]);
  const authorityService = {
    resolveUser: id => users.get(id),
    isPrimaryGM: () => realAuthority.isPrimaryGM(),
    getCurrentUser: () => realAuthority.getCurrentUser(),
    createWriteContext: () => realAuthority.createWriteContext(),
    validateWriteContext: context => realAuthority.validateWriteContext(context),
    resolvePrimaryGM: () => realAuthority.resolvePrimaryGM(),
    assertActorOwnership(candidate, userId) {
      const user = users.get(userId);
      if (user?.isGM || candidate.testUserPermission(user, "OWNER")) return true;
      throw Object.assign(new Error("not owner"), { reasonCode: "ACTOR_NOT_OWNED" });
    }
  };
  const resolveScene = id => scenes.get(id) ?? null;
  const repository = new GroundPersistencePrimitive({
    publicStorage: new GroundSceneFlagStorage({ flagKey: GROUND_PUBLIC_FLAG, recordKind: "public", resolveScene }),
    authorityStorage: new GroundSceneFlagStorage({ flagKey: GROUND_AUTHORITY_FLAG, recordKind: "authority", resolveScene })
  });
  const receiptRepository = new GroundSceneReceiptRepository({ resolveScene });
  const receiptStore = new ReceiptStore({ repository: receiptRepository });
  const registry = new CommandRegistry({ receiptStore, observability: null });
  const transactionCoordinator = new TransactionCoordinator({ combatReceiptStore: receiptStore, authority: authorityService });
  const ledgerRepository = new InjectingRepository();
  const reservationLedger = new SharedReservationLedger({ repository: ledgerRepository, authority: authorityService });
  const lifecycleFor = assertAuthority => new GroundLifecycleService({ repository, idFactory: () => GROUND_ID, assertAuthority });
  const createLifecycle = assertAuthority => {
    const lifecycle = lifecycleFor(assertAuthority);
    return {
      createPendingGround: async input => { const pair = await lifecycle.createPendingGround(input); afterPending?.(); return pair; },
      activateGround: (...args) => lifecycle.activateGround(...args),
      updateGroundPublicState: (...args) => lifecycle.updateGroundPublicState(...args),
      markRecoveryRequired: (...args) => lifecycle.markRecoveryRequired(...args),
      tombstoneGround: (...args) => lifecycle.tombstoneGround(...args)
    };
  };
  const dependencies = {
    authorityService, repository, resolveScene,
    resolveUuid: uuid => {
      const document = documents.get(uuid) ?? null;
      if (document?.documentName === "Item" && document.parent?.items?.get?.(document.id) !== document) return Promise.resolve(null);
      return Promise.resolve(document);
    },
    createReceiptTarget: sceneId => createGroundReceiptScope(sceneId, { repository: receiptRepository }),
    transactionCoordinator, reservationLedger,
    createGroundId: () => GROUND_ID, createLifecycle,
    now: () => 1700000000000,
    logger: { warn() {}, error() {}, info() {} }
  };
  registerGroundCommands(registry, dependencies);
  return { scene, actor, item, repository, registry, receiptStore, dependencies, ledgerRepository, reservationLedger, authorityService };
}

const envelope = transactionId => ({
  command: GROUND_COMMAND.DROP,
  transactionId,
  payload: { sourceActorUuid: ACTOR_UUID, sourceItemUuid: ITEM_UUID, sceneId: "scene-a", position: { x: 10, y: 20 } }
});
const context = () => ({ requestingUserId: "owner", isPrimaryGM: true });

function relayWhen(fx, predicate) {
  fx.ledgerRepository.afterMutator = draft => {
    if (!predicate(draft)) return;
    fx.ledgerRepository.afterMutator = null;
    queueMicrotask(() => { injector.relay(); realAuthority.resolvePrimaryGM(); });
  };
}
const stateOf = id => stored?.reservations?.[id]?.state ?? null;
function successorCoordinator(fx) {
  return new TransactionCoordinator({ combatReceiptStore: fx.receiptStore, authority: fx.authorityService });
}
function handBackToGm() { injector.restore(); realAuthority.resolvePrimaryGM(); }

test.beforeEach(() => {
  injector.reset();
  realAuthority.resolvePrimaryGM();
  sets.length = 0;
  stored = createDefaultTradeRuntime();
  uninstall = injector.install();
});
test.afterEach(() => { uninstall?.(); injector.restore(); });

test("GL-C control: flujo completo sin relevo con W4, W9 y W19 en orden, una escritura cada una", async () => {
  const fx = fixture();
  const result = await fx.registry.dispatch(envelope("gl-c"), context());
  assert.equal(result.lifecycle, "ACTIVE");
  assert.deepEqual(sets.map(entry => entry.value.reservations["ground:gl-c"]?.state), ["RESERVED", "COMMITTING", "COMMITTED"]);
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.deepEqual(injector.startedAfterRelay(), []);
});

test("GL-1 (W9) relevo tras la guarda de transition(COMMITTING): sin escritura ni delete tras el relevo; el sucesor recupera sin duplicar", async () => {
  const fx = fixture();
  relayWhen(fx, draft => draft.reservations["ground:gl-1"]?.state === "COMMITTING");
  await assert.rejects(fx.registry.dispatch(envelope("gl-1"), context()));
  assert.equal(injector.relayed, true);
  assert.deepEqual(sets.filter(entry => entry.relayed), []);
  assert.equal(stateOf("ground:gl-1"), "RESERVED");
  assert.equal(fx.actor.items.has("source-item"), true);
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.notEqual(fx.receiptStore.get(fx.scene, "gl-1")?.status, "completed");

  handBackToGm();
  const recovered = await recoverGroundTransaction("scene-a", "gl-1", { ...fx.dependencies, transactionCoordinator: successorCoordinator(fx) });
  assert.equal(recovered.lifecycle, "ACTIVE");
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.equal(stateOf("ground:gl-1"), "COMMITTED");
});

test("GL-2 (W19) relevo tras la guarda de commit: durable COMMITTING, receipt no completed; el sucesor confirma idempotente", async () => {
  const fx = fixture();
  relayWhen(fx, draft => draft.reservations["ground:gl-2"]?.state === "COMMITTED");
  await assert.rejects(fx.registry.dispatch(envelope("gl-2"), context()));
  assert.equal(injector.relayed, true);
  assert.deepEqual(sets.filter(entry => entry.relayed), []);
  assert.equal(stateOf("ground:gl-2"), "COMMITTING");
  assert.notEqual(fx.receiptStore.get(fx.scene, "gl-2")?.status, "completed");
  assert.equal(fx.actor.itemMutationCalls, 1);

  handBackToGm();
  const recovered = await recoverGroundTransaction("scene-a", "gl-2", { ...fx.dependencies, transactionCoordinator: successorCoordinator(fx) });
  assert.equal(recovered.lifecycle, "ACTIVE");
  assert.equal(fx.actor.itemMutationCalls, 1);
  assert.equal(stateOf("ground:gl-2"), "COMMITTED");
});

test("GL-3 (W4) relevo tras la guarda del CREATE: sin reserva durable y sin efectos sobre el source", async () => {
  const fx = fixture();
  relayWhen(fx, draft => Boolean(draft.reservations["ground:gl-3"]));
  await assert.rejects(fx.registry.dispatch(envelope("gl-3"), context()));
  assert.equal(injector.relayed, true);
  assert.deepEqual(sets.filter(entry => entry.relayed), []);
  assert.equal(stored.reservations["ground:gl-3"], undefined);
  assert.equal(fx.actor.items.has("source-item"), true);
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.notEqual(fx.receiptStore.get(fx.scene, "gl-3")?.status, "completed");
});

test("GL-4 recoverGroundTransaction (PR #20) con el scope del pase: relevo en transition COMMITTING no escribe tras el relevo", async () => {
  let loseAuthority = false;
  const fx = fixture({ afterPending: () => { if (loseAuthority) { loseAuthority = false; injector.relay(); realAuthority.resolvePrimaryGM(); } } });
  loseAuthority = true;
  await assert.rejects(fx.registry.dispatch(envelope("gl-4"), context()), error => error.reasonCode === "AUTHORITY_CONTEXT_STALE");
  assert.equal(stateOf("ground:gl-4"), "RESERVED");
  assert.equal(fx.actor.items.has("source-item"), true);

  handBackToGm();
  injector.reset();
  sets.length = 0;
  const scope = createAuthorityScope(realAuthority.createWriteContext(), { service: realAuthority });
  relayWhen(fx, draft => draft.reservations["ground:gl-4"]?.state === "COMMITTING");
  await assert.rejects(recoverGroundTransaction("scene-a", "gl-4", {
    ...fx.dependencies, transactionCoordinator: successorCoordinator(fx)
  }, { authority: scope, command: GROUND_COMMAND.DROP }));
  assert.equal(injector.relayed, true);
  assert.deepEqual(sets.filter(entry => entry.relayed), []);
  assert.equal(stateOf("ground:gl-4"), "RESERVED");
  assert.equal(fx.actor.items.has("source-item"), true);
  assert.equal(fx.actor.itemMutationCalls, 0);
  assert.deepEqual(injector.startedAfterRelay(), []);
});
