// HUD Astrolabio · medidores HP/MP, arco de enfriamiento y superposición de ranura (Fase 1, funciones puras).
// Solo lectura: el HUD nunca escribe HP/MP ni calcula reglas; consume `describeAction().cooldown/availability`.

/** Recorrido vertical del rectángulo de recorte de barra-hp/mp.svg (viewBox 640). */
export const ASTROLABIO_BAR_TRAVEL = 306;
/** Longitud del arco de enfriamiento.svg (stroke-dasharray). */
export const ASTROLABIO_COOLDOWN_ARC_LENGTH = 138.23;

const isNumber = value => typeof value === "number" && Number.isFinite(value);
const clamp01 = value => Math.min(1, Math.max(0, value));
const round2 = value => Math.round(value * 100) / 100;

/** Fracción [0,1]; `max` ≤ 0, ausente o no finito → 0 (barra vacía); `value` inválido → 0. */
export function resourceFraction(value, max) {
  if (!isNumber(max) || max <= 0 || !isNumber(value)) return 0;
  return clamp01(value / max);
}

/** Traslación vertical del recorte: 306 × (1 − fracción). */
export function barClipTranslate(value, max) {
  return ASTROLABIO_BAR_TRAVEL * (1 - resourceFraction(value, max));
}

/**
 * Descriptor de barra para la plantilla. `transform` va como atributo del `rect` del clipPath
 * (una imagen/SVG externo no hereda variables CSS). `text` es texto plano (textContent / `{{ }}`).
 */
export function describeResourceBar(resource) {
  const value = resource?.value;
  const max = resource?.max;
  const fraction = resourceFraction(value, max);
  const translate = ASTROLABIO_BAR_TRAVEL * (1 - fraction);
  const valueText = isNumber(value) ? String(value) : "—";
  const maxText = isNumber(max) && max > 0 ? String(max) : "—";
  return { fraction, translate, transform: `translate(0 ${translate})`, text: `${valueText} / ${maxText}` };
}

/**
 * stroke-dashoffset del arco: 138,23 × (1 − clamp(restante/total, 0, 1)), redondeado a 2 decimales.
 * Sin duración total válida (`configured` ≤ 0, ausente o no finito) o restante no finito → `null`: no hay arco (D-10).
 */
export function cooldownDashOffset(cooldown) {
  const configured = cooldown?.configured;
  const remaining = cooldown?.roundsRemaining;
  if (!isNumber(configured) || configured <= 0 || !isNumber(remaining)) return null;
  return round2(ASTROLABIO_COOLDOWN_ARC_LENGTH * (1 - clamp01(remaining / configured)));
}

/**
 * Superposición de una ranura (una sola a la vez): `empty` («+»), `cooldown` (arco + contador real),
 * `lock` (candado; motivo = `availability.humanReason` del motor) o `none` (arte limpio).
 * Enfriamiento sin duración total calculable → candado sin arco ni contador (D-10).
 */
export function resolveSlotOverlay({ empty, cooldown, availability } = {}) {
  const result = (kind, arc = null, counter = null, reason = null) => ({ kind, arc, counter, reason });
  if (empty === true) return result("empty");
  const reason = typeof availability?.humanReason === "string" ? availability.humanReason : null;
  const remaining = cooldown?.roundsRemaining;
  const coolingDown = cooldown?.available === false && isNumber(remaining) && remaining > 0;
  if (coolingDown) {
    const arc = cooldownDashOffset(cooldown);
    if (arc !== null) return result("cooldown", arc, remaining, reason);
    return result("lock", null, null, reason);
  }
  if (availability?.allowed === false || cooldown?.available === false) return result("lock", null, null, reason);
  return result("none");
}
