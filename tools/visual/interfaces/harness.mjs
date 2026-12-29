// Arnés visual de las interfaces unificadas. Monta en Chromium las aplicaciones, plantillas, hojas de estilo y modelos
// de vista REALES del sistema sobre una imitación mínima de Foundry. Los personajes y objetos son inventados.
// Las imágenes van con la ruta que usa Foundry; los módulos y archivos, con la dirección completa.
const ASSETS = "systems/mtrol/assets";
const SYSTEM = new URL("systems/mtrol", document.baseURI).href;
const Handlebars = globalThis.Handlebars;
const url = path => new URL(path, document.baseURI).href;
// La vista previa publicada trae los módulos en un solo archivo.
const load = path => globalThis.MTROL_MODULES?.[path]?.() ?? import(`${SYSTEM}/${path}`);
const texts = {};
// La vista previa publicada trae las plantillas juntas en un solo archivo.
const readText = path => (texts[path] ??= globalThis.MTROL_TEXTS?.[path] ?? fetch(url(path)).then(reply => reply.text()));
const json = async path => (await fetch(path)).json();
const lang = { es: await json(`${SYSTEM}/lang/es.json`), en: await json(`${SYSTEM}/lang/en.json`) };
const translate = key => key.split(".").reduce((node, part) => node?.[part], lang.es) ?? lang.es[key] ?? key;

Handlebars.registerHelper({
  checked: value => (value ? "checked" : ""),
  localize: key => translate(key),
  eq: (a, b) => a === b
});

const merge = (target, source) => {
  for (const [key, value] of Object.entries(source ?? {})) {
    target[key] = value && typeof value === "object" && !Array.isArray(value) ? merge({ ...target[key] }, value) : value;
  }
  return target;
};

let topZ = 100;
class ApplicationV2 {
  constructor(options = {}) {
    this.options = merge(merge({}, this.constructor.DEFAULT_OPTIONS), options);
    this.id = options.id ?? this.options.id;
    this.position = { ...this.options.position };
  }
  get title() { return this.options.window?.title ?? ""; }
  get rendered() { return Boolean(this.element); }
  async _prepareContext() { return {}; }
  _onRender() {}
  _onClose() {}
  bringToFront() { this.element.style.zIndex = String(++topZ); }
  setPosition(position = {}) {
    Object.assign(this.position, position);
    for (const key of ["left", "top", "width", "height"]) {
      const value = this.position[key];
      if (value !== undefined) this.element.style[key] = Number.isFinite(value) ? `${value}px` : value;
    }
    return this.position;
  }
  async render() {
    const context = await this._prepareContext({});
    const [part] = Object.values(this.constructor.PARTS);
    const html = Handlebars.compile(await readText(part.template))(context);
    const framed = this.options.window?.frame !== false;
    if (!this.element) {
      this.element = document.createElement(this.options.tag ?? "div");
      this.element.id = this.id;
      this.element.className = `application ${framed ? "" : "sin-marco"} ${this.options.classes.join(" ")}`;
      if (framed) {
        this.element.innerHTML = `<header class="window-header"><h1 class="window-title"></h1><button type="button" class="header-control icon fa-solid fa-ellipsis-vertical" data-window="menu" aria-label="Opciones"></button><button type="button" class="header-control icon fa-solid fa-xmark" data-window="close" aria-label="Cerrar"></button></header><section class="window-content"></section>`;
        this.element.querySelector(".window-title").textContent = this.title;
      }
      this.element.addEventListener("click", event => {
        const target = event.target.closest("[data-action]");
        const action = target && this.options.actions?.[target.dataset.action];
        if (action && !target.disabled) action.call(this, event, target);
      });
      document.body.append(this.element);
      this.setPosition(framed ? {
        width: Math.min(this.position.width, innerWidth), height: Math.min(this.position.height, innerHeight),
        left: Math.max(0, (innerWidth - this.position.width) / 2), top: Math.max(0, (innerHeight - this.position.height) / 2)
      } : {});
      this.bringToFront();
    }
    const host = framed ? this.element.querySelector(".window-content") : this.element;
    const scroll = (part.scrollable ?? []).map(selector => [selector, host.querySelector(selector)?.scrollTop ?? 0]);
    host.innerHTML = framed ? `<div data-application-part="content">${html}</div>` : html;
    if (framed) host.firstElementChild.replaceWith(...host.firstElementChild.childNodes);
    scroll.forEach(([selector, top]) => { const node = host.querySelector(selector); if (node) node.scrollTop = top; });
    this._onRender(context, {});
    this.renders = (this.renders ?? 0) + 1;
    return this;
  }
  async close() { await this._onClose({}); this.element?.remove(); this.element = null; }
}

