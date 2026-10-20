import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { prepareCanonicalDevelopment, prepareProgressionBenefits, prepareProgressionConditions, prepareProgressionEvaluationForSheet } from "../scripts/sheets/actors/personaje-sheet-view-model.js";
import { getActorResourceTransitionUpdate } from "../scripts/actors/class-resource-service.js";
import { resolveProgressionGain, resolveCompetencyProgressionGain } from "../scripts/effects/progression-policy.js";
import { getOrbDefinition } from "../scripts/progression/orb-registry.js";

const template = await readFile(new URL("../templates/actors/personaje-sheet.html", import.meta.url), "utf8");
const tab = template.slice(template.indexOf('<div class="tab mtrol-tab-progresion"'));
const css = await readFile(new URL("../styles/sheets/progresion.css", import.meta.url), "utf8");
const premium = await readFile(new URL("../styles/sheets/personaje-premium.css", import.meta.url), "utf8");

test("10 segmentos por condición reflejan extremos y valores sin mutar recursos", () => {
  for (const value of [0, 1, 5, 10]) {
    const resources = Object.freeze({ estres: value, corrupcion: value });
    for (const display of prepareProgressionConditions(resources)) {
      assert.equal(display.value, value);
      assert.equal(display.segments.length, 10);
      assert.equal(display.segments.filter(segment => segment.active).length, value);
    }
  }
  assert.deepEqual(prepareProgressionConditions().map(row => row.value), [0, 0]);
});

test("preview respeta transición canónica de Clase y fallback legacy, sin escrituras", () => {
  for (const classId of [undefined, "guerrero", "mago"]) {
    const actor = { system: { identidad: { classId }, recursos: { nivel: 2 }, atributos: { resistencia: 3, inteligencia: 2 }, vitales: { hp: {value: 35, max: 35}, mp: {value: 25, max: 25} } }, items: [], effects: [] };
    const before = JSON.stringify(actor);
    const view = prepareProgressionBenefits(actor, { nextLevel: 3 });
    const { transition } = getActorResourceTransitionUpdate(actor, { level: 3 });
    assert.equal(Number(view.hp), transition.active ? transition.hp.max - 35 : 10);
    assert.equal(Number(view.mp), transition.active ? transition.mp.max - 25 : 10);
    assert.equal(Number(view.attribute), resolveProgressionGain(actor, 1).value);
    assert.equal(Number(view.competence), resolveCompetencyProgressionGain(actor, 1).value);
    assert.equal(JSON.stringify(actor), before);
  }
  assert.equal(prepareProgressionBenefits({}, {maximumLevel: true}), null);
});

test("requisitos conservan selección, estado booleano y todos los descriptores", () => {
  const keys = ["mvp", "exp", "missionsCompleted", "dungeonsCompleted", "attributesAtFive", "competencesAtLeastThree", "competencesAtFive", "meritCredits", "defeatedLevel5Enemy", "dmApproval"];
  const evaluation = { requirements: keys.map(key => ({ key, current: 0, required: key === "dmApproval" ? true : 5, met: false })) };
  const view = prepareProgressionEvaluationForSheet(evaluation, "dmApproval");
  assert.equal(view.requirements.length, keys.length);
  assert.equal(view.selectedRequirement.key, "dmApproval");
  assert.equal(view.selectedRequirement.stateLabel, "PENDIENTE");
  assert.ok(view.requirements.every(row => row.description && row.label));
  assert.equal(evaluation.requirements.at(-1).selected, undefined);
});

