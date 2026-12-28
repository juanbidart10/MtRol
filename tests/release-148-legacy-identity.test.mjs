// v1.4.8 — HUD-LEGACY-01 y ACTOR-AUDIT-01: actores `character` y tokens no vinculados.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, combat, openOpposition, state, turn, users } from "./helpers/opposition-response-fixture.mjs";

globalThis.Hooks.on ??= () => {};
const { resolveActionHudActor } = await import("../scripts/ui/hud.js");
const { createActionHudService } = await import("../scripts/ui/hud/action-hud-actions.js");
const { evaluateOppositionResponseEligibility } = await import("../scripts/actions/opposition-policy.js");
const { getActorResourceTransaction } = await import("../scripts/actors/actor-resource-service.js");
const { resolveSpecialAbilitySlot, findSpecialAbilitySlotForItem } = await import("../scripts/combat/special-ability-service.js");
const { isMtrolActor, representsActor } = await import("../scripts/actors/actor-identity.js").catch(() => ({}));

const forbidden = () => { throw new Error("resolver el HUD no debe escribir"); };
const hudActor = (overrides = {}) => Object.freeze({
  id: "kiotep", uuid: "Actor.kiotep", type: "character", name: "Kiotep el Chamán del Altar", isOwner: true, isToken: false,
  update: forbidden, setFlag: forbidden, ...overrides
});
const synthetic = token => hudActor({ uuid: `Scene.s.Token.${token}.Actor.kiotep`, isToken: true });
function select(actors, character = null) {
  globalThis.canvas = { tokens: { controlled: actors.map(actor => ({ actor })) } };
  game.user = { id: "u", character };
}

test("HUD: acepta character vinculado, no vinculado y asignado, y conserva la identidad exacta", t => {
  t.after(() => { delete globalThis.canvas; game.user = users.gm; });
  for (const actor of [hudActor(), synthetic("a"), synthetic("b"), hudActor({ type: "personaje" })]) {
    select([actor]);
    assert.equal(resolveActionHudActor(), actor);
  }
  const assigned = hudActor();
  select([], assigned);
  assert.equal(resolveActionHudActor(), assigned);
});

test("HUD: siguen vigentes propiedad, tipo y selección múltiple o vacía", t => {
  t.after(() => { delete globalThis.canvas; game.user = users.gm; });
  for (const actors of [[hudActor({ isOwner: false })], [hudActor({ type: "npc" })], [hudActor({ type: undefined })], [], [synthetic("a"), synthetic("b")]]) {
    select(actors);
    assert.equal(resolveActionHudActor(), null);
  }
});

test("identidad: un token no vinculado sólo se representa a sí mismo; el actor base conserva la coincidencia por id", () => {
  const [a, b, base] = [synthetic("a"), synthetic("b"), hudActor()];
  assert.equal(isMtrolActor(base), true);
  assert.equal(isMtrolActor({ type: "npc" }), false);
  assert.equal(representsActor(a, a), true);
  assert.equal(representsActor(a, b), false);
  assert.equal(representsActor(a, base), false);
  assert.equal(representsActor(base, a), true);
  assert.equal(representsActor(a, { id: "kiotep" }), true, "datos anteriores sin uuid");
  assert.equal(representsActor({}, {}), false);
  assert.equal(representsActor(null, a), false);
});

/** Dos tokens del mismo actor base; el atacante de la oposición apunta al primero. */
async function siblings(t) {
  const f = await openOpposition(t);
  const { defender } = f;
  const pending = actions.getPendingAction(f.id);
  const make = token => {
    const actor = Object.create(defender, {
      uuid: { value: `Scene.s.Token.${token}.Actor.${defender.id}` }, isToken: { value: true }, type: { value: "character" }
    });
    state.registry.set(actor.uuid, actor);
    return actor;
  };
  const [first, second] = [make("t1"), make("t2")];
  pending.targetActorUuid = first.uuid;
  return { f, pending, first, second };
}

test("oposición: sólo responde el token atacado, no otro token del mismo actor", async t => {
  const { f, pending, first, second } = await siblings(t);
  assert.equal(actions.getPendingOppositionForActor(first)?.id, f.id);
  assert.equal(actions.getPendingOppositionForActor(second), null);
  assert.equal(evaluateOppositionResponseEligibility({ pendingAction: pending, actor: second, item: f.counter }).reasonCode, "UNAUTHORIZED_TARGET");
  assert.notEqual(evaluateOppositionResponseEligibility({ pendingAction: pending, actor: first, item: f.counter }).reasonCode, "UNAUTHORIZED_TARGET");
  assert.equal(turn.getActionGuard(second, f.counter).allowed, false);
});

