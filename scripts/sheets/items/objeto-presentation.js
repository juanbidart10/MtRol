// Presentación del editor de objetos (ITEM-UI-02): qué se muestra primero según el tipo. No valida, no guarda y no
// cambia reglas; los nombres de campo y las opciones son los del modelo ObjetoDataModel.
import { MT_ICONS } from "../../ui/library/mt-icons.js";

const EQUIPMENT_TYPES = Object.freeze(["arma", "armadura", "escudo"]);

const TYPE_LABELS = Object.freeze({
  general: "Objeto general", arma: "Arma", armadura: "Armadura", escudo: "Escudo",
  consumible: "Consumible", material: "Material", llave: "Llave", moneda: "Moneda"
});

const TYPE_ICONS = Object.freeze({
  arma: MT_ICONS.arma, armadura: MT_ICONS.pecho, escudo: MT_ICONS.escudo,
  consumible: MT_ICONS.corazon, material: MT_ICONS.carga, moneda: MT_ICONS.doblones
});

export const MTROL_MATERIAL_LABELS = Object.freeze({
  papiros_bitacoras: "Papiros / Bitácoras",
  consumibles_libros: "Consumibles / Libros",
  tela_cuero: "Tela / Cuero",
  madera: "Madera",
  hierro: "Hierro",
  plata: "Plata",
  oro: "Oro",
  obsidiana: "Obsidiana",
  platino: "Platino",
  titanio: "Titanio",
  zafiro: "Zafiro",
  rubi: "Rubí",
  diamante: "Diamante",
  dragonil: "Dragonil",
  astralitio: "Astralitio"
});

const normalizeType = type => String(type ?? "").trim().toLowerCase();

export const getObjectTypeLabel = type => TYPE_LABELS[normalizeType(type)] ?? (String(type ?? "").trim() || TYPE_LABELS.general);
export const getMaterialLabel = material => MTROL_MATERIAL_LABELS[material] ?? String(material ?? "").trim();
export const getObjectTypeIcon = type => TYPE_ICONS[normalizeType(type)] ?? MT_ICONS.mochila;

/** Equipamiento arranca abierto si el tipo lo usa o si el objeto ya es equipable; la descripción, siempre. */
export function isSectionOpen(section, system = {}) {
  if (section !== "equipamiento") return true;
  return system.equipable === true || EQUIPMENT_TYPES.includes(normalizeType(system.tipoObjeto));
}

/** Un valor guardado que no está en la lista se conserva como opción: guardar otro campo no debe borrarlo. */
export function withCurrentOption(options, current) {
  if (current === null || current === undefined || options.some(option => option.value === current)) return options;
  return [...options, { value: current, label: String(current), selected: true }];
}

/** Vista previa del efecto con los datos cargados en el formulario. */
export function describeConsumableEffect({ operacion, recurso, valor } = {}) {
  const amount = Number(valor);
  const resource = String(recurso ?? "").trim().toLowerCase();
  const icon = resource === "mp" ? MT_ICONS.mana : MT_ICONS.vida;
  if (operacion !== "restore" || !["hp", "mp"].includes(resource) || !(amount > 0)) {
    return { valid: false, icon, text: "Elegí la operación, el recurso y un valor mayor que cero." };
  }
  return { valid: true, icon, text: `Restaura ${amount.toLocaleString("es-AR", { maximumFractionDigits: 2 })} ${resource.toUpperCase()} al usarlo.` };
}
