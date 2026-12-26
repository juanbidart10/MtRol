// FORGE-01 V1 — Proyección de la Forja de Habilidades.
//
// Convierte una habilidad y su borrador en lo que muestra la pantalla. Usa las
// funciones del motor para usos, dominio, daño y costo: no calcula reglas por su
// cuenta, no tira dados y no escribe.
import { getItemAbilityDamageConfig, MTROL_RESOLUTION_RESULTS } from "../../actions/ability-config.js";
import { getItemResolutionResult } from "../../actions/action-definition-resolver.js";
import { getCanonicalDamageFormula } from "../../actions/combat-ability-policy.js";
import {
  DEFAULT_ALLOWED_RESPONSES,
  getOppositionActionDefinition,
  getUseResolution,
  OPPOSITION_CAPABILITIES,
  OPPOSITION_DOMAINS,
  USE_RESOLUTIONS
} from "../../actions/opposition-policy.js";
import { calcularConsumoMP } from "../../combat/mp-engine.js";
import { MTROL_ORB_REGISTRY } from "../../progression/orb-registry.js";

const MIN_LEVEL = 1;
const MAX_LEVEL = 5;

const CATEGORIES = Object.freeze([
  ["basico", "Básico"],
  ["competencia", "Competencia"],
  ["combate", "Habilidad de combate"],
  ["hechizo", "Hechizo"],
  ["contraataque", "Contraataque"],
  ["pasiva", "Pasiva"]
]);
const FEMININE_CATEGORIES = Object.freeze(["competencia", "combate", "pasiva"]);
const DOMAINS = Object.freeze([
  ["", "Sin configurar"],
  [OPPOSITION_DOMAINS.PHYSICAL, "Físico"],
  [OPPOSITION_DOMAINS.MAGICAL, "Mágico"]
]);

const USE_GROUPS = Object.freeze([
  Object.freeze({
    label: "Acción",
    uses: Object.freeze([
      Object.freeze({ value: OPPOSITION_CAPABILITIES.OFFENSIVE, label: "Ataque", icon: "espadas" }),
      Object.freeze({ value: OPPOSITION_CAPABILITIES.MOVEMENT, label: "Movimiento", icon: "botas" })
    ])
  }),
  Object.freeze({
    label: "Respuesta",
    uses: Object.freeze([
      Object.freeze({ value: OPPOSITION_CAPABILITIES.DEFENSE, label: "Defensa", icon: "escudo" }),
      Object.freeze({ value: OPPOSITION_CAPABILITIES.DODGE, label: "Esquiva", icon: "pluma" }),
      Object.freeze({ value: OPPOSITION_CAPABILITIES.COUNTERATTACK, label: "Contraataque", icon: "espada" })
    ])
  })
]);
const USE_LABELS = Object.freeze(Object.fromEntries(
  USE_GROUPS.flatMap(group => group.uses).map(use => [use.value, use.label])
));

