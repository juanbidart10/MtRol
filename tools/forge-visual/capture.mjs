// FORGE-01 V1 — Capturas y medición de la Forja contra la maqueta aprobada.
//
// Uso: node tools/forge-visual/capture.mjs <carpeta-de-salida> [maqueta-aprobada.png]
// Con la maqueta también compara el color de los marcos zona por zona.
//
// Herramienta de QA: no se empaqueta ni corre en CI. Necesita `playwright` y
// `handlebars` resolubles desde NODE_PATH; no son dependencias del sistema.
// Reproduce la ventana de Foundry (clase, cabecera y contenido), no Foundry.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const Handlebars = require("handlebars");

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = process.argv[2], mockupPath = process.argv[3];
if (!output) throw new Error("Falta la carpeta de salida.");
await mkdir(output, { recursive: true });

globalThis.foundry = { utils: { duplicate: structuredClone, deepClone: structuredClone } };
globalThis.game = { user: { isGM: true }, system: { id: "mtrol" } };
const { buildCompetenceForgeViewModel } = await import("../../scripts/sheets/items/competencia-forge-view-model.js");
const template = Handlebars.compile(await readFile(join(root, "templates/items/competencia-forge.html"), "utf8"));

// Posiciones medidas sobre docs/design/forja/maqueta-aprobada.png: x, y, ancho, alto.
const MOCKUP = {
  editor: [20, 88, 901, 844], icon: [46, 102, 150, 155], name: [221, 140, 434, 52], level: [692, 141, 204, 52],
  category: [221, 235, 318, 46], domain: [563, 235, 332, 46], uses: [30, 302, 878, 222],
  "use-espadas": [228, 368, 279, 61], "use-botas": [521, 368, 293, 61], "use-escudo": [228, 444, 205, 63],
  "use-pluma": [445, 444, 202, 63], "use-espada": [659, 444, 236, 63], resolution: [30, 540, 879, 253],
  roll: [261, 603, 496, 51], damage: [124, 715, 328, 53], counter: [560, 715, 327, 53],
  animaciones: [34, 814, 872, 45], avanzadas: [34, 870, 872, 46], preview: [934, 88, 582, 776],
  art: [954, 153, 540, 288], facts: [960, 594, 532, 149], cancel: [958, 945, 192, 56], save: [1171, 945, 333, 56]
};
const TOLERANCE = 8;
// Distancia RGB admitida entre el oro del marco en la maqueta y en la captura.
const COLOR_TOLERANCE = 60;
const MIN_FONT = 11;
// El icono y la ilustración son imágenes distintas a las del ejemplo.
const COLOR_REGIONS = Object.keys(MOCKUP).filter(region => !["icon", "art"].includes(region));

const SYSTEM = {
  nivel: 1, categoria: "hechizo", actionDomain: "MAGICAL", responseDomain: null,
  capabilities: ["OFFENSIVE", "COUNTERATTACK", "REACTION"], allowedResponses: ["DEFENSE", "DODGE"],
  responseCapability: null, formula: "2d10 + 1d12 + 5", damageFormula: "2d8 + 3", counterDamageFormula: "1d8 + 3",
  damageSourceAttribute: "aura", damageCostType: "none", resolutionResult: "damage", requiresOpposition: true,
  actionType: "combatSkill", oppositionType: "free", defenseType: "custom", effect: "none", specialAbilityHandler: "default",
  banner: "/assets/skills/banners/muro-de-fuego.png", descripcion: "", fx: { duracion: 5000, escala: 1 }
};
const item = (system = {}, name = "Muro de Fuego") => ({
  type: "competencia", name, img: "/assets/skills/banners/ojo-de-ulghur.png", parent: null, system: { ...SYSTEM, ...system }
});
const valid = { editable: true, errors: [] };
const DESIGN = [1536, 1024];
const STATES = [
  { id: "maqueta", item: item(), options: valid, size: DESIGN, measure: true },
  { id: "heredado", item: item({ counterDamageFormula: "" }), options: valid, size: DESIGN },
  { id: "cero", item: item({ counterDamageFormula: "0" }), options: valid, size: DESIGN },
  { id: "invalido", item: item({ formula: "2d10 + @atributos.magia" }), size: DESIGN,
    options: { editable: true, errors: ["Configuración inválida de Muro de Fuego: Atributo desconocido: @atributos.magia."] } },
  { id: "solo-lectura", item: item(), options: { editable: false, errors: [] }, size: DESIGN },
  { id: "nivel-5", item: item({ nivel: 5 }), options: valid, size: DESIGN },
  { id: "todos-los-usos", size: DESIGN, options: valid, item: item({
    capabilities: ["OFFENSIVE", "MOVEMENT", "DEFENSE", "DODGE", "COUNTERATTACK", "REACTION"],
    formula: "1d20 + @atributos.aura + @competencias.magia + 2d10 + 1d12 + 5"
  }, "Danza interminable de las espadas del crepúsculo") },
  { id: "sin-dano", item: item({ resolutionResult: "movement", capabilities: ["MOVEMENT", "DODGE", "REACTION"] }), options: valid, size: DESIGN },
  { id: "animaciones", item: item(), options: valid, size: DESIGN, open: ["animaciones"] },
  { id: "avanzadas", item: item(), options: valid, size: DESIGN, open: ["avanzadas"] },
  { id: "reducida-1000", item: item(), options: valid, size: [1000, 667], measure: true },
  { id: "reducida-700", item: item(), options: valid, size: [700, 760] },
  { id: "reducida-480", item: item(), options: valid, size: [480, 640] }
];

