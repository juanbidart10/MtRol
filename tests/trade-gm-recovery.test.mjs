// TRADE-GM-RECOVERY-01 (contrato R4): recuperación manual de comercios por el GM.
//
// Reservas, receipts, store y comando reales; sólo se simulan Foundry y los
// Actors, con el mismo doble que `trade-auth-h5.test.mjs`: cliente A (`z-gm`,
// módulo real) y cliente B (`a-gm`, segunda instancia del módulo de autoridad)
// sobre una única setting durable. Sin CAS, igual que en Foundry.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let randomId = 0;
globalThis.foundry = {
  utils: {
    duplicate: value => structuredClone(value),
    deepClone: value => structuredClone(value),
    randomID: () => `gmr-${++randomId}`
  }
};

const gmA = { id: "z-gm", isGM: true, active: true };
const gmB = { id: "a-gm", isGM: true, active: false };
const playerA = { id: "player-a", isGM: false, active: true };
const playerB = { id: "player-b", isGM: false, active: true };
const users = [gmA, gmB, playerA, playerB];
users.get = id => users.find(user => user.id === id) ?? null;

let persisted;
let sets = [];
let relayed = false;
let onSet = null;
let onGet = null;
let onUuid = null;
let actorWrites = [];

globalThis.game = {
  user: gmA,
  users,
  socket: { emit() {} },
  settings: {
    get() { onGet?.(); return structuredClone(persisted); },
    async set(_scope, _key, value) {
      sets.push({ by: game.user.id, relayed });
      persisted = structuredClone(value);
      await onSet?.(value);
    }
  }
};
globalThis.CONST = { GRID_TYPES: { SQUARE: 1 } };
globalThis.canvas = { grid: { type: 1, size: 100 } };

function makeItem(parent, source, id) {
  const system = structuredClone(source.system);
  return {
    id, uuid: `${parent.uuid}.Item.${id}`, name: source.name, img: "i.webp", type: "objeto",
    parent, system, flags: structuredClone(source.flags ?? {}), _source: { system: structuredClone(system) },
    toObject() { return { _id: id, name: this.name, img: this.img, type: this.type, system: structuredClone(this.system), flags: structuredClone(this.flags) }; }
  };
}

let created = 0;
let onActorWrite = null;
function makeActor(id, ownerId, itemId, quantity) {
  const items = [];
  items.get = wanted => items.find(item => item.id === wanted) ?? null;
  const actor = {
    id, uuid: `Actor.${id}`, name: id, type: "personaje", system: { equipamiento: {} }, items,
    testUserPermission: (user, permission) => permission === "OWNER" && user.id === ownerId,
    async createEmbeddedDocuments(_type, data, options = {}) {
      actorWrites.push({ kind: "create", actor: id, relayed, rollback: options.mtrolTradeRollback === true });
      const made = data.map(source => makeItem(actor, source, options.keepId ? source._id : `new-${++created}`));
      items.push(...made);
      await onActorWrite?.("create", actor);
      return made;
    },
    async updateEmbeddedDocuments(_type, updates, options = {}) {
      actorWrites.push({ kind: "update", actor: id, relayed, rollback: options.mtrolTradeRollback === true });
      for (const update of updates) {
        const item = items.get(update._id);
        item.system.cantidad = item._source.system.cantidad = update["system.cantidad"];
      }
      await onActorWrite?.("update", actor);
    },
    async deleteEmbeddedDocuments(_type, ids, options = {}) {
      actorWrites.push({ kind: "delete", actor: id, relayed, rollback: options.mtrolTradeRollback === true });
      for (const wanted of ids) items.splice(items.findIndex(item => item.id === wanted), 1);
      await onActorWrite?.("delete", actor);
    }
  };
  items.push(makeItem(actor, { name: itemId, system: { cantidad: quantity, tipoObjeto: "general", peso: 1, equipado: false, slot: "" } }, itemId));
  return actor;
}

let actorA;
let actorB;
let tokens;
globalThis.fromUuid = async uuid => {
  await onUuid?.(uuid);
  for (const actor of [actorA, actorB]) {
    if (actor.uuid === uuid) return actor;
    const item = actor.items.find(candidate => candidate.uuid === uuid);
    if (item) return item;
  }
  return tokens[uuid] ?? null;
};

const { createDefaultTradeRuntime, tradeRuntimeRepository, sharedReservationLedger } =
  await import("../scripts/trade/trade-runtime-repository.js");
const A = await import("../scripts/trade/trade-authority.js");
const B = await import("../scripts/trade/trade-authority.js?cliente=b");
const { tradeMovementLocks } = await import("../scripts/trade/trade-proximity-service.js");
const { dispatchTradeRecoveryLocal, dispatchTradeSocketCommand } = await import("../scripts/runtime/trade-commands.js");
const { diagnoseTradeSession } = await import("../scripts/trade/trade-recovery-diagnosis.js");
const { buildGMTradeMonitorView, describeRecoveryDetail } = await import("../scripts/trade/trade-gm-view-model.js");
const { tradeClientApi } = await import("../scripts/trade/trade-api.js");
const { tradeAuditService } = await import("../scripts/trade/trade-audit-service.js");

const tick = () => new Promise(resolve => setImmediate(resolve));
function gate() {
  let open;
  const promise = new Promise(resolve => { open = resolve; });
  return { promise, open };
}
function relayToB() { gmB.active = true; relayed = true; }
function relayBackToA() { gmB.active = false; game.user = gmA; }
async function as(user, operation) {
  const previous = game.user;
  game.user = user;
  try { return await operation(); } finally { game.user = previous; }
}
const quantityOf = (actor, name) => actor.items.filter(item => item.name === name)
  .reduce((total, item) => total + item.system.cantidad, 0);

async function restart() {
  onSet = onGet = onUuid = onActorWrite = null;
  gmA.active = true;
  gmB.active = false;
  relayed = false;
  game.user = gmA;
  B.tradeSessionStore.reset();
  A.tradeSessionStore.reset();
  tradeMovementLocks.clear();
  persisted = createDefaultTradeRuntime();
  sharedReservationLedger.hydrate(persisted);
  actorA = makeActor("actor-a", playerA.id, "potion", 10);
  actorB = makeActor("actor-b", playerB.id, "coin", 20);
  const scene = { uuid: "Scene.gmr", grid: { type: 1, size: 100 } };
  tokens = Object.fromEntries([[actorA, 0], [actorB, 100]].map(([actor, x]) => {
    const uuid = `${scene.uuid}.Token.${actor.id}`;
    return [uuid, { uuid, actor, parent: scene, x, y: 0, width: 1, height: 1, elevation: 0 }];
  }));
  await A.initializeTradeAuthority();
  sets = [];
  actorWrites = [];
}
test.beforeEach(restart);

let operation = 0;
async function negotiate() {
  let session = await A.createTradeSessionAuthoritative({
    participantAActorUuid: actorA.uuid, participantATokenUuid: "Scene.gmr.Token.actor-a",
    participantBActorUuid: actorB.uuid, participantBTokenUuid: "Scene.gmr.Token.actor-b",
    participantBUserId: playerB.id, operationId: `create-${++operation}`
  }, { requestingUserId: playerA.id });
  session = await A.acceptTradeSessionAuthoritative({
    sessionId: session.id, participantKey: "participantB", operationId: `accept-${++operation}`
  }, { requestingUserId: playerB.id });
  return session;
}
const offer = (session, key, quantity, operationId = `offer-${++operation}`) => {
  const [actor, player] = key === "participantA" ? [actorA, playerA] : [actorB, playerB];
  return A.setTradeOfferAuthoritative({
    sessionId: session.id, participantKey: key, operationId,
    entries: [{ itemUuid: actor.items[0].uuid, itemId: actor.items[0].id, quantity }]
  }, { requestingUserId: player.id });
};
async function negotiateReadyForLastConfirm(quantityB = 20) {
  let session = await negotiate();
  await offer(session, "participantA", 3);
  session = await offer(session, "participantB", quantityB);
  session = await A.confirmTradeSessionAuthoritative({
    sessionId: session.id, participantKey: "participantA", revision: session.revision, operationId: `confirm-${++operation}`
  }, { requestingUserId: playerA.id });
  return session;
}
const lastConfirm = (session, client = A) => client.confirmTradeSessionAuthoritative({
  sessionId: session.id, participantKey: "participantB", revision: session.revision, operationId: `last-${session.id}`
}, { requestingUserId: playerB.id });
const STALE = error => ["AUTHORITY_CONTEXT_STALE", "NOT_PRIMARY_GM"].includes(error?.reasonCode);
function assertExactTransfer() {
  assert.equal(quantityOf(actorA, "potion"), 7);
  assert.equal(quantityOf(actorB, "potion"), 3);
  assert.equal(quantityOf(actorA, "coin"), 20);
  assert.equal(quantityOf(actorB, "coin"), 0);
}
function assertNoTransfer() {
  assert.equal(quantityOf(actorA, "potion"), 10);
  assert.equal(quantityOf(actorB, "coin"), 20);
  assert.equal(quantityOf(actorB, "potion"), 0);
  assert.equal(quantityOf(actorA, "coin"), 0);
}

