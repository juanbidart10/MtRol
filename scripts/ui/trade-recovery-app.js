const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const ApplicationClass = HandlebarsApplicationMixin(ApplicationV2);

const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
const formatTime = value => value ? new Date(value).toLocaleString() : "—";

function pendingText({ name, quantity, owner, receiver, credited }) {
  const line = `${escape(name)} ×${quantity}, de ${escape(owner)} a ${escape(receiver)}`;
  return credited ? `${line} (ya entregado; falta descontarlo del origen)` : line;
}

// Qué se confirma en cada caso. Reintentar puede mover objetos y lo dice.
function confirmation(view) {
  if (view.action.id === "close-completed") {
    return "<p>La transferencia ya terminó. Se cierra el comercio como completado sin mover ningún objeto.</p>";
  }
  if (view.action.id === "close-reverted") {
    return "<p>Los objetos están como antes de comerciar. Se cierra el comercio y se liberan las reservas, sin mover ningún objeto.</p>";
  }
  const pending = view.pending.map(entry => `<li>${pendingText(entry)}</li>`).join("");
  return "<p>Esto <strong>puede mover objetos</strong>: termina el intercambio que ambos jugadores confirmaron.</p>" +
    (pending ? `<p>Falta transferir:</p><ul>${pending}</ul>` : "<p>No falta mover nada; sólo cerrar.</p>");
}

/** TRADE-GM-RECOVERY-01: comercios retenidos, por qué, y qué se puede hacer. */
export class MtrolTradeRecoveryApp extends ApplicationClass {
  constructor({ api, sessionId = null, onClosed = null, ...options } = {}) {
    super({ ...options, id: "mtrol-trade-recovery" });
    if (!api) throw new TypeError("MtrolTradeRecoveryApp requiere la API canónica de Trade.");
    this.api = api;
    this.onClosed = onClosed;
    this.selectedId = sessionId;
    this.view = null;
    this.notice = null;
    this.busy = false;
  }

  static DEFAULT_OPTIONS = {
    classes: ["mtrol", "mt-ui", "mtrol-trade-audit-history", "mtrol-trade-recovery"],
    position: { width: 1000, height: 640 },
    window: { title: "Comercios en revisión", resizable: true }
  };

  static PARTS = {
    content: { template: "systems/mtrol/templates/apps/trade-recovery-app.html" }
  };

  select(sessionId) {
    this.selectedId = String(sessionId);
    this.notice = null;
    return this.render();
  }

  // Cada render vuelve a diagnosticar: la ventana no guarda evidencia propia.
  async _prepareContext(options = {}) {
    const base = await super._prepareContext(options);
    if (!game.user?.isGM) return { ...base, forbidden: true };
    try {
      const reviews = this.api.listReviews();
      if (!reviews.some(({ sessionId }) => sessionId === this.selectedId)) {
        this.selectedId = this.notice ? null : reviews[0]?.sessionId ?? null;
      }
      const view = this.selectedId ? await this.api.getRecoveryView(this.selectedId) : null;
      this.view = view?.closed ? null : view;
      return {
        ...base,
        reviews: reviews.map(entry => ({
          ...entry, sinceText: formatTime(entry.since), selected: entry.sessionId === this.selectedId
        })),
        countText: reviews.length === 1 ? "1 retenido" : `${reviews.length} retenidos`,
        view: this.view && {
          ...this.view,
          discrepancy: this.view.discrepancy && { ...this.view.discrepancy, atText: formatTime(this.view.discrepancy.at) }
        },
        notice: this.notice,
        busy: this.busy
      };
    } catch (error) {
      this.view = null;
      return { ...base, unavailable: true, error: error.message };
    }
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.element.querySelectorAll("[data-session-id]").forEach(button =>
      button.addEventListener("click", () => { if (!this.busy) this.select(button.dataset.sessionId); }));
    this.element.querySelectorAll("[data-recovery-action]").forEach(button =>
      button.addEventListener("click", event => {
        event.preventDefault();
        this.#onAction(button.dataset.recoveryAction);
      }));
  }

  async close(options = {}) {
    const result = await super.close(options);
    this.onClosed?.();
    return result;
  }

  async #onAction(action) {
    if (this.busy) return;
    if (action === "reevaluate") {
      this.notice = null;
      return this.render();
    }
    if (action === "export") return this.#export();
    return this.#recover();
  }

  async #export() {
    try {
      const report = await this.api.getRecoveryReport(this.selectedId);
      const save = foundry.utils.saveDataToFile ?? globalThis.saveDataToFile;
      const name = String(report.sessionId).replace(/[^A-Za-z0-9_-]/g, "-");
      save(JSON.stringify(report, null, 2), "application/json", `comercio-en-revision-${name}.json`);
    } catch (error) {
      ui.notifications.error(error.message ?? "No se pudo exportar el informe.");
    }
  }

  async #recover() {
    // Lo que se confirma es exactamente lo que está en pantalla al hacer clic.
    const view = this.view;
    if (!view?.action) return;
    this.busy = true;
    try {
      const confirmed = await DialogV2.confirm({
        window: { title: view.action.label },
        content: `<p><strong>${escape(view.title)}</strong></p>${confirmation(view)}`,
        yes: { label: view.action.label },
        no: { label: "Volver" },
        modal: true
      });
      if (!confirmed) return;
      this.render();
      const { sessionId, executionId, verdict: expectedVerdict, evidence } = view;
      this.notice = describeOutcome(await this.api.recoverByGM({ sessionId, executionId, expectedVerdict, evidence }));
    } catch (error) {
      this.notice = describeRejection(error);
    } finally {
      this.busy = false;
      this.render();
    }
  }
}

export function describeOutcome(result) {
  if (result.outcome === "closed") {
    return {
      ok: true,
      text: result.state === "COMPLETED" ? "El comercio quedó cerrado como completado." : "El comercio quedó cerrado como revertido y las reservas se liberaron."
    };
  }
  return {
    ok: false,
    text: `El comercio no se cerró y sigue en revisión, con sus reservas. ${result.itemsChanged
      ? "Durante la acción cambiaron objetos: revisá las cantidades."
      : "Los objetos están como antes de la acción."}`
  };
}

const REJECTIONS = Object.freeze({
  TRADE_EVIDENCE_CHANGED: "Los datos cambiaron desde que los viste. No se hizo nada: revisalos y confirmá de nuevo.",
  TRADE_EVIDENCE_INSUFFICIENT: "La evidencia no alcanza para cerrar el comercio. No se hizo nada.",
  TRADE_SESSION_ALREADY_CLOSED: "El comercio ya estaba cerrado. No se hizo nada.",
  TRADE_EXECUTION_LIVE: "El intercambio todavía se está ejecutando. No se hizo nada.",
  NOT_PRIMARY_GM: "Dejaste de ser el GM principal. Lo sigue el GM principal actual."
});

export function describeRejection(error) {
  return {
    ok: false,
    text: REJECTIONS[error?.reasonCode] ??
      "No se pudo comprobar el resultado. Reevaluá la evidencia antes de volver a intentar."
  };
}
