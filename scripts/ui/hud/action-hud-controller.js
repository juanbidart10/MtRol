// MT Action HUD (HUD-01): estado de la sesión del HUD y orquestación UI.
// Escribe solo en el User actual y en settings del HUD (HUD-INV-04).
import {
  ACTION_HUD_SLOT_KINDS,
  ACTION_HUD_THEME_OVERRIDES,
  ACTION_HUD_UTILITIES,
  clearSlot as clearSlotInConfig,
  cycleBank as cycleBankInConfig,
  keyLabelForSlot,
  moveSlot,
  parseHudDropData,
  renameBank as renameBankInConfig,
  setActiveBank,
  setSlot,
  setThemeOverride,
  slotLockKey
} from "./action-hud-model.js";
import {
  readActionHudActorConfig,
  readActionHudEnabled,
  writeActionHudActorConfig,
  writeActionHudEnabled,
  writeActionHudPosition,
  readActionHudPosition
} from "./action-hud-storage.js";
import { ACTION_HUD_THEME_LABELS, resolveActionHudTheme } from "./action-hud-theme.js";

const THEME_OVERRIDE_LABELS = Object.freeze({
  auto: "Automático (dominio de clase)",
  physical: ACTION_HUD_THEME_LABELS.physical,
  magical: ACTION_HUD_THEME_LABELS.magical,
  hybrid: ACTION_HUD_THEME_LABELS.hybrid
});

