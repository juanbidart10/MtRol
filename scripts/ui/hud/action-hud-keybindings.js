// MT Action HUD (HUD-01): atajos registrados con la API de keybindings de Foundry.
// Todos son editables desde "Configurar controles". Los handlers devuelven true solo si
// consumen la tecla (HUD activo con actor), para no bloquear las macros del núcleo.
import {
  ACTION_HUD_BANK_COUNT,
  ACTION_HUD_CORE_KEYBINDING_CONFLICTS,
  ACTION_HUD_DEFAULT_KEYBINDINGS,
  ACTION_HUD_KEYBINDING_NAMES,
  ACTION_HUD_KEYBINDINGS,
  ACTION_HUD_SYSTEM_ID
} from "./action-hud-constants.js";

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

export function registerActionHudKeybindings(keybindings, handlers, {
  systemId = ACTION_HUD_SYSTEM_ID,
  precedence = globalThis.CONST?.KEYBINDING_PRECEDENCE?.PRIORITY
} = {}) {
  // Conflictos con el núcleo (HUD-F07, ACTION_HUD_CORE_KEYBINDING_CONFLICTS): 1–0 = «Activate Hotbar
  // Slot», Alt+1/2/3 = «Swap to Hotbar Page by Number», [ ] = «Send Canvas Objects to the Back/Front».
  // Con el HUD activo y un personaje propio el HUD tiene prioridad; si no, la tecla pasa al núcleo.
  const register = (name, label, onDown) => keybindings.register(systemId, name, {
    name: label,
    hint: HINT_KEY,
    editable: cloneBindings(name),
    restricted: false,
    precedence,
    onDown: context => onDown(context) === true
  });

  ACTION_HUD_KEYBINDINGS.SLOTS.forEach((name, index) => register(name, SLOT_NAME_KEYS[index], context => handlers.activateSlot(index, context)));
  for (let index = 0; index < ACTION_HUD_BANK_COUNT; index += 1) {
    register(ACTION_HUD_KEYBINDINGS.BANKS[index], BANK_NAME_KEYS[index], () => handlers.selectBank(index));
  }
  register(ACTION_HUD_KEYBINDINGS.PREV_BANK, "MTROL.ActionHud.Keybinding.PrevBank", () => handlers.cycleBank(-1));
  register(ACTION_HUD_KEYBINDINGS.NEXT_BANK, "MTROL.ActionHud.Keybinding.NextBank", () => handlers.cycleBank(1));
  register(ACTION_HUD_KEYBINDINGS.TOGGLE, "MTROL.ActionHud.Keybinding.Toggle", () => handlers.toggle());
}