const ATTRIBUTES = Object.freeze([
  ["", "Sin definir"], ["fuerza", "Fuerza"], ["destreza", "Destreza"], ["resistencia", "Resistencia"],
  ["inteligencia", "Inteligencia"], ["voluntad", "Voluntad"], ["suerte", "Suerte"], ["carisma", "Carisma"],
  ["aura", "Aura"], ["percepcion", "Percepción"]
]);
const RESOLUTION_LABELS = Object.freeze({
  damage: "Daño", defense: "Defensa", movement: "Movimiento", utility: "Utilidad"
});
const USE_RESOLUTION_OPTIONS = Object.freeze([
  [USE_RESOLUTIONS.LEGACY, "Única para todos los usos"], [USE_RESOLUTIONS.BY_USE, "Según el uso elegido"]
]);
const ROLES = Object.freeze([
  ["", "Sin definir"], ["offensive", "Ofensivo"], ["defensive", "Defensivo"], ["control", "Control"],
  ["support", "Soporte"], ["utility", "Utilidad"], ["mobility", "Movilidad"]
]);
const IDENTITIES = Object.freeze([
  ["", "Derivar de categoría"], ["spell", "Hechizo"], ["competence", "Competencia"], ["combat", "Combate"],
  ["special", "Especial"], ["basic", "Básico"]
]);
const ACTION_TYPES = Object.freeze([
  ["attack", "Ataque"], ["basicAttack", "Ataque básico"], ["combatSkill", "Habilidad de combate"],
  ["control", "Control"], ["damage", "Daño"], ["heal", "Curación"], ["buff", "Mejora"], ["debuff", "Debilitación"],
  ["summon", "Invocación"], ["utility", "Utilidad"], ["movement", "Movimiento"], ["channel", "Canalización"],
  ["defense", "Defensa"]
]);
const OPPOSITION_TYPES = Object.freeze([
  ["free", "Libre"], ["dodge", "Esquiva"], ["shield", "Escudo"], ["will", "Voluntad"],
  ["resistance", "Resistencia"], ["competence", "Competencia"], ["custom", "Personalizada"]
]);
const DEFENSE_TYPES = Object.freeze([
  ["shield", "Escudo"], ["dodge", "Esquiva"], ["parry", "Parada"], ["resistance", "Resistencia"],
  ["will", "Voluntad"], ["custom", "Personalizada"]
]);
const EFFECTS = Object.freeze([
  ["none", "Ninguno"], ["damage", "Daño"], ["stunned", "Aturdido"], ["silence", "Silencio"], ["fear", "Miedo"],
  ["root", "Inmovilizado"], ["burn", "Quemadura"], ["bleed", "Sangrado"], ["freeze", "Congelado"],
  ["poison", "Veneno"], ["heal", "Curación"], ["shield", "Escudo"], ["block", "Bloqueo"], ["buff", "Mejora"],
  ["debuff", "Debilitación"], ["mpRecovery", "Recuperación de MP"]
]);

function options(entries, selected) {
  const current = String(selected ?? "");
  const known = entries.map(([value, label]) => ({ value, label, selected: value === current }));
  // Un valor anterior fuera de la lista se muestra: ocultarlo lo cambiaría al guardar.
  return known.some(option => option.selected) ? known : [...known, { value: current, label: current, selected: true }];
}

function applyDraft(root, draft, prefix = "system.") {
  const system = { ...root };
  for (const [field, value] of Object.entries(draft)) {
    if (!field.startsWith(prefix)) continue;
    const [key, child] = field.slice(prefix.length).split(".");
    system[key] = child ? { ...system[key], [child]: value } : value;
  }
  return system;
}

/** La habilidad como quedaría con el borrador aplicado. */
export function projectForgeDraft(item, draft) {
  return {
    id: item.id,
    uuid: item.uuid,
    type: item.type,
    parent: item.parent ?? null,
    name: draft.name ?? item.name,
    img: draft.img ?? item.img,
    system: applyDraft(item.system, draft),
    _source: { system: applyDraft(item._source?.system ?? item.system, draft) }
  };
}

function joinActions(actions) {
  if (actions.length < 2) return actions.join("");
  return `${actions.slice(0, -1).join(", ")} o ${actions.at(-1)}`;
}

function describeUses(capabilities, responseDomain) {
  const domain = { PHYSICAL: " físico", MAGICAL: " mágico" }[responseDomain] ?? "";
  const phrases = [
    ["OFFENSIVE", "atacar"], ["MOVEMENT", "moverte"], ["DEFENSE", "defenderte"], ["DODGE", "esquivar"],
    ["COUNTERATTACK", `responder a un ataque${domain} compatible`]
  ].filter(([use]) => capabilities.includes(use)).map(([, phrase]) => phrase);
  return phrases.length ? `Podés ${joinActions(phrases)}.` : "Todavía no elegiste ningún uso.";
}

function describeCategory(category, label, domain) {
  if (!domain) return label;
  const magical = domain === OPPOSITION_DOMAINS.MAGICAL;
  const feminine = FEMININE_CATEGORIES.includes(category);
  return `${label} ${magical ? "mágic" : "físic"}${feminine ? "a" : "o"}`;
}

// La usa el ganador de un contraataque: quien contraataca o el atacante que lo recibe.
const COUNTER_DAMAGE_USES = Object.freeze([OPPOSITION_CAPABILITIES.OFFENSIVE, OPPOSITION_CAPABILITIES.COUNTERATTACK]);