// ------------------------------------------------------------- preparación
const receiptOf = () => Object.values(persisted.receipts).find(entry => entry.command === "trade.commit");
const states = () => [...new Set(Object.values(persisted.reservations).map(record => record.state))];
const setQuantity = (actor, id, quantity) => {
  const item = actor.items.get(id);
  item.system.cantidad = item._source.system.cantidad = quantity;
};
const dropItem = (actor, name) => actor.items.splice(actor.items.findIndex(item => item.name === name), 1);
const addItem = (actor, name, quantity, id = name) =>
  actor.items.push(makeItem(actor, { name, system: { cantidad: quantity, tipoObjeto: "general", equipado: false, slot: "" } }, id));

// A pierde la primacía en el punto pedido, la recupera y recarga: lo durable
// queda como lo dejó el corte y ningún pase automático corrió todavía.
async function reload({ state = null, session = null } = {}) {
  onSet = onGet = onUuid = onActorWrite = null;
  relayBackToA();
  if (state === "EXECUTING") {
    persisted.recovery.reviews[session.id] = { executionId: session.id, reasonCode: "TRADE_STATE_AMBIGUOUS", detail: null, at: 1 };
  } else if (state) {
    persisted.sessions[session.id].state = state;
    persisted.sessions[session.id].recovery = { required: true, reasonCode: "TRADE_COMMIT_INTERRUPTED", updatedAt: 1 };
    for (const record of Object.values(persisted.reservations)) {
      if (record.state === "COMMITTING") record.state = state;
    }
  }
  A.tradeSessionStore.reset();
  sharedReservationLedger.hydrate(persisted);
  await A.initializeTradeAuthority();
  relayed = false;
  sets = [];
  actorWrites = [];
}
async function interrupted(arm, { quantityB, ...options } = {}) {
  const session = await negotiateReadyForLastConfirm(quantityB);
  arm(session);
  await lastConfirm(session).catch(() => null);
  assert.equal(relayed, true, "el corte tiene que haber ocurrido");
  await reload({ state: "RECOVERY_REQUIRED", session, ...options });
  return session;
}
function failFirstDelete() {
  const original = actorB.deleteEmbeddedDocuments;
  let failed = false;
  actorB.deleteEmbeddedDocuments = async (...args) => {
    if (!failed) { failed = true; throw new Error("débito rechazado"); }
    return original(...args);
  };
}
const reverted = options => interrupted(() => {
  failFirstDelete();
  onSet = () => { if (!relayed && receiptOf()?.failureSafety === "rolled-back") relayToB(); };
}, options);
const completed = options => interrupted(() => {
  onSet = () => { if (!relayed && receiptOf()?.status === "completed") relayToB(); };
}, options);
// Escrituras de Items en orden: crédito a B, crédito a A, débito de A, débito de B.
// Una baja completa sólo se puede terminar con la reserva en COMMITTING, es decir
// con la sesión todavía EXECUTING y una revisión anotada.
const afterWrite = (count, options) => interrupted(() => {
  let writes = 0;
  onActorWrite = () => { if (++writes === count) relayToB(); };
}, { state: "EXECUTING", ...options });
const afterCheckpoint = (name, options) => interrupted(() => {
  onSet = () => {
    if (!relayed && Object.keys(receiptOf()?.checkpoints ?? {}).some(key => key.startsWith(name))) relayToB();
  };
}, { state: "EXECUTING", ...options });
const CREDIT_A = "credit:0";
const CREDIT_B = "credit:1";
const DEBIT_A = "debit:0";
const DEBIT_B = "debit:1";

const view = session => tradeClientApi.getRecoveryView(session.id);
async function request(session, extra = {}) {
  const { executionId, verdict, evidence } = await view(session);
  return { sessionId: session.id, executionId, expectedVerdict: verdict, evidence, operationId: `gmr-op-${++operation}`, ...extra };
}
const act = async (session, extra) => dispatchTradeRecoveryLocal(await request(session, extra));
const code = reasonCode => error => error?.reasonCode === reasonCode;
const domain = () => structuredClone({
  sessions: persisted.sessions, reservations: persisted.reservations, recovery: persisted.recovery, trade: receiptOf(),
  items: [actorA, actorB].map(actor => actor.items.map(item => [item.id, item.system.cantidad]))
});
// Con una baja completa pendiente la sesión no cambia de estado: pasarla a
// RECOVERY_REQUIRED haría imposible terminarla (GMR-R3, CGMR-P1-01).
function assertHeld(session, result) {
  const { checkpoints, prepared: { plan } } = receiptOf();
  const pending = plan.entries.some(({ entryKey, remainingQuantity }) => remainingQuantity === 0 && !checkpoints[`debit:${entryKey}`]);
  assert.equal(result.outcome, "held");
  assert.equal(result.state, pending ? "EXECUTING" : "RECOVERY_REQUIRED");
  assert.equal(persisted.sessions[session.id].state, result.state);
  assert.deepEqual([...new Set(states())], [pending ? "COMMITTING" : "RECOVERY_REQUIRED"]);
  assert.ok(persisted.recovery.reviews[session.id], "sigue a la vista del GM");
}
async function assertNoAction(session, field = null) {
  const current = await view(session);
  assert.equal(current.verdict, "INSUFFICIENT");
  assert.equal(current.action, null);
  if (field) assert.equal(current.technical.field, field);
  return current;
}
// ------------------------------------------------------------- T01 diagnóstico
for (const [name, prepare, verdict, action] of [
  ["completado", completed, "COMPLETED_PROVEN", "close-completed"],
  ["revertido", reverted, "REVERTED_PROVEN", "close-reverted"],
  ["reanudable", () => afterCheckpoint(CREDIT_A), "RESUMABLE", "retry"]
]) {
  test(`T01: ${name}: veredicto y única acción, sin escribir nada`, async () => {
    const session = await prepare();
    const before = structuredClone(persisted);
    const current = await view(session);
    assert.equal(current.verdict, verdict);
    assert.equal(current.action.id, action);
    await tradeClientApi.getRecoveryReport(session.id);
    assert.deepEqual(tradeClientApi.listReviews().map(entry => entry.sessionId), [session.id]);
    assert.deepEqual(persisted, before);
    assert.deepEqual([sets, actorWrites], [[], []]);
  });
}

