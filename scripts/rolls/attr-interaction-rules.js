// ATTR-INTERACTION-01 (puro): reglas de solicitudes de tirada de atributo pedidas por el GM.
//
// Módulo PURO: sin globals de Foundry, sin escrituras, sin red, sin evaluar dados, sin reloj ni azar.
// Funciones deterministas sobre datos planos; nunca mutan la entrada (devuelven un estado nuevo).
// NO está conectado a ningún flujo runtime (almacén `mtrol.attributeRequests`, comandos attr.*,
// tarjetas, motor de tiradas ni API de turnos): esa integración queda bloqueada por AT-01/02/03 y
// TURN-01/02 (QA Codex Wave 3 §6 y §9).
//
// Frontera AT-01 (contrato): `result` debe ser el resultado canónico del motor nativo, calculado o
// verificado bajo autoridad por quien llama; este módulo sólo exige la marca `source: "canonical"` y
// valida forma. Nunca debe alimentarse con el total/estado leídos de la tarjeta de chat.

import { MTROL_PROGRESSION_ATTRIBUTE_KEYS } from "../actors/progression-engine.js";

export const MTROL_ATTR_REQUEST_ATTRIBUTES = MTROL_PROGRESSION_ATTRIBUTE_KEYS;
export const MTROL_ATTR_REQUEST_KINDS = Object.freeze(["individual", "cooperative"]);
export const MTROL_ATTR_RESULT_STATES = Object.freeze(["normal", "critical", "fumble"]);
export const MTROL_ATTR_ATTEMPT_OUTCOMES = Object.freeze(["success", "failure", "fumble", "aborted", "rejected"]);
export const MTROL_ATTR_GM_ORIGIN = "gm";

const SPEC_FIELDS = Object.freeze(["kind", "description", "difficulty", "reactive", "participants", "turnPolicy", "origin", "turnOperationId"]);
const PARTICIPANT_FIELDS = Object.freeze(["actorUuid", "attribute"]);
const ATTRIBUTES = Object.freeze([...MTROL_ATTR_REQUEST_ATTRIBUTES]);
const KINDS = Object.freeze([...MTROL_ATTR_REQUEST_KINDS]);
const STATES = Object.freeze([...MTROL_ATTR_RESULT_STATES]);
const ATTEMPTS = Object.freeze([...MTROL_ATTR_ATTEMPT_OUTCOMES]);

const isPlainObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isNonEmptyString = value => typeof value === "string" && value !== "";
const isNonNegativeSafeInteger = value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const clone = value => structuredClone(value);

function specReject(code) {
  return Object.freeze({ ok: false, code, spec: null });
}

function validateParticipants(kind, participants) {
  if (!Array.isArray(participants) || participants.length === 0) return { code: "ATTR_PARTICIPANTS_INVALID" };
  if (kind === "individual" && participants.length !== 1) return { code: "ATTR_PARTICIPANTS_INVALID" };
  const seen = new Set();
  const out = [];
  for (const participant of participants) {
    if (!isPlainObject(participant) || !isNonEmptyString(participant.actorUuid)) return { code: "ATTR_PARTICIPANTS_INVALID" };
    if (Object.keys(participant).some(key => !PARTICIPANT_FIELDS.includes(key))) return { code: "ATTR_UNKNOWN_FIELD" };
    if (!ATTRIBUTES.includes(participant.attribute)) return { code: "ATTR_ATTRIBUTE_INVALID" };
    if (seen.has(participant.actorUuid)) return { code: "ATTR_PARTICIPANT_DUPLICATE" };
    seen.add(participant.actorUuid);
    out.push({ actorUuid: participant.actorUuid, attribute: participant.attribute });
  }
  return { code: null, participants: out };
}

function validateOrigin(origin, gmAuthorization) {
  if (origin === undefined) return { code: null, origin: { kind: MTROL_ATTR_GM_ORIGIN, ref: null } };
  if (!isPlainObject(origin) || !isNonEmptyString(origin.kind)) return { code: "ATTR_ORIGIN_INVALID" };
  const ref = origin.ref ?? null;
  if (ref !== null && typeof ref !== "string") return { code: "ATTR_ORIGIN_INVALID" };
  if (origin.kind === MTROL_ATTR_GM_ORIGIN) return { code: null, origin: { kind: origin.kind, ref } };
  // Interacción especial (dominio): exige decisión GM vinculada al mismo origen y referencia.
  if (gmAuthorization === undefined || gmAuthorization === null) return { code: "ATTR_SPECIAL_GM_AUTHORIZATION_REQUIRED" };
  const bound = isPlainObject(gmAuthorization)
    && gmAuthorization.decidedByGM === true
    && isNonEmptyString(gmAuthorization.decidedBy)
    && gmAuthorization.originKind === origin.kind
    && (gmAuthorization.originRef ?? null) === ref;
  if (!bound) return { code: "ATTR_SPECIAL_GM_AUTHORIZATION_MISMATCH" };
  return { code: null, origin: { kind: origin.kind, ref } };
}

