// FORGE-01 · E4a — Despertares y cupos raciales (contrato R5 §10.1, matriz M6).
import test from "node:test";
import assert from "node:assert/strict";
import { createAuthorityFaultInjector } from "./helpers/authority-fault-injection.mjs";

globalThis.foundry = {
  utils: {
    deepClone: value => value === undefined ? undefined : structuredClone(value),
    randomID: () => "forge-e4a"
  }
};

const users = new Map([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }],
  ["owner", { id: "owner", isGM: false, active: true }]
]);
const actors = new Map();
globalThis.game = {
  user: users.get("gm"),
  users,
  actors: { get: id => actors.get(`Actor.${id}`) ?? null },
  combat: null,
  combats: { get: () => null }
};
globalThis.fromUuid = async uuid => actors.get(uuid) ?? null;

const service = await import("../scripts/actors/awakening-service.js");
const { resolveActivePassives } = await import("../scripts/effects/passive-assignment-resolver.js");
const { getRacialPassiveDefinition } = await import("../scripts/races/racial-passive-catalog.js");
const { getAllRaceDefinitions } = await import("../scripts/races/race-catalog.js");
const { updateActorRaceIdentityAuthoritative } = await import("../scripts/actors/race-service.js");
const { resetActorResourceServiceForTests } = await import("../scripts/actors/actor-resource-service.js");
const { getAttributeCap } = await import("../scripts/progression/progression-caps.js");
const { CommandRegistry } = await import("../scripts/runtime/command-registry.js");
const { registerProgressionCommands, getProgressionCommandForSocketAction } =
  await import("../scripts/runtime/progression-commands.js");

const gmGrant = (id = "gm:one") => ({
  grantId: id, source: "normalNarrative", sourcePassiveId: null,
  grantedAtLevel: 1, grantedBy: "gm", grantedAt: 1, reason: ""
});
const racialGrant = passiveId => ({
  grantId: `passive:${passiveId}:effect:0:slot:0`, source: "racialPassive", sourcePassiveId: passiveId,
  grantedAtLevel: 1, grantedBy: "gm", grantedAt: 1, reason: ""
});
const chosen = (passiveId, grantId, selectedAt = 1, activationVersion = 1) => ({
  passiveId, grantId, selectedAt, selectedAtLevel: 5, selectedBy: "gm", reason: "", activationVersion
});
const legacy = (passiveId, grantId, selectedAt = 1) => {
  const { activationVersion: _omitted, ...rest } = chosen(passiveId, grantId, selectedAt);
  return rest;
};

function actor(raceId, { id = raceId, level = 5, grants = [], selections = [] } = {}) {
  const current = {
    id, uuid: `Actor.${id}`, type: "personaje", documentName: "Actor",
    flags: { mtrol: {} },
    system: {
      identidad: { raceId, raza: raceId },
      recursos: { nivel: level },
      atributos: { fuerza: 4 },
      awakening: { grants: structuredClone(grants), selections: structuredClone(selections) }
    },
    items: [],
    updates: [],
    testUserPermission: (user, permission) => user?.id === "owner" && permission === "OWNER",
    async update(changes) {
      this.updates.push(structuredClone(changes));
      for (const [path, value] of Object.entries(changes)) {
        const parts = path.split(".");
        let cursor = this;
        for (const part of parts.slice(0, -1)) cursor = cursor[part] ??= {};
        cursor[parts.at(-1)] = structuredClone(value);
      }
      // Como Foundry: el documento actualizado confirma la escritura.
      return this;
    },
    async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = structuredClone(value); },
    getFlag(scope, key) { return this.flags?.[scope]?.[key]; }
  };
  actors.set(current.uuid, current);
  return current;
}

const activeIds = current => resolveActivePassives(current).passives.map(passive => passive.technicalId);
const awakenedIds = current => service.getAwakeningState(current).activeSelections?.map(entry => entry.passiveId);
const selections = current => current.system.awakening.selections;

function command(current, payload, { requestingUserId = "gm" } = {}) {
  assert.equal(typeof service.updateAwakeningSelectionAuthoritative, "function", "falta el servicio de selección");
  return service.updateAwakeningSelectionAuthoritative(
    { actorUuid: current.uuid, operation: "choose", ...payload }, { requestingUserId }
  );
}

