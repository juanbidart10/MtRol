// =========================
// MTROL - ATTRIBUTE ROLL FORMULA
// =========================
// FORGE-01 E3. Funciones puras para `@atributosTirada.<atributo>`:
// - análisis de la fórmula (sólo sumandos positivos de primer nivel);
// - expansión a un d10 etiquetado más el bonificador;
// - identidad y valor de cada componente a partir de la traza del motor.
//
// Este módulo no tira dados, no escribe y no consulta pasivas.
// =========================

import { MTROL_EFFECT_ATTRIBUTE_KEYS } from "../effects/effect-types.js";

const REFERENCE_ROOT = "atributosTirada";
const EXACT_REFERENCE = /^@atributosTirada\.([A-Za-z0-9_]+)$/;
const RESERVED_LABEL = /\[\s*mtrol:/i;
const COMPONENT_FLAVOR_PREFIX = "mtrol:";
const COMPONENT_FACES = 10;
const OPENERS = "([{";
const CLOSERS = ")]}";

function hasReference(text) {
  return text.includes(REFERENCE_ROOT);
}

/**
 * Separa los sumandos de primer nivel. `+` y `-` sólo separan después de un
 * operando: en `2 * +x` el signo pertenece a `x` y no abre un sumando nuevo.
 * Devuelve null si los paréntesis no cierran o falta un operando.
 */
export function splitTopLevelTerms(text) {
  const terms = [];
  const stack = [];
  let sign = 1, start = 0, previous = "";

  const push = end => {
    const raw = text.slice(start, end);
    if (!raw.trim()) return false;
    const leading = raw.length - raw.trimStart().length;
    terms.push({ sign, text: raw.trim(), start: start + leading, end: start + raw.trimEnd().length });
    return true;
  };

  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (stack.at(-1) === "[") {
      // Dentro de una etiqueta todo es texto.
      if (character === "]") stack.pop();
      previous = character;
      continue;
    }
    if (OPENERS.includes(character)) stack.push(character);
    else if (CLOSERS.includes(character)) {
      if (stack.pop() !== OPENERS[CLOSERS.indexOf(character)]) return null;
    } else if (!stack.length && (character === "+" || character === "-")) {
      const leadingSign = previous === "" && !terms.length;
      if (!leadingSign && /[\w.)\]}]/.test(previous)) {
        if (!push(index)) return null;
        start = index + 1;
        sign = character === "+" ? 1 : -1;
      } else if (leadingSign) {
        start = index + 1;
        sign = character === "+" ? 1 : -1;
      }
    }
    if (character.trim()) previous = character;
  }
  if (stack.length || !push(text.length)) return null;
  return terms;
}

// Comparadores, condicionales y comas de primer nivel atan menos que `+`: con
// ellos, un sumando visible no es un sumando de la fórmula completa. Los
// comparadores de modificadores de dado (`cs>=7`) sí se admiten.
function isPlainSum(text) {
  let depth = 0, flat = "";
  for (const character of text) {
    if (OPENERS.includes(character)) depth++;
    else if (CLOSERS.includes(character)) { depth--; flat += "0"; }
    else if (depth === 0) flat += character;
  }
  flat = flat.replace(/@[A-Za-z0-9_.]+/g, "0");
  return !/[?:,;&|^~]/.test(flat) && !/(?:^|[^A-Za-z<>=!])[<>=!]/.test(flat);
}

/**
 * Una fórmula sin `@atributosTirada` es válida para este análisis, sea cual sea
 * su contenido; su validación general sigue siendo de `validateCanonicalFormula`.
 */
export function parseAttributeRollFormula(formula) {
  const text = String(formula ?? "");
  const errors = [];
  const references = [];
  const result = () => Object.freeze({
    valid: errors.length === 0,
    errors: Object.freeze(errors),
    attributes: Object.freeze(errors.length ? [] : references.map(reference => reference.attribute)),
    references: Object.freeze(errors.length ? [] : references)
  });

  if (RESERVED_LABEL.test(text)) errors.push("La etiqueta [mtrol: es reservada.");
  if (!hasReference(text)) return result();

  const terms = splitTopLevelTerms(text);
  if (!terms) {
    errors.push("La fórmula está incompleta o sus paréntesis no cierran.");
    return result();
  }
  if (!isPlainSum(text)) {
    errors.push("@atributosTirada sólo puede usarse en una suma simple.");
    return result();
  }
  for (const term of terms) {
    if (!hasReference(term.text)) continue;
    const match = EXACT_REFERENCE.exec(term.text);
    if (!match || term.sign !== 1) {
      errors.push(`@atributosTirada sólo puede sumarse, sin multiplicar, restar ni anidar: ${term.text}.`);
      continue;
    }
    const attribute = match[1];
    if (!MTROL_EFFECT_ATTRIBUTE_KEYS.includes(attribute)) {
      errors.push(`Atributo desconocido: @atributosTirada.${attribute}.`);
    } else if (references.some(reference => reference.attribute === attribute)) {
      errors.push(`El atributo ${attribute} aparece dos veces en @atributosTirada.`);
    } else {
      references.push(Object.freeze({ attribute, start: term.start, end: term.end }));
    }
  }
  return result();
}

