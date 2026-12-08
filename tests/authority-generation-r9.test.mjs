// R9 (A6) — Generación de autoridad monotónica y observación centralizada.
// Cada transición observada del Primary abre una época nueva que nunca
// retrocede: los scopes emitidos antes de un relevo observado no vuelven a
// validar aunque la primacía regrese (A→B→A, A→sin GM→A). La observación no
// depende de crear o validar contextos durante B. La presencia ordinaria
// (jugadores, GMs secundarios) no abre época.
import test from "node:test";
import assert from "node:assert/strict";

class UserCollection extends Map { [Symbol.iterator]() { return this.values(); } }
const users = new UserCollection([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }],
  ["z-gm", { id: "z-gm", isGM: true, active: false }],
  ["owner", { id: "owner", isGM: false, active: true }]
]);
globalThis.foundry = { utils: { deepClone: v => (v === undefined ? undefined : structuredClone(v)), randomID: () => "r9" } };
globalThis.game = { user: users.get("gm"), users, actors: [], scenes: [], combat: null, combats: new Map() };
globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };
globalThis.Hooks = { on() {}, callAll() {} };

const { AuthorityService } = await import("../scripts/core/authority-service.js");
const { authorityService } = await import("../scripts/core/authority-service.js");
const { createAuthorityScope, authoritativeWrite } = await import("../scripts/runtime/authority-boundary.js");
const { createAuthorityFaultInjector } = await import("./helpers/authority-fault-injection.mjs");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { ReceiptStore, encodeReceiptKey } = await import("../scripts/runtime/receipt-store.js");
const { ActorRuntimeRepository } = await import("../scripts/runtime/actor-runtime-repository.js");
const { RuntimeRepository } = await import("../scripts/runtime/runtime-repository.js");

const isStale = error => error?.name === "AuthorityBoundaryError" && error?.reasonCode === "AUTHORITY_CONTEXT_STALE";
const set = (id, active) => { users.get(id).active = active; };
function reset() { set("a-gm", false); set("gm", true); set("z-gm", false); game.user = users.get("gm"); }
const fresh = () => new AuthorityService({ getUsers: () => users, getCurrentUser: () => game.user });

test("R9-1 A→B→A observado sólo por observeAuthority (hook) ⇒ el scope de A no vuelve a validar; cero escrituras", async () => {
  reset();
  const service = fresh();
  const scope = createAuthorityScope(service.createWriteContext(), { service });
  set("a-gm", true); service.observeAuthority();   // B observado (evento), nadie crea ni valida
  set("a-gm", false); service.observeAuthority();  // regreso a A
  let writes = 0;
  await assert.rejects(authoritativeWrite(scope, "r9:aba", async () => { writes += 1; }), isStale);
  assert.equal(writes, 0);
  const next = createAuthorityScope(service.createWriteContext(), { service });
  await authoritativeWrite(next, "r9:aba-new", async () => { writes += 1; });
  assert.equal(writes, 1, "contexto nuevo válido");
});

test("R9-2 A→sin GM→A ⇒ el scope previo caduca para siempre", async () => {
  reset();
  const service = fresh();
  const context = service.createWriteContext();
  set("gm", false); assert.equal(service.observeAuthority().primary, null);
  set("gm", true); service.observeAuthority();
  assert.throws(() => service.validateWriteContext(context), isStale);
  assert.throws(() => service.validateWriteContext(context), isStale, "monotónico: no revalida después");
});

test("R9-3 eventos repetidos sin relevo y presencia ordinaria no abren época ni caducan scopes", () => {
  reset();
  const service = fresh();
  const context = service.createWriteContext();
  const epoch = service.authorityEpoch;
  for (let i = 0; i < 5; i += 1) service.observeAuthority();
  set("z-gm", true); service.observeAuthority();      // GM secundario entra
  set("owner", false); service.observeAuthority();    // jugador sale
  set("z-gm", false); set("owner", true); service.observeAuthority();
  assert.equal(service.authorityEpoch, epoch, "sin transición de Primary");
  assert.doesNotThrow(() => service.validateWriteContext(context));
});

test("R9-4 la época es monotónica a través de varios relevos", () => {
  reset();
  const service = fresh();
  const seen = [service.authorityEpoch];
  for (const [id, active] of [["a-gm", true], ["a-gm", false], ["gm", false], ["gm", true], ["a-gm", true]]) {
    set(id, active); seen.push(service.observeAuthority().epoch);
  }
  for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i] > seen[i - 1], `época ${seen[i]} > ${seen[i - 1]}`);
});

