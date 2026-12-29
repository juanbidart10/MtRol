// Estados animados: prueba en Foundry 14 real con 2 GM y 2 jugadores, y medición de rendimiento.
// Usa un DataPath y un mundo sintético propios; borra y vuelve a crear SÓLO ese mundo.
//
// Variables de entorno (obligatorias salvo QA_PORT y QA_ONLY):
//   FOUNDRY_MAIN    main.js de Foundry instalado
//   QA_DATA         DataPath aislado, con Config y Data/systems/mtrol apuntando al checkout a probar
//   QA_WORLD_BASE   mundo base con los usuarios GM-1, GM-2, Jug-1 y Jug-2 sin contraseña
//   QA_OUT          carpeta de evidencia
//   PLAYWRIGHT_DIR  node_modules que contiene playwright-core (usa el Chrome instalado)
//   QA_ONLY         opcional: expresión regular con los bloques a correr
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const { FOUNDRY_MAIN, QA_DATA, QA_WORLD_BASE, QA_OUT, PLAYWRIGHT_DIR, QA_PORT = "30015", QA_ONLY = "" } = process.env;
for (const [name, value] of Object.entries({ FOUNDRY_MAIN, QA_DATA, QA_WORLD_BASE, QA_OUT, PLAYWRIGHT_DIR })) {
  if (!value) throw new Error(`Falta la variable ${name}`);
}
const { chromium } = createRequire(pathToFileURL(path.join(PLAYWRIGHT_DIR, "x.js")))("playwright-core");
const WORLD = "status-fx", URL0 = `http://localhost:${QA_PORT}`, worldDir = path.join(QA_DATA, "Data/worlds", WORLD);
const ASSETS = "systems/mtrol/assets/tokens/lerathiel/";
const VIEWS = ["front", "back", "left", "right"];
const directional = (extra = {}) => ({
  enabled: true, views: Object.fromEntries(VIEWS.map(v => [v, `${ASSETS}${v}.png`])),
  animated: true, walk: Object.fromEntries(VIEWS.map(v => [v, `${ASSETS}walk-${v}-01.png`])), frames: 6, frameMs: 150, ...extra
});
const wait = ms => new Promise(done => setTimeout(done, ms));
async function until(fn, ms = 15000, step = 50) {
  for (const end = Date.now() + ms; ;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value || Date.now() > end) return value || null;
    await wait(step);
  }
}
const results = [], consoleLog = [], T = {}, only = new RegExp(QA_ONLY, "i"), started = Date.now();
let server, browser, ids;
fs.mkdirSync(QA_OUT, { recursive: true });
const check = (name, ok, detail) => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? "OK  " : "MAL "} ${name} | ${JSON.stringify(detail)}`); };
const block = async (name, fn) => {
  if (!only.test(name)) return;
  try { await fn(); } catch (error) { check(name, false, String(error.stack).slice(0, 600)); }
};

// ---------- Servidor y clientes ----------
async function startServer() {
  if (await fetch(URL0).then(() => true, () => false)) throw new Error(`Puerto ${QA_PORT} ocupado por otro proceso`);
  fs.rmSync(worldDir, { recursive: true, force: true });
  fs.cpSync(QA_WORLD_BASE, worldDir, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(worldDir, "world.json"), "utf8"));
  fs.writeFileSync(path.join(worldDir, "world.json"), JSON.stringify({ ...manifest, id: WORLD, title: "QA estados animados (sintetico)" }, null, 1));
  fs.mkdirSync(path.join(QA_DATA, "Logs"), { recursive: true });
  const log = fs.openSync(path.join(QA_DATA, "Logs/qa-status-fx.log"), "a");
  server = spawn(process.execPath, [FOUNDRY_MAIN, `--dataPath=${QA_DATA}`, `--port=${QA_PORT}`, `--world=${WORLD}`, "--noupnp", "--noupdate", "--noipdiscovery"], { stdio: ["ignore", log, log] });
  if (!await until(async () => (await (await fetch(`${URL0}/api/status`)).json()).active, 60000, 250)) throw new Error("El servidor no arrancó");
  await wait(1000);
}
async function login(client) {
  const { page, name } = client;
  await page.goto(`${URL0}/join`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("select[name=userid]", { timeout: 30000 });
  await page.selectOption("select[name=userid]", { label: name });
  await page.click("button[name=join]");
  await prepare(client);
  await until(() => page.evaluate(() => [...foundry.applications.instances.values()].some(a => a.constructor.name === "UserConfig")), 1500);
  await page.evaluate(async () => { for (const a of [...foundry.applications.instances.values()]) if (a.constructor.name === "UserConfig") await a.close(); });
}
async function prepare({ page }) {
  await page.waitForFunction(() => globalThis.game?.ready && game.mtrol?.actions && canvas?.ready, null, { timeout: 60000, polling: 100 });
  await page.evaluate(() => {
    foundry.nue?.Tour?.activeTour?.exit?.();
    window.__q = { effects: 0, others: 0, texts: [], flicker: 0, leak: 0, watch: null, meshes: new Set() };
    for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(hook, () => { __q.effects++; });
    for (const hook of ["updateActor", "updateToken", "updateItem"]) Hooks.on(hook, () => { __q.others++; });
    const scroll = canvas.interface.createScrollingText.bind(canvas.interface);
    canvas.interface.createScrollingText = (origin, text, options) => { __q.texts.push(text); return scroll(origin, text, options); };
    // La capa de estados se encuentra por su callback en el ticker; existe mientras haya algún efecto.
    window.fxLayer = () => { for (let l = canvas.app.ticker._head.next; l; l = l.next) if (l.context?.items instanceof Map && l.context.art?.paint) return l.context; return null; };
    const isCanvas = texture => texture?.baseTexture?.resource?.source instanceof HTMLCanvasElement;
    window.look = id => {
      const t = canvas.tokens.get(id);
      if (!t?.mesh) return null;
      const sprites = t.children.filter(c => c.constructor === PIXI.Sprite && isCanvas(c.texture) && c.texture.width === 384);
      let ink = 0;
      const rgb = [0, 0, 0];
      for (const s of sprites) {
        const { data } = s.texture.baseTexture.resource.source.getContext("2d").getImageData(0, 0, 384, 384);
        for (let i = 3; i < data.length; i += 16) if (data[i] > 40) { ink++; for (let k = 0; k < 3; k++) rgb[k] += data[i - 3 + k]; }
      }
      return {
        fx: sprites.length, ink, rgb: rgb.map(v => Math.round(v / (ink || 1))), stone: isCanvas(t.mesh.texture),
        icons: t.effects.children.filter(c => c !== t.effects.bg).length, overlay: Boolean(t.effects.overlay),
        alpha: Math.round(t.mesh.alpha * 1000) / 1000, native: (t.mesh.filters ?? []).some(f => f.enabled && f.constructor.name === "InvisibilityFilter"),
        silhouette: Boolean(t.detectionFilter), visible: t.visible, shown: t.visible && sprites.every(s => s.worldVisible), src: String(t.mesh.texture.baseTexture.resource?.src ?? t.mesh.texture.baseTexture.resource?.url ?? t.mesh.texture.textureCacheIds?.[0] ?? ""),
        statuses: [...(t.actor?.statuses ?? [])]
      };
    };
    // Después de todo lo demás y antes de dibujar: ningún cuadro puede mostrar a la vez el icono de un estado reemplazado.
    canvas.app.ticker.add(() => {
      const t = __q.watch && canvas.tokens?.get(__q.watch);
      if (!t?.mesh || t.destroyed) return;
      if (t.effects.renderable && t.effects.children.some(c => c !== t.effects.bg)) __q.flicker++;
      // Ninguna capa propia puede existir donde Foundry no autoriza a ver el token con su arte.
      if (t.children.some(c => c.constructor === PIXI.Sprite && isCanvas(c.texture) && c.texture.width === 384) && (!t.visible || !t.isVisible || t.detectionFilter)) __q.leak++;
      if (t.mesh.visible) __q.meshes.add(isCanvas(t.mesh.texture) ? "piedra" : look0(t));
    }, null, -20);
    const look0 = t => String(t.mesh.texture.textureCacheIds?.[0] ?? t.mesh.texture.baseTexture.resource?.src ?? "?").split("/").at(-1);
  });
  await until(() => page.evaluate(() => [...foundry.applications.instances.values()].some(a => a.constructor.name === "UserConfig")), 1500);
  await page.evaluate(async () => { for (const a of [...foundry.applications.instances.values()]) if (a.constructor.name === "UserConfig") await a.close(); });
}
async function join(name) {
  browser ??= await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--enable-precise-memory-info"] });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } }), page = await context.newPage();
  const client = { name, context, page, ev: (fn, arg) => page.evaluate(fn, arg), sent: 0, received: 0 };
  page.on("console", m => { if (["error", "warning"].includes(m.type())) consoleLog.push({ client: name, type: m.type(), text: m.text().slice(0, 400) }); });
  page.on("pageerror", e => consoleLog.push({ client: name, type: "pageerror", text: e.message }));
  page.on("websocket", ws => { ws.on("framesent", () => { client.sent++; }); ws.on("framereceived", () => { client.received++; }); });
  T[name] = client;
  await login(client);
  return client;
}


// ---------- Ayudas ----------
const TABLE = { paralysis: "paralizado", sleep: "dormido", stun: "aturdido", poison: "envenenado", frozen: "congelado", burning: "quemado", bleeding: "sangrado", silence: "silenciado", blind: "cegado", restrain: "inmovilizado", fear: "asustado", "mtrol-confused": "confundido", dead: "muerto", regen: "regeneracion", invisible: "invisible", upgrade: "potenciado" };
const each = async (fn, arg) => Object.fromEntries(await Promise.all(Object.values(T).map(async c => [c.name, await c.ev(fn, arg)])));
const every = (object, fn) => Object.values(object).every(fn);
const look = id => each(id => look(id), id);
const gm = (fn, arg) => T["GM-1"].ev(fn, arg);
const shot = async (who, name, id) => {
  const clip = id && await T[who].ev(id => { const t = canvas.tokens.get(id), { x, y } = canvas.stage.worldTransform.apply(t.center), s = canvas.stage.scale.x * 150; return { x: Math.max(0, x - s), y: Math.max(0, y - s * 1.15), width: 2 * s, height: 2.1 * s }; }, id);
  await T[who].page.screenshot({ path: path.join(QA_OUT, `${name}.png`), ...(clip ? { clip } : {}) }).catch(() => {});
};
const toggle = (id, status, options = {}) => gm(({ id, status, options }) => canvas.scene.tokens.get(id).actor.toggleStatusEffect(status, options).then(() => null), { id, status, options });
const clear = async id => { await gm(id => { const a = canvas.scene.tokens.get(id).actor; return a.deleteEmbeddedDocuments("ActiveEffect", a.effects.map(e => e.id)).then(() => null); }, id); await clean(id); };
const isClean = s => s && !s.fx && !s.stone && !s.icons;
const clean = id => until(async () => every(await look(id), isClean), 5000);
const has = (s, status) => status === "paralysis" ? s.stone && !s.fx : status === "invisible" ? s.fx === 1 && s.ink > 20 && !s.native : s.fx === 1 && s.ink > 20 && !s.stone;
const reset = id => each(id => { Object.assign(__q, { effects: 0, others: 0, texts: [], flicker: 0, leak: 0, watch: id }); __q.meshes.clear(); }, id);
const counters = () => each(() => ({ effects: __q.effects, others: __q.others, texts: __q.texts, flicker: __q.flicker, leak: __q.leak, meshes: [...__q.meshes] }));
const resources = () => each(() => ({ ticker: canvas.app.ticker.count, textures: canvas.app.renderer.texture.managedTextures.length }));
/** HUD habitual del token, con el ratón. */
async function hud(id, status, button = "left") {
  const { page, ev } = T["GM-1"];
  await ev(async id => { const t = canvas.tokens.get(id); t.control({ releaseOthers: true }); await canvas.tokens.hud.bind(t); if (!document.querySelector('#token-hud [data-palette="effects"].active, #token-hud .palette.status-effects.active')) canvas.tokens.hud.togglePalette("effects", true); }, id);
  const icon = page.locator(`#token-hud [data-status-id="${status}"]`);
  await icon.waitFor({ state: "visible", timeout: 5000 });
  await icon.click({ button });
}
const hudState = status => T["GM-1"].page.locator(`#token-hud [data-status-id="${status}"]`).getAttribute("class").catch(() => null);
const closeHud = () => gm(() => canvas.tokens.hud.close().then(() => null));

