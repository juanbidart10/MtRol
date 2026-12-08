// DND-01 R7 (A5) — guardrails estáticos de fronteras autoritativas de movimiento.
// Cada escritura efectiva alcanzada por consumo/renuncia/recovery de movimiento
// debe pasar por authoritativeWrite / documentedException / repositorio con
// writeGuard, o figurar en la allowlist clasificada. Se prueba por mutación.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const RAW_WRITE = /\.(update|setFlag|unsetFlag|nextTurn|createEmbeddedDocuments|updateEmbeddedDocuments|deleteEmbeddedDocuments|delete)\(|ChatMessage\.create\(|\b(writeTurnState|writeCombatantFlag|writeMovementGrantLedger|setGrantedMovement)\(|actionIntegration\.complete\w*\(/g;
const WRAPPERS = /authoritativeWrite\(|documentedException\(|\bboundary\(/;
// Estado local en memoria (caches reentrantes/reservas optimistas): no persiste.
// Clasificación: Operación ordinaria legítima.
const LOCAL_STATE = /\b(turnAdvanceLocks|localGrantedMovementReservations|localMovementReservations)\.delete\($/;
const CLASSIFICATIONS = new Set(["Autoritativa protegida", "Operación ordinaria legítima", "Excepción documentada"]);

// Allowlist explícita: escrituras crudas alcanzables legítimamente sin scope.
const ALLOWLIST = [
  {
    file: "scripts/combat/turn-advance-service.js", fn: "advanceTurnOnce", match: "writeCombatantFlag(context.combatant, MTROL_TURN_ADVANCE_FLAG, null);",
    guard: "if (!authority)",
    classification: "Operación ordinaria legítima",
    reason: "Contrato sin contexto de rutas de acción/turno fuera del alcance R7 (finalizeTurnUse, completeResolvedTurnAction). Con authority nunca se alcanza."
  }
];

// Funciones autoritativas alcanzadas por consumo, renuncia y recovery de movimiento.
const SCOPED_FUNCTIONS = {
  "scripts/combat/turn-system.js": [
    "resolveAttributeMovementEndAuthoritative",
    "completeAttributeMovementAuthoritative",
    "commitTurnMovementAuthoritative",
    "commitGrantedMovementAuthoritative",
    "completeGrantedMovementAuthoritative",
    "ensureGrantedMovementAdvanceAuthoritative",
    "commitReactionMovementAuthoritative",
    "applyMovementConsumptionAuthoritative"
  ],
  "scripts/combat/turn-advance-service.js": ["advanceTurnOnce"],
  "scripts/combat/movement-service.js": [
    "rollbackToken",
    "executeMovementTransaction",
    "executeMovementRenounceTransaction",
    "recoverMovementTransactions"
  ]
};

// Llamadas internas que deben recibir el scope (`authority`) en sus argumentos.
const SCOPE_PROPAGATION = /\b(advanceCurrentTurnOnce|applyMovementConsumptionAuthoritative|completeGrantedMovementAuthoritative|ensureGrantedMovementAdvanceAuthoritative|executeMovementTransaction|executeMovementRenounceTransaction|resolveAttributeMovementEndAuthoritative|commitTurnMovementAuthoritative|commitGrantedMovementAuthoritative|commitReactionMovementAuthoritative|rollbackToken)\(/g;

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
        if (LOCAL_STATE.test(text.slice(Math.max(0, match.index - 60), match.index + match[0].length))) continue;
        const statement = statementAround(text, match.index);
        if (WRAPPERS.test(statement)) continue;
        const allowed = ALLOWLIST.find(entry => entry.file === file && entry.fn === fn &&
          statement.includes(entry.match) && text.slice(Math.max(0, match.index - 400), match.index).includes(entry.guard));
        if (allowed) continue;
        violations.push({ file, fn, kind: "raw-write", code: statement.trim().slice(0, 120) });
      }
      for (const match of text.matchAll(/\.mutate\(/g)) {
        const args = callArguments(text, match.index + match[0].length - 1);
        if (!/guarded|writeGuard/.test(args)) violations.push({ file, fn, kind: "unguarded-repository", code: args.slice(-80) });
      }
      for (const match of text.matchAll(SCOPE_PROPAGATION)) {
        if (match.index === text.indexOf(fn)) continue;
        if (text.slice(Math.max(0, match.index - 9), match.index).includes("function ")) continue;
        const args = callArguments(text, match.index + match[0].length - 1);
        if (!/\bauthority\b|\boptions\b/.test(args)) violations.push({ file, fn, kind: "scope-not-propagated", code: match[0] });
      }
    }
  }
  return violations;
}

const FILES = Object.keys(SCOPED_FUNCTIONS);
const load = () => Object.fromEntries(FILES.map(file => [file, read(file)]));

test("R7-G1: las rutas autoritativas de movimiento no tienen escrituras crudas ni scope perdido", () => {
  assert.deepEqual(scanAuthorityBoundaries(load()), []);
});

test("R7-G2: la allowlist está clasificada y justificada", () => {
  for (const entry of ALLOWLIST) {
    assert.ok(CLASSIFICATIONS.has(entry.classification), entry.match);
    assert.ok(entry.reason.length > 20, entry.match);
  }
});

test("R7-G3: cada función autoritativa fija o hereda scope antes de su primera escritura", () => {
  const sources = load();
  for (const fn of SCOPED_FUNCTIONS["scripts/combat/turn-system.js"]) {
    const { text } = functionBody(sources["scripts/combat/turn-system.js"], fn);
    assert.match(text, /movementAuthority\(|\bauthority\b/, fn);
  }
  for (const fn of ["executeMovementTransaction", "executeMovementRenounceTransaction"]) {
    const { text } = functionBody(sources["scripts/combat/movement-service.js"], fn);
    assert.match(text, /transactionAuthority\(/, fn);
  }
  assert.match(functionBody(sources["scripts/combat/movement-service.js"], "recoverMovementTransactions").text, /liveAuthorityScope\(\)/);
});

const MUTATIONS = [
  ["turnState sin frontera", "scripts/combat/turn-system.js",
    /await authoritativeWrite\(authority, "turnState:setFlag",\s*\(\) => writeTurnState\(combatant, spent\.state\)\)/,
    "await writeTurnState(combatant, spent.state)", "raw-write"],
  ["ledger de concesión sin frontera", "scripts/combat/turn-system.js",
    /await authoritativeWrite\(authority, "grantedMovement:setFlag",\s*\(\) => writeMovementGrantLedger\(context\.combatant, ledger\)\);\n  localGrantedMovementReservations/,
    "await writeMovementGrantLedger(context.combatant, ledger);\n  localGrantedMovementReservations", "raw-write"],
  ["nextTurn sin frontera", "scripts/combat/turn-advance-service.js",
    /await boundary\("combat:nextTurn", \(\) => context\.combat\.nextTurn\(\)\);/,
    "await context.combat.nextTurn();", "raw-write"],
  ["token.update del reconcile sin frontera", "scripts/combat/movement-service.js",
    /await authoritativeWrite\(scope, "token:update", \(\) => token\.update\(/,
    "await (() => token.update(", "raw-write"],
  ["scope no propagado al avance", "scripts/combat/turn-system.js",
    /completionId: current\.id,\n    authority\n  \}\);/,
    "completionId: current.id\n  });", "scope-not-propagated"],
  ["scope no propagado al consumo en reconcile", "scripts/combat/movement-service.js",
    /\}, \{ requestingUserId, authority: scope \}\);/,
    "}, { requestingUserId });", "scope-not-propagated"],
  ["repositorio de recovery sin writeGuard", "scripts/combat/movement-service.js",
    /\}, guarded\);/,
    "});", "unguarded-repository"],
  ["escritura persistente nueva sin frontera", "scripts/combat/turn-system.js",
    /  localGrantedMovementReservations\.delete\(current\.id\);/,
    "  localGrantedMovementReservations.delete(current.id);\n  await context.combatant.unsetFlag(\"mtrol\", \"grantedMovement\");", "raw-write"],
  ["delegación reactiva sin frontera", "scripts/combat/turn-system.js",
    /return await authoritativeWrite\(authority, "pendingAction:reaction-movement",\s*\(\) => actionIntegration/,
    "return await (() => actionIntegration", "raw-write"]
];

for (const [name, file, pattern, replacement, kind] of MUTATIONS) {
  test(`R7-G4 mutación detectada: ${name}`, () => {
    const sources = load();
    assert.match(sources[file], pattern, "el patrón original existe");
    sources[file] = sources[file].replace(pattern, replacement);
    const violations = scanAuthorityBoundaries(sources);
    assert.ok(violations.some(violation => violation.file === file && violation.kind === kind),
      `${name}: ${JSON.stringify(violations)}`);
  });
}
