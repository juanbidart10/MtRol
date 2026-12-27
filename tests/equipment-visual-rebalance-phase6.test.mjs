import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hojaRule, readHojaCss } from "./helpers/hoja-css.mjs";
import {
  MTROL_EQUIPMENT_LEFT_SLOTS,
  MTROL_EQUIPMENT_RIGHT_SLOTS
} from "../scripts/items/inventory-view-model.js";

const templatePath = new URL("../templates/actors/personaje-sheet.html", import.meta.url);
const sheetPath = new URL("../scripts/sheets/actors/personaje-sheet.js", import.meta.url);

test("personaje conserva la fuente 5A y una imagen completa sin crop", async () => {
  const template = await readFile(templatePath, "utf8");
  const image = hojaRule(await readHojaCss(), ".mt-equipo figure img");

  assert.match(template, /src="{{equipmentCharacterImage\.src}}"/);
  assert.match(image, /object-fit:contain/);
  assert.doesNotMatch(image, /object-fit:cover/);
});

test("figura e imagen no agregan borde, fondo, outline ni sombra", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-escala :where(img)"), /border:0;border-radius:0;background:none/);
  for (const selector of [".mt-equipo figure", ".mt-equipo figure img"]) {
    const rule = hojaRule(css, selector);
    assert.ok(rule, selector);
    assert.doesNotMatch(rule, /border|outline|background|box-shadow/);
  }
});

test("grid usa cinco slots por lateral y conserva la perspectiva de manos", async () => {
  const template = await readFile(templatePath, "utf8");

  assert.equal(MTROL_EQUIPMENT_LEFT_SLOTS.length, 5);
  assert.equal(MTROL_EQUIPMENT_RIGHT_SLOTS.length, 5);
  assert.ok(MTROL_EQUIPMENT_LEFT_SLOTS.includes("manoDer"));
  assert.ok(MTROL_EQUIPMENT_RIGHT_SLOTS.includes("manoIzq"));
  assert.match(template, /mt-lado[\s\S]*?slotsLeft[\s\S]*?<figure[\s\S]*?mt-lado[\s\S]*?slotsRight/);
});

test("safe area central ocupa todo el ancho libre entre laterales", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-equipo"), /grid-template-columns:90px minmax\(0,1fr\) 90px/);
  assert.match(hojaRule(css, ".mt-equipo figure"), /margin:0 -22px/);
  assert.match(hojaRule(css, ".mt-equipo figure img"), /width:100%;height:100%/);
});

test("slots usan el marco aprobado y mantienen hitbox y delimitacion funcional", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-equipo .mt-lado"), /grid-auto-rows:117px/);
  assert.match(hojaRule(css, ".mt-ranura>img"), /width:62px;height:62px;object-fit:contain/);
  assert.match(hojaRule(css, ".mt-marco.mt-ranura"), /mt-frame-equipment\.svg/);
});

test("slots no se solapan ni escalan el stage", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-equipo .mt-lado"), /row-gap:25px/);
  assert.match(hojaRule(css, ".mt-ranura"), /min-width:0/);
  assert.doesNotMatch(css, /transform:\s*scale\(/);
});

test("controles GM quedan fuera del cuerpo y ligados a los handlers 5A", async () => {
  const template = await readFile(templatePath, "utf8");
  const sheet = await readFile(sheetPath, "utf8");
  const character = template.match(/<figure title="Imagen recomendada[\s\S]*?<\/figure>/)?.[0] ?? "";

  const header = template.match(/{{#if esGM}}\s*<div class="mt-admin">[\s\S]*?mtrol-equipment-character-change[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.doesNotMatch(character, /button|mtrol-equipment-character-controls/);
  assert.match(header, /{{#if esGM}}[\s\S]*?mtrol-equipment-character-change/);
  assert.match(header, /{{#if equipmentCharacterImage\.custom}}[\s\S]*?mtrol-equipment-character-remove/);
  assert.match(header, /aria-label="Cambiar imagen de equipamiento"/);
  assert.match(header, /aria-label="Quitar imagen corporal"/);
  assert.match(character, /title="Imagen recomendada:/);
  assert.doesNotMatch(character, /<small>Recomendado:/);
  assert.match(sheet, /\.mtrol-equipment-character-change[\s\S]*?_onChangeEquipmentCharacterImage/);
  assert.match(sheet, /\.mtrol-equipment-character-remove[\s\S]*?_onRemoveEquipmentCharacterImage/);
  assert.match(sheet, /new foundry\.applications\.apps\.FilePicker\.implementation/);
});

test("Inspector conserva selección y traslada allí las acciones GM", async () => {
  const template = await readFile(templatePath, "utf8");
  const inspector = template.match(/<aside class="[^"]*\bmt-detalle\b[\s\S]*?<\/aside>/)?.[0] ?? "";

  assert.match(template, /{{#if inventoryInspector\.selected}}\s*<aside/);
  assert.match(inspector, /{{#if @root\.esGM}}[\s\S]*?item-edit[\s\S]*?item-delete/);
  assert.doesNotMatch(inspector, /item-equip|item-unequip|inventoryInspector\.action/);
  assert.match(inspector, /inventoryInspector\.description/);
  assert.match(template, /selectedInventoryItemId/);
  assert.match(template, /inventoryFilter/);
});
