// MT Action HUD (HUD-01): atajos registrados con la API de keybindings de Foundry.
// Todos son editables desde "Configurar controles". Los handlers devuelven true solo si
// consumen la tecla (HUD activo con actor), para no bloquear las macros del núcleo.
import { ACTION_HUD_BANK_COUNT, ACTION_HUD_SLOT_COUNT } from "./action-hud-model.js";

const SLOT_CODES = Object.freeze(["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0"]);

export const ACTION_HUD_KEYBINDING_NAMES = Object.freeze([
  ...Array.from({ length: ACTION_HUD_SLOT_COUNT }, (_, index) => `actionHudSlot${index + 1}`),
  ...Array.from({ length: ACTION_HUD_BANK_COUNT }, (_, index) => `actionHudBank${index + 1}`),
  "actionHudPrevBank",
  "actionHudNextBank",
  "actionHudToggle"
]);

export function registerActionHudKeybindings(keybindings, handlers, {
  systemId = "mtrol",
  precedence = globalThis.CONST?.KEYBINDING_PRECEDENCE?.PRIORITY
} = {}) {
  // Conflictos conocidos con el núcleo (documentados en el brief, DEC-07): 1–0 comparten tecla con
  // las macros de la hotbar y Alt+1/2/3 pueden coincidir con el cambio de página de macros. Con el
  // HUD activo y un personaje propio el HUD tiene prioridad; si no, la tecla pasa al núcleo.
  const register = (name, label, editable, onDown) => keybindings.register(systemId, name, {
    name: label,
    hint: "Atajo del MT Action HUD de MtRol. Solo actúa con el HUD visible y un personaje propio; reasignable en Configurar controles.",
    editable,
    restricted: false,
    precedence,
    onDown: context => onDown(context) === true
  });

  SLOT_CODES.forEach((key, index) => register(
    `actionHudSlot${index + 1}`,
    `MT Action HUD | Ranura ${index === 9 ? 0 : index + 1}`,
    [{ key, modifiers: [] }],
    context => handlers.activateSlot(index, context)
  ));

  for (let index = 0; index < ACTION_HUD_BANK_COUNT; index += 1) {
    register(
      `actionHudBank${index + 1}`,
      `MT Action HUD | Banco ${index + 1}`,
      [{ key: `Digit${index + 1}`, modifiers: ["Alt"] }],
      () => handlers.selectBank(index)
    );
  }

  register("actionHudPrevBank", "MT Action HUD | Banco anterior", [{ key: "BracketLeft", modifiers: [] }], () => handlers.cycleBank(-1));
  register("actionHudNextBank", "MT Action HUD | Banco siguiente", [{ key: "BracketRight", modifiers: [] }], () => handlers.cycleBank(1));
  register("actionHudToggle", "MT Action HUD | Mostrar u ocultar", [{ key: "KeyH", modifiers: ["Alt"] }], () => handlers.toggle());
}