const $ = globalThis.jQuery;

class ItemSheet {
  constructor(item) { this.item = item; this.object = item; this.options = this.constructor.defaultOptions; this.position = {}; }
  static get defaultOptions() { return { classes: [], width: 500, height: 500 }; }
  get title() { return this.item.name; }
  getData() { return { cssClass: "editable" }; }
  activateListeners() {}
  setPosition(position) {
    Object.assign(this.position, position);
    for (const [key, value] of Object.entries(position)) this.element[0].style[key] = `${value}px`;
  }
  async render() {
    const root = document.createElement("div");
    root.className = `app window-app ${this.options.classes.join(" ")}`;
    root.innerHTML = `<header class="window-header"><h4 class="window-title"></h4><a class="header-button"><i class="fas fa-cog"></i>Hoja</a><a class="header-button close"><i class="fas fa-times"></i>Cerrar</a></header><section class="window-content">${Handlebars.compile(await readText(this.options.template))(this.getData())}</section>`;
    root.querySelector(".window-title").textContent = this.title;
    document.body.append(root);
    this.element = $([root]);
    const { width, height } = this.options;
    const size = { width: Math.min(width, innerWidth), height: Math.min(height, innerHeight) };
    this.setPosition({ ...size, left: Math.max(0, (innerWidth - size.width) / 2), top: Math.max(0, (innerHeight - size.height) / 2) });
    this.activateListeners($([root.querySelector("form")]));
    return this;
  }
  async close() { this.element[0].remove(); }
}

class ActorSheet {
  constructor(actor) { this.actor = actor; this.object = actor; this.options = this.constructor.defaultOptions; this.position = {}; this.tab = this.options.tabs[0].initial; }
  static get defaultOptions() { return { classes: [], width: 800, height: 600 }; }
  get title() { return this.actor.name; }
  get rendered() { return Boolean(this.element); }
  getData() { return { cssClass: "editable" }; }
  setPosition(position = {}) {
    Object.assign(this.position, position);
    for (const key of ["left", "top", "width", "height"]) if (Number.isFinite(position[key])) this.element[0].style[key] = `${position[key]}px`;
    return this.position;
  }
  _saveScrollPositions() {}
  _restoreScrollPositions() {}
  activateListeners(html) {
    const show = name => {
      this.tab = name;
      html.find("[data-group='primary'][data-tab], .sheet-tabs [data-tab]").each((_, node) => { node.classList.toggle("active", node.dataset.tab === name); });
    };
    html.find(".sheet-tabs [data-tab]").on("click", event => show(event.currentTarget.dataset.tab));
    show(this.tab);
    html.find("input[name], select[name], textarea[name]").on("change", ({ currentTarget: field }) => {
      this.actor.update({ [field.name]: field.type === "checkbox" ? field.checked : field.type === "number" ? Number(field.value) : field.value });
    });
    html.find(this.options.dragDrop[0].dragSelector).each((_, node) => {
      node.draggable = true;
      node.addEventListener("dragstart", event => this._onDragStart(event));
    });
    this.element[0].ondragover = event => event.preventDefault();
    this.element[0].ondrop = event => this._onDrop(event);
  }
  async close() { this.element?.remove(); this.element = null; }
  // Foundry devuelve la hoja en el acto y dibuja después.
  render(force = false, options = {}) {
    this.drawing = (this.drawing ?? Promise.resolve()).then(() => this.draw(force, options));
    return this;
  }
  async draw(force, options) {
    if (!this.element && !force) return;
    const html = $(Handlebars.compile(await readText(this.options.template))(this.getData()).trim());
    if (!this.element) {
      this.element = $(`<div class="app window-app ${this.options.classes.join(" ")}"><header class="window-header"><h4 class="window-title"></h4><a class="header-button close"><i class="fas fa-times"></i>Cerrar</a></header><section class="window-content"></section></div>`);
      this.element.find(".window-title").text(this.title);
      $(document.body).append(this.element);
      const width = Math.min(options.width ?? this.options.width, innerWidth);
      this.setPosition({ width, height: Math.min(options.height ?? this.options.height, innerHeight), left: (innerWidth - width) / 2, top: Math.min(options.top ?? 0, 40) });
    }
    const content = this.element.find(".window-content");
    const scroll = content.find(".tab.active")[0]?.scrollTop ?? 0;
    content.empty().append(html);
    this.activateListeners(html);
    const active = content.find(".tab.active")[0];
    if (active) active.scrollTop = scroll;
  }
}

