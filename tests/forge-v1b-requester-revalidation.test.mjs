// FORGE-01 · V1b — P1-V1B-01: revalidación del permiso GM del solicitante.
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
globalThis.foundry = { utils: { randomID: () => "forge-v1b-r", deepClone: structuredClone } };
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
  executionModes: [], banner: "", descripcion: "", fx: { autocast: "", duracion: 5000 }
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


const GM2 = Object.freeze({ id: "gm-2", isGM: true, active: true });
test.beforeEach(() => {
  documents.clear();
  game.user = users.get("gm");
  users.set("gm-2", { ...GM2 });
});
test.after(() => users.set("gm-2", { ...GM2 }));

const demote = () => { users.get("gm-2").isGM = false; };

test("V-01 (repro Codex) rol GM retirado durante fromUuid: rechazo y cero escrituras", async () => {
  const current = item();
  const originalFromUuid = globalThis.fromUuid;
  globalThis.fromUuid = async uuid => { const found = await originalFromUuid(uuid); demote(); return found; };
  try {
    await assert.rejects(save(current, { name: edit("Tajo", "Otro") }, { requestingUserId: "gm-2" }), reason("COMPETENCE_SAVE_FORBIDDEN"));
  } finally { globalThis.fromUuid = originalFromUuid; }
  assert.equal(current.updates.length, 0);
  assert.equal(current.name, "Tajo");
});

test("V-02 rol retirado mientras el pedido espera en la cola: rechazo del pendiente, el anterior queda", async () => {
  const current = item();
  current.beforeUpdate = demote;
  const [first, second] = await Promise.allSettled([
    save(current, { "system.nivel": edit(2, 3) }),
    save(current, { name: edit("Tajo", "Otro") }, { requestingUserId: "gm-2" })
  ]);
  assert.equal(first.value?.status, "saved");
  assert.equal(second.reason?.reasonCode, "COMPETENCE_SAVE_FORBIDDEN");
  assert.equal(current.updates.length, 1);
  assert.equal(current.name, "Tajo");
});

test("V-03 cola concurrente del mismo solicitante: al perder el rol, los pedidos siguientes no escriben", async () => {
  const current = item();
  current.beforeUpdate = demote;
  const results = await Promise.allSettled([
    save(current, { "system.nivel": edit(2, 3) }, { requestingUserId: "gm-2" }),
    save(current, { name: edit("Tajo", "Otro") }, { requestingUserId: "gm-2" }),
    save(current, { "system.banner": edit("", "x.webp") }, { requestingUserId: "gm-2" })
  ]);
  assert.equal(results[0].value?.status, "saved", "el envío ya despachado no se deshace");
  for (const later of results.slice(1)) assert.equal(later.reason?.reasonCode, "COMPETENCE_SAVE_FORBIDDEN");
  assert.equal(current.updates.length, 1);
});

test("V-04 solicitante eliminado durante la resolución del documento: rechazo y cero escrituras", async () => {
  const current = item();
  const originalFromUuid = globalThis.fromUuid;
  globalThis.fromUuid = async uuid => { const found = await originalFromUuid(uuid); users.delete("gm-2"); return found; };
  try {
    await assert.rejects(save(current, { name: edit("Tajo", "Otro") }, { requestingUserId: "gm-2" }), reason("COMPETENCE_SAVE_FORBIDDEN"));
  } finally { globalThis.fromUuid = originalFromUuid; }
  assert.equal(current.updates.length, 0);
});

test("V-05 frontera inmediata: el permiso se relee justo antes de enviar la escritura", async () => {
  const current = item();
  // El rol se pierde en la última lectura, la de la frontera de persistencia.
  let reads = 0;
  const reads_before_boundary = 3; // entrada, cola, tras fromUuid
  users.set("gm-2", { id: "gm-2", active: true, get isGM() { reads += 1; return reads <= reads_before_boundary; } });
  await assert.rejects(save(current, { name: edit("Tajo", "Otro") }, { requestingUserId: "gm-2" }), reason("COMPETENCE_SAVE_FORBIDDEN"));
  assert.ok(reads > reads_before_boundary, "la frontera releyó el permiso");
  assert.equal(current.updates.length, 0);
});

test("V-06 control: solicitante GM estable con Primary válido guarda; la validación del Primary sigue independiente", async () => {
  const current = item();
  const saved = await save(current, { name: edit("Tajo", "Otro") }, { requestingUserId: "gm-2" });
  assert.equal(saved.status, "saved");
  assert.equal(current.updates.length, 1);
  // Un solicitante GM no convierte en Primary a un cliente que no lo es.
  game.user = users.get("gm-2");
  await assert.rejects(save(current, { "system.nivel": edit(2, 3) }, { requestingUserId: "gm-2" }), reason("NOT_PRIMARY_GM"));
  assert.equal(current.updates.length, 1);
});
