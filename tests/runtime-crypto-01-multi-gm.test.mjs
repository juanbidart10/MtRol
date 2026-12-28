// RUNTIME-CRYPTO-01 (P0, bloqueante de v1.4.8).
// Los navegadores sólo exponen `crypto.subtle` en contextos seguros (HTTPS o
// localhost). Un GM que entra por http://<ip>:30000 no la tiene; si además es
// el Primary (id menor), fallaban las operaciones de TODOS los clientes.
//
// Cada "cliente" tiene su propia instancia del motor, su AuthorityService y su
// `globalThis.crypto`, resuelto por AsyncLocalStorage: el código que corre en
// un cliente ve sólo el Web Crypto de ese navegador. `world.hashedBy` es la
// traza de qué cliente calcula la huella del receipt.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, webcrypto } from "node:crypto";

const browser = new AsyncLocalStorage();
let world;

function browserCrypto(client) {
  const base = { getRandomValues: array => webcrypto.getRandomValues(array) };
  if (!client.secure) return base; // contexto no seguro: sin subtle ni randomUUID
  return {
    ...base,
    randomUUID: () => webcrypto.randomUUID(),
    subtle: { digest: (...args) => webcrypto.subtle.digest(...args) }
  };
}

Object.defineProperty(globalThis, "crypto", {
  configurable: true,
  get() {
    const client = browser.getStore();
    if (!client) return webcrypto;
    world?.hashedBy.add(client.id);
    return browserCrypto(client);
  }
});

let randomCounter = 0;
globalThis.foundry = {
  utils: {
    deepClone: value => structuredClone(value),
    randomID: () => `crypto01-${++randomCounter}`
  }
};
const notices = [];
globalThis.ui = {
  notifications: { warn(m) { notices.push(m); }, info() {}, error(m) { notices.push(m); } }
};

const { createReceiptFingerprint, ReceiptStore, canonicalizeReceiptPayload } =
  await import("../scripts/runtime/receipt-store.js");
const { ActorRuntimeRepository } = await import("../scripts/runtime/actor-runtime-repository.js");
const { TransactionCoordinator } = await import("../scripts/runtime/transaction-coordinator.js");
const { CommandRegistry } = await import("../scripts/runtime/command-registry.js");
const { AuthorityService } = await import("../scripts/core/authority-service.js");

const IDS = ["gm-a", "gm-b", "player"];
const engines = Object.fromEntries(await Promise.all(IDS.map(async id =>
  [id, await import(`../scripts/items/equipment-engine.js?instance=crypto01-${id}`)])));

const SLOTS = ["cabeza", "cuello", "hombros", "brazos", "pecho", "piernas", "pies", "manoIzq", "manoDer", "extra"];
const expectedFingerprint = payload =>
  `sha256:${createHash("sha256").update(canonicalizeReceiptPayload(payload)).digest("hex")}`;

// gm-a tiene el id menor: es el Primary siempre que esté conectado.
function createWorld({ secure, connected = IDS }) {
  const users = IDS.map(id => ({ id, isGM: id !== "player", active: connected.includes(id) }));
  world = { users, hashedBy: new Set(), executedBy: [], actors: new Map(), clients: {} };
  let counter = 0;

  for (const id of IDS) {
    const client = { id, secure: secure.includes(id) };
    const user = users.find(entry => entry.id === id);
    const authority = new AuthorityService({ getUsers: () => users, getCurrentUser: () => user });
    const store = new ReceiptStore({ repository: new ActorRuntimeRepository() });
    const run = operation => browser.run(client, operation);
    world.clients[id] = { ...client, user, authority, store, engine: engines[id], run };
    engines[id].resetEquipmentAuthorityForTests();
    engines[id].configureEquipmentAuthorityForTests({
      authority,
      transactionCoordinator: new TransactionCoordinator({
        combatReceiptStore: store, actorReceiptStore: store, authority
      }),
      reservationLedger: null,
      resolveActor: async uuid => world.actors.get(uuid) ?? null,
      getCurrentUser: () => user,
      createTransactionId: () => `tx-${id}-${++counter}`,
      // Socket: el Primary vigente procesa la solicitud en SU navegador.
      requestPrimaryGM: async (_action, payload) => {
        const primary = world.clients[authority.resolvePrimaryGM()?.id];
        if (!primary) return { ok: false, error: "Se requiere un GM conectado para resolver esta acción." };
        const result = await primary.run(() => {
          world.executedBy.push(primary.id);
          return primary.engine.runEquipmentTransitionCommand(payload, {
            requestingUserId: id,
            isPrimaryGM: primary.authority.isPrimaryGM(primary.id)
          });
        });
        return { ok: true, result };
      }
    });
  }
  return world;
}

