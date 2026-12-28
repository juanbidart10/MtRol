import {
  applyPendingQuantities,
  buildOwnOfferEntries,
  buildTradeAppRenderContext,
  removeOwnOfferEntry,
  upsertOwnOfferEntry
} from "../trade/trade-app-view-model.js";
import { MT_ICONS } from "./library/mt-icons.js";
import { describeObject, renderObjectTooltip } from "./library/mt-object-tooltip.js";
import { bindMtTooltip, createMtTooltipPresenter } from "./library/mt-tooltip.js";

const QUANTITY_SEND_DELAY_MS = 350;

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const ApplicationClass = HandlebarsApplicationMixin(ApplicationV2);

function clampQuantity(value, maximum) {
  const quantity = Math.floor(Number(value));
  const max = Math.max(1, Math.floor(Number(maximum) || 1));
  return Math.min(max, Math.max(1, Number.isFinite(quantity) ? quantity : 1));
}

export class MtrolTradeApp extends ApplicationClass {
  constructor(sessionId, { api, onClosed = null, ...options } = {}) {
    super({
      ...options,
      id: `mtrol-trade-app-${String(sessionId).replace(/[^A-Za-z0-9_-]/g, "-")}`
    });
    this.sessionId = String(sessionId);
    if (!api) throw new TypeError("MtrolTradeApp requiere la API canónica de Trade.");
    this.api = api;
    this.onClosed = onClosed;
    this.inspector = null;
    this.busy = false;
    this.editingConfirmedOffer = false;
    this.tooltip = createMtTooltipPresenter({ describe: key => this.#describeEntry(key), render: renderObjectTooltip });
  }

  // Cantidades cambiadas con − y + que esperan para enviarse juntas: { itemUuid → cantidad }.
  #pending = new Map();
  #pendingTimer = null;
  #entries = new Map();
  #keyRoot = null;

  static DEFAULT_OPTIONS = {
    classes: ["mtrol", "mt-ui", "mtrol-trade-app"],
    position: {
      width: 980,
      height: 680
    },
    window: {
      title: "Comercio MTROL",
      resizable: true
    }
  };

  static PARTS = {
    content: {
      template: "systems/mtrol/templates/apps/trade-app.html",
      scrollable: ["[data-trade-list='inventory']", "[data-trade-list='own']", "[data-trade-list='other']"]
    }
  };

  async _prepareContext(options = {}) {
    const base = await super._prepareContext(options);
    const session = this.api.getSession(this.sessionId);
    if (!session) return { ...base, unavailable: true };

    const view = await this.api.getMyTradeView(this.sessionId);
    return {
      ...base,
      icons: MT_ICONS,
      ...buildTradeAppRenderContext({
        session,
        view,
        inspector: this.inspector,
        busy: this.busy,
        editingConfirmedOffer: this.editingConfirmedOffer
      })
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element;
    root.querySelectorAll("[data-action]").forEach(element => {
      element.addEventListener("click", event => this.#onAction(event));
    });
    // La raíz sobrevive a los renders: su oyente se instala una sola vez.
    if (this.#keyRoot !== root) {
      this.#keyRoot = root;
      root.addEventListener("keydown", event => {
        if (event.key === "Escape" && this.inspector) {
          event.stopPropagation();
          this.inspector = null;
          this.render();
        }
      });
    }
    this.#entries = new Map([
      ...(context.myInventory?.items ?? []).map(entry => [`inventory:${entry.itemUuid}`, entry]),
      ...(context.myOffer ?? []).map(entry => [`own:${entry.itemUuid}`, entry]),
      ...(context.otherOffer ?? []).map(entry => [`other:${entry.itemUuid}`, entry])
    ]);
    this.tooltip.attach(root.querySelector(".mt-tooltip"));
    // Con el inspector abierto, el tooltip repetiría lo mismo y taparía las ofertas.
    if (!context.inspector?.selected) root.querySelectorAll("[data-trade-entry]").forEach(card => {
      const key = card.dataset.tradeEntry;
      bindMtTooltip(this.tooltip, card, key, () => root.querySelector(`[data-trade-entry="${CSS.escape(key)}"]`));
    });
    root.querySelectorAll("[data-trade-list='own'] [data-role='quantity']").forEach(input => {
      const row = input.closest("[data-item-uuid]");
      const pending = this.#pending.get(row.dataset.itemUuid);
      if (pending !== undefined) this.#showQuantity(row, pending);
      input.addEventListener("change", () => this.#queueQuantity(row, input.value, 0));
      input.addEventListener("keydown", event => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        input.blur();
      });
    });
    this.#syncPendingState();
  }

  #describeEntry(key) {
    const entry = this.#entries.get(key);
    return entry ? describeObject(entry) : null;
  }

  #showQuantity(row, quantity) {
    row.querySelector("[data-role='quantity']").value = String(quantity);
    const [less, more] = ["-1", "1"].map(step => row.querySelector(`[data-step="${step}"]`));
    const editable = !row.querySelector("[data-role='quantity']").disabled;
    if (less) less.disabled = !editable || quantity <= 1;
    if (more) more.disabled = !editable || quantity >= Number(row.dataset.maximum);
  }

