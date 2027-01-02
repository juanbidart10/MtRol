// Arrastrar una habilidad a una ficha: la copia conserva los datos de origen.
import assert from "node:assert/strict";
import test from "node:test";

const clone = value => structuredClone(value);
let ids = 0;
let dropped = null;
globalThis.foundry = { utils: { deepClone: clone, randomID: () => `copy${String(++ids).padStart(12, "0")}` } };
const gm = { id: "gm-a", isGM: true, active: true };
const secondGM = { id: "gm-b", isGM: true, active: true };
const player = { id: "jugador", isGM: false, active: true };
const sent = [];
globalThis.game = { user: gm, users: [gm, secondGM, player], socket: { emit: (_channel, message) => sent.push(message) } };
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.Item = { implementation: { async fromDropData(data) { return data?.data ?? dropped; } } };
const actors = new Map();
globalThis.fromUuid = async uuid => actors.get(uuid) ?? null;

const { importDroppedItem } = await import("../scripts/sheets/actors/personaje-inventory-controller.js");
const { dispatchCompetenceSocketCommand } = await import("../scripts/runtime/competence-commands.js");
const { handleSocketResponse } = await import("../scripts/core/socket-requests.js");

const ABILITY = {
  technicalId: "", nivel: 4, categoria: "combate", rol: "offensive", orbType: null, specialAbilityKey: "clave",
  specialAbilityHandler: "orb-contextual", damageType: "magical", damageElement: "fire", spellTags: ["destructive"],
  actionType: "attack", actionIdentity: "spell", capabilities: ["OFFENSIVE", "COUNTERATTACK"], useResolution: "by-use",
  actionDomain: "MAGICAL", responseDomain: "PHYSICAL", allowedResponses: ["DEFENSE", "DODGE"],
  counterattackDomainOverrides: ["PHYSICAL"], responseMode: null, responseCapability: "COUNTERATTACK",
  executionModes: [
    { modeId: "RECOVER_MP", label: "Recuperar MP", strategy: "recover-mp", resolutionResult: null, damageFormula: "", counterDamageFormula: "" },
    { modeId: "FILO", label: "Filo", strategy: "narrative", resolutionResult: "damage", damageFormula: "2d6", counterDamageFormula: "0" }
  ],
  effect: "burn", requiresTarget: true, requiresOpposition: true, oppositionType: "dodge", defenseType: "parry",
  effectDuration: 3, effectIntensity: 2, formula: "2d10 + @atributos.aura", formulaTirada: "1d20", danio: "2d8",
  damageFormula: "2d8 + @atributos.fuerza", damageSourceAttribute: "aura", counterDamageFormula: "0",
  counterDamageSourceAttribute: "fuerza", resolutionResult: "damage", atributo: "aura", equipadaCombate: false,
  costeMP: 7, nivelHechizo: 3, competenciaAsociada: "magia", usaDanioLocalizado: true, ejecutaDanio: false,
  damageResolution: "onOppositionWin", damageMode: "enabled", damageCostType: "basic", banner: "b.webp", elemento: "fuego",
  rareza: "raro", cooldown: 2,
  fx: { autocast: "a", proyectil: "p", target: "t", visual: "v", sonido: "s", duracion: 1200, escala: 2 },
  tipo: "hechizo", descripcion: "<p>Quema</p>"
};

function makeItem({ uuid = "Item.source", type = "competencia", system = {}, ...rest } = {}) {
  const source = { _id: "source", name: "Llamarada", type, img: "llama.webp", folder: "carpeta", sort: 9,
    ownership: { default: 3 }, _stats: { systemVersion: "1.4.4" }, effects: [], flags: {},
    system: type === "competencia" ? { ...clone(ABILITY), ...system } : system, ...rest };
  return { id: source._id, uuid, name: source.name, type, system: source.system, toObject: () => clone(source), source };
}

