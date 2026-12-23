// MT Action HUD (HUD-01): ApplicationV2 flotante sin marco (mismo patrón que MtrolTradeApp).
import { createActionHudTooltipPresenter } from "./action-hud-tooltip.js";
import { ACTION_HUD_DRAG_TYPES } from "./action-hud-model.js";
import { computeAstrolabioPlacement } from "./astrolabio/astrolabio-placement.js";
import { astrolabioSvgInstanceSuffix, instantiateAstrolabioSvg } from "./astrolabio/astrolabio-svg.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const ApplicationClass = HandlebarsApplicationMixin(ApplicationV2);

// Astrolabio (Fase 2): colocación SOLO de vista con la función pura de Fase 1 (escala 1 limitada al
// espacio disponible, x 0,5 / y 0,88). La persistencia normalizada {x,y,scale,lock} es Fase 3: el asa y
// la posición guardada siguen como en #15.
function viewportPlacement() {
  return computeAstrolabioPlacement({
    viewport: { width: globalThis.window?.innerWidth ?? 1280, height: globalThis.window?.innerHeight ?? 800 },
    insets: { top: 0, bottom: 0 },
    scale: 1
  });
}

function defaultPosition() {
  const placement = viewportPlacement();
  return { left: Math.max(0, Math.round(placement.left)), top: Math.max(0, Math.round(placement.top)) };
}

const BAR_TRANSFORM = /^translate\(0 -?\d+(?:\.\d+)?\)$/;
const ARC_OFFSET = /^\d+(?:\.\d+)?$/;

/**
 * Inserta los SVG dinámicos del Astrolabio (barras HP/MP y arco de enfriamiento) en los nodos
 * `[data-astrolabio-svg]` de un render. Cada SVG recibe ids únicos por aplicación + render + nodo
 * (astrolabioSvgInstanceSuffix): dos HUD montados o dos renders consecutivos nunca comparten ids ni
 * referencias. El texto es un SVG del sistema (verificado por SHA-256 en Fase 1), nunca datos de usuario;
 * se parsea con DOMParser y se importa como nodo (sin innerHTML). Una imagen externa no hereda variables
 * CSS: la traslación de la barra y el desplazamiento del arco se escriben como atributos.
 * Devuelve false si el render dejó de ser el vigente antes de terminar (no toca nodos viejos).
 */
export async function decorateAstrolabioSvgs(root, { appId, render, loadSvg, isCurrent = () => true, parser = null } = {}) {
  const targets = Array.from(root?.querySelectorAll?.("[data-astrolabio-svg]") ?? []);
  const domParser = parser ?? new globalThis.DOMParser();
  for (const [position, target] of targets.entries()) {
    const kind = target.dataset.astrolabioSvg;
    const text = await loadSvg(target.dataset.src);
    if (!isCurrent() || target.isConnected === false) return false;
    if (typeof text !== "string") continue;
    const svgText = instantiateAstrolabioSvg(text, astrolabioSvgInstanceSuffix({ appId, render, slot: position }));
    const doc = domParser.parseFromString(svgText, "image/svg+xml");
    const svg = doc?.documentElement;
    if (!svg || String(svg.nodeName).toLowerCase() !== "svg" || doc.querySelector?.("parsererror")) continue;
    for (const node of Array.from(svg.querySelectorAll?.("script, foreignObject") ?? [])) node.remove();
    svg.removeAttribute("aria-label");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    if (kind === "hp" || kind === "mp") {
      const transform = target.dataset.barTransform;
      const rect = svg.querySelector("clipPath rect");
      if (!rect || !BAR_TRANSFORM.test(transform ?? "")) continue;
      rect.removeAttribute("style");
      rect.setAttribute("transform", transform);
      svg.setAttribute("width", "320");
      svg.setAttribute("height", "320");
    } else if (kind === "cooldown") {
      const arc = target.dataset.arc;
      const circle = svg.querySelector("[stroke-dasharray]");
      if (!circle || !ARC_OFFSET.test(arc ?? "")) continue;
      circle.removeAttribute("style");
      circle.setAttribute("stroke-dashoffset", arc);
    } else {
      continue;
    }
    target.replaceChildren((target.ownerDocument ?? globalThis.document).importNode(svg, true));
  }
  return true;
}

