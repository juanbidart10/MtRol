// R6 autoridad — presentación de acciones pendientes bajo recovery.
// Sondas deterministas: `assertAuthority` inyectado que pasa a lanzar en un
// punto controlado (await suspendido) y verificación de que ninguna escritura
// (ChatMessage.create / update / persistPendingAction) se inicia después.
import test from "node:test";
import assert from "node:assert/strict";

let randomCounter = 0;
let messageCounter = 0;
const chatMessages = [];
const writes = [];
const uuidRegistry = new Map();
let fromUuidGate = null;
let combatUpdateGate = null;

const deepClone = value => value === undefined ? undefined : structuredClone(value);
globalThis.foundry = { utils: {
  randomID: () => `pa-auth-${++randomCounter}`,
  deepClone, duplicate: deepClone,
  escapeHTML: value => String(value ?? ""),
  mergeObject: (target, source) => Object.assign(target, source)
} };

const combat = {
  id: "combat-pa-auth",
  flags: {},
  async update(changes) {
    if (combatUpdateGate) await combatUpdateGate;
    writes.push({ kind: "combat.update" });
    this.flags.mtrol ??= {};
    this.flags.mtrol.runtime = deepClone(changes["flags.mtrol.runtime"]);
    return this;
  }
};
const gmUser = { id: "gm-pa-auth", isGM: true, active: true };
globalThis.game = {
  user: gmUser,
  users: Object.assign([gmUser], { get: id => (id === gmUser.id ? gmUser : null) }),
  socket: { on() {}, emit() {} },
  dice3d: null,
  combat,
  combats: new Map([[combat.id, combat]]),
  messages: {
    get: id => chatMessages.find(message => message.id === id) ?? null,
    get contents() { return chatMessages; }
  },
  mtrol: {}
};
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.Hooks = { on() {}, once() {}, callAll() {} };

function makeMessage(data) {
  const message = {
    id: `pa-auth-msg-${++messageCounter}`,
    ...data,
    failNextUpdate: null,
    async update(changes) {
      writes.push({ kind: "message.update", id: message.id });
      if (message.failNextUpdate) { const fail = message.failNextUpdate; message.failNextUpdate = null; fail(); }
      Object.assign(message, changes);
      return message;
    }
  };
  chatMessages.push(message);
  return message;
}
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor: actor?.id ?? null }),
  create: async data => { writes.push({ kind: "ChatMessage.create" }); return makeMessage(data); }
};
globalThis.fromUuid = async uuid => {
  if (fromUuidGate) await fromUuidGate;
  return uuidRegistry.get(uuid) ?? null;
};
uuidRegistry.set("Actor.src", { id: "src", name: "Fuente", items: { get: () => null } });

const actionModule = await import("../scripts/actions/action-engine.js");

class AuthorityLost extends Error {
  constructor() { super("Autoridad de recovery caducada."); this.code = "AUTHORITY_LOST"; }
}
function authority() {
  const state = { valid: true, calls: 0 };
  state.assertAuthority = () => { state.calls += 1; if (!state.valid) throw new AuthorityLost(); return true; };
  return state;
}
function deferred() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
function waiting(id, extra = {}) {
  return { id, combatId: combat.id, status: "waiting-defense", sourceActorUuid: "Actor.src",
    sourceItemName: "Golpe", allowedResponses: ["DODGE"], ...extra };
}
function reset() { writes.length = 0; fromUuidGate = null; combatUpdateGate = null; }
const runtimePending = id => combat.flags.mtrol?.runtime?.pendingActions?.[id] ?? null;

test("Codex P1-A exacto: pérdida de autoridad durante fromUuid ⇒ sin ChatMessage.create ni persistencia", async () => {
  reset();
  const auth = authority();
  const gate = deferred();
  fromUuidGate = gate.promise;
  const run = actionModule.recoverPendingActionPresentation(waiting("pa-codex"), combat,
    { assertAuthority: auth.assertAuthority });
  await flush();
  auth.valid = false; // cambia el Primary mientras fromUuid está suspendido
  gate.release();
  await assert.rejects(run, AuthorityLost);
  assert.deepEqual(writes, []);
  assert.equal(runtimePending("pa-codex"), null);
});

test("pérdida antes de actualizar ChatMessage ⇒ sin message.update", async () => {
  reset();
  const existing = makeMessage({ flags: { mtrol: { pendingActionId: "pa-upd", presentationType: "opposition-pending" } } });
  const auth = authority();
  const gate = deferred();
  const suspendedRoll = { formula: "1d10", total: 5, async render() { await gate.promise; return "<roll>"; } };
  const run = actionModule.recoverPendingActionPresentation(
    waiting("pa-upd", { pendingMessageId: existing.id, attackerRoll: { total: 5, rolls: [suspendedRoll] } }),
    { assertAuthority: auth.assertAuthority });
  await flush();
  auth.valid = false;
  gate.release();
  await assert.rejects(run, AuthorityLost);
  assert.deepEqual(writes, []);
});

