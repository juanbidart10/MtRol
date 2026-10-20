import {
  getOppositionActionDefinition,
  resolveActionCapabilities,
  resolveActionDomain,
  resolveActionIdentity
} from "../actions/opposition-policy.js";
import {
  getItemDamageFormula,
  getItemResolutionResult
} from "../actions/action-definition-resolver.js";
import { calcularConsumoMP } from "../combat/mp-engine.js";

export const LEGACY_CENSUS_VERSION = 1;

export const LEGACY_FIELD_NAMES = Object.freeze([
  "categoria", "actionType", "actionIdentity", "effect", "capabilities",
  "responseCapability", "allowedResponses", "defenseType", "oppositionType",
  "actionDomain", "responseDomain", "damageType", "resolutionResult",
  "executesDamage", "ejecutaDanio", "damageMode", "damageResolution",
  "damageFormula", "danio", "costeMP", "costoMP", "damageCostType",
  "nivel", "requiresOpposition", "requiresTarget", "rol", "executionModes"
]);

const LEGACY_CLASS = Object.freeze({
  F01: "L2", F02: "L2", F03: "L2", F04: "L2", F05: "L2", F06: "L2",
  F07: "L2", F08: "L2", F09: "L1", F10: "L2", F11: "L1", F12: "L2",
  F13: "L2", F14: "L2", F15: "L1", F16: "L2", F17: "L2", F18: "L1",
  F19: "L2", F20: "L1", F21: "L1", F22: "L3", F23: "L3", F24: "L3",
  F25: "L4", F26: "L5"
});

const LEGACY_RANK = Object.freeze({ L1: 5, L2: 4, L3: 3, L4: 2, L5: 1 });
const KNOWN_CATEGORIES = Object.freeze(["pasiva", "basico", "competencia", "hechizo", "contraataque", "combate"]);
const COUNTER_COST_CATEGORIES = Object.freeze(["contraataque", "combate"]);

function clone(value) {
  if (value === undefined) return undefined;
  if (globalThis.foundry?.utils?.deepClone) return foundry.utils.deepClone(value);
  return structuredClone(value);
}

function own(object, key) {
  return Object.prototype.hasOwnProperty.call(object ?? {}, key);
}

function upper(value) {
  return String(value ?? "").trim().toUpperCase();
}

function lower(value) {
  return String(value ?? "").trim().toLowerCase();
}

function persistedSystem(item) {
  return item?._source?.system ?? item?.system ?? {};
}

export function captureLegacyRaw(item) {
  const system = persistedSystem(item);
  return Object.freeze(Object.fromEntries(
    LEGACY_FIELD_NAMES.filter(key => own(system, key)).map(key => [key, clone(system[key])])
  ));
}

function inferCapabilitySources(raw, derivedCapabilities) {
  const explicit = Array.isArray(raw.capabilities) && raw.capabilities.length > 0;
  if (explicit) return Object.fromEntries(derivedCapabilities.map(value => [value, "EXPLICIT_ARRAY"]));
  const sources = {};
  const actionType = String(raw.actionType ?? "");
  const category = lower(raw.categoria);
  const defenseType = lower(raw.defenseType);
  const oppositionType = lower(raw.oppositionType);
  for (const capability of derivedCapabilities) {
    if (capability === "OFFENSIVE") sources[capability] = category === "contraataque" ? "CATEGORY" :
      raw.effect === "damage" ? "EFFECT_DAMAGE" : "ACTION_TYPE";
    else if (capability === "DEFENSE") sources[capability] = "ACTION_TYPE";
    else if (capability === "DODGE") sources[capability] = defenseType === "dodge" ? "DEFENSE_TYPE" : "OPPOSITION_TYPE";
    else if (capability === "COUNTERATTACK") sources[capability] = "CATEGORY";
    else if (capability === "MOVEMENT") sources[capability] = actionType === "movement" ? "ACTION_TYPE" : "CATEGORY";
    else if (capability === "REACTION") sources[capability] = category === "contraataque" ? "CATEGORY" :
      (defenseType === "dodge" || oppositionType === "dodge") ? "DEFENSE_TYPE" : "ACTION_TYPE";
  }
  return sources;
}

