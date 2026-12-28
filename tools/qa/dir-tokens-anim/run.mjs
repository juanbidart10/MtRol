// DIR-TOKENS-ANIM-01: prueba en Foundry 14 real con 2 GM y 2 jugadores, y medición de rendimiento.
// Usa un DataPath y un mundo sintético propios; borra y vuelve a crear SÓLO ese mundo.
//
// Variables de entorno (todas obligatorias salvo QA_PORT y QA_ONLY):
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

const { FOUNDRY_MAIN, QA_DATA, QA_WORLD_BASE, QA_OUT, PLAYWRIGHT_DIR, QA_PORT = "30013", QA_ONLY = "" } = process.env;
for (const [name, value] of Object.entries({ FOUNDRY_MAIN, QA_DATA, QA_WORLD_BASE, QA_OUT, PLAYWRIGHT_DIR })) {
  if (!value) throw new Error(`Falta la variable ${name}`);
}
const { chromium } = createRequire(pathToFileURL(path.join(PLAYWRIGHT_DIR, "x.js")))("playwright-core");
const WORLD = "dir-tokens-anim-01", URL0 = `http://localhost:${QA_PORT}`, worldDir = path.join(QA_DATA, "Data/worlds", WORLD);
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
let server, browser, id;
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
  fs.writeFileSync(path.join(worldDir, "world.json"), JSON.stringify({ ...manifest, id: WORLD, title: "QA DIR-TOKENS-ANIM-01 (sintetico)" }, null, 1));
  for (let n = 1; n <= 6; n++) fs.writeFileSync(path.join(worldDir, `rota-0${n}.png`), "esto no es una imagen");
  fs.mkdirSync(path.join(QA_DATA, "Logs"), { recursive: true });
  const log = fs.openSync(path.join(QA_DATA, "Logs/qa-anim.log"), "a");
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
    window.sourceOf = t => {
      const base = t?.mesh?.texture?.baseTexture;
      return String(base?.resource?.src ?? base?.resource?.url ?? t?.mesh?.texture?.textureCacheIds?.[0] ?? base?.textureCacheIds?.[0] ?? "");
    };
    window.viewOf = t => sourceOf(t).match(/lerathiel\/(?:lento\/)?([a-z]+(?:-[a-z]+-\d+)?)\.png/)?.[1] ?? "conv";
    window.__q = { updates: [], trace: [], id: null };
    Hooks.on("updateToken", (d, changes, options, user) => {
      if (d.id === __q.id) __q.updates.push({ by: game.users.get(user)?.name, keys: Object.keys(foundry.utils.flattenObject(changes)).filter(k => !k.startsWith("_mov") && k !== "_id") });
    });
    // Observa qué se dibuja en cada cuadro de pantalla, después de todo lo demás.
    window.__watch = () => {
      const t = canvas?.tokens?.get?.(__q.id);
      if (!t?.mesh || t.destroyed) return;
      const last = __q.trace.at(-1), v = viewOf(t), moving = Boolean(t.movementAnimationPromise);
      if (last && last.v === v && last.moving === moving && !moving) return;
      __q.trace.push({ t: performance.now(), v, moving, x: t.document.x, y: t.document.y, w: Math.round(t.mesh.width * 10) / 10, h: Math.round(t.mesh.height * 10) / 10, a: t.mesh.angle });
    };
    canvas.app.ticker.add(__watch, null, -40);
  });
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

