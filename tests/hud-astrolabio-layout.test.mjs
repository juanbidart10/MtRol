// HUD Astrolabio · Fase 1 · T2 (geometría), T3 (colocación), T22 (sanitizado), T23 (posición legada en lectura).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ASTROLABIO_BASE_SIZE, ASTROLABIO_GEOMETRY, ASTROLABIO_SLOT_BOXES, ASTROLABIO_TAB_BOXES
} from "../scripts/ui/hud/astrolabio/astrolabio-geometry.js";
import {
  ASTROLABIO_SCALE_MIN, ASTROLABIO_SCALE_MAX, ASTROLABIO_DEFAULT_LAYOUT,
  clampAstrolabioScale, computeAstrolabioPlacement, normalizedToPx, pxToNormalized,
  computeAstrolabioDragPosition, sanitizeAstrolabioLayout, legacyPositionToAstrolabioLayout
} from "../scripts/ui/hud/astrolabio/astrolabio-placement.js";

const GEOMETRIA = JSON.parse(readFileSync(new URL("./fixtures/hud-astrolabio/geometria.json", import.meta.url), "utf8"));
const near = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) <= eps, `${actual} ≉ ${expected}`);

test("T2 · la geometría es deep-equal a geometria.json (valores y orden de pintura)", () => {
  assert.deepEqual(ASTROLABIO_BASE_SIZE, { width: 1280, height: 400 });
  assert.deepEqual(JSON.parse(JSON.stringify(ASTROLABIO_GEOMETRY)), GEOMETRIA);
  assert.deepEqual(ASTROLABIO_GEOMETRY.map(entry => entry.pieza), GEOMETRIA.map(entry => entry.pieza));
  assert.equal(ASTROLABIO_GEOMETRY.length, 28);
});

test("T2 · la geometría está congelada en profundidad", () => {
  assert.ok(Object.isFrozen(ASTROLABIO_GEOMETRY));
  for (const entry of ASTROLABIO_GEOMETRY) assert.ok(Object.isFrozen(entry));
  assert.throws(() => { "use strict"; ASTROLABIO_GEOMETRY[0].x = 1; }, TypeError);
  assert.ok(Object.isFrozen(ASTROLABIO_SLOT_BOXES) && Object.isFrozen(ASTROLABIO_TAB_BOXES));
});

test("T2 · 10 ranuras 80×80 en y 151 y x 119…431 / 770…1082; pestañas 345/529/755", () => {
  assert.deepEqual(ASTROLABIO_SLOT_BOXES.map(box => box.x), [119, 197, 275, 353, 431, 770, 848, 926, 1004, 1082]);
  for (const box of ASTROLABIO_SLOT_BOXES) assert.deepEqual([box.y, box.w, box.h], [151, 80, 80]);
  assert.deepEqual(ASTROLABIO_TAB_BOXES.map(box => [box.x, box.y, box.w, box.h]), [[345, 301, 184, 50], [529, 301, 226, 50], [755, 301, 180, 50]]);
  const order = ASTROLABIO_GEOMETRY.map(entry => entry.pieza);
  assert.ok(order.indexOf("gema-amatista") > order.lastIndexOf("tab "), "la gema se pinta después de las pestañas");
  assert.ok(order.indexOf("gema-amatista") > order.indexOf("soporte-violeta"));
});

test("T3 · escala de preferencia limitada a [0,5; 1,3]; inválida → 1", () => {
  assert.equal(ASTROLABIO_SCALE_MIN, 0.5);
  assert.equal(ASTROLABIO_SCALE_MAX, 1.3);
  assert.equal(clampAstrolabioScale(0.1), 0.5);
  assert.equal(clampAstrolabioScale(2), 1.3);
  assert.equal(clampAstrolabioScale(0.8), 0.8);
  for (const bad of [NaN, undefined, null, "1.2", Infinity]) assert.equal(clampAstrolabioScale(bad), 1);
});

