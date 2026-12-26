// FORGE-01 · V1b — Guardado de la Forja (contrato R5 §21.3, matriz M4).
// A = valor original, B = guardado por otro GM, C = borrador.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createAuthorityFaultInjector } from "./helpers/authority-fault-injection.mjs";

const users = new Map([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }],
  ["gm-2", { id: "gm-2", isGM: true, active: true }],
  ["owner", { id: "owner", isGM: false, active: true }]
]);
const documents = new Map();
globalThis.foundry = { utils: { randomID: () => "forge-v1b", deepClone: structuredClone } };
globalThis.game = { user: users.get("gm"), users, combat: null };
globalThis.ui = { notifications: { warn() {}, info() {} } };
globalThis.fromUuid = async uuid => documents.get(uuid) ?? null;

const load = path => import(path).catch(error => {
  if (error.code === "ERR_MODULE_NOT_FOUND") return {};
  throw error;
});
const draftModule = await load("../scripts/competencies/competence-forge-draft.js");
const service = await load("../scripts/competencies/competence-forge-save-service.js");
const commands = await load("../scripts/runtime/competence-commands.js");

const BASE = Object.freeze({
  nivel: 2, categoria: "competencia", rol: null, orbType: null, actionIdentity: "combat", actionType: "combatSkill",
  capabilities: ["OFFENSIVE", "DEFENSE", "REACTION"], allowedResponses: ["DEFENSE", "DODGE"],
  actionDomain: "PHYSICAL", responseDomain: null, responseCapability: "DEFENSE",
  formula: "1d20 + @atributos.fuerza", damageFormula: "1d8", damageSourceAttribute: "fuerza",
  resolutionResult: "damage", requiresOpposition: true, ejecutaDanio: true, damageCostType: "none",
  useResolution: "legacy", counterDamageFormula: "", executionModes: [], banner: "", descripcion: "", fx: { autocast: "", duracion: 5000 }
});

function item(system = {}, { id = "i1", type = "competencia" } = {}) {
  const uuid = `Actor.a.Item.${id}`;
  const source = { ...structuredClone(BASE), ...structuredClone(system) };
  const current = {
    id, uuid, type, name: "Tajo", img: "icons/a.webp", parent: null,
    system: source, _source: { name: "Tajo", img: "icons/a.webp", system: source },
    updates: [], beforeUpdate: null,
    async update(changes) {
      this.updates.push(structuredClone(changes));
      await this.beforeUpdate?.();
      for (const [path, value] of Object.entries(changes)) {
        for (const root of [this, this._source]) {
          const parts = path.split(".");
          let cursor = root;
          for (const part of parts.slice(0, -1)) cursor = cursor[part];
          cursor[parts.at(-1)] = structuredClone(value);
        }
      }
      return this;
    }
  };
  documents.set(uuid, current);
  return current;
}

function save(current, changes, { requestingUserId = "gm", ...extra } = {}) {
  assert.equal(typeof service.saveCompetenceForgeAuthoritative, "function", "falta el servicio de guardado");
  return service.saveCompetenceForgeAuthoritative({ itemUuid: current.uuid, changes, ...extra }, { requestingUserId });
}
const edit = (original, draft) => ({ original, draft });
const reason = code => error => error?.reasonCode === code;

test.beforeEach(() => { documents.clear(); game.user = users.get("gm"); });

test("comparación pura de tres valores: escribir, conservar, ya aplicado y conflicto", () => {
  const current = { "system.formula": "A", "system.nivel": 3, "system.banner": "C", "system.descripcion": "B" };
  const result = draftModule.compareForgeDraft({
    "system.formula": edit("A", "C"),
    "system.nivel": edit(2, 2),
    "system.banner": edit("A", "C"),
    "system.descripcion": edit("A", "C")
  }, field => current[field]);
  assert.deepEqual(result.writes, { "system.formula": "C" });
  assert.deepEqual(result.untouched, ["system.nivel"]);
  assert.deepEqual(result.alreadyApplied, ["system.banner"]);
  assert.deepEqual(result.conflicts, [{ field: "system.descripcion", original: "A", current: "B", draft: "C" }]);
});

test("la comparación equipara nulo, vacío y ausente sólo en campos que admiten nulo, y no recorta fórmulas", () => {
  const same = draftModule.compareForgeDraft({ "system.rol": edit("", "support") }, () => undefined);
  assert.deepEqual(same.writes, { "system.rol": "support" });
  const formula = draftModule.compareForgeDraft({ "system.formula": edit("1d20 ", "1d20") }, () => "1d20 ");
  assert.deepEqual(formula.writes, { "system.formula": "1d20" });
});