/**
 * Valida y normaliza la especificación de una solicitud.
 * @param {object} spec  { kind, description?, difficulty, reactive?, participants, turnPolicy?, origin?, turnOperationId? }
 * @param {object} context { isGM, combatActive, gmAuthorization? } (hechos aportados por quien llama)
 * @returns {{ ok: boolean, code: string|null, spec: object|null }}
 */
export function validateAttributeRequestSpec(spec, context = {}) {
  if (!isPlainObject(spec)) return specReject("ATTR_SPEC_INVALID");
  if (context?.isGM !== true) return specReject("ATTR_GM_REQUIRED");
  if (Object.keys(spec).some(key => !SPEC_FIELDS.includes(key))) return specReject("ATTR_UNKNOWN_FIELD");
  if (!KINDS.includes(spec.kind)) return specReject("ATTR_KIND_INVALID");
  const participants = validateParticipants(spec.kind, spec.participants);
  if (participants.code) return specReject(participants.code);
  if (!isNonNegativeSafeInteger(spec.difficulty)) return specReject("ATTR_DIFFICULTY_INVALID");
  const reactive = spec.reactive ?? false;
  if (typeof reactive !== "boolean") return specReject("ATTR_REACTIVE_INVALID");
  let consumesTurn = !reactive && context.combatActive === true;
  if (spec.turnPolicy !== undefined) {
    const policy = spec.turnPolicy;
    if (!isPlainObject(policy) || typeof policy.consumesTurn !== "boolean"
      || Object.keys(policy).some(key => key !== "consumesTurn")) return specReject("ATTR_TURN_POLICY_INVALID");
    if (reactive && policy.consumesTurn) return specReject("ATTR_TURN_POLICY_INVALID");
    consumesTurn = policy.consumesTurn;
  }
  const description = spec.description ?? "";
  if (typeof description !== "string") return specReject("ATTR_SPEC_INVALID");
  const turnOperationId = spec.turnOperationId ?? null;
  if (turnOperationId !== null && !isNonEmptyString(turnOperationId)) return specReject("ATTR_SPEC_INVALID");
  const origin = validateOrigin(spec.origin, context.gmAuthorization);
  if (origin.code) return specReject(origin.code);
  return Object.freeze({
    ok: true,
    code: null,
    spec: {
      kind: spec.kind,
      description,
      difficulty: spec.difficulty,
      reactive,
      turnPolicy: { consumesTurn },
      origin: origin.origin,
      turnOperationId,
      participants: participants.participants
    }
  });
}

/**
 * Estado inicial (schemaVersion 1) a partir de una spec ya validada. Identidad y tiempo inyectados.
 * Sin `expiry`: no hay caducidad por ronda (DEC-04).
 */
export function createAttributeRequestState(validSpec, { requestId, createdBy = null, createdAt = null } = {}) {
  if (!isNonEmptyString(requestId)) throw new TypeError("ATTR_REQUEST_ID_INVALID");
  const participants = {};
  validSpec.participants.forEach((participant, index) => {
    participants[`p${index}`] = { ...participant, status: "pending", attemptId: null, result: null };
  });
  return {
    schemaVersion: 1,
    requestId,
    kind: validSpec.kind,
    status: "open",
    description: validSpec.description,
    difficulty: validSpec.difficulty,
    reactive: validSpec.reactive,
    turnPolicy: { ...validSpec.turnPolicy },
    origin: { ...validSpec.origin },
    turnOperationId: validSpec.turnOperationId,
    createdBy,
    createdAt,
    revision: 1,
    participants,
    outcome: null
  };
}

/** Éxito individual: no pifia y total ≥ dificultad. El crítico usa el total canónico. */
export function isIndividualSuccess(result, difficulty) {
  return Boolean(result) && result.state !== "fumble" && result.total >= difficulty;
}

/** Suma de contribuciones registradas (pifia y ausente aportan 0). */
export function sumCooperativeContributions(request) {
  return Object.values(request?.participants ?? {})
    .reduce((sum, participant) => sum + (participant.result?.contribution ?? 0), 0);
}

function contributionReject(code) {
  return Object.freeze({ ok: false, code, request: null, resolved: false });
}

function validateResult(result) {
  if (!isPlainObject(result)) return "ATTR_RESULT_INVALID";
  if (result.source !== "canonical") return "ATTR_RESULT_NOT_CANONICAL";
  if (!isNonNegativeSafeInteger(result.total) || !STATES.includes(result.state)) return "ATTR_RESULT_INVALID";
  return null;
}

function markRemainingAbsent(request) {
  for (const participant of Object.values(request.participants)) {
    if (participant.status === "pending" || participant.status === "rolling") {
      participant.status = "absent";
      participant.result = null;
    }
  }
}

/**
 * Registra la contribución de un participante y evalúa la resolución automática.
 * Una contribución por participante (ATTR_CONTRIBUTION_DUPLICATE); solicitud no abierta → ATTR_REQUEST_CLOSED.
 * @returns {{ ok, code, request: object|null, resolved: boolean }}
 */
