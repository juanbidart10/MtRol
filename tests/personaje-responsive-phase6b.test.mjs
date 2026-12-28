import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hojaRule, readHojaCss } from "./helpers/hoja-css.mjs";

const sheetPath = new URL("../scripts/sheets/actors/personaje-sheet.js", import.meta.url);
const resizePath = new URL("../scripts/sheets/mtrol-resize-handle.js", import.meta.url);

test("PersonajeSheet conserva resize bidimensional con mínimos explícitos", async () => {
  const [sheet, resize] = await Promise.all([
    readFile(sheetPath, "utf8"),
    readFile(resizePath, "utf8")
  ]);

  assert.match(sheet, /MTROL_PERSONAJE_INITIAL_WIDTH = 1100/);
  assert.match(sheet, /MTROL_PERSONAJE_MIN_WIDTH = 480/);
  assert.match(sheet, /MTROL_PERSONAJE_MIN_HEIGHT = 520/);
  assert.match(sheet, /resizable:\s*true/);
  assert.match(resize, /sheet\?\.options\?\.minWidth/);
  assert.match(resize, /sheet\?\.options\?\.minHeight/);
  assert.match(resize, /sheet\.setPosition\(\{\s*width,\s*height\s*\}\)/);
});

test("el contenedor real de la ventana gobierna el ancho", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, "&.window-app"), /container:mt-ventana\/inline-size;min-width:0/);
  assert.doesNotMatch(css, /@media \((?:max|min)-width/);
});

test("los estados coordinados usan 940 y 760 y la escala sigue el ancho de la ventana", async () => {
  const css = await readHojaCss();

  for (const width of ["max-width:940px", "max-width:760px"]) {
    assert.ok(css.includes(`@container mt-ventana (${width})`), width);
  }
  const scales = [...css.matchAll(/@container mt-ventana \((?:min|max)-width:(\d+)px\)\{\.window-header,\.mt-escala\{zoom:([\d.]+)\}\}/g)]
    .map(([, width, zoom]) => [Number(width), Number(zoom)]);
  assert.deepEqual(scales, [[1500, 1.1], [1290, .92], [1190, .85], [1090, .78], [760, .85]]);
});

test("la navegación se desplaza sin truncar texto en ventana angosta", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-pestanas", "max-width:760px"), /display:flex;overflow-x:auto/);
  assert.match(hojaRule(css, ".mt-pestana", "max-width:760px"), /flex:none/);
  assert.match(hojaRule(css, ".mt-personaje", "max-width:760px"), /grid-template-columns:minmax\(0,1fr\)/);
});

test("Inventario mantiene 40/60 y apila antes de comprimir su contenido", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-inventario .mt-dos"), /minmax\(0,529fr\) minmax\(0,762fr\)/);
  assert.match(hojaRule(css, ".mt-inventario .mt-dos", "max-width:940px"), /grid-template-columns:minmax\(0,1fr\)/);
});

test("buscador y filtro comparten fila y se apilan en ancho estrecho", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-explorador .mt-filtros"), /display:flex/);
  assert.match(hojaRule(css, ".mt-explorador .mt-filtros", "max-width:760px"), /flex-wrap:wrap/);
  assert.match(hojaRule(css, ".mt-buscar", "max-width:760px"), /flex:1 0 100%/);
  assert.match(hojaRule(css, ".mt-pie-carga", "max-width:940px"), /flex-wrap:wrap/);
});

test("la tabla estrecha conserva nombre, cantidad y total", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-lista :is(th,td):nth-child(3)", "max-width:760px"), /display:none/);
  assert.doesNotMatch(css, /:is\(th,td\):(?:first-child|nth-child\([124]\))\{[^}]*display:none/);
});

test("el stage responde al contenedor y no depende del viewport", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-equipo"), /minmax\(0,1fr\)/);
  assert.doesNotMatch(css, /transform:\s*scale/);
  assert.doesNotMatch(css, /\b\d+(?:\.\d+)?(?:vw|vh)\b/);
});

test("los selects nativos conservan contraste oscuro en control y opciones", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-escala"), /color-scheme:dark/);
  assert.match(hojaRule(css, ".mt-campo"), /background:#121213;color:var\(--mt-tinta-texto\)/);
  assert.match(hojaRule(css, "select option"), /background:#1a1919;color:#EFE7D6/);
});

test("el scroll tiene propietarios explícitos y no compite entre paneles", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".window-content"), /overflow:hidden/);
  assert.match(hojaRule(css, ".mt-cuerpo>.tab"), /overflow:hidden auto/);
  assert.match(hojaRule(css, ".mt-lista"), /min-height:0;overflow:auto/);
  assert.match(hojaRule(css, ".mt-explorador"), /height:794px;display:flex;flex-direction:column/);
  assert.match(hojaRule(css, ".mt-descripcion"), /overflow-y:auto/);
});

test("la ventana inicial de 1100 px usa la composición compacta de la maqueta", async () => {
  const css = await readHojaCss();

  assert.match(css, /@container mt-ventana \(max-width:1190px\)\{\.window-header,\.mt-escala\{zoom:\.85\}\}/);
  assert.match(await readFile(sheetPath, "utf8"), /MTROL_PERSONAJE_INITIAL_WIDTH = 1100/);
});

test("Progresión y Competencias responden a la hoja, no al viewport", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-trabajo", "max-width:940px"), /minmax\(0,1fr\)/);
  assert.match(hojaRule(css, ".mt-condiciones", "max-width:760px"), /minmax\(0,1fr\)/);
  assert.match(hojaRule(css, ".mt-comp", "max-width:940px"), /grid-template-columns/);
  assert.match(hojaRule(css, ".mt-comp", "max-width:760px"), /minmax\(0,1fr\)/);
});
