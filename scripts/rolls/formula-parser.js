// =========================
// MTROL - FORMULA PARSER
// =========================
// Prepara el contexto de fórmula para Roll:
// - @atributos
// - @atributosTirada.<atributo> (1d10 + valor)
// - @recursos
// - @vitales
// - @competencias.<technicalId>
// - @competenciasDado.<technicalId>
// - @mano
// - @manoDer
// - @manoIzq
// =========================

import {
  mtrolObtenerDanioManos,
  mtrolResolverDanioArmas
} from "./roll-helpers.js";

import {
  buildCompetencyFormulaContext
} from "../competencies/competency-formula-context.js";

import { buildAttributeRollData } from "./attribute-roll-formula.js";

export function mtrolPrepararRollData(actor, { includeWeapons = false } = {}) {
  const data =
    actor?.getRollData
      ? actor.getRollData()
      : {};

  data.atributos =
    actor?.system?.atributos ?? {};

  data.atributosTirada =
    buildAttributeRollData(data.atributos);

  data.recursos =
    actor?.system?.recursos ?? {};

  data.vitales =
    actor?.system?.vitales ?? {};

  const competencyContext =
    buildCompetencyFormulaContext(actor?.items ?? [], {
      actorUuid: actor?.uuid ?? null
    });

  data.competencias =
    competencyContext.data;
  data.competenciasDado =
    competencyContext.diceData;

  const etiquetas = {
    "atributos.aura": "AURA",
    "atributos.percepcion": "PERCEPCIÓN",
    "atributos.fuerza": "FUERZA",
    "atributos.destreza": "DESTREZA",
    "atributos.inteligencia": "INTELIGENCIA",
    "atributos.voluntad": "VOLUNTAD",
    "atributos.resistencia": "RESISTENCIA",
    "atributos.carisma": "CARISMA",
    "atributos.suerte": "SUERTE",

    mano: "DAÑO DE MANO",
    manoDer: "MANO DERECHA",
    manoIzq: "MANO IZQUIERDA",
    ...competencyContext.labels
  };

  for (const atributo of Object.keys(data.atributosTirada)) {
    etiquetas[`atributosTirada.${atributo}`] = `(1d10 + ${etiquetas[`atributos.${atributo}`]})`;
  }

  const danioManos =
    mtrolObtenerDanioManos(actor);

  data.mano =
    danioManos.total;

  data.manoDer =
    danioManos.manoDer;

  data.manoIzq =
    danioManos.manoIzq;

  const armas = includeWeapons ? mtrolResolverDanioArmas(actor) : { total: 0, items: [] };
  data.armas = armas.total;
  etiquetas.armas = "@ARMAS";

  return {
    data,
    etiquetas,
    danioManos,
    armas
  };
}
