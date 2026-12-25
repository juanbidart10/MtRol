// HUD Astrolabio · Fase 3D · T31j (UAT en Foundry, 2026-12-25): Escape explícito limpia la evidencia de una
// invalidación de Dharma. Va en su propio módulo (action-hud-keybindings.js está congelado por T10) y usa el
// registro de atajos de Foundry, no un keydown global (T15f/T16). Nunca consume la tecla: devuelve false para
// que el Escape del núcleo (cerrar ventanas, deseleccionar) siga funcionando igual.
import { ACTION_HUD_SYSTEM_ID } from "./action-hud-constants.js";

export const ACTION_HUD_DHARMA_ESCAPE_KEYBINDING = "actionHudDharmaClear";

export function registerActionHudDharmaEscapeKeybinding(keybindings, handlers, { systemId = ACTION_HUD_SYSTEM_ID } = {}) {
  keybindings.register(systemId, ACTION_HUD_DHARMA_ESCAPE_KEYBINDING, {
    name: "MTROL.ActionHud.Keybinding.DharmaClear",
    hint: "MTROL.ActionHud.Keybinding.DharmaClearHint",
    editable: [{ key: "Escape" }],
    restricted: false,
    repeat: false,
    onDown: () => {
      try { handlers?.clearDharmaEvidence?.(); } catch { /* sin efecto sobre el núcleo */ }
      return false;
    }
  });
}
