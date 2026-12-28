import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hojaRule, readHojaCss } from "./helpers/hoja-css.mjs";
import { prepareCanonicalDevelopment, prepareProgressionBenefits, prepareProgressionConditions, prepareProgressionEvaluationForSheet } from "../scripts/sheets/actors/personaje-sheet-view-model.js";
import { getActorResourceTransitionUpdate } from "../scripts/actors/class-resource-service.js";
import { resolveProgressionGain, resolveCompetencyProgressionGain } from "../scripts/effects/progression-policy.js";
import { getOrbDefinition } from "../scripts/progression/orb-registry.js";

const template = await readFile(new URL("../templates/actors/personaje-sheet.html", import.meta.url), "utf8");
const tab = template.slice(template.indexOf('<div class="tab mtrol-tab-progresion"'));
const css = await readHojaCss();
const ADMIN_START = /{{#if esGM}}\s*<details class="mt-gm mt-borde-oro" data-mtrol-disclosure="gm-progresion">/;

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
  assert.equal(view.selectedRequirement.stateLabel, "Pendiente");
  assert.ok(view.requirements.every(row => row.description && row.label));
  assert.equal(evaluation.requirements.at(-1).selected, undefined);
});

test("administración reúne ediciones y conserva selectores usados por handlers", () => {
  const adminStart = tab.search(ADMIN_START);
  assert.ok(adminStart > 0);
  const player = tab.slice(0, adminStart);
  const admin = tab.slice(adminStart);
  assert.doesNotMatch(player, /name="system\.(?:recursos|progression)\.|mtrol-special-ability-(?:clear|override|lock)"|mtrol-restaurar-dia|mtrol-orb-(?:type|level|delete|add)"/);
  for (const selector of ["mtrol-level-up", "mtrol-restaurar-dia", "mtrol-special-ability-clear", "mtrol-special-ability-override", "mtrol-special-ability-lock", "mtrol-orb-type", "mtrol-orb-level", "mtrol-orb-delete", "mtrol-orb-add"]) assert.ok(admin.includes(selector), selector);
  assert.match(admin, /class="[^"]*\bprogresion-orb-row\b[^"]*" data-orb-id="{{id}}"/);
  assert.match(player, /mtrol-spend-pending-attribute/);
  assert.match(player, /mtrol-spend-pending-competence/);
  assert.match(player, /class="[^"]*competencia-roll mtrol-special-ability-use"[^>]*{{#unless canUse}}disabled/);
  assert.match(admin, /unless progressionEvaluation.eligible}}disabled/);
});

test("disclosure accesible, beneficios reales y CTA comparte los assets canónicos", () => {
  assert.match(tab, /<details class="[^"]*" data-mtrol-disclosure="requisito">\s*<summary>/);
  assert.match(tab, /tabindex="0" role="button" title="{{description}}"/);
  for (const key of ["attribute", "competence", "hp", "mp"]) assert.ok(tab.includes(`{{mtrolProgressionBenefits.${key}}}`));
  assert.match(tab, /class="mt-principal mt-usar /);
  for (const state of ["", ":hover", ":active", ":disabled"]) assert.ok(hojaRule(css, `.mt-principal${state}`), state);
  assert.match(hojaRule(css, ".mt-casilleros>*"), /flex:1/);
  assert.match(hojaRule(css, ".mt-trabajo", "max-width:940px"), /minmax\(0,1fr\)/);
  assert.match(hojaRule(css, ".mt-desarrollo .mt-grilla", "max-width:760px"), /minmax\(0,1fr\)/);
  assert.match(hojaRule(css, ".mt-escala :focus-visible"), /outline/);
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
  assert.doesNotMatch(tab.slice(0, tab.search(ADMIN_START)), /system\.recursos\.(?:pasiva|despertar)/);
});

test("Orbes otorgados usan asset canónico sólo cuando existe y conservan fa-gem como fallback", () => {
  assert.match(tab, /class="mt-marco mt-estado mt-orbe">\s*{{#if img}}<img src="{{img}}"[^>]*>{{else}}<i class="fas fa-gem /);
  assert.match(hojaRule(css, ".mt-orbe"), /grid-template-columns:92px minmax\(0,1fr\)/);
  assert.match(hojaRule(css, ".mt-orbe>img"), /width:92px;height:92px/);
  assert.equal(getOrbDefinition("animal").img, undefined);
});
