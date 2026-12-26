// HUD Astrolabio · Fase 3C · atajos efectivos, conflictos y modo oculto (AST-02 · T13–T16, T28e, T35, T36).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

import {
  actionHudBindingSignature,
  classifyActionHudKeybindingConflicts,
  formatActionHudKeyPlate
} from "../scripts/ui/hud/action-hud-effective-keys.js";
import {
  ACTION_HUD_DEFAULT_KEYBINDINGS,
  ACTION_HUD_KEYBINDINGS,
  ACTION_HUD_SETTINGS_KEYBINDING
} from "../scripts/ui/hud/action-hud-constants.js";
import { registerActionHudSettingsKeybinding } from "../scripts/ui/hud/action-hud-settings-keybinding.js";
import { createActionHudController } from "../scripts/ui/hud/action-hud-controller.js";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const A = "ActorA0000000001";

test("T13: placa = binding efectivo formateado; reasignación, modificadores y binding vacío (placa vacía)", () => {
  assert.equal(formatActionHudKeyPlate([{ key: "Digit1", modifiers: [] }]), "1");
  assert.equal(formatActionHudKeyPlate([{ key: "Digit0", modifiers: [] }]), "0");
  assert.equal(formatActionHudKeyPlate([{ key: "KeyQ", modifiers: [] }]), "Q");
  assert.equal(formatActionHudKeyPlate([{ key: "F3", modifiers: [] }]), "F3");
  assert.equal(formatActionHudKeyPlate([{ key: "Digit2", modifiers: ["Shift", "Alt"] }]), "Alt+Shift+2");
  assert.equal(formatActionHudKeyPlate([{ key: "BracketLeft", modifiers: [] }, { key: "KeyZ", modifiers: [] }]), "[", "varios bindings: el primero");
  assert.equal(formatActionHudKeyPlate([]), "");
  assert.equal(formatActionHudKeyPlate(undefined), "");
  assert.equal(formatActionHudKeyPlate([{ key: "", modifiers: [] }]), "");
});

test("T13: el controlador toma la placa de game.keybindings; sin registro, el número de ranura", () => {
  const user = { id: "User000000000001", getFlag: () => null };
  const settings = { get: () => true, set: async () => {} };
  const actor = { id: A, isOwner: true, type: "personaje" };
  const effective = new Map([[ACTION_HUD_KEYBINDINGS.SLOTS[0], [{ key: "KeyQ", modifiers: [] }]], [ACTION_HUD_KEYBINDINGS.SLOTS[1], []]]);
  const keybindings = { get: (ns, name) => (ns === "mtrol" ? effective.get(name) ?? ACTION_HUD_DEFAULT_KEYBINDINGS[name] : undefined) };
  const make = deps => createActionHudController({ user, settings, service: {}, resolveActor: () => actor, createApp: () => null, ...deps });
  assert.equal(make({ keybindings }).slotKeyPlate(0), "Q");
  assert.equal(make({ keybindings }).slotKeyPlate(1), "", "binding vacío → placa vacía, no el número");
  assert.equal(make({ keybindings }).slotKeyPlate(9), "0");
  assert.equal(make({}).slotKeyPlate(9), "0");
  const broken = { get: () => { throw new Error("no listo"); } };
  assert.equal(make({ keybindings: broken }).slotKeyPlate(4), "5");
});

