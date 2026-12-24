#!/usr/bin/env node
// HUD Astrolabio · comparación visual de Fase 2 (VIS-01…09) + chequeos de interacción en Chromium.
// Solo QA (D-12): no es runtime ni entra en el ZIP. Requiere el Chromium de Playwright instalado en la
// máquina (no es dependencia del repo) y `npm ci --prefix tools/visual/astrolabio` (handlebars).
//
// Uso: node tools/visual/astrolabio/run.mjs --design <dir del paquete de diseño> --out <dir de salida>
//   <dir del paquete> = carpeta con referencia/ (9 PNG + MT-HUD-Interactivo.html), p. ej.
//   docs/design/hud-astrolabio de la rama del PR #25. Nada se copia al repo: el catálogo y los retratos
//   de ejemplo se leen de la maqueta en tiempo de ejecución, solo para reproducir la prueba (CONTRATO).
//
// Criterio (R2.1 / DEC-R2-VIS): 1280 × 400, escala 1, DPR 1; CIEDE2000 ΔE00 > 3 en ≤ 0,5 % de los píxeles
// (≤ 2 560 de 512 000) por captura; regiones intencionales declaradas antes (regions.json); solo píxeles
// opacos del HUD (el mapa de la escena no se compara).
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(HERE, "../../..");
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, list) => {
  if (value.startsWith("--")) pairs.push([value.slice(2), list[index + 1]]);
  return pairs;
}, []));
const DESIGN = resolve(args.design ?? join(ROOT, "docs/design/hud-astrolabio"));
const OUT = resolve(args.out ?? join(ROOT, ".vis-out"));
const REFERENCE_DIR = join(DESIGN, "referencia");
const MOCKUP = join(REFERENCE_DIR, "MT-HUD-Interactivo.html");
if (!existsSync(MOCKUP)) throw new Error(`No encuentro la maqueta en ${MOCKUP} (--design)`);

const FAMILIES = ["violeta", "carmesi", "esmeralda"];
const TABS = ["combate", "competencias", "utilidades"];
const THRESHOLD = 3;
const MAX_PERCENT = 0.5;
// Contra las PNG oficiales la escena no es reproducible: el color se compara donde el HUD es opaco
// (α ≥ 250; la sombra del contenedor deja el arte en 254).
const OPAQUE = 250;
const regions = JSON.parse(await readFile(join(HERE, "regions.json"), "utf8"));
const { ASTROLABIO_GEOMETRY } = await import(pathToFileURL(join(ROOT, "scripts/ui/hud/astrolabio/astrolabio-geometry.js")).href);
// Una pieza falla si más del 1 % de su caja queda fuera de tolerancia frente a la maqueta local.
const MAX_BOX_RATIO = 0.01;

// Catálogo de la prueba visual (iconos a0…a38 y retratos face0…2) leído de la maqueta, sin copiarlo.
const mockupHtml = await readFile(MOCKUP, "utf8");
const catalog = {};
for (const match of mockupHtml.matchAll(/"((?:a|face)\d+)":"(data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+)"/g)) catalog[match[1]] = match[2];
if (Object.keys(catalog).length !== 42) throw new Error(`Catálogo incompleto en la maqueta (${Object.keys(catalog).length}/42)`);

const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png" };

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://local");
    let path = decodeURIComponent(url.pathname);
    if (path === "/__fixture/catalog.json") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(catalog));
      return;
    }
    let base = ROOT;
    if (path.startsWith("/__design/")) { base = REFERENCE_DIR; path = path.slice("/__design".length); }
    else if (path.startsWith("/systems/mtrol/")) path = path.slice("/systems/mtrol".length);
    const file = normalize(join(base, path));
    if (!file.startsWith(base + sep)) throw new Error("fuera de raíz");
    const body = await readFile(file);
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(join(process.cwd(), "x.js"))("playwright"); }
const browser = await playwright.chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 850 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
await mkdir(OUT, { recursive: true });

