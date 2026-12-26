// LANZAR DAÑO después de recargar. Foundry dibuja el chat antes de `ready`,
// cuando la memoria local de oposiciones todavía está vacía: el botón depende
// del derecho persistido, no de esa memoria.
import assert from "node:assert/strict";
import test from "node:test";
import { actions, combat, damage, reload, relieve, state, users } from "./helpers/opposition-response-fixture.mjs";
import { openDamage } from "./helpers/damage-execution-fixture.mjs";
import { handleSocketResponse } from "../scripts/core/socket-requests.js";
import { dispatchActionSocketCommand } from "../scripts/runtime/action-commands.js";

damage.registerResolvedDamageChatHandler();
const DAMAGE = "mtrol-resolved-damage";
const CANCEL = "mtrol-cancel-damage";

function makeButton(action, pendingActionId) {
  const button = { dataset: { action, pendingActionId }, disabled: false, removed: false, textContent: "LANZAR DAÑO", title: "", listeners: new Set(),
    addEventListener: (_type, fn) => button.listeners.add(fn), removeEventListener: (_type, fn) => button.listeners.delete(fn),
    remove() { button.removed = true; }, closest: selector => selector.includes(action) ? button : null };
  button.click = () => Promise.all([...button.listeners].map(fn => fn({ target: button, preventDefault() {}, stopPropagation() {} })));
  return button;
}

/** Dibuja la tarjeta guardada en el chat, con DOM o con la envoltura de jQuery. */
async function render(f, user, { jquery = false, content = f.card() } = {}) {
  game.user = user;
  const buttons = [DAMAGE, CANCEL].filter(action => content.includes(`data-action="${action}"`)).map(action => makeButton(action, f.id));
  const matching = selector => buttons.filter(button => selector.includes(`"${button.dataset.action}"`));
  const html = jquery
    ? { find: selector => {
        const found = matching(selector);
        const wrapper = { toArray: () => found, off: () => wrapper, remove: () => found.forEach(button => button.remove()),
          on: (_name, fn) => { found.forEach(button => button.addEventListener("click", fn)); return wrapper; } };
        return wrapper;
      } }
    : { querySelectorAll: matching };
  for (const hook of state.hooks.get("renderChatMessage") ?? []) await hook({}, html);
  return { launch: buttons.find(button => button.dataset.action === DAMAGE && !button.removed) ?? null,
    cancel: buttons.find(button => button.dataset.action === CANCEL && !button.removed) ?? null };
}

test("F5 del jugador ganador: el botón vuelve desde el derecho persistido (DOM y jQuery)", async t => {
  for (const jquery of [false, true]) {
    const f = await openDamage(t);
    reload();
    assert.equal(actions.getPendingAction(f.id), null, "el chat se dibuja sin memoria local");
    const { launch, cancel } = await render(f, users.attacker, { jquery });
    assert.ok(launch, `botón disponible (${jquery ? "jQuery" : "DOM"})`);
    assert.equal(launch.listeners.size, 1);
    assert.equal(cancel, null, "cancelar sigue siendo del GM");
  }
});

test("F5 del Primary GM: conserva LANZAR y CANCELAR; el rival no recibe el botón", async t => {
  const f = await openDamage(t);
  reload();
  const gm = await render(f, users.gm);
  assert.ok(gm.launch);
  assert.ok(gm.cancel);
  assert.equal((await render(f, users.defender)).launch, null);
});

test("dibujar la tarjeta no escribe, no tira y no carga la memoria local", async t => {
  const f = await openDamage(t);
  reload();
  const before = JSON.stringify(combat.flags);
  const totals = f.totals();
  let writes = 0;
  state.onWrite = () => { writes += 1; };
  for (let index = 0; index < 3; index += 1) await render(f, users.attacker);
  assert.equal(writes, 0);
  assert.equal(JSON.stringify(combat.flags), before);
  assert.deepEqual(f.totals(), totals);
  assert.equal(actions.getPendingAction(f.id), null);
});