async function changeRace(current, raceId, tx) {
  await updateActorRaceIdentityAuthoritative({
    actorUuid: current.uuid, transactionId: tx,
    expectedRaceId: current.system.identidad.raceId, raceId
  }, { requestingUserId: "gm" });
}

const reason = code => error => error?.reasonCode === code;

test.beforeEach(() => {
  actors.clear();
  resetActorResourceServiceForTests();
  game.user = users.get("gm");
});

test("M6-01: una raza común admite un Despertar y rechaza el segundo", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  await command(current, { transactionId: "one", passiveId: "elemental" });
  assert.deepEqual(activeIds(current), ["prodigio", "elemental"]);
  await assert.rejects(command(current, { transactionId: "two", passiveId: "virtus" }), reason("AWAKENING_GRANT_UNAVAILABLE"));
  assert.equal(selections(current).length, 1);
});

test("M6-01b: sin cupo del GM no hay Despertar", async () => {
  const current = actor("humano");
  await assert.rejects(command(current, { transactionId: "none", passiveId: "elemental" }), reason("AWAKENING_GRANT_UNAVAILABLE"));
  assert.equal(current.updates.length, 0);
});

test("M6-02: Oscuro e Iluminado admiten dos con cupos distintos y rechazan el tercero", async () => {
  for (const raceId of ["oscuro", "iluminado"]) {
    const current = actor(raceId, { grants: [gmGrant()] });
    await command(current, { transactionId: `${raceId}-1`, passiveId: "elemental" });
    await command(current, { transactionId: `${raceId}-2`, passiveId: "virtus" });
    assert.equal(new Set(selections(current).map(entry => entry.grantId)).size, 2);
    assert.deepEqual(awakenedIds(current), ["elemental", "virtus"]);
    await assert.rejects(command(current, { transactionId: `${raceId}-3`, passiveId: "prodigio" }), reason("AWAKENING_GRANT_UNAVAILABLE"));
  }
});

test("M6-03: Celestial y Subyugador se rechazan en todas las razas, sin escribir", async () => {
  for (const passiveId of ["celestial", "subyugador"]) {
    assert.equal(getRacialPassiveDefinition(passiveId).awakeningEligible, false);
    for (const race of getAllRaceDefinitions()) {
      const current = actor(race.technicalId, { id: `${passiveId}-${race.technicalId}`, grants: [gmGrant()] });
      const validation = service.validateAwakeningSelection(current, passiveId);
      assert.equal(validation.eligible, false);
      assert.ok(validation.errors.includes("PASSIVE_EXCEPTION_NOT_TRANSFERABLE"));
      await assert.rejects(command(current, { transactionId: `x-${passiveId}-${race.technicalId}`, passiveId }),
        reason("PASSIVE_EXCEPTION_NOT_TRANSFERABLE"));
      assert.equal(current.updates.length, 0);
    }
  }
});

test("M6-03b: una excepción guardada a mano tampoco se activa ni suma cupos", () => {
  const current = actor("humano", { grants: [gmGrant()], selections: [chosen("celestial", "gm:one")] });
  assert.deepEqual(activeIds(current), ["prodigio"]);
  assert.equal(service.getEffectiveAwakeningCapacity(current), 1);
});

test("M6-04: Oscuro → Iluminado → Oscuro nunca supera dos y conserva las selecciones", async () => {
  const current = actor("oscuro", { grants: [gmGrant()] });
  await command(current, { transactionId: "a", passiveId: "elemental" });
  await command(current, { transactionId: "b", passiveId: "virtus" });
  const saved = structuredClone(selections(current));
  for (const [raceId, tx] of [["iluminado", "r1"], ["oscuro", "r2"]]) {
    await changeRace(current, raceId, tx);
    assert.deepEqual(awakenedIds(current), ["elemental", "virtus"]);
    assert.equal(service.validateAwakeningSelection(current, "prodigio").eligible, false);
    assert.deepEqual(selections(current), saved);
  }
});

