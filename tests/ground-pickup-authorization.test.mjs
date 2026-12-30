// PICKUP-01 (puro) · PK-QA-01 / PK-QA-02 (QA Codex Wave 3).
// PK-QA-01: la autorización acredita procedencia, fingerprint y vigencia (groundId + revisión +
// fingerprint del registro de Authority suministrado por quien llama); revocada, reemplazada o
// vencida → códigos explícitos. PK-QA-02: modalidad normal/especial explícita en la API, con
// visibilidad (jugador: sólo REVEALED; GM: REVEALED/HIDDEN) y permisos GM (especial exige registro
// de autorización GM; sigue NO-GO para ejecución pero se devuelve la clasificación).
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

const DECISION = Object.freeze({ groundId: GROUND_ID, revision: "rev-1", fingerprint: FP, decidedBy: "gm-a", decidedByGM: true, decision: "enable-normal" });
const SPECIAL_AUTH = Object.freeze({ groundId: GROUND_ID, revision: "rev-1", fingerprint: FP, decidedBy: "gm-a", decidedByGM: true, decision: "authorize-special", authorizationTx: "auth-1" });
const withRecord = (record, extra = {}) => input({ authorityRecord: record, ground: { authorityRecord: record, publicProjection: publicOf(record), revision: "rev-1", fingerprint: FP }, ...extra });

// ---------- PK-QA-01 ----------
test("PK-QA-01: evidencia de política sin revisión o fingerprint del Ground no acredita", async () => {
  const { evaluatePickupEligibility } = await load();
  assert.deepEqual(evaluatePickupEligibility(input()), { eligible: true, code: null, mode: "normal" });
  const evidence = input().policyEvidence;
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: { policyVersion: "1.5.0", groundId: GROUND_ID } })).code, "PICKUP_AUTHORIZATION_REVISION_MISMATCH");
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: { ...evidence, revision: "rev-0" } })).code, "PICKUP_AUTHORIZATION_REVISION_MISMATCH");
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: { ...evidence, fingerprint: "fp-0" } })).code, "PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH");
  const { fingerprint, ...noFingerprint } = evidence;
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: noFingerprint })).code, "PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH");
});

test("PK-QA-01: sin fingerprint actual suministrado por quien llama no hay autorización", async () => {
  const { evaluatePickupEligibility } = await load();
  const base = input();
  assert.equal(evaluatePickupEligibility({ ...base, ground: { ...base.ground, fingerprint: null } }).code, "PICKUP_FINGERPRINT_REQUIRED");
  assert.equal(evaluatePickupEligibility({ ...base, policyEvidence: null, gmDecision: DECISION, ground: { ...base.ground, fingerprint: undefined } }).code, "PICKUP_FINGERPRINT_REQUIRED");
});

test("PK-QA-01: procedencia — la evidencia debe corresponder a la operación que creó el Ground", async () => {
  const { evaluatePickupEligibility } = await load();
  const evidence = input().policyEvidence;
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: { ...evidence, provenanceOperationId: "drop-otro" } })).code, "PICKUP_PROVENANCE_MISMATCH");
  const { provenanceOperationId, ...noProvenance } = evidence;
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: noProvenance })).code, "PICKUP_PROVENANCE_MISMATCH");
});

