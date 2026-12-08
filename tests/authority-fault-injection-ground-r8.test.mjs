// R8 — Frontera de autoridad en los dos storages Ground (sonda Codex P1:
// ground-repository.js `await assertAuthority()` → `Scene.setFlag`). El relevo
// ocurre en la continuación del guard: la escritura no debe iniciarse con la
// autoridad caducada. Se verifica con el probe R7 y con las escrituras reales.
import test from "node:test";
import assert from "node:assert/strict";

class UserCollection extends Map { [Symbol.iterator]() { return this.values(); } }
const users = new UserCollection([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }]
]);
globalThis.game = { user: users.get("gm"), users };
globalThis.foundry = { utils: { deepClone: v => structuredClone(v), randomID: () => "r8" } };

const { GROUND_SCHEMA_VERSION, GROUND_VISIBILITY, GROUND_APPEARANCE_MODE, GROUND_LIFECYCLE, createGroundId } =
  await import("../scripts/ground/ground-schema.js");
const { GROUND_PUBLIC_FLAG, GROUND_AUTHORITY_FLAG, GroundSceneFlagStorage, GroundPersistencePrimitive } =
  await import("../scripts/ground/ground-repository.js");
const { createItemTransferSnapshot } = await import("../scripts/items/item-transfer-data.js");
const { authorityService } = await import("../scripts/core/authority-service.js");
const { createAuthorityScope } = await import("../scripts/runtime/authority-boundary.js");
const { createAuthorityFaultInjector } = await import("./helpers/authority-fault-injection.mjs");

const injector = createAuthorityFaultInjector({ users });
let seq = 0;
const isStale = error => error?.name === "AuthorityBoundaryError" && error?.reasonCode === "AUTHORITY_CONTEXT_STALE";

function ids() {
  const token = `AbCdEfGhIjKlMnOpQrSt${String(++seq).padStart(4, "0")}`;
  return createGroundId({ worldId: "world-one", idGenerator: length => token.slice(0, length) });
}
function pair(groundId) {
  const base = {
    schemaVersion: GROUND_SCHEMA_VERSION, groundId, sceneId: "scene-a", position: { x: 100, y: 200 },
    visibility: GROUND_VISIBILITY.HIDDEN, pickupEnabled: true,
    appearance: { mode: GROUND_APPEARANCE_MODE.GENERIC, img: "systems/mtrol/assets/item.svg" }
  };
  return {
    publicProjection: { ...base },
    authorityRecord: {
      ...base, lifecycle: GROUND_LIFECYCLE.PENDING, quantity: 1,
      itemSnapshot: createItemTransferSnapshot({ uuid: "Actor.s.Item.i",
        toObject: () => ({ _id: "i", name: "Daga", type: "objeto", system: { cantidad: 1 }, flags: {}, effects: [] }) }),
      provenance: { sourceActorUuid: "Actor.s", sourceItemUuid: "Actor.s.Item.i", createdBy: "gm", createdAt: 1, operationId: `op-${seq}` },
      recoveryEvidence: { transactionId: null, checkpoints: [], reasonCode: null }
    }
  };
}
function setup() {
  injector.reset();
  const scene = { id: "scene-a", flags: {}, writes: [],
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { this.writes.push(key); this.flags[scope] ??= {}; this.flags[scope][key] = structuredClone(value); return value; } };
  const resolveScene = id => (id === scene.id ? scene : null);
  const repository = new GroundPersistencePrimitive({
    publicStorage: new GroundSceneFlagStorage({ flagKey: GROUND_PUBLIC_FLAG, recordKind: "public", resolveScene }),
    authorityStorage: new GroundSceneFlagStorage({ flagKey: GROUND_AUTHORITY_FLAG, recordKind: "authority", resolveScene })
  });
  const context = authorityService.createWriteContext();
  const validate = () => authorityService.validateWriteContext(context);
  return { scene, repository, context, validate };
}
// Guard síncrono cuyo await deja correr un relevo antes de la continuación (sonda Codex).
const relayAfterGuard = (validate, nth = 1) => {
  let calls = 0;
  return () => { validate(); if (++calls === nth) queueMicrotask(() => injector.relay()); return true; };
};

