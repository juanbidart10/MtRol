import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";

const hooks = [];
globalThis.Hooks = { on: (name, callback) => hooks.push({ name, callback }) };
const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8");

const { buildMtrolCardMetadata } = await import("../scripts/ui/chat-card-assets.js");
const { describeModifierSources } = await import("../scripts/rolls/modifier-labels.js");
const model = await import("../scripts/ui/unified-roll-card-model.js");
const card = await import("../scripts/ui/unified-roll-card.js");
const renderer = await import("../scripts/ui/chat-roll-card-renderer.js");

/* ---------- DOM mínimo ---------- */
class El {
  constructor(tag) { Object.assign(this, { nodeType: 1, tagName: tag.toUpperCase(), className: "", dataset: {}, attrs: {}, children: [], listeners: {}, _text: "" }); }
  get classList() { const el = this; return { contains: c => el.className.split(" ").includes(c), add: (...c) => { el.className = [...new Set([...el.className.split(" ").filter(Boolean), ...c])].join(" "); } }; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(""); }
  set textContent(value) { this._text = String(value); this.children = []; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this._text = ""; this.children = nodes; }
  setAttribute(name, value) { this.attrs[name] = value; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  matches(selector) { return selector.startsWith(".") ? this.classList.contains(selector.slice(1)) : this.tagName === selector.toUpperCase(); }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}
const documentRef = { createElement: tag => new El(tag) };
const el = (tag, className, ...children) => Object.assign(new El(tag), { className, children });
const text = (tag, className, value) => Object.assign(new El(tag), { className, _text: value });

/* ---------- Mensajes ---------- */
const die = (faces, ...values) => ({ faces, results: values.map(value => typeof value === "object" ? value : { result: value, active: true }) });
const op = operator => ({ operator });
const num = number => ({ number, options: {} });
const roll = (total, ...terms) => ({ total, terms, evaluate() { throw new Error("la tarjeta no puede tirar"); } });
function build(data, rolls, flavors = [], message = {}) {
  return model.buildUnifiedCardModel(message, buildMtrolCardMetadata(data, rolls), rolls, flavors);
}
function render(message, flavors = ["Tirada"], ...extra) {
  const content = el("div", "message-content", el("div", "mtrol-chat-card",
    ...flavors.map(flavor => el("div", "dice-roll", text("div", "dice-flavor", flavor))), ...extra));
  const html = el("li", "chat-message", content);
  const changed = card.enhanceUnifiedChatCard(message, html, { documentRef });
  return { html, content, changed };
}
const shown = equation => equation.map(term => term.value);
function withGlobals(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => before ? Object.defineProperty(globalThis, key, before) : delete globalThis[key]);
  }
}
const IMG = "systems/mtrol/assets/skills/banners/ojo-de-ulghur.png";

/* ---------- Datos que se agregan al mensaje ---------- */
test("los metadatos nuevos son aditivos e idempotentes, y un mensaje sin ellos queda como antes", () => {
  const rolls = [roll(14, die(10, 7), op("+"), num(4))];
  const old = buildMtrolCardMetadata({ title: "Golpe", total: 14 }, rolls);
  for (const key of ["source", "modifierSources", "outcome"]) assert.equal(key in old, false);
  const data = buildMtrolCardMetadata({ title: "Golpe", total: 14, competenciaUuid: "Actor.a.Item.b", icon: IMG,
    modifierSources: [{ label: "Fuerza", value: 4 }, { label: "", value: 2 }, { label: "Nada", value: 0 }], outcome: { base: 11, extra: 3 } }, rolls);
  assert.deepEqual(data.source, { itemUuid: "Actor.a.Item.b", img: IMG });
  assert.deepEqual(data.modifierSources, [{ label: "Fuerza", value: 4 }]);
  assert.deepEqual(data.outcome, { base: 11, extra: 3, adjustments: [] });
  assert.deepEqual(buildMtrolCardMetadata(data, rolls), data);
});

