import { encodeReceiptKey, getReceiptFromRuntime } from "../runtime/receipt-store.js";

// FG-H12 — Intento durable de respuesta de oposición.
//
// Una oposición admite un único intento de respuesta abierto. El intento se
// persiste antes del débito y de los dados, y sobrevive a una recarga o a un
// relevo de Primary GM. Este módulo es puro: opera sobre el runtime persistido
// (o su draft) y nunca debita, tira ni toca Actores.
//
// La ausencia de evidencia no prueba que el escritor anterior se haya detenido:
// ningún intento interrumpido se libera solo. Sale de revisión únicamente por
// una decisión del Primary GM, que queda en `responseDecisions`.

export const RESPONSE_ACTIVATION_COMMAND = "opposition.response-activation";

export const RESPONSE_CLASSES = Object.freeze({
  NO_EFFECTS: "NO_EFFECTS",
  DEBIT_AMBIGUOUS: "DEBIT_AMBIGUOUS",
  DEBITED_NOT_ROLLED: "DEBITED_NOT_ROLLED",
  ROLL_AMBIGUOUS: "ROLL_AMBIGUOUS",
  ROLL_DURABLE: "ROLL_DURABLE",
  RESOLUTION_AMBIGUOUS: "RESOLUTION_AMBIGUOUS",
  RESOLVED_DURABLE: "RESOLVED_DURABLE"
});

export const RESPONSE_DECISIONS = Object.freeze({
  RESUME: "resume",
  REROLL: "reroll",
  CANCEL: "cancel"
});

const ALLOWED_DECISIONS = Object.freeze({
  NO_EFFECTS: ["resume", "cancel"],
  DEBIT_AMBIGUOUS: ["resume", "cancel"],
  DEBITED_NOT_ROLLED: ["resume", "cancel"],
  ROLL_AMBIGUOUS: ["reroll", "cancel"],
  ROLL_DURABLE: ["resume", "cancel"],
  RESOLUTION_AMBIGUOUS: ["cancel"],
  RESOLVED_DURABLE: ["resume"]
});

const MP_DECISIONS = Object.freeze(["debited", "not-debited"]);

function clone(value) {
  if (globalThis.foundry?.utils?.deepClone) return foundry.utils.deepClone(value);
  return value === undefined ? undefined : structuredClone(value);
}

