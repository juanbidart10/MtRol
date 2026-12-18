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
export const ACTION_HUD_ATTRIBUTE_PENDING_REASON =
  "Tirada de atributo desde el HUD pendiente de decisión de Dirección (ATTR-INTERACTION-01).";

const COMBAT_CATEGORIES = Object.freeze(["basico", "combate", "contraataque"]);
const UTILITY_DEFINITIONS = Object.freeze({
  [ACTION_HUD_UTILITIES.PREPARE_TURN]: Object.freeze({
    label: "Preparar",
    img: "icons/svg/clockwork.svg",
    method: "_onPrepareTurn",
    description: "Pasa a En preparación. Misma acción que el botón Preparar de la hoja."
  })
});
const METHOD_BY_CATEGORY = Object.freeze({
  attack: "_onCompetenciaRoll",
  special: "_onCompetenciaRoll",
  spell: "_onCompetenciaRoll",
  competency: "_onCompetenciaRoll",
  consumable: "_onUseConsumable"
});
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

// Evento mínimo con la forma que leen los handlers de la hoja (currentTarget.dataset/closest).
// No hay control de Dharma asociado: el HUD no prepara Dharma en R1.
export function createSyntheticControlEvent(dataset = {}, { shiftKey = false } = {}) {
  const control = {
    dataset: { ...dataset },
    disabled: false,
    isConnected: false,
    closest(selector) {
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
      return {
        descriptor, status: "inert", category: "attribute", typeLabel: ACTION_HUD_CATEGORIES.attribute,
        label: attributeLabel(descriptor.attribute), img: "icons/svg/d20-grey.svg",
        reason: ACTION_HUD_ATTRIBUTE_PENDING_REASON
      };
    }
    if (descriptor.kind === ACTION_HUD_SLOT_KINDS.UTILITY) {
      const utility = UTILITY_DEFINITIONS[descriptor.utility];
      return {
        descriptor, status: "ready", category: "utility", typeLabel: ACTION_HUD_CATEGORIES.utility,
        label: utility.label, img: utility.img, method: utility.method, utility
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

  async function activate(actor, rawDescriptor, { shiftKey = false, lockKey = null } = {}) {
    if (!actor || actor.isOwner !== true) {
      warn("No controlás a este personaje.");
      return false;
    }
    const resolved = resolveSlot(actor, rawDescriptor);
    if (resolved.status !== "ready") {
      if (resolved.status !== "empty") warn(resolved.reason);
      return false;
    }
    const sheet = safe(() => engine.getSheet(actor));
    if (typeof sheet?.[resolved.method] !== "function") {
      warn("La hoja de este personaje no expone esta acción.");
      return false;
    }
    if (lockKey && locks.has(lockKey)) return false;
    if (lockKey) locks.add(lockKey);

    const dataset = {};
    if (resolved.item) dataset.itemId = resolved.item.id;
    if (resolved.category === "special") {
      const special = safe(() => engine.findSpecialAbilitySlotForItem(actor, resolved.item));
      if (special?.slot) dataset.specialSlot = String(special.slot);
    }
    try {
      return await sheet[resolved.method](createSyntheticControlEvent(dataset, { shiftKey }));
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
      const value = actor?.system?.atributos?.[resolved.descriptor.attribute];
      detail = {
        available: false,
        unavailableReason: resolved.reason,
        fields: [
          field("value", "Valor", value ?? "—"),
          field("availability", "Disponibilidad", resolved.reason, "pending")
        ]
      };
    } else if (resolved.category === "utility") {
      const guard = safe(() => engine.getPrepareGuard(actor), null);
      const available = guard?.allowed === true;
      detail = {
        available,
        unavailableReason: available ? null : guard?.reason ?? "Acción no disponible.",
        fields: [field("availability", "Disponibilidad", available ? "Disponible" : `No disponible: ${guard?.reason ?? "Acción no disponible."}`)]
      };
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
      groups.get("attribute").push({ label: attributeLabel(attribute), img: "icons/svg/d20-grey.svg", descriptor: { kind: "attribute", attribute }, inert: true });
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

  return Object.freeze({ resolveSlot, activate, describe, listPaletteEntries, descriptorFromDrop });
}
