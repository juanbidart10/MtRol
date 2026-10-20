import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

globalThis.foundry = { utils: { deepClone: value => structuredClone(value), duplicate: value => structuredClone(value) } };

const {
  buildLegacyCensusManifest,
  collectLegacyWorldDocuments,
  inspectLegacyItem,
  serializeLegacyCensus
} = await import("../scripts/dev/legacy-world-census.js");

function actor(id = "a", mp = 20) {
  return {
    id, uuid: `Actor.${id}`, name: id, isToken: false,
    system: { vitales: { mp: { value: mp } } },
    getFlag: () => ({}), items: []
  };
}

function item(id, system, options = {}) {
  return {
    id, uuid: options.uuid ?? `Item.${id}`, name: options.name ?? id,
    documentName: "Item", type: options.type ?? "competencia",
    system, _source: { system: structuredClone(system) }
  };
}

test("clasifica moderno, mixto, legacy e inconsistente sin mutar RAW", () => {
  const owner = actor();
  const modern = item("modern", { categoria: "combate", actionIdentity: "combat",
    capabilities: ["OFFENSIVE"], allowedResponses: ["DEFENSE"], actionDomain: "PHYSICAL",
    responseDomain: "PHYSICAL", resolutionResult: "damage", damageFormula: "1d6",
    damageResolution: "onOppositionWin", damageMode: "enabled", damageCostType: "none" });
  const mixed = item("mixed", { categoria: "combate", capabilities: ["OFFENSIVE"],
    damageType: "PHYSICAL", resolutionResult: "damage", damageFormula: "1d6" });
  const legacy = item("legacy", { categoria: "contraataque", actionType: "attack",
    effect: "damage", damageType: "physical", danio: "1d6", ejecutaDanio: true });
  const inconsistent = item("bad", { categoria: "competencia", capabilities: ["COUNTERATTACK", "REACTION"],
    responseCapability: "COUNTERATTACK", actionDomain: "PHYSICAL", responseDomain: "PHYSICAL",
    resolutionResult: "damage", damageFormula: "1d6" });
  const before = [modern, mixed, legacy, inconsistent].map(current => structuredClone(current._source.system));
  assert.equal(inspectLegacyItem(modern, { actor: owner }).classification, "MODERN");
  assert.equal(inspectLegacyItem(mixed, { actor: owner }).classification, "MIXED");
  assert.equal(inspectLegacyItem(legacy, { actor: owner }).classification, "LEGACY");
  const bad = inspectLegacyItem(inconsistent, { actor: owner });
  assert.equal(bad.classification, "INCONSISTENT");
  assert.equal(bad.counterattack.classification, "C3");
  assert.deepEqual([modern, mixed, legacy, inconsistent].map(current => current._source.system), before);
});

test("deduplica por UUID entre world y synthetic y conserva origen inicial", async () => {
  const shared = item("shared", { categoria: "pasiva" });
  const synthetic = actor("synthetic"); synthetic.isToken = true; synthetic.items = [shared];
  const documents = await collectLegacyWorldDocuments({
    items: [shared], actors: [], scenes: [{ id: "s", uuid: "Scene.s", tokens: [{ actor: synthetic }] }], packs: []
  });
  assert.equal(documents.length, 1);
  assert.equal(documents[0].sourceType, "world");
});

test("serializa manifiesto estable con counterattack inconsistente", () => {
  const owner = actor();
  const inspected = inspectLegacyItem(item("counter", { categoria: "hechizo", nivel: 2,
    capabilities: ["COUNTERATTACK", "REACTION"], responseCapability: "COUNTERATTACK",
    actionDomain: "MAGICAL", responseDomain: "MAGICAL", resolutionResult: "damage", damageFormula: "1d8" }), { actor: owner });
  const manifest = buildLegacyCensusManifest([inspected], { executionStatus: "TEST" });
  const parsed = JSON.parse(serializeLegacyCensus(manifest));
  assert.equal(parsed.summary.counterattackRisks, 1);
  assert.equal(parsed.counterattacks[0].derived.cost.cost, 2);
  assert.equal(parsed.inconsistencies[0].entries[0].code, "COUNTERATTACK_COST_CATEGORY_MISMATCH");
});

test("el auditor no contiene primitivas documentales de escritura", async () => {
  const source = await readFile(new URL("../scripts/dev/legacy-world-census.js", import.meta.url), "utf8");
  for (const forbidden of [".update(", ".create(", ".delete(", ".setFlag(", ".unsetFlag(",
    ".updateDocuments(", ".createDocuments(", ".deleteDocuments("]) {
    assert.doesNotMatch(source, new RegExp(forbidden.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), forbidden);
  }
});
