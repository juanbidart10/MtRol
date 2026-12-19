// ATTR-INTERACTION-01 (puro): esquema de solicitud, contribuciones, resolución individual/cooperativa,
// cierre GM y decisión de consumo de turno. Sin Foundry, sin escrituras, sin tiradas ni sockets.
// Las entradas `result` son resultados canónicos aportados por quien llama (AT-01 es de contrato).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = () => import("../scripts/rolls/attr-interaction-rules.js");
const GM = Object.freeze({ isGM: true, combatActive: false });

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const spec = (overrides = {}) => ({
  kind: "individual",
  description: "Forzar la reja",
  difficulty: 12,
  reactive: false,
  participants: [{ actorUuid: "Actor.a1", attribute: "fuerza" }],
  ...overrides
});

const coopSpec = (overrides = {}) => spec({
  kind: "cooperative",
  difficulty: 20,
  participants: [
    { actorUuid: "Actor.a1", attribute: "fuerza" },
    { actorUuid: "Actor.b2", attribute: "fuerza" },
    { actorUuid: "Actor.c3", attribute: "destreza" }
  ],
  ...overrides
});

const canonical = (total, state = "normal") => ({ total, state, source: "canonical" });

async function openRequest(s = spec(), ctx = GM) {
  const { validateAttributeRequestSpec, createAttributeRequestState } = await load();
  const validated = validateAttributeRequestSpec(s, ctx);
  assert.equal(validated.ok, true, JSON.stringify(validated));
  return createAttributeRequestState(validated.spec, { requestId: "req1", createdBy: "gm", createdAt: 1 });
}

// ---------- esquema ----------
test("ATTR esquema: los 9 atributos del sistema salen del código, no de una lista propia", async () => {
  const { MTROL_ATTR_REQUEST_ATTRIBUTES } = await load();
  const { MTROL_PROGRESSION_ATTRIBUTE_KEYS } = await import("../scripts/actors/progression-engine.js");
  assert.deepEqual([...MTROL_ATTR_REQUEST_ATTRIBUTES], [...MTROL_PROGRESSION_ATTRIBUTE_KEYS]);
  assert.equal(MTROL_ATTR_REQUEST_ATTRIBUTES.length, 9);
});

test("ATTR esquema: solicitud individual y cooperativa válidas se normalizan", async () => {
  const { validateAttributeRequestSpec } = await load();
  const individual = validateAttributeRequestSpec(deepFreeze(spec()), GM);
  assert.equal(individual.ok, true);
  assert.equal(individual.code, null);
  assert.equal(individual.spec.kind, "individual");
  assert.deepEqual(individual.spec.turnPolicy, { consumesTurn: false }, "fuera de combate: default no consume");
  const inCombat = validateAttributeRequestSpec(spec(), { isGM: true, combatActive: true });
  assert.deepEqual(inCombat.spec.turnPolicy, { consumesTurn: true }, "en combate y no reactiva: default consume");
  const coop = validateAttributeRequestSpec(coopSpec(), GM);
  assert.equal(coop.ok, true);
  assert.equal(coop.spec.participants.length, 3);
  assert.equal(Object.hasOwn(coop.spec, "expiry"), false, "sin caducidad por ronda");
});

test("ATTR esquema: rechazos con códigos explícitos", async () => {
  const { validateAttributeRequestSpec } = await load();
  const cases = [
    [spec({ kind: "opposed" }), "ATTR_KIND_INVALID"],
    [spec({ participants: [] }), "ATTR_PARTICIPANTS_INVALID"],
    [spec({ participants: "Actor.a1" }), "ATTR_PARTICIPANTS_INVALID"],
    [spec({ participants: [{ actorUuid: "Actor.a1", attribute: "fuerza" }, { actorUuid: "Actor.b2", attribute: "fuerza" }] }), "ATTR_PARTICIPANTS_INVALID"],
    [coopSpec({ participants: [{ actorUuid: "Actor.a1", attribute: "fuerza" }, { actorUuid: "Actor.a1", attribute: "aura" }] }), "ATTR_PARTICIPANT_DUPLICATE"],
    [spec({ participants: [{ actorUuid: "", attribute: "fuerza" }] }), "ATTR_PARTICIPANTS_INVALID"],
    [spec({ participants: [{ actorUuid: "Actor.a1", attribute: "agilidad" }] }), "ATTR_ATTRIBUTE_INVALID"],
    [spec({ participants: [{ actorUuid: "Actor.a1", attribute: "Fuerza " }] }), "ATTR_ATTRIBUTE_INVALID"],
    [spec({ difficulty: -1 }), "ATTR_DIFFICULTY_INVALID"],
    [spec({ difficulty: 1.5 }), "ATTR_DIFFICULTY_INVALID"],
    [spec({ difficulty: "12" }), "ATTR_DIFFICULTY_INVALID"],
    [spec({ difficulty: Number.MAX_SAFE_INTEGER + 1 }), "ATTR_DIFFICULTY_INVALID"],
    [spec({ reactive: "no" }), "ATTR_REACTIVE_INVALID"],
    [spec({ turnPolicy: { consumesTurn: "si" } }), "ATTR_TURN_POLICY_INVALID"],
    [spec({ turnPolicy: { consumesTurn: true, consumesTurnOnFailure: false } }), "ATTR_TURN_POLICY_INVALID"],
    [spec({ reactive: true, turnPolicy: { consumesTurn: true } }), "ATTR_TURN_POLICY_INVALID"],
    [spec({ expiry: { round: 3 } }), "ATTR_UNKNOWN_FIELD"],
    [null, "ATTR_SPEC_INVALID"]
  ];
  for (const [input, code] of cases) {
    const result = validateAttributeRequestSpec(input, GM);
    assert.equal(result.ok, false, `${code}: ${JSON.stringify(input)}`);
    assert.equal(result.code, code, JSON.stringify(input));
    assert.equal(result.spec, null);
  }
});

