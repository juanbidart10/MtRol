// HUD Astrolabio · Fase 1 · T4d (Codex Q-A10): el override de tema modifica SOLO la presentación.
// Nivel puro: la proyección de ranuras del Astrolabio transporta la descripción del motor sin tocarla.
// La paridad contra el motor real (prepareActionEvaluation/describeAction, PR #22) se repite en Fase 2,
// cuando el adaptador se compone sobre #23; acá se prueba la capa propia del Astrolabio.
import test from "node:test";
import assert from "node:assert/strict";
import * as themeModule from "../scripts/ui/hud/astrolabio/astrolabio-theme.js";

const { resolveAstrolabioVisualTheme } = themeModule;

/** Descripción de motor representativa: todos los campos que Q-A10 exige comparar. */
function engineSlot(id, domain) {
  return {
    actionId: id,
    domain,
    descriptor: { kind: "skill", name: `Acción ${id}`, tags: ["melee", "fire"] },
    formula: { base: "1d10 + 4", effective: "1d10 + 6", modifiers: [{ source: "buff", value: 2 }] },
    cost: { mp: 3, hp: 0 },
    availability: { available: false, reasonCode: "COOLDOWN" },
    cooldown: { configured: 3, roundsRemaining: 2 },
    dharma: { eligible: true, cost: 1 },
    tooltip: { title: `Acción ${id}`, lines: ["Daño 1d10 + 6", "Enfriamiento 2/3"] },
    execute: { method: "useAction", args: [id, { target: null, dharma: false }] }
  };
}

const CASES = Object.freeze([
  { name: "1 · físico con override mágico", classDomain: "physical", override: "magical", expectTheme: "magical" },
  { name: "2 · mágico con override físico", classDomain: "magical", override: "physical", expectTheme: "physical" },
  { name: "3 · híbrido con override distinto", classDomain: "hybrid", override: "magical", expectTheme: "magical" },
  { name: "4 · neutral en automático", classDomain: "neutral", override: "auto", expectTheme: "neutral" },
  { name: "5 · neutral con override explícito", classDomain: "neutral", override: "hybrid", expectTheme: "hybrid" }
]);

const project = (...args) => {
  assert.equal(typeof themeModule.projectAstrolabioSlots, "function", "AUSENCIA: falta projectAstrolabioSlots");
  return themeModule.projectAstrolabioSlots(...args);
};

for (const testCase of CASES) {
  test(`T4d · ${testCase.name}: dominio canónico y datos del motor idénticos antes/después del override`, () => {
    const slots = [engineSlot("a1", "physical"), engineSlot("a2", "magical"), null];
    const before = structuredClone(slots);
    const auto = project(slots, { classDomain: testCase.classDomain, override: "auto" });
    const overridden = project(slots, { classDomain: testCase.classDomain, override: testCase.override });

    assert.deepEqual(slots, before, "la proyección no muta la descripción del motor");
    assert.equal(overridden.theme.classDomain, auto.theme.classDomain, "dominio canónico");
    assert.equal(overridden.theme.classDomain, resolveAstrolabioVisualTheme({ classDomain: testCase.classDomain }).classDomain);
    assert.equal(overridden.theme.visualTheme, testCase.expectTheme);
    assert.equal(overridden.slots.length, slots.length);
    for (const [index, slot] of overridden.slots.entries()) {
      // Descriptor, fórmula, coste, disponibilidad, cooldown, Dharma, tooltip y argumentos de ejecución.
      assert.deepEqual(slot.engine, before[index], `ranura ${index}: datos del motor`);
      assert.deepEqual(slot.engine, auto.slots[index].engine, `ranura ${index}: igual con y sin override`);
      assert.deepEqual(Object.keys(slot).sort(), ["engine", "index", "presentation"]);
      assert.equal(slot.index, index);
      assert.deepEqual(Object.keys(slot.presentation).sort(), ["dataTheme", "family", "gem"], "solo campos visuales");
      assert.equal(slot.presentation.dataTheme, testCase.expectTheme);
    }
  });
}

test("T4d · neutral automático: piezas violeta, sin gema y data-theme neutral en cada ranura", () => {
  const view = project([engineSlot("a1", "magical")], { classDomain: "neutral" });
  assert.deepEqual(view.slots[0].presentation, { dataTheme: "neutral", family: "violeta", gem: null });
  assert.equal(view.theme.classDomain, "neutral");
});

test("T4d · la descripción proyectada está congelada y separada de la entrada (la vista no puede alterar el motor)", () => {
  const slots = [engineSlot("a1", "physical")];
  const view = project(slots, { classDomain: "physical", override: "magical" });
  assert.notEqual(view.slots[0].engine, slots[0], "copia, no referencia compartida");
  assert.ok(Object.isFrozen(view.slots[0].engine));
  assert.ok(Object.isFrozen(view.slots[0].engine.execute.args[1]), "congelado en profundidad");
  assert.throws(() => { view.slots[0].engine.cost.mp = 0; }, TypeError);
  slots[0].cost.mp = 99;
  assert.equal(view.slots[0].engine.cost.mp, 3, "mutar la entrada después no altera la vista");
});

test("T4d · entradas no planas se rechazan (sin funciones ni instancias en la descripción del motor)", () => {
  assert.throws(() => project([{ run() {} }], { classDomain: "physical" }), TypeError);
  assert.throws(() => project([{ when: new Date(0) }], { classDomain: "physical" }), TypeError);
  assert.throws(() => project("no-array", { classDomain: "physical" }), TypeError);
});
