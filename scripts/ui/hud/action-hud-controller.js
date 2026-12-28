// MT Action HUD (HUD-01): estado de la sesión del HUD y orquestación UI.
// Escribe solo en el User actual y en settings del HUD (HUD-INV-04).
import {
  ACTION_HUD_SLOT_KINDS,
  ACTION_HUD_THEME_OVERRIDES,
  ACTION_HUD_UTILITIES,
  clearBank as clearBankInConfig,
  clearSlot as clearSlotInConfig,
  cycleBank as cycleBankInConfig,
  keyLabelForSlot,
  moveSlot,
  normalizeSlotDescriptor,
  parseHudDropData,
  renameBank as renameBankInConfig,
  resetBankLabel as resetBankLabelInConfig,
  bankDisplayLabel,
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
  readActionHudPosition
} from "./action-hud-storage.js";
import {
  ASTROLABIO_SCALE_MAX,
  ASTROLABIO_SCALE_MIN,
  legacyPositionToAstrolabioLayout,
  sanitizeAstrolabioLayout
} from "./astrolabio/astrolabio-placement.js";
import { ASTROLABIO_SCALE_STEP_PERCENT, scaleToPercent } from "./astrolabio/astrolabio-scale-session.js";
import { astrolabioLayoutFlagPath } from "./astrolabio/astrolabio-layout-write.js";
import {
  ACTION_HUD_THEME_AUTO_LABEL_KEY,
  ACTION_HUD_THEME_LABEL_KEYS,
  resolveActionHudTheme
} from "./action-hud-theme.js";
import { ACTION_HUD_DRAG_TYPES, ACTION_HUD_KEYBINDINGS, ACTION_HUD_SYSTEM_ID } from "./action-hud-constants.js";
import { formatActionHudKeyPlate } from "./action-hud-effective-keys.js";
import { hudFormat, hudLocalize } from "./action-hud-i18n.js";
import { ASTROLABIO_GEOMETRY } from "./astrolabio/astrolabio-geometry.js";
import { ASTROLABIO_COMMON_ASSETS, projectAstrolabioSlots } from "./astrolabio/astrolabio-theme.js";
import { describeResourceBar, resolveSlotOverlay } from "./astrolabio/astrolabio-gauges.js";
import { MT_ACTION_CATEGORY_ICONS, MT_ICONS } from "../library/mt-icons.js";
import { normalizeSearchText } from "./action-hud-library-filter.js";

// ── Astrolabio Fase 2 (presentación) ─────────────────────────────────────────────────────────────
// Estilo absoluto de cada hijo del contenedor 1280 × 400, tomado tal cual de geometria.json (vía
// ASTROLABIO_GEOMETRY). El z-index es el índice de pintura + 1: el orden visual es exactamente el de la
// geometría aunque el DOM siga el orden de Tab (pestañas → ranuras → ajustes → visibilidad).
const geometryStyle = index => {
  const { x, y, w, h } = ASTROLABIO_GEOMETRY[index];
  return `left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${index + 1}`;
};
const GEOMETRY_INDEX = Object.freeze({
  conectorIzquierdo: 0, marcoIzquierdo: 1, conectorDerecho: 2, marcoDerecho: 3, retrato: 4, astrolabio: 5,
  medallon: 6, hp: 7, valHp: 8, ajustes: 9, mp: 10, valMp: 11, visibilidad: 12, soporte: 13, tab0: 14, gema: 17, slot0: 18
});
const ASTROLABIO_LAYOUT = Object.freeze(Object.fromEntries(
  Object.entries(GEOMETRY_INDEX).filter(([key]) => key !== "tab0" && key !== "slot0").map(([key, index]) => [key, geometryStyle(index)])
));
const TAB_ICONS = Object.freeze([ASTROLABIO_COMMON_ASSETS.tabCombate, ASTROLABIO_COMMON_ASSETS.tabCompetencias, ASTROLABIO_COMMON_ASSETS.tabUtilidades]);
const finiteOrNull = value => (typeof value === "number" && Number.isFinite(value) ? value : null);

function readVital(actor, key) {
  const vital = actor?.system?.vitales?.[key] ?? null;
  return describeResourceBar({ value: finiteOrNull(Number(vital?.value)), max: finiteOrNull(Number(vital?.max)) });
}

