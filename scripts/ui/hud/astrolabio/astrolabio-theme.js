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