/** Como en Foundry, lo creado aparece en `items` recién cuando el servidor responde. */
function makeActor(items = [], { id = "pj" } = {}) {
  const writes = [];
  const actor = { id, uuid: `Actor.${id}`, items, writes,
    async createEmbeddedDocuments(kind, data, options = {}) {
      writes.push({ kind, data: clone(data), options });
      await new Promise(resolve => setImmediate(resolve));
      items.push(...clone(data));
      return data;
    } };
  actors.set(actor.uuid, actor);
  return actor;
}

const magic = (technicalId = "magia") => makeItem({ name: technicalId, system: { technicalId } });
const copies = (actor, technicalId = "magia") => actor.items.filter(item => item.system.technicalId === technicalId).length;
const flush = async () => { for (let index = 0; index < 5; index += 1) await new Promise(resolve => setImmediate(resolve)); };

/** El Primary atiende un pedido que llegó por socket y devuelve la respuesta. */
async function serve(message, senderId) {
  let reply;
  try {
    const { handled, result } = await dispatchCompetenceSocketCommand({ ...message, requestingUserId: senderId });
    assert.equal(handled, true, message.action);
    reply = { ok: true, result };
  } catch (error) {
    reply = { ok: false, error: error.message, reasonCode: error.reasonCode };
  }
  return { action: "mtrolSocketResponse", requestId: message.requestId, targetUserId: senderId, ...reply };
}

/** Un rechazo local no espera al Primary: si queda pendiente, el pedido salió igual. */
const withoutWaiting = promise => Promise.race([promise, flush().then(() => { throw new Error("el pedido salió igual"); })]);

test.beforeEach(() => {
  Object.assign(gm, { isGM: true, active: true });
  Object.assign(secondGM, { isGM: true, active: true });
  game.user = gm;
  sent.length = 0;
});

async function drop(item, actor = makeActor(), options) {
  dropped = item;
  const result = await importDroppedItem(actor, { type: "Item", uuid: item?.uuid }, options);
  return { actor, result, data: actor.writes[0]?.data[0], write: actor.writes[0] };
}

for (const [origin, uuid] of [["barra lateral", "Item.source"], ["compendio", "Compendium.mundo.habilidades.Item.source"],
  ["ficha de otro personaje", "Actor.otro.Item.source"]]) {
  test(`${origin}: la copia conserva todos los campos de la habilidad`, async () => {
    const item = makeItem({ uuid });
    const { data, actor, result } = await drop(item);
    assert.deepEqual(data.system, ABILITY);
    assert.deepEqual([data.name, data.type, data.img], ["Llamarada", "competencia", "llama.webp"]);
    assert.equal(actor.writes.length, 1);
    assert.equal(result.sourceName, "Llamarada");
  });
}

test("no agrega campos de objeto a una habilidad", async () => {
  const { data } = await drop(makeItem());
  for (const field of ["tipoObjeto", "cantidad", "material", "peso", "equipable", "equipado", "slot", "defensa", "defensaBase", "valor"]) {
    assert.equal(Object.hasOwn(data.system, field), false, field);
  }
});

test("copia independiente: identidad propia, sin carpeta ni permisos del origen, y el origen no cambia", async () => {
  const item = makeItem();
  const before = clone(item.source);
  const { data, write } = await drop(item);
  assert.notEqual(data._id, "source");
  assert.equal(write.options.keepId, true);
  for (const field of ["folder", "ownership", "sort"]) assert.equal(Object.hasOwn(data, field), false, field);
  data.system.fx.visual = "otro";
  data.system.executionModes[1].damageFormula = "9";
  assert.deepEqual(item.source, before);
  const again = await drop(item);
  assert.notEqual(again.data._id, data._id);
  assert.deepEqual(again.data.system, ABILITY);
});

