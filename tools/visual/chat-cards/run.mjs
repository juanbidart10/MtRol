#!/usr/bin/env node
// Captura las tarjetas del chat con el código real y comprueba que nada se corte. No reemplaza la prueba en Foundry.
// Uso: node tools/visual/chat-cards/run.mjs [--out <dir>] [--width 290,250,560] [--zoom 1]   (requiere Playwright con Chromium)
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { MESSAGES } from "./mensajes.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const OUT = resolve(arg("out") ?? join(ROOT, ".vis-out/chat-cards"));
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const D8 = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="#aaa" stroke="#000" stroke-width="12" d="M256 20 460 380 256 492 52 380ZM52 380h408M256 20 52 380M256 20 460 380"/></svg>';
const server = createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://local").pathname).replace(/^\/systems\/mtrol/, "");
  const file = normalize(join(ROOT, path));
  try {
    if (!file.startsWith(ROOT + sep)) throw new Error("fuera de raíz");
    const body = await readFile(file);
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    if (path.startsWith("/icons/")) response.writeHead(200, { "content-type": "image/svg+xml" }).end(D8);
    else response.writeHead(404).end();
  }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
await mkdir(OUT, { recursive: true });
let failures = 0;
for (const width of (arg("width") ?? "290,250,560").split(",").map(Number)) {
  const page = await browser.newPage({ viewport: { width: width * 4 + 60, height: 900 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", reply => { if (reply.status() === 404 && !reply.url().includes("rota")) errors.push(`404 ${reply.url()}`); });
  await page.goto(`http://127.0.0.1:${server.address().port}/tools/visual/chat-cards/harness.html`);
  const cut = await page.evaluate(async ({ messages, width, zoom }) => {
    document.body.style.setProperty("--ancho", `${width}px`);
    document.documentElement.style.zoom = zoom;
    globalThis.CONFIG = {}; globalThis.game = { user: { id: "u", isGM: true }, settings: { get: () => "unified" }, actors: { get: () => null } };
    globalThis.Hooks = { on() {} }; globalThis.foundry = { utils: {} };
    const { enhanceMtrolChatCard } = await import("/systems/mtrol/scripts/ui/unified-roll-card.js");
    for (const message of messages) {
      const li = document.createElement("li");
      li.className = "chat-message message"; li.dataset.caso = message.id;
      li.innerHTML = `<header class="message-header"><h4 class="message-sender">${message.id}</h4><span class="message-metadata">ahora</span></header><div class="message-content">${message.content}</div>`;
      document.body.append(li);
      enhanceMtrolChatCard(message, li);
      if (message.open) li.querySelector("details").open = true;
    }
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.complete || new Promise(done => { image.onload = image.onerror = done; })));
    await new Promise(done => setTimeout(done, 300));
    const problems = [];
    for (const li of document.querySelectorAll(".chat-message")) {
      const box = li.querySelector(".message-content").getBoundingClientRect();
      for (const el of li.querySelectorAll(".message-content *")) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.right > box.right + 1 || r.left < box.left - 8)) problems.push(`${li.dataset.caso}: ${el.className || el.tagName} sale del mensaje`);
        if (el.matches(".mtrol-ucard__medal")) continue; // el medallón sobresale a propósito
        if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth && getComputedStyle(el).display !== "inline") problems.push(`${li.dataset.caso}: ${el.className || el.tagName} desborda ${el.scrollWidth}/${el.clientWidth}`);
      }
      const total = li.querySelector(".mtrol-ucard__total")?.getBoundingClientRect(), eq = [...li.querySelectorAll(".mtrol-ucard__equation > *")].map(e => e.getBoundingClientRect());
      if (total && eq.length && (eq.at(-1).right > total.left + 1 || eq[0].left < box.left + 14)) problems.push(`${li.dataset.caso}: la suma no entra en la franja`);
    }
    return problems;
  }, { messages: MESSAGES, width, zoom: Number(arg("zoom") ?? 1) });
  errors.push(...cut);
  await page.screenshot({ path: join(OUT, `cards-${width}.png`), fullPage: true });
  if (errors.length) failures++;
  console.log(`${errors.length ? "FAIL" : "PASS"} ${width}px · ${MESSAGES.length} mensajes${errors.length ? `\n  ${[...new Set(errors)].join("\n  ")}` : ""}`);
  await page.close();
}
await browser.close(); server.close();
process.exitCode = failures ? 1 : 0;
