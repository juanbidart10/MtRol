import { MTROL_TURN_ADVANCE_FLAG } from "./turn-state.js";
import { readCombatantFlag, writeCombatantFlag } from "./turn-state-repository.js";
import { authoritativeWrite, documentedException } from "../runtime/authority-boundary.js";

// Cache reentrante; la garantía durable es el flag MTROL_TURN_ADVANCE_FLAG.
const turnAdvanceLocks = new Set();

function turnSignature(context) {
  return `${context.combatId}:${context.round}:${context.turn}:${context.combatant?.id ?? ""}`;
}

// R7: con `authority` (AuthorityScope de una ruta autoritativa) cada escritura
// efectiva (marca turnAdvance, Combat.nextTurn) se revalida en su frontera. Si el
// relevo impide enviar nextTurn, la marca propia "advancing" se libera como
// excepción documentada para que el Primary vigente pueda avanzar una vez. Sin
// `authority`: contrato previo (rutas de acción/turno fuera del alcance R7).
export async function advanceTurnOnce(context, {
  reason = "completed-action",
  completionId = null,
  authority = null
} = {}) {
  if (!game.user?.isGM) throw new Error("El avance de turno requiere autoridad GM.");
  if (!context?.combat || !context.combatant) throw new Error("No hay un turno activo.");
  const signature = turnSignature(context);
  if (turnAdvanceLocks.has(signature)) return { advanced: false, duplicate: true, signature };
  const previous = readCombatantFlag(context.combatant, MTROL_TURN_ADVANCE_FLAG);
  if (previous?.signature === signature && ["advancing", "complete"].includes(previous.status)) {
    return { advanced: false, duplicate: true, signature };
  }
  const boundary = (label, write) => authority ? authoritativeWrite(authority, label, write) : write();

  turnAdvanceLocks.add(signature);
  const requestedAt = Date.now();
  let advanced = false;
  try {
    await boundary("turnAdvance:setFlag", () => writeCombatantFlag(context.combatant, MTROL_TURN_ADVANCE_FLAG, {
      signature,
      status: "advancing",
      reason,
      completionId,
      requestedAt
    }));
  } catch (error) {
    turnAdvanceLocks.delete(signature);
    throw error;
  }
  try {
    await boundary("combat:nextTurn", () => context.combat.nextTurn());
    advanced = true;
    await boundary("turnAdvance:setFlag", () => writeCombatantFlag(context.combatant, MTROL_TURN_ADVANCE_FLAG, {
      signature,
      status: "complete",
      reason,
      completionId,
      advancedAt: Date.now()
    }));
    return { advanced: true, duplicate: false, signature };
  } catch (error) {
    if (!authority) {
      await writeCombatantFlag(context.combatant, MTROL_TURN_ADVANCE_FLAG, null);
    } else if (!advanced) {
      const mark = readCombatantFlag(context.combatant, MTROL_TURN_ADVANCE_FLAG);
      if (mark?.signature === signature && mark.status === "advancing" && mark.requestedAt === requestedAt) {
        await documentedException("turnAdvance:release-own-mark",
          () => writeCombatantFlag(context.combatant, MTROL_TURN_ADVANCE_FLAG, null));
      }
    }
    throw error;
  } finally {
    turnAdvanceLocks.delete(signature);
  }
}

export function clearTurnAdvanceLocks() {
  turnAdvanceLocks.clear();
}

