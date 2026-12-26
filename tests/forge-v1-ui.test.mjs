// FORGE-01 · V1 — Interfaz negro y dorado (contrato R5 §21 y §25.4).
// Plantilla, estilos, recursos y proyección pura. La pantalla no se activa.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = path => readFile(new URL(path, root), "utf8").catch(() => "");
globalThis.foundry = { utils: { duplicate: structuredClone, deepClone: structuredClone } };
globalThis.game = { user: { isGM: true }, system: { id: "mtrol" } };

const viewModel = await import("../scripts/sheets/items/competencia-forge-view-model.js").catch(error => {
  if (error.code === "ERR_MODULE_NOT_FOUND") return {};
  throw error;
});
const legacy = await read("templates/items/competencia-sheet.html");
const template = await read("templates/items/competencia-forge.html");
const css = await read("styles/sheets/competencia-forge.css");

function item(system = {}, extra = {}) {
  const source = {
    nivel: 1, categoria: "hechizo", actionDomain: "MAGICAL", responseDomain: null, capabilities: ["OFFENSIVE", "COUNTERATTACK"],
    allowedResponses: ["DEFENSE"], formula: "2d10 + 1d12 + 5", damageFormula: "2d8 + 3", resolutionResult: "damage",
    requiresOpposition: true, banner: "banner.png", descripcion: "", fx: { autocast: "", duracion: 5000, escala: 1 }, ...system
  };
  return { type: "competencia", name: "Muro de Fuego", img: "icono.png", parent: null, system: source, _source: { system: source }, ...extra };
}
const build = (current, options) => {
  assert.equal(typeof viewModel.buildCompetenceForgeViewModel, "function", "falta la proyección de la Forja");
  return viewModel.buildCompetenceForgeViewModel(current, options);
};
const advancedFields = view => view.sections.flatMap(section => section.fields);

test("la hoja anterior, conservada para reversión, no depende de la Forja", async () => {
  assert.ok(template, "falta la plantilla");
  assert.doesNotMatch(await read("scripts/sheets/items/competencia-sheet.js"), /competencia-forge/);
});