function dependencyIds(item, raw, derived) {
  const ids = new Set();
  const explicitCapabilities = Array.isArray(raw.capabilities) && raw.capabilities.length > 0;
  if (!own(raw, "actionIdentity") || !raw.actionIdentity) {
    if (raw.actionType) ids.add("F01");
    else if (raw.categoria) ids.add("F02");
  }
  if (!explicitCapabilities) {
    const caps = new Set(derived.capabilities ?? []);
    if (caps.has("OFFENSIVE") && (raw.actionType || raw.effect === "damage")) ids.add("F03");
    if (caps.has("MOVEMENT") && raw.actionType === "movement") ids.add("F04");
    if (caps.has("DEFENSE") && raw.actionType === "defense") ids.add("F05");
    if (caps.has("DODGE")) ids.add("F06");
    if (caps.has("MOVEMENT") && lower(raw.categoria) === "hechizo") ids.add("F07");
    if (caps.has("COUNTERATTACK") && lower(raw.categoria) === "contraataque") ids.add("F08");
  }
  if (!raw.actionDomain && raw.damageType) ids.add("F09");
  if (!raw.responseDomain && raw.actionDomain) ids.add("F10");
  if (!raw.responseDomain && !raw.actionDomain && raw.damageType) ids.add("F11");
  if (!own(raw, "allowedResponses")) ids.add("F12");
  if (!own(raw, "resolutionResult")) ids.add("F13");
  if (!own(raw, "requiresOpposition") && (raw.actionType || raw.effect === "damage")) ids.add("F14");
  if (!raw.damageFormula && raw.danio) ids.add("F15");
  if (!own(raw, "resolutionResult") && (raw.actionType || raw.defenseType || raw.effect)) ids.add("F16");
  if (!own(raw, "damageFormula") && raw.danio) ids.add("F17");
  if (!own(raw, "executesDamage") && own(raw, "ejecutaDanio")) ids.add("F18");
  if (!own(raw, "damageResolution") || !own(raw, "damageMode") || !own(raw, "damageCostType")) ids.add("F19");
  if (raw.categoria) ids.add("F20");
  if (!KNOWN_CATEGORIES.includes(lower(raw.categoria)) && (own(raw, "costeMP") || own(raw, "costoMP"))) ids.add("F21");
  if (lower(item?.name) === "cadenas infernales" && !raw.actionType && !raw.effect && !raw.defenseType &&
      !own(raw, "requiresTarget") && !own(raw, "requiresOpposition") && !raw.oppositionType) ids.add("F26");
  return Array.from(ids).sort();
}

function highestLegacyClass(ids) {
  return ids.map(id => LEGACY_CLASS[id]).filter(Boolean)
    .sort((a, b) => LEGACY_RANK[b] - LEGACY_RANK[a])[0] ?? null;
}

function domainSource(raw, response = false) {
  if (response) {
    if (raw.responseDomain) return "EXPLICIT";
    if (raw.actionDomain) return "FROM_ACTION_DOMAIN";
    if (raw.damageType) return "FROM_DAMAGE_TYPE";
    return "UNRESOLVED";
  }
  if (raw.actionDomain) return "EXPLICIT";
  if (raw.damageType) return "FROM_DAMAGE_TYPE";
  return "UNRESOLVED";
}

function identitySource(raw) {
  if (raw.actionIdentity) return "EXPLICIT";
  if (raw.actionType) return "ACTION_TYPE";
  if (raw.categoria) return "CATEGORY";
  return "SPECIAL_DEFAULT";
}

function contradictions(raw, derived) {
  const found = [];
  const explicitCaps = Array.isArray(raw.capabilities) ? raw.capabilities.map(upper) : [];
  if (explicitCaps.includes("COUNTERATTACK") && !COUNTER_COST_CATEGORIES.includes(lower(raw.categoria))) {
    found.push({ code: "COUNTERATTACK_COST_CATEGORY_MISMATCH", modern: explicitCaps, legacy: raw.categoria });
  }
  if (raw.actionDomain && raw.damageType && upper(raw.actionDomain) !== upper(raw.damageType)) {
    found.push({ code: "ACTION_DOMAIN_DAMAGE_TYPE_MISMATCH", modern: raw.actionDomain, legacy: raw.damageType });
  }
  if (explicitCaps.includes("COUNTERATTACK") && raw.responseDomain && derived.actionDomain &&
      upper(raw.responseDomain) !== upper(derived.actionDomain)) {
    found.push({ code: "COUNTERATTACK_RESPONSE_DOMAIN_MISMATCH", actionDomain: derived.actionDomain, responseDomain: raw.responseDomain });
  }
  return found;
}

