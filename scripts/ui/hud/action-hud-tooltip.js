// MT Action HUD (HUD-01): render del tooltip a partir del modelo de describe().
// Todo texto se escapa: nombres y descripciones provienen de documentos editables.
const ESCAPES = Object.freeze({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" });

export function escapeHudHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ESCAPES[character]);
}

export function renderActionHudTooltip(description) {
  if (!description) return "";
  const rows = description.fields.map(entry => `
    <div class="mtrol-action-hud__tooltip-row is-${escapeHudHtml(entry.status)}" data-field="${escapeHudHtml(entry.id)}">
      <dt>${escapeHudHtml(entry.label)}</dt>
      <dd>${escapeHudHtml(entry.value)}</dd>
    </div>`).join("");
  return `
  <div class="mtrol-action-hud__tooltip-card ${description.available ? "is-available" : "is-unavailable"}">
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