const mutateReceipt = change => () => change(receiptOf());
const firstReservation = () => Object.values(persisted.reservations)[0];
for (const [name, prepare, change, field] of [
  ["personaje ausente", reverted, () => { actorB.uuid = "Actor.otro"; }, "actor"],
  ["origen con menos", reverted, () => setQuantity(actorA, "potion", 7), "debit"],
  ["origen ausente", reverted, () => dropItem(actorA, "potion"), "debit"],
  ["crédito presente", reverted, () => {
    addItem(actorB, "potion", 3, "sobrante");
    actorB.items.get("sobrante").flags = { mtrol: { tradeTransfer: { executionId: receiptOf().transactionId } } };
  }, "credit"],
  ["reversión sin declarar", reverted, mutateReceipt(receipt => { receipt.failureSafety = null; }), "failureSafety"],
  ["plan perdido", reverted, mutateReceipt(receipt => { receipt.prepared = null; }), "plan"],
  ["receipt ausente", reverted, () => {
    for (const [key, entry] of Object.entries(persisted.receipts)) if (entry.command === "trade.commit") delete persisted.receipts[key];
  }, "receipt"],
  ["receipt de otra operación", reverted, mutateReceipt(receipt => { receipt.transactionId = "trade:otra:1"; }), "receipt.transactionId"],
  ["resultado de otra sesión", completed, mutateReceipt(receipt => { receipt.result.sessionId = "otra"; }), "result.sessionId"],
  ["reserva ausente", completed, () => { delete persisted.reservations[firstReservation().operationId]; }, "reservation"],
  ["reserva liberada", completed, () => { firstReservation().state = "RELEASED"; }, "state"],
  ["reserva por otra cantidad", reverted, () => { firstReservation().quantity = 5; }, "quantity"],
  ["cuarentena", reverted, () => {
    const { actorUuid, itemUuid } = firstReservation();
    persisted.resourceCapacityQuarantines.q = { state: "ACTIVE", actorUuid, itemUuid };
  }, "quarantine"],
  ["línea de base ausente", reverted, session => { persisted.sessions[session.id].execution.sourceQuantities = null; }, "baseline"]
]) {
  test(`T01b: ${name}: INSUFFICIENT por ${field}, con texto y sin acción`, async () => {
    const session = await prepare();
    change(session);
    const before = domain();
    const current = await assertNoAction(session, field);
    assert.equal(current.actionNotice, "Sin acción de cierre disponible");
    assert.ok(describeRecoveryDetail({ field }).text.length > 10);
    await assert.rejects(act(session), code("TRADE_EVIDENCE_INSUFFICIENT"));
    assert.deepEqual(domain(), before, "el comando directo tampoco escribe");
  });
}

test("T01c: un comercio EXECUTING sólo se lista con una revisión, y una revisión sin sesión no se lista", async () => {
  const session = await completed({ state: "EXECUTING" });
  persisted.recovery.reviews = { fantasma: { executionId: "x", reasonCode: "y", at: 1 } };
  assert.deepEqual(tradeClientApi.listReviews(), []);
  await assert.rejects(act(session), code("TRADE_EVIDENCE_INSUFFICIENT"));
  persisted.recovery.reviews[session.id] = { executionId: "x", reasonCode: "y", at: 1 };
  assert.deepEqual(tradeClientApi.listReviews().map(entry => entry.sessionId), [session.id]);
});

// ------------------------------------------------------------- T02–T07 cierres
test("T02: revertido: cierra INVALID, libera las reservas y retira la revisión sin tocar Items", async () => {
  const session = await reverted();
  persisted.recovery.reviews[session.id] = { executionId: "x", reasonCode: "TRADE_EVIDENCE_INSUFFICIENT", at: 1 };
  persisted.recovery.requiredTradeIds = [session.id];
  const result = await act(session);
  assert.deepEqual([result.outcome, result.state], ["closed", "INVALID"]);
  assertNoTransfer();
  assert.deepEqual(actorWrites, []);
  assert.deepEqual(persisted.sessions, {});
  assert.deepEqual(states(), ["ROLLED_BACK"]);
  assert.deepEqual([persisted.recovery.reviews, persisted.recovery.requiredTradeIds], [{}, []]);
});

test("T03: completado: cierra COMPLETED una vez, sin mover Items aunque el dueño ya haya usado lo recibido", async () => {
  const session = await completed();
  setQuantity(actorB, actorB.items.find(item => item.name === "potion").id, 1);
  const result = await act(session);
  assert.deepEqual([result.outcome, result.state], ["closed", "COMPLETED"]);
  assert.deepEqual(actorWrites, []);
  assert.deepEqual(states(), ["COMMITTED"]);
  assert.equal(quantityOf(actorB, "potion"), 1);
});

for (const [name, prepare, writes] of [
  ["crédito a B sin checkpoint", () => afterWrite(1), 3],
  ["crédito a B confirmado", () => afterCheckpoint(CREDIT_A), 3],
  ["crédito a A sin checkpoint", () => afterWrite(2), 2],
  ["ambos créditos confirmados", () => afterCheckpoint(CREDIT_B), 2],
  ["débito de A confirmado", () => afterCheckpoint(DEBIT_A), 1],
  ["ambos débitos confirmados", () => afterCheckpoint(DEBIT_B), 0]
]) {
  test(`T04: reanudable, ${name}: transfiere sólo lo que falta (${writes})`, async () => {
    const session = await prepare();
    const result = await act(session);
    assert.deepEqual([result.outcome, result.state], ["closed", "COMPLETED"]);
    assert.equal(actorWrites.length, writes);
    assertExactTransfer();
    assert.deepEqual([persisted.sessions, states()], [{}, ["COMMITTED"]]);
  });
}

test("T04c: en RECOVERY_REQUIRED se reanuda si lo pendiente es parcial", async () => {
  const session = await afterCheckpoint(CREDIT_A, { state: "RECOVERY_REQUIRED", quantityB: 15 });
  assert.equal((await act(session)).state, "COMPLETED");
  assert.deepEqual([quantityOf(actorA, "potion"), quantityOf(actorB, "potion"), quantityOf(actorA, "coin"), quantityOf(actorB, "coin")], [7, 3, 15, 5]);
});

test("T04d (GMR-R3): en RECOVERY_REQUIRED con una baja completa pendiente no se ofrece reintentar", async () => {
  const session = await afterCheckpoint(CREDIT_A, { state: "RECOVERY_REQUIRED" });
  const current = await assertNoAction(session, "delivery");
  assert.match(current.verdictText, /coin por completo/);
  await assert.rejects(act(session), code("TRADE_EVIDENCE_INSUFFICIENT"));
  assert.deepEqual(actorWrites, []);
  // El límite es previo: el pase automático de #41 tampoco puede.
  await A.recoverTradeTransactionsAuthoritative();
  assertNoTransferPending(session);
});
function assertNoTransferPending(session) {
  assert.ok(persisted.sessions[session.id]);
  assert.deepEqual([quantityOf(actorA, "potion"), quantityOf(actorB, "coin")], [10, 20]);
}

test("T04e (#41 R7): un inicio cortado tras las reservas se lista y se explica, sin acción posible", async () => {
  const session = await negotiateReadyForLastConfirm();
  onSet = value => {
    if (Object.values(value.reservations).some(record => record.state === "COMMITTING")) relayToB();
  };
  assert.ok(STALE(await lastConfirm(session).then(() => null, error => error)));
  onSet = null;
  relayBackToA();
  await A.reconcileTradeAuthority();
  assert.equal(persisted.sessions[session.id].state, "READY");
  assert.deepEqual(tradeClientApi.listReviews().map(entry => entry.sessionId), [session.id]);
  const before = domain();
  const current = await assertNoAction(session, "begin");
  assert.match(current.verdictText, /se cortó justo al empezar/);
  await assert.rejects(act(session), code("TRADE_EVIDENCE_INSUFFICIENT"));
  assert.equal((await A.getTradeRecoveryReport(session.id)).detail.field, "begin");
  assert.deepEqual(domain(), before);
  assert.deepEqual(actorWrites, []);
  assertNoTransfer();
});

for (const [name, count] of [["parcial", 3], ["total", 4]]) {
  test(`T04b: débito ${name} aplicado sin checkpoint: no se atribuye y no hay acción`, async () => {
    const session = await afterWrite(count);
    await assertNoAction(session, "debit");
    await assert.rejects(act(session), code("TRADE_EVIDENCE_INSUFFICIENT"));
    assert.deepEqual(actorWrites, []);
  });
}