// Número y no `@atributos.x`: el multiplicador legacy no debe alcanzarlo.
function componentTerm(attribute, bonus) {
  return `(1d${COMPONENT_FACES}[${COMPONENT_FLAVOR_PREFIX}attr:${attribute}] ${bonus < 0 ? "-" : "+"} ${Math.abs(bonus)})`;
}

/** Datos para que Roll resuelva la referencia donde no hay ajuste por componente. */
export function buildAttributeRollData(attributes = {}) {
  return Object.fromEntries(MTROL_EFFECT_ATTRIBUTE_KEYS
    .filter(attribute => Number.isFinite(Number(attributes?.[attribute] ?? NaN)))
    .map(attribute => [attribute, componentTerm(attribute, Number(attributes[attribute]))]));
}

/** Reemplaza cada referencia por `(1d10[mtrol:attr:x] + n)`. El resto queda byte a byte. */
export function expandAttributeRollFormula(formula, attributes = {}) {
  const text = String(formula ?? "");
  const parsed = parseAttributeRollFormula(text);
  if (!parsed.valid) {
    throw Object.assign(new Error(parsed.errors.join(" ")), { reasonCode: "ATTRIBUTE_ROLL_FORMULA_INVALID" });
  }

  const components = [];
  let expanded = "", cursor = 0;
  for (const { attribute, start, end } of parsed.references) {
    const raw = Object.hasOwn(attributes ?? {}, attribute) ? attributes[attribute] : null;
    const bonus = raw === null || raw === "" ? NaN : Number(raw);
    if (!Number.isFinite(bonus)) {
      throw Object.assign(new Error(`El personaje no tiene un valor válido de ${attribute}.`), {
        reasonCode: "ATTRIBUTE_ROLL_VALUE_INVALID"
      });
    }
    const componentId = `attr:${attribute}`;
    expanded += text.slice(cursor, start) + componentTerm(attribute, bonus);
    cursor = end;
    components.push(Object.freeze({ componentId, attribute, bonus }));
  }
  return { formula: expanded + text.slice(cursor), components };
}

const D10_POOL = /^(\d*)d10$/i;
const FLAT_REFERENCE = /^@atributos\.([A-Za-z0-9_]+)$/;

/**
 * Fórmulas anteriores a la Forja: el atributo se tira como `1d10 + @atributos.x`.
 * Convierte el dado y el bonificador en `@atributosTirada.x` para los atributos
 * indicados, y así ese dado queda identificado. A cada atributo le corresponde:
 * 1. el d10 escrito justo antes; si no hay,
 * 2. el primer d10 libre que no esté escrito justo antes de otro atributo; si no hay,
 * 3. el primer d10 libre (decisión de Juan para fórmulas dudosas, v1.4.8).
 * Un dado sirve a un solo atributo y de `2d10` se toma uno. No participan los d10
 * con nombre ni las referencias restadas, multiplicadas o dentro de otra expresión.
 */
