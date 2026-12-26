// W3-INFRA R3 — extensión de recovery aislada (wave3-turn-consume-api.md,
// «Delta R3 · Extensión de recovery R3»). Sin cambios de claim/commit/avance:
// registro de pasos de dominio con aislamiento de errores y corte por
// autoridad, recovery Ground por comando (default idéntico) y detección de
// marcas de avance de turno huérfanas sólo por lectura.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

globalThis.foundry = globalThis.foundry ?? {
  utils: { deepClone: value => structuredClone(value), randomID: () => "w3-rand" }
};

const { AuthorityBoundaryError } = await import("../scripts/core/authority-service.js");
const extensions = await import("../scripts/runtime/recovery-extensions.js");
const { RecoveryCoordinator } = await import("../scripts/runtime/recovery-coordinator.js");
const groundCommands = await import("../scripts/runtime/ground-commands.js");
const turnAdvanceRecovery = await import("../scripts/runtime/turn-advance-recovery.js");

function fakeLogger() {
  const entries = [];
  const log = level => (channel, message, data) => entries.push({ level, channel, message, data });
  return { entries, info: log("info"), warn: log("warn"), error: log("error"), debug: log("debug") };
}

function fakeAuthority({ holdsFor = Infinity } = {}) {
  let checks = 0;
  return {
    get checks() { return checks; },
    holds() { checks += 1; return checks <= holdsFor; },
    assertAuthority() {}
  };
}

// --- Registro -------------------------------------------------------------

test("W3-R1 registro valida nombre y función y rechaza duplicados sin sobrescribir", () => {
  const registry = extensions.createRecoveryExtensionRegistry();
  assert.throws(() => registry.register("", async () => {}), TypeError);
  assert.throws(() => registry.register("   ", async () => {}), TypeError);
  assert.throws(() => registry.register("ok", null), TypeError);
  const first = async () => {};
  registry.register("alpha", first);
  assert.throws(() => registry.register("alpha", async () => {}), TypeError);
  registry.register("beta", async () => {});
  assert.deepEqual(registry.list(), ["alpha", "beta"]);
  registry.clear();
  assert.deepEqual(registry.list(), []);
});

test("W3-R2 sin autoridad del pase no se ejecuta ningún paso", async () => {
  const registry = extensions.createRecoveryExtensionRegistry();
  let calls = 0;
  registry.register("a", async () => { calls += 1; });
  const result = await registry.run(null, { reason: "startup" });
  assert.equal(calls, 0);
  assert.deepEqual(result, { completed: [], failed: [], skipped: true, authorityLost: false });
});

test("W3-R3 un paso que lanza un error de dominio no aborta los siguientes", async () => {
  const logger = fakeLogger();
  const registry = extensions.createRecoveryExtensionRegistry({ logger });
  const order = [];
  const authority = fakeAuthority();
  registry.register("first", async received => { order.push(["first", received === authority]); });
  registry.register("broken", async () => {
    order.push(["broken"]);
    throw Object.assign(new Error("dominio roto"), { reasonCode: "DOMAIN_BROKEN" });
  });
  registry.register("last", async (_authority, options) => { order.push(["last", options.reason]); });
  const result = await registry.run(authority, { reason: "startup" });
  assert.deepEqual(order, [["first", true], ["broken"], ["last", "startup"]]);
  assert.deepEqual(result.completed, ["first", "last"]);
  assert.deepEqual(result.failed, [{ step: "broken", reasonCode: "DOMAIN_BROKEN" }]);
  assert.equal(result.authorityLost, false);
  assert.equal(result.skipped, false);
  const failure = logger.entries.find(entry => entry.level === "error");
  assert.equal(failure.channel, "RECOVERY");
  assert.equal(failure.data.step, "broken");
  assert.equal(failure.data.reasonCode, "DOMAIN_BROKEN");
});