for (const restored of [false, true]) {
  test(`T05: rollback parcial 10→7${restored ? ", repuesto a 10 después" : ""}: retenido, con el 7 a la vista`, async () => {
    const session = await reverted();
    setQuantity(actorA, "potion", 7);
    await A.recoverTradeTransactionsAuthoritative();
    if (restored) setQuantity(actorA, "potion", 10);
    const current = await assertNoAction(session, "debit");
    assert.deepEqual([current.technical.expected, current.technical.actual], [10, 7]);
    assert.match(current.discrepancy.text, /tenía 10 .* encontró 7/);
    assert.deepEqual(states(), ["RECOVERY_REQUIRED"]);
  });
}

test("T07: el store rechaza cerrar sin prueba aunque se lo pida de forma directa", async () => {
  const session = await reverted();
  setQuantity(actorA, "potion", 7);
  const { executionId } = persisted.sessions[session.id].execution;
  await assert.rejects(A.tradeSessionStore.failExecution({
    sessionId: session.id, authorityUserId: gmA.id, executionId, reason: "directo", operationId: "directo"
  }), code("TRADE_EVIDENCE_INSUFFICIENT"));
  assert.deepEqual(states(), ["RECOVERY_REQUIRED"]);
});

// ------------------------------------------------------------- T08–T09 lo confirmado
test("T08: cambia el veredicto entre ver y confirmar: rechazo sin escrituras de dominio", async () => {
  const session = await reverted();
  const order = await request(session);
  setQuantity(actorA, "potion", 7);
  const before = domain();
  await assert.rejects(dispatchTradeRecoveryLocal(order), code("TRADE_EVIDENCE_CHANGED"));
  assert.deepEqual(domain(), before);
});

const CHANGES = [
  ["un checkpoint", () => { Object.values(receiptOf().checkpoints)[0].at = -1; }],
  ["el plan", () => { receiptOf().prepared.plan.entries[0].incomingData.name = "otra"; }],
  ["una reserva", () => { firstReservation().quantity += 1; }],
  ["el origen", () => setQuantity(actorA, "potion", 9)],
  ["el destino", () => setQuantity(actorB, actorB.items.find(item => item.name === "potion").id, 2)]
];
for (const [name, change] of CHANGES) {
  test(`T09: cambia ${name} después del diálogo: TRADE_EVIDENCE_CHANGED y ningún efecto`, async () => {
    const session = await afterCheckpoint(CREDIT_B);
    const order = await request(session);
    change();
    const before = domain();
    await assert.rejects(dispatchTradeRecoveryLocal(order), code("TRADE_EVIDENCE_CHANGED"));
    assert.deepEqual(domain(), before);
  });

  test(`T09: cambia ${name} mientras espera un pase: TRADE_EVIDENCE_CHANGED y ningún efecto`, async () => {
    const session = await afterCheckpoint(CREDIT_B);
    const order = await request(session);
    const hold = gate();
    // El pase falla sin tocar nada: sus lecturas de Actor quedan retenidas.
    onUuid = async () => { await hold.promise; throw new Error("lectura no disponible"); };
    const pass = A.recoverTradeTransactionsAuthoritative();
    const action = dispatchTradeRecoveryLocal(order).then(() => null, error => error);
    await tick();
    change();
    hold.open();
    await pass;
    onUuid = null;
    assert.equal((await action)?.reasonCode, "TRADE_EVIDENCE_CHANGED");
    assert.deepEqual(actorWrites, []);
    assert.ok(persisted.sessions[session.id]);
  });

  for (const [effect, start] of [[2, () => afterCheckpoint(CREDIT_A)], [3, () => afterCheckpoint(CREDIT_A)], [4, () => afterCheckpoint(CREDIT_B)]]) {
    test(`T09: cambia ${name} antes del efecto ${effect}: retenido, sin efectos ni compensaciones posteriores`, async () => {
      const session = await start();
      const order = await request(session);
      let writes = null;
      let armed = false;
      const original = game.settings.set;
      game.settings.set = async function(...args) {
        await original.apply(game.settings, args);
        // Último registro durable antes de ese efecto.
        const recorded = Object.keys(receiptOf().checkpoints).length;
        const own = Object.values(persisted.receipts).some(entry => entry.command === "trade.gm-recover");
        if (!armed && own && recorded === effect - 1) { armed = true; change(); writes = actorWrites.length; }
      };
      let result;
      try { result = await dispatchTradeRecoveryLocal(order).catch(error => error); } finally { game.settings.set = original; }
      assert.equal(armed, true);
      const expected = name === "una reserva" && !(result instanceof Error) ? "TRADE_RESERVATION_MISMATCH" : "TRADE_EVIDENCE_CHANGED";
      assert.equal(result.reasonCode, expected);
      assert.equal(actorWrites.length, writes, "ningún efecto después del cambio");
      assert.ok(persisted.sessions[session.id], "la sesión sigue abierta");
      assert.equal(states().some(state => ["COMMITTED", "ROLLED_BACK", "RELEASED"].includes(state)), false);
    });
  }

  test(`T09: cambia ${name} antes de la escritura de cierre: retenido`, async () => {
    const session = await afterCheckpoint(CREDIT_B);
    const order = await request(session);
    onSet = () => { if (receiptOf().status === "completed") { onSet = null; change(); } };
    const result = await dispatchTradeRecoveryLocal(order);
    assert.equal(result.outcome, "held");
    assert.ok(persisted.sessions[session.id], "la sesión sigue abierta");
    assert.deepEqual([...new Set(states())].filter(state => !["COMMITTING", "RECOVERY_REQUIRED"].includes(state)), []);
  });
}

test("T09: el origen cambia mientras el ledger autoriza una baja completa: no se borra", async () => {
  const session = await afterCheckpoint(DEBIT_A);
  const order = await request(session);
  const original = sharedReservationLedger.withReservationOwnerDeleteAuthorization;
  sharedReservationLedger.withReservationOwnerDeleteAuthorization = async function(input, effect) {
    setQuantity(actorB, "coin", 25);
    return original.call(sharedReservationLedger, input, effect);
  };
  let result;
  try { result = await dispatchTradeRecoveryLocal(order); } finally {
    delete sharedReservationLedger.withReservationOwnerDeleteAuthorization;
  }
  assertHeld(session, result);
  assert.deepEqual(actorWrites, []);
  assert.equal(quantityOf(actorB, "coin"), 25);
});

// Débito propio 10→7 confirmado y luego un cambio ajeno.
for (const [name, moment, value] of [
  ["repuesto a 10 antes del efecto siguiente", "effect", 10],
  ["repuesto a 10 antes del cierre", "close", 10],
  ["llevado a 5 antes del efecto siguiente", "effect", 5],
  ["llevado a 5 antes del cierre", "close", 5]
]) {
  test(`T09b/c: 10→7 confirmado y ${name}: retenido, sin compensar, y volver a 7 no lo destraba`, async () => {
    const session = await afterCheckpoint(CREDIT_B);
    const order = await request(session);
    let writes = null;
    onSet = () => {
      const { checkpoints, status } = receiptOf();
      const ready = moment === "effect" ? Object.keys(checkpoints).some(key => key.startsWith(DEBIT_A)) : status === "completed";
      if (!ready) return;
      onSet = null;
      setQuantity(actorA, "potion", value);
      writes = actorWrites.length;
    };
    const result = await dispatchTradeRecoveryLocal(order);
    assertHeld(session, result);
    assert.equal(actorWrites.length, writes);
    assert.equal(actorWrites.some(entry => entry.rollback), false);
    assert.equal(quantityOf(actorA, "potion"), value);
    assert.ok(Object.keys(receiptOf().checkpoints).some(key => key.startsWith(DEBIT_A)));
    const { discrepancy } = persisted.sessions[session.id].execution;
    assert.deepEqual([discrepancy.field, discrepancy.before, discrepancy.expected, discrepancy.actual], ["debit", 10, 7, value]);
    assert.equal(persisted.recovery.reviews[session.id].reasonCode, "TRADE_EVIDENCE_CHANGED");
    setQuantity(actorA, "potion", 7);
    await assertNoAction(session, "debit");
    await reload();
    await assertNoAction(session, "debit");
  });
}

