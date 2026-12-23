// HUD Astrolabio · Fase 3A · gesto de arrastre y escritura del layout (AST-01 + A-R2-01).
// Sin DOM: la app traduce eventos de puntero a start/move/end/cancel y aplica la vista con `preview`/`restore`.
// Máquina local idle → dragging → committing → idle. Cero escrituras salvo en `end` con identidad vigente,
// desplazamiento real, sin bloqueo remoto y sin deriva de los campos afectados (x, y).
// Riesgo residual declarado: la relectura NO es CAS ni fencing de servidor. Entre la comparación y el update
// no hay `await`, pero otra escritura del mismo usuario desde otro cliente puede llegar en esa ventana
// («última escritura recibida» para ese campo).
import { computeAstrolabioDragPosition } from "./astrolabio-placement.js";
import {
  buildAstrolabioLayoutUpdate,
  captureAstrolabioLayoutIdentity,
  revalidateAstrolabioLayoutIdentity
} from "./astrolabio-layout-write.js";

/** T27: desplazamiento máximo (px CSS, cualquier eje) que todavía cuenta como clic sin arrastre. */
export const ASTROLABIO_DRAG_CLICK_THRESHOLD = 3;
export const ASTROLABIO_DRAG_POSITION_FIELDS = Object.freeze(["x", "y"]);

/** T28: paso del asa por teclado en px CSS (Shift = fino). Ambos superan el umbral de clic. */
export const ASTROLABIO_KEYBOARD_DRAG_STEP = Object.freeze({ normal: 16, fine: 4 });

/**
 * Traduce una tecla del asa a una acción del gesto. Pura.
 * @returns {{move:{dx:number,dy:number}} | {commit:true} | {cancel:true} | null}
 */
export function astrolabioKeyboardDragAction(key, { shiftKey = false } = {}) {
  const step = shiftKey ? ASTROLABIO_KEYBOARD_DRAG_STEP.fine : ASTROLABIO_KEYBOARD_DRAG_STEP.normal;
  switch (key) {
    case "ArrowLeft": return { move: { dx: -step, dy: 0 } };
    case "ArrowRight": return { move: { dx: step, dy: 0 } };
    case "ArrowUp": return { move: { dx: 0, dy: -step } };
    case "ArrowDown": return { move: { dx: 0, dy: step } };
    case "Enter":
    case " ": return { commit: true };
    case "Escape": return { cancel: true };
    default: return null;
  }
}

const sameValue = (a, b) => Object.is(a, b);

/**
 * Compara los campos afectados del snapshot (inicio del gesto) con la relectura (al confirmar).
 * Pura. Los campos no listados no se comparan.
 * @returns {{ok:true} | {ok:false, code:"ASTROLABIO_LAYOUT_DRIFT", field:string, expected:*, observed:*}}
 */
export function compareAstrolabioLayoutDrift(snapshot, reread, fields = ASTROLABIO_DRAG_POSITION_FIELDS) {
  for (const field of fields) {
    const expected = snapshot?.[field];
    const observed = reread?.[field];
    if (!sameValue(expected, observed)) return { ok: false, code: "ASTROLABIO_LAYOUT_DRIFT", field, expected, observed };
  }
  return { ok: true };
}

/**
 * @param {object} deps
 * @param {() => {userId:string, actorId:string} | null} deps.getIdentity identidad actual (usuario + actor controlado)
 * @param {(identity) => {x:number,y:number,scale:number,lock:boolean}} deps.readLayout lectura saneada y síncrona
 * @param {({userId, update}) => Promise<unknown>} deps.writeUpdate `User#update` con claves punteadas
 * @param {(layout) => {x:number,y:number}} deps.getFree espacio libre en px para la escala del layout
 * @param {(position:{x:number,y:number}) => void} [deps.preview] solo vista
 * @param {(layout) => void} [deps.restore] recoloca la vista en un layout
 * @param {(level:"info"|"warn", code:string, detail?:object) => void} [deps.notify]
 */