test("lo que el motor sumó sin nombre se muestra como «Otros efectos» y no altera el total", () => {
  const data = buildMtrolCardMetadata({ total: 20, outcome: { base: 11, extra: 3, adjustments: [{ label: "Dharma", value: 1 }] } }, []);
  assert.deepEqual(data.outcome.adjustments, [{ label: "Dharma", value: 1 }, { label: "Otros efectos", value: 5 }]);
  assert.equal(data.total, 20);
});

test("los bonificadores toman el nombre de su referencia, con su signo", () => {
  const data = { atributos: { fuerza: 5, aura: 0 }, competencias: { magia: "(1d12 + 4)" }, armas: 7.5 };
  const labels = { "atributos.fuerza": "FUERZA", "competencias.magia": "MAGIA", armas: "ARMAS", "atributos.aura": "AURA" };
  assert.deepEqual(describeModifierSources("1d20 + @competencias.magia - @atributos.fuerza + @armas + @atributos.aura + 2", data, labels),
    [{ label: "Magia", value: 4 }, { label: "Fuerza", value: -5 }, { label: "Armas", value: 7.5 }]);
  assert.deepEqual(describeModifierSources("1d20 + (", data, labels), []);
  assert.deepEqual(describeModifierSources("@atributos.fuerza * 2", data, labels), []);
});

/* ---------- Cuenta ---------- */
test("la cuenta de la referencia: 7 + 4 + 2 + 1 = 14", () => {
  const result = build({ family: "spell", total: 14, outcome: { base: 14 }, modifierSources: [{ label: "Inteligencia", value: 4 }, { label: "Afinidad arcana", value: 2 }, { label: "Especialización", value: 1 }] },
    [roll(14, die(10, 7), op("+"), num(4), op("+"), num(2), op("+"), num(1))], ["Tirada"]);
  assert.deepEqual(shown(result.equation), [7, 4, 2, 1]);
  assert.deepEqual(result.bonuses.map(entry => [entry.label, entry.display]), [["Inteligencia", "+4"], ["Afinidad arcana", "+2"], ["Especialización", "+1"]]);
  assert.equal(result.total, 14);
});

test("la cuenta siempre cierra con el total: negativos, cero, sin bonificadores, decimales y cadena", () => {
  const cases = [
    [{ total: 9, outcome: { base: 9 } }, [roll(9, die(20, 11), op("-"), num(2))], [11, -2]],
    [{ total: 7, outcome: { base: 7 } }, [roll(7, die(10, 7), op("+"), num(0))], [7]],
    [{ total: 7, outcome: { base: 7 } }, [roll(7, die(10, 7))], [7]],
    [{ total: -2, outcome: { base: -2 } }, [roll(-2, die(4, 2), op("-"), num(4))], [2, -4]],
    [{ total: 45.5, state: "critical", outcome: { base: 17.5, extra: 24, adjustments: [{ label: "Dharma", value: 1 }, { label: "Preparación", value: 3 }] } },
      [roll(12.5, die(10, 1, 6), op("+"), num(8), op("+"), num(3.5)), roll(8, die(10, 8))], [6, 24, 8, 3.5, 1, 3]]
  ];
  for (const [data, rolls, expected] of cases) {
    const result = build(data, rolls, ["Tirada", "Cadena critica 1"]);
    assert.deepEqual(shown(result.equation), expected);
    assert.equal(result.equation.reduce((sum, term) => sum + term.value, 0), data.total);
  }
});

test("con muchos bonificadores la cuenta los agrupa sin perder el detalle", () => {
  const values = [10, 20, 30, 40, 12, -4, 20];
  const result = build({ total: 137, outcome: { base: 137 } },
    [roll(137, die(10, 9), ...values.flatMap(value => [op(value < 0 ? "-" : "+"), num(Math.abs(value))]))], ["Tirada"]);
  assert.equal(result.bonuses.length, 7);
  assert.ok(result.equation.length <= 6);
  assert.equal(result.equation.reduce((sum, term) => sum + term.value, 0), 137);
});