test("los efectos se conservan y los que nacen de la habilidad apuntan a la copia", async () => {
  const effects = [
    { _id: "e1", name: "Propio", origin: "Item.source", changes: [{ key: "a", value: "1" }] },
    { _id: "e2", name: "Ajeno", origin: "Actor.x.Item.y", changes: [] }
  ];
  const { data } = await drop(makeItem({ effects }));
  assert.equal(data.effects[0].origin, `Actor.pj.Item.${data._id}`);
  assert.deepEqual(data.effects[0].changes, effects[0].changes);
  assert.equal(data.effects[1].origin, "Actor.x.Item.y");
});

test("el estado de uso no se copia: ni el enfriamiento en curso ni su lugar en la barra de combate", async () => {
  const { data } = await drop(makeItem({ system: { equipadaCombate: true },
    flags: { mtrol: { cooldown: { combatId: "c", usedAtRound: 1, cooldownRounds: 2 }, nota: "x" }, otro: { dato: 1 } } }));
  assert.equal(data.system.cooldown, 2, "el valor configurado sí");
  assert.equal(data.system.equipadaCombate, false);
  assert.deepEqual(data.flags, { mtrol: { nota: "x" }, otro: { dato: 1 } });
});

test("competencia canónica repetida: se rechaza con explicación y sin escribir", async () => {
  const magia = makeItem({ system: { technicalId: "magia" } });
  const actor = makeActor([{ type: "competencia", name: "Magia", system: { technicalId: "magia" } }]);
  dropped = magia;
  await assert.rejects(importDroppedItem(actor, {}), error => /ya tiene/.test(error.userMessage) && /Magia/.test(error.userMessage));
  assert.equal(actor.writes.length, 0);
  // Sin esa competencia, o con otra distinta, entra con su identificador.
  const other = makeActor([{ type: "competencia", name: "Evasión", system: { technicalId: "evasion" } }]);
  assert.equal((await drop(magia, other)).data.system.technicalId, "magia");
  // Las habilidades sin identificador pueden repetirse.
  const repeated = makeActor([{ type: "competencia", name: "Llamarada", system: { technicalId: "" } }]);
  assert.equal((await drop(makeItem(), repeated)).actor.writes.length, 1);
});

test("un jugador no puede copiar una habilidad", async () => {
  const actor = makeActor();
  dropped = makeItem();
  await assert.rejects(importDroppedItem(actor, {}, { user: { id: "p", isGM: false } }), /exclusiva para GM/);
  assert.equal(actor.writes.length, 0);
});

test("dos copias simultáneas de la misma competencia: una creación y un rechazo explicado", async () => {
  const actor = makeActor();
  dropped = magic();
  const results = await Promise.allSettled([importDroppedItem(actor, {}), importDroppedItem(actor, {})]);
  assert.deepEqual(results.map(result => result.status).sort(), ["fulfilled", "rejected"]);
  assert.match(results.find(result => result.status === "rejected").reason.userMessage, /ya tiene la competencia/);
  assert.equal(copies(actor), 1);
  // Pasada la carrera, un tercer intento también se rechaza.
  await assert.rejects(importDroppedItem(actor, {}), /ya tiene/);
  assert.equal(actor.writes.length, 1);
});

test("simultáneas en dos personajes, o de competencias distintas: entran todas", async () => {
  const [first, second] = [makeActor(), makeActor([], { id: "otro" })];
  dropped = magic();
  await Promise.all([importDroppedItem(first, {}), importDroppedItem(second, {})]);
  assert.deepEqual([copies(first), copies(second)], [1, 1]);
  const third = makeActor([], { id: "tercero" });
  await Promise.all([magic(), magic("evasion")].map(data => importDroppedItem(third, { data })));
  assert.deepEqual([copies(third), copies(third, "evasion")], [1, 1]);
});

