import { MTROL_EFFECT_ATTRIBUTE_KEYS } from "../effects/effect-types.js";
import {
  evaluateOppositionResponsePolicy,
  getUseResolution,
  isReactiveUse,
  listValidResponseUses,
  USE_RESOLUTIONS
} from "./opposition-policy.js";

import { parseAttributeRollFormula } from "../rolls/attribute-roll-formula.js";

const ATTRIBUTE_REFERENCE = /@atributos\.([A-Za-z0-9_]+)/g;
const COMPETENCY_REFERENCE = /@competencias\.([A-Za-z0-9_]+)/g;
const COMPETENCY_DIE_REFERENCE = /@competenciasDado\b(?:\.([A-Za-z0-9_.]*))?/g;
const KNOWN_ROOT_REFERENCE = /@([A-Za-z][A-Za-z0-9_]*)/g;
const KNOWN_ROOTS = Object.freeze([
  "atributos", "atributosTirada", "competencias", "competenciasDado", "armas", "recursos", "vitales",
  "mano", "manoDer", "manoIzq"
]);

export const DAMAGE_VARIANTS = Object.freeze({ NORMAL: "NORMAL", COUNTERATTACK: "COUNTERATTACK" });

// Usos del slot contextual de Orbe: viajan como modo declarado sin ser modalidades.
const CONTEXTUAL_USE_MODES = Object.freeze(["attack", "movement"]);

function findExecutionMode(item, declaredMode) {
  return Array.from(item?.system?.executionModes ?? []).find(candidate => candidate?.modeId === declaredMode);
}

/**
 * Fórmula de daño de una habilidad y de dónde sale: única regla para el motor, la
 * hoja, la Forja y el HUD. Con COUNTERATTACK usa la segunda fórmula del mismo
 * ámbito (modalidad o Item); vacía, hereda la normal al leer. "0" es explícito.
 * `strictMode` rechaza una modalidad declarada que ya no existe.
 */
export function resolveDamageFormula(item, declaredMode = null, {
  variant = DAMAGE_VARIANTS.NORMAL,
  strictMode = false
} = {}) {
  const mode = findExecutionMode(item, declaredMode);
  if (strictMode && declaredMode && !mode && !CONTEXTUAL_USE_MODES.includes(declaredMode)) {
    throw Object.assign(new Error(`${item?.name ?? "La habilidad"} ya no tiene la modalidad declarada.`), {
      reasonCode: "DECLARED_MODE_MISSING"
    });
  }
  const source = mode ? "mode" : "item";
  if (variant === DAMAGE_VARIANTS.COUNTERATTACK) {
    const formula = String((mode ?? item?.system)?.counterDamageFormula ?? "").trim();
    if (formula !== "") return { formula, inherited: false, source };
  }
  return {
    formula: readNormalDamageFormula(item, mode),
    inherited: variant === DAMAGE_VARIANTS.COUNTERATTACK,
    source
  };
}

/** Atributo de origen de esa variante; sin uno propio, hereda el normal. */
export function resolveDamageSourceAttribute(item, { variant = DAMAGE_VARIANTS.NORMAL } = {}) {
  const system = item?.system ?? {};
  const own = variant === DAMAGE_VARIANTS.COUNTERATTACK ? system.counterDamageSourceAttribute : null;
  return [own, system.damageSourceAttribute].find(key => MTROL_EFFECT_ATTRIBUTE_KEYS.includes(key)) ?? null;
}

export function getCanonicalDamageFormula(item, declaredMode = null) {
  return resolveDamageFormula(item, declaredMode).formula;
}

function readNormalDamageFormula(item, mode) {
  if (mode && Object.hasOwn(mode, "damageFormula")) {
    return String(mode.damageFormula ?? "").trim();
  }
  const persisted = item?._source?.system ?? {};
  if (Object.hasOwn(persisted, "damageFormula")) {
    return String(item?.system?.damageFormula ?? "").trim();
  }
  return String(item?.system?.damageFormula ?? item?.system?.danio ?? "").trim();
}

export function validateCanonicalFormula(formula, {
  required = true,
  allowWeapons = false,
  label = "fórmula"
} = {}) {
  const text = String(formula ?? "").trim();
  if (!text) {
    if (!required) return { valid: true, formula: "", errors: [] };
    return { valid: false, formula: text, errors: [`${label} vacía.`] };
  }

  // `@atributosTirada` sólo como sumando, y etiquetas `[mtrol:` reservadas al motor.
  const errors = [...parseAttributeRollFormula(text).errors];
  for (const match of text.matchAll(ATTRIBUTE_REFERENCE)) {
    if (!MTROL_EFFECT_ATTRIBUTE_KEYS.includes(match[1])) {
      errors.push(`Atributo desconocido: @atributos.${match[1]}.`);
    }
  }
  for (const [namespace, reference] of [
    ["competencias", COMPETENCY_REFERENCE],
    ["competenciasDado", COMPETENCY_DIE_REFERENCE]
  ]) {
    for (const match of text.matchAll(reference)) {
      if (!/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(match[1] ?? "")) {
        errors.push(`Referencia de competencia inválida: @${namespace}.${match[1] ?? ""}.`);
      }
    }
  }
  for (const match of text.matchAll(KNOWN_ROOT_REFERENCE)) {
    if (!KNOWN_ROOTS.includes(match[1])) errors.push(`Referencia desconocida: @${match[1]}.`);
    if (match[1] === "armas" && !allowWeapons) {
      errors.push("@armas sólo puede utilizarse en damageFormula.");
    }
  }
  if (allowWeapons && /@armas\.[A-Za-z0-9_]+/.test(text)) {
    errors.push("@armas no admite subclaves.");
  }

  if (errors.length === 0 && typeof globalThis.Roll?.validate === "function") {
    try {
      if (!globalThis.Roll.validate(text)) errors.push(`${label} inválida.`);
    } catch (_error) {
      errors.push(`${label} inválida.`);
    }
  }
  return { valid: errors.length === 0, formula: text, errors };
}