// Foundry da color a los elementos desde su propia capa: un texto que sólo lo
// hereda de la Forja termina oscuro sobre negro. Se imita con un color testigo.
const HOST_COLOR = "rgb(34, 34, 34)";
const HOST_STYLE = `@layer foundry { :is(p, a, em, small, label, legend, li, summary, dt, dd, h1, h2, h3, h4, input, select, textarea, button) { color: ${HOST_COLOR} } }`;

const page = ({ item: source, options, size, open = [] }) => {
  const content = template(buildCompetenceForgeViewModel(source, options), {
    allowProtoPropertiesByDefault: false
  }).replace(/data-forge-section="([^"]+)"/g, (match, id) => open.includes(id) ? `${match} open` : match);
  return `<!DOCTYPE html><html lang="es"><meta charset="utf-8"><link rel="stylesheet" href="/styles/mtrol.css">
<style>${HOST_STYLE}</style>
<style>html,body{margin:0;background:#333}.window-app{position:absolute;display:flex;flex-direction:column;overflow:hidden}</style>
<div class="app window-app mtrol-forja" style="left:0;top:0;width:${size[0]}px;height:${size[1]}px">
<header class="window-header flexrow draggable resizable"><h4 class="window-title">Forja de Habilidades</h4>
<a class="header-button control close"><i class="fas fa-times"></i>Close</a></header>
<section class="window-content">${content}</section></div></html>`;
};

const TYPES = { ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
const server = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://local").pathname);
  const state = STATES.find(entry => path === `/${entry.id}`);
  if (state) return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(state));
  try {
    const data = await readFile(join(root, normalize(path)));
    response.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(data);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();

// Color del filo: promedio del 15 % más brillante de una banda de 5 px por dentro del borde.
async function frameColors(png) {
  const tab = await browser.newPage();
  const colors = await tab.evaluate(async ({ source, regions }) => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return Object.fromEntries(regions.map(([region, [x, y, width, height]]) => {
      const { data } = context.getImageData(x, y, width, height), band = [];
      for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) {
        if (Math.min(row, column, height - 1 - row, width - 1 - column) >= 5) continue;
        const index = (row * width + column) * 4;
        band.push([data[index], data[index + 1], data[index + 2]]);
      }
      band.sort((a, b) => b[0] + b[1] + b[2] - a[0] - a[1] - a[2]);
      const bright = band.slice(0, Math.ceil(band.length * .15));
      return [region, [0, 1, 2].map(channel => Math.round(bright.reduce((sum, color) => sum + color[channel], 0) / bright.length))];
    }));
  }, { source: `data:image/png;base64,${png.toString("base64")}`, regions: COLOR_REGIONS.map(region => [region, MOCKUP[region]]) });
  await tab.close();
  return colors;
}
const mockupColors = mockupPath ? await frameColors(await readFile(mockupPath)) : null;