export function bindLegacyAttributeDice(formula, attributes = []) {
  const text = String(formula ?? "");
  if (!attributes.length || !text.includes("@atributos.") || !isPlainSum(text)) return text;

  // `(1d10 + @atributos.x)` equivale a los dos sumandos sueltos.
  const terms = splitTopLevelTerms(text)?.flatMap(term => {
    const inner = term.sign === 1 && /^\(([^()]*)\)$/.exec(term.text);
    const parts = inner && isPlainSum(inner[1]) ? splitTopLevelTerms(inner[1]) : null;
    return parts?.length === 2 && parts.every(part => part.sign === 1) &&
      parts.some(part => D10_POOL.test(part.text)) && parts.some(part => FLAT_REFERENCE.test(part.text)) ? parts : [term];
  });
  if (!terms) return text;

  const pools = [];
  const references = [];
  terms.forEach((term, index) => {
    if (term.sign !== 1) return;
    const pool = D10_POOL.exec(term.text);
    const attribute = FLAT_REFERENCE.exec(term.text)?.[1];
    if (pool) pools.push({ index, free: Number(pool[1] || 1), bound: [] });
    if (attribute) references.push({ index, attribute });
  });
  const ownPool = reference => pools.find(pool => pool.index === reference.index - 1);
  const reserved = new Set(references.map(ownPool).filter(Boolean));
  const targets = references.filter(({ attribute, index }) => attributes.includes(attribute) &&
    !text.includes(`@${REFERENCE_ROOT}.${attribute}`) &&
    references.find(reference => reference.attribute === attribute).index === index);

  const take = (target, pool) => {
    if (!pool || target.bound || pool.free < 1) return;
    pool.free -= 1;
    pool.bound.push(`@${REFERENCE_ROOT}.${target.attribute}`);
    target.bound = true;
  };
  for (const target of targets) take(target, ownPool(target));
  for (const target of targets) {
    take(target, pools.find(pool => pool.free > 0 && !reserved.has(pool)) ?? pools.find(pool => pool.free > 0));
  }
  if (!targets.some(target => target.bound)) return text;

  return terms.flatMap((term, index) => {
    if (targets.some(target => target.bound && target.index === index)) return [];
    const pool = pools.find(entry => entry.index === index);
    if (!pool?.bound.length) return [term];
    return [...pool.bound, ...(pool.free ? [`${pool.free}d10`] : [])].map(value => ({ sign: 1, text: value }));
  }).map(({ sign, text: value }, index) => `${index ? (sign < 0 ? " - " : " + ") : sign < 0 ? "-" : ""}${value}`).join("");
}

/** Identidad de componente de un dado, o null si es un dado común. */
export function getDieComponentId(die) {
  const flavor = String(die?.options?.flavor ?? die?.flavor ?? "").trim();
  return flavor.startsWith(`${COMPONENT_FLAVOR_PREFIX}attr:`)
    ? flavor.slice(COMPONENT_FLAVOR_PREFIX.length)
    : null;
}

/** Antes de evaluar: cada etiqueta debe estar en exactamente un `1d10`. */
export function verifyAttributeComponents(roll, components = []) {
  const dice = Array.from(roll?.dice ?? []);
  return Object.freeze(Object.fromEntries(components.map(({ componentId }) => {
    const matches = dice.filter(die => getDieComponentId(die) === componentId);
    const [die] = matches;
    return [componentId, matches.length === 1 && Number(die.faces) === COMPONENT_FACES && Number(die.number) === 1];
  })));
}

/** `floor(valor × multiplicador)`, sin perder una unidad por coma flotante. */
export function floorComponentProduct(value, multiplier) {
  return Math.floor(value * multiplier + 1e-9);
}

/**
 * Valor y ajuste de cada componente. `identity` es el resultado de
 * `verifyAttributeComponents`; `multipliers`, el multiplicador final por
 * atributo. Un componente ambiguo conserva su valor en el total y no se ajusta.
 */
export function resolveAttributeComponents({ components = [], identity = {}, evaluation, multipliers = {} } = {}) {
  const trace = Array.from(evaluation?.diceTrace ?? []);
  const diagnostics = [];
  const resolved = components.map(({ componentId, attribute, bonus }) => {
    // Con pifia el total es 0: no hay valor que ajustar ni ambigüedad que avisar.
    if (evaluation?.pifia) {
      return Object.freeze({ componentId, attribute, ambiguous: false, value: null, adjusted: null, adjustment: 0 });
    }
    const entries = trace.filter(entry => entry.componentId === componentId);
    if (identity[componentId] !== true || entries.length !== 1) {
      diagnostics.push(Object.freeze({ code: "ATTRIBUTE_COMPONENT_AMBIGUOUS", componentId, attribute }));
      return Object.freeze({ componentId, attribute, ambiguous: true, value: null, adjusted: null, adjustment: 0 });
    }
    const value = (entries[0].chainValue ?? entries[0].initial) + bonus;
    const multiplier = Object.hasOwn(multipliers, attribute) ? Number(multipliers[attribute]) : 1;
    const adjusted = multiplier === 1 ? value : floorComponentProduct(value, multiplier);
    return Object.freeze({ componentId, attribute, ambiguous: false, value, adjusted, adjustment: adjusted - value, bonus, multiplier });
  });
  return Object.freeze({
    components: Object.freeze(resolved),
    adjustment: resolved.reduce((sum, entry) => sum + entry.adjustment, 0),
    diagnostics: Object.freeze(diagnostics)
  });
}
