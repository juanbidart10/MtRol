// Carta de Dharma/Karma: prueba en Foundry 14 real con 2 GM y 2 jugadores.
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

const { FOUNDRY_MAIN, QA_DATA, QA_WORLD_BASE, QA_OUT, PLAYWRIGHT_DIR, QA_PORT = "30014", QA_ONLY = "" } = process.env;
for (const [name, value] of Object.entries({ FOUNDRY_MAIN, QA_DATA, QA_WORLD_BASE, QA_OUT, PLAYWRIGHT_DIR })) {
  if (!value) throw new Error(`Falta la variable ${name}`);
}
const { chromium } = createRequire(pathToFileURL(path.join(PLAYWRIGHT_DIR, "x.js")))("playwright-core");
const WORLD = "destiny-reveal", URL0 = `http://localhost:${QA_PORT}`, worldDir = path.join(QA_DATA, "Data/worlds", WORLD);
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
  fs.writeFileSync(path.join(worldDir, "world.json"), JSON.stringify({ ...manifest, id: WORLD, title: "QA cartas de Dharma y Karma (sintetico)" }, null, 1));
  fs.mkdirSync(path.join(QA_DATA, "Logs"), { recursive: true });
  const log = fs.openSync(path.join(QA_DATA, "Logs/qa-destiny.log"), "a");
  server = spawn(process.execPath, [FOUNDRY_MAIN, `--dataPath=${QA_DATA}`, `--port=${QA_PORT}`, `--world=${WORLD}`, "--noupnp", "--noupdate", "--noipdiscovery"], { stdio: ["ignore", log, log] });
  if (!await until(async () => (await (await fetch(`${URL0}/api/status`)).json()).active, 60000, 250)) throw new Error("El servidor no arrancó");
  await wait(1000);
}
async function prepare({ page }) {
  await page.waitForFunction(() => globalThis.game?.ready && game.mtrol?.actions && canvas?.ready, null, { timeout: 60000, polling: 100 });
  await page.evaluate(async () => {
    foundry.nue?.Tour?.activeTour?.exit?.();
    // Registra cada carta que aparece y desaparece de la página.
    window.__cards = []; window.__peak = 0;
    const find = nodes => [...nodes].filter(n => n.dataset?.mtrolDestinyReveal);
    new MutationObserver(list => {
      for (const { addedNodes, removedNodes } of list) {
        for (const node of find(addedNodes)) {
          __cards.push({ type: node.dataset.mtrolDestinyReveal, text: [...node.shadowRoot.querySelector("p").childNodes].map(n => n.textContent), html: node.shadowRoot.querySelectorAll("p *").length, from: performance.now(), node });
          __peak = Math.max(__peak, document.querySelectorAll("[data-mtrol-destiny-reveal]").length);
        }
        for (const node of find(removedNodes)) { const card = __cards.find(c => c.node === node); if (card) card.to = performance.now(); }
      }
    }).observe(document.body, { childList: true });
    window.__notes = [];
    const info = ui.notifications.info.bind(ui.notifications);
    ui.notifications.info = (message, ...rest) => { __notes.push(String(message)); return info(message, ...rest); };
  });
  // Foundry abre UserConfig a un jugador sin personaje, también al recargar: tapa el tablero y el HUD.
  await until(() => page.evaluate(() => [...foundry.applications.instances.values()].some(a => a.constructor.name === "UserConfig")), 1500);
  await page.evaluate(async () => { for (const a of [...foundry.applications.instances.values()]) if (a.constructor.name === "UserConfig") await a.close(); });
}
async function login(client) {
  const { page, name } = client;
  await page.goto(`${URL0}/join`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("select[name=userid]", { timeout: 30000 });
  await page.selectOption("select[name=userid]", { label: name });
  await page.click("button[name=join]");
  await prepare(client);
}
async function join(name) {
  browser ??= await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } }), page = await context.newPage();
  const client = { name, context, page, ev: (fn, arg) => page.evaluate(fn, arg) };
  page.on("console", m => { if (["error", "warning"].includes(m.type())) consoleLog.push({ client: name, type: m.type(), text: m.text().slice(0, 400) }); });
  page.on("pageerror", e => consoleLog.push({ client: name, type: "pageerror", text: e.message }));
  T[name] = client;
  await login(client);
  return client;
}