export function responseAttemptError(message, reasonCode, details = {}) {
  return Object.assign(new Error(message), { reasonCode, ...details });
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isClosedReceipt(receipt) {
  return receipt?.status === "completed" || (receipt?.status === "failed" &&
    ["no-effects", "rolled-back"].includes(receipt.failureSafety));
}

function hasValidRoll(roll) {
  return isObject(roll) && roll.total != null && Number.isFinite(Number(roll.total));
}

// Foundry combina los objetos de un flag: un campo omitido conservaría el valor
// de la generación anterior. Por eso todos los campos se escriben siempre.
function buildAttempt(fields = {}) {
  return {
    attemptId: fields.attemptId ?? null,
    generation: Number(fields.generation ?? 1),
    state: fields.state ?? "open",
    itemId: fields.itemId ?? null,
    selectedCapability: fields.selectedCapability ?? null,
    mode: fields.mode ?? null,
    specialContext: clone(fields.specialContext ?? null),
    costTransactionId: fields.costTransactionId ?? null,
    paid: fields.paid === true,
    durableRoll: clone(fields.durableRoll ?? null),
    useFinalized: fields.useFinalized === true,
    executorUserId: fields.executorUserId ?? null,
    requestedByUserId: fields.requestedByUserId ?? null,
    openedAt: fields.openedAt ?? null,
    previousAttemptId: fields.previousAttemptId ?? null
  };
}

function openActivationReceipts(pending, runtime) {
  return Object.values(runtime?.receipts ?? {}).filter(receipt =>
    receipt?.command === RESPONSE_ACTIVATION_COMMAND &&
    receipt.pendingActionId === pending?.id &&
    !isClosedReceipt(receipt));
}

function lastDecision(pending) {
  return Object.values(pending?.responseDecisions ?? {})
    .filter(isObject)
    .sort((a, b) => Number(b.generation) - Number(a.generation))[0] ?? null;
}

/**
 * Intento que impide responder de nuevo, o null. Incluye oposiciones legacy: sin
 * `responseAttempt`, un recibo de respuesta sin terminar equivale a uno abierto.
 */
export function getOpenResponseAttempt(pending, runtime, { exceptAttemptId = null } = {}) {
  if (!pending?.id) return null;
  const decided = Number(lastDecision(pending)?.generation ?? 0);
  const attempt = isObject(pending.responseAttempt) ? pending.responseAttempt : null;
  const orphans = openActivationReceipts(pending, runtime)
    .filter(receipt => receipt.transactionId !== exceptAttemptId);

  if (attempt && attempt.state === "open" && attempt.attemptId !== exceptAttemptId &&
      pending.status !== "cancelled") {
    const receipt = getReceiptFromRuntime(runtime, attempt.attemptId);
    if (Number(attempt.generation) <= decided) {
      // Un escritor tardío repuso una generación ya cerrada por el GM.
      return buildAttempt({ ...attempt, generation: decided + 1, state: "open" });
    }
    if (!(receipt?.status === "completed" && !receipt.resolution)) return buildAttempt(attempt);
  }
  if (!orphans.length) return null;
  const receipt = orphans.find(entry => entry.transactionId === attempt?.attemptId) ?? orphans[0];
  return buildAttempt({
    ...(attempt?.state === "authorized" ? attempt : {}),
    attemptId: receipt.transactionId,
    generation: attempt?.state === "authorized" ? attempt.generation : decided + 1,
    state: "open",
    itemId: receipt.itemId ?? attempt?.itemId ?? null,
    selectedCapability: attempt?.selectedCapability ?? pending.responseDeclaration?.selectedCapability ?? null,
    mode: attempt?.mode ?? pending.responseDeclaration?.mode ?? null,
    executorUserId: null
  });
}

/** Autorización vigente del GM para retomar la respuesta, o null. */
export function getAuthorizedResponseAttempt(pending) {
  const attempt = pending?.responseAttempt;
  return isObject(attempt) && attempt.state === "authorized" &&
    Number(attempt.generation) > Number(lastDecision(pending)?.generation ?? 0) ? attempt : null;
}

function costTransactionIdOf(attempt, receipt) {
  return attempt?.costTransactionId ??
    receipt?.checkpoints?.["response-cost"]?.costTransactionId ??
    receipt?.checkpoints?.["response-write-intent"]?.costTransactionId ??
    (attempt?.attemptId ? `${attempt.attemptId}:mp` : null);
}

function costEvidence(runtime, transactionId) {
  const receipt = getReceiptFromRuntime(runtime, transactionId);
  if (!receipt) return "absent";
  if (receipt.status === "completed" || receipt.checkpoints?.["resource-applied"] ||
      (receipt.status === "applied" && receipt.result != null)) return "debited";
  if (isClosedReceipt(receipt)) return "not-debited";
  // mp-cost persiste `resource-write-intent` antes de escribir el Actor.
  if (["processing", "prepared", "applying", "recovery-required"].includes(receipt.status) &&
      !receipt.checkpoints?.["resource-write-intent"]) return "not-debited";
  return "ambiguous";
}

function rollEvidence(attempt, receipt) {
  const checkpoints = receipt?.checkpoints;
  if (hasValidRoll(attempt.durableRoll)) return { state: "durable", roll: attempt.durableRoll };
  if (hasValidRoll(receipt?.lateEvidence?.roll)) return { state: "durable", roll: receipt.lateEvidence.roll };
  if (!receipt || (checkpoints != null && !isObject(checkpoints))) return { state: "ambiguous", roll: null };
  if (checkpoints?.["response-roll"]) {
    const roll = checkpoints["response-roll"].roll;
    return hasValidRoll(roll) ? { state: "durable", roll } : { state: "ambiguous", roll: null };
  }
  return { state: checkpoints?.["response-roll-intent"] ? "ambiguous" : "none", roll: null };
}

/**
 * El débito se registra en el combate visible al responder, que puede no ser el
 * de la oposición. En ese caso no se puede retomar con seguridad.
 */
export function hasExternalCost(pending, runtime, otherRuntimes = []) {
  const costId = classifyResponseAttempt(pending, runtime)?.costTransactionId;
  if (!costId || getReceiptFromRuntime(runtime, costId)) return false;
  return otherRuntimes.some(other => getReceiptFromRuntime(other, costId));
}

/** Clasificación por evidencia durable. Sin efectos y repetible. */
export function classifyResponseAttempt(pending, runtime, { externalCost = false } = {}) {
  const attempt = getOpenResponseAttempt(pending, runtime);
  if (!attempt) return null;
  const receipt = getReceiptFromRuntime(runtime, attempt.attemptId);
  const costTransactionId = costTransactionIdOf(attempt, receipt);
  const receipts = openActivationReceipts(pending, runtime);
  const extraCosts = receipts
    .filter(entry => entry.transactionId !== attempt.attemptId)
    .map(entry => costTransactionIdOf({ attemptId: entry.transactionId }, entry));
  const roll = rollEvidence(attempt, receipt);
  const cost = costEvidence(runtime, costTransactionId);
  let mp = cost === "absent" ? "not-debited" : cost;
  // Se tiró, o se iba a tirar, sin un débito visible: evidencia contradictoria.
  if (mp === "not-debited" && receipt?.checkpoints?.["response-roll-intent"]) mp = "ambiguous";
  if (attempt.paid && mp !== "debited") mp = "ambiguous";

  let classification;
  if (pending.result && pending.resolvedAt) classification = RESPONSE_CLASSES.RESOLVED_DURABLE;
  else if (pending.defenderRoll) classification = RESPONSE_CLASSES.RESOLUTION_AMBIGUOUS;
  else if (roll.state === "ambiguous") classification = RESPONSE_CLASSES.ROLL_AMBIGUOUS;
  else if (roll.state === "durable") classification = RESPONSE_CLASSES.ROLL_DURABLE;
  else if (mp === "ambiguous") classification = RESPONSE_CLASSES.DEBIT_AMBIGUOUS;
  else classification = mp === "debited" ? RESPONSE_CLASSES.DEBITED_NOT_ROLLED : RESPONSE_CLASSES.NO_EFFECTS;

  // Varios intentos abiertos (posible antes de esta corrección) o un débito
  // registrado en otro combate: no hay un único intento que retomar.
  const cancelOnly = receipts.length > 1 || externalCost;
  return {
    attempt,
    classification,
    mp,
    roll,
    costTransactionId,
    extraCosts,
    externalCost,
    allowed: cancelOnly && classification !== RESPONSE_CLASSES.RESOLVED_DURABLE
      ? [RESPONSE_DECISIONS.CANCEL]
      : [...ALLOWED_DECISIONS[classification]],
    // La operación interrumpida marca su propio recibo con el error al detenerse.
    halted: Boolean(receipt?.lateEvidence) ||
      (Boolean(receipt?.error) && !["processing", "prepared", "applying"].includes(receipt.status)),
    useFinalized: attempt.useFinalized || Boolean(receipt?.checkpoints?.["response-roll"]),
    recordedCost: receipt?.checkpoints?.["response-write-intent"]?.cost ?? null,
    lateSeen: Boolean(receipt?.lateEvidence)
  };
}

/**
 * ¿Consta que quien ejecutaba el intento se detuvo? Sólo si dejó su propia marca
 * o si era este mismo usuario, que ya no tiene la operación en curso. Un GM
 * desconectado no alcanza: puede reconectar y terminar una escritura.
 */
export function isPreviousExecutorStopped(review, currentUserId) {
  return review.halted ||
    Boolean(review.attempt.executorUserId && review.attempt.executorUserId === currentUserId);
}

function nextTimestamp(pending, now) {
  return Math.max(now, Number(pending.updatedAt ?? 0) + 1);
}

/** Deja la oposición en revisión. Repetirla sobre el mismo estado no cambia nada. */
export function markResponseReview(pending, runtime, {
  reason = "response-attempt-interrupted", currentUserId = null, now = Date.now(), externalCost = false
} = {}) {
  const review = classifyResponseAttempt(pending, runtime, { externalCost });
  if (!review) return null;
  const summary = {
    classification: review.classification,
    generation: review.attempt.generation,
    mp: review.mp,
    allowed: review.allowed,
    needsMpDecision: needsMpDecision(review, runtime),
    needsStopConfirmation: !isPreviousExecutorStopped(review, currentUserId),
    executorUserId: review.attempt.executorUserId
  };
  if (pending.status !== "recovery-required" ||
      JSON.stringify(pending.responseReview) !== JSON.stringify(summary)) {
    if (pending.status !== "recovery-required") pending.recoveryReason = reason;
    pending.status = "recovery-required";
    pending.responseReview = summary;
    pending.updatedAt = nextTimestamp(pending, now);
  }
  return review;
}

function ambiguousCosts(review, runtime) {
  if (review.externalCost) return [];
  return [
    ...(review.mp === "ambiguous" ? [review.costTransactionId] : []),
    ...review.extraCosts.filter(id => costEvidence(runtime, id) === "ambiguous")
  ];
}

function needsMpDecision(review, runtime) {
  return review.classification !== RESPONSE_CLASSES.RESOLVED_DURABLE &&
    ambiguousCosts(review, runtime).length > 0;
}

/**
 * Evidencia aparecida después de que el GM cerró un intento. Devuelve la
 * decisión afectada, o null.
 */
export function findLateEvidence(pending, runtime) {
  return Object.values(pending?.responseDecisions ?? {}).filter(isObject).find(entry => {
    if (entry.outcome !== "authorized" || entry.lateHandled) return false;
    const receipt = getReceiptFromRuntime(runtime, entry.attemptId);
    if (receipt?.lateEvidence && !entry.lateSeen) return true;
    if (entry.roll === "none" && (receipt?.checkpoints?.["response-roll-intent"] ||
        receipt?.checkpoints?.["response-roll"])) return true;
    return entry.mp === "not-debited" &&
      ["debited", "ambiguous"].includes(costEvidence(runtime, entry.costTransactionId));
  }) ?? null;
}

/** Vuelve a revisión una autorización aún no usada, con la evidencia nueva. */
export function reopenForLateEvidence(pending, runtime, options = {}) {
  const authorized = getAuthorizedResponseAttempt(pending);
  const late = authorized ? findLateEvidence(pending, runtime) : null;
  if (!late) return null;
  const receipt = getReceiptFromRuntime(runtime, late.attemptId);
  const roll = receipt?.lateEvidence?.roll ?? receipt?.checkpoints?.["response-roll"]?.roll ?? null;
  late.lateHandled = true;
  pending.responseAttempt = buildAttempt({
    ...authorized,
    attemptId: late.attemptId,
    state: "open",
    costTransactionId: late.costTransactionId,
    paid: false,
    durableRoll: hasValidRoll(roll) ? roll : authorized.durableRoll,
    executorUserId: late.executorUserId
  });
  return markResponseReview(pending, runtime, { ...options, reason: "response-late-writer" });
}

/**
 * Abre el intento dentro de la misma escritura que comprueba que no hay otro.
 * Debe ejecutarse antes de cualquier efecto.
 */
export function openResponseAttempt(draft, pendingActionId, fields, { now = Date.now() } = {}) {
  const pending = draft?.pendingActions?.[pendingActionId];
  if (!pending || pending.status !== "waiting-defense") {
    throw responseAttemptError("La oposición ya no admite respuestas.", "OPPOSITION_NOT_WAITING");
  }
  if (getOpenResponseAttempt(pending, draft, { exceptAttemptId: fields.attemptId }) || findLateEvidence(pending, draft)) {
    throw responseAttemptError("Ya hay una respuesta en curso o en revisión.", "RESPONSE_ATTEMPT_OPEN");
  }
  const authorized = getAuthorizedResponseAttempt(pending);
  const decided = Number(lastDecision(pending)?.generation ?? 0);
  pending.responseAttempt = buildAttempt({
    ...fields,
    generation: authorized?.generation ?? decided + 1,
    state: "open",
    openedAt: now,
    paid: authorized?.paid === true,
    durableRoll: authorized?.durableRoll ?? fields.durableRoll ?? null,
    useFinalized: authorized?.useFinalized === true,
    previousAttemptId: authorized?.previousAttemptId ?? null
  });
  pending.updatedAt = nextTimestamp(pending, now);
  return clone(pending.responseAttempt);
}

/** Con una respuesta autorizada, sólo procede la misma habilidad, capacidad y modo. */
export function assertAuthorizedResponse(pending, { itemId, selectedCapability = null, mode = null } = {}) {
  const attempt = getAuthorizedResponseAttempt(pending);
  if (!attempt) return null;
  const capability = selectedCapability == null ? null : String(selectedCapability).toUpperCase();
  if (attempt.itemId !== itemId ||
      (capability && attempt.selectedCapability && capability !== attempt.selectedCapability) ||
      (mode && attempt.mode && mode !== attempt.mode)) {
    throw responseAttemptError("El GM autorizó retomar otra respuesta: usá la misma habilidad y capacidad.",
      "RESPONSE_ATTEMPT_MISMATCH");
  }
  return attempt;
}

export function ownsResponseAttempt(pending, attemptId) {
  return Boolean(attemptId) && pending?.responseAttempt?.attemptId === attemptId &&
    pending.responseAttempt.state === "open" &&
    Number(pending.responseAttempt.generation) > Number(lastDecision(pending)?.generation ?? 0) &&
    pending.status !== "cancelled";
}

function closeCostReceipt(draft, transactionId, { debited, source, userId, now, pendingActionId, fallbackCost }) {
  const receipt = getReceiptFromRuntime(draft, transactionId);
  if (!receipt || isClosedReceipt(receipt)) {
    if (receipt || !debited) return;
    // El GM confirmó un débito cuyo recibo no llegó a persistirse.
    draft.receipts[encodeReceiptKey(transactionId)] = {
      receiptSchemaVersion: 1, kind: "full", transactionId, command: "resource.mp-cost",
      pendingActionId: null, status: "completed", createdAt: now, updatedAt: now, completedAt: now,
      result: { ...clone(fallbackCost ?? {}), exito: true, transactionId, origin: "mp-cost" }, error: null,
      resolution: { source, decidedByUserId: userId, decidedAt: now, pendingActionId, previousStatus: null }
    };
    return;
  }
  receipt.resolution = { source, decidedByUserId: userId, decidedAt: now, pendingActionId, previousStatus: receipt.status };
  receipt.updatedAt = now;
  if (debited) {
    receipt.status = "completed";
    receipt.completedAt = now;
    receipt.failureSafety = null;
    receipt.result = receipt.checkpoints?.["resource-applied"]
      ? { ...clone(receipt.checkpoints["resource-applied"]), exito: true, transactionId, origin: "mp-cost" }
      : receipt.result?.costoTotal != null
        ? receipt.result
        : { ...clone(fallbackCost ?? {}), exito: true, transactionId, origin: "mp-cost" };
  } else {
    receipt.status = "failed";
    receipt.failedAt = now;
    receipt.failureSafety = "no-effects";
    receipt.result = { ok: false, transactionId, status: "failed", changed: false, result: null, reasonCode: "TRANSACTION_FAILED" };
  }
}

function blockingResourceReceipt(draft, actorUuid, ownIds) {
  return Object.values(draft.receipts ?? {}).find(receipt =>
    /^resource\./.test(String(receipt?.command ?? "")) && receipt.actorUuid === actorUuid &&
    !isClosedReceipt(receipt) && !ownIds.includes(receipt.transactionId)) ?? null;
}

/**
 * Aplica la decisión del Primary GM en una sola escritura: diario, recibos,
 * intento y oposición cambian juntos. No debita, no reembolsa y no tira.
 */
export function applyResponseDecision(draft, pendingActionId, {
  decision, mpDecision = null, generation = null, previousAuthorityStopped = false,
  reason = null, userId, inFlight = false, externalCost = false, fallbackCost = null, now = Date.now()
} = {}) {
  const pending = draft?.pendingActions?.[pendingActionId];
  if (!pending) throw responseAttemptError("No existe la oposición.", "NO_PENDING_ACTION");
  if (!Object.values(RESPONSE_DECISIONS).includes(decision)) {
    throw responseAttemptError("Decisión inválida: usar resume, reroll o cancel.", "RESPONSE_DECISION_INVALID");
  }
  if (mpDecision != null && !MP_DECISIONS.includes(mpDecision)) {
    throw responseAttemptError("Decisión MP inválida: usar debited o not-debited.", "RESPONSE_DECISION_INVALID");
  }

  const review = classifyResponseAttempt(pending, draft, { externalCost });
  const previous = generation != null
    ? pending.responseDecisions?.[`g${generation}`] ?? null
    : review ? null : lastDecision(pending);
  if (previous) {
    if (previous.decision !== decision || (mpDecision && previous.mpDecision !== mpDecision)) {
      throw responseAttemptError("Ya hay otra decisión registrada para esta respuesta.", "RESPONSE_DECISION_CONFLICT");
    }
    return { replayed: true, decision: clone(previous), pending };
  }
  if (!review) throw responseAttemptError("La respuesta no está en revisión.", "RESPONSE_NOT_IN_REVIEW");
  if (generation != null && Number(generation) !== review.attempt.generation) {
    throw responseAttemptError("La respuesta cambió; revisá la tarjeta actual.", "RESPONSE_DECISION_CONFLICT");
  }
  if (inFlight) {
    throw responseAttemptError("La respuesta todavía se está ejecutando.", "RESPONSE_ATTEMPT_RUNNING");
  }
  if (!review.allowed.includes(decision)) {
    throw responseAttemptError(`La decisión ${decision} no corresponde a una respuesta ${review.classification}.`,
      "RESPONSE_DECISION_NOT_ALLOWED", { classification: review.classification });
  }
  const stopped = isPreviousExecutorStopped(review, userId);
  if (!stopped && previousAuthorityStopped !== true) {
    throw responseAttemptError("No consta que el GM anterior haya dejado de ejecutar esta respuesta. Confirmalo antes de decidir.",
      "RESPONSE_PREVIOUS_AUTHORITY_ACTIVE", { executorUserId: review.attempt.executorUserId });
  }
  const resolved = review.classification === RESPONSE_CLASSES.RESOLVED_DURABLE;
  const ambiguous = resolved ? [] : ambiguousCosts(review, draft);
  if (ambiguous.length > 1) {
    throw responseAttemptError("Hay más de un débito sin confirmar; revisá los recibos.", "RESPONSE_MP_MULTIPLE_AMBIGUOUS");
  }
  if (ambiguous.length && !mpDecision) {
    throw responseAttemptError("Indicá si el MP de la respuesta se cobró.", "RESPONSE_MP_DECISION_REQUIRED");
  }
  const rollsDice = decision !== RESPONSE_DECISIONS.CANCEL &&
    ![RESPONSE_CLASSES.ROLL_DURABLE, RESPONSE_CLASSES.RESOLVED_DURABLE].includes(review.classification);
  const ownCosts = [review.costTransactionId, ...review.extraCosts];
  const blocker = rollsDice ? blockingResourceReceipt(draft, pending.targetActorUuid, ownCosts) : null;
  if (blocker) {
    throw responseAttemptError("El personaje tiene otro recurso sin confirmar; resolvelo o cancelá la oposición.",
      "RESPONSE_RESOURCE_UNRESOLVED", { transactionId: blocker.transactionId });
  }

  const at = nextTimestamp(pending, now);
  const isDebited = (id, evidence) => ambiguous.includes(id) ? mpDecision === "debited" : evidence === "debited";
  const debited = isDebited(review.costTransactionId, review.mp);
  const outcome = decision === RESPONSE_DECISIONS.CANCEL ? "cancelled" : resolved ? "confirmed" : "authorized";
  const entry = {
    generation: review.attempt.generation,
    decision,
    mpDecision: ambiguous.length ? mpDecision : null,
    outcome,
    classification: review.classification,
    attemptId: review.attempt.attemptId,
    costTransactionId: review.costTransactionId,
    mp: debited ? "debited" : "not-debited",
    roll: review.roll.state,
    executorUserId: review.attempt.executorUserId,
    previousAuthorityStopped: stopped ? "evidence" : "gm-confirmed",
    decidedByUserId: userId,
    decidedAt: now,
    reason,
    lateSeen: review.lateSeen,
    lateHandled: false
  };
  pending.responseDecisions ??= {};
  pending.responseDecisions[`g${entry.generation}`] = entry;

  if (!resolved && !externalCost) {
    for (const [id, evidence] of [[review.costTransactionId, review.mp],
      ...review.extraCosts.map(id => [id, costEvidence(draft, id)])]) {
      closeCostReceipt(draft, id, {
        debited: isDebited(id, evidence), source: ambiguous.includes(id) ? "gm-decision" : "durable-evidence",
        userId, now, pendingActionId, fallbackCost: review.recordedCost ?? fallbackCost
      });
    }
  }
  pending.responseReview = null;
  pending.recoveryReason = null;
  pending.updatedAt = at;
  if (outcome === "authorized") {
    pending.status = "waiting-defense";
    pending.responseAttempt = buildAttempt({
      ...review.attempt,
      attemptId: null,
      generation: entry.generation + 1,
      state: "authorized",
      costTransactionId: debited ? review.costTransactionId : null,
      paid: debited,
      durableRoll: review.roll.roll,
      useFinalized: review.useFinalized,
      executorUserId: null,
      openedAt: null,
      previousAttemptId: review.attempt.attemptId
    });
  } else {
    pending.responseAttempt = buildAttempt({ ...review.attempt, state: "closed" });
    pending.status = outcome === "cancelled" ? "cancelled" : "resolved";
    if (outcome === "cancelled") {
      pending.cancelledAt = now;
      pending.cancellationReason = "gm-response-closed";
      pending.cancelTransactionId = `opposition.response-decision:${pendingActionId}:g${entry.generation}`;
    }
  }
  for (const receipt of openActivationReceipts(pending, draft)) {
    receipt.resolution = { source: "gm-decision", decision, outcome, decidedByUserId: userId, decidedAt: now, previousStatus: receipt.status };
    receipt.status = "completed";
    receipt.completedAt = now;
    receipt.updatedAt = now;
    receipt.result = resolved
      ? { pendingAction: clone(pending), resolutionResult: clone(pending.result) }
      : { ok: false, transactionId: receipt.transactionId, status: "closed", changed: true, result: null, reasonCode: "RESPONSE_ATTEMPT_CLOSED" };
  }
  if (Array.isArray(draft.recovery?.notifiedPendingActionIds)) {
    draft.recovery.notifiedPendingActionIds = draft.recovery.notifiedPendingActionIds.filter(id => id !== pendingActionId);
  }
  return { replayed: false, decision: clone(entry), pending };
}
