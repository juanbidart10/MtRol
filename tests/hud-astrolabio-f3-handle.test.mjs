// HUD Astrolabio · Fase 3B · retrato como asa (D-06): T26, T27 (en f3-drag), T28.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import {
  ASTROLABIO_KEYBOARD_DRAG_STEP,
  astrolabioKeyboardDragAction,
  createAstrolabioDragSession
} from "../scripts/ui/hud/astrolabio/astrolabio-drag-session.js";
import { sanitizeAstrolabioLayout } from "../scripts/ui/hud/astrolabio/astrolabio-placement.js";
import { ACTION_HUD_I18N_FALLBACK } from "../scripts/ui/hud/action-hud-i18n.js";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const U1 = "User000000000001";
const A = "ActorA0000000001";

function session(layout) {
  const writes = [];
  const s = createAstrolabioDragSession({
    getIdentity: () => ({ userId: U1, actorId: A }),
    readLayout: () => sanitizeAstrolabioLayout(layout),
    writeUpdate: payload => { writes.push(payload); return Promise.resolve(); },
    getFree: () => ({ x: 1000, y: 400 })
  });
  return { s, writes };
}

// Réplica mínima del manejador de teclado del asa (la app hace lo mismo con el resultado de la acción).
async function keyboardGesture(s, keys) {
  const virtual = { pointerId: "keyboard", clientX: 0, clientY: 0 };
  const results = [];
  for (const [key, shiftKey] of keys) {
    const action = astrolabioKeyboardDragAction(key, { shiftKey });
    if (!action) { results.push(null); continue; }
    if (action.move) {
      if (s.state === "idle" && !s.start(virtual)) { results.push("inert"); continue; }
      virtual.clientX += action.move.dx;
      virtual.clientY += action.move.dy;
      s.move(virtual);
      results.push("move");
    } else if (action.commit) results.push((await s.end(virtual)).status);
    else if (action.cancel) results.push(s.cancel("KEYBOARD_ESCAPE") ? "cancelled" : "idle");
  }
  return results;
}

test("astrolabioKeyboardDragAction: flechas mueven (Shift = paso fino), Enter/Espacio confirman, Escape cancela", () => {
  const step = ASTROLABIO_KEYBOARD_DRAG_STEP;
  assert.deepEqual(astrolabioKeyboardDragAction("ArrowLeft"), { move: { dx: -step.normal, dy: 0 } });
  assert.deepEqual(astrolabioKeyboardDragAction("ArrowRight", { shiftKey: true }), { move: { dx: step.fine, dy: 0 } });
  assert.deepEqual(astrolabioKeyboardDragAction("ArrowUp"), { move: { dx: 0, dy: -step.normal } });
  assert.deepEqual(astrolabioKeyboardDragAction("ArrowDown"), { move: { dx: 0, dy: step.normal } });
  assert.deepEqual(astrolabioKeyboardDragAction("Enter"), { commit: true });
  assert.deepEqual(astrolabioKeyboardDragAction(" "), { commit: true });
  assert.deepEqual(astrolabioKeyboardDragAction("Escape"), { cancel: true });
  assert.equal(astrolabioKeyboardDragAction("a"), null);
  assert.ok(step.fine > 0 && step.normal > step.fine);
});

test("T28: movimiento por teclado + confirmación → 1 escritura; Escape → 0 escrituras", async () => {
  const a = session({ x: 0.2, y: 0.5, scale: 1, lock: false });
  assert.deepEqual(await keyboardGesture(a.s, [["ArrowRight"], ["ArrowRight"], ["Enter"]]), ["move", "move", "committed"]);
  assert.equal(a.writes.length, 1);
  const b = session({ x: 0.2, y: 0.5, scale: 1, lock: false });
  assert.deepEqual(await keyboardGesture(b.s, [["ArrowDown"], ["Escape"]]), ["move", "cancelled"]);
  assert.equal(b.writes.length, 0);
  const c = session({ x: 0.2, y: 0.5, scale: 1, lock: false });
  assert.deepEqual(await keyboardGesture(c.s, [["Enter"]]), ["ignored"], "Enter sin mover no escribe");
  assert.equal(c.writes.length, 0);
});

test("T26: con lock:false el asa inicia el arrastre; con lock:true no (puntero y teclado)", async () => {
  assert.equal(session({ lock: false }).s.start({ pointerId: 1, clientX: 0, clientY: 0 }), true);
  assert.equal(session({ lock: true }).s.start({ pointerId: 1, clientX: 0, clientY: 0 }), false);
  const locked = session({ lock: true });
  assert.deepEqual(await keyboardGesture(locked.s, [["ArrowLeft"], ["Enter"]]), ["inert", "ignored"]);
  assert.equal(locked.writes.length, 0);
});

test("T28: asa accesible en la plantilla (role, tabindex 0, nombre con instrucciones) y foco visible", async () => {
  const html = await read("templates/apps/action-hud.html");
  const handle = html.match(/<span class="mtrol-action-hud__handle"[^>]*>/)?.[0] ?? "";
  assert.match(handle, /role="button"/);
  assert.match(handle, /tabindex="0"/);
  assert.match(handle, /aria-label="\{\{labels\.dragHudKeyboard\}\}"/);
  assert.match(ACTION_HUD_I18N_FALLBACK["MTROL.ActionHud.UI.DragHudKeyboard"], /Enter/);
  const css = await read("styles/ui/action-hud.css");
  assert.match(css, /\.mtrol-action-hud__handle:focus-visible/);
  const app = await read("scripts/ui/hud/action-hud-app.js");
  assert.match(app, /handle\.addEventListener\("keydown"/);
  assert.match(app, /astrolabioKeyboardDragAction/);
  assert.match(app, /handle\.addEventListener\("blur"/, "perder el foco cancela el gesto de teclado");
});
