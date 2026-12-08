// DND-01 R5 (Ola 1) — contrato de autoridad dinámica del RecoveryCoordinator y
// detección de relevo EFECTIVO de Primary. Este proceso es GM-B con el cableado
// real de ready.js (hooks, recovery de arranque y de relevo) y la instancia real
// de runtime-foundation (RecoveryCoordinator, repositorios, receipt stores).
// Las sondas Codex de QA R4 son las pruebas 1 (pérdida entre Actors) y 5/6
// (conexión ordinaria sin relevo). Nunca se invoca recoverActorTransactions
// directamente: todo entra por Hooks.callAll("userConnected") o readyMtrol().
import test from "node:test";
import assert from "node:assert/strict";

let randomCounter = 0;
globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source),
    randomID: () => `r5auth-${++randomCounter}`
  }
};
const warnings = [];
globalThis.ui = { notifications: { warn(m) { warnings.push(m); }, info() {}, error(m) { warnings.push(m); } } };

const hookHandlers = new Map();
globalThis.Hooks = {
  on(name, fn) { if (!hookHandlers.has(name)) hookHandlers.set(name, []); hookHandlers.get(name).push(fn); return hookHandlers.get(name).length; },
  once(name, fn) { return this.on(name, fn); },
  off() {},
  call(name, ...args) { for (const fn of hookHandlers.get(name) ?? []) if (fn(...args) === false) return false; return true; },
  callAll(name, ...args) { for (const fn of hookHandlers.get(name) ?? []) fn(...args); return true; }
};

const USERS = {
  gm: { id: "gm", isGM: true, active: false },   // GM-A (id menor: Primary cuando está activo)
  gm2: { id: "gm2", isGM: true, active: true },  // GM-B (este cliente)
  gm3: { id: "gm3", isGM: true, active: false }, // GM secundario
  owner: { id: "owner", isGM: false, active: true }
};
const users = Object.values(USERS);
users.get = id => users.find(user => user.id === id) ?? null;
const worldActors = [];
const scenes = [];
scenes.get = id => scenes.find(scene => scene.id === id) ?? null;
globalThis.game = {
  user: USERS.gm2, users, actors: worldActors, scenes, combat: null,
  system: { id: "mtrol" }, socket: { emit() {}, on() {} }
};
globalThis.fromUuid = async () => null;

const tick = () => new Promise(done => setImmediate(done));
const settle = async (ms = 40) => { const end = Date.now() + ms; do await tick(); while (Date.now() < end); };
const waitFor = async (predicate, ms = 2000) => { const end = Date.now() + ms; while (!predicate() && Date.now() < end) await tick(); await settle(); };

let actorCounter = 0;
function makeActor({ receipts: specs = [], world = true } = {}) {
  actorCounter += 1;
  const actor = {
    id: `r5-${actorCounter}`,
    uuid: `Actor.r5-${actorCounter}`,
    documentName: "Actor",
    type: "personaje",
    name: "R5",
    flags: {},
    writes: 0,
    onWrite: null,
    items: [],
    system: {},
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) {
      this.writes += 1;
      (this.flags[scope] ??= {})[key] = structuredClone(value);
      await this.onWrite?.(this.writes);
      return this;
    },
    async update() { this.writes += 1; return this; }
  };
  const receipts = {};
  for (const spec of specs) receipts[encodeReceiptKey(spec.transactionId)] = receipt(spec);
  actor.flags.mtrol = { transactionRuntime: { schemaVersion: 1, revision: 1, receipts } };
  if (world) worldActors.push(actor);
  return actor;
}

function receipt({ transactionId, command = "resource.mp-cost", status = "processing", result = null }) {
  const now = Date.now();
  return { transactionId, command, status, result, createdAt: now, updatedAt: now, checkpoints: {} };
}

const statusOf = (actor, transactionId) =>
  actor.flags.mtrol.transactionRuntime.receipts[encodeReceiptKey(transactionId)]?.status ?? null;

const { encodeReceiptKey } = await import("../scripts/runtime/receipt-store.js");
const { recoveryCoordinator, actorRuntimeRepository } = await import("../scripts/runtime/runtime-foundation.js");

