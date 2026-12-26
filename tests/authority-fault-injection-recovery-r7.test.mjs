// R7 (A6) — Fault injection de autoridad en las rutas de recovery de DND-01.
// Relevo REAL de Primary (se activa "a-gm", de id menor) durante esperas
// asincrónicas relevantes. El helper registra cada escritura iniciada en una
// frontera autoritativa antes y después del relevo. Garantías verificadas:
// cero escrituras nuevas desde un contexto caducado en rutas protegidas,
// evidencia previa persistida, recuperación posterior por el Primary vigente
// sin efectos duplicados, G0 intacto (excepción registrada) y operaciones
// ordinarias sin contexto intactas. No se promete cancelar escrituras ya
// enviadas a Foundry ni CAS distribuido.
import test from "node:test";
import assert from "node:assert/strict";

class UserCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
}
const users = new UserCollection([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }],
  ["owner", { id: "owner", isGM: false, active: true }]
]);
globalThis.foundry = { utils: {
  deepClone: value => value === undefined ? undefined : structuredClone(value),
  randomID: () => `r7a6-${Math.random().toString(36).slice(2)}`
} };
globalThis.game = { user: users.get("gm"), users, actors: [], scenes: [], combat: null, combats: new Map() };
globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };
globalThis.Hooks = { on() {}, callAll() {} };
globalThis.fromUuid = async () => null;

const { createAuthorityFaultInjector } = await import("./helpers/authority-fault-injection.mjs");
const { createAuthorityScope, authoritativeWrite } = await import("../scripts/runtime/authority-boundary.js");
const { authorityService } = await import("../scripts/core/authority-service.js");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { ReceiptStore, encodeReceiptKey } = await import("../scripts/runtime/receipt-store.js");
const { ActorRuntimeRepository } = await import("../scripts/runtime/actor-runtime-repository.js");
const { RuntimeRepository } = await import("../scripts/runtime/runtime-repository.js");
const { RecoveryCoordinator } = await import("../scripts/runtime/recovery-coordinator.js");
const { GroundSceneReceiptRepository, createGroundReceiptScope } = await import("../scripts/ground/ground-receipt-scope.js");
const { recoverGroundDropTransaction } = await import("../scripts/runtime/ground-commands.js");
const equipment = await import("../scripts/items/equipment-engine.js");

const injector = createAuthorityFaultInjector({ users, lowerGMId: "a-gm" });
let uninstall = null;
test.beforeEach(() => { injector.reset(); game.user = users.get("gm"); uninstall = injector.install(); });
test.afterEach(() => { uninstall?.(); equipment.resetEquipmentAuthorityForTests(); });

const isAuthorityError = error => error?.name === "AuthorityBoundaryError";
const tick = () => new Promise(resolve => setImmediate(resolve));
function gate() { let open; const promise = new Promise(resolve => { open = resolve; }); return { promise, open }; }
function passScope({ onAssert = null } = {}) {
  const service = {
    validateWriteContext(context) { onAssert?.(); return authorityService.validateWriteContext(context); }
  };
  return createAuthorityScope(authorityService.createWriteContext(), { service, origin: "recovery" });
}
// El nuevo Primary es este mismo proceso tras el relevo (game.user = "a-gm").
function becomeNewPrimary() { game.user = users.get("a-gm"); return createAuthorityScope(authorityService.createWriteContext()); }

let counter = 0;
function makeActor({ slots = {}, items = [] } = {}) {
  counter += 1;
  const list = [];
  list.get = id => list.find(item => item.id === id) ?? null;
  const actor = {
    id: `r7a6-${counter}`, uuid: `Actor.r7a6-${counter}`, documentName: "Actor", type: "personaje",
    flags: {}, writes: [], items: list, hooks: {},
    system: { equipamiento: { cabeza: "", cuello: "", hombros: "", brazos: "", pecho: "", piernas: "", pies: "", manoIzq: "", manoDer: "", extra: "", ...slots } },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) {
      this.writes.push(`flag:${key}`);
      (this.flags[scope] ??= {})[key] = structuredClone(value);
      await this.hooks.afterFlag?.(key, value);
      return this;
    },
    async update(changes) {
      this.writes.push("actor:update");
      for (const [path, value] of Object.entries(changes)) {
        if (path.startsWith("system.equipamiento.")) this.system.equipamiento[path.slice(20)] = value;
      }
      return this;
    },
    async updateEmbeddedDocuments(_type, updates) {
      this.writes.push("actor:items");
      for (const update of updates) {
        const item = list.get(update._id);
        if (item && Object.hasOwn(update, "system.equipado")) item.system.equipado = update["system.equipado"];
      }
      await this.hooks.afterItems?.(updates);
      return updates;
    }
  };
  for (const spec of items) {
    list.push({ id: spec.id, uuid: `${actor.uuid}.Item.${spec.id}`, name: spec.id, type: "objeto", parent: actor,
      system: { slot: spec.slot ?? "manoIzq", equipable: true, equipado: spec.equipado ?? false, cantidad: 1, peso: 1 } });
  }
  return actor;
}