test("T3 · 1920×1080: escala 1,3 entra; origen superior izquierdo; x,y normalizados", () => {
  const p = computeAstrolabioPlacement({ viewport: { width: 1920, height: 1080 }, scale: 1.3, x: 0.5, y: 1 });
  near(p.scale, 1.3);
  near(p.width, 1280 * 1.3);
  near(p.height, 400 * 1.3);
  near(p.left, (1920 - 1664) * 0.5);
  near(p.top, 1080 - 520);
  assert.equal(p.transformOrigin, "top left");
  const q = computeAstrolabioPlacement({ viewport: { width: 1920, height: 1080 }, scale: 0.5, x: 0, y: 0 });
  near(q.scale, 0.5);
  assert.deepEqual([q.left, q.top], [0, 0]);
});

test("T3 · 1366×768: la escala se limita al espacio disponible (mismo cálculo que place())", () => {
  const p = computeAstrolabioPlacement({ viewport: { width: 1366, height: 768 }, scale: 1.3, x: 0.5, y: 0.88 });
  near(p.scale, Math.min((1366 - 8) / 1280, 768 / 400, 1 * 1.3));
  assert.ok(p.left >= 0 && p.left + p.width <= 1366);
  assert.ok(p.top >= 0 && p.top + p.height <= 768);
  const s100 = computeAstrolabioPlacement({ viewport: { width: 1366, height: 768 }, scale: 1, x: 0.5, y: 0.5 });
  near(s100.scale, 1);
});

test("T3 · ventana reducida: el HUD no desborda y la escala baja por el ancho", () => {
  const p = computeAstrolabioPlacement({ viewport: { width: 800, height: 600 }, scale: 1, x: 1, y: 1 });
  near(p.scale, Math.min(792 / 1280, 600 / 400, (800 / 1280) * 1));
  assert.ok(p.left + p.width <= 800 + 1e-9);
  assert.ok(p.top + p.height <= 600 + 1e-9);
});

test("T3 · insets (barras de Foundry) reducen el alto disponible y desplazan top", () => {
  const p = computeAstrolabioPlacement({ viewport: { width: 1920, height: 1080 }, insets: { top: 40, bottom: 60 }, scale: 1, x: 0, y: 0 });
  near(p.top, 40);
  const q = computeAstrolabioPlacement({ viewport: { width: 1920, height: 1080 }, insets: { top: 40, bottom: 60 }, scale: 1, x: 0, y: 1 });
  near(q.top + q.height, 1080 - 60);
});

test("T3 · x,y fuera de [0,1] o inválidos se limitan; sin espacio libre → centrado", () => {
  const p = computeAstrolabioPlacement({ viewport: { width: 1920, height: 1080 }, scale: 1, x: 5, y: -3 });
  near(p.x, 1); near(p.y, 0);
  const n = computeAstrolabioPlacement({ viewport: { width: 1920, height: 1080 }, scale: 1, x: NaN, y: undefined });
  near(n.x, ASTROLABIO_DEFAULT_LAYOUT.x); near(n.y, ASTROLABIO_DEFAULT_LAYOUT.y);
  // Ancho exacto: espacio libre horizontal 0 → centrado aunque x pida el borde.
  const tight = computeAstrolabioPlacement({ viewport: { width: 1288, height: 400 }, scale: 1, x: 1, y: 1 });
  near(tight.scale, 1);
  near(tight.freeY, 0);
  near(tight.top, 0);
  assert.equal(pxToNormalized(0.5, 0.9), 0.5);
  assert.equal(normalizedToPx(1, 0.9), 0.45);
});

test("T3 · conversión normalizado ↔ px con clamp e ida y vuelta", () => {
  assert.equal(normalizedToPx(0.25, 400), 100);
  assert.equal(normalizedToPx(2, 400), 400);
  assert.equal(normalizedToPx(-1, 400), 0);
  assert.equal(pxToNormalized(100, 400), 0.25);
  assert.equal(pxToNormalized(900, 400), 1);
  assert.equal(pxToNormalized(-50, 400), 0);
  assert.equal(pxToNormalized(NaN, 400), 0.5);
  for (const n of [0, 0.1, 0.5, 0.88, 1]) near(pxToNormalized(normalizedToPx(n, 640), 640), n);
});

