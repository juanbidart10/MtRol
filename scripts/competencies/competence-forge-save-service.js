// FORGE-01 V1b — Guardado de la Forja en el Primary GM.
//
// Compara, valida y escribe dentro de una cola por habilidad. Todo el envío se
// guarda en una sola actualización o no se guarda nada. No usa recibo: un
// reenvío se reconoce porque el valor actual ya es igual al borrador.
import { resolveActionDefinition } from "../actions/action-definition-resolver.js";
import { assertCanonicalOffensiveConfiguration, validateCanonicalFormula } from "../actions/combat-ability-policy.js";
import { MTROL_RESOLUTION_RESULTS } from "../actions/ability-config.js";
import {
  DEFAULT_ALLOWED_RESPONSES,
  getUseResolution,
  OPPOSITION_CAPABILITIES,
  resolveActionCapabilities,
  resolveActionUse,
  USE_RESOLUTIONS
} from "../actions/opposition-policy.js";
import { MTROL_EFFECT_ATTRIBUTE_KEYS } from "../effects/effect-types.js";
import { MTROL_ORB_IDS } from "../progression/orb-registry.js";
import { authoritativeWrite, liveAuthorityScope } from "../runtime/authority-boundary.js";
import {
  compareForgeDraft,
  describeInvalidForgeValue,
  isCompetenceForgeField,
  isSameForgeValue,
  isValidForgeValue,
  normalizeForgeValue
} from "./competence-forge-draft.js";

const EXECUTION_MODE_KEYS = Object.freeze(["modeId", "label", "strategy", "resolutionResult", "damageFormula", "counterDamageFormula"]);

const itemSaveQueues = new Map();

function fail(reasonCode, message) {
  throw Object.assign(new Error(message), { reasonCode });
}