test("T09c: baja completa confirmada y el Item reaparece: retenido", async () => {
  const session = await afterCheckpoint(DEBIT_A);
  const order = await request(session);
  onSet = () => {
    if (!Object.keys(receiptOf().checkpoints).some(key => key.startsWith(DEBIT_B))) return;
    onSet = null;
    addItem(actorB, "coin", 20);
  };
  const result = await dispatchTradeRecoveryLocal(order);
  assertHeld(session, result);
  const { discrepancy } = persisted.sessions[session.id].execution;
  assert.deepEqual([discrepancy.expected, discrepancy.actual], [0, 20]);
  assert.equal(actorWrites.some(entry => entry.rollback), false);
});

// Sólo lo confirmado: un registro de intención previo al débito no confirma nada.
const confirmations = () => Object.keys(receiptOf().checkpoints).filter(key => /^(credit|debit):/.test(key));

for (const [name, method, applied, start, field] of [
  ["parcial aplicado", "updateEmbeddedDocuments", true, () => afterCheckpoint(CREDIT_B), "debit"],
  ["parcial no aplicado", "updateEmbeddedDocuments", false, () => afterCheckpoint(CREDIT_B), null],
  ["total aplicado", "deleteEmbeddedDocuments", true, () => afterCheckpoint(DEBIT_A), "debit"],
  ["total no aplicado", "deleteEmbeddedDocuments", false, () => afterCheckpoint(DEBIT_A), null]
]) {
  test(`T09d: débito ${name} con respuesta incierta: relee, retiene, no confirma ni sigue`, async () => {
    const session = await start();
    const order = await request(session);
    const actor = method === "updateEmbeddedDocuments" ? actorA : actorB;
    const original = actor[method];
    actor[method] = async (...args) => {
      if (applied) await original(...args);
      throw new Error("se perdió la respuesta");
    };
    const steps = confirmations();
    const result = await dispatchTradeRecoveryLocal(order);
    actor[method] = original;
    assert.equal(result.outcome, "held");
    if (field) assertHeld(session, result);
    assert.equal(result.reasonCode, "TRADE_EVIDENCE_CHANGED");
    assert.equal(result.itemsChanged, applied);
    assert.deepEqual(confirmations(), steps);
    assert.equal(actorWrites.length, applied ? 1 : 0, "ni otro efecto ni compensación");
    if (field) return assertNoAction(session, field);
    // Sin ningún cambio comprobable se puede volver a revisar y reintentar.
    assert.equal((await act(session)).state, "COMPLETED");
    assertExactTransfer();
  });
}

test("T09d: cambio externo entre el débito y su checkpoint: no se confirma el checkpoint", async () => {
  const session = await afterCheckpoint(CREDIT_B);
  const order = await request(session);
  onActorWrite = kind => { if (kind === "update") setQuantity(actorA, "potion", 10); };
  const result = await dispatchTradeRecoveryLocal(order);
  assertHeld(session, result);
  assert.equal(Object.keys(receiptOf().checkpoints).some(key => key.startsWith("debit:")), false);
  assert.equal(actorWrites.length, 1);
  await assertNoAction(session, "debit");
});

// CGMR-P1-01: el débito propio, releído y correcto, no es un cambio ajeno
// aunque todavía no tenga checkpoint.
async function reloadAndPass() {
  await reload();
  await A.recoverTradeTransactionsAuthoritative();
}
function failWrites(applied, count = 1) {
  const write = game.settings.set;
  let failed = 0;
  game.settings.set = async (...args) => {
    if (failed < count && applied()) { failed += 1; throw new Error("sin conexión"); }
    return write(...args);
  };
  return () => { game.settings.set = write; return failed; };
}
const potionDebited = () => quantityOf(actorA, "potion") === 7;
const coinDebited = () => quantityOf(actorB, "coin") === 0;
for (const [name, start, applied, quantityB] of [
  ["parcial, con una entrega completa pendiente", CREDIT_B, potionDebited],
  ["parcial, sin entregas completas", CREDIT_B, potionDebited, 5],
  ["completo", DEBIT_A, coinDebited]
]) {
  for (const count of [1, 2]) {
    test(`T09e: débito propio ${name}: falla ${count === 1 ? "su checkpoint" : "también el registro de la compensación"} y conserva la salida`, async () => {
      const session = await afterCheckpoint(start, { quantityB });
      const order = await request(session);
      const restore = failWrites(applied, count);
      let result;
      try { result = await dispatchTradeRecoveryLocal(order); } finally { assert.equal(restore(), count); }
      assert.equal(result.outcome, "held");
      assert.equal(result.state, "EXECUTING");
      assert.equal(persisted.sessions[session.id].execution.discrepancy, undefined, "nadie ajeno cambió nada");
      assert.equal(actorWrites.some(entry => entry.rollback), count === 1, "sin registro no se compensa");
      await reloadAndPass();
      assert.deepEqual(persisted.sessions, {});
      assert.ok(states().every(state => state === "COMMITTED"));
      if (quantityB) {
        assert.deepEqual([["potion", actorA], ["potion", actorB], ["coin", actorA], ["coin", actorB]]
          .map(([item, actor]) => quantityOf(actor, item)), [7, 3, 5, 15]);
      } else assertExactTransfer();
    });
  }
}

test("T09f: falla el checkpoint del débito propio y a la vez otro cambia el origen: retenido, sin compensar", async () => {
  const session = await afterCheckpoint(CREDIT_B);
  const order = await request(session);
  const restore = failWrites(() => {
    if (!potionDebited()) return false;
    setQuantity(actorA, "potion", 5);
    return true;
  });
  let result;
  try { result = await dispatchTradeRecoveryLocal(order); } finally { assert.equal(restore(), 1); }
  assertHeld(session, result);
  assert.equal(result.reasonCode, "TRADE_EVIDENCE_CHANGED");
  assert.equal(quantityOf(actorA, "potion"), 5);
  assert.equal(actorWrites.length, 1);
  const { discrepancy } = persisted.sessions[session.id].execution;
  assert.deepEqual([discrepancy.before, discrepancy.expected, discrepancy.actual], [10, 7, 5]);
  await assertNoAction(session, "debit");
});

for (const [name, method, start] of [
  ["parcial", "updateEmbeddedDocuments", CREDIT_B], ["completo", "deleteEmbeddedDocuments", DEBIT_A]
]) {
  test(`T09g: débito ${name} aplicado cuya respuesta se pierde: sin acción en la ventana, y el pase lo termina una vez`, async () => {
    const session = await afterCheckpoint(start);
    const order = await request(session);
    const actor = name === "parcial" ? actorA : actorB;
    const original = actor[method];
    actor[method] = async (...args) => { await original(...args); throw new Error("se perdió la respuesta"); };
    const result = await dispatchTradeRecoveryLocal(order);
    actor[method] = original;
    assertHeld(session, result);
    await assertNoAction(session, "debit");
    await reloadAndPass();
    assert.deepEqual(persisted.sessions, {});
    assertExactTransfer();
  });
}

// ------------------------------------------------------------- T10–T15 concurrencia
test("T10: doble click: un solo cierre y la misma respuesta; con otro operationId, ya cerrado", async () => {
  const session = await afterCheckpoint(CREDIT_A);
  const order = await request(session);
  const [first, second] = await Promise.all([dispatchTradeRecoveryLocal(order), dispatchTradeRecoveryLocal(order)]);
  assert.deepEqual(first, second);
  assert.equal(actorWrites.length, 3);
  const before = domain();
  await assert.rejects(dispatchTradeRecoveryLocal({ ...order, operationId: "otro" }), error =>
    error.reasonCode === "TRADE_SESSION_ALREADY_CLOSED" && error.finalState === "COMPLETED");
  assert.deepEqual(domain(), before);
  assertExactTransfer();
});

test("T10b: dos acciones simultáneas con distinto operationId: una cierra y la otra se rechaza", async () => {
  const session = await afterCheckpoint(CREDIT_A);
  const order = await request(session);
  const results = await Promise.allSettled([
    dispatchTradeRecoveryLocal(order), dispatchTradeRecoveryLocal({ ...order, operationId: "gemelo" })
  ]);
  // Cuál llega primero no está definido; que cierre una sola, sí.
  const closed = results.filter(result => result.status === "fulfilled");
  const refused = results.filter(result => result.status === "rejected");
  assert.deepEqual([closed.length, refused.length], [1, 1]);
  assert.equal(closed[0].value.outcome, "closed");
  assert.equal(refused[0].reason.reasonCode, "TRADE_SESSION_ALREADY_CLOSED");
  assertExactTransfer();
});