test("T3 · arrastre: mismo cálculo que la maqueta, con clamp y sin espacio → 0,5", () => {
  const start = { clientX: 100, clientY: 100, x: 0.5, y: 0.5 };
  assert.deepEqual(computeAstrolabioDragPosition({ start, pointer: { clientX: 200, clientY: 50 }, free: { x: 400, y: 200 } }), { x: 0.75, y: 0.25 });
  assert.deepEqual(computeAstrolabioDragPosition({ start, pointer: { clientX: 9999, clientY: -9999 }, free: { x: 400, y: 200 } }), { x: 1, y: 0 });
  assert.deepEqual(computeAstrolabioDragPosition({ start, pointer: { clientX: 200, clientY: 200 }, free: { x: 0, y: 1 } }), { x: 0.5, y: 0.5 });
});

test("T3 · las funciones de colocación no mutan sus entradas", () => {
  const input = { viewport: { width: 1366, height: 768 }, insets: { top: 4, bottom: 5 }, scale: 3, x: 9, y: -1 };
  const snapshot = structuredClone(input);
  computeAstrolabioPlacement(input);
  assert.deepEqual(input, snapshot);
});

test("T22 · sanitizado de layout: NaN/negativos/>1 → clamp o default; scale fuera de rango → clamp; corrupto → fallback", () => {
  assert.deepEqual(ASTROLABIO_DEFAULT_LAYOUT, { x: 0.5, y: 0.88, scale: 1, lock: false });
  assert.ok(Object.isFrozen(ASTROLABIO_DEFAULT_LAYOUT));
  assert.deepEqual(sanitizeAstrolabioLayout({ x: -2, y: 7, scale: 9, lock: true }), { x: 0, y: 1, scale: 1.3, lock: true });
  assert.deepEqual(sanitizeAstrolabioLayout({ x: NaN, y: "0.2", scale: 0.1, lock: "yes" }), { x: 0.5, y: 0.88, scale: 0.5, lock: false });
  for (const corrupt of [null, undefined, 42, "x", [], [0.1, 0.2]]) {
    assert.deepEqual(sanitizeAstrolabioLayout(corrupt), { ...ASTROLABIO_DEFAULT_LAYOUT });
  }
  const raw = { x: 0.3, y: 0.4, scale: 1.1, lock: false, extra: "<script>" };
  const out = sanitizeAstrolabioLayout(raw);
  assert.deepEqual(out, { x: 0.3, y: 0.4, scale: 1.1, lock: false });
  assert.notEqual(out, raw);
  assert.equal(raw.extra, "<script>");
});

test("T23 · posición legada {left,top} px → normalizado en lectura, sin mutar la entrada", () => {
  const legacy = Object.freeze({ left: 320, top: 340 });
  const viewport = { width: 1920, height: 1080 };
  const layout = legacyPositionToAstrolabioLayout(legacy, { viewport });
  // Escala 1: libre x = 640, libre y = 680.
  near(layout.x, 0.5);
  near(layout.y, 0.5);
  assert.equal(layout.scale, 1);
  assert.equal(layout.lock, false);
  const clamped = legacyPositionToAstrolabioLayout({ left: -10, top: 99999 }, { viewport });
  assert.deepEqual([clamped.x, clamped.y], [0, 1]);
  for (const bad of [null, undefined, {}, { left: "a", top: 1 }, { left: NaN, top: NaN }]) {
    assert.equal(legacyPositionToAstrolabioLayout(bad, { viewport }), null);
  }
});