test("W3-R4 resultado authorityLost corta el pase", async () => {
  const registry = extensions.createRecoveryExtensionRegistry();
  const order = [];
  registry.register("a", async () => { order.push("a"); return { authorityLost: true }; });
  registry.register("b", async () => { order.push("b"); });
  const result = await registry.run(fakeAuthority(), { reason: "primary-acquired" });
  assert.deepEqual(order, ["a"]);
  assert.equal(result.authorityLost, true);
  assert.deepEqual(result.completed, []);
});

test("W3-R5 error de pérdida de autoridad corta el pase y no se reporta como fallo de dominio", async () => {
  const registry = extensions.createRecoveryExtensionRegistry();
  const order = [];
  registry.register("a", async () => {
    order.push("a");
    throw new AuthorityBoundaryError("relevo", "NOT_PRIMARY_GM");
  });
  registry.register("b", async () => { order.push("b"); });
  const result = await registry.run(fakeAuthority(), { reason: "startup" });
  assert.deepEqual(order, ["a"]);
  assert.equal(result.authorityLost, true);
  assert.deepEqual(result.failed, []);
});

test("W3-R6 autoridad caducada antes de un paso corta sin ejecutarlo", async () => {
  const registry = extensions.createRecoveryExtensionRegistry();
  const order = [];
  registry.register("a", async () => { order.push("a"); });
  registry.register("b", async () => { order.push("b"); });
  const result = await registry.run(fakeAuthority({ holdsFor: 1 }), { reason: "startup" });
  assert.deepEqual(order, ["a"]);
  assert.equal(result.authorityLost, true);
  assert.deepEqual(result.completed, ["a"]);
});

test("W3-R7 instancia por defecto expone registerRecoveryStep/listRecoverySteps/runRecoveryExtensions", async () => {
  extensions.clearRecoverySteps();
  const calls = [];
  extensions.registerRecoveryStep("default-a", async () => { calls.push("a"); });
  assert.deepEqual(extensions.listRecoverySteps(), ["default-a"]);
  const result = await extensions.runRecoveryExtensions(fakeAuthority(), { reason: "startup" });
  assert.deepEqual(calls, ["a"]);
  assert.deepEqual(result.completed, ["default-a"]);
  extensions.clearRecoverySteps();
  assert.deepEqual(extensions.listRecoverySteps(), []);
});

// --- Ground por comando ---------------------------------------------------

function coordinator() {
  return new RecoveryCoordinator({ repository: { resolveCombat() { return null; } }, receiptStore: {} });
}

const groundRuntimes = new Map([
  ["scene-a", { receipts: {
    a: { transactionId: "tx-drop", command: "ground.drop", status: "applying" },
    b: { transactionId: "tx-pickup", command: "ground.pickup", status: "applying" },
    c: { transactionId: "tx-done", command: "ground.pickup", status: "completed" }
  } }]
]);

test("W3-G1 sin commands el recovery Ground sólo descubre ground.drop (comportamiento previo)", async () => {
  const calls = [];
  const result = await coordinator().recoverGroundTransactions([{ id: "scene-a" }], {
    isPrimaryGM: true,
    readRuntime: scene => groundRuntimes.get(scene.id),
    recoverTransaction: async (sceneId, transactionId) => { calls.push([sceneId, transactionId]); }
  });
  assert.deepEqual(calls, [["scene-a", "tx-drop"]]);
  assert.deepEqual(result.completedIds, ["tx-drop"]);
  assert.deepEqual(result.requiredIds, []);
});

test("W3-G2 con commands se descubren los comandos indicados (la firma del despachador no cambia)", async () => {
  const calls = [];
  const result = await coordinator().recoverGroundTransactions([{ id: "scene-a" }], {
    isPrimaryGM: true,
    commands: ["ground.drop", "ground.pickup"],
    readRuntime: scene => groundRuntimes.get(scene.id),
    recoverTransaction: async (sceneId, transactionId, ...rest) => {
      calls.push([sceneId, transactionId, rest.length]);
    }
  });
  assert.deepEqual(calls, [["scene-a", "tx-drop", 1], ["scene-a", "tx-pickup", 1]]);
  assert.deepEqual(result.completedIds, ["tx-drop", "tx-pickup"]);
});