export function createAstrolabioDragSession({ getIdentity, readLayout, writeUpdate, getFree, preview, restore, notify } = {}) {
  let state = "idle";
  let gesture = null;
  let writes = 0;

  const finish = () => {
    state = "idle";
    gesture = null;
  };
  const report = (level, code, detail) => {
    try { notify?.(level, code, detail); } catch { /* el aviso nunca rompe el gesto */ }
  };
  const restoreTo = layout => {
    try { restore?.(layout); } catch { /* vista */ }
  };
  const currentIdentity = () => {
    try { return getIdentity?.() ?? null; } catch { return null; }
  };

  function start({ pointerId, clientX, clientY } = {}) {
    if (state !== "idle") return false;
    let identity;
    try {
      identity = captureAstrolabioLayoutIdentity(currentIdentity() ?? {});
    } catch {
      return false;
    }
    const snapshot = readLayout(identity);
    if (!snapshot || snapshot.lock === true) return false; // T25: bloqueado → arrastre inerte
    gesture = { identity, snapshot, pointerId, clientX, clientY, position: { x: snapshot.x, y: snapshot.y }, moved: false };
    state = "dragging";
    return true;
  }

  function positionFor(pointer) {
    const free = getFree(gesture.snapshot);
    return computeAstrolabioDragPosition({
      start: { x: gesture.snapshot.x, y: gesture.snapshot.y, clientX: gesture.clientX, clientY: gesture.clientY },
      pointer,
      free
    });
  }

  function move({ pointerId, clientX, clientY } = {}) {
    if (state !== "dragging" || pointerId !== gesture.pointerId) return false;
    if (Math.abs(clientX - gesture.clientX) > ASTROLABIO_DRAG_CLICK_THRESHOLD
      || Math.abs(clientY - gesture.clientY) > ASTROLABIO_DRAG_CLICK_THRESHOLD) gesture.moved = true;
    gesture.position = positionFor({ clientX, clientY });
    try { preview?.(gesture.position); } catch { /* vista */ }
    return true;
  }

  /** Cancela sin escribir y restituye el layout de origen. Devuelve true si había un arrastre. */
  function cancel(reason = "CANCELLED") {
    if (state !== "dragging") return false;
    const { snapshot } = gesture;
    finish();
    restoreTo(snapshot);
    if (reason === "LOCKED_REMOTELY") report("warn", "ASTROLABIO_LAYOUT_LOCKED_REMOTELY");
    return true;
  }

  /** T20j: `updateUser` con lock:true para la misma identidad durante el arrastre → cancelación. */
  function observeRemoteLayout({ userId, actorId, lock } = {}) {
    if (state !== "dragging" || lock !== true) return false;
    if (userId !== gesture.identity.userId || actorId !== gesture.identity.actorId) return false;
    return cancel("LOCKED_REMOTELY");
  }

  async function end({ pointerId, clientX, clientY } = {}) {
    if (state !== "dragging" || pointerId !== gesture.pointerId) return { status: "ignored" };
    const g = gesture;
    if (Math.abs(clientX - g.clientX) > ASTROLABIO_DRAG_CLICK_THRESHOLD
      || Math.abs(clientY - g.clientY) > ASTROLABIO_DRAG_CLICK_THRESHOLD) g.moved = true;
    if (!g.moved) {
      finish();
      restoreTo(g.snapshot);
      return { status: "click" };
    }
    const position = positionFor({ clientX, clientY });
    state = "committing";
    const check = revalidateAstrolabioLayoutIdentity(g.identity, currentIdentity());
    if (!check.ok) {
      finish();
      restoreTo(g.snapshot);
      return { status: "cancelled", reason: check.reason };
    }
    const reread = readLayout(g.identity);
    if (!reread || reread.lock === true) {
      finish();
      restoreTo(reread ?? g.snapshot);
      report("warn", "ASTROLABIO_LAYOUT_LOCKED_REMOTELY");
      return { status: "locked", code: "ASTROLABIO_LAYOUT_LOCKED_REMOTELY" };
    }
    const drift = compareAstrolabioLayoutDrift(g.snapshot, reread);
    if (!drift.ok) {
      finish();
      restoreTo(reread);
      report("warn", drift.code, { field: drift.field, expected: drift.expected, observed: drift.observed });
      return { status: "drift", ...drift };
    }
    let pendingWrite;
    try {
      // Sin `await` entre la comparación y el update.
      const payload = buildAstrolabioLayoutUpdate({ identity: g.identity, change: { kind: "position", x: position.x, y: position.y } });
      writes += 1;
      pendingWrite = Promise.resolve(writeUpdate(payload));
    } catch (error) {
      pendingWrite = Promise.reject(error);
    }
    try {
      await pendingWrite;
    } catch (error) {
      finish();
      restoreTo(readLayout(g.identity) ?? g.snapshot);
      report("warn", "ASTROLABIO_LAYOUT_WRITE_FAILED", { message: error?.message ?? String(error) });
      return { status: "failed", code: "ASTROLABIO_LAYOUT_WRITE_FAILED" };
    }
    finish();
    return { status: "committed", position };
  }

  return Object.freeze({
    start,
    move,
    end,
    cancel,
    observeRemoteLayout,
    get state() { return state; },
    get writeAttempts() { return writes; }
  });
}
