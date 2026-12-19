// MT Action HUD (HUD-01): resolución, ejecución delegada y descripción de ranuras.
// HUD-INV-01/02/03: no hay reglas aquí. La ejecución llama al mismo handler de la hoja nativa
// que su botón; la descripción solo presenta lo que devuelven funciones de lectura del motor.
import {
  ACTION_HUD_ATTRIBUTES,
  ACTION_HUD_SLOT_KINDS,
  ACTION_HUD_UTILITIES,
  normalizeSlotDescriptor
} from "./action-hud-model.js";
import { FX_ATRIBUTOS } from "../../constants/attribute-fx.js";

export const ACTION_HUD_CATEGORIES = Object.freeze({
  attack: "Ataque",
  special: "Habilidad especial",
  spell: "Hechizo",
  competency: "Competencia",
  consumable: "Consumible",
  attribute: "Atributo",
  utility: "Utilidad"
});

export const ACTION_HUD_PENDING_API = "HUD-ENGINE-API";
export const ACTION_HUD_DHARMA_NOT_ELIGIBLE =
  "Esta acción no admite Dharma: la hoja no ofrece «Quemar Dharma» para ella o no tiene dados iniciales elegibles.";

const COMBAT_CATEGORIES = Object.freeze(["basico", "combate", "contraataque"]);
const UTILITY_DEFINITIONS = Object.freeze({
  [ACTION_HUD_UTILITIES.PREPARE_TURN]: Object.freeze({
    label: "Preparar",
    img: "icons/svg/clockwork.svg",
    method: "_onPrepareTurn",
    description: "Pasa a En preparación. Misma acción que el botón Preparar de la hoja."
  }),
  // Interruptor del HUD: no ejecuta nada por sí mismo. La siguiente ranura abre el mismo
  // selector de dados de la hoja (_onPrepareDharma) y ejecuta con el gasto preparado.
  [ACTION_HUD_UTILITIES.BURN_DHARMA]: Object.freeze({
    label: "Quemar Dharma",
    img: "icons/svg/fire.svg",
    toggle: "dharma",
    description: "Arma Dharma para la siguiente acción: abre el mismo selector de dados que «Quemar/Gastar Dharma» de la hoja y luego ejecuta la acción."
  }),
  [ACTION_HUD_UTILITIES.END_TURN]: Object.freeze({
    label: "Finalizar turno",
    img: "icons/svg/door-exit.svg",
    engineCall: "endTurn",
    description: "Finaliza el turno activo de este personaje. Mismo punto de entrada que el botón «Finalizar turno» del tracker de combate."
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
// Categorías que en la hoja están dentro de un control `.mtrol-dharma-action` (botón Quemar/Gastar Dharma).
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

function attributeLabel(attribute) {
  return FX_ATRIBUTOS[attribute]?.label ?? attribute;
}

// Fórmula que la plantilla de la hoja escribe en `data-mtrol-formula` del control Dharma de un
// atributo (`1d10 + {{system.atributos.<attr>}}`). Solo alimenta la vista previa del selector nativo
// de Dharma; la tirada real la arma `_executeAtributoRoll`. Paridad fijada por test (HUD-F05).
export function attributeSheetDharmaFormula(actor, attribute) {
  return `1d10 + ${actor?.system?.atributos?.[attribute] ?? ""}`;
}

// Control `.mtrol-dharma-action` sintético con los mismos data-* que la plantilla de la hoja.
export function createSyntheticDharmaControl({ actionKey, formula, section }) {
  return Object.freeze({
    dataset: Object.freeze({
      mtrolActionKey: actionKey,
      mtrolFormula: formula,
      mtrolSection: section,
      mtrolDharmaEligible: "true"
    }),
    querySelector: () => null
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

function field(id, label, value, status = "ok") {
  return Object.freeze({ id, label, value: String(value ?? ""), status });
}

function pendingField(id, label) {
  return field(id, label, `Pendiente (${ACTION_HUD_PENDING_API})`, "pending");
}

export function createActionHudService({ engine, notify = globalThis.ui?.notifications, user = null } = {}) {
  if (!engine) throw new TypeError("El HUD requiere los puntos de entrada nativos del motor.");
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
        label: utility.label, img: utility.img, method: utility.method ?? null, utility
      };
    }
    const item = getActorItem(actor, descriptor.itemId);
    if (!item) {
      return { descriptor, status: "missing", label: "Acción no encontrada", img: FALLBACK_IMG,
        reason: "El ítem de esta ranura ya no está en el personaje." };
    }
    const category = classifyItem(actor, item);
    if (!category) {
      return { descriptor, status: "unsupported", item, label: item.name, img: item.img || FALLBACK_IMG,
        reason: `${item.name} no es una acción admitida por el HUD.` };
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
      return { actionKey: `attribute:${attribute}`, formula: attributeSheetDharmaFormula(actor, attribute), section: "atributos" };
    }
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
  async function prepareDharma(actor, sheet, resolved) {
    const dharmaAction = resolveDharmaAction(actor, resolved);
    if (!dharmaAction) {
      warn(ACTION_HUD_DHARMA_NOT_ELIGIBLE);
      return null;
    }
    if (typeof sheet._onPrepareDharma !== "function" || typeof sheet._getPreparedDharmaSpend !== "function") {
      warn("La hoja de este personaje no expone la preparación de Dharma.");
      return null;
    }
    // La hoja inicializa este Map al renderizarse (_installDharmaBurnControls). Si nunca se
    // renderizó, se crea vacío con la misma forma; nunca se reemplaza uno existente (HUD-F06).
    if (!(sheet._mtrolPreparedDharmaSpends instanceof Map)) sheet._mtrolPreparedDharmaSpends = new Map();
    const dharmaControl = createSyntheticDharmaControl(dharmaAction);
    await sheet._onPrepareDharma(createSyntheticDharmaPrepareEvent(dharmaControl));
    return dharmaControl;
  }

  function isActorActiveTurn(actor, context) {
    const current = context?.actor;
    return Boolean(context?.combat && current && (current.uuid === actor.uuid || current.id === actor.id));
  }

  async function runEngineCall(actor, resolved) {
    if (resolved.utility?.engineCall === "endTurn") {
      const context = safe(() => engine.getTurnContext(), {}) ?? {};
      if (!context.combat) {
        warn("No hay un combate activo.");
        return false;
      }
      if (!isActorActiveTurn(actor, context)) {
        warn(`No es el turno activo de ${actor.name}.`);
        return false;
      }
      if (typeof engine.endTurn !== "function") return false;
      return (await engine.endTurn()) ?? true;
    }
    return false;
  }

  async function activate(actor, rawDescriptor, { shiftKey = false, lockKey = null, dharma = false } = {}) {
    if (!actor || actor.isOwner !== true) {
      warn("No controlás a este personaje.");
      return false;
    }
    const resolved = resolveSlot(actor, rawDescriptor);
    if (resolved.status !== "ready") {
      if (resolved.status !== "empty") warn(resolved.reason);
      return false;
    }
    if (resolved.utility?.toggle) return false;
    if (dharma === true && !resolveDharmaAction(actor, resolved)) {
      warn(ACTION_HUD_DHARMA_NOT_ELIGIBLE);
      return false;
    }
    const usesSheet = !resolved.utility?.engineCall;
    const sheet = usesSheet ? safe(() => engine.getSheet(actor)) : null;
    if (usesSheet && typeof sheet?.[resolved.method] !== "function") {
      warn("La hoja de este personaje no expone esta acción.");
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
    try {
      if (!usesSheet) return await runEngineCall(actor, resolved);
      let dharmaControl = null;
      if (dharma === true) {
        dharmaControl = await prepareDharma(actor, sheet, resolved);
        if (!dharmaControl) return false;
      }
      const event = createSyntheticControlEvent(dataset, { shiftKey, dharmaControl });
      if (dharmaControl && !sheet._getPreparedDharmaSpend(event)) {
        // Selector cancelado o sin dados elegibles: como en la hoja, no hay gasto preparado.
        // El HUD no ejecuta sin el Dharma que el usuario pidió.
        return false;
      }
      return await sheet[resolved.method](event);
    } catch (error) {
      warn(error?.message ?? "No se pudo ejecutar la acción.");
      return false;
    } finally {
      if (lockKey) locks.delete(lockKey);
    }
  }

  function describeCompetency(actor, resolved) {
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
      ? "En enfriamiento"
      : view.mtrolActionUnavailableReason ?? "Acción no disponible.";

    const configuredCooldown = Number(cooldown?.configured ?? item.system?.cooldown ?? 0) || 0;
    const cooldownText = configuredCooldown <= 0
      ? "Sin enfriamiento"
      : cooldownAvailable
        ? `${configuredCooldown} rondas · disponible`
        : `${configuredCooldown} rondas · faltan ${cooldown.roundsRemaining} rondas (ronda ${cooldown.availableAtRound})`;

    const mpCost = Number(view.mtrolMpCost ?? 0) || 0;
    const requirements = [];
    if (definition.requiresOpposition) requirements.push("Requiere oposición del objetivo");
    const capabilities = Array.from(definition.capabilities ?? []);
    if (capabilities.includes("DODGE") && capabilities.includes("REACTION")) {
      requirements.push("Solo como respuesta a una oposición activa");
    }
    if (nature) requirements.push(`Naturaleza ${nature === "magical" ? "mágica" : "física"}`);
    if (view.mtrolRoleLabel) requirements.push(`Rol: ${view.mtrolRoleLabel}`);
    if (special?.label) requirements.push(`Se ejecuta como ${special.label}`);

    return {
      available,
      unavailableReason: available ? null : unavailableReason,
      fields: [
        view.mtrolRollFormula
          ? field("formula", "Fórmula", view.mtrolRollFormula)
          : field("formula", "Fórmula", "Sin tirada configurada", "na"),
        pendingField("formulaResolved", "Fórmula resuelta"),
        damage ? field("damage", "Daño", damage) : field("damage", "Daño", "Sin daño", "na"),
        pendingField("bonuses", "Bonificadores y desglose"),
        view.mtrolDharmaEligible === true && resolved.category !== "special"
          ? field("dharma", "Dharma", "Admite Quemar Dharma")
          : field("dharma", "Dharma", "No admite Dharma", "na"),
        field("mpCost", "Coste MP", `${mpCost} MP${view.mtrolMpStackable ? ` · acumulado ${view.mtrolMpStack ?? 0}` : ""}`),
        pendingField("hpCost", "Coste HP"),
        field("cooldown", "Enfriamiento", cooldownText),
        field("availability", "Disponibilidad", available ? "Disponible" : `No disponible: ${unavailableReason}`),
        requirements.length
          ? field("requirements", "Requisitos y restricciones", requirements.join(" · "))
          : field("requirements", "Requisitos y restricciones", "Sin restricciones declaradas", "na")
      ]
    };
  }

  function describeConsumable(actor, resolved) {
    const configuration = safe(() => engine.getConsumableConfiguration(resolved.item), null);
    const allowed = safe(() => engine.canUserUseConsumable(actor, user ?? globalThis.game?.user), false) === true;
    const valid = configuration?.valid === true;
    const reason = !allowed
      ? "El usuario no posee OWNER sobre el personaje."
      : configuration?.errors?.join(" ") || "Consumible no válido.";
    const effect = configuration?.effect ?? {};
    const available = valid && allowed;
    return {
      available,
      unavailableReason: available ? null : reason,
      fields: [
        field("effect", "Efecto", `${text(effect.operation)} ${effect.amount ?? ""} ${text(effect.resource).toUpperCase()}`.replace(/\s+/g, " ").trim()),
        field("quantity", "Cantidad", configuration?.quantity ?? "—"),
        field("availability", "Disponibilidad", available ? "Disponible" : `No disponible: ${reason}`)
      ]
    };
  }

  function availabilityDetail(allowed, reason, extra = []) {
    const humanReason = reason ?? "Acción no disponible.";
    return {
      available: allowed,
      unavailableReason: allowed ? null : humanReason,
      fields: [...extra, field("availability", "Disponibilidad", allowed ? "Disponible" : `No disponible: ${humanReason}`)]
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
        fields: [field("dharma", "Dharma disponible", dharma ?? "—")]
      };
    }
    if (utility === ACTION_HUD_UTILITIES.END_TURN) {
      const context = safe(() => engine.getTurnContext(), {}) ?? {};
      if (!context.combat) return availabilityDetail(false, "No hay un combate activo.");
      return isActorActiveTurn(actor, context)
        ? availabilityDetail(true, null)
        : availabilityDetail(false, `No es el turno activo de ${actor?.name ?? "este personaje"}.`);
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
    if (resolved.status !== "ready" && resolved.status !== "inert") {
      detail = { available: false, unavailableReason: resolved.reason, fields: [field("availability", "Disponibilidad", resolved.reason, "na")] };
    } else if (resolved.category === "attribute") {
      const attribute = resolved.descriptor.attribute;
      const value = actor?.system?.atributos?.[attribute];
      const guard = safe(() => engine.getActionGuard(actor), null);
      const available = guard?.allowed === true;
      const reason = guard?.reason ?? "Acción no disponible.";
      detail = {
        available,
        unavailableReason: available ? null : reason,
        fields: [
          field("value", "Valor", value ?? "—"),
          field("formula", "Fórmula", attributeSheetDharmaFormula(actor, attribute)),
          field("dharma", "Dharma", "Admite Quemar Dharma"),
          field("availability", "Disponibilidad", available ? "Disponible" : `No disponible: ${reason}`)
        ]
      };
    } else if (resolved.category === "utility") {
      detail = describeUtility(actor, resolved);
    } else if (resolved.category === "consumable") {
      detail = describeConsumable(actor, resolved);
    } else {
      detail = describeCompetency(actor, resolved);
    }
    const descriptionText = resolved.utility?.description ?? text(resolved.item?.system?.descripcion);
    const fields = [
      ...detail.fields,
      descriptionText
        ? field("description", "Descripción", descriptionText)
        : field("description", "Descripción", "Sin descripción", "na")
    ];
    return Object.freeze({ ...base, available: detail.available, unavailableReason: detail.unavailableReason, fields: Object.freeze(fields) });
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
      groups.get("utility").push({ label: definition.label, img: definition.img, descriptor: { kind: "utility", utility } });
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
