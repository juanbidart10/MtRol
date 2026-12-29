// Estados animados: correspondencia de IDs, ciclo de vida, piedra, respaldo y reemplazo de iconos.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CONFUSED_STATUS_ID, STATUS_FX, STATUS_FX_BY_ID, registerConfusedStatus, replacementFor, resolveStatusFx
} from "../scripts/tokens/status-fx-registry.js";
import { StatusFxLayer, textureImage } from "../scripts/tokens/status-fx-layer.js";
import { createStatusFxEffectClass, createStatusFxTokenClass } from "../scripts/tokens/status-fx.js";
import { opacityFactor, paint } from "../scripts/tokens/status-fx-art.js";
import { DirectionalTokenLayer } from "../scripts/tokens/directional-token-layer.js";

// Lista de CONFIG.statusEffects de Foundry 14.365.
const FOUNDRY_IDS = ["dead", "unconscious", "sleep", "stun", "prone", "restrain", "paralysis", "fly", "blind", "deaf", "silence", "fear",
  "burning", "frozen", "shock", "corrode", "bleeding", "disease", "poison", "curse", "regen", "degen", "hover", "burrow", "upgrade",
  "downgrade", "invisible", "target", "eye", "bless", "fireShield", "coldShield", "magicShield", "holyShield"];

const effect = (statuses, extra = {}) => ({ statuses: new Set([statuses].flat()), showIcon: 2, img: `${[statuses].flat().join("+")}.svg`, tint: null, isTemporary: false, flags: {}, ...extra });
const source = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function createTexture(name = "base", extra = {}) {
  const size = { width: 200, height: 400 };
  return {
    name, valid: true, orig: size, frame: { x: 0, y: 0, ...size }, trim: null, rotate: 0,
    baseTexture: { valid: true, resolution: 1, resource: { source: { name } }, update() {} }, ...extra
  };
}

function createToken({ effects = [], texture = createTexture(), document = {} } = {}) {
  const children = ["mesh-void", "bars", "effects"].map(name => ({ name }));
  const flags = [];
  return {
    children, flags, bars: children[1], destroyed: false, visible: true, isVisible: true, detectionFilter: null, filterUpdates: 0,
    _updateSpecialStatusFilterEffects() { this.filterUpdates++; }, position: { x: 100, y: 100 },
    document: { uuid: "Scene.s.Token.t", isSecret: false, alpha: 1, flags: {}, ...document },
    actor: { appliedEffects: effects, flags: {} },
    renderFlags: { set: value => flags.push(value) },
    mesh: { destroyed: false, texture, width: 100, height: 200, rotation: 0, anchor: { x: 0.5, y: 0.5 }, scale: { x: 0.5, y: 0.5 }, position: { x: 150, y: 150 } },
    getChildIndex: child => children.indexOf(child),
    addChildAt(child, index) { children.splice(index, 0, child); child.parent = this; }
  };
}

function createLayer({ failStatue = false, failPaint = false, ...options } = {}) {
  const context = { clock: 1000, painted: [], carved: 0, warnings: [], ticker: new Set(), alive: new Set(), enabled: true, broken: { statue: failStatue, paint: failPaint } };
  const texture = extra => {
    const value = { valid: true, uploads: 0, destroyed: false, destroy() { this.destroyed = true; context.alive.delete(this); }, ...extra };
    value.baseTexture = { valid: true, update() { value.uploads++; } };
    context.alive.add(value);
    return value;
  };
  const layer = new StatusFxLayer({
    art: {
      fit: () => [0.5, 0.5, 1],
      opacityFactor,
      paint: (ctx, time, states, face, image, ages) => {
        if (context.broken.paint) throw new Error("paint");
        context.painted.push({ time, states: [...states], face, image, ages });
      },
      statue: image => {
        if (context.broken.statue) throw new Error("tainted");
        context.carved++;
        return { canvas: { image }, steps: [], draw(p) { this.steps.push(p); } };
      }
    },
    createCanvas: (width, height) => ({ width, height, getContext: () => ({ clearRect() {}, drawImage(...args) { (this.draws ??= []).push(args); } }) }),
    createSprite: () => {
      const sprite = {
        texture: texture(), destroyed: false, worldVisible: true, scale: { set(x, y) { this.x = x; this.y = y; } }, position: { set(x, y) { this.x = x; this.y = y; } },
        destroy() { this.destroyed = true; this.texture.destroy(); const list = this.parent.children; list.splice(list.indexOf(this), 1); }
      };
      return sprite;
    },
    createTexture: (canvas, orig) => texture({ canvas, orig: { ...orig } }),
    getTicker: () => ({ add: fn => context.ticker.add(fn), remove: fn => context.ticker.delete(fn) }),
    getTickerPriority: () => 0,
    isOnScreen: () => true,
    isEnabled: () => context.enabled,
    now: () => context.clock,
    log: { warn: (...args) => context.warnings.push(args) },
    ...options
  });
  return Object.assign(context, { layer, advance(ms) { context.clock += ms; layer.tick(); } });
}