// A→B→A en cada escritura (runtime e Items) de una reanudación y de un cierre,
// hasta que el corte pedido cae después de la última.
for (const [name, prepare, final, minimum] of [
  ["reanudación", () => afterCheckpoint(CREDIT_A), "COMPLETED", 10],
  ["cierre revertido", reverted, "INVALID", 3]
]) {
  test(`T11/T13: ${name}: A→B→A en cada frontera: A no mueve Items tras el relevo y hay un solo cierre`, async () => {
    let cut = 0;
    for (let reached = true; reached; ) {
      cut += 1;
      await restart();
      const session = await prepare();
      const order = await request(session);
      let seen = 0;
      let itemWrites = null;
      onSet = onActorWrite = () => {
        if (++seen !== cut) return;
        relayToB();
        itemWrites = actorWrites.length;
      };
      await dispatchTradeRecoveryLocal(order).catch(error => error);
      reached = itemWrites !== null;
      if (reached) assert.equal(actorWrites.length, itemWrites, `corte ${cut}: ningún Item después del relevo`);

      // A vuelve y recarga: decide desde lo durable, con otra confirmación.
      await reload();
      if (persisted.sessions[session.id]) {
        const current = await view(session);
        if (current.action) {
          assert.equal((await act(session)).state, final, `corte ${cut}`);
        } else {
          // Sólo un débito sin checkpoint queda sin acción; lo termina el pase normal.
          assert.equal(current.technical.field, "debit", `corte ${cut}`);
          await A.recoverTradeTransactionsAuthoritative();
        }
      }
      assert.deepEqual(persisted.sessions, {}, `corte ${cut}`);
      assert.equal(Object.values(persisted.operationReceipts).filter(({ result }) =>
        result?.id === session.id && result.state === final).length, 1, `corte ${cut}: un solo cierre`);
      if (final === "COMPLETED") assertExactTransfer(); else assertNoTransfer();
    }
    assert.ok(cut > minimum, `sólo ${cut - 1} fronteras recorridas`);
  });
}

test("T12: la acción espera el pase en curso, y un pase que llega durante la acción corre completo", async () => {
  const session = await afterCheckpoint(CREDIT_A);
  const order = await request(session);
  const hold = gate();
  const started = gate();
  onActorWrite = () => { started.open(); return hold.promise; };
  const action = dispatchTradeRecoveryLocal(order);
  // Espera el efecto, no una cantidad de turnos; si la acción termina antes, falla enseguida.
  await Promise.race([started.promise, action]);
  assert.equal(actorWrites.length, 1);
  const lastRun = persisted.recovery.lastRunAt;
  let passed = false;
  const pass = A.recoverTradeTransactionsAuthoritative().then(result => { passed = true; return result; });
  for (let turn = 0; turn < 20; turn += 1) await tick();
  assert.equal(passed, false);
  onActorWrite = null;
  hold.open();
  assert.equal((await action).outcome, "closed");
  assert.deepEqual(await pass, { recovered: [], required: [] });
  assert.notEqual(persisted.recovery.lastRunAt, lastRun, "es un pase propio, no la respuesta de la acción");
  assertExactTransfer();
});

test("T12b: si el pase que se espera cierra la sesión, la acción informa que ya estaba cerrada", async () => {
  const session = await afterCheckpoint(CREDIT_A);
  const order = await request(session);
  const pass = A.recoverTradeTransactionsAuthoritative();
  await assert.rejects(dispatchTradeRecoveryLocal(order), code("TRADE_SESSION_ALREADY_CLOSED"));
  await pass;
  assertExactTransfer();
});

test("T14: jugador, GM inactivo, GM no Primary y socket: rechazo sin escrituras", async () => {
  const session = await reverted();
  const order = await request(session);
  const before = structuredClone(persisted);
  await as(playerA, async () => {
    await assert.rejects(dispatchTradeRecoveryLocal(order), code("NOT_PRIMARY_GM"));
    await assert.rejects(tradeClientApi.recoverByGM(order), code("NOT_PRIMARY_GM"));
    await assert.rejects(tradeClientApi.getRecoveryView(session.id));
    await assert.rejects(tradeClientApi.getRecoveryReport(session.id));
    assert.throws(() => tradeClientApi.listReviews());
    await assert.rejects(tradeClientApi.openRecovery());
  });
  for (const requestingUserId of [playerA.id, gmB.id, "nadie"]) {
    await assert.rejects(A.recoverTradeSessionByGMAuthoritative(order, { requestingUserId }), code("NOT_PRIMARY_GM"));
  }
  assert.deepEqual(await dispatchTradeSocketCommand({ action: "mtrolTradeGMRecover", payload: order, requestingUserId: gmA.id }),
    { handled: false, result: null });
  assert.deepEqual(await dispatchTradeSocketCommand({ action: "trade.gm-recover", payload: order, requestingUserId: gmA.id }),
    { handled: false, result: null });
  assert.deepEqual(persisted, before);
});

test("T15: dos GM: el que no es Primary ve lo mismo y quién puede cerrar; sólo actúa el Primary", async () => {
  const session = await reverted();
  gmB.active = true; // B pasa a ser Primary por id más bajo
  gmB.name = "Ana";
  const current = await view(session);
  assert.equal(current.verdict, "REVERTED_PROVEN");
  assert.equal(current.action, null);
  assert.equal(current.actionNotice, "Sólo puede cerrarlo el GM principal: Ana");
  await assert.rejects(tradeClientApi.recoverByGM(await request(session)), code("NOT_PRIMARY_GM"));
  assert.ok(persisted.sessions[session.id]);
  await as(gmB, async () => {
    await B.initializeTradeAuthority();
    const { executionId, verdict, evidence, action } = await B.getTradeRecoveryView(session.id);
    assert.equal(action.id, "close-reverted");
    const result = await B.recoverTradeSessionByGMAuthoritative(
      { sessionId: session.id, executionId, expectedVerdict: verdict, evidence, operationId: "de-b" }, { requestingUserId: gmB.id });
    assert.equal(result.state, "INVALID");
  });
  assert.deepEqual(await view(session), { sessionId: session.id, closed: true, finalState: "INVALID" });
  assert.deepEqual(tradeClientApi.listReviews(), []);
});

test("T-LIVE: una ejecución viva en este cliente no se toca", async () => {
  const session = await negotiateReadyForLastConfirm();
  const hold = gate();
  onActorWrite = () => hold.promise;
  const live = lastConfirm(session);
  while (!actorWrites.length) await tick();
  const { executionId } = persisted.sessions[session.id].execution;
  await assert.rejects(dispatchTradeRecoveryLocal({
    sessionId: session.id, executionId, expectedVerdict: "RESUMABLE", evidence: "x", operationId: "viva"
  }), code("TRADE_EXECUTION_LIVE"));
  onActorWrite = null;
  hold.open();
  await live;
  assertExactTransfer();
});

// ------------------------------------------------------------- T16–T23
test("T16: personaje u objeto ausente: la ventana lo informa en lugar de fallar", async () => {
  const session = await reverted();
  dropItem(actorA, "potion");
  let current = await assertNoAction(session, "debit");
  assert.equal(current.items[0].nowText, "no está");
  assert.equal(current.items[0].wrong, true);
  onUuid = uuid => { if (uuid === actorB.uuid) throw new Error("no se puede leer"); };
  current = await assertNoAction(session);
  assert.equal(current.title, "actor-a ↔ actor-b");
});