// ---------- Ayudas ----------
const ALL = ["GM-1", "GM-2", "Jug-1", "Jug-2"];
const each = async (fn, arg) => Object.fromEntries(await Promise.all(Object.values(T).map(async c => [c.name, await c.ev(fn, arg)])));
const reset = () => each(() => { __cards.length = 0; __peak = 0; __notes.length = 0; window.__chat0 = game.messages.size; });
const shot = (who, name) => T[who].page.screenshot({ path: path.join(QA_OUT, `${name}.png`) }).catch(() => {});
const snapshot = () => each(() => ({
  cards: __cards.map(c => ({ type: c.type, name: c.text[0], text: c.text[1], html: c.html, ms: c.to ? Math.round(c.to - c.from) : null, from: c.from, to: c.to ?? null })),
  peak: __peak, notes: [...__notes], chat: game.messages.contents.slice(__chat0).filter(m => /mtrol-destiny-card/.test(m.content)).length
}));
/** Espera a que terminen las cartas esperadas y un margen para detectar una de más. */
async function settle(expected) {
  const target = Math.max(...Object.values(expected).map(list => list.length));
  if (target) await until(async () => Object.entries(await snapshot()).every(([who, s]) => s.cards.filter(c => c.to).length >= expected[who].length), 7000 * target + 3000, 100);
  await wait(target ? 700 : 1500);
  return snapshot();
}
const label = { dharma: "Dharma", karma: "Karma" };
/** expected: cliente → ["dharma:Ana", …] en orden. */
function matches(seen, expected, { ordered = true } = {}) {
  return ALL.every(who => {
    const { cards, peak } = seen[who], got = cards.map(c => `${c.type}:${c.name}`), want = [...expected[who]];
    if (!ordered) { got.sort(); want.sort(); }
    return got.join("|") === want.join("|") && peak <= 1
      && cards.every(c => c.text === `ha logrado sacar una carta de ${label[c.type]}` && c.html === 1 && c.ms >= 5900 && c.ms <= 6400)
      && cards.every((c, i) => !i || c.from >= cards[i - 1].to);
  });
}
const NONE = Object.fromEntries(ALL.map(who => [who, []]));
const gms = list => ({ "GM-1": list, "GM-2": list });
const brief = seen => Object.fromEntries(Object.entries(seen).map(([who, s]) => [who, { cartas: s.cards.map(c => `${c.type}:${c.name} ${c.ms}ms`), max: s.peak, avisos: s.notes.length, chat: s.chat }]));
/** Fija saldos sin que cuente como caso (nunca pasa por un cruce a 5). */
const prime = async (uuid, dharma, karma) => {
  await T["GM-1"].ev(async ({ uuid, dharma, karma }) => { await (await fromUuid(uuid)).update({ "system.recursos.dharma": dharma, "system.recursos.karma": karma }); }, { uuid, dharma, karma });
  await until(async () => Object.values(await each(async ({ uuid, dharma, karma }) => { const r = (await fromUuid(uuid))?.system.recursos; return r?.dharma === dharma && r?.karma === karma; }, { uuid, dharma, karma })).every(Boolean), 5000);
  await reset();
};
/** El GM marca un punto en la hoja (mismo controlador que el clic). */
const gmSet = (uuid, resource, value, who = "GM-1") => T[who].ev(async ({ uuid, resource, value }) => {
  const { sheet } = await fromUuid(uuid);
  const done = await sheet._onSpiritualResourceSegmentClick({ preventDefault() {}, currentTarget: { dataset: { resource, value: String(value) } } });
  await new Promise(resolve => setTimeout(resolve, 400));
  await sheet.close();
  return done;
}, { uuid, resource, value });
/** Tirada pública de Nd10 con las primeras caras fijadas; las siguientes dan 5, sin crítico ni pifia. */
const rollFaces = (uuid, faces, who = "GM-1") => T[who].ev(async ({ uuid, faces }) => {
  const random = CONFIG.Dice.randomUniform, queue = [...faces];
  CONFIG.Dice.randomUniform = () => 1 - ((queue.shift() ?? 5) - 0.5) / 10;
  try { await game.mtrol.roll(`${faces.length}d10`, await fromUuid(uuid), "QA"); return "ok"; }
  catch (error) { return error.message; }
  finally { CONFIG.Dice.randomUniform = random; }
}, { uuid, faces });
/** Un 2 es pifia: suma un punto de Karma y corta la tirada. */
const fumble = (uuid, who) => rollFaces(uuid, [2], who);
/** Cada 1 es crítico: suma un punto de Dharma y tira un dado extra 2 s después. */
const criticals = (uuid, count, who) => rollFaces(uuid, Array(count).fill(1), who);
const values = uuid => each(async uuid => { const r = (await fromUuid(uuid)).system.recursos; return [r.dharma, r.karma]; }, uuid);
const agree = (object, expected) => Object.values(object).every(v => JSON.stringify(v) === JSON.stringify(expected));