test("PK-QA-01: decisión GM vinculada a groundId + revisión + fingerprint y vigente", async () => {
  const { evaluatePickupEligibility } = await load();
  const gm = extra => input({ policyEvidence: null, gmDecision: { ...DECISION, ...extra } });
  assert.deepEqual(evaluatePickupEligibility(gm({})), { eligible: true, code: null, mode: "normal" });
  assert.equal(evaluatePickupEligibility(gm({ fingerprint: "fp-0" })).code, "PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH");
  assert.equal(evaluatePickupEligibility(gm({ fingerprint: undefined })).code, "PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH");
  assert.equal(evaluatePickupEligibility(gm({ revision: "rev-0" })).code, "PICKUP_AUTHORIZATION_REVISION_MISMATCH");
  assert.equal(evaluatePickupEligibility(gm({ status: "revoked" })).code, "PICKUP_AUTHORIZATION_REVOKED");
  assert.equal(evaluatePickupEligibility(gm({ revokedAt: 5 })).code, "PICKUP_AUTHORIZATION_REVOKED");
  assert.equal(evaluatePickupEligibility(gm({ status: "superseded" })).code, "PICKUP_AUTHORIZATION_SUPERSEDED");
  assert.equal(evaluatePickupEligibility(gm({ supersededBy: "decision-2" })).code, "PICKUP_AUTHORIZATION_SUPERSEDED");
  assert.equal(evaluatePickupEligibility(gm({ status: "pending" })).code, "PICKUP_AUTHORIZATION_STATUS_INVALID");
  assert.equal(evaluatePickupEligibility(gm({ decision: "authorize-special" })).code, "PICKUP_AUTHORIZATION_MISMATCH", "una autorización especial no habilita el normal");
  const evidence = input().policyEvidence;
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: { ...evidence, status: "revoked" } })).code, "PICKUP_AUTHORIZATION_REVOKED");
  assert.equal(evaluatePickupEligibility(input({ policyEvidence: { ...evidence, supersededBy: "x" } })).code, "PICKUP_AUTHORIZATION_SUPERSEDED");
});

// ---------- PK-QA-02 ----------
test("PK-QA-02: visibilidad — jugador sólo REVEALED; GM también HIDDEN con las reglas 1.5.0 completas", async () => {
  const { evaluatePickupEligibility } = await load();
  const hidden = authority({ visibility: GROUND_VISIBILITY.HIDDEN });
  const invisible = authority({ visibility: GROUND_VISIBILITY.INVISIBLE });
  assert.equal(evaluatePickupEligibility(withRecord(hidden)).code, "PICKUP_NOT_VISIBLE", "sin viewer = jugador");
  assert.equal(evaluatePickupEligibility(withRecord(hidden, { viewer: { isGM: false } })).code, "PICKUP_NOT_VISIBLE");
  assert.deepEqual(evaluatePickupEligibility(withRecord(hidden, { viewer: { isGM: true } })), { eligible: true, code: null, mode: "normal" });
  assert.equal(evaluatePickupEligibility(withRecord(invisible, { viewer: { isGM: true } })).code, "PICKUP_NOT_VISIBLE");
  // El GM sigue sujeto a V1-01/PK-QA-01, alcance y Q=1.
  assert.equal(evaluatePickupEligibility(withRecord(hidden, { viewer: { isGM: true }, policyEvidence: null })).code, "PICKUP_LEGACY_UNVERIFIED");
  assert.equal(evaluatePickupEligibility(withRecord(hidden, { viewer: { isGM: true }, token: token({ _source: { x: 600, y: 600 } }) })).code, "PICKUP_OUT_OF_REACH");
  // GM en nombre de cualquier personaje (no OWNER).
  assert.equal(evaluatePickupEligibility(input({ viewer: { isGM: true }, actor: { isOwner: false } })).eligible, true);
  assert.equal(evaluatePickupEligibility(input({ viewer: { isGM: false }, actor: { isOwner: false } })).code, "PICKUP_NOT_OWNER");
});

test("PK-QA-02: modalidad explícita — clasificación normal/especial derivada de pickupEnabled", async () => {
  const { classifyPickupModality } = await load();
  const normal = classifyPickupModality(input());
  assert.equal(normal.modality, "normal");
  assert.equal(normal.requestedMode, "normal");
  assert.equal(normal.visible, true);
  assert.equal(normal.executable, true);
  assert.equal(normal.code, null);
  assert.equal(normal.requiresGmAuthorization, false);
  assert.ok(Object.isFrozen(normal));

  const specialRecord = authority({ pickupEnabled: false });
  const asNormal = classifyPickupModality(withRecord(specialRecord));
  assert.equal(asNormal.modality, "special");
  assert.equal(asNormal.executable, false);
  assert.equal(asNormal.code, "PICKUP_NOT_ENABLED");
  assert.equal(asNormal.requiresGmAuthorization, true);
});

