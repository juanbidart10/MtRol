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
import {
  ACTION_HUD_THEME_AUTO_LABEL_KEY,
  ACTION_HUD_THEME_LABEL_KEYS,
  resolveActionHudTheme
} from "./action-hud-theme.js";
import { ACTION_HUD_DRAG_TYPES } from "./action-hud-constants.js";
import { hudFormat, hudLocalize } from "./action-hud-i18n.js";

const themeOverrideLabel = value => hudLocalize(value === "auto" ? ACTION_HUD_THEME_AUTO_LABEL_KEY : ACTION_HUD_THEME_LABEL_KEYS[value]);

// Textos fijos de la plantilla, resueltos con el idioma activo (o respaldo español) en cada render.
function buildLabels() {
  return {
    dragHud: hudLocalize("MTROL.ActionHud.UI.DragHud"),
    banks: hudLocalize("MTROL.ActionHud.UI.Banks"),
    prevBank: hudLocalize("MTROL.ActionHud.UI.PrevBank"),
    nextBank: hudLocalize("MTROL.ActionHud.UI.NextBank"),
    configure: hudLocalize("MTROL.ActionHud.UI.Configure"),
    hide: hudLocalize("MTROL.ActionHud.UI.Hide"),
    noActor: hudLocalize("MTROL.ActionHud.UI.NoActor"),
    slots: hudLocalize("MTROL.ActionHud.UI.Slots"),
    clearSlot: hudLocalize("MTROL.ActionHud.UI.ClearSlot"),
    theme: hudLocalize("MTROL.ActionHud.UI.Theme"),
    configHint: hudLocalize("MTROL.ActionHud.UI.ConfigHint")
  };
}

// HUD-VISUAL: ¿un evento de invalidación del HUD-ENGINE-API afecta al personaje del HUD?
// Globales (combate, turno, objetivo) siempre; los de documento, solo si son del personaje.
export function isActionHudInvalidationRelevant(event, actor) {
  if (!actor || !event) return false;
  if (event.global === true) return true;
  return Boolean(event.actorId) && event.actorId === actor.id;
}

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
        notify?.warn?.(error?.message ?? hudLocalize("MTROL.ActionHud.Warn.OperationFailed"));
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
  // R4 prioridad contextual: los atajos solo aplican con el HUD activado y renderizado (visible) y un
  // personaje propio. Si no aplica, devuelven false y la tecla llega a la acción del núcleo.
  const isKeyContextActive = () => isEnabled() && app?.rendered === true && Boolean(getActor());
  const hasSlotDescriptor = index => {
    const config = getConfig();
    return Boolean(config.banks[config.activeBank]?.slots?.[index]);
  };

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

  function refreshTooltip() {
    if (app?.rendered && isEnabled()) app.refreshTooltip?.();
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

  // `repeat`: repetición por tecla mantenida. Si el contexto aplica se absorbe (true) sin actuar,
  // para que no se filtre a la acción del núcleo; si no aplica, no consume.
  function handleSlotKey(index, { repeat = false } = {}) {
    if (!isKeyContextActive() || !hasSlotDescriptor(index)) return false;
    if (repeat) return true;
    track(activateSlot(index));
    return true;
  }

  function handleBankKey(bank, { repeat = false } = {}) {
    if (!isKeyContextActive()) return false;
    if (repeat) return true;
    track(updateConfig(config => setActiveBank(config, bank)));
    return true;
  }

  function handleCycleKey(delta, { repeat = false } = {}) {
    if (!isKeyContextActive()) return false;
    if (repeat) return true;
    track(updateConfig(config => cycleBankInConfig(config, delta)));
    return true;
  }

  // Alt+H no coincide con ningún atajo del núcleo (HUD-F07): alterna siempre, salvo repetición.
  function handleToggleKey({ repeat = false } = {}) {
    if (repeat) return true;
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
      notify?.warn?.(hudLocalize("MTROL.ActionHud.Warn.DropRejected"));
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
      const labels = buildLabels();
      return { hasActor: false, theme: "neutral", configMode: false, banks: [], slots: [], palette: [], labels, emptyLabel: labels.noActor };
    }
    const config = getConfig(actor);
    const theme = resolveActionHudTheme(actor, config.theme);
    const activeBank = config.activeBank;
    const slots = config.banks[activeBank].slots.map((descriptor, index) => {
      const keyLabel = keyLabelForSlot(index);
      const base = { index, bank: activeBank, keyLabel, empty: !descriptor };
      if (!descriptor) return { ...base, ariaLabel: hudFormat("MTROL.ActionHud.UI.SlotEmptyAria", { key: keyLabel }) };
      const resolved = service.resolveSlot(actor, descriptor);
      const description = service.describe(actor, descriptor);
      return {
        ...base,
        name: resolved.label,
        img: resolved.img,
        typeLabel: resolved.typeLabel ?? "—",
        ariaLabel: hudFormat("MTROL.ActionHud.UI.SlotAria", { key: keyLabel, name: resolved.label, type: resolved.typeLabel ?? "—" }),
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
      themeLabel: hudLocalize(ACTION_HUD_THEME_LABEL_KEYS[theme]),
      themeOverride: config.theme,
      themeOptions: ACTION_HUD_THEME_OVERRIDES.map(value => ({ value, label: themeOverrideLabel(value), selected: value === config.theme })),
      configMode,
      dharmaArmed,
      dharmaTitle: hudLocalize(dharmaArmed ? "MTROL.ActionHud.UI.DharmaArmed" : "MTROL.ActionHud.UI.DharmaIdle"),
      labels: buildLabels(),
      activeBank,
      banks: config.banks.map((bank, index) => ({
        index, number: index + 1, label: bank.label, active: index === activeBank,
        ariaLabel: hudFormat("MTROL.ActionHud.UI.BankAria", { number: index + 1, label: bank.label }),
        configLabel: hudFormat("MTROL.ActionHud.UI.DefaultBank", { number: index + 1 })
      })),
      slots,
      palette: configMode ? service.listPaletteEntries(actor).map(group => ({
        ...group,
        entries: group.entries.map(entry => ({
          ...entry,
          dragData: JSON.stringify({ type: ACTION_HUD_DRAG_TYPES.ACTION, descriptor: entry.descriptor })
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
    isEnabled, setEnabled, toggle: () => setEnabled(!isEnabled()), getActor, getConfig, refresh, rerender, refreshTooltip,
    activateSlot, handleSlotKey, handleBankKey, handleCycleKey, handleToggleKey,
    assignFromDrop, clearSlot, renameBank, setTheme, selectBank, cycleBank, toggleConfigMode,
    isConfigMode: () => configMode, toggleDharma, isDharmaArmed: () => dharmaArmed, buildContext, describeSlot, savePosition, getSavedPosition, idle
  });
  return controller;
}
