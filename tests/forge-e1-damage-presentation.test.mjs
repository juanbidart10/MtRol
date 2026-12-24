// FORGE-01 E1 (3/3) — Tarjeta del derecho y recuperación de la respuesta con
// Contraataque (contrato §7.5, §7.6, M2-R y M7).
import assert from "node:assert/strict";
import test from "node:test";
import { damage, mpOf, openOpposition, reload, relieve, state, users } from "./helpers/opposition-response-fixture.mjs";
import { openDamage } from "./helpers/damage-execution-fixture.mjs";

damage.registerResolvedDamageChatHandler();
const { buildResolutionContent, DAMAGE_TURN_DECISION_ACTION } = await import("../scripts/actions/pending-action-presentation.js");
const BOTH = { damageFormula: "3", danio: "3", counterDamageFormula: "9" };
const open = (t, options = {}) => openOpposition(t, { ...options, attackSystem: { ...BOTH, ...options.attackSystem }, counterSystem: { ...BOTH, ...options.counterSystem } });
const right = f => f.persisted().damage;
const text = html => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("AC-33: la tarjeta muestra la fórmula y la variante persistidas; al lanzar se iguala a la corregida", async t => {
  const f = await open(t);
  state.rolls = [4];
  await f.respond("r1");
  assert.match(text(f.card()), /Daño en contraataque: 9/);
  f.attack.system.counterDamageFormula = "";
  assert.match(text(f.card()), /Daño en contraataque: 9/);
  state.rolls = [3, 5];
  await damage.executeResolvedDamageAuthoritative(f.id, { requestingUserId: users.attacker.id });
  assert.match(text(f.card()), /Daño en contraataque: 3 \(heredada de la normal\)/);

  const normal = await open(t);
  state.rolls = [4];
  await normal.respond("r1", { item: normal.dodge });
  assert.match(text(normal.card()), /Daño: 3/);
  assert.doesNotMatch(text(normal.card()), /heredada|en contraataque/);
});

