// DIR-TOKENS-ANIM-01: caminata por fotogramas sobre los tokens direccionales.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { advancePhase, expandSequence, frameIndex, getWalkConfig } from "../scripts/tokens/directional-walk.js";
import { DirectionalTokenLayer } from "../scripts/tokens/directional-token-layer.js";
import { buildDirectionalFieldset, loadDirectionalFolder, matchFolderWalk } from "../scripts/tokens/directional-token-config.js";

const FACINGS = ["front", "back", "left", "right"];
const VIEWS = Object.fromEntries(FACINGS.map(view => [view, `a/${view}.png`]));
const FIRST = Object.fromEntries(FACINGS.map(view => [view, `a/walk-${view}-01.png`]));
const frame = (view, n) => `a/walk-${view}-0${n}.png`;
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
// Con 100 px por cuadro, recorrer 100 px avanza exactamente un cuadro.
const PX_PER_FRAME = 100;

function createDocument({ animated = true, walk = FIRST, facing, id = "t1", ...rest } = {}) {
  const mtrol = { directional: { enabled: true, views: { ...VIEWS }, animated, walk: { ...walk }, ...rest } };
  if (facing) mtrol.directionalFacing = facing;
  return { id, uuid: `Scene.s.Token.${id}`, x: 0, y: 0, texture: { src: "conv.png" }, flags: { mtrol } };
}

function createToken(document) {
  const base = { src: "conv.png", valid: true, baseTexture: { valid: true } };
  const token = {
    document, destroyed: false, texture: base, movementAnimationName: "mov", animationContexts: new Map(),
    renderFlags: { set() {} }, mesh: { destroyed: false, texture: base }
  };
  document.object = token;
  return token;
}

function createTicker() {
  const callbacks = new Set();
  return {
    callbacks,
    add(fn, context) { callbacks.add(fn); this.context = context; },
    remove(fn) { callbacks.delete(fn); },
    tick() { for (const fn of [...callbacks]) fn.call(this.context, 1); }
  };
}

