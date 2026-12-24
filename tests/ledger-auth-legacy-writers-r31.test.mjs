// LEDGER-AUTH-01 R3.1 · Q-C4 — escritores Trade directos legados (H5).
//
// La excepción sin contexto de TradeRuntimeRepository sólo es alcanzable con
// un marcador explícito `legacyUnscopedWriter` validado contra el inventario
// congelado LEGACY_UNSCOPED_TRADE_WRITERS. Positivos: cada escritor
// inventariado sigue funcionando sin contexto. Negativos: un llamador sin
// marcador o con un id desconocido se rechaza antes de persistir.
// Inventario: docs/architecture/ledger-auth-legacy-writers.md (opción B).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, win32 } from "node:path";
import { fileURLToPath } from "node:url";

globalThis.foundry = {
  utils: { duplicate: value => structuredClone(value), deepClone: value => structuredClone(value), randomID: () => "rid" }
};
const gm = { id: "gm", isGM: true, active: true };
const users = [gm];
users.get = id => users.find(user => user.id === id) ?? null;
let stored = null;
const sets = [];
globalThis.game = {
  user: gm,
  users,
  socket: { emit() {} },
  settings: {
    get: () => stored,
    async set(namespace, key, value) { sets.push({ namespace, key }); stored = structuredClone(value); return value; }
  }
};
globalThis.CONST = { GRID_TYPES: { SQUARE: 1 } };
globalThis.canvas = { grid: { type: 1, size: 100 } };

const {
  TradeRuntimeRepository, createDefaultTradeRuntime, tradeRuntimeRepository, tradeReceiptScope,
  LEGACY_UNSCOPED_TRADE_WRITERS, createLegacyUnscopedTradeRepository
} = await import("../scripts/trade/trade-runtime-repository.js");
const { TradeSessionStore } = await import("../scripts/trade/trade-session-service.js");
const { ReceiptStore } = await import("../scripts/runtime/receipt-store.js");
const { recoverTradeTransactionsAuthoritative } = await import("../scripts/trade/trade-authority.js");

function seed() {
  stored = createDefaultTradeRuntime();
  stored.revision = 7;
  return structuredClone(stored);
}

test.beforeEach(() => {
  sets.length = 0;
  tradeRuntimeRepository.resetForTests();
});

test("LW inventario: exactamente tres escritores legados, congelado", () => {
  assert.equal(Object.isFrozen(LEGACY_UNSCOPED_TRADE_WRITERS), true);
  assert.deepEqual([...LEGACY_UNSCOPED_TRADE_WRITERS], [
    "trade.session.persistRuntime", "trade.recovery.marker", "trade.tc.receipts"
  ]);
});

test("LW-1 positivo trade.session.persistRuntime: TradeSessionStore.adoptAuthority persiste sin contexto", async () => {
  seed();
  const repository = new TradeRuntimeRepository();
  const calls = [];
  const original = repository.mutate.bind(repository);
  repository.mutate = (target, mutator, options) => { calls.push(options); return original(target, mutator, options); };
  const store = new TradeSessionStore({ repository });
  await store.adoptAuthority({ gmUserId: "gm", epoch: "e-1" });
  assert.equal(sets.length, 1);
  assert.equal(stored.authority.gmUserId, "gm");
  assert.deepEqual(calls.map(options => options?.legacyUnscopedWriter), ["trade.session.persistRuntime"]);
});

test("LW-2 positivo trade.recovery.marker: recoverTradeTransactionsAuthoritative escribe el marcador sin contexto", async () => {
  seed();
  const result = await recoverTradeTransactionsAuthoritative();
  assert.deepEqual(result, { recovered: [], required: [] });
  assert.equal(sets.length, 1);
  assert.equal(stored.recovery.lastResult, "recovered");
});

test("LW-3 positivo trade.tc.receipts: ReceiptStore sobre tradeReceiptScope persiste sin guard", async () => {
  seed();
  const receipts = new ReceiptStore({ repository: tradeRuntimeRepository });
  const { created } = await receipts.begin(tradeReceiptScope, "tx-legacy", { command: "trade.test" });
  assert.equal(created, true);
  assert.equal(sets.length, 1);
  assert.equal(tradeReceiptScope.repository.legacyUnscopedWriter, "trade.tc.receipts");
});

