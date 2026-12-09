// DND-01 R6 (Ola 1) — P1-B: frontera de escritura del TransactionCoordinator en
// la rama de receipt existente (reconcile) y paso de autoridad del pase a la
// presentación. Este proceso es GM-B con el cableado real de ready.js (hooks de
// relevo), runtime-foundation (RecoveryCoordinator, TransactionCoordinator,
// ActorRuntimeRepository, ReceiptStore) y authorityService. El reconciliador
// sonda `r6.probe` reproduce la forma exacta de recoverEquipmentTransaction
// (createWriteContext por receipt + execute con reconcile) y permite suspender
// `reconcile` de forma determinista (sonda Codex QA R5).
import test from "node:test";
import assert from "node:assert/strict";

let randomCounter = 0;
globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source),
    randomID: () => `r6tc-${++randomCounter}`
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
  gm: { id: "gm", isGM: true, active: true },    // GM-A (Primary por id menor)
  gm2: { id: "gm2", isGM: true, active: true },  // GM-B (este cliente)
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
const gate = () => { let open; const promise = new Promise(done => { open = done; }); return { promise, open }; };

const { encodeReceiptKey } = await import("../scripts/runtime/receipt-store.js");
const {
  recoveryCoordinator, transactionCoordinator, actorRuntimeRepository
} = await import("../scripts/runtime/runtime-foundation.js");
const { authorityService, AuthorityBoundaryError } = await import("../scripts/core/authority-service.js");
const { isAuthorityLoss } = await import("../scripts/runtime/transaction-coordinator.js");

// Sonda: misma forma que recoverEquipmentTransaction (equipment-engine.js).
const probe = { mode: "unresolved", hold: null, calls: 0, inputs: [], outcomes: [] };
recoveryCoordinator.registerActorReconciler("r6.probe", async (actor, transactionId) => {
  if (!authorityService.isPrimaryGM()) {
    throw new AuthorityBoundaryError("Solo el Primary GM reconcilia.", "NOT_PRIMARY_GM");
  }
  const authorityContext = authorityService.createWriteContext();
  try {
    const result = await transactionCoordinator.execute({ actor }, {
      transactionId,
      command: "r6.probe",
      authorityContext,
      apply: async () => { throw Object.assign(new Error("sin evidencia"), { transactionNoEffects: true }); },
      reconcile: async receipt => {
        probe.calls += 1;
        probe.inputs.push(structuredClone(receipt));
        await probe.hold?.();
        if (probe.mode === "throw") throw new Error("fallo de dominio tras el relevo");
        return probe.mode === "resolved"
          ? { resolved: true, result: { ok: true, recovered: true } }
          : { resolved: false };
      }
    });
    probe.outcomes.push({ ok: true, result });
    return result;
  } catch (error) {
    probe.outcomes.push({ ok: false, reasonCode: error?.reasonCode ?? null, authorityLoss: isAuthorityLoss(error) });
    throw error;
  }
});

// Espía de presentación sobre la configuración real que hace ready.js.
const presentation = { calls: [], onCall: null };
const originalConfigure = recoveryCoordinator.configure.bind(recoveryCoordinator);
recoveryCoordinator.configure = options => originalConfigure({
  ...options,
  recoverPresentation: async (pendingAction, combat, presentationOptions) => {
    presentation.calls.push({ id: pendingAction?.id ?? null, combat, options: presentationOptions });
    await presentation.onCall?.(presentationOptions);
    return null;
  }
});

let actorCounter = 0;
function makeActor(specs = []) {
  actorCounter += 1;
  const actor = {
    id: `r6-${actorCounter}`,
    uuid: `Actor.r6-${actorCounter}`,
    documentName: "Actor",
    type: "personaje",
    name: "R6",
    flags: {},
    writes: 0,
    items: [],
    system: {},
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) {
      this.writes += 1;
      (this.flags[scope] ??= {})[key] = structuredClone(value);
      return this;
    },
    async update() { this.writes += 1; return this; }
  };
  const receipts = {};
  const now = Date.now();
  for (const { transactionId, status = "applying" } of specs) {
    receipts[encodeReceiptKey(transactionId)] = {
      transactionId, command: "r6.probe", status, result: null,
      createdAt: now, updatedAt: now, checkpoints: {}, prepared: { marker: transactionId }
    };
  }
  actor.flags.mtrol = { transactionRuntime: { schemaVersion: 1, revision: 1, receipts } };
  worldActors.push(actor);
  return actor;
}
const receiptOf = (actor, transactionId) =>
  actor.flags.mtrol.transactionRuntime.receipts[encodeReceiptKey(transactionId)] ?? null;

function setActive(user, active) {
  user.active = active;
  Hooks.callAll("userConnected", user, active);
}

const { readyMtrol } = await import("../scripts/core/ready.js");
await readyMtrol(); // GM-A Primary: GM-B arranca sin recovery autoritativo.