/** Valores iniciales de un modelo de datos del sistema: alcanza con leer su esquema. */
class Field { constructor(options = {}) { this.options = options; } get start() { return structuredClone(this.options.initial); } }
class SchemaField { constructor(shape) { this.shape = shape; } get start() { return initial(this.shape); } }
class ArrayField { get start() { return []; } }
const initial = shape => Object.fromEntries(Object.entries(shape).map(([key, field]) => [key, field.start]));

const notices = [];
const notify = level => message => { notices.push({ level, message }); globalThis.dispatchEvent(new CustomEvent("mtrol-aviso", { detail: { level, message } })); };
globalThis.foundry = {
  applications: { api: { ApplicationV2, HandlebarsApplicationMixin: Base => Base, DialogV2: { confirm: async () => false } } },
  appv1: { sheets: { ItemSheet, ActorSheet } },
  abstract: { TypeDataModel: class {} },
  data: { fields: new Proxy({ SchemaField, ArrayField }, { get: (known, name) => known[name] ?? Field }) },
  utils: {
    mergeObject: (a, b) => merge({ ...a }, b), deepClone: value => structuredClone(value), duplicate: value => structuredClone(value),
    randomID: () => Math.random().toString(36).slice(2, 18).padEnd(16, "0"), getProperty: (object, path) => path.split(".").reduce((node, part) => node?.[part], object),
    escapeHTML: value => String(value).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
  }
};
globalThis.ui = { notifications: { info: notify("info"), warn: notify("warn"), error: notify("error") } };
globalThis.game = {
  user: { id: "jugador", isGM: false }, users: [], system: { id: "mtrol", version: "1.4.11" },
  settings: { get: () => undefined }, i18n: { lang: "es", localize: translate, format: (key, data) => translate(key).replace(/\{(\w+)\}/g, (_, name) => data[name]) }
};
Math.clamp ??= (value, min, max) => Math.min(Math.max(value, min), max);
globalThis.CONFIG ??= {};
globalThis.Hooks ??= { on() {}, once() {}, callAll() {} };

const ART = `${ASSETS}/skills/banners`;
const LIB = `${ASSETS}/ui/hoja`;
const collection = list => Object.assign([...list], { get: id => list.find(item => item.id === id) ?? null });

/* ---------- Astrolabio ---------- */
const ABILITIES = [
  ["muro", "Muro de Fuego", "attack", "muro-de-fuego.png", { mp: 5, nature: "magical", formula: "2d10 + 1d12 + @atributos.inteligencia", resolved: "2d10 + 1d12 + 5" }],
  ["aliento", "Aliento de Dragón", "attack", "Aliento de dragon.jpg", { mp: 8, nature: "magical", cooldown: 2 }],
  ["cadenas", "Cadenas Infernales", "attack", "cadenas-infernales.png", { mp: 3, nature: "physical" }],
  ["explosion", "Explosión Primordial", "spell", "explosion-primordial.png", { mp: 12, nature: "magical" }],
  ["orbe-a", "Orbe Aumentado", "special", "orbe-aumentado.png", { mp: 4 }],
  ["orbe-c", "Orbe Control", "special", "orbe-control.png", {}],
  ["simbologia", "Simbología", "competency", "Simbología.jpg", {}],
  ["meditar", "Meditación", "competency", "Meditacion.jpg", {}],
  ["farol", "Farol del Éter", "spell", "farol-del-eter.png", { mp: 2, nature: "magical" }],
  ["ojo", "Ojo de Ulghur", "competency", "ojo-de-ulghur.png", {}]
];
const CATEGORY = { attack: "combate", spell: "hechizo", special: "especial", competency: "general" };