function createLayer({ missing = [], delayed = {} } = {}) {
  const loads = [];
  const warnings = [];
  const ticker = createTicker();
  const layer = new DirectionalTokenLayer({
    loadTexture: async src => {
      loads.push(src);
      if (delayed[src]) await delayed[src];
      return missing.includes(src) ? null : { src, valid: true, baseTexture: { valid: true } };
    },
    isTeleport: action => action === "blink",
    getTicker: () => ticker,
    getTickerPriority: () => 0,
    getFrameDistance: () => PX_PER_FRAME,
    log: { warn: (...args) => warnings.push(args) }
  });
  return { layer, loads, warnings, ticker };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// Inicia un recorrido animado como lo publica Foundry y devuelve sus eslabones.
function walk(layer, document, points, { facing, append = false, operation = {}, method = "dragging" } = {}) {
  const token = document.object;
  const links = points.map(to => ({ to, options: { action: to.action }, ...deferred() }));
  const running = token.animationContexts.get("mov");
  if (append && running) running.chain.push(...links);
  else token.animationContexts.set("mov", { to: links[0].to, promise: links[0].promise, chain: links.slice(1) });
  if (facing) document.flags.mtrol.directionalFacing = facing;
  const origin = { x: document.x, y: document.y };
  layer.onMove(document, { id: "m", method, origin, passed: { waypoints: points } }, operation);
  return links;
}

async function ready(options = {}, layerOptions = {}) {
  const context = createLayer(layerOptions);
  const document = createDocument(options);
  const token = createToken(document);
  context.layer.onDraw(token);
  await flush();
  const at = (x, y = 0) => { Object.assign(document, { x, y }); context.ticker.tick(); return token.mesh.texture.src; };
  return { ...context, document, token, at, shown: () => token.mesh.texture.src };
}

// ---------- Reglas puras ----------

test("la secuencia sale del primer cuadro: conserva ceros, número inicial y caracteres codificados", () => {
  assert.deepEqual(expandSequence("a/walk-01.png", 3), ["a/walk-01.png", "a/walk-02.png", "a/walk-03.png"]);
  assert.deepEqual(expandSequence("a/9.webp", 2), ["a/9.webp", "a/10.webp"]);
  assert.deepEqual(expandSequence("b2/Mi%20h%C3%A9roe%2009.png", 2), ["b2/Mi%20h%C3%A9roe%2009.png", "b2/Mi%20h%C3%A9roe%2010.png"]);
  assert.deepEqual(expandSequence("a/100% real 1.png", 2), ["a/100% real 1.png", "a/100% real 2.png"]);
  for (const invalid of ["", "a/walk.png", "a/01/walk.png", null, undefined]) assert.equal(expandSequence(invalid, 6), null);
});

test("la fase avanza con la distancia, da la vuelta y nunca saltea cuadros", () => {
  assert.equal(advancePhase(0, 50, 100, 6), 0.5);
  assert.equal(advancePhase(5.5, 100, 100, 6), 0.5);
  assert.equal(advancePhase(2, 5000, 100, 6), 3);
  for (const [distance, size] of [[Number.NaN, 100], [10, 0], [10, Number.NaN], [-5, 100]]) {
    assert.equal(advancePhase(2, distance, size, 6), 2);
  }
  assert.equal(frameIndex(5.999, 6), 5);
  assert.equal(frameIndex(6, 6), 0);
});

test("configuración: tres modos, valores por defecto y límites; los datos de PR 89 siguen siendo estáticos", () => {
  const old = { flags: { mtrol: { directional: { enabled: true, views: VIEWS } } } };
  assert.equal(getWalkConfig(old).animated, false);
  assert.equal(getWalkConfig(null).animated, false);
  assert.equal(getWalkConfig(createDocument({ animated: false })).animated, false);
  const config = getWalkConfig(createDocument());
  assert.deepEqual([config.animated, config.frames, config.frameMs], [true, 6, 150]);
  assert.deepEqual(config.sequences.left.at(-1), frame("left", 6));
  const clamped = getWalkConfig(createDocument({ frames: 999, frameMs: 1 }));
  assert.deepEqual([clamped.frames, clamped.frameMs], [24, 40]);
  const invalid = getWalkConfig(createDocument({ frames: "x", frameMs: null, walk: { ...FIRST, back: "" } }));
  assert.deepEqual([invalid.frames, invalid.frameMs, invalid.sequences.back], [6, 150, null]);
});

// ---------- Reproducción ----------

test("cada dirección reproduce sus seis cuadros en bucle y termina en su pose de reposo", async () => {
  for (const [view, dx, dy] of [["front", 0, 1], ["back", 0, -1], ["left", -1, 0], ["right", 1, 0]]) {
    const { layer, document, ticker, at, shown } = await ready({ facing: "front" });
    const [link] = walk(layer, document, [{ x: 800 * dx, y: 800 * dy }], { facing: view });
    const seen = [];
    for (let i = 0; i <= 7; i++) seen.push(at(100 * i * dx, 100 * i * dy));
    assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 1, 2].map(n => frame(view, n)));
    link.resolve();
    await flush();
    assert.equal(shown(), VIEWS[view]);
    assert.equal(ticker.callbacks.size, 0, "sin ticker al detenerse");
  }
});

test("los cuadros dependen de la distancia: el doble de velocidad es el doble de cadencia y quieto no avanza", async () => {
  const { layer, document, at } = await ready();
  walk(layer, document, [{ x: 1000, y: 0 }], { facing: "right" });
  at(0);
  assert.equal(at(50), frame("right", 1));
  assert.equal(at(50), frame("right", 1));
  assert.equal(at(100), frame("right", 2));
  assert.equal(at(200), frame("right", 3));
});

test("giro: cambia de secuencia en el tramo y conserva la fase", async () => {
  const { layer, document, at, shown } = await ready();
  const links = walk(layer, document, [{ x: 200, y: 0 }, { x: 200, y: -200 }], { facing: "back" });
  at(0); at(100);
  assert.equal(at(200), frame("right", 3));
  links[0].resolve();
  await flush();
  assert.equal(shown(), frame("back", 3));
  assert.equal(at(200, -100), frame("back", 4));
  links[1].resolve();
  await flush();
  assert.equal(shown(), VIEWS.back);
});

test("movimientos encadenados: no pasa por el reposo entre uno y otro ni queda caminando", async () => {
  const { layer, document, ticker, at, shown } = await ready();
  const first = walk(layer, document, [{ x: 200, y: 0 }], { facing: "right" });
  at(0); at(100);
  const second = walk(layer, document, [{ x: 0, y: 0 }], { facing: "left", append: true });
  first[0].resolve();
  await flush();
  assert.match(shown(), /walk-left/);
  assert.equal(ticker.callbacks.size, 1);
  second[0].resolve();
  await flush();
  assert.equal(shown(), VIEWS.left);
  assert.equal(ticker.callbacks.size, 0);
});

test("pasos cortos seguidos alternan los pies: el siguiente movimiento retoma la fase", async () => {
  const { layer, document, token, at } = await ready();
  const [a] = walk(layer, document, [{ x: 100, y: 0 }], { facing: "right" });
  at(0); at(100);
  a.resolve();
  await flush();
  token.animationContexts.clear();
  walk(layer, document, [{ x: 200, y: 0 }], { facing: "right" });
  assert.equal(at(100), frame("right", 2));
  assert.equal(at(200), frame("right", 3));
});

