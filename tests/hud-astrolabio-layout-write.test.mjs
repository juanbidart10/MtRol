// HUD Astrolabio · Fase 1 · partes puras de T20–T21 (Codex Q-A11 / AST-01):
// identidad usuario/actor capturada y revalidada, ruta de escritura y payload acotado por campo.
// La interacción (pointerup/cancel/lostpointercapture), la escritura efectiva y la concurrencia quedan en Fase 3.
import test from "node:test";
import assert from "node:assert/strict";
import * as writeModule from "../scripts/ui/hud/astrolabio/astrolabio-layout-write.js";

const fn = name => {
  assert.equal(typeof writeModule[name], "function", `AUSENCIA: falta ${name}`);
  return writeModule[name];
};
const USER = "UsrAAAAAAAAAAAA1";
const ACTOR_A = "ActAAAAAAAAAAAA1";
const ACTOR_B = "ActBBBBBBBBBBBB2";
const PREFIX = `flags.mtrol.actionHud.layout.${ACTOR_A}`;

test("T20p · identidad: ids de documento válidos (16 alfanuméricos); el resultado es un objeto congelado nuevo", () => {
  const capture = fn("captureAstrolabioLayoutIdentity");
  const identity = capture({ userId: USER, actorId: ACTOR_A, extra: "x" });
  assert.deepEqual(identity, { userId: USER, actorId: ACTOR_A });
  assert.ok(Object.isFrozen(identity));
  for (const actorId of [undefined, null, "", "short", `${ACTOR_A}x`, "Act.AAAAAAAAAAA1", "__proto__", "constructor", "ActAAAAAAAAAAA-1", 42]) {
    assert.throws(() => capture({ userId: USER, actorId }), TypeError, String(actorId));
  }
  assert.throws(() => capture({ userId: "a.b", actorId: ACTOR_A }), TypeError);
  assert.throws(() => capture(), TypeError);
});

test("T20p · ruta de la subclave aprobada flags.mtrol.actionHud.layout.<actorId>, separada de las asignaciones", () => {
  const path = fn("astrolabioLayoutFlagPath");
  assert.equal(path(ACTOR_A), "actionHud.layout.ActAAAAAAAAAAAA1");
  assert.notEqual(path(ACTOR_A), `actionHud.actors.${ACTOR_A}`);
  assert.throws(() => path("a.b.c"), TypeError, "un id con puntos no puede inyectar una ruta");
});

test("T21p · payload de posición: solo x,y normalizados; nunca escala ni bloqueo (una posición obsoleta no los pisa)", () => {
  const build = fn("buildAstrolabioLayoutUpdate");
  const identity = fn("captureAstrolabioLayoutIdentity")({ userId: USER, actorId: ACTOR_A });
  const write = build({ identity, change: { kind: "position", x: 1.7, y: -0.2, scale: 0.5, lock: true } });
  assert.equal(write.userId, USER);
  assert.deepEqual(write.update, { [`${PREFIX}.x`]: 1, [`${PREFIX}.y`]: 0 });
  assert.ok(Object.isFrozen(write) && Object.isFrozen(write.update));
});

test("T21p · payload de escala y de bloqueo: un solo campo cada uno, normalizado", () => {
  const build = fn("buildAstrolabioLayoutUpdate");
  const identity = fn("captureAstrolabioLayoutIdentity")({ userId: USER, actorId: ACTOR_A });
  assert.deepEqual(build({ identity, change: { kind: "scale", scale: 9, x: 0.1 } }).update, { [`${PREFIX}.scale`]: 1.3 });
  assert.deepEqual(build({ identity, change: { kind: "scale", scale: 0.1 } }).update, { [`${PREFIX}.scale`]: 0.5 });
  assert.deepEqual(build({ identity, change: { kind: "lock", lock: true, y: 0.3 } }).update, { [`${PREFIX}.lock`]: true });
  assert.deepEqual(build({ identity, change: { kind: "lock", lock: "yes" } }).update, { [`${PREFIX}.lock`]: false });
});