test("M6-05: Oscuro → Humano deja uno con cupo del GM y ninguno sin él; volver reactiva sin escribir", async () => {
  const both = [chosen("elemental", "gm:one", 1), chosen("virtus", racialGrant("subyugador").grantId, 2)];
  const withGm = actor("oscuro", { id: "with-gm", grants: [gmGrant(), racialGrant("subyugador")], selections: both });
  await changeRace(withGm, "humano", "h1");
  assert.deepEqual(awakenedIds(withGm), ["elemental"]);
  assert.deepEqual(service.getAwakeningState(withGm).inactiveSelections.map(entry => [entry.selection.passiveId, entry.reason]),
    [["virtus", "AWAKENING_SLOT_EXCEEDED"]]);

  const only = actor("oscuro", { id: "racial-only", grants: [racialGrant("subyugador")], selections: [both[1]] });
  await changeRace(only, "humano", "h2");
  assert.deepEqual(activeIds(only), ["prodigio"]);

  await changeRace(withGm, "oscuro", "h3");
  assert.deepEqual(awakenedIds(withGm), ["elemental", "virtus"]);
  assert.deepEqual(selections(withGm), both);
  assert.ok(withGm.updates.every(update => !("system.awakening.selections" in update)));
});

test("M6-05b: un cupo racial vencido no bloquea el cupo del GM", async () => {
  const current = actor("humano", { grants: [racialGrant("subyugador")] });
  await service.grantAwakeningSlotAuthoritative(
    { actorUuid: current.uuid, transactionId: "grant-after-race" }, { requestingUserId: "gm" });
  assert.equal(service.getAwakeningState(current).availableGrantedSlots, 1);
  await assert.rejects(service.grantAwakeningSlotAuthoritative(
    { actorUuid: current.uuid, transactionId: "grant-again" }, { requestingUserId: "gm" }), /capacidad/);
});

test("M6-06: una selección previa no tiene efecto ni ocupa cupo; se activa sólo al confirmarla", async () => {
  for (const [id, previous] of [["absent", legacy("elemental", "gm:one")], ["null", chosen("elemental", "gm:one", 1, null)]]) {
    const current = actor("humano", { id, grants: [gmGrant()], selections: [previous] });
    assert.deepEqual(activeIds(current), ["prodigio"]);
    const state = service.getAwakeningState(current);
    assert.equal(state.availableGrantedSlots, 1);
    assert.equal(state.inactiveSelections[0].reason, "PENDING_CONFIRMATION");
    await command(current, { transactionId: `confirm-${id}`, operation: "confirm", passiveId: "elemental", grantId: "gm:one" });
    assert.deepEqual(activeIds(current), ["prodigio", "elemental"]);
    assert.deepEqual(selections(current), [{ ...previous, activationVersion: 1 }]);
  }
});

test("M6-06b: confirmar vuelve a validar todo", async () => {
  const full = actor("humano", {
    id: "full", grants: [gmGrant()], selections: [chosen("elemental", "gm:one"), legacy("virtus", "gm:old", 2)]
  });
  await assert.rejects(command(full, { transactionId: "c1", operation: "confirm", passiveId: "virtus", grantId: "gm:old" }),
    reason("AWAKENING_GRANT_UNAVAILABLE"));
  const exception = actor("humano", { id: "exc", grants: [gmGrant()], selections: [legacy("celestial", "gm:one")] });
  await assert.rejects(command(exception, { transactionId: "c2", operation: "confirm", passiveId: "celestial", grantId: "gm:one" }),
    reason("PASSIVE_EXCEPTION_NOT_TRANSFERABLE"));
  const low = actor("humano", { id: "low", level: 2, grants: [gmGrant()], selections: [legacy("virtus", "gm:one")] });
  await assert.rejects(command(low, { transactionId: "c3", operation: "confirm", passiveId: "virtus", grantId: "gm:one" }),
    reason("PASSIVE_LEVEL_LOCKED"));
  for (const current of [full, exception, low]) assert.equal(current.updates.length, 0);
});