const fxSprites = token => token.children.filter(child => child.texture);
const set = (token, ...effects) => { token.actor.appliedEffects = effects; };

// ---------- Correspondencia ----------

test("los dieciséis diseños tienen un ID real de Foundry o propio, sin confundir estados parecidos", () => {
  const ids = Object.keys(STATUS_FX_BY_ID);
  assert.deepEqual([...new Set(Object.values(STATUS_FX_BY_ID))].sort(), [...STATUS_FX].sort());
  assert.equal(STATUS_FX.length, 16);
  assert.deepEqual(ids.filter(id => !FOUNDRY_IDS.includes(id)), ["stunned", CONFUSED_STATUS_ID]);
  assert.match(source("scripts/states/state-engine.js"), /state !== "stunned"/, "stunned es el ID del motor de MTROL");
  assert.deepEqual(resolveStatusFx([effect(FOUNDRY_IDS.filter(id => !ids.includes(id)))]), []);
  assert.deepEqual(resolveStatusFx([effect(["constructor", "unconscious", "bless", "downgrade", "defeated"])]), []);
});

test("dos fuentes del mismo estado dan un solo diseño y un icono ajeno nunca se reemplaza", () => {
  assert.deepEqual(resolveStatusFx([effect("stun"), effect("stunned"), effect("poison"), effect("poison")]), ["aturdido", "envenenado"]);
  assert.deepEqual(replacementFor(effect("poison")), ["envenenado"]);
  for (const statuses of [[], ["unconscious"], ["poison", "prone"], ["dead", "prone"]]) assert.equal(replacementFor(effect(statuses)), null);
});

test("Confundido se suma al selector sin tocar los demás y sin pisar uno existente", () => {
  const list = { stun: { id: "stun" } };
  assert.equal(registerConfusedStatus(list), true);
  assert.deepEqual(Object.keys(list), ["stun", CONFUSED_STATUS_ID]);
  const own = list[CONFUSED_STATUS_ID] = { id: CONFUSED_STATUS_ID, name: "otro" };
  assert.equal(registerConfusedStatus(list), false);
  assert.equal(list[CONFUSED_STATUS_ID], own);
  for (const lang of ["es", "en"]) assert.ok(JSON.parse(source(`lang/${lang}.json`)).MTROL.StatusFx.Confused);
});

// ---------- Ciclo de vida ----------

test("un sprite por token para todos los estados; al retirar el último no queda nada", () => {
  const { layer, painted, ticker, alive } = createLayer();
  const token = createToken({ effects: [effect("poison"), effect("poison"), effect("burning")] });
  layer.sync(token);
  layer.sync(token);
  assert.equal(fxSprites(token).length, 1);
  assert.deepEqual(painted.at(-1).states, ["envenenado", "quemado"]);
  assert.ok(token.children.indexOf(fxSprites(token)[0]) < token.children.indexOf(token.bars));
  assert.equal(ticker.size, 1);
  set(token, effect("poison"));
  layer.sync(token);
  assert.deepEqual(painted.at(-1).states, ["envenenado"]);
  set(token);
  layer.sync(token);
  assert.deepEqual([fxSprites(token).length, ticker.size, alive.size, layer.items.size], [0, 0, 0, 0]);
});