/** ¿Algún uso causa daño? Según el uso, Contraataque siempre y Ataque si es su consecuencia. */
function canDealDamage(capabilities, { byUse, attackDamage }) {
  if (!byUse) return attackDamage;
  return capabilities.includes(OPPOSITION_CAPABILITIES.COUNTERATTACK) ||
    (attackDamage && capabilities.includes(OPPOSITION_CAPABILITIES.OFFENSIVE));
}

function projectCounterDamage(system, { damage, capabilities, dealsDamage }) {
  const value = String(system.counterDamageFormula ?? "");
  const inherited = value.trim() === "";
  return {
    value,
    placeholder: damage,
    effective: inherited ? damage : value.trim(),
    inherited,
    enabled: dealsDamage && COUNTER_DAMAGE_USES.some(use => capabilities.includes(use))
  };
}

const text = (name, label, value, extra = {}) => ({ kind: "text", name, label, value: value ?? "", ...extra });
const number = (name, label, value, extra = {}) => ({ kind: "number", name, label, value: value ?? 0, min: 0, step: 1, ...extra });
const select = (name, label, entries, value, extra = {}) => ({ kind: "select", name, label, options: options(entries, value), ...extra });
const checkbox = (name, label, checked, extra = {}) => ({ kind: "checkbox", name, label, checked: checked === true, ...extra });

function buildAnimationSection(system) {
  const fx = system.fx ?? {};
  return {
    id: "animaciones",
    title: "Animaciones y sonido",
    notes: [],
    fields: [
      text("system.fx.autocast", "Efecto sobre quien la usa", fx.autocast, { wide: true }),
      text("system.fx.proyectil", "Proyectil o trayectoria", fx.proyectil, { wide: true }),
      text("system.fx.target", "Impacto en el objetivo", fx.target, { wide: true }),
      text("system.fx.sonido", "Sonido", fx.sonido, { wide: true }),
      number("system.fx.duracion", "Duración (ms)", fx.duracion),
      number("system.fx.escala", "Escala", fx.escala, { step: 0.1 }),
      text("system.fx.visual", "Efecto visual anterior", fx.visual, { wide: true, help: "Se usa sólo si faltan los campos nuevos." })
    ]
  };
}