function createActor() {
  const items = [];
  items.get = id => items.find(item => item.id === id) ?? null;
  const actor = {
    id: "hero", uuid: "Actor.hero", documentName: "Actor", type: "personaje", name: "Hero",
    flags: {}, writes: 0, afterSlots: null, items,
    system: { atributos: { fuerza: 3 }, equipamiento: Object.fromEntries(SLOTS.map(slot => [slot, ""])) },
    testUserPermission: (user, permission) => permission === "OWNER" && user?.id === "player",
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = structuredClone(value); return this; },
    async update(changes) {
      this.writes += 1;
      for (const [path, value] of Object.entries(changes)) {
        if (path.startsWith("system.equipamiento.")) this.system.equipamiento[path.slice(20)] = value;
      }
      await this.afterSlots?.();
      return this;
    },
    async updateEmbeddedDocuments(_type, updates) {
      for (const update of updates) {
        const item = items.get(update._id);
        if (item && Object.hasOwn(update, "system.equipado")) item.system.equipado = update["system.equipado"];
      }
      return updates;
    }
  };
  const helmet = {
    id: "helmet", uuid: "Actor.hero.Item.helmet", name: "Casco", type: "objeto", parent: actor,
    system: { slot: "cabeza", equipable: true, equipado: false, cantidad: 1, peso: 1, tipoObjeto: "armadura" },
    toObject() { return structuredClone({ _id: this.id, system: this.system }); }
  };
  items.push(helmet);
  world.actors.set(actor.uuid, actor);
  return actor;
}

const operate = (id, actor, operation = "equiparObjeto") => {
  const client = world.clients[id];
  return client.run(() => {
    if (client.authority.isPrimaryGM(id)) world.executedBy.push(id);
    return client.engine[operation](actor, actor.items.get("helmet"));
  });
};
const receipts = actor => Object.values(actor.flags.mtrol?.transactionRuntime?.receipts ?? {});
const setActive = (id, active) => { world.users.find(user => user.id === id).active = active; };

function assertEquipped(actor, equipped = true) {
  assert.equal(actor.system.equipamiento.cabeza, equipped ? "helmet" : "");
  assert.equal(actor.items.get("helmet").system.equipado, equipped);
}

test.beforeEach(() => { notices.length = 0; });

// --- Identidad del hash ----------------------------------------------------

test("la huella es SHA-256 estándar e idéntica con y sin Web Crypto", async () => {
  const payloads = [
    {}, null, "", "abc", { b: 2, a: { y: [1, null, "ñandú"], x: true } }, { texto: "🐉 Kiotep — ácido €" },
    // Todos los bordes de bloque/padding (55, 56, 63, 64, 119, 120…).
    ...Array.from({ length: 260 }, (_, length) => "x".repeat(length)),
    { grande: "Mt€".repeat(60_000) }
  ];
  for (const payload of payloads) {
    const expected = expectedFingerprint(payload);
    const secure = await browser.run({ id: "s", secure: true }, () => createReceiptFingerprint(payload));
    const insecure = await browser.run({ id: "i", secure: false }, () => createReceiptFingerprint(payload));
    assert.equal(secure, expected);
    assert.equal(insecure, expected);
  }
});

test("un digest nativo que falla no bloquea la operación", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    for (const value of [
      undefined, {}, { subtle: {} },
      { subtle: { digest: async () => { throw new Error("OperationError"); } } },
      { subtle: { digest() { throw new Error("NotSupportedError"); } } }
    ]) {
      Object.defineProperty(globalThis, "crypto", { configurable: true, value });
      assert.equal(await createReceiptFingerprint({ a: 1 }), expectedFingerprint({ a: 1 }));
    }
  } finally {
    Object.defineProperty(globalThis, "crypto", original);
  }
});

// --- Matriz multi-GM -------------------------------------------------------
// "hosting" tiene Web Crypto; "remoto" no. Se prueban las dos asignaciones de
// id, porque el id (y no el orden de conexión) decide el Primary.

