// DIR-TOKENS-01: opción «Token direccional» en la pestaña Apariencia del token
// y del prototipo. Los campos son flags con nombre: los guarda el formulario de Foundry.

import { DIRECTIONAL_FLAG, getDirectionalConfig } from "./directional-facing.js";

const FIELD = `flags.mtrol.${DIRECTIONAL_FLAG}`;
const VIEW_LABELS = Object.freeze({ back: "Back", front: "Front", left: "Left", right: "Right" });

const ESCAPES = Object.freeze({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" });
const escape = value => String(value ?? "").replace(/[&<>"']/g, character => ESCAPES[character]);

export function buildDirectionalFieldset({ enabled, views, localize, idPrefix, editable = true }) {
  const text = key => escape(localize(`MTROL.DirectionalToken.${key}`));
  const prefix = escape(idPrefix);
  const pickers = Object.entries(VIEW_LABELS).map(([view, label]) => `
    <div class="form-group">
      <label for="${prefix}-mtrol-directional-${view}">${text(label)}</label>
      <div class="form-fields">
        <file-picker id="${prefix}-mtrol-directional-${view}" name="${FIELD}.views.${view}" type="image" value="${escape(views[view])}"></file-picker>
      </div>
    </div>`).join("");
  return `
  <fieldset data-mtrol-directional${editable ? "" : " disabled"}>
    <legend>${text("Legend")}</legend>
    <div class="form-group">
      <label for="${prefix}-mtrol-directional-enabled">${text("Enabled")}</label>
      <div class="form-fields">
        <input type="checkbox" id="${prefix}-mtrol-directional-enabled" name="${FIELD}.enabled"${enabled ? " checked" : ""}>
      </div>
      <p class="hint">${text("Hint")}</p>
    </div>${pickers}
  </fieldset>`;
}

export function injectDirectionalFieldset(app, element, { localize = key => game.i18n.localize(key) } = {}) {
  const tab = element?.querySelector?.('[data-group="sheet"][data-tab="appearance"].tab');
  if (!tab || !app?.token || tab.querySelector("[data-mtrol-directional]")) return false;
  tab.insertAdjacentHTML("beforeend", buildDirectionalFieldset({
    ...getDirectionalConfig(app.token),
    localize,
    idPrefix: app.id,
    editable: app.isEditable !== false
  }));
  // «Bloquear rotación» de Foundry deja fija la imagen y mantiene la visión
  // direccional. Se marca a la vista, en el mismo formulario.
  const toggle = tab.querySelector(`[name="${FIELD}.enabled"]`);
  toggle?.addEventListener("change", () => {
    const lockRotation = element.querySelector('[name="lockRotation"]');
    if (toggle.checked && lockRotation) lockRotation.checked = true;
  });
  return true;
}

export function registerDirectionalTokenConfigHooks() {
  for (const name of ["renderTokenConfig", "renderPrototypeTokenConfig"]) {
    Hooks.on(name, (app, element) => { injectDirectionalFieldset(app, element); });
  }
}
