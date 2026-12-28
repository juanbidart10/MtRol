import { isPendingActionTarget } from "../actors/actor-identity.js";
import {
  getCounterattackPolicyForClass
} from "../actors/class-registry.js";

export const OPPOSITION_CAPABILITIES = Object.freeze({
  OFFENSIVE: "OFFENSIVE",
  DEFENSE: "DEFENSE",
  DODGE: "DODGE",
  COUNTERATTACK: "COUNTERATTACK",
  REACTION: "REACTION",
  MOVEMENT: "MOVEMENT"
});

export const OPPOSITION_DOMAINS = Object.freeze({
  PHYSICAL: "PHYSICAL",
  MAGICAL: "MAGICAL"
});

export const DEFAULT_ALLOWED_RESPONSES = Object.freeze([
  OPPOSITION_CAPABILITIES.DEFENSE,
  OPPOSITION_CAPABILITIES.DODGE,
  OPPOSITION_CAPABILITIES.COUNTERATTACK
]);

export const USE_RESOLUTIONS = Object.freeze({ LEGACY: "legacy", BY_USE: "by-use" });

// Clase de turno y consecuencia de cada uso (contrato §8). `null`: la configurada.
const ACTION_USES = Object.freeze({
  OFFENSIVE: Object.freeze({ reactive: false, kind: "offensive", resolutionResult: null }),
  MOVEMENT: Object.freeze({ reactive: false, kind: "movement", resolutionResult: "movement" }),
  DEFENSE: Object.freeze({ reactive: true, kind: "reaction", resolutionResult: "defense" }),
  DODGE: Object.freeze({ reactive: true, kind: "reaction", resolutionResult: "movement" }),
  COUNTERATTACK: Object.freeze({ reactive: true, kind: "reaction", resolutionResult: "damage" })
});

const VALID_CAPABILITIES = new Set(Object.values(OPPOSITION_CAPABILITIES));
const VALID_DOMAINS = new Set(Object.values(OPPOSITION_DOMAINS));
const CAPABILITY_ORDER = Object.values(OPPOSITION_CAPABILITIES);
const ACTION_IDENTITIES = new Set(["spell", "competence", "combat", "special", "basic"]);
const CATEGORY_IDENTITIES = Object.freeze({
  hechizo: "spell",
  competencia: "competence",
  combate: "combat",
  contraataque: "combat",
  basico: "basic",
  pasiva: "special"
});
const LEGACY_OFFENSIVE_TYPES = new Set(["attack", "basicAttack", "combatSkill", "damage"]);

function normalizeText(value) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeList(values, allowed) {
  const source = Array.isArray(values) ? values : [];
  return Array.from(new Set(source
    .map(value => String(value ?? "").trim().toUpperCase())
    .filter(value => allowed.has(value))));
}

export function normalizeOppositionDomain(value) {
  const domain = String(value ?? "").trim().toUpperCase();
  return VALID_DOMAINS.has(domain) ? domain : null;
}

export function resolveActionIdentity(item = {}) {
  const system = item?.system ?? {};
  const explicit = normalizeText(system.actionIdentity);
  if (ACTION_IDENTITIES.has(explicit)) return explicit;
  const current = normalizeText(system.actionType);
  if (ACTION_IDENTITIES.has(current)) return current;
  return CATEGORY_IDENTITIES[normalizeText(system.categoria)] ?? "special";
}

