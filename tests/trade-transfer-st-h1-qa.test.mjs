// ST-H1 · QA incremental Codex Wave 3 (2026-12-19): H1-QA-01 (débito aplicado
// y rollback falso), H1-QA-02 (crédito ausente o ajeno aceptado), H1-QA-03
// (recuperación histórica incompatible). Reproducciones del apéndice A/B/C
// convertidas en regresión permanente, con TransactionCoordinator y
// ReceiptStore reales sobre persistencia en memoria.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    duplicate: value => structuredClone(value),
    randomID: () => "constantRandomId"
  }
};

const { prepareTradeTransferPlan, TradeTransferCoordinator } = await import("../scripts/trade/trade-transfer-service.js");
const { makeTradeActor, readyTradeSession, tradeOffer, MemoryTransactionCoordinator } =
  await import("./helpers/trade-item-double.mjs");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { ReceiptStore, createReceiptScope } = await import("../scripts/runtime/receipt-store.js");

function potion(id, cantidad, extra = {}) {
  return {
    _id: id, name: `Poción ${id}`, type: "objeto",
    system: { tipoObjeto: "consumible", cantidad, peso: 1, equipado: false, ...extra.system },
    flags: { mtrol: { cooldown: { remaining: 1 } }, "otro-modulo": { k: id } },
    effects: [],
    ...extra.root
  };
}

const actorsBy = (...actors) => async uuid => actors.find(actor => actor.uuid === uuid) ?? null;

function installFromUuid(...actors) {
  globalThis.fromUuid = async uuid => actors.find(actor => actor.uuid === uuid) ?? null;
}

async function plan(source, target, offers, executionId, reverse = []) {
  return prepareTradeTransferPlan({
    session: readyTradeSession(source, target, offers, reverse),
    executionId,
    resolveActor: actorsBy(source, target)
  });
}

// Persistencia en memoria compartida: cada `realCoordinator(world)` simula un
// proceso (TC nuevo, mismo estado durable), como tras una recarga.
function memoryWorld() {
  let state = { receipts: {}, revision: 0 };
  const repository = {
    read: () => structuredClone(state),
    mutate: async (_target, fn) => {
      const draft = structuredClone(state);
      const value = await fn(draft);
      state = draft;
      return { value, runtime: draft };
    }
  };
  return { repository, receiptScope: createReceiptScope(repository, { id: "trade" }, "trade") };
}

function realCoordinator(world = memoryWorld()) {
  const coordinator = new TransactionCoordinator({ combatReceiptStore: new ReceiptStore({ repository: world.repository }) });
  return { world, coordinator, trade: new TradeTransferCoordinator({ coordinator, receiptScope: world.receiptScope }) };
}

const qty = item => Number(item?.system?.cantidad ?? 0);
const sourceQty = (actor, id) => qty(actor.items.get(id));
const creditsOf = (actor, executionId) =>
  actor.items.filter(item => item.flags?.mtrol?.tradeTransfer?.executionId === executionId);

// Coherencia de un receipt con el estado real (por identidad, no por objeto
// devuelto): rolled-back ⇒ fuente S y ningún crédito; completed ⇒ fuente S−q y
// crédito q en el id del plan. Total conservado S en ambos casos.
function assertCoherent({ coordinator, world }, executionId, { a, b, sourceId, S, q, targetItemId }) {
  const receipt = coordinator.get({ receiptScope: world.receiptScope }, executionId);
  const total = sourceQty(a, sourceId) + b.items.reduce((sum, item) => sum + qty(item), 0);
  assert.equal(total, S, `total conservado (receipt ${receipt?.status}/${receipt?.failureSafety})`);
  if (receipt?.status === "failed") {
    assert.equal(receipt.failureSafety, "rolled-back");
    assert.equal(sourceQty(a, sourceId), S, "rolled-back exige fuente restituida");
    assert.equal(creditsOf(b, executionId).length, 0, "rolled-back exige crédito retirado");
    assert.equal(b.items.get(targetItemId), null);
  } else if (receipt?.status === "completed") {
    assert.equal(sourceQty(a, sourceId), S - q);
    assert.equal(qty(b.items.get(targetItemId)), q);
  }
  return receipt;
}