// ── AST-F1-03 (QA de implementación #26): la escala solo baja si es imprescindible para caber; sin invadir insets ──
test("AST-F1-03 · DEFECTO: con espacio para 640×200 la escala pedida ≥ 0,5 se conserva (no se multiplica por ancho/1280)", () => {
  const exact = computeAstrolabioPlacement({ viewport: { width: 648, height: 200 }, scale: 0.5, x: 0.5, y: 0.5 });
  near(exact.scale, 0.5);
  const mid = computeAstrolabioPlacement({ viewport: { width: 1000, height: 700 }, scale: 0.5 });
  near(mid.scale, 0.5);
  for (const width of [648, 800, 1000, 1279, 1366]) {
    for (const height of [200, 400, 768]) {
      for (const scale of [0.5, 0.7, 1, 1.3]) {
        const p = computeAstrolabioPlacement({ viewport: { width, height }, scale });
        const fit = Math.min((width - 8) / 1280, height / 400);
        assert.ok(Math.abs(p.scale - Math.min(scale, fit)) <= 1e-9, `${width}×${height} @${scale}: ${p.scale}`);
        assert.ok(p.scale >= 0.5 - 1e-9, `${width}×${height} @${scale}: ${p.scale}`);
      }
    }
  }
});

test("AST-F1-03 · DEFECTO: altura útil < 100 no inventa espacio; el HUD queda dentro de los insets reales", () => {
  const p = computeAstrolabioPlacement({ viewport: { width: 1920, height: 90 }, insets: { top: 40, bottom: 30 }, scale: 1, x: 0.5, y: 1 });
  near(p.scale, 20 / 400);
  assert.ok(p.top >= 40 - 1e-9, `top ${p.top} invade el inset superior`);
  assert.ok(p.top + p.height <= 60 + 1e-9, `bottom ${p.top + p.height} invade el inset inferior`);
  assert.equal(p.belowMinimum, true, "diagnóstico observable: no entra a escala mínima");
  const none = computeAstrolabioPlacement({ viewport: { width: 1920, height: 50 }, insets: { top: 30, bottom: 30 }, scale: 1 });
  near(none.scale, 0);
  assert.ok(none.top >= 30 - 1e-9 && none.top + none.height <= 20 + 30 + 1e-9);
  assert.equal(computeAstrolabioPlacement({ viewport: { width: 1920, height: 1080 }, scale: 1 }).belowMinimum, false);
});

// ── B-R2-02 (QA doble gate R2): margen horizontal flexible; 640 × 200 físicamente → escala 0,5 ──
test("B-R2-02 · DEFECTO: 640, 647 y 648 px de ancho con alto ≥ 200 → escala 0,5 sin desbordar ni invadir insets", () => {
  for (const width of [640, 647, 648]) {
    for (const scale of [0.5, 1, 1.3]) {
      const p = computeAstrolabioPlacement({ viewport: { width, height: 260 }, insets: { top: 30, bottom: 30 }, scale, x: 1, y: 1 });
      assert.ok(Math.abs(p.scale - 0.5) <= 1e-9, `${width} @${scale}: ${p.scale}`);
      assert.ok(p.left >= 0 && p.left + p.width <= width + 1e-9, `${width}: desborda en x`);
      assert.ok(p.top >= 30 - 1e-9 && p.top + p.height <= 230 + 1e-9, `${width}: invade insets`);
      assert.equal(p.belowMinimum, false);
    }
  }
});

test("B-R2-02 · por debajo de 640 px la escala baja solo lo imprescindible (ancho completo, sin margen)", () => {
  const p = computeAstrolabioPlacement({ viewport: { width: 600, height: 400 }, scale: 1 });
  near(p.scale, 600 / 1280);
  assert.ok(p.width <= 600 + 1e-9);
  assert.equal(p.belowMinimum, true);
  const roomy = computeAstrolabioPlacement({ viewport: { width: 1000, height: 400 }, scale: 1 });
  near(roomy.scale, 992 / 1280, 1e-9);
});
