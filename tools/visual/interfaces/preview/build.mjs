#!/usr/bin/env node
// Arma la vista previa para el teléfono: recorre las interfaces en Chromium y copia sólo los archivos que piden.
// Uso: node tools/visual/interfaces/preview/build.mjs <carpeta de salida nueva>
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const TOOL = resolve(HERE, "..");
const ROOT = resolve(TOOL, "../../..");
const OUT = resolve(process.argv[2] ?? join(ROOT, ".vis-out/preview"));
const PHONE = { width: 390, height: 780 };
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2" };
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="20" fill="none" stroke="#e8dcc2" stroke-width="5"/></svg>';
const TEMPLATES = ["actors/personaje-sheet", "apps/action-hud", "apps/trade-app", "items/objeto-sheet"];

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
const painter = await browser.newPage();
/** Las ilustraciones pesan 2 MB cada una: para el teléfono alcanza con 640 px. */
async function shrink(body, type) {
  const url = await painter.evaluate(async ([data, mime]) => {
    const image = new Image();
    image.src = data;
    await image.decode();
    const scale = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(image.naturalWidth * scale), height: Math.round(image.naturalHeight * scale) });
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(mime, 0.86);
  }, [`data:${type};base64,${body.toString("base64")}`, "image/webp"]);
  return Buffer.from(url.split(",")[1], "base64");
}