function seedActorReceipt(actor, receipt) {
  actor.flags.mtrol ??= {};
  actor.flags.mtrol.transactionRuntime ??= { schemaVersion: 1, revision: 1, receipts: {} };
  actor.flags.mtrol.transactionRuntime.receipts[encodeReceiptKey(receipt.transactionId)] = structuredClone(receipt);
}
const actorReceipt = (actor, id) => actor.flags.mtrol?.transactionRuntime?.receipts?.[encodeReceiptKey(id)] ?? null;

function makeCoordinator() {
  const actorRepository = new ActorRuntimeRepository();
  const actorReceiptStore = new ReceiptStore({ repository: actorRepository });
  const runtimeRepository = new RuntimeRepository();
  const combatReceiptStore = new ReceiptStore({ repository: runtimeRepository });
  const coordinator = new TransactionCoordinator({ combatReceiptStore, actorReceiptStore, authority: authorityService });
  return { coordinator, actorRepository, actorReceiptStore, runtimeRepository, combatReceiptStore };
}

// ------------------------------------------------------------- TC / receipts

test("R7 TC: reconcile resolved:true tras el relevo no completa; el Primary vigente completa sin duplicar", async () => {
  const { coordinator } = makeCoordinator();
  const actor = makeActor();
  seedActorReceipt(actor, { transactionId: "tc-1", command: "orb.test", status: "applying", checkpoints: {} });
  let effects = 0;
  const reconcile = async (receipt, recovery) => {
    assert.ok(recovery.authority, "el reconcile recibe el AuthorityScope");
    if (!receipt.checkpoints?.effect) {
      await authoritativeWrite(recovery.authority, "test:domain-effect", async () => { effects += 1; });
      await recovery.checkpoint("effect", { applied: true });
    }
    if (!injector.relayed && game.user.id === "gm") injector.relay();
    return { resolved: true, result: { ok: true, effects } };
  };
  const options = { transactionId: "tc-1", command: "orb.test", apply: async () => { throw new Error("sin apply"); }, reconcile };
  await assert.rejects(coordinator.execute({ actor }, { ...options, authority: passScope() }), isAuthorityError);
  assert.equal(actorReceipt(actor, "tc-1").status, "applying", "receipt intacto para el Primary vigente");
  assert.ok(actorReceipt(actor, "tc-1").checkpoints.effect, "evidencia previa al relevo persistida");
  assert.deepEqual(injector.startedAfterRelay(), [], "cero escrituras nuevas tras el relevo");
  assert.ok(injector.startedBeforeRelay().some(entry => entry.label === "test:domain-effect"));
  assert.ok(injector.startedBeforeRelay().some(entry => /^receipt:/.test(entry.label)), "la escritura del receipt cruza la frontera");
  assert.ok(injector.rejected().length >= 1, "el intento posterior se rechaza en la frontera");

  const result = await coordinator.execute({ actor }, { ...options, authority: becomeNewPrimary() });
  assert.equal(result.effects, 1);
  assert.equal(effects, 1, "sin efecto duplicado");
  assert.equal(actorReceipt(actor, "tc-1").status, "completed");
});

test("R7 TC: reconcile resolved:false tras el relevo no escribe recovery-required", async () => {
  const { coordinator } = makeCoordinator();
  const actor = makeActor();
  seedActorReceipt(actor, { transactionId: "tc-2", command: "orb.test", status: "applying", checkpoints: {} });
  const writesBefore = actor.writes.length;
  await assert.rejects(coordinator.execute({ actor }, {
    transactionId: "tc-2", command: "orb.test", authority: passScope(),
    apply: async () => { throw new Error("sin apply"); },
    reconcile: async () => { injector.relay(); return { resolved: false }; }
  }), isAuthorityError);
  assert.equal(actor.writes.length, writesBefore);
  assert.equal(actorReceipt(actor, "tc-2").status, "applying");
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.ok(injector.rejected().some(entry => /^receipt:/.test(entry.label)));
});