test("si los datos no cierran o hay pifia no se inventa una cuenta", () => {
  assert.equal(build({ total: 99 }, [roll(11, die(10, 7), op("+"), num(4))], ["Tirada"]).equation, null);
  assert.equal(build({ total: 12 }, []).equation, null);
  const fumble = build({ total: 0, state: "fumble", outcome: { base: 6, extra: 0 } }, [roll(6, die(12, 2), op("+"), num(4))], ["Tirada"]);
  assert.equal(fumble.equation, null);
  assert.equal(fumble.total, 0);
  assert.equal(fumble.emblem, "pifia");
});

test("una multiplicación no se descompone en sumandos falsos", () => {
  const result = build({ total: 14, outcome: { base: 14 } }, [roll(14, die(10, 7), op("*"), num(2))], ["Tirada"]);
  assert.deepEqual(shown(result.equation), [14]);
});

/* ---------- Dados ---------- */
test("todos los dados activos aparecen una vez con su origen; los descartados no", () => {
  const result = build({ total: 20, state: "critical", outcome: { base: 10, extra: 10 } }, [
    roll(10, die(10, 1, { result: 9, active: false }), op("+"), { roll: { terms: [die(8, 9)] } }),
    roll(5, die(10, 5)), roll(3, die(10, 3))
  ], ["Tirada", "Cadena critica 1", "Localización D10"]);
  assert.deepEqual(result.groups.map(group => [group.role, group.dice.map(entry => entry.value)]), [["main", [1, 9]], ["chain", [5]], ["location", [3]]]);
  const ids = result.groups.flatMap(group => group.dice.map(entry => entry.id));
  assert.equal(new Set(ids).size, ids.length);
});

test("daño e iniciativa numeran sus dados en dos tandas: cada uno conserva su lugar", () => {
  const batch = (index, flavor) => Object.assign(el("div", "mtrol-roll-block", el("div", "dice-roll", text("div", "dice-flavor", flavor))), { dataset: { mtrolRollIndex: String(index) } });
  const draw = (rolls, rollCard, ...batches) => {
    const content = el("div", "message-content", el("div", "mtrol-combat-card", ...batches));
    card.enhanceUnifiedChatCard({ id: rollCard.title, rolls, flags: { mtrol: { rollCard: buildMtrolCardMetadata(rollCard, rolls) } } }, el("li", "chat-message", content), { documentRef });
    return { dice: content.querySelector(".mtrol-ucard__dice").querySelectorAll(".mtrol-ucard__die").map(entry => entry.textContent),
      bonuses: content.querySelectorAll(".mtrol-ucard__bonus").map(entry => entry.textContent), equation: content.querySelector(".mtrol-ucard__equation").textContent, rows: content.querySelector(".mtrol-ucard__rows").textContent };
  };
  const damage = draw([roll(17, die(8, 4), op("+"), die(10, 8), op("+"), num(5)), roll(9, die(10, 9))],
    { title: "Cadenas infernales", family: "damage", total: 17, outcome: { base: 17 }, modifierSources: [{ label: "Fuerza", value: 5 }] }, batch(0, "Daño"), batch(0, "Tirada de Localización"));
  assert.deepEqual([damage.dice, damage.bonuses, damage.equation], [["4", "8"], ["Fuerza+5"], "12+5="]);
  assert.match(damage.rows, /Localización9/);
  const initiative = draw([roll(13, die(10, 9), op("+"), num(4)), roll(2, die(10, 2))],
    { title: "Iniciativa", family: "check", total: 15, outcome: { base: 13, adjustments: [{ label: "Dado secundario", value: 2 }] }, modifierSources: [{ label: "Destreza", value: 4 }] }, batch(0, "Iniciativa principal"), batch(0, "Iniciativa secundaria"));
  assert.deepEqual([initiative.dice, initiative.bonuses, initiative.equation], [["9", "2"], ["Destreza+4", "Dado secundario+2"], "9+4+2="]);
});