test("M4-02: el mismo campo cambiado por otro GM es conflicto y no escribe nada del envío", async () => {
  const current = item({ formula: "1d20 + 9" });
  const result = await save(current, {
    "system.formula": edit(BASE.formula, "1d20 + 1"), "system.nivel": edit(2, 3)
  });
  assert.equal(result.status, "conflict");
  assert.deepEqual(result.conflicts, [{ field: "system.formula", original: BASE.formula, current: "1d20 + 9", draft: "1d20 + 1" }]);
  assert.equal(current.updates.length, 0);
});

test("M4-02b: confirmar el propio valor vuelve a comparar contra el último", async () => {
  const current = item({ formula: "1d20 + 9" });
  assert.equal((await save(current, { "system.formula": edit("1d20 + 8", "1d20 + 1") })).status, "conflict");
  assert.equal((await save(current, { "system.formula": edit("1d20 + 9", "1d20 + 1") })).status, "saved");
  assert.equal(current.system.formula, "1d20 + 1");
});

test("M4-03: dos GM editan campos distintos y ambos cambios quedan", async () => {
  const current = item();
  await save(current, { name: edit("Tajo", "Tajo doble") }, { requestingUserId: "gm-2" });
  const result = await save(current, { "system.nivel": edit(2, 3) });
  assert.deepEqual(result, { status: "saved", itemUuid: current.uuid, written: { "system.nivel": 3 } });
  assert.deepEqual([current.name, current.system.nivel], ["Tajo doble", 3]);
  assert.deepEqual(current.updates, [{ name: "Tajo doble" }, { "system.nivel": 3 }]);
});

test("M4-04: dos guardados simultáneos del mismo campo: uno guarda y el otro recibe conflicto", async () => {
  const current = item();
  const results = await Promise.all([
    save(current, { "system.nivel": edit(2, 3) }),
    save(current, { "system.nivel": edit(2, 4) }, { requestingUserId: "gm-2" })
  ]);
  assert.deepEqual(results.map(result => result.status), ["saved", "conflict"]);
  assert.equal(current.system.nivel, 3);
  assert.equal(current.updates.length, 1);
});

test("M4-04b: habilidades distintas no se esperan entre sí y un fallo no traba la cola", async () => {
  const slow = item({}, { id: "slow" }), fast = item({}, { id: "fast" });
  let release;
  slow.beforeUpdate = () => new Promise((_resolve, reject) => { release = () => reject(new Error("caída")); });
  const pending = save(slow, { "system.nivel": edit(2, 3) });
  assert.equal((await save(fast, { "system.nivel": edit(2, 3) })).status, "saved");
  release();
  await assert.rejects(pending, /caída/);
  slow.beforeUpdate = null;
  assert.equal((await save(slow, { "system.nivel": edit(2, 3) })).status, "saved");
});

test("M4-05: reenviar el mismo guardado no escribe otra vez", async () => {
  const current = item();
  const changes = { "system.nivel": edit(2, 3), "system.capabilities": edit(BASE.capabilities, ["OFFENSIVE", "DEFENSE", "REACTION", "DODGE"]) };
  assert.equal((await save(current, changes)).status, "saved");
  assert.equal((await save(current, changes)).status, "unchanged");
  assert.equal(current.updates.length, 1);
});

test("M4-06: cambios compatibles por separado e inválidos en conjunto se rechazan enteros", async () => {
  const current = item();
  const result = await save(current, {
    name: edit("Tajo", "Otro"),
    "system.capabilities": edit(BASE.capabilities, ["OFFENSIVE"])
  });
  assert.equal(result.status, "invalid");
  assert.match(result.errors.join(" "), /respuesta/i);

  // Un GM vació la fórmula de daño en una utilidad; otro la convierte en daño.
  const other = item({ resolutionResult: "utility", damageFormula: "" }, { id: "i2" });
  assert.equal((await save(other, { "system.resolutionResult": edit("utility", "damage") })).status, "invalid");
  assert.equal(current.updates.length + other.updates.length, 0);
});

