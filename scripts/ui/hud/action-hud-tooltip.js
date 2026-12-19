// MT Action HUD (HUD-01): render del tooltip a partir del modelo de describe().
// Todo texto se escapa: nombres y descripciones provienen de documentos editables.
// HUD-VISUAL: los campos con `items` (desglose conocido/condicional, restricciones) se pintan como
// listas accesibles; el presentador vuelve a pintar el tooltip abierto ante invalidación.
const ESCAPES = Object.freeze({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" });

export function escapeHudHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ESCAPES[character]);
}

function renderItems(entry) {
  if (!Array.isArray(entry.items) || entry.items.length === 0) return "";
  const items = entry.items.map(item => `
          <li class="mtrol-action-hud__tooltip-item${item.blocking ? " is-blocking" : ""}" data-entry="${escapeHudHtml(item.id)}" data-blocking="${item.blocking ? "true" : "false"}">
            <span class="mtrol-action-hud__tooltip-item-label">${escapeHudHtml(item.label)}</span>${item.value ? `
            <span class="mtrol-action-hud__tooltip-item-value">${escapeHudHtml(item.value)}</span>` : ""}${item.note ? `
            <span class="mtrol-action-hud__tooltip-item-note">${escapeHudHtml(item.note)}</span>` : ""}
          </li>`).join("");
  return `
        <ul class="mtrol-action-hud__tooltip-list" role="list" aria-label="${escapeHudHtml(entry.label)}">${items}
        </ul>`;
}

export function renderActionHudTooltip(description) {
  if (!description) return "";
  const rows = description.fields.map(entry => `
    <div class="mtrol-action-hud__tooltip-row is-${escapeHudHtml(entry.status)}" data-field="${escapeHudHtml(entry.id)}">
      <dt>${escapeHudHtml(entry.label)}</dt>
      <dd>${escapeHudHtml(entry.value)}${renderItems(entry)}</dd>
    </div>`).join("");
  return `
  <div class="mtrol-action-hud__tooltip-card ${description.available ? "is-available" : "is-unavailable"}" role="group" aria-label="${escapeHudHtml(description.name)}" data-available="${description.available ? "true" : "false"}">
    <header class="mtrol-action-hud__tooltip-header">
      <img src="${escapeHudHtml(description.img)}" alt="" />
      <div>
        <strong>${escapeHudHtml(description.name)}</strong>
        <span>${escapeHudHtml(description.typeLabel)}</span>
      </div>
    </header>
    <dl class="mtrol-action-hud__tooltip-fields">${rows}
    </dl>
  </div>`;
}

// Estado del tooltip abierto (ranura) independiente del DOM: tras cada render del HUD se
// reengancha el elemento nuevo y, si había una ranura abierta, se vuelve a pintar con datos frescos.
// Solo lectura: `describe` es la descripción del servicio (describeAction en el motor nativo).
export function createActionHudTooltipPresenter({ describe } = {}) {
  let element = null;
  let open = null;

  function paint() {
    if (!element) return;
    const html = open === null ? "" : renderActionHudTooltip(describe?.(open) ?? null);
    element.innerHTML = html;
    element.hidden = !html;
  }

  return Object.freeze({
    attach(next) {
      element = next ?? null;
      if (open !== null) paint();
    },
    show(index) {
      open = Number.isInteger(index) ? index : null;
      paint();
    },
    hide() {
      open = null;
      if (element) element.hidden = true;
    },
    refresh() {
      if (open !== null) paint();
    },
    openIndex: () => open
  });
}
