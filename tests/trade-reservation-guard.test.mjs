import test from "node:test";
import assert from "node:assert/strict";

const gm = { id: "gm", isGM: true, active: true };
globalThis.game = {
  user: gm,
  users: new Map([[gm.id, gm]])
};
globalThis.ui = {
  notifications: {
    warn() {},
    error() {},
    info() {}
  }
};
globalThis.Hooks = { on() {} };

const {
  preUpdateItemDispatcher
} = await import("../scripts/core/hook-dispatcher.js");
const {
  preventReservedTradeItemDeletion,
  preventReservedTradeItemMutation
} = await import("../scripts/trade/trade-hooks.js");
const {
  configureTradeReservationBoundary
} = await import("../scripts/trade/trade-reservation-boundary.js");
const {
  RESERVATION_STATES,
  SharedReservationLedger
} = await import("../scripts/runtime/shared-reservation-ledger.js");
const {
  adjustCompetenceLevel
} = await import("../scripts/progression/competence-level-service.js");

const reservations = new Map();

function configureLegacyBoundary(extra = {}) {
  configureTradeReservationBoundary({
    getReservedQuantity(actorUuid, reference) {
      const itemUuid = String(reference?.itemUuid ?? "").trim();
      const itemId = String(reference?.itemId ?? "").trim();
      if (!itemUuid && !itemId) throw new TypeError("La reserva necesita itemUuid o itemId.");
      return reservations.get(itemUuid || `${actorUuid}::${itemId}`) ?? 0;
    },
    ...extra
  });
}

configureLegacyBoundary();

function configureLedgerBoundary(ledger) {
  configureLegacyBoundary({
    getGlobalReservedQuantity(actorUuid, reference) {
      return ledger.reservedQuantity(actorUuid, reference?.itemUuid ?? reference?.itemId);
    },
    isAuthorizedReservationOwnerDelete(actorUuid, reference, options) {
      return ledger.consumeReservationOwnerDeleteAuthorization(
        options?.mtrolReservationOwnerDeleteToken,
        { actorUuid, itemUuid: reference?.itemUuid ?? reference?.itemId }
      );
    }
  });
}

function createReservationLedger({
  operationId = "ground:tx-a",
  domain = "ground",
  actorUuid = "Actor.actor-1",
  itemUuid = "Actor.actor-1.Item.item-1",
  state = RESERVATION_STATES.COMMITTING,
  fingerprint = "fingerprint-a"
} = {}) {
  const authority = {
    validateWriteContext(context) {
      if (context?.generation !== "1:gm") throw new Error("stale authority");
      return true;
    }
  };
  const ledger = new SharedReservationLedger({ authority });
  ledger.hydrate({ reservations: {
    [operationId]: {
      operationId, domain, actorUuid, itemUuid, quantity: 1, state, fingerprint,
      authorityGeneration: "1:gm", revision: 1, evidence: {}, createdAt: 1, updatedAt: 2
    }
  } });
  return ledger;
}

function ownerAuthorizationInput(overrides = {}) {
  return {
    operationId: "ground:tx-a",
    domain: "ground",
    actorUuid: "Actor.actor-1",
    itemUuid: "Actor.actor-1.Item.item-1",
    fingerprint: "fingerprint-a",
    authorityContext: { generation: "1:gm" },
    ...overrides
  };
}

assert.equal(preUpdateItemDispatcher.subscribe(
  "trade.reservation-guard",
  preventReservedTradeItemMutation,
  { priority: 5, critical: true }
), true);

test.beforeEach(() => {
  reservations.clear();
  configureLegacyBoundary();
});

function applyChanges(item, changes) {
  for (const [path, value] of Object.entries(changes)) {
    if (path.startsWith("system.")) {
      item.system[path.slice("system.".length)] = value;
    } else {
      item[path] = value;
    }
  }
}

function createEmbeddedItem({
  id = "item-1",
  type = "objeto",
  system = {}
} = {}) {
  const actor = { uuid: "Actor.actor-1" };
  const item = {
    id,
    uuid: `${actor.uuid}.Item.${id}`,
    type,
    parent: actor,
    system: { ...system },
    async update(changes, options = {}) {
      const allowed = preUpdateItemDispatcher.dispatchSync(
        this,
        changes,
        options,
        game.user.id
      );
      if (!allowed) return false;
      applyChanges(this, changes);
      return this;
    }
  };
  return item;
}

test("Item embebido no reservado permite actualizar system.nivel atravesando trade.reservation-guard", async () => {
  const item = createEmbeddedItem({ type: "competencia", system: { nivel: 1 } });

  const result = await item.update({ "system.nivel": 2 });

  assert.equal(result, item);
  assert.equal(item.system.nivel, 2);
});

test("Competencia puede subir nivel mediante adjustCompetenceLevel y el subscriber real", async () => {
  const item = createEmbeddedItem({
    type: "competencia",
    system: { nivel: 1, categoria: "competencia" }
  });

  const result = await adjustCompetenceLevel(item, 1);

  assert.deepEqual(result, { changed: true, level: 2 });
  assert.equal(item.system.nivel, 2);
});

