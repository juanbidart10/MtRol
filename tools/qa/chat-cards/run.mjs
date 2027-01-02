// Cards unificadas del chat (v11): prueba en Foundry 14 real con 2 GM y 2 jugadores.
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

const { FOUNDRY_MAIN, QA_DATA, QA_WORLD_BASE, QA_OUT, PLAYWRIGHT_DIR, QA_PORT = "30031", QA_ONLY = "" } = process.env;
for (const [name, value] of Object.entries({ FOUNDRY_MAIN, QA_DATA, QA_WORLD_BASE, QA_OUT, PLAYWRIGHT_DIR })) {
  if (!value) throw new Error(`Falta la variable ${name}`);
}
const { chromium } = createRequire(pathToFileURL(path.join(PLAYWRIGHT_DIR, "x.js")))("playwright-core");
const WORLD = "chat-cards-v11", URL0 = `http://localhost:${QA_PORT}`, worldDir = path.join(QA_DATA, "Data/worlds", WORLD);
const wait = ms => new Promise(done => setTimeout(done, ms));
async function until(fn, ms = 10000, step = 80) {
  for (const end = Date.now() + ms; ;) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value || Date.now() > end) return value || null;
    await wait(step);
  }
}
const results = [], consoleLog = [], T = {}, only = new RegExp(QA_ONLY, "i"), started = Date.now();
let server, browser, ids;
fs.mkdirSync(QA_OUT, { recursive: true });
const check = (name, ok, detail) => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? "OK  " : "MAL "} ${name} | ${JSON.stringify(detail)?.slice(0, 1500)}`); };
const block = async (name, fn) => {
  if (!only.test(name)) return;
  try { await fn(); } catch (error) { check(name, false, String(error.stack).slice(0, 900)); }
};

// ---------- Servidor y clientes ----------
async function launch() {
  const log = fs.openSync(path.join(QA_DATA, "Logs/qa-chat-cards.log"), "a");
  server = spawn(process.execPath, [FOUNDRY_MAIN, `--dataPath=${QA_DATA}`, `--port=${QA_PORT}`, `--world=${WORLD}`, "--noupnp", "--noupdate", "--noipdiscovery"], { stdio: ["ignore", log, log] });
  if (!await until(async () => (await (await fetch(`${URL0}/api/status`)).json()).active, 60000, 250)) throw new Error("El servidor no arrancó");
  await wait(1000);
}
async function startServer() {
  if (await fetch(URL0).then(() => true, () => false)) throw new Error(`Puerto ${QA_PORT} ocupado por otro proceso`);
  fs.rmSync(worldDir, { recursive: true, force: true });
  fs.cpSync(QA_WORLD_BASE, worldDir, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(worldDir, "world.json"), "utf8"));
  fs.writeFileSync(path.join(worldDir, "world.json"), JSON.stringify({ ...manifest, id: WORLD, title: "QA cards del chat v11 (sintetico)" }, null, 1));
  fs.mkdirSync(path.join(QA_DATA, "Logs"), { recursive: true });
  await launch();
}
async function stopServer() {
  if (!server) return;
  const closed = new Promise(done => server.once("exit", done));
  server.kill();
  await closed;
  server = null;
}
async function prepare({ page }) {
  await page.waitForFunction(() => globalThis.game?.ready && game.mtrol?.actions && canvas?.ready, null, { timeout: 60000, polling: 100 });
  await page.evaluate(() => {
    foundry.nue?.Tour?.activeTour?.exit?.();
    window.__notes = [];
    for (const type of ["info", "warn", "error"]) {
      const original = ui.notifications[type].bind(ui.notifications);
      ui.notifications[type] = (message, ...rest) => { __notes.push(`${type}: ${message}`); return original(message, ...rest); };
    }
    ui.sidebar.expand?.(); ui.sidebar.changeTab("chat", "primary");
    /** Lo que este cliente ve de un mensaje en la barra del chat. */
    window.look = id => {
      const copies = [...document.querySelectorAll(`#chat [data-message-id="${id}"]`)], li = copies[0], message = game.messages.get(id);
      if (!li) return { exists: Boolean(message), visible: message?.visible ?? null, shown: false };
      const box = li.querySelector(".message-content"), frame = box.getBoundingClientRect(), all = selector => [...box.querySelectorAll(selector)];
      const text = selector => box.querySelector(selector)?.textContent.trim() ?? null;
      const image = box.querySelector(".mtrol-ucard__image"), card = box.querySelector(".mtrol-ucard");
      const values = all(".mtrol-ucard__panel .mtrol-ucard__die").map(e => `${e.dataset.faces}:${e.textContent}`);
      return {
        shown: true, copies: copies.length, cards: all(".mtrol-ucard").length, family: card?.dataset.family, state: card?.dataset.state,
        title: text(".mtrol-ucard__title"), chips: all(".mtrol-ucard__chip").map(e => e.textContent), total: text(".mtrol-ucard__total"), equation: text(".mtrol-ucard__equation"),
        bonuses: all(".mtrol-ucard__bonus").map(e => [...e.children].map(c => c.textContent).join(" ")), dice: values,
        rows: all(".mtrol-ucard__row dt").map(e => e.textContent), open: box.querySelector("details")?.open ?? null,
        portrait: card?.dataset.portrait, image: image?.getAttribute("src") ?? null, loaded: image ? image.complete && image.naturalWidth > 0 : null,
        emblem: box.querySelector(".mtrol-ucard__emblem")?.dataset.emblem ?? null, v11: li.classList.contains("mtrol-chat-v11"),
        legacy: all(".mtrol-premium-card, .mtrol-premium-roll-card").length, buttons: all("button").map(b => b.textContent.trim()), text: box.innerText.replace(/\s+/g, " ").slice(0, 400),
        cut: all("*").filter(e => { const r = e.getBoundingClientRect(); return r.width && !e.closest(".mtrol-ucard__medal") && (r.right > frame.right + 1.5 || r.left < frame.left - 1.5); }).map(e => e.className || e.tagName).slice(0, 4),
        width: Math.round(frame.width), height: Math.round(frame.height)
      };
    };
    /** Lo que guardó el motor, para comparar. */
    window.truth = id => {
      const m = game.messages.get(id);
      const active = roll => roll.dice.flatMap(d => d.results.filter(r => r.active !== false).map(r => `${d.faces}:${r.result}`));
      return m && { author: m.author?.name, flags: m.flags.mtrol?.rollCard ?? null, type: m.flags.mtrol?.presentationType ?? null, rolls: m.rolls.map(r => ({ formula: r.formula, total: r.total, dice: active(r) })) };
    };
    window.bag = () => JSON.stringify(game.messages.contents.map(m => m.toObject()).sort((a, b) => a._id.localeCompare(b._id)));
  });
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
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2 }), page = await context.newPage();
  page.setDefaultTimeout(15000);
  const client = { name, context, page, ev: (fn, arg) => page.evaluate(fn, arg), missing: [], external: [] };
  page.on("console", m => { if (["error", "warning"].includes(m.type())) consoleLog.push({ client: name, type: m.type(), text: m.text().slice(0, 400), at: m.location()?.url?.slice(-120) }); });
  page.on("pageerror", e => consoleLog.push({ client: name, type: "pageerror", text: e.message, stack: e.stack?.slice(0, 400) }));
  page.on("response", r => { if (r.status() >= 400) client.missing.push(`${r.status()} ${r.url().replace(URL0, "")}`); });
  page.on("request", r => { if (!r.url().startsWith(URL0) && /^https?:/.test(r.url())) client.external.push(r.url()); });
  T[name] = client;
  await login(client);
  return client;
}