test("daño ya consumado: una tarjeta vieja con el botón no lo recupera, con o sin memoria local", async t => {
  const f = await openDamage(t);
  const stale = f.card();
  assert.match(stale, new RegExp(DAMAGE));
  await f.roll([7, 5]);
  const totals = f.totals();
  assert.equal(totals.hp, 13);
  for (const user of [users.attacker, users.gm]) {
    assert.equal((await render(f, user, { content: stale })).launch, null, "con memoria local");
  }
  reload();
  for (const user of [users.attacker, users.gm]) {
    assert.equal((await render(f, user, { content: stale })).launch, null, "recién recargado");
  }
  assert.deepEqual(f.totals(), totals);
});

test("derecho en curso, en revisión, cancelado o inexistente: sin botón", async t => {
  const f = await openDamage(t);
  const stale = f.card();
  const stored = combat.flags.mtrol.runtime.pendingActions[f.id];
  for (const status of ["rolling", "recovery-required", "close-pending", "cancelled"]) {
    stored.damage.status = status;
    reload();
    assert.equal((await render(f, users.attacker, { content: stale })).launch, null, status);
  }
  stored.damage.status = "available";
  assert.ok((await render(f, users.attacker, { content: stale })).launch);
  delete combat.flags.mtrol.runtime.pendingActions[f.id];
  assert.equal((await render(f, users.attacker, { content: stale })).launch, null, "sin registro persistido");
});

test("un aviso del Primary más nuevo que la copia persistida local decide", async t => {
  const f = await openDamage(t);
  const stale = f.card();
  reload();
  const synced = structuredClone(f.persisted());
  synced.updatedAt += 1;
  synced.damage.status = "rolling";
  actions.receivePendingActionSync(synced);
  assert.equal((await render(f, users.attacker, { content: stale })).launch, null);
});

/** Ninguna vista (DOM o jQuery, ganador o GM) ofrece LANZAR ni cambia nada. */
async function assertHidden(f, content, label) {
  const totals = f.totals();
  for (const user of [users.attacker, users.gm]) for (const jquery of [false, true]) {
    assert.equal((await render(f, user, { content, jquery })).launch, null, `${label} (${user.id}, ${jquery ? "jQuery" : "DOM"})`);
  }
  assert.deepEqual(f.totals(), totals);
}

test("el registro contradice al Combat que lo contiene o a su propia clave: sin botón", async t => {
  const f = await openDamage(t);
  const card = f.card();
  const stored = combat.flags.mtrol.runtime.pendingActions[f.id];
  reload();
  for (const [field, value] of [["combatId", "other"], ["combatId", null], ["id", "other"]]) {
    const original = stored[field];
    stored[field] = value;
    await assertHidden(f, card, `${field}=${value}`);
    stored[field] = original;
  }
  assert.ok((await render(f, users.attacker, { content: card })).launch, "vuelve con la lectura coherente");
});

test("una copia local más nueva nunca revive un derecho que lo persistido niega", async t => {
  const f = await openDamage(t);
  const card = f.card();
  const stored = combat.flags.mtrol.runtime.pendingActions[f.id];
  reload();
  const local = structuredClone(f.persisted());
  local.updatedAt += 1000;
  actions.receivePendingActionSync(local);
  for (const status of ["cancelled", "rolling", "close-pending", "recovery-required"]) {
    stored.damage.status = status;
    await assertHidden(f, card, status);
  }
  stored.damage.status = "available";
  assert.ok((await render(f, users.attacker, { content: card })).launch);
});

test("una copia local más nueva de otra operación o de otro Combat contradice el derecho: sin botón", async t => {
  const f = await openDamage(t);
  const card = f.card();
  for (const alter of [copy => { copy.damage.transactionId = "otra-operacion"; }, copy => { copy.combatId = "other"; }]) {
    reload();
    const local = structuredClone(f.persisted());
    local.updatedAt += 1000;
    alter(local);
    actions.receivePendingActionSync(local);
    await assertHidden(f, card, "copia contradictoria");
  }
});

