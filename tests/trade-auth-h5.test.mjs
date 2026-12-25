// TRADE-AUTH-01 (H5): un GM obsoleto no sobrescribe `tradeRuntime` por ninguno
// de los escritores Trade (sesiones, marcador de recovery, receipts).
//
// Dos clientes: A (`z-gm`, módulo real) y B (`a-gm`, segunda instancia del
// módulo de autoridad Trade, con su propia memoria y epoch). Comparten el valor
// durable de la setting. `game.user` se conmuta con `as()`; no hay servidor
// Foundry ni CAS, igual que en el contrato real.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setAuthorityWriteProbe } from "../scripts/runtime/authority-boundary.js";

let randomId = 0;
globalThis.foundry = {
  utils: {
    duplicate: value => structuredClone(value),
    deepClone: value => structuredClone(value),
    randomID: () => `h5-${++randomId}`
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
const { handleTradeActorDeleted, handleTradeItemMutation, handleTradeTokenDeleted, handleTradeUserConnection } =
  await import("../scripts/trade/trade-lifecycle-service.js");
const { dispatchTradeCommandLocal } = await import("../scripts/runtime/trade-commands.js");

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
const setsAfterRelayBy = user => sets.filter(entry => entry.relayed && entry.by === user.id);
const quantityOf = (actor, name) => actor.items.filter(item => item.name === name)
  .reduce((total, item) => total + item.system.cantidad, 0);

test.beforeEach(async () => {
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
  const scene = { uuid: "Scene.h5", grid: { type: 1, size: 100 } };
  tokens = Object.fromEntries([[actorA, 0], [actorB, 100]].map(([actor, x]) => {
    const uuid = `${scene.uuid}.Token.${actor.id}`;
    return [uuid, { uuid, actor, parent: scene, x, y: 0, width: 1, height: 1, elevation: 0 }];
  }));
  await A.initializeTradeAuthority();
  sets = [];
  actorWrites = [];
});

let operation = 0;
async function negotiate() {
  let session = await A.createTradeSessionAuthoritative({
    participantAActorUuid: actorA.uuid, participantATokenUuid: "Scene.h5.Token.actor-a",
    participantBActorUuid: actorB.uuid, participantBTokenUuid: "Scene.h5.Token.actor-b",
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
async function negotiateReadyForLastConfirm() {
  let session = await negotiate();
  await offer(session, "participantA", 3);
  session = await offer(session, "participantB", 20);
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

// ---------------------------------------------------------------- escritor 1
test("H5-S1: orden retenida en A antes del relevo no pisa la cancelación hecha por B", async () => {
  const session = await negotiate();
  const hold = gate();
  onUuid = () => hold.promise;
  const late = offer(session, "participantA", 2).then(() => null, error => error);
  await tick();
  relayToB();
  onUuid = null;
  await as(gmB, async () => {
    await B.reconcileTradeAuthority();
    await B.cancelTradeSessionByGMAuthoritative({ sessionId: session.id, operationId: "b-cancel" }, { requestingUserId: gmB.id });
  });
  const afterB = structuredClone(persisted);
  assert.equal(afterB.sessions[session.id], undefined);
  hold.open();
  assert.ok(STALE(await late), "A debe rechazar por autoridad");
  assert.deepEqual(persisted, afterB);
  assert.deepEqual(setsAfterRelayBy(gmA), []);
});

test("H5-S2: relevo entre la escritura del ledger y la de sesiones: A no inicia la segunda", async () => {
  const session = await negotiate();
  sets = [];
  onSet = () => { if (sets.length === 1) relayToB(); };
  const error = await offer(session, "participantA", 2).then(() => null, value => value);
  assert.ok(STALE(error));
  assert.equal(sets.length, 1, "sólo la escritura del ledger, enviada antes del relevo");
  assert.deepEqual(persisted.sessions[session.id].offers.participantA, []);
});

test("H5-S3: adopción iniciada por A y relevada a mitad no persiste ni lanza", async () => {
  await negotiate();
  const before = structuredClone(persisted);
  sets = [];
  onGet = () => { onGet = null; relayToB(); };
  const result = await A.reconcileTradeAuthority();
  assert.equal(result.primary, false);
  assert.equal(result.authorityLost, true);
  assert.deepEqual(sets, []);
  assert.deepEqual(persisted, before);
});

test("H5-S4: A recupera la primacía con memoria vieja (A→B→A) y no resucita la sesión cancelada por B", async () => {
  const session = await negotiate();
  relayToB();
  await as(gmB, async () => {
    await B.reconcileTradeAuthority();
    await B.cancelTradeSessionByGMAuthoritative({ sessionId: session.id, operationId: "b-cancel-2" }, { requestingUserId: gmB.id });
  });
  relayBackToA();
  // Orden legítima de A antes de que corra su propia reconciliación.
  const fresh = await negotiate();
  assert.notEqual(fresh.id, session.id);
  assert.deepEqual(Object.keys(persisted.sessions), [fresh.id]);
  assert.ok(persisted.operationReceipts["b-cancel-2"], "los receipts de B se conservan");
  assert.equal(persisted.authority.gmUserId, gmA.id);
});

test("H5-S5: una orden caducada que falla después de la nueva adopción no restaura la memoria vieja", async () => {
  const session = await negotiate();
  const hold = gate();
  let held = false;
  // Retiene la orden dentro del store (resolución de cantidad real).
  const resolver = A.tradeSessionStore.resolveRealQuantity;
  A.tradeSessionStore.setQuantityResolver(async reference => { held = true; await hold.promise; return resolver(reference); });
  const late = offer(session, "participantA", 2).then(() => null, error => error);
  while (!held) await tick();
  relayToB();
  await as(gmB, async () => {
    await B.reconcileTradeAuthority();
    await B.cancelTradeSessionByGMAuthoritative({ sessionId: session.id, operationId: "b-cancel-3" }, { requestingUserId: gmB.id });
  });
  relayBackToA();
  const adoption = A.reconcileTradeAuthority();
  A.tradeSessionStore.setQuantityResolver(resolver);
  hold.open();
  assert.ok(STALE(await late));
  await adoption;
  assert.equal(A.tradeSessionStore.getSession(session.id), null);
  const fresh = await negotiate();
  assert.deepEqual(Object.keys(persisted.sessions), [fresh.id]);
});

// ---------------------------------------------------------------- escritor 2
test("H5-R1: el marcador de recovery no se escribe si A perdió la primacía durante el pase", async () => {
  const before = structuredClone(persisted);
  onGet = () => { onGet = null; relayToB(); };
  const result = await A.recoverTradeTransactionsAuthoritative();
  assert.equal(result.authorityLost, true);
  assert.deepEqual(sets, []);
  assert.deepEqual(persisted, before);
});

test("H5-R2: el marcador se sigue escribiendo con el Primary vigente", async () => {
  const result = await A.recoverTradeTransactionsAuthoritative();
  assert.deepEqual(result, { recovered: [], required: [] });
  assert.equal(sets.length, 1);
  assert.equal(persisted.recovery.lastResult, "recovered");
});

// ---------------------------------------------------------------- escritor 3
for (const [name, trigger] of [
  ["tras el primer crédito", kind => kind === "create"],
  ["tras el débito parcial", kind => kind === "update"],
  ["tras el débito total", kind => kind === "delete"]
]) {
  test(`H5-T1: relevo ${name}: A no escribe ni compensa, B completa una sola vez`, async () => {
    const session = await negotiateReadyForLastConfirm();
    onActorWrite = kind => { if (!relayed && trigger(kind)) relayToB(); };
    const error = await lastConfirm(session).then(() => null, value => value);
    assert.ok(STALE(error));
    assert.deepEqual(setsAfterRelayBy(gmA), []);
    assert.deepEqual(actorWrites.filter(entry => entry.relayed), []);
    assert.equal(actorWrites.some(entry => entry.rollback), false);

    await as(gmB, () => B.reconcileTradeAuthority());
    assertExactTransfer();
    assert.deepEqual(persisted.sessions, {});
    assert.ok(Object.values(persisted.reservations).every(record => record.state === "COMMITTED"));

    // Idempotencia: otra reconciliación y otro pase no repiten efectos.
    const writes = actorWrites.length;
    await as(gmB, async () => { await B.reconcileTradeAuthority(); await B.recoverTradeTransactionsAuthoritative(); });
    assert.equal(actorWrites.length, writes);
    assertExactTransfer();
  });
}

test("H5-T2: relevo durante la escritura de un checkpoint: A no inicia el efecto siguiente", async () => {
  const session = await negotiateReadyForLastConfirm();
  onSet = value => {
    const receipt = Object.values(value.receipts).find(entry => entry.command === "trade.commit");
    if (!relayed && Object.keys(receipt?.checkpoints ?? {}).length === 1) relayToB();
  };
  assert.ok(STALE(await lastConfirm(session).then(() => null, value => value)));
  assert.equal(actorWrites.length, 1);
  assert.deepEqual(setsAfterRelayBy(gmA), []);
  onSet = null;
  await as(gmB, () => B.reconcileTradeAuthority());
  assertExactTransfer();
});

test("H5-T3: relevo antes de cualquier efecto: B cierra la sesión sin transferir y libera la capacidad", async () => {
  const session = await negotiateReadyForLastConfirm();
  onSet = value => { if (!relayed && value.sessions[session.id]?.state === "EXECUTING") relayToB(); };
  assert.ok(STALE(await lastConfirm(session).then(() => null, value => value)));
  onSet = null;
  assert.equal(persisted.sessions[session.id].state, "EXECUTING");
  await as(gmB, () => B.reconcileTradeAuthority());
  assertNoTransfer();
  assert.equal(actorWrites.length, 0);
  assert.deepEqual(persisted.sessions, {});
  assert.ok(Object.values(persisted.reservations).every(record => record.state === "ROLLED_BACK"));
});

test("H5-T3b: una sesión EXECUTING con reservas ya en RECOVERY_REQUIRED no bloquea la adopción", async () => {
  const session = await negotiateReadyForLastConfirm();
  onActorWrite = kind => { if (!relayed && kind === "delete") relayToB(); };
  await lastConfirm(session).catch(() => null);
  for (const record of Object.values(persisted.reservations)) record.state = "RECOVERY_REQUIRED";
  await as(gmB, () => B.reconcileTradeAuthority());
  assertExactTransfer();
  assert.deepEqual(persisted.sessions, {});
  assert.deepEqual(persisted.resourceCapacityQuarantines, {});
});

test("H5-T4: A→B→A en medio del intercambio: A recupera con su nueva época y completa una sola vez", async () => {
  const session = await negotiateReadyForLastConfirm();
  let reconciliation = null;
  onActorWrite = kind => {
    if (reconciliation || kind !== "create") return;
    relayToB();
    void A.reconcileTradeAuthority(); // A observa que ya no es Primary
    relayBackToA();
    reconciliation = A.reconcileTradeAuthority();
  };
  assert.ok(STALE(await lastConfirm(session).then(() => null, value => value)));
  await reconciliation;
  assertExactTransfer();
  assert.deepEqual(persisted.sessions, {});
});

test("H5-T5: un fallo ordinario del débito sigue revirtiéndose con el Primary vigente", async () => {
  const session = await negotiateReadyForLastConfirm();
  let failed = false;
  const original = actorA.updateEmbeddedDocuments;
  actorA.updateEmbeddedDocuments = async (...args) => {
    if (!failed) { failed = true; throw new Error("débito rechazado"); }
    return original(...args);
  };
  const error = await lastConfirm(session).then(() => null, value => value);
  assert.equal(error.rollbackSucceeded, true);
  assertNoTransfer();
  assert.deepEqual(persisted.sessions, {});
});

test("H5-C1: el receipt del comando no se escribe tras el relevo y el reintento en B no duplica", async () => {
  const session = await negotiate();
  const payload = {
    sessionId: session.id, participantKey: "participantA", operationId: "cmd-offer", transactionId: "cmd-offer",
    entries: [{ itemUuid: actorA.items[0].uuid, itemId: "potion", quantity: 2 }]
  };
  onSet = value => { if (value.sessions[session.id]?.offers.participantA.length) relayToB(); };
  const error = await dispatchTradeCommandLocal("mtrolTradeSetOffer", payload, playerA.id).then(() => null, value => value);
  assert.ok(STALE(error));
  assert.deepEqual(setsAfterRelayBy(gmA), []);
  onSet = null;
  await as(gmB, async () => {
    await B.reconcileTradeAuthority();
    const again = await B.setTradeOfferAuthoritative(payload, { requestingUserId: playerA.id });
    assert.equal(again.revision, 1);
  });
  assert.equal(persisted.sessions[session.id].revision, 1);
});

// ------------------------------------------------------------ compatibilidad
test("H5-K1: flujo legítimo completo por comandos, con una reconexión de jugador en el medio", async () => {
  let session = await negotiate();
  await offer(session, "participantA", 3);
  await A.reconcileTradeAuthority();
  session = await offer(session, "participantB", 20);
  for (const [key, player] of [["participantA", playerA], ["participantB", playerB]]) {
    await dispatchTradeCommandLocal("mtrolTradeConfirm", {
      sessionId: session.id, participantKey: key, revision: session.revision, operationId: `k1-${key}`
    }, player.id);
  }
  assertExactTransfer();
  assert.deepEqual(persisted.sessions, {});
  // Replay del último comando: mismo resultado, ningún efecto.
  const writes = actorWrites.length;
  const replay = await dispatchTradeCommandLocal("mtrolTradeConfirm", {
    sessionId: session.id, participantKey: "participantB", revision: session.revision, operationId: "k1-participantB"
  }, playerB.id);
  assert.equal(replay.session.state, "COMPLETED");
  assert.equal(actorWrites.length, writes);
});

test("H5-K2: otra pestaña del mismo GM que adoptó el registro no deja bloqueada a la primera", async () => {
  const session = await negotiate();
  await B.reconcileTradeAuthority(); // segunda pestaña: mismo usuario, otro epoch
  await B.pauseTradeSessionAuthoritative({ sessionId: session.id, operationId: "tab2-pause" }, { requestingUserId: gmA.id });
  const resumed = await A.resumeTradeSessionAuthoritative({ sessionId: session.id, operationId: "tab1-resume" }, { requestingUserId: gmA.id });
  assert.equal(resumed.state, "NEGOTIATING");
  assert.ok(persisted.operationReceipts["tab2-pause"]);
});

test("H5-K5: una reconexión en plena ejecución no pone en cuarentena la reserva ni duplica el intercambio", async () => {
  const session = await negotiateReadyForLastConfirm();
  let reconciliation = null;
  onActorWrite = () => { reconciliation ??= A.reconcileTradeAuthority(); };
  const completed = await lastConfirm(session);
  await reconciliation;
  assert.equal(completed.state, "COMPLETED");
  assertExactTransfer();
  assert.deepEqual(persisted.sessions, {});
  assert.deepEqual(persisted.resourceCapacityQuarantines, {});
});

test("H5-K3: un GM secundario o un jugador no escriben; el Primary sí", async () => {
  const session = await negotiate();
  const before = structuredClone(persisted);
  relayToB();
  relayed = false;
  await assert.rejects(A.pauseTradeSessionAuthoritative({ sessionId: session.id, operationId: "no" }, { requestingUserId: gmA.id }));
  await assert.rejects(A.tradeSessionStore.pauseSession({ sessionId: session.id, authorityUserId: gmA.id, requestingUserId: gmA.id, operationId: "no-2" }), STALE);
  assert.deepEqual(persisted, before);
});

test("H5-K4: toda escritura de sesiones, marcador y receipts cruza la frontera con probe", async () => {
  const events = [];
  const previous = setAuthorityWriteProbe(event => events.push(event));
  try {
    sets = [];
    const session = await A.createTradeSessionAuthoritative({
      participantAActorUuid: actorA.uuid, participantATokenUuid: "Scene.h5.Token.actor-a",
      participantBActorUuid: actorB.uuid, participantBTokenUuid: "Scene.h5.Token.actor-b",
      participantBUserId: playerB.id, operationId: "k4"
    }, { requestingUserId: playerA.id });
    assert.ok(session.id);
    await A.recoverTradeTransactionsAuthoritative();
  } finally { setAuthorityWriteProbe(previous); }
  assert.equal(sets.length, 2);
  assert.equal(events.filter(event => event.label === "tradeRuntime:settings.set" && event.phase === "start").length, 2);
});

// ------------------------------------------------- R2 · P1-H5-01 compensación
const tradeReceipt = () => Object.values(persisted.receipts).find(entry => entry.command === "trade.commit");
// Falla el débito total de B con efectos previos ya confirmados: créditos en
// ambos Actors y débito parcial de A. Obliga a compensar tres escrituras.
function failFirstDelete() {
  const original = actorB.deleteEmbeddedDocuments;
  let failed = false;
  actorB.deleteEmbeddedDocuments = async (...args) => {
    if (!failed) { failed = true; throw new Error("débito rechazado"); }
    return original(...args);
  };
}
let compensations = 0;
const isCompensation = () => actorWrites.at(-1)?.rollback === true && ++compensations;
for (const [name, arm] of [
  ["al registrar la intención de compensar", () => {
    onSet = () => { if (!relayed && tradeReceipt()?.checkpoints?.rollback) relayToB(); };
  }],
  ["tras restituir el origen", () => {
    onActorWrite = () => { if (!relayed && isCompensation() === 1) relayToB(); };
  }],
  ["tras retirar el primer crédito", () => {
    onActorWrite = () => { if (!relayed && isCompensation() === 2) relayToB(); };
  }],
  ["tras la última compensación", () => {
    onActorWrite = () => { if (!relayed && isCompensation() === 3) relayToB(); };
  }]
]) {
  test(`H5-R2-01: relevo ${name}: A interrumpe la compensación y B termina una sola vez`, async () => {
    const session = await negotiateReadyForLastConfirm();
    compensations = 0;
    failFirstDelete();
    arm();
    assert.ok(STALE(await lastConfirm(session).then(() => null, value => value)));
    assert.equal(relayed, true);
    assert.deepEqual(actorWrites.filter(entry => entry.relayed), [], "ninguna compensación después del relevo");
    assert.deepEqual(setsAfterRelayBy(gmA), []);
    assert.equal(persisted.sessions[session.id].state, "EXECUTING");
    assert.ok(tradeReceipt().prepared, "el recovery durable se conserva");

    onSet = onActorWrite = null;
    await as(gmB, () => B.reconcileTradeAuthority());
    assertExactTransfer();
    assert.deepEqual(persisted.sessions, {});
    const writes = actorWrites.length;
    await as(gmB, async () => { await B.reconcileTradeAuthority(); await B.recoverTradeTransactionsAuthoritative(); });
    assert.equal(actorWrites.length, writes);
  });
}

test("H5-R2-01b: relevo entre el receipt revertido y el cierre: B cierra sin efectos, nunca como completado", async () => {
  const session = await negotiateReadyForLastConfirm();
  failFirstDelete();
  onSet = () => { if (!relayed && tradeReceipt()?.failureSafety === "rolled-back") relayToB(); };
  await lastConfirm(session).catch(() => null);
  assert.equal(relayed, true);
  onSet = null;
  const writes = actorWrites.length;
  await as(gmB, () => B.reconcileTradeAuthority());
  assertNoTransfer();
  assert.equal(actorWrites.length, writes);
  assert.deepEqual(persisted.sessions, {});
  assert.ok(Object.values(persisted.reservations).every(record => record.state === "ROLLED_BACK"));
});

test("H5-R2-01c: sin registro durable de la compensación no se compensa y el recovery puede terminar", async () => {
  const session = await negotiateReadyForLastConfirm();
  failFirstDelete();
  const set = game.settings.set;
  game.settings.set = async (scope, key, value) => {
    if (Object.values(value.receipts).some(entry => entry.checkpoints?.rollback)) throw new Error("setting no disponible");
    return set.call(game.settings, scope, key, value);
  };
  try { await lastConfirm(session).catch(() => null); } finally { game.settings.set = set; }
  assert.equal(actorWrites.some(entry => entry.rollback), false);
  assert.equal(tradeReceipt().status, "recovery-required");
});

test("H5-R2-01e: una segunda compensación parcial no da por vigente lo que revirtió la primera", async () => {
  const session = await negotiateReadyForLastConfirm();
  compensations = 0;
  failFirstDelete();
  onActorWrite = () => { if (!relayed && isCompensation() === 3) relayToB(); };
  await lastConfirm(session).catch(() => null);
  onActorWrite = null;
  // El recovery de B repite sólo el primer crédito, falla y compensa eso.
  const create = actorA.createEmbeddedDocuments;
  actorA.createEmbeddedDocuments = async () => { throw new Error("creación rechazada"); };
  await as(gmB, async () => {
    await B.reconcileTradeAuthority();
    assertNoTransfer();
    assert.deepEqual(persisted.recovery.requiredTradeIds, [session.id]);
    actorA.createEmbeddedDocuments = create;
    await B.reconcileTradeAuthority(); // misma época
  });
  assertExactTransfer();
  assert.deepEqual(persisted.sessions, {});
});

test("H5-R2-01d: un crédito confirmado que ya no está no se vuelve a crear", async () => {
  const session = await negotiateReadyForLastConfirm();
  onActorWrite = kind => { if (!relayed && kind === "update") relayToB(); };
  await lastConfirm(session).catch(() => null);
  onActorWrite = null;
  const received = actorB.items.findIndex(item => item.name === "potion");
  actorB.items.splice(received, 1); // el jugador consumió lo recibido
  const writes = actorWrites.length;
  await as(gmB, () => B.reconcileTradeAuthority());
  assert.equal(actorWrites.length, writes);
  assert.equal(quantityOf(actorB, "potion"), 0);
  assert.deepEqual(persisted.recovery.requiredTradeIds, [session.id]);
  assert.equal(persisted.recovery.reviews[session.id].reasonCode, "TRADE_STATE_AMBIGUOUS");
});

// ------------------------------------------------- R2 · P1-H5-02 reservas
const recordOf = key => Object.values(persisted.reservations).find(record => record.evidence.participantKey === key);
for (const [name, field, contradict] of [
  ["sesión", "sessionId", record => { record.evidence.sessionId = "otra-sesion"; }],
  ["operación", "executionId", record => { record.evidence.executionId = "otra-ejecucion"; }],
  ["participante", "participantKey", record => { record.evidence.participantKey = "participantA"; }],
  ["Actor", "actorUuid", record => { record.actorUuid = "Actor.ajeno"; }],
  ["Item", "itemUuid", record => { record.itemUuid = "Actor.actor-b.Item.ajeno"; }],
  ["cantidad", "quantity", record => { record.quantity = 5; }],
  ["reserva ausente", "executionId", record => { delete persisted.reservations[record.operationId]; }],
  ["reserva liberada", "state", record => { record.state = "RELEASED"; }],
  ["reserva sobrante", "unexpectedReservation", record => {
    const extra = { ...structuredClone(record), operationId: "trade:ajena", itemUuid: "Actor.actor-b.Item.otro" };
    persisted.reservations[extra.operationId] = extra;
  }]
]) {
  test(`H5-R2-02: contradicción de ${name}: sin efectos nuevos y con revisión trazable`, async () => {
    const session = await negotiateReadyForLastConfirm();
    onActorWrite = kind => { if (!relayed && kind === "create") relayToB(); };
    await lastConfirm(session).catch(() => null);
    onActorWrite = null;
    contradict(recordOf("participantB"));
    const writes = actorWrites.length;
    await as(gmB, () => B.reconcileTradeAuthority());
    assert.equal(actorWrites.length, writes, "ni créditos, ni débitos, ni compensaciones");
    assert.ok(persisted.sessions[session.id], "la sesión se conserva");
    assert.ok(tradeReceipt().prepared && tradeReceipt().status !== "completed");
    assert.deepEqual(persisted.recovery.requiredTradeIds, [session.id]);
    const review = persisted.recovery.reviews[session.id];
    assert.equal(review.reasonCode, "TRADE_RESERVATION_MISMATCH");
    assert.equal(review.detail.field, field);
  });
}

test("H5-R2-02b: corregida la contradicción, el mismo Primary termina el intercambio una vez", async () => {
  const session = await negotiateReadyForLastConfirm();
  onActorWrite = kind => { if (!relayed && kind === "create") relayToB(); };
  await lastConfirm(session).catch(() => null);
  onActorWrite = null;
  const executionId = recordOf("participantB").evidence.executionId;
  recordOf("participantB").evidence.executionId = "otra-ejecucion";
  await as(gmB, async () => {
    await B.reconcileTradeAuthority();
    assert.ok(persisted.recovery.reviews[session.id]);
    recordOf("participantB").evidence.executionId = executionId;
    await B.recoverTradeTransactionsAuthoritative();
  });
  assertExactTransfer();
  assert.deepEqual(persisted.sessions, {});
  assert.deepEqual(persisted.recovery.requiredTradeIds, []);
  assert.deepEqual(persisted.recovery.reviews, {});
});

test("H5-R2-02c: la contradicción que aparece a mitad del recovery detiene el efecto siguiente sin compensar", async () => {
  const session = await negotiateReadyForLastConfirm();
  onActorWrite = kind => { if (!relayed && kind === "create") relayToB(); };
  await lastConfirm(session).catch(() => null);
  let writes = 0;
  onActorWrite = () => { if (++writes === 1) recordOf("participantB").quantity = 5; };
  await as(gmB, () => B.reconcileTradeAuthority());
  assert.equal(writes, 1);
  assert.equal(persisted.recovery.reviews[session.id].reasonCode, "TRADE_RESERVATION_MISMATCH");
});

// ------------------------------------------------- R2 · P1-H5-03 generación
async function interruptedAfterFirstCredit() {
  const session = await negotiateReadyForLastConfirm();
  onActorWrite = kind => { if (!relayed && kind === "create") relayToB(); };
  await lastConfirm(session).catch(() => null);
  onActorWrite = null;
  return session;
}
async function withFailingSet(matches, run) {
  const set = game.settings.set;
  let failed = false;
  game.settings.set = async (scope, key, value) => {
    if (!failed && matches(value)) { failed = true; throw new Error("setting no disponible"); }
    return set.call(game.settings, scope, key, value);
  };
  try { return await run(); } finally { game.settings.set = set; assert.equal(failed, true); }
}

test("H5-R2-03: si el marcador no se persiste, la misma época reintenta y no repite efectos", async () => {
  await interruptedAfterFirstCredit();
  await as(gmB, async () => {
    const before = persisted.recovery.lastRunAt;
    await withFailingSet(value => value.recovery.lastRunAt !== before, () => assert.rejects(B.reconcileTradeAuthority()));
    assertExactTransfer();
    assert.equal(persisted.recovery.lastRunAt, before);
    const writes = actorWrites.length;
    await B.reconcileTradeAuthority();
    assert.equal(persisted.recovery.lastResult, "recovered");
    assert.notEqual(persisted.recovery.lastRunAt, before);
    assert.equal(actorWrites.length, writes);
  });
  assertExactTransfer();
});

test("H5-R2-03b: un fallo transitorio al cerrar la sesión se reintenta en la misma época", async () => {
  const session = await interruptedAfterFirstCredit();
  await as(gmB, async () => {
    await withFailingSet(
      value => tradeReceipt()?.status === "completed" && !value.sessions[session.id],
      () => B.reconcileTradeAuthority()
    );
    assert.deepEqual(persisted.recovery.requiredTradeIds, [session.id]);
    const writes = actorWrites.length;
    await B.reconcileTradeAuthority();
    assert.equal(actorWrites.length, writes);
  });
  assertExactTransfer();
  assert.deepEqual(persisted.sessions, {});
  assert.deepEqual(persisted.recovery.requiredTradeIds, []);
});

test("H5-R2-03c: reconciliaciones simultáneas comparten un pase; completado, no se repite en la época", async () => {
  await interruptedAfterFirstCredit();
  let markers = 0;
  let last = persisted.recovery.lastRunAt;
  onSet = value => { if (value.recovery.lastRunAt !== last) { last = value.recovery.lastRunAt; markers += 1; } };
  const hold = gate();
  onActorWrite = () => hold.promise;
  await as(gmB, async () => {
    const passes = [B.reconcileTradeAuthority(), B.reconcileTradeAuthority()];
    for (let turn = 0; turn < 20; turn += 1) await tick();
    hold.open();
    await Promise.all(passes);
    await B.reconcileTradeAuthority();
  });
  assert.equal(markers, 1);
  assertExactTransfer();
});

// ------------------------------------------------- R3 · P1-H5-04 cierre falso
const outcomeOf = sessionId => Object.values(persisted.operationReceipts)
  .map(entry => entry.result).filter(result => result?.id === sessionId).at(-1);
const reservationStates = () => [...new Set(Object.values(persisted.reservations).map(record => record.state))];
function assertClosedWithoutTransfer(session, writes) {
  assert.equal(actorWrites.length, writes, "cerrar no escribe Items");
  assertNoTransfer();
  assert.deepEqual(persisted.sessions, {});
  assert.equal(outcomeOf(session.id).state, "INVALID");
  assert.deepEqual(reservationStates(), ["ROLLED_BACK"]);
}
// Sin evidencia suficiente: sesión y capacidad retenidas, revisión durable.
function assertUnderReview(session) {
  assert.equal(persisted.sessions[session.id].state, "RECOVERY_REQUIRED");
  assert.equal(outcomeOf(session.id).state === "INVALID" || outcomeOf(session.id).state === "COMPLETED", false);
  assert.deepEqual(reservationStates(), ["RECOVERY_REQUIRED"]);
  assert.deepEqual(persisted.recovery.requiredTradeIds, [session.id]);
  assert.equal(persisted.recovery.reviews[session.id].reasonCode, "TRADE_EVIDENCE_INSUFFICIENT");
}
// Deja un receipt terminal sin efectos y la sesión sin cerrar, ya relevada a B.
async function endedReceipt(safety) {
  const session = await negotiateReadyForLastConfirm();
  if (safety === "rolled-back") failFirstDelete();
  onSet = value => {
    const receipt = Object.values(value.receipts).find(entry => entry.command === "trade.commit");
    if (receipt?.failureSafety === safety && !relayed) relayToB();
  };
  const set = game.settings.set;
  if (safety === "no-effects") {
    let failed = false;
    game.settings.set = async (scope, key, value) => {
      if (!failed && Object.values(value.receipts).some(entry => entry.status === "applying")) {
        failed = true;
        throw new Error("setting no disponible");
      }
      return set.call(game.settings, scope, key, value);
    };
  }
  try { await lastConfirm(session).catch(() => null); } finally { game.settings.set = set; }
  onSet = null;
  assert.equal(relayed, true);
  assert.equal(tradeReceipt().status, "failed");
  assert.equal(tradeReceipt().failureSafety, safety);
  return session;
}
function sessionIn(state, session) {
  if (state === "EXECUTING") return;
  persisted.sessions[session.id].state = state;
  persisted.sessions[session.id].recovery = { required: true, reasonCode: "TRADE_COMMIT_INTERRUPTED", updatedAt: 1 };
  for (const record of Object.values(persisted.reservations)) record.state = state;
}

for (const state of ["EXECUTING", "RECOVERY_REQUIRED"]) {
  for (const safety of ["rolled-back", "no-effects"]) {
    test(`H5-R3-04: sesión ${state} con receipt ${safety}: cierra INVALID y nunca COMPLETED`, async () => {
      const session = await endedReceipt(safety);
      sessionIn(state, session);
      const writes = actorWrites.length;
      await as(gmB, () => B.reconcileTradeAuthority());
      assertClosedWithoutTransfer(session, writes);
      const closed = structuredClone(persisted);
      // Idempotencia: ni otro pase ni otro relevo cambian el resultado.
      await as(gmB, async () => { await B.reconcileTradeAuthority(); await B.recoverTradeTransactionsAuthoritative(); });
      relayBackToA();
      await A.reconcileTradeAuthority();
      assertClosedWithoutTransfer(session, writes);
      assert.deepEqual(persisted.receipts, closed.receipts);
      assert.deepEqual(persisted.reservations, closed.reservations);
    });
  }

  for (const [name, contradict] of [
    ["un crédito que sigue en el destino", () => {
      const entry = tradeReceipt().prepared.plan.entries[0];
      const item = makeItem(actorB, { name: "potion", system: { cantidad: 3 } }, "sobrante");
      item.flags = { mtrol: { tradeTransfer: { executionId: tradeReceipt().transactionId, entryKey: entry.entryKey } } };
      actorB.items.push(item);
    }],
    ["un débito sin restituir", () => {
      const item = actorA.items.get("potion");
      item.system.cantidad = item._source.system.cantidad = 7;
    }]
  ]) {
    test(`H5-R3-04b: sesión ${state}, receipt revertido y ${name}: revisión explícita, sin cierre`, async () => {
      const session = await endedReceipt("rolled-back");
      sessionIn(state, session);
      contradict();
      const writes = actorWrites.length;
      await as(gmB, () => B.reconcileTradeAuthority());
      assert.equal(actorWrites.length, writes);
      assertUnderReview(session);
    });
  }
}

test("H5-R3-04f: sin sintéticos: la sesión que A dejó en revisión por un fallo previo a los efectos se cierra al recargar", async () => {
  const session = await negotiateReadyForLastConfirm();
  await withFailingSet(
    value => Object.values(value.receipts).some(entry => entry.command === "trade.commit" && entry.status === "applying"),
    () => lastConfirm(session).catch(() => null)
  );
  assert.equal(persisted.sessions[session.id].state, "RECOVERY_REQUIRED");
  assert.equal(tradeReceipt().failureSafety, "no-effects");
  const writes = actorWrites.length;
  await A.recoverTradeTransactionsAuthoritative();
  assertClosedWithoutTransfer(session, writes);
});

test("H5-R3-04c: RECOVERY_REQUIRED sin receipt de la ejecución queda en revisión", async () => {
  const session = await endedReceipt("rolled-back");
  sessionIn("RECOVERY_REQUIRED", session);
  for (const [key, entry] of Object.entries(persisted.receipts)) if (entry.command === "trade.commit") delete persisted.receipts[key];
  await as(gmB, () => B.reconcileTradeAuthority());
  assert.equal(persisted.sessions[session.id].state, "RECOVERY_REQUIRED");
  assert.deepEqual(reservationStates(), ["RECOVERY_REQUIRED"]);
  assert.equal(persisted.recovery.reviews[session.id].reasonCode, "TRADE_EVIDENCE_INSUFFICIENT");
});

for (const state of ["EXECUTING", "RECOVERY_REQUIRED"]) {
  test(`H5-R3-04d: control positivo: sesión ${state} con transferencia demostrada termina COMPLETED una vez`, async () => {
    const session = await negotiateReadyForLastConfirm();
    onSet = () => { if (!relayed && tradeReceipt()?.status === "completed") relayToB(); };
    await lastConfirm(session).catch(() => null);
    onSet = null;
    sessionIn(state, session);
    const writes = actorWrites.length;
    await as(gmB, async () => { await B.reconcileTradeAuthority(); await B.recoverTradeTransactionsAuthoritative(); });
    assert.equal(actorWrites.length, writes);
    assertExactTransfer();
    assert.equal(outcomeOf(session.id).state, "COMPLETED");
    assert.deepEqual(reservationStates(), ["COMMITTED"]);
  });
}

test("H5-R3-04e: el store rechaza completar con receipt fallido y fallar desde revisión sin evidencia", async () => {
  const session = await endedReceipt("rolled-back");
  sessionIn("RECOVERY_REQUIRED", session);
  await as(gmB, async () => {
    await B.initializeTradeAuthority();
    const { executionId } = persisted.sessions[session.id].execution;
    const order = { sessionId: session.id, authorityUserId: gmB.id, executionId };
    await assert.rejects(B.tradeSessionStore.completeSession({ ...order, operationId: "falso" }),
      error => error.reasonCode === "TRADE_EVIDENCE_INSUFFICIENT");
    await assert.rejects(B.executeTradeSessionAuthoritative({ sessionId: session.id, executionId, revision: session.revision }));
    tradeReceipt().failureSafety = null;
    await assert.rejects(B.tradeSessionStore.failExecution({ ...order, reason: "x", operationId: "sin-evidencia" }),
      error => error.reasonCode === "TRADE_EVIDENCE_INSUFFICIENT");
  });
  assert.equal(persisted.sessions[session.id].state, "RECOVERY_REQUIRED");
  assert.deepEqual(reservationStates(), ["RECOVERY_REQUIRED"]);
});

// ------------------------------------ R4 · P1-H5-05/06 frontera terminal única
const debitWithoutRestitution = () => {
  const item = actorA.items.get("potion");
  item.system.cantidad = item._source.system.cantidad = 7;
};
const INSUFFICIENT = error => error?.reasonCode === "TRADE_EVIDENCE_INSUFFICIENT";
// Orden directa al store de B, ya adoptado, sin pasar por el recovery.
async function directOrder(session, method) {
  const { executionId } = persisted.sessions[session.id].execution;
  return B.tradeSessionStore[method]({
    sessionId: session.id, authorityUserId: gmB.id, executionId,
    ...(method === "failExecution" ? { reason: "directo" } : {}), operationId: `${method}-${++operation}`
  });
}

const CONTRADICTIONS = [
  ["rolled-back sin plan durable y débito observado", "rolled-back", () => {
    delete tradeReceipt().prepared;
    debitWithoutRestitution();
  }],
  ["rolled-back sin plan durable, aunque el inventario parezca intacto", "rolled-back", () => { delete tradeReceipt().prepared; }],
  ["transactionId interno de otra ejecución", "rolled-back", () => { tradeReceipt().transactionId = "trade:otra:1"; }],
  ["transactionId ajeno en un receipt no-effects", "no-effects", () => { tradeReceipt().transactionId = "trade:otra:1"; }],
  ["command de otra operación", "rolled-back", () => { tradeReceipt().command = "trade.otro"; }],
  ["resultado de otra ejecución", "rolled-back", () => { tradeReceipt().result.transactionId = "trade:otra:1"; }],
  ["sesión ajena en un receipt sin plan", "no-effects", () => { tradeReceipt().sessionId = "otra"; }],
  ["revisión ajena en un receipt sin plan", "no-effects", () => { tradeReceipt().revision = 99; }],
  ["no-effects con efectos registrados", "no-effects", () => { tradeReceipt().checkpoints = { "credit:x": { itemId: "x" } }; }],
  ["no-effects sin plan y débito observado", "no-effects", debitWithoutRestitution],
  ["plan presente y débito sin restituir", "rolled-back", debitWithoutRestitution]
];
for (const state of ["EXECUTING", "RECOVERY_REQUIRED"]) {
  for (const [name, safety, contradict] of CONTRADICTIONS) {
    test(`H5-R4-05: ${state}, ${name}: el recovery retiene y deja revisión, también tras relevo y repetición`, async () => {
      const session = await endedReceipt(safety);
      sessionIn(state, session);
      contradict();
      const writes = actorWrites.length;
      const receipts = structuredClone(persisted.receipts);
      await as(gmB, async () => { await B.reconcileTradeAuthority(); await B.recoverTradeTransactionsAuthoritative(); });
      assertUnderReview(session);
      relayBackToA();
      await A.reconcileTradeAuthority();
      assertUnderReview(session);
      assert.equal(actorWrites.length, writes);
      assert.deepEqual(persisted.receipts, receipts);
    });

    test(`H5-R4-06: ${state}, ${name}: el cierre directo se rechaza`, async () => {
      const session = await endedReceipt(safety);
      sessionIn(state, session);
      contradict();
      await as(gmB, async () => {
        await B.initializeTradeAuthority();
        const before = structuredClone(persisted);
        await assert.rejects(directOrder(session, "failExecution"), INSUFFICIENT);
        await assert.rejects(directOrder(session, "completeSession"), INSUFFICIENT);
        assertOnlyReviewRecorded(session, before);
      });
    });
  }

  for (const safety of ["rolled-back", "no-effects"]) {
    test(`H5-R4-06b: ${state}, ${safety} demostrado: el cierre directo termina INVALID y repetirlo no cambia nada`, async () => {
      const session = await endedReceipt(safety);
      sessionIn(state, session);
      const writes = actorWrites.length;
      await as(gmB, async () => {
        await B.initializeTradeAuthority();
        await assert.rejects(directOrder(session, "completeSession"), INSUFFICIENT);
        await directOrder(session, "failExecution");
        assertClosedWithoutTransfer(session, writes);
        const { reservations } = structuredClone(persisted);
        await B.recoverTradeTransactionsAuthoritative();
        assertClosedWithoutTransfer(session, writes);
        assert.deepEqual(persisted.reservations, reservations);
      });
    });
  }

  test(`H5-R4-06c: ${state}: la contradicción que aparece después de validar detiene la escritura`, async () => {
    const session = await endedReceipt("rolled-back");
    sessionIn(state, session);
    await as(gmB, async () => {
      await B.initializeTradeAuthority();
      const before = structuredClone(persisted);
      let resolved = false;
      onUuid = () => { resolved = true; };
      onGet = () => { if (resolved) debitWithoutRestitution(); };
      await assert.rejects(directOrder(session, "failExecution"), INSUFFICIENT);
      onUuid = onGet = null;
      assert.equal(resolved, true, "el cierre relee los Items");
      assertOnlyReviewRecorded(session, before);
    });
  });

  test(`H5-R4-06d: ${state} con éxito demostrado: no admite cierre por fallo y completa una vez`, async () => {
    const session = await negotiateReadyForLastConfirm();
    onSet = () => { if (!relayed && tradeReceipt()?.status === "completed") relayToB(); };
    await lastConfirm(session).catch(() => null);
    onSet = null;
    sessionIn(state, session);
    await as(gmB, async () => {
      await B.initializeTradeAuthority();
      await assert.rejects(directOrder(session, "failExecution"), INSUFFICIENT);
      // El destino ya puede usar lo recibido: no invalida un éxito demostrado.
      actorB.items.splice(actorB.items.findIndex(item => item.name === "potion"), 1);
      await directOrder(session, "completeSession");
      await B.recoverTradeTransactionsAuthoritative();
    });
    assert.equal(outcomeOf(session.id).state, "COMPLETED");
    assert.deepEqual(reservationStates(), ["COMMITTED"]);
  });
}

for (const [name, contradict, closes] of [
  ["con el inventario inicial cierra INVALID", () => {}, true],
  ["con un débito observado queda en revisión", debitWithoutRestitution, false]
]) {
  test(`H5-R4-05b: EXECUTING sin receipt de la ejecución ${name}`, async () => {
    const session = await endedReceipt("no-effects");
    for (const [key, entry] of Object.entries(persisted.receipts)) if (entry.command === "trade.commit") delete persisted.receipts[key];
    contradict();
    const writes = actorWrites.length;
    await as(gmB, async () => {
      await B.initializeTradeAuthority();
      await assert.rejects(directOrder(session, "completeSession"), INSUFFICIENT);
      await B.reconcileTradeAuthority();
    });
    if (closes) assertClosedWithoutTransfer(session, writes);
    else assertUnderReview(session);
  });
}

test("H5-R4-06e: revertido en vivo sin que el receipt lo registre: la sesión queda en revisión, no INVALID", async () => {
  const session = await negotiateReadyForLastConfirm();
  failFirstDelete();
  const set = game.settings.set;
  game.settings.set = async (scope, key, value) => {
    if (Object.values(value.receipts).some(entry => entry.command === "trade.commit" && entry.status === "failed")) {
      throw new Error("setting no disponible");
    }
    return set.call(game.settings, scope, key, value);
  };
  try { await assert.rejects(lastConfirm(session)); } finally { game.settings.set = set; }
  assert.equal(persisted.sessions[session.id].state, "RECOVERY_REQUIRED");
  assert.deepEqual(reservationStates(), ["RECOVERY_REQUIRED"]);
  assertNoTransfer();
});

test("H5-R4-06f: reconcileAuthority del store no termina una ejecución pendiente", async () => {
  const session = await endedReceipt("rolled-back");
  await as(gmB, async () => {
    await B.initializeTradeAuthority();
    assert.deepEqual(B.tradeSessionStore.reconcileAuthority({ gmUserId: "otro", epoch: "otra" }), []);
    assert.equal(B.tradeSessionStore.getSession(session.id).state, "EXECUTING");
  });
});

// ------------------------ R5 · P1-H5-07/08 y registro del rechazo directo
// El rechazo deja su motivo y nada más: ni estado, ni reservas, ni receipts.
function assertOnlyReviewRecorded(session, before) {
  const review = persisted.recovery.reviews[session.id];
  assert.equal(review.reasonCode, "TRADE_EVIDENCE_INSUFFICIENT");
  assert.equal(review.executionId, before.sessions[session.id].execution.executionId);
  assert.ok(review.detail?.field, "la revisión dice qué falta");
  assert.ok(persisted.recovery.requiredTradeIds.includes(session.id));
  const comparable = runtime => {
    const { revision, recovery, authority, ...rest } = structuredClone(runtime);
    delete rest.sessions[session.id].execution.discrepancy;
    return rest;
  };
  assert.deepEqual(comparable(persisted), comparable(before));
}
const planEntry = () => tradeReceipt().prepared.plan.entries.find(entry => entry.itemId === "potion");
const baselineOf = session => persisted.sessions[session.id].execution.sourceQuantities;
// Reposición administrativa: mismo Item, sin marca de Trade.
const restoreByHand = () => actorA.updateEmbeddedDocuments("Item", [{ _id: "potion", "system.cantidad": 10 }]);
let reloads = 0;
const reloadedClient = () => import(`../scripts/trade/trade-authority.js?recarga=${++reloads}`);

for (const state of ["EXECUTING", "RECOVERY_REQUIRED"]) {
  for (const [name, contradict, field] of [
    ["otra cantidad inicial", () => { debitWithoutRestitution(); planEntry().sourceQuantity = 7; }, "baseline.quantity"],
    ["otra cantidad inicial con inventario intacto", () => { planEntry().sourceQuantity = 7; }, "baseline.quantity"],
    ["un Item que la línea de base no conoce", session => {
      baselineOf(session).splice(baselineOf(session).findIndex(entry => entry.itemId === "potion"), 1);
    }, "baseline.entries"],
    ["otro Actor de origen", session => {
      baselineOf(session).find(entry => entry.itemId === "potion").actorUuid = actorB.uuid;
    }, "baseline.actorUuid"],
    ["la línea de base perdida", session => {
      persisted.sessions[session.id].execution.sourceQuantities = null;
    }, "baseline"]
  ]) {
    test(`H5-R5-07: ${state}, plan y línea de base con ${name}: retiene en recovery, relevo, reintento y store`, async () => {
      const session = await endedReceipt("rolled-back");
      sessionIn(state, session);
      contradict(session);
      const writes = actorWrites.length;
      const receipts = structuredClone(persisted.receipts);
      await as(gmB, async () => {
        await B.initializeTradeAuthority();
        await assert.rejects(directOrder(session, "failExecution"), INSUFFICIENT);
        await B.reconcileTradeAuthority();
        await B.recoverTradeTransactionsAuthoritative();
      });
      assertUnderReview(session);
      assert.equal(persisted.recovery.reviews[session.id].detail.field, field);
      relayBackToA();
      await A.reconcileTradeAuthority();
      assertUnderReview(session);
      assert.equal(actorWrites.length, writes);
      assert.deepEqual(persisted.receipts, receipts);
    });
  }

  for (const [name, alter, restore, field] of [
    ["un débito sin restituir", debitWithoutRestitution, restoreByHand, "debit"],
    ["un crédito que sigue en el destino", () => {
      const item = makeItem(actorB, { name: "potion", system: { cantidad: 3 } }, "sobrante");
      item.flags = { mtrol: { tradeTransfer: { executionId: tradeReceipt().transactionId } } };
      actorB.items.push(item);
    }, () => actorB.deleteEmbeddedDocuments("Item", ["sobrante"]), "credit"]
  ]) {
    test(`H5-R5-08: ${state}, ${name} corregido a mano: la discrepancia se conserva tras recarga, relevo y orden directa`, async () => {
      const session = await endedReceipt("rolled-back");
      sessionIn(state, session);
      alter();
      await as(gmB, async () => {
        await B.reconcileTradeAuthority();
        assertUnderReview(session);
        const receipts = structuredClone(persisted.receipts);
        await restore();
        assertNoTransfer();
        const writes = actorWrites.length;
        const C = await reloadedClient();
        await C.reconcileTradeAuthority();
        assertUnderReview(session);
        assert.equal(persisted.recovery.reviews[session.id].detail.field, field);
        await B.reconcileTradeAuthority();
        await assert.rejects(directOrder(session, "failExecution"), INSUFFICIENT);
        await assert.rejects(directOrder(session, "completeSession"), INSUFFICIENT);
        assert.equal(actorWrites.length, writes);
        assert.deepEqual(persisted.receipts, receipts);
      });
      relayBackToA();
      await A.reconcileTradeAuthority();
      assertUnderReview(session);
    });
  }

  test(`H5-R5-08b: ${state}: la orden directa rechazada alcanza para que reponer después no cierre`, async () => {
    const session = await endedReceipt("rolled-back");
    sessionIn(state, session);
    debitWithoutRestitution();
    await as(gmB, async () => {
      await B.initializeTradeAuthority();
      await assert.rejects(directOrder(session, "failExecution"), INSUFFICIENT);
      await restoreByHand();
      await B.recoverTradeTransactionsAuthoritative();
    });
    assertUnderReview(session);
  });
}

test("H5-R5-07b: plan reanudable que contradice la línea de base: ningún efecto nuevo", async () => {
  const session = await interruptedAfterFirstCredit();
  planEntry().sourceQuantity = 7;
  const writes = actorWrites.length;
  await as(gmB, () => B.reconcileTradeAuthority());
  assert.equal(actorWrites.length, writes);
  assertUnderReview(session);
  assert.equal(persisted.recovery.reviews[session.id].detail.field, "baseline.quantity");
});

test("H5-R5-08c: receipt revertido en vivo y origen en 7 al cerrar: reponer a mano no lo cierra al recargar", async () => {
  const session = await negotiateReadyForLastConfirm();
  failFirstDelete();
  onSet = () => { if (tradeReceipt()?.failureSafety === "rolled-back" && persisted.sessions[session.id].state === "EXECUTING") debitWithoutRestitution(); };
  await lastConfirm(session).catch(() => null);
  onSet = null;
  assert.equal(tradeReceipt().failureSafety, "rolled-back");
  assert.equal(quantityOf(actorA, "potion"), 7);
  assert.equal(persisted.recovery.reviews[session.id].detail.field, "debit");
  await restoreByHand();
  const C = await reloadedClient();
  await C.reconcileTradeAuthority();
  assertUnderReview(session);
});

// Retenida por un fallo previo a los efectos, sin que ningún pase la haya mirado.
async function heldBeforeAnyPass() {
  const session = await negotiateReadyForLastConfirm();
  await withFailingSet(
    value => Object.values(value.receipts).some(entry => entry.command === "trade.commit" && entry.status === "applying"),
    () => lastConfirm(session).catch(() => null)
  );
  assert.equal(persisted.sessions[session.id].state, "RECOVERY_REQUIRED");
  return session;
}
const changedByHand = async (quantity, options = {}) => {
  const item = actorA.items.get("potion");
  item.system.cantidad = item._source.system.cantidad = quantity;
  await handleTradeItemMutation(item, { options });
};

test("H5-R5-08d: una baja externa y su reposición antes del primer pase también quedan registradas", async () => {
  const session = await heldBeforeAnyPass();
  await changedByHand(7);
  await changedByHand(10);
  await A.recoverTradeTransactionsAuthoritative();
  assertUnderReview(session);
  assert.equal(persisted.recovery.reviews[session.id].detail.field, "debit");
});

test("H5-R5-08e: positivo: recibir más unidades o una escritura propia de Trade no impiden el cierre legítimo", async () => {
  const session = await heldBeforeAnyPass();
  await changedByHand(12);
  await changedByHand(7, { mtrolTradeRollback: true });
  await changedByHand(10, { mtrolTradeRollback: true });
  const writes = actorWrites.length;
  await A.recoverTradeTransactionsAuthoritative();
  assertClosedWithoutTransfer(session, writes);
});

test("H5-R5-06: el rechazo directo se registra una vez y el cierre legítimo posterior retira la revisión", async () => {
  const session = await endedReceipt("rolled-back");
  sessionIn("RECOVERY_REQUIRED", session);
  await as(gmB, async () => {
    await B.initializeTradeAuthority();
    const before = structuredClone(persisted);
    await assert.rejects(directOrder(session, "completeSession"), INSUFFICIENT);
    assertOnlyReviewRecorded(session, before);
    const { revision } = persisted;
    await assert.rejects(directOrder(session, "completeSession"), INSUFFICIENT);
    assert.equal(persisted.revision, revision, "repetir no vuelve a escribir");
    const writes = actorWrites.length;
    await directOrder(session, "failExecution");
    assertClosedWithoutTransfer(session, writes);
    assert.deepEqual(persisted.recovery.reviews, {});
    assert.deepEqual(persisted.recovery.requiredTradeIds, []);
  });
});

test("H5-R5-06c: el rechazo directo por reservas contradictorias también queda registrado", async () => {
  const session = await endedReceipt("rolled-back");
  sessionIn("RECOVERY_REQUIRED", session);
  await as(gmB, async () => {
    await B.initializeTradeAuthority();
    Object.values(persisted.reservations)[0].evidence.executionId = "trade:otra:1";
    await assert.rejects(directOrder(session, "failExecution"), error => error.reasonCode === "TRADE_RESERVATION_MISMATCH");
  });
  assert.equal(persisted.sessions[session.id].state, "RECOVERY_REQUIRED");
  assert.equal(persisted.recovery.reviews[session.id].reasonCode, "TRADE_RESERVATION_MISMATCH");
  assert.deepEqual(persisted.recovery.requiredTradeIds, [session.id]);
});

test("H5-R5-06b: un GM relevado no registra el rechazo", async () => {
  const session = await endedReceipt("rolled-back");
  debitWithoutRestitution();
  await as(gmB, () => B.initializeTradeAuthority());
  const before = structuredClone(persisted);
  const { executionId } = persisted.sessions[session.id].execution;
  await assert.rejects(A.tradeSessionStore.failExecution({
    sessionId: session.id, authorityUserId: gmA.id, executionId, reason: "tarde", operationId: "tarde"
  }));
  assert.deepEqual(persisted, before);
});

// ------------------------------- R6 · P1-H5-07, correspondencia uno a uno
async function completedReceipt() {
  const session = await negotiateReadyForLastConfirm();
  onSet = () => { if (!relayed && tradeReceipt()?.status === "completed") relayToB(); };
  await lastConfirm(session).catch(() => null);
  onSet = null;
  return session;
}
const repeatFirst = rows => { rows[1] = structuredClone(rows[0]); };
const DUPLICATES = [
  ["el plan repite un origen y omite otro", () => repeatFirst(tradeReceipt().prepared.plan.entries)],
  ["la línea de base repite un origen y omite otro", session => repeatFirst(baselineOf(session))],
  ["ambos repiten el mismo origen", session => {
    repeatFirst(tradeReceipt().prepared.plan.entries);
    repeatFirst(baselineOf(session));
  }]
];
for (const [name, duplicate] of DUPLICATES) {
  for (const state of ["EXECUTING", "RECOVERY_REQUIRED"]) {
    for (const [ended, prepare] of [
      ["revertido", () => endedReceipt("rolled-back")],
      ["completado", completedReceipt],
      ["reanudable", interruptedAfterFirstCredit]
    ]) {
      test(`H5-R6-07: ${state}, receipt ${ended}, ${name}: retiene en store, recovery y relevo`, async () => {
        const session = await prepare();
        sessionIn(state, session);
        duplicate(session);
        // El origen omitido cambió: nadie lo estaría comprobando.
        const coin = actorB.items.get("coin");
        if (ended === "revertido") coin.system.cantidad = coin._source.system.cantidad = 17;
        const writes = actorWrites.length;
        const receipts = structuredClone(persisted.receipts);
        await as(gmB, async () => {
          await B.initializeTradeAuthority();
          await assert.rejects(directOrder(session, "failExecution"), INSUFFICIENT);
          await assert.rejects(directOrder(session, "completeSession"), INSUFFICIENT);
          await B.reconcileTradeAuthority();
          await B.recoverTradeTransactionsAuthoritative();
        });
        assertUnderReview(session);
        assert.equal(persisted.recovery.reviews[session.id].detail.field, "baseline.entries");
        relayBackToA();
        await A.reconcileTradeAuthority();
        assertUnderReview(session);
        assert.equal(actorWrites.length, writes);
        assert.deepEqual(persisted.receipts, receipts);
      });
    }
  }
}

// Sin plan, la línea de base es la única lista de orígenes por comprobar.
for (const [name, alter, field] of [
  ["repite un origen", repeatFirst, "baseline.entries"],
  ["omite un origen", rows => rows.pop(), "baseline.entries"],
  ["perdió una cantidad", rows => { rows.find(row => row.itemId === "coin").quantity = null; }, "baseline.quantity"]
]) {
  for (const [ended, prepare] of [
    ["sin efectos y sin plan", session => session],
    ["ausente", () => {
      for (const [key, entry] of Object.entries(persisted.receipts)) if (entry.command === "trade.commit") delete persisted.receipts[key];
    }]
  ]) {
    test(`H5-R6-07b: receipt ${ended}, la línea de base ${name}: no demuestra ausencia de efectos`, async () => {
      const session = await endedReceipt("no-effects");
      prepare(session);
      delete tradeReceipt()?.prepared;
      alter(baselineOf(session));
      const coin = actorB.items.get("coin");
      coin.system.cantidad = coin._source.system.cantidad = 17;
      const writes = actorWrites.length;
      await as(gmB, async () => {
        await B.initializeTradeAuthority();
        await assert.rejects(directOrder(session, "failExecution"), INSUFFICIENT);
        await B.reconcileTradeAuthority();
      });
      assertUnderReview(session);
      assert.equal(persisted.recovery.reviews[session.id].detail.field, field);
      assert.equal(actorWrites.length, writes);
    });
  }
}

test("H5-R6-02: sin línea de base, un plan reanudable con un origen repetido tampoco produce efectos", async () => {
  const session = await interruptedAfterFirstCredit();
  persisted.sessions[session.id].execution.sourceQuantities = null;
  repeatFirst(tradeReceipt().prepared.plan.entries);
  const writes = actorWrites.length;
  await as(gmB, () => B.reconcileTradeAuthority());
  assert.equal(actorWrites.length, writes);
  assert.equal(persisted.recovery.reviews[session.id].reasonCode, "TRADE_RESERVATION_MISMATCH");
  assert.equal(persisted.recovery.reviews[session.id].detail.field, "entries");
});

// -------------------------------------------------------------- R7 (U1 en Foundry)
// El inicio del intercambio son dos escrituras: reservas a COMMITTING y sesión a
// EXECUTING. Con un corte entre ambas la sesión sigue READY, pero su capacidad
// ya pertenece a la ejecución: nada puede cerrarla dejando esas reservas sueltas.
async function interruptedBegin(prepare = negotiateReadyForLastConfirm) {
  const session = await prepare();
  onSet = value => {
    if (Object.values(value.reservations).some(record => record.state === "COMMITTING")) relayToB();
  };
  assert.ok(STALE(await lastConfirm(session).then(() => null, error => error)));
  onSet = null;
  await as(gmB, () => B.reconcileTradeAuthority());
  relayBackToA();
  relayed = false;
  await A.reconcileTradeAuthority();
  assert.equal(persisted.sessions[session.id].state, "READY");
  return session;
}
function assertRetained(session, state = "READY") {
  assert.equal(persisted.sessions[session.id]?.state, state);
  assert.equal(persisted.sessions[session.id].revision, session.revision);
  assert.deepEqual(Object.values(persisted.reservations).map(record => record.state), ["COMMITTING", "COMMITTING"]);
  assert.deepEqual(persisted.recovery.requiredTradeIds, [session.id]);
  assert.equal(persisted.recovery.reviews[session.id].reasonCode, "TRADE_RESERVATION_MISMATCH");
  assert.equal(persisted.recovery.reviews[session.id].executionId, `trade:${session.id}:${session.revision}`);
  assert.equal(A.tradeSessionStore.getSession(session.id).state, state);
  assert.deepEqual(actorWrites, []);
  assertNoTransfer();
}
const REFUSED = error => error?.reasonCode === "TRADE_RESERVATION_MISMATCH";

test("H5-R7-01: U1 completo: se desconectan los dos jugadores y nada se cierra ni se pierde el aviso", async () => {
  const session = await interruptedBegin();
  const locks = tradeMovementLocks.count();
  for (const player of [playerA, playerB]) assert.deepEqual(await handleTradeUserConnection(player, false), []);
  assertRetained(session);
  await A.reconcileTradeAuthority();
  await A.recoverTradeTransactionsAuthoritative();
  assertRetained(session);
  assert.equal(persisted.recovery.lastResult, "recovery-required");
  assert.equal(tradeMovementLocks.count(), locks, "los Tokens siguen retenidos con la sesión");
});

for (const [name, close] of [
  ["cancelar un participante", session => A.cancelTradeSessionAuthoritative(
    { sessionId: session.id, participantKey: "participantA", operationId: "r7-cancel" }, { requestingUserId: playerA.id })],
  ["cancelar el GM", session => A.cancelTradeSessionByGMAuthoritative(
    { sessionId: session.id, operationId: "r7-gm" }, { requestingUserId: gmA.id })],
  ["invalidar la sesión", session => A.tradeSessionStore.invalidateSession(
    { sessionId: session.id, authorityUserId: gmA.id, reason: "x", operationId: "r7-invalid" })],
  ["cambiar la oferta", session => offer(session, "participantA", 2)],
  ["vaciar la oferta", session => A.setTradeOfferAuthoritative(
    { sessionId: session.id, participantKey: "participantA", operationId: "r7-empty", entries: [] }, { requestingUserId: playerA.id })]
]) {
  test(`H5-R7-02: con el intercambio ya iniciado, ${name} se rechaza y todo queda retenido`, async () => {
    const session = await interruptedBegin();
    await assert.rejects(close(session), REFUSED);
    assertRetained(session);
  });
}

test("H5-R7-02b: quien no había ofrecido nada tampoco puede cambiar la revisión de un intercambio iniciado", async () => {
  const session = await interruptedBegin(async () => {
    const { id } = await negotiate();
    const { revision } = await offer({ id }, "participantA", 3);
    return A.confirmTradeSessionAuthoritative({
      sessionId: id, participantKey: "participantA", revision, operationId: "r7-one-side"
    }, { requestingUserId: playerA.id });
  });
  await assert.rejects(offer(session, "participantB", 5), REFUSED);
  assert.equal(persisted.sessions[session.id].revision, session.revision);
  assert.deepEqual(Object.values(persisted.reservations).map(record => record.state), ["COMMITTING"]);
});

for (const [name, remove] of [
  ["un Actor", () => handleTradeActorDeleted(actorA)],
  ["un Token", () => handleTradeTokenDeleted(tokens["Scene.h5.Token.actor-a"])]
]) {
  test(`H5-R7-03: borrar ${name} tampoco cierra un intercambio ya iniciado`, async () => {
    const session = await interruptedBegin();
    assert.equal(await remove(), null);
    assertRetained(session);
  });
}

test("H5-R7-04: un cambio externo del Item ofrecido no devuelve la sesión a negociación", async () => {
  const session = await interruptedBegin();
  const item = actorA.items[0];
  item.system.cantidad = item._source.system.cantidad = 1;
  assert.equal(await handleTradeItemMutation(item), null);
  item.system.cantidad = item._source.system.cantidad = 10;
  assertRetained(session);
});

test("H5-R7-05: pausada, la sesión conserva el aviso en cada pase", async () => {
  const session = await interruptedBegin();
  await A.pauseTradeSessionAuthoritative({ sessionId: session.id, operationId: "r7-pause" }, { requestingUserId: gmA.id });
  await A.recoverTradeTransactionsAuthoritative();
  assertRetained(session, "PAUSED");
});

// Mismo Primary: falla la segunda escritura y no hay relevo ni pase que avise.
async function beginWithFailedWrite() {
  const session = await negotiateReadyForLastConfirm();
  const write = game.settings.set;
  game.settings.set = async (...args) => {
    if (Object.values(persisted.reservations).some(record => record.state === "COMMITTING")) throw new Error("sin conexión");
    return write(...args);
  };
  try { await assert.rejects(lastConfirm(session), /sin conexión/); } finally { game.settings.set = write; }
  assert.deepEqual(persisted.recovery.requiredTradeIds, []);
  return session;
}

test("H5-R7-06: sin relevo, el rechazo registra el aviso y reconfirmar la misma revisión termina una sola vez", async () => {
  const session = await beginWithFailedWrite();
  assert.deepEqual(await handleTradeUserConnection(playerA, false), []);
  assertRetained(session);
  const completed = await A.confirmTradeSessionAuthoritative({
    sessionId: session.id, participantKey: "participantA", revision: session.revision, operationId: "r7-again"
  }, { requestingUserId: playerA.id });
  assert.equal(completed.state, "COMPLETED");
  assertExactTransfer();
  assert.ok(Object.values(persisted.reservations).every(record => record.state === "COMMITTED"));
  assert.deepEqual([persisted.sessions, persisted.recovery.reviews, persisted.recovery.requiredTradeIds], [{}, {}, []]);
});

test("H5-R7-06b: tras un relevo los Items quedan en cuarentena (G0): reconfirmar se rechaza sin mover nada", async () => {
  const session = await interruptedBegin();
  await assert.rejects(lastConfirm(session), REFUSED);
  assertRetained(session);
  assert.equal(persisted.recovery.reviews[session.id].detail.field, "quarantine");
});

test("H5-R7-07: si al reconfirmar la validación previa falla, se informa ese motivo y todo sigue retenido", async () => {
  const session = await interruptedBegin();
  actorA.items[0].system.equipado = actorA.items[0]._source.system.equipado = true;
  const error = await lastConfirm(session).then(() => null, value => value);
  assert.ok(error);
  assert.equal(REFUSED(error), false, "el motivo es el de la validación, no el del cierre rechazado");
  assertRetained(session);
});

test("H5-R7-08: control: sin intercambio iniciado, la desconexión cancela y libera como siempre", async () => {
  const session = await negotiateReadyForLastConfirm();
  const [closed] = await handleTradeUserConnection(playerA, false);
  assert.equal(closed.state, "CANCELLED");
  assert.equal(persisted.sessions[session.id], undefined);
  assert.ok(Object.values(persisted.reservations).every(record => record.state === "RELEASED"));
  assert.equal(tradeMovementLocks.count(), 0);
});

// ---------------------------------------------------------------- guardrail
const source = path => readFileSync(new URL(`../scripts/${path}`, import.meta.url), "utf8");
function repositoryIsBounded(text) {
  const body = text.slice(text.indexOf("async write("), text.indexOf("async mutate("));
  const boundary = body.indexOf('return persistAtBoundary({ writeGuard, authority }, "tradeRuntime:settings.set"');
  const set = body.indexOf("await game.settings.set(");
  return (text.match(/game\.settings\.set\(/g) ?? []).length === 1 && boundary > 0 && set > boundary &&
    !/\bawait\b/.test(body.slice(0, set)) &&
    /await this\.write\(this\.target, draft, \{ expectedRevision: current\.revision, writeGuard, authority\b/.test(text);
}
const directWritersAreScoped = (session, authority, commands) =>
  /repository\.mutate\([\s\S]*?\}, authority \? \{ authority \} : \{[^}]*\}\);/.test(session) &&
  (session.match(/repository\.mutate\(/g) ?? []).length === 1 &&
  /tradeRuntimeRepository\.mutate\([\s\S]*?requiredTradeIds = required;\s*\}, \{ authority: scope\b[^}]*\}\);/.test(authority) &&
  (authority.match(/tradeRuntimeRepository\.mutate\(/g) ?? []).length === 1 &&
  /executePlan\(plan, \{ authority: scope \}\)/.test(authority) &&
  /recoverExecution\(executionId, \{ authority: scope \}\)/.test(authority) &&
  /receiptTarget: \([^)]*\) => bindTradeReceiptScope\(/.test(commands);

test("H5-G1: guardrail estático de los tres escritores, probado por mutación", () => {
  const repository = source("trade/trade-runtime-repository.js");
  const session = source("trade/trade-session-service.js");
  const authority = source("trade/trade-authority.js");
  const commands = source("runtime/trade-commands.js");
  assert.equal(repositoryIsBounded(repository), true);
  assert.equal(directWritersAreScoped(session, authority, commands), true);
  assert.equal(repositoryIsBounded(repository.replace("const current = this.read();", "const current = await this.ensure();")), false);
  assert.equal(repositoryIsBounded(repository.replace("return persistAtBoundary({ writeGuard, authority }, ", "return run(")), false);
  assert.equal(directWritersAreScoped(session.replace(/\}, authority \? \{ authority \} : \{[^}]*\}\);/, "});"), authority, commands), false);
  assert.equal(directWritersAreScoped(session, authority.replace(/(requiredTradeIds = required;\s*\}), \{ authority: scope\b[^}]*\}/, "$1"), commands), false);
  assert.equal(directWritersAreScoped(session, authority, commands.replace("bindTradeReceiptScope(", "(")), false);
});
