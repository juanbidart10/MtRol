// G3B1-CERT-01 sobre develop 37c80d2: servidor, mundo sintético y clientes propios por grupo.
// Uso: G=A|B1|B2|C node run.mjs. Nunca toca procesos, mundos ni puertos ajenos.
import { createRequire } from "node:module"; import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const require = createRequire(process.env.PW_BASE);
const { chromium } = require("playwright-core");
export const G = process.env.G ?? "A";
export const PORT = { A: 30021, B1: 30022, B2: 30023, C: 30024, T: 30025, L: 30026, K: 30027 }[G]; if (!PORT) throw new Error("G inválido");
export const root = process.env.QA_ROOT ?? "C:/FoundryRuntime/MtRolFrenteA-QA", data = `${root}/data-g3b1-${G.toLowerCase()}`, W = `g3b1-cert-150-${G.toLowerCase()}`;
export const out = `C:/FoundryRuntime/QA/evidencia/g3b1-cert-150/${G}`, mundo = `${data}/Data/worlds/${W}`, URL0 = `http://localhost:${PORT}`;
export const wait = ms => new Promise(r => setTimeout(r, ms));
export const until = async (fn, ms = 15000, step = 100) => { const end = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() > end) return null; await wait(step); } };
export const T = {}, consola = []; let srv, browser;
const hashDir = dir => { const h = crypto.createHash("sha256"); let n = 0; const rec = d => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { const p = path.join(d, e.name); if (e.isDirectory()) rec(p); else { h.update(path.relative(dir, p)); h.update(fs.readFileSync(p)); n++; } } }; rec(dir); return { sha256: h.digest("hex"), archivos: n }; };
// Backup previo: copia del mundo base antes de usarlo, verificada por hash. No se restaura encima de nada.
export function mundoLimpio() {
  const base = `${root}/data-crypto01/mundo-base`, bak = `${out}/backup-mundo-base`;
  if (!mundo.includes("/data-g3b1-")) throw new Error("ruta de mundo fuera del alcance");
  fs.mkdirSync(out, { recursive: true }); if (fs.existsSync(bak)) fs.rmSync(bak, { recursive: true }); fs.cpSync(base, bak, { recursive: true });
  const a = hashDir(base), b = hashDir(bak); if (a.sha256 !== b.sha256) throw new Error("backup no coincide");
  fs.rmSync(mundo, { recursive: true, force: true }); fs.cpSync(base, mundo, { recursive: true });
  const j = JSON.parse(fs.readFileSync(`${mundo}/world.json`)); j.id = W; j.title = "QA G3B1-CERT-01 (sintetico)"; fs.writeFileSync(`${mundo}/world.json`, JSON.stringify(j, null, 1));
  return a;
}
export async function arrancar() {
  if (await fetch(URL0).then(() => true, () => false)) throw new Error(`BLOCKED: puerto ${PORT} ocupado por un proceso ajeno`);
  fs.mkdirSync(`${data}/Logs`, { recursive: true }); const f = fs.openSync(`${data}/Logs/qa-server.log`, "a");
  srv = spawn("node", ["C:/Program Files/Foundry Virtual Tabletop/resources/app/main.js", `--dataPath=${data}`, `--port=${PORT}`, `--world=${W}`, "--noupnp", "--noupdate", "--noipdiscovery"], { stdio: ["ignore", f, f] });
  if (!await until(async () => { const r = await (await fetch(`${URL0}/api/status`)).json(); return r.active && r.world === W; }, 90000, 250)) throw new Error("el servidor no arrancó"); await wait(1000);
}
export async function apagarServidor() { if (srv && srv.exitCode === null) { const fin = new Promise(r => srv.once("exit", r)); srv.kill(); await fin; } srv = null; }
export async function cerrar() { await browser?.close().catch(() => {}); await apagarServidor(); }
export async function login(c) {
  await c.page.goto(`${URL0}/join`, { waitUntil: "domcontentloaded" }); await c.page.waitForSelector("select[name=userid]", { timeout: 30000 });
  await c.page.selectOption("select[name=userid]", { label: c.nombre }); await c.page.click("button[name=join]"); await listo(c);
}
export async function listo(c) {
  await c.page.waitForFunction(() => globalThis.game?.ready && game.mtrol?.actions, null, { timeout: 60000, polling: 100 });
  await c.page.waitForFunction(() => !game.scenes?.active || canvas?.ready, null, { timeout: 60000, polling: 100 });
  await c.ev(() => { foundry.nue?.Tour?.activeTour?.exit?.(); });
}
export async function join(nombre) {
  browser ??= await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } }), page = await context.newPage();
  const c = { nombre, context, page, ev: (f, a) => page.evaluate(f, a) };
  page.on("console", m => { if (["error", "warning"].includes(m.type())) consola.push({ t: Date.now(), c: nombre, tipo: m.type(), m: m.text().slice(0, 500) }); });
  page.on("pageerror", e => consola.push({ t: Date.now(), c: nombre, tipo: "pageerror", m: e.message })); T[nombre] = c; await login(c); return c;
}
export async function salir(nombre) { const c = T[nombre]; delete T[nombre]; await c?.context.close().catch(() => {}); }
