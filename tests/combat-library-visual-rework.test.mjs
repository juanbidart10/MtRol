import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hojaRule, readHojaCss } from "./helpers/hoja-css.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildCombatLibraryViewModel,
  classifyCombatActionNature,
  prepareCombatLibraryAction
} from "../scripts/combat/combat-library-view-model.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const template = await readFile(
  resolve(projectRoot, "templates/actors/personaje-sheet.html"),
  "utf8"
);
const css = await readHojaCss();
const sheetSource = await readFile(
  resolve(projectRoot, "scripts/sheets/actors/personaje-sheet.js"),
  "utf8"
);
const sheetViewModelSource = await readFile(
  resolve(projectRoot, "scripts/sheets/actors/personaje-sheet-view-model.js"),
  "utf8"
);

function action(id, {
  categoria = "combate",
  damageType = null,
  mp = 0,
  cooldown = 0,
  stackable = false,
  stack = 0
} = {}) {
  return {
    id,
    name: `Acción ${id}`,
    system: { categoria, damageType, cooldown },
    mtrolMpCost: mp,
    mtrolMpStackable: stackable,
    mtrolMpStack: stack
  };
}

test("la naturaleza usa damageType explícito y categoría hechizo sin inferir por nombre", () => {
  assert.equal(classifyCombatActionNature(action("spell", { categoria: "hechizo" })), "magical");
  assert.equal(classifyCombatActionNature(action("magic-damage", { damageType: "magical" })), "magical");
  assert.equal(classifyCombatActionNature(action("physical-spell", {
    categoria: "hechizo",
    damageType: "physical"
  })), "physical");
  assert.equal(classifyCombatActionNature({
    name: "Tormenta Arcana",
    system: { categoria: "combate" }
  }), "physical");
});

test("presentación omite MP/CD sin significado y expone stack autoritativo incluso en cero", () => {
  const quiet = prepareCombatLibraryAction(action("quiet"));
  assert.equal(quiet.mtrolShowMeta, false);
  assert.equal(quiet.mtrolShowMp, false);
  assert.equal(quiet.mtrolShowCooldown, false);
  assert.equal(quiet.mtrolShowStack, false);

  const mechanical = prepareCombatLibraryAction(action("mechanical", {
    mp: 3,
    cooldown: 2,
    stackable: true,
    stack: 0
  }));
  assert.equal(mechanical.mtrolShowMeta, true);
  assert.equal(mechanical.mtrolMpCost, 3);
  assert.equal(mechanical.mtrolCooldown, 2);
  assert.equal(mechanical.mtrolShowStack, true);
  assert.equal(mechanical.mtrolStack, 0);
});

test("ViewModel conserva naturaleza mecánica y expone una colección visual unificada", () => {
  const actions = Array.from({ length: 18 }, (_value, index) => action(
    String(index),
    { categoria: index % 3 === 0 ? "hechizo" : "combate" }
  ));
  const view = buildCombatLibraryViewModel(actions);

  assert.equal(view.groups.length, 2);
  assert.equal(view.magicalActions.length, 6);
  assert.equal(view.physicalActions.length, 12);
  assert.equal(view.actions.length, 18);
  assert.deepEqual(view.actions.map(entry => entry.id), actions.map(entry => entry.id));
  assert.deepEqual(view.groups.map(group => group.label), ["MÁGICAS", "FÍSICAS"]);
  assert.equal(view.empty, false);

  const physicalOnly = buildCombatLibraryViewModel([action("one")]);
  assert.deepEqual(physicalOnly.groups.map(group => group.id), ["physical"]);
  assert.equal(buildCombatLibraryViewModel([]).empty, true);
});