test("oposición: el servidor rechaza a otro token del mismo actor sin cobrar MP", async t => {
  const { f, second } = await siblings(t);
  f.persisted().targetActorUuid = "Scene.s.Token.t1.Actor." + second.id;
  await assert.rejects(actions.attachDefenseRollAuthoritative({
    pendingActionId: f.id, defenderActorUuid: second.uuid, defenseItemId: f.counter.id, executeRoll: true,
    transactionId: "sibling", requestingUserId: users.defender.id
  }), /no coincide|no es el objetivo/i);
  assert.equal(second.system.vitales.mp.value, 10);
});

test("turno: dos tokens del mismo actor en combate no comparten turno, combatiente ni Preparación", async t => {
  const { first, second } = await siblings(t);
  const [one, two] = [first, second].map((actor, index) => ({ id: `c${index}`, actor, flags: {}, getFlag: () => null }));
  Object.assign(combat, { combatant: one, combatants: [one, two], turns: [one, two] });
  assert.equal(turn.getCombatantForActor(first, combat), one);
  assert.equal(turn.getCombatantForActor(second, combat), two);
  assert.equal(turn.getActionGuard(second, null).allowed, false);
  assert.equal(turn.getActionGuard(second, null).reason, "No es tu turno ni estás respondiendo una oposición.");
  assert.equal(turn.getPrepareGuard(second, users.gm.id).reason, "No es el turno de este personaje.");
  assert.notEqual(turn.getPrepareGuard(first, users.gm.id).reason, "No es el turno de este personaje.");
  const base = Object.create(first, { uuid: { value: `Actor.${first.id}` }, isToken: { value: false } });
  assert.equal(turn.getCombatantForActor(base, combat), one, "la ficha base conserva su coincidencia por id");
});

test("HUD: Fin de turno no se ofrece desde otro token del mismo actor", async () => {
  const calls = [];
  const [active, sibling] = [synthetic("a"), synthetic("b")];
  const engine = { getTurnContext: () => ({ combat: {}, combatId: "c", actor: active }), endTurn: async () => { calls.push("end"); return true; } };
  const service = createActionHudService({ engine, user: users.gm });
  const slot = { kind: "utility", utility: "end-turn" };
  assert.equal(Boolean(await service.activate(sibling, slot)), false);
  assert.deepEqual(calls, []);
  assert.equal(await service.activate(active, slot), true, "el token activo sí puede");
});

test("recibos: la consulta de un token no vinculado lee su actor, no el base", t => {
  const { combat: viewed } = game;
  t.after(() => { game.combat = viewed; delete globalThis.fromUuidSync; delete game.actors; });
  game.combat = null;
  const reads = [];
  const make = uuid => ({ uuid, id: "kiotep", getFlag: () => { reads.push(uuid); return null; }, flags: {} });
  const token = make("Scene.s.Token.a.Actor.kiotep"), base = make("Actor.kiotep");
  game.actors = { get: id => { reads.push(`base:${id}`); return base; } };
  globalThis.fromUuidSync = uuid => uuid === token.uuid ? token : null;
  getActorResourceTransaction(token.uuid, "tx");
  assert.equal(reads.some(entry => entry.startsWith("base:") || entry === base.uuid), false);
});

test("Habilidad Especial: la referencia guardada en el actor base vale en su token y conserva el bloqueo", () => {
  const item = { id: "esp", uuid: "Scene.s.Token.a.Actor.kiotep.Item.esp", type: "competencia", name: "Especial", system: {} };
  const items = [item];
  items.get = id => items.find(entry => entry.id === id) ?? null;
  const flags = overrideItemUuid => ({ mtrol: { specialAbilities: { 1: { overrideItemUuid, unlocked: false } } } });
  const actor = { id: "kiotep", uuid: "Scene.s.Token.a.Actor.kiotep", isToken: true, type: "character", items, system: {}, flags: flags("Actor.kiotep.Item.esp") };
  assert.equal(resolveSpecialAbilitySlot(actor, 1).item, item);
  assert.equal(findSpecialAbilitySlotForItem(actor, item)?.locked, true);
  assert.equal(resolveSpecialAbilitySlot({ ...actor, flags: flags("Actor.otro.Item.esp") }, 1).item, null);
});