test("ATTR esquema: sólo el GM crea solicitudes; las especiales exigen autorización GM vinculada", async () => {
  const { validateAttributeRequestSpec } = await load();
  assert.equal(validateAttributeRequestSpec(spec(), { isGM: false }).code, "ATTR_GM_REQUIRED");
  assert.equal(validateAttributeRequestSpec(spec(), {}).code, "ATTR_GM_REQUIRED");
  const special = spec({ origin: { kind: "ground-pickup-special", ref: "ground1" } });
  assert.equal(validateAttributeRequestSpec(special, GM).code, "ATTR_SPECIAL_GM_AUTHORIZATION_REQUIRED");
  const auth = { decidedBy: "gmUser", decidedByGM: true, originKind: "ground-pickup-special", originRef: "ground1" };
  const ok = validateAttributeRequestSpec(special, { ...GM, gmAuthorization: auth });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.spec.origin, { kind: "ground-pickup-special", ref: "ground1" });
  for (const bad of [
    { ...auth, decidedByGM: false },
    { ...auth, originRef: "ground2" },
    { ...auth, originKind: "ground-carry" },
    { ...auth, decidedBy: "" }
  ]) {
    assert.equal(validateAttributeRequestSpec(special, { ...GM, gmAuthorization: bad }).code, "ATTR_SPECIAL_GM_AUTHORIZATION_MISMATCH", JSON.stringify(bad));
  }
  assert.equal(validateAttributeRequestSpec(spec({ origin: { kind: "", ref: null } }), GM).code, "ATTR_ORIGIN_INVALID");
});

// ---------- individual ----------
test("ATTR individual: éxito ⇔ total ≥ dificultad y no pifia; crítico usa el total canónico", async () => {
  const { isIndividualSuccess } = await load();
  assert.equal(isIndividualSuccess(canonical(12), 12), true);
  assert.equal(isIndividualSuccess(canonical(11), 12), false);
  assert.equal(isIndividualSuccess(canonical(30, "critical"), 12), true);
  assert.equal(isIndividualSuccess(canonical(30, "fumble"), 12), false, "pifia nunca es éxito");
  assert.equal(isIndividualSuccess(canonical(0), 0), true);
});

test("ATTR individual: la contribución resuelve la solicitud una vez, sin mutar la entrada", async () => {
  const { applyAttributeContribution } = await load();
  const request = deepFreeze(await openRequest());
  const result = applyAttributeContribution(request, { participantKey: "p0", attemptId: "att1", result: canonical(14) });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.code, null);
  assert.equal(result.resolved, true);
  assert.equal(result.request.status, "resolved");
  assert.equal(result.request.revision, request.revision + 1);
  assert.deepEqual(result.request.outcome, { success: true, value: 14, difficulty: 12, resolvedBy: "auto", cancelled: false });
  assert.equal(result.request.participants.p0.status, "rolled");
  assert.deepEqual(result.request.participants.p0.result, { total: 14, state: "normal", contribution: 14 });
  assert.equal(request.status, "open", "entrada intacta");
  const fumble = applyAttributeContribution(await openRequest(), { participantKey: "p0", attemptId: "att1", result: canonical(25, "fumble") });
  assert.equal(fumble.request.participants.p0.status, "void");
  assert.equal(fumble.request.participants.p0.result.contribution, 0);
  assert.equal(fumble.request.outcome.success, false);
});

