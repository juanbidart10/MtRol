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
const enginePath = new URL("../scripts/items/equipment-engine.js", import.meta.url);

test("la composición declara cinco slots exactos a cada lado", () => {
  assert.deepEqual([...MTROL_EQUIPMENT_LEFT_SLOTS], [
    "cabeza", "hombros", "brazos", "manoDer", "piernas"
  ]);
  assert.deepEqual([...MTROL_EQUIPMENT_RIGHT_SLOTS], [
    "cuello", "extra", "pecho", "manoIzq", "pies"
  ]);
});

test("template separa laterales, personaje y slots limpios", async () => {
  const template = await readFile(templatePath, "utf8");
  const equipment = template.match(/<section class="mt-marco mt-equipo"[\s\S]*?<\/section>/)?.[0] ?? "";
  const character = equipment.match(/<figure title="Imagen recomendada[\s\S]*?<\/figure>/)?.[0] ?? "";
  const slots = equipment.match(/<article[\s\S]*?<\/article>/g) ?? [];

  assert.match(equipment, /mt-lado[\s\S]*?inventoryView\.slotsLeft[\s\S]*?equipmentCharacterImage\.src[\s\S]*?mt-lado[\s\S]*?inventoryView\.slotsRight/);
  assert.equal(slots.length, 2);
  for (const slot of slots) assert.doesNotMatch(slot, /<button/);
  assert.match(character, /<img/);
  assert.doesNotMatch(character, /button|figcaption/);
});

test("Equipar y Desequipar desaparecen de la UI pero la autoridad permanece", async () => {
  const [template, engine, sheet] = await Promise.all([
    readFile(templatePath, "utf8"),
    readFile(enginePath, "utf8"),
    readFile(sheetPath, "utf8")
  ]);

  assert.doesNotMatch(template, /class="item-equip"|class="item-unequip"/);
  assert.match(engine, /export async function equiparObjeto/);
  assert.match(engine, /export async function desequiparObjeto/);
  assert.match(sheet, /_handleInternalItemDrop[\s\S]*?equiparObjeto\(this\.actor, item\)/);
  assert.match(sheet, /_handleInternalItemDrop[\s\S]*?desequiparObjeto\(this\.actor, item\)/);
});

test("Editar y Eliminar existen sólo en el Inspector condicionado a GM", async () => {
  const template = await readFile(templatePath, "utf8");
  const inspector = template.match(/<aside class="[^"]*\bmt-detalle\b[\s\S]*?<\/aside>/)?.[0] ?? "";
  const slots = template.match(/<section class="mt-marco mt-equipo"[\s\S]*?<\/section>/)?.[0] ?? "";

  assert.match(inspector, /{{#if @root\.esGM}}[\s\S]*?class="[^"]*\bitem-edit\b[^"]*"[\s\S]*?class="[^"]*\bitem-delete\b[^"]*"/);
  assert.doesNotMatch(inspector, /item-equip|item-unequip/);
  assert.ok(slots);
  assert.doesNotMatch(slots, /\bitem-edit\b|\bitem-delete\b/);
});

test("controles de imagen GM están en su propia barra, nunca sobre el cuerpo", async () => {
  const [template, sheet] = await Promise.all([
    readFile(templatePath, "utf8"),
    readFile(sheetPath, "utf8")
  ]);
  const header = template.match(/{{#if esGM}}\s*<div class="mt-admin">[\s\S]*?mtrol-equipment-character-change[\s\S]*?<\/div>/)?.[0] ?? "";
  const character = template.match(/<figure title="Imagen recomendada[\s\S]*?<\/figure>/)?.[0] ?? "";

  assert.match(header, /{{#if esGM}}[\s\S]*?mtrol-equipment-character-change/);
  assert.match(header, /equipmentCharacterImage\.custom[\s\S]*?mtrol-equipment-character-remove/);
  assert.ok(character);
  assert.doesNotMatch(character, /mtrol-equipment-character-(?:change|remove|controls)/);
  assert.match(sheet, /new foundry\.applications\.apps\.FilePicker\.implementation/);
});

test("personaje domina el ancho, está centrado y conserva imagen transparente", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-equipo"), /grid-template-columns:90px minmax\(0,1fr\) 90px/);
  assert.match(hojaRule(css, ".mt-equipo figure"), /display:grid;place-items:center/);
  assert.match(hojaRule(css, ".mt-equipo figure img"), /width:100%;height:100%;object-fit:contain/);
  assert.match(hojaRule(css, ".mt-escala :where(img)"), /border:0;[\s\S]*background:none/);
});

test("cada lateral conserva sus cinco ranuras y en ventana angosta el equipo va antes que la lista", async () => {
  const css = await readHojaCss();
  const template = await readFile(templatePath, "utf8");

  assert.equal(MTROL_EQUIPMENT_LEFT_SLOTS.length, 5);
  assert.equal(MTROL_EQUIPMENT_RIGHT_SLOTS.length, 5);
  assert.match(hojaRule(css, ".mt-equipo .mt-lado"), /display:grid;grid-auto-rows:117px/);
  assert.match(hojaRule(css, ".mt-inventario .mt-dos", "max-width:940px"), /grid-template-columns:minmax\(0,1fr\)/);
  assert.ok(template.indexOf("mt-equipo") < template.indexOf("mt-explorador"));
});

test("feedback DnD es discreto, limpio y mantiene hitbox cómoda", async () => {
  const css = await readHojaCss();

  assert.match(hojaRule(css, ".mt-equipo .mt-lado"), /grid-auto-rows:117px/);
  assert.match(hojaRule(css, ".mt-ranura.is-equipped"), /cursor:grab/);
  assert.match(hojaRule(css, ".mt-lista tr[data-item-id]"), /cursor:grab/);
  assert.ok(hojaRule(css, ".mt-ranura.is-drop-compatible::after"));
  assert.match(hojaRule(css, "&.is-dragging-internal-item .mt-ranura.is-drop-incompatible"), /opacity/);
  assert.match(hojaRule(css, ".mt-lista.is-drop-unequip"), /outline/);
  assert.match(hojaRule(css, ".mt-lista.is-drop-unequip .mtrol-inventory-drop-hint"), /display:flex/);
  assert.doesNotMatch(css, /transform:\s*scale\(/);
});
