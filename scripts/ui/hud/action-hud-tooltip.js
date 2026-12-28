// MT Action HUD (HUD-01): adaptador de habilidades para el tooltip compartido (scripts/ui/library/mt-tooltip.js).
// Pinta el modelo de describe() sin reglas propias. Todo texto se escapa: nombres y descripciones provienen de
// documentos editables. Vista compacta por defecto en pantalla; ampliada mientras se mantiene Shift.
import { hudLocalize } from "./action-hud-i18n.js";
import { MT_ICONS } from "../library/mt-icons.js";
import {
  createMtTooltipPresenter,
  escapeMtHtml,
  renderMtTooltipAlert,
  renderMtTooltipCard,
  renderMtTooltipFacts
} from "../library/mt-tooltip.js";

export const escapeHudHtml = escapeMtHtml;

function renderItems(entry) {
  if (!Array.isArray(entry.items) || entry.items.length === 0) return "";
  const items = entry.items.map(item => `
          <li class="mtrol-action-hud__tooltip-item${item.blocking ? " is-blocking" : ""}" data-entry="${escapeHudHtml(item.id)}" data-blocking="${item.blocking ? "true" : "false"}">
            <span>${escapeHudHtml(item.label)}</span>${item.value ? `
            <span>${escapeHudHtml(item.value)}</span>` : ""}${item.note ? `
            <small>${escapeHudHtml(item.note)}</small>` : ""}
          </li>`).join("");
  return `
        <ul class="mtrol-action-hud__tooltip-list" role="list" aria-label="${escapeHudHtml(entry.label)}">${items}
        </ul>`;
}

const findField = (description, id) => description.fields.find(entry => entry.id === id && entry.status !== "na" && entry.status !== "pending") ?? null;

// Un coste sólo ocupa lugar si se paga: con lectura del motor decide el número; sin ella, el campo tal cual.
function isRealCost(description, id) {
  const amount = description.structured?.summary?.[id];
  return amount === undefined || amount === null || amount > 0;
}

/** Lo que cambia la decisión de usar la acción ahora: fórmula, efecto, costes, Dharma, usos y enfriamiento activo. */
export function buildCompactFacts(description) {
  const facts = [];
  const add = (id, entry, look, text = entry?.value) => { if (entry && text) facts.push({ id, text, ...look }); };
  const value = findField(description, "value");
  add("formula", findField(description, "formulaResolved") ?? findField(description, "formula"), { img: MT_ICONS.dado });
  add("value", value, { icon: "fa-hashtag" }, value && `${value.label}: ${value.value}`);
  add("effect", findField(description, "effect"), { img: MT_ICONS.corazon });
  const quantity = findField(description, "quantity");
  add("quantity", quantity, { img: MT_ICONS.mochila }, quantity && `${quantity.label}: ${quantity.value}`);
  const mp = findField(description, "mpCost");
  if (isRealCost(description, "mpCost")) add("mpCost", mp, { img: MT_ICONS.mana, tone: mp?.status === "blocked" ? "is-blocked" : "is-mana" });
  if (isRealCost(description, "hpCost")) add("hpCost", findField(description, "hpCost"), { img: MT_ICONS.vida });
  const dharma = findField(description, "dharma");
  add("dharma", dharma, { img: MT_ICONS.dharma }, dharma && (description.category === "utility" ? `${dharma.label}: ${dharma.value}` : dharma.value));
  add("uses", findField(description, "uses"), { img: MT_ICONS.usos });
  if (description.structured?.cooldown?.available === false) {
    add("cooldown", findField(description, "cooldown"), { icon: "fa-hourglass-half", tone: "is-blocked" });
  }
  return facts;
}

const alertText = description => (description.available ? "" : description.unavailableReason ?? "");

// El desglose no repite: la descripción va arriba, la disponibilidad ya está en el aviso, y los campos sin dato no ocupan lugar.
function buildExpandedFields(description) {
  const alert = alertText(description);
  return description.fields.filter(entry =>
    entry.status !== "na" && entry.id !== "description" &&
    !(entry.id === "availability" && (description.available || alert)) &&
    !((entry.id === "mpCost" || entry.id === "hpCost") && !isRealCost(description, entry.id)) &&
    !(entry.id === "formulaResolved" && entry.value === description.fields.find(other => other.id === "formula")?.value));
}

export function renderActionHudTooltip(description, { expanded = true } = {}) {
  if (!description) return "";
  const nature = description.structured?.summary?.nature;
  const text = findField(description, "description")?.value ?? "";
  const alert = renderMtTooltipAlert(alertText(description));
  const body = expanded
    ? `${text ? `
    <p class="mt-tooltip__texto" data-field="description">${escapeHudHtml(text)}</p>` : ""}${alert}
    <dl class="mt-tooltip__campos">${buildExpandedFields(description).map(entry => `
      <div class="is-${escapeHudHtml(entry.status)}" data-field="${escapeHudHtml(entry.id)}">
        <dt>${escapeHudHtml(entry.label)}</dt>
        <dd>${escapeHudHtml(entry.value)}${renderItems(entry)}</dd>
      </div>`).join("")}
    </dl>`
    : `${renderMtTooltipFacts(buildCompactFacts(description))}${alert}`;
  return renderMtTooltipCard({
    name: description.name,
    img: description.img,
    subtitle: [description.typeLabel, nature ? hudLocalize(`MTROL.ActionHud.Nature.${nature === "magical" ? "Magical" : "Physical"}`) : ""].filter(Boolean).join(" · "),
    className: `mtrol-action-hud__tooltip-card ${description.available ? "is-available" : "is-unavailable"}`,
    attributes: ` data-available="${description.available ? "true" : "false"}"`,
    detailLabel: hudLocalize("MTROL.ActionHud.UI.ShowDetails"),
    expanded,
    body
  });
}

/** Presentador del HUD. La clave abierta es el índice de una ranura o un descriptor de acción (biblioteca). */
export function createActionHudTooltipPresenter({ describe, keyTarget } = {}) {
  const presenter = createMtTooltipPresenter({ describe, render: renderActionHudTooltip, ...(keyTarget ? { keyTarget } : {}) });
  return Object.freeze({ ...presenter, openIndex: () => (Number.isInteger(presenter.openKey()) ? presenter.openKey() : null) });
}
