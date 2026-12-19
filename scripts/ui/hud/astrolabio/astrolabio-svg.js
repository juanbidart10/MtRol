// HUD Astrolabio · instanciación de SVG con ids únicos (Fase 1, transformación pura de texto).
// Renombra `id="x"` → `id="x-<sufijo>"` y reescribe solo las referencias internas a esos ids:
// `url(#x)`, `url('#x')`, `url("#x")`, `href="#x"` y `xlink:href="#x"`. El texto de entrada debe ser un
// SVG del sistema verificado por SHA-256 (nunca datos de usuario); el sufijo se restringe a [A-Za-z0-9_-].

const SUFFIX_PATTERN = /^[A-Za-z0-9_-]+$/;
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Sufijo seguro por instancia: `<appId saneado>-<n>`. `n` lo aporta el llamador (sin contador module-level). */
export function astrolabioSvgSuffix(appId, n) {
  if (!Number.isInteger(n) || n < 0) throw new TypeError("astrolabioSvgSuffix: n debe ser un entero ≥ 0");
  const base = String(appId ?? "").replace(/[^A-Za-z0-9_-]/g, "_") || "astrolabio";
  return `${base}-${n}`;
}

export function instantiateAstrolabioSvg(svgText, suffix) {
  if (typeof svgText !== "string") throw new TypeError("instantiateAstrolabioSvg: svgText debe ser texto");
  if (typeof suffix !== "string" || !SUFFIX_PATTERN.test(suffix)) {
    throw new TypeError("instantiateAstrolabioSvg: sufijo inválido");
  }
  const ids = [...svgText.matchAll(/(?<![\w:-])id="([^"]+)"/g)].map(match => match[1]);
  if (!ids.length) return svgText;
  const renamed = Object.fromEntries(ids.map(id => [id, `${id}-${suffix}`]));
  const alternatives = ids.map(escapeRegExp).sort((a, b) => b.length - a.length).join("|");
  const idPattern = new RegExp(`(?<![\\w:-])id="(${alternatives})"`, "g");
  const urlPattern = new RegExp(`url\\(\\s*(['"]?)#(${alternatives})\\1\\s*\\)`, "g");
  const hrefPattern = new RegExp(`(\\bhref=")#(${alternatives})"`, "g");
  return svgText
    .replace(idPattern, (_, id) => `id="${renamed[id]}"`)
    .replace(urlPattern, (_, quote, id) => `url(${quote}#${renamed[id]}${quote})`)
    .replace(hrefPattern, (_, prefix, id) => `${prefix}#${renamed[id]}"`);
}
