// HUD Astrolabio · control manual de tamaño (HUD-SIZE-01).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import {
  createAstrolabioScaleSession,
  percentToScale,
  scaleToPercent
} from "../scripts/ui/hud/astrolabio/astrolabio-scale-session.js";
import {
  ASTROLABIO_CONFIG_PANEL,
  computeAstrolabioConfigPanel,
  computeAstrolabioPlacement
} from "../scripts/ui/hud/astrolabio/astrolabio-placement.js";
import { createActionHudController } from "../scripts/ui/hud/action-hud-controller.js";

const U1 = "User000000000001";
const A = "ActorA0000000001";
const B = "ActorB0000000001";
const KEY = actorId => `flags.mtrol.actionHud.layout.${actorId}.scale`;
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};

function harness({ write } = {}) {
  let identity = { userId: U1, actorId: A };
  const store = { [A]: { x: 0.2, y: 0.5, scale: 1, lock: false }, [B]: { x: 0.9, y: 0.9, scale: 0.7, lock: false } };
  const writes = [];
  const previews = [];
  const notices = [];
  let restores = 0;
  const session = createAstrolabioScaleSession({
    getIdentity: () => identity,
    readLayout: id => ({ ...store[id.actorId] }),
    writeUpdate: async ({ userId, update }) => {
      writes.push({ userId, update });
      await write?.(writes.length);
      for (const [path, value] of Object.entries(update)) store[path.split(".")[4]].scale = value;
    },
    preview: layout => previews.push(layout),
    restore: () => { restores += 1; },
    notify: (_level, code) => notices.push(code)
  });
  return { session, store, writes, previews, notices, get restores() { return restores; }, setIdentity: value => { identity = value; } };
}

test("porcentaje ↔ escala: limitado a 50–130 y sin aplicar valores no numéricos", () => {
  assert.equal(percentToScale("80"), 0.8);
  assert.equal(percentToScale("10"), 0.5);
  assert.equal(percentToScale(500), 1.3);
  for (const bad of ["", "abc", null, undefined, NaN]) assert.equal(percentToScale(bad), null);
  assert.equal(scaleToPercent(1.3), 130);
  assert.equal(scaleToPercent(undefined), 100);
});

test("la vista previa no escribe; confirmar escribe una vez y solo la escala", async () => {
  const h = harness();
  h.session.preview(0.8);
  h.session.preview(0.7);
  assert.deepEqual(h.previews.map(p => [p.x, p.y, p.scale]), [[0.2, 0.5, 0.8], [0.2, 0.5, 0.7]]);
  assert.equal(h.writes.length, 0);
  assert.equal((await h.session.commit(0.7)).status, "committed");
  assert.deepEqual(h.writes, [{ userId: U1, update: { [KEY(A)]: 0.7 } }]);
});

test("cancelar (cerrar o redibujar) restituye lo guardado sin escribir; sin vista previa no hace nada", () => {
  const h = harness();
  assert.equal(h.session.cancel(), false);
  h.session.preview(0.6);
  assert.equal(h.session.cancel(), true);
  assert.equal(h.restores, 1);
  assert.equal(h.writes.length, 0);
});

test("cambio de personaje durante la vista previa → 0 escrituras en ambos", async () => {
  const h = harness();
  h.session.preview(0.6);
  h.setIdentity({ userId: U1, actorId: B });
  assert.deepEqual(await h.session.commit(0.6), { status: "cancelled", reason: "ACTOR_CHANGED" });
  assert.equal(h.writes.length, 0);
  assert.equal(h.restores, 1);
});

test("mismo tamaño que el guardado o valor inválido → 0 escrituras", async () => {
  const h = harness();
  assert.equal((await h.session.commit(1)).status, "unchanged");
  assert.equal((await h.session.commit(null)).status, "cancelled");
  assert.equal(h.writes.length, 0);
});

test("pasos rápidos: una escritura a la vez, se conserva el último valor y sigue pendiente hasta guardarse", async () => {
  const gate = deferred();
  const h = harness({ write: n => (n === 1 ? gate.promise : null) });
  const done = [0.95, 0.9, 0.85].map(scale => h.session.commit(scale));
  assert.equal(h.session.pendingScale({ userId: U1, actorId: A }), 0.85);
  assert.equal(h.session.pendingScale({ userId: U1, actorId: B }), null);
  gate.resolve();
  await Promise.all(done);
  assert.deepEqual(h.writes.map(w => w.update[KEY(A)]), [0.95, 0.85]);
  assert.equal(h.store[A].scale, 0.85);
  assert.equal(h.session.pendingScale({ userId: U1, actorId: A }), null);
});