test("veinte ciclos y destruir el token no dejan recursos ni ticker", () => {
  const context = createLayer();
  const { layer, ticker, alive } = context;
  const token = createToken(), original = token.mesh.texture;
  for (let i = 0; i < 20; i++) {
    set(token, effect("paralysis"), effect("sleep"));
    layer.sync(token);
    context.advance(2500);
    set(token);
    layer.sync(token);
    context.advance(1700);
    assert.equal(token.mesh.texture, original);
  }
  assert.deepEqual([alive.size, ticker.size, context.carved], [0, 0, 20]);
  set(token, effect("paralysis"), effect("sleep"));
  layer.sync(token);
  layer.remove(token);
  assert.deepEqual([alive.size, ticker.size], [0, 0]);
});

test("sin actor, secreto, desactivado o con «Mostrar icono: nunca» no hay efecto", () => {
  const context = createLayer();
  const poisoned = [effect("poison")];
  const orphan = createToken();
  orphan.actor = null;
  const hidden = createToken({ effects: [effect("poison", { showIcon: 0 })] });
  for (const token of [orphan, hidden, createToken({ effects: poisoned, document: { isSecret: true } })]) context.layer.sync(token);
  assert.equal(context.layer.items.size, 0);
  const token = createToken({ effects: [...poisoned, effect("paralysis")] }), original = token.mesh.texture;
  context.layer.sync(token);
  context.enabled = false;
  context.layer.sync(token);
  assert.deepEqual([context.layer.items.size, context.alive.size, token.mesh.texture], [0, 0, original]);
});

test("cada token repinta a 24 por segundo como máximo y no se pinta lo que no se ve", () => {
  const context = createLayer();
  const token = createToken({ effects: [effect("fear")] });
  context.layer.sync(token);
  const first = context.painted.length;
  for (let i = 0; i < 100; i++) context.advance(10);
  assert.ok(context.painted.length - first <= 24 && context.painted.length - first >= 19);
  const [sprite] = fxSprites(token), before = context.painted.length;
  sprite.worldVisible = false;
  context.advance(500);
  assert.equal(context.painted.length, before);
});

test("con muchos tokens el tiempo de pintura por cuadro se reparte y nadie queda sin pintar", () => {
  const context = createLayer();
  const paint = context.layer.art.paint;
  context.layer.art.paint = (...args) => { context.clock += 2; paint(...args); };
  const tokens = Array.from({ length: 30 }, () => createToken({ effects: [effect("burning")] }));
  for (const token of tokens) context.layer.sync(token);
  const counts = [];
  const since = new Map([...context.layer.items.values()].map(item => [item, item.paintedAt]));
  for (let i = 0; i < 12; i++) {
    const before = context.painted.length;
    context.advance(16);
    counts.push(context.painted.length - before);
  }
  assert.ok(Math.max(...counts) <= 3);
  assert.ok([...since].every(([item, time]) => item.paintedAt > time));
});

test("la capa copia centro, espejo, rotación y opacidad de la malla", () => {
  const { layer } = createLayer();
  layer.art.fit = () => [0.75, 0.5, 1];
  const token = createToken({ effects: [effect("stun")], document: { alpha: 0.4 } });
  Object.assign(token.mesh, { rotation: Math.PI / 2, scale: { x: -0.5, y: 0.5 } });
  layer.sync(token);
  const [sprite] = fxSprites(token);
  // 25 px a la derecha de la imagen, espejados y girados 90°: 25 px hacia arriba.
  assert.deepEqual([sprite.position.x, sprite.position.y].map(Math.round), [50, 25]);
  assert.equal(sprite.rotation, Math.PI / 2);
  assert.ok(sprite.scale.x < 0 && Math.abs(sprite.scale.y - 200 / 220) < 1e-9);
  assert.equal(sprite.alpha, 0.4);
});

