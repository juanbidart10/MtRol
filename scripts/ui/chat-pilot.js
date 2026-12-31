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

// La igualdad sólo se imprime si los términos visibles explican exactamente el
// valor publicado. Esta comprobación nunca escribe en el Roll ni decide su total.
export function displayEquation(rolls, data) {
  if (!Number.isFinite(data.total) || data.state === "fumble" || data.received ||
      data.attributeAdjustments?.length || data.dharma?.used || data.orbBonus || data.orbPassiveBonus) return null;
  const parts = [];
  for (const roll of rolls) {
    let sign = 1;
    if (!roll.terms?.length) return null;
    for (const term of roll.terms) {
      if (term.operator) {
        if (!["+", "-"].includes(term.operator)) return null;
        sign = term.operator === "-" ? -1 : 1;
        continue;
      }
      if (term.roll || term.modifiers?.length) return null;
      if (term.faces && Array.isArray(term.results)) {
        for (const die of term.results) {
          if (die.active === false || die.discarded) continue;
          if (!Number.isFinite(die.result) || die.count != null) return null;
          parts.push({ die: true, value: sign * die.result });
        }
      } else if (Number.isFinite(term.number)) {
        parts.push({ die: false, value: sign * term.number });
      } else return null;
      sign = 1;
    }
  }
  return parts.length >= 2 && parts.length <= 6 &&
    parts.reduce((n, part) => n + part.value, 0) === data.total ? parts : null;
}

function installBreakdown(card, data, rolls) {
  const doc = card.ownerDocument;
  const dice = card.querySelector(".mtrol-roll-card__dice");
  const nodes = [...dice.querySelectorAll("[data-mtrol-result-id]")];
  const total = card.querySelector(".mtrol-roll-card__result");
  total.setAttribute("aria-label", "Resultado");
  if (!nodes.length) { dice.hidden = true; return; }

  const toggle = doc.createElement("button");
  toggle.type = "button";
  toggle.className = "mt01-toggle";
  toggle.setAttribute("aria-expanded", "false");
  const faces = new Map();
  const rows = new Map();
  const details = doc.createElement("section");
  details.className = "mt01-details";
  details.hidden = true;
  details.setAttribute("aria-label", "Desglose de la tirada");
  for (const node of nodes) {
    const { mtrolFaces: face, mtrolRollIndex, chainDepth } = node.dataset;
    faces.set(face, (faces.get(face) ?? 0) + 1);
    const index = Number(mtrolRollIndex);
    if (!rows.has(index)) {
      const row = doc.createElement("div");
      const name = chainDepth ? "Cadena crítica " + chainDepth : index ? "Tirada " + (index + 1) : "Tirada inicial";
      row.append(label(doc, "mt01-step", name));
      rows.set(index, row);
    }
    const row = rows.get(index);
    if (row.lastElementChild.dataset.faces !== face) {
      const list = doc.createElement("ol");
      list.className = "dice-rolls mt01-values";
      list.dataset.faces = face;
      list.setAttribute("aria-label", "D" + face);
      row.append(list);
    }
    row.lastElementChild.append(node);
  }
  if (faces.size > 1) {
    for (const row of rows.values()) {
      row.classList.add("mt01-mixed");
      for (const list of row.querySelectorAll(".mt01-values")) {
        list.before(label(doc, "mt01-face", "d" + list.dataset.faces));
      }
    }
  }
  for (const i of [...rows.keys()].sort((a,b) => a-b)) details.append(rows.get(i));
  toggle.append(label(doc, "mt01-caption", "Dados"));
  for (const [face, count] of faces) {
    const tile = label(doc, "mt01-die", (count > 1 ? count : "") + "d" + face);
    tile.dataset.faces = face;
    toggle.append(tile);
  }
  const hint = label(doc, "mt01-hint", "Ver tirada ▾");
  toggle.append(hint);
  toggle.addEventListener("click", event => {
    event.stopPropagation();
    details.hidden = !details.hidden;
    toggle.setAttribute("aria-expanded", String(!details.hidden));
    hint.textContent = details.hidden ? "Ver tirada ▾" : "Ocultar ▴";
  });
  dice.replaceChildren(toggle);
  total.before(details);
  const parts = displayEquation(rolls, data);
  if (parts) {
    const equation = label(doc, "mt01-equation", "");
    parts.forEach(({die, value}, index) => {
      const sign = value < 0 ? "− " : index ? "+ " : "";
      const term = label(doc, "mt01-term", sign);
      term.append(label(doc, die ? "mt01-natural" : "mt01-add", String(Math.abs(value))));
      equation.append(term);
    });
    equation.append(label(doc, "mt01-equals", "="));
    total.prepend(equation);
  }
}

export function decorateRoll(card, data, modifiers, visibleImage, rolls) {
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
  installBreakdown(card, data, rolls);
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
