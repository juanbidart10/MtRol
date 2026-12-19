// MT Action HUD (HUD-01): ApplicationV2 flotante sin marco (mismo patrón que MtrolTradeApp).
import { createActionHudTooltipPresenter } from "./action-hud-tooltip.js";
import { ACTION_HUD_DRAG_TYPES } from "./action-hud-model.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const ApplicationClass = HandlebarsApplicationMixin(ApplicationV2);

const DEFAULT_WIDTH = 680;

function defaultPosition() {
  const width = globalThis.window?.innerWidth ?? 1280;
  const height = globalThis.window?.innerHeight ?? 800;
  return { left: Math.max(0, Math.round((width - DEFAULT_WIDTH) / 2)), top: Math.max(0, height - 170) };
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
    this.#bindHandle(root);
    this.#bindSlots(root);
    this.#bindPalette(root);
    this.#bindConfigInputs(root);
  }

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
  static #onToggleConfig() { this.controller.toggleConfigMode(); }
  static #onToggleDharma() { this.controller.toggleDharma(); }
  static async #onHideHud() { await this.controller.setEnabled(false); }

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
