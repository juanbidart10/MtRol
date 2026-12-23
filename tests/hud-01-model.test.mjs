import test from "node:test";
import assert from "node:assert/strict";

const model = await import("../scripts/ui/hud/action-hud-model.js");
const theme = await import("../scripts/ui/hud/action-hud-theme.js");

const {
  ACTION_HUD_BANK_COUNT,
  ACTION_HUD_SLOT_COUNT,
  ACTION_HUD_ATTRIBUTES,
  ACTION_HUD_UTILITIES,
  createDefaultActionHudConfig,
  normalizeActionHudConfig,
  normalizeSlotDescriptor,
  setSlot,
  clearSlot,
  moveSlot,
  setActiveBank,
  cycleBank,
  renameBank,
  setThemeOverride,
  slotIndexFromKeyNumber,
  parseHudDropData,
  slotLockKey
} = model;

test("HUD-01 modelo: 3 bancos × 10 ranuras por defecto, vacías y con nombre", () => {
  assert.equal(ACTION_HUD_BANK_COUNT, 3);
  assert.equal(ACTION_HUD_SLOT_COUNT, 10);
  const config = createDefaultActionHudConfig();
  assert.equal(config.version, 1);
  assert.equal(config.activeBank, 0);
  assert.equal(config.theme, "auto");
  assert.equal(config.banks.length, 3);
  assert.deepEqual(config.banks.map(bank => bank.label), ["Banco 1", "Banco 2", "Banco 3"]);
  for (const bank of config.banks) {
    assert.equal(bank.slots.length, 10);
    assert.ok(bank.slots.every(slot => slot === null));
  }
});

test("HUD-01 modelo: los nueve atributos existentes y las utilidades Preparar, Quemar Dharma y Finalizar turno (DEC-06)", () => {
  assert.deepEqual([...ACTION_HUD_ATTRIBUTES].sort(), [
    "aura", "carisma", "destreza", "fuerza", "inteligencia",
    "percepcion", "resistencia", "suerte", "voluntad"
  ]);
  assert.deepEqual(Object.values(ACTION_HUD_UTILITIES), ["prepare-turn", "burn-dharma", "end-turn"]);
});

test("HUD-01 modelo: descriptores válidos se normalizan y los inválidos se descartan", () => {
  assert.deepEqual(normalizeSlotDescriptor({ kind: "item", itemId: "abc123DEF456ghi7", extra: 1 }),
    { kind: "item", itemId: "abc123DEF456ghi7" });
  assert.deepEqual(normalizeSlotDescriptor({ kind: "attribute", attribute: "fuerza" }),
    { kind: "attribute", attribute: "fuerza" });
  assert.deepEqual(normalizeSlotDescriptor({ kind: "utility", utility: "prepare-turn" }),
    { kind: "utility", utility: "prepare-turn" });
  // DEC-06: «end-turn» y «burn-dharma» pasan a ser utilidades válidas en R2.
  for (const utility of ["burn-dharma", "end-turn"]) {
    assert.deepEqual(normalizeSlotDescriptor({ kind: "utility", utility }), { kind: "utility", utility });
  }
  for (const invalid of [
    null, undefined, "item", {}, { kind: "item" }, { kind: "item", itemId: "a.b" },
    { kind: "item", itemId: "x".repeat(65) }, { kind: "attribute", attribute: "magia" },
    { kind: "utility", utility: "restore-day" }, { kind: "macro", id: "m" }
  ]) {
    assert.equal(normalizeSlotDescriptor(invalid), null, JSON.stringify(invalid));
  }
});

test("HUD-01 modelo: normalización tolera datos corruptos y conserva lo válido", () => {
  const config = normalizeActionHudConfig({
    version: 99,
    activeBank: 7,
    theme: "rainbow",
    banks: [
      { label: "  Combate  ", slots: [{ kind: "attribute", attribute: "suerte" }, "basura", null] },
      { label: "", slots: "no-array" },
      { label: "x".repeat(80) },
      { label: "Sobrante" }
    ]
  });
  assert.equal(config.version, 1);
  assert.equal(config.activeBank, 0);
  assert.equal(config.theme, "auto");
  assert.equal(config.banks.length, 3);
  assert.equal(config.banks[0].label, "Combate");
  assert.deepEqual(config.banks[0].slots[0], { kind: "attribute", attribute: "suerte" });
  assert.equal(config.banks[0].slots[1], null);
  assert.equal(config.banks[0].slots.length, 10);
  assert.equal(config.banks[1].label, "Banco 2");
  assert.equal(config.banks[2].label.length, 24);
  assert.deepEqual(normalizeActionHudConfig(undefined), createDefaultActionHudConfig());
});

