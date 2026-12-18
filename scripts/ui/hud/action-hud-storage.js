// MT Action HUD (HUD-01): persistencia.
// - Bancos por personaje y usuario: flag del User actual `flags.mtrol.actionHud.actors.<actorId>`.
//   El User propio es escribible sin GM y nunca se toca el Actor.
// - Activación y posición: settings de alcance "user" (o "client" si el núcleo no lo ofrece).
import {
  isValidDocumentId,
  normalizeActionHudConfig
} from "./action-hud-model.js";

export const ACTION_HUD_FLAG_SCOPE = "mtrol";
export const ACTION_HUD_FLAG_KEY = "actionHud";
export const ACTION_HUD_SETTING_NAMESPACE = "mtrol";
export const ACTION_HUD_SETTINGS = Object.freeze({
  ENABLED: "actionHudEnabled",
  POSITION: "actionHudPosition"
});

export function actionHudActorFlagKey(actorId) {
  if (!isValidDocumentId(actorId)) throw new TypeError(`Id de actor inválido para el HUD: ${actorId}`);
  return `${ACTION_HUD_FLAG_KEY}.actors.${actorId}`;
}

export function readActionHudActorConfig(user, actorId) {
  const raw = isValidDocumentId(actorId)
    ? user?.getFlag?.(ACTION_HUD_FLAG_SCOPE, actionHudActorFlagKey(actorId)) ?? null
    : null;
  return normalizeActionHudConfig(raw);
}

export async function writeActionHudActorConfig(user, actorId, config, {
  currentUser = globalThis.game?.user
} = {}) {
  if (!user || !currentUser || user.id !== currentUser.id) {
    throw new Error("El HUD solo puede escribir en el usuario actual.");
  }
  const normalized = normalizeActionHudConfig(config);
  const plain = {
    version: normalized.version,
    activeBank: normalized.activeBank,
    theme: normalized.theme,
    banks: normalized.banks.map(bank => ({ label: bank.label, slots: bank.slots.map(slot => slot ? { ...slot } : null) }))
  };
  await user.setFlag(ACTION_HUD_FLAG_SCOPE, actionHudActorFlagKey(actorId), plain);
  return normalized;
}

export function resolveUserSettingScope(constants = globalThis.CONST) {
  const scopes = Object.values(constants?.SETTING_SCOPES ?? {});
  return scopes.includes("user") ? "user" : "client";
}

export function registerActionHudSettings(settings, {
  scope = resolveUserSettingScope(),
  onChange = null
} = {}) {
  settings.register(ACTION_HUD_SETTING_NAMESPACE, ACTION_HUD_SETTINGS.ENABLED, {
    name: "MT Action HUD",
    hint: "Muestra el HUD flotante de acciones de MtRol para este usuario.",
    scope,
    config: true,
    type: Boolean,
    default: true,
    onChange: value => onChange?.(ACTION_HUD_SETTINGS.ENABLED, value)
  });
  settings.register(ACTION_HUD_SETTING_NAMESPACE, ACTION_HUD_SETTINGS.POSITION, {
    name: "Posición del MT Action HUD",
    scope,
    config: false,
    type: Object,
    default: null
  });
}

export function readActionHudEnabled(settings) {
  try {
    return settings.get(ACTION_HUD_SETTING_NAMESPACE, ACTION_HUD_SETTINGS.ENABLED) !== false;
  } catch {
    return false;
  }
}

export function writeActionHudEnabled(settings, enabled) {
  return settings.set(ACTION_HUD_SETTING_NAMESPACE, ACTION_HUD_SETTINGS.ENABLED, enabled === true);
}

export function sanitizeActionHudPosition(raw) {
  if (!raw || typeof raw !== "object") return null;
  const left = Number(raw.left);
  const top = Number(raw.top);
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  return { left: Math.round(left), top: Math.round(top) };
}

export function readActionHudPosition(settings) {
  try {
    return sanitizeActionHudPosition(settings.get(ACTION_HUD_SETTING_NAMESPACE, ACTION_HUD_SETTINGS.POSITION));
  } catch {
    return null;
  }
}

export function writeActionHudPosition(settings, position) {
  return settings.set(ACTION_HUD_SETTING_NAMESPACE, ACTION_HUD_SETTINGS.POSITION, sanitizeActionHudPosition(position));
}