function readAbility([, , , , data], blockedReason) {
  const formula = data.formula ?? "1d10 + @atributos.percepcion";
  const resolved = data.resolved ?? "1d10 + 4";
  const reason = data.cooldown ? "La habilidad está en enfriamiento." : blockedReason;
  return {
    formula: { effective: formula, resolved },
    bonuses: {
      known: [
        { id: "term:1", label: "Inteligencia", value: 5 }, { id: "orb:rojo", label: "Orbe Carmesí", value: 2, appliesUnless: "fumble" },
        { id: "orb-passive:rojo:brasa", label: "Brasa interior (pasiva)", value: 1, appliesUnless: "fumble" }
      ],
      conditional: [{ id: "preparation" }, { id: "dharma" }, { id: "critical-chain" }], knownTotal: 8
    },
    costs: { mp: { total: data.mp ?? 0, sufficient: true }, hp: { total: 0 } },
    damage: { formula: data.nature ? "1d8 + 3" : "", resolved: data.nature ? "1d8 + 3" : "", nature: data.nature ?? null, variants: data.formula ? { counterattack: { available: true, inherited: false, formula: "1d6 + 2", resolved: "1d6 + 2" } } : {} },
    uses: data.formula ? [{ use: "OFFENSIVE", reactive: false }, { use: "COUNTERATTACK", reactive: true }] : [],
    restrictions: reason ? [{ code: "TARGET_REQUIRED", humanReason: reason, blocking: true }] : [],
    availability: { allowed: !reason, reasonCode: reason ? "X" : null, humanReason: reason ?? null },
    cooldown: data.cooldown ? { configured: 3, roundsRemaining: data.cooldown, availableAtRound: 6, available: false } : { configured: 0, roundsRemaining: 0, available: true },
    dharma: { eligible: true, actionKey: "x", previewFormula: formula }
  };
}

export async function mountHud({ config = false, scale = 1, blocked = false, full = false, y = null } = {}) {
  const { createActionHudController } = await load("scripts/ui/hud/action-hud-controller.js");
  const { createActionHudService } = await load("scripts/ui/hud/action-hud-actions.js");
  const { MtrolActionHudApp } = await load("scripts/ui/hud/action-hud-app.js");
  const items = collection([
    ...ABILITIES.map(([id, name, category, file]) => ({
      id, uuid: `Actor.hero.Item.${id}`, type: "competencia", name, img: encodeURI(`${ART}/${file}`),
      system: { categoria: CATEGORY[category], nivel: 1, descripcion: id === "muro" ? "Levanta una cortina de llamas que corta el paso y quema a quien la cruza." : "" }
    })),
    { id: "pocion", uuid: "Actor.hero.Item.pocion", type: "objeto", name: "Poción de vida", img: `${LIB}/recursos/mt-res-vida.webp`, system: { tipoObjeto: "consumible", cantidad: 3, consumible: { operacion: "restore", recurso: "hp", valor: 10 } } }
  ]);
  const actor = {
    id: "hero", uuid: "Actor.hero", type: "personaje", name: "Lerathiel", img: `${ART}/Lerathiel.png`, isOwner: true, items,
    system: { identidad: { classId: "bruja" }, atributos: { fuerza: 3, destreza: 4, inteligencia: 5, percepcion: 4 }, recursos: { dharma: 6 }, vitales: { hp: { value: 55, max: 55 }, mp: { value: 31, max: 80 } } }
  };
  const engine = {
    getSheet: () => null, getTurnContext: () => ({}), getActionDefinition: () => ({ capabilities: [], requiresOpposition: true }), getTargetToken: () => null,
    prepareExecutableItemData: () => ({ mtrolRollFormula: "1d10", mtrolDharmaEligible: true }), getActionGuard: () => ({ allowed: true }), getItemCooldownStatus: () => null,
    getPrepareGuard: () => ({ allowed: true }), canUserUseConsumable: () => true,
    getConsumableConfiguration: item => ({ valid: true, quantity: item.system.cantidad, effect: { operation: "Restaura", amount: 10, resource: "hp" } }),
    findSpecialAbilitySlotForItem: (_, item) => (item.system.categoria === "especial" ? { label: "Habilidad especial 1" } : null),
    describeAction: ({ item }) => readAbility(ABILITIES.find(([id]) => id === item?.id) ?? ABILITIES[7], blocked && item?.id === "muro" ? "Seleccioná un objetivo" : null)
  };
  const slot = id => (id ? { kind: "item", itemId: id } : null);
  const ids = full ? ABILITIES.map(([id]) => id) : ["muro", "aliento", "cadenas", "explosion"];
  const bank = list => ({ label: null, slots: Array.from({ length: 10 }, (_, index) => slot(list[index])) });
  const layout = { version: 1, x: 0.5, y: y ?? 0.88, scale, lock: false };
  const flags = { mtrol: { actionHud: {
    actors: { hero: { version: 1, activeBank: 0, theme: "auto", banks: [bank(ids), bank(["simbologia", "meditar"]), bank(["pocion"])] } },
    layout: { hero: layout }, astrolabio: { layout: { hero: layout } }
  } } };
  const user = {
    id: "jugador", flags, getFlag(scope, key) { return key.split(".").reduce((node, part) => node?.[part], flags[scope]); },
    async setFlag(scope, key, value) { const path = key.split("."); const last = path.pop(); path.reduce((node, part) => (node[part] ??= {}), flags[scope])[last] = structuredClone(value); },
    async update(data) { for (const [path, value] of Object.entries(data)) { const parts = path.replace(/^flags\.mtrol\./, "").split("."); await this.setFlag("mtrol", parts.join("."), value); } }
  };
  const settings = { get: () => true, async set() {}, register() {} };
  const service = createActionHudService({ engine, user, notify: globalThis.ui.notifications });
  let controller = null;
  let app = null;
  controller = createActionHudController({ user, settings, service, resolveActor: () => actor, createApp: owner => (app ??= new MtrolActionHudApp(owner)) });
  controller.refresh();
  if (config) controller.toggleConfigMode(true);
  await new Promise(done => setTimeout(done, 60));
  return { app, controller, flags };
}