// ---------- Ayudas ----------
const each = async (fn, arg) => Object.fromEntries(await Promise.all(Object.values(T).map(async c => [c.name, await c.ev(fn, arg)])));
const gm = (fn, arg) => T["GM-1"].ev(fn, arg);
const every = (object, fn) => Object.values(object).every(fn);
const last = () => gm(() => game.messages.contents.at(-1)?.id ?? null);
const count = () => gm(() => game.messages.size);
/** Espera los mensajes nuevos y devuelve sus id en orden. */
async function created(act, { min = 1, settle = 900, ms = 15000 } = {}) {
  const before = await gm(() => game.messages.contents.map(m => m.id));
  const answer = await act();
  const fresh = () => gm(old => game.messages.contents.map(m => m.id).filter(id => !old.includes(id)), before);
  await until(async () => (await fresh()).length >= min, ms);
  await wait(settle);
  const list = await fresh();
  if (list.length < min) throw new Error(`Sin mensaje nuevo: ${JSON.stringify(answer)} ${JSON.stringify(await each(() => __notes.slice(-3)))}`);
  return list;
}
// Un crítico o una pifia pueden sumar además la carta de Dharma o de Karma: acá interesa el mensaje de la tirada.
const createdRoll = async (act, options) => {
  const list = await created(act, options), rolls = await gm(list => list.filter(id => game.messages.get(id).flags.mtrol?.rollCard), list);
  if (rolls.length !== 1) throw new Error(`Se esperaba una sola tirada nueva y hubo ${rolls.length} en ${list.length} mensajes`);
  return rolls[0];
};
const looks = async id => { await until(async () => every(await each(id => look(id), id), v => v.shown === false || v.loaded !== false), 6000); return each(id => look(id), id); };
const shot = async (who, id, name, { open = false } = {}) => {
  const { page } = T[who], li = page.locator(`#chat [data-message-id="${id}"]`).first();
  if (open) await li.locator("details").evaluate(e => { e.open = true; }).catch(() => {});
  await li.scrollIntoViewIfNeeded().catch(() => {});
  const veil = await page.addStyleTag({ content: ".window-app, #mtrol-action-hud, [data-mtrol-destiny-reveal], #pause { visibility: hidden !important; }" });
  await wait(200);
  await li.screenshot({ path: path.join(QA_OUT, `${name}.png`) }).catch(error => console.log(`   (sin captura ${name}: ${error.message.split("\n")[0]})`));
  await veil.evaluate(e => e.remove()).catch(() => {});
  if (open) await li.locator("details").evaluate(e => { e.open = false; }).catch(() => {});
};
const number = text => Number(String(text).replace("−", "-"));
/** La cuenta que se lee en la tarjeta tiene que dar el total que se lee y el que guardó el motor. */
function sums(view) {
  if (!/=\s*$/.test(view.equation ?? "")) return null;
  const value = view.equation.replace(/=\s*$/, "").replace(/−/g, "-").match(/[+-]?\s*\d+(?:\.\d+)?/g).reduce((sum, part) => sum + Number(part.replace(/\s/g, "")), 0);
  return Math.abs(value - number(view.total)) < 1e-6;
}
/** Tarjeta correcta en todos los clientes y fiel al mensaje guardado. */
async function verify(name, id, extra = () => true, { equation = true } = {}) {
  const seen = await looks(id), truth = await gm(id => window.truth(id), id);
  const scored = truth.rolls.flatMap(r => r.dice);
  const ok = every(seen, v => v.cards === 1 && v.copies === 1 && v.v11 && !v.cut.length && !v.legacy
    && number(v.total) === Number(truth.flags?.total ?? truth.rolls[0]?.total) && v.dice.every(d => scored.includes(d)) && (truth.rolls[0]?.dice ?? []).every(d => v.dice.includes(d))
    && (equation ? sums(v) === true : sums(v) !== false));
  const view = seen["Jug-1"];
  check(name, ok && extra(view, truth, seen), { titulo: view.title, chips: view.chips, dados: view.dice, bonos: view.bonuses, cuenta: `${view.equation} ${view.total}`, motor: truth.flags?.total, tiradas: truth.rolls, retrato: view.portrait, cortes: Object.values(seen).flatMap(v => v.cut ?? []), ok: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [v.cards, v.total, sums(v), v.portrait]])) });
  return { seen, truth, view };
}
/** Caras fijas en todos los clientes; null vuelve al azar normal. */
const fixFaces = list => each(list => {
  window.__random ??= CONFIG.Dice.randomUniform;
  if (!list) { CONFIG.Dice.randomUniform = window.__random; return null; }
  const queue = list.map(([face, faces]) => 1 - (face - 0.5) / faces);
  CONFIG.Dice.randomUniform = () => queue.length > 1 ? queue.shift() : queue[0];
  return null;
}, list);
const openSheet = (who, actorId, tab) => T[who].ev(async ({ actorId, tab }) => {
  const actor = game.actors.get(actorId);
  await actor.sheet._render(true);
  const root = actor.sheet.element[0] ?? actor.sheet.element;
  if (tab) root.querySelector(`nav [data-tab="${tab}"]`)?.click();
  return true;
}, { actorId, tab });
const closeAll = () => each(async () => { for (const w of Object.values(ui.windows)) await w.close(); });
/** El mismo botón de la hoja que usa el jugador. */
const use = async (who, actorId, itemName, tokenId = null) => {
  await openSheet(who, actorId);
  return T[who].ev(async ({ actorId, itemName, tokenId }) => {
    const actor = game.actors.get(actorId), item = actor.items.getName(itemName);
    for (const t of canvas.tokens.placeables) t.setTarget(t.id === tokenId, { releaseOthers: false });
    const root = actor.sheet.element[0] ?? actor.sheet.element;
    const find = () => [...root.querySelectorAll(".competencia-roll")].find(e => (e.closest("[data-item-id]")?.dataset.itemId ?? e.dataset.itemId) === item.id);
    let button; for (let i = 0; i < 40 && !(button = find()); i++) await new Promise(r => setTimeout(r, 100));
    if (!button) return "sin botón";
    if (button.disabled) return `deshabilitado: ${button.title}`;
    button.click();
    return "ok";
  }, { actorId, itemName, tokenId });
};
const rollAttribute = async (who, actorId, attribute) => {
  await openSheet(who, actorId);
  return T[who].ev(({ actorId, attribute }) => { const s = game.actors.get(actorId).sheet, root = s.element[0] ?? s.element; root.querySelector(`.mtrol-roll-atributo[data-atributo="${attribute}"]`).click(); return "ok"; }, { actorId, attribute });
};
const pending = () => gm(() => { const all = Object.values(game.combat?.flags?.mtrol?.runtime?.pendingActions ?? {}); return all.length ? foundry.utils.deepClone(all.at(-1)) : null; });
const turnOf = actorId => gm(async actorId => {
  for (let i = 0; i < 4 && game.combat?.combatant?.actorId !== actorId; i++) await game.combat.nextTurn();
  return game.combat?.combatant?.actorId === actorId;
}, actorId);
const guard = (who, actorId, itemName) => until(() => T[who].ev(({ actorId, itemName }) => {
  const actor = game.actors.get(actorId);
  return game.mtrol.turns.getActionGuard(actor, actor.items.getName(itemName)).allowed;
}, { actorId, itemName }), 8000);
/** Oposición completa por la interfaz: ataque, respuesta y, si se pide, daño desde el botón del chat. */
async function opposition(attack, response, { tie = false } = {}) {
  const old = await gm(() => Object.keys(game.combat?.flags?.mtrol?.runtime?.pendingActions ?? {}));
  const mine = () => gm(old => { const p = Object.values(game.combat?.flags?.mtrol?.runtime?.pendingActions ?? {}).find(p => !old.includes(p.id)); return p ? foundry.utils.deepClone(p) : null; }, old);
  await turnOf(ids.ana); await wait(500);
  await guard("Jug-1", ids.ana, attack);
  if (tie) await fixFaces([[3, 4]]);
  const r1 = await use("Jug-1", ids.ana, attack, ids.tBeto);
  const waiting = await until(async () => { const p = await mine(); return p?.status === "waiting-defense" && p; }, 15000);
  if (!waiting) throw new Error(`sin oposición: ${r1} ${JSON.stringify(await each(() => __notes.slice(-3)))}`);
  await until(() => T["Jug-2"].ev(id => Boolean(game.mtrol.actions.getPendingAction(id)), waiting.id));
  await guard("Jug-2", ids.beto, response);
  const r2 = await use("Jug-2", ids.beto, response);
  const done = await until(async () => { const p = await mine(); return ["resolved", "cancelled", "recovery-required"].includes(p?.status) && p; }, 15000);
  if (tie) await fixFaces(null);
  if (!done) throw new Error(`sin resolver: ${r2} ${JSON.stringify(await each(() => __notes.slice(-3)))}`);
  await wait(900);
  return { id: done.id, done, mine, message: await gm(id => game.messages.contents.find(m => m.content.includes(id))?.id ?? game.messages.contents.findLast(m => /^opposition-/.test(m.flags.mtrol?.presentationType ?? ""))?.id, done.id) };
}
const clickChat = (who, action, pendingId) => T[who].ev(({ action, pendingId }) => { const b = document.querySelector(`#chat [data-action="${action}"][data-pending-action-id="${pendingId}"]`); if (!b) return "sin botón"; if (b.disabled) return `deshabilitado ${b.title}`; b.click(); return "ok"; }, { action, pendingId });
const keep = {};

