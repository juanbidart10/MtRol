// MT Action HUD (HUD-01): tema por dominio de clase con override del usuario.
import { getEffectiveClassDomain, MTROL_CLASS_DOMAINS } from "../../actors/class-registry.js";

export const ACTION_HUD_THEME_LABELS = Object.freeze({
  physical: "Físico (carmesí)",
  magical: "Mágico (violeta)",
  hybrid: "Híbrido (esmeralda)",
  neutral: "Neutro"
});

const THEME_BY_DOMAIN = Object.freeze({
  [MTROL_CLASS_DOMAINS.PHYSICAL]: "physical",
  [MTROL_CLASS_DOMAINS.MAGICAL]: "magical",
  [MTROL_CLASS_DOMAINS.HYBRID]: "hybrid"
});

export function resolveActorClassDomain(actor) {
  const identity = actor?.system?.identidad ?? {};
  return getEffectiveClassDomain(identity.classId, identity.classDomain ?? null);
}

export function resolveActionHudTheme(actor, override = "auto") {
  if (override && override !== "auto" && Object.hasOwn(THEME_BY_DOMAIN, override)) return override;
  return THEME_BY_DOMAIN[resolveActorClassDomain(actor)] ?? "neutral";
}
