// MT Action HUD (HUD-01): registro en init y montaje en ready.
// Complementa la hoja del personaje; no la reemplaza ni ejecuta reglas propias.
import { createActionHudController, isActionHudInvalidationRelevant } from "./hud/action-hud-controller.js";
import { createActionHudService } from "./hud/action-hud-actions.js";
import { createNativeActionHudEngine } from "./hud/action-hud-engine.js";
import { createActionHudKeyHandlers, registerActionHudKeybindings } from "./hud/action-hud-keybindings.js";
import { registerActionHudSettingsKeybinding } from "./hud/action-hud-settings-keybinding.js";
import { registerActionHudDharmaEscapeKeybinding } from "./hud/action-hud-dharma-escape-keybinding.js";
import { logger } from "../utils/logger.js";
import { classifyActionHudKeybindingConflicts } from "./hud/action-hud-effective-keys.js";
import { registerActionHudSettings, resolveUserSettingScope } from "./hud/action-hud-storage.js";

let controller = null;
let engine = null;

// Personaje del HUD: token controlado propio o, si no hay, el personaje asignado al usuario.
export function resolveActionHudActor() {
  const controlled = globalThis.canvas?.tokens?.controlled ?? [];
  const tokenActor = controlled.length === 1 ? controlled[0]?.actor ?? null : null;
  const candidate = tokenActor ?? globalThis.game?.user?.character ?? null;
  return candidate?.type === "personaje" && candidate.isOwner === true ? candidate : null;
}

function getEngine() {
  engine ??= createNativeActionHudEngine();
  return engine;
}

function getController() {
  if (controller) return controller;
  controller = createActionHudController({
    user: game.user,
    settings: game.settings,
    service: createActionHudService({ engine: getEngine(), user: game.user }),
    resolveActor: resolveActionHudActor,
    createApp: hudController => new MtrolActionHudAppClass(hudController),
    keybindings: game.keybindings
  });
  return controller;
}

let MtrolActionHudAppClass = null;
let refreshTimer = null;

function scheduleRefresh() {
  if (!controller) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => controller?.refresh(), 50);
}

function isHudActor(actor) {
  const current = controller?.getActor?.();
  return Boolean(current && actor && (actor.id === current.id || actor.uuid === current.uuid));
}

// HUD-VISUAL: hooks de invalidación del HUD-ENGINE-API (actor, ítems, efectos, combate, objetivo).
// El tooltip abierto se repinta en el acto; el estado de las ranuras, con el refresco diferido.
function installInvalidation() {
  getEngine().installInvalidation(event => {
    if (!isActionHudInvalidationRelevant(event, controller?.getActor?.())) return;
    controller.refreshTooltip();
    scheduleRefresh();
  });
}

// Fase 3D (A-R3-01): cambio de token, Actor, usuario o permiso → el intento de Dharma armado se revalida en
// el acto (sin esperar el refresco diferido) y se invalida si su identidad ya no coincide.
function observeDharmaIdentity() {
  try { controller?.observeDharmaIdentity?.(); } catch (error) {
    logger.warn("hud", "No se pudo revalidar el Dharma armado", { error: error?.message ?? String(error) });
  }
}

function installRefreshHooks() {
  Hooks.on("controlToken", () => { observeDharmaIdentity(); scheduleRefresh(); });
  Hooks.on("updateUser", (user, changes) => {
    if (user?.id !== game.user?.id) return;
    // Fase 3A (T20j): un bloqueo llegado durante el arrastre lo cancela antes del refresco.
    controller?.observeLayoutChange?.(user, changes);
    observeDharmaIdentity();
    scheduleRefresh();
  });
  // Sin filtrar por isHudActor: al perder OWNER `getActor()` ya no devuelve el Actor del intento (A-R4-01 §3).
  Hooks.on("updateActor", actor => { observeDharmaIdentity(); if (isHudActor(actor)) scheduleRefresh(); });
  Hooks.on("deleteActor", actor => { observeDharmaIdentity(); if (isHudActor(actor)) scheduleRefresh(); });
  for (const hook of ["createItem", "updateItem", "deleteItem"]) {
    Hooks.on(hook, item => { if (isHudActor(item?.parent)) scheduleRefresh(); });
  }
  for (const hook of ["updateCombat", "deleteCombat", "combatStart", "updateCombatant"]) {
    Hooks.on(hook, scheduleRefresh);
  }
}

// T15b–d en runtime: diagnóstico de solo lectura del registro efectivo. Una coincidencia no documentada
// (DEC-07/HUD-F07) se informa en consola; no se reasigna nada (T15f).
function reportActionHudKeybindingConflicts() {
  try {
    const report = classifyActionHudKeybindingConflicts(game.keybindings?.bindings);
    if (report.unexpected.length) logger.warn("hud", "Atajos en conflicto no documentados", { unexpected: report.unexpected });
  } catch (error) {
    logger.warn("hud", "No se pudo leer el registro de atajos", { error: error?.message ?? String(error) });
  }
}

export function registerMtrolActionHud() {
  registerActionHudSettings(game.settings, {
    scope: resolveUserSettingScope(globalThis.CONST),
    onChange: () => scheduleRefresh()
  });
  // Sin controlador (antes de ready) los atajos no consumen la tecla.
  registerActionHudKeybindings(game.keybindings, createActionHudKeyHandlers(() => controller));
  registerActionHudSettingsKeybinding(game.keybindings, {
    toggleSettings: options => controller?.handleSettingsKey?.(options) === true
  });
  // T31j: Escape limpia la evidencia de una invalidación de Dharma sin consumir la tecla.
  registerActionHudDharmaEscapeKeybinding(game.keybindings, {
    clearDharmaEvidence: () => controller?.clearDharmaEvidence?.()
  });
  Hooks.once("ready", async () => {
    // Import diferido: ApplicationV2 se resuelve recién con Foundry listo.
    ({ MtrolActionHudApp: MtrolActionHudAppClass } = await import("./hud/action-hud-app.js"));
    getController();
    installRefreshHooks();
    installInvalidation();
    reportActionHudKeybindingConflicts();
    controller.refresh();
  });
}
