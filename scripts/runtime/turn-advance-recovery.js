import { MTROL_TURN_ADVANCE_FLAG } from "../combat/turn-state.js";
import { readCombatantFlag } from "../combat/turn-state-repository.js";

// W3-INFRA R3: detección de marcas `turnAdvance` huérfanas SÓLO por lectura.
// Una marca no terminal con la firma vigente no prueba si `nextTurn` se envió:
// se reporta para intervención explícita del GM (TURN-01), nunca se reenvía el
// avance ni se libera la marca desde aquí. Una marca no terminal con otra firma
// está vencida (higiene, sin efecto de turno).
const TERMINAL_STATUSES = Object.freeze(["complete", "superseded"]);

function currentSignature(combat) {
  const combatant = combat?.combatant ?? combat?.turns?.[Number(combat?.turn ?? -1)] ?? null;
  return `${combat?.id ?? null}:${Number(combat?.round ?? 0)}:${Number(combat?.turn ?? -1)}:${combatant?.id ?? ""}`;
}

function listOf(collection) {
  if (!collection) return [];
  return Array.from(collection?.values?.() ?? collection);
}

export function classifyTurnAdvanceMarks(combats = []) {
  const report = [];
  for (const combat of listOf(combats)) {
    if (!combat?.id) continue;
    const current = currentSignature(combat);
    const combatants = listOf(combat.combatants ?? combat.turns);
    for (const combatant of combatants) {
      const mark = readCombatantFlag(combatant, MTROL_TURN_ADVANCE_FLAG);
      if (!mark || typeof mark !== "object" || TERMINAL_STATUSES.includes(mark.status)) continue;
      report.push({
        combatId: combat.id,
        combatantId: combatant?.id ?? null,
        signature: mark.signature ?? null,
        status: mark.status ?? null,
        classification: mark.signature === current ? "ORPHAN_ADVANCE_UNCERTAIN" : "ADVANCE_MARK_STALE",
        currentSignature: current
      });
    }
  }
  return report;
}

export async function recoverTurnAdvanceMarks(_authority, { combats = [], logger = null, notify = null } = {}) {
  const report = classifyTurnAdvanceMarks(combats);
  const uncertain = report.filter(entry => entry.classification === "ORPHAN_ADVANCE_UNCERTAIN");
  const stale = report.filter(entry => entry.classification === "ADVANCE_MARK_STALE");
  for (const entry of report) {
    logger?.warn?.("RECOVERY", "turn advance mark requires review", entry);
  }
  if (uncertain.length) {
    notify?.(`MTROL | ${uncertain.length} avance(s) de turno sin confirmar: revisar el turno y finalizarlo manualmente si corresponde.`);
  }
  return { uncertain, stale };
}
