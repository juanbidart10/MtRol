// MT Action HUD (HUD-01): tema por dominio de clase con override del usuario.
import { getEffectiveClassDomain } from "../../actors/class-registry.js";
import { ACTION_HUD_THEME_BY_DOMAIN, ACTION_HUD_THEMES } from "./action-hud-constants.js";
import { hudLocalize } from "./action-hud-i18n.js";

export const ACTION_HUD_THEME_LABEL_KEYS = Object.freeze({
  [ACTION_HUD_THEMES.PHYSICAL]: "MTROL.ActionHud.Theme.Physical",
  [ACTION_HUD_THEMES.MAGICAL]: "MTROL.ActionHud.Theme.Magical",
  [ACTION_HUD_THEMES.HYBRID]: "MTROL.ActionHud.Theme.Hybrid",
  [ACTION_HUD_THEMES.NEUTRAL]: "MTROL.ActionHud.Theme.Neutral"
});
export const ACTION_HUD_THEME_AUTO_LABEL_KEY = "MTROL.ActionHud.Theme.Auto";

// Mismas claves que en R1; cada valor se localiza al leerlo (idioma activo o respaldo español).
export const ACTION_HUD_THEME_LABELS = Object.freeze(Object.defineProperties({}, Object.fromEntries(
  Object.entries(ACTION_HUD_THEME_LABEL_KEYS).map(([theme, key]) => [theme, { enumerable: true, get: () => hudLocalize(key) }])
)));

export function resolveActorClassDomain(actor) {
  const identity = actor?.system?.identidad ?? {};
  return getEffectiveClassDomain(identity.classId, identity.classDomain ?? null);
}

export function resolveActionHudTheme(actor, override = "auto") {
  if (override && override !== "auto" && Object.hasOwn(ACTION_HUD_THEME_BY_DOMAIN, override)) return override;
  return ACTION_HUD_THEME_BY_DOMAIN[resolveActorClassDomain(actor)] ?? ACTION_HUD_THEMES.NEUTRAL;
}
