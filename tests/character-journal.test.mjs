import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { readFile } from "node:fs/promises";

const hooks = new Map();
globalThis.Hooks = {
  on(name, handler) { hooks.set(name, [...(hooks.get(name) ?? []), handler]); }
};
const emit = (name, ...args) => (hooks.get(name) ?? []).forEach(handler => handler(...args));

const {
  JOURNAL_STATUS,
  JOURNAL_THEME_CLASS,
  bindCharacterJournalTrigger,
  configureCharacterJournal,
  openCharacterJournal,
  registerCharacterJournalHooks,
  resolveCharacterJournal
} = await import("../scripts/ui/character-journal.js");
registerCharacterJournalHooks();

const LEVELS = { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 };
let notices, dialog, answer;

function element() {
  const classes = new Set();
  return { classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } };
}

// Imita ApplicationV2: una hoja por documento; al cerrar se descarta el elemento.
function sheet() {
  return {
    rendered: false, minimized: false, element: null, created: 0, renders: 0, fronts: 0,
    async render() {
      this.renders++;
      if (!this.rendered) { this.element = element(); this.created++; this.rendered = true; }
      emit("renderJournalEntrySheet", this, this.element, {}, {});
      return this;
    },
    async maximize() { this.minimized = false; },
    bringToFront() { this.fronts++; },
    close() { emit("closeJournalEntrySheet", this); this.rendered = false; this.element = null; }
  };
}

function entry(id, name, ownership = {}) {
  return {
    id, name, sheet: sheet(),
    pages: [{ id: `${id}-p1`, sort: 1, text: "<p>secreto</p>" }, { id: `${id}-p2`, sort: 2, text: "<p>dos</p>" }],
    ownership: { default: 0, ...ownership },
    testUserPermission(user, level) {
      return user.isGM || (this.ownership[user.id] ?? this.ownership.default) >= LEVELS[level];
    }
  };
}

function actor(id, name, journalId) {
  const flags = journalId ? { characterJournalId: journalId } : {};
  return {
    id, name, uuid: `Actor.${id}`, flags, writes: 0,
    getFlag: (scope, key) => (assert.equal(scope, "mtrol"), flags[key]),
    async setFlag(scope, key, value) { assert.equal(scope, "mtrol"); this.writes++; flags[key] = value; },
    async unsetFlag(scope, key) { assert.equal(scope, "mtrol"); this.writes++; delete flags[key]; }
  };
}

function world(user, ...entries) {
  const journal = [...entries];
  journal.get = id => journal.find(e => e.id === id);
  journal.contents = journal;
  globalThis.game = { user, journal };
}

const GM = { id: "gm", isGM: true };
const ANA = { id: "ana", isGM: false };
const LEO = { id: "leo", isGM: false };