test("una habilidad llamada «Cadenas…» no es una cadena crítica", () => {
  const result = build({ title: "Cadenas infernales", total: 30, state: "critical", outcome: { base: 6, extra: 24 }, modifierSources: [{ label: "Fuerza", value: 5 }] },
    [roll(6, die(10, 1), op("+"), num(5)), roll(8, die(10, 8))], ["Cadenas infernales", "Cadena crítica de daño 1"]);
  assert.deepEqual(result.groups.map(group => [group.role, group.label]), [["main", "Tirada"], ["chain", "Cadena crítica 1"]]);
  assert.deepEqual(result.bonuses.map(entry => entry.label), ["Fuerza"]);
});

test("la categoría y su emblema sobreviven a la relectura del mensaje", () => {
  for (const [label, emblem] of [["Atributo", "atributo"], ["Iniciativa", "iniciativa"]]) {
    const stored = buildMtrolCardMetadata({ family: "check", categoryLabel: label, total: 7 }, []);
    const again = buildMtrolCardMetadata(stored, []);
    assert.equal(again.category, label);
    assert.equal(model.resolveCardEmblem(again), emblem);
  }
  assert.equal(buildMtrolCardMetadata({ category: "combate" }, []).category, buildMtrolCardMetadata({}, []).category, "la categoría del Item no es la de la tarjeta");
});

test("el dado de localización queda en el desglose y no entre los dados del daño", () => {
  const { content } = render({ id: "d", rolls: [roll(8, die(8, 8)), roll(5, die(10, 5))], flags: { mtrol: { rollCard: { title: "Tajo", family: "damage", total: 8, outcome: { base: 8 } } } } }, ["Daño", "Localización"]);
  assert.deepEqual(content.querySelector(".mtrol-ucard__dice").querySelectorAll(".mtrol-ucard__die").map(entry => entry.textContent), ["8"]);
  assert.match(content.querySelector(".mtrol-ucard__rows").textContent, /Localización5/);
});

/* ---------- Imagen ---------- */
test("sólo se usan imágenes del propio servidor o del S3 configurado", () => {
  const options = { base: "https://mesa.example/foundry/game", s3: { endpoint: { host: "s3.sa-east-1.amazonaws.com" } } };
  for (const src of [IMG, "worlds/w/a.webp", "https://mesa.example/foundry/a.png", "https://cubo.s3.sa-east-1.amazonaws.com/a.png"]) assert.equal(model.isUsableCardImage(src, options), true, src);
  for (const src of ["", null, "javascript:alert(1)", "data:image/png;base64,AAAA", "https://otro.example/a.png", "//otro.example/a.png", "https://s3.sa-east-1.amazonaws.com.otro.example/a.png", "a.webm", "icons/svg/item-bag.svg", "icons/svg/mystery-man.svg"]) assert.equal(model.isUsableCardImage(src, options), false, String(src));
});

test("la imagen sale de la habilidad: la actual si el usuario puede verla, la del momento si no", t => {
  const item = { img: "worlds/w/nueva.webp", testUserPermission: () => item.visible, visible: true };
  withGlobals(t, { game: { user: { isGM: false } }, fromUuidSync: uuid => uuid === "Actor.a.Item.b" ? item : null });
  const metadata = { title: "Golpe", source: { itemUuid: "Actor.a.Item.b", img: IMG } };
  assert.equal(model.resolveAbilityImage({}, metadata), "worlds/w/nueva.webp");
  item.visible = false;
  assert.equal(model.resolveAbilityImage({}, metadata), IMG);
  assert.equal(model.resolveAbilityImage({}, { ...metadata, source: { itemUuid: "borrado", img: IMG } }), IMG);
  assert.equal(model.resolveAbilityImage({}, { ...metadata, source: { itemUuid: "borrado", img: "" } }), null);
  globalThis.fromUuidSync = () => { throw new Error("uuid roto"); };
  assert.equal(model.resolveAbilityImage({}, metadata), IMG);
});