function clampPosition({ left, top }) {
  const width = globalThis.window?.innerWidth ?? 1280;
  const height = globalThis.window?.innerHeight ?? 800;
  return {
    left: Math.min(Math.max(0, left), Math.max(0, width - 120)),
    top: Math.min(Math.max(0, top), Math.max(0, height - 60))
  };
}

export class MtrolActionHudApp extends ApplicationClass {
  constructor(controller, options = {}) {
    const saved = controller.getSavedPosition?.() ?? null;
    super({
      ...options,
      position: { ...defaultPosition(), ...(saved ? clampPosition(saved) : {}), width: "auto", height: "auto" }
    });
    this.controller = controller;
    // Tooltip abierto: sobrevive a los renders y se repinta ante invalidación (HUD-VISUAL).
    this.tooltip = createActionHudTooltipPresenter({ describe: index => this.controller.describeSlot(index) });
  }

  // Astrolabio: número de render (ids SVG únicos por render) y caché de texto SVG por instancia.
  #astrolabioRender = 0;
  #svgText = {};

  #loadSvg(url) {
    if (typeof url !== "string" || !url) return Promise.resolve(null);
    this.#svgText[url] ??= fetch(url).then(response => (response.ok ? response.text() : null)).catch(() => null);
    return this.#svgText[url];
  }

  // Invalidación del HUD-ENGINE-API: vuelve a pintar el tooltip abierto, solo lectura.
  refreshTooltip() {
    this.tooltip.refresh();
  }

  static DEFAULT_OPTIONS = {
    id: "mtrol-action-hud",
    tag: "section",
    classes: ["mtrol", "mtrol-action-hud-app"],
    window: { frame: false, positioned: true, title: "MT Action HUD" },
    position: { width: "auto", height: "auto" },
    actions: {
      activateSlot: MtrolActionHudApp.#onActivateSlot,
      selectBank: MtrolActionHudApp.#onSelectBank,
      prevBank: MtrolActionHudApp.#onPrevBank,
      nextBank: MtrolActionHudApp.#onNextBank,
      toggleConfig: MtrolActionHudApp.#onToggleConfig,
      toggleDharma: MtrolActionHudApp.#onToggleDharma,
      clearSlot: MtrolActionHudApp.#onClearSlot,
      resetBankLabel: MtrolActionHudApp.#onResetBankLabel,
      hideHud: MtrolActionHudApp.#onHideHud
    }
  };

  static PARTS = {
    hud: { template: "systems/mtrol/templates/apps/action-hud.html" }
  };

  async _prepareContext(options = {}) {
    const base = await super._prepareContext(options);
    return { ...base, ...this.controller.buildContext() };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element;
    root.dataset.theme = context.theme ?? "neutral";
    root.dataset.dharmaArmed = context.dharmaArmed ? "true" : "false";
    this.#applyAstrolabio(root, context);
    this.#bindHandle(root);
    this.#bindSlots(root);
    this.#bindPalette(root);
    this.#bindConfigInputs(root);
  }

  #applyAstrolabio(root, context) {
    const active = context.hasActor === true && Boolean(context.astrolabio);
    root.classList.toggle("is-astrolabio", active);
    if (!active) return;
    const placement = viewportPlacement();
    root.querySelector(".mtrol-astrolabio")?.style.setProperty("--mtrol-astrolabio-scale", String(placement.scale));
    const render = ++this.#astrolabioRender;
    void decorateAstrolabioSvgs(root, {
      appId: String(this.id),
      render,
      loadSvg: url => this.#loadSvg(url),
      isCurrent: () => this.#astrolabioRender === render
    }).catch(() => false);
    const config = root.querySelector(".mtrol-action-hud__config");
    if (config) {
      // Escape cierra el panel de ajustes y devuelve el foco al botón de ajustes (A-R2-04 §3).
      config.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        this.#focusAfterRender = "[data-action='toggleConfig']";
        this.controller.toggleConfigMode(false);
      });
    }
    if (this.#focusAfterRender) {
      root.querySelector(this.#focusAfterRender)?.focus?.();
      this.#focusAfterRender = null;
    }
  }

  #focusAfterRender = null;

  static #slotIndex(target) {
    return Number(target?.closest?.("[data-slot-index]")?.dataset?.slotIndex);
  }

  static async #onActivateSlot(event, target) {
    if (this.controller.isConfigMode()) return;
    const index = MtrolActionHudApp.#slotIndex(target);
    if (Number.isInteger(index)) await this.controller.activateSlot(index, { shiftKey: event.shiftKey === true });
  }

  static async #onSelectBank(_event, target) {
    const bank = Number(target?.dataset?.bankIndex);
    if (Number.isInteger(bank)) await this.controller.selectBank(bank);
  }

  static async #onPrevBank() { await this.controller.cycleBank(-1); }
  static async #onNextBank() { await this.controller.cycleBank(1); }
  static #onToggleConfig() {
    // Al abrir, el foco va al primer control del panel; al cerrar, vuelve al botón de ajustes.
    this.#focusAfterRender = this.controller.isConfigMode()
      ? "[data-action='toggleConfig']"
      : ".mtrol-action-hud__config input, .mtrol-action-hud__config select";
    this.controller.toggleConfigMode();
  }
  static #onToggleDharma() { this.controller.toggleDharma(); }
  static async #onHideHud() { await this.controller.setEnabled(false); }

  static async #onResetBankLabel(_event, target) {
    const bank = Number(target?.dataset?.bankIndex);
    if (Number.isInteger(bank)) await this.controller.resetBankLabel(bank);
  }

  static async #onClearSlot(event, target) {
    event.stopPropagation();
    const index = MtrolActionHudApp.#slotIndex(target);
    const bank = this.controller.getConfig().activeBank;
    if (Number.isInteger(index)) await this.controller.clearSlot(bank, index);
  }

  #bindHandle(root) {
    const handle = root.querySelector(".mtrol-action-hud__handle");
    if (!handle) return;
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startY = event.clientY;
      const origin = { left: Number(this.position.left) || 0, top: Number(this.position.top) || 0 };
      handle.setPointerCapture?.(event.pointerId);
      const move = moveEvent => {
        this.setPosition(clampPosition({ left: origin.left + moveEvent.clientX - startX, top: origin.top + moveEvent.clientY - startY }));
      };
      const up = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        void this.controller.savePosition({ left: this.position.left, top: this.position.top });
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }

  #bindSlots(root) {
    this.tooltip.attach(root.querySelector(".mtrol-action-hud__tooltip"));
    root.querySelectorAll("[data-slot-index]").forEach(slot => {
      const index = Number(slot.dataset.slotIndex);
      const showTooltip = () => this.tooltip.show(index);
      const hideTooltip = () => this.tooltip.hide();
      // Mismo tooltip de solo lectura con mouse y con foco de teclado (accesibilidad).
      slot.addEventListener("pointerenter", showTooltip);
      slot.addEventListener("pointerleave", hideTooltip);
      slot.addEventListener("focusin", showTooltip);
      slot.addEventListener("focusout", hideTooltip);
      slot.addEventListener("dragstart", event => {
        if (slot.dataset.empty === "true") return;
        const bank = this.controller.getConfig().activeBank;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", JSON.stringify({ type: ACTION_HUD_DRAG_TYPES.SLOT, bank, index }));
      });
      slot.addEventListener("dragover", event => {
        event.preventDefault();
        slot.classList.add("is-drop-target");
      });
      slot.addEventListener("dragleave", () => slot.classList.remove("is-drop-target"));
      slot.addEventListener("drop", event => {
        event.preventDefault();
        event.stopPropagation();
        slot.classList.remove("is-drop-target");
        const bank = this.controller.getConfig().activeBank;
        void this.controller.assignFromDrop(bank, index, event.dataTransfer?.getData("text/plain"));
      });
      slot.addEventListener("contextmenu", event => {
        if (!this.controller.isConfigMode()) return;
        event.preventDefault();
        void this.controller.clearSlot(this.controller.getConfig().activeBank, index);
      });
    });
  }

  #bindPalette(root) {
    root.querySelectorAll("[data-hud-drag]").forEach(entry => {
      entry.addEventListener("dragstart", event => {
        event.dataTransfer.effectAllowed = "copy";
        event.dataTransfer.setData("text/plain", entry.dataset.hudDrag);
      });
    });
  }

  #bindConfigInputs(root) {
    root.querySelectorAll("[data-bank-label]").forEach(input => {
      input.addEventListener("change", () => {
        void this.controller.renameBank(Number(input.dataset.bankLabel), input.value);
      });
    });
    root.querySelector("[data-hud-theme]")?.addEventListener("change", event => {
      void this.controller.setTheme(event.currentTarget.value);
    });
  }
}
