// FORGE-01 E2a — Usos combinables, motor (contrato §8 y §8.1).
// Filas `by-use` de M1-06, M1-14 y M1-15; M3-05; AC-11, AC-12 y AC-19.
// Dobles de FG-H12; pendiente la prueba en Foundry real.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, combat, damage, mpOf, openOpposition, state, turn, users } from "./helpers/opposition-response-fixture.mjs";
import { classifyTurnAction } from "../scripts/combat/turn-state.js";
import { pendingActionCache } from "../scripts/actions/pending-action-cache.js";

const policy = await import("../scripts/actions/opposition-policy.js");
const resolver = await import("../scripts/actions/action-definition-resolver.js");
const abilities = await import("../scripts/actions/combat-ability-policy.js");
const { resolverCompetencia } = await import("../scripts/combat/competencia-engine.js");

const BY_USE = { useResolution: "by-use" };
const BOTH = { damageFormula: "3", danio: "3", counterDamageFormula: "9" };
const ALL = ["OFFENSIVE", "MOVEMENT", "DEFENSE", "DODGE", "COUNTERATTACK", "REACTION"];
const base = {
  categoria: "combate", actionType: "attack", damageType: "physical", formula: "1d20", resolutionResult: "damage",
  requiresOpposition: true, allowedResponses: ["DEFENSE", "DODGE", "COUNTERATTACK"], ...BOTH
};
const ability = (system = {}) => ({ id: "x", uuid: "Item.x", name: "Combinada", type: "competencia", system: { ...base, ...BY_USE, capabilities: ALL, ...system } });
const rejects = reasonCode => error => error.reasonCode === reasonCode;

/** Oposición con una respuesta combinada en lugar del contraataque del doble. */
const open = (t, { counterSystem = {}, ...options } = {}) => openOpposition(t, {
  ...options, attackSystem: { ...BOTH, ...options.attackSystem },
  counterSystem: { ...base, ...BY_USE, capabilities: ["OFFENSIVE", "DODGE", "REACTION"], ...counterSystem }
});
async function respond(f, rolls, options = {}, id = "r1") {
  state.rolls = [...rolls];
  return f.respond(id, options);
}
const granted = f => {
  const pending = f.persisted();
  return { success: pending.result.success, consequence: pending.winnerResolutionResult,
    damage: pending.damageEntitlements.length, squares: pending.reactionMovement?.allowance ?? 0 };
};
const untouched = (f, mp = 10) => assert.deepEqual(
  [mpOf(f.defender), f.persisted().status, f.persisted().responseDeclaration ?? null, state.rolled], [mp, "waiting-defense", null, 0]);

// ------------------------------------------------------- Función pura (§8, M1-14)
test("M1-14: consecuencia y clase por uso, con y sin modalidad", () => {
  const executionModes = [{ modeId: "M", label: "M", strategy: "narrative", resolutionResult: "utility", damageFormula: "5" }];
  const table = [
    ["OFFENSIVE", false, "offensive", "damage", "utility"],
    ["MOVEMENT", false, "movement", "movement", "movement"],
    ["DEFENSE", true, "reaction", "defense", "defense"],
    ["DODGE", true, "reaction", "movement", "movement"],
    ["COUNTERATTACK", true, "reaction", "damage", "damage"]
  ];
  for (const [use, reactive, kind, plain, withMode] of table) {
    const item = ability({ executionModes });
    assert.equal(classifyTurnAction(item, { use }), kind, use);
    assert.equal(resolver.resolveActionDefinition(item, { use }).resolutionResult, plain, use);
    assert.equal(resolver.resolveActionDefinition(item, { use, declaredMode: "M" }).resolutionResult, withMode, `${use} con modalidad`);
    const resolved = policy.resolveActionUse({ item, use, reactive });
    assert.deepEqual([resolved.use, resolved.reasonCode], [use, "OK"]);
    assert.equal(policy.resolveActionUse({ item, use, reactive: !reactive }).reasonCode, "ACTION_USE_NOT_AVAILABLE", `${use} fuera de su momento`);
  }
});

