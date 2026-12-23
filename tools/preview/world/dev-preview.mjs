// MTROL Development Preview: script del mundo de prueba. No forma parte del sistema.
// - Marca el entorno en pantalla.
// - Crea los datos de prueba la primera vez.
// - Abre la pantalla V1 de la Forja, que en el sistema todavía no tiene acceso (llega con V2). No guarda.
const FORGE_TEMPLATE = "systems/mtrol/templates/items/competencia-forge.html";
const importSystem = path => import(new URL(`../../systems/mtrol/${path}`, import.meta.url));

// ---------- Forja ----------

let ForgePreview = null;
const forges = new Map();

function defineForge(buildViewModel) {
  return class extends foundry.appv1.api.Application {
    constructor(item) {
      super({ id: `mtrol-dev-forge-${item.id}` });
      this.item = item;
      this.draft = {};
      this.openSections = new Set();
    }

    static get defaultOptions() {
      return foundry.utils.mergeObject(super.defaultOptions, {
        classes: ["mtrol-forja"],
        template: FORGE_TEMPLATE,
        title: "Forja de Habilidades · Preview, no guarda",
        width: Math.min(1152, window.innerWidth - 40),
        height: Math.min(768, window.innerHeight - 60),
        resizable: true,
        scrollY: [".mtrol-forja-editor", ".window-content"]
      });
    }

    // Sin validación de la autoridad (`errors: null`) el botón Guardar queda deshabilitado.
    getData() {
      return buildViewModel(this.item, { draft: this.draft, editable: true, errors: null });
    }

    current(field) {
      return this.draft[`system.${field}`] ?? this.item.system[field];
    }

    toggle(field, value, checked) {
      const others = Array.from(this.current(field) ?? []).filter(entry => entry !== value);
      this.draft[`system.${field}`] = checked ? [...others, value] : others;
    }

    activateListeners(html) {
      super.activateListeners(html);
      const root = html[0];
      for (const details of root.querySelectorAll("details[data-forge-section]")) {
        const id = details.dataset.forgeSection;
        details.open = this.openSections.has(id);
        details.addEventListener("toggle", () => this.openSections[details.open ? "add" : "delete"](id));
      }
      root.addEventListener("submit", event => event.preventDefault());
      root.addEventListener("change", event => {
        const { name, type, value, checked } = event.target;
        if (!name) return;
        const [prefix, choice] = name.split(".");
        if (prefix === "mtrolCapability") this.toggle("capabilities", choice, checked);
        else if (prefix === "mtrolAllowedResponse") this.toggle("allowedResponses", choice, checked);
        else if (type === "checkbox") this.draft[name] = checked;
        else if (type === "number") this.draft[name] = Number(value);
        else this.draft[name] = value;
        this.render(false);
      });
      root.addEventListener("click", event => {
        const action = event.target.closest("[data-action]")?.dataset.action;
        if (action === "cancel") this.close();
        if (action === "level-up" || action === "level-down") {
          this.draft["system.nivel"] = Number(this.current("nivel")) + (action === "level-up" ? 1 : -1);
          this.render(false);
        }
      });
    }

    async close(options) {
      forges.delete(this.item.uuid);
      return super.close(options);
    }
  };
}

async function openForge(item) {
  if (!item) return ui.notifications.warn("No hay una habilidad para abrir en la Forja.");
  ForgePreview ??= defineForge((await importSystem("scripts/sheets/items/competencia-forge-view-model.js")).buildCompetenceForgeViewModel);
  if (!forges.has(item.uuid)) forges.set(item.uuid, new ForgePreview(item));
  return forges.get(item.uuid).render(true, { focus: true });
}

Hooks.on("getItemSheetHeaderButtons", (sheet, buttons) => {
  if (sheet.item?.type !== "competencia") return;
  buttons.unshift({ label: "Forja (Preview)", class: "mtrol-dev-forge", icon: "fas fa-hammer", onclick: () => openForge(sheet.item) });
});

// ---------- Datos de prueba ----------

const ability = (name, img, system) => ({
  name, img, type: "competencia",
  system: { nivel: 1, equipadaCombate: true, damageCostType: "none", oppositionType: "free", fx: { duracion: 5000, escala: 1 }, ...system }
});
const banner = file => `systems/mtrol/assets/skills/banners/${file}`;

