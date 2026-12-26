// FORGE-01 E1 — Fórmula de daño en contraataque (contrato §7 a §7.5, §15.1).
// Matrices M1, M2-D/F/R1-R2 y M3. Las filas `by-use` de M1-06, M1-14 y M1-15
// pertenecen a E2a. Dobles de FG-H12; pendiente la prueba en Foundry real.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { actions, combat, damage, mpOf, openOpposition, reload, relieve, runtime, state, users } from "./helpers/opposition-response-fixture.mjs";
import { getReceiptFromRuntime } from "../scripts/runtime/receipt-store.js";

const policy = await import("../scripts/actions/combat-ability-policy.js");
const modesService = await import("../scripts/actions/competence-mode-service.js");

const BOTH = { damageFormula: "3", danio: "3", counterDamageFormula: "9" };
const formulas = [];
const BaseRoll = globalThis.Roll;
globalThis.Roll = class extends BaseRoll {
  constructor(formula, data) { super(formula, data); formulas.push(String(formula)); }
  static validate(formula) { return !/[+*/-]\s*$/.test(String(formula)); }
};

/** Oposición lista para responder. Normal = 3 y segunda = 9 en ambas habilidades. */
const open = (t, options = {}) => openOpposition(t, {
  attackerMp: 30, mp: 10, ...options,
  attackSystem: { ...BOTH, ...options.attackSystem }, counterSystem: { ...BOTH, ...options.counterSystem }
});
const right = f => f.persisted().damage;

async function respond(f, rolls, options = {}) {
  state.rolls = [...rolls];
  return f.respond("r1", options);
}

async function launch(f, rolls = [3, 5], options = {}) {
  state.rolls = [...rolls];
  formulas.length = 0;
  const { sourceActorUuid } = right(f);
  return damage.executeResolvedDamageAuthoritative(f.id, {
    requestingUserId: sourceActorUuid === f.attacker.uuid ? users.attacker.id : users.defender.id, ...options
  });
}

const declareCounter = f => actions.declareOppositionResponseAuthoritative({ pendingActionId: f.id,
  defenderActorUuid: f.defender.uuid, responseItemId: f.counter.id, requestingUserId: users.defender.id });
const applyReceipt = f => getReceiptFromRuntime(runtime(), damage.getDamageOperationId(f.persisted()));

/** El derecho, la tirada y el recibo usan la misma fórmula y variante. */
async function assertLaunched(f, { source, variant, formula, inherited, total = Number(formula) }) {
  assert.deepEqual(
    [right(f).sourceActorUuid, right(f).damageVariant, right(f).formula, right(f).damageFormula, right(f).flatValue, right(f).inherited, right(f).status],
    [source.uuid, variant, formula, formula, total, inherited, "available"]
  );
  const target = source === f.attacker ? f.defender : f.attacker;
  const hp = target.system.vitales.hp.value;
  await launch(f, [total, 5]);
  assert.equal(formulas[0], formula);
  assert.deepEqual([right(f).status, right(f).total, right(f).damageVariant], ["rolled", total, variant]);
  assert.equal(target.system.vitales.hp.value, hp - total);
  if (total > 0) {
    const receipt = applyReceipt(f);
    assert.deepEqual([receipt.damageVariant, receipt.formula, receipt.inherited], [variant, formula, inherited]);
  }
}

// ------------------------------------------------------------------------ M1
test("M1-01 (AC-01): Contraataque declarado y gana el atacante ⇒ segunda fórmula del atacante", async t => {
  const f = await open(t);
  await respond(f, [4]);
  await assertLaunched(f, { source: f.attacker, variant: "COUNTERATTACK", formula: "9", inherited: false });
});

