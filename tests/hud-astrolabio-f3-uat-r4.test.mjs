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

test("UAT-R4 D2: hud.js limpia la evidencia de Dharma con Escape, sin consumir la tecla", async () => {
  const source = await readFile(new URL("../scripts/ui/hud.js", import.meta.url), "utf8");
  assert.match(source, /addEventListener\("keydown",[\s\S]{0,200}"Escape"[\s\S]{0,200}clearDharmaEvidence\(\)/);
  const block = source.slice(source.indexOf('addEventListener("keydown"'), source.indexOf('addEventListener("keydown"') + 400);
  assert.doesNotMatch(block, /preventDefault|stopPropagation/, "Escape sigue llegando a Foundry");
});
