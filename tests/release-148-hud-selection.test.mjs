// v1.4.8 R2 — HUD-148-01 (R07): a qué personaje apunta el HUD con cero, uno o varios tokens.
// Usa el resolvedor, el controlador, el servicio y los atajos reales; sólo Foundry es un doble.
import assert from "node:assert/strict";
import test from "node:test";

globalThis.Hooks ??= { on() {}, once() {} };
globalThis.foundry ??= { utils: { deepClone: structuredClone, randomID: () => "id" } };
const { resolveActionHudActor } = await import("../scripts/ui/hud.js");
const { createActionHudController } = await import("../scripts/ui/hud/action-hud-controller.js");
const { createActionHudService } = await import("../scripts/ui/hud/action-hud-actions.js");
const { createActionHudKeyHandlers, registerActionHudKeybindings } = await import("../scripts/ui/hud/action-hud-keybindings.js");

const calls = [];
function hudActor(id, { type = "personaje", isOwner = true, token = null } = {}) {
  return {
    id, type, isOwner, name: id, isToken: Boolean(token), items: [], system: {},
    uuid: token ? `Scene.s.Token.${token}.Actor.${id}` : `Actor.${id}`,
    sheet: { async _onPrepareTurn() { calls.push(token ? `${id}:${token}` : id); return true; } }
  };
}
const modern = hudActor("moderno");
const legacy = hudActor("kiotep", { type: "character" });
const assignedModern = hudActor("asignado");
const assignedLegacy = hudActor("asignado-legacy", { type: "character" });
const [tokenA, tokenB] = ["a", "b"].map(token => hudActor("kiotep", { type: "character", token }));

function select(actors, character = null) {
  globalThis.canvas = { tokens: { controlled: actors.map(actor => ({ actor })) } };
  globalThis.game = { user: { id: "u", character } };
}
test.beforeEach(() => { calls.length = 0; });
test.after(() => { delete globalThis.canvas; delete globalThis.game; });

const foreign = hudActor("ajeno", { isOwner: false });
for (const [label, selection, assigned, expected] of [
  ["cero tokens con personaje asignado", [], assignedModern, assignedModern],
  ["cero tokens con personaje legacy asignado", [], assignedLegacy, assignedLegacy],
  ["cero tokens sin personaje asignado", [], null, null],
  ["cero tokens con asignado ajeno", [], foreign, null],
  ["un token legacy", [legacy], assignedModern, legacy],
  ["un token moderno", [modern], assignedLegacy, modern],
  ["un token sintético", [tokenA], legacy, tokenA],
  ["un token sin Actor", [null], assignedModern, null],
  ["un token sin Actor (undefined)", [undefined], assignedModern, null],
  ["un token de tipo ajeno a MtRol", [hudActor("npc", { type: "npc" })], assignedModern, null],
  ["un token sin permisos", [foreign], assignedModern, null],
  ["dos tokens con legacy asignado", [modern, legacy], assignedLegacy, null],
  ["dos tokens con moderno asignado", [modern, legacy], assignedModern, null],
  ["dos tokens sin personaje asignado", [modern, legacy], null, null],
  ["dos tokens y el asignado es uno de ellos", [modern, legacy], modern, null],
  ["tres tokens", [modern, tokenA, tokenB], assignedModern, null],
  ["cuatro tokens, uno sin Actor", [modern, legacy, tokenA, null], assignedLegacy, null]
]) {
  test(`HUD, ${label}: ${expected ? expected.uuid : "sin Actor"}`, () => {
    select(selection, assigned);
    assert.equal(resolveActionHudActor(), expected);
  });
}

/** HUD visible con «Prepararse» en la ranura 1 de cada personaje, accionado sólo por atajos registrados. */
async function openHud(actors) {
  const flags = {};
  const read = key => key.split(".").reduce((node, part) => node?.[part], flags);
  const user = {
    id: "u", getFlag: (_scope, key) => read(key),
    async setFlag(_scope, key, value) {
      const parts = key.split("."), last = parts.pop();
      parts.reduce((node, part) => (node[part] ??= {}), flags)[last] = structuredClone(value);
    }
  };
  const app = { rendered: true, render() {}, close() {} };
  const service = createActionHudService({ engine: { getSheet: actor => actor.sheet }, notify: { warn() {}, info() {} }, user });
  const controller = createActionHudController({
    user, settings: { get: () => true, async set() {} }, service, resolveActor: resolveActionHudActor, createApp: () => app, notify: { warn() {} }
  });
  controller.refresh();
  for (const actor of actors) {
    select([actor]);
    await controller.assignFromDrop(0, 0, JSON.stringify({ type: "MtrolHudAction", descriptor: { kind: "utility", utility: "prepare-turn" } }));
  }
  const registered = [];
  registerActionHudKeybindings({ register: (_scope, _name, config) => registered.push(config) }, createActionHudKeyHandlers(() => controller), { precedence: 0 });
  const press = async () => { const consumed = registered[0].onDown({}); await controller.idle(); return consumed; };
  return { controller, press };
}

test("transiciones: de uno a varios y de varios a uno, los atajos nunca actúan sobre el anterior ni el asignado", async () => {
  const { controller, press } = await openHud([modern, tokenA, assignedModern]);

  select([modern], assignedModern);
  assert.equal(await press(), true);
  assert.deepEqual(calls, ["moderno"]);

  // Sin refrescar el HUD: el atajo resuelve en el momento.
  select([modern, tokenA], assignedModern);
  assert.equal(controller.getActor(), null);
  assert.equal(await press(), false, "el HUD no consume la tecla");
  assert.equal(await controller.activateSlot(0), false, "tampoco el clic en la ranura");
  assert.deepEqual(calls, ["moderno"]);

  select([modern, tokenA, tokenB], assignedModern);
  assert.equal(await press(), false);

  select([tokenA], assignedModern);
  assert.equal(controller.getActor(), tokenA);
  assert.equal(await press(), true);
  select([], assignedModern);
  assert.equal(await press(), true);
  assert.deepEqual(calls, ["moderno", "kiotep:a", "asignado"]);
});

test("un token sin Actor válido o sin permisos no ejecuta sobre el personaje asignado", async () => {
  const { press } = await openHud([assignedModern]);
  for (const actor of [null, foreign, hudActor("npc", { type: "npc" })]) {
    select([actor], assignedModern);
    assert.equal(await press(), false);
  }
  assert.deepEqual(calls, []);
});

test("Dharma armado se invalida al pasar de uno a varios tokens", async () => {
  const { controller } = await openHud([modern]);
  select([modern], assignedModern);
  assert.equal(controller.toggleDharma(true), true);
  select([modern, legacy], assignedModern);
  assert.equal(controller.observeDharmaIdentity(), true);
  assert.equal(controller.toggleDharma(true), false, "sin Actor no se puede volver a armar");
});
