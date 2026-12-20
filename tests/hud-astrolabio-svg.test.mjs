// HUD Astrolabio · Fase 1 · T7 (ids SVG únicos por instancia y referencias internas reescritas).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { instantiateAstrolabioSvg, astrolabioSvgSuffix } from "../scripts/ui/hud/astrolabio/astrolabio-svg.js";

const DIR = new URL("../assets/ui/hud/astrolabio/", import.meta.url);
const read = name => readFileSync(new URL(name, DIR), "utf8");
const ids = text => [...text.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
const refs = text => [
  ...[...text.matchAll(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g)].map(match => match[1]),
  ...[...text.matchAll(/href="#([^"]+)"/g)].map(match => match[1])
];

test("T7 · dos instancias de barra-hp, barra-mp y enfriamiento → ningún id repetido; referencias a su propia instancia", () => {
  const sources = ["barra-hp.svg", "barra-hp.svg", "barra-mp.svg", "barra-mp.svg", "enfriamiento.svg", "enfriamiento.svg"];
  const instances = sources.map((name, n) => instantiateAstrolabioSvg(read(name), astrolabioSvgSuffix("app-7", n)));
  const all = instances.flatMap(ids);
  assert.equal(new Set(all).size, all.length, "ids repetidos entre instancias");
  assert.equal(all.length, 8);
  instances.forEach((text, n) => {
    const own = new Set(ids(text));
    for (const ref of refs(text)) assert.ok(own.has(ref), `instancia ${n}: url(#${ref}) no apunta a un id propio`);
    for (const id of own) assert.ok(id.endsWith(`-${astrolabioSvgSuffix("app-7", n)}`), id);
  });
});

test("T7 · cada SVG del paquete conserva su marcado salvo ids/referencias", () => {
  for (const name of readdirSync(DIR).filter(file => file.endsWith(".svg"))) {
    const source = read(name);
    const out = instantiateAstrolabioSvg(source, "x1");
    const strip = text => text.replace(/\bid="[^"]+"/g, "id").replace(/url\(\s*['"]?#[^'")\s]+['"]?\s*\)/g, "url").replace(/href="#[^"]+"/g, "href");
    assert.equal(strip(out), strip(source), name);
    assert.equal(ids(out).length, ids(source).length, name);
    for (const ref of refs(out)) assert.ok(ids(out).includes(ref), `${name}: ${ref}`);
  }
});

test("T7 · reescribe url(#x), url('#x'), href=\"#x\" y xlink:href=\"#x\"; no toca referencias externas a ids ajenos", () => {
  const svg = '<svg><defs><linearGradient id="g"/><path id="p"/></defs><rect fill="url(#g)" stroke="url(\'#g\')"/><use href="#p"/><use xlink:href="#p"/><rect fill="url(#otro)"/></svg>';
  const out = instantiateAstrolabioSvg(svg, "s9");
  assert.equal(out, '<svg><defs><linearGradient id="g-s9"/><path id="p-s9"/></defs><rect fill="url(#g-s9)" stroke="url(\'#g-s9\')"/><use href="#p-s9"/><use xlink:href="#p-s9"/><rect fill="url(#otro)"/></svg>');
});

test("T7 · ids con caracteres especiales de regex se tratan literalmente", () => {
  const out = instantiateAstrolabioSvg('<svg><g id="a.b"/><g id="aXb"/><r fill="url(#a.b)"/><r fill="url(#aXb)"/></svg>', "k");
  assert.equal(out, '<svg><g id="a.b-k"/><g id="aXb-k"/><r fill="url(#a.b-k)"/><r fill="url(#aXb-k)"/></svg>');
});

test("T7 · el sufijo es solo [A-Za-z0-9_-]; texto arbitrario no se interpola como marcado", () => {
  // Q-A9/T7b: el saneado es inyectivo (cada carácter fuera de [A-Za-z0-9-], incluido "_", se codifica `_<hex>_`).
  assert.equal(astrolabioSvgSuffix("app<script>", 2), "app_3c_script_3e_-2");
  assert.equal(astrolabioSvgSuffix('"onload="x', 0), "_22_onload_3d__22_x-0");
  assert.throws(() => instantiateAstrolabioSvg("<svg/>", '"><script>'), TypeError);
  assert.throws(() => instantiateAstrolabioSvg("<svg/>", ""), TypeError);
  assert.throws(() => instantiateAstrolabioSvg(null, "ok"), TypeError);
  assert.throws(() => astrolabioSvgSuffix("app", -1), TypeError);
  assert.throws(() => astrolabioSvgSuffix("app", 1.5), TypeError);
});

test("T7 · determinista: mismo texto y sufijo → mismo resultado; sin estado entre llamadas", () => {
  const source = read("barra-hp.svg");
  assert.equal(instantiateAstrolabioSvg(source, "a"), instantiateAstrolabioSvg(source, "a"));
  assert.notEqual(instantiateAstrolabioSvg(source, "a"), instantiateAstrolabioSvg(source, "b"));
});

// ── Q-A9: unicidad entre aplicaciones, ranuras y rerender (Fase 1, nivel puro) ──────────────────────────
import * as svgModule from "../scripts/ui/hud/astrolabio/astrolabio-svg.js";

test("T7b · DEFECTO: appIds distintos no pueden colisionar tras el saneado (sufijo inyectivo)", () => {
  const pairs = [["app.1", "app_1"], ["a<b", "a>b"], ["hud 1", "hud_1"], ["x_y", "x.y"]];
  for (const [a, b] of pairs) {
    assert.notEqual(astrolabioSvgSuffix(a, 0), astrolabioSvgSuffix(b, 0), `${a} vs ${b}`);
    assert.match(astrolabioSvgSuffix(a, 0), /^[A-Za-z0-9_-]+$/);
  }
});