/* ---------- Objetos ---------- */
const OBJECTS = {
  pocion: { name: "Poción de vida", img: `${LIB}/recursos/mt-res-vida.webp`, system: { tipoObjeto: "consumible", material: "consumibles_libros", cantidad: 1, peso: 1, valor: 0, slot: "", equipable: false, danio: 0, defensa: 0, defensaBase: 0, descripcion: "Un frasco tibio con gusto a hierro.", consumible: { operacion: "restore", recurso: "hp", valor: 10 } } },
  espada: { name: "Espada corta", img: `${LIB}/inventario/mt-inv-arma-1.webp`, system: { tipoObjeto: "arma", material: "hierro", cantidad: 1, peso: 3, valor: 40, slot: "manoDer", equipable: true, equipado: true, danio: 6, defensa: 0, defensaBase: 0, descripcion: "Hoja recta de un solo filo." } },
  coraza: { name: "Coraza de placas", img: `${LIB}/inventario/mt-inv-pecho.webp`, system: { tipoObjeto: "armadura", material: "titanio", cantidad: 1, peso: 5, valor: 220, slot: "pecho", equipable: true, danio: 0, defensa: 12, defensaBase: 14, descripcion: "" } }
};

export async function mountObject({ kind = "pocion", gm = true } = {}) {
  const { ObjetoSheet } = await load("scripts/sheets/items/objeto-sheet.js");
  globalThis.game.user.isGM = gm;
  const sheet = new ObjetoSheet({ id: kind, uuid: `Item.${kind}`, type: "objeto", updates: [], async update(data) { this.updates.push(data); }, ...structuredClone(OBJECTS[kind]) });
  await sheet.render();
  return sheet;
}

/* ---------- Comercio ---------- */
const TRADE_ITEMS = {
  a: [
    ["pocion", "Poción de vida", "recursos/mt-res-vida.webp", 7, { tipoObjeto: "consumible" }], ["mana", "Poción de maná", "recursos/mt-res-mana.webp", 3, { tipoObjeto: "consumible" }],
    ["hierro", "Mineral de hierro", "inventario/mt-inv-carga.webp", 8, { tipoObjeto: "material", material: "hierro" }], ["cuero", "Cuero", "inventario/mt-inv-capa.webp", 5, { tipoObjeto: "material" }],
    ["baston", "Bastón de fresno", "inventario/mt-inv-arma-2.webp", 1, { tipoObjeto: "arma", equipado: true }]
  ],
  b: [["espada", "Espada corta", "inventario/mt-inv-arma-1.webp", 1, { tipoObjeto: "arma", danio: 6, material: "hierro", descripcion: "Hoja recta de un solo filo, con el pomo gastado por el uso." }], ["esmeralda", "Esmeralda", "progresion/mt-pro-orbes.webp", 4, { tipoObjeto: "general", valor: 90 }]]
};