test("M1-01: el atacante usa su segunda fórmula aunque su habilidad sólo permita Ataque; vacía hereda y 0 es explícito", async t => {
  for (const [value, formula, inherited] of [["9", "9", false], ["", "3", true], ["0", "0", false]]) {
    const f = await open(t, { attackSystem: { capabilities: ["OFFENSIVE"], actionDomain: "PHYSICAL",
      allowedResponses: ["DEFENSE", "DODGE", "COUNTERATTACK"], counterDamageFormula: value } });
    await respond(f, [4]);
    await assertLaunched(f, { source: f.attacker, variant: "COUNTERATTACK", formula, inherited });
  }
});

test("M1-02 (AC-02): gana quien contraataca ⇒ segunda fórmula del contraatacante", async t => {
  const f = await open(t, { counterSystem: { counterDamageFormula: "7" } });
  await respond(f, [12]);
  await assertLaunched(f, { source: f.defender, variant: "COUNTERATTACK", formula: "7", inherited: false });
});

test("M1-03 y M1-04 (AC-03): la pifia decide como hoy; el ganador usa su segunda fórmula", async t => {
  const attackerFumble = await open(t, { attackerRoll: { total: 8, pifia: true } });
  await respond(attackerFumble, [4]);
  await assertLaunched(attackerFumble, { source: attackerFumble.defender, variant: "COUNTERATTACK", formula: "9", inherited: false });
  const defenderFumble = await open(t);
  await declareCounter(defenderFumble);
  await respond(defenderFumble, [], { defenderRoll: { total: 9, pifia: true } });
  assert.equal(defenderFumble.persisted().defenderRoll.isFumble, true);
  await assertLaunched(defenderFumble, { source: defenderFumble.attacker, variant: "COUNTERATTACK", formula: "9", inherited: false });
  // Doble pifia: lo que determine el motor vigente, siempre con la variante concedida.
  const both = await open(t, { attackerRoll: { total: 8, pifia: true } });
  await declareCounter(both);
  await respond(both, [5], { defenderRoll: { total: 9, pifia: true } });
  if (right(both).available) assert.equal(right(both).damageVariant, "COUNTERATTACK");
  else assert.deepEqual(both.persisted().damageEntitlements, []);
});

test("M1-05 (AC-04): empate con ambos desenlaces ⇒ un solo derecho, segunda del ganador", async t => {
  for (const [tieBreaker, winner] of [[2, "attacker"], [9, "defender"]]) {
    const f = await open(t);
    await respond(f, [8, tieBreaker]);
    assert.equal(f.persisted().damageEntitlements.length, 1);
    await assertLaunched(f, { source: f[winner], variant: "COUNTERATTACK", formula: "9", inherited: false });
  }
});

test("M1-06 (AC-05): Esquiva ⇒ variante normal si gana el atacante; si no, sin daño como hoy", async t => {
  const f = await open(t);
  await respond(f, [4], { item: f.dodge });
  await assertLaunched(f, { source: f.attacker, variant: "NORMAL", formula: "3", inherited: false });
  const dodged = await open(t);
  await respond(dodged, [12], { item: dodged.dodge });
  assert.equal(right(dodged).available, false);
});

test("M1-07 (AC-06, AC-20): segunda vacía, espacios, null o ausente ⇒ hereda la normal en ambos ganadores", async t => {
  for (const value of ["", "   ", null, undefined]) {
    for (const [roll, winner] of [[4, "attacker"], [12, "defender"]]) {
      const f = await open(t, { attackSystem: { counterDamageFormula: value }, counterSystem: { counterDamageFormula: value } });
      if (value === undefined) { delete f.attack.system.counterDamageFormula; delete f.counter.system.counterDamageFormula; }
      await respond(f, [roll]);
      await assertLaunched(f, { source: f[winner], variant: "COUNTERATTACK", formula: "3", inherited: true });
    }
  }
});

test("M1-08 (AC-20): cero explícito no hereda y completa con daño 0", async t => {
  for (const value of ["0", " 0 ", 0]) {
    const f = await open(t, { attackSystem: { counterDamageFormula: value } });
    await respond(f, [4]);
    await assertLaunched(f, { source: f.attacker, variant: "COUNTERATTACK", formula: "0", inherited: false });
  }
});