try {
  await startServer();
  await join("GM-1");
  ids = await gm(async () => {
    const [p1, p2] = ["Jug-1", "Jug-2"].map(n => game.users.getName(n).id);
    const base = { padding: 0, grid: { type: 1, size: 100 }, ownership: { default: 2 } };
    const scene = await Scene.create({ ...base, name: "Estados", width: 2400, height: 1600, tokenVision: false });
    const other = await Scene.create({ ...base, name: "Otra", width: 1500, height: 1000, tokenVision: false });
    const fog = await Scene.create({ ...base, name: "Niebla", width: 2000, height: 1000, tokenVision: true, walls: [{ c: [1000, 0, 1000, 1000] }] });
    const views = Object.fromEntries(["front", "back", "left", "right"].map(v => [v, `systems/mtrol/assets/tokens/lerathiel/${v}.png`]));
    const walk = Object.fromEntries(["front", "back", "left", "right"].map(v => [v, `systems/mtrol/assets/tokens/lerathiel/walk-${v}-01.png`]));
    const flags = { mtrol: { directional: { enabled: true, views, animated: true, walk, frames: 6, frameMs: 150 } } };
    const make = (name, ownership, actorLink, extra = {}) => Actor.create({ name, type: "personaje", ownership: { default: 0, ...ownership }, prototypeToken: { actorLink, texture: { src: views.front }, sight: { enabled: true, range: 20 }, ...extra } });
    const ana = await make("Ana", { [p1]: 3 }, true), npc = await make("Npc", {}, false), dir = await make("Direccional", { [p1]: 3 }, true, { lockRotation: true, flags });
    const beto = await make("Beto", { [p2]: 3 }, true);
    await scene.activate(); await scene.view();
    const place = async (where, actor, x, y, data = {}) => (await where.createEmbeddedDocuments("Token", [(await actor.getTokenDocument({ x, y, ...data })).toObject()]))[0].id;
    return {
      scene: scene.id, other: other.id, fog: fog.id, ana: await place(scene, ana, 800, 700), ana2: await place(scene, ana, 1100, 700),
      npc1: await place(scene, npc, 800, 1000), npc2: await place(scene, npc, 1100, 1000), dir: await place(scene, dir, 500, 400),
      fogAna: await place(fog, ana, 300, 500), fogBeto: await place(fog, beto, 1600, 500)
    };
  });
  for (const name of ["GM-2", "Jug-1", "Jug-2"]) await join(name);
  await gm(() => { game.togglePause(false, { broadcast: true }); });
  await each(() => canvas.animatePan({ x: 1000, y: 800, scale: 1, duration: 0 }));
  const env = await gm(() => ({ foundry: game.version, sistema: game.system.version, ids: CONFIG.statusEffects.map(e => e.id), prueba: Boolean(game.modules.get("mtrol-estados")?.active), nueva: foundry.utils.isNewerVersion("1.4.10", "1.4.9") && !foundry.utils.isNewerVersion("1.4.10", "1.5.0") }));
  check("entorno: Foundry 14.365, los 16 ID en el registro real, 34 estados originales + 1, sin el módulo de prueba", env.foundry === "14.365" && Object.keys(TABLE).every(id => env.ids.includes(id)) && env.ids.length === 35 && !env.prueba, env);

  await block("dieciseis estados desde el HUD", async () => {
    for (const [status, fx] of Object.entries(TABLE)) {
      await reset(ids.ana);
      await hud(ids.ana, status);
      const on = await until(async () => { const s = await look(ids.ana); return every(s, v => v && has(v, status)) && s; }, 5000) ?? await look(ids.ana);
      const other = await look(ids.ana2), marked = await hudState(status);
      await wait(status === "paralysis" || status === "frozen" ? 2600 : 500);
      await Promise.all([shot("GM-1", `estado-${fx}-gm`, ids.ana), shot("Jug-1", `estado-${fx}-jug1`, ids.ana)]);
      const calm = await look(ids.ana);
      await hud(ids.ana, status);
      const off = await clean(ids.ana), unmarked = await hudState(status), count = await counters();
      check(`${status} → ${fx}: un FX en los 4 clientes, sin icono ni texto, y se retira desde el HUD`,
        every(on, s => has(s, status) && !s.icons) && every(calm, s => has(s, status) && !s.icons) && every(other, s => has(s, status) && !s.icons) && off && /active/.test(marked) && !/active/.test(unmarked)
        && every(count, c => c.effects === 2 && c.others === 0 && !c.texts.length && !c.flicker),
        { rgb: on["Jug-1"]?.rgb, marked, unmarked, count, gm: calm["GM-1"], jug2: calm["Jug-2"] });
    }
    await closeHud();
  });

  await block("superposicion y muerte", async () => {
    for (const status of Object.keys(TABLE)) {
      await reset(ids.ana);
      await hud(ids.ana, status, "right");
      const seen = await until(async () => { const s = await look(ids.ana); return every(s, v => has(v, status)) && s; }, 5000) ?? await look(ids.ana);
      const marked = await hudState(status);
      await wait(400);
      check(`${status} con clic derecho (overlay): sólo el FX`, every(await look(ids.ana), s => has(s, status) && !s.icons && !s.overlay) && /overlay/.test(marked) && every(await counters(), c => !c.flicker), { marked, seen });
      await hud(ids.ana, status); await clean(ids.ana);
    }
    await closeHud();
    await toggle(ids.ana, "unconscious", { active: true, overlay: true }); await toggle(ids.ana, "sleep", { active: true, overlay: true }); await toggle(ids.ana, "prone", { active: true });
    const seen = await until(async () => { const s = await look(ids.ana); return every(s, v => v.fx === 1 && v.icons === 2 && v.overlay) && s; }, 5000) ?? await look(ids.ana);
    await wait(300); await shot("Jug-1", "inconsciente-dormido-caido", ids.ana);
    check("inconsciente (overlay) + caído conservan sus iconos junto al FX de dormido", every(seen, s => s.fx === 1 && s.icons === 2 && s.overlay), seen);
    await clear(ids.ana);
  });

  await block("varios estados", async () => {
    for (const s of ["burning", "stun", "bleeding"]) await toggle(ids.ana, s, { active: true });
    await wait(500); const three = await look(ids.ana); await shot("Jug-1", "tres-estados", ids.ana);
    await toggle(ids.ana, "stun", { active: false }); await wait(400); const two = await look(ids.ana);
    check("tres estados a la vez y se retira uno", every(three, s => s.fx === 1 && !s.icons) && every(two, s => s.fx === 1 && !s.icons && s.statuses.length === 2), { three: three["Jug-1"], two: two["Jug-1"] });
    await clear(ids.ana);
    // Dos fuentes, una transferida por un objeto; mixto; deshabilitado.
    const made = await gm(async id => {
      const { actor } = canvas.scene.tokens.get(id);
      const [item] = await actor.createEmbeddedDocuments("Item", [{ name: "Daga venenosa", type: "objeto", effects: [{ name: "Veneno", img: "icons/svg/poison.svg", statuses: ["poison"], transfer: true, showIcon: 2 }] }]);
      const [direct] = await actor.createEmbeddedDocuments("ActiveEffect", [{ name: "Veneno", img: "icons/svg/poison.svg", statuses: ["poison"], showIcon: 2 }]);
      return { item: item.id, direct: direct.id };
    }, ids.ana);
    await wait(500); const both = await look(ids.ana);
    await gm(({ id, direct }) => canvas.scene.tokens.get(id).actor.effects.get(direct).delete().then(() => null), { id: ids.ana, ...made }); await wait(500); const one = await look(ids.ana);
    await gm(({ id, item }) => canvas.scene.tokens.get(id).actor.items.get(item).effects.contents[0].update({ disabled: true }).then(() => null), { id: ids.ana, ...made }); await wait(500); const disabled = await look(ids.ana);
    await gm(({ id, item }) => canvas.scene.tokens.get(id).actor.items.get(item).delete().then(() => null), { id: ids.ana, ...made });
    check("dos fuentes: un FX; sigue al retirar una; se va al deshabilitar la otra", every(both, s => s.fx === 1 && !s.icons) && every(one, s => s.fx === 1 && !s.icons) && every(disabled, isClean), { both: both["Jug-1"], one: one["Jug-1"], disabled: disabled["Jug-1"] });
    await gm(id => canvas.scene.tokens.get(id).actor.createEmbeddedDocuments("ActiveEffect", [{ name: "Mixto", img: "icons/svg/sword.svg", statuses: ["burning", "prone"], showIcon: 2 }, { name: "Espada mejorada", img: "icons/svg/upgrade.svg", showIcon: 2 }]).then(() => null), ids.ana);
    await wait(500); const mixed = await look(ids.ana);
    check("efecto mixto y mejora de objeto conservan su icono", every(mixed, s => s.fx === 1 && s.icons === 2), mixed["Jug-1"]);
    await clear(ids.ana);
    for (let i = 0; i < 6; i++) await toggle(ids.ana, i % 2 ? "frozen" : "paralysis");
    await toggle(ids.ana, "frozen", { active: false }); await toggle(ids.ana, "paralysis", { active: false });
    check("alta y baja rápida: no queda nada", await clean(ids.ana), (await look(ids.ana))["Jug-1"]);
    const engine = await gm(async id => { await game.mtrol.states.applyState(canvas.tokens.get(id), "stunned"); return [...canvas.scene.tokens.get(id).actor.statuses]; }, ids.ana);
    await wait(500); const stunned = await look(ids.ana);
    check("aturdido del motor de combate de MTROL (stunned): estrellas sin icono", engine.includes("stunned") && every(stunned, s => s.fx === 1 && !s.icons), stunned["Jug-1"]);
    await clear(ids.ana);
    check("el registro flags.mtrol.states que queda no reactiva el efecto", await gm(id => Boolean(canvas.scene.tokens.get(id).actor.flags.mtrol?.states?.stunned), ids.ana) && every(await look(ids.ana), isClean), {});
  });

  await block("vinculados y sinteticos", async () => {
    await toggle(ids.npc1, "burning", { active: true }); await wait(500);
    const a = await look(ids.npc1), b = await look(ids.npc2);
    await toggle(ids.npc2, "paralysis", { active: true }); await toggle(ids.npc1, "burning", { active: false }); await wait(600);
    const c = await look(ids.npc1), d = await look(ids.npc2);
    check("dos tokens sintéticos: cada uno con su estado", every(a, s => s.fx === 1 && !s.icons) && every(b, isClean) && every(c, isClean) && every(d, s => s.stone && !s.icons), { d: d["Jug-2"] });
    await clear(ids.npc2);
  });

  await block("recarga y escenas", async () => {
    for (const s of ["paralysis", "frozen", "fear"]) await toggle(ids.ana, s, { active: true });
    await wait(2800);
    await T["Jug-1"].page.reload({ waitUntil: "domcontentloaded" }); await prepare(T["Jug-1"]);
    await T["Jug-1"].ev(() => canvas.animatePan({ x: 1000, y: 800, scale: 1, duration: 0 }));
    const back = (await look(ids.ana))["Jug-1"]; await shot("Jug-1", "recarga", ids.ana);
    check("recarga de un jugador: los tres estados siguen, sin iconos", back.stone && back.fx === 1 && !back.icons, back);
    const before = await resources();
    for (let i = 0; i < 2; i++) for (const id of [ids.other, ids.scene]) {
      await gm(id => game.scenes.get(id).activate().then(() => null), id);
      await until(async () => every(await each(id => canvas.ready && canvas.scene?.id === id, id), Boolean), 15000); await wait(700);
    }
    await each(() => canvas.animatePan({ x: 1000, y: 800, scale: 1, duration: 0 }));
    const seen = await look(ids.ana), after = await resources();
    check("cambio de escena ida y vuelta: siguen, sin iconos y sin ticker de más", every(seen, s => s.stone && s.fx === 1 && !s.icons) && Object.keys(after).every(n => after[n].ticker <= before[n].ticker), { seen: seen["Jug-1"], before, after });
    await clear(ids.ana); await clean(ids.ana);
  });

  await block("vision", async () => {
    await gm(id => game.scenes.get(id).activate().then(() => null), ids.fog);
    await until(async () => every(await each(id => canvas.ready && canvas.scene?.id === id, ids.fog), Boolean), 15000); await wait(1500);
    await toggle(ids.fogAna, "burning", { active: true }); await toggle(ids.fogAna, "paralysis", { active: true }); await wait(800);
    const seen = await look(ids.fogAna); await shot("Jug-2", "niebla-jug2-sin-vision"); await shot("GM-1", "niebla-gm");
    check("sin visión del token el FX no se ve; el dueño y los GM sí", seen["Jug-2"].shown === false && seen["Jug-1"].shown && seen["GM-1"].shown && seen["GM-2"].shown, seen);
    await clear(ids.fogAna);
    await gm(id => game.scenes.get(id).activate().then(() => null), ids.scene);
    await until(async () => every(await each(id => canvas.ready && canvas.scene?.id === id, ids.scene), Boolean), 15000); await wait(700);
    await each(() => canvas.animatePan({ x: 1000, y: 800, scale: 1, duration: 0 }));
  });

  await block("tokens 4D", async () => {
    const go = (points) => gm(({ id, points }) => canvas.scene.tokens.get(id).move(points.map(p => ({ ...p, action: "walk" }))).then(() => null), { id: ids.dir, points });
    const settled = async () => { await wait(300); await until(async () => every(await each(id => !canvas.tokens.get(id).movementAnimationPromise, ids.dir), Boolean), 10000); await wait(300); };
    await reset(ids.dir); await go([{ x: 900, y: 400 }]); await settled();
    const free = await counters();
    await toggle(ids.dir, "burning", { active: true }); await reset(ids.dir); await go([{ x: 900, y: 700 }, { x: 500, y: 700 }]);
    await wait(900); await shot("Jug-1", "4d-quemado-caminando", ids.dir); await settled();
    const burning = await counters(), left = await look(ids.dir);
    check("4D quemado: sigue animando la caminata y gira con sus vistas", every(burning, c => c.meshes.filter(m => /walk-(front|left)/.test(m)).length >= 8 && !c.flicker) && every(left, s => s.fx === 1 && /left/.test(s.src)), { sin: free["Jug-1"].meshes, con: burning["Jug-1"].meshes });
    await clear(ids.dir);
    await toggle(ids.dir, "paralysis", { active: true }); await wait(2700); await reset(ids.dir); await go([{ x: 500, y: 400 }, { x: 900, y: 400 }]);
    await wait(900); await shot("Jug-1", "4d-piedra-moviendose", ids.dir); await settled(); await shot("Jug-1", "4d-piedra-derecha", ids.dir);
    const stone = await counters();
    check("4D paralizado: en movimiento sólo se ve piedra, ningún cuadro a color", every(stone, c => c.meshes.join() === "piedra" && !c.flicker), stone);
    await clear(ids.dir); const after = await look(ids.dir);
    check("al salir vuelve la vista correcta", every(after, s => /right\.png/.test(s.src)), after["Jug-1"]);
    await gm(id => canvas.scene.tokens.get(id).update({ x: 500, y: 400 }, { animate: false, teleport: true }).then(() => null), ids.dir);
  });

  await block("muerte y ataduras 4D", async () => {
    const go = points => gm(({ id, points }) => canvas.scene.tokens.get(id).move(points.map(p => ({ ...p, action: "walk" }))).then(() => null), { id: ids.dir, points });
    const settled = async () => { await wait(300); await until(async () => every(await each(id => !canvas.tokens.get(id).movementAnimationPromise, ids.dir), Boolean), 10000); await wait(300); };
    await toggle(ids.dir, "dead", { active: true }); await wait(900); await reset(ids.dir); await go([{ x: 900, y: 400 }]); await wait(900); await shot("Jug-1", "4d-muerto-moviendose", ids.dir); await settled();
    const dead = await counters();
    check("4D muerto: se desplaza sin caminar, sin cuadros a color", every(dead, c => c.meshes.every(m => !/walk/.test(m)) && !c.flicker), dead["Jug-1"].meshes);
    await clear(ids.dir); await toggle(ids.dir, "restrain", { active: true }); await wait(900); await reset(ids.dir); await go([{ x: 500, y: 400 }]); await wait(900); await shot("Jug-1", "4d-inmovilizado-moviendose", ids.dir); await settled();
    check("4D inmovilizado: un solo FX y vista izquierda", every(await look(ids.dir), s => s.fx === 1 && !s.icons && /left/.test(s.src)), {});
    await clear(ids.dir);
  });

  const fxAge = (who, id, state) => T[who].ev(async ({ id, state }) => { const l = fxLayer(); const at = l?.items.get(canvas.tokens.get(id))?.since.get(state); return at === undefined ? null : at === -Infinity ? "final" : Math.round(performance.now() - at); }, { id, state });

  await block("muerte", async () => {
    const hp = value => gm(({ id, value }) => canvas.scene.tokens.get(id).actor.update({ "system.vitales.hp.max": 20, "system.vitales.hp.value": value }).then(() => null), { id: ids.ana, value });
    await hp(10); await wait(300); await reset(ids.ana);
    await hp(0);
    const dead = await until(async () => { const s = await look(ids.ana); return every(s, v => has(v, "dead")) && s; }, 6000) ?? await look(ids.ana);
    await wait(1100); await shot("Jug-1", "muerte-espiritu", ids.ana); await wait(3000); await shot("Jug-1", "muerte-final", ids.ana);
    const doc = await gm(id => { const a = canvas.scene.tokens.get(id).actor; return { hp: a.system.vitales.hp.value, overlay: a.effects.contents.map(e => e.flags.core?.overlay) }; }, ids.ana), count = await counters();
    check("PV a 0: MTROL marca la muerte y los 4 clientes ven sólo el FX, sin calavera", every(dead, s => has(s, "dead") && !s.icons && !s.overlay) && doc.hp === 0 && doc.overlay.length === 1 && doc.overlay[0] && every(count, c => !c.flicker && c.effects === 1), { doc, count: count["Jug-1"] });
    const first = await fxAge("Jug-1", ids.ana, "muerto");
    await toggle(ids.ana, "invisible", { active: true }); await toggle(ids.ana, "paralysis", { active: true }); await wait(600);
    const hidden = await look(ids.ana);
    await toggle(ids.ana, "invisible", { active: false }); await wait(400);
    const back = await look(ids.ana), later = await fxAge("Jug-1", ids.ana, "muerto"); await shot("Jug-1", "muerte-sobre-piedra", ids.ana);
    check("Invisible oculta muerte y piedra; al salir vuelven sin repetir el ascenso", every(hidden, s => s.fx === 1 && !s.stone && s.alpha < 1) && every(back, s => s.fx === 1 && s.stone && s.alpha === 1 && !s.icons) && later > first, { first, later, hidden: hidden["Jug-1"], back: back["Jug-1"] });
    await toggle(ids.ana, "paralysis", { active: false }); await wait(1800);
    await T["Jug-1"].page.reload({ waitUntil: "domcontentloaded" }); await prepare(T["Jug-1"]); await T["Jug-1"].ev(() => canvas.animatePan({ x: 1000, y: 800, scale: 1, duration: 0 })); await wait(500);
    const reloaded = (await look(ids.ana))["Jug-1"];
    check("recarga: muerto en su fase final, sin repetir el ascenso", reloaded.fx === 1 && !reloaded.icons && await fxAge("Jug-1", ids.ana, "muerto") === "final", reloaded);
    await hp(5); const revived = await clean(ids.ana), original = await look(ids.ana);
    await hp(0); await until(async () => every(await look(ids.ana), v => has(v, "dead")), 6000);
    const second = await fxAge("Jug-1", ids.ana, "muerto");
    check("revivir devuelve el aspecto original y una segunda muerte vuelve a elevar el espíritu", revived && every(original, s => s.alpha === 1 && /front/.test(s.src)) && typeof second === "number" && second < 3600, { second, original: original["Jug-1"] });
    await hp(10); await clean(ids.ana);
    const defeat = await gm(async id => {
      const combat = await Combat.create({ scene: canvas.scene.id }); const [c] = await combat.createEmbeddedDocuments("Combatant", [{ tokenId: id, sceneId: canvas.scene.id, actorId: canvas.scene.tokens.get(id).actor.id }]);
      await ui.combat._onToggleDefeatedStatus(c); const on = { defeated: c.isDefeated, dead: c.actor.statuses.has("dead") }; return { on, combat: combat.id, c: c.id };
    }, ids.npc1); await wait(700);
    const marked = await look(ids.npc1);
    const off = await gm(async ({ combat, c }) => { const cb = game.combats.get(combat), cm = cb.combatants.get(c); await ui.combat._onToggleDefeatedStatus(cm); const v = cm.isDefeated; await cb.delete(); return v; }, defeat); await wait(500);
    check("derrotado desde el registro de combate: mismo estado, sólo el FX, y se desmarca", defeat.on.defeated && defeat.on.dead && every(marked, s => has(s, "dead") && !s.icons) && off === false && await clean(ids.npc1), { defeat, marked: marked["Jug-2"] });
  });

  await block("invisible", async () => {
    const goTo = async id => { await gm(id => game.scenes.get(id).activate().then(() => null), id); await until(async () => every(await each(id => canvas.ready && canvas.scene?.id === id, id), Boolean), 15000); await wait(900); };
    await goTo(ids.fog); await each(() => canvas.animatePan({ x: 700, y: 500, scale: 1, duration: 0 })); await each(() => { canvas.tokens.releaseAll(); });
    const seer = await gm(async () => (await canvas.scene.createEmbeddedDocuments("Token", [(await game.actors.getName("Beto").getTokenDocument({ x: 600, y: 500, sight: { enabled: true, range: 50 } })).toObject()]))[0].id);
    const id = ids.fogAna, near = v => value => Math.abs(value - v) < 0.005, dim = near(0.2);
    await gm(() => canvas.scene.update({ "environment.globalLight.enabled": true }).then(() => null)); await wait(900);
    const seen0 = await look(id);
    check("de partida los cuatro ven el token", every(seen0, s => s.visible && !s.silhouette), seen0["Jug-2"]);
    await toggle(id, "burning", { active: true }); await toggle(id, "paralysis", { active: true }); await wait(2700); await reset(id);
    await toggle(id, "invisible", { active: true }); await wait(1300);
    const on = await look(id), count = await counters();
    await Promise.all([shot("GM-1", "invisible-gm", id), shot("Jug-1", "invisible-duenio", id), shot("Jug-2", "invisible-sin-deteccion", id)]);
    const authorized = s => s.visible && s.fx === 1 && !s.stone && !s.icons && !s.native && dim(s.alpha);
    check("Invisible + fuego + piedra: GM y dueño ven la figura al 20 % con contorno; quien no detecta, nada", authorized(on["GM-1"]) && authorized(on["GM-2"]) && authorized(on["Jug-1"]) && !on["Jug-2"].visible && !on["Jug-2"].fx, on);
    check("ningún cuadro mostró una capa propia a quien no puede ver el token", every(count, c => c.leak === 0), count);
    const hover = await T["Jug-1"].ev(id => { const t = canvas.tokens.get(id); for (let i = 0; i < 10; i++) { t.renderFlags.set({ refreshState: true }); t.applyRenderFlags(); t.renderFlags.set({ refreshMesh: true }); t.applyRenderFlags(); } return t.mesh.alpha; }, id);
    check("refrescos repetidos no acumulan la atenuación", dim(hover), { hover });
    await reset(id); await gm(seer => canvas.scene.tokens.get(seer).update({ "detectionModes.seeInvisibility": { enabled: true, range: 50 } }).then(() => null), seer); await wait(900);
    const detected = (await look(id))["Jug-2"]; await shot("Jug-2", "invisible-con-deteccion", id);
    check("quien lo detecta ve la silueta de Foundry, sin capa propia ni iconos", detected.visible && detected.silhouette && !detected.fx && !detected.icons && every(await counters(), c => c.leak === 0), detected);
    await gm(seer => canvas.scene.tokens.get(seer).update({ "detectionModes.seeInvisibility.enabled": false }).then(() => null), seer); await wait(900);
    check("al perder la detección deja de verlo", !(await look(id))["Jug-2"].visible, {});
    await toggle(id, "invisible", { active: false }); await wait(900);
    const off = await look(id);
    check("al quitarlo vuelven opacidad, piedra y fuego, y todos lo ven", every(off, s => s.visible && s.alpha === 1 && s.stone && s.fx === 1 && !s.icons && !s.native), off["Jug-2"]);
    await toggle(id, "paralysis", { active: false }); await toggle(id, "burning", { active: false }); await clean(id);
    await gm(id => canvas.scene.tokens.get(id).update({ alpha: 0.5 }, { animate: false }).then(() => null), id); await wait(300);
    await toggle(id, "invisible", { active: true }); await wait(1300); const half = await look(id);
    await toggle(id, "invisible", { active: false }); await wait(600); const restored = await look(id);
    check("con opacidad previa 0,5: 0,1 mientras dura y 0,5 al quitarlo; el documento no cambia", near(0.1)(half["Jug-1"].alpha) && near(0.1)(half["GM-1"].alpha) && every(restored, s => s.alpha === 0.5) && await gm(id => canvas.scene.tokens.get(id)._source.alpha === 0.5, id), { half: half["Jug-1"], restored: restored["Jug-1"] });
    await gm(id => canvas.scene.tokens.get(id).update({ alpha: 1 }, { animate: false }).then(() => null), id);
    await toggle(id, "invisible", { active: true }); await toggle(id, "poison", { active: true }); await wait(1000); await reset(id);
    await gm(id => canvas.scene.tokens.get(id).update({ hidden: true }).then(() => null), id); await wait(1500); const hidden = await look(id), hiddenCount = await counters();
    await gm(id => canvas.scene.tokens.get(id).update({ hidden: false }).then(() => null), id); await wait(1500); const revealed = await look(id);
    check("Oculto manda sobre Invisible: sólo los GM; al revelar vuelve al dueño", hidden["GM-1"].fx === 1 && !hidden["Jug-1"].visible && !hidden["Jug-1"].fx && !hidden["Jug-2"].visible && every(hiddenCount, c => !c.leak) && authorized(revealed["Jug-1"]) && !revealed["Jug-2"].visible, { hidden, revealed: revealed["Jug-1"] });
    await T["Jug-1"].page.reload({ waitUntil: "domcontentloaded" }); await prepare(T["Jug-1"]); const early = (await look(id))["Jug-1"]; await wait(300);
    const reloaded = (await look(id))["Jug-1"];
    check("reconexión: ya en su fase final", authorized(reloaded) && dim(early.alpha) && await fxAge("Jug-1", id, "invisible") === "final", { early, reloaded });
    const setting = value => T["Jug-1"].ev(value => game.settings.set("mtrol", "statusFxEnabled", value).then(() => null), value);
    await setting(false); await wait(600); const native = await look(id); await setting(true); await wait(1200); const again = await look(id);
    check("opción apagada: filtro e icono de Foundry sólo en ese equipo, y vuelve al activarla", native["Jug-1"].native && native["Jug-1"].alpha === 1 && !native["Jug-1"].fx && native["Jug-1"].icons === 2 && authorized(native["GM-1"]) && authorized(again["Jug-1"]), native["Jug-1"]);
    await T["Jug-1"].ev(async () => { const l = fxLayer(); window.__paint = l.art.paint; l.art.paint = () => { throw new Error("fallo provocado"); }; }); await wait(600);
    const failed = (await look(id))["Jug-1"];
    await T["Jug-1"].ev(async id => { const l = fxLayer(); l.art.paint = window.__paint; await canvas.tokens.get(id).draw(); }, id); await wait(1200);
    check("fallo de dibujo: vuelve la representación de Foundry; al redibujar, la nuestra", failed.native && failed.alpha === 1 && !failed.fx && failed.icons === 2 && authorized((await look(id))["Jug-1"]), failed);
    await clear(id); await gm(seer => canvas.scene.tokens.get(seer).delete().then(() => null), seer); await goTo(ids.scene); await each(() => canvas.animatePan({ x: 1000, y: 800, scale: 1, duration: 0 }));
  });

  await block("transformaciones", async () => {
    const id = ids.npc1;
    for (const s of ["frozen", "stun"]) await toggle(id, s, { active: true });
    for (const [name, data] of Object.entries({ espejo: { texture: { scaleX: -1.4, scaleY: 1.4 } }, rotado: { rotation: 60, texture: { scaleX: 1, scaleY: 1 } }, ancla: { rotation: 0, texture: { anchorX: 0.3, anchorY: 0.8 } }, grande: { width: 2, height: 2, texture: { anchorX: 0.5, anchorY: 0.5 } } })) {
      await gm(({ id, data }) => canvas.scene.tokens.get(id).update(data, { animate: false }).then(() => null), { id, data }); await wait(900); await shot("Jug-1", `transformacion-${name}`, id);
    }
    await T["Jug-1"].ev(() => canvas.animatePan({ x: 950, y: 1100, scale: 2.2, duration: 0 })); await wait(400); await shot("Jug-1", "transformacion-zoom");
    await T["Jug-1"].ev(() => canvas.animatePan({ x: 1000, y: 800, scale: 1, duration: 0 }));
    check("espejo, rotación, ancla, tamaño y zoom (revisar capturas)", every(await look(id), s => s.fx === 1 && !s.icons), {});
    await gm(id => canvas.scene.tokens.get(id).update({ width: 1, height: 1 }, { animate: false }).then(() => null), id); await clear(id);
  });

  await block("respaldo", async () => {
    const jug = T["Jug-1"], warn0 = consoleLog.length;
    // Imagen ilegible sólo en este cliente: la lectura de píxeles falla como con un archivo de otro servidor.
    await jug.ev(() => { window.__read = CanvasRenderingContext2D.prototype.getImageData; CanvasRenderingContext2D.prototype.getImageData = function (x, y, w, h) { if (w === 512) throw new DOMException("tainted", "SecurityError"); return __read.call(this, x, y, w, h); }; });
    await gm(id => canvas.scene.tokens.get(id).update({ "texture.src": "systems/mtrol/assets/tokens/lerathiel/back.png" }).then(() => null), ids.npc2); await wait(800);
    await toggle(ids.npc2, "paralysis", { active: true }); await toggle(ids.npc2, "poison", { active: true }); await wait(900);
    const seen = await look(ids.npc2); await shot("Jug-1", "respaldo-icono", ids.npc2);
    check("sin poder leer la imagen: ese cliente ve el icono de parálisis, el veneno sigue animado y los demás ven piedra", !seen["Jug-1"].stone && seen["Jug-1"].icons === 1 && seen["Jug-1"].fx === 1 && seen["GM-1"].stone && !seen["GM-1"].icons, { jug: seen["Jug-1"], gm: seen["GM-1"], avisos: consoleLog.slice(warn0).filter(l => /efecto de estado/.test(l.text)).length });
    await jug.ev(() => { CanvasRenderingContext2D.prototype.getImageData = __read; }); await jug.ev(id => canvas.tokens.get(id).draw().then(() => null), ids.npc2); await wait(500);
    const again = (await look(ids.npc2))["Jug-1"];
    check("al redibujar con la imagen legible vuelve la piedra", again.stone && !again.icons, again);
    await jug.ev(() => game.settings.set("mtrol", "statusFxEnabled", false).then(() => null)); await wait(700);
    const off = await look(ids.npc2); await jug.ev(() => game.settings.set("mtrol", "statusFxEnabled", true).then(() => null)); await wait(700); const on = await look(ids.npc2);
    check("opción desactivada en un equipo: iconos de Foundry sólo ahí; al activarla vuelve el FX", !off["Jug-1"].stone && !off["Jug-1"].fx && off["Jug-1"].icons === 2 && off["Jug-2"].stone && on["Jug-1"].stone && on["Jug-1"].fx === 1 && !on["Jug-1"].icons, { off: off["Jug-1"], on: on["Jug-1"] });
    await clear(ids.npc2);
  });

  await block("ficha y borrado", async () => {
    await toggle(ids.ana, "poison", { active: true });
    await T["Jug-1"].ev(async id => { const { sheet } = canvas.tokens.get(id).actor; await sheet.render(true); }, ids.ana); await wait(1200);
    const open = await T["Jug-1"].ev(id => { const { sheet } = canvas.tokens.get(id).actor, ok = sheet.rendered; sheet.close(); return ok; }, ids.ana);
    check("la ficha abre con el estado aplicado y el efecto sigue siendo un documento normal", open && await gm(id => canvas.scene.tokens.get(id).actor.effects.size === 1, ids.ana), { open });
    await clear(ids.ana);
    const temp = await gm(async () => { const actor = game.actors.getName("Npc"); const [t] = await canvas.scene.createEmbeddedDocuments("Token", [(await actor.getTokenDocument({ x: 1400, y: 700 })).toObject()]); return t.id; });
    await wait(600); const before = await resources();
    await toggle(temp, "paralysis", { active: true }); await toggle(temp, "burning", { active: true }); await wait(500); await gm(id => canvas.scene.tokens.get(id).delete().then(() => null), temp); await wait(600);
    const after = await resources();
    check("borrar un token con estados no deja ticker ni texturas", Object.keys(after).every(n => after[n].ticker <= before[n].ticker && after[n].textures <= before[n].textures + 1), { before, after });
  });

  await block("veinte ciclos", async () => {
    await toggle(ids.npc1, "burning", { active: true }); await wait(400); await clear(ids.npc1); const before = await resources();
    for (let i = 0; i < 20; i++) { await toggle(ids.npc1, "paralysis", { active: true }); await toggle(ids.npc1, "frozen", { active: true }); await wait(120); await clear(ids.npc1); }
    await wait(1800); const after = await resources();
    check("20 ciclos: mismo ticker y sin texturas acumuladas", Object.keys(after).every(n => after[n].ticker === before[n].ticker && after[n].textures <= before[n].textures + 2), { before, after });
  });

  await block("rendimiento", async () => {
    // Los otros tres clientes comparten la placa: se detienen para medir uno solo.
    for (const name of ["GM-1", "GM-2", "Jug-1"]) await T[name].ev(() => { canvas.app.ticker.stop(); });
    const rows = [], percentile = (list, p) => { const s = [...list].sort((a, b) => a - b); return Math.round(s[Math.floor((s.length - 1) * p)] * 10) / 10; };
    for (const amount of [1, 10, 30]) {
      const made = await gm(async amount => {
        const actor = game.actors.getName("Npc"), data = [];
        for (let i = 0; i < amount; i++) data.push((await actor.getTokenDocument({ x: 500 + (i % 10) * 100, y: 400 + Math.floor(i / 10) * 200 })).toObject());
        const tokens = await canvas.scene.createEmbeddedDocuments("Token", data);
        for (const [i, t] of tokens.entries()) for (const s of [["burning", "paralysis"], ["frozen", "stun"], ["poison", "bleeding"], ["dead", "restrain"], ["regen", "upgrade"]][i % 5]) await t.actor.toggleStatusEffect(s, { active: true });
        return tokens.map(t => t.id);
      }, amount);
      for (const fx of [false, true]) {
        await T["Jug-2"].ev(fx => game.settings.set("mtrol", "statusFxEnabled", fx).then(() => null), fx); await wait(3200);
        const { context, page, ev } = T["Jug-2"], cdp = await context.newCDPSession(page); await cdp.send("Performance.enable");
        const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
        const before = await metrics(), received = T["Jug-2"].received;
        const deltas = await ev(() => new Promise(done => { const list = []; let last = performance.now(); const fn = () => { const now = performance.now(); list.push(now - last); last = now; }; canvas.app.ticker.add(fn, null, -45); setTimeout(() => { canvas.app.ticker.remove(fn); done(list); }, 5000); }));
        const after = await metrics(), seconds = after.Timestamp - before.Timestamp;
        rows.push({ tokens: amount, fx, p50: percentile(deltas, 0.5), p95: percentile(deltas, 0.95), fps: Math.round(deltas.length / 5), cpu: Math.round((after.TaskDuration - before.TaskDuration) / seconds * 100), heapMB: Math.round(after.JSHeapUsedSize / 1048576), mensajes: T["Jug-2"].received - received });
        console.log(JSON.stringify(rows.at(-1))); await cdp.detach();
      }
      if (amount === 30) await shot("Jug-2", "rendimiento-30");
      await gm(ids => canvas.scene.deleteEmbeddedDocuments("Token", ids).then(() => null), made); await wait(500);
    }
    check("rendimiento medido; la animación no usa la red", rows.every(r => r.mensajes <= 3), rows);
  });

  const errors = consoleLog.filter(l => l.type !== "warning" || /MTROL.*(efecto|estado)/i.test(l.text));
  check("consola: sin errores fuera del fallo provocado", errors.every(l => /No se pudo dibujar un efecto de estado/.test(l.text)), errors.slice(0, 10));
} catch (error) {
  check("CORTADO", false, String(error.stack).slice(0, 900));
} finally {
  await browser?.close().catch(() => {});
  if (server) { const exit = new Promise(done => server.once("exit", done)); server.kill(); await exit; }
  fs.writeFileSync(path.join(QA_OUT, "resultado.json"), JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), results, consoleLog }, null, 1));
  console.log(`${results.filter(r => r.ok).length}/${results.length} en ${Math.round((Date.now() - started) / 1000)} s`);
}
