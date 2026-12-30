// PICKUP-01 (puro): proximidad por posición persistida y elegibilidad del pickup normal.
// Ground v1 sin cambios. V1-01: `pickupEnabled` heredado solo no acredita autorización.
// Pickup especial: NO-GO (PICKUP_SPECIAL_NOT_AVAILABLE). Sin Foundry, escrituras, red ni tiradas.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GROUND_SCHEMA_VERSION, GROUND_VISIBILITY, GROUND_APPEARANCE_MODE, GROUND_LIFECYCLE, createGroundId
} from "../scripts/ground/ground-schema.js";
import { createItemTransferSnapshot } from "../scripts/items/item-transfer-data.js";

const load = () => import("../scripts/ground/pickup-eligibility.js");
const GRID = Object.freeze({ type: "square", size: 100 });
const GROUND_ID = createGroundId({ worldId: "world-one", idGenerator: length => "AbCdEfGhIjKlMnOpQrStUvWx".slice(0, length) });
const OTHER_GROUND_ID = createGroundId({ worldId: "world-one", idGenerator: length => "ZyXwVuTsRqPoNmLkJiHgFeDc".slice(0, length) });

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function snapshot() {
  return createItemTransferSnapshot({
    uuid: "Actor.source.Item.source-item",
    toObject: () => ({ _id: "source-item", name: "Daga", type: "objeto", img: "items/d.webp", system: { cantidad: 1 }, flags: {}, effects: [] })
  });
}

function authority(overrides = {}) {
  return {
    schemaVersion: GROUND_SCHEMA_VERSION,
    groundId: GROUND_ID,
    sceneId: "scene-a",
    lifecycle: GROUND_LIFECYCLE.ACTIVE,
    position: { x: 250, y: 250 },
    visibility: GROUND_VISIBILITY.REVEALED,
    pickupEnabled: true,
    appearance: { mode: GROUND_APPEARANCE_MODE.REAL, img: "items/d.webp" },
    quantity: 1,
    itemSnapshot: snapshot(),
    provenance: { sourceActorUuid: "Actor.source", sourceItemUuid: "Actor.source.Item.source-item", createdBy: "gm-a", createdAt: 1, operationId: "drop-1" },
    recoveryEvidence: { transactionId: null, checkpoints: [], reasonCode: null },
    ...overrides
  };
}

function publicOf(record, overrides = {}) {
  return {
    schemaVersion: record.schemaVersion, groundId: record.groundId, sceneId: record.sceneId, position: record.position,
    visibility: record.visibility, pickupEnabled: record.pickupEnabled, appearance: record.appearance, ...overrides
  };
}

// Token en la celda (2,2) con posición persistida; x/y animados apuntan a otro lado (MOV-03).
const token = (overrides = {}) => ({ sceneId: "scene-a", x: 900, y: 900, _source: { x: 200, y: 200, width: 1, height: 1 }, ...overrides });

// Huella de identidad vigente del registro base (PK-QA-01 R2: se recalcula del registro de Authority).
const FP = (await load()).computeGroundIdentityFingerprint(authority());

function input(overrides = {}) {
  const record = overrides.authorityRecord ?? authority();
  return {
    mode: "normal",
    actor: { isOwner: true },
    token: token(),
    grid: GRID,
    ground: { authorityRecord: record, publicProjection: publicOf(record), revision: "rev-1", fingerprint: FP },
    pending: false,
    policyEvidence: { policyVersion: "1.5.0", groundId: GROUND_ID, revision: "rev-1", fingerprint: FP, provenanceOperationId: "drop-1", sceneId: "scene-a", status: "completed", intendedPickupEnabled: true },
    gmDecision: null,
    ...overrides
  };
}

// ---------- proximidad ----------
test("PICKUP proximidad: matriz de adyacencia en grilla cuadrada (misma celda y 8 vecinas sí; distancia 2 no)", async () => {
  const { isGroundWithinReach } = await load();
  for (let dx = -2; dx <= 2; dx += 1) {
    for (let dy = -2; dy <= 2; dy += 1) {
      const groundPosition = { x: 250 + dx * 100, y: 250 + dy * 100 };
      const result = isGroundWithinReach({ token: token(), groundSceneId: "scene-a", groundPosition, grid: GRID });
      const expected = Math.max(Math.abs(dx), Math.abs(dy)) <= 1;
      assert.equal(result.withinReach, expected, `dx=${dx} dy=${dy}`);
      assert.equal(result.code, expected ? null : "PICKUP_OUT_OF_REACH", `dx=${dx} dy=${dy}`);
      assert.equal(result.distance, Math.max(Math.abs(dx), Math.abs(dy)));
    }
  }
});

