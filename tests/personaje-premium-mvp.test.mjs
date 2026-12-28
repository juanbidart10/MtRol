import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { hojaRule, parseHojaRules, readHojaCss } from "./helpers/hoja-css.mjs";
import { prepareFiveSegmentResource } from "../scripts/ui/resource-segments.js";

const templatePath = new URL("../templates/actors/personaje-sheet.html", import.meta.url);
const sheetPath = new URL("../scripts/sheets/actors/personaje-sheet.js", import.meta.url);
const entryStylePath = new URL("../styles/mtrol.css", import.meta.url);

const assetPaths = [
  "backgrounds/bg-personaje-main.webp",
  "backgrounds/bg-personaje-dim.webp",
  "portrait/portrait-frame-runtime.webp",
  "portrait/portrait-frame-master.png",
  "header/name-divider-top.png",
  "header/name-divider-bottom.png",
  "resources/hp-frame.png",
  "resources/mp-frame.png",
  "resources/hp-icon.png",
  "resources/mp-icon.png",
  "resources/karma-dharma-5-segment-guide.png",
  "tabs/runtime/personaje-48.webp",
  "tabs/runtime/combate-48.webp",
  "tabs/runtime/competencias-48.webp",
  "tabs/runtime/equipamiento-48.webp",
  "tabs/runtime/inventario-48.webp",
  "tabs/runtime/progresion-48.webp"
];

test("the Personaje premium package exposes every approved stable asset", async () => {
  await Promise.all(assetPaths.map(relativePath => access(
    new URL(`../assets/ui/personaje-premium/${relativePath}`, import.meta.url)
  )));
});

test("the shared navigation exposes the unified five-route architecture", async () => {
  const template = await readFile(templatePath, "utf8");
  const tabs = [...template.matchAll(/<a class="item [^"]*" data-tab="([^"]+)"/g)]
    .map(match => match[1]);

  assert.deepEqual(tabs, [
    "personaje",
    "combate",
    "competencias",
    "inventario",
    "progresion"
  ]);
});

test("all five sheet sections share one granite window and never use a full mockup as background", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, "&.window-app"), /var\(--mt-texture-granite\)/);
  assert.doesNotMatch(hojaRule(css, ".mt-cuerpo>.tab"), /background/);
  for (const rule of parseHojaRules(css)) {
    if (rule.selectors.some(selector => /mtrol-tab-/.test(selector))) {
      assert.doesNotMatch(rule.body, /background/, rule.selectors.join(","));
    }
  }
});

