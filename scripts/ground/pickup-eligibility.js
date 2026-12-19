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
//   (a) evidencia de creación bajo la política 1.5.0 vinculada al groundId, a la operación de
//       creación (procedencia), a la revisión y al fingerprint actuales, o
//   (b) decisión GM persistida vinculada a groundId + revisión + fingerprint actuales.
// PK-QA-01: autorización revocada, reemplazada o vencida → códigos explícitos.
// PK-QA-02: modalidad normal/especial explícita (`classifyPickupModality`), visibilidad por rol y
//   autorización GM del especial (que sigue NO-GO para ejecución).
// Sin ninguna → PICKUP_LEGACY_UNVERIFIED (se conserva el bloqueo histórico).
// Los códigos `PICKUP_*` los traduce la capa de comando a los `GROUND_PICKUP_*` del brief.

import { persistedPosition } from "../combat/token-position.js";
import { GROUND_LIFECYCLE, GROUND_VISIBILITY, detectGroundPairState } from "./ground-schema.js";

export const MTROL_PICKUP_POLICY_VERSION = "1.5.0";
export const MTROL_PICKUP_GM_DECISION_ENABLE = "enable-normal";
export const MTROL_PICKUP_GM_DECISION_SPECIAL = "authorize-special";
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

// PK-QA-01 R2: huella de IDENTIDAD vigente del registro de Authority, calculada aquí (no sólo la que
// declara quien llama). Campos de identidad: schemaVersion, groundId, sceneId, itemSnapshot, quantity,
// provenance. Excluye estado mutable legítimo (posición, visibilidad, pickupEnabled, lifecycle,
// apariencia, recoveryEvidence). JSON canónico (claves ordenadas) + FNV-1a 32 bits ×2 → 64 bits hex.
// No criptográfica: vincula evidencia y decisión GM al registro vigente (los registros los escribe
// sólo la Authority). Sin itemSnapshot/groundId → null (sin identidad verificable).
const IDENTITY_FIELDS = Object.freeze(["schemaVersion", "groundId", "sceneId", "itemSnapshot", "quantity", "provenance"]);

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter(key => value[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function fnv1a(text, seed) {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function computeGroundIdentityFingerprint(record) {
  if (!isPlainObject(record) || !isNonEmptyString(record.groundId) || !isPlainObject(record.itemSnapshot)) return null;
  const identity = {};
  for (const field of IDENTITY_FIELDS) identity[field] = record[field] ?? null;
  const text = canonicalJson(identity);
  return `gid1:${fnv1a(text, 0x811c9dc5)}${fnv1a(text, 0x01000193 ^ 0x5bd1e995)}`;
}

// PK-QA-02 R2: mapeo explícito de los motivos de este módulo a los códigos del brief
// (wave3-pickup-01 R3 · V1-01 punto 3). La capa de comando traduce con esta tabla.
export const MTROL_PICKUP_REASON_CODE_MAP = Object.freeze({
  PICKUP_LEGACY_UNVERIFIED: "PICKUP_LEGACY_UNVERIFIED",
  PICKUP_EVIDENCE_INCOMPLETE: "PICKUP_LEGACY_UNVERIFIED",
  PICKUP_FINGERPRINT_REQUIRED: "PICKUP_LEGACY_UNVERIFIED",
  PICKUP_AUTHORIZATION_MISMATCH: "GROUND_PICKUP_AUTHORIZATION_INVALID",
  PICKUP_AUTHORIZATION_STATUS_INVALID: "GROUND_PICKUP_AUTHORIZATION_INVALID",
  PICKUP_PROVENANCE_MISMATCH: "GROUND_PICKUP_AUTHORIZATION_INVALID",
  PICKUP_SCENE_MISMATCH: "GROUND_PICKUP_AUTHORIZATION_INVALID",
  PICKUP_INTENT_MISMATCH: "GROUND_PICKUP_AUTHORIZATION_INVALID",
  PICKUP_NOT_OWNER: "GROUND_PICKUP_AUTHORIZATION_INVALID",
  PICKUP_AUTHORIZATION_REVISION_MISMATCH: "GROUND_PICKUP_DECISION_STALE",
  PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH: "GROUND_PICKUP_DECISION_STALE",
  PICKUP_GROUND_FINGERPRINT_STALE: "GROUND_PICKUP_DECISION_STALE",
  PICKUP_AUTHORIZATION_REVOKED: "GROUND_PICKUP_DECISION_STALE",
  PICKUP_AUTHORIZATION_SUPERSEDED: "GROUND_PICKUP_DECISION_STALE",
  PICKUP_NOT_ENABLED: "GROUND_PICKUP_AUTHORIZATION_REQUIRED",
  PICKUP_SPECIAL_AUTHORIZATION_REQUIRED: "GROUND_PICKUP_AUTHORIZATION_REQUIRED",
  PICKUP_SPECIAL_NOT_AVAILABLE: "GROUND_PICKUP_UNAVAILABLE",
  PICKUP_MODALITY_MISMATCH: "GROUND_PICKUP_UNAVAILABLE",
  PICKUP_MODE_INVALID: "GROUND_PICKUP_UNAVAILABLE",
  PICKUP_GROUND_INVALID: "GROUND_PICKUP_STATE_INVALID",
  PICKUP_PAIR_NOT_MATCHED: "GROUND_PICKUP_STATE_INVALID",
  PICKUP_NOT_ACTIVE: "GROUND_PICKUP_STATE_INVALID",
  PICKUP_NOT_VISIBLE: "GROUND_PICKUP_HIDDEN",
  PICKUP_BUSY: "GROUND_PICKUP_BUSY",
  PICKUP_QUANTITY_UNSUPPORTED: "GROUND_PICKUP_QUANTITY_UNSUPPORTED",
  PICKUP_OUT_OF_REACH: "GROUND_PICKUP_OUT_OF_REACH",
  PICKUP_OTHER_SCENE: "GROUND_PICKUP_OUT_OF_REACH",
  PICKUP_POSITION_INVALID: "GROUND_PICKUP_STATE_INVALID",
  PICKUP_GRID_INVALID: "GROUND_PICKUP_STATE_INVALID",
  PICKUP_GRID_UNSUPPORTED: "GROUND_PICKUP_UNAVAILABLE"
});

function verdict(eligible, code, mode) {
  return Object.freeze({ eligible, code, mode });
}

// PK-QA-01: vigencia del registro de autorización. `status` ausente = vigente (registros previos);
// `revoked`/`revokedAt` → revocada; `superseded`/`supersededBy` → reemplazada; otro estado → inválido.
function currentnessCode(record, allowedStatus = "active") {
  if (record.status === "revoked" || record.revokedAt !== undefined && record.revokedAt !== null) {
    return "PICKUP_AUTHORIZATION_REVOKED";
  }
  if (record.status === "superseded" || isNonEmptyString(record.supersededBy)) return "PICKUP_AUTHORIZATION_SUPERSEDED";
  if (record.status !== undefined && record.status !== null && record.status !== allowedStatus) {
    return "PICKUP_AUTHORIZATION_STATUS_INVALID";
  }
  return null;
}

// PK-QA-01: vínculo exacto con el estado actual del Ground (revisión + fingerprint del registro de
// Authority suministrados por quien llama). Cualquier diferencia = autorización vencida.
function bindingCode(record, { revision, fingerprint }) {
  if (!isNonEmptyString(revision) || record.revision !== revision) return "PICKUP_AUTHORIZATION_REVISION_MISMATCH";
  if (record.fingerprint !== fingerprint) return "PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH";
  return null;
}

function gmRecordCode(record, { groundId, decision }) {
  const bound = isPlainObject(record)
    && record.groundId === groundId
    && record.decidedByGM === true
    && isNonEmptyString(record.decidedBy)
    && record.decision === decision;
  return bound ? null : "PICKUP_AUTHORIZATION_MISMATCH";
}

// PK-QA-01 R2: la huella declarada por quien llama debe ser la huella de identidad recalculada del
// registro vigente; si el snapshot cambió conservando groundId, nada anterior se reusa.
function currentFingerprintCode(record, fingerprint) {
  if (!isNonEmptyString(fingerprint)) return "PICKUP_FINGERPRINT_REQUIRED";
  return fingerprint === computeGroundIdentityFingerprint(record) ? null : "PICKUP_GROUND_FINGERPRINT_STALE";
}

// Evidencia (a): receipt `ground.drop` COMPLETADO (status "completed") de la Scene del Ground, con
// intención `intendedPickupEnabled === true`, versión 1.5.0, operación de creación, revisión y huella
// de identidad vigentes. El orden de comprobación conserva los códigos de PK-QA-01 R1.
function authorizationCode({ record, revision, fingerprint, policyEvidence, gmDecision }) {
  const { groundId, sceneId, provenance } = record;
  const current = { revision, fingerprint };
  if (isPlainObject(policyEvidence) && policyEvidence.policyVersion === MTROL_PICKUP_POLICY_VERSION) {
    if (policyEvidence.groundId !== groundId) return "PICKUP_AUTHORIZATION_MISMATCH";
    const fingerprintCode = currentFingerprintCode(record, fingerprint);
    if (fingerprintCode) return fingerprintCode;
    const stale = currentnessCode(policyEvidence, "completed") ?? bindingCode(policyEvidence, current);
    if (stale) return stale;
    // Procedencia: la evidencia de creación corresponde a la operación que creó este Ground.
    if (!isNonEmptyString(provenance?.operationId) || policyEvidence.provenanceOperationId !== provenance.operationId) {
      return "PICKUP_PROVENANCE_MISMATCH";
    }
    if (!isNonEmptyString(sceneId) || policyEvidence.sceneId !== sceneId) return "PICKUP_SCENE_MISMATCH";
    if (policyEvidence.intendedPickupEnabled !== true) return "PICKUP_INTENT_MISMATCH";
    if (policyEvidence.status !== "completed") return "PICKUP_EVIDENCE_INCOMPLETE";
    return null;
  }
  if (gmDecision === null || gmDecision === undefined) return "PICKUP_LEGACY_UNVERIFIED";
  const mismatch = gmRecordCode(gmDecision, { groundId, decision: MTROL_PICKUP_GM_DECISION_ENABLE });
  if (mismatch) return mismatch;
  return currentFingerprintCode(record, fingerprint) ?? currentnessCode(gmDecision) ?? bindingCode(gmDecision, current);
}

function viewerRole(viewer) {
  return viewer?.isGM === true ? "gm" : "player";
}

// PK-QA-02: jugador sólo REVEALED; GM REVEALED o HIDDEN (INVISIBLE nunca es recogible).
function isVisibleTo(record, role) {
  if (record.visibility === GROUND_VISIBILITY.REVEALED) return true;
  return role === "gm" && record.visibility === GROUND_VISIBILITY.HIDDEN;
}

function readPair(ground) {
  try {
    return detectGroundPairState(ground?.publicProjection ?? null, ground?.authorityRecord ?? null);
  } catch {
    return null;
  }
}

/**
 * Elegibilidad del pickup NORMAL (sin efectos). Actor OWNER (o viewer GM en nombre de cualquier
 * personaje), par Ground MATCHED, visible para el viewer (jugador: REVEALED; GM: REVEALED/HIDDEN),
 * ACTIVE, no pendiente, Q = 1, al alcance, `pickupEnabled` y autorización vigente vinculada a
 * groundId + revisión + fingerprint (V1-01, PK-QA-01). Especial: NO-GO → PICKUP_SPECIAL_NOT_AVAILABLE
 * (la clasificación detallada la da `classifyPickupModality`). El turno en combate lo decide la API de
 * turnos (bloqueada por TURN-01/02); no se evalúa aquí.
 * @returns {{ eligible: boolean, code: string|null, mode: string|null }}
 */
export function evaluatePickupEligibility({
  mode = "normal", actor, token, grid, ground, pending = false, policyEvidence = null, gmDecision = null,
  viewer = null
} = {}) {
  if (mode === "special") return verdict(false, "PICKUP_SPECIAL_NOT_AVAILABLE", "special");
  if (mode !== "normal") return verdict(false, "PICKUP_MODE_INVALID", null);
  const role = viewerRole(viewer);
  if (actor?.isOwner !== true && !(role === "gm" && actor)) return verdict(false, "PICKUP_NOT_OWNER", mode);

  const pair = readPair(ground);
  if (!pair) return verdict(false, "PICKUP_GROUND_INVALID", mode);
  if (pair.status !== "MATCHED") return verdict(false, "PICKUP_PAIR_NOT_MATCHED", mode);
  const record = ground.authorityRecord;
  if (!isVisibleTo(record, role)) return verdict(false, "PICKUP_NOT_VISIBLE", mode);
  if (record.lifecycle === GROUND_LIFECYCLE.PICKUP_PENDING) return verdict(false, "PICKUP_BUSY", mode);
  if (record.lifecycle !== GROUND_LIFECYCLE.ACTIVE) return verdict(false, "PICKUP_NOT_ACTIVE", mode);
  if (pending !== false) return verdict(false, "PICKUP_BUSY", mode);
  if (record.quantity !== 1) return verdict(false, "PICKUP_QUANTITY_UNSUPPORTED", mode);

  const proximity = isGroundWithinReach({ token, groundSceneId: record.sceneId, groundPosition: record.position, grid });
  if (!proximity.withinReach) return verdict(false, proximity.code, mode);

  // PK-QA-02 R2: `pickupEnabled === false` → modalidad `special` (solicitud al GM, NO-GO), sin crédito.
  if (record.pickupEnabled !== true) return verdict(false, "PICKUP_NOT_ENABLED", "special");
  const code = authorizationCode({
    record,
    revision: ground.revision ?? null,
    fingerprint: ground.fingerprint ?? null,
    policyEvidence,
    gmDecision
  });
  return code ? verdict(false, code, mode) : verdict(true, null, mode);
}

function specialAuthorizationVerdict(record, ground, specialAuthorization) {
  if (specialAuthorization === null || specialAuthorization === undefined) {
    return Object.freeze({ valid: false, code: "PICKUP_SPECIAL_AUTHORIZATION_REQUIRED", authorizationTx: null });
  }
  const mismatch = gmRecordCode(specialAuthorization, { groundId: record.groundId, decision: MTROL_PICKUP_GM_DECISION_SPECIAL })
    ?? (isNonEmptyString(specialAuthorization.authorizationTx) ? null : "PICKUP_AUTHORIZATION_MISMATCH");
  const fingerprint = ground.fingerprint ?? null;
  const code = mismatch
    ?? currentFingerprintCode(record, fingerprint)
    ?? currentnessCode(specialAuthorization)
    ?? bindingCode(specialAuthorization, { revision: ground.revision ?? null, fingerprint });
  return Object.freeze({
    valid: code === null,
    code,
    authorizationTx: code === null ? specialAuthorization.authorizationTx : null
  });
}

/**
 * PK-QA-02: clasificación explícita de la modalidad (sin efectos). La modalidad del Ground se deriva
 * de `pickupEnabled` (brief R3, opción A): `true` → `normal`, `false` → `special`. Devuelve la
 * modalidad, la solicitada, visibilidad para el viewer, si exige autorización GM, la verificación de
 * esa autorización (especial) y si es ejecutable. El especial NUNCA es ejecutable en esta versión
 * (NO-GO: PK-01 + ATTR) aunque la autorización sea válida. A un jugador no se le revela la modalidad
 * de un Ground que no puede ver.
 */
export function classifyPickupModality(input = {}) {
  const { mode = "normal", ground, viewer = null, specialAuthorization = null } = input;
  const role = viewerRole(viewer);
  const base = { requestedMode: MTROL_PICKUP_MODES.includes(mode) ? mode : null, viewerRole: role };
  const result = fields => Object.freeze({
    modality: null, visible: false, requiresGmAuthorization: false, authorization: null,
    executable: false, code: null, ...base, ...fields
  });
  if (!base.requestedMode) return result({ code: "PICKUP_MODE_INVALID" });
  const pair = readPair(ground);
  if (!pair) return result({ code: "PICKUP_GROUND_INVALID" });
  if (pair.status !== "MATCHED") return result({ code: "PICKUP_PAIR_NOT_MATCHED" });
  const record = ground.authorityRecord;
  if (!isVisibleTo(record, role)) return result({ code: "PICKUP_NOT_VISIBLE" });
  const modality = record.pickupEnabled === true ? "normal" : "special";

  if (modality === "normal") {
    if (mode === "special") return result({ modality, visible: true, code: "PICKUP_MODALITY_MISMATCH" });
    const eligibility = evaluatePickupEligibility(input);
    return result({ modality, visible: true, executable: eligibility.eligible, code: eligibility.code });
  }
  if (mode === "normal") {
    return result({ modality, visible: true, requiresGmAuthorization: true, code: "PICKUP_NOT_ENABLED" });
  }
  return result({
    modality,
    visible: true,
    requiresGmAuthorization: true,
    authorization: specialAuthorizationVerdict(record, ground, specialAuthorization),
    executable: false,
    code: "PICKUP_SPECIAL_NOT_AVAILABLE"
  });
}