test("R7 cola: una escritura encolada antes del relevo se valida dentro de la cola", async () => {
  const actorRepository = new ActorRuntimeRepository();
  const actor = makeActor();
  const scope = passScope();
  const blocker = gate();
  const first = actorRepository.mutate(actor, async draft => { await blocker.promise; draft.receipts.a = { status: "completed" }; }, scope.guarded);
  const queued = actorRepository.mutate(actor, draft => { draft.receipts.b = { status: "completed" }; }, scope.guarded);
  await tick();
  injector.relay();
  blocker.open();
  await assert.rejects(first, isAuthorityError);
  await assert.rejects(queued, isAuthorityError);
  assert.deepEqual(actor.writes, []);
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.equal(injector.rejected().length, 2, "ambas escrituras rechazadas en la frontera, dentro de la cola");
});

test("R7 G0: la marca de la propia operación viva interrumpida queda como excepción documentada", async () => {
  const { coordinator } = makeCoordinator();
  const actor = makeActor();
  await assert.rejects(coordinator.execute({ actor }, {
    transactionId: "g0-1", command: "orb.test", authority: passScope(),
    apply: async ({ checkpoint }) => { await checkpoint("effect-sent", {}); injector.relay(); throw new Error("ACK perdido"); }
  }));
  assert.equal(actorReceipt(actor, "g0-1").status, "recovery-required", "G0 intacto");
  assert.ok(injector.log.some(entry => entry.label === "receipt:g0-live-interrupted" && entry.origin === "exception"));
  assert.deepEqual(injector.startedAfterRelay(), [], "la excepción no cuenta como escritura protegida");
});

test("R7 ordinaria: TC sin contexto conserva el contrato previo (sin probe ni rechazo)", async () => {
  const { coordinator } = makeCoordinator();
  const actor = makeActor();
  const result = await coordinator.execute({ actor }, { transactionId: "plain-1", command: "orb.test", apply: async () => ({ ok: true }) });
  assert.deepEqual(result, { ok: true });
  assert.equal(actorReceipt(actor, "plain-1").status, "completed");
  assert.deepEqual(injector.rejected(), []);
  await assert.rejects(authoritativeWrite(null, "test:no-scope", async () => {}), error => error?.reasonCode === "WRITE_CONTEXT_MISSING");
});

// --------------------------------------------------------- Recovery de combate

test("R7 recovery combate: el scope del pase llega a la presentación; nada se escribe tras el relevo", async () => {
  const runtimeRepository = new RuntimeRepository();
  const recovery = new RecoveryCoordinator({ repository: runtimeRepository, receiptStore: new ReceiptStore({ repository: runtimeRepository }) });
  const combat = {
    id: "r7a6-combat", writes: 0,
    flags: { mtrol: { runtime: { schemaVersion: 1, revision: 1, pendingActions: {
      pa1: { id: "pa1", status: "recovery-required" }
    }, receipts: {}, recovery: {}, authority: {} } } },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async update(changes) { this.writes += 1; this.flags.mtrol.runtime = structuredClone(changes["flags.mtrol.runtime"]); return this; }
  };
  const scope = passScope();
  let seen = null;
  recovery.configure({ recoverPresentation: async (_pa, _combat, options) => { seen = options; injector.relay(); } });
  const result = await recovery.recover(combat, { authority: scope });
  assert.equal(seen?.authority, scope, "la presentación recibe el AuthorityScope del pase");
  assert.equal(typeof seen?.assertAuthority, "function");
  assert.equal(result.authorityLost, true);
  assert.equal(combat.writes, 1, "sólo la mutación previa al relevo");
  assert.deepEqual(combat.flags.mtrol.runtime.recovery.notifiedPendingActionIds ?? [], []);
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.ok(injector.startedBeforeRelay().some(entry => /^runtime:/.test(entry.label)));
});

// ------------------------------------------------------- Equipamiento (Actor)

