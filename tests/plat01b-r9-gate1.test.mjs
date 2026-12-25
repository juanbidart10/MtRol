// PLAT-01B R9 — cierre exclusivo de Gate 1 (Dirección, PR #12 comentario 8040670223, sobre R8 73648d9).
// Hallazgos: A-P1-02a (saldos, posiciones y receipts por cliente; F sin transacciones del escenario; gasto 0→1→2→2
// por cliente ligado al contexto y actor del binding), A-P1-02b (binding positivo de los cinco perfiles a las identidades
// AUTORIZADAS de la configuración, Primary y combate efectivos), A-R8-03 (prepared contra persistida en el residual).
// Método (igual que R7/R8): copia profunda de la evidencia de una corrida favorable, UNA mutación por copia,
// el gate final rechaza con causa específica (reason). La identidad esperada sale de la configuración, nunca de la evidencia.
import test from "node:test";
import assert from "node:assert/strict";
import { setupR6 } from "./plat01b-r6-doubles.mjs";
import * as S from "../tools/qa/lib/scenario-movement-r12.mjs";

let favorable = null, config = null;
async function base() {
  if (!favorable) {
    const fx = await setupR6();
    config = fx.config;
    const r = (await S.runMovementR12(fx.env, { config: fx.config, authorized: fx.authorized })).report;
    assert.equal(r.verdict, "READY", JSON.stringify(r.blockers));
    favorable = r;
  }
  return structuredClone(favorable.scenario.evidence);
}
// Gate final de la corrida. En R8 no existe verifyGate1: el RED muestra que verifyRun acepta la evidencia alterada.
const gate = e => (typeof S.verifyGate1 === "function" ? S.verifyGate1(e, { runId: favorable.scenario.runId, config }) : S.verifyRun(e, { runId: favorable.scenario.runId }));
const find = (e, kind, step) => e.find(x => x.kind === kind && (step === undefined || x.step === step));
const rejected = (v, reason) => {
  assert.equal(v.ready, false, "no READY");
  assert.ok(v.causes.some(c => c.reason === reason), `causa ${reason}: ${JSON.stringify(v.causes.map(c => c.reason ?? c.code))}`);
};
const rowsOf = (e, kind, step) => find(e, kind, step).value.clients;

test("R9-00 [C] control: evidencia favorable sin modificar → READY en el gate final (identidades de la configuración)", async () => {
  const e = await base();
  const v = gate(e);
  assert.equal(v.ready, true, JSON.stringify(v.causes));
  assert.equal(favorable.verdict, "READY");
  assert.equal(favorable.scenario.verification.ready, true);
});

test("R9-00b [C] positivo 0→1→2→2 por cliente: F=0, M1=1, M2=2, V=2 en los cinco perfiles, ligado a actor, token y combate del binding", async () => {
  const e = await base();
  const b = find(e, "F_BASELINE", "F").value.binding;
  const chain = { F: rowsOf(e, "F_BASELINE", "F"), M1: rowsOf(e, "MOVE", "M1"), M2: rowsOf(e, "MOVE", "M2"), V: rowsOf(e, "V", "V") };
  const want = { F: 0, M1: 1, M2: 2, V: 2 };
  const names = config.profiles.map(p => p.name).sort();
  for (const [step, rows] of Object.entries(chain)) {
    assert.deepEqual(rows.map(r => r.profile).sort(), names, `${step}: los cinco perfiles configurados`);
    for (const r of rows) {
      assert.equal(r.movementSpent, want[step], `${step} ${r.profile} gasto`);
      assert.equal(r.userId, config.profiles.find(p => p.name === r.profile).expectedUserId, `${step} ${r.profile} usuario autorizado`);
      for (const k of ["actorId", "tokenId", "combatId", "combatantId", "sceneId", "primaryId", "worldId"]) assert.equal(r[k], b[k], `${step} ${r.profile} ${k}`);
    }
  }
  assert.equal(gate(e).contents.spendChain, true);
});

