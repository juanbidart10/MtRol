// El botón CANCELAR DAÑO de la tarjeta heredaba el texto oscuro de Foundry
// sobre fondo oscuro. Contraste mínimo WCAG AA en cada estado.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const css = (await readFile(new URL("../styles/combat/combat-chat.css", import.meta.url), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
const BUTTON = '.mtrol-chat-card button[data-action="mtrol-cancel-damage"]';
const CARD = "#140f0c"; // tono más claro del fondo de .mtrol-chat-card

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
  selectors: selectors.split(",").map(selector => selector.trim()),
  style: Object.fromEntries(body.split(";").map(line => line.split(/:(.*)/s).map(part => part?.trim())).filter(([name]) => name))
}));
const styleOf = selector => Object.assign({}, ...rules.filter(rule => rule.selectors.includes(selector)).map(rule => rule.style));

function luminance(hex) {
  assert.match(hex ?? "", /^#[0-9a-f]{6}$/i, `color sólido esperado, recibido: ${hex}`);
  const [r, g, b] = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(first, second) {
  const [low, high] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

for (const [name, state] of [["normal", ""], ["hover", ":hover:not(:disabled)"], ["foco", ":focus-visible:not(:disabled)"], ["deshabilitado", ":disabled"]]) {
  test(`CANCELAR DAÑO se lee en estado ${name}`, () => {
    const style = { ...styleOf(BUTTON), ...styleOf(`${BUTTON}${state}`) };
    assert.ok(contrast(style.color, style.background) >= 4.5, "texto sobre el botón");
    if (state !== ":disabled") assert.ok(contrast(style["border-color"], CARD) >= 3, "borde sobre la tarjeta");
  });
}

test("el cambio es sólo de color: no mueve ni redimensiona el botón", () => {
  const allowed = new Set(["color", "background", "border-color", "outline", "outline-offset", "opacity"]);
  const own = rules.filter(rule => rule.selectors.some(selector => selector.includes("mtrol-cancel-damage")));
  assert.ok(own.length > 0);
  for (const { selectors, style } of own) {
    assert.ok(selectors.every(selector => selector.startsWith(BUTTON)));
    for (const property of Object.keys(style)) assert.ok(allowed.has(property), property);
  }
});
