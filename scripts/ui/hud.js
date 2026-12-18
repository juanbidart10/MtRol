// MT Action HUD (HUD-01): registro en init y montaje en ready.
// Complementa la hoja del personaje; no la reemplaza ni ejecuta reglas propias.
import { createActionHudController } from "./hud/action-hud-controller.js";
import { createActionHudService } from "./hud/action-hud-actions.js";
import { createNativeActionHudEngine } from "./hud/action-hud-engine.js";
import { registerActionHudKeybindings } from "./hud/action-hud-keybindings.js";
import { registerActionHudSettings, resolveUserSettingScope } from "./hud/action-hud-storage.js";

let controller = null;

// Personaje del HUD: token controlado propio o, si no hay, el personaje asignado al usuario.
export function resolveActionHudActor() {
  const controlled = globalThis.canvas?.tokens?.controlled ?? [];
  const tokenActor = controlled.length === 1 ? controlled[0]?.actor ?? null : null;
  const candidate = tokenActor ?? globalThis.game?.user?.character ?? null;
  return candidate?.type === "personaje" && candidate.isOwner === true ? candidate : null;
}

function getController() {
  if (controller) return controller;
  controller = createActionHudController({
    user: game.user,
    settings: game.settings,
    service: createActionHudService({ engine: createNativeActionHudEngine(), user: game.user }),
    resolveActor: resolveActionHudActor,
    createApp: hudController => new MtrolActionHudAppClass(hudController)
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

function installRefreshHooks() {
  Hooks.on("controlToken", scheduleRefresh);
  Hooks.on("updateUser", user => { if (user?.id === game.user?.id) scheduleRefresh(); });
  Hooks.on("updateActor", actor => { if (isHudActor(actor)) scheduleRefresh(); });
  for (const hook of ["createItem", "updateItem", "deleteItem"]) {
    Hooks.on(hook, item => { if (isHudActor(item?.parent)) scheduleRefresh(); });
  }
  for (const hook of ["updateCombat", "deleteCombat", "combatStart", "updateCombatant"]) {
    Hooks.on(hook, scheduleRefresh);
  }
}

export function registerMtrolActionHud() {
  registerActionHudSettings(game.settings, {
    scope: resolveUserSettingScope(globalThis.CONST),
    onChange: () => scheduleRefresh()
  });
  registerActionHudKeybindings(game.keybindings, {
    activateSlot: index => controller?.handleSlotKey(index) ?? false,
    selectBank: index => controller?.handleBankKey(index) ?? false,
    cycleBank: delta => controller?.handleCycleKey(delta) ?? false,
    toggle: () => controller?.handleToggleKey() ?? false
  });
  Hooks.once("ready", async () => {
    // Import diferido: ApplicationV2 se resuelve recién con Foundry listo.
    ({ MtrolActionHudApp: MtrolActionHudAppClass } = await import("./hud/action-hud-app.js"));
    getController();
    installRefreshHooks();
    controller.refresh();
  });
}
