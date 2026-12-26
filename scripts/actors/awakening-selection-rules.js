// FORGE-01 E4a — Cálculo único de cupos y Despertares activos (DEC-FORGE-15).
//
// Módulo puro: no escribe, no abre transacciones y no importa el runtime. Lo
// usan por igual la validación, la presentación y el proveedor de pasivas
// activas, para que ninguna de las tres pueda contar cupos por su cuenta.
import { MTROL_EFFECT_TYPES } from "../effects/effect-types.js";
import { getRaceDefinition } from "../races/race-catalog.js";
import { getRacialPassiveDefinition } from "../races/racial-passive-catalog.js";

export const AWAKENING_ACTIVATION_VERSION = 1;

export const AWAKENING_INACTIVE_REASONS = Object.freeze({
  PENDING_CONFIRMATION: "PENDING_CONFIRMATION",
  PASSIVE_UNKNOWN: "PASSIVE_UNKNOWN",
  PASSIVE_NOT_ELIGIBLE: "PASSIVE_NOT_AWAKENING_ELIGIBLE",
  LEVEL_LOCKED: "PASSIVE_LEVEL_LOCKED",
  RACIAL_DUPLICATE: "RACIAL_PASSIVE_DUPLICATE",
  DUPLICATE: "PASSIVE_DUPLICATE",
  SLOT_EXCEEDED: "AWAKENING_SLOT_EXCEEDED"
});

const GM_GRANT_SOURCES = Object.freeze(["normalNarrative", "gmOverride"]);

function array(value) {
  return Array.isArray(value) ? value : [];
}

export function getAwakeningLevel(actor) {
  const level = Number(actor?.system?.recursos?.nivel ?? 1);
  return Number.isInteger(level) && level >= 1 ? level : 1;
}

export function getRacialPassiveId(actor) {
  return getRaceDefinition(actor?.system?.identidad?.raceId)?.basePassiveId ?? null;
}

export function grantsAwakeningSlot(passive) {
  return array(passive?.effects).some(effect => effect.type === MTROL_EFFECT_TYPES.GRANT_AWAKENING_SLOT);
}

export function isAwakeningSelectionConfirmed(selection) {
  return selection?.activationVersion === AWAKENING_ACTIVATION_VERSION;
}

function compareSelections(left, right) {
  const byDate = Number(left.selectedAt ?? 0) - Number(right.selectedAt ?? 0);
  if (byDate) return byDate;
  const leftId = String(left.grantId ?? ""), rightId = String(right.grantId ?? "");
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
}

// Motivo por el que una selección no es candidata, o null si lo es.
function rejectionReason(selection, { level, racialPassiveId, seen }) {
  const reasons = AWAKENING_INACTIVE_REASONS;
  if (!isAwakeningSelectionConfirmed(selection)) return reasons.PENDING_CONFIRMATION;
  const passive = getRacialPassiveDefinition(selection.passiveId);
  if (!passive) return reasons.PASSIVE_UNKNOWN;
  if (passive.awakeningEligible === false) return reasons.PASSIVE_NOT_ELIGIBLE;
  if (passive.unlockLevel > level) return reasons.LEVEL_LOCKED;
  if (passive.technicalId === racialPassiveId) return reasons.RACIAL_DUPLICATE;
  if (seen.has(passive.technicalId)) return reasons.DUPLICATE;
  return null;
}

/**
 * @param actor   Actor (o proyección) cuya Raza y nivel mandan.
 * @param grants  Cupos a considerar; por defecto, los persistidos. El cupo de
 *                la Raza actual vale aunque todavía no se haya guardado.
 */
export function resolveAwakeningSlots(actor, { grants = actor?.system?.awakening?.grants } = {}) {
  const racialPassiveId = getRacialPassiveId(actor);
  const raceGrantsSlot = grantsAwakeningSlot(getRacialPassiveDefinition(racialPassiveId));
  const gmGrants = array(grants).filter(grant => GM_GRANT_SOURCES.includes(grant?.source));
  const racialGrants = raceGrantsSlot
    ? array(grants).filter(grant => grant?.source === "racialPassive" && grant.sourcePassiveId === racialPassiveId)
    : [];

  const capacity = raceGrantsSlot ? 2 : 1;
  const validSlots = Math.min(1, gmGrants.length) + (raceGrantsSlot ? 1 : 0);
  const usableSlots = Math.min(validSlots, capacity);

  const level = getAwakeningLevel(actor);
  const seen = new Set();
  const candidates = [];
  const inactive = [];
  for (const selection of [...array(actor?.system?.awakening?.selections)].sort(compareSelections)) {
    const reason = rejectionReason(selection, { level, racialPassiveId, seen });
    if (reason) {
      inactive.push(Object.freeze({ selection, reason }));
      continue;
    }
    seen.add(selection.passiveId);
    candidates.push(selection);
  }
  const active = candidates.slice(0, usableSlots);
  for (const selection of candidates.slice(usableSlots)) {
    inactive.push(Object.freeze({ selection, reason: AWAKENING_INACTIVE_REASONS.SLOT_EXCEEDED }));
  }

  const assigned = new Set(candidates.map(selection => selection.grantId));
  const freeGrantIds = [...gmGrants, ...racialGrants]
    .map(grant => grant.grantId)
    .filter(grantId => !assigned.has(grantId));

  return Object.freeze({
    capacity,
    validSlots,
    usableSlots,
    availableSlots: Math.max(0, usableSlots - candidates.length),
    candidates: Object.freeze(candidates),
    active: Object.freeze(active),
    inactive: Object.freeze(inactive),
    freeGrantIds: Object.freeze(freeGrantIds)
  });
}
