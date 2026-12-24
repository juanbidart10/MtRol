// FORGE-01 V1b — Forja de Habilidades: editor de las habilidades.
//
// Trabaja sobre un borrador. Sólo «Guardar habilidad» escribe, y siempre por el
// comando de la autoridad; Cancelar y cerrar descartan.
import { requestCompetenceForgeSave } from "../../competencies/competence-forge-client.js";
import { logger } from "../../utils/logger.js";
import { syncCompetenceForgeForm } from "./competencia-forge-dom.js";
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
  #session = null;
  #openSections = [];
  #refreshId = 0;
  #saving = false;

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
    const editable = this.#canEdit;
    return buildCompetenceForgeViewModel(this.item, {
      draft: this.#draft.draft, editable, errors: editable ? this.#draft.validate() : null
    });
  }

  _getHeaderButtons() {
    // Hay un solo editor de habilidades: no se ofrece elegir otro.
    return super._getHeaderButtons().filter(button => button.class !== "configure-sheet");
  }

  // La plantilla ya define qué queda deshabilitado; así Cerrar sigue disponible.
  _disableFields() {}

  activateListeners(html) {
    const form = html[0] ?? html;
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
      if (action) this.#runAction(action);
    });
    if (!this.#canEdit) return;
    form.addEventListener("input", event => this.#edit(event.target));
    form.addEventListener("change", event => this.#edit(event.target));
  }

  #edit(control) {
    if (this.#canEdit && this.#draft.editControl(control)) return this.#refresh();
  }

  #runAction(action) {
    if (action === "cancel") return this.close();
    if (!this.#canEdit) return undefined;
    switch (action) {
      case "save": return this.#save();
      case "edit-image": return this.#pickImage();
      case "level-up": return this.#changeLevel(1);
      case "level-down": return this.#changeLevel(-1);
      default: return undefined;
    }
  }

  #changeLevel(step) {
    const level = Number(this.#draft.projected.system.nivel) || 1;
    this.#draft.setField("system.nivel", Math.min(5, Math.max(1, level + step)));
    return this.#refresh();
  }

  #pickImage() {
    const picker = new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current: this.#draft.projected.img,
      callback: path => {
        this.#draft.setField("img", path);
        this.#refresh();
      }
    });
    return picker.browse();
  }

  // Actualiza la pantalla sin reconstruirla: conserva el foco y el cursor.
  async #refresh() {
    const id = ++this.#refreshId;
    const html = await foundry.applications.handlebars.renderTemplate(this.template, this.getData());
    if (id !== this.#refreshId || !this.form) return;
    const next = document.createElement("template");
    next.innerHTML = html;
    syncCompetenceForgeForm(this.form, next.content.querySelector("form"));
  }

  // Cualquier envío del formulario termina en la misma ruta de guardado.
  async _updateObject() {
    return this.#save();
  }

  async #save() {
    if (this.#saving || !this.#canEdit) return false;
    if (!this.#draft.dirty) return this.close();
    if (this.#draft.validate().length) return false;
    this.#saving = true;
    try {
      const result = await requestCompetenceForgeSave(this.item.uuid, this.#draft.changes);
      if (result.status === "conflict") {
        await this.#resolveConflicts(result.conflicts);
        return false;
      }
      if (result.status === "invalid") {
        ui.notifications.warn(result.errors.join(" "));
        return false;
      }
      ui.notifications.info("Habilidad guardada.");
      return await this.close();
    } catch (error) {
      // El borrador queda intacto: reintentar no guarda dos veces.
      logger.error("SHEET", "competence forge save failed", { itemUuid: this.item.uuid, error });
      ui.notifications.error(error.message);
      return false;
    } finally {
      this.#saving = false;
    }
  }

  async #resolveConflicts(conflicts) {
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
    if (choice === "current") this.#draft.discard(conflicts.map(({ field }) => field));
    if (choice === "draft") this.#draft.confirmConflicts(conflicts);
    await this.#refresh();
  }

  async close(options) {
    this.#session = null;
    this.#refreshId += 1;
    return super.close(options);
  }
}
