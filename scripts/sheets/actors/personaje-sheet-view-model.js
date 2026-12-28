import { isProgressionCompetence } from "../../progression/progression-competence.js";
import { getCompetenciaRollFormula } from "../../combat/competencia-engine.js";
import { calcularConsumoMP } from "../../combat/mp-engine.js";
import { buildCompetenceLevelDisplay } from "../../items/competencia-presentation.js";
import { formulaHasDharmaEligibleDice } from "../../rolls/dharma-engine.js";
import { evaluateOppositionResponseEligibility, getUseResolution, USE_RESOLUTIONS } from "../../actions/opposition-policy.js";
import { getAbilityRoleLabel } from "../../actions/ability-config.js";
import { getActionGuard, getItemCooldownStatus } from "../../combat/turn-system.js";
import {
  findSpecialAbilitySlotForItem,
  MTROL_ORB_CONTEXTUAL_HANDLER
} from "../../combat/special-ability-service.js";
import { logger } from "../../utils/logger.js";
import { getActorResourceTransitionUpdate } from "../../actors/class-resource-service.js";
import { getAwakeningState } from "../../actors/awakening-service.js";
import { resolveProgressionGain, resolveCompetencyProgressionGain } from "../../effects/progression-policy.js";
import { getRaceDefinition } from "../../races/race-catalog.js";
import { getRacialPassiveDefinition } from "../../races/racial-passive-catalog.js";

// Read-only previews: the advancement service remains the authority on execution.
export function prepareProgressionBenefits(actor, evaluation) {
  if (evaluation.maximumLevel) return null;
  const signed = value => Number.isFinite(Number(value))
    ? `${Number(value) >= 0 ? "+" : ""}${Number(value)}` : "—";
  try {
    const { transition } = getActorResourceTransitionUpdate(actor, { level: evaluation.nextLevel });
    return {
      attribute: signed(resolveProgressionGain(actor, 1).value),
      competence: signed(resolveCompetencyProgressionGain(actor, 1).value),
      hp: signed(transition.active ? transition.hp.max - Number(actor.system.vitales.hp.max) : 10),
      mp: signed(transition.active ? transition.mp.max - Number(actor.system.vitales.mp.max) : 10)
    };
  } catch (error) {
    logger.warn("SHEET", "No se pudo preparar la vista previa de ascenso", { error: error.message });
    return { attribute: "—", competence: "—", hp: "—", mp: "—" };
  }
}

export function prepareProgressionConditions(resources = {}) {
  return [["corrupcion", "Corrupción"], ["estres", "Estrés"]].map(([key, label]) => {
    const value = Number(resources[key]) || 0;
    return { key, label, value, segments: Array.from({ length: 10 }, (_, index) => ({ active: index < value, position: index + 1 })) };
  });
}

export function prepareCanonicalDevelopment(actor) {
  const fallback = MTROL_FALLBACK_ITEM_IMG;
  const race = getRaceDefinition(actor?.system?.identidad?.raceId);
  const passive = getRacialPassiveDefinition(race?.basePassiveId);
  const selections = getAwakeningState(actor).selections;
  const awakeningDefinitions = selections
    .map(selection => getRacialPassiveDefinition(selection?.passiveId))
    .filter(Boolean);
  const awakening = awakeningDefinitions[0] ?? null;
  const extraAwakenings = Math.max(0, awakeningDefinitions.length - 1);

  return Object.freeze({
    passive: Object.freeze({
      name: passive?.displayName ?? "Sin seleccionar",
      description: passive?.description ?? "",
      img: passive?.img ?? fallback,
      status: passive ? "Asignada" : "Sin asignar"
    }),
    awakening: Object.freeze({
      name: awakening?.displayName ?? "Sin seleccionar",
      description: awakening?.description ?? "",
      img: awakening?.img ?? fallback,
      status: awakening
        ? (extraAwakenings ? `Asignada · +${extraAwakenings}` : "Asignada")
        : "Sin asignar"
    })
  });
}

export const MTROL_FALLBACK_ITEM_IMG = "icons/svg/item-bag.svg";