test("M1-14: sólo Ataque exige oposición; Movimiento y las reacciones no", () => {
  const requires = use => resolver.resolveActionDefinition(ability(), { use }).requiresOpposition;
  assert.deepEqual([requires("OFFENSIVE"), requires("MOVEMENT"), requires("DEFENSE"), requires("DODGE")], [true, false, false, false]);
});

test("un solo uso posible se infiere; con varios hay que elegir; no se escribe sobre el Item", () => {
  const item = Object.freeze(ability({ capabilities: Object.freeze(["OFFENSIVE", "DODGE", "REACTION"]) }));
  assert.equal(policy.resolveActionUse({ item }).use, "OFFENSIVE");
  assert.equal(policy.resolveActionUse({ item, reactive: true }).use, "DODGE");
  const both = policy.resolveActionUse({ item: ability() });
  assert.deepEqual([both.use, both.reasonCode, both.available], [null, "ACTION_USE_REQUIRED", ["OFFENSIVE", "MOVEMENT"]]);
});

test("§8.1: las capacidades propias de una modalidad restringen los usos", () => {
  const item = ability({ executionModes: [{ modeId: "M", capabilities: ["DODGE"] }, { modeId: "N", capabilities: [] }] });
  assert.equal(policy.resolveActionUse({ item, use: "OFFENSIVE", declaredMode: "M" }).reasonCode, "ACTION_USE_NOT_AVAILABLE");
  assert.equal(policy.resolveActionUse({ item, use: "DODGE", reactive: true, declaredMode: "M" }).reasonCode, "OK");
  assert.equal(policy.resolveActionUse({ item, use: "OFFENSIVE", declaredMode: "N" }).reasonCode, "OK");
});

// --------------------------------------------------------- Diferencial (AC-11)
test("AC-11: sin `by-use`, declarar un uso no cambia nada: definición, clase, política y daño", () => {
  const modes = [{ modeId: "M", label: "M", strategy: "narrative", resolutionResult: "damage", damageFormula: "5" }];
  const variants = [
    { capabilities: ALL }, { capabilities: ["OFFENSIVE", "DODGE", "REACTION"] }, { capabilities: ["DODGE", "REACTION"], resolutionResult: "movement" },
    { actionType: "defense", resolutionResult: "defense", capabilities: ["OFFENSIVE", "DEFENSE", "REACTION"] },
    { actionType: "movement", resolutionResult: "movement", capabilities: ["MOVEMENT"], requiresOpposition: false },
    { categoria: "contraataque", capabilities: [] }, { actionType: "utility", resolutionResult: "utility", damageFormula: "", danio: "" }
  ];
  const attack = { allowedResponses: ["DEFENSE", "DODGE", "COUNTERATTACK"], actionDomain: "PHYSICAL" };
  const actor = { system: { identidad: { classId: "guerrero" } } };
  for (const system of variants) {
    const absent = ability({ ...system, executionModes: modes });
    delete absent.system.useResolution;
    for (const useResolution of ["legacy", null, "desconocido"]) {
      const legacy = ability({ ...system, executionModes: modes, useResolution });
      for (const use of [null, "OFFENSIVE", "DODGE", "COUNTERATTACK"]) {
        for (const declaredMode of [null, "M"]) {
          assert.deepEqual(resolver.resolveActionDefinition(legacy, { declaredMode, use }), resolver.resolveActionDefinition(absent, { declaredMode }));
        }
        assert.equal(classifyTurnAction(legacy, { use }), classifyTurnAction(absent));
        const evaluate = item => policy.evaluateOppositionResponsePolicy({ actionDefinition: attack, actor, item, selectedCapability: use });
        assert.deepEqual(evaluate(legacy), evaluate(absent));
        assert.equal(Object.hasOwn(evaluate(absent).metadata, "useResolution"), false);
      }
    }
  }
  // FG-H1 y FG-H3 siguen igual en una habilidad anterior.
  const dodge = ability({ capabilities: ["OFFENSIVE", "DODGE", "REACTION"], useResolution: "legacy" });
  assert.equal(resolver.resolveActionDefinition(dodge).resolutionResult, "damage");
  assert.equal(classifyTurnAction(ability({ actionType: "defense", useResolution: "legacy" })), "reaction");
});

