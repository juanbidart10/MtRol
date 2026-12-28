// Biblioteca visual: adaptador de objetos para el tooltip compartido. Separado del de habilidades: un objeto tiene
// peso, material y defensa; una habilidad, fórmula y costes. Sólo lee datos que quien lo abre ya puede ver.
import { getMaterialLabel, getObjectTypeLabel } from "../../sheets/items/objeto-presentation.js";
import { MT_ICONS } from "./mt-icons.js";
import { escapeMtHtml, renderMtTooltipCard, renderMtTooltipFacts } from "./mt-tooltip.js";

const positive = value => (Number(value) > 0 ? Number(value) : null);

/** Descripción de objeto a partir de una entrada de Comercio (inventario propio u oferta pública). */
export function describeObject(entry) {
  const data = entry.publicData ?? {};
  return Object.freeze({
    name: String(entry.name ?? ""),
    img: String(entry.img ?? ""),
    typeLabel: getObjectTypeLabel(entry.tipoObjeto),
    quantity: Number(entry.realQuantity ?? entry.quantity ?? 0) || 0,
    offered: entry.realQuantity === undefined ? null : Number(entry.offeredQuantity ?? 0) || 0,
    unitWeight: Number(entry.unitWeight ?? data.unitWeight ?? 0) || 0,
    damage: positive(data.damage),
    defense: positive(data.defense),
    baseDefense: positive(data.baseDefense),
    material: data.material ? getMaterialLabel(data.material) : "",
    value: positive(data.value),
    equipped: entry.equipped === true,
    description: String(entry.description ?? "").trim()
  });
}

/** La misma descripción a partir de un Item del personaje (inventario u otras fichas). */
export function describeObjectItem(item) {
  const system = item?.system ?? {};
  return describeObject({
    name: item?.name, img: item?.img, tipoObjeto: system.tipoObjeto, quantity: system.cantidad,
    unitWeight: system.peso, equipped: system.equipado === true, description: system.descripcion,
    publicData: { damage: system.danio, defense: system.defensa, baseDefense: system.defensaBase, material: system.material, value: system.valor }
  });
}

export function renderObjectTooltip(object, { expanded = false } = {}) {
  if (!object) return "";
  const facts = [
    { id: "quantity", img: MT_ICONS.mochila, text: `Cantidad: ${object.quantity}${object.offered ? ` · en tu oferta: ${object.offered}` : ""}` }
  ];
  if (object.damage) facts.push({ id: "damage", img: MT_ICONS.arma, text: `Daño: ${object.damage}` });
  if (object.defense) facts.push({ id: "defense", img: MT_ICONS.escudo, text: `Defensa: ${object.defense}${object.baseDefense && object.baseDefense !== object.defense ? ` (base ${object.baseDefense})` : ""}` });
  facts.push({ id: "weight", img: MT_ICONS.carga, text: `Peso: ${object.unitWeight}${object.quantity > 1 ? " por unidad" : ""}` });
  if (object.equipped) facts.push({ id: "equipped", icon: "fa-lock", text: "Equipado: no se puede ofrecer", tone: "is-blocked" });
  const details = [
    ["material", "Material", object.material],
    ["value", "Valor", object.value],
    ["totalWeight", "Peso total", object.quantity > 1 && object.unitWeight ? Math.round(object.unitWeight * object.quantity * 100) / 100 : null]
  ].filter(([, , value]) => value);
  const hasDetail = Boolean(object.description || details.length);
  const body = `${renderMtTooltipFacts(facts)}${expanded && object.description ? `
    <p class="mt-tooltip__texto" data-field="description">${escapeMtHtml(object.description)}</p>` : ""}${expanded && details.length ? `
    <dl class="mt-tooltip__campos">${details.map(([id, label, value]) => `
      <div data-field="${id}"><dt>${label}</dt><dd>${escapeMtHtml(value)}</dd></div>`).join("")}
    </dl>` : ""}`;
  return renderMtTooltipCard({ name: object.name, img: object.img, subtitle: object.typeLabel, body, expanded, hint: hasDetail, detailLabel: "Ver detalle" });
}