// Pase suspendido durante un A→B→A completo: el reconcile en vuelo no escribe;
// el pase nuevo del Primary vigente recupera sin duplicar.
function makeActor() {
  return { id: "r9a", uuid: "Actor.r9a", documentName: "Actor", flags: {}, writes: [],
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { this.writes.push(key); (this.flags[scope] ??= {})[key] = structuredClone(value); return this; } };
}
const receiptOf = (actor, id) => actor.flags.mtrol?.transactionRuntime?.receipts?.[encodeReceiptKey(id)] ?? null;

test("R9-5 pase suspendido durante A→B→A: contexto antiguo cero escrituras; contexto nuevo recupera sin duplicar", async () => {
  reset();
  const injector = createAuthorityFaultInjector({ users, lowerGMId: "a-gm" });
  const uninstall = injector.install();
  try {
    const actor = makeActor();
    actor.flags.mtrol = { transactionRuntime: { schemaVersion: 1, revision: 1, receipts: {
      [encodeReceiptKey("r9-tx")]: { transactionId: "r9-tx", command: "orb.test", status: "applying", checkpoints: {} } } } };
    const store = new ReceiptStore({ repository: new ActorRuntimeRepository() });
    const coordinator = new TransactionCoordinator({ combatReceiptStore: new ReceiptStore({ repository: new RuntimeRepository() }),
      actorReceiptStore: store, authority: authorityService });
    let effects = 0;
    let release;
    const suspended = new Promise(resolve => { release = resolve; });
    const options = (reconcileGate) => ({
      transactionId: "r9-tx", command: "orb.test", apply: async () => { throw new Error("sin apply"); },
      reconcile: async (receipt, recovery) => {
        if (reconcileGate) await reconcileGate;
        await authoritativeWrite(recovery.authority, "r9:effect", async () => { effects += 1; });
        return { resolved: true, result: { ok: true } };
      }
    });
    const stale = createAuthorityScope(authorityService.createWriteContext());
    const running = coordinator.execute({ actor }, { ...options(suspended), authority: stale });
    await new Promise(resolve => setImmediate(resolve));
    set("a-gm", true); authorityService.observeAuthority();    // relevo observado (hook)
    set("a-gm", false); authorityService.observeAuthority();   // A vuelve antes de reanudar
    injector.log.push({ label: "<relay>", phase: "relay" });
    const relayIndex = injector.log.length;
    release();
    await assert.rejects(running, isStale);
    assert.equal(effects, 0, "cero efectos desde el contexto antiguo");
    assert.deepEqual(injector.log.slice(relayIndex).filter(entry => entry.phase === "start"), [], "cero escrituras tras el relevo");
    assert.equal(receiptOf(actor, "r9-tx").status, "applying", "receipt intacto");
    const recovered = await coordinator.execute({ actor }, { ...options(null), authority: createAuthorityScope(authorityService.createWriteContext()) });
    assert.deepEqual(recovered, { ok: true });
    assert.equal(effects, 1, "sin duplicado");
    assert.equal(receiptOf(actor, "r9-tx").status, "completed");
  } finally { uninstall(); }
});

test("R9-6 guardrail: la observación es inmediata en el hook y separada de la programación del recovery", async () => {
  const { readFileSync } = await import("node:fs");
  const ready = readFileSync(new URL("../scripts/core/ready.js", import.meta.url), "utf8");
  const body = ready.slice(ready.indexOf("function evaluateAuthorityChange()"), ready.indexOf("function installRuntimeRecoveryHooks()"));
  const observe = body.indexOf("authorityService.observeAuthority()");
  const schedule = body.indexOf("if (authorityEvaluationScheduled) return;");
  assert.ok(observe > -1 && schedule > -1 && observe < schedule, "observar antes de consolidar");
  const service = readFileSync(new URL("../scripts/core/authority-service.js", import.meta.url), "utf8");
  for (const fn of ["resolvePrimaryGM()", "createWriteContext()", "validateWriteContext(context)"]) {
    const start = service.indexOf(`  ${fn} {`);
    assert.ok(start > -1 && service.slice(start, start + 400).includes("this.observeAuthority()"), `${fn} usa la observación central`);
  }
});