test("un runtime ilegible no rompe el chat ni ofrece el botón", async t => {
  const f = await openDamage(t);
  const card = f.card();
  reload();
  combat.flags.mtrol.runtime.schemaVersion = 99;
  const { launch, cancel } = await render(f, users.gm, { content: card });
  assert.equal(launch, null);
  assert.ok(cancel);
});

test("el derecho se encuentra aunque el Combat visible sea otro", async t => {
  const f = await openDamage(t);
  reload();
  t.after(() => { game.combat = combat; });
  game.combat = null;
  assert.ok((await render(f, users.attacker)).launch);
});

/** Tarjetas ya dibujadas en pantalla y cambio del combate que mira este cliente. */
function onScreen(t, ...buttons) {
  const { ready } = game;
  const hadDocument = Object.hasOwn(globalThis, "document");
  const previousDocument = globalThis.document;
  globalThis.document = { querySelectorAll: selector => buttons.filter(button => !button.removed && selector.includes(button.dataset.action)) };
  t.after(() => {
    Object.assign(game, { combat, ready });
    if (hadDocument) globalThis.document = previousDocument;
    else delete globalThis.document;
  });
  return async next => {
    game.combat = next;
    for (const hook of state.hooks.get("renderCombatTracker") ?? []) await hook();
  };
}
const OTHER = { id: "combat-other", started: true };

for (const jquery of [false, true]) {
  test(`el GM mira otro combate (${jquery ? "jQuery" : "DOM"}): botón deshabilitado con motivo, y vuelve sin F5`, async t => {
    const f = await openDamage(t);
    const before = f.totals();
    reload();
    game.combat = OTHER;
    t.after(() => { game.combat = combat; });
    const { launch } = await render(f, users.gm, { jquery });
    const view = onScreen(t, launch);
    game.ready = true;
    assert.equal(launch.disabled, true);
    assert.match(launch.textContent, /combate/i);
    assert.match(launch.title, /otro combate/i);

    await view(combat);
    assert.equal(launch.disabled, false);
    assert.equal(launch.textContent, "LANZAR DAÑO");
    assert.equal(launch.title, "");
    await view(OTHER);
    assert.equal(launch.disabled, true, "ida y vuelta");
    assert.deepEqual(f.totals(), before, "cambiar de combate no tiene efectos");

    await view(combat);
    state.rolls = [7, 5];
    await launch.click();
    const after = f.totals();
    assert.deepEqual([after.hp, after.mp, after.turns, after.rolled], [13, before.mp - 1, before.turns + 1, 2]);
  });
}

test("un clic que llega con otro combate a la vista no pide el daño", async t => {
  const f = await openDamage(t);
  const before = f.totals();
  const { launch } = await render(f, users.gm);
  onScreen(t, launch);
  assert.equal(launch.disabled, false);
  game.combat = OTHER;
  await launch.click();
  assert.deepEqual(f.totals(), before);
  assert.equal(launch.disabled, true);
  assert.match(launch.title, /otro combate/i);
});

test("volver al combate no reactiva un lanzamiento en curso ni un derecho que ya no está", async t => {
  const f = await openDamage(t);
  const { launch } = await render(f, users.gm);
  const view = onScreen(t, launch);
  launch.disabled = true; // lanzamiento en curso
  await view(OTHER);
  await view(combat);
  assert.equal(launch.disabled, true);

  launch.disabled = false;
  await view(OTHER);
  combat.flags.mtrol.runtime.pendingActions[f.id].damage.status = "cancelled";
  await view(combat);
  assert.equal(launch.disabled, true);
});

