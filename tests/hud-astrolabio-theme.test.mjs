// HUD Astrolabio · Fase 1 · T4 (familia por dominio canónico), T4b (override solo visual, D-03), T4c (neutral, D-05).
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import {
  ASTROLABIO_ASSET_ROOT, ASTROLABIO_THEME_OVERRIDES, ASTROLABIO_COMMON_ASSETS,
  resolveAstrolabioVisualTheme, listAstrolabioRuntimeAssetFiles
} from "../scripts/ui/hud/astrolabio/astrolabio-theme.js";

const RUNTIME_FILES = readdirSync(new URL("../assets/ui/hud/astrolabio/", import.meta.url)).sort();
const path = file => `${ASTROLABIO_ASSET_ROOT}/${file}`;
const PIECES = ["conectorIzquierdo", "marcoIzquierdo", "conectorDerecho", "marcoDerecho", "astrolabio", "soporte"];
const FILE_PREFIX = {
  conectorIzquierdo: "conector-izquierdo", marcoIzquierdo: "marco-izquierdo", conectorDerecho: "conector-derecho",
  marcoDerecho: "marco-derecho", astrolabio: "astrolabio", soporte: "soporte"
};

function expectFamily(theme, family, gem) {
  assert.equal(theme.family, family);
  for (const piece of PIECES) assert.equal(theme.assets[piece], path(`${FILE_PREFIX[piece]}-${family}.webp`), piece);
  if (gem) {
    assert.equal(theme.gem, gem);
    assert.equal(theme.assets.gema, path(`gema-${gem}.webp`));
  } else {
    assert.equal(theme.gem, null);
    assert.equal(theme.assets.gema, null);
    assert.equal(Object.hasOwn(theme.assets, "gema"), true);
  }
}

test("T4 · physical → carmesí + rubí; magical → violeta + amatista; hybrid → esmeralda + esmeralda", () => {
  assert.equal(ASTROLABIO_ASSET_ROOT, "systems/mtrol/assets/ui/hud/astrolabio");
  const physical = resolveAstrolabioVisualTheme({ classDomain: "physical" });
  expectFamily(physical, "carmesi", "rubi");
  assert.equal(physical.visualTheme, "physical");
  assert.equal(physical.dataTheme, "physical");
  expectFamily(resolveAstrolabioVisualTheme({ classDomain: "magical" }), "violeta", "amatista");
  expectFamily(resolveAstrolabioVisualTheme({ classDomain: "hybrid" }), "esmeralda", "esmeralda");
});

test("T4 · los valores de dominio coinciden con MTROL_CLASS_DOMAINS canónicos", async () => {
  const { MTROL_CLASS_DOMAINS } = await import("../scripts/actors/class-registry.js");
  for (const domain of Object.values(MTROL_CLASS_DOMAINS)) {
    assert.equal(resolveAstrolabioVisualTheme({ classDomain: domain }).visualTheme, domain);
  }
});

test("T4 · auto deriva solo del dominio canónico de clase, nunca de la acción", () => {
  const a = resolveAstrolabioVisualTheme({ classDomain: "physical", override: "auto", actionDomain: "magical" });
  const b = resolveAstrolabioVisualTheme({ classDomain: "physical", override: "auto", actionDomain: "hybrid", action: { domain: "magical" } });
  assert.deepEqual(a, b);
  expectFamily(a, "carmesi", "rubi");
});

test("T4 · todas las rutas resueltas existen en la ruta runtime; recursos comunes + temas = 37 archivos", () => {
  for (const domain of ["physical", "magical", "hybrid", "neutral"]) {
    const theme = resolveAstrolabioVisualTheme({ classDomain: domain });
    for (const value of Object.values(theme.assets).filter(Boolean)) {
      assert.ok(value.startsWith(`${ASTROLABIO_ASSET_ROOT}/`));
      assert.ok(RUNTIME_FILES.includes(value.slice(ASTROLABIO_ASSET_ROOT.length + 1)), value);
    }
  }
  for (const value of Object.values(ASTROLABIO_COMMON_ASSETS)) {
    assert.ok(RUNTIME_FILES.includes(value.slice(ASTROLABIO_ASSET_ROOT.length + 1)), value);
  }
  assert.deepEqual(listAstrolabioRuntimeAssetFiles(), RUNTIME_FILES);
});

test("T4b · override auto/physical/magical/hybrid cambia solo arte y gema; el dominio canónico queda intacto", () => {
  assert.deepEqual([...ASTROLABIO_THEME_OVERRIDES], ["auto", "physical", "magical", "hybrid"]);
  const input = Object.freeze({ classDomain: "magical", override: "physical", actions: Object.freeze([{ id: "a1", cost: 3 }]) });
  const snapshot = structuredClone(input);
  const theme = resolveAstrolabioVisualTheme(input);
  assert.deepEqual(input, snapshot);
  expectFamily(theme, "carmesi", "rubi");
  assert.equal(theme.classDomain, "magical");
  assert.equal(theme.override, "physical");
  assert.equal(theme.visualTheme, "physical");
  assert.deepEqual(Object.keys(theme).sort(), ["assets", "classDomain", "dataTheme", "family", "gem", "override", "visualTheme"]);
  const auto = resolveAstrolabioVisualTheme({ classDomain: "magical", override: "auto" });
  assert.equal(auto.classDomain, theme.classDomain);
  expectFamily(auto, "violeta", "amatista");
});

test("T4b · override inválido o ausente se trata como auto", () => {
  for (const override of [undefined, null, "", "neutral", "MAGICAL", "<b>", 3]) {
    const theme = resolveAstrolabioVisualTheme({ classDomain: "hybrid", override });
    assert.equal(theme.override, "auto");
    expectFamily(theme, "esmeralda", "esmeralda");
  }
});

test("T4c · neutral (o dominio desconocido) → piezas violeta SIN gema y data-theme neutral (no magical)", () => {
  for (const classDomain of ["neutral", undefined, null, "", "unknown", 7]) {
    const theme = resolveAstrolabioVisualTheme({ classDomain });
    expectFamily(theme, "violeta", null);
    assert.equal(theme.visualTheme, "neutral");
    assert.equal(theme.dataTheme, "neutral");
    assert.equal(theme.classDomain, "neutral");
  }
  const overridden = resolveAstrolabioVisualTheme({ classDomain: "neutral", override: "magical" });
  assert.equal(overridden.classDomain, "neutral", "el override no atribuye magical al personaje");
  assert.equal(overridden.visualTheme, "magical");
});

test("T4 · el resultado es nuevo por llamada (no comparte referencias mutables)", () => {
  const a = resolveAstrolabioVisualTheme({ classDomain: "physical" });
  const b = resolveAstrolabioVisualTheme({ classDomain: "physical" });
  assert.notEqual(a.assets, b.assets);
  a.assets.soporte = "x";
  assert.equal(b.assets.soporte, path("soporte-carmesi.webp"));
});
