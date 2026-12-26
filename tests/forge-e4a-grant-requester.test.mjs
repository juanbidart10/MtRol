// FORGE-01 · E4a — P1-E4A-02 (otorgamiento) y P1-E4A-03 (permisos del solicitante).
import test from "node:test";
import assert from "node:assert/strict";
import { createAuthorityFaultInjector } from "./helpers/authority-fault-injection.mjs";

globalThis.foundry = {
  utils: {
    deepClone: value => value === undefined ? undefined : structuredClone(value),
    randomID: () => "forge-e4a-g"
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
const grants = current => current.system.awakening.grants;
const reason = code => error => error?.reasonCode === code;
const recovery = error => error?.reasonCode === "RECOVERY_REQUIRED";
const forbidden = reason("AWAKENING_FORBIDDEN");
const grant = (current, transactionId, requestingUserId = "gm") => service.grantAwakeningSlotAuthoritative(
  { actorUuid: current.uuid, transactionId, source: "normalNarrative", reason: "Hito" }, { requestingUserId });
const choose = (current, transactionId, requestingUserId = "gm", passiveId = "elemental") =>
  service.updateAwakeningSelectionAuthoritative(
    { actorUuid: current.uuid, operation: "choose", transactionId, passiveId }, { requestingUserId });

function onceUpdate(current, behaviour) {
  const real = current.update;
  current.update = async function (changes, options) {
    current.update = real;
    return behaviour.call(this, changes, options, real);
  };
}

const GM2 = Object.freeze({ id: "gm-2", isGM: true, active: true });
const demote = () => { users.get("gm-2").isGM = false; };

test.beforeEach(() => {
  actors.clear();
  resetActorResourceServiceForTests();
  users.set("gm-2", { ...GM2 });
  game.user = users.get("gm");
});
test.after(() => users.delete("gm-2"));

// ---------- P1-E4A-02: otorgamiento ----------

test("G-01 (repro Codex) update devuelve null sin persistir el cupo: rechazo; el reenvío también rechaza; uno nuevo otorga", async () => {
  const current = actor("humano");
  onceUpdate(current, async () => null);
  await assert.rejects(grant(current, "g-null"), reason("AWAKENING_WRITE_NOT_APPLIED"));
  assert.equal(grants(current).length, 0);
  await assert.rejects(grant(current, "g-null"), reason("TRANSACTION_FAILED"));
  assert.equal(grants(current).length, 0);
  const fresh = await grant(current, "g-null-2");
  assert.equal(fresh.authorized, true);
  assert.equal(grants(current).length, 1);
  const replay = await grant(current, "g-null-2");
  assert.equal(replay.replayed, true);
  assert.equal(grants(current).length, 1, "idempotente");
});

test("G-02 cancelación (undefined sin cambios): rechazo sin cupo", async () => {
  const current = actor("humano");
  onceUpdate(current, async () => undefined);
  await assert.rejects(grant(current, "g-cancel"), reason("AWAKENING_WRITE_NOT_APPLIED"));
  assert.equal(grants(current).length, 0);
});

test("G-03 documento devuelto sin cupo persistido: en revisión, el reenvío no lo da por hecho", async () => {
  const current = actor("humano");
  onceUpdate(current, async function () { return this; });
  await assert.rejects(grant(current, "g-stripped"), reason("AWAKENING_WRITE_UNCONFIRMED"));
  await assert.rejects(grant(current, "g-stripped"), recovery);
  assert.equal(grants(current).length, 0);
});

test("G-04 excepción tras el envío con el cupo persistido: el reenvío reconcilia sin escribir de nuevo", async () => {
  const current = actor("humano");
  onceUpdate(current, async function (changes, options, real) {
    await real.call(this, changes, options);
    throw new Error("corte después de aplicar");
  });
  await assert.rejects(grant(current, "g-landed"));
  const writes = current.updates.length;
  const retry = await grant(current, "g-landed");
  assert.equal(retry.reconciled, true);
  assert.equal(retry.grantId, "gm:g-landed");
  assert.equal(current.updates.length, writes);
  assert.equal(grants(current).length, 1);
});

test("G-05 excepción tras el envío sin efecto: ambiguo, el reenvío no libera ni reescribe", async () => {
  const current = actor("humano");
  onceUpdate(current, async () => { throw new Error("corte antes de aplicar"); });
  await assert.rejects(grant(current, "g-lost"));
  const writes = current.updates.length;
  await assert.rejects(grant(current, "g-lost"), recovery);
  assert.equal(current.updates.length, writes);
  assert.equal(grants(current).length, 0);
});

test("G-06 relevo de Primary: el Primary nuevo reconcilia con evidencia o deja en revisión, sin escribir", async () => {
  for (const landed of [true, false]) {
    resetActorResourceServiceForTests();
    const current = actor("humano", { id: `g-relay-${landed}` });
    onceUpdate(current, async function (changes, options, real) {
      if (landed) await real.call(this, changes, options);
      throw new Error("Primary anterior caído");
    });
    await assert.rejects(grant(current, `g-relay-${landed}`));
    const injector = createAuthorityFaultInjector({ users });
    injector.relay();
    game.user = users.get("a-gm");
    try {
      const writes = current.updates.length;
      if (landed) assert.equal((await grant(current, `g-relay-${landed}`, "a-gm")).reconciled, true);
      else await assert.rejects(grant(current, `g-relay-${landed}`, "a-gm"), recovery);
      assert.equal(grants(current).length, landed ? 1 : 0);
      assert.equal(current.updates.length, writes);
    } finally { injector.restore(); game.user = users.get("gm"); }
  }
});

test("G-07 dos otorgamientos simultáneos con capacidad 1: uno solo persiste", async () => {
  const current = actor("humano");
  const results = await Promise.allSettled([grant(current, "g-a"), grant(current, "g-b")]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.match(results.find(r => r.status === "rejected").reason.message, /capacidad/);
  assert.equal(grants(current).length, 1);
});

// ---------- P1-E4A-03: permisos del solicitante ----------

for (const [label, run, seed] of [
  ["selección", (c, tx) => choose(c, tx, "gm-2"), () => [gmGrant()]],
  ["otorgamiento", (c, tx) => grant(c, tx, "gm-2"), () => []]
]) {
  test(`R-01 ${label} (repro Codex): rol GM retirado durante fromUuid → rechazo y cero escrituras`, async () => {
    const current = actor("humano", { grants: seed() });
    const original = globalThis.fromUuid;
    globalThis.fromUuid = async uuid => { const found = await original(uuid); demote(); return found; };
    try { await assert.rejects(run(current, "r-from"), forbidden); }
    finally { globalThis.fromUuid = original; }
    assert.equal(current.updates.length, 0);
  });

  test(`R-02 ${label}: solicitante eliminado durante fromUuid → rechazo y cero escrituras`, async () => {
    const current = actor("humano", { grants: seed() });
    const original = globalThis.fromUuid;
    globalThis.fromUuid = async uuid => { const found = await original(uuid); users.delete("gm-2"); return found; };
    try { await assert.rejects(run(current, "r-deleted"), forbidden); }
    finally { globalThis.fromUuid = original; }
    assert.equal(current.updates.length, 0);
  });

  test(`R-03 ${label}: rol retirado mientras espera en la cola del actor → rechazo; el anterior queda`, async () => {
    const current = actor("oscuro", { grants: [gmGrant()] });
    onceUpdate(current, async function (changes, options, real) {
      const result = await real.call(this, changes, options);
      demote();
      return result;
    });
    const [first, second] = await Promise.allSettled([
      choose(current, "r-first"), run(current, "r-queued")
    ]);
    assert.equal(first.status, "fulfilled");
    assert.equal(second.status, "rejected");
    assert.ok(forbidden(second.reason), second.reason?.message);
    assert.equal(current.updates.length, 1);
  });

  test(`R-04 ${label}: rol retirado en la frontera inmediata (tras registrar la intención) → cero escrituras`, async () => {
    const current = actor("humano", { grants: seed() });
    const original = current.setFlag;
    current.setFlag = async function (scope, key, value) {
      await original.call(this, scope, key, value);
      if (/awakening-(write|grant)-intent/.test(JSON.stringify(value))) demote();
    };
    await assert.rejects(run(current, "r-boundary"), forbidden);
    assert.equal(current.updates.length, 0);
  });
}

test("R-05 control: GM estable que no es Primary sigue rechazado por la validación independiente del Primary", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  game.user = users.get("gm-2");
  await assert.rejects(choose(current, "r-not-primary", "gm-2"), reason("NOT_PRIMARY_GM"));
  assert.equal(current.updates.length, 0);
});

test("R-06 control: GM estable con Primary válido elige y otorga", async () => {
  const current = actor("humano", { grants: [gmGrant()] });
  assert.equal((await choose(current, "r-ok", "gm-2")).authorized, true);
  const fresh = actor("humano", { id: "r-ok-fresh" });
  assert.equal((await grant(fresh, "r-ok-g", "gm-2")).authorized, true);
  assert.equal(grants(fresh).length, 1);
});