// ───────────────────────── H1-QA-01 ─────────────────────────

for (const kind of ["update", "delete"]) {
  const S = 5; const q = kind === "delete" ? 5 : 2;
  const method = `${kind}EmbeddedDocuments`;

  test(`QA01-${kind} aplicado + ACK perdido (TC real): no informa rollback con débito aplicado; total ${S}`, async () => {
    const a = makeTradeActor(`q1${kind}a`, [potion("potionQ1aaaaaaaa", S)]); const b = makeTradeActor(`q1${kind}b`);
    a.faults[kind].push({ at: 1, mode: "ack-lost" });
    const p = await plan(a, b, [tradeOffer(a.items[0], q)], `exec-q1-${kind}`);
    const ctx = realCoordinator();
    const error = await ctx.trade.executePlan(p).catch(value => value);
    assert.ok(error instanceof Error);
    const receipt = assertCoherent(ctx, `exec-q1-${kind}`, { a, b, sourceId: "potionQ1aaaaaaaa", S, q, targetItemId: p.entries[0].targetItemId });
    assert.notEqual(receipt.status, "completed");
    if (error.transactionRolledBack === true) {
      assert.equal(sourceQty(a, "potionQ1aaaaaaaa"), S);
      assert.equal(b.items.length, 0);
    }
    // Replay del mismo plan: ningún efecto nuevo, conservación intacta.
    const writes = a.writes.length + b.writes.length;
    await ctx.trade.executePlan(p).catch(() => undefined);
    assertCoherent(ctx, `exec-q1-${kind}`, { a, b, sourceId: "potionQ1aaaaaaaa", S, q, targetItemId: p.entries[0].targetItemId });
    if (receipt.status === "failed") assert.equal(a.writes.length + b.writes.length, writes, "replay de failed sin escrituras");
  });

  test(`QA01-${kind} ACK perdido persistente (apéndice A literal, también en la restitución): total ${S}`, async () => {
    const a = makeTradeActor(`q1p${kind}a`, [potion("potionQ1pppppppp", S)]); const b = makeTradeActor(`q1p${kind}b`);
    const original = a[method].bind(a);
    a[method] = async (...args) => { await original(...args); throw new Error("ACK"); };
    const p = await plan(a, b, [tradeOffer(a.items[0], q)], `exec-q1p-${kind}`);
    const ctx = realCoordinator();
    const error = await ctx.trade.executePlan(p).catch(value => value);
    assert.ok(error instanceof Error);
    const receipt = assertCoherent(ctx, `exec-q1p-${kind}`, { a, b, sourceId: "potionQ1pppppppp", S, q, targetItemId: p.entries[0].targetItemId });
    assert.notEqual(receipt.status, "completed");
  });

  test(`QA01-${kind} rechazado (sin aplicar): rollback íntegro ${S}+0`, async () => {
    const a = makeTradeActor(`q1r${kind}a`, [potion("potionQ1rrrrrrrr", S)]); const b = makeTradeActor(`q1r${kind}b`);
    a.faults[kind].push({ at: 1, mode: "reject" });
    const p = await plan(a, b, [tradeOffer(a.items[0], q)], `exec-q1r-${kind}`);
    const ctx = realCoordinator();
    const error = await ctx.trade.executePlan(p).catch(value => value);
    assert.equal(error.transactionRolledBack, true);
    const receipt = assertCoherent(ctx, `exec-q1r-${kind}`, { a, b, sourceId: "potionQ1rrrrrrrr", S, q, targetItemId: p.entries[0].targetItemId });
    assert.equal(receipt.status, "failed");
    assert.equal(sourceQty(a, "potionQ1rrrrrrrr"), S);
    assert.equal(b.items.length, 0);
  });

  test(`QA01-${kind} intención durable antes del despacho; corte tras aplicar + recovery en proceso nuevo: ${S - q}+${q} sin doble débito`, async () => {
    const a = makeTradeActor(`q1c${kind}a`, [potion("potionQ1cccccccc", S)]); const b = makeTradeActor(`q1c${kind}b`);
    installFromUuid(a, b);
    const original = a[method].bind(a);
    a[method] = async (...args) => { await original(...args); return new Promise(() => {}); };
    const p = await plan(a, b, [tradeOffer(a.items[0], q)], `exec-q1c-${kind}`);
    const first = realCoordinator();
    void first.trade.executePlan(p);
    for (let i = 0; i < 20; i += 1) await new Promise(resolve => setImmediate(resolve));
    const durable = first.coordinator.get({ receiptScope: first.world.receiptScope }, `exec-q1c-${kind}`);
    const entryKey = p.entries[0].entryKey;
    assert.ok(durable.checkpoints?.[`debit-dispatch:${entryKey}`], "intención de débito persistida antes del despacho");
    assert.equal(durable.checkpoints?.[`debit:${entryKey}`], undefined);
    a[method] = original;
    const calls = a.calls[kind];
    const second = realCoordinator(first.world);
    const result = await second.trade.recoverExecution(`exec-q1c-${kind}`);
    assert.equal(result.ok, true);
    assert.equal(a.calls[kind], calls, "sin segundo débito");
    assertCoherent(second, `exec-q1c-${kind}`, { a, b, sourceId: "potionQ1cccccccc", S, q, targetItemId: p.entries[0].targetItemId });
    assert.equal(b.items.length, 1);
  });

  test(`QA01-${kind} ACK perdido y fuente divergente después del despacho: retiene para recovery sin escritura ciega`, async () => {
    const a = makeTradeActor(`q1d${kind}a`, [potion("potionQ1dddddddd", S)]); const b = makeTradeActor(`q1d${kind}b`);
    const original = a[method].bind(a);
    a[method] = async (...args) => {
      await original(...args);
      // Escritor externo tras el débito: la fuente no está en S ni en S−q.
      // (En delete la fuente queda ausente: restitución por relectura.)
      if (kind === "update") a.items.get("potionQ1dddddddd").system.cantidad = 1;
      throw new Error("ACK");
    };
    const p = await plan(a, b, [tradeOffer(a.items[0], q)], `exec-q1d-${kind}`);
    const ctx = realCoordinator();
    const error = await ctx.trade.executePlan(p).catch(value => value);
    if (kind === "update") {
      assert.notEqual(error.transactionRolledBack, true);
      const receipt = ctx.coordinator.get({ receiptScope: ctx.world.receiptScope }, `exec-q1d-${kind}`);
      assert.equal(receipt.status, "recovery-required");
      assert.equal(sourceQty(a, "potionQ1dddddddd"), 1, "sin sobrescribir a ciegas");
      assert.equal(creditsOf(b, `exec-q1d-${kind}`).length, 1, "sin borrar a ciegas el crédito");
    } else {
      // Borrado aplicado y fuente ausente: la restitución se prueba por relectura.
      assertCoherent(ctx, `exec-q1d-${kind}`, { a, b, sourceId: "potionQ1dddddddd", S, q, targetItemId: p.entries[0].targetItemId });
    }
  });
}

