// FORGE-01 · V1 — Fidelidad con la maqueta y legibilidad (contrato §21, AC-25 a AC-28).
// Complementa forge-v1-ui.test.mjs; el color real se mide con tools/forge-visual/capture.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8").catch(() => "");
const css = (await read("styles/sheets/competencia-forge.css")).replace(/\/\*[\s\S]*?\*\//g, "");
const tool = await read("tools/forge-visual/capture.mjs");

// Último valor de una propiedad en las reglas cuyo selector termina así.
function declared(selector, property) {
  let value = null;
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(/,(?![^(]*\))/).some(entry => entry.trim().endsWith(selector))) continue;
    const match = body.match(new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`));
    if (match) value = match[1].trim();
  }
  return value;
}
const channels = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
function luminance(hex) {
  const [r, g, b] = channels(hex).map(value => value / 255).map(value => value <= .03928 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}
const contrast = (left, right) => {
  const [low, high] = [luminance(left), luminance(right)].sort((a, b) => a - b);
  return (high + .05) / (low + .05);
};

test("los recuadros usan marcos de esquina biselada, como la maqueta", async () => {
  const frames = {
    ".mtrol-forja-input": "caja", ".mtrol-forja-select select": "caja", ".mtrol-forja-stepper": "caja",
    ".mtrol-forja-section": "caja", ".mtrol-forja-facts": "caja-fina", ".mtrol-forja-button": "caja",
    ".header-button": "caja", ".mtrol-forja-editor": "marco-fino", ".mtrol-forja-use": "caja-tenue",
    ".mtrol-forja-use:has(input:checked)": "caja-activa", ".mtrol-forja-button.is-primary": "boton-oro"
  };
  for (const [selector, frame] of Object.entries(frames)) {
    const image = declared(selector, "border-image") ?? declared(selector, "border-image-source") ?? "";
    assert.ok(image.includes(`/${frame}.svg`), `${selector}: ${image || "sin marco"}`);
  }
  for (const frame of new Set(Object.values(frames))) {
    const svg = await read(`assets/ui/forja/${frame}.svg`);
    assert.match(svg, /<linearGradient/, `${frame}: metal con degradado`);
  }
  assert.match(declared(".mtrol-forja-plate", "background") ?? "", /placa\.svg/);
});

test("el oro de los títulos tiene la saturación de la maqueta", () => {
  const stops = [...(css.match(/--titulo:\s*([^;]+)/)?.[1] ?? "").matchAll(/#[0-9a-f]{6}/gi)].map(match => channels(match[0]));
  assert.ok(stops.length >= 3);
  // En la maqueta el tono medio de los títulos llega a 0,75 de saturación con brillo pleno.
  assert.ok(stops.some(stop => (Math.max(...stop) - Math.min(...stop)) / Math.max(...stop) >= .75 && Math.max(...stop) >= 230));
});

test("ningún texto baja de 11 px al reducir la ventana", () => {
  const sizes = [...css.matchAll(/font-size:\s*([^;]+);/g)].map(match => match[1].trim());
  assert.ok(sizes.length > 20);
  const small = sizes.filter(size => !["0", "inherit"].includes(size) && !(Number(size.match(/^max\((\d+)px,/)?.[1]) >= 11));
  assert.deepEqual(small, []);
});

test("alto contraste del sistema: iconos y marcas siguen visibles", () => {
  const block = css.slice(css.indexOf("@media (forced-colors: active)"));
  assert.ok(css.includes("@media (forced-colors: active)"));
  for (const part of ["mtrol-forja-glyph", ":checked::before", "summary::before", "mtrol-forja-select::after", ".close::before"]) {
    assert.ok(block.includes(part), part);
  }
  assert.match(block, /background:\s*CanvasText/);
  // Con un tema claro, un marco oscuro dibujado taparía los iconos oscuros.
  assert.match(block, /border-image:\s*none;\s*background-image:\s*none/);
});

test("una casilla bloqueada conserva su borde", () => {
  // El marco dibujado es para campos y desplegables; en una casilla la dejaría sin borde.
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/border-image/.test(body) && /:disabled/.test(selectors)) assert.doesNotMatch(selectors, /:is\(input\b/);
  }
});

test("contraste de texto de al menos 4,5:1, también en ayudas y estados", () => {
  const dark = "#1a140d"; // superficie más clara de los recuadros oscuros
  for (const [selector, background] of [
    [".mtrol-forja-label", dark], [".mtrol-forja-input", dark], [".mtrol-forja-input::placeholder", dark],
    [".mtrol-forja-note", dark], [".mtrol-forja-status.is-valid", dark], [".mtrol-forja-status.is-invalid", dark],
    [".mtrol-forja-facts em", dark], [":is(input, select, textarea):disabled", dark],
    [".mtrol-forja-use:has(input:checked)", "#8a5312"], [".mtrol-forja-button.is-primary", "#d98512"]
  ]) {
    const color = declared(selector, "color");
    assert.match(color ?? "", /^#[0-9a-f]{6}$/i, selector);
    assert.ok(contrast(color, background) >= 4.5, `${selector}: ${contrast(color, background).toFixed(2)}`);
  }
});

test("ningún texto depende de heredar el color: Foundry colorea estos elementos", () => {
  assert.match(declared(".mtrol-forja-facts dd", "color") ?? "", /^#[0-9a-f]{6}$/i);
  assert.ok(contrast(declared(".mtrol-forja-facts dd", "color"), "#1a140d") >= 4.5);
  for (const selector of ["legend", ".mtrol-forja-checks label", ".mtrol-forja-status p"]) {
    assert.equal(declared(selector, "color"), "inherit", selector);
  }
  assert.match(tool, /hostColored/);
});

test("la herramienta de capturas mide color contra la maqueta y tamaño mínimo de letra", () => {
  assert.match(tool, /maxColorDistance/);
  assert.match(tool, /minFont/);
});
