// =========================
// MTROL - COMPETENCIA ENGINE
// =========================

import { mtrolRoll } from "../rolls/mtrol-rolls.js";

import {
  validarConsumoMP
} from "./mp-engine.js";

import {
  playCompetenciaFX
} from "../integrations/sequencer.js";

import {
  MTROL_CATEGORIES
} from "../core/categories.js";

import {
  getActionGuard
} from "./turn-system.js";
import { getActionUseReason, getContextualUse, resolveActionUse } from "../actions/opposition-policy.js";
import { logger } from "../utils/logger.js";
import {
  getCompetenciaRollFormula,
  prepareActionEvaluation
} from "../actions/action-evaluation.js";

// =========================
// HELPERS
// =========================
// HUD-ENGINE-API: la preparación no aleatoria (fórmula, modificadores, validación,
// objetivo requerido) vive en `prepareActionEvaluation`, compartida con la lectura.

export { getCompetenciaRollFormula };

// =========================
// RESOLVER COMPETENCIA
// =========================

export async function resolverCompetencia({
  actor,
  item,
  targetToken = null,
  formulaFallback = null,
  dharmaSpend = null,
  actionMode = null,
  rollModifiers = [],
  actionAttemptId = null,
  paidConsumption = null,
  actionUse = {}
} = {}) {

  if (!actor || !item) {
    logger.warn("COMPETENCIA", "competencia resolution rejected", {
      command: "competencia.resolve",
      actorUuid: actor?.uuid ?? null,
      status: "rejected",
      reasonCode: "COMPETENCIA_INPUT_MISSING"
    });
    return null;
  }

  if (item.type !== "competencia") {
    logger.warn("COMPETENCIA", "competencia resolution rejected", {
      command: "competencia.resolve",
      actorUuid: actor.uuid ?? null,
      itemUuid: item.uuid ?? null,
      itemType: item.type ?? null,
      status: "rejected",
      reasonCode: "COMPETENCIA_ITEM_TYPE_INVALID"
    });
    return null;
  }

  const turnGuard = getActionGuard(actor, item, {
    actionAttemptId,
    actionUse,
    kindOverride: actionMode === "movement"
      ? "movement"
      : actionMode === "attack" ? "offensive" : null
  });
  if (!turnGuard.allowed) {
    ui.notifications.warn(turnGuard.reason);
    return null;
  }

  // Habilidad `by-use` en turno propio: el uso se elige antes de cobrar y tirar.
  const ownUse = turnGuard.reactive ? null : resolveActionUse({
    item, use: actionUse.use ?? getContextualUse(actionMode), useResolution: actionUse.useResolution
  });
  if (ownUse && ownUse.reasonCode !== "OK") {
    ui.notifications.warn(getActionUseReason(item, ownUse));
    return null;
  }
  const movesByUse = ownUse?.use === "MOVEMENT";

  const prepared = prepareActionEvaluation({
    actor,
    item,
    mode: actionMode,
    targetToken,
    rollModifiers,
    formulaFallback,
    user: game.user ?? null,
    allowGmOnly: game.user?.isGM === true
  });

  const nivel =
    prepared.nivel;

  const categoria =
    prepared.categoria;

  const danioFormula =
    prepared.damage.formula;

  const normalizedRollModifiers = prepared.inputs.rollModifiers;
  const formulaTirada = prepared.formula.effective;
  if (prepared.formula.configured) {
    if (!prepared.formula.valid) {
      ui.notifications.warn(`Configuración inválida de ${item.name}: ${prepared.formula.errors.join(" ")}`);
      return null;
    }
  }

  const esHabilidadCombate =
    categoria === MTROL_CATEGORIES.COMBATE ||
    item.system?.tipo === "habilidad-combate";

  const esSkillBar =
    item.system?.tipo === "habilidad-combate";

  // =========================
  // PASIVA
  // =========================

  if (categoria === MTROL_CATEGORIES.PASIVA) {
    ui.notifications.info(`${item.name} es una habilidad pasiva.`);
    return null;
  }

  // =========================
  // TARGET
  // =========================

  if (actionMode !== "movement" && !movesByUse && prepared.requiresTarget && !targetToken) {
    ui.notifications.warn(
      `Seleccioná un objetivo antes de usar ${item.name}.`
    );
    return null;
  }

  // =========================
  // MP
  // =========================

  const consumoMP =
    paidConsumption ?? validarConsumoMP(actor, item);

  if (!consumoMP?.exito) return null;

  const costoTotal =
    consumoMP.costoTotal;

  // =========================
  // FX
  // =========================

  await playCompetenciaFX(
    actor,
    item,
    targetToken
  );

  // =========================
  // TIRADA / DAÑO
  // =========================

  let resultadoCompetencia = null;

  if (formulaTirada) {

    const rollArgs = [
      formulaTirada,
      actor,
      `⚔️ ${item.name} | ${categoria.toUpperCase()}`,
      {
        item,
        actionType: actionMode === "movement" || movesByUse ? "movement" : item.system?.actionType,
        defenseType: item.system?.defenseType,
        effect: item.system?.effect,
        category: categoria,
        title: item.name,
        icon: item.img ?? actor.img ?? ""
      }
    ];

    if (dharmaSpend) {
      rollArgs.push({
        dharmaSpend
      });
    }

    resultadoCompetencia = await mtrolRoll(...rollArgs);

  }

  else if (danioFormula) {

    resultadoCompetencia = {
      pifia: false,
      soloDanio: true
    };

  }

  else {

    ui.notifications.warn(
      `${item.name} no tiene Fórmula de Tirada ni Fórmula de Daño configurada.`
    );

    return null;

  }

  return {
    actor,
    item,
    targetToken,
    targetActor: targetToken?.actor ?? null,
    resultadoCompetencia,
    consumoMP,
    costoTotal,
    danioFormula,
    categoria,
    nivel,
    esHabilidadCombate,
    esSkillBar,
    actionMode,
    rollModifiers: normalizedRollModifiers
  };

}
