import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hojaRule, readHojaCss } from "./helpers/hoja-css.mjs";

import {
  buildCompetenceLevelDisplay,
  MTROL_COMPETENCE_LEVEL_CAP
} from "../scripts/items/competencia-presentation.js";

const template = await readFile(
  new URL("../templates/actors/personaje-sheet.html", import.meta.url),
  "utf8"
);
const css = await readHojaCss();
const sheet = await readFile(
  new URL("../scripts/sheets/actors/personaje-sheet.js", import.meta.url),
  "utf8"
);
const imageController = await readFile(
  new URL("../scripts/sheets/actors/personaje-image-controller.js", import.meta.url),
  "utf8"
);
const sheetViewModel = await readFile(
  new URL("../scripts/sheets/actors/personaje-sheet-view-model.js", import.meta.url),
  "utf8"
);
const frame = await readFile(
  new URL("../assets/ui/competencias/competencia-frame.png", import.meta.url)
);
const competenceTab = template.match(
  /<div class="tab mtrol-tab-competencias"[\s\S]*?<!-- INVENTARIO -->/
)?.[0] ?? "";

test("nivel visual siempre expone cinco posiciones y clampa 0–5", () => {
  assert.equal(MTROL_COMPETENCE_LEVEL_CAP, 5);

  for (const [input, expected] of [[0, 0], [1, 1], [3, 3], [5, 5], [9, 5], [-2, 0]]) {
    const display = buildCompetenceLevelDisplay(input);
    assert.equal(display.value, expected);
    assert.equal(display.markers.length, 5);
    assert.equal(display.markers.filter(marker => marker.active).length, expected);
    assert.deepEqual(display.markers.map(marker => marker.position), [1, 2, 3, 4, 5]);
  }
});

test("template conserva cards y respeta la jerarquía visual acordada", () => {
  const row = competenceTab.match(
    /<article class="mt-marco mt-competencia mt-comp[\s\S]*?<\/article>/
  )?.[0] ?? "";
  const order = [
    "mt-medallon",
    "mt-info",
    "mt-admin",
    "mt-nivel-comp",
    "mt-acciones"
  ].map(selector => row.indexOf(selector));
  assert.ok(order.every(index => index >= 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(competenceTab, /mtrol-prepare-turn[\s\S]*?{{#if esGM}}[\s\S]*?mtrol-preparation-adjust/);
  assert.doesNotMatch(competenceTab, /cooldown|STACK|CD 0/i);
});

test("la fila muestra el próximo costo calculado por el mismo view-model del engine", () => {
  assert.match(competenceTab, /aria-label="Próximo costo de MP: \{\{this\.mtrolMpCost\}\}"[\s\S]*?MP \{\{this\.mtrolMpCost\}\}/);
  assert.match(sheetViewModel, /mtrolMpCost:\s*mpCost\.costoTotal/);
});

test("marco e imagen usan capas independientes sin persistir el overlay", () => {
  assert.match(competenceTab, /src="{{this\.imgSeguro}}"/);
  assert.match(competenceTab, /marcos\/mt-frame-icon-circle\.svg/);
  assert.match(hojaRule(css, ".mt-medallon img:first-child"), /border-radius:50%;object-fit:cover/);
  assert.match(hojaRule(css, ".mt-medallon img"), /position:absolute;inset:0/);
  assert.doesNotMatch(sheet, /item\.update\(\{[^}]*(?:competencia-frame|mt-frame)/);
});

test("asset final conserva dimensiones fuente y transparencia", () => {
  assert.equal(frame.subarray(1, 4).toString("ascii"), "PNG");
  assert.equal(frame.readUInt32BE(16), 1290);
  assert.equal(frame.readUInt32BE(20), 1219);
  assert.ok([4, 6].includes(frame[25]), "el marco debe conservar canal alpha");

});

test("Competencias y Combate comparten el botón principal", () => {
  const combatTab = template.match(/<!-- COMBATE -->[\s\S]*?<!-- COMPETENCIAS -->/)?.[0] ?? "";

  assert.match(competenceTab, /class="mt-principal mtrol-action-execute competencia-roll"/);
  assert.match(combatTab, /class="mt-principal mtrol-action-execute competencia-roll"/);
  assert.match(competenceTab, /class="mt-principal mt-plata mtrol-dharma-prepare"/);
  for (const state of ["", ":hover", ":active", ":disabled"]) assert.ok(hojaRule(css, `.mt-principal${state}`), state);
});

test("edición de imagen y administración permanecen dentro de permisos GM", () => {
  assert.match(competenceTab, /{{#if \.\.\/esGM}}[\s\S]*?competencia-image-edit/);
  assert.match(competenceTab, /{{#if \.\.\/esGM}}[\s\S]*?competencia-down[\s\S]*?competencia-up/);
  assert.match(competenceTab, /{{#if \.\.\/esGM}}\s*<div class="mt-admin">[\s\S]*?item-edit[\s\S]*?item-delete/);
  assert.match(sheet, /_onChangeCompetenciaImage[\s\S]*?if \(!game\.user\.isGM\)/);
  assert.match(sheet, /new foundry\.applications\.apps\.FilePicker\.implementation\([\s\S]*?document: item/);
  assert.match(imageController, /await item\.update\(\{ img: selectedPath \}\)/);
  assert.match(sheet, /item\.type === "competencia" && !game\.user\.isGM/);
});

test("layout rectangular responde en amplio, medio y reducido", () => {
  assert.match(hojaRule(css, ".mt-comp"), /grid-template-columns:265px 1\.4px minmax\(0,1fr\) 1\.4px 320px 1\.4px 296px/);
  assert.match(hojaRule(css, ".mt-medallon"), /width:168px;height:168px/);
  assert.match(hojaRule(css, ".mt-comp", "max-width:940px"), /grid-template-columns:230px 1\.4px minmax\(0,1fr\) 270px/);
  assert.match(hojaRule(css, ".mt-comp", "max-width:760px"), /grid-template-columns:minmax\(0,1fr\)/);
  assert.doesNotMatch(hojaRule(css, ".mt-comp"), /aspect-ratio:/);
  assert.doesNotMatch(css, /transform:\s*scale\(/);
});