test("congelado envuelve en 1,55 s desde que se aplica; si ya estaba al cargar, aparece completo", () => {
  const context = createLayer();
  const token = createToken({ effects: [effect("frozen")] });
  context.layer.sync(token);
  assert.equal(context.painted.at(-1).ages.congelado, 0);
  context.advance(1000);
  context.layer.sync(token);
  assert.equal(context.painted.at(-1).ages.congelado, 1, "otro cambio no reinicia la entrada");
  const loaded = createToken({ effects: [effect("frozen")] });
  context.layer.onDrawStart(loaded);
  context.layer.sync(loaded);
  assert.equal(fxSprites(loaded).length, 0, "nada se dibuja hasta que Foundry termina el token");
  context.layer.onDrawEnd(loaded);
  assert.equal(context.painted.at(-1).ages.congelado, Infinity);
});

// ---------- Piedra ----------

test("la piedra entra en 2,4 s, sale en 1,6 s sola y devuelve la textura original", () => {
  const context = createLayer();
  const token = createToken({ effects: [effect("paralysis")] }), original = token.mesh.texture;
  context.layer.sync(token);
  const { stone } = context.layer.items.get(token);
  assert.equal(token.mesh.texture, stone.texture);
  assert.deepEqual(stone.texture.orig, original.orig, "mismas medidas: Foundry no reescala");
  assert.equal(fxSprites(token).length, 0, "no hay una segunda silueta encima");
  context.advance(1200);
  assert.equal(context.layer.items.get(token).progress, 0.5);
  context.advance(1300);
  assert.equal(context.layer.items.get(token).progress, 1);
  set(token);
  context.layer.sync(token);
  context.advance(800);
  assert.equal(context.layer.items.get(token).progress, 0.5);
  context.advance(900);
  assert.deepEqual([token.mesh.texture, context.alive.size, context.ticker.size], [original, 0, 0]);
});

test("al cambiar la imagen del token la piedra se talla sobre la nueva sin reiniciarse", () => {
  const context = createLayer();
  const token = createToken({ effects: [effect("paralysis")] });
  context.layer.sync(token);
  context.advance(2400);
  const next = createTexture("left");
  token.mesh.texture = next;
  context.advance(16);
  const item = context.layer.items.get(token);
  assert.deepEqual([item.progress, item.stone.source, context.alive.size, item.stone.art.steps.at(-1)], [1, next, 1, 1]);
});

test("si no se puede tallar o pintar vuelve el icono de Foundry, con aviso, y el otro efecto sigue", () => {
  const context = createLayer({ failStatue: true });
  const paralysis = effect("paralysis"), poison = effect("poison");
  const token = createToken({ effects: [paralysis, poison] }), original = token.mesh.texture;
  context.layer.sync(token);
  assert.deepEqual([context.layer.replaces(token, paralysis), context.layer.replaces(token, poison)], [false, true]);
  assert.deepEqual([token.mesh.texture, token.flags, context.warnings.length], [original, [{ redrawEffects: true }], 1]);
  context.layer.sync(token);
  context.advance(100);
  assert.equal(context.warnings.length, 1, "no insiste en cada cuadro");
  context.broken.paint = true;
  context.advance(100);
  assert.deepEqual([context.layer.replaces(token, poison), fxSprites(token).length, context.alive.size], [false, 0, 0]);
  Object.assign(context.broken, { paint: false, statue: false });
  context.layer.onDrawStart(token);
  context.layer.sync(token);
  context.layer.onDrawEnd(token);
  assert.deepEqual([context.layer.replaces(token, paralysis), context.layer.replaces(token, poison)], [true, true], "al redibujar el token se vuelve a intentar");
});

