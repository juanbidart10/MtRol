import {
  getItemAbilityDamageConfig,
  normalizeResolutionResult
} from "./ability-config.js";
import { MTROL_CATEGORIES, normalizarCategoria } from "../core/categories.js";
import { getOppositionActionDefinition, isReactiveUse, resolveActionUse, USE_RESOLUTIONS } from "./opposition-policy.js";
import { logger } from "../utils/logger.js";
import { DAMAGE_VARIANTS, getCanonicalDamageFormula, resolveDamageFormula, resolveDamageSourceAttribute } from "./combat-ability-policy.js";

const OPPOSED_DAMAGE_ACTION_TYPES = new Set([
  "attack",
  "basicAttack",
  "combatSkill",
  "damage"
]);

function normalizeText(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

function isTrue(value) {
  return value === true || value === "true";
}

function isFalse(value) {
  return value === false || value === "false";
}

export function getItemDamageFormula(item) {
  return getCanonicalDamageFormula(item);
}

export function getItemResolutionResult(item) {
  const explicit = normalizeResolutionResult(item?.system?.resolutionResult);
  const persisted = item?._source?.system;
  if (explicit || (persisted && Object.hasOwn(persisted, "resolutionResult"))) return explicit;
  const definition = getOppositionActionDefinition(item, { logger });
  if (definition.capabilities.includes("DODGE")) return "movement";
  if (definition.capabilities.includes("DEFENSE")) return "defense";
  if (getItemDamageFormula(item) && definition.capabilities.includes("OFFENSIVE")) return "damage";
  return "utility";
}

export function isOpposedDamageAction(item) {
  const system = item?.system ?? {};
  if (!getItemDamageFormula(item)) return false;
  return OPPOSED_DAMAGE_ACTION_TYPES.has(system.actionType) || system.effect === "damage";
}

function hasConfiguredActionDefinition(system = {}) {
  return (
    system.actionType !== undefined ||
    system.effect !== undefined ||
    system.defenseType !== undefined ||
    system.requiresTarget !== undefined ||
    system.requiresOpposition !== undefined ||
    system.oppositionType !== undefined
  );
}

// Definición de una habilidad `by-use` para el uso elegido. Sin uso, describe el
// del turno propio, o el reactivo si no tiene otro.
function applyActionUse(item, definition, { use, declaredMode, modeResult, useResolution }) {
  const resolveFor = reactive => resolveActionUse({ item, use, reactive, declaredMode, useResolution });
  const own = resolveFor(isReactiveUse(use));
  if (!own) return null;
  const selected = own.use || use || own.available.length ? own : resolveFor(true);
  const configured = normalizeResolutionResult(item?.system?.resolutionResult) ??
    (getItemDamageFormula(item) ? "damage" : "utility");
  const offensive = selected.use === "OFFENSIVE" || (!selected.use && selected.kind === "offensive");
  const resolutionResult = selected.resolutionResult ?? (offensive ? modeResult ?? configured : "utility");
  return {
    ...definition,
    useResolution: USE_RESOLUTIONS.BY_USE,
    use: selected.use,
    resolutionResult,
    requiresOpposition: offensive && (isTrue(item?.system?.requiresOpposition) || resolutionResult === "damage")
  };
}

export function resolveActionDefinition(item, { declaredMode = null, use = null, useResolution } = {}) {
  const system = item?.system ?? {};
  const persistedSystem = item?._source?.system ?? system;
  const hasExplicitOpposition = Object.hasOwn(persistedSystem, "requiresOpposition");
  const oppositionDefinition = getOppositionActionDefinition(item, { logger });
  const modeDefinition = Array.from(system.executionModes ?? [])
    .find(mode => mode?.modeId === declaredMode) ?? null;
  const baseDefinition = {
    ...oppositionDefinition,
    actionBehavior: system.actionType ?? "utility",
    effect: system.effect ?? "none",
    defenseType: system.defenseType ?? "custom",
    effectDuration: Number(system.effectDuration ?? 1),
    effectIntensity: Number(system.effectIntensity ?? 0),
    oppositionType: system.oppositionType ?? "free",
    resolutionResult: normalizeResolutionResult(modeDefinition?.resolutionResult) ?? getItemResolutionResult(item)
  };

  const byUse = applyActionUse(item, baseDefinition, {
    use, declaredMode, useResolution, modeResult: normalizeResolutionResult(modeDefinition?.resolutionResult)
  });
  if (byUse) return byUse;

  if (
    isTrue(system.requiresOpposition) ||
    baseDefinition.resolutionResult === "damage" ||
    (!hasExplicitOpposition && isOpposedDamageAction(item))
  ) {
    return { ...baseDefinition, requiresOpposition: true };
  }

  if (!hasConfiguredActionDefinition(system) && normalizeText(item?.name) === "cadenas infernales") {
    // Legacy fallback temporal; conservar hasta migrar el Item en Fase 6.
    return {
      ...baseDefinition,
      actionBehavior: "control",
      effect: "stunned",
      defenseType: "custom",
      effectDuration: 1,
      effectIntensity: 0,
      oppositionType: "free",
      requiresOpposition: true
    };
  }

  return { ...baseDefinition, requiresOpposition: false };
}

export function resolveCanonicalDamageContext({
  sourceActor,
  sourceItem,
  targetActor,
  requiresOpposition = true,
  variant = DAMAGE_VARIANTS.NORMAL,
  definition = null,
  data = {}
} = {}) {
  const { formula, inherited } = resolveDamageFormula(sourceItem, data.declaredMode ?? null, { variant });
  const config = getItemAbilityDamageConfig(sourceItem, { requiresOpposition });
  const basicCostIncludedInActivation =
    normalizarCategoria(sourceItem?.system?.categoria) === MTROL_CATEGORIES.COMPETENCIA &&
    config.costType === "basic";
  // Con `by-use` manda la consecuencia ya resuelta; la única se relee como siempre.
  const resolutionResult = definition?.useResolution === USE_RESOLUTIONS.BY_USE
    ? definition.resolutionResult : getItemResolutionResult(sourceItem);
  const available =
    resolutionResult === "damage" &&
    formula.length > 0 &&
    requiresOpposition && config.resolution === "onOppositionWin";
  const damageSourceAttribute = resolveDamageSourceAttribute(sourceItem, { variant });

  return {
    available,
    id: data.id ?? null,
    actionItemUuid: sourceItem?.uuid ?? null,
    damageFormula: available ? formula : "",
    formula: available ? formula : "",
    flatValue: available && Number.isFinite(Number(formula)) ? Number(formula) : null,
    damageSourceAttribute,
    // La variante se fija al conceder el derecho, nunca al declarar la acción.
    damageVariant: null,
    inherited,
    grantedFormula: null,
    sourceActorUuid: sourceActor?.uuid ?? null,
    sourceTokenUuid: data.sourceTokenUuid ?? null,
    targetActorUuid: targetActor?.uuid ?? null,
    targetTokenUuid: data.targetTokenUuid ?? null,
    competenciaUuid: sourceItem?.uuid ?? null,
    competenciaId: sourceItem?.id ?? null,
    competenciaName: sourceItem?.name ?? null,
    title: sourceItem?.name ?? "Tirada de Daño",
    icon: sourceItem?.img ?? sourceActor?.img ?? "",
    localized: !isFalse(sourceItem?.system?.usaDanioLocalizado),
    costoTotal: Number(data.costoTotal ?? 0),
    resolution: config.resolution,
    mode: config.mode,
    costType: config.costType,
    basicCostIncludedInActivation,
    rollData: {},
    resolutionResult,
    declaredMode: data.declaredMode ?? null,
    createdFromPendingActionId: data.createdFromPendingActionId ?? null,
    modifiers: Array.isArray(data.modifiers) ? foundry.utils.deepClone(data.modifiers) : [],
    receiptLinkage: data.receiptLinkage ?? null
  };
}

