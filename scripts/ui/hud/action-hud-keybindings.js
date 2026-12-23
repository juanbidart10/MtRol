// MT Action HUD (HUD-01): atajos registrados con la API de keybindings de Foundry.
// Todos son editables desde "Configurar controles". Los handlers devuelven true solo si
// consumen la tecla (contexto del HUD aplicable), para no bloquear las acciones del núcleo.
// R4: guard de escritura (nunca actúa ni consume con foco en un campo de texto) y repetición.
import {
  ACTION_HUD_BANK_COUNT,
  ACTION_HUD_CORE_KEYBINDING_CONFLICTS,
  ACTION_HUD_DEFAULT_KEYBINDINGS,
  ACTION_HUD_KEYBINDING_NAMES,
  ACTION_HUD_KEYBINDING_PRECEDENCE,
  ACTION_HUD_KEYBINDINGS,
  ACTION_HUD_SYSTEM_ID
} from "./action-hud-constants.js";
import { isHudKeyRepeat, isHudTypingContext } from "./action-hud-key-guard.js";

// Constantes centralizadas en action-hud-constants.js (HUD-F03); se reexportan para no romper imports.
export { ACTION_HUD_KEYBINDING_NAMES, ACTION_HUD_CORE_KEYBINDING_CONFLICTS };

// Claves literales (una por atajo) para que el test de i18n las encuentre; Foundry localiza name/hint.
const SLOT_NAME_KEYS = Object.freeze([
  "MTROL.ActionHud.Keybinding.Slot1", "MTROL.ActionHud.Keybinding.Slot2", "MTROL.ActionHud.Keybinding.Slot3",
  "MTROL.ActionHud.Keybinding.Slot4", "MTROL.ActionHud.Keybinding.Slot5", "MTROL.ActionHud.Keybinding.Slot6",
  "MTROL.ActionHud.Keybinding.Slot7", "MTROL.ActionHud.Keybinding.Slot8", "MTROL.ActionHud.Keybinding.Slot9",
  "MTROL.ActionHud.Keybinding.Slot10"
]);
const BANK_NAME_KEYS = Object.freeze(["MTROL.ActionHud.Keybinding.Bank1", "MTROL.ActionHud.Keybinding.Bank2", "MTROL.ActionHud.Keybinding.Bank3"]);
const HINT_KEY = "MTROL.ActionHud.Keybinding.Hint";

const cloneBindings = name => ACTION_HUD_DEFAULT_KEYBINDINGS[name].map(binding => ({ key: binding.key, modifiers: [...binding.modifiers] }));

// Valor numérico de CONST.KEYBINDING_PRECEDENCE.PRIORITY; sin CONST devuelve undefined y Foundry
// aplica su precedencia por defecto.
export function resolveActionHudKeybindingPrecedence(foundryConst = globalThis.CONST) {
  return foundryConst?.KEYBINDING_PRECEDENCE?.[ACTION_HUD_KEYBINDING_PRECEDENCE];
}

// Puente entre los atajos y el controlador (usado por hud.js). Sin controlador no consume.
// Cada handler recibe { repeat } para que el controlador decida si absorbe la repetición.
export function createActionHudKeyHandlers(getController) {
  const call = (method, ...args) => {
    const controller = getController?.() ?? null;
    return typeof controller?.[method] === "function" ? controller[method](...args) === true : false;
  };
  return Object.freeze({
    activateSlot: (index, options = {}) => call("handleSlotKey", index, options),
    selectBank: (index, options = {}) => call("handleBankKey", index, options),
    cycleBank: (delta, options = {}) => call("handleCycleKey", delta, options),
    toggle: (options = {}) => call("handleToggleKey", options)
  });
}

export function registerActionHudKeybindings(keybindings, handlers, {
  systemId = ACTION_HUD_SYSTEM_ID,
  precedence = resolveActionHudKeybindingPrecedence()
} = {}) {
  // Conflictos con el núcleo (HUD-F07, ACTION_HUD_CORE_KEYBINDING_CONFLICTS): 1–0 = «Activate Hotbar
  // Slot», Alt+1/2/3 = «Swap to Hotbar Page by Number», [ ] = «Send Canvas Objects to the Back/Front».
  // Prioridad contextual (R4): PRIORITY da al HUD la primera mirada; devuelve true (consume) solo si su
  // contexto aplica. false = no consumido, y Foundry sigue con los demás atajos de la misma tecla.
  // Escribiendo en un campo de texto nunca actúa ni consume (el carácter se escribe normalmente).
  // `repeat: false`: Foundry no llama a onDown por repetición; el guard lo repite por si acaso.
  const register = (name, label, onDown) => keybindings.register(systemId, name, {
    name: label,
    hint: HINT_KEY,
    editable: cloneBindings(name),
    restricted: false,
    repeat: false,
    precedence,
    onDown: context => {
      if (isHudTypingContext(context, { activeElement: globalThis.document?.activeElement ?? null })) return false;
      return onDown({ repeat: isHudKeyRepeat(context) }) === true;
    }
  });

  ACTION_HUD_KEYBINDINGS.SLOTS.forEach((name, index) => register(name, SLOT_NAME_KEYS[index], options => handlers.activateSlot(index, options)));
  for (let index = 0; index < ACTION_HUD_BANK_COUNT; index += 1) {
    register(ACTION_HUD_KEYBINDINGS.BANKS[index], BANK_NAME_KEYS[index], options => handlers.selectBank(index, options));
  }
  register(ACTION_HUD_KEYBINDINGS.PREV_BANK, "MTROL.ActionHud.Keybinding.PrevBank", options => handlers.cycleBank(-1, options));
  register(ACTION_HUD_KEYBINDINGS.NEXT_BANK, "MTROL.ActionHud.Keybinding.NextBank", options => handlers.cycleBank(1, options));
  register(ACTION_HUD_KEYBINDINGS.TOGGLE, "MTROL.ActionHud.Keybinding.Toggle", options => handlers.toggle(options));
}