test.beforeEach(async () => {
  worldActors.length = 0;
  warnings.length = 0;
  game.combat = null;
  actorRuntimeRepository.resetForTests();
  Object.assign(probe, { mode: "unresolved", hold: null, calls: 0, inputs: [], outcomes: [] });
  presentation.calls.length = 0;
  presentation.onCall = null;
  if (!USERS.gm.active) setActive(USERS.gm, true);
  await settle();
});

// Suspende reconcile, cambia el Primary (GM-A vuelve) y reanuda con `mode`.
async function reconcileSuspendedDuringRelay(mode) {
  const actor = makeActor([{ transactionId: "c-1" }]);
  const held = gate();
  probe.hold = () => held.promise;
  probe.mode = mode;
  setActive(USERS.gm, false); // relevo real: GM-B adquiere la primacía
  await waitFor(() => probe.calls === 1);
  assert.equal(actor.writes, 0, "reconcile suspendido antes de cualquier escritura");
  setActive(USERS.gm, true); // GM-A vuelve: GM-B pierde la autoridad
  held.open();
  await waitFor(() => probe.outcomes.length === 1);
  return actor;
}

test("R6-1 sonda Codex: reconcile suspendido, cambio de Primary, resolved:false → sin setFlag y receipt en applying", async () => {
  const actor = await reconcileSuspendedDuringRelay("unresolved");
  assert.equal(actor.writes, 0, "el GM anterior no ejecuta setFlag");
  assert.equal(receiptOf(actor, "c-1").status, "applying", "no reclasifica applying → recovery-required");
  assert.equal(probe.outcomes[0].authorityLoss, true, "se informa pérdida de autoridad, no RECOVERY_REQUIRED");
  assert.equal(warnings.length, 0, "sin aviso de revisión desde un contexto caducado");
});

test("R6-2 reconcile devuelve resolved:true tras perder autoridad → sin completar ni persistir", async () => {
  const actor = await reconcileSuspendedDuringRelay("resolved");
  assert.equal(actor.writes, 0);
  assert.equal(receiptOf(actor, "c-1").status, "applying");
  assert.equal(receiptOf(actor, "c-1").result, null, "sin resultado desde contexto caducado");
  assert.equal(probe.outcomes[0].authorityLoss, true);
});

test("R6-3 fallo de dominio posterior a la pérdida de autoridad no escribe", async () => {
  const actor = await reconcileSuspendedDuringRelay("throw");
  assert.equal(actor.writes, 0);
  assert.equal(receiptOf(actor, "c-1").status, "applying");
});

for (const mode of ["unresolved", "resolved"]) {
  test(`R6-4 escritura del receipt esperando en cola durante el relevo (${mode}) → bloqueada dentro de la cola`, async () => {
    const actor = makeActor([{ transactionId: "q-1" }]);
    const held = gate();
    probe.mode = mode;
    // Operación legítima ya enviada antes del relevo: ocupa la cola del Actor.
    const legit = actorRuntimeRepository.mutate(actor, async draft => { await held.promise; draft.legit = true; });
    setActive(USERS.gm, false);
    await waitFor(() => probe.calls === 1);
    assert.equal(actor.writes, 0, "la escritura del receipt está encolada");
    USERS.gm.active = true; // pérdida de autoridad con la escritura en cola
    held.open();
    await legit;
    await waitFor(() => probe.outcomes.length === 1);
    assert.equal(actor.flags.mtrol.transactionRuntime.legit, true, "la operación ya enviada se conserva");
    assert.equal(actor.writes, 1, "solo persistió la operación legítima");
    assert.equal(receiptOf(actor, "q-1").status, "applying");
    assert.equal(probe.outcomes[0].authorityLoss, true);
    Hooks.callAll("userConnected", USERS.gm, true);
  });
}

test("R6-5 el nuevo Primary recupera el receipt intacto", async () => {
  const actor = await reconcileSuspendedDuringRelay("unresolved");
  const before = structuredClone(receiptOf(actor, "c-1"));
  probe.hold = null;
  probe.mode = "resolved";
  setActive(USERS.gm, false); // GM-B vuelve a adquirir la primacía (Primary siguiente)
  await waitFor(() => receiptOf(actor, "c-1")?.status === "completed");
  const input = probe.inputs.at(-1);
  assert.equal(input.status, "applying", "el reconciliador recibe el receipt original");
  assert.deepEqual(input.prepared, before.prepared);
  assert.equal(input.recoveryReason, undefined, "sin recoveryReason inventado por el GM anterior");
  assert.equal(receiptOf(actor, "c-1").status, "completed");
  assert.deepEqual(receiptOf(actor, "c-1").result, { ok: true, recovered: true });
});