test("Competencia puede bajar nivel mediante adjustCompetenceLevel y el subscriber real", async () => {
  const item = createEmbeddedItem({
    type: "competencia",
    system: { nivel: 2, categoria: "competencia" }
  });

  const result = await adjustCompetenceLevel(item, -1);

  assert.deepEqual(result, { changed: true, level: 1 });
  assert.equal(item.system.nivel, 1);
});

test("Item no reservado permite editar nombre y descripción", async () => {
  const item = createEmbeddedItem({ system: { descripcion: "Antes" } });
  item.name = "Objeto anterior";

  const result = await item.update({
    name: "Objeto nuevo",
    "system.descripcion": "Después"
  });

  assert.equal(result, item);
  assert.equal(item.name, "Objeto nuevo");
  assert.equal(item.system.descripcion, "Después");
});

test("Item reservado permite un cambio inocuo", async () => {
  const item = createEmbeddedItem({ system: { cantidad: 5, descripcion: "Antes" } });
  reservations.set(item.uuid, 3);

  const result = await item.update({ "system.descripcion": "Después" });

  assert.equal(result, item);
  assert.equal(item.system.descripcion, "Después");
});

test("Item reservado no puede equiparse", async () => {
  const item = createEmbeddedItem({ system: { cantidad: 5, equipado: false } });
  reservations.set(item.uuid, 3);

  const result = await item.update({ "system.equipado": true });

  assert.equal(result, false);
  assert.equal(item.system.equipado, false);
});

test("Item reservado no puede reducirse por debajo de la reserva", async () => {
  const item = createEmbeddedItem({ system: { cantidad: 5 } });
  reservations.set(item.uuid, 3);

  const result = await item.update({ "system.cantidad": 2 });

  assert.equal(result, false);
  assert.equal(item.system.cantidad, 5);
});

test("Item reservado permite cantidad igual a la reserva", async () => {
  const item = createEmbeddedItem({ system: { cantidad: 5 } });
  reservations.set(item.uuid, 3);

  const result = await item.update({ "system.cantidad": 3 });

  assert.equal(result, item);
  assert.equal(item.system.cantidad, 3);
});

test("Item reservado permite aumentar la cantidad", async () => {
  const item = createEmbeddedItem({ system: { cantidad: 5 } });
  reservations.set(item.uuid, 3);

  const result = await item.update({ "system.cantidad": 6 });

  assert.equal(result, item);
  assert.equal(item.system.cantidad, 6);
});

test("preDeleteItem permite un Item no reservado", () => {
  const item = createEmbeddedItem({ system: { cantidad: 5 } });

  assert.equal(preventReservedTradeItemDeletion(item), true);
});

test("preDeleteItem bloquea un Item reservado", () => {
  const item = createEmbeddedItem({ system: { cantidad: 5 } });
  reservations.set(item.uuid, 3);

  assert.equal(preventReservedTradeItemDeletion(item), false);
});

test("P0 reserva Ground COMMITTING permite sólo el delete emitido por su propietario", async () => {
  const item = createEmbeddedItem({ system: { cantidad: 1 } });
  const ledger = createReservationLedger();
  configureLedgerBoundary(ledger);
  let allowed = false;

  await ledger.withReservationOwnerDeleteAuthorization(
    ownerAuthorizationInput(),
    async options => { allowed = preventReservedTradeItemDeletion(item, options); }
  );

  assert.equal(allowed, true);
});

test("P0 token ausente o inventado no autoriza el delete reservado", () => {
  const item = createEmbeddedItem({ system: { cantidad: 1 } });
  const ledger = createReservationLedger();
  configureLedgerBoundary(ledger);

  assert.equal(preventReservedTradeItemDeletion(item), false);
  assert.equal(preventReservedTradeItemDeletion(item, {
    mtrolReservationOwnerDeleteToken: "forged-by-client"
  }), false);
});

test("P0 una autorización válida se consume una sola vez", async () => {
  const item = createEmbeddedItem({ system: { cantidad: 1 } });
  const ledger = createReservationLedger();
  configureLedgerBoundary(ledger);

  await ledger.withReservationOwnerDeleteAuthorization(
    ownerAuthorizationInput(),
    async options => {
      assert.equal(preventReservedTradeItemDeletion(item, options), true);
      assert.equal(preventReservedTradeItemDeletion(item, options), false);
    }
  );
});

test("P0 TX-B no puede consumir la reserva Ground de TX-A", async () => {
  const ledger = createReservationLedger();
  configureLedgerBoundary(ledger);

  await assert.rejects(
    ledger.withReservationOwnerDeleteAuthorization(
      ownerAuthorizationInput({ operationId: "ground:tx-b" }),
      async () => assert.fail("TX-B no debe alcanzar el delete")
    )
  );
});