// Superposición de la ranura (una sola): datos estructurados del motor (AST-04) o, si la ranura no es
// ejecutable (ítem ausente, acción no admitida), candado con el motivo de la resolución.
function slotOverlay({ empty, structured, inert, reason }) {
  const overlay = resolveSlotOverlay({
    empty,
    cooldown: structured?.cooldown ?? null,
    availability: structured?.availability ?? null
  });
  if (!empty && inert && overlay.kind === "none") return { kind: "lock", arc: null, counter: null, reason: reason ?? null };
  return overlay;
}

function slotStateAria(base, overlay) {
  if (overlay.kind === "cooldown") return hudFormat("MTROL.ActionHud.UI.SlotCooldownAria", { slot: base, rounds: overlay.counter });
  if (overlay.kind === "lock") {
    return hudFormat("MTROL.ActionHud.UI.SlotLockedAria", { slot: base, reason: overlay.reason || hudLocalize("MTROL.ActionHud.UI.SlotLockedNoReason") });
  }
  return base;
}

const descriptorKey = descriptor => JSON.stringify(normalizeSlotDescriptor(descriptor));
const sameDescriptor = (left, right) => descriptorKey(left) === descriptorKey(right);
const CATEGORY_PLURAL = id => `MTROL.ActionHud.CategoryPlural.${id.charAt(0).toUpperCase()}${id.slice(1)}`;

const themeOverrideLabel = value => hudLocalize(value === "auto" ? ACTION_HUD_THEME_AUTO_LABEL_KEY : ACTION_HUD_THEME_LABEL_KEYS[value]);

// Textos fijos de la plantilla, resueltos con el idioma activo (o respaldo español) en cada render.
function buildLabels() {
  return {
    dragHud: hudLocalize("MTROL.ActionHud.UI.DragHud"),
    dragHudKeyboard: hudLocalize("MTROL.ActionHud.UI.DragHudKeyboard"),
    banks: hudLocalize("MTROL.ActionHud.UI.Banks"),
    prevBank: hudLocalize("MTROL.ActionHud.UI.PrevBank"),
    nextBank: hudLocalize("MTROL.ActionHud.UI.NextBank"),
    configure: hudLocalize("MTROL.ActionHud.UI.Configure"),
    hide: hudLocalize("MTROL.ActionHud.UI.Hide"),
    noActor: hudLocalize("MTROL.ActionHud.UI.NoActor"),
    slots: hudLocalize("MTROL.ActionHud.UI.Slots"),
    clearSlot: hudLocalize("MTROL.ActionHud.UI.ClearSlot"),
    theme: hudLocalize("MTROL.ActionHud.UI.Theme"),
    hudSize: hudLocalize("MTROL.ActionHud.UI.HudSize"),
    resetHudSize: hudLocalize("MTROL.ActionHud.UI.ResetHudSize"),
    configHint: hudLocalize("MTROL.ActionHud.UI.ConfigHint"),
    closeConfig: hudLocalize("MTROL.ActionHud.UI.CloseConfig"),
    configTitle: hudLocalize("MTROL.ActionHud.UI.ConfigTitle"),
    clearBank: hudLocalize("MTROL.ActionHud.UI.ClearBank"),
    library: hudLocalize("MTROL.ActionHud.UI.Library"),
    categories: hudLocalize("MTROL.ActionHud.UI.Categories"),
    allCategories: hudLocalize("MTROL.ActionHud.CategoryPlural.All"),
    search: hudLocalize("MTROL.ActionHud.UI.Search"),
    filterLabel: hudLocalize("MTROL.ActionHud.UI.FilterLabel"),
    filterAll: hudLocalize("MTROL.ActionHud.UI.FilterAll"),
    filterFree: hudLocalize("MTROL.ActionHud.UI.FilterFree"),
    filterAssigned: hudLocalize("MTROL.ActionHud.UI.FilterAssigned"),
    noResults: hudLocalize("MTROL.ActionHud.UI.NoResults"),
    confirm: hudLocalize("MTROL.ActionHud.UI.Replace"),
    cancel: hudLocalize("MTROL.ActionHud.UI.Cancel")
  };
}

// HUD-VISUAL: ¿un evento de invalidación del HUD-ENGINE-API afecta al personaje del HUD?
// Globales (combate, turno, objetivo) siempre; los de documento, solo si son del personaje.
export function isActionHudInvalidationRelevant(event, actor) {
  if (!actor || !event) return false;
  if (event.global === true) return true;
  return Boolean(event.actorId) && event.actorId === actor.id;
}

export const DHARMA_STATES = Object.freeze({
  IDLE: "IDLE", ARMED: "ARMED", PROMPTING: "PROMPTING", EXECUTING: "EXECUTING", INVALIDATED: "INVALIDATED"
});

