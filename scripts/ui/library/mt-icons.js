// Biblioteca visual: dibujos compartidos por todas las interfaces. Una sola ruta por dibujo; si cambia el archivo,
// cambia en la hoja, el tooltip, el configurador, los objetos y Comercio.
const ROOT = "systems/mtrol/assets/ui/hoja";

export const MT_ICONS = Object.freeze({
  dado: `${ROOT}/iconos/mt-ico-dado.svg`,
  gota: `${ROOT}/recursos/mt-res-mp-dorado.svg`,
  mana: `${ROOT}/recursos/mt-res-mana.svg`,
  vida: `${ROOT}/recursos/mt-res-vida.svg`,
  corazon: `${ROOT}/recursos/mt-res-hp-dorado.svg`,
  dharma: `${ROOT}/recursos/mt-res-dharma.svg`,
  usos: `${ROOT}/iconos/mt-ico-prepararse.svg`,
  objetivo: `${ROOT}/progresion/mt-pro-objetivo.svg`,
  mas: `${ROOT}/iconos/mt-ico-mas.svg`,
  menos: `${ROOT}/iconos/mt-ico-menos.svg`,
  cerrar: `${ROOT}/iconos/mt-ico-cerrar.svg`,
  editar: `${ROOT}/iconos/mt-ico-editar.svg`,
  borrar: `${ROOT}/iconos/mt-ico-borrar.svg`,
  estrella: `${ROOT}/progresion/mt-pro-estrella.svg`,
  mochila: `${ROOT}/inventario/mt-inv-mochila.svg`,
  escudo: `${ROOT}/inventario/mt-inv-arma-2.svg`,
  arma: `${ROOT}/inventario/mt-inv-arma-1.svg`,
  pecho: `${ROOT}/inventario/mt-inv-pecho.svg`,
  carga: `${ROOT}/inventario/mt-inv-carga.svg`,
  doblones: `${ROOT}/progresion/mt-pro-doblones.svg`,
  libro: `${ROOT}/progresion/mt-pro-libro.svg`
});

/** Dibujo de cada categoría de acciones que ya existe en el HUD. */
export const MT_ACTION_CATEGORY_ICONS = Object.freeze({
  all: `${ROOT}/progresion/mt-pro-encabezado.svg`,
  attack: MT_ICONS.arma,
  special: MT_ICONS.estrella,
  spell: `${ROOT}/iconos/mt-ico-llama.svg`,
  competency: `${ROOT}/iconos/mt-ico-competencias.svg`,
  consumable: MT_ICONS.corazon,
  attribute: `${ROOT}/iconos/mt-ico-dado-linea.svg`,
  utility: MT_ICONS.usos
});