test("QA01-v2 recovery: fuente en S−q sin intención de débito durable → ambigua, no completa", async () => {
  const a = makeTradeActor("q1ia", [potion("potionQ1iiiiiiii", 5)]); const b = makeTradeActor("q1ib");
  installFromUuid(a, b);
  const tc = new MemoryTransactionCoordinator();
  tc.hangAt = "debit-dispatch:";
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-q1i");
  void new TradeTransferCoordinator({ coordinator: tc }).executePlan(p);
  for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve));
  tc.hangAt = null;
  assert.equal(a.calls.update, 0, "sin despacho antes de la intención durable");
  a.items[0].system.cantidad = 3; // escritor externo, no esta ejecución
  const error = await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-q1i").catch(value => value);
  assert.ok(error instanceof Error);
  assert.notEqual(tc.get(null, "exec-q1i").status, "completed");
});

// Apéndice C · inyecciones en checkpoints credit/debit (control positivo).
for (const failAt of ["credit:", "debit:"]) {
  for (const after of [false, true]) {
    test(`QA01-C checkpoint ${failAt} ${after ? "tras" : "antes de"} persistir: restituye 5+0`, async () => {
      const a = makeTradeActor("qca", [potion("potionQCaaaaaaaa", 5)]); const b = makeTradeActor("qcb");
      const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-qc");
      const c = new MemoryTransactionCoordinator(); const old = c.execute.bind(c);
      c.execute = (scope, options) => old(scope, { ...options, apply: ({ checkpoint }) => options.apply({
        checkpoint: async (name, data) => {
          if (!name.startsWith(failAt)) return checkpoint(name, data);
          if (after) await checkpoint(name, data);
          throw new Error("checkpoint");
        }
      }) });
      const error = await new TradeTransferCoordinator({ coordinator: c }).executePlan(p).catch(value => value);
      assert.equal(error.transactionRolledBack, true);
      assert.equal(a.items[0].system.cantidad, 5);
      assert.equal(b.items.length, 0);
    });
  }
}