test("volver al valor original con otra escritura en curso también se guarda", async () => {
  const gate = deferred();
  const h = harness({ write: n => (n === 1 ? gate.promise : null) });
  const done = [h.session.commit(0.9), h.session.commit(1)];
  gate.resolve();
  await Promise.all(done);
  assert.equal(h.store[A].scale, 1);
});

test("escritura rechazada → aviso, se restituye lo guardado y admite otro intento", async () => {
  const h = harness({ write: n => { if (n === 1) throw new Error("rechazado"); } });
  assert.equal((await h.session.commit(0.8)).status, "failed");
  assert.deepEqual(h.notices, ["ASTROLABIO_SCALE_WRITE_FAILED"]);
  assert.equal(h.restores, 1);
  assert.equal((await h.session.commit(0.8)).status, "committed");
});

test("el panel de ajustes queda entero en la ventana en cualquier tamaño y posición del HUD", () => {
  for (const viewport of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }, { width: 1024, height: 600 }, { width: 640, height: 400 }]) {
    for (const scale of [0.5, 1, 1.3]) for (const x of [0, 0.5, 1]) for (const y of [0, 0.5, 0.88, 1]) {
      const hud = computeAstrolabioPlacement({ viewport, scale, x, y });
      const panel = computeAstrolabioConfigPanel({ viewport, hud });
      const width = Math.min(ASTROLABIO_CONFIG_PANEL.width, viewport.width);
      const label = JSON.stringify({ viewport, scale, x, y, panel });
      assert.ok(panel.left >= 0 && panel.left + width <= viewport.width + 1e-6, label);
      assert.ok(panel.bottom - panel.maxHeight >= -1e-6 && panel.bottom <= viewport.height + 1e-6, label);
      assert.ok(panel.maxHeight >= Math.min(ASTROLABIO_CONFIG_PANEL.minHeight, viewport.height), label);
    }
  }
});

function controllerFor({ layout, position = null, notices = [] } = {}) {
  const user = {
    id: U1,
    flags: { mtrol: { actionHud: { layout: { [A]: layout } } } },
    getFlag(scope, key) { return key.split(".").reduce((value, part) => value?.[part], this.flags?.[scope]); }
  };
  return createActionHudController({
    user, service: {}, resolveActor: () => ({ id: A, isOwner: true }), createApp: () => null,
    settings: { get: (_ns, key) => (key === "actionHudPosition" ? position : true), set: async () => {} },
    notify: { warn: message => notices.push(message), info() {} }
  });
}

test("guardar solo el tamaño no pierde la posición legada; la posición propia manda cuando existe", () => {
  const metrics = { viewport: { width: 1288, height: 800 }, insets: { top: 0, bottom: 0 } };
  const id = { userId: U1, actorId: A };
  const position = { left: 0, top: 0 };
  assert.deepEqual(controllerFor({ layout: { scale: 0.8 }, position }).readLayout(id, metrics), { x: 0, y: 0, scale: 0.8, lock: false });
  assert.deepEqual(controllerFor({ layout: { scale: 0.8 } }).readLayout(id, metrics), { x: 0.5, y: 0.88, scale: 0.8, lock: false });
  assert.deepEqual(controllerFor({ layout: { x: 0.3, y: 0.4, scale: 0.8 }, position }).readLayout(id, metrics), { x: 0.3, y: 0.4, scale: 0.8, lock: false });
});

test("el fallo al guardar el tamaño avisa con su propio texto", () => {
  const notices = [];
  controllerFor({ notices }).notifyLayout("warn", "ASTROLABIO_SCALE_WRITE_FAILED");
  assert.match(notices[0], /tamaño del HUD/);
});

test("plantilla: control con nombre estable (Foundry le devuelve el foco al redibujar) y botón de restablecer", async () => {
  const html = await readFile(new URL("../templates/apps/action-hud.html", import.meta.url), "utf8");
  assert.match(html, /<input type="range" name="mtrol-hud-scale" data-hud-scale min="\{\{hudScale\.min\}\}" max="\{\{hudScale\.max\}\}"/);
  assert.match(html, /data-action="resetScale"/);
});