const FIRE_WALL = ability("Muro de Fuego", banner("muro-de-fuego.png"), {
  categoria: "hechizo", actionDomain: "MAGICAL", actionType: "combatSkill",
  capabilities: ["OFFENSIVE", "COUNTERATTACK", "REACTION"], allowedResponses: ["DEFENSE", "DODGE", "COUNTERATTACK"],
  formula: "2d10 + 1d12 + 5", damageFormula: "2d8 + 3", damageSourceAttribute: "aura",
  resolutionResult: "damage", requiresTarget: true, requiresOpposition: true, banner: banner("muro-de-fuego.png")
});
const AURIC_DODGE = ability("Esquiva Áurica", banner("farol-del-eter.png"), {
  categoria: "hechizo", actionDomain: "MAGICAL", actionType: "movement", capabilities: ["DODGE", "REACTION", "MOVEMENT"],
  formula: "1d20 + 4", resolutionResult: "movement", defenseType: "dodge"
});
const SWORD_CUT = ability("Corte de Espada", "icons/svg/sword.svg", {
  categoria: "combate", actionDomain: "PHYSICAL", actionType: "combatSkill",
  capabilities: ["OFFENSIVE", "COUNTERATTACK", "REACTION"], allowedResponses: ["DEFENSE", "DODGE", "COUNTERATTACK"],
  formula: "1d20 + 6", damageFormula: "1d12 + 4", damageSourceAttribute: "fuerza",
  resolutionResult: "damage", requiresTarget: true, requiresOpposition: true
});
const SHIELD_BLOCK = ability("Bloqueo con Escudo", "icons/svg/shield.svg", {
  categoria: "combate", actionDomain: "PHYSICAL", actionType: "defense", capabilities: ["DEFENSE", "REACTION"],
  formula: "1d20 + 5", resolutionResult: "defense", defenseType: "shield"
});
const POTION = {
  name: "Poción de vida", type: "objeto", img: "icons/svg/item-bag.svg",
  system: { tipoObjeto: "general", cantidad: 3, descripcion: "Objeto de prueba." }
};
const SWORD = {
  name: "Espada de prueba", type: "objeto", img: "icons/svg/sword.svg",
  system: { tipoObjeto: "arma", equipable: true, slot: "manoDer", danio: 4, descripcion: "Objeto de prueba." }
};

function character(name, img, { atributos, identidad, items }, maximums) {
  // Los máximos salen de las reglas del sistema: nivel, clase y atributos.
  const recursos = { nivel: 3, dharma: 3, doblones: 50 };
  const { hpMax: hp, mpMax: mp } = maximums({ atributos, identidad, recursos });
  return {
    name, img, type: "personaje",
    system: {
      vitales: { hp: { value: hp, max: hp }, mp: { value: mp, max: mp } },
      atributos, identidad, recursos
    },
    prototypeToken: { name, actorLink: true, disposition: 1, texture: { src: img } },
    items
  };
}