test("administración reúne ediciones y conserva selectores usados por handlers", () => {
  const adminStart = tab.indexOf('{{#if esGM}}<details class="progresion-section progresion-administration">');
  assert.ok(adminStart > 0);
  const player = tab.slice(0, adminStart);
  const admin = tab.slice(adminStart);
  assert.doesNotMatch(player, /name="system\.(?:recursos|progression)\.|mtrol-special-ability-(?:clear|override|lock)"|mtrol-restaurar-dia|mtrol-orb-(?:type|level|delete|add)"/);
  for (const selector of ["mtrol-level-up", "mtrol-restaurar-dia", "mtrol-special-ability-clear", "mtrol-special-ability-override", "mtrol-special-ability-lock", "mtrol-orb-type", "mtrol-orb-level", "mtrol-orb-delete", "mtrol-orb-add"]) assert.ok(admin.includes(selector), selector);
  assert.match(admin, /class="progresion-orb-row" data-orb-id="{{id}}"/);
  assert.match(player, /mtrol-spend-pending-attribute/);
  assert.match(player, /mtrol-spend-pending-competence/);
  assert.match(player, /class="competencia-roll mtrol-special-ability-use mtrol-action-execute"[\s\S]*?unless canUse/);
  assert.match(admin, /unless progressionEvaluation.eligible}}disabled/);
});

test("disclosure accesible, beneficios reales y CTA comparte los assets canónicos", () => {
  assert.match(tab, /<details class="progresion-section progresion-requirement-detail"/);
  assert.match(tab, /role="button" title="{{description}}"/);
  for (const key of ["attribute", "competence", "hp", "mp"]) assert.ok(tab.includes(`{{mtrolProgressionBenefits.${key}}}`));
  assert.match(css, /combat-execute-normal\.png/);
  assert.match(css, /combat-execute-hover\.png/);
  assert.match(css, /combat-execute-active\.png/);
  assert.match(premium, /\.mtrol-tab-progresion\s*\)\s*\{[\s\S]*?bg-personaje-main\.webp/);
  assert.match(css, /repeat\(10, minmax\(0, 1fr\)\)/);
  assert.match(css, /@container mtrol-sheet \(max-width: 760px\)/);
  assert.match(css, /@container mtrol-sheet \(max-width: 520px\)/);
  assert.match(css, /focus-visible/);
});

test("desarrollo resuelve Pasiva y Despertar desde catálogos canónicos", () => {
  const actor = {
    system: {
      identidad: { raceId: "bendito" },
      recursos: { nivel: 3, pasiva: "texto legacy", despertar: "texto legacy" },
      awakening: { grants: [], selections: [{ grantId: "gm:one", passiveId: "virtus" }] }
    }
  };
  const view = prepareCanonicalDevelopment(actor);
  assert.equal(view.passive.name, "Bendición");
  assert.equal(view.awakening.name, "Virtus");
  assert.match(view.passive.img, /systems\/mtrol\/assets\/ui\/progression/);
  assert.equal(view.passive.status, "Asignada");
  assert.equal(view.awakening.status, "Asignada");
  assert.doesNotMatch(tab.slice(0, tab.indexOf('{{#if esGM}}<details class="progresion-section progresion-administration">')), /system\.recursos\.(?:pasiva|despertar)/);
});

test("Orbes otorgados usan asset canónico sólo cuando existe y conservan fa-gem como fallback", () => {
  assert.match(tab, /class="progresion-orb-card-header"[\s\S]*?class="progresion-orb-identity"/);
  assert.match(tab, /progresion-orb-row-icon[\s\S]*?\{\{#if img\}\}<img src="\{\{img\}\}"/);
  assert.match(tab, /\{\{else\}\}<i class="fas fa-gem"/);
  assert.match(css, /progresion-orb-row-icon--asset/);
  assert.match(css, /object-fit:\s*contain/);
  assert.match(css, /aspect-ratio:\s*1/);
  assert.match(css, /progresion-orb-card-header\s*\{[\s\S]*?grid-template-columns:\s*clamp\(44px, 5cqi, 52px\) minmax\(0, 1fr\)/);
  assert.match(css, /progresion-orb-identity\s*\{[\s\S]*?min-width:\s*0/);
  assert.equal(getOrbDefinition("animal").img, undefined);
});