beforeEach(() => {
  notices = []; dialog = null; answer = null;
  const note = type => text => notices.push([type, text]);
  globalThis.ui = { notifications: { warn: note("warn"), info: note("info"), error: note("error") } };
  globalThis.foundry = {
    utils: { escapeHTML: s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;") },
    applications: { api: { DialogV2: { async input(config) { dialog = config; return answer; } } } }
  };
});

test("J01 abre el diario vinculado con la hoja nativa y el tema", async () => {
  const diary = entry("j1", "Cualquier nombre", { ana: 2 });
  world(ANA, diary);
  assert.equal(await openCharacterJournal(actor("a", "Lerathiel", "j1")), diary.sheet);
  assert.ok(diary.sheet.element.classList.contains(JOURNAL_THEME_CLASS));
  assert.equal(diary.sheet.fronts, 1);
  assert.deepEqual(notices, []);
});

test("J01b sin vínculo abre la única entrada «Diario de NOMBRE» y no guarda nada", async () => {
  const diary = entry("j1", "Diario de Lerathiel", { ana: 2 });
  world(ANA, diary, entry("j2", "Diario de Lerathiel II", { ana: 3 }));
  const lera = actor("a", "Lerathiel");
  assert.equal(await openCharacterJournal(lera), diary.sheet);
  assert.equal(lera.writes, 0);
});

test("J02 diario inexistente: avisa y no crea entradas", async () => {
  world(ANA);
  assert.equal(await openCharacterJournal(actor("a", "Lerathiel")), null);
  assert.match(notices[0][1], /disponible para vos.*GM/);
  game.user = GM;
  await openCharacterJournal(actor("a", "Lerathiel"));
  assert.match(notices[1][1], /Mayús \+ clic/);
  assert.equal(game.journal.length, 0);
});

test("J03 referencia obsoleta: avisa y no la reemplaza por una coincidencia de nombre", async () => {
  const other = entry("j2", "Diario de Lerathiel", { ana: 3 });
  world(ANA, other);
  const lera = actor("a", "Lerathiel", "borrado");
  assert.equal(await openCharacterJournal(lera), null);
  assert.match(notices[0][1], /disponible para vos/);
  game.user = GM;
  assert.equal(await openCharacterJournal(lera), null);
  assert.match(notices[1][1], /ya no existe/);
  assert.equal(other.sheet.renders, 0);
  assert.equal(lera.flags.characterJournalId, "borrado");
});

test("J04 nombres duplicados: no elige", async () => {
  const pair = [entry("j1", "Diario de Lerathiel", { ana: 3 }), entry("j2", "Diario de Lerathiel")];
  for (const user of [ANA, GM]) {
    world(user, ...pair);
    assert.equal(await openCharacterJournal(actor("a", "Lerathiel")), null);
  }
  assert.deepEqual(notices.map(([type]) => type), ["warn", "warn"]);
  assert.match(notices[1][1], /más de un diario/);
  assert.ok(pair.every(e => e.sheet.renders === 0));
});

test("J05 sin permiso no abre, ni por nombre ni conociendo el UUID", async () => {
  for (const level of [0, 1]) {
    const diary = entry("j1", "Diario de Lerathiel", { ana: level });
    world(ANA, diary);
    for (const link of [undefined, "j1", "JournalEntry.j1"]) {
      assert.equal(await openCharacterJournal(actor("a", "Lerathiel", link)), null);
      const result = resolveCharacterJournal(actor("a", "Lerathiel", link));
      assert.deepEqual(result, { status: JOURNAL_STATUS.FORBIDDEN, entry: null });
    }
    assert.equal(diary.sheet.renders, 0);
    assert.equal(diary.ownership.ana, level);
  }
  // El aviso es el mismo que si no existiera: no revela diarios ajenos.
  world(ANA);
  await openCharacterJournal(actor("a", "Lerathiel"));
  assert.equal(new Set(notices.map(([, text]) => text)).size, 1);
});

test("J06/J07 lectura y edición abren la misma hoja nativa sin cambiar permisos", async () => {
  for (const level of [2, 3]) {
    const diary = entry("j1", "Diario", { ana: level });
    world(ANA, diary);
    assert.equal(await openCharacterJournal(actor("a", "Lerathiel", "j1")), diary.sheet);
    assert.deepEqual(diary.ownership, { default: 0, ana: level });
  }
});

test("J08 el GM vincula una entrada existente; un jugador no puede", async () => {
  const lera = actor("a", "Lerathiel");
  answer = { journalId: "j2" };
  world(ANA, entry("j2", "Notas"));
  assert.equal(await configureCharacterJournal(lera), false);
  assert.equal(dialog, null);

  world(GM, entry("j1", "B <b>x</b>"), entry("j2", "A"));
  assert.equal(await configureCharacterJournal(lera), true);
  assert.equal(lera.flags.characterJournalId, "j2");
  assert.ok(dialog.content.includes("B &lt;b&gt;x&lt;/b&gt;"));
});

test("J08b cancelar, cerrar o repetir el mismo vínculo no escribe", async () => {
  const lera = actor("a", "Lerathiel", "j1");
  world(GM, entry("j1", "A"));
  for (const value of [null, undefined, "cancel", { journalId: "j1" }]) {
    answer = value;
    assert.equal(await configureCharacterJournal(lera), false);
  }
  assert.equal(lera.writes, 0);
  assert.match(dialog.content, /value="j1" selected/);
});

test("J09 desvincular quita la referencia y conserva la entrada", async () => {
  const diary = entry("j1", "A");
  const lera = actor("a", "Lerathiel", "j1");
  world(GM, diary);
  answer = { journalId: "" };
  assert.equal(await configureCharacterJournal(lera), true);
  assert.equal("characterJournalId" in lera.flags, false);
  assert.equal(game.journal.get("j1"), diary);
});

test("J10 el vínculo sobrevive al cambio de nombre del personaje y del diario", async () => {
  const diary = entry("j1", "Diario de Lerathiel", { ana: 2 });
  const lera = actor("a", "Lerathiel", "j1");
  world(ANA, diary);
  lera.name = "Otra";
  diary.name = "Memorias";
  assert.equal(await openCharacterJournal(lera), diary.sheet);
});

test("J11 dos personajes abren cada uno el suyo y no el ajeno", async () => {
  const one = entry("j1", "Diario de Lerathiel", { ana: 3 });
  const two = entry("j2", "Diario de Akira", { leo: 3 });
  world(ANA, one, two);
  assert.equal(await openCharacterJournal(actor("a", "Lerathiel")), one.sheet);
  assert.equal(await openCharacterJournal(actor("b", "Akira")), null);
  game.user = LEO;
  assert.equal(await openCharacterJournal(actor("b", "Akira")), two.sheet);
  assert.equal(two.sheet.renders, 1);
});

test("J12 abrir varias veces reutiliza la ventana, la restaura y la trae al frente", async () => {
  const diary = entry("j1", "A", { ana: 3 });
  const lera = actor("a", "Lerathiel", "j1");
  world(ANA, diary);
  await openCharacterJournal(lera);
  diary.sheet.minimized = true;
  await openCharacterJournal(lera);
  await openCharacterJournal(lera);
  assert.equal(diary.sheet.created, 1);
  // Reabrir no vuelve a renderizar: no interrumpe una edición en curso.
  assert.equal(diary.sheet.renders, 1);
  assert.equal(diary.sheet.minimized, false);
  assert.equal(diary.sheet.fronts, 3);
});

test("J13 el tema sólo alcanza a la ventana abierta desde el libro y termina al cerrarla", async () => {
  const diary = entry("j1", "A", { ana: 3 });
  const general = entry("j2", "Aventura", { ana: 3 });
  const lera = actor("a", "Lerathiel", "j1");
  world(ANA, diary, general);
  await openCharacterJournal(lera);
  await general.sheet.render();
  assert.equal(general.sheet.element.classList.contains(JOURNAL_THEME_CLASS), false);
  await diary.sheet.render();
  assert.ok(diary.sheet.element.classList.contains(JOURNAL_THEME_CLASS));
  diary.sheet.close();
  await diary.sheet.render();
  assert.equal(diary.sheet.element.classList.contains(JOURNAL_THEME_CLASS), false);
});

test("J13b toda regla CSS del diario está dentro de su clase o del libro de la ficha", async () => {
  const css = (await readFile(new URL("../styles/ui/character-journal.css", import.meta.url), "utf8"))
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...css.matchAll(/([^{};]+)\{/g)].map(m => m[1].trim()).filter(s => !s.startsWith("@"));
  assert.ok(selectors.length > 10);
  for (const list of selectors) {
    // Separa por comas externas a los paréntesis de :is()/:not().
    for (const selector of list.split(/,(?![^(]*\))/)) {
      assert.match(selector.trim(), /^(\.mtrol-character-journal\b|\.mtrol-personaje-sheet \.mtrol-journal-book\b)/, selector);
    }
  }
});

test("J14 abrir, vincular y desvincular no altera la entrada", async () => {
  const diary = entry("j1", "A", { ana: 3 });
  const snapshot = () => JSON.stringify([diary.id, diary.name, diary.pages, diary.ownership]);
  const before = snapshot();
  const lera = actor("a", "Lerathiel");
  world(GM, diary);
  answer = { journalId: "j1" }; await configureCharacterJournal(lera);
  await openCharacterJournal(lera);
  answer = { journalId: "" }; await configureCharacterJournal(lera);
  assert.equal(snapshot(), before);
});

test("J15 los hooks se registran una vez y el libro no acumula manejadores", async () => {
  assert.equal(registerCharacterJournalHooks(), false);
  assert.equal(hooks.get("renderJournalEntrySheet").length, 1);
  assert.equal(hooks.get("closeJournalEntrySheet").length, 1);

  // Mínimo de jQuery: guarda manejadores por evento con espacio de nombres.
  const handlers = new Map(); const book = { disabled: true };
  const node = {
    off(type) { handlers.delete(type); return this; },
    on(type, fn) { handlers.set(type, [...(handlers.get(type) ?? []), fn]); return this; }
  };
  const html = { 0: { querySelectorAll: () => [book] }, find: selector => (assert.equal(selector, "[data-mtrol-open-journal]"), node) };
  const diary = entry("j1", "A", { ana: 3 });
  const lera = actor("a", "Lerathiel", "j1");
  world(ANA, diary);
  bindCharacterJournalTrigger(html, lera);
  bindCharacterJournalTrigger(html, lera);
  const [[, list]] = handlers;
  assert.equal(handlers.size, 1);
  assert.equal(list.length, 1);
  assert.equal(book.disabled, false);

  const click = shiftKey => list[0]({ shiftKey, preventDefault() {} });
  click(true); // un jugador con Mayús abre, no configura
  await new Promise(setImmediate);
  assert.equal(dialog, null);
  assert.equal(diary.sheet.renders, 1);
  game.user = GM; answer = null;
  click(true);
  await new Promise(setImmediate);
  assert.ok(dialog);
});

test("la ficha tiene un solo libro accesible y lo conecta el adaptador", async () => {
  const template = await readFile(new URL("../templates/actors/personaje-sheet.html", import.meta.url), "utf8");
  const buttons = template.match(/<button[^>]*data-mtrol-open-journal[^>]*>/g);
  assert.equal(buttons.length, 1);
  assert.match(buttons[0], /type="button"/);
  assert.match(buttons[0], /title="Diario del personaje"/);
  const controller = await readFile(new URL("../scripts/sheets/actors/personaje-sheet.js", import.meta.url), "utf8");
  assert.equal(controller.match(/bindCharacterJournalTrigger\(html, this\.actor\)/g).length, 1);
});