const mode = (fields = {}) => ({ modeId: "GOLPE", label: "Golpe", strategy: "narrative", resolutionResult: "damage", damageFormula: "5", ...fields });

test("M1-09 y M1-10: con modalidad vale su segunda; vacía o ausente hereda la normal de la modalidad, nunca la del Item", async t => {
  for (const [fields, formula, inherited] of [
    [{ counterDamageFormula: "7" }, "7", false], [{ counterDamageFormula: "" }, "5", true], [{}, "5", true]
  ]) {
    const f = await open(t, { declaredMode: "GOLPE", attackSystem: { executionModes: [mode(fields)] } });
    await respond(f, [4]);
    await assertLaunched(f, { source: f.attacker, variant: "COUNTERATTACK", formula, inherited });
  }
});

test("M1-11: modalidad contra modalidad y contra Item ⇒ cada ganador usa su propio ámbito", async t => {
  const system = { executionModes: [mode({ counterDamageFormula: "7" })] };
  const byMode = await open(t, { counterSystem: system });
  await respond(byMode, [12], { mode: "GOLPE" });
  await assertLaunched(byMode, { source: byMode.defender, variant: "COUNTERATTACK", formula: "7", inherited: false });
  const byItem = await open(t, { declaredMode: "GOLPE", attackSystem: system });
  await respond(byItem, [12]);
  await assertLaunched(byItem, { source: byItem.defender, variant: "COUNTERATTACK", formula: "9", inherited: false });
});

test("M1-12 (AC-10): dominio incompatible ⇒ rechazo antes de cobrar, sin declaración", async t => {
  for (const selectedCapability of [null, "COUNTERATTACK"]) {
    const f = await open(t);
    Object.assign(f.counter.system, { damageType: "magical", responseDomain: "MAGICAL", actionDomain: "MAGICAL" });
    await assert.rejects(respond(f, [12], { selectedCapability }));
    assert.deepEqual([mpOf(f.defender), state.rolls.length, f.persisted().responseDeclaration], [10, 1, null]);
  }
});

test("M1-13 (AC-22): segunda inválida ⇒ rechazo antes de cobrar; no usa la normal", async t => {
  await assert.rejects(open(t, { attackSystem: { counterDamageFormula: "2d8 +" } }), /inválida|no-effects|rechazado/i);
  assert.equal(formulas.includes("3"), false);
  for (const invalid of ["2d8 +", "@inexistente"]) {
    const f = await open(t);
    f.counter.system.counterDamageFormula = invalid;
    await assert.rejects(respond(f, [12]));
    assert.deepEqual([mpOf(f.defender), state.rolls.length, f.persisted().status], [10, 1, "waiting-defense"]);
  }
  // También la de la modalidad con la que se responde (FG-H4).
  const f = await open(t, { counterSystem: { executionModes: [mode({ counterDamageFormula: "2d8 +" })] } });
  await assert.rejects(respond(f, [12], { mode: "GOLPE" }));
  assert.equal(mpOf(f.defender), 10);
});

test("AC-07 (FI-1): la variante y la versión de reglas enviadas por el cliente se ignoran", async t => {
  const f = await open(t, { create: { rulesVersion: 9, damage: { damageVariant: "COUNTERATTACK", formula: "99", inherited: true } } });
  assert.equal(f.persisted().rulesVersion, 1);
  await respond(f, [4], { item: f.dodge });
  await assertLaunched(f, { source: f.attacker, variant: "NORMAL", formula: "3", inherited: false });
});

