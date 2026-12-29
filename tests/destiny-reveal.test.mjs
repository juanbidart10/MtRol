import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  DESTINY_REVEAL_OPTION,
  destinyRevealOptions,
  readDestinyReveal,
  recordDestinyCrossing
} from "../scripts/ui/destiny-reveal-events.js";
import {
  canSeeDestinyReveal,
  createRevealQueue,
  destinyRevealImage,
  registerDestinyReveal
} from "../scripts/ui/destiny-reveal.js";
import { HookDispatcher } from "../scripts/core/hook-dispatcher.js";
import { mtrolAplicarDharmaKarma } from "../scripts/rolls/mtrol-dharma-karma.js";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url));

function createActor({ uuid = "Actor.a", name = "Fahlyn", dharma = 0, karma = 0, observers = [] } = {}) {
  return {
    uuid, name,
    system: { recursos: { dharma, karma } },
    testUserPermission: (user, level) => level === "OBSERVER" && observers.includes(user.id)
  };
}
const change = recursos => ({ system: { recursos } });
function cross(actor, changes) {
  const options = {};
  recordDestinyCrossing(actor, changes, options);
  return readDestinyReveal(actor, changes, options);
}

test("detecta el cruce a cinco desde cualquier valor menor y nada más", () => {
  assert.deepEqual(cross(createActor({ dharma: 4 }), change({ dharma: 5 })), ["dharma"]);
  assert.deepEqual(cross(createActor({ karma: 0 }), change({ karma: 5 })), ["karma"]);
  assert.deepEqual(cross(createActor({ dharma: 4 }), { "system.recursos.dharma": 5 }), ["dharma"]);
  assert.deepEqual(cross(createActor({ dharma: 4, karma: 3 }), change({ dharma: 5, karma: 5 })), ["dharma", "karma"]);
  assert.deepEqual(cross(createActor({ dharma: 5 }), change({ dharma: 5 })), []);
  assert.deepEqual(cross(createActor({ dharma: 5 }), change({ dharma: 4 })), []);
  assert.deepEqual(cross(createActor({ dharma: 3 }), change({ dharma: 4 })), []);
  assert.deepEqual(cross(createActor({ dharma: 5, karma: 5 }), { name: "Otro" }), []);
  assert.deepEqual(cross(createActor({ dharma: 5 }), change({ corrupcion: 5, estres: 5 })), []);
});

test("no infiere un cruce si falta o no es válido el valor anterior", () => {
  for (const before of [undefined, null, "4", 4.5, -1, NaN]) {
    const actor = createActor();
    actor.system.recursos.dharma = before;
    assert.deepEqual(cross(actor, change({ dharma: 5 })), [], String(before));
  }
  assert.deepEqual(cross({ uuid: "Actor.x", system: {} }, change({ dharma: 5 })), []);
});

test("una actualización en lote comparte options sin mezclar actores ni tokens sintéticos", () => {
  const options = {};
  const base = createActor({ uuid: "Actor.a", dharma: 4 });
  const synthetic = createActor({ uuid: "Scene.s.Token.t.Actor.a", karma: 4 });
  const other = createActor({ uuid: "Actor.b", dharma: 1 });
  recordDestinyCrossing(base, change({ dharma: 5 }), options);
  recordDestinyCrossing(synthetic, change({ karma: 5 }), options);
  recordDestinyCrossing(other, change({ dharma: 2 }), options);
  assert.deepEqual(readDestinyReveal(base, change({ dharma: 5 }), options), ["dharma"]);
  assert.deepEqual(readDestinyReveal(synthetic, change({ karma: 5 }), options), ["karma"]);
  assert.deepEqual(readDestinyReveal(other, change({ dharma: 2 }), options), []);
});

test("dos GM fijan 5 a la vez: la segunda escritura ya no cambia el recurso y no repite la carta", () => {
  const first = {}, second = {};
  // Cada GM todavía ve 4 en su copia, así que las dos escrituras salen marcadas.
  recordDestinyCrossing(createActor({ dharma: 4 }), change({ dharma: 5 }), first);
  recordDestinyCrossing(createActor({ dharma: 4 }), change({ dharma: 5 }), second);
  const actor = createActor({ dharma: 5 });
  assert.deepEqual(readDestinyReveal(actor, change({ dharma: 5 }), first), ["dharma"]);
  assert.deepEqual(readDestinyReveal(actor, { _id: "a" }, second), []);
  assert.deepEqual(readDestinyReveal(actor, change({ karma: 1 }), second), []);
});

