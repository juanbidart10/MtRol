// FORGE-01 · E4a — P1-E4A-01: confirmación efectiva de la escritura de Despertar.
import test from "node:test";
import assert from "node:assert/strict";
import { createAuthorityFaultInjector } from "./helpers/authority-fault-injection.mjs";

globalThis.foundry = {
  utils: {
    deepClone: value => value === undefined ? undefined : structuredClone(value),
    randomID: () => "forge-e4a-w"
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


const selections = current => current.system.awakening.selections;
const reason = code => error => error?.reasonCode === code;
const recovery = error => error?.reasonCode === "RECOVERY_REQUIRED";
const choose = (current, transactionId, extra = {}, requestingUserId = "gm") =>
  service.updateAwakeningSelectionAuthoritative(
    { actorUuid: current.uuid, operation: "choose", transactionId, passiveId: "elemental", ...extra },
    { requestingUserId });

// Sustituye la escritura del doble para un solo envío.
function onceUpdate(current, behaviour) {
  const real = current.update;
  current.update = async function (changes, options) {
    current.update = real;
    return behaviour.call(this, changes, options, real);
  };
}

test.beforeEach(() => {
  actors.clear();
  resetActorResourceServiceForTests();
  game.user = users.get("gm");
});

test("W-01 choose: update devuelve null sin escribir → rechazo explícito; el reenvío del mismo transactionId también rechaza y no bloquea un intento nuevo", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  onceUpdate(current, async () => null);
  await assert.rejects(choose(current, "tx-null"), reason("AWAKENING_WRITE_NOT_APPLIED"));
  assert.equal(selections(current).length, 0);
  // Codex: antes el reenvío devolvía éxito sin selección persistida.
  await assert.rejects(choose(current, "tx-null"), reason("TRANSACTION_FAILED"));
  assert.equal(selections(current).length, 0);
  const fresh = await choose(current, "tx-null-2");
  assert.equal(fresh.authorized, true);
  assert.equal(selections(current).length, 1, "el intento nuevo persiste de verdad");
  const again = await choose(current, "tx-null-2");
  assert.equal(again.replayed, true);
  assert.equal(selections(current).length, 1);
});

test("W-02 choose: cancelación (update devuelve undefined, hook que cancela) → rechazo, sin selección", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  onceUpdate(current, async () => undefined);
  await assert.rejects(choose(current, "tx-cancel"), reason("AWAKENING_WRITE_NOT_APPLIED"));
  assert.equal(selections(current).length, 0);
});

for (const operation of ["confirm", "discard"]) {
  test(`W-03 ${operation}: resultado vacío sin escribir → rechazo y estado intacto`, async () => {
    const pending = chosen("elemental", "gm:one", 1, null);
    const current = actor("humano", { grants: [gmGrant()], selections: [pending] });
    const before = structuredClone(selections(current));
    onceUpdate(current, async () => null);
    await assert.rejects(service.updateAwakeningSelectionAuthoritative({
      actorUuid: current.uuid, operation, transactionId: `tx-${operation}`, passiveId: "elemental", grantId: "gm:one"
    }, { requestingUserId: "gm" }), reason("AWAKENING_WRITE_NOT_APPLIED"));
    assert.deepEqual(selections(current), before);
  });
}

test("W-04 update devuelve un documento pero el estado no cambia → no hay éxito; queda en revisión y el reenvío no lo da por hecho", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  onceUpdate(current, async function () { return this; });
  await assert.rejects(choose(current, "tx-stripped"), reason("AWAKENING_WRITE_UNCONFIRMED"));
  assert.equal(selections(current).length, 0);
  await assert.rejects(choose(current, "tx-stripped"), recovery);
  assert.equal(selections(current).length, 0);
});

test("W-05 excepción después del envío con el efecto persistido → el reenvío reconcilia por evidencia, sin segunda escritura", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  onceUpdate(current, async function (changes, options, real) {
    await real.call(this, changes, options);
    throw new Error("socket cortado después de aplicar");
  });
  await assert.rejects(choose(current, "tx-landed"));
  assert.equal(selections(current).length, 1);
  const writes = current.updates.length;
  const retry = await choose(current, "tx-landed");
  assert.equal(retry.authorized, true);
  assert.equal(retry.reconciled, true);
  assert.equal(current.updates.length, writes, "sin escritura nueva");
  assert.equal(selections(current).length, 1);
});

test("W-06 excepción después del envío sin efecto → ambiguo: el reenvío no libera ni reescribe", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  onceUpdate(current, async () => { throw new Error("socket cortado antes de aplicar"); });
  await assert.rejects(choose(current, "tx-lost"));
  const writes = current.updates.length;
  await assert.rejects(choose(current, "tx-lost"), recovery);
  assert.equal(current.updates.length, writes);
  assert.equal(selections(current).length, 0);
});

test("W-07 cambio de Primary: el Primary nuevo reconcilia con evidencia o deja en revisión, nunca reescribe", async () => {
  for (const landed of [true, false]) {
    resetActorResourceServiceForTests();
    const current = actor("humano", { id: `relay-${landed}`, grants: [gmGrant()] });
    onceUpdate(current, async function (changes, options, real) {
      if (landed) await real.call(this, changes, options);
      throw new Error("Primary anterior caído");
    });
    await assert.rejects(choose(current, `tx-relay-${landed}`));
    const injector = createAuthorityFaultInjector({ users });
    injector.relay();
    game.user = users.get("a-gm");
    try {
      const writes = current.updates.length;
      if (landed) {
        const retry = await choose(current, `tx-relay-${landed}`, {}, "a-gm");
        assert.equal(retry.reconciled, true);
        assert.equal(selections(current).length, 1);
      } else {
        await assert.rejects(choose(current, `tx-relay-${landed}`, {}, "a-gm"), recovery);
        assert.equal(selections(current).length, 0);
      }
      assert.equal(current.updates.length, writes, "el Primary nuevo no escribe");
    } finally { injector.restore(); game.user = users.get("gm"); }
  }
});

test("W-08 un reenvío con otro passiveId no reutiliza la evidencia de la intención", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  onceUpdate(current, async function (changes, options, real) {
    await real.call(this, changes, options);
    throw new Error("corte");
  });
  await assert.rejects(choose(current, "tx-other"));
  await assert.rejects(choose(current, "tx-other", { passiveId: "virtus" }));
  assert.deepEqual(selections(current).map(entry => entry.passiveId), ["elemental"]);
});
