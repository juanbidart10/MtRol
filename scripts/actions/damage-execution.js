import { AuthorityBoundaryError } from "../core/authority-service.js";
import { AuthorityScope } from "../runtime/authority-boundary.js";

// FORGE-01 E1 — Autoridad y evidencia de la ejecución de daño (contrato §7.6).
//
// `damage.execution` registra por dónde va la operación. No cambia dados, orden,
// pausas ni importes: permite que otro Primary GM sepa qué efectos constan sin
// repetir ninguno. Este módulo no escribe: clasifica evidencia persistida y
// decide si la operación todavía puede escribir.

export const DAMAGE_EXECUTION_VERSION = 1;

const OPEN_STATUSES = Object.freeze(["rolling", "recovery-required", "close-pending"]);

export const DAMAGE_OPERATION_ORIGIN = Object.freeze({
  FENCED: "fenced",
  LEGACY: "legacy",
  DAMAGED: "damaged"
});

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function damageOperationIdOf(pendingAction) {
  if (!pendingAction?.id) return null;
  return pendingAction.damage?.transactionId ??
    `damage:${pendingAction.id}:${pendingAction.damage?.id ?? "1"}`;
}

// Foundry combina los objetos de un flag: un campo omitido conservaría el valor
// del intento anterior. Por eso todos los campos se escriben siempre.
export function buildDamageExecution({ turn = null } = {}) {
  return { version: DAMAGE_EXECUTION_VERSION, rollIntentAt: null, roll: null, turn, turnClose: null };
}

export function turnSignatureOf({ combatId, round, turn, combatantId }) {
  return `${combatId}:${round}:${turn}:${combatantId ?? ""}`;
}

function hasExecution(pendingAction) {
  const execution = pendingAction?.damage?.execution;
  return execution !== undefined && execution !== null;
}

/**
 * Operaciones abiertas antes de esta versión. Se registran una sola vez por
 * combate. Si falta el registro y ya hay operaciones nuevas, está dañado: no se
 * vuelve a crear, para que ninguna pase por anterior.
 */
export function needsDamageExecutionRegistry(runtime) {
  return Boolean(runtime) && !isObject(runtime.damageExecution) &&
    !Object.values(runtime.pendingActions ?? {}).some(hasExecution);
}

export function ensureDamageExecutionRegistry(draft) {
  if (!needsDamageExecutionRegistry(draft)) return false;
  draft.damageExecution = {
    version: DAMAGE_EXECUTION_VERSION,
    legacyTransactionIds: Object.values(draft.pendingActions ?? {})
      .filter(pending => OPEN_STATUSES.includes(pending?.damage?.status))
      .map(damageOperationIdOf)
  };
  return true;
}

/** La falta de evidencia no convierte una operación en anterior a E1. */
export function classifyDamageOrigin(pendingAction, runtime) {
  if (hasExecution(pendingAction)) {
    return pendingAction.damage.execution.version === DAMAGE_EXECUTION_VERSION
      ? DAMAGE_OPERATION_ORIGIN.FENCED : DAMAGE_OPERATION_ORIGIN.DAMAGED;
  }
  const legacy = runtime?.damageExecution?.legacyTransactionIds;
  return Array.isArray(legacy) && legacy.includes(damageOperationIdOf(pendingAction))
    ? DAMAGE_OPERATION_ORIGIN.LEGACY : DAMAGE_OPERATION_ORIGIN.DAMAGED;
}

/** Pasos que corresponden según `prepared`, no según los checkpoints que haya. */
export function applicableDamageSteps(prepared) {
  return {
    armor: Boolean(prepared?.armorItemId) && Number(prepared?.durabilityBefore) > 0,
    hp: Number(prepared?.hpDamage) > 0
  };
}

function reviewStep(name, applicable, receipt, summary) {
  const checkpoints = isObject(receipt.checkpoints) ? receipt.checkpoints : null;
  const applied = checkpoints?.[`${name}-applied`];
  if (!applicable) return applied ? "contradictory" : "not-applicable";
  if (checkpoints) {
    if (isObject(applied)) return applied.skipped ? "skipped" : "applied";
    return checkpoints[`${name}-write-intent`] ? "unconfirmed" : "not-started";
  }
  // Compactado: los checkpoints se descartan y queda su resumen en el resultado.
  return isObject(summary?.[name]) ? summary[name].skipped ? "skipped" : "applied" : "unknown";
}