const WASD = { ArrowUp: "KeyW", ArrowLeft: "KeyA", ArrowDown: "KeyS", ArrowRight: "KeyD" }, tails = [];
// ---------- Ayudas ----------
const clients = () => Object.values(T);
const each = async (fn, arg) => Object.fromEntries(await Promise.all(clients().map(async c => [c.name, await c.ev(fn, arg)])));
const state = () => each(id => {
  const t = canvas.tokens.get(id);
  return t && { v: viewOf(t), f: t.document._source.flags.mtrol?.directionalFacing ?? "front", x: t.document._source.x, y: t.document._source.y, moving: Boolean(t.movementAnimationPromise), ticker: canvas.app.ticker.count };
}, id);
async function rest(view) {
  await until(async () => Object.values(await state()).every(s => s && !s.moving && (!view || s.v === view)), 8000);
  await wait(150);
  return state();
}
const watch = () => each(id => { Object.assign(__q, { id, updates: [], trace: [] }); }, id);
const traces = () => each(() => ({ updates: __q.updates, trace: __q.trace }));
const place = async (x, y, f = "front") => {
  await T["GM-1"].ev(({ id, x, y, f }) => canvas.scene.tokens.get(id).update({ x, y, "flags.mtrol.directionalFacing": f }, { animate: false, teleport: true }), { id, x, y, f });
  await rest(f); await watch();
};
const move = (who, points, options = {}) => T[who].ev(({ id, points, options }) => canvas.scene.tokens.get(id).move(points, options), { id, points, options });
const focus = who => T[who].ev(id => { canvas.tokens.get(id).control({ releaseOthers: true }); document.activeElement?.blur?.(); }, id);
const configure = data => T["GM-1"].ev(({ id, data }) => canvas.scene.tokens.get(id).update({ "flags.mtrol.directional": data }), { id, data });
const shot = (who, name) => T[who].page.screenshot({ path: path.join(QA_OUT, `${name}.png`) }).catch(() => {});
const runs = trace => trace.reduce((list, s) => { const last = list.at(-1); if (last?.v === s.v) { last.to = s.t; last.px += Math.hypot(s.x - last.x, s.y - last.y); Object.assign(last, { x: s.x, y: s.y }); } else list.push({ v: s.v, moving: s.moving, from: s.t, to: s.t, px: 0, x: s.x, y: s.y }); return list; }, []);
const isWalk = v => /^walk-/.test(v);
const dirOf = v => v.replace(/^walk-|-\d+$/g, "");
const median = list => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const percentile = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 100) / 100 : null; };
// Resume lo dibujado mientras el token se desplaza.
function analyze({ trace, updates }) {
  trace.forEach((q, i) => { if (!q.moving && isWalk(q.v)) tails.push({ v: q.v, ms: trace[i + 1] ? Math.round((trace[i + 1].t - q.t) * 10) / 10 : null, px: trace[i + 1] ? Math.hypot(trace[i + 1].x - q.x, trace[i + 1].y - q.y) : null }); });
  const moving = trace.filter(s => s.moving), segments = runs(moving), walkRuns = segments.filter(s => isWalk(s.v));
  const steps = walkRuns.map(s => Number(s.v.slice(-2)));
  return {
    dirs: runs(moving.map(s => ({ ...s, v: dirOf(s.v) }))).map(s => s.v),
    steps, inOrder: steps.every((n, i) => i === 0 || n === steps[i - 1] % 6 + 1 || (n === steps[i - 1] && dirOf(walkRuns[i].v) !== dirOf(walkRuns[i - 1].v))),
    stillMs: Math.round(segments.filter(s => !isWalk(s.v)).reduce((sum, s) => sum + s.to - s.from, 0)), stillRuns: segments.filter(s => !isWalk(s.v)).length,
    frameMs: Math.round(median(walkRuns.slice(1, -1).map((s, i) => walkRuns[i + 2].from - s.from)) ?? 0),
    sizes: [...new Set(trace.map(s => `${s.w}x${s.h}`))], angles: [...new Set(trace.map(s => s.a))],
    walkAfter: trace.filter(s => !s.moving && isWalk(s.v)).length, updates: updates.length, keys: [...new Set(updates.flatMap(u => u.keys))]
  };
}
const analysis = async () => Object.fromEntries(Object.entries(await traces()).map(([name, data]) => [name, analyze(data)]));
const every = (object, fn) => Object.values(object).every(fn);
const noWalk = data => every(data, ({ trace }) => trace.every(s => !isWalk(s.v)));
const createToken = data => T["GM-1"].ev(async data => {
  const actor = game.actors.getName("NPC");
  const source = (await actor.getTokenDocument(data)).toObject();
  return (await canvas.scene.createEmbeddedDocuments("Token", [source]))[0].id;
}, data);
const removeToken = tokenId => T["GM-1"].ev(tokenId => canvas.scene.tokens.get(tokenId)?.delete().then(() => null), tokenId);
const visible = tokenId => until(async () => every(await each(i => Boolean(canvas.tokens.get(i)?.mesh), tokenId), Boolean));

