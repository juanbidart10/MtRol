// HUD Astrolabio · Fase 3A · gesto de arrastre y escritura del layout (AST-01, A-R2-01, D-04).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import {
  ASTROLABIO_DRAG_CLICK_THRESHOLD,
  compareAstrolabioLayoutDrift,
  createAstrolabioDragSession
} from "../scripts/ui/hud/astrolabio/astrolabio-drag-session.js";
import { sanitizeAstrolabioLayout } from "../scripts/ui/hud/astrolabio/astrolabio-placement.js";

const U1 = "User000000000001";
const U2 = "User000000000002";
const A = "ActorA0000000001";
const B = "ActorB0000000001";
const PREFIX = actor => `flags.mtrol.actionHud.layout.${actor}`;

// Almacén de flags de User por (usuario, actor) con escrituras registradas.
function harness({ layouts = {}, identity = { userId: U1, actorId: A }, failWrite = null } = {}) {
  const store = new Map(Object.entries(layouts));
  const writes = [];
  const notices = [];
  const views = [];
  let current = identity;
  const key = id => `${id.userId}:${id.actorId}`;
  const session = createAstrolabioDragSession({
    getIdentity: () => current,
    readLayout: id => sanitizeAstrolabioLayout(store.get(key(id))),
    writeUpdate: ({ userId, update }) => {
      writes.push({ userId, update });
      if (failWrite) return Promise.reject(new Error(failWrite));
      for (const [path, value] of Object.entries(update)) {
        const [, , , , actorId, field] = path.split(".");
        const k = `${userId}:${actorId}`;
        store.set(k, { ...(store.get(k) ?? {}), [field]: value });
      }
      return Promise.resolve();
    },
    getFree: () => ({ x: 1000, y: 400 }),
    preview: position => views.push({ kind: "preview", ...position }),
    restore: layout => views.push({ kind: "restore", x: layout.x, y: layout.y }),
    notify: (level, code, detail) => notices.push({ level, code, detail })
  });
  return {
    session, store, writes, notices, views,
    setIdentity: next => { current = next; },
    remote: (userId, actorId, patch) => {
      const k = `${userId}:${actorId}`;
      store.set(k, { ...(store.get(k) ?? {}), ...patch });
    }
  };
}

const base = { x: 0.2, y: 0.5, scale: 1, lock: false };

test("T20: pointermove × N → 0 escrituras; pointerup → exactamente 1 con solo x,y", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base } });
  assert.equal(h.session.start({ pointerId: 1, clientX: 100, clientY: 100 }), true);
  for (let i = 1; i <= 20; i += 1) h.session.move({ pointerId: 1, clientX: 100 + i * 10, clientY: 100 });
  assert.equal(h.writes.length, 0);
  const result = await h.session.end({ pointerId: 1, clientX: 300, clientY: 100 });
  assert.equal(result.status, "committed");
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].userId, U1);
  assert.deepEqual(Object.keys(h.writes[0].update).sort(), [`${PREFIX(A)}.x`, `${PREFIX(A)}.y`]);
  assert.equal(h.writes[0].update[`${PREFIX(A)}.x`], 0.4);
  assert.equal(h.session.state, "idle");
});

test("T20b: pointercancel → 0 escrituras y restitución del origen", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base } });
  h.session.start({ pointerId: 1, clientX: 100, clientY: 100 });
  h.session.move({ pointerId: 1, clientX: 400, clientY: 100 });
  assert.equal(h.session.cancel("POINTER_CANCEL"), true);
  assert.equal(h.writes.length, 0);
  assert.deepEqual(h.views.at(-1), { kind: "restore", x: 0.2, y: 0.5 });
  assert.equal((await h.session.end({ pointerId: 1, clientX: 400, clientY: 100 })).status, "ignored");
  assert.equal(h.writes.length, 0);
});

test("T20c: lostpointercapture sin pointerup → cancelación (misma ruta que cancel)", () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base } });
  h.session.start({ pointerId: 7, clientX: 0, clientY: 0 });
  h.session.move({ pointerId: 7, clientX: 50, clientY: 0 });
  assert.equal(h.session.cancel("LOST_POINTER_CAPTURE"), true);
  assert.equal(h.session.state, "idle");
  assert.equal(h.writes.length, 0);
});