test("animación cortada con promesas en desorden: termina en reposo", async () => {
  const { layer, document, ticker, at, shown } = await ready();
  const links = walk(layer, document, [{ x: 200, y: 0 }, { x: 200, y: -200 }], { facing: "back" });
  at(0); at(100);
  links[1].resolve();
  await flush();
  links[0].resolve();
  await flush();
  assert.equal(shown(), VIEWS.back);
  assert.equal(ticker.callbacks.size, 0);
});

test("teletransporte, sólo elevación, reversión, deshacer y sin animación: nunca hay caminata", async () => {
  const cases = [
    [[{ x: 500, y: 0, action: "blink" }], {}],
    [[{ x: 0, y: 0, elevation: 10 }], {}],
    [[{ x: 500, y: 0 }], { operation: { mtrolMovementOperation: "rollback" } }],
    [[{ x: 500, y: 0 }], { method: "undo" }]
  ];
  for (const [points, options] of cases) {
    const { layer, document, ticker, at } = await ready({ facing: "left" });
    walk(layer, document, points, options);
    assert.equal(ticker.callbacks.size, 0);
    assert.equal(at(50), VIEWS.left);
  }
  const { layer, document, ticker, shown } = await ready();
  document.flags.mtrol.directionalFacing = "right";
  layer.onMove(document, { origin: { x: 0, y: 0 }, passed: { waypoints: [{ x: 500, y: 0 }] } }, {});
  assert.equal(shown(), VIEWS.right);
  assert.equal(ticker.callbacks.size, 0);
});

test("un teletransporte en medio del recorrido se muestra en reposo", async () => {
  const { layer, document, ticker, at, shown } = await ready();
  const links = walk(layer, document, [{ x: 100, y: 0 }, { x: 900, y: 0, action: "blink" }, { x: 900, y: 100 }], { facing: "front" });
  at(0); at(100);
  links[0].resolve();
  await flush();
  assert.equal(shown(), VIEWS.right);
  assert.equal(ticker.callbacks.size, 0);
  document.x = 900;
  links[1].resolve();
  await flush();
  assert.match(shown(), /walk-front/);
});

// ---------- Compatibilidad, recursos y limpieza ----------

test("modo estático: no carga cuadros, no usa ticker y se ve como hasta ahora", async () => {
  const { layer, document, loads, ticker, at } = await ready({ animated: false });
  assert.deepEqual([...loads].sort(), Object.values(VIEWS).sort());
  walk(layer, document, [{ x: 500, y: 0 }], { facing: "right" });
  assert.equal(ticker.callbacks.size, 0);
  assert.equal(at(100), VIEWS.right);
});

test("falta un cuadro: esa dirección camina con su vista estática, avisa una vez y las otras animan", async () => {
  const { layer, document, token, warnings, at } = await ready({}, { missing: [frame("right", 4)] });
  let [link] = walk(layer, document, [{ x: 200, y: 0 }], { facing: "right" });
  at(0);
  assert.equal(at(100), VIEWS.right);
  link.resolve();
  await flush();
  token.animationContexts.clear();
  walk(layer, document, [{ x: 100, y: 200 }], { facing: "front" });
  assert.match(at(100, 100), /walk-front/);
  assert.equal(warnings.length, 1);
});

test("una secuencia mal configurada avisa y no rompe el modo direccional", async () => {
  const { layer, document, warnings, at } = await ready({ walk: { ...FIRST, right: "a/sin-numero.png" } });
  walk(layer, document, [{ x: 200, y: 0 }], { facing: "right" });
  assert.equal(at(100), VIEWS.right);
  assert.equal(warnings.length, 1);
});

test("precarga lenta: muestra la vista estática, anima al llegar y no pisa el reposo si llega tarde", async () => {
  const slow = deferred();
  const { layer, document, at, shown } = await ready({}, { delayed: { [frame("right", 6)]: slow.promise } });
  const [link] = walk(layer, document, [{ x: 400, y: 0 }], { facing: "right" });
  at(0);
  assert.equal(at(100), VIEWS.right);
  slow.resolve();
  await flush();
  assert.match(at(200), /walk-right/);
  link.resolve();
  await flush();
  assert.equal(shown(), VIEWS.right);

  const late = deferred();
  const other = await ready({}, { delayed: { [frame("right", 6)]: late.promise } });
  const [end] = walk(other.layer, other.document, [{ x: 100, y: 0 }], { facing: "right" });
  end.resolve();
  await flush();
  late.resolve();
  await flush();
  assert.equal(other.shown(), VIEWS.right);
});