export function resolveActionCapabilities(item = {}, { logger = null } = {}) {
  const system = item?.system ?? {};
  const explicit = normalizeList(system.capabilities, VALID_CAPABILITIES);
  if (explicit.length > 0) {
    return { capabilities: explicit, legacyMapped: false };
  }

  const capabilities = new Set();
  const legacyActionType = String(system.actionType ?? "");
  const defenseType = normalizeText(system.defenseType);
  const oppositionType = normalizeText(system.oppositionType);
  const category = normalizeText(system.categoria);

  if (LEGACY_OFFENSIVE_TYPES.has(legacyActionType) || system.effect === "damage") {
    capabilities.add(OPPOSITION_CAPABILITIES.OFFENSIVE);
  }
  if (legacyActionType === "movement") capabilities.add(OPPOSITION_CAPABILITIES.MOVEMENT);
  if (legacyActionType === "defense") {
    capabilities.add(OPPOSITION_CAPABILITIES.DEFENSE);
    capabilities.add(OPPOSITION_CAPABILITIES.REACTION);
  }
  if (defenseType === "dodge" || oppositionType === "dodge") {
    capabilities.delete(OPPOSITION_CAPABILITIES.DEFENSE);
    capabilities.add(OPPOSITION_CAPABILITIES.DODGE);
    capabilities.add(OPPOSITION_CAPABILITIES.REACTION);
    if (category === "hechizo") {
      capabilities.add(OPPOSITION_CAPABILITIES.MOVEMENT);
    }
  }
  if (category === "contraataque") {
    capabilities.add(OPPOSITION_CAPABILITIES.OFFENSIVE);
    capabilities.add(OPPOSITION_CAPABILITIES.COUNTERATTACK);
    capabilities.add(OPPOSITION_CAPABILITIES.REACTION);
  }

  const mapped = CAPABILITY_ORDER.filter(capability => capabilities.has(capability));
  if (mapped.length > 0) {
    logger?.debug?.("OPPOSITION", "legacy capability mapping used", {
      itemId: item?.id ?? null,
      legacyActionType,
      capabilities: mapped
    });
  }
  return { capabilities: mapped, legacyMapped: mapped.length > 0 };
}

export function getUseResolution(item) {
  return item?.system?.useResolution === USE_RESOLUTIONS.BY_USE
    ? USE_RESOLUTIONS.BY_USE : USE_RESOLUTIONS.LEGACY;
}

export function isReactiveUse(use) {
  return ACTION_USES[use]?.reactive === true;
}

/** Uso que eligió el selector contextual `attack`/`movement`. */
export function getContextualUse(mode) {
  return { attack: "OFFENSIVE", offensive: "OFFENSIVE", movement: "MOVEMENT" }[mode] ?? null;
}

/**
 * Uso de una habilidad `by-use` en su turno o al responder: única regla para el
 * motor, la hoja y el HUD. Devuelve `null` si la habilidad tiene consecuencia
 * única. `useResolution` fija la regla ya persistida, por si el Item cambió.
 */
export function resolveActionUse({
  item,
  use = null,
  reactive = false,
  declaredMode = null,
  useResolution = getUseResolution(item)
} = {}) {
  if (useResolution !== USE_RESOLUTIONS.BY_USE) return null;
  const available = getDeclaredUses(item, declaredMode).filter(key => isReactiveUse(key) === reactive);
  const requested = String(use ?? "").trim().toUpperCase() || null;
  const selected = requested ?? (available.length === 1 ? available[0] : null);
  const valid = available.includes(selected);
  return {
    use: valid ? selected : null,
    available,
    reasonCode: valid ? "OK" : !requested && available.length > 1 ? "ACTION_USE_REQUIRED" : "ACTION_USE_NOT_AVAILABLE",
    kind: valid ? ACTION_USES[selected].kind : !requested && available.length ? ACTION_USES[available[0]].kind : "reaction",
    resolutionResult: valid ? ACTION_USES[selected].resolutionResult : null
  };
}

export function assertActionUse(item, resolved) {
  if (!resolved || resolved.reasonCode === "OK") return;
  throw Object.assign(new Error(getActionUseReason(item, resolved)), { reasonCode: resolved.reasonCode });
}

export function getActionUseReason(item, { reasonCode }) {
  return reasonCode === "ACTION_USE_REQUIRED"
    ? `Elegí si usás ${item?.name} para atacar o para moverte.`
    : `${item?.name} no puede usarse de esa forma en este momento.`;
}

// Usos declarados; una modalidad con capacidades propias sólo puede restringirlos.
function getDeclaredUses(item, declaredMode) {
  const { capabilities } = resolveActionCapabilities(item);
  const own = Array.from(item?.system?.executionModes ?? [])
    .find(mode => mode?.modeId === declaredMode)?.capabilities ?? [];
  return Object.keys(ACTION_USES).filter(use =>
    capabilities.includes(use) && (own.length === 0 || own.includes(use)));
}

export function resolveActionDomain(item = {}, { response = false } = {}) {
  const system = item?.system ?? {};
  return normalizeOppositionDomain(
    response
      ? system.responseDomain ?? system.actionDomain ?? system.damageType
      : system.actionDomain ?? system.damageType
  );
}

