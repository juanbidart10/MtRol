// HUD Astrolabio · control manual de tamaño (HUD-SIZE-01). Sin DOM: la app traduce los eventos del control a
// preview/commit/cancel. La vista previa nunca escribe; confirmar escribe SOLO `scale` (AST-01): la posición y el
// bloqueo guardados por otra sesión no se pisan. Las escrituras van de a una y solo se conserva el último valor
// pedido, así mantener apretada una flecha no encola una escritura por paso.
import { clampAstrolabioScale } from "./astrolabio-placement.js";
import {
  buildAstrolabioLayoutUpdate,
  captureAstrolabioLayoutIdentity,
  revalidateAstrolabioLayoutIdentity
} from "./astrolabio-layout-write.js";

/** Paso del control, en puntos porcentuales. */
export const ASTROLABIO_SCALE_STEP_PERCENT = 5;

const isNumber = value => typeof value === "number" && Number.isFinite(value);
const sameIdentity = (a, b) => Boolean(a && b) && a.userId === b.userId && a.actorId === b.actorId;

export const scaleToPercent = scale => Math.round(clampAstrolabioScale(scale) * 100);
/** Porcentaje del control → escala limitada a [0,5; 1,3]; vacío o no numérico → null (no se aplica nada). */
export function percentToScale(percent) {
  const value = typeof percent === "string" && percent.trim() !== "" ? Number(percent) : percent;
  return isNumber(value) ? clampAstrolabioScale(value / 100) : null;
}

/**
 * @param {object} deps
 * @param {() => {userId:string, actorId:string} | null} deps.getIdentity
 * @param {(identity) => {x:number,y:number,scale:number,lock:boolean} | null} deps.readLayout
 * @param {({userId, update}) => Promise<unknown>} deps.writeUpdate
 * @param {(layout) => void} [deps.preview] solo vista
 * @param {() => void} [deps.restore] recoloca la vista en lo guardado
 * @param {(level:"warn", code:string, detail?:object) => void} [deps.notify]
 */
export function createAstrolabioScaleSession({ getIdentity, readLayout, writeUpdate, preview, restore, notify } = {}) {
  let gestureIdentity = null;
  let writing = null;
  let queued = null;
  let pump = null;

  const currentIdentity = () => {
    try { return captureAstrolabioLayoutIdentity(getIdentity?.() ?? {}); } catch { return null; }
  };
  const pendingScale = identity => {
    if (sameIdentity(queued?.identity, identity)) return queued.scale;
    return sameIdentity(writing?.identity, identity) ? writing.scale : null;
  };

  function previewScale(scale) {
    if (!isNumber(scale)) return false;
    gestureIdentity ??= currentIdentity();
    const layout = gestureIdentity ? readLayout(gestureIdentity) : null;
    if (!layout) return false;
    preview?.({ ...layout, scale: clampAstrolabioScale(scale) });
    return true;
  }

  function cancel() {
    if (!gestureIdentity) return false;
    gestureIdentity = null;
    restore?.();
    return true;
  }

  async function drain() {
    let result = { status: "unchanged" };
    while (queued) {
      writing = queued;
      queued = null;
      try {
        await writeUpdate(buildAstrolabioLayoutUpdate({ identity: writing.identity, change: { kind: "scale", scale: writing.scale } }));
        result = { status: "committed", scale: writing.scale };
      } catch (error) {
        result = { status: "failed", code: "ASTROLABIO_SCALE_WRITE_FAILED" };
        notify?.("warn", result.code, { message: error?.message ?? String(error) });
      }
    }
    writing = null;
    pump = null;
    if (result.status === "failed") restore?.();
    return result;
  }

  async function commit(scale) {
    const identity = gestureIdentity ?? currentIdentity();
    gestureIdentity = null;
    const check = revalidateAstrolabioLayoutIdentity(identity, currentIdentity());
    const layout = check.ok ? readLayout(identity) : null;
    if (!layout || !isNumber(scale)) {
      restore?.();
      return { status: "cancelled", reason: check.reason ?? "INVALID_SCALE" };
    }
    const next = clampAstrolabioScale(scale);
    if ((pendingScale(identity) ?? layout.scale) === next) {
      restore?.();
      return { status: "unchanged" };
    }
    queued = { identity, scale: next };
    preview?.({ ...layout, scale: next });
    pump ??= drain();
    return pump;
  }

  return Object.freeze({ preview: previewScale, commit, cancel, pendingScale });
}