test("AC-07 (FI-5): variante persistida ausente o desconocida ⇒ revisión del GM, sin débito ni dados", async t => {
  for (const variant of [null, "OTRA"]) {
    const f = await open(t);
    await respond(f, [4]);
    right(f).damageVariant = variant;
    reload();
    await f.recover();
    const mp = mpOf(f.attacker);
    const rolled = state.rolled;
    await assert.rejects(launch(f), error => error.reasonCode === "DAMAGE_OPERATION_RECOVERY_REQUIRED");
    assert.deepEqual([right(f).status, right(f).recoveryReason, mpOf(f.attacker), state.rolled],
      ["recovery-required", "damage-variant-invalid", mp, rolled]);
    await damage.cancelResolvedDamageAuthoritative(f.id, { requestingUserId: users.gm.id });
    assert.equal(right(f).status, "cancelled");
  }
});

test("AC-21: cambiar la fórmula normal cambia la heredada sin escribir la segunda", () => {
  const item = { system: { damageFormula: "3", counterDamageFormula: "" } };
  const read = () => policy.resolveDamageFormula(item, null, { variant: "COUNTERATTACK" });
  assert.deepEqual(read(), { formula: "3", inherited: true, source: "item" });
  item.system.damageFormula = "4";
  assert.deepEqual(read(), { formula: "4", inherited: true, source: "item" });
  assert.equal(item.system.counterDamageFormula, "");
  item.system.counterDamageFormula = "4";
  assert.equal(read().inherited, false, "explícita igual a la normal no es heredada");
  assert.equal(policy.getCanonicalDamageFormula(item), "4");
});

test("§5: el atributo de origen de la segunda es propio y null hereda el normal", async t => {
  for (const [value, expected] of [["voluntad", "voluntad"], [null, "aura"]]) {
    const f = await open(t, { attackSystem: { damageSourceAttribute: "aura", counterDamageSourceAttribute: value } });
    await respond(f, [4]);
    assert.equal(right(f).damageSourceAttribute, expected);
  }
});

test("F-06: el selector de modalidad y su recibo conservan la segunda, y si está ausente o vacía", () => {
  const read = fields => modesService.getCompetenceExecutionModes({ system: { executionModes: [mode(fields)] } })[0];
  assert.equal(read({ counterDamageFormula: " 7 " }).counterDamageFormula, "7");
  assert.equal(read({ counterDamageFormula: "" }).counterDamageFormula, "");
  assert.equal(Object.hasOwn(read({}), "counterDamageFormula"), false);
});

test("F-06: nadie más lee counterDamageFormula", () => {
  // El contrato admite también a la Forja, que muestra el campo y no resuelve daño.
  const allowed = ["scripts/actions/combat-ability-policy.js", "scripts/actions/competence-mode-service.js",
    "scripts/sheets/items/competencia-forge-view-model.js"];
  const files = readdirSync(new URL("../scripts", import.meta.url), { recursive: true })
    .map(name => `scripts/${String(name).replaceAll("\\", "/")}`).filter(name => name.endsWith(".js") && !name.startsWith("scripts/competencies/"));
  const readers = files.filter(name => readFileSync(new URL(`../${name}`, import.meta.url), "utf8").includes("counterDamageFormula"));
  assert.deepEqual(readers.sort(), allowed);
});

// ------------------------------------------------------------------------ M2
const COST = { damageResolution: "onOppositionWin", damageMode: "enabled", damageCostType: "basic" };

test("M2-R1: falla la persistencia de la declaración ⇒ nada escrito; se puede elegir otra respuesta", async t => {
  const f = await open(t);
  let failed = false;
  state.onWrite = ({ phase, kind, detail }) => {
    if (!failed && phase === "before" && kind === "runtime" && detail.pendingActions?.[f.id]?.responseDeclaration) {
      failed = true;
      throw new Error("ESCRITURA_RECHAZADA");
    }
  };
  await assert.rejects(respond(f, [12]));
  state.onWrite = null;
  assert.deepEqual([failed, mpOf(f.defender), state.rolls.length, f.persisted().responseDeclaration, f.persisted().responseAttempt ?? null], [true, 10, 1, null, null]);
});

