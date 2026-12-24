// FORGE-01 V1b — Campos editables de la Forja y comparación de tres valores.
//
// Módulo puro: lo comparten la autoridad, que decide qué se escribe, y la
// Forja, que muestra los conflictos. No lee documentos ni escribe.

// `nullable`: vacío, ausente y nulo son el mismo valor, igual que en la hoja.
const TEXT = Object.freeze({ type: "string" });
const NULLABLE_TEXT = Object.freeze({ type: "string", nullable: true });
const INTEGER = Object.freeze({ type: "integer" });
const NUMBER = Object.freeze({ type: "number" });
const FLAG = Object.freeze({ type: "boolean" });
// Una lista es un solo campo: nunca se combinan dos ediciones de sus elementos.
const TEXT_LIST = Object.freeze({ type: "list", element: "string" });
const RECORD_LIST = Object.freeze({ type: "list", element: "object" });

// Campos que la Forja puede cambiar. `useResolution` sigue siendo desconocido:
// activar la consecuencia por uso necesita el selector de E2b.
export const COMPETENCE_FORGE_FIELDS = Object.freeze({
  name: TEXT,
  img: TEXT,
  "system.nivel": INTEGER,
  "system.categoria": TEXT,
  "system.rol": NULLABLE_TEXT,
  "system.orbType": NULLABLE_TEXT,
  "system.specialAbilityKey": TEXT,
  "system.specialAbilityHandler": TEXT,
  "system.actionType": TEXT,
  "system.actionIdentity": NULLABLE_TEXT,
  "system.capabilities": TEXT_LIST,
  "system.actionDomain": NULLABLE_TEXT,
  "system.responseDomain": NULLABLE_TEXT,
  "system.allowedResponses": TEXT_LIST,
  "system.responseCapability": NULLABLE_TEXT,
  "system.executionModes": RECORD_LIST,
  "system.effect": TEXT,
  "system.requiresTarget": FLAG,
  "system.requiresOpposition": FLAG,
  "system.oppositionType": TEXT,
  "system.defenseType": TEXT,
  "system.effectDuration": INTEGER,
  "system.effectIntensity": NUMBER,
  "system.formula": TEXT,
  "system.damageFormula": TEXT,
  "system.counterDamageFormula": TEXT,
  "system.damageSourceAttribute": NULLABLE_TEXT,
  "system.resolutionResult": TEXT,
  "system.atributo": TEXT,
  "system.equipadaCombate": FLAG,
  "system.usaDanioLocalizado": FLAG,
  "system.damageCostType": TEXT,
  "system.banner": TEXT,
  "system.cooldown": INTEGER,
  "system.descripcion": TEXT,
  "system.fx.autocast": TEXT,
  "system.fx.proyectil": TEXT,
  "system.fx.target": TEXT,
  "system.fx.visual": TEXT,
  "system.fx.sonido": TEXT,
  "system.fx.duracion": INTEGER,
  "system.fx.escala": NUMBER
});

export function isCompetenceForgeField(field) {
  return Object.hasOwn(COMPETENCE_FORGE_FIELDS, field);
}

export function normalizeForgeValue(field, value) {
  if (COMPETENCE_FORGE_FIELDS[field]?.nullable && (value === "" || value === undefined)) return null;
  return value === undefined ? null : value;
}

/** Tipo del valor. Opciones y rangos los valida el esquema del Item al guardar. */
export function isValidForgeValue(field, value) {
  const definition = COMPETENCE_FORGE_FIELDS[field];
  if (value === null) return definition.nullable === true;
  switch (definition.type) {
    case "integer": return Number.isInteger(value);
    case "number": return Number.isFinite(value);
    case "list": return Array.isArray(value) && value.every(entry =>
      typeof entry === definition.element && entry !== null && !Array.isArray(entry));
    default: return typeof value === definition.type;
  }
}

export function isSameForgeValue(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && isSameForgeValue(left[key], right[key]));
}

/**
 * Compara original, actual y borrador por campo.
 *
 * | Original | Actual | Borrador | Resultado      |
 * | A        | A      | C        | writes         |
 * | A        | —      | A        | untouched      |
 * | A        | C      | C        | alreadyApplied |
 * | A        | B      | C        | conflicts      |
 */
export function compareForgeDraft(changes, readCurrent) {
  const writes = {}, untouched = [], alreadyApplied = [], conflicts = [];
  for (const [field, change] of Object.entries(changes)) {
    const original = normalizeForgeValue(field, change.original);
    const draft = normalizeForgeValue(field, change.draft);
    const current = normalizeForgeValue(field, readCurrent(field));
    if (isSameForgeValue(original, draft)) untouched.push(field);
    else if (isSameForgeValue(current, draft)) alreadyApplied.push(field);
    else if (isSameForgeValue(current, original)) writes[field] = draft;
    else conflicts.push({ field, original, current, draft });
  }
  return { writes, untouched, alreadyApplied, conflicts };
}
