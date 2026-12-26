// CORE-01 R7 (A5) — guardrails estáticos de fronteras autoritativas del cierre MP
// y su presentación. Cada escritura efectiva alcanzada (PendingAction, difusión,
// tarjeta ChatMessage, recibos MP, cierre de turno) pasa por authoritativeWrite /
// boundary / presentationWrite, o figura en la allowlist clasificada. Mutación.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const RAW_WRITE = /\.(update|setFlag|unsetFlag|transition|complete|mutate|createEmbeddedDocuments|updateEmbeddedDocuments|deleteEmbeddedDocuments)\(|ChatMessage\.create\(|game\.socket\.emit\(|transactionCoordinator\.execute\(|\b(persistPendingAction|persistPendingActionRuntime|broadcastPendingAction|completeResolvedTurnAction)\(/g;
const WRAPPERS = /authoritativeWrite\(|documentedException\(|\bboundary\(|presentationWrite\(/;
const CLASSIFICATIONS = new Set(["Autoritativa protegida", "Operación ordinaria legítima", "Excepción documentada"]);

const ALLOWLIST = [
  { file: "scripts/actions/action-engine.js", fn: "applyResolutionMessageUpdate",
    match: "const write = () => message.update(", guard: "",
    classification: "Autoritativa protegida",
    reason: "Cierre diferido: con scope se ejecuta sólo dentro de authoritativeWrite; sin scope, contrato previo de la oposición viva." },
  { file: "scripts/actions/action-engine.js", fn: "persistPendingActionRuntime",
    match: "return persistPendingAction(pendingAction, authority ? authority.guarded : {});", guard: "",
    classification: "Autoritativa protegida",
    reason: "Con authority valida antes de encolar y dentro de la cola (writeGuard); el llamador autoritativo la envuelve en authoritativeWrite." },
  { file: "scripts/rolls/chat-rolls.js", fn: "mtrolCreateRollMessage",
    match: "return ChatMessage.create(messageData, createOptions);", guard: "if (scope) return authoritativeWrite",
    classification: "Operación ordinaria legítima",
    reason: "Tirada ordinaria sin scope (contrato previo de presentación de tiradas); con scope retorna antes por authoritativeWrite." }
];

const SCOPED_FUNCTIONS = {
  "scripts/actions/action-damage-engine.js": [
    "publishPendingDamageState", "reconcileMpReceipt", "resolveMpReceiptRecord", "resolveDamageMpDependency",
    "cancelResolvedDamageAuthoritative", "completeCancelledDamageTurn", "closeRecoveryRequiredDamage",
    // FORGE-01 E1: ejecución y recuperación del daño.
    "persistDamageExecution", "ensureExecutionRegistry", "markDamageTurn", "closeDamageTurn",
    "resolveDamageTurnReviewAuthoritative", "rebuildDamageMessage", "createDamageFumbleMessage", "executeCompetenciaDamage",
    "applyDamageResolutionMp", "adjudicateUnreadableCost", "reconcileOrphanedDamageOperation", "reconcileDamageExecution",
    "reconcileLegacyDamageOperation", "requireDamageReview", "recoverDamageExecutions", "runResolvedDamageOperation"
  ],
  "scripts/actions/action-engine.js": [
    "persistPendingActionRuntime", "updateResolutionMessage", "applyResolutionMessageUpdate", "completeReactionMovementAuthoritative"
  ],
  "scripts/actions/pending-action-presentation.js": ["createPendingActionMessage", "createResolutionMessage"],
  "scripts/rolls/chat-rolls.js": ["mtrolCreateRollMessage"]
};

// Llamadas internas del cierre que deben recibir el scope.
const SCOPE_PROPAGATION = /\b(publishPendingDamageState|resolveDamageMpDependency|reconcileMpReceipt|resolveMpReceiptRecord|closeRecoveryRequiredDamage|completeCancelledDamageTurn|persistDamageExecution|ensureExecutionRegistry|markDamageTurn|closeDamageTurn|requireDamageReview|executeCompetenciaDamage|updateResolutionMessage|applyResolutionMessageUpdate|mtrolCreateRollMessage)\(/g;

function functionBody(source, name) {
  const start = source.search(new RegExp(`(async\\s+)?function\\s+${name}\\s*\\(`));
  if (start < 0) return null;
  // Saltar la lista de parámetros (puede contener llaves de destructuring).
  let index = source.indexOf("(", start);
  let depth = 0;
  for (; index < source.length; index++) {
    if (source[index] === "(") depth++;
    else if (source[index] === ")" && --depth === 0) break;
  }
  const open = source.indexOf("{", index);
  depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return { text: source.slice(start, i + 1), offset: start };
  }
  return null;
}

function callArguments(text, openParen) {
  let depth = 0;
  for (let i = openParen; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(openParen + 1, i);
  }
  return text.slice(openParen + 1);
}

// Sentencia que contiene la posición: desde el último `;`, `{` o `}` previo de la
// misma profundidad hasta el siguiente `;`.
function statementAround(text, index) {
  let depth = 0;
  let begin = 0;
  for (let i = index - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === ")" || ch === "]") depth++;
    else if (ch === "(" || ch === "[") { if (depth === 0) continue; depth--; }
    else if (depth === 0 && (ch === ";" || ch === "{" || ch === "}")) { begin = i + 1; break; }
  }
  const end = text.indexOf(";", index);
  return text.slice(begin, end < 0 ? text.length : end + 1);
}

export function scanAuthorityBoundaries(sources) {
  const violations = [];
  for (const [file, functions] of Object.entries(SCOPED_FUNCTIONS)) {
    const source = sources[file];
    for (const fn of functions) {
      const body = functionBody(source, fn);
      if (!body) { violations.push({ file, fn, kind: "missing-function" }); continue; }
      const text = body.text;
      for (const match of text.matchAll(RAW_WRITE)) {
        if (text.slice(0, match.index + match[0].length).endsWith(`function ${match[0]}`)) continue;
        const statement = statementAround(text, match.index);
        if (WRAPPERS.test(statement)) continue;
        const allowed = ALLOWLIST.find(entry => entry.file === file && entry.fn === fn &&
          statement.includes(entry.match) && text.slice(Math.max(0, match.index - 500), match.index).includes(entry.guard));
        if (allowed) continue;
        violations.push({ file, fn, kind: "raw-write", code: statement.trim().slice(0, 120) });
      }
      for (const match of text.matchAll(SCOPE_PROPAGATION)) {
        if (text.slice(Math.max(0, match.index - 9), match.index).includes("function ")) continue;
        const args = callArguments(text, match.index + match[0].length - 1);
        if (!/\b(authority|scope)\b/.test(args)) violations.push({ file, fn, kind: "scope-not-propagated", code: match[0] });
      }
    }
  }
  return violations;
}

const FILES = Object.keys(SCOPED_FUNCTIONS);
const load = () => Object.fromEntries(FILES.map(file => [file, read(file)]));

test("R7-GC1: cierre MP y presentación sin escrituras crudas ni scope perdido", () => {
  assert.deepEqual(scanAuthorityBoundaries(load()), []);
});

test("R7-GC2: la allowlist está clasificada y justificada", () => {
  for (const entry of ALLOWLIST) {
    assert.ok(CLASSIFICATIONS.has(entry.classification), entry.match);
    assert.ok(entry.reason.length > 20, entry.match);
  }
});

test("R7-GC3: la entrada del cierre abre o hereda scope (nunca escritura silenciosa)", () => {
  const { text } = functionBody(load()["scripts/actions/action-damage-engine.js"], "cancelResolvedDamageAuthoritative");
  assert.match(text, /resolveAuthorityScope\(\{ authority: inheritedAuthority, authorityContext, assertAuthority \}\) \?\?\s*liveAuthorityScope\(\)/);
  assert.match(text, /restorePendingActionFromRuntime/);
});

const MUTATIONS = [
  ["persistencia del PendingAction sin frontera", "scripts/actions/action-damage-engine.js",
    /await authoritativeWrite\(authority, "pendingAction:runtime",\s*\(\) => actions\(\)\.persistPendingActionRuntime\(pendingAction, \{ authority \}\)\);/,
    "await actions().persistPendingActionRuntime(pendingAction, { authority });", "raw-write"],
  ["difusión sin frontera", "scripts/actions/action-damage-engine.js",
    /await authoritativeWrite\(authority, "pendingAction:broadcast",\s*\(\) => actions\(\)\.broadcastPendingAction\(pendingAction\)\);/,
    "actions().broadcastPendingAction(pendingAction);", "raw-write"],
  ["publicación cancelled sin scope", "scripts/actions/action-damage-engine.js",
    /damage\.cancellationReason = "gm-recovery-closed";\n  await publishPendingDamageState\(pendingAction, \{ authority \}\);/,
    "damage.cancellationReason = \"gm-recovery-closed\";\n  await publishPendingDamageState(pendingAction);", "scope-not-propagated"],
  ["publicación de error sin scope", "scripts/actions/action-damage-engine.js",
    /try \{ await publishPendingDamageState\(pendingAction, \{ authority \}\); \} catch/,
    "try { await publishPendingDamageState(pendingAction); } catch", "scope-not-propagated"],
  ["recibo MP sin frontera", "scripts/actions/action-damage-engine.js",
    /return authoritativeWrite\(authority, "receipt:mp-resolution", \(\) => store\.update\(/,
    "return (() => store.update(", "raw-write"],
  ["evidencia de ejecución sin frontera", "scripts/actions/action-damage-engine.js",
    /await authoritativeWrite\(authority, "pendingAction:damage-execution",\s*\(\) => actions\(\)\.persistPendingActionRuntime\(pendingAction, \{ authority \}\)\);/,
    "await actions().persistPendingActionRuntime(pendingAction, { authority });", "raw-write"],
  ["cierre de turno sin frontera", "scripts/actions/action-damage-engine.js",
    /await authoritativeWrite\(authority, "turn:complete-resolved-action", \(\) => completeResolvedTurnAction\(/,
    "await (() => completeResolvedTurnAction(", "raw-write"],
  ["tarjeta pendiente sin frontera", "scripts/actions/pending-action-presentation.js",
    /return presentationWrite\(scope, "chatMessage:create:pending", \(\) => ChatMessage\.create\(/,
    "return (() => ChatMessage.create(", "raw-write"],
  ["PendingAction reactivo sin frontera", "scripts/actions/action-engine.js",
    /await boundary\("pendingAction:runtime", \(\) => persistPendingAction\(pendingAction, authority \? authority\.guarded : \{\}\)\);/,
    "await persistPendingAction(pendingAction, authority ? authority.guarded : {});", "raw-write"],
  ["nueva escritura cruda en el cierre", "scripts/actions/action-damage-engine.js",
    /  damage\.status = "close-pending";\n/,
    "  damage.status = \"close-pending\";\n  await game.combat.update({ \"flags.mtrol.x\": 1 });\n", "raw-write"]
];

for (const [name, file, pattern, replacement, kind] of MUTATIONS) {
  test(`R7-GC4 mutación detectada: ${name}`, () => {
    const sources = load();
    assert.match(sources[file], pattern, "el patrón original existe");
    sources[file] = sources[file].replace(pattern, replacement);
    const violations = scanAuthorityBoundaries(sources);
    assert.ok(violations.some(violation => violation.file === file && violation.kind === kind),
      `${name}: ${JSON.stringify(violations)}`);
  });
}
