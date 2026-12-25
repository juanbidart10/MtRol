import {
  DAMAGE_VARIANTS,
  resolveDamageFormula,
  resolveDamageSourceAttribute,
  validateCanonicalFormula
} from "./combat-ability-policy.js";

// FORGE-01 E1 — Versión de reglas de la oposición y variante del derecho de daño
// (contrato §7, §7.2 y §7.5). Sólo el Primary GM escribe `rulesVersion`, al crear
// la oposición. Sin ella, la oposición es anterior a E1 y termina con daño normal.

export const OPPOSITION_RULES_VERSION = 1;

function rulesError(message, reasonCode) {
  return Object.assign(new Error(message), { reasonCode });
}

/** ¿Usa variantes de daño? Una versión desconocida se bloquea sin efectos. */
export function usesDamageVariants(pendingAction) {
  const version = pendingAction?.rulesVersion;
  if (version === undefined) return false;
  if (version !== OPPOSITION_RULES_VERSION) {
    throw rulesError(
      "La oposición usa una versión de reglas que este sistema no reconoce; requiere revisión del GM.",
      "RULES_VERSION_UNSUPPORTED"
    );
  }
  return true;
}

/** Variante que corresponde al derecho: sale sólo de la respuesta persistida. */
export function damageVariantOf(responseDeclaration) {
  return responseDeclaration?.selectedCapability === "COUNTERATTACK"
    ? DAMAGE_VARIANTS.COUNTERATTACK : DAMAGE_VARIANTS.NORMAL;
}

export function isDamageVariant(value) {
  return Object.values(DAMAGE_VARIANTS).includes(value);
}

const DAMAGE_RULE_ERRORS = Object.freeze(["DAMAGE_ITEM_MISSING", "DECLARED_MODE_MISSING", "DAMAGE_FORMULA_INVALID"]);

/** La habilidad dejó de servir para ese derecho: no hubo efectos y se puede corregir. */
export function isDamageRuleError(error) {
  return DAMAGE_RULE_ERRORS.includes(error?.reasonCode);
}

/** Fórmula vigente del Item para esa variante, ya validada. Lanza si no sirve. */
export function resolveDamageRule(item, { declaredMode = null, variant }) {
  if (!item) throw rulesError("La habilidad que concede el daño ya no existe.", "DAMAGE_ITEM_MISSING");
  const { formula: raw, inherited } = resolveDamageFormula(item, declaredMode, { variant, strictMode: true });
  const { valid, formula, errors } = validateCanonicalFormula(raw, { allowWeapons: true, label: "damageFormula" });
  if (!valid) throw rulesError(`Formula de dano invalida: ${errors.join(" ")}`, "DAMAGE_FORMULA_INVALID");
  return {
    damageVariant: variant,
    formula,
    damageFormula: formula,
    flatValue: Number.isFinite(Number(formula)) ? Number(formula) : null,
    damageSourceAttribute: resolveDamageSourceAttribute(item, { variant }),
    inherited
  };
}