test("un mensaje anterior busca la habilidad por nombre exacto y no adivina si hay dos", t => {
  withGlobals(t, { game: { user: { isGM: true } } });
  const actor = { items: [{ name: "Tajo", img: IMG }, { name: "Doble", img: IMG }, { name: "Doble", img: "worlds/w/otra.webp" }] };
  assert.equal(model.resolveAbilityImage({ speakerActor: actor }, { title: "Tajo" }), IMG);
  assert.equal(model.resolveAbilityImage({ speakerActor: actor }, { title: "Doble" }), null);
  assert.equal(model.resolveAbilityImage({ speakerActor: null }, { title: "Tajo" }), null);
});

test("si la imagen falla, la tarjeta muestra el emblema", t => {
  withGlobals(t, { game: { user: { isGM: true } } });
  const { content } = render({ id: "i", rolls: [roll(7, die(10, 7))], flags: { mtrol: { rollCard: { title: "Muro", family: "spell", total: 7, source: { itemUuid: "x", img: IMG } } } } });
  const portrait = content.querySelector(".mtrol-ucard__portrait");
  const image = portrait.querySelector("img");
  assert.equal(image.src, IMG);
  image.listeners.error();
  assert.equal(portrait.querySelector("img"), null);
  assert.equal(portrait.querySelector(".mtrol-ucard__emblem").dataset.emblem, "magia");
});

/* ---------- Tarjeta ---------- */
const plain = (id = "m") => ({ id, rolls: [roll(11, die(10, 7), op("+"), num(4))], flags: { mtrol: { rollCard: { title: "<img src=x onerror=1>", family: "attack", categoryLabel: "Ataque", formula: "1d10 + 4", total: 11, outcome: { base: 11 } } } } });

test("dibujar no tira, no escribe y no toca el mensaje", () => {
  const message = { ...plain(), update() { throw new Error("no debe escribir"); }, setFlag() { throw new Error("no debe escribir"); } };
  const before = JSON.stringify(message);
  const { content, changed, html } = render(message);
  assert.equal(changed, true);
  assert.equal(JSON.stringify(message), before);
  assert.equal(content.querySelector(".mtrol-ucard__total").textContent, "11");
  assert.equal(content.querySelector(".mtrol-ucard__title").textContent, "<img src=x onerror=1>", "el nombre entra como texto");
  assert.equal(html.querySelectorAll("img").length, 0);
  assert.equal(content.textContent.includes("Tirada Final"), false);
});

test("volver a dibujar no duplica la tarjeta", () => {
  const message = plain("dos");
  const { html, content } = render(message);
  assert.equal(card.enhanceUnifiedChatCard(message, html, { documentRef }), false);
  assert.equal(content.querySelectorAll(".mtrol-ucard").length, 1);
});

test("«Ver tirada» es un details nativo y recuerda si estaba abierto", () => {
  const message = plain("abierto");
  const details = render(message).content.querySelector("details");
  assert.equal(details.open, false);
  assert.equal(details.children[0].tagName, "SUMMARY");
  assert.equal(details.children[0].textContent, "Ver tirada");
  details.open = true; details.listeners.toggle();
  assert.equal(render(message).content.querySelector("details").open, true);
  assert.equal(render(plain("otro")).content.querySelector("details").open, false);
  details.children[0].listeners.click(); // el clic que cierra llega antes de que cambie «open»
  assert.equal(render(message).content.querySelector("details").open, false, "redibujado entre el clic y «toggle»");
  details.open = false; details.listeners.toggle();
  assert.equal(render(message).content.querySelector("details").open, false);
});

test("una oposición con desempate conserva sus botones en los dos diseños", t => {
  const message = { id: "o", rolls: [roll(4, die(10, 4))], flags: { mtrol: { presentationType: "opposition-damage-pending" } } };
  const button = text("button", "", "LANZAR DAÑO");
  const unified = render(message, ["Desempate"], button);
  assert.equal(unified.content.querySelector("button"), button);
  assert.equal(unified.content.querySelector(".mtrol-ucard"), null);
  assert.equal(unified.html.classList.contains("mtrol-chat-v11"), true);
  withGlobals(t, { game: { settings: { get: () => "legacy" } }, document: documentRef });
  const html = el("li", "chat-message", el("div", "message-content", el("div", "mtrol-chat-card", button)));
  assert.equal(card.enhanceMtrolChatCard(message, html), false);
  assert.equal(html.querySelector("button"), button);
});