try {
  await startServer();
  await join("GM-1");
  ids = await T["GM-1"].ev(async () => {
    const [p1, p2] = ["Jug-1", "Jug-2"].map(n => game.users.getName(n).id);
    const scene = await Scene.create({ name: "Cartas", width: 1500, height: 1000, padding: 0, grid: { type: 1, size: 100 }, tokenVision: false, ownership: { default: 2 } });
    await Scene.create({ name: "Otra", width: 1500, height: 1000, padding: 0, grid: { type: 1, size: 100 }, tokenVision: false, ownership: { default: 2 } });
    const texture = { src: "icons/svg/mystery-man.svg" };
    const make = (name, ownership, actorLink) => Actor.create({ name, type: "personaje", ownership: { default: 0, ...ownership }, prototypeToken: { actorLink, texture } });
    const ana = await make("Ana", { [p1]: 3 }, true);
    const beto = await make("Beto", { [p2]: 2 }, true);
    const duende = await make("Duende", { [p2]: 2 }, false);
    const raro = await make('<img src=x onerror="window.__xss=1">Ñandú', { [p1]: 3 }, true);
    await scene.activate(); await scene.view();
    const place = async (actor, x) => (await scene.createEmbeddedDocuments("Token", [(await actor.getTokenDocument({ x, y: 400 })).toObject()]))[0];
    const [tAna, t1, t2] = [await place(ana, 300), await place(duende, 600), await place(duende, 900)];
    return { ana: ana.uuid, beto: beto.uuid, raro: raro.uuid, duende: duende.uuid, token: tAna.uuid, sint1: t1.actor.uuid, sint2: t2.actor.uuid, anaTokenId: tAna.id };
  });
  for (const name of ["GM-2", "Jug-1", "Jug-2"]) await join(name);
  await T["GM-1"].ev(() => { game.togglePause(false, { broadcast: true }); });
  const env = await each(() => ({ foundry: game.version, sistema: game.system.version, primary: game.mtrol.integration.getPrimaryGMId() === game.user.id, prueba: Boolean(game.modules.get("mtrol-cartas")?.active) }));
  check("entorno: Foundry 14.365, un solo GM primario, sin el módulo de prueba", Object.values(env).every(e => e.foundry === "14.365" && !e.prueba) && Object.values(env).filter(e => e.primary).length === 1, env);

  await block("clic del GM 4 a 5", async () => {
    await prime(ids.ana, 3, 0);
    const { page, ev } = T["GM-1"];
    await ev(async uuid => { await (await fromUuid(uuid)).sheet.render(true); }, ids.ana);
    // La hoja sólo deja pulsar del 1 al 4 (resource-segments.js): el clic real llega a 4 y no muestra nada.
    const segment = page.locator('.mtrol-destiny-segment.is-editable[data-resource="dharma"][data-value="4"]').first();
    await segment.waitFor({ state: "attached", timeout: 8000 });
    const offered = await page.locator('.mtrol-destiny-segment.is-editable[data-resource="dharma"]').evaluateAll(nodes => nodes.map(n => Number(n.dataset.value)));
    await segment.evaluate(node => node.click());
    const clicked = await settle(NONE), four = await values(ids.ana);
    check("3→4 con clic real en la hoja: ninguna carta; el quinto casillero no se puede pulsar", matches(clicked, NONE) && agree(four, [4, 0]) && offered.join() === "1,2,3,4", { offered, four, ...brief(clicked) });
    // El 5 entra por el controlador de la hoja; no se espera acá para no atrasar las capturas.
    const setting = gmSet(ids.ana, "dharma", 5);
    await until(() => ev(() => __cards.length), 4000);
    const inert = await T["Jug-1"].ev(() => { const host = document.querySelector("[data-mtrol-destiny-reveal]"); return host && document.elementFromPoint(innerWidth / 2, innerHeight / 2) !== host; });
    await wait(700); await shot("Jug-1", "01-dorso"); await wait(1100); await shot("Jug-1", "02-giro"); await wait(1700);
    await Promise.all([shot("Jug-1", "03-dharma-jugador"), shot("GM-1", "04-dharma-gm"), shot("Jug-2", "05-dharma-sin-permiso")]);
    const want = { ...gms(["dharma:Ana"]), "Jug-1": ["dharma:Ana"], "Jug-2": [] }, seen = await settle(want);
    check("4→5 por el controlador de la hoja: una carta por cliente autorizado, 6 s y no tapa los clics", await setting && matches(seen, want) && inert && Object.values(seen).every(s => s.chat === 0), { ...brief(seen), inert });
    await ev(async uuid => { await (await fromUuid(uuid)).sheet.close(); }, ids.ana);
  });

  await block("sin cruce", async () => {
    const seq = [];
    // Llega acá con Dharma en 5 por el bloque anterior; corrido solo, lo fija y espera esa carta.
    if ((await values(ids.ana))["GM-1"][0] !== 5) { await gmSet(ids.ana, "dharma", 5); await wait(7000); }
    await reset();
    await T["GM-1"].ev(async uuid => { await (await fromUuid(uuid)).update({ "system.recursos.dharma": 5 }, { diff: false }); }, ids.ana);
    await T["GM-1"].ev(async uuid => { await (await fromUuid(uuid)).update({ "system.vitales.hp.value": 3, "system.recursos.corrupcion": 5 }); }, ids.ana);
    seq.push(await gmSet(ids.ana, "karma", 3), await gmSet(ids.ana, "dharma", 4));
    const seen = await settle(NONE);
    check("5→5, HP, otro recurso a 5, 3 puntos y 5→4: ninguna carta", matches(seen, NONE) && seq.every(Boolean) && agree(await values(ids.ana), [4, 3]), { seq, ...brief(seen) });
  });

  await block("volver a 5 y recarga", async () => {
    await prime(ids.ana, 4, 0);
    await gmSet(ids.ana, "dharma", 5);
    const want = { ...gms(["dharma:Ana"]), "Jug-1": ["dharma:Ana"], "Jug-2": [] }, seen = await settle(want);
    check("5→4→5: vuelve a aparecer una vez", matches(seen, want), brief(seen));
    await T["Jug-1"].page.reload({ waitUntil: "domcontentloaded" }); await prepare(T["Jug-1"]); await reset();
    await T["GM-1"].ev(async uuid => { await (await fromUuid(uuid)).update({ "system.vitales.hp.value": 4 }); }, ids.ana);
    const after = await settle(NONE);
    check("recarga con 5 puntos y actualización ajena: ninguna carta", matches(after, NONE), brief(after));
  });

  await block("0 a 5 y recurso doble", async () => {
    await prime(ids.ana, 0, 0);
    await T["GM-1"].ev(async uuid => { await (await fromUuid(uuid)).update({ "system.recursos.dharma": 5, "system.recursos.karma": 5 }); }, ids.ana);
    const list = ["dharma:Ana", "karma:Ana"], want = { ...gms(list), "Jug-1": list, "Jug-2": [] };
    setTimeout(() => shot("Jug-1", "06-karma-jugador"), 10200);
    const seen = await settle(want);
    check("0→5 en Dharma y Karma a la vez: dos cartas en cola, sin superponerse", matches(seen, want), brief(seen));
  });

  await block("dos actores", async () => {
    await prime(ids.ana, 4, 0); await prime(ids.beto, 0, 4);
    await T["GM-1"].ev(async ({ ana, beto }) => { await Actor.updateDocuments([{ _id: ana.split(".")[1], "system.recursos.dharma": 5 }, { _id: beto.split(".")[1], "system.recursos.karma": 5 }]); }, ids);
    const want = { ...gms(["dharma:Ana", "karma:Beto"]), "Jug-1": ["dharma:Ana"], "Jug-2": ["karma:Beto"] }, seen = await settle(want);
    check("dos actores en una misma escritura: cada jugador ve sólo el suyo", matches(seen, want, { ordered: false }), brief(seen));
  });

  await block("tirada", async () => {
    // Pifia real: la tirada de atributo es 1d10 y un 2 suma un punto de Karma. Sólo se fija el azar del cliente que tira.
    await prime(ids.ana, 0, 4);
    const { ev } = T["Jug-1"];
    await ev(async uuid => {
      CONFIG.Dice.randomUniform = () => 0.85;
      const actor = await fromUuid(uuid); await actor.sheet.render(true);
      await new Promise(done => setTimeout(done, 900));
      const root = actor.sheet.element?.[0] ?? actor.sheet.element;
      root.querySelector('.mtrol-roll-atributo[data-atributo="fuerza"]').click();
    }, ids.ana);
    const want = { ...gms(["karma:Ana"]), "Jug-1": ["karma:Ana"], "Jug-2": [] };
    await until(() => ev(() => __cards.length), 15000);
    await wait(3600); await shot("GM-2", "07-karma-tirada-gm2");
    const seen = await settle(want), now = await values(ids.ana);
    await ev(async uuid => { CONFIG.Dice.randomUniform = foundry.dice.MersenneTwister.random; await (await fromUuid(uuid)).sheet.close(); }, ids.ana);
    check("tirada real del jugador con pifia (Karma 4 + 1): una carta por cliente, contador a 0", matches(seen, want) && agree(now, [0, 0]), { now, ...brief(seen) });
    check("tirada: el aviso del chat sigue igual (uno, para todos) y la notificación sólo en el GM primario", ALL.every(who => seen[who].chat === 1 && seen[who].notes.filter(n => /obtuvo una Carta de Karma/.test(n)).length === (env[who].primary ? 1 : 0)), Object.fromEntries(ALL.map(who => [who, { chat: seen[who].chat, notas: seen[who].notes }])));
  });

  await block("dos cartas en una tirada", async () => {
    await prime(ids.ana, 2, 0);
    const out = await criticals(ids.ana, 10, "Jug-1"), list = ["dharma:Ana", "dharma:Ana"];
    const want = { ...gms(list), "Jug-1": list, "Jug-2": [] }, seen = await settle(want), now = await values(ids.ana);
    check("diez críticos juntos (Dharma 2 + 10 = 2, saldo sin cambios): dos cartas, una por aviso del chat", out === "ok" && matches(seen, want) && agree(now, [2, 0]) && ALL.every(who => seen[who].chat === 2), { out, now, ...brief(seen) });
  });

  await block("rechazos", async () => {
    await prime(ids.ana, 4, 4); await prime(ids.beto, 4, 0);
    const byPlayer = await T["Jug-2"].ev(async uuid => { try { await (await fromUuid(uuid)).update({ "system.recursos.dharma": 5 }); return "ok"; } catch (error) { return error.message.slice(0, 120); } }, ids.beto);
    const foreign = await fumble(ids.ana, "Jug-2");
    const service = await gmSet(ids.beto, "dharma", 5, "Jug-2");
    await T["GM-1"].ev(async uuid => { const id = Hooks.on("preUpdateActor", () => false); await (await fromUuid(uuid)).update({ "system.recursos.dharma": 5 }); Hooks.off("preUpdateActor", id); }, ids.ana);
    const seen = await settle(NONE), now = [await values(ids.ana), await values(ids.beto)];
    check("escritura sin permiso, tirada y clic de GM desde un jugador y veto de otro módulo: ninguna carta ni cambio", matches(seen, NONE) && byPlayer !== "ok" && service === false && agree(now[0], [4, 4]) && agree(now[1], [4, 0]), { byPlayer, foreign, service, now, ...brief(seen) });
  });

  await block("tokens", async () => {
    await prime(ids.ana, 4, 0);
    await T["GM-1"].ev(async uuid => { await (await fromUuid(uuid)).actor.update({ "system.recursos.dharma": 5 }); }, ids.token);
    let want = { ...gms(["dharma:Ana"]), "Jug-1": ["dharma:Ana"], "Jug-2": [] }, seen = await settle(want);
    check("token vinculado: una carta", matches(seen, want), brief(seen));

    await prime(ids.sint1, 4, 4); await prime(ids.sint2, 4, 0);
    const name = "Duende";
    const a = await gmSet(ids.sint1, "dharma", 5), b = await fumble(ids.sint1);
    want = { ...gms([`dharma:${name}`, `karma:${name}`]), "Jug-1": [], "Jug-2": [`dharma:${name}`, `karma:${name}`] }; seen = await settle(want);
    const now = { sint1: await values(ids.sint1), sint2: await values(ids.sint2), base: await values(ids.duende) };
    check("token no vinculado: valor y tirada, sin tocar su gemelo ni el actor base", a && b === "ok" && matches(seen, want) && agree(now.sint1, [5, 0]) && agree(now.sint2, [4, 0]) && agree(now.base, [0, 0]), { a, b, now, ...brief(seen) });

    // La escena se reconstruye: el Actor sintético es otra instancia en cada cliente.
    await prime(ids.sint1, 4, 0);
    for (const scene of ["Otra", "Cartas"]) { await each(async scene => { await game.scenes.getName(scene).view(); }, scene); await wait(1200); }
    const replaced = await T["Jug-2"].ev(async uuid => { const token = (await fromUuid(uuid)).token, before = token.actor; token.delta?._createSyntheticActor?.({ reinitializeCollections: true }); token.reset?.(); return token.actor !== before; }, ids.sint1).catch(error => error.message);
    await reset(); await gmSet(ids.sint1, "dharma", 5);
    want = { ...gms([`dharma:${name}`]), "Jug-1": [], "Jug-2": [`dharma:${name}`] }; seen = await settle(want);
    check("token no vinculado después de cambiar de escena: una carta", matches(seen, want), { replaced, ...brief(seen) });
  });

  await block("dos GM a la vez", async () => {
    // Las dos escrituras salen con el valor anterior 4; Foundry reparte ambas y la segunda ya no cambia el recurso.
    for (const [name, write] of [
      ["por la hoja", who => gmSet(ids.ana, "dharma", 5, who)],
      ["por escritura directa", who => T[who].ev(async uuid => { await (await fromUuid(uuid)).update({ "system.recursos.dharma": 5 }); return true; }, ids.ana)]
    ]) {
      await prime(ids.ana, 4, 0);
      await each(() => { window.__marks = 0; window.__markHook ??= Hooks.on("updateActor", (_actor, _changes, options) => { if (options.mtrolDestinyReveal) __marks += 1; }); });
      const out = await Promise.all([write("GM-1"), write("GM-2")]);
      const want = { ...gms(["dharma:Ana"]), "Jug-1": ["dharma:Ana"], "Jug-2": [] }, seen = await settle(want);
      check(`dos GM fijan 5 al mismo tiempo ${name}: una sola carta`, matches(seen, want), { out, escriturasConMarca: await each(() => __marks), ...brief(seen) });
    }
  });

  await block("HUD y combate", async () => {
    await prime(ids.ana, 4, 0);
    await T["GM-1"].ev(async id => { const combat = await Combat.create({ scene: canvas.scene.id, active: true }); await combat.createEmbeddedDocuments("Combatant", [{ tokenId: id, sceneId: canvas.scene.id, actorId: canvas.scene.tokens.get(id).actorId, initiative: 20 }]); await combat.startCombat(); }, ids.anaTokenId);
    await T["Jug-1"].ev(id => { canvas.tokens.get(id).control({ releaseOthers: true }); }, ids.anaTokenId); await wait(1500);
    await gmSet(ids.ana, "dharma", 5);
    await until(() => T["Jug-1"].ev(() => document.querySelector("[data-mtrol-destiny-reveal]")), 4000); await wait(3000);
    // Un clic del ratón real sobre el centro de la carta llega a lo que hay debajo; el HUD responde y el turno avanza.
    const target = await T["Jug-1"].ev(() => { window.__under = null; addEventListener("pointerdown", e => { __under = e.target.id || e.target.className || e.target.tagName; }, { once: true, capture: true }); return Boolean(document.querySelector("[data-mtrol-destiny-reveal]")); });
    await T["Jug-1"].page.mouse.click(700, 420);
    const under = await T["Jug-1"].ev(() => String(__under));
    await T["Jug-1"].ev(id => { canvas.tokens.get(id).control({ releaseOthers: true }); }, ids.anaTokenId); await wait(400);
    const hud = await T["Jug-1"].ev(() => { const root = [...foundry.applications.instances.values()].find(a => a.constructor.name === "MtrolActionHudApp")?.element; if (!root) return null; const box = root.getBoundingClientRect(); const slot = [...root.querySelectorAll("button")].map(b => b.getBoundingClientRect()).find(r => r.width > 10 && r.top >= 0); return { box: [box.width, box.height].map(Math.round), hit: slot ? root.contains(document.elementFromPoint(slot.x + slot.width / 2, slot.y + slot.height / 2)) : null }; });
    await shot("Jug-1", "08-hud-y-combate");
    const round0 = await T["GM-1"].ev(() => [game.combat.round, game.combat.turn]);
    await T["GM-1"].ev(async () => { await game.combat.nextTurn(); });
    const round1 = await T["GM-1"].ev(() => [game.combat.round, game.combat.turn]);
    const want = { ...gms(["dharma:Ana"]), "Jug-1": ["dharma:Ana"], "Jug-2": [] }, seen = await settle(want);
    check("con HUD y combate: la carta deja pasar los clics y el turno avanza", target && under !== "null" && hud?.hit === true && JSON.stringify(round0) !== JSON.stringify(round1) && matches(seen, want), { under, hud, round0, round1, ...brief(seen) });
    await T["GM-1"].ev(async () => { for (const c of [...game.combats]) await c.delete(); }); await wait(400);
  });

  await block("nombre, movimiento reducido y pestaña sin cuadros", async () => {
    await prime(ids.raro, 4, 0);
    await T["Jug-1"].page.emulateMedia({ reducedMotion: "reduce" });
    await T["GM-2"].ev(() => { window.__raf = requestAnimationFrame; window.requestAnimationFrame = () => 0; });
    await gmSet(ids.raro, "dharma", 5);
    await until(() => T["Jug-1"].ev(() => __cards.length), 4000); await wait(3000);
    const reduced = await T["Jug-1"].ev(() => { const r = document.querySelector("[data-mtrol-destiny-reveal]").shadowRoot; return { transform: r.querySelector("article").style.transform, frente: !r.querySelector('img[alt="Dharma"]').hidden }; });
    const name = '<img src=x onerror="window.__xss=1">Ñandú', want = { ...gms([`dharma:${name}`]), "Jug-1": [`dharma:${name}`], "Jug-2": [] }, seen = await settle(want);
    await T["GM-2"].ev(() => { window.requestAnimationFrame = __raf; }); await T["Jug-1"].page.emulateMedia({ reducedMotion: "no-preference" });
    const xss = await each(() => Boolean(window.__xss));
    check("nombre con HTML como texto, sin giro con movimiento reducido y cierre a los 6 s sin cuadros", matches(seen, want) && reduced.transform === "" && reduced.frente && Object.values(xss).every(v => !v), { reduced, xss, ...brief(seen) });
  });

  const left = await each(() => document.querySelectorAll("[data-mtrol-destiny-reveal]").length);
  check("no queda ningún resto en la página", Object.values(left).every(n => n === 0), left);
  const errors = consoleLog.filter(l => l.type !== "warning");
  check("consola sin errores fuera del rechazo provocado", errors.every(l => /permission|permis/i.test(l.text)), errors.slice(0, 8));
  check("ninguna carta falló al mostrarse", !consoleLog.some(l => /DESTINY_REVEAL_FAILED|no se pudo mostrar la carta/.test(l.text)), null);
} catch (error) {
  check("CORTADO", false, String(error.stack).slice(0, 900));
} finally {
  await browser?.close().catch(() => {});
  if (server) { const exit = new Promise(done => server.once("exit", done)); server.kill(); await exit; }
  fs.writeFileSync(path.join(QA_OUT, "resultado.json"), JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), results, consoleLog }, null, 1));
  console.log(`${results.filter(r => r.ok).length}/${results.length} en ${Math.round((Date.now() - started) / 1000)} s`);
}