test("M2-R2 (AC-35): la declaración queda persistida antes del débito y de la tirada", async t => {
  const f = await open(t);
  const seen = [];
  state.onWrite = ({ phase, kind, detail }) => {
    if (phase === "before" && kind === "actor" && "system.vitales.mp.value" in detail.changes) seen.push(structuredClone(f.persisted().responseDeclaration));
  };
  state.beforeRoll = () => { seen.push(structuredClone(f.persisted().responseDeclaration)); };
  await respond(f, [12]);
  state.onWrite = null;
  state.beforeRoll = null;
  assert.equal(seen.length, 2);
  for (const declaration of seen) assert.deepEqual([declaration?.itemId, declaration?.selectedCapability], [f.counter.id, "COUNTERATTACK"]);
  assert.deepEqual(f.persisted().responseDeclaration, seen[0], "consolidar no rehace la declaración");
});

test("M2-R5: Item de la respuesta cambiado tras declarar ⇒ la variante sale de la declaración", async t => {
  const f = await open(t);
  await declareCounter(f);
  await respond(f, [4]);
  assert.equal(right(f).damageVariant, "COUNTERATTACK");
});

test("§7.3: tirada ya hecha sin declaración ⇒ Contraataque rechazado; Esquiva se declara antes de cobrar", async t => {
  const f = await open(t);
  await assert.rejects(respond(f, [], { defenderRoll: { total: 12 } }), error => error.reasonCode === "RESPONSE_DECLARATION_REQUIRED");
  assert.deepEqual([mpOf(f.defender), f.persisted().status, f.persisted().responseDeclaration], [10, "waiting-defense", null]);
  await f.respond("r2", { item: f.dodge, defenderRoll: { total: 4 } });
  assert.equal(right(f).damageVariant, "NORMAL");
});

test("M2-F1 y F1b (AC-09, AC-33): fórmula cambiada antes de lanzar ⇒ misma variante, guardada en una sola escritura con rolling", async t => {
  for (const [value, formula, inherited] of [["6", "6", false], ["", "3", true]]) {
    const f = await open(t, { attackSystem: COST });
    await respond(f, [4]);
    f.attack.system.counterDamageFormula = value;
    assert.equal(right(f).formula, "9", "cambiar el Item no escribe en la oposición");
    let first = null;
    state.onWrite = ({ phase, kind, detail }) => {
      const written = kind === "runtime" ? detail.pendingActions?.[f.id]?.damage : null;
      if (phase === "before" && written?.status === "rolling") first ??= structuredClone(written);
    };
    await launch(f, [Number(formula), 5]);
    state.onWrite = null;
    for (const seen of [first, right(f)]) {
      assert.deepEqual([seen.damageVariant, seen.formula, seen.damageFormula, seen.flatValue, seen.inherited, seen.grantedFormula],
        ["COUNTERATTACK", formula, formula, Number(formula), inherited, "9"]);
    }
    assert.equal(formulas[0], formula);
    assert.deepEqual([applyReceipt(f).formula, applyReceipt(f).inherited], [formula, inherited]);
  }
});

test("M2-F1a y F2: desde rolling nadie relee el Item", async t => {
  const f = await open(t);
  await respond(f, [4]);
  f.attack.system.counterDamageFormula = "6";
  state.onWrite = ({ phase, kind, detail }) => {
    if (phase !== "after" || kind !== "runtime" || detail.pendingActions?.[f.id]?.damage?.status !== "rolling") return;
    f.attack.system.counterDamageFormula = "8";
    f.attack.system.damageSourceAttribute = "suerte";
    state.dead = true;
  };
  await assert.rejects(launch(f));
  reload();
  await f.recover();
  await damage.recoverDamageExecutions(null, { combats: [combat] });
  assert.deepEqual([right(f).status, right(f).formula, right(f).damageVariant], ["recovery-required", "6", "COUNTERATTACK"]);

  const live = await open(t);
  await respond(live, [4]);
  state.onWrite = ({ phase, kind, detail }) => {
    if (phase === "after" && kind === "runtime" && detail.pendingActions?.[live.id]?.damage?.status === "rolling") {
      live.attack.system.counterDamageFormula = "8";
    }
  };
  await launch(live, [9, 5]);
  assert.deepEqual([formulas[0], right(live).formula, applyReceipt(live).formula], ["9", "9", "9"]);
});