test("la validación usa los validadores reales: fórmula, dominio, respuestas y modalidades", async () => {
  const mode = extra => [{ modeId: "M", label: "Modo", strategy: "narrative", resolutionResult: "damage", damageFormula: "1d6", ...extra }];
  for (const [id, field, original, draft] of [
    ["f1", "system.formula", BASE.formula, "1d20 + @atributos.magia"],
    ["f2", "system.formula", BASE.formula, "1d20 + @armas"],
    ["f3", "system.damageFormula", "1d8", ""],
    ["f4", "system.damageFormula", "1d8", "1d8 - @atributosTirada.fuerza"],
    ["f5", "system.actionDomain", "PHYSICAL", null],
    ["f6", "system.executionModes", [], mode({ damageFormula: "@nada" })],
    ["f7", "system.executionModes", [], [...mode(), ...mode()]],
    ["f8", "system.executionModes", [], mode({ counterDamageFormula: "@nada" })],
    ["f8b", "system.executionModes", [], mode({ inventado: "1d4" })],
    ["f8c", "system.counterDamageFormula", "", "1d8 + @atributos.magia"],
    ["f9", "system.damageSourceAttribute", "fuerza", "magia"],
    ["f10", "name", "Tajo", "  "]
  ]) {
    const current = item({}, { id });
    const result = await save(current, { [field]: edit(original, draft) });
    assert.equal(result.status, "invalid", `${id}: ${field}`);
    assert.ok(result.errors.length);
    assert.equal(current.updates.length, 0);
  }
  assert.equal((await save(item({}, { id: "ok" }), { "system.damageFormula": edit("1d8", "1d8 + @armas") })).status, "saved");
});

test("M4-08: habilidad eliminada, usuario sin rol GM o cliente que no es Primary: rechazo sin escritura", async () => {
  const current = item();
  const changes = { "system.nivel": edit(2, 3) };
  await assert.rejects(save(current, changes, { requestingUserId: "owner" }), reason("COMPETENCE_SAVE_FORBIDDEN"));
  documents.delete(current.uuid);
  await assert.rejects(save(current, changes), reason("COMPETENCE_NOT_FOUND"));
  documents.set(current.uuid, current);
  game.user = users.get("gm-2");
  await assert.rejects(save(current, changes, { requestingUserId: "gm-2" }), reason("NOT_PRIMARY_GM"));
  assert.equal(current.updates.length, 0);
});

test("M4-08b: habilidad eliminada mientras el guardado esperaba en la cola", async () => {
  const current = item();
  current.beforeUpdate = () => { documents.delete(current.uuid); };
  const [first, second] = await Promise.allSettled([
    save(current, { "system.nivel": edit(2, 3) }), save(current, { name: edit("Tajo", "Otro") })
  ]);
  assert.equal(first.value.status, "saved");
  assert.equal(second.reason.reasonCode, "COMPETENCE_NOT_FOUND");
  assert.equal(current.updates.length, 1);
});

test("M4-08c: relevo del Primary antes de escribir, esperando en la cola o leyendo la habilidad", async () => {
  for (const cut of ["queue", "read"]) {
    const current = item({}, { id: cut });
    const injector = createAuthorityFaultInjector({ users });
    const uninstall = injector.install();
    const originalFromUuid = globalThis.fromUuid;
    try {
      const pending = [];
      if (cut === "queue") {
        current.beforeUpdate = () => { injector.relay(); };
        pending.push(save(current, { name: edit("Tajo", "Primero") }));
      } else {
        globalThis.fromUuid = async uuid => { const found = await originalFromUuid(uuid); injector.relay(); return found; };
      }
      const before = pending.length;
      const late = save(current, { "system.nivel": edit(2, 3) });
      await assert.rejects(late, reason("AUTHORITY_CONTEXT_STALE"));
      await Promise.all(pending);
      assert.equal(current.updates.length, before);
      assert.equal(current.system.nivel, 2);
      assert.deepEqual(injector.startedAfterRelay(), []);
    } finally { globalThis.fromUuid = originalFromUuid; uninstall(); injector.restore(); }
  }
});

test("M4-09: una lista es un solo campo; cambiar otra opción de la misma lista es conflicto", async () => {
  const current = item({ capabilities: [...BASE.capabilities, "DODGE"] });
  const result = await save(current, { "system.capabilities": edit(BASE.capabilities, [...BASE.capabilities, "COUNTERATTACK"]) });
  assert.equal(result.status, "conflict");
  assert.deepEqual(result.conflicts[0].current, [...BASE.capabilities, "DODGE"]);
  assert.equal(current.updates.length, 0);
});