try {
  await startServer();
  await join("GM-1");
  id = await T["GM-1"].ev(async () => {
    const player = game.users.getName("Jug-1").id;
    const scene = await Scene.create({ name: "Caminata", width: 3000, height: 2000, padding: 0, grid: { type: 1, size: 100 }, tokenVision: false, ownership: { default: 2 } });
    await Scene.create({ name: "Otra", width: 1500, height: 1500, padding: 0, grid: { type: 1, size: 100 }, tokenVision: false, ownership: { default: 2 } });
    const texture = { src: "icons/svg/mystery-man.svg" };
    const actor = await Actor.create({ name: "Lerathiel", type: "personaje", ownership: { default: 0, [player]: 3 }, prototypeToken: { actorLink: true, lockRotation: true, texture } });
    await Actor.create({ name: "NPC", type: "personaje", ownership: { default: 0, [player]: 3 }, prototypeToken: { actorLink: false, lockRotation: true, texture } });
    await scene.activate(); await scene.view();
    const [token] = await scene.createEmbeddedDocuments("Token", [(await actor.getTokenDocument({ x: 1000, y: 1000 })).toObject()]);
    return token.id;
  });
  await wait(1000);

  await block("configuracion", async () => {
    const { page, ev } = T["GM-1"], F = "flags.mtrol.directional";
    await ev(id => canvas.scene.tokens.get(id).sheet.render(true), id);
    await page.waitForSelector(".token-config [data-mtrol-directional]", { state: "attached", timeout: 8000 });
    await page.click('.token-config nav [data-tab="appearance"]');
    await page.fill(`.token-config file-picker[name="${F}.views.front"] input`, `${ASSETS}front.png`);
    await page.click(".token-config [data-mtrol-directional-folder]");
    const submit = await page.waitForSelector('#file-picker button[type="submit"]', { timeout: 8000 });
    await wait(700); await shot("GM-1", "01-selector-carpeta"); await submit.click();
    await until(() => page.isChecked(`.token-config [name="${F}.animated"]`), 8000);
    await page.locator(`.token-config [name="${F}.frameMs"]`).scrollIntoViewIfNeeded(); await shot("GM-1", "02-configuracion");
    await page.click('.token-config footer button[type="submit"]'); await wait(1200);
    const saved = await ev(id => canvas.scene.tokens.get(id)._source.flags.mtrol?.directional, id);
    check("configuración: «Cargar carpeta» completa vistas y caminata y se guarda", VIEWS.every(v => saved?.views?.[v] === directional().views[v] && saved?.walk?.[v] === directional().walk[v]) && Object.keys(saved.views).length === 4 && Object.keys(saved.walk).length === 4 && saved.animated === true && saved.frames === 6 && saved.frameMs === 150, saved);
  });
  await configure(directional());

  for (const name of ["Jug-1", "Jug-2", "GM-2"]) await join(name);
  await T["GM-1"].ev(() => { game.togglePause(false, { broadcast: true }); }); await wait(600);
  const paused = await each(() => game.paused); check("preparación: los 4 clientes sin pausa", every(paused, p => p === false), paused);
  await visible(id); await wait(2000); await watch();
  const idleTicker = every(await state(), s => s.v === "front") && await each(() => canvas.app.ticker.count);
  check("los 4 clientes entran en reposo", idleTicker, await state());
  const tickerIsIdle = async () => { const now = await each(() => canvas.app.ticker.count); return { ok: Object.entries(now).every(([name, count]) => count <= idleTicker[name]), now, before: idleTicker }; };

  await block("cardinales", async () => {
    for (const [view, x, y] of [["right", 1800, 1000], ["left", 200, 1000], ["front", 1000, 1800], ["back", 1000, 200]]) {
      await place(1000, 1000, view === "front" ? "back" : "front");
      const moving = move("Jug-1", { x, y }); await wait(500); await shot("Jug-2", `03-${view}`); await moving;
      const end = await rest(view), a = await analysis();
      check(`8 casillas hacia ${view}: seis cuadros en orden, reposo al final, una escritura`, every(end, s => s.v === view && s.f === view) &&
        every(a, r => r.dirs.join() === view && r.inOrder && new Set(r.steps).size === 6 && r.stillRuns === 0 && r.walkAfter <= 1 && r.updates === 1 && !r.keys.some(k => /texture|frame|phase/i.test(k)) && r.sizes.length === 1 && r.angles.join() === "0"), a);
    }
    const t = await tickerIsIdle(); check("sin ticker propio en reposo", t.ok, t);
  });

  await block("teclado", async () => {
    await place(1000, 1000);
    for (const [key, view] of [["ArrowUp", "back"], ["ArrowRight", "right"], ["ArrowDown", "front"], ["ArrowLeft", "left"]]) {
      await watch(); await focus("Jug-1"); await T["Jug-1"].page.keyboard.press(WASD[key], { delay: 80 });
      const end = await rest(view), a = await analysis();
      check(`tecla ${key}: un paso con caminata`, every(end, s => s.v === view) && every(a, r => r.steps.length >= 1 && r.dirs.join() === view && r.walkAfter <= 1 && r.updates === 1), a);
    }
    await place(300, 1000); await focus("Jug-1");
    await T["Jug-1"].page.keyboard.down(WASD.ArrowRight);
    for (let i = 0; i < 45; i++) { await wait(40); await T["Jug-1"].page.keyboard.down(WASD.ArrowRight); }
    await T["Jug-1"].page.keyboard.up(WASD.ArrowRight);
    const end = await rest("right"), raw = await traces(), a = await analysis();
    // Huecos en reposo entre el primer y el último cuadro de caminata.
    const gaps = Object.fromEntries(Object.entries(raw).map(([name, { trace }]) => {
      const list = runs(trace), first = list.findIndex(s => isWalk(s.v)), last = list.findLastIndex(s => isWalk(s.v));
      return [name, list.slice(first, last).filter(s => !isWalk(s.v)).map((s, i, all) => Math.round(list[list.indexOf(s) + 1].from - s.from))];
    }));
    check("tecla mantenida: termina en reposo y en el mismo lugar", every(end, s => s.v === "right" && s.x === end["GM-1"].x) && every(a, r => r.inOrder), { x: end["GM-1"].x, a });
    check("tecla mantenida: sin parpadeo de reposo entre pasos", every(gaps, list => list.length === 0), gaps);
  });

  await block("arrastre", async () => {
    await place(1000, 1000);
    const { page, ev } = T["Jug-1"];
    const p = await ev(async id => { await canvas.animatePan({ x: 1300, y: 1000, scale: 0.8, duration: 0 }); canvas.tokens.get(id).control({ releaseOthers: true }); const at = (x, y) => { const q = canvas.clientCoordinatesFromCanvas({ x, y }); return [q.x, q.y]; }; return { a: at(1050, 1050), b: at(1450, 1050) }; }, id);
    await page.mouse.move(p.a[0] - 15, p.a[1] - 15); await page.mouse.move(...p.a, { steps: 4 }); await wait(150); await page.mouse.down(); await page.mouse.move((p.a[0] + p.b[0]) / 2, p.a[1], { steps: 8 }); await page.mouse.move(...p.b, { steps: 8 }); await wait(200); await page.mouse.up();
    const end = await rest("right"), a = await analysis();
    check("arrastre con ratón", every(end, s => s.v === "right" && s.x > 1000) && every(a, r => r.inOrder && r.steps.length > 1 && r.walkAfter <= 1 && r.updates === 1), a);
  });

  await block("giros", async () => {
    await place(1000, 1000);
    await move("Jug-1", [{ x: 1400, y: 1000 }, { x: 1400, y: 600 }, { x: 1000, y: 600 }, { x: 1000, y: 900 }]);
    let end = await rest("front"), a = await analysis();
    check("recorrido con giros: orientación por tramo, fase continua y sin reposo intermedio", every(end, s => s.v === "front") && every(a, r => r.dirs.join() === "right,back,left,front" && r.inOrder && r.stillRuns === 0 && r.walkAfter <= 1), a);
    await place(1000, 1000);
    await T["Jug-1"].ev(async id => { const d = canvas.scene.tokens.get(id); d.move({ x: 1500, y: 1000 }); await new Promise(r => setTimeout(r, 200)); d.move({ x: 1000, y: 1000 }); }, id);
    await wait(500); end = await rest("left"); a = await analysis();
    check("reversa rápida", every(end, s => s.v === "left" && s.x === 1000) && every(a, r => r.dirs.at(-1) === "left" && r.dirs.length <= 2 && r.walkAfter <= 1 && r.updates === 2), a);
    for (const [from, x, y, view] of [["front", 1400, 1200, "right"], ["right", 700, 700, "left"], ["front", 700, 700, "back"]]) {
      await place(1000, 1000, from); await move("Jug-1", { x, y }); end = await rest(view); a = await analysis();
      check(`diagonal desde ${from}: ${view}`, every(end, s => s.v === view) && every(a, r => r.dirs.join() === view), a["Jug-2"]);
    }
  });

  await block("velocidad", async () => {
    const measured = {};
    for (const [name, options] of [["lenta", { movementSpeed: 2 }], ["normal", {}], ["rapida", { movementSpeed: 18 }]]) {
      await place(400, 1000); await move("Jug-1", { x: 2000, y: 1000 }, { animation: options });
      await wait(name === "lenta" ? 7000 : 300); await rest("right"); measured[name] = Object.fromEntries(Object.entries(await analysis()).map(([k, r]) => [k, { ms: r.frameMs, inOrder: r.inOrder, walkAfter: r.walkAfter }]));
    }
    const near = (value, target) => Math.abs(value - target) <= target * 0.15 + 9;
    check("cadencia según la velocidad (450 / 150 / 50 ms)", every(measured.lenta, r => near(r.ms, 450)) && every(measured.normal, r => near(r.ms, 150)) && every(measured.rapida, r => near(r.ms, 50)) && Object.values(measured).every(m => every(m, r => r.inOrder && r.walkAfter <= 1)), measured);
  });

  await block("sin caminata", async () => {
    const cases = [
      ["teletransporte", () => move("GM-1", { x: 1500, y: 1000, action: "blink" })],
      ["sólo elevación", () => move("GM-1", { elevation: 20 })],
      ["movimiento sin animación", () => T["GM-1"].ev(id => canvas.scene.tokens.get(id).update({ x: 1300 }, { animate: false }), id)],
      ["recurso del token", () => T["GM-1"].ev(id => canvas.scene.tokens.get(id).update({ alpha: 0.9 }), id)]
    ];
    for (const [name, action] of cases) {
      await place(1000, 1000, "left"); await action(); await wait(500); const end = await rest();
      check(`${name}: sin caminata`, noWalk(await traces()) && new Set(Object.values(end).map(s => s.v)).size === 1, end["Jug-2"]);
    }
    await place(1000, 1000); await move("GM-1", { x: 1300, y: 1000 }); await rest("right"); await watch();
    await T["GM-1"].ev(() => canvas.tokens.undoHistory()); await wait(800); const end = await rest();
    check("deshacer: vuelve sin caminar hacia atrás, con la orientación previa", every(end, s => s.x === 1000 && s.v === "front") && noWalk(await traces()), end["Jug-2"]);
  });

  await block("interrupciones", async () => {
    await place(400, 1000); await move("Jug-1", { x: 2400, y: 1000 }, {}); await wait(100);
    await T["Jug-1"].ev(id => { const d = canvas.scene.tokens.get(id); d.move({ x: 2400, y: 1000 }); }, id); await wait(500);
    await T["Jug-1"].ev(id => canvas.tokens.get(id).stopAnimation(), id); await wait(200);
    const cut = await T["Jug-1"].ev(id => ({ v: viewOf(canvas.tokens.get(id)), ticker: canvas.app.ticker.count }), id);
    check("animación cortada en un cliente: reposo inmediato", cut.v === "right" && cut.ticker <= idleTicker["Jug-1"], cut); await rest("right");

    const temporary = await createToken({ x: 400, y: 400, flags: { mtrol: { directional: directional() } } }); await visible(temporary); await wait(700);
    await T["GM-1"].ev(async i => { const d = canvas.scene.tokens.get(i); d.move({ x: 2400, y: 400 }); await new Promise(r => setTimeout(r, 500)); await d.delete(); }, temporary); await wait(600);
    let t = await tickerIsIdle(); check("borrar el token mientras camina libera el ticker", t.ok, t);

    await place(400, 1000);
    await T["GM-1"].ev(id => { canvas.scene.tokens.get(id).move({ x: 2600, y: 1000 }); }, id); await wait(400);
    await T["Jug-2"].ev(() => game.scenes.getName("Otra").view()); await wait(1500);
    const away = await T["Jug-2"].ev(() => canvas.app.ticker.count);
    await T["Jug-2"].ev(() => game.scenes.getName("Caminata").view()); await wait(1500);
    const back = await rest("right"); check("cambiar de escena mientras camina: limpia y al volver está en reposo", away <= idleTicker["Jug-2"] && every(back, s => s.v === "right"), { away, idle: idleTicker["Jug-2"], back: back["Jug-2"] });
  });

  await block("recarga", async () => {
    await place(400, 1000);
    await T["GM-1"].ev(id => { canvas.scene.tokens.get(id).move({ x: 2600, y: 1000 }); }, id); await wait(300);
    await T["Jug-2"].page.reload({ waitUntil: "domcontentloaded" }); await prepare(T["Jug-2"]); await visible(id);
    let end = await rest("right"); check("recarga durante el movimiento: reposo con la orientación guardada", every(end, s => s.v === "right" && s.x === 2600), end["Jug-2"]);
    await T["Jug-2"].context.close(); delete T["Jug-2"];
    await move("Jug-1", { x: 2600, y: 700 }); await rest("back"); await join("Jug-2"); await visible(id); end = await rest("back");
    check("reconexión después de un movimiento perdido", every(end, s => s.v === "back"), end["Jug-2"]);
    idleTicker["Jug-2"] = end["Jug-2"].ticker;
  });

  await block("combate y paredes", async () => {
    const run = async animated => {
      await configure(directional({ animated })); await wait(1200); await place(1000, 1000);
      await T["GM-1"].ev(async id => { const combat = await Combat.create({ scene: canvas.scene.id, active: true }); await combat.createEmbeddedDocuments("Combatant", [{ tokenId: id, sceneId: canvas.scene.id, actorId: canvas.scene.tokens.get(id).actorId, initiative: 20 }]); await combat.startCombat(); }, id); await wait(1500);
      const balance = () => T["Jug-1"].ev(() => { const turns = game.mtrol.turns, s = turns.getCombatantTurnState(turns.getTurnContext().combatant); return { base: s.baseMovementRemaining, extra: s.extraMovementRemaining, spent: s.movementSpent }; });
      const before = await balance(); await watch(); await focus("Jug-1"); await T["Jug-1"].page.keyboard.press(WASD.ArrowRight, { delay: 80 }); await rest("right"); await wait(700);
      const after = await balance(), walked = !noWalk(await traces()); await watch();
      await move("Jug-1", { x: 1100, y: 100 }).catch(() => null); await wait(900);
      const rejected = await balance(), end = await state(), still = noWalk(await traces());
      await T["GM-1"].ev(async () => { for (const c of [...game.combats]) await c.delete(); }); await wait(500);
      return { before, after, rejected, end: [end["GM-1"].x, end["GM-1"].y, end["GM-1"].f], walked, still };
    };
    const animated = await run(true), plain = await run(false); await configure(directional()); await wait(1000);
    check("combate: mismo costo, posición y rechazo con y sin caminata", animated.walked && animated.still && !plain.walked && JSON.stringify({ ...animated, walked: 0 }) === JSON.stringify({ ...plain, walked: 0 }) && animated.after.spent === animated.before.spent + 1, { animated, plain });
    await place(1000, 1000); await focus("Jug-1"); await T["Jug-1"].page.keyboard.press(WASD.ArrowRight, { delay: 80 }); const libre = await rest("right"); check("control de la pared: sin pared la misma tecla mueve", every(libre, s => s.x === 1100), libre["Jug-1"]);
    await place(1000, 1000); await T["GM-1"].ev(() => canvas.scene.createEmbeddedDocuments("Wall", [{ c: [1100, 800, 1100, 1300] }]).then(() => null)); await wait(400);
    await focus("Jug-1"); await T["Jug-1"].page.keyboard.press(WASD.ArrowRight, { delay: 80 }); await wait(900); const end = await state();
    check("pared: no se mueve ni camina", every(end, s => s.x === 1000 && s.v === "front") && noWalk(await traces()), end["Jug-1"]);
    await T["GM-1"].ev(() => canvas.scene.deleteEmbeddedDocuments("Wall", canvas.scene.walls.map(w => w.id)).then(() => null)); await wait(300);
  });

  await block("anillo y cuadriculas", async () => {
    await T["GM-1"].ev(id => canvas.scene.tokens.get(id).update({ "ring.enabled": true }).then(() => null), id); await wait(1500); await place(1000, 1000);
    const moving = move("Jug-1", { x: 1600, y: 1000 }); await wait(450); await shot("Jug-2", "04-anillo-caminando"); await moving; let end = await rest("right"), a = await analysis(); await shot("Jug-2", "05-anillo-reposo");
    check("anillo dinámico: camina y vuelve a reposo", every(end, s => s.v === "right") && every(a, r => r.steps.length > 3), a["Jug-2"]);
    await T["GM-1"].ev(id => canvas.scene.tokens.get(id).update({ "ring.enabled": false }).then(() => null), id); await wait(1200);
    for (const [name, type] of [["sin cuadrícula", 0], ["hexagonal", 2]]) {
      await T["GM-1"].ev(type => canvas.scene.update({ "grid.type": type }).then(() => null), type); await wait(3500); await visible(id); await wait(800); await place(1000, 1000);
      await move("Jug-1", { x: 1600, y: 1000 }); end = await rest("right"); a = await analysis();
      check(`escena ${name}`, every(end, s => s.v === "right") && every(a, r => r.steps.length > 3 && r.inOrder && r.walkAfter <= 1), a["Jug-2"]);
    }
    await T["GM-1"].ev(() => canvas.scene.update({ "grid.type": 1 }).then(() => null)); await wait(3500); await visible(id); await wait(800);
  });

  await block("escala", async () => {
    // Fotos ampliadas de reposo y caminata para revisar altura y pies.
    await T["Jug-2"].ev(() => canvas.animatePan({ x: 1250, y: 1050, scale: 2.5, duration: 0 }).then(() => null));
    for (const [view, dx, dy] of [["front", 0, 1], ["back", 0, -1], ["left", -1, 0], ["right", 1, 0]]) {
      await place(1200 - dx * 100, 1000 - dy * 100, view); await shot("Jug-2", `06-${view}-a-reposo`);
      const moving = move("GM-1", { x: 1200 + dx * 100, y: 1000 + dy * 100 }, { animation: { movementSpeed: 0.8 } });
      await wait(700); await shot("Jug-2", `06-${view}-b-caminando`); await wait(500); await shot("Jug-2", `06-${view}-c-caminando`); await moving; await rest(view);
    }
    check("fotos de escala tomadas", true, "06-*");
  });

  check("criterio original: ningún cuadro de caminata después del fin (walkAfter === 0)", tails.length === 0, { casos: tails.length, msMax: Math.max(...tails.map(t => t.ms ?? Infinity)), pxMax: Math.max(...tails.map(t => t.px ?? 0)), muestra: tails.slice(0, 4) });
  await block("hoja abierta", async () => {
    // Diagnóstico agregado: ¿un GM con la configuración del token abierta ve el movimiento? Direccional y convencional.
    const plain = await createToken({ x: 400, y: 1500 }); await visible(plain);
    for (const [name, tokenId] of [["direccional", id], ["convencional", plain]]) for (const open of [false, true]) {
      const saved = id; id = tokenId; await T["GM-1"].ev(({ id }) => canvas.scene.tokens.get(id).update({ x: 400, y: 1500 }, { animate: false }), { id }); await wait(400);
      if (open) { await T["GM-1"].ev(id => canvas.scene.tokens.get(id).sheet.render(true).then(() => null), id); await wait(900); }
      await watch(); await move("Jug-1", { x: 1000, y: 1500 }); await wait(1500);
      const seen = Object.fromEntries(Object.entries(await traces()).map(([k, { trace }]) => [k, { cuadrosEnMovimiento: trace.filter(q => q.moving).length, caminata: trace.filter(q => isWalk(q.v)).length }]));
      check(`diagnóstico: ${name}, hoja ${open ? "abierta" : "cerrada"} en GM-1`, seen["GM-1"].cuadrosEnMovimiento > 0, seen);
      if (open) { await T["GM-1"].ev(id => canvas.scene.tokens.get(id).sheet.close().then(() => null), id); await wait(500); } id = saved;
    }
    await removeToken(plain);
  });
  check("consola sin errores antes de los casos de archivos rotos", !consoleLog.some(l => l.type !== "warning"), consoleLog.filter(l => l.type !== "warning").slice(0, 6));
  const cut = consoleLog.length;

  await block("archivos", async () => {
    const base = directional().walk;
    for (const [name, right] of [["faltantes", "no-existe/walk-01.png"], ["corruptos", `worlds/${WORLD}/rota-01.png`], ["sin número", `${ASSETS}right.png`]]) {
      const token = await createToken({ x: 1000, y: 500, flags: { mtrol: { directional: directional({ walk: { ...base, right } }) } } }); await visible(token); await wait(1500);
      const saved = id; id = token; await watch(); await move("GM-1", { x: 1400, y: 500 }); let end = await rest("right"); const still = noWalk(await traces());
      await watch(); await move("GM-1", { x: 1400, y: 900 }); end = await rest("front"); const other = !noWalk(await traces());
      check(`cuadros ${name}: se mueve con la vista estática y las demás direcciones animan`, still && other && every(end, s => s.v === "front" && s.x === 1400 && s.y === 900), end["Jug-2"]);
      id = saved; await removeToken(token); await wait(200);
    }
    check("diagnóstico en consola", consoleLog.slice(cut).some(l => /imagen del token direccional/.test(l.text)), consoleLog.slice(cut).filter(l => /imagen del token direccional/.test(l.text)).length);

    await T["Jug-2"].context.close(); delete T["Jug-2"]; const slow = await join("Jug-2"); void slow;
    const llegadas = []; await T["Jug-2"].page.route(/lento\/walk-/, async route => { const u = route.request().url(); if (u.includes("walk-right")) await wait(2500); llegadas.push([u.slice(-12), Date.now()]); await route.continue({ url: route.request().url().replace("/lento/", "/") }); });
    const lento = Object.fromEntries(VIEWS.map(v => [v, `${ASSETS}lento/walk-${v}-01.png`]));
    for (const c of clients().filter(c => c.name !== "Jug-2")) await c.page.route(/lento\/walk-/, route => route.continue({ url: route.request().url().replace("/lento/", "/") }));
    const token = await createToken({ x: 400, y: 500, flags: { mtrol: { directional: directional({ walk: lento }) } } }); await visible(token);
    const saved = id; id = token; await wait(500); await watch(); const inicio = Date.now(); await move("GM-1", { x: 2800, y: 500 }); await rest("right"); console.log("llegadas (ms desde el inicio del movimiento)", JSON.stringify(llegadas.map(([a, t]) => [a, t - inicio]))); const { trace } = (await traces())["Jug-2"], seen = runs(trace.filter(s => s.moving)).map(s => s.v);
    check("precarga lenta: empieza con la vista estática, anima al llegar y termina en reposo", seen[0] === "right" && seen.some(isWalk) && (await state())["Jug-2"].v === "right", seen);
    id = saved; await removeToken(token);
  });

  await block("rendimiento", async () => {
    // Mismo build, misma escena y mismo recorrido; sólo cambia el modo del token.
    const rows = [];
    for (const amount of [1, 10, 30]) for (const mode of ["convencional", "estatico", "animado"]) {
      const ids = await T["GM-1"].ev(async ({ amount, flags }) => {
        const actor = game.actors.getName("NPC"), data = [];
        for (let i = 0; i < amount; i++) data.push((await actor.getTokenDocument({ x: 100 + (i % 3) * 100, y: 100 + (i % 18) * 100, flags })).toObject());
        return (await canvas.scene.createEmbeddedDocuments("Token", data)).map(t => t.id);
      }, { amount, flags: mode === "convencional" ? {} : { mtrol: { directional: directional({ animated: mode === "animado" }) } } });
      await visible(ids.at(-1)); await wait(1500);
      const { ev, context, page } = T["Jug-2"], cdp = await context.newCDPSession(page); await cdp.send("Performance.enable");
      const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
      const before = await metrics(), frames0 = T["Jug-2"].received, sent0 = T["GM-1"].sent;
      await ev(() => { window.__p = []; let last = performance.now(); window.__pf = () => { const now = performance.now(); __p.push(now - last); last = now; }; canvas.app.ticker.add(__pf, null, -45); });
      for (const x of [2300, 100]) { await T["GM-1"].ev(({ ids, x }) => canvas.scene.updateEmbeddedDocuments("Token", ids.map((_id, i) => ({ _id, x: x + (i % 3) * 100 }))).then(() => null), { ids, x }); await wait(3900); }
      const deltas = await ev(() => { canvas.app.ticker.remove(__pf); return __p; }), after = await metrics(), seconds = after.Timestamp - before.Timestamp;
      rows.push({ tokens: amount, modo: mode, p50: percentile(deltas, 0.5), p95: percentile(deltas, 0.95), fps: Math.round(deltas.length / seconds * 10) / 10, cpu: Math.round((after.TaskDuration - before.TaskDuration) / seconds * 1000) / 10, script: Math.round((after.ScriptDuration - before.ScriptDuration) / seconds * 1000) / 10, heapMB: Math.round(after.JSHeapUsedSize / 1048576), recibidos: T["Jug-2"].received - frames0, enviadosGM: T["GM-1"].sent - sent0 });
      console.log(JSON.stringify(rows.at(-1)));
      await cdp.detach(); await T["GM-1"].ev(ids => canvas.scene.deleteEmbeddedDocuments("Token", ids).then(() => null), ids); await wait(500);
    }
    const gpu = await T["Jug-2"].ev(() => { const gl = canvas.app.renderer.gl, info = gl.getExtension("WEBGL_debug_renderer_info"); return { gpu: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL), foundry: game.version, dpr: devicePixelRatio, texturas: canvas.app.renderer.texture.managedTextures.length }; });
    const traffic = [1, 10, 30].every(n => { const row = mode => rows.find(r => r.tokens === n && r.modo === mode); return Math.abs(row("animado").recibidos - row("estatico").recibidos) <= 3; });
    check("tráfico: la animación no agrega mensajes", traffic, rows.map(r => [r.tokens, r.modo, r.recibidos]));
    fs.writeFileSync(path.join(QA_OUT, "rendimiento.json"), JSON.stringify({ gpu, rows }, null, 1)); console.log(JSON.stringify(gpu));
  });

  const final = await tickerIsIdle(); check("al terminar no queda ticker propio", final.ok || QA_ONLY, final);
} catch (error) {
  check("CORTADO", false, String(error.stack).slice(0, 900));
} finally {
  await browser?.close().catch(() => {});
  if (server) { const exit = new Promise(done => server.once("exit", done)); server.kill(); await exit; }
  fs.writeFileSync(path.join(QA_OUT, "resultado.json"), JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), results, consoleLog }, null, 1));
  console.log(`${results.filter(r => r.ok).length}/${results.length} en ${Math.round((Date.now() - started) / 1000)} s`);
}