test("si falta la vista de reposo no queda congelado en un cuadro de caminata", async () => {
  const { layer, document, at, shown } = await ready({}, { missing: [VIEWS.right] });
  const [link] = walk(layer, document, [{ x: 200, y: 0 }], { facing: "right" });
  at(0);
  assert.match(at(100), /walk-right/);
  link.resolve();
  await flush();
  assert.equal(shown(), VIEWS.front, "última vista de reposo válida");
});

test("precarga una sola vez por token: caminar no vuelve a pedir texturas", async () => {
  const { layer, document, loads, at } = await ready();
  assert.equal(loads.length, 28);
  walk(layer, document, [{ x: 900, y: 0 }], { facing: "right" });
  for (let i = 0; i < 9; i++) at(i * 100);
  assert.equal(loads.length, 28);
});

test("varios tokens comparten un solo callback y cada uno conserva su estado", async () => {
  const { layer, ticker } = createLayer();
  const items = ["a", "b"].map(id => {
    const document = createDocument({ id });
    return { document, token: createToken(document) };
  });
  for (const { token } of items) layer.onDraw(token);
  await flush();
  const links = items.map(({ document }, i) => walk(layer, document, [{ x: i ? -500 : 500, y: 0 }], { facing: i ? "left" : "right" })[0]);
  assert.equal(ticker.callbacks.size, 1);
  ticker.tick();
  items[0].document.x = 100;
  ticker.tick();
  assert.equal(items[0].token.mesh.texture.src, frame("right", 2));
  assert.equal(items[1].token.mesh.texture.src, frame("left", 1));
  links[0].resolve();
  await flush();
  assert.equal(ticker.callbacks.size, 1);
  links[1].resolve();
  await flush();
  assert.equal(ticker.callbacks.size, 0);
});

test("destruir el token o cambiar de escena libera el ticker sin esperar a la animación", async () => {
  const { layer, document, token, ticker } = await ready();
  const [link] = walk(layer, document, [{ x: 500, y: 0 }], { facing: "right" });
  layer.onDestroy(token);
  assert.equal(ticker.callbacks.size, 0);
  token.destroyed = true;
  link.resolve();
  await flush();
  assert.equal(ticker.callbacks.size, 0);

  const other = await ready();
  walk(other.layer, other.document, [{ x: 500, y: 0 }], { facing: "right" });
  other.token.destroyed = true;
  other.ticker.tick();
  assert.equal(other.ticker.callbacks.size, 0, "red de seguridad si no llega el aviso");
});

test("desactivar durante la caminata frena la reproducción", async () => {
  for (const key of ["enabled", "animated"]) {
    const { layer, document, ticker, at, shown } = await ready();
    walk(layer, document, [{ x: 500, y: 0 }], { facing: "right" });
    at(0); at(100);
    document.flags.mtrol.directional[key] = false;
    layer.onUpdate(document, { flags: { mtrol: { directional: { [key]: false } } } });
    await flush();
    assert.equal(ticker.callbacks.size, 0);
    assert.equal(shown(), key === "enabled" ? "conv.png" : VIEWS.right);
  }
});

test("un redibujado a mitad de camino sigue animando", async () => {
  const { layer, document, token, at } = await ready();
  walk(layer, document, [{ x: 500, y: 0 }], { facing: "right" });
  at(0); at(100);
  token.mesh = { destroyed: false, texture: token.texture };
  layer.onDraw(token);
  assert.match(token.mesh.texture.src, /walk-right/);
  assert.equal(at(200), frame("right", 3));
});

test("si Foundry descartó un cuadro, el redibujado vuelve a pedir las texturas y sigue animando", async () => {
  const { layer, document, token, loads, at } = await ready();
  walk(layer, document, [{ x: 900, y: 0 }], { facing: "right" });
  at(0); at(100);
  token.mesh.texture.valid = false;
  layer.onDraw(token);
  await flush();
  assert.equal(loads.length, 56);
  assert.equal(at(200), frame("right", 3));
});

// ---------- Configuración ----------

test("el formulario ofrece animar, cuatro primeros cuadros, cantidad y velocidad", () => {
  const html = buildDirectionalFieldset({
    enabled: true, views: VIEWS, walk: getWalkConfig(createDocument()), localize: key => key, idPrefix: "app"
  });
  assert.match(html, /name="flags\.mtrol\.directional\.animated"[^>]* checked/);
  for (const view of FACINGS) assert.match(html, new RegExp(`name="flags\\.mtrol\\.directional\\.walk\\.${view}"[^>]*value="a/walk-${view}-01\\.png"`));
  assert.match(html, /type="number"[^>]*name="flags\.mtrol\.directional\.frames"[^>]*value="6"/);
  assert.match(html, /type="number"[^>]*name="flags\.mtrol\.directional\.frameMs"[^>]*value="150"/);
});