test("T20d: cambio de actor durante el arrastre → 0 escrituras en A y en B", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base, [`${U1}:${B}`]: { ...base, x: 0.9 } } });
  h.session.start({ pointerId: 1, clientX: 100, clientY: 100 });
  h.session.move({ pointerId: 1, clientX: 300, clientY: 100 });
  h.setIdentity({ userId: U1, actorId: B });
  const result = await h.session.end({ pointerId: 1, clientX: 300, clientY: 100 });
  assert.deepEqual(result, { status: "cancelled", reason: "ACTOR_CHANGED" });
  assert.equal(h.writes.length, 0);
  assert.equal(h.store.get(`${U1}:${B}`).x, 0.9);
});

test("T20d': cambio de usuario o identidad inválida al confirmar → 0 escrituras", async () => {
  for (const next of [{ userId: U2, actorId: A }, { userId: U1, actorId: "token.uuid.x" }, null]) {
    const h = harness({ layouts: { [`${U1}:${A}`]: base } });
    h.session.start({ pointerId: 1, clientX: 0, clientY: 0 });
    h.setIdentity(next);
    assert.equal((await h.session.end({ pointerId: 1, clientX: 200, clientY: 0 })).status, "cancelled");
    assert.equal(h.writes.length, 0);
  }
});

test("T20e: cierre/rerender durante el arrastre → cancel deja el estado limpio y sin escrituras", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base } });
  h.session.start({ pointerId: 1, clientX: 0, clientY: 0 });
  h.session.cancel("RERENDER");
  assert.equal(h.session.state, "idle");
  assert.equal(h.session.move({ pointerId: 1, clientX: 50, clientY: 0 }), false);
  assert.equal(h.session.start({ pointerId: 2, clientX: 0, clientY: 0 }), true, "admite un gesto nuevo");
  assert.equal(h.writes.length, 0);
});

test("T20g: escritura rechazada → aviso observable, relectura y restitución a lo persistido", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base }, failWrite: "rechazado" });
  h.session.start({ pointerId: 1, clientX: 0, clientY: 0 });
  const result = await h.session.end({ pointerId: 1, clientX: 300, clientY: 0 });
  assert.equal(result.status, "failed");
  assert.equal(h.writes.length, 1, "un solo intento, sin reintento con datos viejos");
  assert.equal(h.notices.at(-1).code, "ASTROLABIO_LAYOUT_WRITE_FAILED");
  assert.deepEqual(h.views.at(-1), { kind: "restore", x: 0.2, y: 0.5 });
});

test("T20i: deriva en x → 0 escrituras, ASTROLABIO_LAYOUT_DRIFT {field:'x'} y la vista se recoloca en lo releído", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base } });
  h.session.start({ pointerId: 1, clientX: 0, clientY: 0 });
  h.session.move({ pointerId: 1, clientX: 100, clientY: 0 });
  h.remote(U1, A, { x: 0.7 });
  const result = await h.session.end({ pointerId: 1, clientX: 100, clientY: 0 });
  assert.equal(result.status, "drift");
  assert.equal(result.field, "x");
  assert.equal(h.writes.length, 0);
  assert.equal(h.notices.at(-1).code, "ASTROLABIO_LAYOUT_DRIFT");
  assert.deepEqual(h.notices.at(-1).detail, { field: "x", expected: 0.2, observed: 0.7 });
  assert.deepEqual(h.views.at(-1), { kind: "restore", x: 0.7, y: 0.5 });
});

