// DIR-TOKENS-ANIM-01: reglas puras de la caminata por fotogramas.
// Sin dependencias de Foundry ni de otros dominios.

import { DIRECTIONAL_FLAG, FACINGS } from "./directional-facing.js";

export const WALK_FRAMES = Object.freeze({ min: 2, max: 24, initial: 6 });
// Duración de un cuadro a la velocidad normal de Foundry.
export const WALK_FRAME_MS = Object.freeze({ min: 40, max: 1000, initial: 150 });

// Último número antes de la extensión, sin confundirlo con un carácter
// codificado de la ruta: en «h%C3%A9roe%2001.png» el número es 01.
const NUMBERED_FILE = /^((?:%[0-9a-f]{2}|%(?![0-9a-f]{2})|[^%])*?)(\d+)(\.[^./]+)$/i;

function boundedInteger(value, { min, max, initial }) {
  const number = value === null || value === "" ? Number.NaN : Math.round(Number(value));
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : initial;
}

// La secuencia se describe con su primer cuadro; los demás siguen la numeración.
export function expandSequence(first, count) {
  const match = String(first ?? "").trim().match(NUMBERED_FILE);
  if (!match) return null;
  const [, prefix, digits, extension] = match;
  return Array.from({ length: count }, (_, index) =>
    `${prefix}${String(Number(digits) + index).padStart(digits.length, "0")}${extension}`);
}

export function getWalkConfig(document) {
  const stored = document?.flags?.mtrol?.[DIRECTIONAL_FLAG];
  const frames = boundedInteger(stored?.frames, WALK_FRAMES);
  const first = Object.fromEntries(FACINGS.map(facing => [facing, String(stored?.walk?.[facing] ?? "").trim()]));
  return {
    animated: stored?.animated === true,
    first,
    frames,
    frameMs: boundedInteger(stored?.frameMs, WALK_FRAME_MS),
    sequences: Object.fromEntries(FACINGS.map(facing => [facing, expandSequence(first[facing], frames)]))
  };
}

// La fase se mide en cuadros y avanza con lo recorrido, no con el reloj: así la
// cadencia acompaña a la velocidad. Nunca avanza más de un cuadro por vez.
export function advancePhase(phase, distance, frameDistance, frames) {
  const step = distance / frameDistance;
  if (!Number.isFinite(step) || step <= 0) return phase;
  return (phase + Math.min(step, 1)) % frames;
}

export const frameIndex = (phase, frames) => Math.floor(phase) % frames;