async function runInItemQueue(itemUuid, operation) {
  const previous = itemSaveQueues.get(itemUuid) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  itemSaveQueues.set(itemUuid, current);
  try {
    return await current;
  } finally {
    if (itemSaveQueues.get(itemUuid) === current) itemSaveQueues.delete(itemUuid);
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assertPayload(payload) {
  const invalid = detail => fail("COMPETENCE_SAVE_PAYLOAD_INVALID", `Guardado de la Forja inválido: ${detail}.`);
  if (!isRecord(payload)) invalid("falta el envío");
  const unexpected = Object.keys(payload).filter(key => !["itemUuid", "changes", "transactionId"].includes(key));
  if (unexpected.length) invalid(unexpected.join(", "));
  const { changes } = payload;
  if (!isRecord(changes) || !Object.keys(changes).length) invalid("no hay cambios");
  for (const [field, change] of Object.entries(changes)) {
    if (!isCompetenceForgeField(field)) {
      fail("COMPETENCE_SAVE_FIELD_UNKNOWN", `La Forja no puede modificar el campo ${field}.`);
    }
    if (!isRecord(change) || Object.keys(change).sort().join() !== "draft,original") {
      invalid(`${field} debe incluir su valor original y el nuevo`);
    }
    if (!isValidForgeValue(field, normalizeForgeValue(field, change.draft))) {
      fail("COMPETENCE_SAVE_VALUE_INVALID", describeInvalidForgeValue(field));
    }
  }
  return changes;
}

function readPath(root, path) {
  return path.split(".").reduce((value, key) => value?.[key], root);
}

// Se compara contra lo guardado, no contra valores derivados por el sistema.
function readPersisted(item, field) {
  const stored = readPath(item._source, field);
  return stored === undefined ? readPath(item, field) : stored;
}

function mergeSystem(system, writes) {
  const merged = { ...system };
  for (const [field, value] of Object.entries(writes)) {
    if (!field.startsWith("system.")) continue;
    const [key, child] = field.slice("system.".length).split(".");
    merged[key] = child ? { ...merged[key], [child]: value } : value;
  }
  return merged;
}

function projectItem(item, writes) {
  return {
    type: item.type,
    parent: item.parent ?? null,
    name: writes.name ?? item.name,
    img: writes.img ?? item.img,
    system: mergeSystem(item.system, writes),
    _source: { system: mergeSystem(item._source?.system ?? item.system, writes) }
  };
}

// Mismas reglas que la hoja actual: sólo los hechizos tienen Orbe, y una
// habilidad de daño siempre requiere oposición.
function withDerivedWrites(item, writes) {
  const derived = { ...writes };
  const { system } = projectItem(item, writes);
  const edits = field => Object.hasOwn(writes, field);
  if ((edits("system.categoria") || edits("system.orbType")) && system.categoria !== "hechizo") {
    derived["system.orbType"] = null;
  }
  if (system.resolutionResult === "damage" && (edits("system.resolutionResult") || edits("system.requiresOpposition"))) {
    derived["system.requiresOpposition"] = true;
    derived["system.ejecutaDanio"] = true;
  }
  for (const field of Object.keys(derived)) {
    if (isSameForgeValue(normalizeForgeValue(field, readPersisted(item, field)), derived[field])) delete derived[field];
  }
  return derived;
}

// Con consecuencia única, Movimiento no tendría efecto: sólo se agrega si depende
// del uso. El que ya tenía la habilidad, guardado o heredado, se conserva.
export function newUseErrors(item, writes) {
  const { MOVEMENT } = OPPOSITION_CAPABILITIES;
  return writes["system.capabilities"]?.includes(MOVEMENT) &&
      !resolveActionCapabilities(item).capabilities.includes(MOVEMENT) &&
      getUseResolution(projectItem(item, writes)) !== USE_RESOLUTIONS.BY_USE
    ? ["Para agregar Movimiento, la consecuencia debe depender del uso."] : [];
}

function declaredUses(item) {
  return [false, true].flatMap(reactive => resolveActionUse({ item, reactive }).available);
}

function executionModeErrors(modes) {
  const errors = [];
  const ids = modes.map(mode => String(mode.modeId ?? "").trim());
  if (ids.some(id => !id) || modes.some(mode => !String(mode.label ?? "").trim())) {
    errors.push("Cada modalidad necesita identificador y nombre.");
  }
  if (new Set(ids).size !== ids.length) errors.push("Hay modalidades con el mismo identificador.");
  const unknown = modes.flatMap(mode => Object.keys(mode)).filter(key => !EXECUTION_MODE_KEYS.includes(key));
  if (unknown.length) errors.push(`Las modalidades tienen campos desconocidos: ${[...new Set(unknown)].join(", ")}.`);
  return errors;
}

/** Valida la habilidad completa como quedaría, con los validadores del motor. */
export function validateCompetenceForgeResult(item) {
  const { system } = item;
  const errors = [];
  if (!String(item.name ?? "").trim()) errors.push("La habilidad necesita un nombre.");
  if (!MTROL_RESOLUTION_RESULTS.includes(system.resolutionResult)) {
    errors.push("Elegí una única consecuencia al ganar.");
  }
  if (system.damageSourceAttribute && !MTROL_EFFECT_ATTRIBUTE_KEYS.includes(system.damageSourceAttribute)) {
    errors.push("El atributo de origen del daño no existe.");
  }
  if (system.orbType && !MTROL_ORB_IDS.includes(system.orbType)) errors.push("El tipo de Orbe no existe.");

  const modes = Array.from(system.executionModes ?? []);
  errors.push(...executionModeErrors(modes));

  if (!Object.values(USE_RESOLUTIONS).includes(system.useResolution ?? USE_RESOLUTIONS.LEGACY)) {
    errors.push("La regla de consecuencia no existe.");
  }
  // Con `by-use` cada uso tiene su consecuencia y se valida por separado.
  const uses = getUseResolution(item) === USE_RESOLUTIONS.BY_USE ? declaredUses(item) : [null];
  if (!uses.length) errors.push("Elegí al menos un uso: la consecuencia depende de él.");

  const definition = resolveActionDefinition(item);
  if (system.responseCapability && !(DEFAULT_ALLOWED_RESPONSES.includes(system.responseCapability) &&
      definition.capabilities.includes(system.responseCapability))) {
    errors.push("El tipo de respuesta no corresponde a los usos de la habilidad.");
  }

  const definitions = uses.map(use => resolveActionDefinition(item, { use }));
  for (const declaredMode of [null, ...modes.map(mode => mode.modeId)]) {
    for (const use of uses) {
      try {
        assertCanonicalOffensiveConfiguration({
          item, declaredMode, definition: resolveActionDefinition(item, { declaredMode, use })
        });
      } catch (error) {
        errors.push(error.message);
      }
    }
  }
  if (!definitions.some(({ resolutionResult }) => resolutionResult === "damage")) {
    for (const [field, options] of [
      ["formula", {}], ["damageFormula", { allowWeapons: true }], ["counterDamageFormula", { allowWeapons: true }]
    ]) {
      errors.push(...validateCanonicalFormula(system[field], { required: false, label: field, ...options }).errors);
    }
  }
  return [...new Set(errors)];
}

// P1-V1B-01: el permiso del solicitante se lee de nuevo en cada frontera
// (entrada, dentro de la cola, tras resolver el documento y justo antes de
// enviar la escritura). Un rol retirado durante una espera rechaza sin escribir.
function assertRequesterIsGM(requestingUserId) {
  const id = String(requestingUserId ?? "");
  const user = id ? game.users?.get?.(id) : null;
  if (!user || String(user.id) !== id || user.isGM !== true) {
    fail("COMPETENCE_SAVE_FORBIDDEN", "Sólo un GM puede modificar habilidades.");
  }
}

export async function saveCompetenceForgeAuthoritative(payload = {}, {
  requestingUserId = game.user?.id
} = {}) {
  const changes = assertPayload(payload);
  assertRequesterIsGM(requestingUserId);
  // El Primary se fija al recibir el pedido: si cambia mientras espera en la
  // cola, este cliente ya no escribe.
  const authority = liveAuthorityScope();
  const itemUuid = String(payload.itemUuid ?? "");

  return runInItemQueue(itemUuid, async () => {
    assertRequesterIsGM(requestingUserId);
    const item = await fromUuid(itemUuid);
    if (item?.type !== "competencia") fail("COMPETENCE_NOT_FOUND", "La habilidad ya no existe.");
    assertRequesterIsGM(requestingUserId);

    // Sin esperas entre comparar y enviar la escritura.
    const comparison = compareForgeDraft(changes, field => readPersisted(item, field));
    if (comparison.conflicts.length) {
      return { status: "conflict", itemUuid, conflicts: comparison.conflicts };
    }
    const writes = withDerivedWrites(item, comparison.writes);
    if (!Object.keys(writes).length) return { status: "unchanged", itemUuid };
    const errors = [...newUseErrors(item, writes), ...validateCompetenceForgeResult(projectItem(item, writes))];
    if (errors.length) return { status: "invalid", itemUuid, errors };

    const updated = await authoritativeWrite(authority, "competence:forge-save", () => {
      // Frontera inmediata: sin esperas entre esta lectura y el envío.
      assertRequesterIsGM(requestingUserId);
      return item.update(writes);
    });
    // Foundry devuelve vacío si otra regla canceló la actualización.
    if (!updated) fail("COMPETENCE_SAVE_NOT_CONFIRMED", "Foundry no confirmó el guardado de la habilidad.");
    return { status: "saved", itemUuid, written: writes };
  });
}