// ------------------------------------------------------- Reacción (AC-12, M1-06)
test("AC-12: Ofensiva + Esquiva que gana esquivando concede un cuadro y ningún daño (FG-H1)", async t => {
  const f = await open(t);
  await respond(f, [15]);
  assert.deepEqual(granted(f), { success: false, consequence: "movement", damage: 0, squares: 1 });
  const { selectedCapability, useResolution } = f.persisted().responseDeclaration;
  assert.deepEqual([selectedCapability, useResolution, f.persisted().responseResolutionResult], ["DODGE", "by-use", "movement"]);
  assert.equal(f.persisted().sourceUseResolution, "legacy");
});

test("la misma habilidad en `legacy` conserva su consecuencia única", async t => {
  const f = await open(t, { counterSystem: { useResolution: "legacy" } });
  await respond(f, [15]);
  assert.deepEqual(granted(f), { success: false, consequence: "damage", damage: 1, squares: 0 });
  assert.equal(f.persisted().responseDeclaration.useResolution, "legacy");
});

test("M1-06 y M1-14: cada respuesta `by-use`, para ambos ganadores", async t => {
  for (const [selectedCapability, consequence, rights, squares] of [
    ["DEFENSE", "defense", 0, 0], ["DODGE", "movement", 0, 1], ["COUNTERATTACK", "damage", 1, 0]
  ]) {
    for (const wins of [true, false]) {
      const f = await open(t, { counterSystem: { capabilities: ALL } });
      await respond(f, [wins ? 15 : 2], { selectedCapability });
      const variant = selectedCapability === "COUNTERATTACK" ? "COUNTERATTACK" : "NORMAL";
      assert.deepEqual(granted(f), wins ? { success: false, consequence, damage: rights, squares }
        : { success: true, consequence: "damage", damage: 1, squares: 0 }, selectedCapability);
      if (!wins || rights) {
        assert.deepEqual([f.persisted().damage.damageVariant, f.persisted().damage.formula], [variant, variant === "NORMAL" ? "3" : "9"]);
      }
    }
  }
});

test("contraataque de una habilidad cuya consecuencia configurada no es daño: recibe y lanza su derecho (FG-H3)", async t => {
  const f = await open(t, { counterSystem: { capabilities: ALL, resolutionResult: "utility", allowedResponses: [], actionDomain: null, responseDomain: "PHYSICAL" } });
  await respond(f, [15], { selectedCapability: "COUNTERATTACK" });
  state.rolls = [9, 5];
  await damage.executeResolvedDamageAuthoritative(f.id, { requestingUserId: users.defender.id });
  assert.deepEqual([f.persisted().damage.status, f.persisted().damage.total, f.attacker.system.vitales.hp.value], ["rolled", 9, 11]);
});

test("AC-19: el costo de MP no depende del uso y se cobra una vez", async t => {
  const costs = [];
  for (const [useResolution, selectedCapability] of [["legacy", "COUNTERATTACK"], ["by-use", "DEFENSE"], ["by-use", "DODGE"], ["by-use", "COUNTERATTACK"]]) {
    const f = await open(t, { counterSystem: { capabilities: ALL, useResolution } });
    await respond(f, [15], { selectedCapability });
    costs.push(10 - mpOf(f.defender));
  }
  assert.ok(costs[0] > 0);
  assert.deepEqual(costs, Array(4).fill(costs[0]));
});

// -------------------------------------------------- Compatibilidad (FG-H2, §8)
test("FG-H2: varias respuestas válidas sin preset permiten iniciar, y al responder hay que elegir", async t => {
  const f = await open(t, { counterSystem: { capabilities: ALL } });
  await assert.rejects(respond(f, [15]), rejects("AMBIGUOUS_RESPONSE_CAPABILITY"));
  untouched(f);
  await respond(f, [15], { selectedCapability: "DEFENSE" }, "r2");
  assert.equal(granted(f).consequence, "defense");
});

