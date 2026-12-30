// ST-H1 — doble fiel de Actor/Item para Trade: conserva el documento completo
// (flags, _stats, effects), respeta keepId y rechaza _id duplicado como Foundry.
// Permite inyectar «rechazada» (falla sin aplicar) y «ACK perdido» (aplica y
// luego lanza) por escritura. No es un test.
const SLOT_IDS = ["cabeza", "cuello", "hombros", "brazos", "pecho", "piernas", "pies", "manoIzq", "manoDer", "extra"];

let generated = 0;

export function makeDocItem(actor, data) {
  const source = structuredClone(data);
  const item = {
    ...source,
    id: source._id,
    uuid: `${actor.uuid}.Item.${source._id}`,
    parent: actor,
    toObject() {
      const plain = { ...this };
      for (const field of ["id", "uuid", "parent", "toObject"]) delete plain[field];
      return structuredClone(plain);
    }
  };
  return item;
}

export function makeTradeActor(id, itemSpecs = [], { ownerIds = [] } = {}) {
  const items = [];
  items.get = itemId => items.find(item => item.id === itemId) ?? null;
  const actor = {
    id,
    uuid: `Actor.${id}`,
    name: id,
    type: "personaje",
    documentName: "Actor",
    ownerIds: new Set(ownerIds),
    system: {
      atributos: { fuerza: 3 },
      equipamiento: Object.fromEntries(SLOT_IDS.map(slot => [slot, ""]))
    },
    items,
    writes: [],
    faults: { create: [], update: [], delete: [] },
    calls: { create: 0, update: 0, delete: 0 },
    testUserPermission(user, permission) {
      return permission === "OWNER" && this.ownerIds.has(user?.id);
    },
    fault(kind) {
      const count = this.calls[kind];
      return this.faults[kind].find(entry => entry.at === count)?.mode ?? null;
    },
    async createEmbeddedDocuments(_type, sources, options = {}) {
      this.calls.create += 1;
      const mode = this.fault("create");
      if (mode === "reject") throw new Error("injected create rejected");
      const created = sources.map(source => {
        const requested = source._id ?? null;
        const itemId = options.keepId && requested ? requested : `gen${String(++generated).padStart(13, "0")}`;
        if (items.get(itemId)) throw new Error(`duplicate _id ${itemId}`);
        const item = makeDocItem(this, { ...structuredClone(source), _id: itemId });
        items.push(item);
        this.writes.push(["create", itemId, structuredClone(options)]);
        return item;
      });
      if (mode === "ack-lost") throw new Error("injected create ACK lost");
      return created;
    },
    async updateEmbeddedDocuments(_type, updates) {
      this.calls.update += 1;
      const mode = this.fault("update");
      if (mode === "reject") throw new Error("injected update rejected");
      for (const update of updates) {
        const item = items.get(update._id);
        if (!item) throw new Error("missing update item");
        for (const [path, value] of Object.entries(update)) {
          if (path === "_id") continue;
          if (path === "system.equipado") item.system.equipado = value;
          else if (path === "system.cantidad") item.system.cantidad = value;
          else if (path.startsWith("system.")) item.system[path.slice(7)] = value;
        }
        this.writes.push(["update", update._id, structuredClone(update)]);
      }
      if (mode === "ack-lost") throw new Error("injected update ACK lost");
      return updates.map(update => items.get(update._id));
    },
    async deleteEmbeddedDocuments(_type, ids) {
      this.calls.delete += 1;
      const mode = this.fault("delete");
      if (mode === "reject") throw new Error("injected delete rejected");
      for (const itemId of ids) {
        const index = items.findIndex(item => item.id === itemId);
        if (index >= 0) items.splice(index, 1);
        this.writes.push(["delete", itemId]);
      }
      if (mode === "ack-lost") throw new Error("injected delete ACK lost");
      return [];
    },
    async update(changes) {
      this.writes.push(["actor.update", structuredClone(changes)]);
      for (const [path, value] of Object.entries(changes)) {
        if (path.startsWith("system.equipamiento.")) {
          this.system.equipamiento[path.replace("system.equipamiento.", "")] = value;
        }
      }
    }
  };
  for (const spec of itemSpecs) items.push(makeDocItem(actor, spec));
  return actor;
}

export function readyTradeSession(actorA, actorB, offersA = [], offersB = [], { id = "trade-h1", revision = 3 } = {}) {
  const participants = {
    participantA: { userId: "user-a", actorUuid: actorA.uuid, actorName: "A" },
    participantB: { userId: "user-b", actorUuid: actorB.uuid, actorName: "B" }
  };
  const offers = { participantA: offersA, participantB: offersB };
  const reservations = [];
  for (const key of ["participantA", "participantB"]) {
    for (const entry of offers[key]) reservations.push({
      sessionId: id, participantKey: key, actorUuid: participants[key].actorUuid,
      itemUuid: entry.itemUuid, itemId: entry.itemId, quantity: entry.quantity
    });
  }
  return {
    id, state: "READY", revision, participants, offers, reservations,
    confirmations: {
      participantA: { confirmed: true, revision },
      participantB: { confirmed: true, revision }
    }
  };
}

export function tradeOffer(item, quantity) {
  return { itemUuid: item.uuid, itemId: item.id, quantity };
}

// Coordinador transaccional en memoria con la semántica relevante del TC real:
// receipt existente no terminal → reconcile con el plan persistido; completado
// → replay. `hangAt` deja un checkpoint sin resolver (corte de proceso).
export class MemoryTransactionCoordinator {
  constructor() {
    this.receipts = new Map();
    this.hangAt = null;
    this.failAt = null;
  }

  get(_scope, transactionId) {
    const receipt = this.receipts.get(transactionId);
    return receipt ? structuredClone(receipt) : null;
  }

  async execute(_scope, { transactionId, prepare, apply, reconcile }) {
    const existing = this.receipts.get(transactionId);
    if (existing?.status === "completed") return structuredClone(existing.result);
    if (existing && existing.status !== "failed") {
      const recovered = await reconcile(structuredClone(existing));
      if (recovered?.resolved) {
        existing.status = "completed";
        existing.result = structuredClone(recovered.result);
        return structuredClone(recovered.result);
      }
      throw Object.assign(new Error("recovery required"), { reasonCode: "RECOVERY_REQUIRED" });
    }
    const receipt = { transactionId, status: "applying", prepared: structuredClone(await prepare()), checkpoints: {} };
    this.receipts.set(transactionId, receipt);
    const checkpoint = async (name, data) => {
      if (this.hangAt && name.startsWith(this.hangAt)) return new Promise(() => {});
      if (this.failAt && name.startsWith(this.failAt)) throw new Error(`injected checkpoint failure ${name}`);
      receipt.checkpoints[name] = structuredClone(data);
      return undefined;
    };
    try {
      const result = await apply({ checkpoint });
      receipt.status = "completed";
      receipt.result = structuredClone(result);
      return structuredClone(result);
    } catch (error) {
      receipt.status = error?.transactionRolledBack ? "failed" : "recovery-required";
      throw error;
    }
  }
}
