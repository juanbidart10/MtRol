// MT Action HUD (HUD-01): resolución, ejecución delegada y descripción de ranuras.
// HUD-INV-01/02/03: no hay reglas aquí. La ejecución llama al mismo handler de la hoja nativa
// que su botón; la descripción solo presenta lo que devuelven funciones de lectura del motor.
import {
  ACTION_HUD_ATTRIBUTES,
  ACTION_HUD_SLOT_KINDS,
  ACTION_HUD_UTILITIES,
  normalizeSlotDescriptor
} from "./action-hud-model.js";
import { representsActor } from "../../actors/actor-identity.js";
import { FX_ATRIBUTOS } from "../../constants/attribute-fx.js";
import { hudFormat, hudLocalize } from "./action-hud-i18n.js";

export const ACTION_HUD_CATEGORY_LABEL_KEYS = Object.freeze({
  attack: "MTROL.ActionHud.Category.Attack",
  special: "MTROL.ActionHud.Category.Special",
  spell: "MTROL.ActionHud.Category.Spell",
  competency: "MTROL.ActionHud.Category.Competency",
  consumable: "MTROL.ActionHud.Category.Consumable",
  attribute: "MTROL.ActionHud.Category.Attribute",
  utility: "MTROL.ActionHud.Category.Utility"
});

// Mismas claves que en R1; cada valor se localiza al leerlo (idioma activo o respaldo español).
export const ACTION_HUD_CATEGORIES = Object.freeze(Object.defineProperties({}, Object.fromEntries(
  Object.entries(ACTION_HUD_CATEGORY_LABEL_KEYS).map(([category, key]) => [category, { enumerable: true, get: () => hudLocalize(key) }])
)));

export const ACTION_HUD_PENDING_API = "HUD-ENGINE-API";
export const ACTION_HUD_DHARMA_NOT_ELIGIBLE_KEY = "MTROL.ActionHud.Warn.DharmaNotEligible";

const COMBAT_CATEGORIES = Object.freeze(["basico", "combate", "contraataque"]);
const UTILITY_DEFINITIONS = Object.freeze({
  [ACTION_HUD_UTILITIES.PREPARE_TURN]: Object.freeze({
    labelKey: "MTROL.ActionHud.Utility.PrepareTurn.Label",
    img: "icons/svg/clockwork.svg",
    method: "_onPrepareTurn",
    descriptionKey: "MTROL.ActionHud.Utility.PrepareTurn.Description"
  }),
  // Interruptor del HUD: no ejecuta nada por sí mismo. La siguiente ranura abre el mismo
  // selector de dados de la hoja (_onPrepareDharma) y ejecuta con el gasto preparado.
  [ACTION_HUD_UTILITIES.BURN_DHARMA]: Object.freeze({
    labelKey: "MTROL.ActionHud.Utility.BurnDharma.Label",
    img: "icons/svg/fire.svg",
    toggle: "dharma",
    descriptionKey: "MTROL.ActionHud.Utility.BurnDharma.Description"
  }),
  [ACTION_HUD_UTILITIES.END_TURN]: Object.freeze({
    labelKey: "MTROL.ActionHud.Utility.EndTurn.Label",
    img: "icons/svg/door-exit.svg",
    engineCall: "endTurn",
    descriptionKey: "MTROL.ActionHud.Utility.EndTurn.Description"
  })
});
const METHOD_BY_CATEGORY = Object.freeze({
  attack: "_onCompetenciaRoll",
  special: "_onCompetenciaRoll",
  spell: "_onCompetenciaRoll",
  competency: "_onCompetenciaRoll",
  consumable: "_onUseConsumable",
  attribute: "_onRollAtributo"
});
// Categorías que en la hoja están dentro de un control `.mtrol-dharma-action` (botón Quemar Dharma).
// Los slots de Habilidad Especial y los consumibles no tienen ese control en la hoja.
const DHARMA_CATEGORIES = Object.freeze(["attack", "spell", "competency", "attribute"]);
const PALETTE_ORDER = Object.freeze(["attack", "special", "spell", "competency", "consumable", "attribute", "utility"]);
const FALLBACK_IMG = "icons/svg/item-bag.svg";

function text(value) {
  return String(value ?? "").trim();
}

function getActorItem(actor, itemId) {
  return actor?.items?.get?.(itemId) ?? null;
}

// HUD-API-01: centinela de «la API del motor existe pero su evaluación falló» (distinto de API ausente = null).
const ENGINE_READ_FAILED = Object.freeze({ engineReadFailed: true });

function attributeLabel(attribute) {
  return FX_ATRIBUTOS[attribute]?.label ?? attribute;
}

// HUD-F05 (retirado en el motor nativo): con `engine.describeAction` la vista previa Dharma del
// atributo es `describeAction(...).dharma.previewFormula` (misma preparación que `_executeAtributoRoll`).
// Esta copia de la plantilla (`1d10 + {{system.atributos.<attr>}}`) queda solo como respaldo para
// motores sin HUD-ENGINE-API; paridad de ambas con la plantilla fijada por test.
export function attributeSheetDharmaFormula(actor, attribute) {
  return `1d10 + ${actor?.system?.atributos?.[attribute] ?? ""}`;
}

// Control `.mtrol-dharma-action` sintético con los mismos data-* que la plantilla de la hoja.
// Fase 3E (A-R4-02): con `intent`, el control lleva el dueño de la preparación (`mtrolDharmaIntent`), el
// usuario y el actor del armado, y la revalidación síncrona del HUD (`mtrolRevalidate`) que la hoja llama
// en cada frontera. Sin `intent` es idéntico al de la plantilla.
export function createSyntheticDharmaControl({ actionKey, formula, section }, intent = null) {
  const dataset = { mtrolActionKey: actionKey, mtrolFormula: formula, mtrolSection: section, mtrolDharmaEligible: "true" };
  if (intent) {
    Object.assign(dataset, {
      mtrolDharmaIntent: intent.intentId, mtrolIntentUserId: intent.userId, mtrolIntentActorUuid: intent.actorUuid
    });
  }
  return Object.freeze({
    dataset: Object.freeze(dataset),
    querySelector: () => null,
    ...(intent ? { mtrolRevalidate: () => intent.revalidate() === true } : {})
  });
}