test("sin cruce no agrega nada a options y descarta metadatos mal formados", () => {
  const options = {};
  recordDestinyCrossing(createActor({ dharma: 1 }), change({ dharma: 2 }), options);
  assert.deepEqual(options, {});
  const actor = createActor();
  for (const value of [null, "dharma", { cards: ["dharma"] }, [null], [{ uuid: actor.uuid }], [{ uuid: actor.uuid, cards: ["<img>", "exp"] }]]) {
    assert.deepEqual(readDestinyReveal(actor, change({ dharma: 5 }), { [DESTINY_REVEAL_OPTION]: value }), []);
  }
  assert.deepEqual(readDestinyReveal(actor, {}, undefined), []);
});

test("sólo GM y observadores del Actor ven la carta", () => {
  const actor = createActor({ observers: ["obs"] });
  assert.equal(canSeeDestinyReveal(actor, { id: "gm", isGM: true }), true);
  assert.equal(canSeeDestinyReveal(actor, { id: "obs", isGM: false }), true);
  assert.equal(canSeeDestinyReveal(actor, { id: "otro", isGM: false }), false);
  assert.equal(canSeeDestinyReveal(actor, null), false);
});

test("la cola muestra de a una, en orden, y sigue si una falla", async () => {
  const log = [], errors = [];
  let active = 0;
  const queue = createRevealQueue(async card => {
    active += 1;
    assert.equal(active, 1);
    log.push(card);
    await new Promise(done => setTimeout(done, 2));
    active -= 1;
    if (card === "b") throw new Error("imagen rota");
  }, error => errors.push(error.message));
  queue(["a", "b"]);
  await queue(["c"]);
  await new Promise(done => setTimeout(done, 20));
  assert.deepEqual(log, ["a", "b", "c"]);
  assert.deepEqual(errors, ["imagen rota"]);
  await queue(["d"]);
  assert.equal(log.at(-1), "d");
});

async function withClients(callback) {
  const saved = { game: globalThis.game, ui: globalThis.ui, ChatMessage: globalThis.ChatMessage };
  const messages = [];
  const preUpdate = new HookDispatcher("preUpdateActor"), update = new HookDispatcher("updateActor");
  const shown = [];
  globalThis.game = { user: { id: "gm", isGM: true } };
  globalThis.ui = { notifications: { info() {} } };
  globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => { messages.push(data); } };
  const install = () => registerDestinyReveal({ preUpdate, update, show: cards => shown.push(...cards) });
  const write = actor => async (changes, options = {}) => {
    if (!preUpdate.dispatchSync(actor, changes, options, "gm")) return;
    // Foundry replica options como JSON a cada cliente.
    const replicated = JSON.parse(JSON.stringify(options));
    for (const key of ["dharma", "karma"]) {
      const value = changes[`system.recursos.${key}`];
      if (value !== undefined) actor.system.recursos[key] = value;
    }
    actor.lastOptions = options;
    await update.dispatch(actor, changes, replicated, "gm");
  };
  try { await callback({ install, write, shown, messages, preUpdate, update }); }
  finally { Object.assign(globalThis, saved); }
}

test("una tirada que completa la carta la anuncia una vez aunque el contador vuelva a cero", async () => {
  await withClients(async ({ install, write, shown, messages }) => {
    assert.equal(install(), true);
    assert.equal(install(), false);
    const actor = createActor({ dharma: 4, karma: 4 });
    actor.update = write(actor);
    await mtrolAplicarDharmaKarma(actor, 1, 1);
    assert.deepEqual(actor.system.recursos, { dharma: 0, karma: 0 });
    assert.deepEqual(shown, [{ type: "dharma", name: "Fahlyn" }, { type: "karma", name: "Fahlyn" }]);
    assert.equal(messages.length, 2, "el aviso del chat se conserva");

    await mtrolAplicarDharmaKarma(actor, 1, 0);
    assert.equal(shown.length, 2);
    assert.deepEqual(actor.lastOptions, {}, "sin carta la escritura queda igual que antes");
  });
});