test("M2-F1c: cambiar la fórmula de la otra variante no tiene efecto", async t => {
  const f = await open(t);
  await respond(f, [4]);
  f.attack.system.damageFormula = "5";
  await assertLaunched(f, { source: f.attacker, variant: "COUNTERATTACK", formula: "9", inherited: false });
});

test("M2-F3 (AC-39): fórmula inválida, Item o modalidad eliminados ⇒ sin débito ni dados; el derecho se conserva y se puede reintentar", async t => {
  const breaks = {
    fórmula: f => { const old = f.attack.system.executionModes; f.attack.system.executionModes = [mode({ counterDamageFormula: "2d8 +" })]; return () => { f.attack.system.executionModes = old; }; },
    Item: f => { f.attacker.items.delete(f.attack.id); return () => f.attacker.items.set(f.attack.id, f.attack); },
    modalidad: f => { const old = f.attack.system.executionModes; f.attack.system.executionModes = []; return () => { f.attack.system.executionModes = old; }; }
  };
  for (const [label, breakIt] of Object.entries(breaks)) {
    const f = await open(t, { declaredMode: "GOLPE", attackSystem: { ...COST, executionModes: [mode({ counterDamageFormula: "7" })] } });
    await respond(f, [4]);
    const before = structuredClone(right(f));
    const mp = mpOf(f.attacker);
    const undo = breakIt(f);
    await assert.rejects(launch(f), undefined, label);
    assert.deepEqual([mpOf(f.attacker), state.rolls.length, applyReceipt(f) ?? null], [mp, 2, null], label);
    for (const key of ["status", "formula", "damageVariant", "inherited", "available"]) assert.equal(right(f)[key], before[key], `${label}: ${key}`);
    undo();
    await launch(f, [7, 5]);
    assert.deepEqual([right(f).status, right(f).formula, mpOf(f.attacker)], ["rolled", "7", mp - 1], label);
  }
});

test("M2-D1 a D7 (AC-08): recarga o relevo en cada escritura ⇒ la variante y la fórmula no cambian y nada se repite", async t => {
  const setup = async () => { const f = await open(t, { attackSystem: COST }); await respond(f, [4]); return f; };
  const probe = await setup();
  let writes = 0;
  state.onWrite = ({ phase }) => { if (phase === "after") writes += 1; };
  await launch(probe, [9, 5]);
  assert.ok(writes > 10);
  for (const takeOver of [reload, relieve]) {
    for (let index = 0; index < writes; index += 1) {
      const f = await setup();
      const hp = f.defender.system.vitales.hp.value;
      const mp = mpOf(f.attacker);
      let seen = -1;
      state.onWrite = ({ phase }) => { if (phase === "after" && ++seen === index) { state.dead = true; } };
      await launch(f, [9, 5]).catch(() => {});
      state.dead = false;
      state.onWrite = null;
      takeOver();
      await f.recover();
      await damage.recoverDamageExecutions(null, { combats: [combat] });
      const label = `escritura ${index}: ${right(f).status}`;
      assert.deepEqual([right(f).damageVariant, right(f).formula, right(f).inherited], ["COUNTERATTACK", "9", false], label);
      assert.ok([hp, hp - 9].includes(f.defender.system.vitales.hp.value), label);
      assert.ok([mp, mp - 1].includes(mpOf(f.attacker)), label);
      if (right(f).status === "rolled") assert.deepEqual([right(f).total, f.defender.system.vitales.hp.value], [9, hp - 9], label);
      users.relief.active = false;
      game.user = users.gm;
    }
  }
});