// ───────────────────────── H1-QA-02 ─────────────────────────

const CREDIT_FAULTS = {
  // El destino desaparece después del débito (antes de verificar el cierre).
  gone: { onUpdate: b => b.items.splice(0, b.items.length) },
  // El destino desaparece antes del débito (tras el create).
  "gone-before-debit": { onCreate: (b, created) => b.items.splice(b.items.indexOf(created), 1) },
  mark: { mutate: d => { delete d.flags.mtrol.tradeTransfer; } },
  id: { mutate: d => { d._id = "unexpected123456"; } },
  extra: { mutate: d => { d.flags.changed = true; } },
  effect: { mutate: d => { d.effects = [{ _id: "fxextra000000001", name: "Ajeno", changes: [] }]; } }
};

for (const [mode, fault] of Object.entries(CREDIT_FAULTS)) {
  test(`QA02-${mode} (TC real): crédito ausente, ajeno o divergente no completa`, async () => {
    const executionId = `exec-q2-${mode}`;
    const a = makeTradeActor(`q2${mode}a`, [potion("potionQ2aaaaaaaa", 5)]); const b = makeTradeActor(`q2${mode}b`);
    const p = await plan(a, b, [tradeOffer(a.items[0], 2)], executionId);
    const update = a.updateEmbeddedDocuments.bind(a);
    a.updateEmbeddedDocuments = async (...args) => { const r = await update(...args); fault.onUpdate?.(b); return r; };
    const create = b.createEmbeddedDocuments.bind(b);
    b.createEmbeddedDocuments = async (type, [data], options) => {
      fault.mutate?.(data);
      const created = await create(type, [data], options);
      fault.onCreate?.(b, created[0]);
      return created;
    };
    const ctx = realCoordinator();
    const outcome = await ctx.trade.executePlan(p).catch(value => value);
    assert.ok(outcome instanceof Error, `no debe completar (${outcome?.status})`);
    const receipt = ctx.coordinator.get({ receiptScope: ctx.world.receiptScope }, executionId);
    assert.notEqual(receipt.status, "completed");
    if (receipt.status === "failed") {
      assert.equal(receipt.failureSafety, "rolled-back");
      assert.equal(sourceQty(a, "potionQ2aaaaaaaa"), 5, "rolled-back exige fuente S");
      assert.equal(creditsOf(b, executionId).length, 0);
      assert.equal(b.items.get(p.entries[0].targetItemId), null);
    }
    if (mode !== "gone") assert.equal(a.calls.update, 0, "validación del crédito antes del débito");
    // Replay: nunca completa sobre la misma evidencia.
    const replay = await ctx.trade.executePlan(p).catch(value => value);
    assert.ok(replay instanceof Error || replay?.ok !== true);
    assert.notEqual(ctx.coordinator.get({ receiptScope: ctx.world.receiptScope }, executionId).status, "completed");
  });
}