const files = (views = FACINGS, count = 6) => views.flatMap(view => Array.from({ length: count }, (_, i) => frame(view, i + 1)));

test("la carpeta reconoce las secuencias walk-<vista>-NN y exige que estén completas", () => {
  assert.deepEqual(matchFolderWalk(files()), { found: true, first: FIRST, frames: 6, incomplete: [] });
  assert.equal(matchFolderWalk(Object.values(VIEWS)).found, false);
  assert.deepEqual(matchFolderWalk(files(["front", "back", "left"])).incomplete, ["right"]);
  assert.deepEqual(matchFolderWalk(files().filter(src => src !== frame("back", 3))).incomplete, ["back"]);
  assert.deepEqual(matchFolderWalk([...files(FACINGS.slice(1)), ...files(["front"], 4)]).incomplete, ["front"]);
  assert.deepEqual(matchFolderWalk(files(["front"])).incomplete, ["back", "left", "right"]);
  assert.deepEqual(matchFolderWalk([...files(), "a/walk-left-01.webp"]).incomplete, ["left"]);
});

function createForm() {
  const fields = {};
  const field = name => fields[name] ??= { value: "antes", checked: true, dispatchEvent() {} };
  return {
    fields,
    fieldset: { isConnected: true, querySelector: selector => field(selector.match(/name="flags\.mtrol\.directional\.([\w.]+)"/)[1]) }
  };
}
const load = (form, list, warnings = []) => loadDirectionalFolder(form.fieldset, {
  browse: async () => ({ files: list }), notify: message => { warnings.push(message); }, localize: key => key, log: { warn() {} }
});

test("cargar carpeta completa también la caminata; una carpeta sin caminata limpia la del personaje anterior", async () => {
  const form = createForm();
  assert.equal(await load(form, [...Object.values(VIEWS), ...files()]), true);
  assert.equal(form.fields["walk.right"].value, FIRST.right);
  assert.equal(form.fields.frames.value, 6);
  assert.equal(form.fields.animated.checked, true);
  assert.equal(await load(form, Object.values(VIEWS)), true);
  assert.equal(form.fields["walk.right"].value, "");
  assert.equal(form.fields.animated.checked, false);
});

test("una caminata incompleta avisa cuál falta y no cambia ningún campo", async () => {
  const form = createForm();
  const warnings = [];
  assert.equal(await load(form, [...Object.values(VIEWS), ...files(["front", "back", "left"])], warnings), false);
  assert.match(warnings[0], /FolderWalkIncomplete.*Right/);
  assert.ok(Object.values(form.fields).every(field => field.value === "antes"));
});

// ---------- Fronteras y piloto ----------

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("la caminata es sólo visual: sin escrituras, sockets ni temporizadores, y sin nombrar al piloto", () => {
  const code = ["directional-walk", "directional-token-layer"].map(name => source(`scripts/tokens/${name}.js`)).join("\n").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /\.update\(|setFlag|updateSource|socket|setTimeout|setInterval|requestAnimationFrame|texture\.src|new PIXI/);
  assert.doesNotMatch(code, /Lerathiel|combat/i);
});

test("los textos de la caminata existen en español e inglés", () => {
  for (const lang of ["es", "en"]) {
    const group = JSON.parse(source(`lang/${lang}.json`)).MTROL.DirectionalToken;
    for (const key of ["Animated", "AnimatedHint", "WalkFront", "WalkBack", "WalkLeft", "WalkRight", "Frames", "FrameMs", "FrameMsHint", "FolderWalkIncomplete"]) {
      assert.ok(group[key], `${lang}.${key}`);
    }
  }
});

test("piloto: 24 cuadros con lienzo cuadrado y uniforme por dirección", () => {
  for (const view of FACINGS) {
    const sizes = new Set();
    for (const path of expandSequence(`assets/tokens/lerathiel/walk-${view}-01.png`, 6)) {
      const png = readFileSync(new URL(`../${path}`, import.meta.url));
      assert.equal(png.toString("latin1", 1, 4), "PNG");
      assert.equal(png.readUInt32BE(16), png.readUInt32BE(20));
      sizes.add(png.readUInt32BE(16));
    }
    assert.equal(sizes.size, 1, view);
  }
});