test("PICKUP proximidad: usa la posición persistida, no la animada; Token grande ocupa varias celdas", async () => {
  const { isGroundWithinReach } = await load();
  const near = isGroundWithinReach({ token: token(), groundSceneId: "scene-a", groundPosition: { x: 250, y: 250 }, grid: GRID });
  assert.equal(near.withinReach, true, "persistida (200,200) → misma celda");
  const animatedOnly = isGroundWithinReach({ token: { sceneId: "scene-a", x: 200, y: 200, _source: { x: 900, y: 900 } }, groundSceneId: "scene-a", groundPosition: { x: 250, y: 250 }, grid: GRID });
  assert.equal(animatedOnly.withinReach, false, "x/y animados no cuentan");
  const big = token({ _source: { x: 200, y: 200, width: 2, height: 2 } });
  assert.equal(isGroundWithinReach({ token: big, groundSceneId: "scene-a", groundPosition: { x: 450, y: 450 }, grid: GRID }).withinReach, true, "adyacente a la celda (3,3) del Token 2×2");
  assert.equal(isGroundWithinReach({ token: big, groundSceneId: "scene-a", groundPosition: { x: 550, y: 250 }, grid: GRID }).withinReach, false, "distancia 2 desde el borde");
});

test("PICKUP proximidad: otra escena, posiciones o grilla inválidas, gridless y hex", async () => {
  const { isGroundWithinReach } = await load();
  assert.equal(isGroundWithinReach({ token: token(), groundSceneId: "scene-b", groundPosition: { x: 250, y: 250 }, grid: GRID }).code, "PICKUP_OTHER_SCENE");
  assert.equal(isGroundWithinReach({ token: token({ sceneId: undefined }), groundSceneId: "scene-a", groundPosition: { x: 250, y: 250 }, grid: GRID }).code, "PICKUP_OTHER_SCENE");
  assert.equal(isGroundWithinReach({ token: token({ _source: { x: "a", y: 0 } }), groundSceneId: "scene-a", groundPosition: { x: 250, y: 250 }, grid: GRID }).code, "PICKUP_POSITION_INVALID");
  assert.equal(isGroundWithinReach({ token: token(), groundSceneId: "scene-a", groundPosition: { x: NaN, y: 0 }, grid: GRID }).code, "PICKUP_POSITION_INVALID");
  assert.equal(isGroundWithinReach({ token: token(), groundSceneId: "scene-a", groundPosition: { x: 250, y: 250 }, grid: { type: "square", size: 0 } }).code, "PICKUP_GRID_INVALID");
  assert.equal(isGroundWithinReach({ token: token(), groundSceneId: "scene-a", groundPosition: { x: 250, y: 250 }, grid: { type: "hex", size: 100 } }).code, "PICKUP_GRID_UNSUPPORTED");
  const gridless = { type: "gridless", size: 100 };
  assert.equal(isGroundWithinReach({ token: token(), groundSceneId: "scene-a", groundPosition: { x: 390, y: 250 }, grid: gridless }).withinReach, true, "≤ size del rectángulo");
  assert.equal(isGroundWithinReach({ token: token(), groundSceneId: "scene-a", groundPosition: { x: 401, y: 250 }, grid: gridless }).code, "PICKUP_OUT_OF_REACH");
});

// ---------- elegibilidad ----------
test("PICKUP elegibilidad: caso base elegible (owner, REVEALED, ACTIVE, MATCHED, Q=1, cerca, evidencia 1.5.0)", async () => {
  const { evaluatePickupEligibility } = await load();
  const frozen = deepFreeze(input());
  assert.deepEqual(evaluatePickupEligibility(frozen), { eligible: true, code: null, mode: "normal" });
});

test("PICKUP V1-01: pickupEnabled heredado solo NO acredita; true/false, evidencia, decisión GM y revisión", async () => {
  const { evaluatePickupEligibility } = await load();
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: null })).code, "PICKUP_LEGACY_UNVERIFIED", "true heredado sin evidencia");
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: undefined, gmDecision: undefined })).eligible, false);
  const disabled = authority({ pickupEnabled: false });
  assert.equal(evaluatePickupEligibility(input({ authorityRecord: disabled, ground: { authorityRecord: disabled, publicProjection: publicOf(disabled), revision: "rev-1" } })).code,
    "PICKUP_NOT_ENABLED", "false heredado → no normal (especial NO-GO)");
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: { policyVersion: "1.4.3", groundId: GROUND_ID } })).code, "PICKUP_LEGACY_UNVERIFIED");
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: { policyVersion: "1.5.0", groundId: OTHER_GROUND_ID } })).code, "PICKUP_AUTHORIZATION_MISMATCH");
  const decision = { groundId: GROUND_ID, revision: "rev-1", fingerprint: FP, decidedBy: "gm-a", decidedByGM: true, decision: "enable-normal" };
  assert.deepEqual(evaluatePickupEligibility(input({ policyEvidence: null, gmDecision: decision })), { eligible: true, code: null, mode: "normal" });
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: null, gmDecision: { ...decision, revision: "rev-0" } })).code, "PICKUP_AUTHORIZATION_REVISION_MISMATCH");
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: null, gmDecision: { ...decision, groundId: OTHER_GROUND_ID } })).code, "PICKUP_AUTHORIZATION_MISMATCH");
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: null, gmDecision: { ...decision, decidedByGM: false } })).code, "PICKUP_AUTHORIZATION_MISMATCH");
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: null, gmDecision: { ...decision, decision: "keep-blocked" } })).code, "PICKUP_AUTHORIZATION_MISMATCH");
  const noRevision = input({ policyEvidence: null, gmDecision: decision });
  noRevision.ground = { ...noRevision.ground, revision: null };
  assert.equal(evaluatePickupEligibility(noRevision).code, "PICKUP_AUTHORIZATION_REVISION_MISMATCH", "sin revisión actual no se vincula");
});