test("la fórmula se muestra escapada y una oposición anterior a E1 conserva su tarjeta", t => {
  t.mock.method(foundry.utils, "escapeHTML", value => String(value ?? "").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
  const pending = { id: "p", status: "resolved", winnerResolutionResult: "damage", result: { success: true }, targetActorUuid: "Actor.b",
    damage: { available: true, status: "available", mode: "enabled", formula: "<b>1</b>", damageVariant: "NORMAL" } };
  assert.match(buildResolutionContent(pending), /&lt;b&gt;1&lt;\/b&gt;/);
  delete pending.damage.damageVariant;
  assert.doesNotMatch(buildResolutionContent(pending), /&lt;b&gt;/);
});

test("§7.6: el daño en revisión informa qué consta y qué no", async t => {
  const f = await openDamage(t, { armor: 3 });
  state.onWrite = ({ phase, kind }) => { if (phase === "after" && kind === "delete") state.dead = true; };
  await f.roll([7, 5]).catch(() => {});
  reload();
  await f.pass();
  assert.equal(f.right().status, "recovery-required");
  const card = text(f.card());
  assert.match(card, /MP: cobrado/);
  assert.match(card, /Tirada: registrada, total 7/);
  assert.match(card, /Armadura: sin confirmar/);
  assert.match(card, /HP: sin aplicar/);
  assert.match(card, /CERRAR DAÑO \(GM\)/);
});

test("§7.6: el turno en revisión se confirma desde la tarjeta, sólo por el Primary GM", async t => {
  for (const [decision, status] of [["advanced", "complete"], ["not-advanced", null]]) {
    const f = await openDamage(t);
    state.onWrite = ({ phase, kind }) => { if (phase === "after" && kind === "nextTurn") throw new Error("ACK_LOST"); };
    await f.roll([7, 5]);
    state.onWrite = null;
    assert.match(text(f.card()), /No se pudo confirmar si el turno avanzó/);
    const make = () => {
      const button = { dataset: { pendingActionId: f.id, decision }, disabled: false, listeners: [], removed: false,
        addEventListener: (_type, fn) => button.listeners.push(fn), removeEventListener() {}, remove() { button.removed = true; },
        closest: () => button };
      return button;
    };
    assert.match(f.card(), new RegExp(`data-action="${DAMAGE_TURN_DECISION_ACTION}"[^>]*data-decision="${decision}"`));
    const render = async user => {
      const button = make();
      game.user = user;
      const html = { querySelectorAll: selector => selector.includes(DAMAGE_TURN_DECISION_ACTION) ? [button] : [] };
      for (const hook of state.hooks.get("renderChatMessage") ?? []) await hook({}, html);
      return button;
    };
    assert.equal((await render(users.attacker)).removed, true);
    assert.equal((await render(users.secondary)).removed, true);
    const button = await render(users.gm);
    assert.equal(button.listeners.length, 1);
    const turns = f.totals().turns;
    await button.listeners[0]({ target: button, preventDefault() {}, stopPropagation() {} });
    assert.equal(f.right().execution.turnClose.decision, decision);
    assert.equal(f.combatant.flags.mtrol.turnAdvance?.status ?? null, status);
    assert.equal(f.totals().turns, turns, "confirmar no avanza el turno");
    assert.doesNotMatch(f.card(), new RegExp(DAMAGE_TURN_DECISION_ACTION));
  }
});

// --------------------------------------------------- M2-R y M7 con contraataque
const CUTS = [["response-write-intent", "DEBIT_AMBIGUOUS"], ["response-cost", "DEBITED_NOT_ROLLED"],
  ["response-roll-intent", "ROLL_AMBIGUOUS"], ["response-roll", "ROLL_DURABLE"]];

test("M2-R2 a R4b y M7-02: recuperar dos veces, con relevo entre ambas ⇒ mismo estado, declaración intacta y cero efectos", async t => {
  for (const [cut, classification] of CUTS) {
    const f = await open(t);
    state.rolls = [12];
    await f.interrupt(cut);
    const mp = mpOf(f.defender);
    const rolled = state.rolled;
    await f.recover();
    const once = structuredClone(f.persisted());
    assert.equal(once.responseReview.classification, classification, cut);
    assert.equal(once.responseDeclaration.selectedCapability, "COUNTERATTACK");
    relieve();
    await f.recover();
    assert.equal(f.persisted().responseReview.classification, classification, cut);
    assert.equal(f.persisted().responseReview.generation, once.responseReview.generation, cut);
    assert.deepEqual(f.persisted().responseDeclaration, once.responseDeclaration, cut);
    assert.deepEqual([mpOf(f.defender), state.rolled, f.persisted().status], [mp, rolled, once.status], cut);
    users.relief.active = false;
    game.user = users.gm;
  }
});

test("M2-R4b y R5: retomar la tirada guardada concede la segunda fórmula, sin otra tirada ni débito", async t => {
  const f = await open(t);
  state.rolls = [12];
  await f.interruptAndRecover("response-roll");
  await f.decide({ decision: "resume" });
  assert.deepEqual([right(f).damageVariant, right(f).formula, right(f).sourceActorUuid, state.rolled, mpOf(f.defender)],
    ["COUNTERATTACK", "9", f.defender.uuid, 1, 5]);
});

test("M7-03: dos respuestas simultáneas con identidades distintas ⇒ una aceptada, un débito y una tirada", async t => {
  const f = await open(t);
  state.rolls = [12, 12];
  const results = await Promise.allSettled([f.respond("r1"), f.respond("r2", { item: f.dodge })]);
  assert.deepEqual(results.map(result => result.status).sort(), ["fulfilled", "rejected"]);
  assert.deepEqual([state.rolled, mpOf(f.defender)], [1, 5]);
  assert.equal(f.persisted().responseDeclaration.itemId, f.counter.id);
  assert.equal(right(f).damageVariant, "COUNTERATTACK");
});