test("la imagen respeta recorte de atlas, márgenes y resolución; una textura ilegible se informa", () => {
  const draws = [];
  const createCanvas = (width, height) => ({ width, height, getContext: () => ({ drawImage: (...args) => draws.push(args.slice(1)) }) });
  const atlas = createTexture("atlas", { frame: { x: 10, y: 20, width: 80, height: 160 }, trim: { x: 5, y: 6, width: 80, height: 160 }, orig: { width: 100, height: 200 } });
  atlas.baseTexture.resolution = 2;
  const image = textureImage(atlas, createCanvas);
  assert.deepEqual([image.width, image.height, draws[0]], [100, 200, [20, 40, 160, 320, 5, 6, 80, 160]]);
  assert.equal(textureImage(atlas, createCanvas), image, "se lee una sola vez");
  const broken = createTexture("x");
  broken.baseTexture.resource = null;
  assert.throws(() => textureImage(broken, createCanvas));
});

// ---------- Muerte ----------

test("la muerte lleva su propio reloj, no se repite al redibujar ni al salir de Invisible, y empieza de nuevo tras revivir", () => {
  const context = createLayer();
  const token = createToken({ effects: [effect("dead")] });
  const age = () => context.painted.at(-1).ages.muerto;
  context.layer.sync(token);
  assert.equal(age(), 0);
  context.advance(2000);
  set(token, effect("dead"), effect("frozen"), effect("restrain"));
  context.layer.sync(token);
  assert.deepEqual(context.painted.at(-1).ages, { muerto: 2, congelado: 0, inmovilizado: 0 }, "otra entrada no la reinicia");
  context.layer.onDrawStart(token);
  context.layer.sync(token);
  context.layer.onDrawEnd(token);
  assert.equal(age(), 2);
  set(token, effect("dead"), effect("invisible"));
  context.layer.sync(token);
  context.advance(3000);
  set(token, effect("dead"));
  context.layer.sync(token);
  assert.equal(age(), 5);
  set(token);
  context.layer.sync(token);
  assert.deepEqual([fxSprites(token).length, context.alive.size], [0, 0]);
  set(token, effect("dead"));
  context.layer.sync(token);
  assert.equal(age(), 0);
  const loaded = createToken({ effects: [effect("dead")] });
  context.layer.onDrawStart(loaded);
  context.layer.sync(loaded);
  context.layer.onDrawEnd(loaded);
  assert.equal(age(), Infinity, "al cargar ya está completa");
});

test("la piedra no tapa la muerte: se pinta encima con la imagen original", () => {
  const context = createLayer();
  const token = createToken({ effects: [effect("paralysis"), effect("dead")] });
  context.layer.sync(token);
  const { stone } = context.layer.items.get(token);
  assert.equal(token.mesh.texture, stone.texture);
  assert.deepEqual(context.painted.at(-1).states, ["muerto"]);
  assert.equal(context.painted.at(-1).image, stone.image);
});

test("sin imagen legible, muerte e Invisible vuelven a Foundry y el resto sigue", () => {
  const context = createLayer();
  const dead = effect("dead"), invisible = effect("invisible"), regen = effect("regen");
  const texture = createTexture("x");
  texture.baseTexture.resource = null;
  const token = createToken({ effects: [dead, invisible, regen], texture });
  context.layer.sync(token);
  assert.deepEqual([dead, invisible, regen].map(e => context.layer.replaces(token, e)), [false, false, true]);
  assert.deepEqual([context.layer.veils(token), context.layer.opacityOf(token), token.filterUpdates], [false, 1, 1]);
  assert.deepEqual(context.painted.at(-1).states, ["regeneracion"]);
});

test("con el diseño propio activo no se suma el humo de Sequencer", () => {
  assert.match(source("scripts/states/death-engine.js"), /if \(statusFxLayer\.isEnabled\(\)\) return false;[^]+new Sequence\(\)/);
});

// ---------- Invisible ----------

/** Token con el cálculo de opacidad de Foundry 14.365: cada refresco parte de la base. */
function createVeilToken(layer, { alpha = 1, effects = [] } = {}) {
  class Base {
    filter = false;
    _refreshMesh() { this.mesh.alpha = this.document.alpha; }
    _refreshState() { this.mesh.alpha = this.document.alpha; }
    _configureFilterEffect(id, active) { this.filter = active; }
    _updateSpecialStatusFilterEffects() { this._configureFilterEffect("invisible", this.actor.appliedEffects.some(e => e.statuses.has("invisible"))); }
  }
  const { _updateSpecialStatusFilterEffects, ...data } = createToken({ effects, document: { alpha } });
  const token = Object.assign(new (createStatusFxTokenClass(Base, layer))(), data);
  token.renderFlags = { set: flags => { if (flags.refreshMesh) token._refreshMesh(); } };
  token._refreshMesh();
  return token;
}