function createSyntheticDharmaPrepareEvent(dharmaControl) {
  const button = {
    dataset: {},
    disabled: false,
    isConnected: false,
    closest: selector => (selector === ".mtrol-dharma-action" ? dharmaControl : null),
    setAttribute() {},
    removeAttribute() {}
  };
  return {
    type: "click", currentTarget: button, target: button, shiftKey: false, mtrolSource: "action-hud",
    preventDefault() {}, stopPropagation() {}
  };
}

// Evento mínimo con la forma que leen los handlers de la hoja (currentTarget.dataset/closest).
// Con `dharmaControl`, `closest(".mtrol-dharma-action")` devuelve ese control, igual que el botón
// Ejecutar de la hoja dentro de su tarjeta; sin él no hay Dharma (la tirada sale sin gasto).
export function createSyntheticControlEvent(dataset = {}, { shiftKey = false, dharmaControl = null } = {}) {
  const control = {
    dataset: { ...dataset },
    disabled: false,
    isConnected: false,
    closest(selector) {
      if (selector === ".mtrol-dharma-action") return dharmaControl ?? null;
      return selector === "[data-item-id]" && this.dataset.itemId ? this : null;
    },
    setAttribute() {},
    removeAttribute() {}
  };
  return {
    type: "click",
    currentTarget: control,
    target: control,
    shiftKey: shiftKey === true,
    mtrolSource: "action-hud",
    preventDefault() {},
    stopPropagation() {}
  };
}

function field(id, label, value, status = "ok", items = null) {
  const entry = { id, label, value: String(value ?? ""), status };
  if (Array.isArray(items)) {
    entry.items = Object.freeze(items.map(item => Object.freeze({
      id: String(item.id ?? ""), label: String(item.label ?? ""), value: String(item.value ?? ""),
      note: String(item.note ?? ""), blocking: item.blocking === true
    })));
  }
  return Object.freeze(entry);
}

// Etiquetas localizadas de los factores condicionales del HUD-ENGINE-API (por id; si el motor
// agrega uno nuevo se muestra su etiqueta propia).
const CONDITIONAL_LABEL_KEYS = Object.freeze({
  preparation: "MTROL.ActionHud.Conditional.Preparation",
  dharma: "MTROL.ActionHud.Conditional.Dharma",
  "critical-chain": "MTROL.ActionHud.Conditional.CriticalChain",
  fumble: "MTROL.ActionHud.Conditional.Fumble",
  "roll-result-effects": "MTROL.ActionHud.Conditional.RollResultEffects"
});

function signedValue(value) {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  return number < 0 ? `${number}` : `+${number}`;
}

function pendingField(id, label) {
  return field(id, label, hudFormat("MTROL.ActionHud.Field.Pending", { api: ACTION_HUD_PENDING_API }), "pending");
}

const L = hudLocalize;
const ACTION_USE_LABEL_KEYS = Object.freeze({
  OFFENSIVE: "MTROL.ActionHud.Use.Offensive",
  MOVEMENT: "MTROL.ActionHud.Use.Movement",
  DEFENSE: "MTROL.ActionHud.Use.Defense",
  DODGE: "MTROL.ActionHud.Use.Dodge",
  COUNTERATTACK: "MTROL.ActionHud.Use.Counterattack"
});

// Con consecuencia por uso, sólo es de respuesta la habilidad sin ningún uso de turno propio.
function isReactionOnly(definition) {
  const has = capability => Array.from(definition.capabilities ?? []).includes(capability);
  return has("REACTION") && (definition.useResolution === "by-use" ? !has("OFFENSIVE") && !has("MOVEMENT") : has("DODGE"));
}

const availabilityValue = (available, reason) => (available
  ? L("MTROL.ActionHud.Value.Available")
  : hudFormat("MTROL.ActionHud.Value.Unavailable", { reason }));