test("la compatibilidad evalúa cada uso con la política completa; el preset es sólo una sugerencia", () => {
  const actor = classId => ({ system: { identidad: { classId } } });
  const evaluate = (item, selectedCapability = null, domain = "PHYSICAL") => policy.evaluateOppositionResponsePolicy({
    actionDefinition: { allowedResponses: ["DODGE", "COUNTERATTACK"], actionDomain: domain }, actor: actor("guerrero"), item, selectedCapability });
  // Con dominio incompatible sólo queda la Esquiva: no hay nada que elegir.
  assert.equal(evaluate(ability(), null, "MAGICAL").selectedCapability, "DODGE");
  assert.equal(evaluate(ability(), "COUNTERATTACK", "MAGICAL").reasonCode, "COUNTERATTACK_DOMAIN_MISMATCH");
  const ambiguous = evaluate(ability({ responseCapability: "DODGE" }));
  assert.deepEqual([ambiguous.valid, ambiguous.reasonCode, ambiguous.metadata.availableUses, ambiguous.metadata.suggestedUse],
    [false, "AMBIGUOUS_RESPONSE_CAPABILITY", ["DODGE", "COUNTERATTACK"], "DODGE"]);
  assert.equal(evaluate(ability(), "DEFENSE").reasonCode, "RESPONSE_NOT_ALLOWED");
  assert.equal(evaluate(ability({ capabilities: ["DODGE"] })).reasonCode, "REACTION_NOT_DECLARED");
});

test("un contraataque sin fórmula normal no cuenta como respuesta, pero la Esquiva de la misma habilidad sí", () => {
  const definition = { allowedResponses: ["DODGE", "COUNTERATTACK"], actionDomain: "PHYSICAL" };
  const target = capabilities => ({ system: { identidad: { classId: "guerrero" } }, items: [ability({ capabilities, damageFormula: "", danio: "" })] });
  assert.equal(abilities.findTechnicallyCompatibleResponses(target(["COUNTERATTACK", "REACTION"]), definition).length, 0);
  assert.equal(abilities.findTechnicallyCompatibleResponses(target(["DODGE", "COUNTERATTACK", "REACTION"]), definition).length, 1);
});

test("§8.1: Contraataque sin fórmula normal se rechaza al declarar y al responder, sin cobrar", async t => {
  const f = await open(t, { counterSystem: { capabilities: ALL, damageFormula: "", danio: "", counterDamageFormula: "9" } });
  await assert.rejects(actions.declareOppositionResponseAuthoritative({ pendingActionId: f.id, defenderActorUuid: f.defender.uuid,
    responseItemId: f.counter.id, selectedCapability: "COUNTERATTACK", requestingUserId: users.defender.id }), /damageFormula vacía/);
  await assert.rejects(respond(f, [15], { selectedCapability: "COUNTERATTACK" }), /damageFormula vacía/);
  untouched(f);
  // Esa fórmula no le hace falta a la Esquiva.
  await respond(f, [15], { selectedCapability: "DODGE" }, "r2");
  assert.equal(granted(f).squares, 1);
});

test("§7.3: una tirada previa sin declaración no puede usar `by-use`", async t => {
  const f = await open(t);
  await assert.rejects(f.respond("r1", { defenderRoll: { total: 15 } }), rejects("RESPONSE_DECLARATION_REQUIRED"));
  untouched(f);
});

test("un uso ofensivo no sirve para responder", async t => {
  const f = await open(t);
  await assert.rejects(respond(f, [15], { selectedCapability: "OFFENSIVE" }));
  untouched(f);
});

