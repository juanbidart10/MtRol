// HUD Astrolabio · Fase 3C (AST-02): atajos EFECTIVOS leídos de `game.keybindings` (v14 ClientKeybindings),
// no de los defaults. Funciones puras: formato de placa (T13) y clasificación de conflictos (T15b–e).
import { ACTION_HUD_CORE_KEYBINDING_CONFLICTS, ACTION_HUD_SYSTEM_ID } from "./action-hud-constants.js";

const MODIFIER_ORDER = Object.freeze(["Control", "Alt", "Shift", "Meta"]);
const KEY_DISPLAY = Object.freeze({
  BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Backquote: "`", Semicolon: ";", Quote: "'",
  Comma: ",", Period: ".", Slash: "/", Backslash: "\\"
});

const validBinding = binding => typeof binding?.key === "string" && binding.key.length > 0;
const sortedModifiers = modifiers => [...new Set(Array.isArray(modifiers) ? modifiers : [])]
  .sort((a, b) => (MODIFIER_ORDER.indexOf(a) + 1 || 99) - (MODIFIER_ORDER.indexOf(b) + 1 || 99));

/** Firma canónica de un binding: modificadores en orden fijo + código de tecla (`Alt+Digit1`). */
export function actionHudBindingSignature(binding) {
  if (!validBinding(binding)) return "";
  return [...sortedModifiers(binding.modifiers), binding.key].join("+");
}

function displayKey(code) {
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return code.slice(6);
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  return KEY_DISPLAY[code] ?? code;
}

/** T13: texto de la placa desde los bindings efectivos (el primero válido). Sin binding → "". */
export function formatActionHudKeyPlate(bindings) {
  const first = Array.isArray(bindings) ? bindings.find(validBinding) : null;
  if (!first) return "";
  return [...sortedModifiers(first.modifiers), displayKey(first.key)].join("+");
}

const allowedSignature = hudAction => ACTION_HUD_CORE_KEYBINDING_CONFLICTS.find(entry => entry.hudAction === hudAction)?.keys ?? null;

/**
 * T15b–d: compara cada binding efectivo del HUD con el resto del registro (`game.keybindings.bindings`,
 * Map actionId → bindings). Permitido = combinación documentada en ACTION_HUD_CORE_KEYBINDING_CONFLICTS
 * (DEC-07/HUD-F07) que coincide con una acción del núcleo. Cualquier otra coincidencia es inesperada.
 * @returns {{allowed:Array, unexpected:Array}} entradas {hudAction, signature, otherAction}
 */
export function classifyActionHudKeybindingConflicts(registry, { systemId = ACTION_HUD_SYSTEM_ID } = {}) {
  const report = { allowed: [], unexpected: [] };
  if (!registry || typeof registry[Symbol.iterator] !== "function") return report;
  const own = [];
  const others = new Map();
  for (const [actionId, bindings] of registry) {
    const prefix = `${systemId}.`;
    for (const binding of Array.isArray(bindings) ? bindings : []) {
      const signature = actionHudBindingSignature(binding);
      if (!signature) continue;
      if (String(actionId).startsWith(prefix)) own.push({ hudAction: String(actionId).slice(prefix.length), signature });
      else {
        if (!others.has(signature)) others.set(signature, new Set());
        others.get(signature).add(String(actionId));
      }
    }
  }
  for (const { hudAction, signature } of own) {
    for (const otherAction of others.get(signature) ?? []) {
      const allowed = allowedSignature(hudAction) === signature && otherAction.startsWith("core.");
      report[allowed ? "allowed" : "unexpected"].push({ hudAction, signature, otherAction });
    }
  }
  return report;
}