export function createActionHudService({ engine, notify = globalThis.ui?.notifications, user = null } = {}) {
  if (!engine) throw new TypeError(L("MTROL.ActionHud.Error.EngineRequired"));
  const locks = new Set();
  const warn = message => notify?.warn?.(message);
  const safe = (callback, fallback = null) => {
    try { return callback(); } catch { return fallback; }
  };

  function classifyItem(actor, item) {
    if (!item) return null;
    if (item.type === "objeto") {
      return text(item.system?.tipoObjeto).toLowerCase() === "consumible" ? "consumable" : null;
    }
    if (item.type !== "competencia") return null;
    if (safe(() => engine.findSpecialAbilitySlotForItem(actor, item))) return "special";
    const category = text(item.system?.categoria).toLowerCase();
    if (category === "hechizo") return "spell";
    if (COMBAT_CATEGORIES.includes(category) || item.system?.tipo === "habilidad-combate") return "attack";
    return "competency";
  }

  function resolveSlot(actor, rawDescriptor) {
    const descriptor = normalizeSlotDescriptor(rawDescriptor);
    if (!descriptor) return { descriptor: null, status: "empty" };
    if (descriptor.kind === ACTION_HUD_SLOT_KINDS.ATTRIBUTE) {
      // DEC-03: tirada propia de atributo por la misma ruta que el botón Ejecutar de la hoja.
      return {
        descriptor, status: "ready", category: "attribute", typeLabel: ACTION_HUD_CATEGORIES.attribute,
        label: attributeLabel(descriptor.attribute), img: "icons/svg/d20-grey.svg",
        method: METHOD_BY_CATEGORY.attribute
      };
    }
    if (descriptor.kind === ACTION_HUD_SLOT_KINDS.UTILITY) {
      const utility = UTILITY_DEFINITIONS[descriptor.utility];
      return {
        descriptor, status: "ready", category: "utility", typeLabel: ACTION_HUD_CATEGORIES.utility,
        label: L(utility.labelKey), img: utility.img, method: utility.method ?? null, utility
      };
    }
    const item = getActorItem(actor, descriptor.itemId);
    if (!item) {
      return { descriptor, status: "missing", label: L("MTROL.ActionHud.Slot.Missing"), img: FALLBACK_IMG,
        reason: L("MTROL.ActionHud.Slot.MissingReason") };
    }
    const category = classifyItem(actor, item);
    if (!category) {
      return { descriptor, status: "unsupported", item, label: item.name, img: item.img || FALLBACK_IMG,
        reason: hudFormat("MTROL.ActionHud.Slot.Unsupported", { name: item.name }) };
    }
    return {
      descriptor, status: "ready", item, category, typeLabel: ACTION_HUD_CATEGORIES[category],
      label: item.name, img: item.img || FALLBACK_IMG, method: METHOD_BY_CATEGORY[category]
    };
  }

  // Control Dharma que la hoja pone alrededor del botón Ejecutar de esta acción, o null si la hoja
  // no ofrece Dharma para ella. Clave y fórmula son las mismas que escribe la plantilla.
  function resolveDharmaAction(actor, resolved) {
    if (!DHARMA_CATEGORIES.includes(resolved?.category)) return null;
    if (resolved.category === "attribute") {
      const attribute = resolved.descriptor.attribute;
      const read = readEngineDescription(actor, resolved);
      if (read === ENGINE_READ_FAILED) return null;
      // HUD-API-01 R2: con la API presente, Dharma sale sólo de read.dharma bien formado; el respaldo de la
      // plantilla queda limitado al adaptador sin describeAction (read === null).
      if (read) {
        const prep = engineDharma(read, `attribute:${attribute}`);
        return prep ? { actionKey: prep.actionKey, formula: prep.previewFormula, section: "atributos" } : null;
      }
      return { actionKey: `attribute:${attribute}`, formula: attributeSheetDharmaFormula(actor, attribute), section: "atributos" };
    }
    const read = readEngineDescription(actor, resolved);
    if (read === ENGINE_READ_FAILED) return null;
    if (read && !engineDharma(read, `item:${resolved.item.id}`)) return null;
    const view = safe(() => engine.prepareExecutableItemData(resolved.item, null, actor), null);
    const formula = text(view?.mtrolRollFormula);
    if (view?.mtrolDharmaEligible !== true || !formula) return null;
    return {
      actionKey: `item:${resolved.item.id}`,
      formula,
      section: resolved.category === "competency" ? "competencias" : "combate"
    };
  }

  // DEC-08: mismo flujo que la hoja. 1) `_onPrepareDharma` abre el selector nativo
  // (selectDharmaSpendForRoll) y guarda el gasto en el estado transitorio de la hoja bajo la clave
  // de la acción; 2) el handler de ejecución lo lee con `_getPreparedDharmaSpend` y lo limpia.
  async function prepareDharma(actor, sheet, resolved, intent = null) {
    const dharmaAction = resolveDharmaAction(actor, resolved);
    if (!dharmaAction) {
      warn(L(ACTION_HUD_DHARMA_NOT_ELIGIBLE_KEY));
      return null;
    }
    if (typeof sheet._onPrepareDharma !== "function" || typeof sheet._getPreparedDharmaSpend !== "function") {
      warn(L("MTROL.ActionHud.Warn.SheetNoDharma"));
      return null;
    }
    // La hoja inicializa este Map al renderizarse (_installDharmaBurnControls). Si nunca se
    // renderizó, se crea vacío con la misma forma; nunca se reemplaza uno existente (HUD-F06).
    if (!(sheet._mtrolPreparedDharmaSpends instanceof Map)) sheet._mtrolPreparedDharmaSpends = new Map();
    const dharmaControl = createSyntheticDharmaControl(dharmaAction, intent);
    await sheet._onPrepareDharma(createSyntheticDharmaPrepareEvent(dharmaControl));
    return dharmaControl;
  }

  // Limpieza selectiva (A-R4-02 §4): solo la preparación de este intento, nunca la nativa ni otra.
  function clearIntentPreparation(sheet, dharmaControl) {
    const intentId = dharmaControl?.dataset?.mtrolDharmaIntent;
    if (!intentId || !(sheet?._mtrolPreparedDharmaSpends instanceof Map)) return;
    const key = `${dharmaControl.dataset.mtrolActionKey}#${intentId}`;
    if (typeof sheet._updatePreparedDharmaState === "function") sheet._updatePreparedDharmaState(key, null);
    else sheet._mtrolPreparedDharmaSpends.delete(key);
  }

  function isActorActiveTurn(actor, context) {
    return Boolean(context?.combat) && representsActor(actor, context.actor);
  }

  async function runEngineCall(actor, resolved) {
    if (resolved.utility?.engineCall === "endTurn") {
      const context = safe(() => engine.getTurnContext(), {}) ?? {};
      if (!context.combat) {
        warn(L("MTROL.ActionHud.Warn.NoCombat"));
        return false;
      }
      if (!isActorActiveTurn(actor, context)) {
        warn(hudFormat("MTROL.ActionHud.Warn.NotActiveTurn", { name: actor.name }));
        return false;
      }
      if (typeof engine.endTurn !== "function") return false;
      return (await engine.endTurn()) ?? true;
    }
    return false;
  }

  async function activate(actor, rawDescriptor, { shiftKey = false, lockKey = null, dharma = false, dharmaIntent = null } = {}) {
    if (!actor || actor.isOwner !== true) {
      warn(L("MTROL.ActionHud.Warn.NotOwner"));
      return false;
    }
    const resolved = resolveSlot(actor, rawDescriptor);
    if (resolved.status !== "ready") {
      if (resolved.status !== "empty") warn(resolved.reason);
      return false;
    }
    if (resolved.utility?.toggle) return false;
    if (dharma === true && !resolveDharmaAction(actor, resolved)) {
      warn(L(ACTION_HUD_DHARMA_NOT_ELIGIBLE_KEY));
      return false;
    }
    const usesSheet = !resolved.utility?.engineCall;
    const sheet = usesSheet ? safe(() => engine.getSheet(actor)) : null;
    if (usesSheet && typeof sheet?.[resolved.method] !== "function") {
      warn(L("MTROL.ActionHud.Warn.SheetNoAction"));
      return false;
    }
    if (lockKey && locks.has(lockKey)) return false;
    if (lockKey) locks.add(lockKey);

    const dataset = {};
    if (resolved.item) dataset.itemId = resolved.item.id;
    if (resolved.category === "attribute") dataset.atributo = resolved.descriptor.attribute;
    if (resolved.category === "special") {
      const special = safe(() => engine.findSpecialAbilitySlotForItem(actor, resolved.item));
      if (special?.slot) dataset.specialSlot = String(special.slot);
    }
    let dharmaControl = null;
    try {
      if (!usesSheet) return await runEngineCall(actor, resolved);
      if (dharma === true) {
        // A-R3-01 §2: validación previa a abrir el selector.
        if (dharmaIntent && dharmaIntent.revalidate() !== true) {
          dharmaIntent.onDiscarded?.();
          return false;
        }
        dharmaControl = await prepareDharma(actor, sheet, resolved, dharmaIntent);
        if (!dharmaControl) {
          dharmaIntent?.onCancelled?.();
          return false;
        }
        // A-R4-01 §4: resolución tardía o intento invalidado durante el selector → descarte, 0 efectos.
        if (dharmaIntent && dharmaIntent.revalidate() !== true) {
          dharmaIntent.onDiscarded?.();
          return false;
        }
      }
      const event = createSyntheticControlEvent(dataset, { shiftKey, dharmaControl });
      if (dharmaControl && !sheet._getPreparedDharmaSpend(event)) {
        // Selector cancelado o sin dados elegibles: como en la hoja, no hay gasto preparado.
        // El HUD no ejecuta sin el Dharma que el usuario pidió.
        dharmaIntent?.onCancelled?.();
        return false;
      }
      // PROMPTING → EXECUTING en el mismo tick que la revalidación (sin await intermedio).
      if (dharmaIntent && dharmaIntent.onConfirmed?.() !== true) {
        dharmaIntent.onDiscarded?.();
        return false;
      }
      return await sheet[resolved.method](event);
    } catch (error) {
      if (error?.reasonCode === "MTROL_DHARMA_INTENT_INVALID") dharmaIntent?.onDiscarded?.();
      warn(error?.message ?? L("MTROL.ActionHud.Warn.ExecutionFailed"));
      return false;
    } finally {
      clearIntentPreparation(sheet, dharmaControl);
      if (lockKey) locks.delete(lockKey);
    }
  }

  // HUD-ENGINE-API: lectura pura del motor (misma preparación y puertas que la ejecución).
  // null sólo si el motor NO ofrece la API (adaptador antiguo): entonces se usa la descripción R5 (HUD-01 Gate 1).
  // HUD-API-01: si la API existe pero lanza o devuelve una descripción sin `availability.allowed` booleano
  // (R2: `{}`, `{availability:{}}`, allowed no booleano, availability no objeto), se devuelve ENGINE_READ_FAILED;
  // nunca se cae al respaldo local (no acredita disponibilidad, fórmula ni Dharma).
  function readEngineDescription(actor, resolved) {
    if (typeof engine.describeAction !== "function") return null;
    const input = { actor, user: user ?? globalThis.game?.user ?? null };
    if (resolved.category === "attribute") {
      input.attribute = resolved.descriptor.attribute;
    } else {
      input.item = resolved.item;
      if (resolved.category === "special") {
        input.specialSlot = safe(() => engine.findSpecialAbilitySlotForItem(actor, resolved.item), null)?.slot ?? null;
      }
      input.targetToken = safe(() => engine.getTargetToken?.(), null) ?? null;
    }
    const description = safe(() => engine.describeAction(input), null);
    return isEngineRead(description) ? description : ENGINE_READ_FAILED;
  }

  function isEngineRead(description) {
    const availability = description?.availability;
    return !!description && typeof description === "object" &&
      !!availability && typeof availability === "object" && typeof availability.allowed === "boolean";
  }

  // HUD-API-01 R2: preparación Dharma de una lectura válida, o null si falta, no es elegible o no es de esta acción.
  function engineDharma(read, expectedActionKey) {
    const dharma = read?.dharma;
    if (!dharma || typeof dharma !== "object" || typeof dharma.eligible !== "boolean") return null;
    // R3: previewFormula debe ser cadena con contenido; text() convertiría objetos, arrays, números o booleanos.
    if (dharma.eligible !== true || dharma.actionKey !== expectedActionKey ||
      typeof dharma.previewFormula !== "string" || !dharma.previewFormula.trim()) return null;
    return dharma;
  }

  // HUD-API-01: evaluación del motor no disponible → acción no disponible, sin fórmula ni Dharma.
  function engineReadFailedDetail() {
    const reason = L("MTROL.ActionHud.Reason.EvaluationUnavailable");
    return {
      available: false,
      unavailableReason: reason,
      fields: [
        field("formula", L("MTROL.ActionHud.Field.Formula"), reason, "na"),
        field("availability", L("MTROL.ActionHud.Field.Availability"), availabilityValue(false, reason), "na")
      ]
    };
  }

  function formulaFields(read) {
    const effective = text(read.formula?.effective);
    if (!effective) {
      return [
        field("formula", L("MTROL.ActionHud.Field.Formula"), L("MTROL.ActionHud.Value.NoRoll"), "na"),
        field("formulaResolved", L("MTROL.ActionHud.Field.FormulaResolved"), L("MTROL.ActionHud.Value.NoRoll"), "na")
      ];
    }
    return [
      field("formula", L("MTROL.ActionHud.Field.Formula"), effective),
      field("formulaResolved", L("MTROL.ActionHud.Field.FormulaResolved"), text(read.formula.resolved) || effective)
    ];
  }

  function bonusFields(read) {
    const known = Array.from(read.bonuses?.known ?? []);
    const conditional = Array.from(read.bonuses?.conditional ?? []);
    const knownItems = known.map(entry => ({
      id: entry.id, label: entry.label, value: signedValue(entry.value),
      note: entry.appliesUnless === "fumble" ? L("MTROL.ActionHud.Bonus.UnlessFumble") : ""
    }));
    const conditionalItems = conditional.map(entry => ({
      id: entry.id, label: CONDITIONAL_LABEL_KEYS[entry.id] ? L(CONDITIONAL_LABEL_KEYS[entry.id]) : entry.label,
      value: entry.value === null || entry.value === undefined ? "" : signedValue(entry.value)
    }));
    return [
      known.length
        ? field("bonuses", L("MTROL.ActionHud.Field.Bonuses"),
          hudFormat("MTROL.ActionHud.Value.KnownTotal", { total: signedValue(read.bonuses.knownTotal) }), "ok", knownItems)
        : field("bonuses", L("MTROL.ActionHud.Field.Bonuses"), L("MTROL.ActionHud.Value.NoKnownBonuses"), "na", knownItems),
      conditional.length
        ? field("conditional", L("MTROL.ActionHud.Field.Conditional"), L("MTROL.ActionHud.Value.ConditionalHint"), "ok", conditionalItems)
        : field("conditional", L("MTROL.ActionHud.Field.Conditional"), L("MTROL.ActionHud.Value.NoConditional"), "na", conditionalItems)
    ];
  }

  function damageText({ formula, resolved }) {
    return resolved && resolved !== formula ? hudFormat("MTROL.ActionHud.Value.DamageResolved", { formula, resolved }) : formula;
  }

  // Sólo cuando aportan algo: segunda fórmula propia y utilizable, y usos de una habilidad `by-use`.
  function counterDamageFields(read) {
    const counter = read.damage?.variants?.counterattack;
    if (counter?.available !== true || counter.inherited) return [];
    return [field("counterDamage", L("MTROL.ActionHud.Field.CounterDamage"), damageText(counter))];
  }

  function usesFields(read) {
    const summary = (reactive, key) => {
      const uses = Array.from(read.uses ?? []).filter(entry => entry.reactive === reactive);
      return uses.length ? [hudFormat(key, { uses: uses.map(entry => L(ACTION_USE_LABEL_KEYS[entry.use])).join(", ") })] : [];
    };
    const parts = [
      ...summary(false, "MTROL.ActionHud.Value.UsesOwnTurn"), ...summary(true, "MTROL.ActionHud.Value.UsesResponse")
    ];
    return parts.length ? [field("uses", L("MTROL.ActionHud.Field.Uses"), parts.join(" · "))] : [];
  }

  function restrictionsField(read) {
    const restrictions = Array.from(read.restrictions ?? []);
    const items = restrictions.map(entry => ({
      id: entry.code, label: entry.humanReason, blocking: entry.blocking === true,
      value: L(entry.blocking === true ? "MTROL.ActionHud.Restriction.Blocking" : "MTROL.ActionHud.Restriction.Notice")
    }));
    if (!items.length) {
      return field("restrictions", L("MTROL.ActionHud.Field.Restrictions"), L("MTROL.ActionHud.Value.NoRestrictions"), "na", items);
    }
    const blocking = items.filter(entry => entry.blocking).length;
    return field("restrictions", L("MTROL.ActionHud.Field.Restrictions"),
      hudFormat("MTROL.ActionHud.Value.RestrictionSummary", { blocking, notices: items.length - blocking }),
      blocking ? "blocked" : "ok", items);
  }

  function cooldownText(cooldown) {
    const configured = Number(cooldown?.configured ?? 0) || 0;
    if (configured <= 0) return L("MTROL.ActionHud.Value.NoCooldown");
    return cooldown.available !== false
      ? hudFormat("MTROL.ActionHud.Value.CooldownReady", { rounds: configured })
      : hudFormat("MTROL.ActionHud.Value.CooldownWaiting", {
        rounds: configured, remaining: cooldown.roundsRemaining, round: cooldown.availableAtRound
      });
  }

  function availabilityFromRead(read) {
    const available = read.availability.allowed === true;
    const reason = read.availability.humanReason ?? L("MTROL.ActionHud.Reason.ActionUnavailable");
    return { available, reason, field: field("availability", L("MTROL.ActionHud.Field.Availability"),
      availabilityValue(available, reason), available ? "ok" : "blocked") };
  }

  // Tooltip de competencia/ataque/hechizo/especial desde describeAction: sin fórmula ni regla propias.
  function describeCompetencyFromEngine(actor, resolved, read) {
    const item = resolved.item;
    const view = safe(() => engine.prepareExecutableItemData(item, null, actor), {}) ?? {};
    const definition = safe(() => engine.getActionDefinition(item), {}) ?? {};
    const special = resolved.category === "special"
      ? safe(() => engine.findSpecialAbilitySlotForItem(actor, item), null)
      : null;
    const damageFormula = text(read.damage?.formula);
    const damageResolved = text(read.damage?.resolved);
    const mp = read.costs?.mp ?? {};
    const hpCost = Number(read.costs?.hp?.total ?? 0) || 0;
    const availability = availabilityFromRead(read);

    const requirements = [];
    // Con `by-use` depende de los usos disponibles: lo dice la lectura del motor.
    const requiresOpposition = read.uses?.length
      ? read.restrictions.some(entry => entry.code === "OPPOSITION_REQUIRED") : definition.requiresOpposition;
    if (requiresOpposition) requirements.push(L("MTROL.ActionHud.Requirement.Opposition"));
    if (isReactionOnly(definition)) {
      requirements.push(L("MTROL.ActionHud.Requirement.ReactionOnly"));
    }
    const nature = read.damage?.nature ?? null;
    if (nature) requirements.push(L(nature === "magical" ? "MTROL.ActionHud.Requirement.NatureMagical" : "MTROL.ActionHud.Requirement.NaturePhysical"));
    if (view.mtrolRoleLabel) requirements.push(hudFormat("MTROL.ActionHud.Requirement.Role", { role: view.mtrolRoleLabel }));
    if (special?.label) requirements.push(hudFormat("MTROL.ActionHud.Requirement.SpecialRoute", { label: special.label }));

    return {
      available: availability.available,
      unavailableReason: availability.available ? null : availability.reason,
      fields: [
        ...formulaFields(read),
        damageFormula
          ? field("damage", L("MTROL.ActionHud.Field.Damage"), damageText({ formula: damageFormula, resolved: damageResolved }))
          : field("damage", L("MTROL.ActionHud.Field.Damage"), L("MTROL.ActionHud.Value.NoDamage"), "na"),
        ...counterDamageFields(read),
        ...usesFields(read),
        ...bonusFields(read),
        read.dharma?.eligible === true && resolved.category !== "special"
          ? field("dharma", L("MTROL.ActionHud.Field.Dharma"), L("MTROL.ActionHud.Value.DharmaEligible"))
          : field("dharma", L("MTROL.ActionHud.Field.Dharma"), L("MTROL.ActionHud.Value.DharmaNotEligible"), "na"),
        field("mpCost", L("MTROL.ActionHud.Field.MpCost"), mp.stackable
          ? hudFormat("MTROL.ActionHud.Value.MpCostStack", { cost: Number(mp.total ?? 0) || 0, stack: mp.stack ?? 0 })
          : hudFormat("MTROL.ActionHud.Value.MpCost", { cost: Number(mp.total ?? 0) || 0 }), mp.sufficient === false ? "blocked" : "ok"),
        hpCost > 0
          ? field("hpCost", L("MTROL.ActionHud.Field.HpCost"), hudFormat("MTROL.ActionHud.Value.HpCost", { cost: hpCost }))
          : field("hpCost", L("MTROL.ActionHud.Field.HpCost"), L("MTROL.ActionHud.Value.NoHpCost"), "na"),
        field("cooldown", L("MTROL.ActionHud.Field.Cooldown"), cooldownText(read.cooldown),
          read.cooldown?.available === false ? "blocked" : "ok"),
        availability.field,
        restrictionsField(read),
        requirements.length
          ? field("requirements", L("MTROL.ActionHud.Field.Requirements"), requirements.join(" · "))
          : field("requirements", L("MTROL.ActionHud.Field.Requirements"), L("MTROL.ActionHud.Value.NoRequirements"), "na")
      ]
    };
  }

  function describeAttributeFromEngine(actor, resolved, read) {
    const value = actor?.system?.atributos?.[resolved.descriptor.attribute];
    const availability = availabilityFromRead(read);
    return {
      available: availability.available,
      unavailableReason: availability.available ? null : availability.reason,
      fields: [
        field("value", L("MTROL.ActionHud.Field.Value"), value ?? "—"),
        ...formulaFields(read),
        ...bonusFields(read),
        read.dharma?.eligible === true
          ? field("dharma", L("MTROL.ActionHud.Field.Dharma"), L("MTROL.ActionHud.Value.DharmaEligible"))
          : field("dharma", L("MTROL.ActionHud.Field.Dharma"), L("MTROL.ActionHud.Value.DharmaNotEligible"), "na"),
        availability.field,
        restrictionsField(read)
      ]
    };
  }

  function describeCompetency(actor, resolved) {
    const read = readEngineDescription(actor, resolved);
    if (read === ENGINE_READ_FAILED) return engineReadFailedDetail();
    // AST-04 (Astrolabio Fase 2): la misma lectura viaja, sin exponerse, a la proyección `structured`.
    if (read) return { ...describeCompetencyFromEngine(actor, resolved, read), engineRead: read };
    const item = resolved.item;
    const view = safe(() => engine.prepareExecutableItemData(item, null, actor), {}) ?? {};
    const context = safe(() => engine.getTurnContext(), {}) ?? {};
    const cooldown = safe(() => engine.getItemCooldownStatus(item, context), null);
    const definition = safe(() => engine.getActionDefinition(item), {}) ?? {};
    const damage = text(safe(() => engine.getDamageFormula(item), ""));
    const nature = safe(() => engine.classifyCombatActionNature(item), null);
    const special = resolved.category === "special"
      ? safe(() => engine.findSpecialAbilitySlotForItem(actor, item), null)
      : null;

    const cooldownAvailable = cooldown?.available !== false;
    const available = view.mtrolActionAvailable === true && cooldownAvailable;
    const unavailableReason = !cooldownAvailable
      ? L("MTROL.ActionHud.Reason.OnCooldown")
      : view.mtrolActionUnavailableReason ?? L("MTROL.ActionHud.Reason.ActionUnavailable");

    const configuredCooldown = Number(cooldown?.configured ?? item.system?.cooldown ?? 0) || 0;
    const cooldownText = configuredCooldown <= 0
      ? L("MTROL.ActionHud.Value.NoCooldown")
      : cooldownAvailable
        ? hudFormat("MTROL.ActionHud.Value.CooldownReady", { rounds: configuredCooldown })
        : hudFormat("MTROL.ActionHud.Value.CooldownWaiting", {
          rounds: configuredCooldown, remaining: cooldown.roundsRemaining, round: cooldown.availableAtRound
        });

    const mpCost = Number(view.mtrolMpCost ?? 0) || 0;
    const requirements = [];
    if (definition.requiresOpposition) requirements.push(L("MTROL.ActionHud.Requirement.Opposition"));
    if (isReactionOnly(definition)) {
      requirements.push(L("MTROL.ActionHud.Requirement.ReactionOnly"));
    }
    if (nature) requirements.push(L(nature === "magical" ? "MTROL.ActionHud.Requirement.NatureMagical" : "MTROL.ActionHud.Requirement.NaturePhysical"));
    if (view.mtrolRoleLabel) requirements.push(hudFormat("MTROL.ActionHud.Requirement.Role", { role: view.mtrolRoleLabel }));
    if (special?.label) requirements.push(hudFormat("MTROL.ActionHud.Requirement.SpecialRoute", { label: special.label }));

    return {
      available,
      unavailableReason: available ? null : unavailableReason,
      fields: [
        view.mtrolRollFormula
          ? field("formula", L("MTROL.ActionHud.Field.Formula"), view.mtrolRollFormula)
          : field("formula", L("MTROL.ActionHud.Field.Formula"), L("MTROL.ActionHud.Value.NoRoll"), "na"),
        pendingField("formulaResolved", L("MTROL.ActionHud.Field.FormulaResolved")),
        damage
          ? field("damage", L("MTROL.ActionHud.Field.Damage"), damage)
          : field("damage", L("MTROL.ActionHud.Field.Damage"), L("MTROL.ActionHud.Value.NoDamage"), "na"),
        pendingField("bonuses", L("MTROL.ActionHud.Field.Bonuses")),
        view.mtrolDharmaEligible === true && resolved.category !== "special"
          ? field("dharma", L("MTROL.ActionHud.Field.Dharma"), L("MTROL.ActionHud.Value.DharmaEligible"))
          : field("dharma", L("MTROL.ActionHud.Field.Dharma"), L("MTROL.ActionHud.Value.DharmaNotEligible"), "na"),
        field("mpCost", L("MTROL.ActionHud.Field.MpCost"), view.mtrolMpStackable
          ? hudFormat("MTROL.ActionHud.Value.MpCostStack", { cost: mpCost, stack: view.mtrolMpStack ?? 0 })
          : hudFormat("MTROL.ActionHud.Value.MpCost", { cost: mpCost })),
        pendingField("hpCost", L("MTROL.ActionHud.Field.HpCost")),
        field("cooldown", L("MTROL.ActionHud.Field.Cooldown"), cooldownText),
        field("availability", L("MTROL.ActionHud.Field.Availability"), availabilityValue(available, unavailableReason)),
        requirements.length
          ? field("requirements", L("MTROL.ActionHud.Field.Requirements"), requirements.join(" · "))
          : field("requirements", L("MTROL.ActionHud.Field.Requirements"), L("MTROL.ActionHud.Value.NoRequirements"), "na")
      ]
    };
  }

  function describeConsumable(actor, resolved) {
    const configuration = safe(() => engine.getConsumableConfiguration(resolved.item), null);
    const allowed = safe(() => engine.canUserUseConsumable(actor, user ?? globalThis.game?.user), false) === true;
    const valid = configuration?.valid === true;
    const reason = !allowed
      ? L("MTROL.ActionHud.Reason.ConsumableNotOwner")
      : configuration?.errors?.join(" ") || L("MTROL.ActionHud.Reason.ConsumableInvalid");
    const effect = configuration?.effect ?? {};
    const available = valid && allowed;
    return {
      available,
      unavailableReason: available ? null : reason,
      fields: [
        field("effect", L("MTROL.ActionHud.Field.Effect"), `${text(effect.operation)} ${effect.amount ?? ""} ${text(effect.resource).toUpperCase()}`.replace(/\s+/g, " ").trim()),
        field("quantity", L("MTROL.ActionHud.Field.Quantity"), configuration?.quantity ?? "—"),
        field("availability", L("MTROL.ActionHud.Field.Availability"), availabilityValue(available, reason))
      ]
    };
  }

  function availabilityDetail(allowed, reason, extra = []) {
    const humanReason = reason ?? L("MTROL.ActionHud.Reason.ActionUnavailable");
    return {
      available: allowed,
      unavailableReason: allowed ? null : humanReason,
      fields: [...extra, field("availability", L("MTROL.ActionHud.Field.Availability"), availabilityValue(allowed, humanReason))]
    };
  }

  function describeUtility(actor, resolved) {
    const utility = resolved.descriptor.utility;
    if (utility === ACTION_HUD_UTILITIES.BURN_DHARMA) {
      const dharma = actor?.system?.recursos?.dharma;
      // Presentación: la decisión real la toma el selector nativo al abrirse.
      return {
        available: true,
        unavailableReason: null,
        fields: [field("dharma", L("MTROL.ActionHud.Field.DharmaAvailable"), dharma ?? "—")]
      };
    }
    if (utility === ACTION_HUD_UTILITIES.END_TURN) {
      const context = safe(() => engine.getTurnContext(), {}) ?? {};
      if (!context.combat) return availabilityDetail(false, L("MTROL.ActionHud.Warn.NoCombat"));
      return isActorActiveTurn(actor, context)
        ? availabilityDetail(true, null)
        : availabilityDetail(false, hudFormat("MTROL.ActionHud.Warn.NotActiveTurn", {
          name: actor?.name ?? L("MTROL.ActionHud.Warn.ThisCharacter")
        }));
    }
    const guard = safe(() => engine.getPrepareGuard(actor), null);
    return availabilityDetail(guard?.allowed === true, guard?.reason);
  }

  function describe(actor, rawDescriptor) {
    const resolved = resolveSlot(actor, rawDescriptor);
    if (resolved.status === "empty") return null;
    const base = {
      name: resolved.label,
      img: resolved.img,
      category: resolved.category ?? null,
      typeLabel: resolved.typeLabel ?? "—",
      status: resolved.status
    };
    let detail;
    let engineRead = null;
    let attributeRead = null;
    if (resolved.status !== "ready" && resolved.status !== "inert") {
      detail = { available: false, unavailableReason: resolved.reason, fields: [field("availability", L("MTROL.ActionHud.Field.Availability"), resolved.reason, "na")] };
    } else if (resolved.category === "attribute" && (attributeRead = readEngineDescription(actor, resolved)) === ENGINE_READ_FAILED) {
      // HUD-API-01: el centinela no se guarda en engineRead (sólo lecturas válidas del motor viajan como lectura).
      detail = engineReadFailedDetail();
    } else if (resolved.category === "attribute" && attributeRead) {
      engineRead = attributeRead;
      detail = describeAttributeFromEngine(actor, resolved, engineRead);
    } else if (resolved.category === "attribute") {
      const attribute = resolved.descriptor.attribute;
      const value = actor?.system?.atributos?.[attribute];
      const guard = safe(() => engine.getActionGuard(actor), null);
      const available = guard?.allowed === true;
      const reason = guard?.reason ?? L("MTROL.ActionHud.Reason.ActionUnavailable");
      detail = {
        available,
        unavailableReason: available ? null : reason,
        fields: [
          field("value", L("MTROL.ActionHud.Field.Value"), value ?? "—"),
          field("formula", L("MTROL.ActionHud.Field.Formula"), attributeSheetDharmaFormula(actor, attribute)),
          field("dharma", L("MTROL.ActionHud.Field.Dharma"), L("MTROL.ActionHud.Value.DharmaEligible")),
          field("availability", L("MTROL.ActionHud.Field.Availability"), availabilityValue(available, reason))
        ]
      };
    } else if (resolved.category === "utility") {
      detail = describeUtility(actor, resolved);
    } else if (resolved.category === "consumable") {
      detail = describeConsumable(actor, resolved);
    } else {
      detail = describeCompetency(actor, resolved);
    }
    const descriptionText = resolved.utility?.descriptionKey
      ? L(resolved.utility.descriptionKey)
      : text(resolved.item?.system?.descripcion);
    const fields = [
      ...detail.fields,
      descriptionText
        ? field("description", L("MTROL.ActionHud.Field.Description"), descriptionText)
        : field("description", L("MTROL.ActionHud.Field.Description"), L("MTROL.ActionHud.Value.NoDescription"), "na")
    ];
    const structured = structuredProjection(engineRead ?? detail.engineRead ?? null, detail);
    return Object.freeze({ ...base, available: detail.available, unavailableReason: detail.unavailableReason, fields: Object.freeze(fields), structured });
  }

  // AST-04 · excepción acotada de Fase 2 (A-R2-03 + A-R3-03): proyección ADITIVA del mismo `read` de
  // `describeAction` que alimenta el tooltip. Sin parseo de texto ni reglas nuevas; `fields`, disponibilidad,
  // costes, ejecución y handlers no cambian. Sin lectura del motor → `cooldown: null`.
  function structuredProjection(read, detail) {
    const humanReason = read?.availability?.humanReason ?? null;
    const cooldown = read?.cooldown
      ? Object.freeze({
        configured: read.cooldown.configured,
        roundsRemaining: read.cooldown.roundsRemaining,
        available: read.cooldown.available,
        humanReason
      })
      : null;
    const availability = Object.freeze({
      allowed: detail.available,
      humanReason: humanReason ?? detail.unavailableReason ?? null
    });
    // Resumen para la vista compacta del tooltip: naturaleza y costes totales tal como los devuelve el motor.
    const total = cost => (cost ? Number(cost.total ?? 0) || 0 : null);
    const summary = read
      ? Object.freeze({ nature: read.damage?.nature ?? null, mpCost: total(read.costs?.mp), hpCost: total(read.costs?.hp) })
      : null;
    return Object.freeze({ cooldown, availability, summary });
  }

  function listPaletteEntries(actor) {
    const groups = new Map(PALETTE_ORDER.map(id => [id, []]));
    for (const item of Array.from(actor?.items ?? [])) {
      const category = classifyItem(actor, item);
      if (!category) continue;
      groups.get(category).push({ label: item.name, img: item.img || FALLBACK_IMG, descriptor: { kind: "item", itemId: item.id } });
    }
    for (const attribute of ACTION_HUD_ATTRIBUTES) {
      groups.get("attribute").push({ label: attributeLabel(attribute), img: "icons/svg/d20-grey.svg", descriptor: { kind: "attribute", attribute } });
    }
    for (const [utility, definition] of Object.entries(UTILITY_DEFINITIONS)) {
      groups.get("utility").push({ label: L(definition.labelKey), img: definition.img, descriptor: { kind: "utility", utility } });
    }
    return PALETTE_ORDER
      .map(id => ({ id, label: ACTION_HUD_CATEGORIES[id], entries: groups.get(id) }))
      .filter(group => group.entries.length > 0);
  }

  function descriptorFromDrop(actor, parsed) {
    if (!parsed) return null;
    if (parsed.type === "action") {
      const resolved = resolveSlot(actor, parsed.descriptor);
      return ["ready", "inert"].includes(resolved.status) ? resolved.descriptor : null;
    }
    if (parsed.type === "item") {
      const classified = safe(() => engine.classifyItemDropData(actor, parsed.data), null);
      if (classified?.kind !== "internal" || !classified.item) return null;
      return classifyItem(actor, classified.item) ? normalizeSlotDescriptor({ kind: "item", itemId: classified.item.id }) : null;
    }
    return null;
  }

  return Object.freeze({ resolveSlot, activate, describe, listPaletteEntries, descriptorFromDrop, resolveDharmaAction });
}
