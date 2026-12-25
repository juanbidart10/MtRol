// =========================
// MTROL - ACTION EVALUATION (HUD-ENGINE-API · preparación pura común)
// =========================
// Contrato: docs/briefs/wave3-hud-01.md, «Contrato HUD-ENGINE-API» + «Delta R3 · API-01».
// `prepareActionEvaluation` es la ÚNICA preparación de la parte no aleatoria de una
// tirada. La consumen la ejecución (`resolverCompetencia`, `_executeAtributoRoll`) y la
// lectura (`describeAction`). No tira dados, no evalúa, no escribe documentos, no
// consume recursos, Preparación, Dharma ni turno, no usa sockets ni notificaciones.
// =========================

import { mtrolPrepararRollData } from "../rolls/formula-parser.js";
import { MTROL_CATEGORIES, normalizarCategoria } from "../core/categories.js";
import { resolveActionDefinition } from "./action-definition-resolver.js";
import {
  appendModifiersToFormula,
  DAMAGE_VARIANTS,
  getCanonicalDamageFormula,
  normalizeContextualModifiers,
  resolveDamageFormula,
  resolveDamageSourceAttribute,
  validateCanonicalFormula
} from "./combat-ability-policy.js";
import { getContextualUse, getUseResolution, isReactiveUse, resolveActionUse } from "./opposition-policy.js";
import { resolveSpellOrbRollBonus } from "../progression/orb-roll-bonus.js";
import { resolveOrbRollPassiveBonus } from "../progression/orb-passive-effects.js";

export const ACTION_EVALUATION_VERSION = 2;