test("dos GM a la vez: el secundario no escribe, el Primary crea una sola", async () => {
  const actor = makeActor();
  dropped = magic();
  game.user = secondGM;
  const remote = importDroppedItem(actor, { type: "Item", uuid: "Item.source" });
  const outcome = remote.then(() => null, error => error);
  await flush();
  assert.equal(actor.writes.length, 0, "el GM secundario pide, no crea");
  assert.equal(sent.length, 1);

  game.user = gm;
  const [local, response] = await Promise.allSettled([importDroppedItem(actor, {}), serve(sent[0], secondGM.id)]);
  assert.equal(local.status, "fulfilled");
  assert.equal(copies(actor), 1);
  assert.equal(response.value.ok, false);

  game.user = secondGM;
  handleSocketResponse(response.value);
  assert.match((await outcome).userMessage, /ya tiene la competencia/);
});

test("el GM secundario agrega una competencia por medio del Primary, completa", async () => {
  const actor = makeActor();
  dropped = magic();
  game.user = secondGM;
  const remote = importDroppedItem(actor, { type: "Item", uuid: "Item.source" });
  await flush();
  assert.equal(sent.length, 1);
  game.user = gm;
  const response = await serve(sent[0], secondGM.id);
  assert.equal(response.ok, true, response.error);
  game.user = secondGM;
  handleSocketResponse(JSON.parse(JSON.stringify(response)));
  assert.equal((await remote).sourceName, "magia");
  assert.deepEqual(actor.writes[0].data[0].system, { ...ABILITY, technicalId: "magia" });
});

for (const [name, item] of [["competencia de catálogo", () => magic()], ["habilidad común", () => makeItem()],
  ["objeto", () => makeItem({ type: "objeto", system: { tipoObjeto: "arma" } })]]) {
  test(`el GM pierde el rol mientras se lee el origen (${name}): cero escrituras`, async t => {
    const actor = makeActor();
    t.mock.method(Item.implementation, "fromDropData", async () => { gm.isGM = false; return item(); });
    await assert.rejects(importDroppedItem(actor, {}), /GM/);
    assert.equal(actor.writes.length, 0);
  });
}

for (const [name, item] of [["competencia de catálogo", () => magic()], ["habilidad común", () => makeItem()],
  ["objeto", () => makeItem({ type: "objeto", system: { tipoObjeto: "arma" } })]]) {
  test(`el usuario se reemplaza por otro documento sin rol GM durante la espera (${name}): cero escrituras`, async t => {
    const actor = makeActor();
    t.after(() => { game.users[0] = gm; });
    t.mock.method(Item.implementation, "fromDropData", async () => {
      game.user = game.users[0] = { ...gm, isGM: false };
      return item();
    });
    await assert.rejects(withoutWaiting(importDroppedItem(actor, {})), /GM/);
    assert.equal(actor.writes.length, 0);
  });

  test(`se pierde el permiso sobre el personaje durante la espera (${name}): cero escrituras`, async t => {
    const actor = makeActor();
    let allowed = true;
    actor.canUserModify = (user, action) => { assert.equal(action, "update"); return user.id === gm.id && allowed; };
    t.mock.method(Item.implementation, "fromDropData", async () => { allowed = false; return item(); });
    await assert.rejects(importDroppedItem(actor, {}), error => /permiso/.test(error.userMessage));
    assert.equal(actor.writes.length, 0);
    allowed = true;
    t.mock.restoreAll();
    assert.equal((await drop(item(), actor)).actor.writes.length, 1, "con el permiso vigente sí entra");
  });
}

test("en el Primary, el permiso perdido por quien pide o por quien escribe frena la copia", async () => {
  const actor = makeActor();
  dropped = magic();
  game.user = secondGM;
  const remote = importDroppedItem(actor, { type: "Item", uuid: "Item.source" }).catch(error => error);
  await flush();
  game.user = gm;
  for (const denied of [secondGM.id, gm.id]) {
    actor.canUserModify = user => user.id !== denied;
    assert.equal((await serve(sent[0], secondGM.id)).reasonCode, "COMPETENCE_IMPORT_FORBIDDEN", denied);
  }
  assert.equal(actor.writes.length, 0);
  const response = await serve(sent[0], player.id);
  game.user = secondGM;
  handleSocketResponse({ ...response, targetUserId: secondGM.id });
  assert.ok((await remote) instanceof Error);
});