const MATRIX = [
  ["1", "transacción M1 agregada a F_BASELINE.ids (histórico)", "F_BASELINE_HAS_SCENARIO_TX", e => { find(e, "F_BASELINE", "F").value.ids.push(find(e, "MOVE", "M1").value.transactionId); }],
  ["2", "gasto inicial 2 en los cinco clientes de F", "SPEND_CHAIN_MISMATCH", e => { for (const r of rowsOf(e, "F_BASELINE", "F")) r.movementSpent = 2; }],
  ["3", "gasto de gm-b en V = 0", "SPEND_CHAIN_MISMATCH", e => { rowsOf(e, "V", "V").find(r => r.profile === "gm-b").movementSpent = 0; }],
  ["4", "sourceX de un cliente en V desplazado +100 px", "V_POSITION_MISMATCH", e => { rowsOf(e, "V", "V")[1].sourceX += 100; }],
  ["5", "receipt duplicado en V", "V_RECEIPTS_MISMATCH", e => { const v = find(e, "V", "V").value; v.scenarioReceipts.push(structuredClone(v.scenarioReceipts[0])); }],
  ["6", "preparedX residual desplazado +100 px (persistida intacta)", "RESIDUAL_PREPARED_MISMATCH", e => { rowsOf(e, "RESIDUAL", "RESIDUAL")[3].preparedX += 100; }],
  ["7", "p3 sustituido por alien en todas las representaciones", "IDENTITY_NOT_AUTHORIZED", e => {
    for (const x of e) for (const r of Array.isArray(x.value?.clients) ? x.value.clients : []) if (r.profile === "p3") { r.profile = "alien"; r.userId = "ALIENxxxxxxxxx0"; }
  }],
  ["8", "binding.primaryId cambiado", "PRIMARY_BINDING_MISMATCH", e => { find(e, "F_BASELINE", "F").value.binding.primaryId = "BBBgmB00000002"; }],
  ["9", "combatId eliminado del binding", "BINDING_INCOMPLETE", e => { delete find(e, "F_BASELINE", "F").value.binding.combatId; }]
];
for (const [n, label, reason, mutate] of MATRIX) {
  test(`R9-${n.padStart(2, "0")} [R] ${label} → no READY (${reason})`, async () => {
    const e = await base();
    mutate(e);
    rejected(gate(e), reason);
  });
}

test("R9-10 [N] el gate final exige identidades externas: sin configuración no hay READY (no se infieren de la evidencia)", async () => {
  const e = await base();
  assert.equal(typeof S.verifyGate1, "function");
  rejected(S.verifyGate1(e, { runId: favorable.scenario.runId }), "IDENTITIES_REQUIRED");
});

test("R9-11 [N] identidad consistente pero ajena: alias falso coherente en evidencia y binding (userId del mover) → IDENTITY_NOT_AUTHORIZED", async () => {
  const e = await base();
  const fake = "PPPp1999999999";
  find(e, "F_BASELINE", "F").value.binding.userId = fake;
  for (const x of e) for (const r of Array.isArray(x.value?.clients) ? x.value.clients : []) if (r.profile === "P1") r.userId = fake;
  rejected(gate(e), "IDENTITY_NOT_AUTHORIZED");
});

test("R9-12 [N] contexto ajeno: combatId de los clientes de M1 distinto del binding → SPEND_CONTEXT_MISMATCH", async () => {
  const e = await base();
  for (const r of rowsOf(e, "MOVE", "M1")) r.combatId = "COMBAT999999999";
  rejected(gate(e), "SPEND_CONTEXT_MISMATCH");
});