async function withInvisible(run) {
  const saved = globalThis.CONFIG;
  globalThis.CONFIG = { specialStatusEffects: { INVISIBLE: "invisible" } };
  try { return await run(); } finally { globalThis.CONFIG = saved; }
}

test("Invisible atenúa sobre la opacidad de Foundry en 0,78 s, una sola vez, y al quitarlo la devuelve", () => withInvisible(() => {
  for (const alpha of [1, 0.5, 0]) {
    const context = createLayer();
    const token = createVeilToken(context.layer, { alpha, effects: [effect("invisible")] });
    context.layer.sync(token);
    assert.equal(token.mesh.alpha, alpha);
    context.advance(390);
    assert.ok(Math.abs(token.mesh.alpha - alpha * 0.6) < 1e-9);
    context.advance(2000);
    for (let i = 0; i < 5; i++) { token._refreshState(); token._refreshMesh(); context.layer.sync(token); }
    assert.ok(Math.abs(token.mesh.alpha - alpha * 0.2) < 1e-9, "no se acumula");
    assert.equal(token.filter, false, "sin el filtro de Foundry encima");
    token.document.alpha = 0.7;
    set(token);
    context.layer.sync(token);
    assert.deepEqual([token.mesh.alpha, context.alive.size, context.ticker.size], [0.7, 0, 0]);
  }
}));

test("al desactivar la opción vuelve el filtro de Foundry", () => withInvisible(() => {
  const context = createLayer();
  const token = createVeilToken(context.layer, { effects: [effect("invisible")] });
  context.layer.sync(token);
  context.advance(1000);
  context.enabled = false;
  context.layer.sync(token);
  assert.deepEqual([token.filter, token.mesh.alpha], [true, 1]);
}));

test("si falla el dibujo de Invisible vuelven el filtro y la opacidad de Foundry", () => withInvisible(() => {
  const context = createLayer();
  const token = createVeilToken(context.layer, { effects: [effect("invisible")] });
  context.layer.sync(token);
  context.advance(1000);
  context.broken.paint = true;
  context.advance(100);
  context.advance(100);
  assert.deepEqual([token.filter, token.mesh.alpha, fxSprites(token).length], [true, 1, 0]);
}));

test("Invisible oculta la piedra en el acto y al terminar reaparece completa", () => {
  const context = createLayer();
  const token = createToken({ effects: [effect("paralysis"), effect("burning")] }), original = token.mesh.texture;
  context.layer.sync(token);
  context.advance(500);
  set(token, effect("paralysis"), effect("burning"), effect("invisible"));
  context.layer.sync(token);
  assert.equal(token.mesh.texture, original);
  context.advance(100);
  assert.equal(token.mesh.texture, original);
  set(token, effect("paralysis"), effect("burning"));
  context.layer.sync(token);
  const item = context.layer.items.get(token);
  assert.deepEqual([token.mesh.texture === item.stone.texture, item.progress], [true, 1]);
});

test("a quien no ve el token, o sólo percibe una silueta, no se le crea ninguna capa", () => {
  for (const blocked of [{ visible: false }, { detectionFilter: {} }]) {
    const context = createLayer();
    const token = Object.assign(createToken({ effects: [effect("burning"), effect("dead")] }), blocked);
    context.layer.sync(token);
    context.advance(500);
    assert.deepEqual([fxSprites(token).length, context.painted.length], [0, 0]);
    Object.assign(token, { visible: true, detectionFilter: null });
    context.advance(16);
    assert.equal(fxSprites(token).length, 1);
    Object.assign(token, blocked);
    context.advance(16);
    assert.equal(fxSprites(token).length, 0);
  }
});