test("la plantilla y la proyección conservan todos los campos de la hoja actual", () => {
  const legacyNames = new Set([...legacy.matchAll(/name="([^"{]+)"/g)].map(match => match[1]));
  // Marcadores del formulario actual: la Forja compara un borrador y no los necesita.
  for (const marker of ["mtrolCapabilityControls", "mtrolResponseControls"]) legacyNames.delete(marker);
  const names = new Set([...template.matchAll(/name="([^"{]+)"/g)].map(match => match[1]));
  for (const field of advancedFields(build(item()))) names.add(field.name);
  assert.deepEqual([...legacyNames].filter(name => !names.has(name)), []);
  assert.match(template, /name="system\.counterDamageFormula"/);
  assert.match(template, /name="mtrolCapability\.\{\{value\}\}"/);
  assert.match(template, /data-edit="img"/);
});

test("ningún campo aparece dos veces", () => {
  const names = [...template.matchAll(/name="([^"{]+)"/g)].map(match => match[1]);
  names.push(...advancedFields(build(item())).filter(field => field.kind !== "checklist").map(field => field.name));
  assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), []);
});

test("cada desplegable ofrece las mismas opciones que la hoja actual", () => {
  const view = build(item());
  const fields = new Map(advancedFields(view).map(field => [field.name, field]));
  fields.set("system.categoria", { options: view.categoryOptions });
  fields.set("system.actionDomain", { options: view.domainOptions });
  for (const [, name, body] of legacy.matchAll(/<select name="([^"]+)">([\s\S]*?)<\/select>/g)) {
    const expected = [...body.matchAll(/<option value="([^"{]*)"/g)].map(match => match[1]);
    const actual = fields.get(name).options.map(option => option.value);
    assert.deepEqual(expected.filter(value => !actual.includes(value)), [], name);
  }
});

test("un valor guardado que no está entre las opciones se conserva y se muestra", () => {
  const { categoryOptions } = build(item({ categoria: "ritual" }));
  assert.deepEqual(categoryOptions.filter(option => option.selected).map(option => option.value), ["ritual"]);
});

test("la vista previa usa los datos y el costo del motor, no los del ejemplo", () => {
  const { preview } = build(item());
  assert.equal(preview.name, "Muro de Fuego");
  assert.equal(preview.subtitle, "Hechizo mágico");
  assert.equal(preview.level, 1);
  assert.equal(preview.image, "banner.png");
  assert.equal(preview.cost, "1 MP");
  assert.deepEqual(preview.uses.map(use => use.label), ["Ataque", "Contraataque"]);
  assert.equal(preview.roll, "2d10 + 1d12 + 5");
  assert.equal(preview.damage, "2d8 + 3");
  assert.equal(preview.summary, "Podés atacar o responder a un ataque mágico compatible.");
  assert.equal(build(item({ categoria: "pasiva", nivel: 5 })).preview.cost, "0 MP");
  assert.equal(build(item({ banner: "" })).preview.image, "icono.png");
});

test("daño en contraataque: heredado, explícito, cero y según los usos", () => {
  const counter = (value, extra = {}) => build(item({ ...(value === undefined ? {} : { counterDamageFormula: value }), ...extra })).counterDamage;
  assert.deepEqual(counter(undefined), { value: "", placeholder: "2d8 + 3", effective: "2d8 + 3", inherited: true, enabled: true });
  assert.deepEqual(counter("  "), { value: "  ", placeholder: "2d8 + 3", effective: "2d8 + 3", inherited: true, enabled: true });
  assert.deepEqual(counter("1d8 + 3"), { value: "1d8 + 3", placeholder: "2d8 + 3", effective: "1d8 + 3", inherited: false, enabled: true });
  assert.equal(counter("0").effective, "0");
  assert.equal(counter("0").inherited, false);
  // El atacante la usa cuando le contraatacan y gana: alcanza con que ataque.
  for (const capabilities of [["OFFENSIVE"], ["REACTION", "COUNTERATTACK"], ["OFFENSIVE", "REACTION", "DODGE"]]) {
    assert.equal(counter("1d8", { capabilities }).enabled, true, capabilities.join());
  }
  for (const capabilities of [["REACTION", "DEFENSE"], ["REACTION", "DODGE"], ["MOVEMENT"]]) {
    assert.equal(counter("1d8", { capabilities }).enabled, false, capabilities.join());
  }
  assert.equal(counter("1d8", { resolutionResult: "utility" }).enabled, false);
});

test("una habilidad sólo de Ataque edita y previsualiza su daño en contraataque", () => {
  const attack = (system, editable = true) => build(item({ capabilities: ["OFFENSIVE"], ...system }), { editable });
  const summary = view => [view.counterDamageDisabled, view.preview.damage, view.preview.counterDamage, view.preview.counterInherited];
  assert.deepEqual(summary(attack({ counterDamageFormula: "" })), [false, "2d8 + 3", "2d8 + 3", true]);
  assert.deepEqual(summary(attack({ counterDamageFormula: "1d4" })), [false, "2d8 + 3", "1d4", false]);
  assert.deepEqual(summary(attack({ counterDamageFormula: "0" })), [false, "2d8 + 3", "0", false]);
  assert.equal(attack({ counterDamageFormula: "1d4" }, false).counterDamageDisabled, true);
});

test("el borrador se proyecta sin tocar la habilidad", () => {
  const current = item(), before = JSON.stringify(current);
  const view = build(current, { editable: true, draft: { name: "Otro", "system.nivel": 5, "system.fx.escala": 2, "system.damageFormula": "3d8" } });
  assert.deepEqual([view.name, view.level.value, view.preview.name, view.preview.cost], ["Otro", 5, "Otro", "5 MP"]);
  assert.equal(view.preview.damage, "3d8");
  assert.equal(advancedFields(view).find(field => field.name === "system.fx.escala").value, 2);
  assert.equal(JSON.stringify(current), before);
});

test("la vista previa no tira dados ni escribe", () => {
  const roll = globalThis.Roll;
  globalThis.Roll = class { constructor() { assert.fail("no debe crear tiradas"); } };
  const deny = () => assert.fail("no debe escribir");
  try {
    build(item({}, { update: deny, setFlag: deny, parent: { system: { vitales: { mp: { value: 9 } } }, getFlag: () => ({}), update: deny, setFlag: deny, unsetFlag: deny } }), { editable: true });
  } finally { globalThis.Roll = roll; }
});

test("niveles extremos, sólo lectura y estado de validación", () => {
  const editable = nivel => build(item({ nivel }), { editable: true }).level;
  assert.deepEqual([editable(1).canDecrease, editable(1).canIncrease], [false, true]);
  assert.deepEqual([editable(5).canDecrease, editable(5).canIncrease], [true, false]);
  const locked = build(item({ nivel: 3 }), { editable: false });
  assert.deepEqual([locked.level.canDecrease, locked.level.canIncrease, locked.canSave], [false, false, false]);
  assert.equal(build(item(), { editable: true, errors: [] }).validation.state, "valid");
  assert.equal(build(item(), { editable: true, errors: [] }).canSave, true);
  const invalid = build(item(), { editable: true, errors: ["Fórmula inválida."] });
  assert.deepEqual([invalid.validation.state, invalid.validation.messages, invalid.canSave], ["invalid", ["Fórmula inválida."], false]);
  assert.equal(build(item(), { editable: true }).validation.state, "unknown");
});

test("las capacidades heredadas de una configuración anterior se muestran como usos", () => {
  const { uses, sections } = build(item({ capabilities: [], actionType: "combatSkill" }));
  assert.deepEqual(uses.flatMap(group => group.options).filter(option => option.selected).map(option => option.value), ["OFFENSIVE"]);
  assert.ok(sections.some(section => section.notes.some(note => /heredad/i.test(note))));
});

test("AC-26: todos los selectores cuelgan de la clase raíz de la Forja", () => {
  assert.ok(css, "falta la hoja de estilos");
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@font-face\s*\{[^}]*\}/g, "");
  const selectors = [...clean.matchAll(/(?:^|[{};])\s*([^{};@]+)\{/g)].flatMap(match => match[1].split(/,(?![^(]*\))/)).map(value => value.trim());
  assert.ok(selectors.length > 40);
  assert.deepEqual(selectors.filter(selector => !/^\.mtrol-forja(?![\w-])/.test(selector)), []);
  assert.doesNotMatch(clean, /:root|!important/);
  const families = [...css.matchAll(/@font-face\s*\{[^}]*font-family:\s*"([^"]+)"/g)].map(match => match[1]);
  assert.equal(families.length, 4);
  assert.ok(families.every(family => family.startsWith("MTROL Forja ")));
});

test("fuentes y recursos locales, con licencia y sin CDN", async () => {
  assert.doesNotMatch(css + template, /https?:\/\/|maqueta/);
  const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map(match => match[1]);
  assert.ok(urls.length > 8);
  for (const url of new Set(urls)) assert.ok((await stat(new URL(url, new URL("styles/sheets/", root)))).size > 0, url);
  const fonts = await readdir(new URL("assets/fonts/forja/", root));
  for (const font of fonts.filter(name => name.endsWith(".woff2"))) {
    const data = await readFile(new URL(`assets/fonts/forja/${font}`, root));
    assert.equal(data.subarray(0, 4).toString("latin1"), "wOF2", font);
    assert.ok(data.length < 20000, font);
  }
  for (const license of ["OFL-Cinzel.txt", "OFL-NotoSans.txt"]) {
    assert.match(await read(`assets/fonts/forja/${license}`), /SIL OPEN FONT LICENSE Version 1\.1/i);
  }
  for (const svg of (await readdir(new URL("assets/ui/forja/", root)))) {
    assert.doesNotMatch(await read(`assets/ui/forja/${svg}`), /<script|<image|href=|<text/i, svg);
  }
});

test("la hoja de estilos se carga desde competencia.css", async () => {
  assert.match(await read("styles/sheets/competencia.css"), /^@import url\("\.\/competencia-forge\.css"\);/);
});

test("accesibilidad: controles con etiqueta, tipo de botón y estado anunciado", () => {
  assert.ok(template);
  for (const [button] of template.matchAll(/<button\b[^>]*>/g)) assert.match(button, /type="button"/, button);
  for (const [, id] of template.matchAll(/<label[^>]*\bfor="([^"]+)"/g)) assert.ok(template.includes(`id="${id}"`), id);
  assert.match(template, /aria-live="polite"/);
  assert.match(css, /:focus-visible/);
});

test("E2b: según el uso, las fórmulas de daño siguen a los usos que dañan y Movimiento se puede elegir", () => {
  const view = system => build(item({ useResolution: "by-use", ...system }), { editable: true });
  const locked = system => { const v = view(system); return [v.damage.disabled, v.counterDamageDisabled]; };
  assert.deepEqual(locked({ capabilities: ["COUNTERATTACK", "REACTION"], resolutionResult: "utility" }), [false, false], "Contraataque siempre daña");
  assert.deepEqual(locked({ capabilities: ["OFFENSIVE"], resolutionResult: "damage" }), [false, false]);
  assert.deepEqual(locked({ capabilities: ["OFFENSIVE", "DODGE", "REACTION"], resolutionResult: "utility" }), [true, true]);
  assert.deepEqual(locked({ capabilities: ["MOVEMENT"], resolutionResult: "damage" }), [true, true]);
  assert.equal(view({}).uses[0].options[1].disabled, false);
  const rule = advancedFields(view({})).find(field => field.name === "system.useResolution");
  assert.deepEqual(rule.options.map(option => [option.value, option.selected === true]), [["legacy", false], ["by-use", true]]);
  assert.equal(advancedFields(build(item())).find(field => field.name === "system.useResolution").options[0].selected, true, "sin valor, consecuencia única");
});
