// Tarjeta unificada del chat (v11). Dibuja el modelo; los datos, permisos y reglas son los del mensaje.
import {
  describeDharmaTrace, describeReceivedDamage, enhanceMtrolChatRollCard, findRollDisplayNodes, getMessageContent,
  getMessageRolls, getRollFlavor, getRootElement, getStoredMetadata, inferHistoricalMetadata, isMtrolMessageContent, markPremiumMessage
} from "./chat-roll-card-renderer.js";
import { buildMtrolCardMetadata } from "./chat-card-assets.js";
import { isMtrolDestinyCardContent } from "./destiny-chat-card.js";
import { addRecoveryBar } from "./recovery-block.js";
import { buildUnifiedCardModel } from "./unified-roll-card-model.js";

export const CHAT_CARD_DESIGN_SETTING = "chatCardDesign";
const FACES_WITH_ART = Object.freeze([4, 6, 8, 10, 12, 20]);
// El D8 entregado dibuja un D10: se usa el octaedro que trae Foundry hasta tener el arte corregido.
const D8_ART = "icons/svg/d8-grey.svg";
const TEXT_CARD_SELECTORS = [".mtrol-chat-card", ".mtrol-trade-chat"];

/** Desgloses abiertos en este cliente: un mensaje que se vuelve a dibujar conserva el suyo. */
const openBreakdowns = new Set();

function node(documentRef, tag, className, { text, title, label, hidden, data } = {}, ...children) {
  const element = documentRef.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = String(text);
  if (title) element.setAttribute("title", title);
  if (label) element.setAttribute("aria-label", label);
  if (hidden) element.setAttribute("aria-hidden", "true");
  Object.assign(element.dataset, data);
  if (children.length) element.append(...children.filter(Boolean));
  return element;
}

function createEmblem(d, emblem) {
  return node(d, "span", "mtrol-ucard__emblem", { hidden: true, data: { emblem } });
}

function createPortrait(d, card, model) {
  const portrait = node(d, "div", "mtrol-ucard__portrait");
  const showEmblem = () => {
    card.dataset.portrait = "emblem";
    portrait.replaceChildren(createEmblem(d, model.emblem));
  };
  if (!model.image) { showEmblem(); return portrait; }
  card.dataset.portrait = "image";
  const image = node(d, "img", "mtrol-ucard__image");
  image.alt = "";
  image.addEventListener?.("error", showEmblem, { once: true });
  image.src = model.image;
  portrait.append(image, node(d, "span", "mtrol-ucard__medal", { hidden: true }, createEmblem(d, model.emblem)));
  return portrait;
}

function describeDie(die, group) {
  const origin = group.role === "main" ? "" : `, ${group.label.toLocaleLowerCase("es")}`;
  const mark = die.mark === "critical" ? ", crítico" : die.mark === "fumble" ? ", pifia" : "";
  return die.dharma ? describeDharmaTrace(die.dharma) : `D${die.faces}, resultado ${die.value}${mark}${origin}`;
}

function createDie(d, die, group) {
  const description = describeDie(die, group);
  const item = node(d, "li", "mtrol-ucard__die", {
    title: description, label: description,
    data: {
      faces: FACES_WITH_ART.includes(die.faces) ? String(die.faces) : "other", resultId: die.id, role: group.role,
      ...(die.mark ? { mark: die.mark } : {}), ...(die.dharma ? { dharma: "true" } : {})
    }
  }, node(d, "span", "", { text: die.value }));
  if (die.faces === 8) item.setAttribute("style", `--die-art: url("${new URL(D8_ART, d.baseURI ?? "http://localhost/").href}")`);
  return item;
}

function createDicePanel(d, model) {
  const rolled = model.groups.filter(group => group.role !== "location" && group.dice.length);
  const counts = new Map();
  for (const die of rolled.flatMap(group => group.dice)) counts.set(die.faces, (counts.get(die.faces) ?? 0) + 1);
  const names = [...counts].map(([faces, count]) => `${count > 1 ? count : ""}D${faces}`).join(" · ");
  const list = node(d, "ol", "mtrol-ucard__dice-list", {}, ...rolled.flatMap(group => group.dice.map(die => createDie(d, die, group))));
  const total = rolled.reduce((sum, group) => sum + group.dice.length, 0);
  list.dataset.density = total > 6 ? "dense" : total > 1 ? "several" : "single";
  return node(d, "section", "mtrol-ucard__panel mtrol-ucard__dice", { label: "Dados" },
    node(d, "h3", "mtrol-ucard__panel-title", { text: "Dados" }),
    total ? list : node(d, "p", "mtrol-ucard__empty", { text: "Sin dados" }),
    total ? node(d, "p", "mtrol-ucard__dice-names", { text: names }) : null);
}

