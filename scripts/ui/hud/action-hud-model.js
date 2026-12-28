// MT Action HUD (HUD-01): modelo puro de bancos y ranuras.
// No conoce Foundry ni el motor: solo valida, normaliza y transforma la configuración.
// (Los textos pasan por action-hud-i18n.js, que funciona sin Foundry.)
import { FX_ATRIBUTOS } from "../../constants/attribute-fx.js";
import {
  ACTION_HUD_BANK_COUNT,
  ACTION_HUD_BANK_LABEL_MAX,
  ACTION_HUD_CONFIG_VERSION,
  ACTION_HUD_DRAG_TYPES,
  ACTION_HUD_SLOT_COUNT,
  ACTION_HUD_SLOT_KINDS,
  ACTION_HUD_THEME_OVERRIDES,
  ACTION_HUD_UTILITIES
} from "./action-hud-constants.js";
import { hudFormat, hudLocalize } from "./action-hud-i18n.js";

// Constantes centralizadas en action-hud-constants.js (HUD-F03); se reexportan para no romper imports.
export {
  ACTION_HUD_CONFIG_VERSION,
  ACTION_HUD_BANK_COUNT,
  ACTION_HUD_SLOT_COUNT,
  ACTION_HUD_BANK_LABEL_MAX,
  ACTION_HUD_SLOT_KINDS,
  ACTION_HUD_UTILITIES,
  ACTION_HUD_THEME_OVERRIDES,
  ACTION_HUD_DRAG_TYPES
};

export const ACTION_HUD_ATTRIBUTES = Object.freeze(Object.keys(FX_ATRIBUTOS));

const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidDocumentId(value) {
  return typeof value === "string" && DOCUMENT_ID_PATTERN.test(value);
}

export function defaultBankLabel(index) {
  return hudFormat("MTROL.ActionHud.UI.DefaultBank", { number: index + 1 });
}

// AST-05 (Astrolabio Fase 2): rótulo por defecto del banco según su índice, resuelto en presentación
// (pestañas Combate / Competencias / Utilidades). Nunca se persiste: un banco sin rótulo explícito
// guarda `label: null`.
const BANK_TAB_LABEL_KEYS = Object.freeze([
  "MTROL.ActionHud.UI.TabCombat",
  "MTROL.ActionHud.UI.TabCompetencies",
  "MTROL.ActionHud.UI.TabUtilities"
]);

export function defaultBankTabLabel(index) {
  const key = BANK_TAB_LABEL_KEYS[index];
  return key ? hudLocalize(key) : defaultBankLabel(index);
}

/** Rótulo visible: el explícito (`labelSource:"custom"`) tal cual, o el default por índice. */
export function bankDisplayLabel(bank, index) {
  return bank?.labelSource === "custom" ? bank.label : defaultBankTabLabel(index);
}

export function normalizeSlotDescriptor(raw) {
  if (!raw || typeof raw !== "object") return null;
  switch (raw.kind) {
    case ACTION_HUD_SLOT_KINDS.ITEM:
      return isValidDocumentId(raw.itemId) ? Object.freeze({ kind: raw.kind, itemId: raw.itemId }) : null;
    case ACTION_HUD_SLOT_KINDS.ATTRIBUTE:
      return ACTION_HUD_ATTRIBUTES.includes(raw.attribute)
        ? Object.freeze({ kind: raw.kind, attribute: raw.attribute })
        : null;
    case ACTION_HUD_SLOT_KINDS.UTILITY:
      return Object.values(ACTION_HUD_UTILITIES).includes(raw.utility)
        ? Object.freeze({ kind: raw.kind, utility: raw.utility })
        : null;
    default:
      return null;
  }
}

function explicitBankLabel(value) {
  return typeof value === "string" ? value.trim().slice(0, ACTION_HUD_BANK_LABEL_MAX) : "";
}

// AST-05: `labelSource` distingue un rótulo explícito ("custom", se preserva siempre, incluso
// «Banco N» histórico o igual al default) de la ausencia ("default"). `label` conserva el valor
// legado «Banco N» para la ausencia por compatibilidad con HUD-01; la vista usa bankDisplayLabel.
function normalizeBank(raw, index) {
  const slots = Array.isArray(raw?.slots) ? raw.slots : [];
  // Idempotente: un banco ya normalizado con `labelSource:"default"` conserva la ausencia
  // (su `label` es el valor legado «Banco N», no una elección del usuario).
  const explicit = raw?.labelSource === "default" ? "" : explicitBankLabel(raw?.label);
  return Object.freeze({
    label: explicit || defaultBankLabel(index),
    labelSource: explicit ? "custom" : "default",
    slots: Object.freeze(Array.from({ length: ACTION_HUD_SLOT_COUNT }, (_, slot) => normalizeSlotDescriptor(slots[slot])))
  });
}

function isBankIndex(value) {
  return Number.isInteger(value) && value >= 0 && value < ACTION_HUD_BANK_COUNT;
}

function isSlotIndex(value) {
  return Number.isInteger(value) && value >= 0 && value < ACTION_HUD_SLOT_COUNT;
}