test("T7c · dos HUD simultáneos × 10 ranuras × 2 rerenders → todos los ids únicos; referencias solo a la propia instancia", () => {
  assert.equal(typeof svgModule.astrolabioSvgInstanceSuffix, "function", "AUSENCIA: falta astrolabioSvgInstanceSuffix");
  const sources = ["enfriamiento.svg", "barra-hp.svg"].map(read);
  const all = [];
  const byRender = {};
  for (const appId of ["mtrol-action-hud", "mtrol-action-hud.1"]) {
    for (const render of [0, 1]) {
      for (let slot = 0; slot < 10; slot += 1) {
        const suffix = svgModule.astrolabioSvgInstanceSuffix({ appId, render, slot });
        assert.match(suffix, /^[A-Za-z0-9_-]+$/);
        for (const source of sources) {
          const text = instantiateAstrolabioSvg(source, suffix);
          const own = ids(text);
          all.push(...own);
          (byRender[`${appId}|${render}`] ??= []).push(...own);
          for (const ref of refs(text)) assert.ok(own.includes(ref), `${suffix}: url(#${ref}) apunta fuera de su instancia`);
        }
      }
    }
  }
  assert.equal(new Set(all).size, all.length, "ids repetidos entre apps/ranuras/rerenders");
  const first = byRender["mtrol-action-hud|0"];
  const second = new Set(byRender["mtrol-action-hud|1"]);
  for (const id of first) assert.equal(second.has(id), false, `el rerender reutiliza ${id} de la instancia anterior`);
});

test("T7c · sufijo de instancia distinto del sufijo simple para cualquier combinación (sin colisión cruzada)", () => {
  assert.equal(typeof svgModule.astrolabioSvgInstanceSuffix, "function", "AUSENCIA: falta astrolabioSvgInstanceSuffix");
  const seen = [];
  for (const appId of ["a", "a-1", "a-r1", "a-r1-s2", "a_1"]) {
    for (let n = 0; n < 4; n += 1) {
      seen.push(astrolabioSvgSuffix(appId, n));
      for (let slot = 0; slot < 4; slot += 1) seen.push(svgModule.astrolabioSvgInstanceSuffix({ appId, render: n, slot }));
    }
  }
  assert.equal(new Set(seen).size, seen.length);
  for (const bad of [{ render: -1, slot: 0 }, { render: 0, slot: 1.5 }, { render: "0", slot: 0 }]) {
    assert.throws(() => svgModule.astrolabioSvgInstanceSuffix({ appId: "a", ...bad }), TypeError);
  }
});

// ── B-R2-01 (QA doble gate R2): appId obligatorio, índices enteros seguros, sin colisión con ids reales ──
test("B-R2-01 · DEFECTO: appId vacío o ausente se rechaza (antes caía en un prefijo compartido 'astrolabio')", () => {
  for (const appId of [undefined, null, ""]) {
    assert.throws(() => astrolabioSvgSuffix(appId, 0), TypeError, String(appId));
    assert.throws(() => svgModule.astrolabioSvgInstanceSuffix({ appId, render: 0, slot: 0 }), TypeError, String(appId));
  }
});

test("B-R2-01 · DEFECTO: índices deben ser enteros seguros", () => {
  for (const n of [Number.MAX_SAFE_INTEGER + 1, 2 ** 60, -0.5, NaN]) {
    assert.throws(() => astrolabioSvgSuffix("app", n), TypeError, String(n));
    assert.throws(() => svgModule.astrolabioSvgInstanceSuffix({ appId: "app", render: n, slot: 0 }), TypeError, String(n));
    assert.throws(() => svgModule.astrolabioSvgInstanceSuffix({ appId: "app", render: 0, slot: n }), TypeError, String(n));
  }
  assert.match(astrolabioSvgSuffix("app", Number.MAX_SAFE_INTEGER), /-9007199254740991$/);
});

test("B-R2-01 · DEFECTO: un id renombrado nunca coincide con un id real del mismo SVG (rechazo explícito)", () => {
  const suffix = svgModule.astrolabioSvgInstanceSuffix({ appId: "hud", render: 0, slot: 1 });
  const svg = `<svg><g id="g"/><g id="g-${suffix}"/><r fill="url(#g)"/></svg>`;
  assert.throws(() => instantiateAstrolabioSvg(svg, suffix), error => error instanceof TypeError && /colisi/i.test(error.message));
  // Con ids reales sin colisión, cada id renombrado queda en el espacio reservado del sufijo.
  const ok = instantiateAstrolabioSvg('<svg><g id="g"/><g id="mtrol-action-hud"/></svg>', suffix);
  for (const id of ids(ok)) assert.ok(id.endsWith(`-${suffix}`) && id !== "mtrol-action-hud", id);
});

test("B-R2-01 · T7c ampliado: 3 apps × 3 rerenders × 10 ranuras × todos los SVG del paquete → ids únicos y distintos de los ids reales", () => {
  const names = readdirSync(DIR).filter(file => file.endsWith(".svg"));
  const realIds = names.flatMap(name => ids(read(name)));
  const all = [];
  for (const appId of ["mtrol-action-hud", "mtrol-action-hud.1", "mtrol_action_hud"]) {
    for (let render = 0; render < 3; render += 1) {
      for (let slot = 0; slot < 10; slot += 1) {
        const suffix = svgModule.astrolabioSvgInstanceSuffix({ appId, render, slot });
        for (const name of names) all.push(...ids(instantiateAstrolabioSvg(read(name), suffix)));
      }
    }
  }
  assert.equal(new Set(all).size, all.length);
  for (const id of all) assert.equal(realIds.includes(id), false, id);
});