function createBonusList(d, bonuses) {
  return node(d, "ul", "mtrol-ucard__bonuses", {}, ...bonuses.map(bonus =>
    node(d, "li", "mtrol-ucard__bonus", { title: bonus.detail },
      node(d, "span", "mtrol-ucard__bonus-label", { text: bonus.label }),
      node(d, "span", "mtrol-ucard__bonus-value", { text: bonus.display }))));
}

function createBonusPanel(d, model) {
  return node(d, "section", "mtrol-ucard__panel mtrol-ucard__bonus-panel", { label: "Bonificadores" },
    node(d, "h3", "mtrol-ucard__panel-title", { text: "Bonificadores" }),
    model.bonuses.length ? createBonusList(d, model.bonuses) : node(d, "p", "mtrol-ucard__empty", { text: "Sin bonificadores" }));
}

function createEquation(d, equation) {
  // Cada signo viaja con su número: si la cuenta ocupa dos renglones, nunca se separan.
  const sign = text => node(d, "span", "mtrol-ucard__sign", { text });
  const steps = equation.map((term, index) => node(d, "span", "mtrol-ucard__step", {},
    index || term.value < 0 ? sign(term.value < 0 ? "−" : "+") : null,
    node(d, "span", "mtrol-ucard__term", { text: Math.abs(term.value), title: term.label, data: { kind: term.kind } }),
    index === equation.length - 1 ? sign("=") : null));
  const size = equation.reduce((length, term) => length + String(Math.abs(term.value)).length + 1, 0);
  return node(d, "div", "mtrol-ucard__equation", { data: { size: size > 11 ? "long" : size > 7 ? "medium" : "short" } }, ...steps);
}

function createTotalStrip(d, model, received) {
  const value = String(model.total ?? "—");
  const label = `Resultado final: ${value}${received ? `. ${received}` : ""}`;
  return node(d, "section", "mtrol-ucard__strip", {},
    model.equation ? createEquation(d, model.equation)
      : node(d, "div", "mtrol-ucard__equation", { text: model.state === "fumble" ? "Pifia" : "Total" }),
    node(d, "output", "mtrol-ucard__total", { text: value, label, title: received, data: { length: value.length > 3 ? "long" : "short" } }));
}

function createBreakdown(d, model, messageId, received) {
  const rows = [];
  const row = (name, ...content) => rows.push(node(d, "div", "mtrol-ucard__row", {},
    node(d, "dt", "", { text: name }), node(d, "dd", "", {}, ...content)));
  const text = value => node(d, "span", "", { text: value });

  if (model.formula) row("Fórmula", text(model.formula));
  for (const group of model.groups.filter(entry => entry.dice.length)) {
    row(group.label, node(d, "ol", "mtrol-ucard__dice-list", { data: { density: "dense" } }, ...group.dice.map(die => createDie(d, die, group))));
  }
  for (const die of model.groups.flatMap(group => group.dice).filter(entry => entry.dharma)) row("Dharma", text(describeDharmaTrace(die.dharma)));
  if (model.extra) row("Suma de la cadena", text(`+${model.extra}`));
  for (const bonus of model.bonuses) row(bonus.label, text(bonus.detail.startsWith(`${bonus.label}: `) ? bonus.display : bonus.detail));
  row("Resultado", node(d, "strong", "", { text: model.total ?? "—" }));
  if (received) row("Daño en el objetivo", text(received));

  const summary = node(d, "summary", "mtrol-ucard__toggle", { text: "Ver tirada" });
  const details = node(d, "details", "mtrol-ucard__details", {}, summary,
    node(d, "dl", "mtrol-ucard__rows", {}, ...rows));
  details.open = openBreakdowns.has(messageId);
  const remember = open => { if (open) openBreakdowns.add(messageId); else openBreakdowns.delete(messageId); };
  // «toggle» llega un instante después del clic: si el mensaje se redibuja en el medio, vale el clic.
  summary.addEventListener?.("click", () => remember(!details.open));
  details.addEventListener?.("toggle", () => { if (details.isConnected !== false) remember(details.open); });
  return details;
}

