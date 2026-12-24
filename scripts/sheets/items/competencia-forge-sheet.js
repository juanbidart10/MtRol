// FORGE-01 V1b — Forja de Habilidades: editor de las habilidades.
//
// Trabaja sobre un borrador. Sólo «Guardar habilidad» escribe, y siempre por el
// comando de la autoridad; Cancelar y cerrar descartan.
import { requestCompetenceForgeSave } from "../../competencies/competence-forge-client.js";
import { logger } from "../../utils/logger.js";
import { captureForgeCaret, restoreForgeCaret, syncCompetenceForgeForm } from "./competencia-forge-dom.js";
import { CompetenceForgeSession } from "./competencia-forge-session.js";
import { buildCompetenceForgeViewModel, describeForgeConflicts } from "./competencia-forge-view-model.js";

const { ItemSheet } = foundry.appv1.sheets;

const DESIGN_RATIO = 1024 / 1536;
const PREFERRED_WIDTH = 1200;
const VIEWPORT_MARGIN = 60;

function initialSize() {
  const width = Math.min(PREFERRED_WIDTH, (globalThis.innerWidth || PREFERRED_WIDTH) - VIEWPORT_MARGIN);
  const height = Math.min(Math.round(width * DESIGN_RATIO), (globalThis.innerHeight || PREFERRED_WIDTH) - VIEWPORT_MARGIN);
  return { width, height };
}

