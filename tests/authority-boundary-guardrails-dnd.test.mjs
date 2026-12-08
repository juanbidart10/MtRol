// R7 (A6) — Guardrail estático de fronteras de escritura autoritativa (DND-01).
// Para cada módulo autoritativo de la tabla, toda llamada de persistencia cruda
// debe estar (a) dentro de una frontera: persistAtBoundary (cola de repositorio
// que aplica writeGuard/authority), authoritativeWrite o documentedException;
// o (b) en la lista explícita del módulo con clasificación y motivo. Una
// escritura cruda nueva rompe este test. Complementa (no sustituye) las pruebas
// dinámicas de tests/authority-fault-injection-recovery-r7.test.mjs.
//
// Extensión (A5/MASTER): añadir una entrada a MODULES por archivo
// (p. ej. scripts/combat/turn-system.js) con su `allow` y `wrappedCalls`.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const ROOT = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, ROOT), "utf8");

const RAW_WRITE = /\.update\(|\.setFlag\(|\.unsetFlag\(|\.createEmbeddedDocuments\(|\.updateEmbeddedDocuments\(|\.deleteEmbeddedDocuments\(|ChatMessage\.create\(|\.delete\(/g;
const WRAPPERS = ["persistAtBoundary", "authoritativeWrite", "documentedException"];
// Colecciones en memoria (Map/Set locales): no son persistencia.
const MEMORY_DELETE = /\b(?:this\.)?(?:inFlight|operationQueues|mutationQueues|queues|cache|seen|equipmentTransitionsInFlight)\.delete\($/;

const PROTECTED = "Autoritativa protegida";
const ORDINARY = "Operación ordinaria legítima";

const MODULES = {
  "scripts/runtime/transaction-coordinator.js": {
    allow: [
      { match: "return store.update(target, transactionId, receipt => {", count: 2, classification: PROTECTED,
        reason: "ReceiptStore.update → repository.mutate(writeOptions): checkpoint con `guarded`; amendCompletedResult con `options` (sin contexto = ordinaria)" }
    ]
  },
  "scripts/runtime/recovery-coordinator.js": { allow: [] },
  "scripts/runtime/receipt-store.js": {
    allow: [
      { match: "return this.update(target, transactionId, receipt => {", count: 1, classification: PROTECTED,
        reason: "transition → update → repository.mutate(writeOptions(options)): frontera en la cola" }
    ]
  },
  "scripts/runtime/runtime-repository.js": { allow: [] },
  "scripts/runtime/actor-runtime-repository.js": { allow: [] },
  "scripts/ground/ground-receipt-scope.js": { allow: [] },
  "scripts/ground/ground-repository.js": { allow: [] },
  "scripts/runtime/persistence-boundary.js": { allow: [] },
  "scripts/runtime/equipment-commands.js": { allow: [] },
  "scripts/core/ready.js": { allow: [] },
  "scripts/items/equipment-engine.js": {
    allow: [
      { match: "await actor.updateEmbeddedDocuments(\"Item\", updates, { render: false });", count: 1, classification: PROTECTED,
        reason: "writeItemFlags: sólo invocable dentro de authoritativeWrite (ver wrappedCalls)" },
      { match: "entry.item.update(", count: 1, classification: PROTECTED,
        reason: "writeItemFlags (fallback sin updateEmbeddedDocuments): ídem" }
    ],
    wrappedCalls: ["writeItemFlags"]
  },
  "scripts/runtime/ground-commands.js": {
    allow: [
      { match: "deleteSourceItem: (actor, item, options = {}) => actor.deleteEmbeddedDocuments(", count: 1, classification: PROTECTED,
        reason: "dependencia por defecto: sólo invocable dentro de authoritativeWrite (ver wrappedCalls)" }
    ],
    wrappedCalls: ["dependencies.deleteSourceItem"]
  }
};

// Sustituye comentarios por espacios conservando offsets.
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (match, lead) => lead + " ".repeat(match.length - lead.length));
}

function matchingParen(source, open) {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "(") depth += 1;
    else if (source[index] === ")" && --depth === 0) return index;
  }
  return source.length;
}

function wrapperSpans(source) {
  const spans = [];
  for (const name of WRAPPERS) {
    const pattern = new RegExp(`\\b${name}\\(`, "g");
    for (const hit of source.matchAll(pattern)) {
      if (/function\s+$/.test(source.slice(Math.max(0, hit.index - 20), hit.index))) continue; // definición
      const open = hit.index + name.length;
      spans.push([open, matchingParen(source, open)]);
    }
  }
  return spans;
}

const inSpan = (spans, offset) => spans.some(([start, end]) => offset > start && offset < end);
const lineAt = (source, offset) => {
  const start = source.lastIndexOf("\n", offset) + 1;
  const end = source.indexOf("\n", offset);
  return source.slice(start, end === -1 ? source.length : end);
};

function auditModule(path, source, spec) {
  const code = stripComments(source);
  const spans = wrapperSpans(code);
  const violations = [];
  const allowHits = new Map(spec.allow.map(entry => [entry, 0]));
  for (const hit of code.matchAll(RAW_WRITE)) {
    const end = hit.index + hit[0].length;
    if (MEMORY_DELETE.test(code.slice(Math.max(0, end - 60), end))) continue;
    if (inSpan(spans, hit.index)) continue;
    const line = lineAt(code, hit.index);
    const entry = spec.allow.find(candidate => line.includes(candidate.match));
    if (entry) { allowHits.set(entry, allowHits.get(entry) + 1); continue; }
    violations.push(`${path}: escritura cruda fuera de frontera → ${line.trim()}`);
  }
  for (const [entry, hits] of allowHits) {
    if (hits !== entry.count) violations.push(`${path}: allowlist "${entry.match}" esperaba ${entry.count} y encontró ${hits}`);
    if (![PROTECTED, ORDINARY, "Excepción documentada"].includes(entry.classification) || !entry.reason) {
      violations.push(`${path}: allowlist sin clasificación/motivo`);
    }
  }
  for (const name of spec.wrappedCalls ?? []) {
    const pattern = new RegExp(`${name.replace(/\./g, "\\.")}\\(`, "g");
    for (const hit of code.matchAll(pattern)) {
      const before = code.slice(Math.max(0, hit.index - 20), hit.index);
      if (/function\s+$/.test(before)) continue;
      if (!inSpan(spans, hit.index)) violations.push(`${path}: ${name}() invocada fuera de frontera → ${lineAt(code, hit.index).trim()}`);
    }
  }
  return violations;
}

test("R7 guardrail: contrato compartido y helper de fault injection presentes", () => {
  assert.ok(existsSync(new URL("scripts/runtime/authority-boundary.js", ROOT)));
  assert.ok(existsSync(new URL("tests/helpers/authority-fault-injection.mjs", ROOT)));
  for (const path of ["scripts/runtime/transaction-coordinator.js", "scripts/runtime/recovery-coordinator.js"]) {
    assert.match(read(path), /import \{[^}]*\bresolveAuthorityScope\b[^}]*\} from "\.\/authority-boundary\.js"/, path);
  }
});

test("R7 guardrail: ninguna escritura cruda fuera de frontera en módulos autoritativos DND", () => {
  const violations = Object.entries(MODULES).flatMap(([path, spec]) => auditModule(path, read(path), spec));
  assert.deepEqual(violations, []);
});

test("R7 guardrail: los repositorios validan en la frontera dentro de la cola (sin guard suelto)", () => {
  for (const path of ["scripts/runtime/runtime-repository.js", "scripts/runtime/actor-runtime-repository.js", "scripts/ground/ground-receipt-scope.js"]) {
    const code = stripComments(read(path));
    assert.match(code, /persistAtBoundary\(/, path);
    assert.doesNotMatch(code, /writeGuard\?\.\(\)/, `${path}: el guard debe evaluarse en persistAtBoundary`);
  }
});

test("R7 guardrail: TC y recovery propagan el scope; G0 es excepción documentada", () => {
  const tc = stripComments(read("scripts/runtime/transaction-coordinator.js"));
  assert.match(tc, /documentedException\("receipt:g0-live-interrupted"/);
  assert.match(tc, /reconcile\(recoveryInput, \{\s*authority: authScope,/);
  assert.match(tc, /apply\(\{[^}]*authority: authScope/);
  const recovery = stripComments(read("scripts/runtime/recovery-coordinator.js"));
  assert.match(recovery, /recoverPresentation\?\.\(pendingAction, combat, propagated\(guard\)\)/);
  assert.match(recovery, /reconcile\(actor, receipt\.transactionId, propagated\(guard\)\)/);
  assert.match(recovery, /recoverTransaction\(scene\.id, receipt\.transactionId, propagated\(guard\)\)/);
  const ready = stripComments(read("scripts/core/ready.js"));
  assert.match(ready, /createAuthorityScope\(context/);
  assert.equal((ready.match(/authority: authority\??\.scope/g) ?? []).length, 4, "combat, movement, actor y ground reciben el scope del pase");
});

test("R7 guardrail: el auditor detecta una escritura cruda nueva (autoprueba)", () => {
  const spec = { allow: [] };
  const mutated = "async function f(combat, scope) {\n  await authoritativeWrite(scope, \"x\", () => combat.update({ a: 1 }));\n  await combat.update({ b: 2 });\n}\n";
  const violations = auditModule("mutante.js", mutated, spec);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /combat\.update\(\{ b: 2 \}\)/);
});