test("al volverse invisible, quien pierde el token no llega a ver ni el contorno", () => {
  const context = createLayer();
  const token = createToken({ effects: [effect("burning")] });
  context.layer.sync(token);
  assert.equal(fxSprites(token).length, 1);
  const painted = context.painted.length;
  set(token, effect("burning"), effect("invisible"));
  token.isVisible = false; // Foundry ya lo resuelve así, aunque `visible` cambie un cuadro después.
  context.layer.sync(token);
  context.advance(16);
  assert.deepEqual([fxSprites(token).length, context.painted.length], [0, painted]);
});

test("las capas anteriores se van en el mismo cuadro en que Invisible se aplica, sin esperar el redibujo de Foundry", () => withInvisible(() => {
  const context = createLayer();
  const token = createToken({ effects: [effect("burning"), effect("paralysis")] });
  token.actor.statuses = new Set(["burning", "paralysis"]);
  context.layer.sync(token);
  assert.equal(fxSprites(token).length, 1);
  const painted = context.painted.length;
  set(token, effect("burning"), effect("paralysis"), effect("invisible"));
  token.actor.statuses.add("invisible");
  token.isVisible = false;
  context.advance(1); // Sólo el cuadro: todavía no pasó por `_drawEffects`.
  assert.deepEqual([fxSprites(token).length, context.painted.length, token.mesh.texture.name], [0, painted, "base"]);
}));

test("los resplandores se desenfocan por grupo y no por trazo, aunque haya decenas", () => {
  let blurs = 0;
  const createContext = (canvas, saved = []) => new Proxy({ canvas, shadowBlur: 0, shadowColor: "" }, {
    get: (target, key) => key in target ? target[key] : (...args) => {
      if (key === "save") saved.push(target.shadowBlur);
      if (key === "restore") target.shadowBlur = saved.pop();
      if (["stroke", "fill", "drawImage"].includes(key) && target.shadowBlur > 0) blurs++;
      return { addColorStop() {}, data: new Uint8ClampedArray(4 * 384 * 384), width: 384, height: 384, args };
    },
    set: (target, key, value) => { target[key] = value; return true; }
  });
  const previous = globalThis.document;
  globalThis.document = { createElement: () => { const canvas = {}; const context = createContext(canvas); canvas.getContext = () => context; return canvas; } };
  try {
    for (const [state, most] of [["regeneracion", 2], ["potenciado", 3], ["quemado", 1], ["inmovilizado", 2]]) {
      blurs = 0;
      paint(createContext({}), 1.7, [state]);
      assert.ok(blurs > 0 && blurs <= most, `${state}: ${blurs} desenfoques`);
    }
  } finally {
    globalThis.document = previous;
  }
});

// ---------- Tokens direccionales ----------

test("petrificado, congelado o muerto, el token direccional se desplaza con su pose de reposo", () => {
  const layer = new DirectionalTokenLayer();
  const frame = createTexture("walk"), still = createTexture("still");
  const token = createToken();
  token.renderFlags.set = () => {};
  const state = { token, textures: { front: still }, walks: { front: [frame] }, wanted: "front", phase: 0, shown: null };
  layer.states.set(token, state);
  layer.walkers.add(state);
  layer.render(state);
  assert.equal(token.mesh.texture, frame);
  layer.holdsPose = () => true;
  layer.render(state);
  assert.equal(token.mesh.texture, still);
  assert.equal(layer.getRestTexture(token), still);
  assert.equal(layer.getRestTexture(createToken()), null);

  const fx = createLayer().layer;
  const holds = id => { const t = createToken({ effects: [effect(id)] }); fx.sync(t); return fx.holdsPose(t); };
  assert.deepEqual(["paralysis", "frozen", "dead", "poison"].map(holds), [true, true, true, false]);
  assert.equal(fx.holdsPose(createToken()), false);
});

// ---------- Iconos de Foundry ----------

