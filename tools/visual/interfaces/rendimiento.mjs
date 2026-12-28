#!/usr/bin/env node
// Mide cuánto le cuesta al navegador mover la hoja de personaje, cambiar de pestaña y desplazarse por ella.
// Uso: npm ci --prefix tools/visual/interfaces && node tools/visual/interfaces/rendimiento.mjs [--dpr 1] [--css "<reglas a probar>"] [--root <otra copia del sistema>]
// Sirve para comparar dos versiones en la misma máquina: sin placa de video, los tiempos son más altos que en una PC de juego.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const argument = name => { const index = process.argv.indexOf(`--${name}`); return index > 0 ? process.argv[index + 1] : null; };
const HERE = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const ROOT = resolve(argument("root") ?? HERE);
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2" };
const TABS = ["personaje", "combate", "competencias", "inventario", "progresion"];

const server = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://local").pathname);
  // El arnés sale siempre de esta copia; el sistema medido, de --root.
  const base = path.startsWith("/tools/") ? HERE : ROOT;
  const file = normalize(join(base, path.replace(/^\/systems\/mtrol/, "")));
  try {
    if (!file.startsWith(base + sep)) throw new Error("fuera de raíz");
    const body = await readFile(file);
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));

const { chromium } = createRequire(import.meta.url)("playwright");
// Como en una PC con pantalla común (escala 100 %): el texto nítido tiene prioridad sobre separar en capas, y mover o desplazar obliga a redibujar.
const browser = await chromium.launch({ args: ["--enable-lcd-text", "--disable-prefer-compositing-to-lcd-text"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 820 }, deviceScaleFactor: Number(argument("dpr") ?? 1) });
await page.goto(`http://127.0.0.1:${server.address().port}/tools/visual/interfaces/harness.html`);
await page.waitForFunction(() => globalThis.__ui);
await page.evaluate(async () => { await globalThis.__ui.mountSheet({ gm: true }); await document.fonts.ready; });
await page.locator(".mtrol-personaje").waitFor();
const extra = argument("css");
if (extra) await page.addStyleTag({ content: extra });
await page.waitForTimeout(1500);

/** Corre `action` y suma el trabajo de dibujo que generó, en todos los hilos. */
async function measure(action, data) {
  await browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "cc"] });
  const frames = await page.evaluate(action, data);
  await page.waitForTimeout(700);
  const { traceEvents } = JSON.parse((await browser.stopTracing()).toString());
  const total = name => traceEvents.filter(event => event.name === name && event.ph === "X").reduce((sum, event) => sum + event.dur / 1000, 0);
  frames.sort((a, b) => a - b);
  return { frames: frames.length, medianMs: frames[frames.length >> 1], worstMs: frames.at(-1), rasterMs: total("RasterTask"), paintMs: total("Paint"), layoutMs: total("Layout") + total("UpdateLayoutTree") };
}
const loop = `async step => { const out = []; let last = await new Promise(requestAnimationFrame); for (let i = 1; i <= 40; i++) { step(i); const now = await new Promise(requestAnimationFrame); out.push(now - last); last = now; } return out; }`;

const rows = [];
for (const tab of TABS) {
  const change = await measure(async name => {
    const start = performance.now();
    document.querySelector(`.sheet-tabs [data-tab="${name}"]`).click();
    await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
    return [performance.now() - start];
  }, tab);
  const drag = await measure(async run => {
    const root = document.querySelector(".mtrol-personaje"); const left = root.offsetLeft; const top = root.offsetTop;
    return (0, eval)(run)(i => { root.style.left = `${left + i * 7 % 200}px`; root.style.top = `${top + i * 3 % 60}px`; });
  }, loop);
  const scroll = await measure(async run => {
    const node = document.querySelector(".mt-cuerpo>.tab.active");
    return (0, eval)(run)(i => { node.scrollTop = i * 12; });
  }, loop);
  await page.evaluate(() => { document.querySelector(".mt-cuerpo>.tab.active").scrollTop = 0; });
  rows.push(...Object.entries({ "cambio de pestaña": change, arrastre: drag, desplazamiento: scroll }).map(([accion, values]) => ({
    pestaña: tab, accion, "cuadro medio (ms)": +values.medianMs.toFixed(1), "peor cuadro (ms)": +values.worstMs.toFixed(1),
    "dibujo por cuadro (ms)": +(values.rasterMs / values.frames).toFixed(1), "pintura por cuadro (ms)": +(values.paintMs / values.frames).toFixed(1)
  })));
}
console.table(rows);
await browser.close();
server.close();
