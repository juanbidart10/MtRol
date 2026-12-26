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

test("UAT-R4 D2: Escape en el HUD solo actúa en INVALIDATED y nunca consume la tecla", async () => {
  const { handleHudDharmaEscape } = await import("../scripts/ui/hud/action-hud-dharma-escape.js");
  let state = "INVALIDATED", cleared = 0, prevented = 0;
  const controller = { getDharmaState: () => ({ kind: state }), clearDharmaEvidence: () => { cleared += 1; state = "IDLE"; return true; } };
  const key = (k, extra = {}) => ({ key: k, preventDefault: () => { prevented += 1; }, stopPropagation: () => { prevented += 1; }, ...extra });
  assert.equal(handleHudDharmaEscape(key("Enter"), controller), false);
  assert.equal(handleHudDharmaEscape(key("Escape", { repeat: true }), controller), false);
  assert.equal(handleHudDharmaEscape(key("Escape"), controller), true);
  assert.equal(cleared, 1);
  for (const other of ["IDLE", "ARMED", "PROMPTING", "EXECUTING"]) {
    state = other;
    assert.equal(handleHudDharmaEscape(key("Escape"), controller), false, other);
  }
  assert.equal(cleared, 1);
  assert.equal(prevented, 0, "no consume Escape");
});

test("UAT-R4 D2: la raíz del HUD escucha Escape (no document/window ni atajo) y el foco vuelve a la ranura activada", async () => {
  const app = await readFile(new URL("../scripts/ui/hud/action-hud-app.js", import.meta.url), "utf8");
  assert.match(app, /root\.addEventListener\("keydown", event => \{\s*if \(handleHudDharmaEscape\(event, this\.controller\)\)/);
  assert.match(app, /this\.#dharmaEscapeRoot === root\) return;/, "un solo oyente por raíz");
  const activate = app.slice(app.indexOf("static async #onActivateSlot"), app.indexOf("static async #onActivateSlot") + 900);
  assert.doesNotMatch(activate, /#focusAfterRender|\.focus\(/, "una activación normal no mueve el foco (R6 P1)");
  assert.match(activate, /this\.#invalidatedSlot = /);
  assert.match(app, /#restoreInvalidatedFocus\(root\) \{[\s\S]{0,500}kind !== "INVALIDATED"[\s\S]{0,300}active && active !== doc\?\.body\) return;/,
    "solo en INVALIDATED y solo si el foco quedó en body");
  assert.match(app, /this\.#applyAstrolabio\(root, context\);\s*this\.#restoreInvalidatedFocus\(root\);/, "en cada render (R6 P2)");
  const hud = await readFile(new URL("../scripts/ui/hud.js", import.meta.url), "utf8");
  assert.doesNotMatch(hud, /DharmaEscapeKeybinding|actionHudDharmaClear/, "sin atajo registrado para Escape (T15)");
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

test("UAT R8 D1: tras «Cancelar» del selector el foco se recupera aunque se pierda después de la activación", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../scripts/ui/hud/action-hud-app.js", import.meta.url), "utf8");
  const activate = app.slice(app.indexOf("static async #onActivateSlot"), app.indexOf("static async #onActivateSlot") + 1400);
  assert.match(activate, /for \(const delay of MtrolActionHudApp\.#FOCUS_RETRY_MS\)[\s\S]{0,200}setTimeout\?\.\(\(\) => this\.#restoreInvalidatedFocus\(this\.element\), delay\)/,
    "reintentos diferidos con la misma regla (solo INVALIDATED y foco en body)");
  assert.doesNotMatch(activate, /\.focus\(/, "la activación sigue sin mover el foco por sí misma");
});