test("ATTR contribución: una por actor, cierre y entradas no canónicas rechazados", async () => {
  const { applyAttributeContribution } = await load();
  const request = await openRequest(coopSpec());
  const first = applyAttributeContribution(request, { participantKey: "p0", attemptId: "att1", result: canonical(5) });
  assert.equal(first.ok, true);
  for (const attemptId of ["att1", "att2"]) {
    const again = applyAttributeContribution(first.request, { participantKey: "p0", attemptId, result: canonical(9) });
    assert.equal(again.ok, false);
    assert.equal(again.code, "ATTR_CONTRIBUTION_DUPLICATE", attemptId);
    assert.equal(again.request, null, "sin estado nuevo: no cuenta");
  }
  assert.equal(applyAttributeContribution(first.request, { participantKey: "p9", attemptId: "x", result: canonical(5) }).code, "ATTR_PARTICIPANT_UNKNOWN");
  for (const bad of [{ total: 5, state: "normal" }, { total: 5, state: "normal", source: "card" }]) {
    assert.equal(applyAttributeContribution(first.request, { participantKey: "p1", attemptId: "b", result: bad }).code,
      "ATTR_RESULT_NOT_CANONICAL", JSON.stringify(bad));
  }
  for (const bad of [canonical(-1), canonical(2.5), canonical("5"), canonical(5, "great"), null]) {
    assert.equal(applyAttributeContribution(first.request, { participantKey: "p1", attemptId: "b", result: bad }).code,
      "ATTR_RESULT_INVALID", JSON.stringify(bad));
  }
  assert.equal(applyAttributeContribution(first.request, { participantKey: "p1", attemptId: "", result: canonical(5) }).code, "ATTR_ATTEMPT_INVALID");
});

// ---------- cooperativa ----------
test("ATTR cooperativa: suma hasta el objetivo, pifia propia a 0, resuelve al alcanzarlo", async () => {
  const { applyAttributeContribution, sumCooperativeContributions } = await load();
  let request = await openRequest(coopSpec());
  let step = applyAttributeContribution(request, { participantKey: "p0", attemptId: "a", result: canonical(9) });
  assert.equal(step.resolved, false);
  step = applyAttributeContribution(step.request, { participantKey: "p1", attemptId: "b", result: canonical(18, "fumble") });
  assert.equal(step.resolved, false, "la pifia aporta 0");
  assert.equal(step.request.participants.p1.status, "void");
  assert.equal(step.request.participants.p0.result.contribution, 9, "la pifia no afecta a los demás");
  assert.equal(sumCooperativeContributions(step.request), 9);
  step = applyAttributeContribution(step.request, { participantKey: "p2", attemptId: "c", result: canonical(11) });
  assert.equal(step.resolved, true);
  assert.equal(step.request.status, "resolved");
  assert.deepEqual(step.request.outcome, { success: true, value: 20, difficulty: 20, resolvedBy: "auto", cancelled: false });
  // Alcanzar el objetivo antes de que todos tiren: el resto pasa a absent.
  request = await openRequest(coopSpec({ difficulty: 10 }));
  step = applyAttributeContribution(request, { participantKey: "p0", attemptId: "a", result: canonical(10, "critical") });
  assert.equal(step.resolved, true);
  assert.equal(step.request.participants.p1.status, "absent");
  assert.equal(step.request.participants.p2.status, "absent");
  const late = applyAttributeContribution(step.request, { participantKey: "p1", attemptId: "b", result: canonical(4) });
  assert.equal(late.code, "ATTR_REQUEST_CLOSED");
});

test("ATTR cooperativa: todos tiran sin alcanzar → sigue abierta (sin caducidad por ronda) hasta cierre GM", async () => {
  const { applyAttributeContribution, closeAttributeRequest } = await load();
  let step = { request: await openRequest(coopSpec()) };
  for (const [key, total] of [["p0", 3], ["p1", 4], ["p2", 5]]) {
    step = applyAttributeContribution(step.request, { participantKey: key, attemptId: key, result: canonical(total) });
  }
  assert.equal(step.resolved, false);
  assert.equal(step.request.status, "open", "no se cierra sola");
  assert.equal(Object.hasOwn(step.request, "expiry"), false);
  assert.equal(closeAttributeRequest(step.request, { mode: "resolve", isGM: false }).code, "ATTR_GM_REQUIRED");
  const closed = closeAttributeRequest(step.request, { mode: "resolve", isGM: true });
  assert.equal(closed.ok, true);
  assert.equal(closed.request.status, "resolved");
  assert.deepEqual(closed.request.outcome, { success: false, value: 12, difficulty: 20, resolvedBy: "manual", cancelled: false });
  assert.equal(closeAttributeRequest(closed.request, { mode: "resolve", isGM: true }).code, "ATTR_REQUEST_CLOSED");
});