export function createActionHudController({
  user,
  settings,
  service,
  resolveActor,
  createApp,
  notify = globalThis.ui?.notifications
} = {}) {
  let app = null;
  let configMode = false;
  // Dharma armado para la siguiente activación (estado de sesión, nunca persistido).
  let dharmaArmed = false;
  const pending = new Set();

  const track = promise => {
    const tracked = Promise.resolve(promise)
      .catch(error => {
        notify?.warn?.(error?.message ?? "MT Action HUD: operación fallida.");
        return false;
      })
      .finally(() => pending.delete(tracked));
    pending.add(tracked);
    return tracked;
  };

  const isEnabled = () => readActionHudEnabled(settings);
  const getActor = () => {
    const actor = resolveActor?.() ?? null;
    return actor && actor.isOwner === true ? actor : null;
  };
  const getConfig = (actor = getActor()) => readActionHudActorConfig(user, actor?.id);
  const isActive = () => isEnabled() && Boolean(getActor());

  function getApp() {
    app ??= createApp?.(controller) ?? null;
    return app;
  }

  function refresh() {
    if (isEnabled()) {
      getApp()?.render({ force: true });
    } else if (app?.rendered) {
      app.close();
    }
  }

  function rerender() {
    if (app?.rendered && isEnabled()) app.render();
  }

  async function updateConfig(transform) {
    const actor = getActor();
    if (!actor) return false;
    const next = transform(getConfig(actor));
    await writeActionHudActorConfig(user, actor.id, next, { currentUser: user });
    rerender();
    return true;
  }

  async function setEnabled(enabled) {
    await writeActionHudEnabled(settings, enabled);
    refresh();
    return enabled === true;
  }

  async function activateSlot(index, { shiftKey = false } = {}) {
    const actor = getActor();
    if (!actor) return false;
    const config = getConfig(actor);
    const descriptor = config.banks[config.activeBank]?.slots?.[index] ?? null;
    if (!descriptor) return false;
    if (descriptor.kind === ACTION_HUD_SLOT_KINDS.UTILITY && descriptor.utility === ACTION_HUD_UTILITIES.BURN_DHARMA) {
      toggleDharma();
      return true;
    }
    const dharma = dharmaArmed;
    dharmaArmed = false;
    try {
      return await service.activate(actor, descriptor, {
        shiftKey,
        dharma,
        lockKey: slotLockKey(actor.uuid, config.activeBank, index)
      });
    } finally {
      rerender();
    }
  }

  function toggleDharma(value = !dharmaArmed) {
    dharmaArmed = value === true && Boolean(getActor());
    rerender();
    return dharmaArmed;
  }

  function handleSlotKey(index) {
    if (!isActive()) return false;
    track(activateSlot(index));
    return true;
  }

  function handleBankKey(bank) {
    if (!isActive()) return false;
    track(updateConfig(config => setActiveBank(config, bank)));
    return true;
  }

  function handleCycleKey(delta) {
    if (!isActive()) return false;
    track(updateConfig(config => cycleBankInConfig(config, delta)));
    return true;
  }

  function handleToggleKey() {
    track(setEnabled(!isEnabled()));
    return true;
  }

  async function assignFromDrop(bank, index, rawText) {
    const actor = getActor();
    const parsed = parseHudDropData(rawText);
    if (!actor || !parsed) return false;
    if (parsed.type === "slot") {
      if (parsed.bank === bank && parsed.index === index) return false;
      return updateConfig(config => moveSlot(config, parsed, { bank, index }));
    }
    const descriptor = service.descriptorFromDrop(actor, parsed);
    if (!descriptor) {
      notify?.warn?.("MT Action HUD: esa acción no se puede asignar a una ranura.");
      return false;
    }
    return updateConfig(config => setSlot(config, bank, index, descriptor));
  }

  const clearSlot = (bank, index) => updateConfig(config => clearSlotInConfig(config, bank, index));
  const renameBank = (bank, label) => updateConfig(config => renameBankInConfig(config, bank, label));
  const setTheme = theme => updateConfig(config => setThemeOverride(config, theme));
  const selectBank = bank => updateConfig(config => setActiveBank(config, bank));
  const cycleBank = delta => updateConfig(config => cycleBankInConfig(config, delta));

  function toggleConfigMode(value = !configMode) {
    configMode = value === true;
    rerender();
    return configMode;
  }

  function buildContext() {
    const actor = getActor();
    if (!actor) {
      return { hasActor: false, theme: "neutral", configMode: false, banks: [], slots: [], palette: [] };
    }
    const config = getConfig(actor);
    const theme = resolveActionHudTheme(actor, config.theme);
    const activeBank = config.activeBank;
    const slots = config.banks[activeBank].slots.map((descriptor, index) => {
      const base = { index, bank: activeBank, keyLabel: keyLabelForSlot(index), empty: !descriptor };
      if (!descriptor) return base;
      const resolved = service.resolveSlot(actor, descriptor);
      const description = service.describe(actor, descriptor);
      return {
        ...base,
        name: resolved.label,
        img: resolved.img,
        typeLabel: resolved.typeLabel ?? "—",
        category: resolved.category ?? "unknown",
        status: resolved.status,
        inert: resolved.status !== "ready",
        armed: dharmaArmed && descriptor.kind === ACTION_HUD_SLOT_KINDS.UTILITY && descriptor.utility === ACTION_HUD_UTILITIES.BURN_DHARMA,
        available: description?.available === true,
        reason: description?.unavailableReason ?? resolved.reason ?? null
      };
    });
    return {
      hasActor: true,
      actorName: actor.name,
      actorImg: actor.img ?? null,
      theme,
      themeLabel: ACTION_HUD_THEME_LABELS[theme],
      themeOverride: config.theme,
      themeOptions: ACTION_HUD_THEME_OVERRIDES.map(value => ({ value, label: THEME_OVERRIDE_LABELS[value], selected: value === config.theme })),
      configMode,
      dharmaArmed,
      activeBank,
      banks: config.banks.map((bank, index) => ({ index, number: index + 1, label: bank.label, active: index === activeBank })),
      slots,
      palette: configMode ? service.listPaletteEntries(actor).map(group => ({
        ...group,
        entries: group.entries.map(entry => ({
          ...entry,
          dragData: JSON.stringify({ type: "MtrolHudAction", descriptor: entry.descriptor })
        }))
      })) : []
    };
  }

  function describeSlot(index) {
    const actor = getActor();
    if (!actor) return null;
    const config = getConfig(actor);
    return service.describe(actor, config.banks[config.activeBank].slots[index]);
  }

  const savePosition = position => writeActionHudPosition(settings, position);
  const getSavedPosition = () => readActionHudPosition(settings);
  const idle = () => Promise.all([...pending]);

  const controller = Object.freeze({
    isEnabled, setEnabled, toggle: () => setEnabled(!isEnabled()), getActor, getConfig, refresh, rerender,
    activateSlot, handleSlotKey, handleBankKey, handleCycleKey, handleToggleKey,
    assignFromDrop, clearSlot, renameBank, setTheme, selectBank, cycleBank, toggleConfigMode,
    isConfigMode: () => configMode, toggleDharma, isDharmaArmed: () => dharmaArmed, buildContext, describeSlot, savePosition, getSavedPosition, idle
  });
  return controller;
}