test("R7 equipamiento: el reconciliador usa el scope del pase; el relevo tras los flags no completa; el Primary vigente cierra sin duplicar", async () => {
  const { coordinator, actorReceiptStore } = makeCoordinator();
  equipment.configureEquipmentAuthorityForTests({ transactionCoordinator: coordinator, reservationLedger: null });
  const recovery = new RecoveryCoordinator({ repository: new RuntimeRepository(), receiptStore: actorReceiptStore, actorReceiptStore });
  recovery.registerActorReconciler(equipment.EQUIPMENT_COMMAND,
    (actor, id, options) => equipment.recoverEquipmentTransaction(actor, id, options));
  const actor = makeActor({ slots: { manoIzq: "it1" }, items: [{ id: "it1" }] });
  seedActorReceipt(actor, { transactionId: "eq-1", command: equipment.EQUIPMENT_COMMAND, status: "applying", itemId: "it1", checkpoints: { "equipment-planned": { itemId: "it1" } } });
  let passAsserts = 0;
  const scope = passScope({ onAssert: () => { passAsserts += 1; } });
  actor.hooks.afterItems = () => injector.relay();
  const result = await recovery.recoverActorTransactions([actor], { authority: scope });
  assert.equal(result.authorityLost, true);
  assert.ok(passAsserts > 1, "las fronteras internas validan con el scope del pase");
  assert.equal(actor.items.get("it1").system.equipado, true, "la escritura iniciada antes del relevo no se cancela");
  assert.notEqual(actorReceipt(actor, "eq-1").status, "completed");
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.ok(injector.startedBeforeRelay().some(entry => entry.label === "equipment:item-flags"));

  actor.hooks.afterItems = null;
  const itemWrites = actor.writes.filter(write => write === "actor:items").length;
  const next = await recovery.recoverActorTransactions([actor], { authority: becomeNewPrimary() });
  assert.deepEqual(next.completedIds, ["eq-1"]);
  assert.equal(actorReceipt(actor, "eq-1").status, "completed");
  assert.equal(actor.writes.filter(write => write === "actor:items").length, itemWrites, "sin re-aplicar flags");
});

// ---------------------------------------------------------------- Ground drop

function makeScene(id) {
  return {
    id, flags: {}, writes: 0,
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { this.writes += 1; (this.flags[scope] ??= {})[key] = structuredClone(value); return this; }
  };
}

function groundFixture(sceneId) {
  const scene = makeScene(sceneId);
  const repository = new GroundSceneReceiptRepository({ resolveScene: () => scene });
  const store = new ReceiptStore({ repository });
  const coordinator = new TransactionCoordinator({ combatReceiptStore: store, authority: authorityService });
  scene.flags.mtrol = { groundCommandReceipts: { schemaVersion: 1, revision: 1, sceneId, receipts: {
    [encodeReceiptKey("gd-1")]: { transactionId: "gd-1", command: "ground.drop", status: "applying", prepared: {}, checkpoints: {} }
  } } };
  const dependencies = { transactionCoordinator: coordinator, createReceiptTarget: id => createGroundReceiptScope(id, { repository }) };
  return { scene, repository, dependencies, receipt: () => scene.flags.mtrol.groundCommandReceipts.receipts[encodeReceiptKey("gd-1")] };
}

test("R7 ground drop: el scope del pase llega al reconciliador y la escritura encolada no persiste tras el relevo", async () => {
  const fx = groundFixture("r7a6-scene");
  const recovery = new RecoveryCoordinator({ repository: new RuntimeRepository(), receiptStore: new ReceiptStore({ repository: new RuntimeRepository() }) });
  const scope = passScope();
  let received = null;
  const blocker = gate();
  const occupying = fx.repository.mutate(fx.scene.id, async () => { await blocker.promise; });
  const pass = recovery.recoverGroundTransactions([fx.scene], {
    authority: scope,
    readRuntime: scene => fx.repository.read(scene.id),
    recoverTransaction: (sceneId, id, options) => { received = options; return recoverGroundDropTransaction(sceneId, id, fx.dependencies, options); }
  });
  await tick();
  injector.relay(); // la transición recovery-required ya espera en la cola de la Scene
  blocker.open();
  await occupying;
  const result = await pass;
  assert.equal(received?.authority, scope);
  assert.equal(result.authorityLost, true);
  assert.equal(fx.receipt().status, "applying", "sin recovery-required desde el contexto caducado");
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.ok(injector.rejected().some(entry => /^receipt:/.test(entry.label)));
});

test("R7 ground drop: con autoridad vigente el recovery persiste la evidencia (operación legítima)", async () => {
  const fx = groundFixture("r7a6-scene-ok");
  await assert.rejects(recoverGroundDropTransaction(fx.scene.id, "gd-1", fx.dependencies, { authority: passScope() }),
    error => error?.reasonCode === "RECOVERY_REQUIRED");
  assert.equal(fx.receipt().status, "recovery-required");
  assert.ok(injector.startedBeforeRelay().some(entry => /^receipt:/.test(entry.label)));
  assert.deepEqual(injector.rejected(), []);
});