export function resolveAllowedResponses(item = {}) {
  const explicit = normalizeList(item?.system?.allowedResponses, new Set([
    OPPOSITION_CAPABILITIES.DEFENSE,
    OPPOSITION_CAPABILITIES.DODGE,
    OPPOSITION_CAPABILITIES.COUNTERATTACK
  ]));
  const persisted = item?._source?.system;
  const explicitlyConfigured = persisted
    ? Object.hasOwn(persisted, "allowedResponses")
    : Object.hasOwn(item?.system ?? {}, "allowedResponses");
  const runtimeConfigured = Array.isArray(item?.system?.allowedResponses) &&
    item.system.allowedResponses.length > 0;
  return explicitlyConfigured || runtimeConfigured ? explicit : Array.from(DEFAULT_ALLOWED_RESPONSES);
}

export function getOppositionActionDefinition(item = {}, options = {}) {
  const mapped = resolveActionCapabilities(item, options);
  return {
    actionType: resolveActionIdentity(item),
    legacyActionType: item?.system?.actionType ?? null,
    capabilities: mapped.capabilities,
    legacyMapped: mapped.legacyMapped,
    actionDomain: resolveActionDomain(item),
    responseDomain: resolveActionDomain(item, { response: true }),
    allowedResponses: resolveAllowedResponses(item)
  };
}

function invalid(selectedCapability, reasonCode, humanReason, metadata = {}) {
  return { valid: false, selectedCapability, reasonCode, humanReason, metadata };
}

export function evaluateOppositionResponseEligibility({
  pendingAction,
  actor,
  item,
  selectedCapability = null,
  mode = null,
  guard = null,
  useResolution = getUseResolution(item),
  logger = null
} = {}) {
  const result = evaluateOppositionResponsePolicy({
    actionDefinition: pendingAction, actor, item, selectedCapability, mode, useResolution, logger
  });
  const selected = result.selectedCapability;
  const metadata = result.metadata;
  if (!pendingAction?.id) return invalid(selected, "NO_PENDING_ACTION", "No existe una oposición activa.", metadata);
  if (pendingAction.status !== "waiting-defense") {
    return invalid(selected, "OPPOSITION_NOT_WAITING", "La oposición ya no admite respuestas.", metadata);
  }
  if (!isPendingActionTarget(pendingAction, actor)) {
    return invalid(selected, "UNAUTHORIZED_TARGET", "El Actor no es el objetivo autorizado de esta oposición.", metadata);
  }
  if (!item || item.type !== "competencia") {
    return invalid(selected, "INVALID_RESPONSE_ITEM", "La acción de respuesta no existe o no es utilizable.", metadata);
  }
  if (result.reasonCode === "AMBIGUOUS_RESPONSE_CAPABILITY") return result;
  if (guard && (!guard.allowed || (guard.reactive && guard.opposition?.id !== pendingAction.id))) {
    return invalid(selected, "ACTION_GUARD_REJECTED", guard.reason ?? "La acción no pertenece a esta oposición.", metadata);
  }
  return result;
}

// Shared mechanical policy. Preflight has an action definition but no pending
// action yet; the authority additionally validates target, state and guard.
export function evaluateOppositionResponsePolicy({ useResolution = null, ...options } = {}) {
  return (useResolution ?? getUseResolution(options.item)) === USE_RESOLUTIONS.BY_USE
    ? evaluateResponseByUse(options)
    : evaluateResponseCapability(options);
}

/** Usos de la habilidad que pasan la política completa contra esa acción. */
export function listValidResponseUses(options) {
  const { available } = resolveActionUse({
    item: options.item, reactive: true, declaredMode: options.mode ?? null, useResolution: USE_RESOLUTIONS.BY_USE
  });
  return available.filter(use => evaluateResponseCapability({ ...options, selectedCapability: use }).valid);
}

