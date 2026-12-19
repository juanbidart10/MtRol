// PICKUP-01 (puro): proximidad por posición persistida y elegibilidad del pickup NORMAL.
//
// Módulo PURO: sin globals de Foundry, sin escrituras, sin red, sin tiradas, sin reloj ni azar.
// Decide con hechos inyectados por quien llama (propiedad del Actor, registro Ground v1 Authority y
// público, revisión/fingerprint actual, pendiente, evidencia de política y decisión GM). NO está
// conectado a ningún flujo runtime (comando ground.pickup, crédito, ledger, turno): el crédito queda
// bloqueado por PK-02, V1-01 (sólo la regla de lectura está aquí), W3-INFRA y LEDGER-AUTH-01; el
// pickup especial es NO-GO (PK-01 + ATTR). Esquema Ground v1 sin cambios (GROUND_SCHEMA_VERSION 1).
//
// V1-01: `pickupEnabled: true` heredado NO acredita por sí solo la recogida libre. Hace falta
//   (a) evidencia de creación bajo la política 1.5.0 vinculada al groundId, o
//   (b) decisión GM persistida vinculada a groundId + revisión actual.
// Sin ninguna → PICKUP_LEGACY_UNVERIFIED (se conserva el bloqueo histórico).
// Los códigos `PICKUP_*` los traduce la capa de comando a los `GROUND_PICKUP_*` del brief.

import { persistedPosition } from "../combat/token-position.js";
import { GROUND_LIFECYCLE, GROUND_VISIBILITY, detectGroundPairState } from "./ground-schema.js";

export const MTROL_PICKUP_POLICY_VERSION = "1.5.0";
export const MTROL_PICKUP_GM_DECISION_ENABLE = "enable-normal";
export const MTROL_PICKUP_MODES = Object.freeze(["normal", "special"]);

const isPlainObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isNonEmptyString = value => typeof value === "string" && value !== "";
const isFiniteNumber = value => typeof value === "number" && Number.isFinite(value);

function reach(withinReach, code, distance = null) {
  return Object.freeze({ withinReach, code, distance });
}

function tokenSceneId(token) {
  return token?.sceneId ?? token?.parent?.id ?? null;
}

/**
 * ¿El Ground está en la misma celda o en una adyacente (diagonales incluidas) a las celdas que ocupa
 * el Token? Posición del Token: persistida (`_source`, MOV-03), nunca la animada.
 * Grilla cuadrada: Chebyshev en celdas ≤ 1. Gridless: distancia punto–rectángulo ≤ grid.size.
 * Hex: requiere `testAdjacency` de Foundry → PICKUP_GRID_UNSUPPORTED en este módulo puro.
 * @returns {{ withinReach: boolean, code: string|null, distance: number|null }}
 */
export function isGroundWithinReach({ token, groundSceneId, groundPosition, grid } = {}) {
  const sceneId = tokenSceneId(token);
  if (!isNonEmptyString(sceneId) || sceneId !== groundSceneId) return reach(false, "PICKUP_OTHER_SCENE");
  if (!isPlainObject(grid) || !isFiniteNumber(grid.size) || grid.size <= 0) return reach(false, "PICKUP_GRID_INVALID");
  const position = persistedPosition(token);
  const width = position?.width ?? 1;
  const height = position?.height ?? 1;
  if (!isFiniteNumber(position?.x) || !isFiniteNumber(position?.y) || !isFiniteNumber(width) || !isFiniteNumber(height)
    || width <= 0 || height <= 0 || !isPlainObject(groundPosition)
    || !isFiniteNumber(groundPosition.x) || !isFiniteNumber(groundPosition.y)) {
    return reach(false, "PICKUP_POSITION_INVALID");
  }
  const size = grid.size;
  if (grid.type === "square") {
    const cell = value => Math.floor(value / size);
    const gx = cell(groundPosition.x);
    const gy = cell(groundPosition.y);
    const x0 = cell(position.x);
    const y0 = cell(position.y);
    const x1 = x0 + Math.max(1, Math.ceil(width)) - 1;
    const y1 = y0 + Math.max(1, Math.ceil(height)) - 1;
    const dx = gx < x0 ? x0 - gx : (gx > x1 ? gx - x1 : 0);
    const dy = gy < y0 ? y0 - gy : (gy > y1 ? gy - y1 : 0);
    const distance = Math.max(dx, dy);
    return reach(distance <= 1, distance <= 1 ? null : "PICKUP_OUT_OF_REACH", distance);
  }
  if (grid.type === "gridless") {
    const left = position.x;
    const top = position.y;
    const right = left + width * size;
    const bottom = top + height * size;
    const dx = Math.max(left - groundPosition.x, 0, groundPosition.x - right);
    const dy = Math.max(top - groundPosition.y, 0, groundPosition.y - bottom);
    const distance = Math.hypot(dx, dy);
    return reach(distance <= size, distance <= size ? null : "PICKUP_OUT_OF_REACH", distance);
  }
  return reach(false, "PICKUP_GRID_UNSUPPORTED");
}

