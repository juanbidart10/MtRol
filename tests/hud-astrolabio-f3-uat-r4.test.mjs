// HUD Astrolabio · Fase 3 · R4: defectos de la UAT en Foundry real sobre de21e61 (2026-12-25).
// D1: mover el HUD nunca guardaba (User#update recibía el payload congelado y Foundry escribe en él).
// D2: Escape no limpiaba la evidencia de una invalidación de Dharma (T31j): nadie llamaba clearDharmaEvidence.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const storage = await import("../scripts/ui/hud/action-hud-storage.js");
const controllerModule = await import("../scripts/ui/hud/action-hud-controller.js");
const { buildAstrolabioLayoutUpdate } = await import("../scripts/ui/hud/astrolabio/astrolabio-layout-write.js");

function createSettings() {
  const values = new Map(), registered = new Map();
  return {
    register(scope, key, config) { registered.set(`${scope}.${key}`, config); },
    get(scope, key) { const id = `${scope}.${key}`; return values.has(id) ? values.get(id) : registered.get(id)?.default; },
    async set(scope, key, value) { values.set(`${scope}.${key}`, value); return value; }
  };
}

test("UAT-R4 D1: writeLayoutUpdate entrega a User#update un objeto mutable (Foundry escribe en el payload)", async () => {
  const received = [];
  const user = {
    id: "uuuuuuuuuuuuuuu1", flags: {}, getFlag: () => null, async setFlag() {},
    // Como Foundry: muta el objeto de cambios (expandObject / _id) — con un objeto congelado lanza TypeError.
    async update(changes) { changes._id = this.id; received.push(changes); return this; }
  };
  const settings = createSettings();
  storage.registerActionHudSettings(settings, { scope: "user" });
  const controller = controllerModule.createActionHudController({
    user, settings, service: {}, resolveActor: () => null, createApp: () => null, notify: {}
  });
  const payload = buildAstrolabioLayoutUpdate({
    identity: { userId: user.id, actorId: "aaaaaaaaaaaaaaa1" }, change: { kind: "position", x: 0.25, y: 0.5 }
  });
  assert.ok(Object.isFrozen(payload.update), "el constructor sigue devolviendo un payload congelado");
  await controller.writeLayoutUpdate(payload);
  assert.equal(received.length, 1, "una sola escritura");
  const { _id, ...changes } = received[0];
  assert.deepEqual(changes, { ...payload.update });
});

test("UAT-R4 D2: Escape (atajo registrado, no keydown global) limpia la evidencia de Dharma sin consumir la tecla", async () => {
  const { registerActionHudDharmaEscapeKeybinding, ACTION_HUD_DHARMA_ESCAPE_KEYBINDING } =
    await import("../scripts/ui/hud/action-hud-dharma-escape-keybinding.js");
  const registered = new Map();
  let cleared = 0;
  registerActionHudDharmaEscapeKeybinding({ register: (ns, name, config) => registered.set(`${ns}.${name}`, config) }, {
    clearDharmaEvidence: () => { cleared += 1; return true; }
  });
  const config = registered.get(`mtrol.${ACTION_HUD_DHARMA_ESCAPE_KEYBINDING}`);
  assert.ok(config);
  assert.deepEqual(config.editable, [{ key: "Escape" }]);
  assert.equal(config.onDown({}), false, "no consume: el Escape del núcleo sigue funcionando");
  assert.equal(cleared, 1);
  const hud = await readFile(new URL("../scripts/ui/hud.js", import.meta.url), "utf8");
  assert.match(hud, /registerActionHudDharmaEscapeKeybinding\(game\.keybindings,\s*\{\s*clearDharmaEvidence: \(\) => controller\?\.clearDharmaEvidence\?\.\(\)/);
});

test("UAT-R4 D2: la evidencia se limpia y la activación siguiente ejecuta (controller)", async () => {
  const user = { id: "uuuuuuuuuuuuuuu1", getFlag: () => null };
  const settings = createSettings();
  storage.registerActionHudSettings(settings, { scope: "user" });
  const actor = { id: "aaaaaaaaaaaaaaa1", uuid: "Actor.aaaaaaaaaaaaaaa1", isOwner: true };
  const notes = [];
  const controller = controllerModule.createActionHudController({
    user, settings, service: {}, resolveActor: () => actor, createApp: () => null,
    notify: { warn: m => notes.push(m), info: m => notes.push(m) }
  });
  assert.equal(controller.clearDharmaEvidence(), false, "fuera de INVALIDATED no hace nada");
  controller.toggleDharma(true);
  assert.equal(controller.getDharmaState().kind, "ARMED");
  controller.invalidateDharma("PROMPT_CANCELLED");
  assert.equal(controller.getDharmaState().kind, "INVALIDATED");
  assert.equal(controller.clearDharmaEvidence(), true);
  assert.equal(controller.getDharmaState().kind, "IDLE");
});