test("the approved sheet carries no particles, glows or endless animations", async () => {
  const template = await readFile(templatePath, "utf8");
  const css = await readHojaCss();

  assert.doesNotMatch(template, /particle/i);
  assert.doesNotMatch(css, /@keyframes|\banimation(?:-name)?\s*:|drop-shadow/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});

test("every image the sheet asks for travels with the system", async () => {
  const [template, css] = [await readFile(templatePath, "utf8"), await readHojaCss()];
  const fromCss = [...css.matchAll(/url\("?\.\.\/\.\.\/(assets\/[^")]+)"?\)/g)].map(match => match[1]);
  const fromTemplate = [...template.matchAll(/src="systems\/mtrol\/(assets\/[^"]+)"/g)]
    .flatMap(([, path]) => path.includes("{{slot.drawing}}") ? []
      : path.includes("{{key}}") ? ["estres", "corrupcion"].map(key => path.replace("{{key}}", key))
      : [path]);

  assert.ok(fromCss.length > 20 && fromTemplate.length > 40);
  await Promise.all([...new Set([...fromCss, ...fromTemplate])].map(path =>
    access(new URL(`../${path}`, import.meta.url))
  ));
  assert.doesNotMatch(css.replaceAll("http://www.w3.org/2000/svg", ""), /https?:|@import/);
  assert.doesNotMatch(template, /https?:/);
});

test("Karma and Dharma render five data-driven segments without changing actor data", async () => {
  const template = await readFile(templatePath, "utf8");
  const sheet = await readFile(sheetPath, "utf8");

  assert.match(sheet, /context\.mtrolKarmaDisplay = prepareFiveSegmentResource/);
  assert.match(sheet, /context\.mtrolDharmaDisplay = prepareFiveSegmentResource/);
  assert.match(template, /#each mtrolKarmaDisplay\.segments/);
  assert.match(template, /#each mtrolDharmaDisplay\.segments/);
  assert.match(template, /data-resource="{{resource}}" data-value="{{value}}"/);
  assert.match(sheet, /setActorSpiritualResource/);
  assert.match(sheet, /requestedValue === currentValue[\s\S]*?Math\.max\(0, requestedValue - 1\)/);
  assert.match(sheet, /\.mtrol-destiny-segment\.is-editable\[data-resource\]\[data-value\]/);
  assert.doesNotMatch(sheet, /actor\.update\([^)]*(karma|dharma)/is);
});

test("the five-segment model maps every supported Karma/Dharma value exactly", () => {
  for (let value = 0; value <= 5; value++) {
    const display = prepareFiveSegmentResource(value);
    assert.equal(display.value, value);
    assert.equal(display.segments.length, 5);
    assert.equal(display.segments.filter(segment => segment.active).length, value);
    assert.deepEqual(display.segments.map(segment => segment.position), [1, 2, 3, 4, 5]);
    assert.deepEqual(display.segments.map(segment => segment.value), [1, 2, 3, 4, 5]);
  }

  const editable = prepareFiveSegmentResource(2, { resource: "karma", editable: true });
  assert.equal(editable.segments.every(segment => segment.resource === "karma"), true);
  assert.deepEqual(editable.segments.map(segment => segment.editable), [true, true, true, true, false]);

  assert.equal(prepareFiveSegmentResource(-1).value, 0);
  assert.equal(prepareFiveSegmentResource(6).value, 5);
});

test("functional portrait, vital, attribute, Dharma and identity hooks remain present", async () => {
  const template = await readFile(templatePath, "utf8");

  for (const contract of [
    'class="profile-img"',
    'data-edit="img"',
    'mtrol-vital-field"',
    'data-vital="hp"',
    'data-vital="mp"',
    'mtrol-dharma-prepare"',
    'mtrol-roll-atributo',
    'data-mtrol-action-key="attribute:',
    'name="system.identidad.titulo"',
    'mtrol-race-select"',
    'name="system.identidad.profesion"',
    'name="system.identidad.maestria"',
    'name="system.identidad.edad"'
  ]) {
    assert.ok(template.includes(contract), `missing functional contract: ${contract}`);
  }
});

test("the corrective sheet sizing docks each fresh open at the left edge", async () => {
  const sheet = await readFile(sheetPath, "utf8");

  assert.match(sheet, /MTROL_PERSONAJE_INITIAL_WIDTH = 1100/);
  assert.match(sheet, /MTROL_PERSONAJE_MIN_WIDTH = 480/);
  assert.match(sheet, /MTROL_PERSONAJE_MIN_HEIGHT = 520/);
  assert.match(sheet, /left:\s*0/);
  assert.match(sheet, /querySelector\?\.\("#ui-top"\)/);
  assert.match(sheet, /height:\s*Math\.max\([\s\S]*?viewportHeight - top - MTROL_PERSONAJE_VIEWPORT_GAP/);
  assert.match(sheet, /render\(force = false, options = \{\}\)[\s\S]*?if \(!this\.rendered\)/);
  assert.match(sheet, /minWidth:\s*MTROL_PERSONAJE_MIN_WIDTH/);
  assert.match(sheet, /resizable:\s*true/);
});

test("HP and MP share one clipped bar geometry driven by the real percentage", async () => {
  const template = await readFile(templatePath, "utf8");
  const css = await readHojaCss();
  const sheet = await readFile(sheetPath, "utf8");
  const sheetViewModel = await readFile(
    new URL("../scripts/sheets/actors/personaje-sheet-view-model.js", import.meta.url),
    "utf8"
  );

  assert.equal((template.match(/class="mt-barra mt-oro"/g) ?? []).length, 2);
  assert.match(template, /class="mt-vida mtrol-vital-fill" style="--mtrol-vital-percent: {{vitalesPorcentaje\.hp}}%;"/);
  assert.match(template, /class="mt-mana mtrol-vital-fill" style="--mtrol-vital-percent: {{vitalesPorcentaje\.mp}}%;"/);
  assert.match(template, /mt-res-vida\.webp/);
  assert.match(template, /mt-res-mana\.webp/);
  assert.match(hojaRule(css, ".mt-vital .mtrol-vital-fill"), /--v:var\(--mtrol-vital-percent\)/);
  assert.match(hojaRule(css, ".mt-barra"), /clip-path:var\(--pico\)/);
  assert.match(hojaRule(css, ".mt-barra>div"), /clip-path:var\(--pico\)/);
  assert.match(hojaRule(css, ".mt-barra>div>div"), /width:var\(--v\)/);
  assert.match(hojaRule(css, ".mt-barra .mt-vida"), /#D8352F,#8E1414/);
  assert.match(hojaRule(css, ".mt-barra .mt-mana"), /#2F86F2,#0B49B8/);
  assert.match(sheet, /calcularPorcentajeVital/);
  assert.match(sheetViewModel, /Math\.clamp\(\(value \/ max\) \* 100, 0, 100\)/);

  const visualPercentage = (current, max) => max <= 0
    ? 0
    : Math.min(Math.max((current / max) * 100, 0), 100);

  for (const [resource, max, values] of [
    ["HP", 65, [0, 1, 32, 64, 65]],
    ["MP", 40, [0, 1, 20, 39, 40]]
  ]) {
    for (const current of values) {
      assert.equal(
        visualPercentage(current, max),
        (current / max) * 100,
        `${resource} ${current}/${max}`
      );
    }
  }
});

test("attribute cards and actions use the approved MT artwork", async () => {
  const css = await readHojaCss();
  const template = await readFile(templatePath, "utf8");

  for (const attribute of ["resistencia", "fuerza", "destreza", "inteligencia", "voluntad", "percepcion", "carisma", "aura", "suerte"]) {
    assert.equal(template.split(`atributos/mt-attr-${attribute}.webp`).length - 1, 1, attribute);
  }
  assert.match(hojaRule(css, ".mt-marco.mt-atributo"), /mt-frame-attribute\.svg/);
  assert.match(hojaRule(css, ".mt-btn"), /mt-button\.svg/);
  assert.equal((template.match(/mt-ico-dado\.webp/g) ?? []).length, 9);
});

test("attributes form one ordered 3 by 3 visual grid without category headings", async () => {
  const template = await readFile(templatePath, "utf8");
  const css = await readHojaCss();
  const order = [...template.matchAll(/data-atributo="(\w+)"/g)].map(match => match[1]);

  assert.deepEqual(order, ["resistencia", "fuerza", "destreza", "inteligencia", "voluntad", "percepcion", "carisma", "aura", "suerte"]);
  assert.equal((template.match(/class="mt-marco mt-atributo mt-atrib"/g) ?? []).length, 9);
  assert.match(hojaRule(css, ".mt-atributos .mt-grilla"), /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.doesNotMatch(template, /mtrol-attribute-group/);
});

test("header, tabs and the active tab maintain the fixed-shell scroll contract", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".window-header"), /flex:none/);
  assert.match(hojaRule(css, ".window-content"), /overflow:hidden/);
  assert.match(hojaRule(css, ".mt-pestanas"), /flex:none;display:grid;grid-template-columns:(?:[\d.]+fr ?){5};/);
  assert.match(hojaRule(css, ".mt-pestana"), /height:60px/);
  assert.match(hojaRule(css, ".mt-cuerpo"), /flex:1;min-height:0/);
  assert.match(hojaRule(css, ".mt-cuerpo>.tab"), /height:100%;[\s\S]*overflow:hidden auto/);
});

test("the sheet stylesheets are scoped, tokenized and loaded after the shared ones", async () => {
  const css = await readHojaCss();
  const entryStyle = await readFile(entryStylePath, "utf8");

  for (const token of [
    "--mt-texture-granite:",
    "--mt-texture-panel:",
    "--mt-texture-burgundy:",
    "--mt-texture-gold:",
    "--mt-fuente:",
    "--mt-tinta-titulo:",
    "--mt-tinta-texto:",
    "--mt-tinta-valor:"
  ]) {
    assert.ok(css.includes(token), `missing token: ${token}`);
  }

  const topLevel = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .match(/^[^\s@}][^{]*(?=\{)/gm)
    .map(selector => selector.trim());
  assert.ok(topLevel.length >= 3);
  // Materiales y piezas se comparten con las interfaces de la biblioteca (.mt-ui); nada queda sin raíz.
  for (const selector of topLevel) assert.match(selector, /^(?:\.mtrol-(?:personaje|item-drag-preview)\b|:is\(\.mtrol-personaje,\.mt-ui\)$)/, selector);

  const position = name => entryStyle.indexOf(`sheets/${name}.css`);
  assert.ok(position("hoja-base") > 0);
  assert.ok(position("hoja-base") < position("hoja-componentes"));
  assert.ok(position("hoja-componentes") < position("hoja"));
  assert.ok(position("hoja-base") > entryStyle.lastIndexOf("destiny-cards.css"));
});