test("ATTR cierre GM: resolve marca ausentes con 0; cancel es terminal sin éxito; modo inválido rechazado", async () => {
  const { applyAttributeContribution, closeAttributeRequest } = await load();
  const step = applyAttributeContribution(await openRequest(coopSpec({ difficulty: 8 })), { participantKey: "p0", attemptId: "a", result: canonical(5) });
  const resolved = closeAttributeRequest(step.request, { mode: "resolve", isGM: true });
  assert.equal(resolved.request.participants.p1.status, "absent");
  assert.equal(resolved.request.participants.p1.result, null);
  assert.equal(resolved.request.outcome.success, false);
  const cancelled = closeAttributeRequest(step.request, { mode: "cancel", isGM: true });
  assert.equal(cancelled.request.status, "cancelled");
  assert.deepEqual(cancelled.request.outcome, { success: false, value: 5, difficulty: 8, resolvedBy: "manual", cancelled: true });
  assert.equal(applyAttributeContribution(cancelled.request, { participantKey: "p1", attemptId: "b", result: canonical(9) }).code, "ATTR_REQUEST_CLOSED");
  assert.equal(closeAttributeRequest(step.request, { mode: "expire", isGM: true }).code, "ATTR_CLOSE_MODE_INVALID");
  // Individual sin tirada cerrada por el GM: fracaso.
  const individual = closeAttributeRequest(await openRequest(), { mode: "resolve", isGM: true });
  assert.equal(individual.request.participants.p0.status, "absent");
  assert.equal(individual.request.outcome.success, false);
});

// ---------- consumo de turno ----------
test("ATTR turno: configurada consume en éxito, fracaso y pifia; abort/rechazo liberan; reactiva y fuera de combate exentas", async () => {
  const { decideTurnConsumption } = await load();
  const consuming = await openRequest(spec(), { isGM: true, combatActive: true });
  for (const attempt of ["success", "failure", "fumble"]) {
    assert.deepEqual(decideTurnConsumption(consuming, { attemptOutcome: attempt, inCombat: true }),
      { applicable: true, action: "commit", reasonCode: null }, attempt);
  }
  for (const attempt of ["aborted", "rejected"]) {
    assert.deepEqual(decideTurnConsumption(consuming, { attemptOutcome: attempt, inCombat: true }),
      { applicable: true, action: "release", reasonCode: "ATTR_TURN_NO_ROLL" }, attempt);
  }
  const notConsuming = await openRequest(spec({ turnPolicy: { consumesTurn: false } }), { isGM: true, combatActive: true });
  assert.deepEqual(decideTurnConsumption(notConsuming, { attemptOutcome: "failure", inCombat: true }),
    { applicable: true, action: "release", reasonCode: "ATTR_TURN_POLICY_NO_CONSUME" });
  const reactive = await openRequest(spec({ reactive: true }), { isGM: true, combatActive: true });
  assert.deepEqual(reactive.turnPolicy, { consumesTurn: false });
  assert.deepEqual(decideTurnConsumption(reactive, { attemptOutcome: "success", inCombat: true }),
    { applicable: false, action: "none", reasonCode: "ATTR_TURN_REACTIVE_EXEMPT" });
  assert.deepEqual(decideTurnConsumption(consuming, { attemptOutcome: "success", inCombat: false }),
    { applicable: false, action: "none", reasonCode: "ATTR_TURN_OUT_OF_COMBAT" });
  assert.equal(decideTurnConsumption(consuming, { attemptOutcome: "maybe", inCombat: true }).reasonCode, "ATTR_TURN_ATTEMPT_INVALID");
});

// ---------- guardrail ----------
test("ATTR guardrail: módulo puro (sin Foundry, escrituras, red, tiradas ni runtime)", () => {
  const code = readFileSync(new URL("../scripts/rolls/attr-interaction-rules.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /\bgame\.|\bui\.|\bHooks\b|\bcanvas\b|\bfoundry\.|socket|setFlag|\.update\(|settings\.set|createEmbeddedDocuments|\bRoll\b|ChatMessage|mtrolRoll|Math\.random|Date\.now/);
  assert.doesNotMatch(code, /from "\.\.\/runtime\//);
  assert.doesNotMatch(code, /from "\.\.\/combat\//, "no importa el motor de turnos");
});