test("W3-G3 GROUND_RECOVERABLE_COMMANDS es ground.drop congelado y el despachador no aplica comandos sin reconciliador", async () => {
  assert.deepEqual([...groundCommands.GROUND_RECOVERABLE_COMMANDS], ["ground.drop"]);
  assert.equal(Object.isFrozen(groundCommands.GROUND_RECOVERABLE_COMMANDS), true);
  await assert.rejects(
    groundCommands.recoverGroundTransaction("scene-a", "tx-x", {}, { command: "ground.pickup" }),
    error => error.reasonCode === "RECOVERY_REQUIRED"
  );
});

test("W3-G4 el despachador delega ground.drop en recoverGroundDropTransaction", async () => {
  const seen = [];
  const deps = {
    createReceiptTarget: sceneId => ({ sceneId }),
    transactionCoordinator: {
      get(scope, transactionId) {
        seen.push([scope.receiptScope.sceneId, transactionId]);
        return { command: "ground.drop", status: "completed", result: { transactionId, ok: true } };
      }
    }
  };
  const result = await groundCommands.recoverGroundTransaction("scene-a", "tx-d", deps, { command: "ground.drop" });
  assert.deepEqual(result, { transactionId: "tx-d", ok: true });
  assert.deepEqual(seen, [["scene-a", "tx-d"]]);
  // Sin comando explícito se resuelve desde el receipt.
  const legacy = await groundCommands.recoverGroundTransaction("scene-a", "tx-e", deps);
  assert.deepEqual(legacy, { transactionId: "tx-e", ok: true });
});

test("W3-G5 sin comando explícito, un receipt de comando sin reconciliador no se aplica", async () => {
  let executed = 0;
  const deps = {
    createReceiptTarget: sceneId => ({ sceneId }),
    transactionCoordinator: {
      get: () => ({ command: "ground.pickup", status: "applying" }),
      execute: async () => { executed += 1; }
    }
  };
  await assert.rejects(
    groundCommands.recoverGroundTransaction("scene-a", "tx-p", deps),
    error => error.reasonCode === "RECOVERY_REQUIRED"
  );
  assert.equal(executed, 0);
});

// --- Marcas de avance huérfanas (sólo lectura) ----------------------------

function makeCombat({ id = "C", round = 1, turn = 0, marks = {} } = {}) {
  const writes = [];
  let nextTurnCalls = 0;
  const combatants = ["A", "B"].map(cid => ({
    id: cid,
    flags: { mtrol: marks[cid] ? { turnAdvance: marks[cid] } : {} },
    getFlag(scope, key) { return this.flags?.[scope]?.[key] ?? null; },
    async setFlag(...args) { writes.push(["setFlag", cid, ...args]); },
    async unsetFlag(...args) { writes.push(["unsetFlag", cid, ...args]); },
    async update(...args) { writes.push(["update", cid, ...args]); }
  }));
  const combat = {
    id, round, turn,
    turns: combatants,
    combatants,
    get combatant() { return combatants[turn] ?? null; },
    async nextTurn() { nextTurnCalls += 1; },
    async update(...args) { writes.push(["combat.update", ...args]); }
  };
  return { combat, writes, nextTurnCalls: () => nextTurnCalls };
}

test("W3-T1 clasifica marcas: huérfana con firma vigente, vencida, terminal ignorada, sin marca ignorada", () => {
  const { combat } = makeCombat({
    marks: {
      A: { signature: "C:1:0:A", status: "advancing", reason: "turn-end", requestedAt: 1 },
      B: { signature: "C:0:1:B", status: "advancing", reason: "turn-end", requestedAt: 0 }
    }
  });
  const { combat: other } = makeCombat({
    id: "D",
    marks: { A: { signature: "D:1:0:A", status: "complete", reason: "turn-end" } }
  });
  const report = turnAdvanceRecovery.classifyTurnAdvanceMarks([combat, other]);
  assert.deepEqual(report, [
    { combatId: "C", combatantId: "A", signature: "C:1:0:A", status: "advancing",
      classification: "ORPHAN_ADVANCE_UNCERTAIN", currentSignature: "C:1:0:A" },
    { combatId: "C", combatantId: "B", signature: "C:0:1:B", status: "advancing",
      classification: "ADVANCE_MARK_STALE", currentSignature: "C:1:0:A" }
  ]);
});