test("PICKUP elegibilidad: par no MATCHED, visibilidad, lifecycle, pendiente, Q≠1, no owner, escena y distancia", async () => {
  const { evaluatePickupEligibility } = await load();
  const base = authority();
  const mismatched = input({ ground: { authorityRecord: base, publicProjection: publicOf(base, { position: { x: 0, y: 0 } }), revision: "rev-1" } });
  assert.equal(evaluatePickupEligibility(mismatched).code, "PICKUP_PAIR_NOT_MATCHED");
  assert.equal(evaluatePickupEligibility(input({ ground: { authorityRecord: base, publicProjection: null, revision: "rev-1" } })).code, "PICKUP_PAIR_NOT_MATCHED");
  assert.equal(evaluatePickupEligibility(input({ ground: { authorityRecord: { broken: true }, publicProjection: publicOf(base), revision: "rev-1" } })).code, "PICKUP_GROUND_INVALID");
  for (const visibility of [GROUND_VISIBILITY.HIDDEN, GROUND_VISIBILITY.INVISIBLE]) {
    const record = authority({ visibility });
    assert.equal(evaluatePickupEligibility(input({ ground: { authorityRecord: record, publicProjection: publicOf(record), revision: "rev-1" } })).code, "PICKUP_NOT_VISIBLE", visibility);
  }
  for (const [lifecycle, code] of [
    [GROUND_LIFECYCLE.PICKUP_PENDING, "PICKUP_BUSY"],
    [GROUND_LIFECYCLE.PENDING, "PICKUP_NOT_ACTIVE"],
    [GROUND_LIFECYCLE.RECOVERY_REQUIRED, "PICKUP_NOT_ACTIVE"],
    [GROUND_LIFECYCLE.TOMBSTONED, "PICKUP_NOT_ACTIVE"]
  ]) {
    const record = authority({ lifecycle });
    assert.equal(evaluatePickupEligibility(input({ ground: { authorityRecord: record, publicProjection: publicOf(record), revision: "rev-1" } })).code, code, lifecycle);
  }
  assert.equal(evaluatePickupEligibility(input({ pending: true })).code, "PICKUP_BUSY");
  const stack = authority({ quantity: 3, itemSnapshot: createItemTransferSnapshot({ uuid: "Actor.source.Item.source-item", toObject: () => ({ _id: "source-item", name: "Flechas", type: "objeto", img: "i.webp", system: { cantidad: 3 }, flags: {}, effects: [] }) }) });
  assert.equal(evaluatePickupEligibility(input({ ground: { authorityRecord: stack, publicProjection: publicOf(stack), revision: "rev-1" } })).code, "PICKUP_QUANTITY_UNSUPPORTED");
  assert.equal(evaluatePickupEligibility(input({ actor: { isOwner: false } })).code, "PICKUP_NOT_OWNER");
  assert.equal(evaluatePickupEligibility(input({ actor: null })).code, "PICKUP_NOT_OWNER");
  assert.equal(evaluatePickupEligibility(input({ token: token({ sceneId: "scene-b" }) })).code, "PICKUP_OTHER_SCENE");
  assert.equal(evaluatePickupEligibility(input({ token: token({ _source: { x: 500, y: 500 } }) })).code, "PICKUP_OUT_OF_REACH");
});

test("PICKUP especial: NO-GO explícito; modo desconocido rechazado", async () => {
  const { evaluatePickupEligibility } = await load();
  assert.deepEqual(evaluatePickupEligibility(input({ mode: "special" })), { eligible: false, code: "PICKUP_SPECIAL_NOT_AVAILABLE", mode: "special" });
  assert.equal(evaluatePickupEligibility(input({ mode: "transport" })).code, "PICKUP_MODE_INVALID");
});

test("PICKUP guardrail: módulo puro, Ground v1 sin cambios", async () => {
  const code = readFileSync(new URL("../scripts/ground/pickup-eligibility.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /\bgame\.|\bui\.|\bHooks\b|\bcanvas\b|\bfoundry\.|socket|setFlag|\.update\(|createEmbeddedDocuments|deleteEmbeddedDocuments|\bRoll\b|ChatMessage|Math\.random|Date\.now/);
  assert.doesNotMatch(code, /from "\.\.\/runtime\//);
  assert.doesNotMatch(code, /GROUND_SCHEMA_VERSION\s*=/);
  const { GROUND_SCHEMA_VERSION: version } = await import("../scripts/ground/ground-schema.js");
  assert.equal(version, 1);
});
