// HUD Astrolabio · instanciación de SVG con ids únicos (Fase 1, transformación pura de texto).
// Renombra `id="x"` → `id="x-<sufijo>"` y reescribe solo las referencias internas a esos ids:
// `url(#x)`, `url('#x')`, `url("#x")`, `href="#x"` y `xlink:href="#x"`. El texto de entrada debe ser un
// SVG del sistema verificado por SHA-256 (nunca datos de usuario); el sufijo se restringe a [A-Za-z0-9_-].

const SUFFIX_PATTERN = /^[A-Za-z0-9_-]+$/;
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Saneado INYECTIVO (Q-A9/T7b): [A-Za-z0-9-] se conserva; cualquier otro carácter, incluido "_", se codifica
// como `_<hex>_`. Así dos appIds distintos nunca producen el mismo prefijo de ids.
const encodeAppId = appId => {
  // B-R2-01: appId obligatorio (vacío/ausente compartiría prefijo entre aplicaciones).
  if (typeof appId !== "string" || !appId) throw new TypeError("astrolabioSvg: appId obligatorio (texto no vacío)");
  const text = appId;
  return text.replace(/[^A-Za-z0-9-]/gu, char => `_${char.codePointAt(0).toString(16)}_`);
};
const assertIndex = (value, name) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`astrolabioSvg: ${name} debe ser un entero seguro ≥ 0`);
};

/** Sufijo seguro por instancia: `<appId codificado>-<n>`. `n` lo aporta el llamador (sin contador module-level). */
export function astrolabioSvgSuffix(appId, n) {
  assertIndex(n, "n");
  return `${encodeAppId(appId)}-${n}`;
}

/**
 * Sufijo por aplicación + render + ranura: `<appId codificado>-r<render>-s<slot>`.
 * Termina siempre en `-s<dígitos>` (el simple en `-<dígitos>`), por lo que nunca coincide con astrolabioSvgSuffix.
 * Cada rerender usa un `render` nuevo: ninguna referencia apunta a ids de la instancia anterior.
 */
export function astrolabioSvgInstanceSuffix({ appId, render, slot } = {}) {
  assertIndex(render, "render");
  assertIndex(slot, "slot");
  return `${encodeAppId(appId)}-r${render}-s${slot}`;
}

export function instantiateAstrolabioSvg(svgText, suffix) {
  if (typeof svgText !== "string") throw new TypeError("instantiateAstrolabioSvg: svgText debe ser texto");
  if (typeof suffix !== "string" || !SUFFIX_PATTERN.test(suffix)) {
    throw new TypeError("instantiateAstrolabioSvg: sufijo inválido");
  }
  const ids = [...svgText.matchAll(/(?<![\w:-])id="([^"]+)"/g)].map(match => match[1]);
  if (!ids.length) return svgText;
  const renamed = Object.fromEntries(ids.map(id => [id, `${id}-${suffix}`]));
  // B-R2-01: ningún id renombrado puede coincidir con un id real del mismo SVG (rechazo explícito).
  for (const id of ids) {
    if (ids.includes(renamed[id])) throw new TypeError(`instantiateAstrolabioSvg: colisión de id «${renamed[id]}» con un id real`);
  }
  const alternatives = ids.map(escapeRegExp).sort((a, b) => b.length - a.length).join("|");
  const idPattern = new RegExp(`(?<![\\w:-])id="(${alternatives})"`, "g");
  const urlPattern = new RegExp(`url\\(\\s*(['"]?)#(${alternatives})\\1\\s*\\)`, "g");
  const hrefPattern = new RegExp(`(\\bhref=")#(${alternatives})"`, "g");
  return svgText
    .replace(idPattern, (_, id) => `id="${renamed[id]}"`)
    .replace(urlPattern, (_, quote, id) => `url(${quote}#${renamed[id]}${quote})`)
    .replace(hrefPattern, (_, prefix, id) => `${prefix}#${renamed[id]}"`);
}