test("T21p · cambios inválidos no producen payload (cero escrituras), con código observable", () => {
  const build = fn("buildAstrolabioLayoutUpdate");
  const identity = fn("captureAstrolabioLayoutIdentity")({ userId: USER, actorId: ACTOR_A });
  for (const change of [undefined, {}, { kind: "position", x: Number.NaN, y: 0.2 }, { kind: "position", x: 0.2 },
    { kind: "scale", scale: "1" }, { kind: "lock" }, { kind: "other", x: 1 }]) {
    assert.throws(() => build({ identity, change }), error => error instanceof TypeError && error.code === "ASTROLABIO_LAYOUT_INVALID_CHANGE", JSON.stringify(change));
  }
  assert.throws(() => build({ identity: { userId: USER, actorId: "a.b" }, change: { kind: "lock", lock: true } }), TypeError);
});

test("T21p · revalidación al confirmar: mismo usuario y actor → ok; cambio de actor o usuario → cancelar sin escritura cruzada", () => {
  const capture = fn("captureAstrolabioLayoutIdentity");
  const revalidate = fn("revalidateAstrolabioLayoutIdentity");
  const captured = capture({ userId: USER, actorId: ACTOR_A });
  assert.deepEqual(revalidate(captured, { userId: USER, actorId: ACTOR_A }), { ok: true });
  assert.deepEqual(revalidate(captured, { userId: USER, actorId: ACTOR_B }), { ok: false, reason: "ACTOR_CHANGED" });
  assert.deepEqual(revalidate(captured, { userId: "UsrBBBBBBBBBBBB2", actorId: ACTOR_A }), { ok: false, reason: "USER_CHANGED" });
  assert.deepEqual(revalidate(captured, { userId: USER, actorId: null }), { ok: false, reason: "ACTOR_CHANGED" });
  assert.deepEqual(revalidate(captured, null), { ok: false, reason: "IDENTITY_UNAVAILABLE" });
  assert.deepEqual(revalidate(null, { userId: USER, actorId: ACTOR_A }), { ok: false, reason: "IDENTITY_UNAVAILABLE" });
});

test("T21p · las funciones no mutan sus entradas", () => {
  const build = fn("buildAstrolabioLayoutUpdate");
  const identity = fn("captureAstrolabioLayoutIdentity")({ userId: USER, actorId: ACTOR_A });
  const change = Object.freeze({ kind: "position", x: 0.25, y: 0.75 });
  assert.deepEqual(build({ identity, change }).update, { [`${PREFIX}.x`]: 0.25, [`${PREFIX}.y`]: 0.75 });
});

test("T20p · (Dirección 20/12) falla cerrada con diagnóstico: uuid de actor/token, ids arbitrarios o concatenados → ASTROLABIO_LAYOUT_INVALID_IDENTITY", () => {
  const capture = fn("captureAstrolabioLayoutIdentity");
  const bad = [
    { userId: USER, actorId: `Actor.${ACTOR_A}` },
    { userId: USER, actorId: `Scene.SceneAAAAAAAAAA1.Token.${ACTOR_A}` },
    { userId: USER, actorId: `${ACTOR_A}.x` },
    { userId: `User.${USER}`, actorId: ACTOR_A },
    { userId: USER, actorId: "ActAAAAAAAAAAA_1" }
  ];
  for (const input of bad) {
    assert.throws(() => capture(input), error => error instanceof TypeError && error.code === "ASTROLABIO_LAYOUT_INVALID_IDENTITY"
      && typeof error.field === "string", JSON.stringify(input));
  }
  const build = fn("buildAstrolabioLayoutUpdate");
  assert.throws(() => build({ identity: { userId: USER, actorId: `Actor.${ACTOR_A}` }, change: { kind: "position", x: 0.1, y: 0.2 } }),
    error => error.code === "ASTROLABIO_LAYOUT_INVALID_IDENTITY", "sin payload parcial");
});

test("T21p · (Dirección 20/12) el payload solo contiene claves {x,y,scale,lock} bajo la subclave de layout del actor", () => {
  const build = fn("buildAstrolabioLayoutUpdate");
  const identity = fn("captureAstrolabioLayoutIdentity")({ userId: USER, actorId: ACTOR_A });
  const keys = [
    { kind: "position", x: 0.1, y: 0.2 }, { kind: "scale", scale: 1 }, { kind: "lock", lock: true }
  ].flatMap(change => Object.keys(build({ identity, change }).update));
  for (const key of keys) assert.match(key, new RegExp(`^${PREFIX.replaceAll(".", "\\.")}\\.(x|y|scale|lock)$`));
  assert.ok(keys.every(key => !key.includes(".actors.") && !key.includes("actionHudEnabled")));
});