// A-R4-01 §1: id único con foundry.utils.randomID(16); fuera de Foundry, crypto (nunca reloj ni contador).
function defaultRandomId() {
  const fromFoundry = globalThis.foundry?.utils?.randomID?.(16);
  if (typeof fromFoundry === "string" && fromFoundry) return fromFoundry;
  return globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 16);
}

export function createActionHudController({
  user,
  settings,
  service,
  resolveActor,
  createApp,
  keybindings = null,
  notify = globalThis.ui?.notifications,
  randomId = defaultRandomId
} = {}) {
  let app = null;
  let configMode = false;
  // ── Fase 3D · Dharma (AST-03, A-R2-02, A-R3-01/02, A-R4-01/03) ───────────────────────────────
  // Estado transitorio por instancia, ligado al usuario; nunca persistido:
  //   IDLE · ARMED(intent) · PROMPTING(intent) · EXECUTING(intent) · INVALIDATED(evidence)
  // intent = { intentId (randomID, nunca reutilizado), userId, actorUuid, actorId, armedAt (solo evidencia) }.
  // `invalidatedIntents` es irreversible: un id que entra no sale mientras viva el controlador.
  // Ninguna decisión usa relojes ni orden temporal (A-R4-01 §5).
  let dharma = Object.freeze({ kind: DHARMA_STATES.IDLE });
  const invalidatedIntents = new Set();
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
    } else {
      // EXECUTING (R2.6 Q2.3): mismo tratamiento que un cambio de identidad, sin anunciar cero efectos.
      if (dharma.kind === DHARMA_STATES.EXECUTING) invalidatedIntents.add(dharma.intent.intentId);
      else invalidateDharma("HUD_HIDDEN");
      if (app?.rendered) app.close();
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

  // aria-pressed: armado = ARMED (el intento en curso ya no está «armado para la siguiente acción»).
  const dharmaArmed = () => dharma.kind === DHARMA_STATES.ARMED;
  const inFlight = () => dharma.kind === DHARMA_STATES.PROMPTING || dharma.kind === DHARMA_STATES.EXECUTING;
  const liveIntent = () => (dharmaArmed() || inFlight() ? dharma.intent : null);
  const isOwnerOf = actor => (typeof actor?.testUserPermission === "function"
    ? actor.testUserPermission(user, "OWNER") === true
    : actor?.isOwner === true);

  // Motivo por el que el intento ya no vale para el usuario y el actor actuales, o null si sigue valiendo.
  function intentProblem(intent, { during = false } = {}) {
    if (!intent) return "NO_INTENT";
    if (invalidatedIntents.has(intent.intentId)) return during ? "INVALIDATED_DURING_PROMPT" : "INTENT_INVALIDATED";
    if (user?.id !== intent.userId) return "USER_CHANGED";
    const actor = resolveActor?.() ?? null;
    if (!actor || actor.uuid !== intent.actorUuid) return during ? "ACTOR_CHANGED_DURING_PROMPT" : "ACTOR_CHANGED";
    if (!isOwnerOf(actor)) return during ? "PERMISSION_LOST_DURING_PROMPT" : "PERMISSION_LOST";
    return null;
  }

  // ARMED/PROMPTING/EXECUTING → INVALIDATED, síncrono, con el id en `invalidatedIntents` (A-R4-01 §3).
  // `silent`: la hoja ya avisó (MTROL_DHARMA_INTENT_INVALID trae su propio mensaje, con la variante «pudo
  // quedar declarada»); el controlador no agrega «No se ejecutó nada» (R2.6 Q2.3).
  function invalidateDharma(reason, { silent = false } = {}) {
    const intent = liveIntent();
    if (!intent) return false;
    invalidatedIntents.add(intent.intentId);
    dharma = Object.freeze({
      kind: DHARMA_STATES.INVALIDATED,
      evidence: Object.freeze({ userId: intent.userId, intentId: intent.intentId, reason, actorUuid: intent.actorUuid, at: intent.armedAt })
    });
    if (!silent) notify?.warn?.(hudLocalize("MTROL.ActionHud.Warn.DharmaCancelledIdentity"));
    rerender();
    return true;
  }

  // Hooks de identidad (cambio de actor controlado, OWNER, usuario, borrado del actor): invalidan al observarse.
  function observeDharmaIdentity() {
    const intent = liveIntent();
    if (!intent) return false;
    const during = dharma.kind !== DHARMA_STATES.ARMED;
    const problem = intentProblem(intent, { during });
    if (!problem) return false;
    // EXECUTING (R2.6 Q2.3): el handler ya corre y puede haber despachado. El id queda inválido en el acto
    // (las fronteras restantes de la hoja cancelan con su aviso), sin anunciar cero efectos ni absorber.
    if (dharma.kind === DHARMA_STATES.EXECUTING) {
      invalidatedIntents.add(intent.intentId);
      return true;
    }
    return invalidateDharma(problem);
  }

  // Revalidación síncrona que la hoja llama en cada frontera (A-R4-02 §5, R2.5, R2.6): intento vigente,
  // en PROMPTING/EXECUTING, no invalidado, mismo usuario, actor original y OWNER.
  function revalidateIntent(intentId) {
    if (dharma.kind !== DHARMA_STATES.PROMPTING && dharma.kind !== DHARMA_STATES.EXECUTING) return false;
    if (dharma.intent.intentId !== intentId) return false;
    return intentProblem(dharma.intent, { during: true }) === null;
  }

  function armDharma() {
    const actor = getActor();
    if (!actor || typeof user?.id !== "string") return false;
    dharma = Object.freeze({
      kind: DHARMA_STATES.ARMED,
      intent: Object.freeze({ intentId: randomId(), userId: user.id, actorUuid: actor.uuid, actorId: actor.id, armedAt: Date.now() })
    });
    return true;
  }

  // Medallón / BURN_DHARMA (mismo estado, A-R2-02 §1). IDLE→ARMED; ARMED→IDLE (desarme consciente, sin
  // evidencia); INVALIDATED→ARMED con intento NUEVO. Con un intento en curso (PROMPTING/EXECUTING) no se arma
  // otro hasta que termine (DEC-F2-02 conservado como regla de UI: un intento del HUD a la vez).
  function toggleDharma(value) {
    const want = typeof value === "boolean" ? value : !dharmaArmed();
    if (inFlight()) {
      notify?.warn?.(hudLocalize("MTROL.ActionHud.Warn.DharmaBusy"));
      rerender();
      return false;
    }
    if (want) {
      if (!armDharma()) dharma = Object.freeze({ kind: DHARMA_STATES.IDLE });
    } else {
      dharma = Object.freeze({ kind: DHARMA_STATES.IDLE });
    }
    rerender();
    return dharmaArmed();
  }

  // T31j: Escape explícito o reapertura consciente limpian la evidencia sin ejecutar nada.
  function clearDharmaEvidence() {
    if (dharma.kind !== DHARMA_STATES.INVALIDATED) return false;
    dharma = Object.freeze({ kind: DHARMA_STATES.IDLE });
    rerender();
    return true;
  }

  async function activateSlot(index, { shiftKey = false } = {}) {
    const actor = getActor();
    if (!actor) return false;
    const config = getConfig(actor);
    const descriptor = config.banks[config.activeBank]?.slots?.[index] ?? null;
    if (!descriptor) return false;
    if (descriptor.kind === ACTION_HUD_SLOT_KINDS.UTILITY && descriptor.utility === ACTION_HUD_UTILITIES.BURN_DHARMA) {
      if (inFlight()) return toggleDharma();
      toggleDharma();
      return true;
    }
    // A-R3-02: la primera activación posterior a una invalidación del mismo usuario se absorbe.
    if (dharma.kind === DHARMA_STATES.INVALIDATED) {
      const sameUser = dharma.evidence.userId === user?.id;
      dharma = Object.freeze({ kind: DHARMA_STATES.IDLE });
      if (sameUser) {
        notify?.info?.(hudLocalize("MTROL.ActionHud.Warn.DharmaPreviousCancelled"));
        rerender();
        return false;
      }
    }
    const lockKey = slotLockKey(actor.uuid, config.activeBank, index);
    if (dharma.kind !== DHARMA_STATES.ARMED) {
      try {
        return await service.activate(actor, descriptor, { shiftKey, dharma: false, lockKey });
      } finally {
        rerender();
      }
    }
    // ARMED: la activación con otro actor/usuario o sin OWNER es la afectada (A-R4-03 caso 2): 0 efectos.
    const intent = dharma.intent;
    const problem = intentProblem(intent);
    if (problem) {
      invalidateDharma(problem === "ACTOR_CHANGED" ? "ACTOR_CHANGED_AT_ACTIVATION" : problem);
      return false;
    }
    dharma = Object.freeze({ kind: DHARMA_STATES.PROMPTING, intent });
    rerender();
    const { intentId } = intent;
    const sameAttempt = () => (dharma.kind === DHARMA_STATES.PROMPTING || dharma.kind === DHARMA_STATES.EXECUTING) &&
      dharma.intent.intentId === intentId;
    const dharmaIntent = Object.freeze({
      intentId,
      userId: intent.userId,
      actorUuid: intent.actorUuid,
      revalidate: () => revalidateIntent(intentId),
      // PROMPTING → EXECUTING solo con la revalidación del mismo tick (A-R3-01 §3).
      onConfirmed: () => {
        if (dharma.kind !== DHARMA_STATES.PROMPTING || dharma.intent.intentId !== intentId || !revalidateIntent(intentId)) return false;
        dharma = Object.freeze({ kind: DHARMA_STATES.EXECUTING, intent });
        return true;
      },
      // Selector cancelado = invalidación (A-R2-02 §4).
      onCancelled: () => { if (sameAttempt()) invalidateDharma("PROMPT_CANCELLED"); },
      // Resolución tardía o revalidación fallida (A-R4-01 §4) o frontera de la hoja inválida.
      onDiscarded: () => {
        if (!sameAttempt()) return;
        const silent = dharma.kind === DHARMA_STATES.EXECUTING;
        invalidateDharma(intentProblem(dharma.intent, { during: true }) ?? "INVALIDATED_DURING_PROMPT", { silent });
      }
    });
    try {
      return await service.activate(actor, descriptor, { shiftKey, dharma: true, dharmaIntent, lockKey });
    } finally {
      // PROMPTING/EXECUTING del mismo intento termina en IDLE (consumo único); el id ya no se reutiliza.
      if (sameAttempt()) {
        invalidatedIntents.add(intentId);
        dharma = Object.freeze({ kind: DHARMA_STATES.IDLE });
      }
      rerender();
    }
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

  // T28e: atajo de ajustes (sin default). Con el HUD oculto no consume (T35).
  function handleSettingsKey({ repeat = false } = {}) {
    if (!isKeyContextActive()) return false;
    if (repeat) return true;
    // A-R2-04 §2: mismo foco que el botón (primer control al abrir, botón de ajustes al cerrar).
    app?.prepareConfigFocus?.(!configMode);
    toggleConfigMode();
    return true;
  }

  // T13: placa desde el binding EFECTIVO (reasignaciones incluidas); vacío → placa vacía. Sin registro
  // disponible (tests, arranque) se usa el número de ranura por defecto.
  function slotKeyPlate(index) {
    if (typeof keybindings?.get !== "function") return keyLabelForSlot(index);
    try {
      return formatActionHudKeyPlate(keybindings.get(ACTION_HUD_SYSTEM_ID, ACTION_HUD_KEYBINDINGS.SLOTS[index]));
    } catch {
      return keyLabelForSlot(index);
    }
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

  // Qué pasaría al soltar algo en una ranura, sin escribir. El configurador pide confirmación sólo cuando una acción
  // de la biblioteca o un objeto taparía otra acción ("occupied"); entre ranuras se intercambian y nada se pierde.
  function planDrop(bank, index, rawText) {
    const actor = getActor();
    const parsed = parseHudDropData(rawText);
    if (!actor || !parsed) return { kind: "invalid" };
    if (parsed.type === "slot") return { kind: "move" };
    const next = service.descriptorFromDrop(actor, parsed);
    if (!next) return { kind: "invalid" };
    const current = getConfig(actor).banks[bank]?.slots?.[index] ?? null;
    if (!current) return { kind: "free" };
    if (sameDescriptor(current, next)) return { kind: "same" };
    return {
      kind: "occupied",
      currentKey: descriptorKey(current),
      currentName: service.resolveSlot(actor, current).label,
      nextName: service.resolveSlot(actor, next).label
    };
  }

  const clearBank = bank => updateConfig(config => clearBankInConfig(config, bank));
  const clearSlot = (bank, index) => updateConfig(config => clearSlotInConfig(config, bank, index));
  const renameBank = (bank, label) => updateConfig(config => renameBankInConfig(config, bank, label));
  const resetBankLabel = bank => updateConfig(config => resetBankLabelInConfig(config, bank));
  const setTheme = theme => updateConfig(config => setThemeOverride(config, theme));
  const selectBank = bank => updateConfig(config => setActiveBank(config, bank));
  const cycleBank = delta => updateConfig(config => cycleBankInConfig(config, delta));

  function toggleConfigMode(value = !configMode) {
    configMode = value === true;
    rerender();
    return configMode;
  }

  // Contexto visual del Astrolabio. Solo lecturas ya disponibles (actor, configuración, descripciones):
  // ninguna escritura, ejecución, tirada ni Dharma (T9). La familia sale del dominio canónico de clase
  // y el override del usuario es solo visual (D-03/D-05, projectAstrolabioSlots).
  function buildAstrolabioContext(actor, config, theme, slots) {
    const classDomain = resolveActionHudTheme(actor, "auto");
    const projection = projectAstrolabioSlots(
      slots.map(slot => (slot.empty ? null : { structured: slot.structured ?? null, overlay: slot.overlay })),
      { classDomain, override: config.theme }
    );
    const visual = projection.theme;
    const hp = readVital(actor, "hp");
    const mp = readVital(actor, "mp");
    return {
      family: visual.family,
      visualTheme: visual.visualTheme,
      assets: { ...visual.assets, ...ASTROLABIO_COMMON_ASSETS },
      hasGem: Boolean(visual.assets.gema),
      layout: ASTROLABIO_LAYOUT,
      portrait: actor.img ?? null,
      regionLabel: hudFormat("MTROL.ActionHud.UI.HudRegion", { name: actor.name }),
      hp: { ...hp, ariaText: hudFormat("MTROL.ActionHud.UI.VitalHp", { value: hp.text }) },
      mp: { ...mp, ariaText: hudFormat("MTROL.ActionHud.UI.VitalMp", { value: mp.text }) },
      slots: projection.slots.map((entry, index) => {
        const slot = slots[index];
        const overlay = entry.engine?.overlay ?? slot.overlay;
        return {
          index,
          overlay: overlay.kind,
          isCooldown: overlay.kind === "cooldown",
          isLock: overlay.kind === "lock",
          arc: overlay.arc,
          counter: overlay.counter,
          stateAriaLabel: slotStateAria(slot.ariaLabel, overlay),
          reason: overlay.reason
        };
      })
    };
  }

  // HUD-SIZE-01: valores del control de tamaño según lo guardado para este usuario y personaje.
  function buildScaleControl() {
    const percent = scaleToPercent(readLayout(getLayoutIdentity())?.scale);
    return {
      percent,
      min: scaleToPercent(ASTROLABIO_SCALE_MIN),
      max: scaleToPercent(ASTROLABIO_SCALE_MAX),
      step: ASTROLABIO_SCALE_STEP_PERCENT,
      text: hudFormat("MTROL.ActionHud.UI.HudSizeValue", { percent }),
      isDefault: percent === 100
    };
  }

  // Biblioteca: mismas entradas y categorías que ya daba el servicio, más dónde está asignada cada una.
  function buildPalette(actor, config) {
    const places = new Map();
    config.banks.forEach((bank, bankIndex) => bank.slots.forEach((descriptor, index) => {
      if (!descriptor) return;
      const key = descriptorKey(descriptor);
      if (!places.has(key)) places.set(key, []);
      places.get(key).push({ bank: bankIndex, index });
    }));
    return service.listPaletteEntries(actor).map(group => ({
      ...group,
      icon: MT_ACTION_CATEGORY_ICONS[group.id],
      pluralLabel: hudLocalize(CATEGORY_PLURAL(group.id)),
      count: group.entries.length,
      entries: group.entries.map(entry => {
        const found = places.get(descriptorKey(entry.descriptor)) ?? [];
        const here = found.find(place => place.bank === config.activeBank) ?? null;
        const others = [...new Set(found.filter(place => place.bank !== config.activeBank).map(place => place.bank))]
          .map(bank => bankDisplayLabel(config.banks[bank], bank));
        return {
          ...entry,
          typeLabel: group.label,
          searchText: normalizeSearchText(entry.label),
          assigned: found.length > 0,
          assignedHere: here !== null,
          assignedText: here ? hudFormat("MTROL.ActionHud.UI.AssignedHere", { key: slotKeyPlate(here.index) || here.index + 1 }) : "",
          elsewhereText: others.length ? hudFormat("MTROL.ActionHud.UI.AssignedElsewhere", { banks: others.join(", ") }) : "",
          addLabel: hudFormat("MTROL.ActionHud.UI.AddAction", { name: entry.label }),
          dragData: JSON.stringify({ type: ACTION_HUD_DRAG_TYPES.ACTION, descriptor: entry.descriptor })
        };
      })
    }));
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
      const keyLabel = slotKeyPlate(index);
      const ariaKey = keyLabel || hudLocalize("MTROL.ActionHud.UI.NoShortcut");
      const base = { index, bank: activeBank, keyLabel, pickAria: hudFormat("MTROL.ActionHud.UI.PickSlot", { key: ariaKey }), empty: !descriptor, style: geometryStyle(GEOMETRY_INDEX.slot0 + index) };
      if (!descriptor) {
        return { ...base, overlay: slotOverlay({ empty: true }), ariaLabel: hudFormat("MTROL.ActionHud.UI.SlotEmptyAria", { key: ariaKey }) };
      }
      const resolved = service.resolveSlot(actor, descriptor);
      const description = service.describe(actor, descriptor);
      const inert = resolved.status !== "ready";
      const reason = description?.unavailableReason ?? resolved.reason ?? null;
      const overlay = slotOverlay({ empty: false, structured: description?.structured ?? null, inert, reason });
      return {
        ...base,
        structured: description?.structured ?? null,
        overlay,
        name: resolved.label,
        img: resolved.img,
        typeLabel: resolved.typeLabel ?? "—",
        ariaLabel: hudFormat("MTROL.ActionHud.UI.SlotAria", { key: ariaKey, name: resolved.label, type: resolved.typeLabel ?? "—" }),
        category: resolved.category ?? "unknown",
        status: resolved.status,
        inert,
        armed: dharmaArmed() && descriptor.kind === ACTION_HUD_SLOT_KINDS.UTILITY && descriptor.utility === ACTION_HUD_UTILITIES.BURN_DHARMA,
        available: description?.available === true,
        reason
      };
    });
    const astrolabio = buildAstrolabioContext(actor, config, theme, slots);
    return {
      hasActor: true,
      actorName: actor.name,
      actorImg: actor.img ?? null,
      theme,
      themeLabel: hudLocalize(ACTION_HUD_THEME_LABEL_KEYS[theme]),
      themeOverride: config.theme,
      themeOptions: ACTION_HUD_THEME_OVERRIDES.map(value => ({ value, label: themeOverrideLabel(value), selected: value === config.theme })),
      configMode,
      hudScale: buildScaleControl(),
      dharmaArmed: dharmaArmed(),
      dharmaTitle: hudLocalize(dharmaArmed() ? "MTROL.ActionHud.UI.DharmaArmed" : "MTROL.ActionHud.UI.DharmaIdle"),
      labels: buildLabels(),
      activeBank,
      banks: config.banks.map((bank, index) => {
        const label = bankDisplayLabel(bank, index);
        return {
          index, number: index + 1, label, active: index === activeBank,
          labelSource: bank.labelSource,
          isCustom: bank.labelSource === "custom",
          occupied: bank.slots.filter(Boolean).length,
          total: bank.slots.length,
          isBankEmpty: !bank.slots.some(Boolean),
          countAria: hudFormat("MTROL.ActionHud.UI.BankCountAria", { used: bank.slots.filter(Boolean).length, total: bank.slots.length }),
          editAria: hudFormat("MTROL.ActionHud.UI.EditBankLabel", { label }),
          inputAria: hudFormat("MTROL.ActionHud.UI.BankLabelInput", { number: index + 1 }),
          // El campo de edición muestra solo el rótulo explícito; vacío = default por índice.
          editLabel: bank.labelSource === "custom" ? bank.label : "",
          ariaLabel: hudFormat("MTROL.ActionHud.UI.BankAria", { number: index + 1, label }),
          configLabel: hudFormat("MTROL.ActionHud.UI.DefaultBank", { number: index + 1 }),
          resetLabel: hudFormat("MTROL.ActionHud.UI.ResetBankLabel", { number: index + 1 }),
          tabIcon: TAB_ICONS[index] ?? null,
          tabStyle: geometryStyle(GEOMETRY_INDEX.tab0 + index)
        };
      }),
      astrolabio,
      slots: slots.map((slot, index) => ({ ...slot, astro: astrolabio.slots[index] })),
      icons: MT_ICONS,
      allIcon: MT_ACTION_CATEGORY_ICONS.all,
      palette: configMode ? buildPalette(actor, config) : []
    };
  }

  // Clave del tooltip: índice de una ranura del banco activo o descriptor de una acción de la biblioteca.
  function describeSlot(index) {
    const actor = getActor();
    if (!actor) return null;
    const config = getConfig(actor);
    return service.describe(actor, Number.isInteger(index) ? config.banks[config.activeBank].slots[index] : index);
  }

  // ── Fase 3A · layout del Astrolabio por usuario + actor (D-04, AST-01) ──────────────────────────
  // Identidad del gesto: el User actual y el actor controlado. Nunca uuid de token ni otro usuario.
  const getLayoutIdentity = () => {
    const actor = getActor();
    return actor && typeof user?.id === "string" ? { userId: user.id, actorId: actor.id } : null;
  };
  // Lectura síncrona y saneada (T22). Sin layout propio, la posición legada en px se convierte SOLO en
  // lectura (T23): no se escribe ni se borra el setting viejo.
  const readLayout = (identity, metrics = {}) => {
    if (!identity || identity.userId !== user?.id) return null;
    let raw;
    try {
      raw = user.getFlag?.("mtrol", astrolabioLayoutFlagPath(identity.actorId)) ?? null;
    } catch {
      return null;
    }
    const own = raw && typeof raw === "object" ? raw : null;
    if (own && "x" in own && "y" in own) return sanitizeAstrolabioLayout(own);
    // Guardar solo el tamaño deja un layout sin posición: la legada sigue valiendo hasta que se arrastre el HUD.
    return sanitizeAstrolabioLayout({ ...legacyPositionToAstrolabioLayout(readActionHudPosition(settings), metrics), ...own });
  };
  // Una sola escritura granular sobre el User actual (claves punteadas de buildAstrolabioLayoutUpdate).
  const writeLayoutUpdate = ({ userId, update } = {}) => {
    if (!user || userId !== user.id) throw new Error(hudLocalize("MTROL.ActionHud.Error.CurrentUserOnly"));
    const keys = Object.keys(update ?? {});
    const prefix = "flags.mtrol.actionHud.layout.";
    if (!keys.length || keys.some(key => !key.startsWith(prefix))) {
      throw new Error(hudLocalize("MTROL.ActionHud.Warn.LayoutWriteFailed"));
    }
    // Copia mutable: Foundry escribe en el objeto de cambios (UAT 2026-12-25, D1). El payload construido
    // sigue congelado; solo se entrega una copia plana con las mismas claves punteadas.
    return user.update({ ...update });
  };
  const LAYOUT_NOTICES = Object.freeze({
    ASTROLABIO_LAYOUT_DRIFT: "MTROL.ActionHud.Warn.LayoutDrift",
    ASTROLABIO_LAYOUT_LOCKED_REMOTELY: "MTROL.ActionHud.Warn.LayoutLockedRemotely",
    ASTROLABIO_LAYOUT_WRITE_FAILED: "MTROL.ActionHud.Warn.LayoutWriteFailed",
    ASTROLABIO_SCALE_WRITE_FAILED: "MTROL.ActionHud.Warn.ScaleWriteFailed"
  });
  const notifyLayout = (_level, code, detail = {}) => {
    const key = LAYOUT_NOTICES[code];
    if (key) notify?.warn?.(hudFormat(key, { field: detail?.field ?? "" }));
  };
  // T20j: un updateUser del mismo usuario con lock:true para el actor del arrastre lo cancela.
  const observeLayoutChange = (changedUser, changes) => {
    if (!changedUser || changedUser.id !== user?.id) return false;
    const layouts = changes?.flags?.mtrol?.actionHud?.layout ?? {};
    const locked = new Set(Object.entries(layouts).filter(([, value]) => value?.lock === true).map(([actorId]) => actorId));
    for (const [key, value] of Object.entries(changes ?? {})) {
      const match = /^flags\.mtrol\.actionHud\.layout\.([A-Za-z0-9]{16})\.lock$/.exec(key);
      if (match && value === true) locked.add(match[1]);
    }
    let cancelled = false;
    for (const actorId of locked) {
      cancelled = app?.observeRemoteLayout?.({ userId: changedUser.id, actorId, lock: true }) === true || cancelled;
    }
    return cancelled;
  };
  const idle = () => Promise.all([...pending]);

  const controller = Object.freeze({
    isEnabled, setEnabled, toggle: () => setEnabled(!isEnabled()), getActor, getConfig, refresh, rerender, refreshTooltip,
    activateSlot, handleSlotKey, handleBankKey, handleCycleKey, handleToggleKey, handleSettingsKey, slotKeyPlate,
    planDrop, assignFromDrop, clearSlot, clearBank, renameBank, resetBankLabel, setTheme, selectBank, cycleBank, toggleConfigMode,
    isConfigMode: () => configMode, toggleDharma, isDharmaArmed: dharmaArmed, buildContext, describeSlot,
    getDharmaState: () => dharma, isIntentInvalidated: id => invalidatedIntents.has(id),
    observeDharmaIdentity, invalidateDharma, clearDharmaEvidence,
    getLayoutIdentity, readLayout, writeLayoutUpdate, notifyLayout, observeLayoutChange, idle
  });
  return controller;
}