/** Qué prueba el recibo `damage.apply`: pasos, total y si está completo. */
export function reviewDamageReceipt(receipt, { transactionId, targetActorUuid }) {
  const none = { complete: false, reason: "damage-receipt-missing", steps: { armor: "unknown", hp: "unknown", effects: "unknown" }, domain: null };
  if (!isObject(receipt)) return none;
  if (receipt.transactionId !== transactionId || receipt.command !== "damage.apply" ||
      (receipt.targetActorUuid != null && receipt.targetActorUuid !== targetActorUuid)) {
    return { ...none, reason: "damage-receipt-unreadable" };
  }
  const domain = isObject(receipt.result?.result) ? receipt.result.result : null;
  const summary = isObject(domain?.execution) ? domain.execution : null;
  const version = receipt.executionVersion ?? summary?.version ?? null;
  // El resumen sólo reemplaza a `prepared` cuando el recibo se compactó.
  const applicable = isObject(receipt.prepared) ? applicableDamageSteps(receipt.prepared)
    : receipt.kind === "compact" && summary ? { armor: summary.armor !== null, hp: summary.hp !== null } : null;
  const steps = applicable ? {
    armor: reviewStep("armor", applicable.armor, receipt, summary),
    hp: reviewStep("hp", applicable.hp, receipt, summary)
  } : { armor: "unknown", hp: "unknown" };
  steps.effects = isObject(domain?.afterDamageEffects) ? "applied" : "unconfirmed";
  const settled = ["applied", "skipped", "not-applicable"];
  const reason = version !== DAMAGE_EXECUTION_VERSION || !applicable ? "damage-receipt-damaged"
    : receipt.status !== "completed" ? `damage-receipt-${receipt.status}`
      : !settled.includes(steps.armor) || !settled.includes(steps.hp) ? "damage-step-unconfirmed"
        : steps.effects !== "applied" ? "after-damage-effects-unconfirmed" : null;
  return { complete: reason === null, reason, steps, domain };
}

export function isUsableDamageRoll(roll) {
  return isObject(roll) && typeof roll.total === "number" && Number.isFinite(roll.total) &&
    typeof roll.fumble === "boolean";
}

function isTurnTarget(turn) {
  return isObject(turn) && typeof turn.applicable === "boolean" && (!turn.applicable ||
    (Boolean(turn.completionId) && Boolean(turn.combatantId) && turn.signature === turnSignatureOf(turn)));
}

/**
 * Qué corresponde hacer con el turno tras el daño (tabla §7.6, primera fila que
 * aplique): `review`, `closed`, `moved`, `none` o `advance`.
 */
export function classifyDamageTurn({ turn, mark, currentSignature }) {
  if (!isTurnTarget(turn)) return { action: "review", reason: "turn-target-missing" };
  if (!turn.applicable) return { action: "none" };
  if (mark !== null && mark !== undefined) {
    if (!isObject(mark) || typeof mark.signature !== "string" || typeof mark.status !== "string") {
      return { action: "review", reason: "turn-mark-unreadable" };
    }
    if (mark.signature === turn.signature) {
      return mark.status === "complete" ? { action: "closed" }
        : { action: "review", reason: "turn-advance-unconfirmed" };
    }
    if (mark.completionId === turn.completionId) return { action: "review", reason: "turn-mark-contradictory" };
  }
  return currentSignature === turn.signature ? { action: "advance" } : { action: "moved" };
}

/**
 * Alcance de una ejecución de daño: la autoridad con la que empezó y, además, que
 * el derecho persistido siga siendo de esta operación. Se crea una vez y viaja
 * hasta la última escritura.
 */
export class DamageExecutionScope extends AuthorityScope {
  constructor(base, { readDamage, expected, transactionId = null, executorUserId = null }) {
    super(base.context ?? { authorityUserId: "inherited", generation: "inherited" }, { service: base.service, origin: base.origin });
    this.context = base.context;
    this.base = base;
    this.readDamage = readDamage;
    this.expected = expected;
    this.transactionId = transactionId;
    this.executorUserId = executorUserId;
  }

  assert() {
    this.base.assert();
    const persisted = this.readDamage();
    if (persisted?.status !== this.expected || (this.expected !== "available" && !this.owns(persisted))) {
      throw new AuthorityBoundaryError("El derecho de daño ya no pertenece a esta operación.", "AUTHORITY_CONTEXT_STALE");
    }
    return true;
  }

  owns(persisted) {
    return (persisted?.transactionId ?? null) === this.transactionId &&
      (persisted?.executorUserId ?? null) === this.executorUserId;
  }

  /** El derecho cambió de estado por una escritura propia. */
  expect(status, { transactionId = this.transactionId, executorUserId = this.executorUserId } = {}) {
    Object.assign(this, { expected: status, transactionId, executorUserId });
  }

  /**
   * Estado persistido con la autoridad vigente, o null si se perdió. Reconoce una
   * escritura propia que llegó aunque su respuesta fallara.
   */
  settle({ transactionId, executorUserId }) {
    if (!this.base.holds()) return null;
    const persisted = this.readDamage();
    if (["rolling", "rolled"].includes(persisted?.status) &&
        persisted.transactionId === transactionId && (persisted.executorUserId ?? null) === executorUserId) {
      this.expect(persisted.status, { transactionId, executorUserId });
    }
    return this.holds() ? this.expected : null;
  }
}