// ---------- R10 (Dirección, PR #12 comentario 8042113623): A-R9-P1-01 ----------
// binding.targetId del mover debe ser el target efectivo de P1 en B_HIDDEN, M1–M3, VIS_CUTOFF e instrumentación.
test("R10-01 [R] binding.targetId del mover sustituido por el target del Primary → no READY (MOVER_TARGET_MISMATCH)", async () => {
  const e = await base();
  const f = find(e, "F_BASELINE", "F");
  f.value.binding.targetId = f.target.targetId;
  rejected(gate(e), "MOVER_TARGET_MISMATCH");
});

test("R10-02 [R] binding.targetId del mover = alien → no READY (MOVER_TARGET_MISMATCH)", async () => {
  const e = await base();
  find(e, "F_BASELINE", "F").value.binding.targetId = "alien";
  rejected(gate(e), "MOVER_TARGET_MISMATCH");
});

// ---------- R11 (Codex, PR #12 comentario 8043222106): A-R9-P1-01 residual ----------
// Sustitución COORDINADA del target del mover en todas sus representaciones (target de pasos, sesiones de
// limpieza y binding). Los valores salen de la propia evidencia, sin literales fijos.
function substituteMoverTarget(e, replacement) {
  const b = find(e, "F_BASELINE", "F").value.binding;
  const original = b.targetId;
  for (const x of e) {
    if (x.target?.targetId === original) x.target.targetId = replacement;
    for (const s of x.value?.sessions ?? []) if (s.targetId === original) s.targetId = replacement;
  }
  b.targetId = replacement;
  return original;
}
test("R11-01 [R] mover sustituido de forma coordinada por la about:blank propia → no READY (BLANK_NOT_SEPARATED)", async () => {
  const e = await base();
  const blank = find(e, "B_BLANK", "B").value.blankTargetId;
  substituteMoverTarget(e, blank);
  rejected(gate(e), "BLANK_NOT_SEPARATED");
});
test("R11-02 [R] mover sustituido de forma coordinada por un target ajeno → no READY (MOVER_TARGET_MISMATCH)", async () => {
  const e = await base();
  const original = find(e, "F_BASELINE", "F").value.binding.targetId;
  substituteMoverTarget(e, `${original}-ajeno`);
  rejected(gate(e), "MOVER_TARGET_MISMATCH");
});

// ---------- R12 (Codex, PR #12 comentario 8050044043): A-P1-02b, asignación F.targets 5/5 ----------
// El conjunto de perfiles de F.targets debe ser exactamente el de la configuración y el de los clientes de F,
// incluidos los tres no protagonistas. Perfiles elegidos desde la configuración, sin literales del fixture.
const bystanders = e => {
  const f = find(e, "F_BASELINE", "F");
  const moverName = find(e, "MOVE", "M1").target.profile;
  return config.profiles.map(p => p.name).filter(n => n !== moverName && n !== f.target.profile);
};
for (const idx of [0, 1, 2]) {
  test(`R12-0${idx + 1} [R] perfil no protagonista #${idx + 1} de F.targets sustituido por uno ajeno → no READY (IDENTITY_NOT_AUTHORIZED)`, async () => {
    const e = await base();
    const name = bystanders(e)[idx];
    const row = find(e, "F_BASELINE", "F").value.targets.find(x => x.profile === name);
    row.profile = `${name}-ajeno`;
    rejected(gate(e), "IDENTITY_NOT_AUTHORIZED");
  });
}
test("R12-04 [R] coherencia interna: F.targets con perfil ausente de los clientes de F → verifyRun rechaza (TARGET_ASSIGNMENT_MISMATCH)", async () => {
  const e = await base();
  const name = bystanders(e)[0];
  find(e, "F_BASELINE", "F").value.targets.find(x => x.profile === name).profile = `${name}-ajeno`;
  const v = S.verifyRun(e, { runId: favorable.scenario.runId });
  assert.equal(v.ready, false);
  assert.ok(v.causes.some(c => c.reason === "TARGET_ASSIGNMENT_MISMATCH"), JSON.stringify(v.causes.map(c => c.reason ?? c.code)));
});