test("R8-G1 sonda Codex: relevo tras el guard de updateAuthority ⇒ sin Scene.setFlag", async () => {
  const fx = setup();
  const groundId = ids();
  await fx.repository.create(pair(groundId), { assertAuthority: fx.validate });
  const before = fx.scene.writes.length;
  const uninstall = injector.install();
  try {
    await assert.rejects(fx.repository.updateAuthority("scene-a", groundId, { position: { x: 5, y: 5 } },
      { assertAuthority: relayAfterGuard(fx.validate) }), isStale);
  } finally { uninstall(); }
  assert.equal(fx.scene.writes.length, before, "escritura real no iniciada");
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.equal(fx.scene.flags.mtrol[GROUND_AUTHORITY_FLAG].records[groundId].position.x, 100);
});

test("R8-G2 updatePublic y replacePublicProjection: relevo tras el guard ⇒ sin escritura pública", async () => {
  const fx = setup();
  const groundId = ids();
  await fx.repository.create(pair(groundId), { assertAuthority: fx.validate });
  const before = fx.scene.writes.length;
  await assert.rejects(fx.repository.updatePublic("scene-a", groundId, { position: { x: 7, y: 7 } },
    { assertAuthority: relayAfterGuard(fx.validate) }), isStale);
  injector.restore();
  const fresh = authorityService.createWriteContext();
  const revisions = fx.repository.readWithRevisions("scene-a", groundId).revisions;
  await assert.rejects(fx.repository.replacePublicProjection("scene-a", groundId, { ...pair(groundId).publicProjection, position: { x: 9, y: 9 } }, {
    expectedPublicRevision: revisions.public, expectedAuthorityRevision: revisions.authority,
    assertAuthority: relayAfterGuard(() => authorityService.validateWriteContext(fresh))
  }), isStale);
  assert.equal(fx.scene.writes.length, before);
  assert.equal(fx.scene.flags.mtrol[GROUND_PUBLIC_FLAG].records[groundId].position.x, 100);
});

test("R8-G3 create: relevo entre la escritura authority y la pública ⇒ la pública no se inicia", async () => {
  const fx = setup();
  const groundId = ids();
  const uninstall = injector.install();
  try {
    // El primer guard (authority) pasa y su continuación persiste; el relevo cae antes de la pública.
    await assert.rejects(fx.repository.create(pair(groundId), { assertAuthority: relayAfterGuard(fx.validate, 2) }), isStale);
  } finally { uninstall(); }
  assert.deepEqual(fx.scene.writes, [GROUND_AUTHORITY_FLAG], "sólo la escritura previa al relevo");
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.ok(injector.startedBeforeRelay().some(entry => entry.label === "ground:authority:scene.setFlag"));
});

test("R8-G4 Primary vigente: las cuatro rutas persisten normalmente y quedan en el probe", async () => {
  const fx = setup();
  const groundId = ids();
  const uninstall = injector.install();
  try {
    await fx.repository.create(pair(groundId), { assertAuthority: fx.validate });
    await fx.repository.updateAuthority("scene-a", groundId, { position: { x: 1, y: 1 } }, { assertAuthority: fx.validate });
    await fx.repository.updatePublic("scene-a", groundId, { position: { x: 1, y: 1 } }, { authority: createAuthorityScope(fx.context) });
    const revisions = fx.repository.readWithRevisions("scene-a", groundId).revisions;
    await fx.repository.replacePublicProjection("scene-a", groundId, { ...pair(groundId).publicProjection, position: { x: 2, y: 2 } }, {
      expectedPublicRevision: revisions.public, expectedAuthorityRevision: revisions.authority, assertAuthority: fx.validate
    });
  } finally { uninstall(); }
  assert.equal(fx.scene.writes.length, 5);
  assert.equal(injector.log.filter(entry => entry.phase === "start" && entry.label.startsWith("ground:")).length, 5);
});

test("R8-G5 sin contexto (contrato ordinario previo): escribe sin probe autoritativo", async () => {
  const fx = setup();
  const groundId = ids();
  await fx.repository.create(pair(groundId));
  await fx.repository.updatePublic("scene-a", groundId, { position: { x: 3, y: 3 } });
  assert.equal(fx.scene.writes.length, 3);
});