const MTROL_COMBAT_BAR_CATEGORIES = new Set(["basico", "combate", "hechizo", "contraataque"]);
const MTROL_PROGRESSION_ICON_PATH = "systems/mtrol/assets/ui/hoja/progresion/mt-pro-";
// Los requisitos sin dibujo propio aprobado usan el ícono de Foundry (icon).
const MTROL_PROGRESSION_REQUIREMENT_VISUALS = Object.freeze({
  mvp: Object.freeze({ label: "MVP", icon: "fa-trophy", drawing: "trofeo-requisito", imgSize: 30, description: "Reúne los puntos MVP exigidos para este ascenso." }),
  exp: Object.freeze({ label: "Experiencia", icon: "fa-star", drawing: "estrella", imgSize: 33, description: "Alcanza la experiencia total requerida para el siguiente nivel." }),
  missionsCompleted: Object.freeze({ label: "Misión completada", icon: "fa-scroll", drawing: "misiones-mate", imgSize: 30, description: "Completa la cantidad de misiones requerida." }),
  dungeonsCompleted: Object.freeze({ label: "Dungeon completado", icon: "fa-dungeon", description: "Supera la cantidad de dungeons requerida." }),
  attributesAtFive: Object.freeze({ label: "Atributos en 5", icon: "fa-chart-bar", drawing: "barras", imgSize: 27, description: "Eleva suficientes atributos hasta nivel 5." }),
  competencesAtLeastThree: Object.freeze({ label: "Competencia nivel 3", icon: "fa-book-open", drawing: "libro-requisito", imgSize: 28, description: "Desarrolla una competencia hasta nivel 3 o superior." }),
  competencesAtFive: Object.freeze({ label: "Competencias en 5", icon: "fa-book-open", drawing: "libro-requisito", imgSize: 28, description: "Eleva suficientes competencias hasta nivel 5." }),
  meritCredits: Object.freeze({ label: "Créditos por mérito", icon: "fa-coins", description: "Obtén los créditos de mérito requeridos." }),
  defeatedLevel5Enemy: Object.freeze({ label: "Enemigo nivel 5 derrotado", icon: "fa-skull-crossbones", description: "Derrota a un enemigo de nivel 5." }),
  dmApproval: Object.freeze({ label: "Aprobación DM", icon: "fa-shield-alt", drawing: "aprobacion-dm", imgSize: 30, description: "Obtén la aprobación del Director de Juego." })
});

function formatProgressionVisualNumber(value) {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(Number(value) || 0);
}

/** Cifras de progresión ya formateadas; `long` pide el tamaño de letra menor del resumen. */
export function prepareProgressionFigures(system = {}) {
  const figure = value => {
    const text = formatProgressionVisualNumber(value);
    return { text, long: text.length > 4 };
  };
  return {
    exp: figure(system.recursos?.exp),
    mvp: figure(system.recursos?.mvp),
    doblones: figure(system.recursos?.doblones),
    missions: figure(system.progression?.missionsCompleted)
  };
}

export function prepareProgressionEvaluationForSheet(evaluation, selectedKey = null) {
  const requirements = evaluation.requirements.map(requirement => {
    const visual = MTROL_PROGRESSION_REQUIREMENT_VISUALS[requirement.key] ?? {
      label: String(requirement.label ?? requirement.key),
      icon: "fa-circle",
      description: "Completa este requisito para avanzar."
    };
    const isBoolean = typeof requirement.required === "boolean";
    return {
      ...requirement,
      label: visual.label,
      icon: visual.icon,
      img: visual.drawing ? `${MTROL_PROGRESSION_ICON_PATH}${visual.drawing}.webp` : null,
      imgSize: visual.imgSize ?? null,
      description: visual.description,
      valueText: isBoolean ? "—" : `${formatProgressionVisualNumber(requirement.current)} / ${formatProgressionVisualNumber(requirement.required)}`,
      stateLabel: requirement.met ? "Completado" : "Pendiente"
    };
  });
  const selectedRequirement = requirements.find(requirement => requirement.key === selectedKey) ?? requirements[0] ?? null;
  return {
    ...evaluation,
    requirements: requirements.map(requirement => ({
      ...requirement,
      selected: requirement.key === selectedRequirement?.key
    })),
    selectedRequirement
  };
}

export function isValidImageSrc(src) {
  if (typeof src !== "string") return false;
  const value = src.trim();
  return Boolean(value) && !["null", "undefined", "[object object]"].includes(value.toLowerCase());
}

export function isDefaultImageSrc(src) {
  if (!isValidImageSrc(src)) return false;
  return ["icons/svg/item-bag.svg", "icons/svg/mystery-man.svg"].includes(src.trim().toLowerCase());
}

export function getSafeImageSrc(src, fallback, context = "imagen") {
  if (isValidImageSrc(src)) return src.trim();
  logger.warn("SHEET", "Imagen inválida; se usa fallback", { context, src, fallback });
  return fallback;
}

export function getCombatBanner(item, fallback = MTROL_FALLBACK_ITEM_IMG) {
  if (isValidImageSrc(item?.img) && !isDefaultImageSrc(item.img)) return item.img.trim();
  logger.warn("SHEET", "Habilidad sin imagen personalizada; se usa fallback", {
    itemId: item?.id ?? null,
    itemName: item?.name,
    img: item?.img,
    fallback
  });
  return fallback;
}