export function normalizeContextualModifiers(modifiers = [], {
  allowGmOnly = globalThis.game?.user?.isGM === true
} = {}) {
  if (!Array.isArray(modifiers)) throw new Error("Los modifiers deben ser una lista.");
  return modifiers.map((modifier, index) => {
    const sourceId = String(modifier?.sourceId ?? "").trim();
    const sourceType = String(modifier?.sourceType ?? "").trim();
    const label = String(modifier?.label ?? "").trim();
    const value = Number(modifier?.value);
    if (!sourceId || !sourceType || !label || !Number.isFinite(value)) {
      throw new Error(`Modifier contextual inválido en posición ${index + 1}.`);
    }
    if (sourceType === "gm-level-difference") {
      if (!allowGmOnly) throw new Error("Sólo el GM puede adjudicar Diferencia de nivel.");
      if (value !== -5) throw new Error("Diferencia de nivel debe valer exactamente -5.");
    }
    return Object.freeze({ sourceId, sourceType, label, value });
  });
}

export function appendModifiersToFormula(formula, modifiers = []) {
  return modifiers.reduce((effective, modifier) => {
    const value = Number(modifier.value);
    return `${effective} ${value < 0 ? "-" : "+"} ${Math.abs(value)}`;
  }, String(formula ?? "").trim());
}

export function findTechnicallyCompatibleResponses(targetActor, actionDefinition) {
  return Array.from(targetActor?.items ?? []).filter(item =>
    getUseResolution(item) === USE_RESOLUTIONS.BY_USE
      ? listExecutableResponseUses({ item, actor: targetActor, actionDefinition, mode: item.system.responseMode ?? null }).length > 0
      : evaluateOppositionResponsePolicy({ actionDefinition, actor: targetActor, item }).valid
  );
}

/** Usos con los que se puede responder. Un contraataque sin fórmula normal se rechazaría al declararlo. */
export function listExecutableResponseUses({ item, actor, actionDefinition, mode = null }) {
  return listValidResponseUses({ actionDefinition, actor, item, mode })
    .filter(use => use !== "COUNTERATTACK" || resolveDamageFormula(item, mode).formula !== "");
}

export function assertCanonicalOffensiveConfiguration({ item, targetActor, definition, declaredMode = null, strictMode = false }) {
  if (definition?.resolutionResult !== "damage") return true;
  const initial = validateCanonicalFormula(item?.system?.formula || item?.system?.formulaTirada, {
    label: "formula"
  });
  const validateDamage = (formula, label) => validateCanonicalFormula(formula, { allowWeapons: true, label });
  const damage = validateDamage(resolveDamageFormula(item, declaredMode, { strictMode }).formula, "damageFormula");
  const counter = resolveDamageFormula(item, declaredMode, { variant: DAMAGE_VARIANTS.COUNTERATTACK, strictMode });
  // Heredada es la misma fórmula: no hace falta validarla dos veces.
  const counterDamage = counter.inherited ? damage : validateDamage(counter.formula, "fórmula de daño en contraataque");
  if (!initial.valid) throw new Error(`Configuración inválida de ${item?.name}: ${initial.errors.join(" ")}`);
  if (!damage.valid) throw new Error(`Configuración inválida de ${item?.name}: ${damage.errors.join(" ")}`);
  if (!counterDamage.valid) throw new Error(`Configuración inválida de ${item?.name}: ${counterDamage.errors.join(" ")}`);
  // Al responder con `by-use`, dominio y uso ya los validó la política de respuesta.
  if (isReactiveUse(definition.use)) return true;
  if (!definition.actionDomain) throw new Error(`${item?.name} no tiene actionDomain válido.`);
  if (!Array.isArray(definition.allowedResponses) || definition.allowedResponses.length === 0) {
    throw new Error(`${item?.name} no declara allowedResponses.`);
  }
  if (targetActor && findTechnicallyCompatibleResponses(targetActor, definition).length === 0) {
    throw new Error(`El objetivo no posee una respuesta técnicamente compatible con ${item?.name}.`);
  }
  return true;
}