test("R6-6 con autoridad vigente, resolved:false conserva el contrato (recovery-required + aviso)", async () => {
  const actor = makeActor([{ transactionId: "v-1" }]);
  setActive(USERS.gm, false);
  await waitFor(() => receiptOf(actor, "v-1")?.status === "recovery-required");
  assert.equal(receiptOf(actor, "v-1").status, "recovery-required");
  assert.equal(probe.outcomes[0].reasonCode, "RECOVERY_REQUIRED");
  assert.ok(warnings.some(message => /requieren revisión/.test(message)), "aviso de revisión del GM");
});

test("R6-7 operación legítima sin contexto de recovery: rama de receipt existente sin cambios", async () => {
  const actor = makeActor([{ transactionId: "n-1" }]);
  const result = await transactionCoordinator.execute({ actor }, {
    transactionId: "n-1",
    command: "r6.probe",
    apply: async () => ({ ok: true }),
    reconcile: async () => ({ resolved: false })
  }).catch(error => error);
  assert.equal(result.reasonCode, "RECOVERY_REQUIRED");
  assert.equal(receiptOf(actor, "n-1").status, "recovery-required");
  const fresh = await transactionCoordinator.execute({ actor }, {
    transactionId: "n-2", command: "r6.probe", apply: async () => ({ ok: true })
  });
  assert.deepEqual(fresh, { ok: true });
  assert.equal(receiptOf(actor, "n-2").status, "completed");
});

test("R6-8 RecoveryCoordinator pasa assertAuthority del pase a la presentación y conserva el guard por pendingAction", async () => {
  const pendingActions = {
    "pa-1": { id: "pa-1", status: "cancelled" },
    "pa-2": { id: "pa-2", status: "cancelled" }
  };
  const combat = {
    id: "combat-r6",
    flags: { mtrol: { runtime: { schemaVersion: 1, revision: 1, pendingActions, receipts: {} } } },
    updates: 0,
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async update(changes) {
      this.updates += 1;
      for (const [path, value] of Object.entries(changes)) {
        if (path === "flags.mtrol.runtime") this.flags.mtrol.runtime = structuredClone(value);
      }
      return this;
    }
  };
  game.combat = combat;
  const observed = [];
  presentation.onCall = options => {
    observed.push(options?.assertAuthority?.() === true);
    USERS.gm.active = true; // la autoridad caduca durante la presentación
    let lost = false;
    try { options.assertAuthority(); } catch (error) { lost = isAuthorityLoss(error); }
    observed.push(lost);
  };
  setActive(USERS.gm, false);
  await waitFor(() => presentation.calls.length > 0);
  await settle();
  game.combat = null;
  assert.equal(presentation.calls.length, 1, "guard previo por pendingAction: la segunda no se presenta");
  assert.equal(typeof presentation.calls[0].options?.assertAuthority, "function", "opción { assertAuthority } presente");
  assert.equal(presentation.calls[0].combat, combat);
  assert.deepEqual(observed, [true, true], "vigente al entrar; lanza pérdida de autoridad tras el relevo");
  Hooks.callAll("userConnected", USERS.gm, true);
});

test("R6-9 operación viva interrumpida (G0): no degrada un receipt que el Primary siguiente ya completó", async () => {
  const actor = makeActor();
  const held = gate();
  const applyEntered = gate();
  const context = authorityService.createWriteContext(); // GM-A Primary: GM-B no puede crear contexto
  assert.equal(context.authorityUserId, "gm");
  // Este proceso actúa como GM-A en vivo para la operación (contexto de GM-A).
  game.user = USERS.gm;
  try {
    const live = transactionCoordinator.execute({ actor }, {
      transactionId: "live-1",
      command: "r6.probe",
      authorityContext: context,
      apply: async ({ assertAuthority }) => {
        applyEntered.open();
        await held.promise;
        assertAuthority(); // la autoridad caducó durante apply
        return { ok: true };
      }
    }).catch(error => error);
    await applyEntered.promise;
    // El Primary siguiente completa el receipt; la sincronización llega por la cola.
    const synced = actorRuntimeRepository.mutate(actor, async draft => {
      await held.promise;
      draft.receipts[encodeReceiptKey("live-1")].status = "completed";
      draft.receipts[encodeReceiptKey("live-1")].result = { ok: true, writer: "gm2" };
    });
    USERS.gm.active = false; // relevo: GM-B pasa a ser Primary
    held.open();
    await synced;
    const error = await live;
    assert.equal(isAuthorityLoss(error), true);
    assert.equal(receiptOf(actor, "live-1").status, "completed", "el receipt completado no pasa a recovery-required");
    assert.deepEqual(receiptOf(actor, "live-1").result, { ok: true, writer: "gm2" });
  } finally {
    game.user = USERS.gm2;
    Hooks.callAll("userConnected", USERS.gm, false);
    await settle();
  }
});