// Instrumentación de pasadas de Actor: número de pasadas y solapamiento.
const passes = { count: 0, concurrent: 0, maxConcurrent: 0 };
const originalRecoverActors = recoveryCoordinator.recoverActorTransactions.bind(recoveryCoordinator);
recoveryCoordinator.recoverActorTransactions = async (...args) => {
  passes.count += 1;
  passes.concurrent += 1;
  passes.maxConcurrent = Math.max(passes.maxConcurrent, passes.concurrent);
  try { return await originalRecoverActors(...args); } finally { passes.concurrent -= 1; }
};

// Arranque: GM-B es Primary (GM-A ausente) y hay un receipt huérfano en un
// Actor sintético de Token (fuera de game.actors: las migraciones no lo tocan).
const startupActor = makeActor({ world: false, receipts: [{ transactionId: "startup-tx" }] });
scenes.push({ id: "scene-r5", flags: {}, tokens: [{ actor: startupActor }], getFlag() { return null; } });
let releaseStartup;
const startupGate = new Promise(done => { releaseStartup = done; });
startupActor.onWrite = () => startupGate;
const { readyMtrol } = await import("../scripts/core/ready.js");
const startup = readyMtrol();
await waitFor(() => startupActor.writes > 0);
// Eventos durante la pasada de arranque: un jugador entra y sale (sin relevo).
Hooks.callAll("userConnected", USERS.owner, false);
USERS.owner.active = false;
Hooks.callAll("userConnected", USERS.owner, true);
USERS.owner.active = true;
await settle();
const startupConcurrency = passes.maxConcurrent;
const startupPassesDuring = passes.count;
releaseStartup();
await startup;
await settle();
const startupResult = {
  status: statusOf(startupActor, "startup-tx"),
  passes: passes.count,
  passesDuring: startupPassesDuring,
  concurrency: startupConcurrency
};
scenes.length = 0;

function setActive(user, active) {
  user.active = active;
  Hooks.callAll("userConnected", user, active);
}

async function makeGmBPrimary() {
  if (USERS.gm.active) setActive(USERS.gm, false);
  await settle();
}

async function makeGmAPrimary() {
  if (!USERS.gm.active) setActive(USERS.gm, true);
  await settle();
}

test.beforeEach(async () => {
  worldActors.length = 0;
  warnings.length = 0;
  game.combat = null;
  actorRuntimeRepository.resetForTests();
  if (USERS.gm3.active) setActive(USERS.gm3, false);
  if (!USERS.owner.active) setActive(USERS.owner, true);
  await makeGmAPrimary(); // estado conocido: GM-A Primary, GM-B secundario
  passes.count = 0;
  passes.maxConcurrent = 0;
});

test("R5-10 recovery de arranque: GM-B Primary al iniciar reconcilia; eventos ordinarios no solapan", () => {
  assert.equal(startupResult.status, "recovery-required", "arranque marca el receipt huérfano");
  assert.equal(startupResult.concurrency, 1, "sin pasadas superpuestas durante el arranque");
  assert.equal(startupResult.passesDuring, 1, "conexión de jugador durante el arranque no lanza otra pasada");
  assert.equal(startupResult.passes, 1, "una sola pasada de Actor en el arranque");
});

test("R5-1 sonda Codex: GM-B pierde primacía tras el primer Actor → no escribe resource.mp-cost en el segundo", async () => {
  const first = makeActor({ receipts: [{ transactionId: "a-1" }] });
  const second = makeActor({ receipts: [{ transactionId: "b-1" }] });
  first.onWrite = () => { USERS.gm.active = true; }; // GM-A vuelve a ser Primary
  setActive(USERS.gm, false); // relevo real: GM-B adquiere primacía
  await waitFor(() => first.writes > 0);
  await settle();
  assert.equal(statusOf(first, "a-1"), "recovery-required", "escritura enviada con autoridad vigente");
  assert.equal(second.writes, 0, "ninguna escritura en el segundo Actor");
  assert.equal(statusOf(second, "b-1"), "processing", "la pérdida de autoridad no genera recovery-required");
  // El Primary siguiente (aquí GM-B tras un nuevo relevo) reconcilia lo pendiente.
  Hooks.callAll("userConnected", USERS.gm, true);
  await settle();
  setActive(USERS.gm, false);
  await waitFor(() => statusOf(second, "b-1") === "recovery-required");
  assert.equal(statusOf(second, "b-1"), "recovery-required");
});

