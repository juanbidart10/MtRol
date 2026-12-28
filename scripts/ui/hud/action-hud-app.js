// MT Action HUD (HUD-01): ApplicationV2 flotante sin marco (mismo patrón que MtrolTradeApp).
import { handleHudDharmaEscape } from "./action-hud-dharma-escape.js";
import { hudFormat } from "./action-hud-i18n.js";
import { createActionHudConfigurator } from "./action-hud-configurator.js";
import { createActionHudTooltipPresenter } from "./action-hud-tooltip.js";
import { bindMtTooltip } from "../library/mt-tooltip.js";
import { ACTION_HUD_DRAG_TYPES } from "./action-hud-model.js";
import { computeAstrolabioConfigPanel, computeAstrolabioPlacement } from "./astrolabio/astrolabio-placement.js";
import { astrolabioKeyboardDragAction, createAstrolabioDragSession } from "./astrolabio/astrolabio-drag-session.js";
import { createAstrolabioScaleSession, percentToScale, scaleToPercent } from "./astrolabio/astrolabio-scale-session.js";
import { astrolabioSvgInstanceSuffix, instantiateAstrolabioSvg } from "./astrolabio/astrolabio-svg.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const ApplicationClass = HandlebarsApplicationMixin(ApplicationV2);

// Astrolabio: colocación desde el layout normalizado {x,y,scale,lock} por usuario + actor (Fase 3A, D-04),
// con la función pura de Fase 1. Sin layout (o sin actor) se usa el default x 0,5 / y 0,88 / escala 1.
function viewportMetrics() {
  return {
    viewport: { width: globalThis.window?.innerWidth ?? 1280, height: globalThis.window?.innerHeight ?? 800 },
    insets: { top: 0, bottom: 0 }
  };
}

function placementFor(layout) {
  return computeAstrolabioPlacement({ ...viewportMetrics(), scale: layout?.scale ?? 1, x: layout?.x, y: layout?.y });
}

function pxPosition(placement) {
  return { left: Math.max(0, Math.round(placement.left)), top: Math.max(0, Math.round(placement.top)) };
}

