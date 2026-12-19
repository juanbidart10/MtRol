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
  assert.equal(astrolabioSvgSuffix("app<script>", 2), "app_script_-2");
  assert.equal(astrolabioSvgSuffix('"onload="x', 0), "_onload__x-0");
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
