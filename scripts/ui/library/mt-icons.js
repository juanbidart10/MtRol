// Biblioteca visual: dibujos compartidos por todas las interfaces. Una sola ruta por dibujo; si cambia el archivo,
// cambia en la hoja, el tooltip, el configurador, los objetos y Comercio.
const ROOT = "systems/mtrol/assets/ui/hoja";

export const MT_ICONS = Object.freeze({
  dado: `${ROOT}/iconos/mt-ico-dado.webp`,
  gota: `${ROOT}/recursos/mt-res-mp-dorado.webp`,
  mana: `${ROOT}/recursos/mt-res-mana.webp`,
  vida: `${ROOT}/recursos/mt-res-vida.webp`,
  corazon: `${ROOT}/recursos/mt-res-hp-dorado.webp`,
  dharma: `${ROOT}/recursos/mt-res-dharma.webp`,
  usos: `${ROOT}/iconos/mt-ico-prepararse.webp`,
  objetivo: `${ROOT}/progresion/mt-pro-objetivo.webp`,
  mas: `${ROOT}/iconos/mt-ico-mas.webp`,
  menos: `${ROOT}/iconos/mt-ico-menos.webp`,
  cerrar: `${ROOT}/iconos/mt-ico-cerrar.webp`,
  editar: `${ROOT}/iconos/mt-ico-editar.webp`,
  borrar: `${ROOT}/iconos/mt-ico-borrar.webp`,
  estrella: `${ROOT}/progresion/mt-pro-estrella.webp`,
  mochila: `${ROOT}/inventario/mt-inv-mochila.webp`,
  escudo: `${ROOT}/inventario/mt-inv-arma-2.webp`,
  arma: `${ROOT}/inventario/mt-inv-arma-1.webp`,
  pecho: `${ROOT}/inventario/mt-inv-pecho.webp`,
  carga: `${ROOT}/inventario/mt-inv-carga.webp`,
  doblones: `${ROOT}/progresion/mt-pro-doblones.webp`,
  libro: `${ROOT}/progresion/mt-pro-libro.webp`
});

/** Dibujo de cada categoría de acciones que ya existe en el HUD. */
export const MT_ACTION_CATEGORY_ICONS = Object.freeze({
  all: `${ROOT}/progresion/mt-pro-encabezado.webp`,
  attack: MT_ICONS.arma,
  special: MT_ICONS.estrella,
  spell: `${ROOT}/iconos/mt-ico-llama.webp`,
  competency: `${ROOT}/iconos/mt-ico-competencias.webp`,
  consumable: MT_ICONS.corazon,
  attribute: `${ROOT}/iconos/mt-ico-dado-linea.webp`,
  utility: MT_ICONS.usos
});