test("cinco puntos en una sola tirada también se anuncian: el saldo no cambia pero la escritura sale", async () => {
  await withClients(async ({ install, write, shown }) => {
    install();
    const actor = createActor({ karma: 2 });
    actor.update = write(actor);
    await mtrolAplicarDharmaKarma(actor, 0, 5);
    assert.equal(actor.system.recursos.karma, 2);
    assert.equal(actor.lastOptions.diff, false);
    assert.deepEqual(shown, [{ type: "karma", name: "Fahlyn" }]);
  });
});

test("cuatro Karma y tres pifias: una sola carta animada y quedan dos puntos", async () => {
  await withClients(async ({ install, write, shown, messages }) => {
    install();
    const actor = createActor({ karma: 4 });
    actor.update = write(actor);
    await mtrolAplicarDharmaKarma(actor, 0, 3);
    assert.equal(actor.system.recursos.karma, 2);
    assert.equal(messages.length, 1);
    assert.deepEqual(shown, [{ type: "karma", name: "Fahlyn" }]);
  });
});

test("una operación rechazada no muestra carta", async () => {
  await withClients(async ({ install, write, shown, preUpdate }) => {
    install();
    preUpdate.subscribe("guard", () => false, { priority: 5, critical: true });
    const actor = createActor({ dharma: 4 });
    actor.update = write(actor);
    await actor.update({ "system.recursos.dharma": 5 });
    assert.deepEqual(shown, []);
  });
});

test("el jugador sin permiso no recibe la carta", async () => {
  await withClients(async ({ install, write, shown }) => {
    install();
    const actor = createActor({ dharma: 4, observers: ["obs"] });
    actor.update = write(actor);
    game.user = { id: "otro", isGM: false };
    await actor.update({ "system.recursos.dharma": 5 });
    assert.deepEqual(shown, []);
    actor.system.recursos.dharma = 4;
    game.user = { id: "obs", isGM: false };
    await actor.update({ "system.recursos.dharma": 5 });
    assert.deepEqual(shown, [{ type: "dharma", name: "Fahlyn" }]);
  });
});

test("destinyRevealOptions sólo agrega metadatos cuando hay cartas", () => {
  const actor = createActor();
  assert.deepEqual(destinyRevealOptions(actor, []), {});
  assert.deepEqual(readDestinyReveal(actor, {}, destinyRevealOptions(actor, ["karma", "dharma", "karma"])), ["karma", "dharma", "karma"]);
});

test("conserva los tres WebP entregados, el texto exacto y no escribe en el Actor", () => {
  const hashes = {
    MT: "0c4fca25dd8f16cb0a66827b95a3f7460098269a4c5d5dde354fb5de20c31791",
    Dharma: "39b085ff40a201cc108e2e9bff39c4c9c957680404ad2efdac3b69727889f5b7",
    Karma: "621ac07b5e776ffa290379a312c4e6aa5e9431d9189ce9958bdfb4376d3775b3"
  };
  for (const [name, expected] of Object.entries(hashes)) {
    assert.equal(createHash("sha256").update(read(`assets/ui/destiny-reveal/${name}.webp`)).digest("hex"), expected);
    assert.ok(destinyRevealImage(name).endsWith(`/assets/ui/destiny-reveal/${name}.webp`));
  }
  const source = read("scripts/ui/destiny-reveal.js").toString();
  assert.match(source, /"ha logrado sacar una carta de "/);
  assert.match(source, /textContent = name/);
  assert.doesNotMatch(source, /\.update\(|setFlag|game\.socket|createChatMessage/);
  assert.match(read("scripts/core/hooks.js").toString(), /registerDestinyReveal\(\)/);
});

test("el mensaje crece con la pantalla y no cambia hasta 1080p", () => {
  const source = read("scripts/ui/destiny-reveal.js").toString();
  assert.ok(source.includes("font:max(clamp(17px,3vh,30px),min(2.78vh,2.5vw))/1.4 Georgia,serif"));
});