  // Confirmar espera a que la cantidad en pantalla sea la de la sesión: nunca se confirma algo distinto de lo que se ve.
  #syncPendingState() {
    const waiting = this.#pending.size > 0;
    const confirm = this.element?.querySelector?.("[data-action='confirm']");
    if (confirm) confirm.disabled = waiting || this.busy;
  }

  /** Los toques seguidos de − y + se juntan en un solo envío con la revisión vigente. */
  #queueQuantity(row, value, delay = QUANTITY_SEND_DELAY_MS) {
    const quantity = clampQuantity(value, row.dataset.maximum);
    this.#pending.set(row.dataset.itemUuid, quantity);
    this.#showQuantity(row, quantity);
    this.#syncPendingState();
    this.#schedulePending(delay);
  }

  #schedulePending(delay) {
    clearTimeout(this.#pendingTimer);
    this.#pendingTimer = setTimeout(() => void this.#flushPending(), delay);
  }

  #dropPending() {
    clearTimeout(this.#pendingTimer);
    this.#pendingTimer = null;
    this.#pending.clear();
  }

  async #flushPending() {
    if (!this.#pending.size) return;
    if (this.busy) { this.#schedulePending(QUANTITY_SEND_DELAY_MS); return; }
    try {
      this.busy = true;
      this.#syncPendingState();
      await this.#setOwnOffer(entries => entries);
    } catch (error) {
      ui.notifications.error(error.message ?? "La acción de comercio fue rechazada.");
    } finally {
      this.busy = false;
      this.render();
    }
  }

  async close(options = {}) {
    this.#dropPending();
    this.tooltip.hide();
    const result = await super.close(options);
    this.onClosed?.();
    return result;
  }

  #getSessionAndParticipant() {
    const session = this.api.getSession(this.sessionId);
    const participantKey = Object.entries(session?.participants ?? {})
      .find(([, participant]) => participant.userId === game.user.id)?.[0];
    if (!session || !participantKey) throw new Error("La sesión local ya no está disponible.");
    return { session, participantKey };
  }

  #ownEntries(session, participantKey) {
    return buildOwnOfferEntries(session, participantKey);
  }

  async #setOwnOffer(transform) {
    const { session, participantKey } = this.#getSessionAndParticipant();
    const current = this.#ownEntries(session, participantKey);
    const entries = transform(applyPendingQuantities(current, this.#pending));
    this.#dropPending();
    // Volver con − y + a la cantidad original no es un cambio: no se gasta una revisión.
    if (JSON.stringify(entries) === JSON.stringify(current)) return;
    await this.api.setOffer({
      sessionId: session.id,
      participantKey,
      revision: session.revision,
      entries
    });
    this.editingConfirmedOffer = false;
  }

  async #onAction(event) {
    event.preventDefault();
    const button = event.currentTarget;
    const action = button.dataset.action;
    if (action === "inspect") this.tooltip.hide();

    if (action === "close-inspector") {
      this.inspector = null;
      this.render();
      return;
    }
    if (action === "unlock-offer") {
      this.editingConfirmedOffer = true;
      this.render();
      return;
    }
    if (this.busy) return;
    if (action === "update") {
      const row = button.closest("[data-item-uuid]");
      this.#queueQuantity(row, Number(row.querySelector("[data-role='quantity']").value) + Number(button.dataset.step));
      return;
    }
    // Una cantidad sin enviar cambia la oferta: primero se guarda y recién después se puede confirmar.
    if (action === "confirm" && this.#pending.size) return;

    try {
      this.busy = action !== "inspect";
      if (this.busy) this.render();
      if (action === "add") {
        const row = button.closest("[data-item-uuid]");
        // Agrega de a una unidad sobre lo ya ofrecido, contando lo que todavía espera para enviarse.
        const offered = this.#pending.get(row.dataset.itemUuid) ?? (Number(row.dataset.offered) || 0);
        const quantity = clampQuantity(offered + 1, row.dataset.maximum);
        await this.#setOwnOffer(entries => upsertOwnOfferEntry(entries, {
          itemUuid: row.dataset.itemUuid,
          itemId: row.dataset.itemId,
          quantity
        }));
      }

      if (action === "remove") {
        await this.#setOwnOffer(entries => removeOwnOfferEntry(
          entries,
          button.dataset.itemUuid
        ));
      }

      if (action === "clear") await this.#setOwnOffer(() => []);

      if (action === "accept") {
        const { session, participantKey } = this.#getSessionAndParticipant();
        await this.api.acceptSession({ sessionId: session.id, participantKey });
      }

      if (action === "confirm") {
        const { session, participantKey } = this.#getSessionAndParticipant();
        await this.api.confirm({
          sessionId: session.id,
          participantKey,
          revision: session.revision
        });
      }

      if (action === "cancel") {
        const { session, participantKey } = this.#getSessionAndParticipant();
        await this.api.cancel({ sessionId: session.id, participantKey });
      }

      if (action === "inspect") {
        this.inspector = this.api.inspectOfferItem(
          this.sessionId,
          button.dataset.itemUuid
        );
      }
    } catch (error) {
      ui.notifications.error(error.message ?? "La acción de comercio fue rechazada.");
    } finally {
      this.busy = false;
      this.render();
    }
  }
}