test("campos ajenos, bloqueados o mal formados se rechazan antes de escribir", async () => {
  const current = item();
  for (const field of ["system.technicalId", "system.fx", "system",
    "flags.mtrol.x", "_id", "ownership", "__proto__", "constructor", "system.capabilities.0"]) {
    const changes = Object.fromEntries([["system.nivel", edit(2, 3)]]);
    Object.defineProperty(changes, field, { value: edit(null, "x"), enumerable: true });
    await assert.rejects(save(current, changes), reason("COMPETENCE_SAVE_FIELD_UNKNOWN"), field);
  }
  for (const changes of [null, [], {}, { "system.nivel": 3 }, { "system.nivel": { draft: 3 } },
    { "system.nivel": { original: 2, draft: 3, force: true } }]) {
    await assert.rejects(save(current, changes), reason("COMPETENCE_SAVE_PAYLOAD_INVALID"));
  }
  for (const [field, draft] of [["system.nivel", "3"], ["system.nivel", 2.5], ["system.nivel", null], ["system.nivel", 9], ["system.nivel", 0], ["system.effectDuration", -2], ["system.cooldown", -1],
    ["system.fx.duracion", -1], ["system.fx.escala", -0.5], ["system.formula", null],
    ["system.capabilities", "OFFENSIVE"], ["system.capabilities", [1]], ["system.requiresTarget", "true"], ["system.fx.escala", NaN]]) {
    await assert.rejects(save(current, { [field]: edit(null, draft) }), reason("COMPETENCE_SAVE_VALUE_INVALID"), field);
  }
  await assert.rejects(save(current, { "system.nivel": edit(2, 3) }, { force: true }), reason("COMPETENCE_SAVE_PAYLOAD_INVALID"));
  assert.equal(current.updates.length, 0);
});

test("un Item que no es competencia se rechaza", async () => {
  const current = item({}, { id: "sword", type: "arma" });
  await assert.rejects(save(current, { name: edit("Tajo", "Otro") }), reason("COMPETENCE_NOT_FOUND"));
  assert.equal(current.updates.length, 0);
});

test("conserva las normalizaciones de la hoja actual", async () => {
  const utility = item({ resolutionResult: "utility", requiresOpposition: false, ejecutaDanio: false }, { id: "norm" });
  await save(utility, { "system.resolutionResult": edit("utility", "damage") });
  assert.deepEqual(utility.updates, [{ "system.resolutionResult": "damage", "system.requiresOpposition": true, "system.ejecutaDanio": true }]);

  const spell = item({ categoria: "hechizo", orbType: "fire" }, { id: "spell" });
  await save(spell, { "system.categoria": edit("hechizo", "competencia"), "system.responseCapability": edit("DEFENSE", "") });
  assert.deepEqual(spell.updates, [{ "system.categoria": "competencia", "system.responseCapability": null, "system.orbType": null }]);
});

test("una actualización cancelada por Foundry no se informa como guardada", async () => {
  const current = item();
  current.update = async () => undefined;
  await assert.rejects(save(current, { "system.nivel": edit(2, 3) }), reason("COMPETENCE_SAVE_NOT_CONFIRMED"));
});

test("el command y la acción de socket llegan al servicio en el Primary, sin recibo", async () => {
  assert.equal(commands.getCompetenceCommandForSocketAction("mtrolSaveCompetenceForge"), "competence.forge-save");
  for (const name of ["constructor", "__proto__", "other"]) assert.equal(commands.getCompetenceCommandForSocketAction(name), null);
  const current = item();
  const request = {
    action: "mtrolSaveCompetenceForge", requestId: "r", requestingUserId: "gm-2",
    payload: { itemUuid: current.uuid, changes: { "system.nivel": edit(2, 3) } }
  };
  assert.equal((await commands.dispatchCompetenceSocketCommand(request)).result.status, "saved");
  await assert.rejects(commands.dispatchCompetenceSocketCommand({ ...request, requestingUserId: "owner" }), reason("COMPETENCE_SAVE_FORBIDDEN"));
  assert.deepEqual(await commands.dispatchCompetenceSocketCommand({ action: "other" }), { handled: false, result: null });
  const sockets = await readFile(new URL("../scripts/core/sockets.js", import.meta.url), "utf8");
  assert.match(sockets, /getCompetenceCommandForSocketAction\(request\.action\)/);
});