test("QA02 divergencia posterior al débito: no compensa ni borra un objeto ajeno con el id del plan", async () => {
  const a = makeTradeActor("q2fa", [potion("potionQ2ffffffff", 5)]); const b = makeTradeActor("q2fb");
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-q2f");
  const targetItemId = p.entries[0].targetItemId;
  const update = a.updateEmbeddedDocuments.bind(a);
  a.updateEmbeddedDocuments = async (...args) => {
    const r = await update(...args);
    b.items.splice(0, b.items.length);
    b.items.push({ id: targetItemId, uuid: `${b.uuid}.Item.${targetItemId}`, name: "Ajeno", type: "objeto", system: { cantidad: 2 }, flags: {}, effects: [], toObject() { return { _id: targetItemId, name: "Ajeno", type: "objeto", system: { cantidad: 2 }, flags: {}, effects: [] }; } });
    return r;
  };
  const ctx = realCoordinator();
  const error = await ctx.trade.executePlan(p).catch(value => value);
  assert.ok(error instanceof Error);
  assert.notEqual(error.transactionRolledBack, true);
  assert.equal(b.items.get(targetItemId)?.name, "Ajeno", "el objeto ajeno no se borra");
  assert.equal(sourceQty(a, "potionQ2ffffffff"), 3, "no se compensa la fuente contra un objeto ajeno");
  assert.equal(ctx.coordinator.get({ receiptScope: ctx.world.receiptScope }, "exec-q2f").status, "recovery-required");
});

test("QA02 recovery: crédito con id del plan y marca pero con datos divergentes → ambiguo, sin débito", async () => {
  const a = makeTradeActor("q2ra", [potion("potionQ2rrrrrrrr", 5)]); const b = makeTradeActor("q2rb");
  installFromUuid(a, b);
  const tc = new MemoryTransactionCoordinator();
  tc.hangAt = "credit:";
  const p = await plan(a, b, [tradeOffer(a.items[0], 2)], "exec-q2r");
  void new TradeTransferCoordinator({ coordinator: tc }).executePlan(p);
  await new Promise(resolve => setImmediate(resolve));
  tc.hangAt = null;
  b.items[0].flags["otro-modulo"].k = "alterado";
  const error = await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-q2r").catch(value => value);
  assert.ok(error instanceof Error);
  assert.equal(a.calls.update, 0);
  assert.equal(a.items[0].system.cantidad, 5);
  assert.notEqual(tc.get(null, "exec-q2r").status, "completed");
});

// ───────────────────────── H1-QA-03 ─────────────────────────

function legacyReceipt(a, b, executionId, checkpoints = {}) {
  const legacyIncoming = { name: "Poción potionQ3aaaaaaaa", type: "objeto", system: { tipoObjeto: "consumible", cantidad: 2, peso: 1, equipado: false, equipadaCombate: true, slot: "" } };
  return {
    transactionId: executionId, status: "applying", checkpoints,
    prepared: { fingerprint: "legacy", plan: {
      sessionId: "trade-h1", executionId, revision: 3,
      entries: [{
        entryKey: `0:participantA:${a.items[0].uuid}`, participantKey: "participantA",
        sourceActorUuid: a.uuid, targetActorUuid: b.uuid, itemId: a.items[0].id, itemUuid: a.items[0].uuid,
        quantity: 2, sourceQuantity: 5, remainingQuantity: 3,
        snapshot: a.items[0].toObject(), incomingData: legacyIncoming
      }]
    } }
  };
}

test("QA03 receipt legacy con equipadaCombate:true antes del crédito: recupera 3+2 como c415215", async () => {
  const a = makeTradeActor("q3a", [potion("potionQ3aaaaaaaa", 5)]); const b = makeTradeActor("q3b");
  installFromUuid(a, b);
  const tc = new MemoryTransactionCoordinator();
  tc.receipts.set("exec-q3", legacyReceipt(a, b, "exec-q3"));
  const result = await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-q3");
  assert.equal(result.ok, true);
  assert.equal(a.items[0].system.cantidad, 3);
  assert.equal(b.items.length, 1);
  assert.equal(b.items[0].system.cantidad, 2);
  assert.equal(b.items[0].flags["otro-modulo"], undefined, "plan persistido, sin re-derivar");
  assert.notEqual(b.writes[0][2].keepId, true, "camino legacy sin keepId");
  assert.equal(a.calls.update, 1, "un único débito");
});