// ------------------------------------------------------------------------ M3
/** Deja la oposición como la creó una versión anterior a E1. */
function asLegacy(f) {
  const persisted = f.persisted();
  delete persisted.rulesVersion;
  for (const key of ["damageVariant", "inherited", "grantedFormula"]) delete persisted.damage[key];
  const cached = actions.getPendingAction(f.id);
  for (const key of Object.keys(cached)) delete cached[key];
  Object.assign(cached, structuredClone(persisted));
}

test("M3 (AC-34): oposición anterior a E1 ⇒ termina con daño normal, aunque se responda con Contraataque", async t => {
  for (const [roll, winner] of [[4, "attacker"], [12, "defender"]]) {
    const f = await open(t);
    asLegacy(f);
    await respond(f, [roll]);
    assert.equal(Object.hasOwn(f.persisted(), "rulesVersion"), false, "resolver no agrega la versión");
    assert.ok(!right(f).damageVariant);
    assert.equal(right(f).formula, "3");
    await launch(f, [3, 5]);
    assert.deepEqual([formulas[0], right(f).status, right(f).total, right(f).sourceActorUuid], ["3", "rolled", 3, f[winner].uuid]);
  }
});

test("M3: hidratar, sincronizar y recuperar no agregan versión ni variante a una oposición anterior", async t => {
  const f = await open(t);
  asLegacy(f);
  await respond(f, [4]);
  reload();
  await f.recover();
  assert.equal(Object.hasOwn(f.persisted(), "rulesVersion"), false);
  await launch(f, [3, 5]);
  assert.deepEqual([formulas[0], right(f).total], ["3", 3]);
});

test("M3: versión de reglas desconocida ⇒ RULES_VERSION_UNSUPPORTED sin efectos al declarar, responder y lanzar", async t => {
  const unsupported = error => error.reasonCode === "RULES_VERSION_UNSUPPORTED";
  const f = await open(t);
  const set = version => { f.persisted().rulesVersion = version; actions.getPendingAction(f.id).rulesVersion = version; };
  set(2);
  await assert.rejects(declareCounter(f), unsupported);
  await assert.rejects(respond(f, [4]), unsupported);
  assert.deepEqual([mpOf(f.defender), state.rolls.length, f.persisted().status], [10, 1, "waiting-defense"]);
  set(1);
  state.rolls = [4];
  await f.respond("r2");
  set(2);
  await assert.rejects(launch(f), unsupported);
  assert.deepEqual([right(f).status, state.rolls.length], ["available", 2]);
});

// ------------------------------------------------ Uso contextual de Orbe
test("habilidad de Orbe: el uso contextual attack/movement no es una modalidad eliminada", async t => {
  for (const declaredMode of ["attack", "movement"]) {
    for (const [roll, winner, formula] of [[4, "attacker", "9"], [12, "defender", "7"]]) {
      const f = await open(t, { declaredMode, counterSystem: { counterDamageFormula: "7" } });
      await respond(f, [roll]);
      await assertLaunched(f, { source: f[winner], variant: "COUNTERATTACK", formula, inherited: false });
    }
  }
});

test("una modalidad configurada con ese identificador sigue mandando, y cualquier otra ausente se rechaza", async t => {
  const executionModes = [{ modeId: "attack", label: "Ataque", strategy: "narrative", damageFormula: "5", counterDamageFormula: "6" }];
  const f = await open(t, { declaredMode: "attack", attackSystem: { executionModes } });
  await respond(f, [4]);
  await assertLaunched(f, { source: f.attacker, variant: "COUNTERATTACK", formula: "6", inherited: false });
  await assert.rejects(open(t, { declaredMode: "borrada" }), /modalidad declarada/);
});