test("M6-06c: confirmar con un cupo vencido reasigna un cupo válido libre", async () => {
  const current = actor("humano", {
    grants: [gmGrant(), racialGrant("subyugador")],
    selections: [legacy("elemental", racialGrant("subyugador").grantId)]
  });
  await command(current, {
    transactionId: "reassign", operation: "confirm", passiveId: "elemental", grantId: racialGrant("subyugador").grantId
  });
  assert.equal(selections(current)[0].grantId, "gm:one");
});

test("M6-06d: descartar quita sólo la selección sin confirmar y nunca una activa", async () => {
  const current = actor("humano", {
    grants: [gmGrant()], selections: [chosen("elemental", "gm:one"), legacy("virtus", "gm:old", 2)]
  });
  await command(current, { transactionId: "d1", operation: "discard", passiveId: "virtus", grantId: "gm:old" });
  assert.deepEqual(selections(current).map(entry => entry.passiveId), ["elemental"]);
  await assert.rejects(command(current, { transactionId: "d2", operation: "discard", passiveId: "elemental", grantId: "gm:one" }),
    reason("AWAKENING_SELECTION_NOT_PENDING"));
  assert.equal(selections(current).length, 1);
});

test("M6-07: dos elecciones simultáneas con un cupo; sólo una se acepta", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  const results = await Promise.allSettled([
    command(current, { transactionId: "s1", passiveId: "elemental" }),
    command(current, { transactionId: "s2", passiveId: "virtus" })
  ]);
  assert.deepEqual(results.map(result => result.status), ["fulfilled", "rejected"]);
  assert.equal(results[1].reason.reasonCode, "AWAKENING_GRANT_UNAVAILABLE");
  assert.equal(selections(current).length, 1);
});

test("M6-08: reenviar la misma elección no la duplica; reutilizar el identificador para otra se rechaza", async () => {
  const current = actor("oscuro", { grants: [gmGrant()] });
  const payload = { transactionId: "same", passiveId: "elemental" };
  await command(current, payload);
  const replay = await command(current, payload);
  assert.equal(replay.replayed, true);
  assert.equal(selections(current).length, 1);
  await assert.rejects(command(current, { transactionId: "same", passiveId: "virtus" }), reason("TRANSACTION_CONFLICT"));
  assert.equal(selections(current).length, 1);
});

test("M6-09: si la raza nueva trae la pasiva elegida, el efecto no se duplica", async () => {
  const current = actor("humano", { grants: [gmGrant()], selections: [chosen("elemental", "gm:one")] });
  await changeRace(current, "gnomo", "to-gnomo");
  assert.deepEqual(activeIds(current), ["elemental"]);
  assert.equal(service.getAwakeningState(current).inactiveSelections[0].reason, "RACIAL_PASSIVE_DUPLICATE");
  await changeRace(current, "humano", "to-human");
  assert.deepEqual(activeIds(current), ["prodigio", "elemental"]);
});

test("el nivel insuficiente desactiva hasta recuperarlo", () => {
  const current = actor("humano", { grants: [gmGrant()], selections: [chosen("virtus", "gm:one")] });
  assert.deepEqual(awakenedIds(current), ["virtus"]);
  current.system.recursos.nivel = 2;
  assert.deepEqual(awakenedIds(current), []);
  assert.equal(service.getAwakeningState(current).inactiveSelections[0].reason, "PASSIVE_LEVEL_LOCKED");
  current.system.recursos.nivel = 3;
  assert.deepEqual(awakenedIds(current), ["virtus"]);
});

test("el orden de activación es por fecha y luego por cupo, no por posición guardada", () => {
  const current = actor("humano", {
    grants: [gmGrant()],
    selections: [chosen("virtus", "z", 5), chosen("elemental", "b", 5), chosen("frenesi", "a", 9)]
  });
  assert.deepEqual(awakenedIds(current), ["elemental"]);
});

test("AC-32: elegir un Despertar no cambia la capacidad; su efecto sí se aplica", () => {
  for (const race of getAllRaceDefinitions()) {
    const expected = ["oscuro", "iluminado"].includes(race.technicalId) ? 2 : 1;
    const current = actor(race.technicalId, {
      grants: [gmGrant()], selections: [chosen("subyugador", "gm:one"), chosen("infinito", "gm:one", 2)]
    });
    assert.equal(service.getEffectiveAwakeningCapacity(current), expected, race.technicalId);
    assert.equal(service.getAwakeningState(current).capacity, expected);
    assert.equal(getAttributeCap(current), 10, race.technicalId);
  }
});