function buildAdvancedSection(item, { definition, resolution, reactions, damageConfig, dealsDamage, byUse }) {
  const { system } = item;
  const attackDamage = resolution === "damage";
  const preset = String(system.responseCapability ?? "").trim().toUpperCase();
  const isSpell = system.categoria === "hechizo";
  const notes = [];
  if (definition.legacyMapped) notes.push("Los usos fueron heredados de una configuración anterior.");
  if (reactions.length && !definition.capabilities.includes(OPPOSITION_CAPABILITIES.REACTION)) {
    notes.push("La habilidad tiene una respuesta, pero no la propiedad Reacción.");
  }
  if (preset && !reactions.includes(preset)) {
    notes.push("El tipo de respuesta guardado no corresponde a los usos actuales.");
  }
  return {
    id: "avanzadas",
    title: "Opciones avanzadas",
    notes,
    fields: [
      select("system.useResolution", "Regla de consecuencia", USE_RESOLUTION_OPTIONS, getUseResolution(item), {
        help: byUse ? "Defensa defiende, Esquiva y Movimiento mueven, Contraataque daña." : "Según el uso: permite combinar Movimiento."
      }),
      select("system.resolutionResult", byUse ? "Consecuencia de Ataque" : "Consecuencia al ganar",
        MTROL_RESOLUTION_RESULTS.map(value => [value, RESOLUTION_LABELS[value]]), resolution),
      {
        kind: "checklist",
        name: "mtrolAllowedResponse",
        label: "Respuestas permitidas al rival",
        wide: true,
        choices: DEFAULT_ALLOWED_RESPONSES.map(value => ({
          name: `mtrolAllowedResponse.${value}`, label: USE_LABELS[value], checked: definition.allowedResponses.includes(value)
        }))
      },
      select("system.responseCapability", byUse ? "Respuesta sugerida al elegir" : "Tipo de respuesta de esta habilidad",
        [["", "Según los usos"], ...reactions.map(value => [value, USE_LABELS[value]])], preset),
      select("system.responseDomain", "Dominio de contraataque",
        [["", "Usar dominio de la habilidad"], ...DOMAINS.slice(1)], system.responseDomain),
      checkbox("system.requiresTarget", "Requiere objetivo", system.requiresTarget),
      checkbox("system.requiresOpposition", "Requiere oposición", attackDamage || system.requiresOpposition === true, {
        locked: attackDamage, help: attackDamage ? "Obligatoria por Daño." : ""
      }),
      select("system.damageSourceAttribute", "Atributo de origen del daño", ATTRIBUTES, system.damageSourceAttribute, { locked: !dealsDamage }),
      select("system.damageCostType", "Costo adicional de daño", [["none", "Sin costo adicional"], ["basic", "Básico"]], damageConfig.costType, {
        locked: !dealsDamage,
        help: damageConfig.additionalMpCost ? `+${damageConfig.additionalMpCost} MP al lanzar el daño.` : ""
      }),
      checkbox("system.usaDanioLocalizado", "Usa daño localizado", system.usaDanioLocalizado, { locked: !dealsDamage }),
      checkbox("system.equipadaCombate", "Equipada en combate", system.equipadaCombate),
      select("system.orbType", "Orbe asociado",
        [["", "Sin Orbe asociado"], ...Object.values(MTROL_ORB_REGISTRY).map(orb => [orb.id, orb.name])], system.orbType, {
          locked: !isSpell, help: isSpell ? "" : "Sólo para hechizos."
        }),
      text("system.atributo", "Atributo base", system.atributo),
      number("system.effectDuration", "Duración del efecto", system.effectDuration),
      number("system.effectIntensity", "Intensidad del efecto", system.effectIntensity, { min: null, step: "any" }),
      number("system.cooldown", "Enfriamiento", system.cooldown),
      text("system.banner", "Imagen de vista previa", system.banner, { wide: true }),
      { kind: "textarea", name: "system.descripcion", label: "Descripción", value: system.descripcion ?? "", wide: true },
      select("system.rol", "Rol", ROLES, system.rol),
      select("system.effect", "Efecto principal", EFFECTS, system.effect),
      select("system.actionIdentity", "Identidad canónica", IDENTITIES, system.actionIdentity),
      select("system.actionType", "Comportamiento anterior", ACTION_TYPES, system.actionType),
      select("system.oppositionType", "Tipo de oposición", OPPOSITION_TYPES, system.oppositionType),
      select("system.defenseType", "Tipo de defensa", DEFENSE_TYPES, system.defenseType),
      text("system.specialAbilityKey", "Clave de habilidad especial", system.specialAbilityKey),
      select("system.specialAbilityHandler", "Ejecución de habilidad especial",
        [["default", "Ejecución normal"], ["orb-contextual", "Orbe contextual"]], system.specialAbilityHandler)
    ]
  };
}

function projectValidation(errors) {
  if (!Array.isArray(errors)) return { state: "unknown", valid: false, invalid: false, messages: [] };
  return { state: errors.length ? "invalid" : "valid", valid: !errors.length, invalid: errors.length > 0, messages: [...errors] };
}

/**
 * @param item            Habilidad guardada.
 * @param draft           Campos editados sin guardar, por ruta (`system.nivel`).
 * @param editable        Falso para quien no es GM: todo queda de sólo lectura.
 * @param errors          Resultado del validador de la autoridad; `null` si aún no se validó.
 * @param calculateCost   Motor de MP, inyectable en pruebas.
 */