test("P0 autorización de TX-A queda limitada al Actor e Item reservados", async () => {
  const ledger = createReservationLedger();
  configureLedgerBoundary(ledger);
  const wrongItem = createEmbeddedItem({ id: "item-2", system: { cantidad: 1 } });
  const wrongActorItem = createEmbeddedItem({ system: { cantidad: 1 } });
  wrongActorItem.parent = { uuid: "Actor.actor-2" };
  wrongActorItem.uuid = "Actor.actor-2.Item.item-1";

  await ledger.withReservationOwnerDeleteAuthorization(
    ownerAuthorizationInput(),
    async options => {
      assert.equal(preventReservedTradeItemDeletion(wrongItem, options), false);
      assert.equal(preventReservedTradeItemDeletion(wrongActorItem, options), false);
    }
  );
});

test("P0 identidad Ground sin reserva durable no obtiene autorización", async () => {
  const ledger = createReservationLedger();
  ledger.hydrate({ reservations: {} });
  configureLedgerBoundary(ledger);

  await assert.rejects(
    ledger.withReservationOwnerDeleteAuthorization(
      ownerAuthorizationInput(),
      async () => assert.fail("una reserva ausente no debe alcanzar el delete")
    )
  );
});

test("P0 fingerprint stale no obtiene autorización", async () => {
  const ledger = createReservationLedger();
  configureLedgerBoundary(ledger);

  await assert.rejects(
    ledger.withReservationOwnerDeleteAuthorization(
      ownerAuthorizationInput({ fingerprint: "stale-fingerprint" }),
      async () => assert.fail("un fingerprint stale no debe alcanzar el delete")
    )
  );
});

test("P0 sólo COMMITTING puede emitir autorización destructiva", async () => {
  for (const state of [
    RESERVATION_STATES.RESERVED,
    RESERVATION_STATES.COMMITTED,
    RESERVATION_STATES.ROLLED_BACK,
    RESERVATION_STATES.RELEASED,
    RESERVATION_STATES.RECOVERY_REQUIRED
  ]) {
    const ledger = createReservationLedger({ state });
    configureLedgerBoundary(ledger);
    await assert.rejects(
      ledger.withReservationOwnerDeleteAuthorization(
        ownerAuthorizationInput(),
        async () => assert.fail(`${state} no debe alcanzar el delete`)
      )
    );
  }
});

test("P0 Ground no puede usar como propia una reserva Trade", async () => {
  const operationId = "trade:session:participantA:Actor.actor-1.Item.item-1";
  const ledger = createReservationLedger({ operationId, domain: "trade" });
  configureLedgerBoundary(ledger);

  await assert.rejects(
    ledger.withReservationOwnerDeleteAuthorization(
      ownerAuthorizationInput({ operationId }),
      async () => assert.fail("Ground no debe consumir capacidad Trade")
    )
  );
});

test("P0 una marca Trade no propietaria no atraviesa una reserva Ground", () => {
  const item = createEmbeddedItem({ system: { cantidad: 1 } });
  const ledger = createReservationLedger();
  configureLedgerBoundary(ledger);

  assert.equal(preventReservedTradeItemDeletion(item, {
    mtrolTradeExecutionId: "unrelated-trade"
  }), false);
});

test("P0 opciones Item Piles no atraviesan una reserva Ground", () => {
  const item = createEmbeddedItem({ system: { cantidad: 1 } });
  const ledger = createReservationLedger();
  configureLedgerBoundary(ledger);

  assert.equal(preventReservedTradeItemDeletion(item, {
    itemPiles: true,
    interactionId: "client-drag"
  }), false);
});

test("P0 Trade propietario conserva su delete autorizado", async () => {
  const operationId = "trade:session:participantA:Actor.actor-1.Item.item-1";
  const ledger = createReservationLedger({ operationId, domain: "trade" });
  const item = createEmbeddedItem({ system: { cantidad: 1 } });
  configureLedgerBoundary(ledger);
  let allowed = false;

  await ledger.withReservationOwnerDeleteAuthorization({
    ...ownerAuthorizationInput(), operationId, domain: "trade"
  }, async options => { allowed = preventReservedTradeItemDeletion(item, options); });

  assert.equal(allowed, true);
});

test("commit Trade con mtrolTradeExecutionId atraviesa el guard", async () => {
  const item = createEmbeddedItem({ system: { cantidad: 5 } });
  reservations.set(item.uuid, 5);

  const result = await item.update(
    { "system.cantidad": 0 },
    { mtrolTradeExecutionId: "execution-1" }
  );

  assert.equal(result, item);
  assert.equal(item.system.cantidad, 0);
});

test("rollback con mtrolTradeRollback atraviesa el guard", async () => {
  const item = createEmbeddedItem({ system: { cantidad: 1 } });
  reservations.set(item.uuid, 5);

  const result = await item.update(
    { "system.cantidad": 5 },
    { mtrolTradeRollback: true }
  );

  assert.equal(result, item);
  assert.equal(item.system.cantidad, 5);
});

test("World Item sin Actor permanece permitido", () => {
  const item = { id: "world-item", uuid: "Item.world-item", parent: null, actor: null };

  assert.equal(preventReservedTradeItemMutation(item, { name: "Nuevo" }), true);
  assert.equal(preventReservedTradeItemDeletion(item), true);
});