test("T14/T15a: defaults = DEC-07 (1–0, Alt+1/2/3, [ ], Alt+H); ninguno en Q–P ni F1–F10; ajustes sin default", () => {
  const signatures = Object.values(ACTION_HUD_DEFAULT_KEYBINDINGS).flat().map(actionHudBindingSignature).sort();
  const expected = [
    ...["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map(d => `Digit${d}`),
    "Alt+Digit1", "Alt+Digit2", "Alt+Digit3", "BracketLeft", "BracketRight", "Alt+KeyH"
  ].sort();
  assert.deepEqual(signatures, expected);
  const forbidden = /^(Key[QWERTYUIOP]|F([1-9]|10))$/;
  assert.equal(Object.values(ACTION_HUD_DEFAULT_KEYBINDINGS).flat().some(binding => forbidden.test(binding.key)), false);
  assert.equal(ACTION_HUD_SETTINGS_KEYBINDING, "actionHudSettings");
  assert.equal(ACTION_HUD_DEFAULT_KEYBINDINGS[ACTION_HUD_SETTINGS_KEYBINDING], undefined);
});

test("T15b–d: clasificación sobre el registro efectivo: conflictos permitidos DEC-07 vs coincidencias nuevas", () => {
  const registry = new Map([
    [`mtrol.${ACTION_HUD_KEYBINDINGS.SLOTS[0]}`, [{ key: "Digit1", modifiers: [] }]],
    [`mtrol.${ACTION_HUD_KEYBINDINGS.BANKS[0]}`, [{ key: "Digit1", modifiers: ["Alt"] }]],
    [`mtrol.${ACTION_HUD_KEYBINDINGS.TOGGLE}`, [{ key: "KeyH", modifiers: ["Alt"] }]],
    [`mtrol.${ACTION_HUD_KEYBINDINGS.PREV_BANK}`, [{ key: "KeyW", modifiers: [] }]], // reasignado por el usuario
    ["core.executeMacro", [{ key: "Digit1", modifiers: [] }]],
    ["core.swapMacroPage", [{ key: "Digit1", modifiers: ["Alt"] }]],
    ["core.panUp", [{ key: "KeyW", modifiers: [] }]],
    ["otro-modulo.algo", [{ key: "KeyH", modifiers: ["Alt"] }]]
  ]);
  const report = classifyActionHudKeybindingConflicts(registry);
  assert.deepEqual(report.allowed.map(entry => `${entry.hudAction}|${entry.signature}|${entry.otherAction}`).sort(), [
    `${ACTION_HUD_KEYBINDINGS.BANKS[0]}|Alt+Digit1|core.swapMacroPage`,
    `${ACTION_HUD_KEYBINDINGS.SLOTS[0]}|Digit1|core.executeMacro`
  ].sort());
  assert.deepEqual(report.unexpected.map(entry => `${entry.hudAction}|${entry.signature}|${entry.otherAction}`).sort(), [
    `${ACTION_HUD_KEYBINDINGS.PREV_BANK}|KeyW|core.panUp`,
    `${ACTION_HUD_KEYBINDINGS.TOGGLE}|Alt+KeyH|otro-modulo.algo`
  ].sort());
  // T15e: modificadores en otro orden son la misma combinación; binding vacío no genera conflictos.
  const again = classifyActionHudKeybindingConflicts(new Map([
    [`mtrol.${ACTION_HUD_KEYBINDINGS.SLOTS[2]}`, [{ key: "KeyX", modifiers: ["Shift", "Control"] }, { key: "", modifiers: [] }]],
    [`mtrol.${ACTION_HUD_KEYBINDINGS.SLOTS[3]}`, []],
    ["core.x", [{ key: "KeyX", modifiers: ["Control", "Shift"] }]]
  ]));
  assert.equal(again.unexpected.length, 1);
  assert.equal(again.unexpected[0].signature, "Control+Shift+KeyX");
  assert.deepEqual(classifyActionHudKeybindingConflicts(undefined), { allowed: [], unexpected: [] });
});

test("T15f/T16: el HUD no reescribe bindings ajenos ni agrega keydown global", async () => {
  const dir = new URL("../scripts/ui/hud/", import.meta.url);
  const files = [...(await readdir(dir)).filter(f => f.endsWith(".js")).map(f => `scripts/ui/hud/${f}`),
    ...(await readdir(new URL("astrolabio/", dir))).map(f => `scripts/ui/hud/astrolabio/${f}`), "scripts/ui/hud.js"];
  for (const file of files) {
    const text = await read(file);
    assert.doesNotMatch(text, /keybindings\.set\s*\(/, file);
    assert.doesNotMatch(text, /(document|window)\??\.addEventListener\?*\.?\(\s*["']key(down|up|press)/, file);
  }
});

test("T28e: «Ajustes del HUD» registrado sin combinación por defecto, editable y con contexto", () => {
  const registered = new Map();
  const calls = [];
  registerActionHudSettingsKeybinding({ register: (ns, name, config) => registered.set(`${ns}.${name}`, config) }, {
    toggleSettings: options => { calls.push(options); return true; }
  }, { precedence: 1 });
  const config = registered.get("mtrol.actionHudSettings");
  assert.ok(config);
  assert.deepEqual(config.editable, []);
  assert.equal(config.restricted, false);
  assert.equal(config.name, "MTROL.ActionHud.Keybinding.Settings");
  assert.equal(config.onDown({ event: { target: null } }), true);
  assert.deepEqual(calls, [{ repeat: false }]);
});

function hiddenFixture({ enabled }) {
  const user = { id: "User000000000001", getFlag: () => ({ banks: [{ slots: [{ kind: "utility", id: "x" }] }] }) };
  const writes = [];
  const settings = { get: () => enabled, set: async (...args) => { writes.push(args); } };
  const app = { rendered: enabled, render: () => {}, close: async () => {} };
  const controller = createActionHudController({
    user, settings, service: {}, resolveActor: () => ({ id: A, isOwner: true, type: "personaje" }), createApp: () => app
  });
  return { controller, writes };
}

test("T35: HUD oculto → 1–0, Alt+1/2/3, [ ] y Ajustes no consumen (false)", () => {
  const { controller, writes } = hiddenFixture({ enabled: false });
  for (let i = 0; i < 10; i += 1) assert.equal(controller.handleSlotKey(i), false);
  for (let b = 0; b < 3; b += 1) assert.equal(controller.handleBankKey(b), false);
  assert.equal(controller.handleCycleKey(-1), false);
  assert.equal(controller.handleCycleKey(1), false);
  assert.equal(controller.handleSettingsKey(), false);
  assert.equal(writes.length, 0);
});

test("T36: HUD oculto → Alt+H lo muestra (consume una vez); la repetición se absorbe sin alternar", () => {
  const { controller, writes } = hiddenFixture({ enabled: false });
  assert.equal(controller.handleToggleKey(), true);
  assert.equal(controller.handleToggleKey({ repeat: true }), true);
  return controller.idle().then(() => assert.equal(writes.length, 1));
});