test("T17: el informe sólo lleva los campos permitidos", async () => {
  const session = await afterCheckpoint(CREDIT_A);
  const secret = "SEÑUELO";
  game.system = { version: "1.4.5-prueba", description: secret };
  actorA.items.get("potion").system.descripcion = secret;
  actorA.items.get("potion").flags.otro = secret;
  addItem(actorA, secret, 1);
  receiptOf().error = secret;
  receiptOf().prepared.plan.entries[0].snapshot.flags = { nota: secret };
  persisted.sessions[session.id].notes = secret;
  const report = await tradeClientApi.getRecoveryReport(session.id);
  const text = JSON.stringify(report);
  assert.equal(text.includes(secret), false);
  for (const userId of [playerA.id, playerB.id, gmA.id]) assert.equal(text.includes(`"${userId}"`), false);
  assert.deepEqual(Object.keys(report), ["report", "schemaVersion", "systemVersion", "generatedAt", "sessionId", "executionId", "state", "revision",
    "verdict", "detail", "discrepancy", "review", "participants", "items", "credits", "receipt", "reservations"]);
  assert.deepEqual(report.items.map(({ agreed, before, now }) => [agreed, before, now]), [[3, 10, 10], [20, 20, 20]]);
  assert.equal(report.systemVersion, "1.4.5-prueba", "§6: el informe dice con qué versión se generó");
});

test("T18 (GMR-H1): en RECOVERY_REQUIRED el monitor no ofrece cancelar y dice adónde ir", async () => {
  const session = await reverted();
  const monitor = await buildGMTradeMonitorView({ session: persisted.sessions[session.id], user: gmA });
  assert.deepEqual([monitor.canCancel, monitor.canReview], [false, true]);
  assert.match(monitor.cancelDisabledReason, /Comercios en revisión/);
});

test("T20: diferencia registrada y luego corregida: se ven antes, diferencia y ahora, sin acción", async () => {
  const session = await reverted();
  setQuantity(actorA, "potion", 7);
  await A.recoverTradeTransactionsAuthoritative();
  assert.equal((await view(session)).items[0].wrong, true);
  setQuantity(actorA, "potion", 10);
  const current = await assertNoAction(session);
  const [item] = current.items;
  assert.deepEqual([item.beforeText, item.nowText, item.wrong], ["10", "10", false], "lo repuesto no se marca como distinto ahora");
  assert.match(current.discrepancy.text, /encontró 7/);
  assert.ok(current.discrepancy.at > 0);
});

for (const [name, prepare] of [["revertido", reverted], ["completado", completed], ["reanudable", () => afterCheckpoint(CREDIT_A)]]) {
  for (const [how, change] of [
    ["plan con un origen repetido", session => { const { plan } = receiptOf().prepared; plan.entries[1] = structuredClone(plan.entries[0]); }],
    ["línea de base sin un origen", session => { persisted.sessions[session.id].execution.sourceQuantities.pop(); }],
    ["plan con otra cantidad inicial", () => { receiptOf().prepared.plan.entries[0].sourceQuantity = 9; }]
  ]) {
    test(`T21: ${name}, ${how}: INSUFFICIENT por la línea de base`, async () => {
      const session = await prepare();
      change(session);
      assert.match((await assertNoAction(session)).technical.field, /^baseline\./);
      await assert.rejects(act(session), code("TRADE_EVIDENCE_INSUFFICIENT"));
      assert.deepEqual(actorWrites, []);
    });
  }
}

test("T22: el operationId queda ligado a la evidencia: otra evidencia se rechaza, la misma se repite sin actuar", async () => {
  const session = await afterCheckpoint(CREDIT_A);
  const order = await request(session);
  const result = await dispatchTradeRecoveryLocal(order);
  const before = domain();
  assert.deepEqual(await dispatchTradeRecoveryLocal(order), result);
  await assert.rejects(dispatchTradeRecoveryLocal({ ...order, evidence: "otra" }));
  assert.deepEqual(domain(), before);
});

for (const complete of [true, false]) {
  test(`T23: reanudación que falla con rollback ${complete ? "completo" : "incompleto"}: held, nunca closed`, async () => {
    const session = await afterCheckpoint(CREDIT_A);
    // El segundo crédito se crea, pero su checkpoint no se puede guardar.
    const original = game.settings.set;
    game.settings.set = async function(scope, key, value) {
      const steps = Object.values(value.receipts).find(entry => entry.command === "trade.commit").checkpoints;
      if (Object.keys(steps).some(step => step.startsWith(CREDIT_B)) && !steps.rollback) throw new Error("setting no disponible");
      return original.call(game.settings, scope, key, value);
    };
    const remove = actorA.deleteEmbeddedDocuments;
    if (!complete) actorA.deleteEmbeddedDocuments = async () => { throw new Error("baja rechazada"); };
    let result;
    try { result = await act(session); } finally {
      game.settings.set = original;
      actorA.deleteEmbeddedDocuments = remove;
    }
    assert.equal(result.outcome, "held");
    assert.ok(persisted.sessions[session.id]);
    assert.equal(result.itemsChanged, !complete);
    // Lo que sigue se decide desde lo durable.
    const current = await view(session);
    assert.equal(current.verdict, "RESUMABLE");
    assert.equal((await act(session)).state, "COMPLETED");
    assertExactTransfer();
  });
}

test("T23b: una escritura tardía de A después del relevo deja sin valor lo que B confirmó", async () => {
  const session = await afterCheckpoint(CREDIT_B);
  gmB.active = true;
  await as(gmB, async () => {
    await B.initializeTradeAuthority();
    const { executionId, verdict, evidence } = await B.getTradeRecoveryView(session.id);
    setQuantity(actorA, "potion", 7); // el débito que A había despachado llega ahora
    await assert.rejects(B.recoverTradeSessionByGMAuthoritative(
      { sessionId: session.id, executionId, expectedVerdict: verdict, evidence, operationId: "tarde" }, { requestingUserId: gmB.id }
    ), code("TRADE_EVIDENCE_CHANGED"));
    assert.equal((await B.getTradeRecoveryView(session.id)).verdict, "INSUFFICIENT");
  });
  assert.deepEqual(actorWrites, []);
});

// Pedido de Codex: retención manual y reconexión automática, por separado.
test("LIMITE: con un débito sin checkpoint el panel retiene y el pase automático de #41 lo termina", async () => {
  const session = await afterWrite(3);
  await assertNoAction(session, "debit");
  await A.recoverTradeTransactionsAuthoritative();
  assertExactTransfer();
  assert.deepEqual(persisted.sessions, {});
});

test("LIMITE: con una discrepancia registrada por la acción, el pase automático no completa si el estado final no coincide", async () => {
  const session = await afterCheckpoint(CREDIT_B);
  const order = await request(session);
  onSet = () => {
    if (!Object.keys(receiptOf().checkpoints).some(key => key.startsWith(DEBIT_A))) return;
    onSet = null;
    setQuantity(actorA, "potion", 10);
  };
  assertHeld(session, await dispatchTradeRecoveryLocal(order));
  await A.recoverTradeTransactionsAuthoritative();
  assert.ok(persisted.sessions[session.id], "sigue retenido");
  assert.equal(states().includes("COMMITTED"), false);
  // El pase intenta la baja pendiente y la deshace: nadie pierde nada.
  assert.deepEqual([quantityOf(actorA, "potion"), quantityOf(actorB, "coin")], [10, 20]);
  await assertNoAction(session, "debit");
});

test("AUDITORIA: el historial del cierre nombra al GM que actuó", async () => {
  const session = await reverted();
  await act(session);
  const [record] = await tradeAuditService.getHistory({}, gmA);
  assert.equal(record.sessionId, session.id);
  assert.ok(record.timeline.some(event => event.type === "recovery" && event.message.includes(gmA.id)));
});

test("AVISO: el Primary recibe un aviso por comercio, no uno por pase", async () => {
  const session = await reverted();
  setQuantity(actorA, "potion", 7);
  const notices = [];
  globalThis.Hooks = { callAll: (name, ids) => { if (name === "mtrolTradeReviewRequired") notices.push(ids); } };
  try {
    await A.recoverTradeTransactionsAuthoritative();
    await A.recoverTradeTransactionsAuthoritative();
  } finally { delete globalThis.Hooks; }
  assert.deepEqual(notices, [[session.id]]);
});

