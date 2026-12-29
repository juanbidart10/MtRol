// DIR-TOKENS-01: reglas puras de orientación y lectura de la configuración.
// Sin dependencias de Foundry ni de otros dominios.

export const FACINGS = Object.freeze(["front", "back", "left", "right"]);
export const DIRECTIONAL_FLAG = "directional";
export const FACING_FLAG = "directionalFacing";
export const DEFAULT_FACING = "front";

// Foundry puede correr 1 px el destino animado de un tramo: una diferencia de
// hasta 2 px entre ejes sigue siendo una diagonal exacta.
const TIE_TOLERANCE_PX = 2;

const isHorizontal = facing => facing === "left" || facing === "right";

export function getDirectionalConfig(document) {
  const stored = document?.flags?.mtrol?.[DIRECTIONAL_FLAG];
  const views = Object.fromEntries(FACINGS.map(facing => [facing, String(stored?.views?.[facing] ?? "").trim()]));
  const enabled = stored?.enabled === true;
  return { enabled, views, active: enabled && FACINGS.every(facing => views[facing]) };
}

export function getPersistedFacing(document) {
  const facing = document?.flags?.mtrol?.[FACING_FLAG];
  return FACINGS.includes(facing) ? facing : DEFAULT_FACING;
}

// Coordenadas de pantalla: +X derecha, +Y abajo. En empate se conserva el eje
// de la orientación previa y el sentido lo da el movimiento.
export function resolveFacing(previous, dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return previous;
  const difference = Math.abs(dx) - Math.abs(dy);
  const horizontal = dx !== 0 && (dy === 0 || (Math.abs(difference) <= TIE_TOLERANCE_PX
    ? isHorizontal(previous)
    : difference > 0));
  if (horizontal) return dx > 0 ? "right" : "left";
  return dy > 0 ? "front" : "back";
}

export function facingAfterStep(previous, from, to, action, isTeleport) {
  if (isTeleport(action)) return previous;
  return resolveFacing(previous, Number(to?.x ?? from.x) - from.x, Number(to?.y ?? from.y) - from.y);
}

// Un tramo va entre dos puntos no intermedios, igual que el recorrido animado
// y la rotación automática de Foundry.
export function facingAfterMovement(movement, previous, isTeleport) {
  let from = { x: Number(movement?.origin?.x), y: Number(movement?.origin?.y) };
  let facing = previous;
  for (const waypoint of movement?.passed?.waypoints ?? []) {
    if (waypoint.intermediate && !waypoint.explicit) continue;
    facing = facingAfterStep(facing, from, waypoint, waypoint.action, isTeleport);
    from = { x: Number(waypoint.x ?? from.x), y: Number(waypoint.y ?? from.y) };
  }
  return facing;
}

// Deshacer y las reversiones propias de MTROL devuelven el token a su lugar:
// no son un paso del personaje.
export function isInvoluntaryMovement(movement, operation) {
  return movement?.method === "undo" ||
    operation?.isUndo === true ||
    operation?.mtrolMovementOperation === "rollback" ||
    operation?.mtrolTradeMovementRevert === true;
}