export function buildCompetenceForgeViewModel(item, {
  draft = {}, editable = false, errors = null, calculateCost = calcularConsumoMP
} = {}) {
  const projected = projectForgeDraft(item, draft);
  const { system } = projected;
  const definition = getOppositionActionDefinition(projected);
  const { capabilities } = definition;
  const resolution = getItemResolutionResult(projected);
  const byUse = getUseResolution(projected) === USE_RESOLUTIONS.BY_USE;
  const dealsDamage = canDealDamage(capabilities, { byUse, attackDamage: resolution === "damage" });
  const damage = getCanonicalDamageFormula(projected);
  const counterDamage = projectCounterDamage(system, { damage, capabilities, dealsDamage });
  const reactions = DEFAULT_ALLOWED_RESPONSES.filter(value => capabilities.includes(value));
  // Sin personaje no hay MP que limitar; el costo no depende de tenerlo.
  const cost = calculateCost(projected.parent ?? { system: {}, getFlag: () => ({}) }, projected);

  const level = Number(system.nivel ?? MIN_LEVEL);
  const categoryOptions = options(CATEGORIES, system.categoria);
  const categoryLabel = categoryOptions.find(option => option.selected).label;
  const uses = USE_GROUPS.map(group => ({
    label: group.label,
    options: group.uses.map(use => {
      // Con consecuencia única, Movimiento no tendría efecto: se muestra y se conserva, no se edita.
      const locked = use.value === OPPOSITION_CAPABILITIES.MOVEMENT && !byUse;
      return {
        ...use,
        selected: capabilities.includes(use.value),
        disabled: !editable || locked,
        title: locked ? "Para combinar Movimiento, elegí «Según el uso elegido» en Opciones avanzadas" : ""
      };
    })
  }));
  const validation = projectValidation(errors);
  const roll = String(system.formula || system.formulaTirada || "");
  const lock = field => ({ ...field, disabled: !editable || field.locked === true });

  return {
    editable,
    canSave: editable && validation.valid,
    name: projected.name,
    img: projected.img,
    level: {
      // Vacío mientras se escribe: no es un cero.
      value: system.nivel === "" ? "" : level,
      canDecrease: editable && level > MIN_LEVEL,
      canIncrease: editable && level < MAX_LEVEL
    },
    categoryOptions,
    domainOptions: options(DOMAINS, system.actionDomain),
    uses,
    formula: system.formula ?? "",
    damage: { value: system.damageFormula ?? "", disabled: !editable || !dealsDamage },
    counterDamage,
    counterDamageDisabled: !editable || !counterDamage.enabled,
    sections: [
      buildAnimationSection(system),
      buildAdvancedSection(projected, {
        definition, resolution, reactions, damageConfig: getItemAbilityDamageConfig(projected), dealsDamage, byUse
      })
    ].map(section => ({
      ...section,
      fields: section.fields.map(field => ({ ...lock(field), is: { [field.kind]: true } }))
    })),
    preview: {
      name: projected.name,
      image: system.banner || projected.img,
      subtitle: describeCategory(system.categoria, categoryLabel, definition.actionDomain),
      level,
      uses: uses.flatMap(group => group.options).filter(use => use.selected),
      cost: `${cost.costoTotal} MP`,
      costHelp: cost.stackea ? "Próximo uso: aumenta con cada uso seguido." : "",
      roll: roll || "Sin definir",
      damage: dealsDamage ? damage || "Sin definir" : "Sin daño",
      counterDamage: counterDamage.enabled ? counterDamage.effective || "Sin definir" : "",
      counterInherited: counterDamage.enabled && counterDamage.inherited,
      summary: describeUses(capabilities, definition.responseDomain)
    },
    validation
  };
}

const MAIN_FIELD_LABELS = Object.freeze({
  name: "Nombre", img: "Icono", "system.nivel": "Nivel", "system.categoria": "Categoría",
  "system.actionDomain": "Dominio", "system.capabilities": "Usos permitidos", "system.formula": "Tirada",
  "system.damageFormula": "Daño normal", "system.counterDamageFormula": "Daño en contraataque",
  "system.allowedResponses": "Respuestas permitidas al rival"
});
const VALUE_LABELS = Object.freeze({
  "system.categoria": Object.fromEntries(CATEGORIES), "system.actionDomain": Object.fromEntries(DOMAINS)
});

/** Conflictos de guardado con los nombres y valores que muestra la pantalla. */
export function describeForgeConflicts(item, conflicts) {
  const fields = buildCompetenceForgeViewModel(item).sections.flatMap(section => section.fields);
  return conflicts.map(({ field, current, draft }) => {
    const control = fields.find(entry => entry.name === field);
    const describe = value => {
      if (Array.isArray(value)) return value.map(entry => USE_LABELS[entry]).filter(Boolean).join(", ") || "Ninguno";
      if (typeof value === "boolean") return value ? "Sí" : "No";
      const label = VALUE_LABELS[field]?.[value ?? ""] ?? control?.options?.find(option => option.value === (value ?? ""))?.label;
      return label ?? (String(value ?? "") || "Vacío");
    };
    return { field, label: MAIN_FIELD_LABELS[field] ?? control?.label ?? field, current: describe(current), draft: describe(draft) };
  });
}