/* ---------- Hoja de personaje ---------- */
const GEAR = [
  ["yelmo", "Yelmo de cuero", "mt-inv-cabeza", { tipoObjeto: "armadura", slot: "cabeza", peso: 2, defensa: 3, defensaBase: 4 }, true],
  ["coraza", "Coraza de placas", "mt-inv-pecho", { tipoObjeto: "armadura", slot: "pecho", peso: 5, defensa: 12, defensaBase: 14, material: "titanio" }, true],
  ["botas", "Botas de viaje", "mt-inv-botas", { tipoObjeto: "armadura", slot: "pies", peso: 1, defensa: 2, defensaBase: 2 }, true],
  ["espada", "Espada corta", "mt-inv-arma-1", { tipoObjeto: "arma", slot: "manoDer", peso: 3, danio: 6, material: "hierro", valor: 40, descripcion: "Hoja recta de un solo filo." }, true],
  ["guantes", "Guantes de herrero", "mt-inv-guantes", { tipoObjeto: "armadura", slot: "brazos", peso: 1, defensa: 2, defensaBase: 2 }, false],
  ["capa", "Capa gris", "mt-inv-capa", { tipoObjeto: "armadura", slot: "hombros", peso: 1, defensa: 1, defensaBase: 1, descripcion: "Lana gruesa, con olor a humo." }, false]
];

export async function mountSheet({ gm = false, tab = "personaje" } = {}) {
  const [{ PersonajeSheet }, equipment, slots, ...models] = await Promise.all([
    "scripts/sheets/actors/personaje-sheet.js", "scripts/items/equipment-engine.js", "scripts/constants/body-slots.js", "models/personaje-model.js", "models/objeto-model.js", "models/competencia-model.js"
  ].map(path => load(path)));
  const [person, object, competence] = [models[0].PersonajeDataModel, models[1].ObjetoDataModel, models[2].CompetenciaDataModel].map(model => () => initial(model.defineSchema()));
  globalThis.game.user.isGM = gm;
  const actor = {
    id: "hero", uuid: "Actor.hero", documentName: "Actor", type: "personaje", name: "Lerathiel", img: `${ART}/Lerathiel.png`, isOwner: true, effects: [], flags: {},
    testUserPermission: () => true, getFlag: () => undefined, getActiveTokens: () => [],
    system: merge(person(), {
      vitales: { hp: { value: 42, max: 55 }, mp: { value: 31, max: 80 } },
      atributos: { resistencia: 3, fuerza: 3, destreza: 4, inteligencia: 5, voluntad: 4, percepcion: 4, carisma: 2, aura: 3, suerte: 1 },
      identidad: { titulo: "La que escucha el fuego", classId: "bruja", raceId: "elfo", profesion: "Herborista", edad: 124 },
      recursos: { nivel: 3, exp: 640, doblones: 215, dharma: 3, karma: 1, mvp: 2, estres: 4, corrupcion: 2 },
      progression: { missionsCompleted: 7, dungeonsCompleted: 2, meritCredits: 1 },
      orbs: [{ id: "o1", type: "ignis", level: 4 }, { id: "o2", type: "aqua", level: 2 }]
    }),
    async update(data) {
      for (const [path, value] of Object.entries(data)) {
        const parts = path.split(".");
        const last = parts.pop();
        parts.reduce((node, part) => (node[part] ??= {}), actor)[last] = value;
      }
      sheet.render(false);
      return actor;
    }
  };
  const item = (id, type, name, img, system) => ({ id, uuid: `Actor.hero.Item.${id}`, documentName: "Item", type, name, img, system, actor, parent: actor, effects: [], isOwner: true, getFlag: () => undefined, flags: {}, testUserPermission: () => true });
  const level = { muro: 4, aliento: 3, cadenas: 2, explosion: 5, simbologia: 3, meditar: 2, ojo: 1 };
  actor.items = collection([
    ...ABILITIES.map(([id, name, category, file, data]) => item(id, "competencia", name, encodeURI(`${ART}/${file}`), {
      ...competence(), nivel: level[id] ?? 1, categoria: CATEGORY[category], formula: data.formula ?? `1d10 + ${level[id] ?? 1}`, equipadaCombate: ["attack", "spell"].includes(category), damageType: data.nature ?? null,
      cooldown: data.cooldown ? 3 : 0, rol: { attack: "offensive", spell: "control" }[category] ?? "utility"
    })),
    ...GEAR.map(([id, name, img, system, worn]) => item(id, "objeto", name, `${LIB}/inventario/${img}.svg`, { ...object(), equipable: true, equipado: worn, cantidad: 1, ...system })),
    item("pocion", "objeto", "Poción de vida", `${LIB}/recursos/mt-res-vida.webp`, { ...object(), tipoObjeto: "consumible", cantidad: 3, peso: 1, consumible: { operacion: "restore", recurso: "hp", valor: 10 }, descripcion: "Un frasco tibio con gusto a hierro." }),
    item("hierro", "objeto", "Mineral de hierro", `${LIB}/inventario/mt-inv-carga.webp`, { ...object(), tipoObjeto: "material", material: "hierro", cantidad: 8, peso: 1 })
  ]);
  const worn = Object.fromEntries(GEAR.filter(entry => entry[4]).map(([id, , , { slot }]) => [slot, id]));
  actor.system.equipamiento = { ...actor.system.equipamiento, ...Object.fromEntries(slots.MTROL_BODY_SLOTS.map(slot => [slot, worn[slot] ?? ""])) };
  const sheet = new PersonajeSheet(actor);
  // En lugar del GM: aplica el cambio ya validado por la hoja.
  equipment.configureEquipmentAuthorityForTests({
    authority: { isPrimaryGM: () => false },
    async requestPrimaryGM(_action, { itemId, operation }) {
      const moved = actor.items.get(itemId);
      const { slot } = moved.system;
      const previous = actor.items.get(actor.system.equipamiento[slot]);
      if (previous) previous.system.equipado = false;
      moved.system.equipado = operation === "equip";
      actor.system.equipamiento[slot] = moved.system.equipado ? itemId : "";
      return { ok: true, result: { ok: true } };
    }
  });
  sheet.tab = tab;
  sheet.render(true);
  await sheet.drawing;
  return { sheet, actor, equipment };
}