// ------------------------------------------------------------- ventana
class FakeApplication {
  renders = 0;
  async _prepareContext() { return {}; }
  _onRender() {}
  render() { this.renders += 1; return this; }
  async close() {}
}
const dialogs = [];
let answer = true;
foundry.utils.escapeHTML = value => value.replaceAll("<", "&lt;");
foundry.applications = {
  api: {
    ApplicationV2: FakeApplication,
    HandlebarsApplicationMixin: Base => class extends Base {},
    DialogV2: { async confirm(config) { dialogs.push(config); return typeof answer === "function" ? answer() : answer; } }
  }
};
const { MtrolTradeRecoveryApp } = await import("../scripts/ui/trade-recovery-app.js");

// Abre la ventana y devuelve una función que pulsa uno de sus botones.
async function openWindow(api = tradeClientApi) {
  const app = new MtrolTradeRecoveryApp({ api });
  const context = await app._prepareContext();
  const listeners = {};
  const button = { dataset: { recoveryAction: "recover" }, addEventListener: (_type, listener) => { listeners.recover = listener; } };
  app.element = { querySelectorAll: selector => selector === "[data-recovery-action]" ? [button] : [] };
  app._onRender();
  return { app, context, click: () => listeners.recover({ preventDefault() {} }) };
}
const settle = async app => { while (app.busy) await tick(); };

test("UI: confirma con lo que se ve, actúa una vez aunque se pulse dos y muestra el cierre", async () => {
  const session = await afterCheckpoint(CREDIT_A);
  dialogs.length = 0;
  answer = true;
  const { app, context, click } = await openWindow();
  assert.equal(context.view.sessionId, session.id);
  click();
  click();
  await settle(app);
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].content, /puede mover objetos[\s\S]*coin ×20/);
  assertExactTransfer();
  const after = await app._prepareContext();
  assert.deepEqual([after.reviews, after.view, after.notice.ok], [[], null, true]);
});

test("UI: si los datos cambian con el diálogo abierto, no actúa y lo dice", async () => {
  await reverted();
  answer = () => { setQuantity(actorA, "potion", 7); return true; };
  const { app, click } = await openWindow();
  click();
  await settle(app);
  assert.match(app.notice.text, /No se hizo nada/);
  assert.deepEqual([sets.length > 0, actorWrites, Object.keys(persisted.sessions).length], [true, [], 1]);
});

test("UI: cancelar el diálogo no hace nada; una falla sin motivo conocido se informa como resultado desconocido", async () => {
  await reverted();
  answer = false;
  const { app, click } = await openWindow();
  click();
  await settle(app);
  assert.deepEqual([app.notice, sets], [null, []]);
  answer = true;
  const broken = await openWindow({ ...tradeClientApi, recoverByGM: async () => { throw new Error("se cortó"); } });
  broken.click();
  await settle(broken.app);
  assert.equal(broken.app.notice.ok, false);
  assert.match(broken.app.notice.text, /No se pudo comprobar el resultado/);
});

test("T19: guardrail: el paquete no escribe reservas ni Items por su cuenta ni abre una ruta remota", () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const own = ["scripts/trade/trade-recovery-diagnosis.js", "scripts/ui/trade-recovery-app.js", "scripts/trade/trade-gm-view-model.js"];
  const authority = read("scripts/trade/trade-authority.js");
  const section = authority.slice(authority.indexOf("TRADE-GM-RECOVERY-01 (contrato R4)"), authority.indexOf("export async function cancelTradeSessionAuthoritative"));
  assert.ok(section.length > 2000);
  for (const text of [...own.map(read), section]) {
    assert.doesNotMatch(text, /\.(?:transition|release|rollback|mutateReservationSet)\(/);
    assert.doesNotMatch(text, /\.(?:update|setFlag|createEmbeddedDocuments|updateEmbeddedDocuments|deleteEmbeddedDocuments)\(/);
    assert.doesNotMatch(text, /settings\.set\(/);
  }
  const commands = read("scripts/runtime/trade-commands.js");
  const table = commands.slice(commands.indexOf("SOCKET_COMMANDS"), commands.indexOf("});"));
  assert.doesNotMatch(table, /gm-recover/);
  assert.doesNotMatch(read("scripts/core/sockets.js"), /gm-recover|GMRecover|dispatchTradeRecoveryLocal/);
  assert.doesNotMatch(read("templates/apps/trade-recovery-app.html"), /forzar|liberar|data-recovery-action="(?!reevaluate|export|recover")/i);
});
// ------------------------------------------------------------- ST-H1: fidelidad y conservación en la sesión
const DISPATCH_A = "debit-dispatch:0";
const closedAs = () => [persisted.sessions, [...new Set(states())]];

test("ST-H1: corte con la intención de débito guardada: el relevado no debita y «Reintentar» termina una sola vez", async () => {
  const session = await afterCheckpoint(DISPATCH_A);
  assert.deepEqual([quantityOf(actorA, "potion"), quantityOf(actorB, "potion")], [10, 3], "sin débito tras el relevo");
  const names = Object.keys(receiptOf().checkpoints);
  assert.ok(names.some(name => name.startsWith(DISPATCH_A)));
  assert.equal(names.some(name => name.startsWith(DEBIT_A)), false);
  assert.equal((await view(session)).verdict, "RESUMABLE");
  const result = await act(session);
  assert.deepEqual([result.outcome, result.state], ["closed", "COMPLETED"]);
  assert.equal(actorWrites.length, 2, "sólo los dos débitos");
  assertExactTransfer();
  assert.deepEqual(closedAs(), [{}, ["COMMITTED"]]);
});

test("ST-H1: corte con la intención de débito guardada: el pase automático la termina una sola vez", async () => {
  await afterCheckpoint(DISPATCH_A);
  await A.recoverTradeTransactionsAuthoritative();
  assertExactTransfer();
  assert.deepEqual(closedAs(), [{}, ["COMMITTED"]]);
});

test("ST-H1: «Reintentar» no toma su propia intención de débito por un cambio ajeno", async () => {
  const session = await afterCheckpoint(CREDIT_B);
  assert.equal((await act(session)).state, "COMPLETED");
  assert.ok(Object.keys(receiptOf().checkpoints ?? {}).length === 0 ||
    Object.keys(receiptOf().checkpoints).some(name => name.startsWith("debit-dispatch:")));
  assertExactTransfer();
});

test("ST-H1 (C): el objeto creado desaparece antes del débito: no se descuenta ni se da por completado", async () => {
  const session = await negotiateReadyForLastConfirm();
  let removed = false;
  onSet = () => {
    if (removed || !Object.keys(receiptOf()?.checkpoints ?? {}).some(name => name.startsWith(CREDIT_B))) return;
    removed = true;
    dropItem(actorB, "potion");
  };
  await assert.rejects(lastConfirm(session));
  assert.equal(removed, true);
  assertNoTransfer();
  assert.notEqual(receiptOf().status, "completed");
  assert.deepEqual(closedAs(), [{}, ["ROLLED_BACK"]], "revertido y con las reservas libres");
});

for (const [name, method, pick] of [
  ["(D) el alta", "createEmbeddedDocuments", () => actorB],
  ["(B) el débito parcial", "updateEmbeddedDocuments", () => actorA],
  ["(B) el débito completo", "deleteEmbeddedDocuments", () => actorB]
]) {
  test(`ST-H1 ${name} se aplica y su respuesta se pierde: vuelve a la cantidad inicial y libera las reservas`, async () => {
    const session = await negotiateReadyForLastConfirm();
    const actor = pick();
    const original = actor[method];
    let lost = false;
    actor[method] = async (...args) => {
      const made = await original(...args);
      if (!lost) { lost = true; throw new Error("se perdió la respuesta"); }
      return made;
    };
    await assert.rejects(lastConfirm(session), /fue revertida/);
    assert.equal(lost, true);
    assertNoTransfer();
    assert.equal(receiptOf().failureSafety, "rolled-back");
    assert.deepEqual(closedAs(), [{}, ["ROLLED_BACK"]]);
    assert.deepEqual(persisted.recovery.reviews, {});
  });
}