// Mismo patrón de referencias que `Roll.replaceFormulaData` del núcleo.
const FORMULA_REFERENCE = /@([a-z.0-9_-]+)/gi;
const DICE_TERM = /^\(?\s*\d*\s*d\s*\d+/i;
const NUMERIC_TERM = /^-?\d+(?:\.\d+)?$/;

const REFERENCE_SOURCES = Object.freeze({
  atributos: "attribute",
  competencias: "competency",
  competenciasDado: "competency",
  mano: "equipment",
  manoDer: "equipment",
  manoIzq: "equipment",
  armas: "equipment",
  recursos: "resource",
  vitales: "vital"
});

// =========================
// HELPERS PUROS
// =========================

export function getCompetenciaRollFormula(item, {
  categoria = normalizarCategoria(
    item?.system?.categoria ?? MTROL_CATEGORIES.COMPETENCIA
  ),
  formulaFallback = null
} = {}) {

  const formulaManual =
    item.system?.formula?.toString().trim() ||
    item.system?.formulaTirada?.toString().trim() ||
    "";

  if (formulaManual) return formulaManual;

  if (categoria === MTROL_CATEGORIES.COMPETENCIA) {
    return formulaFallback;
  }

  return "";

}

function requiresTargetByCategory(categoria, danioFormula) {
  return [
    MTROL_CATEGORIES.COMBATE,
    MTROL_CATEGORIES.CONTRAATAQUE,
    MTROL_CATEGORIES.HECHIZO,
    MTROL_CATEGORIES.BASICO
  ].includes(categoria) && !!danioFormula;
}

export function requiresConfiguredTarget(item, categoria, danioFormula) {
  if (resolveActionDefinition(item).requiresOpposition) return true;
  if (item.system?.requiresTarget === true || item.system?.requiresTarget === "true") return true;
  if (item.system?.requiresOpposition === true || item.system?.requiresOpposition === "true") return true;
  return requiresTargetByCategory(categoria, danioFormula);
}

// Usos de una habilidad `by-use`, primero los del turno propio. Con consecuencia única, ninguno.
function listActionUses(item, mode) {
  return [false, true].flatMap(reactive =>
    (resolveActionUse({ item, reactive, declaredMode: mode })?.available ?? []).map(use => ({
      use,
      reactive,
      resolutionResult: resolveActionDefinition(item, { declaredMode: mode, use }).resolutionResult
    })));
}

// Las dos fórmulas de daño que puede usar el motor. `available`: la habilidad llega a
// tirar daño; la segunda nunca reemplaza a una normal que falta.
function buildDamageVariants(item, { mode, uses, data }) {
  const describe = variant => {
    const { formula, inherited } = resolveDamageFormula(item, mode, { variant });
    return { formula, resolved: formula ? normalizeRollRepresentation(formula, data).formula : "", inherited };
  };
  const normal = describe(DAMAGE_VARIANTS.NORMAL);
  const results = uses.length ? uses : [resolveActionDefinition(item, { declaredMode: mode })];
  return {
    normal,
    counterattack: {
      ...describe(DAMAGE_VARIANTS.COUNTERATTACK),
      available: normal.formula !== "" && results.some(entry => entry.resolutionResult === "damage")
    }
  };
}

export function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

function getPath(data, path) {
  return String(path).split(".").reduce((current, key) =>
    current === null || current === undefined ? undefined : current[key], data);
}

function isScalar(value) {
  return typeof value === "number" || typeof value === "string" || typeof value === "boolean";
}

export function normalizeFormulaText(formula) {
  return String(formula ?? "")
    .replace(/(\d*)[dD](\d+)/g, "$1d$2")
    .replace(/\s*([+\-*/])\s*/g, " $1 ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^- /, "-");
}

export function collectFormulaReferences(formula) {
  const seen = [];
  for (const match of String(formula ?? "").matchAll(FORMULA_REFERENCE)) {
    if (!seen.includes(match[1])) seen.push(match[1]);
  }
  return seen;
}

// Representación normalizada única de paridad (API-01 §3): las referencias se resuelven
// con el mismo rollData que recibe `Roll` y la comparación se hace sobre este objeto.
export function normalizeRollRepresentation(formula, data = {}) {
  const references = collectFormulaReferences(formula);
  const referenceData = {};
  const unresolved = [];
  for (const path of [...references].sort()) {
    const value = getPath(data, path);
    if (isScalar(value)) referenceData[path] = typeof value === "string" ? value.trim() : value;
    else unresolved.push(path);
  }
  const resolved = String(formula ?? "").replace(FORMULA_REFERENCE, (match, path) =>
    Object.hasOwn(referenceData, path) ? String(referenceData[path]) : match);
  return deepFreeze({
    formula: normalizeFormulaText(resolved),
    data: referenceData,
    unresolved
  });
}

function splitTopLevelTerms(formula) {
  const text = String(formula ?? "").trim();
  const terms = [];
  let depth = 0;
  let sign = 1;
  let buffer = "";
  const push = () => {
    const expression = buffer.trim();
    if (expression) terms.push({ sign, expression });
    buffer = "";
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth === 0 && (char === "+" || char === "-")) {
      const previous = text.slice(0, index).trim();
      const unary = !previous || /[+\-*/(]$/.test(previous);
      if (!unary) {
        push();
        sign = char === "-" ? -1 : 1;
        continue;
      }
    }
    buffer += char;
  }
  push();
  return terms;
}

function classifyTerm({ sign, expression }, { data, labels }) {
  const referenceMatch = expression.match(/^@([a-z.0-9_-]+)$/i);
  if (referenceMatch) {
    const path = referenceMatch[1];
    const root = path.split(".")[0];
    const value = getPath(data, path);
    const resolved = isScalar(value) ? String(value).trim() : null;
    const numeric = resolved !== null && NUMERIC_TERM.test(resolved) ? Number(resolved) : null;
    return {
      kind: numeric !== null ? "reference" : resolved !== null && DICE_TERM.test(resolved) ? "dice-reference" : "reference",
      label: labels?.[path] ?? `@${path}`,
      expression: `@${path}`,
      resolved,
      value: numeric === null ? null : sign * numeric,
      source: REFERENCE_SOURCES[root] ?? "actor-data",
      known: numeric !== null
    };
  }
  if (NUMERIC_TERM.test(expression)) {
    return {
      kind: "flat", label: expression, expression, resolved: expression,
      value: sign * Number(expression), source: "formula", known: true
    };
  }
  if (DICE_TERM.test(expression) && !/[*/]/.test(expression)) {
    return {
      kind: "dice", label: expression, expression, resolved: expression,
      value: null, source: "dice", known: false
    };
  }
  const resolved = expression.replace(FORMULA_REFERENCE, (match, path) => {
    const value = getPath(data, path);
    return isScalar(value) ? String(value) : match;
  });
  return {
    kind: "expression", label: expression, expression, resolved,
    value: null, source: "formula", known: false
  };
}

function stableStringify(value, seen = []) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (seen.includes(value)) return "\"[circular]\"";
  const nextSeen = [...seen, value];
  if (value instanceof Set) return stableStringify([...value].sort(), nextSeen);
  if (value instanceof Map) return stableStringify(Object.fromEntries(value), nextSeen);
  if (Array.isArray(value)) return `[${value.map(entry => stableStringify(entry, nextSeen)).join(",")}]`;
  return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${stableStringify(value[key], nextSeen)}`).join(",")}}`;
}

export function hashRevision(value) {
  let text;
  try {
    text = stableStringify(value);
  } catch (_error) {
    text = String(Date.now());
  }
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function documentRevision(document) {
  return {
    id: document?.id ?? document?._id ?? null,
    modified: document?._stats?.modifiedTime ?? null,
    digest: hashRevision({ system: document?.system ?? null, flags: document?.flags?.mtrol ?? null })
  };
}

function effectRevision(effect, parentId = null) {
  return {
    id: effect?.id ?? effect?._id ?? null,
    parent: parentId,
    disabled: effect?.disabled === true,
    modified: effect?._stats?.modifiedTime ?? null,
    changes: hashRevision(effect?.changes ?? effect?.system ?? null)
  };
}

function listCollection(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (typeof collection.values === "function") return Array.from(collection.values());
  return Array.from(collection);
}

// Fuentes leídas con su revisión (API-01 §2, §5). Incluye ActiveEffect del actor y
// embebidos en Items.
export function collectEvaluationSources(actor, { rollData = null, rollModifiers = [] } = {}) {
  const items = listCollection(actor?.items);
  const effects = [
    ...listCollection(actor?.effects).map(effect => effectRevision(effect, actor?.id ?? null)),
    ...items.flatMap(item => listCollection(item?.effects).map(effect => effectRevision(effect, item?.id ?? null)))
  ];
  return deepFreeze({
    attributes: { ...(actor?.system?.atributos ?? {}) },
    competencies: Object.fromEntries(Object.entries(rollData?.competencias ?? {})
      .filter(([, value]) => value !== 0)),
    equipment: {
      mano: rollData?.mano ?? null,
      manoDer: rollData?.manoDer ?? null,
      manoIzq: rollData?.manoIzq ?? null,
      items: items.map(documentRevision)
    },
    states: {
      statuses: [...(actor?.statuses ?? [])].map(String).sort(),
      estados: actor?.system?.estados ?? null
    },
    effects,
    contextual: rollModifiers.map(modifier => ({ ...modifier })),
    actor: documentRevision(actor)
  });
}

function readOnlyActorView(actor) {
  if (!actor || typeof actor.getRollData !== "function") return actor;
  // mtrolPrepararRollData asigna claves sobre el objeto que devuelve getRollData();
  // en Foundry ese objeto es `actor.system`. La lectura trabaja sobre una copia
  // superficial con los mismos valores para no tocar el actor.
  return Object.create(actor, {
    getRollData: { value: () => ({ ...(actor.getRollData() ?? {}) }) }
  });
}

export function snapshotTurnContext(context = null) {
  if (!context) return null;
  return {
    combatId: context.combatId ?? context.combat?.id ?? null,
    round: Number(context.round ?? 0),
    turn: Number(context.turn ?? -1),
    combatantId: context.combatant?.id ?? context.combatantId ?? null,
    actorUuid: context.actor?.uuid ?? context.actorUuid ?? null
  };
}

function snapshotTarget(targetToken) {
  if (!targetToken) return null;
  return {
    tokenUuid: targetToken.document?.uuid ?? targetToken.uuid ?? null,
    actorUuid: targetToken.actor?.uuid ?? null
  };
}

function buildConditionalFactors({ hasDice }) {
  if (!hasDice) {
    return [
      { id: "preparation", label: "Preparación", trigger: "preparation-consumed", source: "turn", value: null },
      { id: "roll-result-effects", label: "Efectos sobre el resultado", trigger: "roll-result", source: "effect", value: null }
    ];
  }
  return [
    { id: "preparation", label: "Preparación", trigger: "preparation-consumed", source: "turn", value: null },
    { id: "dharma", label: "Dharma", trigger: "dharma-spend", source: "dharma", value: null },
    { id: "critical-chain", label: "Cadena crítica", trigger: "natural-critical", source: "dice", value: null },
    { id: "fumble", label: "Pifia (total 0)", trigger: "fumble", source: "dice", value: null },
    { id: "roll-result-effects", label: "Efectos sobre el resultado", trigger: "roll-result", source: "effect", value: null }
  ];
}

function buildBreakdown({ baseFormula, modifiers, data, labels, orbRollBonus, orbPassiveBonus }) {
  const terms = splitTopLevelTerms(baseFormula).map(term => classifyTerm(term, { data, labels }));
  const known = [];
  terms.forEach((term, index) => {
    if (term.known && term.kind !== "dice") {
      known.push({
        id: `term:${index}`, label: term.label, expression: term.expression,
        value: term.value, source: term.source
      });
    }
  });
  for (const modifier of modifiers) {
    known.push({
      id: `modifier:${modifier.sourceId}`, label: modifier.label, expression: String(modifier.value),
      value: modifier.value, source: "contextual", sourceType: modifier.sourceType
    });
  }
  if (orbRollBonus?.bonus > 0) {
    known.push({
      id: `orb:${orbRollBonus.type}`, label: `Orbe ${orbRollBonus.name}`, expression: String(orbRollBonus.bonus),
      value: orbRollBonus.bonus, source: "orb", appliesUnless: "fumble"
    });
  }
  for (const passive of orbPassiveBonus?.sources ?? []) {
    known.push({
      id: `orb-passive:${passive.orbType}:${passive.passiveName}`, label: passive.passiveName,
      expression: String(passive.bonus), value: passive.bonus, source: "orb-passive", appliesUnless: "fumble"
    });
  }
  const hasDice = terms.some(term => ["dice", "dice-reference"].includes(term.kind));
  const hasOpaque = terms.some(term => term.kind === "expression" || (term.kind === "reference" && !term.known));
  const conditional = buildConditionalFactors({ hasDice });
  const knownTotal = known.reduce((sum, entry) => sum + Number(entry.value ?? 0), 0);
  return {
    terms,
    known,
    conditional,
    knownTotal,
    // API-01 §4: nunca se inventa un total con factores pendientes o dados.
    total: conditional.length === 0 && !hasDice && !hasOpaque ? knownTotal : null
  };
}

// =========================
// PREPARACIÓN PURA COMÚN
// =========================

export function prepareActionEvaluation({
  actor,
  item = null,
  attribute = null,
  mode = null,
  use = null,
  specialSlot = null,
  targetToken = null,
  rollModifiers = [],
  formulaFallback = null,
  turnContext = null,
  user = null,
  allowGmOnly = user?.isGM === true
} = {}) {
  if (!actor) throw new Error("prepareActionEvaluation requiere actor.");
  if (!item && !attribute) throw new Error("prepareActionEvaluation requiere item o attribute.");

  const kind = item ? "item" : "attribute";
  const modifiers = item
    ? normalizeContextualModifiers(rollModifiers, { allowGmOnly })
    : [];

  let categoria = null;
  let nivel = null;
  let baseFormula = "";
  let damageFormula = "";
  let declaredModeDamageFormula = "";
  let requiresTarget = false;
  let actionUse = null;
  let validation = { valid: true, formula: "", errors: [] };

  if (item) {
    nivel = Number(item.system?.nivel ?? 1);
    categoria = normalizarCategoria(item.system?.categoria ?? MTROL_CATEGORIES.COMPETENCIA);
    // Igual que la ejecución vigente: la fórmula de daño del objetivo se resuelve sin modo.
    damageFormula = getCanonicalDamageFormula(item);
    declaredModeDamageFormula = getCanonicalDamageFormula(item, mode);
    baseFormula = getCompetenciaRollFormula(item, { categoria, formulaFallback }) ?? "";
    if (baseFormula) validation = validateCanonicalFormula(baseFormula, { label: "formula" });
    const requestedUse = use ?? getContextualUse(mode);
    actionUse = resolveActionUse({
      item, use: requestedUse, reactive: isReactiveUse(requestedUse), declaredMode: mode
    })?.use ?? null;
    requiresTarget = mode !== "movement" && actionUse !== "MOVEMENT" &&
      requiresConfiguredTarget(item, categoria, damageFormula);
  } else {
    const value = Number(actor.system?.atributos?.[attribute] ?? 0);
    baseFormula = `1d10 + ${value}`;
  }

  const effectiveFormula = baseFormula ? appendModifiersToFormula(baseFormula, modifiers) : "";
  const { data, etiquetas } = mtrolPrepararRollData(readOnlyActorView(actor));
  const normalized = normalizeRollRepresentation(effectiveFormula, data);
  const references = collectFormulaReferences(effectiveFormula).map(path => ({
    reference: `@${path}`,
    path,
    label: etiquetas?.[path] ?? `@${path}`,
    source: REFERENCE_SOURCES[path.split(".")[0]] ?? "actor-data",
    value: Object.hasOwn(normalized.data, path) ? normalized.data[path] : null,
    resolved: Object.hasOwn(normalized.data, path)
  }));

  const orbRollBonus = item ? resolveSpellOrbRollBonus(actor, item) : { bonus: 0 };
  const orbPassiveBonus = item ? resolveOrbRollPassiveBonus(actor, item) : { bonus: 0, sources: [] };
  const breakdown = buildBreakdown({
    baseFormula,
    modifiers,
    data,
    labels: etiquetas,
    orbRollBonus,
    orbPassiveBonus
  });

  const uses = item ? listActionUses(item, mode) : [];
  const variants = item ? buildDamageVariants(item, { mode, uses, data }) : null;

  const sources = collectEvaluationSources(actor, { rollData: data, rollModifiers: modifiers });
  const inputs = {
    actorRef: { uuid: actor.uuid ?? null, id: actor.id ?? null },
    itemRef: item ? { uuid: item.uuid ?? null, id: item.id ?? null, type: item.type ?? null } : null,
    attribute: item ? null : attribute,
    mode: mode ?? null,
    use: actionUse,
    specialSlot: specialSlot ?? null,
    target: snapshotTarget(targetToken),
    rollModifiers: modifiers,
    formulaFallback: formulaFallback ?? null,
    sources,
    turnContext: snapshotTurnContext(turnContext),
    user: user ? { id: user.id ?? null, isGM: user.isGM === true } : null
  };

  const revisionKey = hashRevision({
    version: ACTION_EVALUATION_VERSION,
    kind,
    actorRef: inputs.actorRef,
    itemRef: inputs.itemRef,
    attribute: inputs.attribute,
    mode: inputs.mode,
    use: inputs.use,
    uses,
    damage: item ? {
      useResolution: getUseResolution(item),
      variants,
      sourceAttributes: Object.values(DAMAGE_VARIANTS).map(variant => resolveDamageSourceAttribute(item, { variant }))
    } : null,
    specialSlot: inputs.specialSlot,
    target: inputs.target,
    formulaFallback: inputs.formulaFallback,
    turnContext: inputs.turnContext,
    user: inputs.user,
    sources
  });

  return deepFreeze({
    version: ACTION_EVALUATION_VERSION,
    kind,
    inputs,
    categoria,
    nivel,
    formula: {
      configured: baseFormula,
      // Cadena que recibe `mtrolRoll`/`Roll` en la ejecución (referencias sin resolver).
      effective: effectiveFormula,
      resolved: normalized.formula,
      normalized,
      references,
      valid: validation.valid,
      errors: [...(validation.errors ?? [])]
    },
    damage: {
      formula: damageFormula,
      declaredModeFormula: declaredModeDamageFormula,
      resolved: damageFormula ? normalizeRollRepresentation(damageFormula, data).formula : "",
      variants
    },
    uses,
    requiresTarget,
    breakdown,
    revisionKey
  });
}

// Lectura: ¿sigue vigente un PreparedAction mostrado? (API-01 §5). La ejecución nunca
// reutiliza uno viejo: siempre vuelve a preparar en la frontera.
export function isPreparedActionCurrent(prepared, inputs) {
  try {
    return prepared?.revisionKey === prepareActionEvaluation(inputs).revisionKey;
  } catch (_error) {
    return false;
  }
}
