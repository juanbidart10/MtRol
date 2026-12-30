// PICKUP-01 (puro) · R2 QA incremental Codex (bloque H, PK-QA-01/PK-QA-02).
// PK-QA-01: la evidencia (a) exige receipt `ground.drop` COMPLETADO de esa Scene, intención
//   `intendedPickupEnabled === true`, versión 1.5.0 y huella de identidad VIGENTE calculada del
//   registro de Authority (no sólo la declarada por quien llama); la decisión GM (b) queda vinculada
//   a groundId + revisión + esa misma huella. Ausencia, divergencia y reuso sobre otro snapshot → no.
// PK-QA-02: `pickupEnabled === false` → modalidad `special` sin crédito; rol del observador inyectado
//   (`viewer`); matriz true/false × GM/jugador × REVEALED/HIDDEN/INVISIBLE; motivos mapeados al brief.
import test from "node:test";
import assert from "node:assert/strict";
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

function snapshot(extra = {}) {
  return createItemTransferSnapshot({
    uuid: "Actor.source.Item.source-item",
    toObject: () => ({ _id: "source-item", name: "Daga", type: "objeto", img: "items/d.webp", system: { cantidad: 1, ...extra }, flags: {}, effects: [] })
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

function publicOf(record) {
  return {
    schemaVersion: record.schemaVersion, groundId: record.groundId, sceneId: record.sceneId, position: record.position,
    visibility: record.visibility, pickupEnabled: record.pickupEnabled, appearance: record.appearance
  };
}

const token = (overrides = {}) => ({ sceneId: "scene-a", x: 900, y: 900, _source: { x: 200, y: 200, width: 1, height: 1 }, ...overrides });
const { computeGroundIdentityFingerprint } = await load();
const FP = computeGroundIdentityFingerprint(authority());

function receipt(extra = {}) {
  return {
    policyVersion: "1.5.0", groundId: GROUND_ID, sceneId: "scene-a", status: "completed", intendedPickupEnabled: true,
    revision: "rev-1", fingerprint: FP, provenanceOperationId: "drop-1", ...extra
  };
}
const DECISION = Object.freeze({ groundId: GROUND_ID, revision: "rev-1", fingerprint: FP, decidedBy: "gm-a", decidedByGM: true, decision: "enable-normal" });

function input({ record = authority(), fingerprint, ...overrides } = {}) {
  return {
    mode: "normal",
    actor: { isOwner: true },
    token: token(),
    grid: GRID,
    ground: { authorityRecord: record, publicProjection: publicOf(record), revision: "rev-1", fingerprint: fingerprint ?? FP },
    pending: false,
    policyEvidence: receipt(),
    gmDecision: null,
    ...overrides
  };
}
const OK = Object.freeze({ eligible: true, code: null, mode: "normal" });

test("Codex R2 · huella de identidad: pura, determinista, sensible a identidad e insensible a estado mutable", () => {
  const base = authority();
  assert.match(FP, /^gid1:[0-9a-f]{16}$/);
  assert.equal(computeGroundIdentityFingerprint(deepFreeze(authority())), FP, "determinista y sin mutar");
  const reordered = { ...base, itemSnapshot: { item: base.itemSnapshot.item, sourceUuid: base.itemSnapshot.sourceUuid, schemaVersion: 1 } };
  assert.equal(computeGroundIdentityFingerprint(reordered), FP, "orden de claves irrelevante");
  for (const changed of [
    authority({ itemSnapshot: snapshot({ extra: "other" }) }),
    authority({ groundId: OTHER_GROUND_ID }),
    authority({ sceneId: "scene-b" }),
    authority({ quantity: 2 }),
    authority({ provenance: { ...base.provenance, operationId: "drop-2" } })
  ]) assert.notEqual(computeGroundIdentityFingerprint(changed), FP);
  for (const same of [
    authority({ position: { x: 0, y: 0 } }),
    authority({ visibility: GROUND_VISIBILITY.HIDDEN }),
    authority({ pickupEnabled: false }),
    authority({ lifecycle: GROUND_LIFECYCLE.PICKUP_PENDING })
  ]) assert.equal(computeGroundIdentityFingerprint(same), FP);
  assert.equal(computeGroundIdentityFingerprint(null), null);
  assert.equal(computeGroundIdentityFingerprint({ groundId: GROUND_ID }), null, "sin itemSnapshot no hay identidad");
});

test("Codex R2 · controles positivos: receipt completado válido y decisión GM vinculada a la revisión", async () => {
  const { evaluatePickupEligibility } = await load();
  assert.deepEqual(evaluatePickupEligibility(deepFreeze(input())), OK, "vía (a) receipt");
  assert.deepEqual(evaluatePickupEligibility(deepFreeze(input({ policyEvidence: null, gmDecision: DECISION }))), OK, "vía (b) decisión GM");
  assert.deepEqual(evaluatePickupEligibility(deepFreeze(input({ policyEvidence: null, gmDecision: { ...DECISION, status: "active" } }))), OK);
});

test("Codex R2 · bloque H: bare, mismatch, otro Ground, revisión GM vencida → no elegible", async () => {
  const { evaluatePickupEligibility } = await load();
  const f = value => evaluatePickupEligibility(deepFreeze(value));
  assert.equal(f(input({ policyEvidence: { policyVersion: "1.5.0", groundId: GROUND_ID } })).eligible, false, "bare");
  assert.equal(f(input({ policyEvidence: receipt({ intendedPickupEnabled: false, status: "failed", fingerprint: "other" }) })).eligible, false, "mismatch");
  assert.equal(f(input({ policyEvidence: receipt({ groundId: OTHER_GROUND_ID }) })).code, "PICKUP_AUTHORIZATION_MISMATCH");
  assert.equal(f(input({ policyEvidence: null, gmDecision: { ...DECISION, revision: "rev2" } })).code, "PICKUP_AUTHORIZATION_REVISION_MISMATCH");
});

test("Codex R2 · cada divergencia del receipt se rechaza con su código", async () => {
  const { evaluatePickupEligibility } = await load();
  const f = evidence => evaluatePickupEligibility(deepFreeze(input({ policyEvidence: evidence })));
  const { status, ...noStatus } = receipt();
  const { sceneId, ...noScene } = receipt();
  const { intendedPickupEnabled, ...noIntent } = receipt();
  for (const [evidence, code] of [
    [noStatus, "PICKUP_EVIDENCE_INCOMPLETE"],
    [receipt({ status: "failed" }), "PICKUP_AUTHORIZATION_STATUS_INVALID"],
    [receipt({ status: "prepared" }), "PICKUP_AUTHORIZATION_STATUS_INVALID"],
    [receipt({ status: "active" }), "PICKUP_AUTHORIZATION_STATUS_INVALID"],
    [receipt({ intendedPickupEnabled: false }), "PICKUP_INTENT_MISMATCH"],
    [receipt({ intendedPickupEnabled: "true" }), "PICKUP_INTENT_MISMATCH"],
    [noIntent, "PICKUP_INTENT_MISMATCH"],
    [receipt({ sceneId: "scene-b" }), "PICKUP_SCENE_MISMATCH"],
    [noScene, "PICKUP_SCENE_MISMATCH"],
    [receipt({ fingerprint: "other" }), "PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH"],
    [receipt({ policyVersion: "1.4.3" }), "PICKUP_LEGACY_UNVERIFIED"]
  ]) {
    const result = f(evidence);
    assert.equal(result.eligible, false, JSON.stringify(evidence));
    assert.equal(result.code, code, JSON.stringify(evidence));
  }
});

test("Codex R2 · cambiar el snapshot conservando groundId invalida ambas vías (huella vigente recalculada)", async () => {
  const { evaluatePickupEligibility, classifyPickupModality } = await load();
  const changed = authority({ itemSnapshot: snapshot({ extra: "other" }) });
  // Quien llama sigue declarando la huella vieja: el registro ya no coincide.
  assert.equal(evaluatePickupEligibility(deepFreeze(input({ record: changed }))).code, "PICKUP_GROUND_FINGERPRINT_STALE");
  assert.equal(evaluatePickupEligibility(deepFreeze(input({ record: changed, policyEvidence: null, gmDecision: DECISION }))).code, "PICKUP_GROUND_FINGERPRINT_STALE");
  // Quien llama declara la huella nueva: la evidencia (vieja) no se reusa sobre otro snapshot.
  const fresh = computeGroundIdentityFingerprint(changed);
  assert.equal(evaluatePickupEligibility(deepFreeze(input({ record: changed, fingerprint: fresh }))).code, "PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH");
  assert.equal(evaluatePickupEligibility(deepFreeze(input({ record: changed, fingerprint: fresh, policyEvidence: null, gmDecision: DECISION }))).code, "PICKUP_AUTHORIZATION_FINGERPRINT_MISMATCH");
  // Especial: la autorización GM tampoco se reusa sobre otro snapshot.
  const special = authority({ pickupEnabled: false, itemSnapshot: snapshot({ extra: "other" }) });
  const auth = { ...DECISION, decision: "authorize-special", authorizationTx: "auth-1" };
  const result = classifyPickupModality(deepFreeze(input({ record: special, mode: "special", policyEvidence: null, specialAuthorization: auth })));
  assert.equal(result.authorization.valid, false);
  assert.equal(result.authorization.code, "PICKUP_GROUND_FINGERPRINT_STALE");
});

test("Codex R2 · pickupEnabled=false → modalidad special sin crédito (no normal)", async () => {
  const { evaluatePickupEligibility, classifyPickupModality } = await load();
  const disabled = input({ record: authority({ pickupEnabled: false }) });
  const verdict = evaluatePickupEligibility(deepFreeze(disabled));
  assert.equal(verdict.eligible, false);
  assert.equal(verdict.mode, "special");
  const modality = classifyPickupModality(deepFreeze(disabled));
  assert.equal(modality.modality, "special");
  assert.equal(modality.executable, false);
  assert.equal(modality.requiresGmAuthorization, true);
  // Evidencia o decisión GM válidas para normal no conceden crédito a un Ground especial.
  assert.equal(evaluatePickupEligibility(deepFreeze({ ...disabled, policyEvidence: null, gmDecision: DECISION })).eligible, false);
});

test("Codex R2 · matriz pickupEnabled × rol inyectado × visibilidad (GM owner HIDDEN no se trata como jugador)", async () => {
  const { evaluatePickupEligibility, classifyPickupModality, MTROL_PICKUP_REASON_CODE_MAP } = await load();
  for (const enabled of [true, false]) {
    for (const role of ["gm", "player"]) {
      for (const visibility of [GROUND_VISIBILITY.REVEALED, GROUND_VISIBILITY.HIDDEN, GROUND_VISIBILITY.INVISIBLE]) {
        const label = `${enabled}/${role}/${visibility}`;
        const value = deepFreeze(input({
          record: authority({ pickupEnabled: enabled, visibility }),
          actor: { isOwner: true, isGM: role === "gm" },
          viewer: { isGM: role === "gm" }
        }));
        const visible = visibility === GROUND_VISIBILITY.REVEALED || (role === "gm" && visibility === GROUND_VISIBILITY.HIDDEN);
        const verdict = evaluatePickupEligibility(value);
        const modality = classifyPickupModality(value);
        if (!visible) {
          assert.deepEqual(verdict, { eligible: false, code: "PICKUP_NOT_VISIBLE", mode: "normal" }, label);
          assert.equal(modality.modality, null, label);
          assert.equal(modality.visible, false, label);
          assert.equal(MTROL_PICKUP_REASON_CODE_MAP[verdict.code], "GROUND_PICKUP_HIDDEN", label);
        } else if (enabled) {
          assert.deepEqual(verdict, OK, label);
          assert.equal(modality.modality, "normal", label);
          assert.equal(modality.executable, true, label);
        } else {
          assert.deepEqual(verdict, { eligible: false, code: "PICKUP_NOT_ENABLED", mode: "special" }, label);
          assert.equal(modality.modality, "special", label);
          assert.equal(modality.executable, false, label);
          assert.equal(MTROL_PICKUP_REASON_CODE_MAP[verdict.code], "GROUND_PICKUP_AUTHORIZATION_REQUIRED", label);
        }
        assert.equal(modality.viewerRole, role, label);
      }
    }
  }
  // `actor.isGM` no es el rol del observador: sin `viewer` inyectado se evalúa como jugador.
  const noViewer = input({ record: authority({ visibility: GROUND_VISIBILITY.HIDDEN }), actor: { isOwner: true, isGM: true } });
  assert.equal(evaluatePickupEligibility(deepFreeze(noViewer)).code, "PICKUP_NOT_VISIBLE");
});

test("Codex R2 · mapeo explícito de motivos PICKUP_* → códigos del brief (completo y congelado)", async () => {
  const { MTROL_PICKUP_REASON_CODE_MAP } = await load();
  assert.ok(Object.isFrozen(MTROL_PICKUP_REASON_CODE_MAP));
  const source = (await import("node:fs")).readFileSync(new URL("../scripts/ground/pickup-eligibility.js", import.meta.url), "utf8");
  const emitted = new Set(source.match(/"PICKUP_[A-Z_]+"/g).map(code => code.slice(1, -1)));
  for (const code of emitted) {
    assert.ok(Object.hasOwn(MTROL_PICKUP_REASON_CODE_MAP, code), `sin mapeo: ${code}`);
    assert.match(MTROL_PICKUP_REASON_CODE_MAP[code], /^(GROUND_PICKUP_[A-Z_]+|PICKUP_LEGACY_UNVERIFIED)$/, code);
  }
  assert.equal(MTROL_PICKUP_REASON_CODE_MAP.PICKUP_LEGACY_UNVERIFIED, "PICKUP_LEGACY_UNVERIFIED");
  assert.equal(MTROL_PICKUP_REASON_CODE_MAP.PICKUP_AUTHORIZATION_REVISION_MISMATCH, "GROUND_PICKUP_DECISION_STALE");
  assert.equal(MTROL_PICKUP_REASON_CODE_MAP.PICKUP_GROUND_FINGERPRINT_STALE, "GROUND_PICKUP_DECISION_STALE");
  assert.equal(MTROL_PICKUP_REASON_CODE_MAP.PICKUP_BUSY, "GROUND_PICKUP_BUSY");
  assert.equal(MTROL_PICKUP_REASON_CODE_MAP.PICKUP_QUANTITY_UNSUPPORTED, "GROUND_PICKUP_QUANTITY_UNSUPPORTED");
  assert.equal(MTROL_PICKUP_REASON_CODE_MAP.PICKUP_PAIR_NOT_MATCHED, "GROUND_PICKUP_STATE_INVALID");
  assert.equal(MTROL_PICKUP_REASON_CODE_MAP.PICKUP_SPECIAL_NOT_AVAILABLE, "GROUND_PICKUP_UNAVAILABLE");
});
