// R9 — Sonda Codex QA R8 (PR #6, review 6246228520) como regresión permanente:
// relevo observado sólo vía resolvePrimaryGM() en un microtask durante B, regreso
// a A observado en otro microtask, y updateAuthority con el scope anterior. Sin
// crear ni validar contextos durante B. Esperado: ningún Scene.setFlag.
import test from "node:test";
import assert from "node:assert/strict";

class UserCollection extends Map { [Symbol.iterator]() { return this.values(); } }
const users = new UserCollection([
  ["a-gm", { id: "a-gm", isGM: true, active: false }],
  ["gm", { id: "gm", isGM: true, active: true }]
]);
globalThis.game = { user: users.get("gm"), users };
globalThis.foundry = { utils: { deepClone: v => structuredClone(v), randomID: () => "r9g" } };

const { GROUND_SCHEMA_VERSION, GROUND_VISIBILITY, GROUND_APPEARANCE_MODE, GROUND_LIFECYCLE, createGroundId } =
  await import("../scripts/ground/ground-schema.js");
const { GROUND_PUBLIC_FLAG, GROUND_AUTHORITY_FLAG, GroundSceneFlagStorage, GroundPersistencePrimitive } =
  await import("../scripts/ground/ground-repository.js");
const { createItemTransferSnapshot } = await import("../scripts/items/item-transfer-data.js");
const { authorityService } = await import("../scripts/core/authority-service.js");
const { createAuthorityScope } = await import("../scripts/runtime/authority-boundary.js");
const { createAuthorityFaultInjector } = await import("./helpers/authority-fault-injection.mjs");

const injector = createAuthorityFaultInjector({ users });
const microtask = fn => new Promise(resolve => queueMicrotask(() => { fn(); resolve(); }));

test("R9-G Codex: A→B→A observado por resolvePrimaryGM en microtasks ⇒ updateAuthority con scope anterior sin setFlag", async () => {
  injector.reset();
  const scene = { id: "scene-a", flags: {}, writes: [],
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { this.writes.push(key); (this.flags[scope] ??= {})[key] = structuredClone(value); return value; } };
  const resolveScene = id => (id === scene.id ? scene : null);
  const repository = new GroundPersistencePrimitive({
    publicStorage: new GroundSceneFlagStorage({ flagKey: GROUND_PUBLIC_FLAG, recordKind: "public", resolveScene }),
    authorityStorage: new GroundSceneFlagStorage({ flagKey: GROUND_AUTHORITY_FLAG, recordKind: "authority", resolveScene })
  });
  const groundId = createGroundId({ worldId: "world-one", idGenerator: n => "AbCdEfGhIjKlMnOpQrStUvWx".slice(0, n) });
  const base = { schemaVersion: GROUND_SCHEMA_VERSION, groundId, sceneId: "scene-a", position: { x: 100, y: 200 },
    visibility: GROUND_VISIBILITY.HIDDEN, pickupEnabled: true,
    appearance: { mode: GROUND_APPEARANCE_MODE.GENERIC, img: "systems/mtrol/assets/item.svg" } };
  const context = authorityService.createWriteContext();
  const validate = () => authorityService.validateWriteContext(context);
  await repository.create({ publicProjection: { ...base }, authorityRecord: { ...base, lifecycle: GROUND_LIFECYCLE.PENDING, quantity: 1,
    itemSnapshot: createItemTransferSnapshot({ uuid: "Actor.s.Item.i",
      toObject: () => ({ _id: "i", name: "Daga", type: "objeto", system: { cantidad: 1 }, flags: {}, effects: [] }) }),
    provenance: { sourceActorUuid: "Actor.s", sourceItemUuid: "Actor.s.Item.i", createdBy: "gm", createdAt: 1, operationId: "op-r9" },
    recoveryEvidence: { transactionId: null, checkpoints: [], reasonCode: null } } }, { assertAuthority: validate });
  const scope = createAuthorityScope(context);
  const before = scene.writes.length;
  injector.relay();
  await microtask(() => assert.equal(authorityService.resolvePrimaryGM().id, "a-gm"));
  injector.restore();
  await microtask(() => assert.equal(authorityService.resolvePrimaryGM().id, "gm"));
  await assert.rejects(repository.updateAuthority("scene-a", groundId, { position: { x: 1, y: 1 } }, { authority: scope }),
    error => error?.reasonCode === "AUTHORITY_CONTEXT_STALE");
  assert.deepEqual(scene.writes.slice(before), []);
});
