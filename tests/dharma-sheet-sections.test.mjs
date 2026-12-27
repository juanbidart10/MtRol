import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hojaRule, readHojaCss } from "./helpers/hoja-css.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  formulaHasDharmaEligibleDice
} from "../scripts/rolls/dharma-engine.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const template = await readFile(
  resolve(projectRoot, "templates/actors/personaje-sheet.html"),
  "utf8"
);
const sheetSource = await readFile(
  resolve(projectRoot, "scripts/sheets/actors/personaje-sheet.js"),
  "utf8"
);
const css = await readHojaCss();

function sectionCount(section) {
  return (
    template.match(new RegExp(`data-mtrol-section="${section}"`, "g")) ?? []
  ).length;
}

test("las tres secciones ofrecen Quemar Dharma y conservan el orden de la maqueta", () => {
  assert.equal(sectionCount("atributos"), 9);
  assert.equal(sectionCount("competencias"), 1);
  assert.equal(sectionCount("combate"), 2);
  assert.equal((template.match(/<small>\(1d10 \+ \{\{system\.atributos\.\w+\}\}\)<\/small>/g) ?? []).length, 9);
  assert.equal((template.match(/\{\{this\.mtrolRollFormula\}\}(?:<\/div>|\{\{\/if\}\}<\/small>)/g) ?? []).length, 2);

  const controls = template.match(
    /<div class="[^"]*\bmtrol-dharma-action\b[^"]*"[\s\S]*?<\/div>/g
  ) ?? [];

  assert.equal(controls.length, 12);

  for (const control of controls) {
    const prepareIndex = control.search(/class="[^"]*\bmtrol-dharma-prepare\b/);
    const executeIndex = control.search(/class="[^"]*\bmtrol-action-execute\b/);
    assert.ok(prepareIndex >= 0, "cada acción ofrece preparación");
    assert.ok(executeIndex >= 0, "cada acción ofrece ejecución");
    if (control.includes('data-mtrol-section="competencias"')) {
      assert.ok(executeIndex > prepareIndex, "Competencias muestra Ejecutar después de Quemar Dharma");
    } else {
      assert.ok(executeIndex < prepareIndex, "la tirada es el botón principal de Atributos y Combate");
    }
    assert.match(control, /Quemar Dharma/);
    assert.match(control, /data-mtrol-action-key=/);
    assert.match(control, /data-mtrol-formula=/);
    assert.match(control, /data-mtrol-dharma-eligible=/);
  }
  assert.doesNotMatch(`${template}\n${sheetSource}`, /Gastar Dharma/);
});

test("la UI deshabilita Dharma por saldo o fórmula sin habilitar Rolls técnicos", () => {
  assert.match(template, /mtrol-dharma-prepare[^>]*\{\{#unless mtrolDharmaEnabled\}\}disabled/);
  assert.match(template, /mtrol-dharma-prepare[^>]*\{\{#unless this\.mtrolDharmaEnabled\}\}disabled/);
  assert.doesNotMatch(template, /localizaci[oó]n[^<]*mtrol-dharma-prepare/i);
  assert.doesNotMatch(template, /desempate[^<]*mtrol-dharma-prepare/i);
  assert.doesNotMatch(template, /desgaste[^<]*mtrol-dharma-prepare/i);

  assert.equal(formulaHasDharmaEligibleDice("1d4 + 1"), false);
  assert.equal(formulaHasDharmaEligibleDice("2d10 + 1d8 + 4"), true);
  assert.equal(formulaHasDharmaEligibleDice("1d20"), true);
  assert.equal(formulaHasDharmaEligibleDice("daño fijo 8"), false);
});

test("las tres secciones comparten selector, mapa transitorio y handlers centrales", () => {
  assert.equal((sheetSource.match(/selectDharmaSpendForRoll\s*\(/g) ?? []).length, 1);
  assert.equal((sheetSource.match(/new Map\(\)/g) ?? []).length >= 1, true);
  assert.match(sheetSource, /html\.find\("\.mtrol-dharma-prepare"\)/);
  assert.match(sheetSource, /_getPreparedDharmaSpend\(event\)/);
  assert.match(sheetSource, /_executeAtributoRoll\(attr,\s*\{\s*dharmaSpend/s);
  assert.match(sheetSource, /resolverCompetencia\(\{[\s\S]*?dharmaSpend/);
  assert.doesNotMatch(sheetSource, /_onRollAtributoDharma/);
});

test("el CSS usa un componente compartido y conserva la jerarquía vertical", () => {
  assert.match(hojaRule(css, ".mt-comp .mt-acciones"), /flex-direction:column/);
  assert.match(hojaRule(css, ".mt-atrib"), /flex-direction:column/);
  assert.match(hojaRule(css, ".mt-carta"), /flex-direction:column/);
  assert.ok(hojaRule(css, ".mt-btn.mt-dharma"));
  assert.match(hojaRule(css, ".mt-btn[aria-pressed=true]::before"), /--mt-texture-burgundy/);
  assert.match(hojaRule(css, ".mt-principal.mt-plata[aria-pressed=true]"), /--mt-texture-burgundy/);
  assert.doesNotMatch(css, /mtrol-dharma-burn-atributo/);
});
