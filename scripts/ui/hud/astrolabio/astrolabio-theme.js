// HUD Astrolabio · selección visual de familia y gema (Fase 1, función pura).
// Entrada: dominio canónico de clase del personaje (`physical`/`magical`/`hybrid`, MTROL_CLASS_DOMAINS)
// y override visual del usuario (D-03). Nunca se deduce del dominio de una acción.
// `neutral`/desconocido → piezas violeta SIN gema (D-05); el dominio canónico informado sigue siendo `neutral`.

export const ASTROLABIO_ASSET_ROOT = "systems/mtrol/assets/ui/hud/astrolabio";
export const ASTROLABIO_THEME_OVERRIDES = Object.freeze(["auto", "physical", "magical", "hybrid"]);

const FAMILY_BY_THEME = Object.freeze({
  physical: Object.freeze({ family: "carmesi", gem: "rubi" }),
  magical: Object.freeze({ family: "violeta", gem: "amatista" }),
  hybrid: Object.freeze({ family: "esmeralda", gem: "esmeralda" }),
  neutral: Object.freeze({ family: "violeta", gem: null })
});

const THEMED_PIECES = Object.freeze({
  conectorIzquierdo: "conector-izquierdo",
  marcoIzquierdo: "marco-izquierdo",
  conectorDerecho: "conector-derecho",
  marcoDerecho: "marco-derecho",
  astrolabio: "astrolabio",
  soporte: "soporte"
});

const asset = file => `${ASTROLABIO_ASSET_ROOT}/${file}`;

/** Recursos compartidos entre familias (se cargan siempre). */
export const ASTROLABIO_COMMON_ASSETS = Object.freeze({
  medallon: asset("medallon-mt.webp"),
  marcoHabilidad: asset("marco-habilidad.webp"),
  placaAtajo: asset("placa-atajo.webp"),
  fondoVacio: asset("fondo-vacio.webp"),
  barraHp: asset("barra-hp.svg"),
  barraMp: asset("barra-mp.svg"),
  enfriamiento: asset("enfriamiento.svg"),
  bloqueo: asset("bloqueo.svg"),
  disponible: asset("disponible.svg"),
  equipar: asset("equipar.svg"),
  configuracion: asset("configuracion.svg"),
  visibilidad: asset("visibilidad.svg"),
  posicion: asset("posicion.svg"),
  tabCombate: asset("combate.svg"),
  tabCompetencias: asset("competencias.svg"),
  tabUtilidades: asset("utilidades.svg")
});

const normalizeDomain = value => (value === "physical" || value === "magical" || value === "hybrid" ? value : "neutral");
const normalizeOverride = value => (ASTROLABIO_THEME_OVERRIDES.includes(value) ? value : "auto");

/**
 * @param {{classDomain?: string, override?: string}} input  Cualquier otra propiedad (p. ej. dominio de acción) se ignora.
 * @returns {{classDomain:string, override:string, visualTheme:string, dataTheme:string, family:string, gem:string|null, assets:object}}
 */
export function resolveAstrolabioVisualTheme({ classDomain, override } = {}) {
  const domain = normalizeDomain(classDomain);
  const chosenOverride = normalizeOverride(override);
  const visualTheme = chosenOverride === "auto" ? domain : chosenOverride;
  const { family, gem } = FAMILY_BY_THEME[visualTheme];
  const assets = {};
  for (const [key, prefix] of Object.entries(THEMED_PIECES)) assets[key] = asset(`${prefix}-${family}.webp`);
  assets.gema = gem ? asset(`gema-${gem}.webp`) : null;
  return { classDomain: domain, override: chosenOverride, visualTheme, dataTheme: visualTheme, family, gem, assets };
}

/** Nombres de archivo runtime que el Astrolabio puede cargar (temas + comunes), ordenados. */
export function listAstrolabioRuntimeAssetFiles() {
  const files = Object.values(ASTROLABIO_COMMON_ASSETS).map(path => path.slice(ASTROLABIO_ASSET_ROOT.length + 1));
  for (const { family, gem } of Object.values(FAMILY_BY_THEME)) {
    for (const prefix of Object.values(THEMED_PIECES)) files.push(`${prefix}-${family}.webp`);
    if (gem) files.push(`gema-${gem}.webp`);
  }
  return files.filter((file, index) => files.indexOf(file) === index).sort();
}

// ── T4d (Q-A10): proyección de ranuras. El tema solo decide la presentación; la descripción del motor se
// transporta como copia plana congelada en profundidad, idéntica con o sin override. No recalcula reglas. ──
const isPlainObject = value => {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

function freezePlainCopy(value, path) {
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) return value;
  if (Array.isArray(value)) return Object.freeze(value.map((item, index) => freezePlainCopy(item, `${path}[${index}]`)));
  if (isPlainObject(value)) {
    const copy = {};
    for (const [key, item] of Object.entries(value)) copy[key] = freezePlainCopy(item, `${path}.${key}`);
    return Object.freeze(copy);
  }
  throw new TypeError(`projectAstrolabioSlots: valor no plano en ${path}`);
}

/**
 * @param {Array<object|null>} slots  Descripciones del motor (datos planos), una por ranura; `null` = vacía.
 * @param {{classDomain?: string, override?: string}} themeInput
 * @returns {{theme: object, slots: Array<{index:number, engine: object|null, presentation:{dataTheme:string,family:string,gem:string|null}}>}}
 */
export function projectAstrolabioSlots(slots, themeInput = {}) {
  if (!Array.isArray(slots)) throw new TypeError("projectAstrolabioSlots: slots debe ser un array");
  const theme = resolveAstrolabioVisualTheme(themeInput);
  const presentation = { dataTheme: theme.dataTheme, family: theme.family, gem: theme.gem };
  return {
    theme,
    slots: slots.map((slot, index) => ({
      index,
      engine: freezePlainCopy(slot ?? null, `slots[${index}]`),
      presentation: { ...presentation }
    }))
  };
}