// Nombres sin espacios ni acentos, y las ilustraciones en WebP.
const renamed = new Map();
const banners = "assets/skills/banners";
const harness = (await readFile(join(TOOL, "harness.mjs"), "utf8"))
  .replace(/"([^"\n]+\.(?:png|jpg))"/g, (_, name) => `"${rename(name)}"`)
  .replace(/(\$\{ART\}\/)([^`$]+\.png)/g, (_, base, name) => `${base}${rename(name)}`);
function rename(name) {
  const plain = `${name.replace(/\.\w+$/, "").normalize("NFD").replace(/[^\w-]+/g, "-").toLowerCase()}.webp`;
  renamed.set(`systems/mtrol/${banners}/${plain}`, join(ROOT, banners, name));
  return plain;
}

// Los módulos y las hojas de estilo se juntan: así son un archivo de cada uno en lugar de doscientos.
const modules = [
  "scripts/sheets/actors/personaje-sheet.js", "scripts/items/equipment-engine.js", "scripts/constants/body-slots.js", "models/personaje-model.js", "models/objeto-model.js", "models/competencia-model.js",
  "scripts/ui/hud/action-hud-controller.js", "scripts/ui/hud/action-hud-actions.js", "scripts/ui/hud/action-hud-app.js", "scripts/sheets/items/objeto-sheet.js", "scripts/trade/trade-view-model.js", "scripts/ui/trade-app.js"
];
const entry = `globalThis.MTROL_MODULES = { ${modules.map(path => `"${path}": () => import("./${path}")`).join(",\n")} };`;
const { outputFiles: [bundle] } = await build({ stdin: { contents: entry, resolveDir: ROOT }, bundle: true, format: "esm", write: false, charset: "utf8" });
async function joinCss(path) {
  const css = (await readFile(join(ROOT, path), "utf8"))
    .replace(/url\((["']?)(\.[^"')]+)\1\)/g, (_, quote, target) => `url("/${posix.join(posix.dirname(path), target)}")`);
  const parts = await Promise.all(css.split(/(@import url\("[^"]+"\);)/).map(part => {
    const target = part.match(/^@import url\("\/([^"]+)"\);$/)?.[1];
    return target ? joinCss(target) : part;
  }));
  return parts.join("");
}
const styles = (await joinCss("styles/mtrol.css")).replaceAll('url("/', 'url("../');

const orbs = /^systems\/mtrol\/assets\/orbs\//;
async function load(path) {
  if (path === "harness.mjs") return harness;
  if (path === "modulos.mjs") return bundle.text;
  if (path === "systems/mtrol/styles/mtrol.css") return styles;
  if (path === "plantillas.json") {
    const names = TEMPLATES.map(name => `templates/${name}.html`);
    return JSON.stringify(Object.fromEntries(await Promise.all(names.map(async name => [`systems/mtrol/${name}`, await readFile(join(ROOT, name), "utf8")]))));
  }
  if (renamed.has(path)) { const file = renamed.get(path); return shrink(await readFile(file), TYPES[extname(file)]); }
  if (path.startsWith("icons/")) return ICON;
  if (path === "foundry-aprox.css") return readFile(join(TOOL, path));
  if (path === "lib/handlebars.min.js") return readFile(join(TOOL, "node_modules/handlebars/dist/handlebars.min.js"));
  if (path === "lib/jquery.min.js") return readFile(join(TOOL, "node_modules/jquery/dist/jquery.min.js"));
  if (path.startsWith("lib/fontawesome/")) return readFile(join(TOOL, "node_modules/@fortawesome/fontawesome-free", path.slice(16)));
  if (path.startsWith("systems/mtrol/")) { const body = await readFile(join(ROOT, path.slice(14))); return orbs.test(path) ? shrink(body, "image/png") : body; }
  return readFile(join(HERE, path));
}

const files = new Map();
const missing = [];
const server = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://local").pathname).slice(1) || "index.html";
  try {
    const body = files.get(path) ?? await load(path);
    files.set(path, body);
    response.writeHead(200, { "content-type": orbs.test(path) ? "image/webp" : TYPES[extname(path)] ?? "application/octet-stream" }).end(body);
  } catch { if (path !== "favicon.ico") missing.push(path); response.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));

const page = await browser.newPage({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
const frame = page.frameLocator("#marco");
const shots = join(OUT, "../preview-capturas");
await mkdir(shots, { recursive: true });
let count = 0;
const shoot = async name => { await page.waitForTimeout(500); await page.screenshot({ path: join(shots, `${String(count += 1).padStart(2, "0")}-${name}.png`) }); };
await frame.locator(".mtrol-personaje").waitFor();
for (const tab of ["personaje", "combate", "competencias", "inventario", "progresion"]) {
  await frame.locator(`.sheet-tabs [data-tab='${tab}']`).click();
  await frame.locator(`.mt-cuerpo > [data-tab='${tab}']`).evaluate(async node => { for (let top = 0; top < node.scrollHeight; top += 500) { node.scrollTop = top; await new Promise(done => setTimeout(done, 60)); } node.scrollTop = 0; });
  await shoot(`ficha-${tab}`);
}
for (const view of ["Ficha", "HUD", "Astrolabio", "Objetos", "Comercio"]) {
  await page.locator("#vistas button", { hasText: view }).tap();
  const options = await page.locator("#opciones button:not(#pc)").allTextContents();
  for (const option of options) { await page.getByRole("button", { name: option, exact: true }).tap(); await shoot(`${view}-${option}`.toLowerCase().replaceAll(" ", "-")); }
}
await page.locator("#pc").tap();
await shoot("tamano-pc");
await page.locator("#vistas button", { hasText: "Ficha" }).tap();
await shoot("ficha-pc");
await browser.close();
server.close();

await access(OUT).then(() => { throw new Error(`${OUT} ya existe: elegí una carpeta nueva.`); }, () => {});
for (const [path, body] of files) { await mkdir(dirname(join(OUT, path)), { recursive: true }); await writeFile(join(OUT, path), body); }
console.log(`${files.size} archivos, ${Math.round([...files.values()].reduce((sum, body) => sum + body.length, 0) / 1024)} KB`);
console.log(`Faltan: ${missing.join(", ") || "ninguno"}`);
console.log(`Errores: ${[...new Set(errors)].join("\n") || "ninguno"}`);
process.exitCode = errors.length || missing.length ? 1 : 0;
