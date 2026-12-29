// Correspondencia entre estados del selector de Foundry y efectos visuales de MTROL.
// Reglas puras: sin acceso al tablero ni a documentos.

export const CONFUSED_STATUS_ID = "mtrol-confused";

/** Orden estable de los dieciséis diseños de `status-fx-art.js`. */
export const STATUS_FX = Object.freeze([
  "paralizado", "dormido", "aturdido", "envenenado", "congelado", "quemado",
  "sangrado", "silenciado", "cegado", "inmovilizado", "asustado", "confundido",
  "muerto", "regeneracion", "invisible", "potenciado"
]);

/**
 * ID efectivo → diseño. Verificado contra `CONFIG.statusEffects` de Foundry 14.365.
 * - `stunned` no está en el selector: lo escribe el motor de estados de MTROL en combate.
 * - `dead` es el estado efectivo de muerte (CONFIG.specialStatusEffects.DEFEATED), no los PV.
 * - `upgrade` es «Empowered»; «Blessed» es `bless` y conserva su icono.
 */
export const STATUS_FX_BY_ID = Object.freeze({
  paralysis: "paralizado",
  sleep: "dormido",
  stun: "aturdido",
  stunned: "aturdido",
  poison: "envenenado",
  frozen: "congelado",
  burning: "quemado",
  bleeding: "sangrado",
  silence: "silenciado",
  blind: "cegado",
  restrain: "inmovilizado",
  fear: "asustado",
  dead: "muerto",
  regen: "regeneracion",
  invisible: "invisible",
  upgrade: "potenciado",
  [CONFUSED_STATUS_ID]: "confundido"
});

const fxOf = id => (Object.hasOwn(STATUS_FX_BY_ID, id) ? STATUS_FX_BY_ID[id] : null);

/** Diseños que corresponden a los efectos dados, sin repetir y en orden estable. */
export function resolveStatusFx(effects) {
  const found = new Set();
  for (const effect of effects ?? []) for (const id of effect.statuses ?? []) found.add(fxOf(id));
  return STATUS_FX.filter(fx => found.has(fx));
}

/**
 * Diseños que reemplazan por completo el icono de un efecto, o null si el icono debe
 * conservarse: un efecto sin estados, o con alguno ajeno, sigue mostrando el suyo.
 */
export function replacementFor(effect) {
  const ids = [...(effect?.statuses ?? [])];
  return ids.length && ids.every(fxOf) ? resolveStatusFx([effect]) : null;
}

/** Único estado que Foundry no trae. Se suma a la lista sin reemplazarla. */
export function registerConfusedStatus(statusEffects) {
  if (statusEffects[CONFUSED_STATUS_ID]) return false;
  statusEffects[CONFUSED_STATUS_ID] = {
    id: CONFUSED_STATUS_ID,
    name: "MTROL.StatusFx.Confused",
    img: "icons/svg/aura.svg"
  };
  return true;
}