test("W3-T2 el paso de marcas reporta y avisa al GM sin escribir ni avanzar", async () => {
  const fx = makeCombat({
    marks: { A: { signature: "C:1:0:A", status: "sent", reason: "turn-consume:x", requestedAt: 1 } }
  });
  const logger = fakeLogger();
  const notices = [];
  const result = await turnAdvanceRecovery.recoverTurnAdvanceMarks(fakeAuthority(), {
    combats: [fx.combat], logger, notify: message => notices.push(message)
  });
  assert.equal(result.uncertain.length, 1);
  assert.equal(result.stale.length, 0);
  assert.deepEqual(fx.writes, []);
  assert.equal(fx.nextTurnCalls(), 0);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /1/);
  assert.ok(logger.entries.some(entry => entry.level === "warn" && entry.data?.classification === "ORPHAN_ADVANCE_UNCERTAIN"));
});

test("W3-T3 sin combates o sin marcas no escribe, no avisa y devuelve vacío", async () => {
  const notices = [];
  const empty = await turnAdvanceRecovery.recoverTurnAdvanceMarks(fakeAuthority(), {
    combats: undefined, notify: message => notices.push(message)
  });
  assert.deepEqual(empty, { uncertain: [], stale: [] });
  const fx = makeCombat();
  const none = await turnAdvanceRecovery.recoverTurnAdvanceMarks(fakeAuthority(), {
    combats: [fx.combat], notify: message => notices.push(message)
  });
  assert.deepEqual(none, { uncertain: [], stale: [] });
  assert.deepEqual(notices, []);
  assert.deepEqual(fx.writes, []);
});

test("W3-T4 el módulo de marcas no contiene rutas de escritura ni de avance", () => {
  const source = readFileSync(new URL("../scripts/runtime/turn-advance-recovery.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\.(?:setFlag|unsetFlag|update|nextTurn|createEmbeddedDocuments|deleteEmbeddedDocuments)\s*\(/);
  assert.doesNotMatch(source, /writeCombatantFlag|authoritativeWrite|documentedException/);
});

// --- Cableado en ready.js -------------------------------------------------

test("W3-W1 ready.js ejecuta las extensiones tras los cuatro pasos base y propaga el corte por autoridad", () => {
  const source = readFileSync(new URL("../scripts/core/ready.js", import.meta.url), "utf8");
  assert.match(source, /import \{[^}]*runRecoveryExtensions[^}]*\} from "\.\.\/runtime\/recovery-extensions\.js"/);
  const pass = source.slice(source.indexOf("async function runRecoveryPass"), source.indexOf("function startRecoveryPass"));
  const stepsAt = pass.indexOf('["ground", () => recoverGroundRuntime()]');
  const extensionsAt = pass.indexOf("runRecoveryExtensions(");
  assert.ok(stepsAt > 0 && extensionsAt > stepsAt, "las extensiones corren después de los pasos base");
  assert.match(pass, /if \(!lastPassAborted\)[\s\S]*runRecoveryExtensions\(authority, \{ reason \}\)/);
  assert.match(pass, /authorityLost\) lastPassAborted = true/);
});

test("W3-W2 ready.js recupera Ground por despachador y comandos recuperables, y registra el paso de marcas", () => {
  const source = readFileSync(new URL("../scripts/core/ready.js", import.meta.url), "utf8");
  assert.match(source, /commands: GROUND_RECOVERABLE_COMMANDS/);
  assert.match(source, /recoverGroundTransaction\(sceneId, transactionId, \{\}, \{ authority: options\.authority \?\? null \}\)/);
  assert.doesNotMatch(source, /recoverGroundDropTransaction/);
  assert.match(source, /registerRecoveryStep\("turn-advance-marks"/);
});
