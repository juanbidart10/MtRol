// FORGE-01 V1b — Borrador de la Forja mientras la ventana está abierta.
//
// Traduce cada control de la pantalla al campo guardado y recuerda el valor que
// se veía al empezar a editarlo. No escribe ni consulta el DOM: la autoridad
// compara, valida y guarda.
import {
  getOppositionActionDefinition,
  getUseResolution,
  isReactiveUse,
  OPPOSITION_CAPABILITIES,
  USE_RESOLUTIONS
} from "../../actions/opposition-policy.js";
import {
  COMPETENCE_FORGE_FIELDS,
  describeInvalidForgeValue,
  isSameForgeValue,
  isValidForgeValue,
  normalizeForgeValue
} from "../../competencies/competence-forge-draft.js";
import { newUseErrors, validateCompetenceForgeResult } from "../../competencies/competence-forge-save-service.js";
import { projectForgeDraft } from "./competencia-forge-view-model.js";

const USE_PREFIX = "mtrolCapability.";
const RESPONSE_PREFIX = "mtrolAllowedResponse.";
const NUMERIC_TYPES = Object.freeze(["integer", "number"]);

function toggle(values, value, enabled) {
  if (!enabled) return values.filter(entry => entry !== value);
  return values.includes(value) ? values : [...values, value];
}

// La propiedad Reacción acompaña a los usos de respuesta (contrato §8).
function withReaction(capabilities) {
  return toggle(capabilities, OPPOSITION_CAPABILITIES.REACTION, capabilities.some(isReactiveUse));
}

function readPersisted(item, field) {
  const read = root => field.split(".").reduce((value, key) => value?.[key], root);
  const stored = read(item._source);
  return normalizeForgeValue(field, stored === undefined ? read(item) : stored);
}

function parseControlValue(field, { value, checked }) {
  const { type } = COMPETENCE_FORGE_FIELDS[field];
  if (type === "boolean") return checked === true;
  if (NUMERIC_TYPES.includes(type)) return String(value).trim() === "" ? "" : Number(value);
  return normalizeForgeValue(field, String(value ?? ""));
}

export class CompetenceForgeSession {
  #item;
  #edits = new Map();
  #shown;

  constructor(item) {
    this.#item = item;
    this.#shown = this.capture();
  }

  /** Valores guardados ahora, para generar la pantalla. */
  capture() {
    return Object.fromEntries(Object.keys(COMPETENCE_FORGE_FIELDS).map(field => [field, readPersisted(this.#item, field)]));
  }

  /** La pantalla ya muestra esos valores: contra ellos se detectan los conflictos. */
  show(values) {
    this.#shown = values;
  }

  hasEdited(field) {
    return this.#edits.has(field);
  }

  get draft() {
    return Object.fromEntries([...this.#edits].map(([field, edit]) => [field, edit.draft]));
  }

  get dirty() {
    return this.#edits.size > 0;
  }

  /** Cambios para la autoridad: valor original y nuevo de cada campo editado. */
  get changes() {
    return Object.fromEntries([...this.#edits].map(([field, edit]) => [field, { ...edit }]));
  }

  get projected() {
    return projectForgeDraft(this.#item, this.draft);
  }

  setField(field, draft) {
    if (!Object.hasOwn(COMPETENCE_FORGE_FIELDS, field)) return false;
    const original = this.#edits.has(field) ? this.#edits.get(field).original : this.#shown[field];
    if (isSameForgeValue(original, draft)) this.#edits.delete(field);
    else this.#edits.set(field, { original, draft });
    return true;
  }

  /** Aplica un control del formulario; falso si el control no edita la habilidad. */
  editControl({ name = "", value, checked } = {}) {
    if (name.startsWith(USE_PREFIX)) return this.#toggleUse(name.slice(USE_PREFIX.length), checked === true);
    if (name.startsWith(RESPONSE_PREFIX)) {
      const { allowedResponses } = getOppositionActionDefinition(this.projected);
      return this.setField("system.allowedResponses", toggle(allowedResponses, name.slice(RESPONSE_PREFIX.length), checked === true));
    }
    if (!Object.hasOwn(COMPETENCE_FORGE_FIELDS, name)) return false;
    this.setField(name, parseControlValue(name, { value, checked }));
    if (name === "system.useResolution") this.#dropUnusableMovement();
    return true;
  }

  #toggleUse(use, enabled) {
    const { projected } = this;
    if (!Object.hasOwn(OPPOSITION_CAPABILITIES, use)) return false;
    if (use === OPPOSITION_CAPABILITIES.MOVEMENT && getUseResolution(projected) !== USE_RESOLUTIONS.BY_USE) return false;
    this.setField("system.capabilities", withReaction(
      toggle(getOppositionActionDefinition(projected).capabilities, use, enabled)
    ));
    // Quitar el uso elegido como respuesta deja la preferencia sin efecto.
    if (!enabled && projected.system.responseCapability === use) this.setField("system.responseCapability", null);
    return true;
  }

  // Con consecuencia única el control se bloquea: un Movimiento recién agregado no se podría quitar.
  #dropUnusableMovement() {
    const { draft } = this;
    if (newUseErrors(this.#item, draft).length === 0) return;
    this.setField("system.capabilities", toggle(draft["system.capabilities"], OPPOSITION_CAPABILITIES.MOVEMENT, false));
  }

  /** Descarta los campos indicados, o todo el borrador. */
  discard(fields = [...this.#edits.keys()]) {
    for (const field of fields) this.#edits.delete(field);
  }

  /** Tras un conflicto, toma como original el valor actual que vio el usuario. */
  confirmConflicts(conflicts) {
    for (const { field, current } of conflicts) {
      if (this.#edits.has(field)) this.setOriginal(field, current);
    }
  }

  setOriginal(field, original) {
    const { draft } = this.#edits.get(field);
    this.#edits.set(field, { original, draft });
  }

  /** Mismo validador que usa la autoridad, sobre la habilidad completa. */
  validate() {
    const invalid = [...this.#edits].filter(([field, { draft }]) => !isValidForgeValue(field, normalizeForgeValue(field, draft)));
    if (invalid.length) return invalid.map(([field]) => describeInvalidForgeValue(field));
    return [...newUseErrors(this.#item, this.draft), ...validateCompetenceForgeResult(this.projected)];
  }
}