test("T20j: bloqueo remoto durante dragging → cancelación; detectado al confirmar → LOCKED_REMOTELY", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base } });
  h.session.start({ pointerId: 1, clientX: 0, clientY: 0 });
  assert.equal(h.session.observeRemoteLayout({ userId: U2, actorId: A, lock: true }), false, "otro usuario no cancela");
  assert.equal(h.session.observeRemoteLayout({ userId: U1, actorId: B, lock: true }), false, "otro actor no cancela");
  assert.equal(h.session.observeRemoteLayout({ userId: U1, actorId: A, lock: true }), true);
  assert.equal(h.session.state, "idle");
  assert.equal(h.writes.length, 0);

  const h2 = harness({ layouts: { [`${U1}:${A}`]: base } });
  h2.session.start({ pointerId: 1, clientX: 0, clientY: 0 });
  h2.remote(U1, A, { lock: true });
  const result = await h2.session.end({ pointerId: 1, clientX: 300, clientY: 0 });
  assert.equal(result.code, "ASTROLABIO_LAYOUT_LOCKED_REMOTELY");
  assert.equal(h2.writes.length, 0);
});

test("T20k: escala cambiada remotamente sin deriva de x,y → 1 escritura solo x,y y la escala remota se preserva", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base } });
  h.session.start({ pointerId: 1, clientX: 0, clientY: 0 });
  h.remote(U1, A, { scale: 0.7 });
  const result = await h.session.end({ pointerId: 1, clientX: 200, clientY: 0 });
  assert.equal(result.status, "committed");
  assert.equal(h.writes.length, 1);
  assert.equal(Object.keys(h.writes[0].update).some(path => path.endsWith(".scale") || path.endsWith(".lock")), false);
  assert.equal(h.store.get(`${U1}:${A}`).scale, 0.7);
});

test("T25: lock:true → arrastre inerte (0 escrituras)", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: { ...base, lock: true } } });
  assert.equal(h.session.start({ pointerId: 1, clientX: 0, clientY: 0 }), false);
  assert.equal((await h.session.end({ pointerId: 1, clientX: 300, clientY: 0 })).status, "ignored");
  assert.equal(h.writes.length, 0);
});

test("T27: clic sin desplazamiento (≤ umbral) → 0 escrituras y no ejecuta nada", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base } });
  h.session.start({ pointerId: 1, clientX: 10, clientY: 10 });
  h.session.move({ pointerId: 1, clientX: 10 + ASTROLABIO_DRAG_CLICK_THRESHOLD, clientY: 10 });
  const result = await h.session.end({ pointerId: 1, clientX: 10 + ASTROLABIO_DRAG_CLICK_THRESHOLD, clientY: 10 });
  assert.equal(result.status, "click");
  assert.equal(h.writes.length, 0);
});

test("pointerup de otro pointerId no confirma; un segundo start durante el arrastre se rechaza", async () => {
  const h = harness({ layouts: { [`${U1}:${A}`]: base } });
  h.session.start({ pointerId: 1, clientX: 0, clientY: 0 });
  assert.equal(h.session.start({ pointerId: 2, clientX: 0, clientY: 0 }), false);
  assert.equal((await h.session.end({ pointerId: 2, clientX: 300, clientY: 0 })).status, "ignored");
  assert.equal(h.session.state, "dragging");
  assert.equal(h.writes.length, 0);
});

test("compareAstrolabioLayoutDrift: solo compara los campos pedidos", () => {
  assert.deepEqual(compareAstrolabioLayoutDrift(base, { ...base, scale: 0.6 }), { ok: true });
  assert.deepEqual(compareAstrolabioLayoutDrift(base, { ...base, y: 0.1 }), {
    ok: false, code: "ASTROLABIO_LAYOUT_DRIFT", field: "y", expected: 0.5, observed: 0.1
  });
  assert.equal(compareAstrolabioLayoutDrift(base, { ...base, scale: 0.6 }, ["scale"]).ok, false);
});

test("AST-01 guardrail: la app no persiste en pointercancel ni usa savePosition; el arrastre va por la sesión", async () => {
  const app = await readFile(new URL("../scripts/ui/hud/action-hud-app.js", import.meta.url), "utf8");
  assert.doesNotMatch(app, /savePosition/);
  assert.match(app, /createAstrolabioDragSession/);
  assert.match(app, /addEventListener\("pointercancel",[^)]*cancel/);
  assert.match(app, /addEventListener\("lostpointercapture"/);
});
