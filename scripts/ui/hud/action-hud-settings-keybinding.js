// HUD Astrolabio · Fase 3C · T28e (A-R2-04): atajo «Ajustes del HUD», reasignable y SIN combinación por
// defecto. Va en su propio módulo para no alterar el registro HUD-01 de los 16 atajos con default
// (action-hud-keybindings.js, congelado por T10). Mismo guard de escritura y prioridad contextual.
import { ACTION_HUD_SETTINGS_KEYBINDING, ACTION_HUD_SYSTEM_ID } from "./action-hud-constants.js";
import { isHudKeyRepeat, isHudTypingContext } from "./action-hud-key-guard.js";
import { resolveActionHudKeybindingPrecedence } from "./action-hud-keybindings.js";

export function registerActionHudSettingsKeybinding(keybindings, handlers, {
  systemId = ACTION_HUD_SYSTEM_ID,
  precedence = resolveActionHudKeybindingPrecedence()
} = {}) {
  keybindings.register(systemId, ACTION_HUD_SETTINGS_KEYBINDING, {
    name: "MTROL.ActionHud.Keybinding.Settings",
    hint: "MTROL.ActionHud.Keybinding.Hint",
    editable: [],
    restricted: false,
    repeat: false,
    precedence,
    onDown: context => {
      if (isHudTypingContext(context, { activeElement: globalThis.document?.activeElement ?? null })) return false;
      return handlers?.toggleSettings?.({ repeat: isHudKeyRepeat(context) }) === true;
    }
  });
}
