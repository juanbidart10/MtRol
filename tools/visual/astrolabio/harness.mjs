// Arnés visual del Astrolabio (Fase 2). Corre en Chromium (Playwright) servido por run.mjs.
// Usa el controlador, el servicio, la plantilla, el CSS y la inserción SVG REALES del sistema con un
// personaje y un motor deterministas que reproducen los datos de las 9 capturas aprobadas
// (HP 84/100, MP 62/90, enfriamiento 2 de 3 en la ranura 7 y candado en la 9 de Combate).
// El catálogo de iconos y retratos de ejemplo lo provee run.mjs desde la maqueta (solo prueba visual).
globalThis.foundry ??= { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: Base => Base } } };

const { createActionHudController } = await import("/scripts/ui/hud/action-hud-controller.js");
const { createActionHudService } = await import("/scripts/ui/hud/action-hud-actions.js");
const { decorateAstrolabioSvgs } = await import("/scripts/ui/hud/action-hud-app.js");

const FAMILIES = Object.freeze({
  violeta: { index: 0, classId: "bruja" },
  carmesi: { index: 1, classId: "caballero" },
  esmeralda: { index: 2, classId: "clerigo" }
});
const NAMES = "Visión arcana|Relámpago|Grimorio|Bola de fuego|Gravitae|Hielo|Escudo mágico|Telequinesis|Tiempo|Portal|Espada|Guardia|Martillo|Lanzas|Mangual|Hacha|Yelmo|Armadura|Escudo|Estandarte|Corte|Impulso|Protección|Jabalina|Lazo|Orbe|Restauración|Cristal|Ignis|Tormenta|Percepción|Sigilo|Investigación|Escalada|Herboristería|Lectura|Diplomacia|Orientación|Ganzúas".split("|");

function pages(j) {
  return [
    Array.from({ length: 10 }, (_, i) => j * 10 + i),
    Array.from({ length: 10 }, (_, i) => (i < 9 ? 30 + i : null)),
    [34, 35, 37, 38, 24, 2, 9, null, null, null]
  ];
}

function read({ cooldown = null, allowed = true, humanReason = null } = {}) {
  return {
    formula: { effective: "1d10", resolved: "1d10" }, bonuses: { known: [], conditional: [], knownTotal: 0 },
    costs: { mp: { total: 0 }, hp: { total: 0 } }, damage: { formula: "", resolved: "", nature: null }, restrictions: [],
    availability: { allowed, reasonCode: allowed ? null : "X", humanReason }, cooldown,
    dharma: { eligible: false, actionKey: null, previewFormula: "" }
  };
}

export async function mount({ family = "violeta", tab = 0, scale = 1, appSuffix = "", target = null } = {}) {
  const catalog = await (await fetch("/__fixture/catalog.json")).json();
  const { index: j, classId } = FAMILIES[family];
  const layout = pages(j);
  const items = Array.from({ length: 39 }, (_, a) => ({
    id: `a${a}`, uuid: `Actor.hero.Item.a${a}`, type: "competencia", name: NAMES[a], img: catalog[`a${a}`],
    system: { categoria: "combate", descripcion: "", nivel: 1 }
  }));
  items.get = id => items.find(item => item.id === id) ?? null;
  const actor = {
    id: "hero", uuid: "Actor.hero", type: "personaje", name: ["Lerathiel", "Caballero", "Espadachina"][j], img: catalog[`face${j}`],
    isOwner: true, items,
    system: { identidad: { classId }, atributos: {}, recursos: { dharma: 0 }, vitales: { hp: { value: 84, max: 100 }, mp: { value: 62, max: 90 } } }
  };
  const cooldownItem = `a${j * 10 + 6}`;
  const lockedItem = `a${j * 10 + 8}`;
  const engine = {
    getSheet: () => null,
    prepareExecutableItemData: () => ({ mtrolRollFormula: "1d10", mtrolDharmaEligible: false }),
    getTurnContext: () => ({}), getActionDefinition: () => ({ capabilities: [] }), findSpecialAbilitySlotForItem: () => null,
    getTargetToken: () => null, getActionGuard: () => ({ allowed: true }), getItemCooldownStatus: () => null,
    describeAction: ({ item }) => {
      if (tab === 0 && item?.id === cooldownItem) return read({ cooldown: { configured: 3, roundsRemaining: 2, availableAtRound: 4, available: false }, allowed: false, humanReason: "Enfriamiento · 2 turnos" });
      if (tab === 0 && item?.id === lockedItem) return read({ allowed: false, humanReason: "Acción bloqueada en esta prueba" });
      return read();
    }
  };
  const flags = { mtrol: { actionHud: { actors: { hero: {
    version: 1, activeBank: tab, theme: "auto",
    banks: layout.map(page => ({ label: null, slots: page.map(a => (a === null ? null : { kind: "item", itemId: `a${a}` })) }))
  } } } } };
  const user = { id: "qa", flags, getFlag(scope, key) { return key.split(".").reduce((v, p) => v?.[p], this.flags?.[scope]); }, async setFlag() { throw new Error("sin escrituras"); } };
  const settings = { get: () => true, async set() { throw new Error("sin escrituras"); }, register() {} };
  const service = createActionHudService({ engine, user, notify: { warn() {}, info() {} } });
  const controller = createActionHudController({ user, settings, service, resolveActor: () => actor, createApp: () => null });
  const context = controller.buildContext();
  const template = await (await fetch("/templates/apps/action-hud.html")).text();
  const section = target ?? document.getElementById("mtrol-action-hud");
  section.id ||= `mtrol-action-hud${appSuffix}`;
  section.innerHTML = globalThis.Handlebars.compile(template)(context);
  section.classList.add("is-astrolabio");
  section.dataset.theme = context.theme;
  section.querySelector(".mtrol-astrolabio").style.setProperty("--mtrol-astrolabio-scale", String(scale));
  globalThis.__renders = (globalThis.__renders ?? 0) + 1;
  const ok = await decorateAstrolabioSvgs(section, {
    appId: section.id, render: globalThis.__renders, loadSvg: async url => (await fetch(`/${url.replace(/^systems\/mtrol\//, "")}`)).text()
  });
  await Promise.all([...section.querySelectorAll("img")].map(img => img.decode().catch(() => null)));
  await document.fonts.ready;
  return { ok, context: { family: context.astrolabio.family, theme: context.theme, activeBank: context.activeBank } };
}

globalThis.__astrolabio = { mount };
globalThis.__harnessReady = true;
