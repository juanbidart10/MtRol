// MT Action HUD (HUD-01): constantes del HUD en un solo lugar (HUD-F03).
// Los módulos del HUD las importan de aquí y las reexportan con sus nombres históricos.
// Las constantes canónicas del sistema (scripts/constants/*.js vacíos) siguen fuera de alcance.
import { MTROL_CLASS_DOMAINS } from "../../actors/class-registry.js";

export const ACTION_HUD_SYSTEM_ID = "mtrol";
export const ACTION_HUD_I18N_PREFIX = "MTROL.ActionHud";

// Modelo de bancos y ranuras.
export const ACTION_HUD_CONFIG_VERSION = 1;
export const ACTION_HUD_BANK_COUNT = 3;
export const ACTION_HUD_SLOT_COUNT = 10;
export const ACTION_HUD_BANK_LABEL_MAX = 24;

export const ACTION_HUD_SLOT_KINDS = Object.freeze({
  ITEM: "item",
  ATTRIBUTE: "attribute",
  UTILITY: "utility"
});

export const ACTION_HUD_UTILITIES = Object.freeze({
  PREPARE_TURN: "prepare-turn",
  BURN_DHARMA: "burn-dharma",
  END_TURN: "end-turn"
});

export const ACTION_HUD_DRAG_TYPES = Object.freeze({
  ACTION: "MtrolHudAction",
  SLOT: "MtrolHudSlot"
});

// Persistencia: flag del User actual `flags.mtrol.actionHud.actors.<actorId>` y settings user/client.
export const ACTION_HUD_FLAG_SCOPE = ACTION_HUD_SYSTEM_ID;
export const ACTION_HUD_FLAG_KEY = "actionHud";
export const ACTION_HUD_SETTING_NAMESPACE = ACTION_HUD_SYSTEM_ID;
export const ACTION_HUD_SETTINGS = Object.freeze({
  ENABLED: "actionHudEnabled",
  POSITION: "actionHudPosition"
});

// Temas.
export const ACTION_HUD_THEMES = Object.freeze({
  PHYSICAL: "physical",
  MAGICAL: "magical",
  HYBRID: "hybrid",
  NEUTRAL: "neutral"
});
export const ACTION_HUD_THEME_OVERRIDES = Object.freeze(["auto", ACTION_HUD_THEMES.PHYSICAL, ACTION_HUD_THEMES.MAGICAL, ACTION_HUD_THEMES.HYBRID]);
export const ACTION_HUD_THEME_BY_DOMAIN = Object.freeze({
  [MTROL_CLASS_DOMAINS.PHYSICAL]: ACTION_HUD_THEMES.PHYSICAL,
  [MTROL_CLASS_DOMAINS.MAGICAL]: ACTION_HUD_THEMES.MAGICAL,
  [MTROL_CLASS_DOMAINS.HYBRID]: ACTION_HUD_THEMES.HYBRID
});

// Atajos (DEC-07): ids estables y combinación por defecto (una sola `editable`, reasignable).
const SLOT_KEY_CODES = Object.freeze(["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0"]);

export const ACTION_HUD_KEYBINDINGS = Object.freeze({
  SLOTS: Object.freeze(Array.from({ length: ACTION_HUD_SLOT_COUNT }, (_, index) => `actionHudSlot${index + 1}`)),
  BANKS: Object.freeze(Array.from({ length: ACTION_HUD_BANK_COUNT }, (_, index) => `actionHudBank${index + 1}`)),
  PREV_BANK: "actionHudPrevBank",
  NEXT_BANK: "actionHudNextBank",
  TOGGLE: "actionHudToggle"
});
// T28e (A-R2-04): «Ajustes del HUD», reasignable y SIN combinación por defecto. Se registra aparte de los 16
// atajos con default (ACTION_HUD_KEYBINDING_NAMES), que conservan su contrato HUD-01.
export const ACTION_HUD_SETTINGS_KEYBINDING = "actionHudSettings";

export const ACTION_HUD_KEYBINDING_NAMES = Object.freeze([
  ...ACTION_HUD_KEYBINDINGS.SLOTS,
  ...ACTION_HUD_KEYBINDINGS.BANKS,
  ACTION_HUD_KEYBINDINGS.PREV_BANK,
  ACTION_HUD_KEYBINDINGS.NEXT_BANK,
  ACTION_HUD_KEYBINDINGS.TOGGLE
]);

const binding = (key, modifiers = []) => Object.freeze([Object.freeze({ key, modifiers: Object.freeze([...modifiers]) })]);

export const ACTION_HUD_DEFAULT_KEYBINDINGS = Object.freeze({
  ...Object.fromEntries(ACTION_HUD_KEYBINDINGS.SLOTS.map((name, index) => [name, binding(SLOT_KEY_CODES[index])])),
  ...Object.fromEntries(ACTION_HUD_KEYBINDINGS.BANKS.map((name, index) => [name, binding(`Digit${index + 1}`, ["Alt"])])),
  [ACTION_HUD_KEYBINDINGS.PREV_BANK]: binding("BracketLeft"),
  [ACTION_HUD_KEYBINDINGS.NEXT_BANK]: binding("BracketRight"),
  [ACTION_HUD_KEYBINDINGS.TOGGLE]: binding("KeyH", ["Alt"])
});

// R4 (decisión de Dirección 2026-12-19): se conservan las combinaciones por defecto aunque coincidan
// con el núcleo. Nombre de la precedencia de Foundry (CONST.KEYBINDING_PRECEDENCE.<nombre>): PRIORITY
// corre en el primer grupo, así el HUD mira la tecla antes que el núcleo y devuelve false (no consume)
// cuando su contexto no aplica, para que la acción del núcleo con la misma tecla se ejecute.
export const ACTION_HUD_KEYBINDING_PRECEDENCE = "PRIORITY";

// HUD-F07: atajos por defecto del núcleo de Foundry que comparten tecla con el HUD.
// Fuente: tabla oficial de controles de Foundry VTT (https://foundryvtt.com/article/controls),
// grupo "General Game Controls" y "Canvas Layer Controls". El código fuente del núcleo no está en el
// repo: los nombres de acción son los de esa tabla, no ids verificados. Alt+H no figura en la tabla.
// Resolución (R4): el HUD registra con precedencia PRIORITY y solo consume la tecla si su contexto
// aplica: HUD activado y renderizado, personaje propio y, en 1–0, ranura asignada; nunca mientras se
// escribe ni por repetición. Si no aplica, la tecla llega al núcleo. Todo atajo es reasignable.
const CORE_CONTROLS_SOURCE = "https://foundryvtt.com/article/controls";
const conflict = (hudAction, keys, coreAction, group) => Object.freeze({ hudAction, keys, coreAction, group, source: CORE_CONTROLS_SOURCE });

export const ACTION_HUD_CORE_KEYBINDING_CONFLICTS = Object.freeze([
  ...ACTION_HUD_KEYBINDINGS.SLOTS.map((name, index) => conflict(name, SLOT_KEY_CODES[index], "Activate Hotbar Slot", "General Game Controls")),
  ...ACTION_HUD_KEYBINDINGS.BANKS.map((name, index) => conflict(name, `Alt+Digit${index + 1}`, "Swap to Hotbar Page by Number", "General Game Controls")),
  conflict(ACTION_HUD_KEYBINDINGS.PREV_BANK, "BracketLeft", "Send Canvas Objects to the Back", "Canvas Layer Controls"),
  conflict(ACTION_HUD_KEYBINDINGS.NEXT_BANK, "BracketRight", "Send Canvas Objects to the Front", "Canvas Layer Controls")
]);