export function applyAttributeContribution(request, { participantKey, attemptId, result } = {}) {
  if (!isPlainObject(request) || !isPlainObject(request.participants)) return contributionReject("ATTR_REQUEST_INVALID");
  if (request.status !== "open") return contributionReject("ATTR_REQUEST_CLOSED");
  if (!isNonEmptyString(attemptId)) return contributionReject("ATTR_ATTEMPT_INVALID");
  if (!Object.hasOwn(request.participants, participantKey)) return contributionReject("ATTR_PARTICIPANT_UNKNOWN");
  const current = request.participants[participantKey];
  if (current.status === "rolled" || current.status === "void") return contributionReject("ATTR_CONTRIBUTION_DUPLICATE");
  if (current.status === "absent") return contributionReject("ATTR_REQUEST_CLOSED");
  const resultCode = validateResult(result);
  if (resultCode) return contributionReject(resultCode);

  const next = clone(request);
  const fumble = result.state === "fumble";
  const participant = next.participants[participantKey];
  participant.status = fumble ? "void" : "rolled";
  participant.attemptId = attemptId;
  participant.result = { total: result.total, state: result.state, contribution: fumble ? 0 : result.total };
  next.revision = (Number.isSafeInteger(request.revision) ? request.revision : 0) + 1;

  let resolved = false;
  if (next.kind === "individual") {
    resolved = true;
    next.outcome = {
      success: isIndividualSuccess(result, next.difficulty),
      value: participant.result.contribution,
      difficulty: next.difficulty,
      resolvedBy: "auto",
      cancelled: false
    };
  } else {
    const sum = sumCooperativeContributions(next);
    if (sum >= next.difficulty) {
      resolved = true;
      markRemainingAbsent(next);
      next.outcome = { success: true, value: sum, difficulty: next.difficulty, resolvedBy: "auto", cancelled: false };
    }
    // Sin alcanzar el objetivo: sigue abierta aunque todos hayan tirado (cierre sólo por GM).
  }
  if (resolved) next.status = "resolved";
  return Object.freeze({ ok: true, code: null, request: next, resolved });
}

/**
 * Cierre manual del GM. `resolve`: pendientes → absent (0) y resultado con lo registrado.
 * `cancel`: terminal sin éxito (outcome.cancelled = true).
 */
export function closeAttributeRequest(request, { mode, isGM } = {}) {
  if (isGM !== true) return contributionReject("ATTR_GM_REQUIRED");
  if (!isPlainObject(request) || !isPlainObject(request.participants)) return contributionReject("ATTR_REQUEST_INVALID");
  if (request.status !== "open") return contributionReject("ATTR_REQUEST_CLOSED");
  if (mode !== "resolve" && mode !== "cancel") return contributionReject("ATTR_CLOSE_MODE_INVALID");
  const next = clone(request);
  markRemainingAbsent(next);
  const value = sumCooperativeContributions(next);
  const cancelled = mode === "cancel";
  let success = false;
  if (!cancelled) {
    if (next.kind === "individual") {
      const only = Object.values(next.participants)[0];
      success = Boolean(only?.result) && isIndividualSuccess(only.result, next.difficulty);
    } else {
      success = value >= next.difficulty;
    }
  }
  next.status = cancelled ? "cancelled" : "resolved";
  next.revision = (Number.isSafeInteger(request.revision) ? request.revision : 0) + 1;
  next.outcome = { success, value, difficulty: next.difficulty, resolvedBy: "manual", cancelled };
  return Object.freeze({ ok: true, code: null, request: next, resolved: true });
}

/**
 * Decisión de consumo de turno de un intento (no ejecuta nada; la API de turnos queda bloqueada por
 * TURN-01/02). Configurada → consume con éxito, fracaso o pifia (DEC-02). Abort/rechazo → release.
 * Reactiva o fuera de combate → no aplica.
 * @returns {{ applicable: boolean, action: "commit"|"release"|"none", reasonCode: string|null }}
 */
export function decideTurnConsumption(request, { attemptOutcome, inCombat } = {}) {
  const decision = (applicable, action, reasonCode) => Object.freeze({ applicable, action, reasonCode });
  if (!ATTEMPTS.includes(attemptOutcome)) return decision(false, "none", "ATTR_TURN_ATTEMPT_INVALID");
  if (request?.reactive === true) return decision(false, "none", "ATTR_TURN_REACTIVE_EXEMPT");
  if (inCombat !== true) return decision(false, "none", "ATTR_TURN_OUT_OF_COMBAT");
  if (attemptOutcome === "aborted" || attemptOutcome === "rejected") return decision(true, "release", "ATTR_TURN_NO_ROLL");
  if (request?.turnPolicy?.consumesTurn === true) return decision(true, "commit", null);
  return decision(true, "release", "ATTR_TURN_POLICY_NO_CONSUME");
}