export class CompetenciaForgeSheet extends ItemSheet {
  // Un borrador por apertura. Cerrar lo suelta: todo lo que llegue después con
  // el borrador anterior (eventos, imagen elegida, respuestas) se ignora.
  #session = null;
  #captured = null;
  #renderedEditable = null;
  #openSections = [];
  #refreshId = 0;
  #savingSession = null;

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ["mtrol-forja"],
      ...initialSize(),
      resizable: true,
      scrollY: [".window-content"],
      // El borrador se guarda sólo con el botón.
      submitOnChange: false,
      submitOnClose: false,
      closeOnSubmit: false
    });
  }

  get template() {
    return `systems/${game.system.id}/templates/items/competencia-forge.html`;
  }

  get title() {
    return "Forja de Habilidades";
  }

  get #canEdit() {
    return game.user.isGM === true && this.isEditable !== false;
  }

  get #draft() {
    this.#session ??= new CompetenceForgeSession(this.item);
    return this.#session;
  }

  getData() {
    const editable = this.#canEdit, session = this.#draft;
    this.#captured = session.capture();
    return buildCompetenceForgeViewModel(this.item, {
      draft: session.draft, editable, errors: editable ? session.validate() : null
    });
  }

  // Un cambio ajeno actualiza la ventana abierta sin reconstruirla. Si hay que
  // reconstruirla, se devuelve el cursor a su lugar.
  async _render(force, options) {
    if (!force && this.rendered && this.form && this.#session && this.#renderedEditable === this.#canEdit) {
      return this.#refresh(this.#session);
    }
    const caret = captureForgeCaret(this.form);
    await super._render(force, options);
    restoreForgeCaret(this.form, caret);
  }

  _getHeaderButtons() {
    // Hay un solo editor de habilidades: no se ofrece elegir otro.
    return super._getHeaderButtons().filter(button => button.class !== "configure-sheet");
  }

  // La plantilla ya define qué queda deshabilitado; así Cerrar sigue disponible.
  _disableFields() {}

  activateListeners(html) {
    const form = html[0] ?? html, session = this.#draft;
    session.show(this.#captured ?? session.capture());
    this.#renderedEditable = this.#canEdit;
    // El borrador reemplaza al selector de imagen de Foundry, que guarda directo.
    form.querySelector("[data-edit]")?.removeAttribute("data-edit");
    super.activateListeners(html);
    for (const section of form.querySelectorAll("[data-forge-section]")) {
      const { forgeSection } = section.dataset;
      section.open = this.#openSections.includes(forgeSection);
      section.addEventListener("toggle", () => {
        this.#openSections = this.#openSections.filter(id => id !== forgeSection);
        if (section.open) this.#openSections.push(forgeSection);
      });
    }
    form.addEventListener("click", event => {
      const action = event.target.closest?.("[data-action]")?.dataset.action;
      if (action) this.#runAction(action, session);
    });
    if (!this.#canEdit) return;
    form.addEventListener("input", event => this.#edit(event.target, session));
    form.addEventListener("change", event => this.#edit(event.target, session));
  }

  #isLive(session) {
    return this.#session === session;
  }

  #edit(control, session) {
    if (this.#isLive(session) && this.#canEdit && session.editControl(control)) return this.#refresh(session);
  }

  #runAction(action, session) {
    if (!this.#isLive(session)) return undefined;
    if (action === "cancel") return this.close();
    if (!this.#canEdit) return undefined;
    switch (action) {
      case "save": return this.#save(session);
      case "edit-image": return this.#pickImage(session);
      case "level-up": return this.#changeLevel(1, session);
      case "level-down": return this.#changeLevel(-1, session);
      default: return undefined;
    }
  }

  #changeLevel(step, session) {
    const level = Number(session.projected.system.nivel) || 1;
    session.setField("system.nivel", Math.min(5, Math.max(1, level + step)));
    return this.#refresh(session);
  }

  #pickImage(session) {
    const picker = new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current: session.projected.img,
      callback: path => {
        if (!this.#isLive(session)) return;
        session.setField("img", path);
        this.#refresh(session);
      }
    });
    return picker.browse();
  }

  // Actualiza la pantalla sin reconstruirla: conserva el foco y el cursor.
  async #refresh(session) {
    const id = ++this.#refreshId;
    const data = this.getData(), captured = this.#captured;
    const html = await foundry.applications.handlebars.renderTemplate(this.template, data);
    if (id !== this.#refreshId || !this.#isLive(session) || !this.form) return;
    const next = document.createElement("template");
    next.innerHTML = html;
    syncCompetenceForgeForm(this.form, next.content.querySelector("form"), field => session.hasEdited(field));
    session.show(captured);
  }

  // Cualquier envío del formulario termina en la misma ruta de guardado.
  async _updateObject() {
    return this.#session ? this.#save(this.#session) : false;
  }

  async #save(session) {
    if (this.#savingSession === session || !this.#canEdit) return false;
    if (!session.dirty) return this.close();
    const errors = session.validate();
    if (errors.length) {
      ui.notifications.warn(errors.join(" "));
      return false;
    }
    this.#savingSession = session;
    try {
      const result = await requestCompetenceForgeSave(this.item.uuid, session.changes);
      if (result.status === "conflict") {
        if (this.#isLive(session)) await this.#resolveConflicts(result.conflicts, session);
        else ui.notifications.warn("No se guardó la habilidad: otra persona la modificó.");
        return false;
      }
      if (result.status === "invalid") {
        ui.notifications.warn(result.errors.join(" "));
        return false;
      }
      ui.notifications.info("Habilidad guardada.");
      // Si la ventana ya se cerró, y quizá se reabrió, no hay nada que cerrar.
      return this.#isLive(session) ? await this.close() : true;
    } catch (error) {
      // El borrador queda intacto: reintentar no guarda dos veces.
      logger.error("SHEET", "competence forge save failed", { itemUuid: this.item.uuid, error });
      ui.notifications.error(error.message);
      return false;
    } finally {
      if (this.#savingSession === session) this.#savingSession = null;
    }
  }

  async #resolveConflicts(conflicts, session) {
    const escape = value => foundry.utils.escapeHTML(String(value));
    const rows = describeForgeConflicts(this.item, conflicts).map(({ label, current, draft }) =>
      `<li><strong>${escape(label)}</strong><br>Actual: ${escape(current)}<br>Tuyo: ${escape(draft)}</li>`).join("");
    const choice = await foundry.applications.api.DialogV2.wait({
      window: { title: "Otra persona modificó esta habilidad" },
      content: `<p>No se guardó nada. Estos campos cambiaron mientras los editabas:</p><ul>${rows}</ul>`,
      rejectClose: false,
      buttons: [
        { action: "current", label: "Conservar los actuales", default: true },
        { action: "draft", label: "Usar los míos" }
      ]
    });
    if (!this.#isLive(session)) return;
    if (choice === "current") session.discard(conflicts.map(({ field }) => field));
    if (choice === "draft") session.confirmConflicts(conflicts);
    await this.#refresh(session);
  }

  async close(options) {
    this.#session = null;
    this.#refreshId += 1;
    return super.close(options);
  }
}