const SCALE_KEYS = Object.freeze(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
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

export class MtrolActionHudApp extends ApplicationClass {
  constructor(controller, options = {}) {
    const identity = controller.getLayoutIdentity?.() ?? null;
    const layout = identity ? controller.readLayout?.(identity, viewportMetrics()) ?? null : null;
    super({
      ...options,
      position: { ...pxPosition(placementFor(layout)), width: "auto", height: "auto" }
    });
    this.controller = controller;
    // Fase 3A: un único gesto de arrastre por app; sobrevive a la instancia pero se cancela en cada render.
    this.#drag = createAstrolabioDragSession({
      getIdentity: () => this.controller.getLayoutIdentity?.() ?? null,
      readLayout: id => this.controller.readLayout?.(id, viewportMetrics()) ?? null,
      writeUpdate: payload => this.controller.writeLayoutUpdate(payload),
      getFree: snapshot => {
        const placement = placementFor(snapshot);
        return { x: placement.freeX, y: placement.freeY };
      },
      preview: position => this.#placeAt({ ...position, scale: this.#layoutScale }),
      restore: target => this.#placeAt(target),
      notify: (level, code, detail) => this.controller.notifyLayout?.(level, code, detail)
    });
    // HUD-SIZE-01: vista previa y guardado del tamaño elegido en el panel de ajustes.
    this.#scale = createAstrolabioScaleSession({
      getIdentity: () => this.controller.getLayoutIdentity?.() ?? null,
      readLayout: id => this.controller.readLayout?.(id, viewportMetrics()) ?? null,
      writeUpdate: payload => this.controller.writeLayoutUpdate(payload),
      preview: layout => this.#placeAt(layout),
      restore: () => this.#placeFromLayout(),
      notify: (level, code, detail) => this.controller.notifyLayout?.(level, code, detail)
    });
    // Tooltip abierto: sobrevive a los renders y se repinta ante invalidación (HUD-VISUAL).
    this.tooltip = createActionHudTooltipPresenter({ describe: key => this.controller.describeSlot(key) });
    this.configurator = createActionHudConfigurator({ controller, tooltip: this.tooltip });
  }

  // Astrolabio: número de render (ids SVG únicos por render) y caché de texto SVG por instancia.
  #astrolabioRender = 0;
  #svgText = {};
  #drag = null;
  #scale = null;
  #heldPanel = null;
  #layoutScale = 1;
  #lastPlacement = null;
  #dragCleanup = null;
  #onResize = () => {
    this.#heldPanel = null;
    this.#placeFromLayout();
  };

  // Solo vista: coloca el contenedor según un layout. Nunca escribe.
  #placeAt(layout) {
    const placement = placementFor(layout);
    this.#layoutScale = placement.requestedScale;
    this.#lastPlacement = placement;
    this.element?.querySelector?.(".mtrol-astrolabio")?.style.setProperty("--mtrol-astrolabio-scale", String(placement.scale));
    const position = pxPosition(placement);
    this.setPosition(position);
    this.#placeConfigPanel(position);
    this.#syncScaleControl(placement);
    return placement;
  }

  // El panel cuelga del HUD: se traduce su lugar en pantalla a un desplazamiento relativo. Mientras se desliza el
  // control queda quieto (#heldPanel); si siguiera al HUD, el control se correría bajo el puntero y el valor saltaría.
  #placeConfigPanel(hud) {
    const style = this.element?.querySelector?.(".mtrol-action-hud__config")?.style;
    if (!style) return;
    const panel = this.#heldPanel ?? computeAstrolabioConfigPanel({ ...viewportMetrics(), hud });
    style.setProperty("--mtrol-astrolabio-config-x", `${panel.left - hud.left}px`);
    style.setProperty("--mtrol-astrolabio-config-y", `${panel.bottom - hud.top}px`);
    style.setProperty("--mtrol-astrolabio-config-max-height", `${panel.maxHeight}px`);
  }

  #syncScaleControl(placement) {
    const input = this.element?.querySelector?.("[data-hud-scale]");
    if (!input) return;
    const percent = scaleToPercent(placement.requestedScale);
    const effective = Math.round(placement.scale * 100);
    const text = effective < percent
      ? hudFormat("MTROL.ActionHud.UI.HudSizeLimited", { percent, effective })
      : hudFormat("MTROL.ActionHud.UI.HudSizeValue", { percent });
    input.value = String(percent);
    input.setAttribute("aria-valuetext", text);
    const output = this.element.querySelector("[data-hud-scale-value]");
    if (output) output.textContent = text;
    const reset = this.element.querySelector("[data-action='resetScale']");
    if (reset) reset.disabled = percent === 100;
  }

  #placeFromLayout() {
    const identity = this.controller.getLayoutIdentity?.() ?? null;
    const layout = identity ? this.controller.readLayout?.(identity, viewportMetrics()) ?? null : null;
    // Un tamaño confirmado que todavía se está guardando manda sobre el guardado anterior.
    const pending = layout ? this.#scale?.pendingScale(identity) ?? null : null;
    return this.#placeAt(pending === null ? layout : { ...layout, scale: pending });
  }

  /** T20j: bloqueo remoto para la misma identidad durante el arrastre → cancelación sin escritura. */
  observeRemoteLayout(change) {
    return this.#drag?.observeRemoteLayout(change) === true;
  }

  async _onClose(options) {
    this.#cancelDrag("CLOSE");
    this.#cancelScalePreview();
    this.tooltip.hide();
    globalThis.window?.removeEventListener?.("resize", this.#onResize);
    return super._onClose?.(options);
  }

  #cancelDrag(reason) {
    this.#dragCleanup?.();
    this.#dragCleanup = null;
    this.#drag?.cancel(reason);
  }

  #cancelScalePreview() {
    this.#heldPanel = null;
    this.#scale?.cancel();
  }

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
      resetScale: MtrolActionHudApp.#onResetScale,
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
    // AST-01 §5: un rerender (cambio de actor incluido) cancela cualquier arrastre en curso sin escribir.
    this.#cancelDrag("RERENDER");
    this.#cancelScalePreview();
    globalThis.window?.removeEventListener?.("resize", this.#onResize);
    globalThis.window?.addEventListener?.("resize", this.#onResize);
    this.#bindDharmaEscape(root);
    this.#applyAstrolabio(root, context);
    this.#restoreInvalidatedFocus(root);
    this.#bindHandle(root, context);
    this.#bindSlots(root);
    this.#bindPalette(root);
    this.#bindConfigInputs(root);
    this.configurator.bind(root);
    this.#raiseConfigurator(root, context.configMode === true);
  }

  // Abierto, el configurador se comporta como una ventana más: pasa al frente al abrirse y al tocarlo.
  // Al cerrarlo, el HUD vuelve a su capa de siempre (debajo de las ventanas).
  #raised = false;
  #raiseConfigurator(root, open) {
    if (open) {
      if (!this.#raised) this.bringToFront?.();
      root.querySelector(".mtrol-action-hud__config")?.addEventListener("pointerdown", () => this.bringToFront?.(), true);
    } else if (this.#raised) {
      root.style.removeProperty("z-index");
    }
    this.#raised = open;
  }

  #applyAstrolabio(root, context) {
    const active = context.hasActor === true && Boolean(context.astrolabio);
    root.classList.toggle("is-astrolabio", active);
    if (!active) return;
    this.#placeFromLayout();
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
        if (this.configurator.dismiss()) return;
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
  #dharmaEscapeRoot = null;
  #invalidatedSlot = null;

  // T31j: mientras el Dharma esté en INVALIDATED, cada rerender devuelve el foco a la ranura activada, solo si el
  // foco quedó en body/null (se perdió con el reemplazo del DOM); nunca lo saca de otro campo. Fuera de INVALIDATED
  // la ranura recordada se olvida en IDLE/ARMED (en PROMPTING/EXECUTING se conserva hasta el resultado).
  #restoreInvalidatedFocus(root) {
    const kind = this.controller.getDharmaState?.()?.kind;
    if (kind === "IDLE" || kind === "ARMED") { this.#invalidatedSlot = null; return; }
    if (kind !== "INVALIDATED" || !this.#invalidatedSlot || !root) return;
    const doc = globalThis.document;
    const active = doc?.activeElement ?? null;
    if (active && active !== doc?.body) return;
    root.querySelector(this.#invalidatedSlot)?.focus?.();
  }

  // T31j (UAT 2026-12-25): Escape con el foco dentro del HUD o de su panel limpia la evidencia de Dharma.
  // Un solo oyente por raíz (la raíz sobrevive a los rerender); no consume la tecla.
  #bindDharmaEscape(root) {
    if (!root || this.#dharmaEscapeRoot === root) return;
    this.#dharmaEscapeRoot = root;
    root.addEventListener("keydown", event => {
      if (handleHudDharmaEscape(event, this.controller)) this.#focusAfterRender ??= MtrolActionHudApp.#focusedSlotSelector(event.target);
    });
  }

  static #focusedSlotSelector(target) {
    const index = MtrolActionHudApp.#slotIndex(target);
    return Number.isInteger(index) ? `[data-slot-index="${index}"] .mtrol-action-hud__slot-button` : null;
  }

  static #slotIndex(target) {
    return Number(target?.closest?.("[data-slot-index]")?.dataset?.slotIndex);
  }

  static async #onActivateSlot(event, target) {
    if (this.controller.isConfigMode()) return;
    const index = MtrolActionHudApp.#slotIndex(target);
    if (!Number.isInteger(index)) return;
    // El rerender por la activación o por una invalidación reemplaza la ranura: el foco vuelve a ella, para que
    // Escape (T31j) y la siguiente activación por teclado sigan en el HUD.
    // Solo se recuerda la ranura: el foco no se mueve en una activación normal (el jugador puede estar escribiendo
    // en otro campo). Se devuelve únicamente si la activación deja el Dharma en INVALIDATED (#restoreInvalidatedFocus).
    this.#invalidatedSlot = MtrolActionHudApp.#focusedSlotSelector(target);
    await this.controller.activateSlot(index, { shiftKey: event.shiftKey === true });
    this.#restoreInvalidatedFocus(this.element);
    // UAT R8 (2026-12-26): con «Cancelar» el foco sigue en el botón del diálogo cuando la activación termina y se
    // pierde (body) recién al cerrarse el diálogo, sin rerender del HUD. Se reintenta unas veces más; cada intento
    // conserva las mismas reglas (solo INVALIDATED, solo si el foco quedó en body/null).
    for (const delay of MtrolActionHudApp.#FOCUS_RETRY_MS) {
      globalThis.setTimeout?.(() => this.#restoreInvalidatedFocus(this.element), delay);
    }
  }

  static #FOCUS_RETRY_MS = Object.freeze([0, 100, 300, 600]);

  static async #onSelectBank(_event, target) {
    const bank = Number(target?.dataset?.bankIndex);
    if (!Number.isInteger(bank)) return;
    this.configurator.forgetBank();
    await this.controller.selectBank(bank);
  }

  static async #onPrevBank() { await this.controller.cycleBank(-1); }
  static async #onNextBank() { await this.controller.cycleBank(1); }
  // Al abrir, el foco va al primer control del panel; al cerrar, vuelve al botón de ajustes.
  // Lo usan el botón y el atajo de ajustes (A-R2-04 §2).
  prepareConfigFocus(opening) {
    this.#focusAfterRender = opening
      ? "[data-library-search]"
      : "[data-action='toggleConfig']";
  }

  static #onToggleConfig() {
    this.prepareConfigFocus(!this.controller.isConfigMode());
    this.controller.toggleConfigMode();
  }
  static #onToggleDharma() { this.controller.toggleDharma(); }
  static async #onHideHud() { await this.controller.setEnabled(false); }

  static async #onResetBankLabel(_event, target) {
    const bank = Number(target?.dataset?.bankIndex);
    if (Number.isInteger(bank)) await this.controller.resetBankLabel(bank);
  }

  static async #onResetScale() {
    // El botón queda deshabilitado al 100 %: el foco pasa al control para no perderse.
    this.element?.querySelector?.("[data-hud-scale]")?.focus?.();
    this.#heldPanel = null;
    await this.#scale.commit(1);
  }

  static async #onClearSlot(event, target) {
    event.stopPropagation();
    const index = MtrolActionHudApp.#slotIndex(target);
    const bank = this.controller.getConfig().activeBank;
    if (Number.isInteger(index)) await this.controller.clearSlot(bank, index);
  }

  // Fase 3A · AST-01: el retrato (asa) traduce eventos de puntero a la sesión de arrastre. pointermove solo
  // previsualiza; pointerup confirma con relectura; pointercancel y lostpointercapture cancelan (0 escrituras).
  #bindHandle(root, context = {}) {
    const handle = root.querySelector(".mtrol-action-hud__handle");
    if (!handle || context.hasActor !== true) return;
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      if (!this.#drag.start({ pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY })) return;
      event.preventDefault();
      handle.setPointerCapture?.(event.pointerId);
      let ended = false;
      const point = pointerEvent => ({ pointerId: pointerEvent.pointerId, clientX: pointerEvent.clientX, clientY: pointerEvent.clientY });
      const move = moveEvent => { this.#drag.move(point(moveEvent)); };
      const detach = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", cancel);
        handle.removeEventListener("lostpointercapture", lost);
      };
      const up = upEvent => {
        if (upEvent.pointerId !== event.pointerId) return;
        ended = true;
        detach();
        this.#dragCleanup = null;
        handle.releasePointerCapture?.(upEvent.pointerId);
        void this.#drag.end(point(upEvent));
      };
      const cancel = () => { detach(); this.#dragCleanup = null; this.#drag.cancel("POINTER_CANCEL"); };
      const lost = () => { if (!ended) cancel(); };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", cancel);
      handle.addEventListener("lostpointercapture", lost);
      this.#dragCleanup = detach;
    });
    // Fase 3B · T28: alternativa por teclado al arrastre. Puntero virtual: flechas previsualizan, Enter/Espacio
    // confirman con la misma relectura y escritura única, Escape o perder el foco cancelan (0 escrituras).
    const KEYBOARD = "keyboard";
    let virtual = null;
    handle.addEventListener("keydown", event => {
      const action = astrolabioKeyboardDragAction(event.key, { shiftKey: event.shiftKey === true });
      if (!action) return;
      const active = this.#drag.state === "dragging" && virtual !== null;
      if (action.move) {
        if (!active) {
          virtual = { pointerId: KEYBOARD, clientX: 0, clientY: 0 };
          if (!this.#drag.start(virtual)) { virtual = null; return; }
        }
        event.preventDefault();
        event.stopPropagation();
        virtual.clientX += action.move.dx;
        virtual.clientY += action.move.dy;
        this.#drag.move(virtual);
        return;
      }
      if (!active) return; // Enter/Escape sin gesto: comportamiento de Foundry intacto
      event.preventDefault();
      event.stopPropagation();
      const point = { ...virtual };
      virtual = null;
      if (action.commit) void this.#drag.end(point);
      else this.#drag.cancel("KEYBOARD_ESCAPE");
    });
    handle.addEventListener("blur", () => {
      if (virtual === null) return;
      virtual = null;
      this.#drag.cancel("BLUR");
    });
  }

  #bindSlots(root) {
    this.tooltip.attach(root.querySelector(".mtrol-action-hud__tooltip"));
    root.querySelectorAll("[data-slot-index]").forEach(slot => {
      const index = Number(slot.dataset.slotIndex);
      const inPanel = Boolean(slot.closest(".mtrol-action-hud__config"));
      // Mismo tooltip de solo lectura con mouse y con foco de teclado (accesibilidad). El HUD y el configurador
      // muestran las mismas ranuras: cada una se busca en su propio lugar después de un redibujado.
      const scope = inPanel ? ".mtrol-action-hud__config" : ".mtrol-astrolabio__stage";
      bindMtTooltip(this.tooltip, slot, index, () => this.element?.querySelector?.(`${scope} [data-slot-index="${index}"]`),
        { allowed: () => !(this.controller.isConfigMode() && this.configurator.isAsking()) });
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
        const raw = event.dataTransfer?.getData("text/plain");
        // Con el configurador abierto, tapar una acción pide confirmación.
        if (this.controller.isConfigMode()) void this.configurator.drop(index, raw);
        else void this.controller.assignFromDrop(this.controller.getConfig().activeBank, index, raw);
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
    this.#bindScaleControl(root.querySelector("[data-hud-scale]"));
  }

  // HUD-SIZE-01: `input` previsualiza sin escribir; `change` (soltar el control o cada paso de teclado) guarda.
  #bindScaleControl(input) {
    if (!input) return;
    input.addEventListener("input", () => {
      this.#heldPanel ??= computeAstrolabioConfigPanel({ ...viewportMetrics(), hud: pxPosition(this.#lastPlacement) });
      input.closest(".mtrol-action-hud__config")?.classList.add("is-previewing");
      this.#scale.preview(percentToScale(input.value));
    });
    input.addEventListener("change", () => {
      // Chromium también emite `change` si un redibujado quita el control a mitad del gesto: queda el tamaño a la vista.
      this.#heldPanel = null;
      input.closest(".mtrol-action-hud__config")?.classList.remove("is-previewing");
      void this.#scale.commit(percentToScale(input.value));
    });
    // Las flechas ajustan el tamaño; que no lleguen a los atajos de Foundry (mover token o cámara).
    input.addEventListener("keydown", event => {
      if (SCALE_KEYS.includes(event.key)) event.stopPropagation();
    });
  }
}
