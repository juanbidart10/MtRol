// Exclusivamente DOM del mensaje visible. Nunca consultar el inventario ni los UUID.
const art = "systems/mtrol/assets/ui/hoja/";
const attributes = new Set(["fuerza","aura","voluntad","percepcion","destreza","resistencia","inteligencia","carisma","suerte"]);
const normalized = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

function visualKind(data) {
  const category = normalized(data.category);
  if (category === "atributo") return "attribute";
  if (category === "competencia") return "skill";
  if (["iniciativa", "dano localizado", "dano autorizado", "oposicion resuelta"].includes(category)) return null;
  return ["attack","spell","defense","damagePhysical"].includes(data.family) ? data.family : null;
}

function label(doc, cls, text) {
  const el = doc.createElement("span");
  el.className = cls;
  el.textContent = text;
  return el;
}

export function decorateRoll(card, data, modifiers, visibleImage) {
  const kind = visualKind(data);
  if (!kind || !card.ownerDocument?.defaultView || card.dataset.mt01) return;
  const doc = card.ownerDocument;
  const heading = card.querySelector(".mtrol-roll-card__header");
  const title = normalized(data.title);
  const portrait = label(doc, "mt01-portrait", "");
  const icon = doc.createElement("img");
  icon.alt = "";
  const fallback = art + "iconos/mt-ico-dado.webp";
  const defaultIcon = kind === "attribute" && attributes.has(title)
    ? art + "atributos/mt-attr-" + title + ".webp"
    : art + "iconos/mt-ico-" + ({spell:"llama", attack:"llama-combate", skill:"competencias"}[kind] ?? "dado") + ".webp";
  if (visibleImage) card.dataset.mt01Art = "skill";
  icon.addEventListener("error", () => {
    delete card.dataset.mt01Art;
    icon.src = fallback;
  }, { once: true });
  icon.src = visibleImage || defaultIcon;
  portrait.append(icon);
  const state = {critical:"Crítico", fumble:"Pifia"}[card.dataset.mtrolState];
  const type = [data.category, state].filter(Boolean).join(" · ");
  heading.prepend(label(doc, "mt01-category", type));
  const grid = card.querySelector(".mtrol-roll-card__modifier-grid");
  if (modifiers.length) {
    grid.prepend(label(doc, "mt01-caption", "Bonificadores"));
    for (const slot of grid.querySelectorAll('[data-mtrol-modifier-count="1"]')) {
      const description = slot.title;
      const name = description?.includes(": ") ? description.slice(0, description.lastIndexOf(": ")) : "Modificador";
      slot.prepend(label(doc, "mt01-mod", name));
    }
  } else grid.hidden = true;
  card.querySelector(".mtrol-roll-card__result").prepend(label(doc,"mt01-caption","Total"));
  card.prepend(portrait);
  card.dataset.mt01 = kind;
}

// Las cards interactivas no deben atravesar replaceChildren del renderer de dados.
export function decoratePanel(content, flags) {
  const trade = flags?.trade && content.querySelector(".mtrol-trade-chat");
  const opposed = ["opposition-pending","opposition-resolution"].includes(flags?.presentationType)
    && content.querySelector(".mtrol-chat-card");
  const panel = trade || opposed;
  if (!panel) return false;
  panel.dataset.mt01 = trade ? "trade" : "opposition";
  if (opposed) {
    const heading = panel.querySelector("h2");
    const waiting = /·\s*(Esperando|Resolviendo|Lanzando)/i.test(heading?.textContent ?? "");
    panel.classList.toggle("mt01-waiting", waiting);
    heading?.setAttribute("role", "status");
  }
  return true;
}