test("HUD-01 modelo: operaciones inmutables de ranura y banco", () => {
  const base = createDefaultActionHudConfig();
  const withSlot = setSlot(base, 1, 4, { kind: "item", itemId: "item1" });
  assert.equal(base.banks[1].slots[4], null, "no muta el original");
  assert.deepEqual(withSlot.banks[1].slots[4], { kind: "item", itemId: "item1" });
  assert.throws(() => setSlot(base, 3, 0, { kind: "item", itemId: "a" }), RangeError);
  assert.throws(() => setSlot(base, 0, 10, { kind: "item", itemId: "a" }), RangeError);
  assert.throws(() => setSlot(base, 0, 0, { kind: "macro" }), TypeError);

  const moved = moveSlot(setSlot(withSlot, 1, 0, { kind: "attribute", attribute: "aura" }),
    { bank: 1, index: 4 }, { bank: 1, index: 0 });
  assert.deepEqual(moved.banks[1].slots[0], { kind: "item", itemId: "item1" });
  assert.deepEqual(moved.banks[1].slots[4], { kind: "attribute", attribute: "aura" });

  const cleared = clearSlot(moved, 1, 0);
  assert.equal(cleared.banks[1].slots[0], null);

  assert.equal(setActiveBank(base, 2).activeBank, 2);
  assert.throws(() => setActiveBank(base, -1), RangeError);
  assert.equal(cycleBank(base, 1).activeBank, 1);
  assert.equal(cycleBank(base, -1).activeBank, 2);
  assert.equal(cycleBank(setActiveBank(base, 2), 1).activeBank, 0);

  assert.equal(renameBank(base, 0, "  Hechizos ").banks[0].label, "Hechizos");
  assert.equal(renameBank(base, 0, "   ").banks[0].label, "Banco 1");
  assert.equal(setThemeOverride(base, "magical").theme, "magical");
  assert.equal(setThemeOverride(base, "otro").theme, "auto");
});

test("HUD-01 modelo: teclas 1–9 y 0 mapean a ranuras 0–9", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(slotIndexFromKeyNumber), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(slotIndexFromKeyNumber(0), null);
  assert.equal(slotIndexFromKeyNumber(11), null);
});

test("HUD-01 modelo: parseo de drop (paleta, ranura, Item) y rechazo de basura", () => {
  assert.deepEqual(parseHudDropData(JSON.stringify({
    type: "MtrolHudAction", descriptor: { kind: "attribute", attribute: "fuerza" }
  })), { type: "action", descriptor: { kind: "attribute", attribute: "fuerza" } });
  assert.deepEqual(parseHudDropData(JSON.stringify({ type: "MtrolHudSlot", bank: 2, index: 9 })),
    { type: "slot", bank: 2, index: 9 });
  assert.deepEqual(parseHudDropData(JSON.stringify({ type: "Item", uuid: "Actor.a.Item.b", itemId: "b" })).type, "item");
  for (const raw of ["", "{", "null", JSON.stringify({ type: "MtrolHudSlot", bank: 5, index: 0 }),
    JSON.stringify({ type: "MtrolHudAction", descriptor: { kind: "macro" } }), JSON.stringify({ type: "Macro" })]) {
    assert.equal(parseHudDropData(raw), null, raw);
  }
});

test("HUD-01 modelo: clave de candado por actor, banco y ranura", () => {
  assert.equal(slotLockKey("Actor.x", 1, 3), "Actor.x:1:3");
});

test("HUD-01 tema: dominio de clase → tema y override del usuario", () => {
  const actorOf = (classId, classDomain = null) => ({ system: { identidad: { classId, classDomain } } });
  assert.equal(theme.resolveActionHudTheme(actorOf("guerrero"), "auto"), "physical");
  assert.equal(theme.resolveActionHudTheme(actorOf("mago"), "auto"), "magical");
  assert.equal(theme.resolveActionHudTheme(actorOf("aprendiz", "hybrid"), "auto"), "hybrid");
  assert.equal(theme.resolveActionHudTheme(actorOf("aprendiz"), "auto"), "neutral");
  assert.equal(theme.resolveActionHudTheme(actorOf(""), "auto"), "neutral");
  assert.equal(theme.resolveActionHudTheme(actorOf("mago"), "physical"), "physical");
  assert.equal(theme.resolveActionHudTheme(null, "auto"), "neutral");
  assert.deepEqual(Object.keys(theme.ACTION_HUD_THEME_LABELS).sort(), ["hybrid", "magical", "neutral", "physical"]);
});