function classify(item, raw, dependencies, foundContradictions) {
  if (foundContradictions.length) return "INCONSISTENT";
  if (item?.type !== "competencia") return "UNKNOWN";
  const essentialLegacy = dependencies.some(id => ["F03", "F04", "F05", "F06", "F07", "F08", "F09", "F11", "F13", "F14", "F15", "F18", "F26"].includes(id));
  const hasModern = Boolean(raw.actionIdentity || (Array.isArray(raw.capabilities) && raw.capabilities.length) ||
    raw.actionDomain || raw.responseDomain || raw.resolutionResult || raw.damageFormula);
  if (essentialLegacy && hasModern) return "MIXED";
  if (essentialLegacy) return "LEGACY";
  return hasModern ? "MODERN" : "UNKNOWN";
}

function resolveCost(actor, item) {
  if (!actor) return { status: "UNRESOLVED", reason: "ACTOR_CONTEXT_UNAVAILABLE" };
  try {
    const result = calcularConsumoMP(actor, item);
    return {
      status: "RESOLVED", cost: result.costoTotal, stackable: result.stackea,
      category: result.categoria, affordable: result.exito
    };
  } catch (error) {
    return { status: "UNRESOLVED", reason: error.message };
  }
}

export function inspectLegacyItem(item, context = {}) {
  const raw = captureLegacyRaw(item);
  const mapped = resolveActionCapabilities(item);
  const definition = getOppositionActionDefinition(item);
  const derived = {
    actionIdentity: resolveActionIdentity(item),
    actionIdentitySource: identitySource(raw),
    capabilities: Array.from(mapped.capabilities),
    capabilitySources: inferCapabilitySources(raw, mapped.capabilities),
    actionDomain: resolveActionDomain(item),
    actionDomainSource: domainSource(raw),
    responseDomain: resolveActionDomain(item, { response: true }),
    responseDomainSource: domainSource(raw, true),
    allowedResponses: Array.from(definition.allowedResponses ?? []),
    resolutionResult: getItemResolutionResult(item),
    damageFormula: getItemDamageFormula(item),
    damageFormulaSource: raw.damageFormula ? "EXPLICIT" : raw.danio ? "DANIO_FALLBACK" : "NONE",
    executesDamage: own(raw, "executesDamage") ? raw.executesDamage : own(raw, "ejecutaDanio") ? raw.ejecutaDanio : "UNRESOLVED",
    executesDamageSource: own(raw, "executesDamage") ? "EXPLICIT" : own(raw, "ejecutaDanio") ? "EJECUTA_DANIO" : "UNRESOLVED",
    cost: resolveCost(context.actor ?? null, item)
  };
  const dependencies = dependencyIds(item, raw, derived);
  const foundContradictions = contradictions(raw, derived);
  const classification = classify(item, raw, dependencies, foundContradictions);
  const effectiveCounterattack = derived.capabilities.includes("COUNTERATTACK");
  const counterattackClass = !effectiveCounterattack ? null :
    foundContradictions.some(entry => entry.code === "COUNTERATTACK_COST_CATEGORY_MISMATCH") ? "C3" :
      foundContradictions.some(entry => entry.code.includes("DOMAIN")) ? "C4" :
        (!derived.responseDomain || !derived.damageFormula) ? "C5" :
          dependencies.some(id => ["F08", "F11", "F15"].includes(id)) ? "C2" : "C1";
  return Object.freeze({
    uuid: String(item?.uuid ?? context.uuid ?? ""),
    id: String(item?.id ?? item?._id ?? ""),
    name: String(item?.name ?? ""),
    documentType: item?.documentName ?? "Item",
    itemType: item?.type ?? null,
    source: context.source ?? "unknown",
    sourceType: context.sourceType ?? "unknown",
    actorUuid: context.actor?.uuid ?? null,
    actorName: context.actor?.name ?? null,
    pack: context.pack ?? null,
    raw,
    derived: Object.freeze(derived),
    classification,
    legacyDependencies: Object.freeze(dependencies),
    legacyDependencyCount: dependencies.length,
    highestLegacyClass: highestLegacyClass(dependencies),
    inconsistencies: Object.freeze(foundContradictions),
    counterattack: effectiveCounterattack ? Object.freeze({ classification: counterattackClass }) : null
  });
}