function verdict(eligible, code, mode) {
  return Object.freeze({ eligible, code, mode });
}

function authorizationCode({ groundId, revision, policyEvidence, gmDecision }) {
  if (isPlainObject(policyEvidence) && policyEvidence.policyVersion === MTROL_PICKUP_POLICY_VERSION) {
    return policyEvidence.groundId === groundId ? null : "PICKUP_AUTHORIZATION_MISMATCH";
  }
  if (gmDecision === null || gmDecision === undefined) return "PICKUP_LEGACY_UNVERIFIED";
  const bound = isPlainObject(gmDecision)
    && gmDecision.groundId === groundId
    && gmDecision.decidedByGM === true
    && isNonEmptyString(gmDecision.decidedBy)
    && gmDecision.decision === MTROL_PICKUP_GM_DECISION_ENABLE;
  if (!bound) return "PICKUP_AUTHORIZATION_MISMATCH";
  if (!isNonEmptyString(revision) || gmDecision.revision !== revision) return "PICKUP_AUTHORIZATION_REVISION_MISMATCH";
  return null;
}

/**
 * Elegibilidad del pickup (sin efectos). Normal: Actor OWNER, par Ground MATCHED, REVEALED, ACTIVE,
 * no pendiente, Q = 1, al alcance, `pickupEnabled` y autorización verificada (V1-01).
 * Especial: NO-GO → PICKUP_SPECIAL_NOT_AVAILABLE. El turno en combate lo decide la API de turnos
 * (bloqueada por TURN-01/02); no se evalúa aquí.
 * @returns {{ eligible: boolean, code: string|null, mode: string|null }}
 */
export function evaluatePickupEligibility({
  mode = "normal", actor, token, grid, ground, pending = false, policyEvidence = null, gmDecision = null
} = {}) {
  if (mode === "special") return verdict(false, "PICKUP_SPECIAL_NOT_AVAILABLE", "special");
  if (mode !== "normal") return verdict(false, "PICKUP_MODE_INVALID", null);
  if (actor?.isOwner !== true) return verdict(false, "PICKUP_NOT_OWNER", mode);

  let pair;
  try {
    pair = detectGroundPairState(ground?.publicProjection ?? null, ground?.authorityRecord ?? null);
  } catch {
    return verdict(false, "PICKUP_GROUND_INVALID", mode);
  }
  if (pair.status !== "MATCHED") return verdict(false, "PICKUP_PAIR_NOT_MATCHED", mode);
  const record = ground.authorityRecord;
  if (record.visibility !== GROUND_VISIBILITY.REVEALED) return verdict(false, "PICKUP_NOT_VISIBLE", mode);
  if (record.lifecycle === GROUND_LIFECYCLE.PICKUP_PENDING) return verdict(false, "PICKUP_BUSY", mode);
  if (record.lifecycle !== GROUND_LIFECYCLE.ACTIVE) return verdict(false, "PICKUP_NOT_ACTIVE", mode);
  if (pending !== false) return verdict(false, "PICKUP_BUSY", mode);
  if (record.quantity !== 1) return verdict(false, "PICKUP_QUANTITY_UNSUPPORTED", mode);

  const proximity = isGroundWithinReach({ token, groundSceneId: record.sceneId, groundPosition: record.position, grid });
  if (!proximity.withinReach) return verdict(false, proximity.code, mode);

  if (record.pickupEnabled !== true) return verdict(false, "PICKUP_NOT_ENABLED", mode);
  const code = authorizationCode({ groundId: record.groundId, revision: ground.revision ?? null, policyEvidence, gmDecision });
  return code ? verdict(false, code, mode) : verdict(true, null, mode);
}
