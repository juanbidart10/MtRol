// HUD Astrolabio · colocación, escala y layout normalizado (Fase 1, funciones puras).
// Port de place() y del arrastre de la maqueta aprobada, sin DOM: la vista aplica
// `transform: scale(s)` con origen superior izquierdo y `left/top` en px.
import { ASTROLABIO_BASE_SIZE } from "./astrolabio-geometry.js";

export const ASTROLABIO_SCALE_MIN = 0.5;
export const ASTROLABIO_SCALE_MAX = 1.3;
/** Margen horizontal total de la maqueta (`innerWidth - 8`). */
export const ASTROLABIO_HORIZONTAL_GUTTER = 8;
export const ASTROLABIO_DEFAULT_LAYOUT = Object.freeze({ x: 0.5, y: 0.88, scale: 1, lock: false });

const isNumber = value => typeof value === "number" && Number.isFinite(value);
const clamp01 = value => Math.min(1, Math.max(0, value));
const finiteOr = (value, fallback) => (isNumber(value) ? value : fallback);

/** Escala de preferencia del usuario limitada a [0,5; 1,3]; inválida → 1. */
export function clampAstrolabioScale(scale) {
  if (!isNumber(scale)) return ASTROLABIO_DEFAULT_LAYOUT.scale;
  return Math.min(ASTROLABIO_SCALE_MAX, Math.max(ASTROLABIO_SCALE_MIN, scale));
}

/** Normalizado [0,1] → px dentro del espacio libre. Sin espacio libre (≤ 1 px) → centrado. */
export function normalizedToPx(normalized, free) {
  const space = finiteOr(free, 0);
  if (space <= 1) return space / 2;
  return clamp01(finiteOr(normalized, 0.5)) * space;
}

/** px → normalizado [0,1] dentro del espacio libre. Sin espacio libre o px inválido → 0,5. */
export function pxToNormalized(px, free) {
  const space = finiteOr(free, 0);
  if (space <= 1 || !isNumber(px)) return 0.5;
  return clamp01(px / space);
}

/**
 * Calcula la colocación del contenedor 1280 × 400.
 * s = min(escala preferida, horizontal, alto útil/400), horizontal = max((ancho − 8)/1280, min(ancho/1280, 0,5))
 * (AST-F1-03 + B-R2-02: margen flexible).
 * Difiere de place() de la maqueta en dos puntos aprobados por Dirección (20/12/2026):
 *  - la preferencia no se multiplica por ancho/1280: solo se reduce si es imprescindible para caber;
 *  - el alto útil es el real entre insets (sin mínimo inventado de 100 px): nunca invade las barras.
 * `belowMinimum` = la escala efectiva quedó por debajo de 0,5 (diagnóstico para la vista).
 * @param {{viewport:{width:number,height:number}, insets?:{top?:number,bottom?:number}, scale?:number, x?:number, y?:number}} input
 */
export function computeAstrolabioPlacement({ viewport, insets, scale, x, y } = {}) {
  const width = Math.max(0, finiteOr(viewport?.width, 0));
  const height = Math.max(0, finiteOr(viewport?.height, 0));
  const insetTop = Math.max(0, finiteOr(insets?.top, 0));
  const insetBottom = Math.max(0, finiteOr(insets?.bottom, 0));
  const room = Math.max(0, height - insetTop - insetBottom);
  const requestedScale = clampAstrolabioScale(scale);
  const { width: baseWidth, height: baseHeight } = ASTROLABIO_BASE_SIZE;
  // B-R2-02: margen horizontal flexible. Con margen si entra; si no, hasta 0,5 sin margen cuando
  // 640 px caben físicamente; por debajo, el ancho completo (reducción solo por insuficiencia real).
  const withGutter = (width - ASTROLABIO_HORIZONTAL_GUTTER) / baseWidth;
  const horizontal = Math.max(withGutter, Math.min(width / baseWidth, ASTROLABIO_SCALE_MIN));
  const fitted = Math.min(horizontal, room / baseHeight, requestedScale);
  const effectiveScale = Math.max(0, fitted);
  const scaledWidth = baseWidth * effectiveScale;
  const scaledHeight = baseHeight * effectiveScale;
  const freeX = width - scaledWidth;
  const freeY = room - scaledHeight;
  const nx = clamp01(finiteOr(x, ASTROLABIO_DEFAULT_LAYOUT.x));
  const ny = clamp01(finiteOr(y, ASTROLABIO_DEFAULT_LAYOUT.y));
  return {
    scale: effectiveScale,
    requestedScale,
    width: scaledWidth,
    height: scaledHeight,
    left: normalizedToPx(nx, freeX),
    top: insetTop + normalizedToPx(ny, freeY),
    freeX,
    freeY,
    x: nx,
    y: ny,
    belowMinimum: effectiveScale < ASTROLABIO_SCALE_MIN,
    transformOrigin: "top left"
  };
}