async function seed() {
  const { createCanonicalCompetencyItemData: competency } = await importSystem("scripts/competencies/competency-item-factory.js");
  const { calculateActorResourceMaximums: maximums } = await importSystem("scripts/actors/class-resource-calculator.js");
  const [mage, warrior] = await Actor.createDocuments([
    character("Lyra (Preview)", "icons/svg/mage-shield.svg", {
      atributos: { resistencia: 6, inteligencia: 6, aura: 6, voluntad: 4, destreza: 3, percepcion: 4, fuerza: 1, carisma: 2, suerte: 2 },
      identidad: { titulo: "Personaje de prueba", clase: "Mago", classId: "mago", raza: "Elfo", raceId: "elfo" },
      items: [FIRE_WALL, AURIC_DODGE, competency("magia"), competency("meditar"), competency("simbologia"), POTION]
    }, maximums),
    character("Bruno (Preview)", "icons/svg/combat.svg", {
      atributos: { resistencia: 6, inteligencia: 3, aura: 1, voluntad: 3, destreza: 4, percepcion: 3, fuerza: 6, carisma: 2, suerte: 2 },
      identidad: { titulo: "Personaje de prueba", clase: "Guerrero", classId: "guerrero", raza: "Humano", raceId: "humano" },
      items: [SWORD_CUT, SHIELD_BLOCK, competency("combate_con_armas"), competency("defensa_con_escudos"), competency("supervivencia"), SWORD, POTION]
    }, maximums)
  ]);

  // Los tokens nacen con la escena: agregarlos después, sin la escena dibujada, da errores en Foundry.
  const tokens = await Promise.all([mage, warrior].map((actor, index) => actor.getTokenDocument({ x: 800 + index * 300, y: 600 })));
  const scene = await Scene.create({
    name: "Preview", width: 2000, height: 1400, padding: 0, grid: { size: 100 }, tokenVision: false,
    tokens: tokens.map(token => token.toObject())
  });
  // Foundry 14 guarda el color en el nivel de la escena.
  await scene.levels?.contents[0]?.update({ "background.color": "#20252b" });
  await scene.activate();

  // El HUD usa el personaje asignado cuando no hay un token seleccionado.
  await game.user.update({ character: mage.id });
  const { writeActionHudActorConfig } = await importSystem("scripts/ui/hud/action-hud-storage.js");
  for (const actor of [mage, warrior]) {
    const slots = filter => actor.items.filter(filter).map(item => ({ kind: "item", itemId: item.id }));
    const isCompetency = item => item.type === "competencia" && item.system.categoria === "competencia";
    await writeActionHudActorConfig(game.user, actor.id, {
      activeBank: 0, theme: "auto",
      banks: [
        { slots: slots(item => item.type === "competencia" && !isCompetency(item)) },
        { slots: [...slots(isCompetency), ...["fuerza", "destreza", "aura"].map(attribute => ({ kind: "attribute", attribute }))] },
        { slots: ["prepare-turn", "burn-dharma", "end-turn"].map(utility => ({ kind: "utility", utility })) }
      ]
    });
  }
  return scene;
}

// ---------- Cartel ----------

const testCharacter = () => canvas.tokens?.controlled[0]?.actor ?? game.user.character ?? game.actors.contents[0];

async function showBanner() {
  const build = await fetch(new URL("dev-preview-build.json", import.meta.url), { cache: "no-store" }).then(response => response.json());
  const frame = document.createElement("div");
  frame.id = "mtrol-dev-preview";
  const bar = document.createElement("div");
  bar.append(`DEVELOPMENT PREVIEW · v1.4.5 · ${build.sha.slice(0, 7)}`);
  const button = (label, onclick) => {
    const element = Object.assign(document.createElement("button"), { type: "button", textContent: label });
    element.addEventListener("click", onclick);
    bar.append(element);
  };
  button("Hoja", () => testCharacter()?.sheet.render(true));
  button("Forja", () => openForge(testCharacter()?.items.find(item => item.type === "competencia" && item.system.formula)));
  button("HUD", () => game.settings.set("mtrol", "actionHudEnabled", !game.settings.get("mtrol", "actionHudEnabled")));
  frame.append(bar);
  document.body.append(frame);
}

// El tutorial inicial de Foundry taparía la pantalla en un mundo nuevo.
// No se usa `tour.complete()`: Foundry ofrecería el tour siguiente en cada carga.
Hooks.once("setup", async () => {
  const tour = game.tours.get("core.welcome");
  if (!tour) return;
  const progress = game.settings.get("core", "tourProgress");
  (progress.core ??= {}).welcome = tour.steps.length;
  const saved = game.settings.set("core", "tourProgress", progress);
  tour._reloadProgress();
  await saved;
});

Hooks.once("ready", async () => {
  await showBanner();
  if (game.user !== game.users.activeGM || game.actors.size) return;
  try {
    const scene = await seed();
    while (canvas.loading || !canvas.ready || canvas.scene !== scene) await new Promise(resolve => setTimeout(resolve, 200));
    ui.notifications.info("Datos de prueba de la Preview creados.");
  } catch (error) {
    console.error("MTROL Development Preview | No se pudieron crear los datos de prueba", error);
    ui.notifications.error("No se pudieron crear los datos de prueba. Mirá la consola.");
  }
});