test("sólo un GM opera el Despertar y el payload es exacto", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  await assert.rejects(command(current, { transactionId: "p1", passiveId: "elemental" }, { requestingUserId: "owner" }), /GM/);
  await assert.rejects(command(current, { transactionId: "p2", passiveId: "elemental", activationVersion: 1 }), /inválido/);
  await assert.rejects(command(current, { transactionId: "p3", passiveId: "elemental", grantId: "gm:one" }), /inválido/);
  await assert.rejects(command(current, { transactionId: "p4", passiveId: "elemental", operation: "replace" }), /inválid/);
  await assert.rejects(command(current, { transactionId: "p5", passiveId: "no_existe" }), reason("PASSIVE_UNKNOWN"));
  await assert.rejects(command(current, { transactionId: "p6", passiveId: "prodigio" }), reason("PASSIVE_DUPLICATE"));
  assert.equal(current.updates.length, 0);
});

test("un GM que no es el Primary no escribe", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  const injector = createAuthorityFaultInjector({ users });
  injector.relay();
  try {
    await assert.rejects(command(current, { transactionId: "not-primary", passiveId: "elemental" }), reason("NOT_PRIMARY_GM"));
    assert.equal(current.updates.length, 0);
  } finally { injector.restore(); }
});

test("relevo de autoridad en cada escritura previa: la selección no se persiste", async () => {
  // 1 begin · 2 prepared · 3 applying · 4 resource-write-intent
  for (const nth of [1, 2, 3, 4]) {
    resetActorResourceServiceForTests();
    const current = actor("humano", { id: `relay-${nth}`, grants: [gmGrant()] });
    const injector = createAuthorityFaultInjector({ users });
    const hook = injector.at(() => true, nth);
    const original = current.setFlag;
    current.setFlag = async function (...args) { await original.apply(this, args); hook(); };
    const uninstall = injector.install();
    try {
      await assert.rejects(command(current, { transactionId: `relay-${nth}`, passiveId: "elemental" }));
      assert.ok(injector.relayed);
      assert.equal(current.updates.length, 0, `corte ${nth}`);
      assert.deepEqual(injector.startedAfterRelay(), []);
      // El recibo interrumpido no bloquea al personaje: el Primary nuevo puede elegir.
      current.setFlag = original;
      game.user = users.get("a-gm");
      await command(current, { transactionId: `retry-${nth}`, passiveId: "elemental" }, { requestingUserId: "a-gm" });
      assert.equal(selections(current).length, 1);
    } finally { uninstall(); injector.restore(); game.user = users.get("gm"); }
  }
});

test("la selección se expone como command con su acción de socket y el Primary la ejecuta", async () => {
  assert.equal(getProgressionCommandForSocketAction("mtrolUpdateAwakeningSelection"), "progression.awakening-selection");
  const calls = [];
  const registry = new CommandRegistry();
  registerProgressionCommands(registry, {
    updateAwakeningSelection: async (...args) => { calls.push(args); return { changed: true }; }
  });
  const payload = { actorUuid: "Actor.a", transactionId: "domain", operation: "choose", passiveId: "elemental" };
  const envelope = { command: "progression.awakening-selection", transactionId: "transport", payload };
  assert.deepEqual(await registry.dispatch(envelope, { requestingUserId: "gm", isPrimaryGM: true }), { receipt: { changed: true } });
  assert.deepEqual(calls, [[payload, { requestingUserId: "gm" }]]);
  await assert.rejects(registry.dispatch(envelope, { requestingUserId: "gm", isPrimaryGM: false }), /Primary GM/);
});

test("el esquema guarda activationVersion nulo por defecto", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../models/personaje-model.js", import.meta.url), "utf8");
  assert.match(source, /activationVersion: new fields\.NumberField\(\{ required: false, nullable: true, initial: null, integer: true, min: 1 \}\)/);
});