test("R5-2 pérdida de autoridad entre dos receipts del mismo Actor", async () => {
  const actor = makeActor({ receipts: [
    { transactionId: "r-1", status: "applied", result: { ok: true } },
    { transactionId: "r-2" }
  ] });
  actor.onWrite = () => { USERS.gm.active = true; };
  setActive(USERS.gm, false);
  await waitFor(() => actor.writes > 0);
  await settle();
  assert.equal(actor.writes, 1, "solo la primera escritura");
  assert.equal(statusOf(actor, "r-1"), "completed");
  assert.equal(statusOf(actor, "r-2"), "processing");
});

test("R5-3 pérdida de autoridad mientras la escritura de recovery espera en la cola del Actor", async () => {
  const actor = makeActor({ receipts: [{ transactionId: "q-1", status: "applied", result: { ok: true } }] });
  let release;
  const gate = new Promise(done => { release = done; });
  // Operación legítima ya en curso (enviada antes de la pérdida): ocupa la cola.
  const legit = actorRuntimeRepository.mutate(actor, async draft => { await gate; draft.legit = true; });
  setActive(USERS.gm, false);
  await settle();
  assert.equal(actor.writes, 0, "la escritura de recovery está encolada");
  USERS.gm.active = true; // pérdida de autoridad con la escritura en cola
  release();
  await legit;
  await settle();
  assert.equal(actor.flags.mtrol.transactionRuntime.legit, true, "R5-11: la operación legítima en curso se conserva");
  assert.equal(actor.writes, 1, "solo la operación legítima persistió");
  assert.equal(statusOf(actor, "q-1"), "applied", "la escritura encolada de recovery no se aplicó");
});

test("R5-4 pérdida de autoridad entre pasos de recovery (combat → actor)", async () => {
  const actor = makeActor({ receipts: [{ transactionId: "s-1" }] });
  const combatReceipts = { [encodeReceiptKey("dmg-1")]: receipt({ transactionId: "dmg-1", command: "damage.apply" }) };
  const combat = {
    id: "combat-r5",
    flags: { mtrol: { runtime: { schemaVersion: 1, revision: 1, pendingActions: {}, receipts: combatReceipts } } },
    updates: 0,
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async update(changes) {
      this.updates += 1;
      for (const [path, value] of Object.entries(changes)) {
        if (path === "flags.mtrol.runtime") this.flags.mtrol.runtime = structuredClone(value);
      }
      USERS.gm.active = true; // la autoridad caduca tras la primera escritura de combate
      return this;
    }
  };
  game.combat = combat;
  setActive(USERS.gm, false);
  await waitFor(() => combat.updates > 0);
  await settle();
  game.combat = null;
  assert.equal(combat.updates, 1, "el paso de combate se detiene tras perder autoridad");
  assert.equal(actor.writes, 0, "el paso de Actor no escribe");
  assert.equal(statusOf(actor, "s-1"), "processing");
});

test("R5-5 sonda Codex: conexión/desconexión de Owner sin relevo no ejecuta recovery", async () => {
  await makeGmBPrimary();
  passes.count = 0;
  const actor = makeActor({ receipts: [{ transactionId: "o-1" }] });
  setActive(USERS.owner, false);
  await settle();
  setActive(USERS.owner, true);
  await settle();
  assert.equal(passes.count, 0, "sin pasada de recovery");
  assert.equal(actor.writes, 0);
  assert.equal(statusOf(actor, "o-1"), "processing");
  // Tampoco cuando GM-B es secundario.
  await makeGmAPrimary();
  passes.count = 0;
  setActive(USERS.owner, false);
  setActive(USERS.owner, true);
  await settle();
  assert.equal(passes.count, 0);
});