test("PK-QA-02: especial — exige registro de autorización GM vigente; sigue NO-GO para ejecución", async () => {
  const { classifyPickupModality, evaluatePickupEligibility } = await load();
  const specialRecord = authority({ pickupEnabled: false });
  const request = extra => withRecord(specialRecord, { mode: "special", policyEvidence: null, ...extra });
  const missing = classifyPickupModality(request({}));
  assert.equal(missing.modality, "special");
  assert.equal(missing.authorization.code, "PICKUP_SPECIAL_AUTHORIZATION_REQUIRED");
  assert.equal(missing.executable, false);
  assert.equal(missing.code, "PICKUP_SPECIAL_NOT_AVAILABLE");
  const authorized = classifyPickupModality(request({ specialAuthorization: SPECIAL_AUTH }));
  assert.equal(authorized.authorization.valid, true);
  assert.equal(authorized.authorization.authorizationTx, "auth-1");
  assert.equal(authorized.executable, false, "NO-GO: PK-01 + ATTR");
  assert.equal(authorized.code, "PICKUP_SPECIAL_NOT_AVAILABLE");
  for (const [extra, code] of [
    [{ fingerprint: "fp-0" }, "PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH"],
    [{ revision: "rev-9" }, "PICKUP_AUTHORIZATION_REVISION_MISMATCH"],
    [{ status: "revoked" }, "PICKUP_AUTHORIZATION_REVOKED"],
    [{ supersededBy: "auth-2" }, "PICKUP_AUTHORIZATION_SUPERSEDED"],
    [{ decidedByGM: false }, "PICKUP_AUTHORIZATION_MISMATCH"],
    [{ decision: "enable-normal" }, "PICKUP_AUTHORIZATION_MISMATCH"],
    [{ authorizationTx: "" }, "PICKUP_AUTHORIZATION_MISMATCH"]
  ]) {
    const result = classifyPickupModality(request({ specialAuthorization: { ...SPECIAL_AUTH, ...extra } }));
    assert.equal(result.authorization.code, code, JSON.stringify(extra));
    assert.equal(result.executable, false);
  }
  // Solicitar especial sobre un Ground normal: modalidad no coincide.
  assert.equal(classifyPickupModality(input({ mode: "special" })).code, "PICKUP_MODALITY_MISMATCH");
  // La función de elegibilidad conserva el NO-GO del especial.
  assert.deepEqual(evaluatePickupEligibility(request({ specialAuthorization: SPECIAL_AUTH })), { eligible: false, code: "PICKUP_SPECIAL_NOT_AVAILABLE", mode: "special" });
});

test("PK-QA-02: jugador no obtiene clasificación de un Ground no visible; GM sí (HIDDEN)", async () => {
  const { classifyPickupModality } = await load();
  const hiddenSpecial = authority({ visibility: GROUND_VISIBILITY.HIDDEN, pickupEnabled: false });
  const player = classifyPickupModality(withRecord(hiddenSpecial, { mode: "special", viewer: { isGM: false } }));
  assert.equal(player.visible, false);
  assert.equal(player.modality, null, "no revela la modalidad al jugador");
  assert.equal(player.code, "PICKUP_NOT_VISIBLE");
  const gm = classifyPickupModality(withRecord(hiddenSpecial, { mode: "special", viewer: { isGM: true }, specialAuthorization: SPECIAL_AUTH }));
  assert.equal(gm.visible, true);
  assert.equal(gm.viewerRole, "gm");
  assert.equal(gm.modality, "special");
  assert.equal(gm.authorization.valid, true);
  assert.equal(gm.code, "PICKUP_SPECIAL_NOT_AVAILABLE");
});