test("el jugador no elige combate: su botón no depende del que tenga a la vista", async t => {
  const f = await openDamage(t);
  reload();
  t.after(() => { game.combat = combat; });
  game.combat = OTHER;
  const { launch } = await render(f, users.attacker);
  assert.equal(launch.disabled, false);
});

test("clic del jugador recién recargado: pide la operación original y el daño ocurre una sola vez", async t => {
  const f = await openDamage(t);
  const operationId = f.operationId;
  const before = f.totals();
  reload();
  const { launch } = await render(f, users.attacker);

  const requests = [];
  t.mock.method(game.socket, "emit", (_channel, message) => { if (message.action === "mtrolExecuteResolvedDamage") requests.push(message); });
  state.rolls = [7, 5];
  const click = launch.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(launch.disabled, true);
  const request = requests[0];
  assert.equal(request.payload.operationId, operationId, "identidad persistida, no una inventada");

  // Lado del Primary GM: el mismo pedido llega dos veces.
  game.user = users.gm;
  await f.recover();
  const send = () => dispatchActionSocketCommand({ ...request, requestingUserId: users.attacker.id });
  const [first, second] = await Promise.all([send(), send()]);
  assert.deepEqual(first.result.damageResult, second.result.damageResult);
  const after = f.totals();
  assert.deepEqual([after.hp, after.mp, after.turns, after.rolled], [13, before.mp - 1, before.turns + 1, 2]);

  game.user = users.attacker;
  handleSocketResponse({ action: "mtrolSocketResponse", requestId: request.requestId, targetUserId: users.attacker.id,
    ok: true, result: first.result });
  await click;
  reload();
  assert.equal((await render(f, users.attacker)).launch, null, "recargar después no lo devuelve");
  assert.deepEqual(f.totals(), after);
});

test("cambio de autoridad: el nuevo Primary conserva el derecho y sólo él lo ejecuta", async t => {
  const f = await openDamage(t);
  const before = f.totals();
  relieve();
  const { launch } = await render(f, users.relief);
  assert.ok(launch);
  await f.pass();
  state.rolls = [7, 5];
  await launch.click();
  const after = f.totals();
  assert.deepEqual([after.hp, after.mp, after.turns, after.rolled], [13, before.mp - 1, before.turns + 1, 2]);
  reload();
  assert.equal((await render(f, users.gm)).launch, null);
  assert.equal((await render(f, users.attacker)).launch, null);
});

test("clic del Primary antes de terminar la carga: se rechaza sin efectos y el botón queda utilizable", async t => {
  const f = await openDamage(t);
  const before = f.totals();
  reload();
  const { launch } = await render(f, users.gm);
  await launch.click();
  assert.deepEqual(f.totals(), before);
  assert.equal(launch.disabled, false);
  await f.recover();
  state.rolls = [7, 5];
  await launch.click();
  assert.equal(f.totals().hp, 13);
});

/** Tarjeta en pantalla con LANZAR habilitado; el derecho cambia después de dibujarla. */
async function mounted(t, user = users.gm, { jquery = false } = {}) {
  const f = await openDamage(t);
  reload();
  const { launch } = await render(f, user, { jquery });
  const view = onScreen(t, launch);
  game.ready = true;
  if (user === users.gm) await f.recover();
  assert.equal(launch.disabled, false);
  assert.equal(launch.listeners.size, 1);
  const stored = combat.flags.mtrol.runtime.pendingActions[f.id];
  const requests = [];
  t.mock.method(game.socket, "emit", (_channel, message) => { if (message.action === "mtrolExecuteResolvedDamage") requests.push(message); });
  return { f, launch, view, stored, requests, before: f.totals() };
}
/** Foundry avisa a todos los clientes de cada escritura del Combat. */
async function combatUpdated(changes = { flags: { mtrol: { runtime: { pendingActions: {} } } } }) {
  for (const hook of state.hooks.get("updateCombat") ?? []) await hook(combat, changes, {}, users.gm.id);
}
function assertWithdrawn(launch, label) {
  assert.equal(launch.disabled, true, label);
  assert.match(launch.textContent, /no disponible/i, label);
  assert.match(launch.title, /ya no/i, label);
}
const GONE = ["cancelled", "applied", "rolling", "close-pending", "recovery-required"];