test("el servicio no está conectado a la hoja actual", async () => {
  const sheet = await readFile(new URL("../scripts/sheets/items/competencia-sheet.js", import.meta.url), "utf8");
  assert.doesNotMatch(sheet, /competence-forge/);
});

test("F5-03: el rechazo de un número explica el límite, y los decimales y negativos válidos se guardan", async () => {
  const current = item();
  await assert.rejects(save(current, { "system.nivel": edit(2, 9) }), /Nivel debe ser un número entero entre 1 y 5\./);
  await assert.rejects(save(current, { "system.fx.escala": edit(1, -1) }), /Escala debe ser un número igual o mayor que 0\./);
  assert.equal(current.updates.length, 0);
  const valid = { "system.effectIntensity": edit(undefined, -0.5), "system.fx.escala": edit(undefined, 2.7) };
  assert.equal((await save(current, valid)).status, "saved");
});

test("F5-03: los límites de la Forja son los del modelo", async () => {
  class Field { constructor(first, second) { this.children = first; Object.assign(this, second ?? first); } }
  const fields = Object.fromEntries(["String", "Number", "Array", "Schema", "Boolean", "HTML"].map(kind => [`${kind}Field`, class extends Field { kind = kind; }]));
  foundry.data = { fields };
  foundry.abstract = { TypeDataModel: class {} };
  const { CompetenciaDataModel } = await import("../models/competencia-model.js");
  const schema = CompetenciaDataModel.defineSchema();
  const numeric = Object.entries(draftModule.COMPETENCE_FORGE_FIELDS).filter(([, { type }]) => ["integer", "number"].includes(type));
  assert.equal(numeric.length, 6);
  for (const [path, { type, min, max }] of numeric) {
    const [, key, child] = path.split(".");
    const field = child ? schema[key].children[child] : schema[key];
    assert.deepEqual([type === "integer", min, max], [field.integer === true, field.min, field.max], path);
  }
});

test("Movimiento sólo se agrega si la consecuencia depende del uso; el guardado o heredado se conserva", async () => {
  const addMovement = { "system.capabilities": edit(BASE.capabilities, [...BASE.capabilities, "MOVEMENT"]) };
  const single = item();
  const rejected = await save(single, addMovement);
  assert.deepEqual([rejected.status, single.updates.length], ["invalid", 0]);
  assert.match(rejected.errors[0], /la consecuencia debe depender del uso/);
  assert.equal((await save(item({ useResolution: "by-use" }), addMovement)).status, "saved");
  const both = item();
  assert.equal((await save(both, { ...addMovement, "system.useResolution": edit("legacy", "by-use") })).status, "saved");
  assert.equal(both.updates.length, 1);
  const stored = item({ capabilities: ["OFFENSIVE", "MOVEMENT"], responseCapability: null });
  const kept = await save(stored, { "system.capabilities": edit(["OFFENSIVE", "MOVEMENT"], ["OFFENSIVE", "MOVEMENT", "DODGE", "REACTION"]) });
  assert.equal(kept.status, "saved");
  const inherited = item({ capabilities: [], categoria: "hechizo", defenseType: "dodge", responseCapability: null });
  const widened = await save(inherited, { "system.capabilities": edit([], ["OFFENSIVE", "MOVEMENT", "DODGE", "REACTION", "DEFENSE"]) });
  assert.equal(widened.status, "saved");
});

test("E2b: según el uso, cada uno se valida con su consecuencia; sin usos no se guarda", async () => {
  const activate = { "system.useResolution": edit("legacy", "by-use") };
  const without = await save(item({ capabilities: [], actionType: "utility", effect: "none", resolutionResult: "utility", requiresOpposition: false, responseCapability: null }), activate);
  assert.equal(without.status, "invalid");
  assert.match(without.errors.join(), /al menos un uso/);
  const counter = damageFormula => save(item({ capabilities: ["DODGE", "COUNTERATTACK", "REACTION"], resolutionResult: "utility",
    requiresOpposition: false, responseCapability: null, damageFormula }), activate);
  assert.equal((await counter("")).status, "invalid", "contraataque necesita fórmula normal");
  assert.equal((await counter("1d8")).status, "saved");
  const unknown = await save(item(), { "system.useResolution": edit("legacy", "otra") });
  assert.match(unknown.errors.join(), /regla de consecuencia/);
});
