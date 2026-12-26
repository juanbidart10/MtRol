// El Dharma preparado con el botón de la hoja es el del momento del clic: un
// redibujado de la hoja durante las esperas de la ejecución no lo pierde.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, combat, openOpposition, users } from "./helpers/opposition-response-fixture.mjs";
import { handleSocketResponse } from "../scripts/core/socket-requests.js";

foundry.appv1 = { sheets: { ActorSheet: class {
  static get defaultOptions() { return {}; }
  render() {}
  activateListeners() {}
} } };
globalThis.Item ??= { implementation: { fromDropData: async () => null } };
const { PersonajeSheet } = await import("../scripts/sheets/actors/personaje-sheet.js");

const spend = { version: 1, enabled: true, state: "prepared", cost: 1, selectedIds: ["initial:0:0"], transactionId: "dharma-hoja" };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function openSheet(actor, item, { prepared = true, slot = null } = {}) {
  const sheet = Object.create(PersonajeSheet.prototype);
  const key = `item:${item.id}`;
  const prepareButton = { dataset: {}, setAttribute() {}, querySelector: () => null };
  const control = { dataset: { mtrolActionKey: key, mtrolDharmaEligible: "true" }, querySelector: () => prepareButton };
  const html = { find: () => ({ each: visit => visit(0, control) }) };
  Object.assign(sheet, { actor, control, rendered: true, renders: 0 });
  sheet._getItemFromEvent = () => item;
  sheet.redraw = () => { sheet.renders++; sheet._installDharmaBurnControls(html); };
  sheet._installDharmaBurnControls(html);
  if (prepared) sheet._updatePreparedDharmaState(key, spend);
  actor.system.recursos.dharma = 3;
  actor.sheet = sheet;
  const button = { dataset: { itemId: item.id, ...(slot ? { specialSlot: String(slot) } : {}) }, isConnected: true };
  button.closest = selector => selector === ".mtrol-dharma-action" ? control : button;
  return { sheet, event: { currentTarget: button, target: button, preventDefault() {}, stopPropagation() {} } };
}

/** Cliente de un jugador: guarda lo que le pide al Primary y corta ahí la tirada. */
function playAs(t, user, onDeclare = null) {
  const requests = [];
  user.targets = new Set();
  game.user = user;
  t.after(() => { delete game.actors; game.combat = combat; game.user = users.gm; game.socket.emit = () => {}; delete globalThis.Dialog; });
  game.socket.emit = async (_channel, message) => {
    if (!message.requestId || message.action === "mtrolSocketResponse") return;
    const reply = data => handleSocketResponse({
      action: "mtrolSocketResponse", requestId: message.requestId, targetUserId: user.id, ...data
    });
    if (message.action === "mtrolDeclareOppositionResponse") return onDeclare(message.payload, reply);
    if (message.action === "mtrolSelectCompetenceMode") return reply({ ok: true, result: { receipt: { modeId: message.payload.modeId } } });
    requests.push(message);
    setTimeout(() => reply({ ok: false, error: "fin de la prueba" }), 1);
  };
  return requests;
}

/** El jugador defiende: el Primary difunde la declaración antes de responderle. */
async function defend(t, { onDeclared = () => {}, ...options } = {}) {
  const f = await openOpposition(t);
  const requests = playAs(t, users.defender, async (payload, reply) => {
    game.user = users.gm;
    const declared = structuredClone(await actions.declareOppositionResponseAuthoritative({
      ...payload, requestingUserId: users.defender.id
    }));
    game.user = users.defender;
    actions.receivePendingActionSync(declared);
    onDeclared(f.defender);
    await wait(15);
    reply({ ok: true, result: { pendingAction: declared } });
  });
  game.actors = new Map([[f.defender.id, f.defender]]);
  const { sheet, event } = openSheet(f.defender, f.counter, options);
  sheet.render = () => { setTimeout(sheet.redraw, 2); };
  await sheet._onCompetenciaRoll(event);
  assert.deepEqual(requests.map(request => request.action), ["mtrolAttachDefenseRoll"]);
  return { sheet, dharmaSpend: requests[0].payload.dharmaSpend };
}

test("defender con la hoja abierta conserva el Dharma preparado aunque se redibuje al declarar", async t => {
  const { sheet, dharmaSpend } = await defend(t);
  assert.ok(sheet.renders > 0, "la hoja se redibujó durante la declaración");
  assert.deepEqual(dharmaSpend, spend);
  assert.equal(sheet._mtrolPreparedDharmaSpends.size, 0, "no queda preparado para otra tirada");
});

test("defender sin Dharma preparado no gasta nada", async t => {
  const { dharmaSpend } = await defend(t, { prepared: false });
  assert.equal(dharmaSpend, null);
});

/** El jugador ataca con una habilidad de dos modos; `whileOpen` corre con el selector abierto. */
async function attackWithMode(t, { choice = "a", whileOpen = () => {} } = {}) {
  const f = await openOpposition(t, { attackSystem: { executionModes: [{ modeId: "a", label: "A" }, { modeId: "b", label: "B" }] } });
  actions.receivePendingActionCleared(f.id);
  combat.started = false;
  game.combat = null;
  const requests = playAs(t, users.attacker);
  const { sheet, event } = openSheet(f.attacker, f.attack);
  users.attacker.targets = new Set([{ id: "objetivo", actor: f.defender, document: { uuid: "Token.objetivo" } }]);
  let choose;
  globalThis.Dialog = { wait: () => new Promise(resolve => { choose = resolve; }) };
  const running = sheet._onCompetenciaRoll(event);
  await wait(2);
  assert.ok(choose, "el selector de modo está abierto");
  whileOpen(sheet);
  choose(choice);
  return { sheet, result: await running, requests };
}