test("escudo: sólo la Defensa lo exige y lo desgasta", async t => {
  const shield = { capabilities: ALL, actionType: "defense", defenseType: "shield", effect: "block" };
  const f = await open(t, { counterSystem: shield });
  await assert.rejects(respond(f, [15], { selectedCapability: "DEFENSE" }), /escudo/);
  untouched(f);
  await respond(f, [15], { selectedCapability: "DODGE" }, "r2");
  assert.deepEqual([granted(f).squares, f.persisted().shieldWear], [1, null]);
});

// ------------------------------------------------------- Regla fijada (M3-05, §7.2)
test("M3-05: una oposición anterior a E1 ignora que la habilidad pase a `by-use`", async t => {
  const f = await open(t);
  for (const pending of [f.persisted(), actions.getPendingAction(f.id)]) {
    delete pending.rulesVersion;
    delete pending.sourceUseResolution;
  }
  await respond(f, [15]);
  assert.deepEqual(granted(f), { success: false, consequence: "damage", damage: 1, squares: 0 });
  assert.equal(Object.hasOwn(f.persisted().responseDeclaration, "useResolution"), false);
});

test("la regla queda fijada al declarar: cambiar el Item después no la altera, en ningún sentido", async t => {
  for (const [before, after, consequence] of [["by-use", "legacy", "movement"], ["legacy", "by-use", "damage"]]) {
    const f = await open(t, { counterSystem: { useResolution: before } });
    await actions.declareOppositionResponseAuthoritative({ pendingActionId: f.id, defenderActorUuid: f.defender.uuid,
      responseItemId: f.counter.id, selectedCapability: "DODGE", requestingUserId: users.defender.id });
    f.counter.system.useResolution = after;
    await respond(f, [15], { selectedCapability: "DODGE" });
    assert.deepEqual([granted(f).consequence, f.persisted().responseDeclaration.useResolution], [consequence, before]);
  }
});

test("la respuesta interrumpida conserva uso y regla tras recuperar, con un solo cobro", async t => {
  const f = await open(t, { counterSystem: { capabilities: ALL } });
  state.rolls = [15];
  await f.interruptAndRecover("response-roll", "r1", { selectedCapability: "DODGE" });
  assert.equal(f.persisted().responseDeclaration.useResolution, "by-use");
  f.counter.system.useResolution = "legacy";
  const mp = mpOf(f.defender);
  await f.decide({ decision: "continue", generation: f.persisted().responseAttempt?.generation });
  await f.respond("r2", { selectedCapability: "DODGE" }).catch(error => { if (f.persisted().status !== "resolved") throw error; });
  assert.deepEqual([granted(f).consequence, granted(f).damage, mpOf(f.defender), state.rolled], ["movement", 0, mp, 1]);
});

// ------------------------------------------------------- Turno propio (M1-15)
const COMBINED = { ...base, ...BY_USE, capabilities: ["OFFENSIVE", "DODGE", "REACTION"] };

test("M1-15: Ofensiva + Esquiva puede atacar en su turno, y su regla queda en la oposición (FG-H5)", async t => {
  const f = await open(t, { attackSystem: { ...COMBINED, actionType: "defense" }, create: { sourceUseResolution: "legacy", sourceSelectedCapability: "DODGE" } });
  const { sourceUseResolution, sourceSelectedCapability, resolutionResult } = f.persisted();
  assert.deepEqual([sourceUseResolution, sourceSelectedCapability, resolutionResult], ["by-use", "OFFENSIVE", "damage"], "lo decide la autoridad, no el cliente");
  await respond(f, [2]);
  assert.deepEqual([granted(f).damage, f.persisted().damage.formula], [1, "3"]);
});

test("atacar y moverse: iniciar la oposición exige elegir Ataque, sin cobrar", async t => {
  const attackSystem = { ...COMBINED, capabilities: ["OFFENSIVE", "MOVEMENT"] };
  await assert.rejects(open(t, { attackSystem }), rejects("ACTION_USE_REQUIRED"));
  await assert.rejects(open(t, { attackSystem, create: { selectedCapability: "MOVEMENT" } }), /no requiere/);
  await assert.rejects(open(t, { attackSystem, create: { selectedCapability: "DODGE" } }), rejects("ACTION_USE_NOT_AVAILABLE"));
  const f = await open(t, { attackSystem, create: { selectedCapability: "OFFENSIVE" } });
  assert.equal(f.persisted().sourceSelectedCapability, "OFFENSIVE");
});

