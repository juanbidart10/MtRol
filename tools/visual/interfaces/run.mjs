#!/usr/bin/env node
// Capturas de las interfaces unificadas (tooltip, configurador, objetos, comercio, GM) con el código real del sistema.
// Uso: npm ci --prefix tools/visual/interfaces && node tools/visual/interfaces/run.mjs [--out <dir>] [--only <texto>] [--size 1366x768]
// Requiere Playwright con Chromium en la máquina. No prueba Foundry: el marco de ventana es una aproximación.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { SCENES } from "./scenes.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const argument = name => { const index = process.argv.indexOf(`--${name}`); return index > 0 ? process.argv[index + 1] : null; };
const OUT = resolve(argument("out") ?? join(ROOT, ".vis-out/interfaces"));
const only = argument("only");
const SIZES = (argument("size") ?? "1366x768").split(",").map(text => text.split("x").map(Number));
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2" };
const FALLBACK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="20" fill="none" stroke="#e8dcc2" stroke-width="5"/></svg>';

const server = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://local").pathname).replace(/^\/systems\/mtrol/, "");
  const file = normalize(join(ROOT, path));
  try {
    if (!file.startsWith(ROOT + sep)) throw new Error("fuera de raíz");
    const body = await readFile(file);
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    // Los íconos propios de Foundry no están en el repositorio.
    if (path.startsWith("/icons/")) response.writeHead(200, { "content-type": "image/svg+xml" }).end(FALLBACK);
    else response.writeHead(404).end();
  }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
await mkdir(OUT, { recursive: true });
let failures = 0;
const queue = SIZES.flatMap(size => SCENES.filter(scene => !only || only.split(",").some(text => scene.id.includes(text))).map(scene => ({ size, scene })));

async function worker() {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { size: [width, height], scene } = job;
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", reply => { if (reply.status() === 404) errors.push(`404 ${new URL(reply.url()).pathname}`); });
    const name = `${scene.id}-${width}x${height}`;
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/tools/visual/interfaces/harness.html`);
      await page.waitForFunction(() => globalThis.__ui);
      await scene.run(page);
      await page.evaluate(() => globalThis.__ui.settle());
      await page.screenshot({ path: join(OUT, `${name}.png`) });
      await scene.check?.(page);
    } catch (error) { errors.push(error.message.split("\n").slice(0, 3).join(" ")); }
    if (errors.length) failures += 1;
    console.log(`${errors.length ? "FAIL" : "PASS"} ${name}${errors.length ? `\n  ${[...new Set(errors)].join("\n  ")}` : ""}`);
    await page.close();
  }
}
await Promise.all([worker(), worker(), worker()]);
await browser.close();
server.close();
process.exitCode = failures ? 1 : 0;