export function normalizeActionHudConfig(raw) {
  const banks = Array.isArray(raw?.banks) ? raw.banks : [];
  return Object.freeze({
    version: ACTION_HUD_CONFIG_VERSION,
    activeBank: isBankIndex(raw?.activeBank) ? raw.activeBank : 0,
    theme: ACTION_HUD_THEME_OVERRIDES.includes(raw?.theme) ? raw.theme : "auto",
    banks: Object.freeze(Array.from({ length: ACTION_HUD_BANK_COUNT }, (_, index) => normalizeBank(banks[index], index)))
  });
}

export function createDefaultActionHudConfig() {
  return normalizeActionHudConfig(null);
}

function toPlain(config) {
  const normalized = normalizeActionHudConfig(config);
  return {
    version: normalized.version,
    activeBank: normalized.activeBank,
    theme: normalized.theme,
    banks: normalized.banks.map(bank => ({ label: persistedBankLabel(bank), slots: [...bank.slots] }))
  };
}

/** AST-05: valor persistible del rótulo (`null` para el default). */
export function persistedBankLabel(bank) {
  return bank?.labelSource === "custom" ? bank.label : null;
}

function assertPosition(bank, index) {
  if (!isBankIndex(bank)) throw new RangeError(hudFormat("MTROL.ActionHud.Error.InvalidBank", { bank }));
  if (index !== undefined && !isSlotIndex(index)) throw new RangeError(hudFormat("MTROL.ActionHud.Error.InvalidSlot", { slot: index }));
}

export function setSlot(config, bank, index, descriptor) {
  assertPosition(bank, index);
  const normalized = normalizeSlotDescriptor(descriptor);
  if (!normalized) throw new TypeError(hudLocalize("MTROL.ActionHud.Error.UnsupportedAction"));
  const next = toPlain(config);
  next.banks[bank].slots[index] = normalized;
  return normalizeActionHudConfig(next);
}

export function clearSlot(config, bank, index) {
  assertPosition(bank, index);
  const next = toPlain(config);
  next.banks[bank].slots[index] = null;
  return normalizeActionHudConfig(next);
}

/** Vacía las diez ranuras de un banco. El nombre del banco y los otros dos bancos no cambian. */
export function clearBank(config, bank) {
  assertPosition(bank);
  const next = toPlain(config);
  next.banks[bank].slots = next.banks[bank].slots.map(() => null);
  return normalizeActionHudConfig(next);
}

export function moveSlot(config, from, to) {
  assertPosition(from?.bank, from?.index);
  assertPosition(to?.bank, to?.index);
  const next = toPlain(config);
  const source = next.banks[from.bank].slots[from.index];
  next.banks[from.bank].slots[from.index] = next.banks[to.bank].slots[to.index];
  next.banks[to.bank].slots[to.index] = source;
  return normalizeActionHudConfig(next);
}

export function setActiveBank(config, bank) {
  assertPosition(bank);
  return normalizeActionHudConfig({ ...toPlain(config), activeBank: bank });
}

export function cycleBank(config, delta) {
  const current = normalizeActionHudConfig(config).activeBank;
  const step = Math.sign(Number(delta) || 0);
  const bank = (current + step + ACTION_HUD_BANK_COUNT) % ACTION_HUD_BANK_COUNT;
  return setActiveBank(config, bank);
}

export function renameBank(config, bank, label) {
  assertPosition(bank);
  const next = toPlain(config);
  next.banks[bank].label = label;
  return normalizeActionHudConfig(next);
}

/** AST-05: «Restablecer nombre». Solo vuelve el rótulo a `null`; no toca ranuras ni tema. */
export function resetBankLabel(config, bank) {
  assertPosition(bank);
  const next = toPlain(config);
  next.banks[bank].label = null;
  return normalizeActionHudConfig(next);
}

export function setThemeOverride(config, theme) {
  return normalizeActionHudConfig({ ...toPlain(config), theme });
}

export function slotIndexFromKeyNumber(number) {
  return Number.isInteger(number) && number >= 1 && number <= ACTION_HUD_SLOT_COUNT ? number - 1 : null;
}

export function keyLabelForSlot(index) {
  return index === ACTION_HUD_SLOT_COUNT - 1 ? "0" : String(index + 1);
}

export function parseHudDropData(text) {
  let data;
  try {
    data = JSON.parse(String(text ?? ""));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  if (data.type === ACTION_HUD_DRAG_TYPES.ACTION) {
    const descriptor = normalizeSlotDescriptor(data.descriptor);
    return descriptor ? { type: "action", descriptor } : null;
  }
  if (data.type === ACTION_HUD_DRAG_TYPES.SLOT) {
    return isBankIndex(data.bank) && isSlotIndex(data.index)
      ? { type: "slot", bank: data.bank, index: data.index }
      : null;
  }
  if (data.type === "Item") return { type: "item", data };
  return null;
}

export function slotLockKey(actorUuid, bank, index) {
  return `${actorUuid}:${bank}:${index}`;
}