async function withFoundry(run) {
  const saved = { CONST: globalThis.CONST, PIXI: globalThis.PIXI };
  globalThis.CONST = { ACTIVE_EFFECT_SHOW_ICON: { NEVER: 0, CONDITIONAL: 1, ALWAYS: 2 } };
  globalThis.PIXI = { Graphics: class {} };
  try { return await run(); } finally { Object.assign(globalThis, saved); }
}

function createIconToken(layer, effects) {
  class Base {
    native = 0;
    async _drawEffects() { this.native++; }
    async _draw() { await this._drawEffects(); }
    async _drawEffect(img) { return this.effects.addChild({ img, destroy() {} }); }
    async _drawOverlay(img) { return (this.effects.overlay = await this._drawEffect(img)); }
  }
  const token = Object.assign(new (createStatusFxTokenClass(Base, layer))(), createToken({ effects }));
  const children = [];
  token.effects = { children, addChild: child => { children.push(child); return child; }, removeChildren: () => children.splice(0), sortChildren() {} };
  token.icons = () => children.filter(child => child.img).map(child => child.img);
  return token;
}

test("sólo desaparecen los iconos reemplazados; ajenos y mixtos quedan", () => withFoundry(async () => {
  const { layer } = createLayer();
  const token = createIconToken(layer, [effect("unconscious"), effect("dead"), effect("poison"), effect(["burning", "prone"]), effect([], { img: "espada.svg" })]);
  await token._drawEffects();
  assert.deepEqual([token.icons(), token.native], [["unconscious.svg", "burning+prone.svg", "espada.svg"], 0]);
  assert.deepEqual(layer.items.get(token).states, ["envenenado", "quemado", "muerto"]);
  set(token, effect("unconscious"));
  await token._drawEffects();
  assert.equal(token.native, 1, "sin nada que omitir se usa el método de Foundry");
}));

test("como superposición tampoco se ve el icono, y la superposición anterior recupera su lugar", () => withFoundry(async () => {
  const { layer } = createLayer();
  const overlay = { flags: { core: { overlay: true } } };
  const token = createIconToken(layer, [effect("unconscious", overlay), effect("dead", overlay), effect("sleep", overlay)]);
  await token._drawEffects();
  assert.deepEqual([token.icons(), token.effects.overlay.img], [["unconscious.svg"], "unconscious.svg"]);
}));

test("si la integración falla por completo se dibujan los iconos de siempre", () => withFoundry(async () => {
  const { layer } = createLayer();
  const token = createIconToken(layer, [effect("poison")]);
  layer.sync = () => { throw new Error("x"); };
  await token._drawEffects();
  assert.equal(token.native, 1);
}));

test("el texto flotante se omite sólo en estados reemplazados", () => {
  const context = createLayer();
  const shown = [];
  const Effect = createStatusFxEffectClass(class { constructor(data) { Object.assign(this, data); } _displayScrollingStatus(on) { shown.push([...this.statuses, on]); } }, context.layer);
  for (const id of ["poison", "dead", "invisible", "unconscious"]) new Effect(effect(id))._displayScrollingStatus(true);
  assert.deepEqual(shown, [["unconscious", true]]);
  context.enabled = false;
  new Effect(effect("poison"))._displayScrollingStatus(false);
  assert.deepEqual(shown.at(-1), ["poison", false]);
});

test("la capa no escribe documentos, no usa sockets y conserva los diseños aprobados", () => {
  for (const file of ["status-fx.js", "status-fx-layer.js", "status-fx-registry.js", "status-fx-art.js"]) {
    assert.doesNotMatch(source(`scripts/tokens/${file}`), /\.update\(\{|setFlag|createEmbedded|deleteEmbedded|toggleStatusEffect|socket\.|setInterval|setTimeout/);
  }
  const art = source("scripts/tokens/status-fx-art.js");
  for (const fx of STATUS_FX.slice(1)) assert.match(art, new RegExp(`'${fx}'`));
  assert.match(source("scripts/core/hooks.js"), /registerDirectionalTokenHooks\(\);[^]+registerStatusFxHooks\(\)/, "su drawToken va después del direccional");
});