export async function mountTrade({ mode = "pending" } = {}) {
  const view = await load("scripts/trade/trade-view-model.js");
  const { MtrolTradeApp } = await load("scripts/ui/trade-app.js");
  const actors = Object.fromEntries(["a", "b"].map(key => {
    const actor = { id: key, uuid: `Actor.${key}`, type: "personaje", isOwner: true, testUserPermission: () => true, system: { inventario: {}, equipamiento: {}, atributos: { fuerza: 5 } } };
    actor.items = collection(TRADE_ITEMS[key].map(([id, name, img, cantidad, system]) => ({
      id, uuid: `Actor.${key}.Item.${id}`, name, img: `${LIB}/${img}`, type: "objeto", parent: actor, actor,
      system: { cantidad, peso: 1, valor: 5, equipable: false, equipado: false, descripcion: "", ...system }
    })));
    return [key, actor];
  }));
  const offer = (key, id, quantity) => {
    const item = actors[key].items.get(id);
    return { itemUuid: item.uuid, itemId: id, name: item.name, img: item.img, type: "objeto", tipoObjeto: item.system.tipoObjeto, quantity, description: item.system.descripcion, publicData: { unitWeight: item.system.peso, damage: item.system.danio, material: item.system.material, value: item.system.valor } };
  };
  const session = {
    id: "comercio-demo", state: "NEGOTIATING", revision: 3, authority: { gmUserId: "gm", epoch: "demo" },
    participants: {
      participantA: { key: "participantA", userId: "jugador", actorUuid: "Actor.a", actorName: "Fahlyn", actorImg: encodeURI(`${ART}/Lerathiel test 2.png`), tokenUuid: "Token.a" },
      participantB: { key: "participantB", userId: "otro", actorUuid: "Actor.b", actorName: "Aldren", actorImg: `${ART}/Lerathiel.png`, tokenUuid: "Token.b" }
    },
    publicOffers: { participantA: [offer("a", "pocion", 2), offer("a", "cuero", 1)], participantB: [offer("b", "espada", 1), offer("b", "esmeralda", 2)] },
    offers: { participantA: [], participantB: [] },
    confirmations: { participantA: { confirmed: ["confirmed", "executing"].includes(mode), revision: 3 }, participantB: { confirmed: mode !== "invalid", revision: 3 } },
    reservations: [], invalidEntries: [], execution: {}, createdAt: 1, updatedAt: 2
  };
  if (mode === "invalid") session.invalidEntries = [{ participantKey: "participantA", itemUuid: "Actor.a.Item.cuero", itemId: "cuero", reason: "La cantidad ya no está disponible." }];
  if (mode === "executing") session.state = "EXECUTING";
  if (mode === "requested") Object.assign(session, { state: "REQUESTED", revision: 0, publicOffers: { participantA: [], participantB: [] }, confirmations: {} });
  const calls = [];
  const user = globalThis.game.user;
  user.isGM = false;
  const api = {
    getSession: () => session,
    getMyTradeView: async () => view.buildParticipantTradeView({ session, actor: actors.a, user }),
    inspectOfferItem: (_, uuid) => view.buildTradeItemInspectorView(view.findPublicOfferEntry(session, uuid)),
    async setOffer(payload) {
      calls.push(["setOffer", structuredClone(payload)]);
      session.publicOffers.participantA = payload.entries.map(entry => offer("a", entry.itemId, entry.quantity));
      session.revision += 1;
      session.confirmations = {};
    },
    async confirm(payload) { calls.push(["confirm", payload]); session.confirmations.participantA = { confirmed: true, revision: session.revision }; },
    async cancel(payload) { calls.push(["cancel", payload]); }, async acceptSession(payload) { calls.push(["accept", payload]); }
  };
  const app = new MtrolTradeApp(session.id, { api });
  await app.render();
  return { app, api, session, calls, actors };
}