// Foundry guarda en cola lo que se pide sin conexión y lo envía al volver: esa
// creación ya no se comprobaría contra lo que otro GM agregó mientras tanto.
for (const [name, item] of [["competencia de catálogo", () => magic()], ["habilidad común", () => makeItem()],
  ["objeto", () => makeItem({ type: "objeto", system: { tipoObjeto: "arma" } })]]) {
  test(`sin conexión con el servidor no se deja una creación en cola (${name})`, async t => {
    const actor = makeActor();
    t.after(() => { delete game.socket.connected; });
    dropped = item();
    game.socket.connected = false;
    await assert.rejects(importDroppedItem(actor, {}), error => /conexión/.test(error.userMessage));
    assert.equal(actor.writes.length, 0);
    game.socket.connected = true;
    await importDroppedItem(actor, {});
    assert.equal(actor.writes.length, 1);
  });
}

test("el Primary que pierde la conexión mientras atiende un pedido no crea nada", async t => {
  const actor = makeActor();
  t.after(() => { delete game.socket.connected; });
  dropped = magic();
  game.user = secondGM;
  const remote = importDroppedItem(actor, { type: "Item", uuid: "Item.source" }).catch(error => error);
  await flush();
  game.user = gm;
  t.mock.method(Item.implementation, "fromDropData", async () => { game.socket.connected = false; return magic(); });
  const response = await serve(sent[0], secondGM.id);
  game.user = secondGM;
  handleSocketResponse(response);
  assert.match((await remote).userMessage, /conexión/);
  assert.equal(actor.writes.length, 0);
});

test("el Primary revalida a quien pide y su propia primacía antes de crear", async t => {
  const actor = makeActor();
  dropped = magic();
  game.user = secondGM;
  const remote = importDroppedItem(actor, { type: "Item", uuid: "Item.source" }).catch(() => {});
  await flush();
  const [request] = sent;
  assert.ok(request);
  game.user = gm;

  assert.equal((await serve(request, player.id)).ok, false, "un jugador no puede pedirlo");
  const during = effect => t.mock.method(Item.implementation, "fromDropData", async () => { effect(); return magic(); });
  let mock = during(() => { secondGM.isGM = false; });
  assert.equal((await serve(request, secondGM.id)).ok, false, "el solicitante dejó de ser GM");
  secondGM.isGM = true;
  mock.mock.restore();
  mock = during(() => { gm.active = false; });
  assert.equal((await serve(request, secondGM.id)).ok, false, "dejó de ser Primary");
  gm.active = true;
  mock.mock.restore();
  assert.equal(actor.writes.length, 0);

  const response = await serve(request, secondGM.id);
  assert.equal(response.ok, true);
  game.user = secondGM;
  handleSocketResponse(response);
  await remote;
  assert.equal(copies(actor), 1);
});

test("equipamiento y otros Items: copia completa, sin equipar y con identidad propia (ST-H1)", async () => {
  const system = { tipoObjeto: "arma", cantidad: 3, material: "acero", peso: 2, equipable: true, equipado: true, slot: "manoDer",
    defensa: 1, defensaBase: 2, danio: "1d8", valor: 10, descripcion: "x", consumible: { operacion: "restore", recurso: "hp", valor: 10 }, slots: 2 };
  for (const type of ["objeto", "item"]) {
    const { data, write } = await drop(makeItem({ type, system }));
    assert.equal(data.type, "objeto");
    assert.deepEqual(data.system, { ...system, equipado: false });
    assert.equal(Object.hasOwn(data, "folder"), false);
    assert.notEqual(data._id, "source");
    assert.deepEqual(write.options, { keepId: true });
  }
});