test("LW-3b trade.tc.receipts con writeGuard: pasa intacto y el guard que lanza impide la escritura", async () => {
  seed();
  const receipts = new ReceiptStore({ repository: tradeRuntimeRepository });
  const writeGuard = () => { throw Object.assign(new Error("stale"), { reasonCode: "AUTHORITY_CONTEXT_STALE" }); };
  await assert.rejects(
    receipts.begin(tradeReceiptScope, "tx-guarded", { command: "trade.test" }, { writeGuard }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_STALE"
  );
  assert.equal(sets.length, 0);
});

test("LW-N1 negativo: llamador no inventariado sin contexto (mutate) se rechaza sin ejecutar el mutator", async () => {
  const before = seed();
  let ran = false;
  await assert.rejects(
    tradeRuntimeRepository.mutate(tradeRuntimeRepository.target, () => { ran = true; }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED"
  );
  assert.equal(ran, false);
  assert.equal(sets.length, 0);
  assert.deepEqual(stored, before);
});

test("LW-N2 negativo: write directo sin contexto ni marcador se rechaza", async () => {
  const before = seed();
  await assert.rejects(
    tradeRuntimeRepository.write(tradeRuntimeRepository.target, { ...before, sessions: { x: {} } }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED"
  );
  assert.equal(sets.length, 0);
  assert.deepEqual(stored, before);
});

test("LW-N3 negativo: marcador con id no inventariado se rechaza (mutate, write y adaptador)", async () => {
  const before = seed();
  await assert.rejects(
    tradeRuntimeRepository.mutate(tradeRuntimeRepository.target, () => {}, { legacyUnscopedWriter: "trade.nuevo" }),
    error => error.reasonCode === "LEGACY_WRITER_NOT_INVENTORIED"
  );
  await assert.rejects(
    tradeRuntimeRepository.write(tradeRuntimeRepository.target, before, { legacyUnscopedWriter: "ledger" }),
    error => error.reasonCode === "LEGACY_WRITER_NOT_INVENTORIED"
  );
  assert.throws(
    () => createLegacyUnscopedTradeRepository(tradeRuntimeRepository, "ground.pickup"),
    error => error.reasonCode === "LEGACY_WRITER_NOT_INVENTORIED"
  );
  assert.equal(sets.length, 0);
  assert.deepEqual(stored, before);
});

test("LW-N4 negativo: un writeGuard que no es función no cuenta como scope", async () => {
  seed();
  await assert.rejects(
    tradeRuntimeRepository.mutate(tradeRuntimeRepository.target, () => {}, { writeGuard: true, authority: { assert() {} } }),
    error => error.reasonCode === "AUTHORITY_CONTEXT_REQUIRED"
  );
  assert.equal(sets.length, 0);
});

const root = fileURLToPath(new URL("../", import.meta.url));
// P2-INT-01: el inventario usa siempre "/", también en Windows.
const inventoryPath = (base, path, relativePath = relative) => relativePath(base, path).replaceAll("\\", "/");
function listScripts(dir = join(root, "scripts")) {
  return readdirSync(dir).flatMap(entry => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? listScripts(path) : path.endsWith(".js") ? [path] : [];
  });
}

test("LW guardrail: los marcadores legados en scripts/ son exactamente los inventariados, ninguno en el ledger", () => {
  const found = listScripts().flatMap(path => {
    const source = readFileSync(path, "utf8");
    const markers = [...source.matchAll(/legacyUnscopedWriter: "([^"]+)"/g)].map(match => match[1]);
    const adapters = [...source.matchAll(/createLegacyUnscopedTradeRepository\([^,]+, "([^"]+)"\)/g)].map(match => match[1]);
    return [...markers, ...adapters].map(id => `${inventoryPath(root, path)}#${id}`);
  }).sort();
  assert.deepEqual(found, [
    "scripts/trade/trade-authority.js#trade.recovery.marker",
    "scripts/trade/trade-runtime-repository.js#trade.tc.receipts",
    "scripts/trade/trade-session-service.js#trade.session.persistRuntime"
  ]);
  const ledger = readFileSync(join(root, "scripts/runtime/shared-reservation-ledger.js"), "utf8");
  assert.equal(/legacyUnscopedWriter/.test(ledger), false);
});

test("LW guardrail: la ruta inventariada es la misma con separadores de Windows", () => {
  assert.equal(
    inventoryPath("C:\\repo\\", "C:\\repo\\scripts\\trade\\trade-authority.js", win32.relative),
    "scripts/trade/trade-authority.js"
  );
});