/** Los dibujos vectoriales se muestran enteros en la carta; las ilustraciones la cubren. */
export function isContainedBanner(src) {
  return /\.svg(?:[?#].*)?$/i.test(String(src ?? "").trim());
}

export function prepareItemImageData(item, fallback = MTROL_FALLBACK_ITEM_IMG) {
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    img: item.img,
    imgSeguro: getSafeImageSrc(item.img, fallback, `item ${item.name}`),
    system: item.system
  };
}

export function formulaCompetenciaPorNivel(nivel) {
  switch (Number(nivel)) {
    case 1: return "1d4 + 1";
    case 2: return "1d6 + 2";
    case 3: return "1d8 + 3";
    case 4: return "1d10 + 4";
    case 5: return "1d12 + 5";
    default: return "1d4 + 1";
  }
}

export function prepareExecutableItemData(item, availableDharma, actor, fallback = MTROL_FALLBACK_ITEM_IMG) {
  const formula = getCompetenciaRollFormula(item, { formulaFallback: formulaCompetenciaPorNivel(item.system?.nivel) });
  const eligible = formulaHasDharmaEligibleDice(formula);
  const hasDharma = Number.isInteger(availableDharma) && availableDharma >= 1 && availableDharma <= 5;
  const mpCost = calcularConsumoMP(actor, item);
  const levelDisplay = buildCompetenceLevelDisplay(item.system?.nivel);
  const cooldownStatus = getItemCooldownStatus(item);
  const actionGuard = getActionGuard(actor, item);
  // Con `by-use` el uso se elige al ejecutar y la respuesta sugerida no limita: alcanza con que valga alguno.
  const choosesUse = getUseResolution(item) === USE_RESOLUTIONS.BY_USE && actionGuard.opposition?.rulesVersion !== undefined;
  const oppositionEligibility = actionGuard.reactive
    ? evaluateOppositionResponseEligibility({
        pendingAction: actionGuard.opposition,
        actor,
        item,
        selectedCapability: choosesUse ? null : item.system?.responseCapability ?? null,
        mode: item.system?.responseMode ?? null,
        guard: actionGuard
      })
    : null;
  const canRespond = oppositionEligibility?.valid !== false ||
    (choosesUse && oppositionEligibility.reasonCode === "AMBIGUOUS_RESPONSE_CAPABILITY");
  const assignedSpecial = findSpecialAbilitySlotForItem(actor, item);
  const specialRouteAllowed = !assignedSpecial ||
    (assignedSpecial.unlocked && assignedSpecial.handler !== MTROL_ORB_CONTEXTUAL_HANDLER);

  return {
    ...prepareItemImageData(item, fallback),
    mtrolIsProgressionCompetence: isProgressionCompetence(item),
    mtrolLevel: levelDisplay.value,
    mtrolLevelLabel: levelDisplay.label,
    mtrolLevelMarkers: levelDisplay.markers,
    mtrolRollFormula: formula ?? "",
    mtrolMpCost: mpCost.costoTotal,
    mtrolMpStackable: mpCost.stackea === true,
    mtrolMpStack: mpCost.stackAnterior,
    mtrolRoleLabel: getAbilityRoleLabel(item.system?.rol),
    mtrolCooldownAvailable: cooldownStatus.available,
    mtrolCooldownAvailableAtRound: cooldownStatus.availableAtRound,
    mtrolCooldownRoundsRemaining: cooldownStatus.roundsRemaining,
    mtrolActionAvailable: actionGuard.allowed && specialRouteAllowed && cooldownStatus.available && canRespond,
    mtrolActionUnavailableReason: !cooldownStatus.available
      ? "En enfriamiento"
      : oppositionEligibility?.humanReason ?? actionGuard.reason ?? (
          assignedSpecial?.locked
            ? `${assignedSpecial.label} está bloqueada.`
            : assignedSpecial?.handler === MTROL_ORB_CONTEXTUAL_HANDLER
              ? "Usá esta habilidad desde su slot especial."
              : "Acción no disponible."
        ),
    mtrolDharmaEligible: eligible,
    mtrolDharmaEnabled: hasDharma && eligible,
    mtrolDharmaTitle: !hasDharma
      ? "No tienes Dharma disponible."
      : eligible
        ? `Quemar Dharma (${availableDharma} disponible${availableDharma === 1 ? "" : "s"})`
        : "Esta acción no contiene dados iniciales elegibles."
  };
}

export function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function calcularPorcentajeVital(vital) {
  const value = toNumber(vital?.value, 0);
  const max = toNumber(vital?.max, 0);
  if (max <= 0) return 0;
  return Math.clamp((value / max) * 100, 0, 100);
}

export function esHabilidadBarraCombate(item) {
  if (item?.type !== "competencia") return false;
  return MTROL_COMBAT_BAR_CATEGORIES.has(item.system?.categoria) ||
    item.system?.tipo === "habilidad-combate";
}