function values(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (Array.isArray(collection.contents)) return collection.contents;
  if (typeof collection.values === "function") return Array.from(collection.values());
  return Array.from(collection);
}

function addUnique(target, seen, item, context) {
  const inspected = inspectLegacyItem(item, context);
  const key = inspected.uuid || `${context.sourceType}:${context.pack ?? ""}:${inspected.id}`;
  if (seen.has(key)) return false;
  seen.add(key);
  target.push(inspected);
  return true;
}

export async function collectLegacyWorldDocuments(gameRef = globalThis.game) {
  if (!gameRef) throw new Error("Foundry game no está disponible.");
  const documents = [];
  const seen = new Set();
  for (const item of values(gameRef.items)) addUnique(documents, seen, item, { source: "game.items", sourceType: "world" });
  for (const actor of values(gameRef.actors)) {
    for (const item of values(actor?.items)) addUnique(documents, seen, item, {
      source: "game.actors", sourceType: "embedded", actor
    });
  }
  for (const scene of values(gameRef.scenes)) {
    for (const token of values(scene?.tokens)) {
      const actor = token?.actor;
      if (!actor?.isToken) continue;
      for (const item of values(actor.items)) addUnique(documents, seen, item, {
        source: `scene:${scene.uuid ?? scene.id}`, sourceType: "synthetic", actor
      });
    }
  }
  for (const pack of values(gameRef.packs)) {
    const documentName = pack?.documentName ?? pack?.metadata?.type;
    if (!['Item', 'Actor'].includes(documentName) || typeof pack?.getDocuments !== "function") continue;
    const packed = await pack.getDocuments();
    if (documentName === "Item") {
      for (const item of values(packed)) addUnique(documents, seen, item, {
        source: "game.packs", sourceType: "compendium", pack: pack.collection ?? pack.metadata?.id ?? null
      });
    } else {
      for (const actor of values(packed)) for (const item of values(actor?.items)) addUnique(documents, seen, item, {
        source: "game.packs.actor", sourceType: "compendium", actor,
        pack: pack.collection ?? pack.metadata?.id ?? null
      });
    }
  }
  return documents;
}

function increment(record, key) {
  record[key] = (record[key] ?? 0) + 1;
}