test("pérdida durante persistPendingAction ⇒ escritura encolada bloqueada dentro de la cola", async () => {
  reset();
  const repo = actionModule.runtimeRepository ?? (await import("../scripts/runtime/runtime-foundation.js")).runtimeRepository;
  await repo.ensure(combat);
  writes.length = 0; // la inicialización del runtime no es parte de la sonda
  makeMessage({ flags: { mtrol: { pendingActionId: "pa-queue", presentationType: "opposition-pending" } } });
  const auth = authority();
  // Escritura previa (legítima, enviada antes del relevo) ocupa la cola.
  const gate = deferred();
  combatUpdateGate = gate.promise;
  const prior = repo.mutate(combat, draft => { draft.recovery ??= {}; });
  await flush();
  const run = actionModule.recoverPendingActionPresentation(
    waiting("pa-queue", { pendingMessageId: "pa-auth-msg-stale" }), combat,
    { assertAuthority: auth.assertAuthority });
  await flush();
  auth.valid = false; // relevo mientras persistPendingAction espera en cola
  combatUpdateGate = null;
  gate.release();
  await prior;
  await assert.rejects(run, AuthorityLost);
  assert.equal(writes.filter(entry => entry.kind === "combat.update").length, 1, "sólo la escritura previa");
  assert.equal(runtimePending("pa-queue"), null);
});

test("fallo posterior a la pérdida de autoridad no se traga ni habilita nuevas escrituras", async () => {
  reset();
  const auth = authority();
  const card = makeMessage({ flags: { mtrol: { pendingActionId: "pa-fail", presentationType: "opposition-pending" } } });
  // La actualización fue enviada con autoridad vigente; el servidor falla tras el relevo.
  card.failNextUpdate = () => { auth.valid = false; throw new Error("socket timeout"); };
  const pending = { ...waiting("pa-fail"), status: "resolved", pendingMessageId: card.id, resolutionMessageId: null,
    result: { success: true, attackerTotal: 5, defenderTotal: 3 },
    reactionMovement: { status: "available", allowance: 1 } };
  await assert.rejects(actionModule.recoverPendingActionPresentation(pending, combat,
    { assertAuthority: auth.assertAuthority }), AuthorityLost);
  assert.deepEqual(writes.map(entry => entry.kind), ["message.update"], "sólo la escritura enviada antes del relevo");
  assert.equal(runtimePending("pa-fail"), null);
});

test("flujo legítimo sin contexto de recovery: recrea la card y persiste como antes", async () => {
  reset();
  await actionModule.recoverPendingActionPresentation(waiting("pa-legit"));
  assert.deepEqual(writes.map(entry => entry.kind), ["ChatMessage.create", "combat.update"]);
  assert.equal(runtimePending("pa-legit")?.pendingMessageId, chatMessages.at(-1).id);
});

test("recovery con autoridad vigente: mismo resultado y valida antes de cada escritura", async () => {
  reset();
  const auth = authority();
  await actionModule.recoverPendingActionPresentation(waiting("pa-valid"), combat,
    { assertAuthority: auth.assertAuthority });
  assert.deepEqual(writes.map(entry => entry.kind), ["ChatMessage.create", "combat.update"]);
  assert.equal(runtimePending("pa-valid")?.pendingMessageId, chatMessages.at(-1).id);
  assert.ok(auth.calls >= 3, `assertAuthority invocado ${auth.calls} veces`);
});

test("autoridad ya caducada al entrar ⇒ ninguna escritura", async () => {
  reset();
  const auth = authority();
  auth.valid = false;
  await assert.rejects(actionModule.recoverPendingActionPresentation(waiting("pa-entry"), combat,
    { assertAuthority: auth.assertAuthority }), AuthorityLost);
  assert.deepEqual(writes, []);
});

test("relevo con pase caducado en vuelo: el nuevo Primary no hereda su rechazo y recupera la card", async () => {
  reset();
  const stale = authority();
  const fresh = authority();
  const gate = deferred();
  fromUuidGate = gate.promise;
  const pending = waiting("pa-relay");
  const oldPass = actionModule.recoverPendingActionPresentation(pending, combat, { assertAuthority: stale.assertAuthority });
  await flush();
  stale.valid = false;
  const newPass = actionModule.recoverPendingActionPresentation(pending, combat, { assertAuthority: fresh.assertAuthority });
  fromUuidGate = null;
  gate.release();
  await assert.rejects(oldPass, AuthorityLost);
  await newPass;
  assert.deepEqual(writes.map(entry => entry.kind), ["ChatMessage.create", "combat.update"]);
  assert.equal(runtimePending("pa-relay")?.pendingMessageId, chatMessages.at(-1).id);
});