test("redibujar la hoja con el selector de modo abierto conserva el Dharma preparado", async t => {
  const { sheet, requests } = await attackWithMode(t, { whileOpen: sheet => sheet.redraw() });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].payload.pendingAction.dharmaSpend, spend);
  assert.equal(sheet._mtrolPreparedDharmaSpends.size, 0);
});

test("cancelar el selector de modo no ejecuta nada y conserva la preparación", async t => {
  const { sheet, result, requests } = await attackWithMode(t, { choice: null });
  assert.equal(result, false);
  assert.equal(requests.length, 0);
  assert.equal(sheet._mtrolPreparedDharmaSpends.size, 1);
});

const key = sheet => `item:${sheet._getItemFromEvent().id}`;

// Lo que el jugador hace con el selector abierto vale, se redibuje la hoja o no.
const otherSpend = { ...spend, transactionId: "dharma-otro" };
const changes = [
  ["quitar el Dharma", sheet => sheet._updatePreparedDharmaState(key(sheet), null), null],
  ["quitar el Dharma y redibujar", sheet => { sheet._updatePreparedDharmaState(key(sheet), null); sheet.redraw(); }, null],
  ["redibujar y quitar el Dharma", sheet => { sheet.redraw(); sheet._updatePreparedDharmaState(key(sheet), null); }, null],
  ["cambiar el Dharma y redibujar", sheet => { sheet._updatePreparedDharmaState(key(sheet), otherSpend); sheet.redraw(); }, otherSpend]
];

for (const [name, whileOpen, expected] of changes) {
  test(`${name} con el selector de modo abierto se respeta`, async t => {
    const { requests } = await attackWithMode(t, { whileOpen });
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].payload.pendingAction.dharmaSpend ?? null, expected);
  });
}

/** El saldo baja a 0 durante la ejecución: tira sin Dharma, como antes, pero avisa. */
function watchWarnings(t) {
  const { warn } = ui.notifications;
  const warnings = [];
  ui.notifications.warn = message => warnings.push(message);
  t.after(() => { ui.notifications.warn = warn; });
  return warnings;
}

test("si el Dharma se agota al declarar la defensa, la respuesta sale sin Dharma y con aviso", async t => {
  const warnings = watchWarnings(t);
  const { sheet, dharmaSpend } = await defend(t, { onDeclared: actor => { actor.system.recursos.dharma = 0; } });
  assert.ok(sheet.renders > 0);
  assert.equal(dharmaSpend, null);
  assert.equal(warnings.filter(message => /sin Dharma/.test(message)).length, 1);
});

test("si el Dharma se agota con el selector de modo abierto, ataca sin Dharma y con aviso", async t => {
  const warnings = watchWarnings(t);
  const { requests } = await attackWithMode(t, { whileOpen: sheet => {
    sheet.actor.system.recursos.dharma = 0;
    sheet.redraw();
  } });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].payload.pendingAction.dharmaSpend ?? null, null);
  assert.equal(warnings.filter(message => /sin Dharma/.test(message)).length, 1);
});

test("redibujar durante la ejecución mantiene el botón como preparado y al terminar lo libera", async t => {
  const { sheet } = await attackWithMode(t, { whileOpen: sheet => {
    sheet.redraw();
    assert.deepEqual(sheet._mtrolPreparedDharmaSpends.get(key(sheet)), spend);
    assert.equal(sheet.control.dataset.mtrolDharmaPrepared, "true");
  } });
  assert.equal(sheet.control.dataset.mtrolDharmaPrepared, "false");
  sheet.redraw();
  assert.equal(sheet._mtrolPreparedDharmaSpends.size, 0, "un redibujado posterior no la recupera");
});

test("sin ninguna ejecución en curso, redibujar reinicia la preparación como antes", async t => {
  const f = await openOpposition(t);
  const { sheet } = openSheet(f.attacker, f.attack);
  sheet.redraw();
  assert.equal(sheet._mtrolPreparedDharmaSpends.size, 0);
});

/** Habilidad Especial del Orbe; devuelve el Dharma vigente cuando empieza la ejecución. */
async function useOrb(t, whileOpen) {
  const f = await openOpposition(t, { attackSystem: { specialAbilityHandler: "orb-contextual" } });
  const { sheet, event } = openSheet(f.attacker, f.attack, { slot: 1 });
  f.attacker.flags.mtrol.specialAbilities = { 1: { unlocked: true, overrideItemUuid: f.attack.uuid } };
  let dialog;
  globalThis.Dialog = class { constructor(config) { dialog = config; } render() {} };
  t.after(() => { delete globalThis.Dialog; });
  let current;
  sheet._executeCompetenciaRoll = async received => { current = sheet._getPreparedDharmaSpend(received); return true; };
  const running = sheet._onCompetenciaRoll(event);
  assert.ok(dialog, "el selector del Orbe está abierto");
  whileOpen(sheet);
  dialog.buttons.attack.callback();
  await running;
  return current;
}

test("redibujar la hoja con el selector del Orbe abierto conserva el Dharma preparado", async t => {
  assert.deepEqual(await useOrb(t, sheet => sheet.redraw()), spend);
});

test("quitar el Dharma con el selector del Orbe abierto se respeta", async t => {
  assert.equal(await useOrb(t, sheet => { sheet.redraw(); sheet._updatePreparedDharmaState(key(sheet), null); }), null);
});