// `by-use`: vale si al menos un uso vale; con varios se elige y el preset sólo sugiere.
function evaluateResponseByUse(options) {
  const { item, selectedCapability = null, mode = null } = options;
  const { available } = resolveActionUse({
    item, reactive: true, declaredMode: mode, useResolution: USE_RESOLUTIONS.BY_USE
  });
  const requested = String(selectedCapability ?? "").trim().toUpperCase();
  const validUses = listValidResponseUses(options);
  const preset = item?.system?.responseCapability ?? null;
  const use = requested || (validUses[0] ?? available[0] ?? "");
  const result = evaluateResponseCapability({ ...options, selectedCapability: use });
  const metadata = {
    ...result.metadata,
    useResolution: USE_RESOLUTIONS.BY_USE,
    availableUses: validUses,
    suggestedUse: validUses.includes(preset) ? preset : null
  };
  if (result.valid && !available.includes(use)) {
    return invalid(use, "CAPABILITY_NOT_DECLARED", "La modalidad elegida no admite ese uso.", metadata);
  }
  if (!requested && validUses.length > 1) {
    return invalid(null, "AMBIGUOUS_RESPONSE_CAPABILITY", "Elegí con qué uso respondés.", metadata);
  }
  return { ...result, metadata };
}

function evaluateResponseCapability({
  actionDefinition,
  actor,
  item,
  selectedCapability = null,
  mode = null,
  logger = null
} = {}) {
  const definition = getOppositionActionDefinition(item, { logger });
  const rawPreset = String(
    selectedCapability ?? item?.system?.responseCapability ?? ""
  ).trim().toUpperCase();
  const preset = rawPreset === "AUTO" ? "" : rawPreset;
  const candidates = definition.capabilities.filter(capability =>
    actionDefinition?.allowedResponses?.includes(capability)
  );
  const selected = preset || (candidates.length === 1 ? candidates[0] : null);
  const metadata = {
    actionType: definition.actionType,
    capabilities: definition.capabilities,
    actionDomain: actionDefinition?.actionDomain ?? null,
    responseDomain: definition.responseDomain,
    allowedResponses: Array.from(actionDefinition?.allowedResponses ?? []),
    mode: mode ?? null,
    itemUuid: item?.uuid ?? null,
    legacyMapped: definition.legacyMapped
  };

  if (!item || item.type !== "competencia") {
    return invalid(selected, "INVALID_RESPONSE_ITEM", "La acción de respuesta no existe o no es utilizable.", metadata);
  }
  if (!preset && candidates.length > 1) {
    return invalid(
      null,
      "AMBIGUOUS_RESPONSE_CAPABILITY",
      "La acción posee varias respuestas posibles y necesita un preset mecánico.",
      metadata
    );
  }
  if (!selected || !definition.capabilities.includes(selected)) {
    return invalid(selected, "CAPABILITY_NOT_DECLARED", "La acción no declara una capacidad reactiva válida.", metadata);
  }
  if (!definition.capabilities.includes(OPPOSITION_CAPABILITIES.REACTION)) {
    return invalid(selected, "REACTION_NOT_DECLARED", "La acción no está configurada como reacción.", metadata);
  }
  if (!actionDefinition?.allowedResponses?.includes(selected)) {
    return invalid(selected, "RESPONSE_NOT_ALLOWED", "La oposición no permite este tipo de respuesta.", metadata);
  }

  if (selected === OPPOSITION_CAPABILITIES.COUNTERATTACK) {
    if (!actionDefinition.actionDomain || !definition.responseDomain) {
      return invalid(selected, "COUNTERATTACK_DOMAIN_MISSING", "El contraataque no tiene un dominio mecánico válido.", metadata);
    }
    if (actionDefinition.actionDomain !== definition.responseDomain) {
      return invalid(
        selected,
        "COUNTERATTACK_DOMAIN_MISMATCH",
        `No puedes contraatacar un ataque ${actionDefinition.actionDomain === "MAGICAL" ? "mágico" : "físico"} con una respuesta ${definition.responseDomain === "MAGICAL" ? "mágica" : "física"}.`,
        metadata
      );
    }
    const classId = actor?.system?.identidad?.classId ?? null;
    const classDomain = actor?.system?.identidad?.classDomain ?? null;
    const policy = getCounterattackPolicyForClass(classId, classDomain);
    metadata.classPolicy = policy;
    const exceptionalDomains = normalizeList(item?.system?.counterattackDomainOverrides, VALID_DOMAINS);
    const permittedDomains = new Set([
      ...(policy?.counterattackDomains ?? []),
      ...exceptionalDomains
    ]);
    if (!policy || !permittedDomains.has(definition.responseDomain)) {
      return invalid(selected, "CLASS_POLICY_REJECTED", "La clase no permite contraatacar en ese dominio.", metadata);
    }
  }

  return {
    valid: true,
    selectedCapability: selected,
    reasonCode: "OK",
    humanReason: null,
    metadata
  };
}