for (const [hosting, remote] of [["gm-b", "gm-a"], ["gm-a", "gm-b"]]) {
  const label = `Primary ${hosting === "gm-a" ? "Hosting" : "remoto sin Web Crypto"}`;

  for (const [initiator, name] of [[hosting, "Hosting"], [remote, "el GM remoto"], ["player", "un jugador"]]) {
    test(`${label}: ambos GM conectados, opera ${name}`, async () => {
      createWorld({ secure: [hosting, "player"] });
      const actor = createActor();

      assert.equal(await operate(initiator, actor), true, notices.join(" | "));
      assertEquipped(actor);
      assert.equal(await operate(initiator, actor, "desequiparObjeto"), true, notices.join(" | "));
      assertEquipped(actor, false);

      assert.deepEqual(world.executedBy, ["gm-a", "gm-a"], "ejecuta siempre el Primary vigente");
      assert.deepEqual([...world.hashedBy], ["gm-a"], "la huella la calcula sólo el Primary");
      assert.ok(receipts(actor).every(receipt => receipt.status === "completed"));
      assert.deepEqual(notices, []);
    });
  }

  test(`${label}: orden de conexión, desconexión y reconexión sin reiniciar`, async () => {
    for (const [first, second] of [[hosting, remote], [remote, hosting]]) {
      createWorld({ secure: [hosting, "player"], connected: [first, "player"] });
      const actor = createActor();
      const step = async (initiator, operation, primary) => {
        world.executedBy.length = 0;
        assert.equal(await operate(initiator, actor, operation), true, notices.join(" | "));
        assertEquipped(actor, operation === "equiparObjeto");
        assert.deepEqual(world.executedBy, [primary]);
      };
      await step(first, "equiparObjeto", first);           // único GM
      setActive(second, true);
      await step(first, "desequiparObjeto", "gm-a");       // entra el segundo
      await step(second, "equiparObjeto", "gm-a");
      setActive("gm-a", false);
      await step("gm-b", "desequiparObjeto", "gm-b");      // se va el Primary
      await step("player", "equiparObjeto", "gm-b");
      setActive("gm-a", true);
      await step("gm-b", "desequiparObjeto", "gm-a");      // vuelve el Primary
      await step("player", "equiparObjeto", "gm-a");
    }
  });

  test(`${label}: relevo con una transacción pendiente`, async () => {
    createWorld({ secure: [hosting, "player"] });
    const actor = createActor();
    let persisted;
    const slotPersisted = new Promise(resolve => { persisted = resolve; });
    actor.afterSlots = () => { persisted(); return new Promise(() => {}); }; // gm-a muere a mitad
    await Promise.race([slotPersisted, operate("gm-a", actor)]);
    const [pending] = receipts(actor);
    assert.equal(pending.status, "applying");
    actor.afterSlots = null;
    setActive("gm-a", false);

    // gm-b recupera y luego recibe el mismo transactionId: la huella que calcula
    // su navegador debe coincidir con la que persistió el otro.
    const { engine, run, authority, store } = world.clients["gm-b"];
    const payload = {
      actorUuid: actor.uuid, itemId: "helmet", operation: "equip", transactionId: pending.transactionId
    };
    const command = data => run(() => engine.runEquipmentTransitionCommand(data, {
      requestingUserId: "gm-b", isPrimaryGM: authority.isPrimaryGM("gm-b")
    }));
    const outcome = await command(payload);
    assert.equal(outcome.ok, true, outcome.humanReason);
    assertEquipped(actor);
    assert.equal(actor.writes, 1, "el slot no se escribe dos veces");
    assert.equal(store.get(actor, pending.transactionId).status, "completed");

    const conflict = await command({ ...payload, operation: "unequip" });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.reasonCode, "RECEIPT_IDENTITY_CONFLICT", "la huella sigue protegiendo la identidad");
    assertEquipped(actor);
  });
}

test("los commands idempotentes del registry (daño, MP, movimiento, comercio) aceptan replay entre GM con y sin Web Crypto", async () => {
  createWorld({ secure: ["gm-b"] });
  const actor = createActor();
  let effects = 0;
  const dispatchFrom = (id, value) => world.clients[id].run(() => {
    const registry = new CommandRegistry({ receiptStore: world.clients[id].store, observability: null });
    registry.register("resource.test", async payload => { effects += 1; return { value: payload.value }; }, {
      scope: "world", receiptTarget: () => actor
    });
    return registry.dispatch({ command: "resource.test", transactionId: "shared", payload: { value } },
      { isPrimaryGM: true, requestingUserId: id });
  });
  const first = await dispatchFrom("gm-a", 7);
  assert.deepEqual(await dispatchFrom("gm-b", 7), first);
  await assert.rejects(dispatchFrom("gm-b", 8), { reasonCode: "RECEIPT_IDENTITY_CONFLICT" });
  assert.equal(effects, 1);
});