try {
  await startServer();
  await join("GM-1");
  ids = await gm(async () => {
    const [p1, p2] = ["Jug-1", "Jug-2"].map(n => game.users.getName(n).id), art = "systems/mtrol/assets/skills/banners/";
    const base = { nivel: 3, categoria: "combate", equipadaCombate: true };
    const opposed = { ...base, actionType: "attack", resolutionResult: "damage", effect: "damage", requiresOpposition: true, requiresTarget: true, oppositionType: "free", effectDuration: 1, usaDanioLocalizado: true, ejecutaDanio: true, capabilities: ["OFFENSIVE"], allowedResponses: ["DEFENSE", "DODGE", "COUNTERATTACK"] };
    const skill = (name, img, system) => ({ name, type: "competencia", ...(img ? { img } : {}), system });
    const free = formula => ({ ...base, formula });
    const attributes = { fuerza: 5, aura: 2, resistencia: 2, destreza: 4, percepcion: 3, inteligencia: 4, voluntad: 1, carisma: 1, suerte: 0 };
    const actor = (name, owner, items) => Actor.create({ name, type: "personaje", img: "icons/svg/mystery-man.svg", ownership: { default: 0, [owner]: 3 }, items, prototypeToken: { actorLink: true }, system: {
      vitales: { hp: { value: 300, max: 300 }, mp: { value: 200, max: 200 } }, atributos: attributes, identidad: { clase: "Guerrero", classId: "guerrero" }, recursos: { nivel: 5, dharma: 2, karma: 0 } } });
    const ana = await actor("Ana de la Torre", p1, [
      skill("Gravitas Absolutem", `${art}explosion-primordial.png`, free("1d10 + @atributos.inteligencia + 2 + 1")),
      skill("Concentración", `${art}orbe-control.png`, free("1d10")), skill("Maldición débil", `${art}farol-del-eter.png`, free("1d10 - 12")),
      skill("Lluvia de meteoritos primordiales del norte", `${art}ab5223d9-7132-401c-9d30-1df06c67e180.png`, free("3d6 + 3d8 + 2d4 + 1d12 + 1d20")),
      skill("Siete bonos", `${art}🥰.jpg`, free("1d10 + 10 + 20 + 30 + 40 + 12 - 4 + 20")),
      skill("Sin imagen", null, free("1d10 + 3")), skill("Imagen rota", "worlds/chat-cards-v11/rota-v11.webp", free("1d10 + 3")), skill("Imagen externa", "https://example.com/externa.png", free("1d10 + 3")),
      skill("Cadenas infernales", `${art}cadenas-infernales.png`, { ...opposed, actionDomain: "PHYSICAL", damageType: "physical", formula: "1d4 + 50", damageFormula: "1d8 + 1d10 + @atributos.fuerza" }),
      skill("Ojo de Ulghur", `${art}ojo-de-ulghur.png`, { ...opposed, actionDomain: "MAGICAL", damageType: "magical", formula: "1d4 + 50", damageFormula: "2d6 + @atributos.inteligencia" }),
      skill("Filo arcano", `${art}orbe-aumentado.png`, { ...opposed, actionDomain: "MAGICAL", damageType: "physical", formula: "1d4 + 50", damageFormula: "1d12 + @atributos.fuerza + @atributos.inteligencia" }),
      skill("Golpe parejo", `${art}cadenas-infernales.png`, { ...opposed, actionDomain: "PHYSICAL", damageType: "physical", formula: "1d4 + 10", damageFormula: "1d6 + 1" }),
      { name: "Poción menor", type: "objeto", img: "icons/consumables/potions/bottle-round-corked-red.webp", system: { tipoObjeto: "consumible", cantidad: 3, consumible: { operacion: "restore", recurso: "hp", valor: 15 } } },
      { name: "Elixir de maná", type: "objeto", img: "icons/consumables/potions/bottle-round-corked-blue.webp", system: { tipoObjeto: "consumible", cantidad: 3, consumible: { operacion: "restore", recurso: "mp", valor: 25 } } },
      skill("Meditar", `${art}Meditacion.jpg`, { ...base, effect: "mpRecovery", formula: "1d10 + 10", executionModes: [{ modeId: "RECOVER_MP", label: "Recuperar MP", strategy: "recover-mp" }] }),
      { name: "Escudo viejo", type: "objeto", img: "icons/svg/shield.svg", system: { tipoObjeto: "escudo", cantidad: 1 } }
    ]);
    const react = (extra, formula) => ({ ...opposed, actionDomain: "PHYSICAL", damageType: null, effect: "none", ejecutaDanio: false, resolutionResult: "defense", actionType: "defense", formula, ...extra });
    const beto = await actor("Beto", p2, [
      skill("Muro de fuego", `${art}muro-de-fuego.png`, react({ capabilities: ["DEFENSE", "REACTION"], defenseType: "parry" }, "1d4 + 1")),
      skill("Esquiva", `${art}orbe-control.png`, react({ capabilities: ["DODGE", "REACTION"], defenseType: "dodge", resolutionResult: "movement" }, "1d4 + 1")),
      skill("Contragolpe", `${art}farol-del-eter.png`, react({ capabilities: ["OFFENSIVE", "REACTION", "COUNTERATTACK"], actionType: "attack", resolutionResult: "damage", effect: "damage", damageType: "physical", ejecutaDanio: true, damageFormula: "1d6 + 1" }, "1d4 + 10")),
      skill("Contragolpe certero", `${art}farol-del-eter.png`, react({ capabilities: ["OFFENSIVE", "REACTION", "COUNTERATTACK"], actionType: "attack", resolutionResult: "damage", effect: "damage", damageType: "physical", ejecutaDanio: true, damageFormula: "1d6 + 1" }, "1d4 + 90"))
    ]);
    const scene = await Scene.create({ name: "Cards", width: 1500, height: 1000, padding: 0, grid: { type: 1, size: 100 }, tokenVision: false, ownership: { default: 2 } });
    await scene.activate(); await scene.view();
    const place = async (a, x) => (await scene.createEmbeddedDocuments("Token", [(await a.getTokenDocument({ x, y: 400 })).toObject()]))[0].id;
    return { ana: ana.id, beto: beto.id, tAna: await place(ana, 300), tBeto: await place(beto, 400), scene: scene.id, art };
  });
  for (const name of ["GM-2", "Jug-1", "Jug-2"]) await join(name);
  await gm(() => { game.togglePause(false, { broadcast: true }); });
  const env = await each(() => ({ foundry: game.version, sistema: game.system.version, modulos: game.modules.filter(m => m.active).map(m => m.id), diseño: game.settings.get("mtrol", "chatCardDesign"), configurable: game.settings.settings.get("mtrol.chatCardDesign")?.config }));
  check("entorno: Foundry 14.365, diseño unificado por defecto en los 4 clientes", every(env, e => e.foundry === "14.365" && e.diseño === "unified" && e.configurable), env["GM-1"]);

  // ---------- Dados al azar, sin forzar (smoke) ----------
  await block("smoke: habilidades desde la hoja", async () => {
    const images = { "Gravitas Absolutem": "explosion-primordial", "Concentración": "orbe-control", "Maldición débil": "farol-del-eter", "Lluvia de meteoritos primordiales del norte": "ab5223d9", "Siete bonos": "jpg" };
    for (const [name, img] of Object.entries(images)) {
      const list = await created(() => use("Jug-1", ids.ana, name), { ms: 25000, settle: 1200 });
      const id = (await gm(list => list.find(id => game.messages.get(id).flags.mtrol?.rollCard), list)) ?? list[0];
      keep[name] = id;
      const fumble = (await gm(id => game.messages.get(id).flags.mtrol?.rollCard?.state, id)) === "fumble";
      const { view } = await verify(`habilidad «${name}»: imagen propia, dados, cuenta y total en los 4 clientes`, id,
        (v, t, seen) => v.title === name && every(seen, s => s.portrait === "image" && s.loaded && s.image.includes(img)) && v.open === false, { equation: !fumble });
      await shot("Jug-1", id, `hab-${name.split(" ")[0].toLowerCase()}-jugador`);
      if (name === "Gravitas Absolutem") { await shot("GM-1", id, "hab-gravitas-gm"); await shot("Jug-2", id, "hab-gravitas-otro-jugador", { open: true }); }
      if (view.cut.length) console.log("   cortes", view.cut);
    }
    await closeAll();
  });
  await block("imágenes ausentes, rotas y externas", async () => {
    for (const [name, label] of [["Sin imagen", "sin imagen"], ["Imagen rota", "rota"], ["Imagen externa", "de otro sitio"]]) {
      const id = await createdRoll(() => use("Jug-1", ids.ana, name), { ms: 25000, settle: 1200 });
      await until(async () => every(await each(id => look(id), id), v => v.portrait === "emblem"), 5000);
      const fumble = (await gm(id => game.messages.get(id).flags.mtrol?.rollCard?.state, id)) === "fumble";
      await verify(`imagen ${label}: aparece el emblema y la tarjeta sigue entera`, id, (v, t, seen) => every(seen, s => s.portrait === "emblem" && !s.image && s.emblem), { equation: !fumble });
      await shot("Jug-1", id, `imagen-${label.replace(/ /g, "-")}`);
    }
    await closeAll();
  });
  await block("atributo, iniciativa, consumible, estado, día", async () => {
    const attr = await createdRoll(() => rollAttribute("Jug-1", ids.ana, "percepcion"), { ms: 25000 });
    const fumble = (await gm(id => game.messages.get(id).flags.mtrol?.rollCard?.state, attr)) === "fumble";
    await verify("atributo Percepción", attr, v => v.emblem === "atributo" && v.chips.includes("Atributo") && v.bonuses.join() === "Percepción +3" || v.state !== "normal", { equation: !fumble });
    await shot("Jug-1", attr, "atributo", { open: true });
    // El mismo controlador que usa el botón del inventario.
    const drink = async name => (await created(() => T["Jug-1"].ev(({ id, name }) => { const a = game.actors.get(id), button = document.createElement("button"); button.dataset.itemId = a.items.getName(name).id; return a.sheet._onUseConsumable({ preventDefault() {}, currentTarget: button }); }, { id: ids.ana, name })))[0];
    const vital = (key, value) => gm(({ id, key, value }) => { const a = game.actors.get(id); return value === undefined ? a.system.vitales[key].value : a.update({ [`system.vitales.${key}.value`]: value }).then(() => value); }, { id: ids.ana, key, value });
    const recovery = id => each(id => { const b = document.querySelector(`#chat [data-message-id="${id}"] .mtrol-recovery`), strong = b?.querySelector("strong"); return b ? { ...b.dataset, text: strong.textContent, color: getComputedStyle(strong).color, size: parseFloat(getComputedStyle(strong).fontSize), bar: b.querySelectorAll(".mtrol-recovery__bar").length, barStyle: b.querySelector(".mtrol-recovery__bar")?.getAttribute("style") } : null; }, id);
    const COLORS = { hp: "rgb(123, 224, 138)", mp: "rgb(121, 196, 255)" };
    const recovers = async (name, id, key, before) => {
      const after = await vital(key), seen = await recovery(id);
      check(name, after > before && every(seen, v => v?.resource === key && Number(v.before) === before && Number(v.after) === after && v.text === `+${after - before} ${key.toUpperCase()}` && v.color === COLORS[key] && v.size >= 28 && v.bar === 1), { before, after, seen: seen["Jug-1"] });
    };
    await vital("hp", 200); await vital("mp", 100);
    const potion = await drink("Poción menor");
    const dressed = async (name, id, pattern) => { const seen = await looks(id); check(name, every(seen, v => v.v11 && !v.cards && !v.cut.length && pattern.test(v.text)), { texto: seen["Jug-1"].text, cortes: seen["Jug-1"].cut }); await shot("Jug-1", id, name.split(" ")[0]); };
    await dressed("consumible con el vestido nuevo", potion, /Poción menor/);
    await recovers("consumible de HP: cantidad destacada en verde, igual a lo que subió", potion, "hp", 200);
    const mana = await drink("Elixir de maná");
    await dressed("maná: consumible de MP con el vestido nuevo", mana, /Elixir de maná/);
    await recovers("consumible de MP: cantidad destacada en azul, igual a lo que subió", mana, "mp", 100);
    await fixFaces([[6, 10]]);
    const meditated = await created(() => use("Jug-1", ids.ana, "Meditar"), { min: 2, ms: 25000, settle: 1500 });
    await fixFaces(null);
    const meditation = await gm(list => list.find(id => game.messages.get(id).content.includes("Meditar exitoso")), meditated);
    await dressed("meditar con el vestido nuevo", meditation, /Meditar exitoso/);
    await recovers("meditar: MP recuperado en azul, igual a lo que subió después del costo", meditation, "mp", Number((await recovery(meditation))["GM-1"]?.before));
    await vital("hp", 300); await vital("mp", 200);
    const [state] = await created(() => gm(async id => { const r = await game.mtrol.states.applyState?.(game.actors.get(id), "poison").catch(e => e.message); return String(r?.reasonCode ?? r); }, ids.beto), { ms: 6000 }).catch(error => { check("estado", false, error.message); return []; });
    if (state) await dressed("estado con el vestido nuevo", state, /./);
    const [broken] = await created(() => gm(() => ChatMessage.create({ content: '<div class="mtrol-chat-card"><p><strong>Escudo viejo</strong> se rompe y queda destruido.</p><p>destruido</p></div>' }).then(() => "ok")));
    await dressed("objeto roto (mismo HTML que arma la destrucción) con el vestido nuevo", broken, /Escudo viejo/);
    await openSheet("GM-1", ids.ana);
    const [day] = await created(() => T["GM-1"].ev(id => { const s = game.actors.get(id).sheet, root = s.element[0] ?? s.element; root.querySelector(".mtrol-restaurar-dia").click(); return "ok"; }, ids.ana)).catch(async () => {
      await T["GM-1"].page.locator(".dialog button, .application.dialog button").first().click().catch(() => {});
      await wait(1200); return [await last()];
    });
    await dressed("día restaurado con el vestido nuevo", day, /restaurado el día/);
    const [trade] = await created(() => gm(() => ChatMessage.create({ content: '<div class="mtrol-trade-chat"><strong>Intercambio completado</strong><p>Ana ↔ Beto</p></div>' }).then(() => "ok")));
    await dressed("comercio (mismo HTML que arma el cierre) con el vestido nuevo", trade, /Intercambio completado/);
    await closeAll();
  });

  // ---------- Combate completo por la interfaz ----------
  await block("iniciativa", async () => {
    const list = await created(() => gm(async ({ tAna, tBeto, ana, beto, scene }) => {
      const combat = await Combat.create({ scene });
      await combat.createEmbeddedDocuments("Combatant", [{ tokenId: tAna, sceneId: scene, actorId: ana }, { tokenId: tBeto, sceneId: scene, actorId: beto }]);
      await combat.activate(); await combat.rollAll();
      return "ok";
    }, ids), { min: 2, ms: 30000, settle: 1500 });
    const cards = await gm(list => list.filter(id => game.messages.get(id).flags.mtrol?.rollCard), list);
    for (const id of cards) {
      const fumble = (await gm(id => game.messages.get(id).flags.mtrol?.rollCard?.state, id)) === "fumble";
      await verify("iniciativa al azar", id, v => v.emblem === (v.state === "critical" ? "critico" : v.state === "fumble" ? "pifia" : "iniciativa"), { equation: !fumble });
    }
    await shot("Jug-1", cards[0], "iniciativa", { open: true });
    await gm(async () => { await game.combat.startCombat(); });
  });
  await block("oposición y daño", async () => {
    await gm(async () => { if (!game.combat?.started) await game.combat?.startCombat(); });
    for (const [attack, response] of [["Cadenas infernales", "Contragolpe"], ["Ojo de Ulghur", "Esquiva"], ["Filo arcano", "Muro de fuego"]]) {
      const before = await gm(() => game.messages.contents.map(m => m.id));
      await fixFaces([[3, 4]]); // sólo para que el ataque no pifie: el daño va al azar
      const o = await opposition(attack, response);
      await fixFaces(null);
      const seen = await looks(o.message);
      check(`oposición «${attack}» contra «${response}»: conserva su texto y el botón de daño de quien ganó`, every(seen, v => v.v11 && !v.cards && !v.cut.length) && seen["Jug-1"].buttons.includes("LANZAR DAÑO"), { estado: o.done.status, botones: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.buttons])), texto: seen["Jug-1"].text });
      await shot("Jug-1", o.message, `oposicion-${response.split(" ")[0].toLowerCase()}-jugador`);
      const hp0 = await gm(id => game.actors.get(id).system.vitales.hp.value, ids.beto), pressed = await clickChat("Jug-1", "mtrol-resolved-damage", o.id);
      const end = await until(async () => { const p = await o.mine(); return ["rolled", "fumbled", "recovery-required"].includes(p?.damage?.status) && p; }, 20000);
      await wait(1500);
      const hp1 = await gm(id => game.actors.get(id).system.vitales.hp.value, ids.beto);
      const cards = await gm(old => game.messages.contents.filter(m => !old.includes(m.id) && m.flags.mtrol?.rollCard).map(m => ({ id: m.id, title: m.flags.mtrol.rollCard.title, family: m.flags.mtrol.rollCard.family, state: m.flags.mtrol.rollCard.state, total: m.flags.mtrol.rollCard.total })), before);
      const damage = cards.at(-1);
      if (!damage) { check(`daño de «${attack}»`, false, { pressed, end: end?.damage?.status, cards }); continue; }
      const { seen: dmg } = await verify(`daño de «${attack}»: imagen de la habilidad y total del motor`, damage.id, (v, t, s) => every(s, x => x.portrait === "image" && x.loaded) && v.rows.includes("Localización") && !v.rows.includes("Tirada 2") && (damage.state === "fumble" ? v.chips.join() === "Daño,Pifia" && v.total === "0" : v.chips[0] === "Daño localizado") && Number(t.flags.total) === Number(end?.damage?.total ?? t.flags.total), { equation: damage.state !== "fumble" });
      check(`daño de «${attack}»: la vida bajó lo que dice el motor; el detalle recibido sólo lo ven GM y dueño`, (damage.state === "fumble" || hp0 - hp1 > 0) && dmg["GM-1"].rows.includes("Daño en el objetivo") === dmg["Jug-2"].rows.includes("Daño en el objetivo") && !dmg["Jug-1"].rows.includes("Daño en el objetivo"), { hp0, hp1, total: damage.total, filas: dmg["GM-1"].rows, atacante: dmg["Jug-1"].rows });
      keep.damage = damage.id;
      await shot("Jug-1", damage.id, `danio-${attack.split(" ")[0].toLowerCase()}-jugador`, { open: true });
      await shot("GM-1", damage.id, `danio-${attack.split(" ")[0].toLowerCase()}-gm`, { open: true });
    }
    await closeAll();
  });
  await block("contraataque ganador", async () => {
    await fixFaces([[3, 4]]);
    const o = await opposition("Golpe parejo", "Contragolpe certero");
    await fixFaces(null);
    const seen = await looks(o.message);
    check("contraataque: el botón de daño lo tiene quien defendió", seen["Jug-2"].buttons.includes("LANZAR DAÑO"), Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.buttons])));
    const id = await createdRoll(() => clickChat("Jug-2", "mtrol-resolved-damage", o.id), { ms: 20000, settle: 1500 });
    const state = await gm(id => game.messages.get(id).flags.mtrol?.rollCard?.state, id);
    await verify("daño del contraataque con la imagen de la respuesta", id, (v, t, s) => every(s, x => x.portrait === "image" && /farol-del-eter/.test(x.image)), { equation: state !== "fumble" });
    await closeAll();
  });
  await block("desempate: los botones siguen estando", async () => {
    const o = await opposition("Golpe parejo", "Contragolpe", { tie: true });
    const rolls = await gm(id => game.messages.get(id).rolls.length, o.message), seen = await looks(o.message);
    const tie = /Empate/.test(seen["GM-1"].text), owner = ["Jug-1", "Jug-2"].find(n => seen[n].buttons.includes("LANZAR DAÑO"));
    check("empate con 1d10 dentro del mensaje: LANZAR DAÑO y CANCELAR DAÑO visibles", tie && rolls > 0 && Boolean(owner), { rolls, tie, botones: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.buttons])), texto: seen["GM-1"].text });
    await shot(owner ?? "GM-1", o.message, "oposicion-desempate");
    if (owner) {
      const list = await created(() => clickChat(owner, "mtrol-resolved-damage", o.id), { ms: 20000, settle: 1200 });
      check("el botón del desempate lanza el daño una sola vez", (await gm(list => list.filter(id => game.messages.get(id).flags.mtrol?.rollCard).length, list)) === 1, list.length);
    }
    await closeAll();
  });

  // ---------- Casos raros con caras fijas ----------
  const forced = async (name, faces, formula, card, extra, options) => {
    await fixFaces(faces);
    const id = await createdRoll(() => T["Jug-1"].ev(async ({ ana, formula, card }) => { const a = game.actors.get(ana); const item = a.items.getName(card.title); await game.mtrol.roll(formula, a, card.title, { ...card, item, competenciaUuid: item?.uuid, icon: item?.img }); return "ok"; }, { ana: ids.ana, formula, card }), { ms: 30000, settle: 1200 });
    await fixFaces(null);
    await verify(name, id, extra, options);
    return id;
  };
  await block("crítico, cadena y pifia", async () => {
    const chain = await forced("cadena crítica de 1 en D10: todos los dados, suma de la cadena y total del motor", [[1, 10], [1, 10], [1, 10], [7, 10]], "1d10 + @atributos.fuerza", { title: "Cadenas infernales", family: "attack", categoryLabel: "Ataque" },
      (v, t) => v.state === "critical" && v.chips.includes("Crítico") && v.bonuses.includes("Fuerza +5") && v.dice.length === t.rolls.flatMap(r => r.dice).length && v.rows.some(r => /Cadena crítica/.test(r)));
    await shot("Jug-1", chain, "critico-cadena", { open: true }); keep.chain = chain;
    const fumble = await forced("pifia: total 0, sin cuenta inventada", [[2, 10]], "1d10 + @atributos.fuerza", { title: "Ojo de Ulghur", family: "spell", categoryLabel: "Hechizo" }, v => v.state === "fumble" && v.total === "0" && v.equation === "Pifia" && v.emblem === "pifia", { equation: false });
    await shot("Jug-1", fumble, "pifia", { open: true }); keep.fumble = fumble;
  });

  // ---------- Privacidad ----------
  await block("tiradas privadas y a ciegas", async () => {
    for (const mode of ["public", "gm", "blind", "self"]) {
      const [id] = await created(() => T["Jug-1"].ev(async ({ mode, source }) => {
        const data = game.messages.get(source).toObject(), gms = game.users.filter(u => u.isGM).map(u => u.id);
        delete data._id; delete data.timestamp; delete data.author;
        const m = await ChatMessage.create({ ...data, author: game.user.id, whisper: mode === "public" ? [] : mode === "self" ? [game.user.id] : gms, blind: mode === "blind" });
        return m?.id ?? "creado";
      }, { mode, source: keep.chain ?? Object.values(keep)[0] }), { ms: 8000 });
      const seen = await each(id => look(id), id), sees = v => v.shown && v.cards === 1;
      const want = { public: ["GM-1", "GM-2", "Jug-1", "Jug-2"], gm: ["GM-1", "GM-2", "Jug-1"], blind: ["GM-1", "GM-2"], self: ["Jug-1"] }[mode];
      const total = seen["GM-1"].total ?? seen["Jug-1"].total;
      check(`modo ${mode}: sólo ${want.join(", ")} ven la tarjeta`, Object.entries(seen).every(([who, v]) => sees(v) === want.includes(who)), Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.shown ? [v.cards, v.total, v.text.slice(0, 80)] : "no aparece"])));
      if (mode === "blind") { check("a ciegas: el resultado no está en el mensaje del autor", !seen["Jug-1"].shown || !seen["Jug-1"].text.includes(String(total)), seen["Jug-1"].text ?? "no aparece"); await shot("Jug-1", id, "ciega-autor"); await shot("GM-1", id, "ciega-gm"); }
    }
  });
  await block("la imagen respeta los permisos", async () => {
    const id = keep["Gravitas Absolutem"];
    await gm(ana => game.actors.get(ana).items.getName("Gravitas Absolutem").update({ img: "systems/mtrol/assets/skills/banners/muro-de-fuego.png" }).then(() => null), ids.ana);
    await wait(500);
    await each(async id => { const m = game.messages.get(id); await ui.chat.updateMessage(m); }, id);
    await wait(900);
    const seen = await looks(id);
    check("al cambiar la imagen de la habilidad, GM y dueño ven la nueva y el otro jugador la que tenía al tirar", /muro-de-fuego/.test(seen["GM-1"].image) && /muro-de-fuego/.test(seen["Jug-1"].image) && /explosion-primordial/.test(seen["Jug-2"].image), Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.image])));
  });

  // ---------- Uso ----------
  await block("Ver tirada con ratón y teclado", async () => {
    const id = keep.chain ?? Object.values(keep)[0], { page, ev } = T["Jug-1"], summary = page.locator(`#chat [data-message-id="${id}"] summary`), open = () => summary.evaluate(e => e.parentElement.open);
    const before = await ev(() => bag()), states = [];
    await summary.scrollIntoViewIfNeeded(); await summary.click(); states.push(await open()); await summary.click(); states.push(await open());
    await summary.focus(); await page.keyboard.press("Enter"); states.push(await open()); await page.keyboard.press("Space"); states.push(await open());
    for (let i = 0; i < 20; i++) await summary.click({ delay: 5 });
    states.push(await open());
    await summary.click();
    await ev(async id => { await ui.chat.updateMessage(game.messages.get(id)); }, id);
    await wait(600); states.push(await open());
    const again = await ev(id => look(id), id);
    check("abre y cierra con clic, Enter y Espacio; 20 clics no tiran, no escriben y el abierto sobrevive al redibujado", states.join() === "true,false,true,false,false,true" && before === await ev(() => bag()) && again.cards === 1, { states, mensajes: await count(), cards: again.cards });
    await summary.click();
  });
  await block("chat ancho, angosto y zoom", async () => {
    const id = keep.chain ?? Object.values(keep)[0], { page, ev } = T["Jug-1"], sample = [keep["Gravitas Absolutem"], keep["Siete bonos"], keep.chain, keep.damage].filter(Boolean);
    const cutIn = selector => ev(({ selector, sample }) => sample.flatMap(id => {
      const box = document.querySelector(`${selector} [data-message-id="${id}"] .message-content`); if (!box) return [`sin ${id}`];
      const frame = box.getBoundingClientRect();
      return [...box.querySelectorAll("*")].filter(e => { const r = e.getBoundingClientRect(); return r.width && !e.closest(".mtrol-ucard__medal") && (r.right > frame.right + 2 || r.left < frame.left - 2); }).map(e => `${id}: ${e.className}`);
    }), { selector, sample });
    await ev(async () => { const pop = await ui.chat.renderPopout(); const app = pop ?? ui.chat.popout; window.__pop = app; app.setPosition({ width: 620, height: 900, left: 60, top: 20 }); });
    await wait(1200);
    const popId = await ev(() => `#${__pop.element.id ?? __pop.id}`);
    for (const message of sample) await ev(({ popId, message }) => document.querySelector(`${CSS.escape(popId.slice(1)) ? `[id="${popId.slice(1)}"]` : popId} [data-message-id="${message}"]`)?.scrollIntoView({ block: "center" }), { popId, message });
    const scope = `[id="${popId.slice(1)}"]`, wideCut = await cutIn(scope);
    await page.locator(`${scope} [data-message-id="${sample[0]}"]`).first().screenshot({ path: path.join(QA_OUT, "chat-ancho.png") }).catch(e => console.log(e.message.split("\n")[0]));
    await ev(async () => { __pop.setPosition({ width: 330 }); }); await wait(500);
    const narrowCut = await cutIn(scope);
    await page.locator(`${scope} [data-message-id="${sample.at(-1)}"]`).first().screenshot({ path: path.join(QA_OUT, "chat-angosto.png") }).catch(e => console.log(e.message.split("\n")[0]));
    await ev(async () => { await __pop.close(); });
    const zooms = {};
    for (const zoom of [0.75, 1.5]) { await ev(zoom => { document.documentElement.style.zoom = zoom; }, zoom); await wait(300); zooms[zoom] = await cutIn("#chat"); if (zoom === 1.5) await shot("Jug-1", sample[0], "zoom-150"); }
    await ev(() => { document.documentElement.style.zoom = ""; });
    check("sin cortes con la ventana ancha, angosta y zoom 75 % y 150 %", !wideCut.length && !narrowCut.length && every(zooms, list => !list.length), { wideCut, narrowCut, zooms });
  });

  // ---------- Historia, recarga, reconexión y vuelta atrás ----------
  await block("mensajes anteriores", async () => {
    const [v10, old] = await created(() => gm(async source => {
      const data = game.messages.get(source).toObject(); delete data._id;
      for (const key of ["source", "modifierSources", "outcome"]) delete data.flags.mtrol.rollCard[key];
      const a = await ChatMessage.create(data);
      const bare = foundry.utils.deepClone(data); delete bare.flags.mtrol; 
      const b = await ChatMessage.create(bare);
      return [a.id, b.id];
    }, keep["Gravitas Absolutem"] ?? Object.values(keep)[0]), { min: 2 });
    keep.v10 = v10; keep.old = old;
    await verify("mensaje guardado por la versión 1.4.11 (sin los datos nuevos)", v10, () => true, { equation: false });
    await verify("mensaje sin metadatos de tarjeta", old, () => true, { equation: false });
    await shot("Jug-1", v10, "historico-1411"); await shot("Jug-1", old, "historico-sin-metadatos");
  });
  await block("recarga, reconexión y reinicio", async () => {
    const roll = Object.values(keep), before = await gm(() => bag()), first = await T["Jug-2"].ev(list => list.map(id => look(id)), roll);
    await Promise.all(["GM-1", "Jug-2"].map(async who => { await T[who].page.reload({ waitUntil: "domcontentloaded" }); await prepare(T[who]); }));
    await wait(1500);
    const second = await T["Jug-2"].ev(list => list.map(id => look(id)), roll), brief = v => [v.cards, v.total, v.dice?.join(), v.equation].join("|");
    check("F5: mismas tarjetas, mismos datos y ningún mensaje reescrito", first.every((v, i) => !second[i].shown || brief(v) === brief(second[i])) && second.filter(v => v.shown).length > 0 && before === await gm(() => bag()), { mensajes: roll.length, visibles: second.filter(v => v.shown).length });
    await T["Jug-1"].ev(() => { game.socket.disconnect(); }); await wait(1200); await T["Jug-1"].ev(() => { game.socket.connect(); });
    await until(() => T["Jug-1"].ev(() => game.socket.connected), 10000); await wait(1000);
    const third = await T["Jug-1"].ev(list => list.map(id => look(id)), roll);
    check("corte y reconexión del socket: una tarjeta por mensaje", third.filter(v => v.shown).every(v => v.cards === 1 && v.copies === 1), third.filter(v => v.shown).length);
  });
  await block("vuelta al diseño anterior y antes/después", async () => {
    const list = [keep["Gravitas Absolutem"], keep.chain, keep.damage, keep.fumble].filter(Boolean), before = await gm(() => bag());
    for (const id of list) await shot("Jug-1", id, `despues-${list.indexOf(id) + 1}`);
    const apply = async value => {
      await gm(value => game.settings.set("mtrol", "chatCardDesign", value).then(() => null), value);
      await Promise.all(Object.values(T).map(async c => { await c.page.reload({ waitUntil: "domcontentloaded" }); await prepare(c); }));
      await wait(1200);
    };
    await apply("legacy");
    const old = await T["Jug-1"].ev(list => list.map(id => look(id)), list);
    for (const id of list) await shot("Jug-1", id, `antes-${list.indexOf(id) + 1}`);
    check("el ajuste «anterior» devuelve las cartas de la 1.4.11 sin tocar los mensajes", old.every(v => v.shown && !v.cards && !v.v11) && before === await gm(() => bag()), old.map(v => v.text?.slice(0, 80)));
    await apply("unified");
    const back = await T["Jug-1"].ev(list => list.map(id => look(id)), list);
    check("y se vuelve al diseño nuevo", back.every(v => v.cards === 1), back.map(v => v.total));
  });
  const assets = await T["Jug-2"].ev(async () => { const css = await (await fetch("systems/mtrol/styles/combat/unified-card.css")).text(); const names = [...new Set([...css.matchAll(/cards-v11\/([\w-]+\.webp)/g)].map(m => m[1]))]; return Promise.all([...names.map(n => `systems/mtrol/assets/ui/chat/cards-v11/${n}`), "icons/svg/d8-grey.svg"].map(async u => [u.split("/").at(-1), (await fetch(u)).status])); });
  check("todo el arte llega a un jugador remoto (20 recursos)", assets.length === 20 && assets.every(([, status]) => status === 200), assets.filter(([, s]) => s !== 200));
  const missing = Object.values(T).flatMap(c => c.missing).filter(u => !/rota-v11/.test(u)), external = Object.values(T).flatMap(c => c.external).filter(u => /example\.com/.test(u));
  check("sin 404 fuera de la imagen rota a propósito (la imagen externa sólo la pide la ficha)", !missing.length, { missing: [...new Set(missing)], external: [...new Set(external)] });
  const errors = consoleLog.filter(e => e.type !== "warning" && !/rota-v11|example\.com|You have lost connection to the server/.test(`${e.text}${e.at}`));
  check("sin errores en consola", !errors.length, errors.slice(0, 8));
} catch (error) {
  check("la prueba terminó", false, String(error.stack).slice(0, 1200));
} finally {
  await browser?.close().catch(() => {});
  await stopServer().catch(() => {});
  const ok = results.filter(r => r.ok).length;
  fs.writeFileSync(path.join(QA_OUT, "resultado.json"), JSON.stringify({ ok, total: results.length, segundos: Math.round((Date.now() - started) / 1000), results, consoleLog: consoleLog.slice(0, 300) }, null, 1));
  console.log(`${ok}/${results.length} en ${Math.round((Date.now() - started) / 1000)} s`);
  process.exit(ok === results.length ? 0 : 1);
}