// --regression "<css>": inyecta una regresión deliberada en el Astrolabio (prueba de sensibilidad del
// comparador: una pieza ausente o desplazada debe dar FAIL). --only <id>: una sola captura.
async function harnessPage() {
  const page = await context.newPage();
  await page.goto(`${origin}/tools/visual/astrolabio/harness.html`);
  await page.waitForFunction(() => globalThis.__harnessReady === true);
  if (args.regression) await page.addStyleTag({ content: args.regression });
  return page;
}

async function captureOwn(page, family, tab) {
  const result = await page.evaluate(({ family, tab }) => globalThis.__astrolabio.mount({ family, tab }), { family, tab });
  if (!result.ok) throw new Error("decorateAstrolabioSvgs no terminó");
  return page.locator(".mtrol-astrolabio__frame").screenshot({ omitBackground: true });
}

// Maqueta renderizada en ESTE entorno (mismas fuentes y rasterizador), tres variantes del mismo recorte:
// `full` (escena + HUD, opaca), `scene` (escena sin HUD) y `alpha` (HUD sin escena, transparente = cobertura).
// Separa diferencias de implementación de diferencias de entorno respecto de las PNG oficiales.
async function captureMockup(family, tab) {
  const page = await context.newPage();
  await page.goto(`${origin}/__design/MT-HUD-Interactivo.html`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.selectOption("#family", { index: FAMILIES.indexOf(family) });
  await page.locator("#hud .tab").nth(tab).click();
  await page.mouse.move(0, 0);
  await page.addStyleTag({ content: "header,footer,#message,#tip{visibility:hidden!important}" });
  const box = await page.locator("#hud").boundingBox();
  const clip = { x: Math.round(box.x), y: Math.round(box.y), width: 1280, height: 400 };
  const full = await page.screenshot({ clip });
  const hud = await page.addStyleTag({ content: "#hud{visibility:hidden!important}" });
  const scene = await page.screenshot({ clip });
  await hud.evaluate(node => node.remove());
  await page.addStyleTag({ content: "html,body{background:transparent!important}body:before{display:none!important}" });
  const alpha = await page.screenshot({ omitBackground: true, clip });
  await page.close();
  return { full, scene, alpha, box };
}

async function compare(page, { own, scene, target, coverage = null, ownIsOpaque = false, opaqueOnly = 0, checkCoverage = true, boxes = [] }) {
  const b64 = buffer => (buffer ? buffer.toString("base64") : null);
  return page.evaluate(async ({ own, scene, target, coverage, regions, threshold, ownIsOpaque, opaqueOnly, checkCoverage, boxes }) => {
    const { compareRgba } = await import("/tools/visual/astrolabio/ciede2000.mjs");
    const load = async data => {
      if (!data) return null;
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const g = canvas.getContext("2d");
      g.drawImage(image, 0, 0);
      return { data: g.getImageData(0, 0, image.width, image.height).data, width: image.width, height: image.height };
    };
    const [a, s, t, c] = await Promise.all([load(own), load(scene), load(target), load(coverage)]);
    for (const other of [s, t, c].filter(Boolean)) {
      if (other.width !== a.width || other.height !== a.height) return { error: `tamaño ${other.width}×${other.height} ≠ ${a.width}×${a.height}` };
    }
    const result = compareRgba(a.data, s.data, t.data, { width: a.width, height: a.height, threshold, regions, coverage: c?.data ?? null, ownIsOpaque, opaqueOnly, checkCoverage, boxes });
    const canvas = new OffscreenCanvas(a.width, a.height);
    canvas.getContext("2d").putImageData(new ImageData(result.diff, a.width, a.height), 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    delete result.diff;
    return { ...result, diffPng: btoa(binary) };
  }, { own: b64(own), scene: b64(scene), target: b64(target), coverage: b64(coverage), regions: regions.regions, threshold: THRESHOLD, ownIsOpaque, opaqueOnly, checkCoverage, boxes });
}

const page = await harnessPage();
const report = { date: new Date().toISOString(), chromium: browser.version(), playwright: require("playwright/package.json").version,
  regression: args.regression ?? null,
  viewport: "1440×850 (captura 1280×400)", dpr: 1, threshold: THRESHOLD, maxPercent: MAX_PERCENT, opaqueAlpha: OPAQUE, regions, captures: [] };
for (const family of FAMILIES) {
  for (const [tab, tabName] of TABS.entries()) {
    const id = `${family}-${tabName}`;
    if (args.only && args.only !== id) continue;
    const own = await captureOwn(page, family, tab);
    const mockup = await captureMockup(family, tab);
    const reference = await readFile(join(REFERENCE_DIR, `${id}.png`));
    // VIS oficial: Astrolabio sobre la escena, contra la PNG aprobada, con cobertura de la maqueta.
    const vsReference = await compare(page, { own, scene: mockup.scene, target: reference, coverage: mockup.alpha, opaqueOnly: OPAQUE });
    // Implementación: Astrolabio vs maqueta, ambos en este entorno y sobre la misma escena.
    const vsMockup = await compare(page, { own, scene: mockup.scene, target: mockup.full, coverage: mockup.alpha, boxes: ASTROLABIO_GEOMETRY });
    const failedPieces = vsMockup.perBox.filter(box => box.ratio > MAX_BOX_RATIO);
    // Geometría medida en el DOM real (0 px): cada pieza en su caja de geometria.json.
    const geometry = await page.evaluate(() => {
      const stage = document.querySelector(".mtrol-astrolabio__stage").getBoundingClientRect();
      return [...document.querySelectorAll(".mtrol-astrolabio__stage [style*='z-index']")].map(node => {
        const r = node.getBoundingClientRect();
        const style = node.getAttribute("style");
        const want = style.match(/left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px;z-index:(\d+)/).slice(1).map(Number);
        return { z: want[4], want: want.slice(0, 4), got: [r.left - stage.left, r.top - stage.top, r.width, r.height].map(v => Math.round(v * 100) / 100) };
      });
    });
    const geometryErrors = geometry.filter(entry => entry.want.some((value, index) => Math.abs(value - entry.got[index]) > 0.01));
    // Línea base de entorno: la propia maqueta renderizada aquí vs la PNG aprobada.
    const envBaseline = await compare(page, { own: mockup.full, scene: mockup.scene, target: reference, coverage: mockup.alpha, ownIsOpaque: true, opaqueOnly: OPAQUE, checkCoverage: false });
    await writeFile(join(OUT, `${id}.astrolabio.png`), own);
    await writeFile(join(OUT, `${id}.maqueta-local.png`), mockup.full);
    for (const [name, result] of [["vs-referencia", vsReference], ["vs-maqueta-local", vsMockup], ["maqueta-local-vs-referencia", envBaseline]]) {
      if (result.diffPng) await writeFile(join(OUT, `${id}.diff.${name}.png`), Buffer.from(result.diffPng, "base64"));
      delete result.diffPng;
    }
    const implementationPass = vsMockup.overPercent <= MAX_PERCENT && failedPieces.length === 0 && geometryErrors.length === 0 && geometry.length === 28;
    const entry = { id, mockupBox: mockup.box, geometryChecked: geometry.length, geometryErrors, failedPieces, vsReference, vsMockup, envBaseline,
      implementationPass, pass: implementationPass && vsReference.overPercent <= MAX_PERCENT };
    report.captures.push(entry);
    console.log(`${id.padEnd(24)} impl ${implementationPass ? "PASS" : "FAIL"} (piezas ${failedPieces.map(p => p.pieza).join(",") || "ok"}, geometría ${geometry.length - geometryErrors.length}/${geometry.length})  vs ref ${vsReference.overPercent.toFixed(3)}% (${vsReference.over}px)  vs maqueta local ${vsMockup.overPercent.toFixed(3)}% (${vsMockup.over}px)  entorno ${envBaseline.overPercent.toFixed(3)}%`);
  }
}

// ---------- Interacción (T28c, T28d, T7d) sobre el DOM real ----------
// 1920 × 1080: a escala 1,3 el contenedor mide 1664 × 520 y debe caber entero para probar cada control.
await page.setViewportSize({ width: 1920, height: 1080 });
const interaction = await page.evaluate(async () => {
  const out = { hitTesting: [], tabOrder: [], t7d: null };
  for (const scale of [0.5, 1, 1.3]) {
    await globalThis.__astrolabio.mount({ family: "violeta", tab: 0, scale });
    const controls = [...document.querySelectorAll(".mtrol-astrolabio__stage button, [data-astrolabio-portrait]")];
    for (const control of controls) {
      const r = control.getBoundingClientRect();
      const probes = { center: [r.left + r.width / 2, r.top + r.height / 2], inset: [r.left + 3, r.top + r.height / 2] };
      for (const [name, [x, y]] of Object.entries(probes)) {
        const hit = document.elementFromPoint(x, y);
        const owner = hit?.closest?.("button, [data-astrolabio-portrait]");
        out.hitTesting.push({ scale, control: control.dataset.action ?? "portrait", index: control.closest("[data-slot-index]")?.dataset.slotIndex ?? control.dataset.bankIndex ?? null, probe: name, ok: owner === control });
      }
    }
    // Huecos: entre ajustes y visibilidad, sobre el arte del marco y fuera del HUD → no hay control.
    for (const [x, y] of [[1199, 184], [60, 120], [640, 395], [5, 5]]) {
      const hit = document.elementFromPoint(x * scale, y * scale);
      out.hitTesting.push({ scale, control: "gap", index: `${x},${y}`, probe: "gap", ok: !hit?.closest?.("button, [data-astrolabio-portrait]") });
    }
  }
  await globalThis.__astrolabio.mount({ family: "violeta", tab: 0, scale: 1 });
  document.body.focus();
  for (let i = 0; i < 16; i += 1) out.tabOrder.push(null);
  // T7d: dos HUD montados + rerender: ids únicos y referencias internas propias.
  const second = document.createElement("section");
  second.id = "mtrol-action-hud-b";
  second.className = "mtrol mtrol-action-hud-app";
  second.style.cssText = "position:absolute;left:0;top:420px";
  document.body.append(second);
  await globalThis.__astrolabio.mount({ family: "carmesi", tab: 0, target: second });
  await globalThis.__astrolabio.mount({ family: "carmesi", tab: 0, target: second });
  const ids = [...document.querySelectorAll("[id]")].map(node => node.id);
  const duplicated = ids.filter((id, index) => ids.indexOf(id) !== index);
  const svgRefs = [...document.querySelectorAll("svg [clip-path], svg [stroke]")]
    .map(node => (node.getAttribute("clip-path") ?? node.getAttribute("stroke") ?? "").match(/url\(#([^)]+)\)/)?.[1]).filter(Boolean);
  out.t7d = {
    ids: ids.length, uniqueIds: new Set(ids).size, duplicated,
    svgIds: [...document.querySelectorAll("svg [id]")].map(node => node.id),
    danglingRefs: svgRefs.filter(ref => !document.getElementById(ref)).length,
    svgCount: document.querySelectorAll(".mtrol-astrolabio__bar svg, .mtrol-astrolabio__cooldown svg").length
  };
  second.remove();
  return out;
});
// T28d: recorrido real con Tab.
await page.evaluate(() => globalThis.__astrolabio.mount({ family: "violeta", tab: 0 }));
await page.mouse.click(1430, 840);
for (let i = 0; i < 16; i += 1) {
  await page.keyboard.press("Tab");
  interaction.tabOrder[i] = await page.evaluate(() => {
    const el = document.activeElement;
    return el ? `${el.dataset?.action ?? el.tagName.toLowerCase()}${el.dataset?.bankIndex ? `:${el.dataset.bankIndex}` : ""}${el.closest?.("[data-slot-index]") ? `:${el.closest("[data-slot-index]").dataset.slotIndex}` : ""}` : null;
  });
}
report.interaction = interaction;
report.summary = {
  vis: `${report.captures.filter(entry => entry.pass).length}/${report.captures.length}`,
  visImplementation: `${report.captures.filter(entry => entry.implementationPass).length}/${report.captures.length}`,
  hitTestingFailures: interaction.hitTesting.filter(entry => !entry.ok),
  t7d: interaction.t7d,
  tabOrder: interaction.tabOrder
};
await writeFile(join(OUT, "report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.summary, null, 2));
await browser.close();
server.close();
