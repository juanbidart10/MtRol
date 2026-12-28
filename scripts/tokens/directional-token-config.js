// DIR-TOKENS-01: opción «Token direccional» en la pestaña Apariencia del token
// y del prototipo. Los campos son flags con nombre: los guarda el formulario de Foundry.

import { logger } from "../utils/logger.js";
import { DIRECTIONAL_FLAG, FACINGS, getDirectionalConfig } from "./directional-facing.js";

const FIELD = `flags.mtrol.${DIRECTIONAL_FLAG}`;
const VIEW_LABELS = Object.freeze({ back: "Back", front: "Front", left: "Left", right: "Right" });

// Una carpeta se reconoce por el nombre de cada imagen: front, back, left, right.
const VIEW_FILE = new RegExp(`(?:^|/)(${FACINGS.join("|")})\\.[^./]+$`, "i");

const ESCAPES = Object.freeze({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" });
const escape = value => String(value ?? "").replace(/[&<>"']/g, character => ESCAPES[character]);

export function buildDirectionalFieldset({ enabled, views, localize, idPrefix, editable = true, canBrowse = true }) {
  const text = key => escape(localize(`MTROL.DirectionalToken.${key}`));
  const prefix = escape(idPrefix);
  const pickers = Object.entries(VIEW_LABELS).map(([view, label]) => `
    <div class="form-group">
      <label for="${prefix}-mtrol-directional-${view}">${text(label)}</label>
      <div class="form-fields">
        <file-picker id="${prefix}-mtrol-directional-${view}" name="${FIELD}.views.${view}" type="image" value="${escape(views[view])}"></file-picker>
      </div>
    </div>`).join("");
  const folder = canBrowse ? `
    <div class="form-group">
      <div class="form-fields">
        <button type="button" data-mtrol-directional-folder>
          <i class="fa-solid fa-folder-open" inert></i> ${text("Folder")}
        </button>
      </div>
      <p class="hint">${text("FolderHint")}</p>
    </div>` : "";
  return `
  <fieldset data-mtrol-directional${editable ? "" : " disabled"}>
    <legend>${text("Legend")}</legend>
    <div class="form-group">
      <label for="${prefix}-mtrol-directional-enabled">${text("Enabled")}</label>
      <div class="form-fields">
        <input type="checkbox" id="${prefix}-mtrol-directional-enabled" name="${FIELD}.enabled"${enabled ? " checked" : ""}>
      </div>
      <p class="hint">${text("Hint")}</p>
    </div>${folder}${pickers}
  </fieldset>`;
}

export function matchFolderViews(files) {
  const found = Object.fromEntries(FACINGS.map(facing => [facing, []]));
  for (const file of files ?? []) {
    const facing = String(file).match(VIEW_FILE)?.[1].toLowerCase();
    if (facing) found[facing].push(file);
  }
  return {
    views: Object.fromEntries(FACINGS.map(facing => [facing, found[facing][0]])),
    missing: FACINGS.filter(facing => found[facing].length === 0),
    repeated: FACINGS.filter(facing => found[facing].length > 1)
  };
}

// Completa los campos del formulario; no guarda. O entran las cuatro vistas o
// no cambia ninguna: así no se mezclan imágenes de dos personajes.
export async function loadDirectionalFolder(fieldset, { browse, notify, localize, log = logger }) {
  const warn = (key, facings = []) => {
    const names = facings.map(facing => localize(`MTROL.DirectionalToken.${VIEW_LABELS[facing]}`)).join(", ");
    notify(`${localize(`MTROL.DirectionalToken.${key}`)} ${names}`.trim());
    return false;
  };
  let files;
  try {
    ({ files } = await browse());
  } catch (error) {
    log.warn("TOKENS", "No se pudo leer la carpeta de vistas del token direccional", { error: error?.message ?? null });
    return warn("FolderError");
  }
  if (!fieldset.isConnected) return false;
  const { views, missing, repeated } = matchFolderViews(files);
  if (missing.length) return warn("FolderMissing", missing);
  if (repeated.length) return warn("FolderRepeated", repeated);
  for (const facing of FACINGS) fieldset.querySelector(`[name="${FIELD}.views.${facing}"]`).value = views[facing];
  const toggle = fieldset.querySelector(`[name="${FIELD}.enabled"]`);
  if (!toggle.checked) {
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return true;
}

// El selector de carpetas de Foundry no devuelve archivos: se piden aparte.
function pickDirectionalFolder(fieldset, localize) {
  const FilePicker = foundry.applications.apps.FilePicker.implementation;
  const picker = new FilePicker({
    type: "folder",
    // Con la ruta de una imagen, Foundry abre la carpeta que la contiene.
    current: fieldset.querySelector(`[name="${FIELD}.views.front"]`).value,
    callback: (path, { activeSource, source }) => {
      const options = { extensions: Object.keys(CONST.IMAGE_FILE_EXTENSIONS).map(extension => `.${extension}`) };
      if (activeSource === "s3") options.bucket = source.bucket;
      void loadDirectionalFolder(fieldset, {
        browse: () => FilePicker.browse(activeSource, path, options),
        notify: message => { ui.notifications.warn(message); },
        localize
      });
    }
  });
  return picker.browse();
}

export function injectDirectionalFieldset(app, element, { localize = key => game.i18n.localize(key) } = {}) {
  const tab = element?.querySelector?.('[data-group="sheet"][data-tab="appearance"].tab');
  if (!tab || !app?.token || tab.querySelector("[data-mtrol-directional]")) return false;
  tab.insertAdjacentHTML("beforeend", buildDirectionalFieldset({
    ...getDirectionalConfig(app.token),
    localize,
    idPrefix: app.id,
    editable: app.isEditable !== false,
    canBrowse: globalThis.game?.user?.can("FILES_BROWSE") !== false
  }));
  // «Bloquear rotación» de Foundry deja fija la imagen y mantiene la visión
  // direccional. Se marca a la vista, en el mismo formulario.
  const toggle = tab.querySelector(`[name="${FIELD}.enabled"]`);
  toggle?.addEventListener("change", () => {
    const lockRotation = element.querySelector('[name="lockRotation"]');
    if (toggle.checked && lockRotation) lockRotation.checked = true;
  });
  const folder = tab.querySelector("[data-mtrol-directional-folder]");
  folder?.addEventListener("click", () => { void pickDirectionalFolder(folder.closest("fieldset"), localize); });
  return true;
}

export function registerDirectionalTokenConfigHooks() {
  for (const name of ["renderTokenConfig", "renderPrototypeTokenConfig"]) {
    Hooks.on(name, (app, element) => { injectDirectionalFieldset(app, element); });
  }
}
