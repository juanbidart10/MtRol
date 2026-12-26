import test from "node:test";
import assert from "node:assert/strict";

// TRADE-OPEN-RACE-01: el primer comercio tras cargar la página abría dos ventanas para la
// misma sesión (llamadas casi simultáneas a openTradeApp durante el import diferido). La
// registrada quedaba sin dibujar y la visible dejaba de recibir actualizaciones ("REQUESTED").

// Valores de ApplicationV2.RENDER_STATES en Foundry v14.
const RENDER_STATES = Object.freeze({ ERROR: -3, CLOSING: -2, CLOSED: -1, NONE: 0, RENDERING: 1, RENDERED: 2 });

class FakeApplicationV2 {
  static RENDER_STATES = RENDER_STATES;
  constructor(options = {}) { this.options = options; this.renders = []; this.rendered = false; this.state = RENDER_STATES.NONE; }
  render(options = {}) {
    this.renders.push(options);
    if (options.force) { this.rendered = true; this.state = RENDER_STATES.RENDERED; }
    return this;
  }
  bringToTop() {}
  async close() { this.rendered = false; this.options?.onClosed?.(); return true; }
  async _prepareContext() { return {}; }
  _onRender() {}
}

globalThis.foundry = {
  applications: { api: { ApplicationV2: FakeApplicationV2, HandlebarsApplicationMixin: Base => class extends Base {} } },
  utils: { duplicate: v => structuredClone(v), deepClone: v => structuredClone(v), mergeObject: (l, r) => ({ ...l, ...r }), randomID: () => "race-op" }
};
globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };
globalThis.Hooks = { on() {}, callAll() {} };
const userA = { id: "player-a", name: "Jugador A", isGM: false, active: true };
const users = [userA]; users.get = id => users.find(u => u.id === id) ?? null;
globalThis.game = { user: userA, users, mtrol: { trade: {} } };

const runtime = await import("../scripts/trade/trade-runtime.js");
const { configureTradeRuntimeApi, openTradeApp, getOpenTradeApp, countOpenTradeApps, closeAllTradeApps } = runtime;

const session = { id: "race-session", state: "REQUESTED", participants: { participantA: { userId: userA.id } } };
configureTradeRuntimeApi({ getSession: () => session, getMyTradeView: async () => ({ session }) });

test("TRADE-OPEN-RACE-01 · aperturas simultáneas de la misma sesión comparten una sola ventana", async () => {
  await closeAllTradeApps();
  const [first, second, third] = await Promise.all([
    openTradeApp(session.id), openTradeApp(session.id), openTradeApp(session.id)
  ]);
  assert.ok(first);
  assert.equal(second, first);
  assert.equal(third, first);
  assert.equal(getOpenTradeApp(session.id), first, "la ventana registrada es la que se dibujó");
  assert.equal(countOpenTradeApps(), 1);
  assert.equal(first.rendered, true);
  await closeAllTradeApps();
});

test("TRADE-OPEN-RACE-01 · la ventana registrada recibe la actualización posterior (aceptación)", async () => {
  await closeAllTradeApps();
  const [app] = await Promise.all([openTradeApp(session.id), openTradeApp(session.id)]);
  const before = app.renders.length;
  session.state = "NEGOTIATING";
  const again = await openTradeApp(session.id);
  assert.equal(again, app);
  assert.equal(app.renders.length, before + 1);
  assert.equal(app.rendered, true);
  session.state = "REQUESTED";
  await closeAllTradeApps();
});

test("TRADE-OPEN-RACE-01 · una ventana registrada que nunca se dibujó se dibuja con force", async () => {
  await closeAllTradeApps();
  const app = await openTradeApp(session.id);
  app.rendered = false; app.state = RENDER_STATES.NONE; // Foundry abandonó el primer dibujo
  await openTradeApp(session.id);
  assert.equal(app.rendered, true);
  assert.deepEqual(app.renders.at(-1), { force: true });
  await closeAllTradeApps();
});

test("TRADE-OPEN-RACE-01 · una actualización mientras el jugador cierra la ventana no la reabre", async () => {
  await closeAllTradeApps();
  const app = await openTradeApp(session.id);
  for (const closing of [RENDER_STATES.CLOSING, RENDER_STATES.CLOSED]) {
    app.rendered = false; app.state = closing;
    const count = app.renders.length;
    await openTradeApp(session.id);
    assert.equal(app.renders.length, count + 1);
    assert.notDeepEqual(app.renders.at(-1), { force: true }, `estado ${closing} no fuerza el dibujo`);
    assert.equal(app.rendered, false);
  }
  await closeAllTradeApps();
});