test("las tarjetas de texto sólo cambian de vestido y los mensajes ajenos no se tocan", () => {
  for (const className of ["mtrol-chat-card", "mtrol-trade-chat"]) {
    const body = text("div", className, "Intercambio completado");
    const html = el("li", "chat-message", el("div", "message-content", body));
    card.enhanceUnifiedChatCard({ id: "t" }, html, { documentRef });
    assert.equal(html.classList.contains("mtrol-chat-v11"), true);
    assert.equal(html.querySelector(`.${className}`), body);
  }
  const other = el("li", "chat-message", el("div", "message-content", text("p", "", "hola")));
  assert.equal(card.enhanceUnifiedChatCard({ id: "x", rolls: [roll(3, die(6, 3))] }, other, { documentRef }), false);
  assert.equal(other.className, "chat-message");
});

test("un mensaje histórico sin metadatos se dibuja con su propio total", () => {
  const { content } = render({ id: "h", rolls: [roll(11, die(10, 7), op("+"), num(4))] }, ["Fuego fatuo"]);
  assert.equal(content.querySelector(".mtrol-ucard__total").textContent, "11");
  assert.equal(content.querySelector(".mtrol-ucard__title").textContent, "Fuego fatuo");
});

test("el daño recibido del objetivo sólo lo ven el GM y su dueño", t => {
  const message = plain("r");
  message.flags.mtrol.rollCard.received = { targetActorUuid: "Actor.x", initial: 11, armorName: "Casco", absorbed: 4, passiveReduction: 0, hpLoss: 7 };
  withGlobals(t, { game: { user: { isGM: false }, actors: { get: () => null } }, fromUuidSync: () => ({ isOwner: false }) });
  assert.doesNotMatch(render(message).content.textContent, /Casco/);
  globalThis.game.user.isGM = true;
  assert.match(render(message).content.textContent, /Casco/);
});

/* ---------- Registro ---------- */
test("un solo enganche, que respeta las tiradas ciegas y privadas", () => {
  const calls = [];
  renderer.registerMtrolPremiumRollCards((...args) => calls.push(args));
  renderer.registerMtrolPremiumRollCards((...args) => calls.push(args));
  const mine = hooks.filter(hook => hook.name === "renderChatMessage");
  assert.equal(mine.length, 1);
  mine[0].callback({ isContentVisible: false }, {});
  assert.equal(calls.length, 0);
  mine[0].callback({ isContentVisible: true }, {});
  mine[0].callback({}, {});
  assert.equal(calls.length, 2);
});

test("el ajuste del mundo permite volver al diseño anterior", async t => {
  const settings = {};
  withGlobals(t, { game: { settings: { register: (scope, key, data) => { settings[`${scope}.${key}`] = data; } } } });
  card.registerChatCardDesignSetting();
  const setting = settings["mtrol.chatCardDesign"];
  assert.deepEqual([setting.scope, setting.default, Object.keys(setting.choices), setting.requiresReload], ["world", "unified", ["unified", "legacy"], true]);
  for (const lang of ["es", "en"]) {
    const entries = JSON.parse(await read(`lang/${lang}.json`));
    for (const key of [setting.name, setting.hint, ...Object.values(setting.choices)]) {
      assert.ok(entries[key] ?? key.split(".").reduce((node, part) => node?.[part], entries), `${lang}: ${key}`);
    }
  }
});

/* ---------- Recursos ---------- */
test("todo el arte que pide el CSS está en el paquete y es liviano", async () => {
  const css = await read("styles/combat/unified-card.css");
  assert.match(await read("styles/mtrol.css"), /combat\/unified-card\.css/);
  const used = new Set([...css.matchAll(/cards-v11\/([\w-]+\.webp)/g)].map(match => match[1]));
  const files = await readdir(new URL("assets/ui/chat/cards-v11/", root));
  assert.deepEqual([...used].sort(), files.sort());
  let total = 0;
  for (const file of files) total += (await stat(new URL(`assets/ui/chat/cards-v11/${file}`, root))).size;
  assert.ok(total < 300_000, `${total} bytes`);
  assert.doesNotMatch(css, /https?:|!important/);
});

