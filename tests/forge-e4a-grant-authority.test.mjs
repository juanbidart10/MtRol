// FORGE-01 · E4a — P1-E4A-04: el otorgamiento exige un Primary vigente en la frontera de escritura.
import test from "node:test";
import assert from "node:assert/strict";
import { createAuthorityFaultInjector } from "./helpers/authority-fault-injection.mjs";

globalThis.foundry = {
  utils: {
    deepClone: value => value === undefined ? undefined : structuredClone(value),
    randomID: () => "forge-e4a-a"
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


const grants = current => current.system.awakening.grants;
const reason = code => error => error?.reasonCode === code;
const authorityLost = error => ["NOT_PRIMARY_GM", "AUTHORITY_CONTEXT_STALE"].includes(error?.reasonCode);
const grant = (current, transactionId, requestingUserId = "gm") => service.grantAwakeningSlotAuthoritative(
  { actorUuid: current.uuid, transactionId, source: "normalNarrative", reason: "Hito" }, { requestingUserId });

let injector;
test.beforeEach(() => {
  actors.clear();
  resetActorResourceServiceForTests();
  game.user = users.get("gm");
  injector = createAuthorityFaultInjector({ users });
});
test.afterEach(() => { injector.restore(); game.user = users.get("gm"); });

function relayAfterIntent(current) {
  const original = current.setFlag;
  current.setFlag = async function (scope, key, value) {
    await original.call(this, scope, key, value);
    if (JSON.stringify(value).includes("awakening-grant-intent")) injector.relay();
  };
  return () => { current.setFlag = original; };
}

test("A-01 (repro Codex) relevo después de persistir la intención y antes de update: sin escritura; el Primary nuevo otorga", async () => {
  const current = actor("humano");
  const undo = relayAfterIntent(current);
  await assert.rejects(grant(current, "a-intent"), authorityLost);
  undo();
  assert.equal(current.updates.length, 0, "el Primary caducado no escribe");
  assert.equal(grants(current).length, 0);
  // Sin efecto: el intento no bloquea al Primary siguiente.
  game.user = users.get("a-gm");
  const fresh = await grant(current, "a-intent-2", "a-gm");
  assert.equal(fresh.authorized, true);
  assert.equal(grants(current).length, 1);
  assert.equal((await grant(current, "a-intent-2", "a-gm")).replayed, true, "idempotente");
  assert.equal(grants(current).length, 1);
});

test("A-02 relevo mientras el pedido espera en la cola del actor: el pendiente no escribe", async () => {
  const current = actor("oscuro");
  const real = current.update;
  current.update = async function (changes, options) {
    current.update = real;
    const result = await real.call(this, changes, options);
    injector.relay();
    return result;
  };
  const [first, second] = await Promise.allSettled([grant(current, "a-first"), grant(current, "a-queued")]);
  assert.equal(first.status, "fulfilled");
  assert.equal(second.status, "rejected");
  assert.ok(authorityLost(second.reason), second.reason?.message);
  assert.equal(current.updates.length, 1);
  assert.equal(grants(current).length, 1);
});

test("A-03 un cliente que no es Primary al entrar no otorga", async () => {
  const current = actor("humano");
  injector.relay();
  await assert.rejects(grant(current, "a-entry"), reason("NOT_PRIMARY_GM"));
  assert.equal(current.updates.length, 0);
});

test("A-04 relevo después del envío: la escritura ya despachada se confirma una sola vez y no se repite", async () => {
  const current = actor("humano");
  const real = current.update;
  current.update = async function (changes, options) {
    current.update = real;
    const result = await real.call(this, changes, options);
    injector.relay();
    return result;
  };
  const first = await grant(current, "a-sent");
  assert.equal(first.changed, true);
  assert.equal(grants(current).length, 1);
  game.user = users.get("a-gm");
  const replay = await grant(current, "a-sent", "a-gm");
  assert.equal(replay.replayed, true);
  assert.equal(current.updates.length, 1, "sin segunda escritura");
});

test("A-05 la pérdida del permiso del solicitante en la frontera tampoco bloquea al personaje", async () => {
  const current = actor("humano");
  users.set("gm-2", { id: "gm-2", isGM: true, active: true });
  try {
    const original = current.setFlag;
    current.setFlag = async function (scope, key, value) {
      await original.call(this, scope, key, value);
      if (JSON.stringify(value).includes("awakening-grant-intent")) users.get("gm-2").isGM = false;
    };
    await assert.rejects(grant(current, "a-forbidden", "gm-2"), reason("AWAKENING_FORBIDDEN"));
    current.setFlag = original;
    assert.equal(current.updates.length, 0);
    assert.equal((await grant(current, "a-after")).authorized, true);
    assert.equal(grants(current).length, 1);
  } finally { users.delete("gm-2"); }
});