export function createUnifiedCard(d, model, { messageId = "", received = null } = {}) {
  const card = node(d, "article", "mtrol-ucard", {
    data: { mtrolCard: "v11", family: model.family, state: model.state }
  });
  const chips = [model.category, model.state === "critical" ? "Crítico" : model.state === "fumble" ? "Pifia" : null]
    .filter(Boolean).map(text => node(d, "span", "mtrol-ucard__chip", { text }));
  const header = node(d, "header", "mtrol-ucard__header", {},
    model.overline ? node(d, "p", "mtrol-ucard__overline", { text: model.overline }) : null,
    node(d, "h2", "mtrol-ucard__title", { text: model.title }),
    node(d, "div", "mtrol-ucard__chips", {}, ...chips,
      model.dharma ? node(d, "span", "mtrol-ucard__chip", { text: `Dharma ${model.dharma.used}`, title: `Dharma utilizado: ${model.dharma.used}` }) : null));
  card.append(
    createPortrait(d, card, model), header,
    node(d, "div", "mtrol-ucard__panels", {}, createDicePanel(d, model),
      node(d, "span", "mtrol-ucard__plus", { text: "+", hidden: true }), createBonusPanel(d, model)),
    createTotalStrip(d, model, received),
    createBreakdown(d, model, messageId, received)
  );
  return card;
}

/** Los mensajes con botones o de oposición conservan su contenido: sólo cambian de vestido. */
function keepsOwnContent(message, content) {
  const type = message?.flags?.mtrol?.presentationType ?? "";
  return String(type).startsWith("opposition-") || Boolean(content.querySelector?.("button"));
}

function dressTextCard(root, content, documentRef) {
  if (!TEXT_CARD_SELECTORS.some(selector => content.querySelector?.(selector))) return false;
  addRecoveryBar(content, documentRef);
  markPremiumMessage(root);
  root.classList?.add("mtrol-chat-v11");
  return true;
}

export function enhanceUnifiedChatCard(message, html, { documentRef = globalThis.document } = {}) {
  const root = getRootElement(html);
  const content = getMessageContent(root);
  if (!root || !content || !documentRef) return false;
  if (isMtrolDestinyCardContent(content)) { markPremiumMessage(root); return false; }
  if (content.querySelector?.(".mtrol-ucard")) return false;
  if (keepsOwnContent(message, content)) return dressTextCard(root, content, documentRef);

  const rolls = getMessageRolls(message);
  const stored = getStoredMetadata(message);
  if (!stored && (!rolls.length || !isMtrolMessageContent(content))) return dressTextCard(root, content, documentRef);

  const metadata = stored ? buildMtrolCardMetadata(stored, rolls) : inferHistoricalMetadata(content, rolls);
  // Daño e iniciativa arman sus dados en dos tandas y las dos numeran desde cero: ahí vale el orden.
  const rollNodes = findRollDisplayNodes(content), flavors = [];
  const indexes = rollNodes.map((rollNode, order) => Number(rollNode.dataset?.mtrolRollIndex ?? order));
  const numbered = new Set(indexes).size === indexes.length;
  for (const [order, rollNode] of rollNodes.entries()) flavors[numbered ? indexes[order] : order] = getRollFlavor(rollNode);
  const model = buildUnifiedCardModel(message, metadata, rolls, flavors);
  content.replaceChildren(createUnifiedCard(documentRef, model, {
    messageId: String(message?.id ?? ""), received: describeReceivedDamage(metadata.received)
  }));
  markPremiumMessage(root);
  root.classList?.add("mtrol-chat-v11");
  return true;
}

/** «anterior» vuelve a las cartas verticales v10 sin reinstalar el sistema. */
export function registerChatCardDesignSetting() {
  game.settings.register("mtrol", CHAT_CARD_DESIGN_SETTING, {
    name: "MTROL.ChatCards.SettingName",
    hint: "MTROL.ChatCards.SettingHint",
    scope: "world", config: true, type: String, default: "unified",
    choices: { unified: "MTROL.ChatCards.Unified", legacy: "MTROL.ChatCards.Legacy" }, requiresReload: true
  });
}

export function enhanceMtrolChatCard(message, html) {
  let design = "unified";
  try { design = game.settings.get("mtrol", CHAT_CARD_DESIGN_SETTING); } catch { /* ajuste todavía sin registrar */ }
  if (design !== "legacy") return enhanceUnifiedChatCard(message, html);
  // La carta anterior reemplaza el contenido: una oposición con desempate perdía ahí sus botones.
  const content = getMessageContent(getRootElement(html));
  return content && keepsOwnContent(message, content) ? false : enhanceMtrolChatRollCard(message, html);
}