test("template usa cartas ilustradas, navegación textual y barra administrativa GM", () => {
  const combatTab = template.match(/<!-- COMBATE -->[\s\S]*?<!-- COMPETENCIAS -->/)?.[0] ?? "";
  const navigation = template.match(/<nav class="[^"]*\bsheet-tabs\b[\s\S]*?<\/nav>/)?.[0] ?? "";
  const card = combatTab.match(/<article class="mt-carta mtrol-item"[\s\S]*?<\/article>/)?.[0] ?? "";

  assert.equal((navigation.match(/<a class="item [^"]*" data-tab=/g) ?? []).length, 5);
  assert.doesNotMatch(navigation, /<img|mtrol-tab-icon/);
  assert.match(combatTab, /{{#each combatLibrary\.actions}}/);
  assert.doesNotMatch(combatTab, /mtrol-combat-group|MÁGICAS|FÍSICAS/);
  assert.match(card, /src="{{this\.mtrolBanner}}"/);
  assert.match(card, /<h3>{{this\.name}}<\/h3>/);
  assert.match(card, /<span>EJECUTAR<\/span>/);
  assert.match(card, />Quemar Dharma<\/span>/);
  assert.match(card, /MP {{this\.mtrolMpCost}}[\s\S]*?CD {{this\.mtrolCooldown}}[\s\S]*?STACK {{this\.mtrolStack}}/);
  assert.doesNotMatch(combatTab, />Combate<\/h2>|Ver detalle/);
  assert.match(combatTab, /{{#if esGM}}\s*<details class="mt-gm mt-borde-oro" data-mtrol-disclosure="gm-combate">[\s\S]*?barra de combate/);
});

test("CSS conserva proporciones y distribuye fluidamente las cartas", () => {
  assert.match(hojaRule(css, ".mt-cartas"), /grid-template-columns:repeat\(auto-fill,minmax\(262px,1fr\)\)/);
  assert.match(hojaRule(css, ".mt-cartas", "max-width:940px"), /padding-inline:6px/);
  assert.match(hojaRule(css, ".mt-carta"), /height:391px/);
  assert.match(hojaRule(css, ".mt-carta>img"), /object-fit:cover/);
  assert.match(hojaRule(css, ".mt-carta::after"), /mt-frame-combat\.svg[\s\S]*pointer-events:none/);
  assert.doesNotMatch(css, /transform:\s*scale\(/);
});

test("botones usan los marcos aprobados y Dharma reacciona al estado efímero real", () => {
  assert.match(hojaRule(css, ".mt-principal"), /mt-button-main\.svg/);
  assert.match(hojaRule(css, ".mt-btn.mt-combate"), /mt-button-combat\.svg/);
  assert.match(hojaRule(css, ".mt-btn[aria-pressed=true]::before"), /--mt-texture-burgundy/);
  assert.match(sheetSource, /control\.dataset\.mtrolDharmaPrepared = context \? "true" : "false"/);
  assert.match(sheetSource, /button\?\.setAttribute\?\.\("aria-pressed", context \? "true" : "false"\)/);
  assert.match(sheetSource, /isCombatAction[\s\S]*?"Quemar Dharma"/);
});

test("assets finales conservan PNG RGBA y dimensiones fuente", async () => {
  const expected = new Map([
    ["combat-card-frame.png", [910, 1464]],
    ["combat-dharma-inactive.png", [900, 226]],
    ["combat-execute-normal.png", [900, 226]],
    ["combat-execute-hover.png", [900, 226]],
    ["combat-execute-active.png", [900, 226]]
  ]);

  for (const [name, [width, height]] of expected) {
    const png = await readFile(resolve(projectRoot, "assets/ui/combat", name));
    assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
    assert.ok([4, 6].includes(png[25]), `${name} debe conservar canal alpha`);
  }
});

test("PersonajeSheet reutiliza coste/stack existentes y navegación ocupa cinco columnas", () => {
  assert.match(sheetViewModelSource, /const mpCost = calcularConsumoMP\(actor, item\)/);
  assert.match(sheetViewModelSource, /mtrolMpStackable:\s*mpCost\.stackea === true/);
  assert.match(sheetViewModelSource, /mtrolMpStack:\s*mpCost\.stackAnterior/);
  assert.match(sheetSource, /context\.combatLibrary = buildCombatLibraryViewModel/);
  assert.doesNotMatch(sheetSource, /maxActions/);
  assert.match(hojaRule(css, ".mt-pestanas"), /grid-template-columns:(?:[\d.]+fr ?){5};/);
});