for (const status of GONE) {
  test(`derecho ${status} con la tarjeta en pantalla: ir a otro combate y volver no deja LANZAR habilitado`, async t => {
    const { f, launch, view, stored, before } = await mounted(t);
    stored.damage.status = status;
    await view(OTHER);
    assert.equal(launch.disabled, true);
    await view(combat);
    assertWithdrawn(launch, status);
    assert.deepEqual(f.totals(), before);
  });

  test(`derecho ${status}: se retira al llegar el cambio, sin tocar el tracker, para el GM y el ganador`, async t => {
    for (const user of [users.gm, users.attacker]) for (const jquery of [false, true]) {
      const { f, launch, stored, before } = await mounted(t, user, { jquery });
      stored.damage.status = status;
      await combatUpdated();
      assertWithdrawn(launch, `${status} (${user.id})`);
      assert.deepEqual(f.totals(), before);
    }
  });

  test(`derecho ${status}: un clic tardío no pide ni ejecuta el daño`, async t => {
    for (const user of [users.gm, users.attacker]) {
      const { f, launch, stored, requests, before } = await mounted(t, user);
      stored.damage.status = status;
      await launch.click();
      assertWithdrawn(launch, `${status} (${user.id})`);
      assert.equal(requests.length, 0);
      assert.deepEqual(f.totals(), before);
    }
  });
}

test("la oposición o su Combat desaparecen con la tarjeta en pantalla: LANZAR se retira", async t => {
  const first = await mounted(t);
  delete combat.flags.mtrol.runtime.pendingActions[first.f.id];
  await combatUpdated();
  assertWithdrawn(first.launch, "sin registro");

  const second = await mounted(t);
  const { combats } = game;
  t.after(() => { game.combats = combats; });
  game.combats = new Map();
  for (const hook of state.hooks.get("deleteCombat") ?? []) await hook(combat);
  assertWithdrawn(second.launch, "sin Combat");
});

test("si el derecho vuelve a estar disponible, el botón se recupera y lanza una sola vez", async t => {
  const { f, launch, view, stored, before } = await mounted(t);
  stored.damage.status = "rolling";
  await combatUpdated();
  assertWithdrawn(launch, "rolling");
  await view(OTHER);
  stored.damage.status = "available";
  await combatUpdated();
  assert.match(launch.textContent, /combate/i, "sigue mirando otro combate");
  await view(combat);
  assert.deepEqual([launch.disabled, launch.textContent, launch.title], [false, "LANZAR DAÑO", ""]);
  state.rolls = [7, 5];
  await Promise.all([launch.click(), launch.click()]);
  const after = f.totals();
  assert.deepEqual([after.hp, after.mp, after.turns, after.rolled], [13, before.mp - 1, before.turns + 1, 2]);
  await combatUpdated();
  assert.equal(launch.disabled, true);
});

test("un lanzamiento en curso conserva su botón bloqueado cuando llegan los avisos del Combat", async t => {
  const { launch } = await mounted(t);
  launch.disabled = true;
  await combatUpdated();
  assert.deepEqual([launch.disabled, launch.textContent], [true, "LANZAR DAÑO"]);
});

test("cambios del Combat ajenos a las oposiciones no releen las tarjetas", async t => {
  const { launch, stored } = await mounted(t);
  let reads = 0;
  const { document } = globalThis;
  globalThis.document = { querySelectorAll: () => { reads += 1; return [launch]; } };
  t.after(() => { globalThis.document = document; });
  stored.damage.status = "available";
  await combatUpdated({ round: 2 });
  await combatUpdated({ flags: { mtrol: { otro: true } } });
  assert.equal(reads, 0);
});
