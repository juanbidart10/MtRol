// LEDGER-AUTH-01 (opción A) — guardrail estático de la frontera del ledger.
// Todo `game.settings.set(` de `trade-runtime-repository.js` vive dentro de
// `persistAtBoundary(…, "tradeRuntime:settings.set", …)` sin `await` entre la
// comprobación de revisión, la guarda y la escritura; todo
// `repository.mutate(` del ledger propaga `authority`. Se prueba por mutación.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const repositorySource = readFileSync(new URL("../scripts/trade/trade-runtime-repository.js", import.meta.url), "utf8");
const ledgerSource = readFileSync(new URL("../scripts/runtime/shared-reservation-ledger.js", import.meta.url), "utf8");

function writeMethodBody(source) {
  const start = source.indexOf("async write(");
  const end = source.indexOf("async mutate(", start);
  return start >= 0 && end > start ? source.slice(start, end) : "";
}

function repositoryWriteIsBounded(source) {
  const body = writeMethodBody(source);
  if (!body) return false;
  const sets = [...source.matchAll(/game\.settings\.set\(/g)];
  if (sets.length !== 1) return false;
  const boundary = body.indexOf('persistAtBoundary({ writeGuard, authority }, "tradeRuntime:settings.set"');
  const set = body.indexOf('game.settings.set("mtrol", TRADE_RUNTIME_SETTING');
  if (boundary < 0 || set < boundary) return false;
  if (!/^\s*return persistAtBoundary\(/m.test(body.slice(body.lastIndexOf("\n", boundary)))) return false;
  // Sin `await` desde el inicio del método hasta la escritura efectiva.
  const beforeSet = body.slice(0, set);
  const awaits = beforeSet.match(/\bawait\b/g) ?? [];
  if (awaits.length !== 1 || !beforeSet.trimEnd().endsWith("await")) return false;
  return /import \{ persistAtBoundary \} from "\.\.\/runtime\/persistence-boundary\.js";/.test(source);
}

function repositoryMutatePropagatesScope(source) {
  return /await this\.write\(this\.target, draft, \{ expectedRevision: current\.revision, writeGuard, authority, legacyUnscopedWriter \}\)/.test(source);
}

function ledgerMutatePropagatesAuthority(source) {
  const calls = [...source.matchAll(/this\.repository\.mutate\(/g)];
  if (calls.length !== 1) return false;
  return /this\.repository\.mutate\(this\.repository\.target, async draft => \{[\s\S]*?\}, \{ authority: scope \}\)/.test(source);
}

test("guardrail ledger: settings.set de tradeRuntime cruza persistAtBoundary sin await previo", () => {
  assert.equal(repositoryWriteIsBounded(repositorySource), true);
  assert.equal(repositoryMutatePropagatesScope(repositorySource), true);
});

test("guardrail ledger: el único repository.mutate del ledger propaga { authority: scope }", () => {
  assert.equal(ledgerMutatePropagatesAuthority(ledgerSource), true);
});

test("guardrail ledger: la llamada final literal game.settings.set(\"mtrol\", TRADE_RUNTIME_SETTING, …) se conserva", () => {
  assert.match(repositorySource, /await game\.settings\.set\("mtrol", TRADE_RUNTIME_SETTING, payload\)/);
});

test("guardrail ledger (mutación): quitar la frontera, añadir un await o perder authority hace fallar el guardrail", () => {
  const unbounded = repositorySource.replace(
    /return persistAtBoundary\(\{ writeGuard, authority \}, "tradeRuntime:settings\.set", async \(\) => \{/,
    "return (async () => {"
  );
  assert.notEqual(unbounded, repositorySource);
  assert.equal(repositoryWriteIsBounded(unbounded), false);

  const withAwait = repositorySource.replace("const current = this.read();", "const current = await this.ensure();");
  assert.notEqual(withAwait, repositorySource);
  assert.equal(repositoryWriteIsBounded(withAwait), false);

  const droppedScope = repositorySource.replace("expectedRevision: current.revision, writeGuard, authority, legacyUnscopedWriter }", "expectedRevision: current.revision }");
  assert.notEqual(droppedScope, repositorySource);
  assert.equal(repositoryMutatePropagatesScope(droppedScope), false);

  const ledgerWithoutAuthority = ledgerSource.replace("}, { authority: scope })", "})");
  assert.notEqual(ledgerWithoutAuthority, ledgerSource);
  assert.equal(ledgerMutatePropagatesAuthority(ledgerWithoutAuthority), false);
});
