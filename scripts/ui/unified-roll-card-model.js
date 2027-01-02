// Modelo de la tarjeta unificada: ordena lo que el motor ya resolvió. No tira dados, no calcula daño y no escribe.
import { getMtrolRollModifiers, getAttributeAdjustmentModifiers, getActiveResults, getDharmaTrace, getDieTerms, groupModifiers, describeModifier } from "./chat-roll-card-renderer.js";
import { mtrolReglaDado } from "../rolls/dice-engine.js";

const EMBLEMS_BY_FAMILY = Object.freeze({ spell: "magia", defense: "defensa", damagePhysical: "dano", attack: "ataque" });
const DEFAULT_ICONS = /(?:^|\/)icons\/svg\/(?:item-bag|mystery-man|d20[^/]*|chest|combat|aura|hazard)\.svg$/i;
const VIDEO = /\.(?:webm|mp4|m4v|ogv)(?:[?#]|$)/i;

const fold = text => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const round = value => Number(Number(value).toFixed(2));
export const formatSigned = value => `${value < 0 ? "−" : "+"}${Math.abs(round(value))}`;

export function resolveCardEmblem({ family, state, category } = {}) {
  if (state === "fumble") return "pifia";
  if (state === "critical") return "critico";
  const name = fold(category);
  if (name.includes("iniciativa")) return "iniciativa";
  if (name.includes("atributo")) return "atributo";
  return EMBLEMS_BY_FAMILY[family] ?? "ataque";
}

/** Sólo archivos del propio servidor o del S3 que configuró Foundry. Lo demás usa el emblema. */
export function isUsableCardImage(src, { base = globalThis.document?.baseURI, s3 = globalThis.game?.data?.files?.s3 } = {}) {
  const path = String(src ?? "").trim();
  if (!path || VIDEO.test(path) || DEFAULT_ICONS.test(path)) return false;
  try {
    const origin = new URL(base ?? "http://local.invalid/");
    const url = new URL(path, origin);
    if (!["http:", "https:"].includes(url.protocol)) return false;
    const bucketHost = s3?.endpoint?.host;
    return url.origin === origin.origin || Boolean(bucketHost && (url.host === bucketHost || url.host.endsWith(`.${bucketHost}`)));
  } catch { return false; }
}

const canSee = document => {
  const user = globalThis.game?.user;
  return user?.isGM === true || document?.testUserPermission?.(user, "LIMITED") === true;
};

function findItem(uuid) {
  try { return uuid ? globalThis.fromUuidSync?.(uuid) ?? null : null; }
  catch { return null; }
}

/**
 * Imagen de la habilidad usada: la actual del Item si este usuario puede ver al personaje; si no, la que
 * tenía al tirar. Los mensajes anteriores no guardaron la habilidad: se busca por nombre exacto en quien habló.
 */
export function resolveAbilityImage(message, metadata) {
  const candidates = [];
  if (metadata.source) {
    const item = findItem(metadata.source.itemUuid);
    if (item && canSee(item)) candidates.push(item.img);
    candidates.push(metadata.source.img);
  } else {
    const actor = message?.speakerActor ?? globalThis.ChatMessage?.getSpeakerActor?.(message?.speaker) ?? null;
    if (actor && canSee(actor)) {
      const images = new Set(Array.from(actor.items ?? []).filter(item => item.name === metadata.title).map(item => item.img));
      if (images.size === 1) candidates.push(...images);
    }
  }
  return candidates.find(src => isUsableCardImage(src)) ?? null;
}

/** La primera tirada es siempre la principal: su rótulo es el nombre de la habilidad, que puede decir «cadenas». */
function classifyRoll(flavor, index) {
  const name = fold(flavor).trim();
  if (!index) return { role: "main", label: "Tirada" };
  if (name.startsWith("cadena critica")) return { role: "chain", label: `Cadena crítica ${name.match(/(\d+)$/)?.[1] ?? index}` };
  if (/^(?:tirada de )?localizacion/.test(name)) return { role: "location", label: "Localización" };
  if (name === "iniciativa secundaria") return { role: "secondary", label: "Dado secundario" };
  return { role: "main", label: `Tirada ${index + 1}` };
}

/** Todos los dados activos, con su resultado natural y el origen de cada uno. */
export function buildRollGroups(rolls, flavors, metadata) {
  return rolls.map((roll, rollIndex) => {
    const kind = classifyRoll(flavors[rollIndex], rollIndex);
    const scored = kind.role === "main" || kind.role === "chain";
    return { ...kind, dice: getDieTerms(roll).flatMap(({ term, termIndex }) => getActiveResults(term).map(({ result, resultIndex }) => {
      const faces = Number(term.faces);
      const value = Number(result.result);
      const dharma = getDharmaTrace(metadata, rollIndex, termIndex, resultIndex);
      const rule = scored ? mtrolReglaDado(faces, Number(dharma?.effectiveResult ?? value)) : {};
      return { id: `${rollIndex}:${termIndex}:${resultIndex}`, faces, value, dharma,
        mark: rule.critico ? "critical" : rule.pifia ? "fumble" : null };
    })) };
  });
}

/** Pone nombre a los números sueltos de la tirada con las referencias que guardó la fórmula. */
export function nameModifiers(modifiers, sources = []) {
  const pending = [...sources];
  return modifiers.map(modifier => {
    if (modifier.label || !["+", "-"].includes(modifier.operator)) return modifier;
    const index = pending.findIndex(source => source.value === modifier.value);
    return index < 0 ? modifier : { ...modifier, label: pending.splice(index, 1)[0].label };
  });
}

/**
 * Sumandos visibles del total. Devuelve null si no cierran con el total del motor: en ese caso la
 * tarjeta muestra sólo el total y el desglose, nunca una cuenta inventada.
 */
export function buildEquation({ metadata, rolls, groups, modifiers, adjustments }) {
  const total = Number(metadata.total);
  if (metadata.state === "fumble" || metadata.total === null || !Number.isFinite(total)) return null;

  const ownRolls = rolls.filter((_roll, index) => ["main", "secondary"].includes(groups[index].role));
  const plainHistory = metadata.state === "normal" && !groups.some(group => group.role === "chain");
  const base = metadata.outcome?.base ??
    (plainHistory && ownRolls.length ? ownRolls.reduce((sum, roll) => sum + Number(roll.total), 0) : null);
  if (!Number.isFinite(base)) return null;

  const additive = modifiers.every(modifier => ["+", "-"].includes(modifier.operator));
  const dicePart = additive ? modifiers.reduce((sum, modifier) => sum - modifier.value, base) : base;
  const flat = additive ? modifiers.filter(modifier => modifier.value !== 0) : [];
  const terms = [
    ...(round(dicePart) || (!flat.length && !metadata.outcome?.extra)
      ? [{ kind: "dice", label: additive ? "Dados" : "Tirada", value: dicePart }] : []),
    ...(metadata.outcome?.extra ? [{ kind: "chain", label: "Cadena crítica", value: metadata.outcome.extra }] : []),
    ...[...flat, ...adjustments].map(({ label, value }) => ({ kind: "modifier", label: label || "Modificador", value }))
  ];
  const sum = terms.reduce((value, term) => value + term.value, 0);
  if (Math.abs(sum - total) > 1e-6) return null;

  // Cinco términos entran en una línea angosta; los bonificadores de más se suman y su detalle queda en el título.
  const lead = terms.filter(term => term.kind !== "modifier");
  const grouped = groupModifiers(terms.filter(term => term.kind === "modifier").map(term => ({ ...term, operator: "+" })))
    .map(group => ({ kind: "modifier", value: group.reduce((value, term) => value + term.value, 0),
      label: group.map(term => `${term.label} ${formatSigned(term.value)}`).join("; ") }));
  return [...lead, ...grouped].map(term => ({ ...term, value: round(term.value) }));
}

export function buildUnifiedCardModel(message, metadata, rolls, flavors = []) {
  const groups = buildRollGroups(rolls, flavors, metadata);
  const numbers = rolls.flatMap((roll, index) => groups[index].role === "main" ? getMtrolRollModifiers(roll) : []);
  // La tirada de atributo es «1d10 + valor»: el primer número suelto es el atributo que da nombre a la tarjeta.
  const attribute = fold(metadata.category) === "atributo" && !metadata.modifierSources?.length && numbers[0]
    ? [{ label: metadata.title, value: numbers[0].value }] : metadata.modifierSources;
  const modifiers = nameModifiers(numbers, attribute);
  const adjustments = [
    ...getAttributeAdjustmentModifiers(metadata).map((entry, index) => ({
      label: `Pasiva de ${metadata.attributeAdjustments[index].attribute}`, value: entry.value, detail: describeModifier(entry)
    })),
    ...(metadata.outcome?.adjustments ?? [])
  ];
  const image = resolveAbilityImage(message, metadata);
  return {
    title: metadata.title, category: metadata.category, family: metadata.family, state: metadata.state,
    formula: metadata.formula, total: metadata.total, extra: metadata.outcome?.extra ?? 0,
    overline: metadata.source || image ? "Habilidad usada" : null,
    emblem: resolveCardEmblem(metadata), image, groups,
    bonuses: [
      ...modifiers.map(modifier => ({ label: modifier.label || "Modificador", display: modifier.display.replace("-", "−"), detail: describeModifier(modifier) })),
      ...adjustments.map(({ label, value, detail }) => ({ label, display: formatSigned(value), detail: detail ?? `${label}: ${formatSigned(value)}` }))
    ],
    equation: buildEquation({ metadata, rolls, groups, modifiers, adjustments }),
    dharma: metadata.dharma ?? null, received: metadata.received ?? null
  };
}