test("QA03 receipt legacy después del crédito: sin nuevo create ni doble débito", async () => {
  const a = makeTradeActor("q3ba", [potion("potionQ3aaaaaaaa", 5)]); const b = makeTradeActor("q3bb");
  installFromUuid(a, b);
  const entryKey = `0:participantA:${a.items[0].uuid}`;
  await b.createEmbeddedDocuments("Item", [{
    _id: "legacyCredit0001", name: "Poción potionQ3aaaaaaaa", type: "objeto",
    system: { tipoObjeto: "consumible", cantidad: 2, peso: 1, equipado: false, equipadaCombate: true, slot: "" },
    flags: { mtrol: { tradeTransfer: { executionId: "exec-q3b", sessionId: "trade-h1", entryKey, sourceItemUuid: a.items[0].uuid, quantity: 2 } } }
  }], { keepId: true });
  const creates = b.calls.create;
  const tc = new MemoryTransactionCoordinator();
  tc.receipts.set("exec-q3b", legacyReceipt(a, b, "exec-q3b", { [`credit:${entryKey}`]: { itemId: "legacyCredit0001", entryKey } }));
  const result = await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-q3b");
  assert.equal(result.ok, true);
  assert.equal(b.calls.create, creates, "sin nuevo create");
  assert.equal(b.items.length, 1);
  assert.equal(a.items[0].system.cantidad, 3);
  assert.equal(a.calls.update, 1);
  // Replay sobre el receipt completado: sin efectos.
  await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-q3b");
  assert.equal(a.calls.update, 1);
  assert.equal(b.calls.create, creates);
});

test("QA03 receipt legacy con débito ya aplicado (sin checkpoint): completa sin debitar dos veces", async () => {
  const a = makeTradeActor("q3ca", [potion("potionQ3aaaaaaaa", 5)]); const b = makeTradeActor("q3cb");
  installFromUuid(a, b);
  const entryKey = `0:participantA:${a.items[0].uuid}`;
  const receipt = legacyReceipt(a, b, "exec-q3c");
  await b.createEmbeddedDocuments("Item", [{
    _id: "legacyCredit0002", name: "Poción potionQ3aaaaaaaa", type: "objeto",
    system: { tipoObjeto: "consumible", cantidad: 2, peso: 1, equipado: false, equipadaCombate: true, slot: "" },
    flags: { mtrol: { tradeTransfer: { executionId: "exec-q3c", sessionId: "trade-h1", entryKey, sourceItemUuid: a.items[0].uuid, quantity: 2 } } }
  }], { keepId: true });
  receipt.checkpoints = { [`credit:${entryKey}`]: { itemId: "legacyCredit0002", entryKey } };
  a.items[0].system.cantidad = 3;
  const tc = new MemoryTransactionCoordinator();
  tc.receipts.set("exec-q3c", receipt);
  const result = await new TradeTransferCoordinator({ coordinator: tc }).recoverExecution("exec-q3c");
  assert.equal(result.ok, true);
  assert.equal(a.calls.update, 0, "sin segundo débito");
  assert.equal(a.items[0].system.cantidad, 3);
  assert.equal(b.items.length, 1);
});

for (const quantity of [2, 5]) {
  test('ST-H1 cambio externo durante intención de débito, q=' + quantity, async () => {
    const a = makeTradeActor("raceA", [potion("potionQ1aaaaaaaa", 5)]);
    const b = makeTradeActor("raceB");
    const p = await plan(a, b, [tradeOffer(a.items[0], quantity)], "exec-race");
    const ctx = realCoordinator();
    const repo = ctx.world.repository;
    const mutate = repo.mutate;
    let injected = false;
    repo.mutate = async (...args) => {
      const value = await mutate(...args);
      if (!injected && JSON.stringify(value.runtime).includes("debit-dispatch:")) {
        a.items[0].system.cantidad = 8;
        injected = true;
      }
      return value;
    };
    const result = await ctx.trade.executePlan(p).catch(e => e);
    assert.ok(injected);
    assert.equal(sourceQty(a, "potionQ1aaaaaaaa"), 8);
    assert.ok(result instanceof Error);
    assert.equal(b.items.length, 0);
  });
}