export function summarizeLegacyCensus(documents) {
  const summary = {
    documentsInspected: documents.length,
    byOrigin: { world: 0, embedded: 0, compendium: 0, synthetic: 0, unknown: 0 },
    classifications: { MODERN: 0, MIXED: 0, LEGACY: 0, INCONSISTENT: 0, UNKNOWN: 0 },
    legacyClasses: { L1: 0, L2: 0, L3: 0, L4: 0, L5: 0, none: 0 },
    withL1Dependency: 0,
    counterattacks: 0,
    counterattackRisks: 0,
    damageTypeToDomain: 0,
    danioToDamageFormula: 0,
    categoriaToCapability: 0,
    cadenasInfernales: 0,
    domains: { actionExplicit: 0, actionFromDamageType: 0, responseExplicit: 0, responseFromActionDomain: 0, responseFromDamageType: 0 },
    damageFormula: { explicit: 0, danioFallback: 0, none: 0 },
    executesDamage: { explicit: 0, ejecutaDanioFallback: 0, unresolved: 0 },
    actionIdentity: { explicit: 0, actionType: 0, category: 0, specialDefault: 0 },
    capabilities: {}
  };
  for (const doc of documents) {
    increment(summary.byOrigin, doc.sourceType in summary.byOrigin ? doc.sourceType : "unknown");
    increment(summary.classifications, doc.classification);
    increment(summary.legacyClasses, doc.highestLegacyClass ?? "none");
    if (doc.highestLegacyClass === "L1") summary.withL1Dependency += 1;
    if (doc.counterattack) {
      summary.counterattacks += 1;
      if (!["C1", "C2"].includes(doc.counterattack.classification)) summary.counterattackRisks += 1;
    }
    if (["F09", "F11"].some(id => doc.legacyDependencies.includes(id))) summary.damageTypeToDomain += 1;
    if (doc.legacyDependencies.includes("F15")) summary.danioToDamageFormula += 1;
    if (doc.legacyDependencies.includes("F08")) summary.categoriaToCapability += 1;
    if (doc.legacyDependencies.includes("F26")) summary.cadenasInfernales += 1;
    const ds = doc.derived;
    if (ds.actionDomainSource === "EXPLICIT") summary.domains.actionExplicit += 1;
    if (ds.actionDomainSource === "FROM_DAMAGE_TYPE") summary.domains.actionFromDamageType += 1;
    if (ds.responseDomainSource === "EXPLICIT") summary.domains.responseExplicit += 1;
    if (ds.responseDomainSource === "FROM_ACTION_DOMAIN") summary.domains.responseFromActionDomain += 1;
    if (ds.responseDomainSource === "FROM_DAMAGE_TYPE") summary.domains.responseFromDamageType += 1;
    increment(summary.damageFormula, ds.damageFormulaSource === "EXPLICIT" ? "explicit" : ds.damageFormulaSource === "DANIO_FALLBACK" ? "danioFallback" : "none");
    increment(summary.executesDamage, ds.executesDamageSource === "EXPLICIT" ? "explicit" : ds.executesDamageSource === "EJECUTA_DANIO" ? "ejecutaDanioFallback" : "unresolved");
    increment(summary.actionIdentity, ds.actionIdentitySource === "EXPLICIT" ? "explicit" : ds.actionIdentitySource === "ACTION_TYPE" ? "actionType" : ds.actionIdentitySource === "CATEGORY" ? "category" : "specialDefault");
    for (const capability of ds.capabilities) {
      summary.capabilities[capability] ??= { explicit: 0, inferred: 0 };
      const explicit = ds.capabilitySources[capability] === "EXPLICIT_ARRAY";
      summary.capabilities[capability][explicit ? "explicit" : "inferred"] += 1;
    }
  }
  return summary;
}

export function buildLegacyCensusManifest(documents, metadata = {}) {
  const legacyDependencies = Object.fromEntries(Object.keys(LEGACY_CLASS).map(id => [id, {
    class: LEGACY_CLASS[id], observed: documents.filter(doc => doc.legacyDependencies.includes(id)).length
  }]));
  const semanticGroups = new Map();
  for (const doc of documents) {
    const signature = JSON.stringify([lower(doc.name), doc.itemType, doc.raw]);
    const group = semanticGroups.get(signature) ?? [];
    group.push({ uuid: doc.uuid, name: doc.name, sourceType: doc.sourceType });
    semanticGroups.set(signature, group);
  }
  const possibleSemanticDuplicates = Array.from(semanticGroups.values()).filter(group => group.length > 1);
  return {
    metadata: {
      schemaVersion: LEGACY_CENSUS_VERSION,
      generatedAt: new Date().toISOString(),
      readOnly: true,
      ...metadata
    },
    summary: summarizeLegacyCensus(documents),
    documents,
    counterattacks: documents.filter(doc => doc.counterattack),
    legacyDependencies,
    inconsistencies: documents.filter(doc => doc.inconsistencies.length).map(doc => ({ uuid: doc.uuid, entries: doc.inconsistencies })),
    unknown: documents.filter(doc => doc.classification === "UNKNOWN").map(doc => ({ uuid: doc.uuid, name: doc.name, sourceType: doc.sourceType })),
    possibleSemanticDuplicates
  };
}

export function serializeLegacyCensus(manifest) {
  return JSON.stringify(manifest, null, 2);
}

export async function runLegacyWorldCensus({ gameRef = globalThis.game, log = true } = {}) {
  const documents = await collectLegacyWorldDocuments(gameRef);
  const manifest = buildLegacyCensusManifest(documents, {
    worldId: gameRef?.world?.id ?? null,
    systemId: gameRef?.system?.id ?? null,
    systemVersion: gameRef?.system?.version ?? null,
    foundryVersion: gameRef?.version ?? globalThis.game?.release?.version ?? null
  });
  if (log) console.info("MTROL | LEGACY WORLD CENSUS | READ ONLY", manifest);
  return manifest;
}