test("el D8 usa el octaedro de Foundry mientras el recurso entregado dibuje un D10", () => {
  const { content } = render({ id: "d8", rolls: [roll(13, die(8, 8), op("+"), die(10, 5))], flags: { mtrol: { rollCard: { title: "Tajo", total: 13 } } } });
  const [d8, d10] = content.querySelector(".mtrol-ucard__dice").querySelectorAll(".mtrol-ucard__die");
  assert.match(d8.attrs.style, /icons\/svg\/d8-grey\.svg/);
  assert.equal(d10.attrs.style, undefined);
});

/* ---------- Recuperación de HP y MP ---------- */
const { buildRecoveryBlock, addRecoveryBar } = await import("../scripts/ui/recovery-block.js");

test("el bloque de recuperación dice recurso, cantidad y valores, y no inventa lo que falta", () => {
  const mp = buildRecoveryBlock({ resource: "mp", restored: 12, before: 24, after: 36, max: 50 });
  assert.match(mp, /data-resource="mp" data-before="24" data-after="36" data-max="50"/);
  assert.match(mp, /<strong>\+12 MP<\/strong>/);
  assert.match(mp, /24 \/ 50 → 36 \/ 50/);
  const unknown = buildRecoveryBlock({ resource: "hp", restored: 5, max: 50 });
  assert.match(unknown, /\+5 HP/);
  assert.doesNotMatch(unknown, /data-before|NaN|undefined|→/);
  assert.match(buildRecoveryBlock({ resource: "hp", restored: 0 }), /data-empty="true"/);
  assert.doesNotMatch(buildRecoveryBlock({ resource: "<b>", restored: "<i>", before: "<u>", after: 1, max: 2 }), /<b>|<i>|<u>/);
});

test("la barra de recuperación se dibuja una sola vez y sólo con números válidos", () => {
  const block = Object.assign(el("div", "mtrol-recovery"), { dataset: { before: "24", after: "36", max: "50" } });
  const empty = el("div", "mtrol-recovery");
  const { content } = render({ id: "r", rolls: [], flags: {} }, [], block, empty);
  addRecoveryBar(content, documentRef);
  const bars = content.querySelectorAll(".mtrol-recovery__bar");
  assert.equal(bars.length, 1);
  assert.equal(bars[0].attrs.style, "--from: 48.0%; --to: 72.0%");
});

test("azul para MP; los botones de daño conservan acción y texto", async () => {
  const css = await read("styles/combat/consumable-card.css");
  assert.match(css, /\[data-resource="mp"\] \{ --recovery: #79c4ff/);
  const button = Object.assign(text("button", "", "LANZAR DAÑO"), { dataset: { action: "mtrol-resolved-damage", pendingActionId: "p" } });
  const { html, content } = render({ id: "o", rolls: [], flags: { mtrol: { presentationType: "opposition-resolution" } } }, [], button);
  assert.ok(html.classList.contains("mtrol-chat-v11"));
  assert.equal(content.querySelector("button"), button);
  assert.deepEqual([button.textContent, button.dataset.action, button.dataset.pendingActionId], ["LANZAR DAÑO", "mtrol-resolved-damage", "p"]);
});

test("la tirada de atributo nombra su valor con el atributo; un ataque sin referencias sigue diciendo «Modificador»", () => {
  const rolls = [roll(13, die(10, 10), op("+"), num(3))];
  assert.equal(build({ family: "check", categoryLabel: "Atributo", title: "Percepción", total: 13 }, rolls).bonuses[0].label, "Percepción");
  assert.equal(build({ family: "attack", title: "Tajo", total: 13 }, rolls).bonuses[0].label, "Modificador");
});