test("R5-6 conexión/desconexión de GM secundario sin cambio de autoridad no ejecuta recovery", async () => {
  await makeGmBPrimary();
  passes.count = 0;
  const actor = makeActor({ receipts: [{ transactionId: "g-1" }] });
  setActive(USERS.gm3, true);
  await settle();
  setActive(USERS.gm3, false);
  await settle();
  assert.equal(passes.count, 0, "gm3 no altera la primacía de GM-B");
  assert.equal(actor.writes, 0);
  // GM-B secundario: gm3 entra/sale sin cambiar al Primary GM-A.
  await makeGmAPrimary();
  passes.count = 0;
  setActive(USERS.gm3, true);
  setActive(USERS.gm3, false);
  await settle();
  assert.equal(passes.count, 0);
});

test("R5-7 cambio real de Primary vía userConnected ejecuta exactamente una pasada", async () => {
  const actor = makeActor({ receipts: [{ transactionId: "p-1", status: "applied", result: { ok: true } }] });
  setActive(USERS.gm, false);
  await waitFor(() => statusOf(actor, "p-1") === "completed");
  assert.equal(passes.count, 1);
  assert.equal(statusOf(actor, "p-1"), "completed");
});

test("R5-8 pérdida y recuperación rápida de primacía durante una pasada: se detiene y se re-ejecuta", async () => {
  const actor = makeActor({ receipts: [
    { transactionId: "f-1", status: "applied", result: { ok: true } },
    { transactionId: "f-2", status: "applied", result: { ok: true } }
  ] });
  let release;
  const gate = new Promise(done => { release = done; });
  actor.onWrite = writes => (writes === 1 ? gate : undefined);
  setActive(USERS.gm, false);
  await waitFor(() => actor.writes === 1);
  setActive(USERS.gm, true);   // GM-B pierde primacía
  await settle();
  setActive(USERS.gm, false);  // y la recupera
  await settle();
  release();
  await waitFor(() => statusOf(actor, "f-2") === "completed");
  assert.equal(statusOf(actor, "f-1"), "completed");
  assert.equal(statusOf(actor, "f-2"), "completed");
  assert.equal(passes.maxConcurrent, 1, "sin solapamiento");
  // Mismo tick: pérdida y recuperación sin cambio observable → sin pasada.
  passes.count = 0;
  USERS.gm.active = true; Hooks.callAll("userConnected", USERS.gm, true);
  USERS.gm.active = false; Hooks.callAll("userConnected", USERS.gm, false);
  await settle();
  assert.equal(passes.count, 0, "sin cambio efectivo de Primary");
});

test("R5-9 eventos repetidos de relevo: una pasada, sin solapamiento, idempotente", async () => {
  const actor = makeActor({ receipts: [{ transactionId: "e-1", status: "applied", result: { ok: true } }] });
  setActive(USERS.gm, false);
  Hooks.callAll("userConnected", USERS.gm, false);
  Hooks.callAll("updateUser", USERS.gm, { active: false });
  Hooks.callAll("userConnected", USERS.owner, true);
  await waitFor(() => statusOf(actor, "e-1") === "completed");
  const writes = actor.writes;
  Hooks.callAll("userConnected", USERS.gm, false);
  await settle();
  assert.equal(passes.count, 1, "una sola pasada por relevo");
  assert.equal(passes.maxConcurrent, 1);
  assert.equal(actor.writes, writes, "sin escrituras adicionales");
});

test("R5-11 GM secundario conecta durante la pasada: operación legítima conservada y pendientes completados", async () => {
  const actor = makeActor({ receipts: [
    { transactionId: "l-1", status: "applied", result: { ok: true } },
    { transactionId: "l-2", status: "applied", result: { ok: true } }
  ] });
  let release;
  const gate = new Promise(done => { release = done; });
  actor.onWrite = writes => (writes === 1 ? gate : undefined);
  setActive(USERS.gm, false);
  await waitFor(() => actor.writes === 1);
  setActive(USERS.gm3, true); // cambia la generación, no la primacía
  await settle();
  release();
  await waitFor(() => statusOf(actor, "l-2") === "completed");
  assert.equal(statusOf(actor, "l-1"), "completed");
  assert.equal(statusOf(actor, "l-2"), "completed");
  assert.equal(passes.maxConcurrent, 1);
});