/** Turno del atacante recién empezado y sin oposiciones. */
async function ownTurn(t, attackSystem) {
  const f = await open(t);
  combat.flags = {};
  pendingActionCache.actions.clear();
  f.combatant.flags = { mtrol: {} };
  f.attack.flags = {};
  await turn.startCombatantTurnAuthoritative(f.combatant, turn.getTurnContext());
  delete f.attack.system.capabilities;
  Object.assign(f.attack.system, { ...COMBINED, ...attackSystem });
  Object.assign(state, { rolls: [], rolled: 0 });
  return f;
}
const guard = (f, use) => turn.getActionGuard(f.attacker, f.attack, use ? { actionUse: { use } } : {});
const roll = (f, options = {}) => resolverCompetencia({ actor: f.attacker, item: f.attack, targetToken: { actor: f.defender }, ...options });

test("M1-15: Esquiva sin oposición se rechaza antes de cobrar y de tirar", async t => {
  const f = await ownTurn(t, {});
  assert.equal(guard(f).allowed, true);
  assert.equal(guard(f, "DODGE").allowed, false);
  f.attack.system.capabilities = ["DODGE", "REACTION"];
  assert.deepEqual([guard(f).allowed, guard(f).kind], [false, "reaction"]);
  const mp = mpOf(f.attacker);
  assert.equal(await roll(f), null);
  assert.deepEqual([mpOf(f.attacker), state.rolled], [mp, 0]);
  // Tampoco fuera de combate: sin oposición no hay a qué reaccionar.
  combat.started = false;
  assert.equal(guard(f).allowed, false);
});

test("atacar y moverse sin elegir: se ofrece, pero no se ejecuta ni se cobra", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"] });
  assert.deepEqual([guard(f).allowed, guard(f).availableUses], [true, ["OFFENSIVE", "MOVEMENT"]]);
  const mp = mpOf(f.attacker);
  assert.equal(await roll(f), null);
  assert.deepEqual([mpOf(f.attacker), state.rolled], [mp, 0]);
  await assert.rejects(turn.finalizeResolvedCompetenciaUse(f.attacker, f.attack, { total: 20 }), rejects("ACTION_USE_REQUIRED"));
});

test("Movimiento elegido: concede movimiento y no gasta la acción ofensiva; Ataque la consume", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"] });
  const moved = await turn.finalizeResolvedCompetenciaUse(f.attacker, f.attack, { total: 20 }, { actionUse: { use: "MOVEMENT" } });
  assert.deepEqual([moved.kind, moved.granted], ["movement", 2]);
  const g = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"], resolutionResult: "movement" });
  const attacked = await turn.finalizeResolvedCompetenciaUse(g.attacker, g.attack, { total: 20 }, { actionUse: { use: "OFFENSIVE" } });
  assert.deepEqual([attacked.kind, attacked.state.actionConsumed], ["offensive", true]);
});

test("el selector attack/movement existente elige el uso, sin exigir objetivo para moverse", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"] });
  assert.equal(turn.getActionGuard(f.attacker, f.attack, { kindOverride: "movement" }).kind, "movement");
  state.rolls = [12];
  const result = await roll(f, { actionMode: "movement", targetToken: null });
  assert.equal(result.resultadoCompetencia.total > 0, true);
});

test("el pedido por socket no puede imponer la regla: sólo el uso", async t => {
  const f = await ownTurn(t, { capabilities: ["OFFENSIVE", "MOVEMENT"] });
  await assert.rejects(turn.turnSocketOperations.finalizeTurnUseAuthoritative({ actorUuid: f.attacker.uuid, itemId: f.attack.id,
    resolution: { finalResult: 20 }, actionUse: { useResolution: "legacy" } }, { requestingUserId: users.attacker.id }), rejects("ACTION_USE_REQUIRED"));
});