export async function mountGM({ kind = "monitor" } = {}) {
  const { session, actors, app } = await mountTrade();
  await app.close();
  globalThis.game.user.isGM = true;
  session.offers = Object.fromEntries(Object.entries(session.publicOffers).map(([key, list]) => [key, list.map(entry => ({ ...entry, actorUuid: session.participants[key].actorUuid }))]));
  session.reservations = Object.entries(session.offers).flatMap(([participantKey, list]) => list.map(entry => ({ ...entry, participantKey, sessionId: session.id })));
  const gm = await load("scripts/trade/trade-gm-view-model.js");
  const at = "2026-12-27T21:14:00.000Z";
  const record = (auditId, finalState) => ({ auditId, finalState, state: finalState, startedAt: at, completedAt: at, completedText: at, participants: session.participants, participantA: session.participants.participantA, participantB: session.participants.participantB, offers: session.publicOffers, timeline: [{ at, type: "OFFER_SET", revision: 2, message: "" }], revision: 3 });
  const api = {
    getGMMonitorView: () => gm.buildGMTradeMonitorView({ session, user: globalThis.game.user, resolveActor: uuid => Object.values(actors).find(actor => actor.uuid === uuid), timeline: [{ at, type: "SESSION_ACCEPTED", revision: 1, message: "" }] }),
    getAuditHistory: async () => [record("a1", "COMPLETED"), record("a2", "CANCELLED")],
    listReviews: () => [{ sessionId: "s1", title: "Fahlyn y Aldren", since: Date.parse(at) }, { sessionId: "s2", title: "Mirna y Tobías", since: Date.parse(at) }],
    getRecoveryView: async sessionId => ({
      sessionId, state: "RECOVERY_REQUIRED", revision: 3, executionId: "ejecucion-demo", proven: true, verdictTitle: "Se puede terminar", verdictText: "Falta descontar un objeto del origen.",
      items: [{ name: "Poción de vida", owner: "Fahlyn", agreed: 2, beforeText: "7", nowText: "5" }, { name: "Espada corta", owner: "Aldren", agreed: 1, beforeText: "1", nowText: "1" }],
      pending: [{ name: "Espada corta", quantity: 1, owner: "Aldren", receiver: "Fahlyn" }], receiptText: "Pendiente", reservationText: "2 activas",
      technical: { checkpoints: [], reservations: [] }, action: { id: "retry", label: "Reintentar" }
    })
  };
  const [file, name] = { monitor: ["trade-gm-monitor-app", "MtrolTradeGMMonitorApp"], history: ["trade-audit-history-app", "MtrolTradeAuditHistoryApp"], recovery: ["trade-recovery-app", "MtrolTradeRecoveryApp"] }[kind];
  const App = (await load(`scripts/ui/${file}.js`))[name];
  const gmApp = kind === "monitor" ? new App(session.id, { api }) : new App({ api });
  if (kind === "history") gmApp.selectedAuditId = "a1";
  await gmApp.render();
  return gmApp;
}

export async function settle() {
  // Las imágenes diferidas que no se ven no terminan nunca de cargar.
  await Promise.all([...document.images].filter(image => image.checkVisibility()).map(image => image.decode().catch(() => null)));
  await document.fonts.ready;
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
}

globalThis.__ui = { mountSheet, mountHud, mountObject, mountTrade, mountGM, settle, notices };