/** Posición normalizada durante un arrastre (misma fórmula que la maqueta). Pura: no persiste. */
export function computeAstrolabioDragPosition({ start, pointer, free } = {}) {
  const axis = (origin, from, to, space) => {
    const s = finiteOr(space, 0);
    if (s <= 1) return 0.5;
    return clamp01(finiteOr(origin, 0.5) + (finiteOr(to, 0) - finiteOr(from, 0)) / s);
  };
  return {
    x: axis(start?.x, start?.clientX, pointer?.clientX, free?.x),
    y: axis(start?.y, start?.clientY, pointer?.clientY, free?.y)
  };
}

/** T22: sanitiza un layout leído de persistencia. Devuelve siempre un objeto nuevo `{x,y,scale,lock}`. */
export function sanitizeAstrolabioLayout(raw) {
  const defaults = ASTROLABIO_DEFAULT_LAYOUT;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...defaults };
  return {
    x: isNumber(raw.x) ? clamp01(raw.x) : defaults.x,
    y: isNumber(raw.y) ? clamp01(raw.y) : defaults.y,
    scale: clampAstrolabioScale(raw.scale),
    lock: raw.lock === true
  };
}

/**
 * T23: convierte la posición legada `actionHudPosition {left, top}` (px) a layout normalizado, solo en lectura.
 * No escribe ni borra nada: devuelve un objeto nuevo o `null` si la posición legada no es utilizable.
 */
export function legacyPositionToAstrolabioLayout(legacy, { viewport, insets } = {}) {
  if (!legacy || typeof legacy !== "object" || !isNumber(legacy.left) || !isNumber(legacy.top)) return null;
  const placement = computeAstrolabioPlacement({ viewport, insets, scale: ASTROLABIO_DEFAULT_LAYOUT.scale });
  const insetTop = Math.max(0, finiteOr(insets?.top, 0));
  return {
    x: pxToNormalized(legacy.left, placement.freeX),
    y: pxToNormalized(legacy.top - insetTop, placement.freeY),
    scale: ASTROLABIO_DEFAULT_LAYOUT.scale,
    lock: false
  };
}

export const ASTROLABIO_CONFIG_PANEL = Object.freeze({ width: 760, minHeight: 180, viewportHeight: 0.5 });

/**
 * HUD-SIZE-01: rectángulo en pantalla del panel de ajustes. Va apoyado sobre el HUD, pero siempre completo dentro de
 * la ventana: con el HUD grande, arriba o contra un borde, el control de tamaño tiene que seguir al alcance.
 * `bottom` es la coordenada y del borde inferior del panel.
 */
export function computeAstrolabioConfigPanel({ viewport, hud } = {}) {
  const width = Math.max(0, finiteOr(viewport?.width, 0));
  const height = Math.max(0, finiteOr(viewport?.height, 0));
  const hudTop = finiteOr(hud?.top, 0);
  const panelWidth = Math.min(ASTROLABIO_CONFIG_PANEL.width, width);
  const preferred = Math.min(height * ASTROLABIO_CONFIG_PANEL.viewportHeight, hudTop);
  const maxHeight = Math.min(height, Math.max(ASTROLABIO_CONFIG_PANEL.minHeight, preferred));
  return {
    left: Math.min(Math.max(0, finiteOr(hud?.left, 0)), width - panelWidth),
    bottom: Math.max(hudTop, maxHeight),
    maxHeight
  };
}