const report = [];
for (const state of STATES) {
  const tab = await browser.newPage({ viewport: { width: state.size[0], height: state.size[1] }, deviceScaleFactor: 1 });
  const failures = [];
  tab.on("requestfailed", request => failures.push(request.url()));
  tab.on("response", response => { if (response.status() >= 400) failures.push(response.url()); });
  await tab.goto(`${origin}/${state.id}`, { waitUntil: "networkidle" });
  await tab.evaluate(() => document.fonts.ready);
  const result = await tab.evaluate(hostColor => {
    const box = element => { const { x, y, width, height } = element.getBoundingClientRect(); return [x, y, width, height]; };
    const visible = [...document.querySelectorAll(".mtrol-forja-form :is(input, select, button, summary, textarea)")]
      .filter(element => element.checkVisibility());
    const frame = document.querySelector(".mtrol-forja").getBoundingClientRect();
    const texts = document.createTreeWalker(document.querySelector(".mtrol-forja"), NodeFilter.SHOW_TEXT);
    const hostColored = new Set();
    const fontSizes = visible.filter(element => element.matches("input:not([type=checkbox]), select, textarea"))
      .map(element => parseFloat(getComputedStyle(element).fontSize));
    while (texts.nextNode()) {
      const element = texts.currentNode.parentElement;
      if (texts.currentNode.textContent.trim() && element.checkVisibility() && !element.matches(".close, option")) {
        fontSizes.push(parseFloat(getComputedStyle(element).fontSize));
        if (getComputedStyle(element).color === hostColor) hostColored.add(element.textContent.trim());
      }
    }
    return {
      hostColored: [...hostColored],
      minFont: Math.min(...fontSizes),
      boxes: Object.fromEntries([...document.querySelectorAll("[data-forge-region]")].map(element => [element.dataset.forgeRegion, box(element)])),
      cut: visible.filter(element => { const rect = element.getBoundingClientRect(); return rect.left < frame.left - 1 || rect.right > frame.right + 1; })
        .map(element => element.name || element.textContent.trim()),
      clipped: [...document.querySelectorAll(".mtrol-forja-use, .mtrol-forja-plate, .mtrol-forja-button, .mtrol-forja-badges li, .mtrol-forja-section summary")]
        .filter(element => element.checkVisibility() && element.scrollWidth > element.clientWidth + 1).map(element => element.textContent.trim()),
      overlaps: visible.flatMap((left, index) => visible.slice(index + 1).filter(right => {
        if (left.contains(right) || right.contains(left)) return false;
        if (left.closest(".mtrol-forja-footer") || right.closest(".mtrol-forja-footer")) return false;
        const a = left.getBoundingClientRect(), b = right.getBoundingClientRect();
        return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      }).map(right => `${left.name || left.textContent.trim()} / ${right.name || right.textContent.trim()}`)),
      fonts: [...document.fonts].filter(font => font.status === "loaded").map(font => `${font.family} ${font.weight} ${font.style}`)
    };
  }, HOST_COLOR);
  const scale = state.size[0] / DESIGN[0];
  const deviations = state.measure ? Object.entries(MOCKUP).map(([region, expected]) => {
    const actual = result.boxes[region];
    return { region, max: actual ? Math.max(...expected.map((value, index) => Math.abs(value - actual[index] / scale))) : Infinity };
  }) : [];
  if (state.open) {
    await tab.evaluate(id => document.querySelector(`[data-forge-region="${id}"]`).scrollIntoView({ block: "start" }), state.open[0]);
  }
  const png = await tab.screenshot({ path: join(output, `${state.id}.png`) });
  const colors = mockupColors && state.id === "maqueta" ? await frameColors(png) : null;
  const colorDistances = colors ? COLOR_REGIONS.map(region => ({
    region, mockup: mockupColors[region], actual: colors[region],
    distance: Math.round(Math.hypot(...mockupColors[region].map((value, index) => value - colors[region][index])))
  })) : [];
  await tab.close();
  report.push({
    id: state.id, size: state.size, failures, cut: result.cut, clipped: result.clipped, overlaps: result.overlaps, hostColored: result.hostColored, minFont: Number(result.minFont.toFixed(2)), fonts: result.fonts,
    ...(state.measure ? {
      maxDeviation: Number(Math.max(...deviations.map(entry => entry.max)).toFixed(2)),
      outOfTolerance: deviations.filter(entry => entry.max > TOLERANCE)
    } : {}),
    ...(colors ? {
      maxColorDistance: Math.max(...colorDistances.map(entry => entry.distance)),
      colorDistances,
      colorOutOfTolerance: colorDistances.filter(entry => entry.distance > COLOR_TOLERANCE)
    } : {})
  });
}
await browser.close();
server.close();
await writeFile(join(output, "medicion.json"), `${JSON.stringify(report, null, 2)}\n`);
const failed = report.filter(entry => entry.failures.length || entry.cut.length || entry.clipped.length || entry.overlaps.length || entry.hostColored.length ||
  entry.minFont < MIN_FONT || entry.outOfTolerance?.length || entry.colorOutOfTolerance?.length);
for (const entry of report) {
  console.log(`${failed.includes(entry) ? "FALLA" : "ok   "} ${entry.id}${entry.maxDeviation === undefined ? "" : ` · desvío máximo ${entry.maxDeviation} px`} · letra mínima ${entry.minFont} px${entry.maxColorDistance === undefined ? "" : ` · color ${entry.maxColorDistance}`}`);
}
for (const entry of failed) console.log(JSON.stringify(entry, null, 1));
process.exitCode = failed.length ? 1 : 0;
