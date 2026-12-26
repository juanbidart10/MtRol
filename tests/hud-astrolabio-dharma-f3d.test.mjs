// HUD Astrolabio · Fase 3D · Dharma en el HUD (PLAN-INTEGRACION AST-03, A-R2-02, A-R3-01/02, A-R4-01/03,
// R2.5/R2.6). Máquina IDLE/ARMED/PROMPTING/EXECUTING/INVALIDATED con intentId único, invalidación
// irreversible, absorción del gesto siguiente y descarte de resoluciones tardías. GO de Dirección 25/12.
// La hoja falsa replica la semántica de 3E: clave con dueño `${actionKey}#${intentId}` y revalidación
// síncrona (`control.mtrolRevalidate`) en el handler. Los espías cuentan selector, handler y gasto leído.
import test from "node:test";
import assert from "node:assert/strict";

const storage = await import("../scripts/ui/hud/action-hud-storage.js");
const actions = await import("../scripts/ui/hud/action-hud-actions.js");
const controllerModule = await import("../scripts/ui/hud/action-hud-controller.js");

const forbidden = name => () => { throw new Error(`${name} no debe llamarse`); };

function createUser({ id = "user-a" } = {}) {
  const flags = {};
  const user = {
    id, isGM: false, flags,
    getFlag(scope, key) {
      return key.split(".").reduce((node, part) => node?.[part], flags[scope]);
    },
    async setFlag(scope, key, value) {
      const parts = key.split(".");
      let node = (flags[scope] ??= {});
      for (const part of parts.slice(0, -1)) node = (node[part] ??= {});
      node[parts.at(-1)] = structuredClone(value);
    },
    async update() { return user; }
  };
  return user;
}

function createSettings() {
  const values = new Map(), registered = new Map(), writes = [];
  return {
    values, registered, writes,
    register(scope, key, config) { registered.set(`${scope}.${key}`, config); },
    get(scope, key) {
      const id = `${scope}.${key}`;
      return values.has(id) ? values.get(id) : registered.get(id)?.default;
    },
    async set(scope, key, value) { writes.push({ key, value }); values.set(`${scope}.${key}`, value); return value; }
  };
}

function createItem({ id = "comp1", name = "Tajo" } = {}) {
  return Object.freeze({ id, name, type: "competencia", img: "icons/x.svg", system: Object.freeze({ rol: "ofensiva" }) });
}

function createActor({ id = "a1", sheet }) {
  const list = [createItem()];
  return {
    id, uuid: `Actor.${id}`, type: "personaje", name: id, isOwner: true,
    system: { identidad: { classId: "guerrero" }, atributos: { fuerza: 3 }, recursos: { dharma: 3 } },
    items: Object.assign(list, { get: itemId => list.find(item => item.id === itemId) ?? null }),
    update: forbidden("actor.update"), setFlag: forbidden("actor.setFlag"),
    sheet
  };
}

function createEngine() {
  return {
    getSheet: actor => actor.sheet,
    prepareExecutableItemData: () => ({
      mtrolRollFormula: "1d10 + @atributos.fuerza", mtrolMpCost: 0, mtrolMpStackable: false, mtrolMpStack: 0,
      mtrolRoleLabel: "Ofensiva", mtrolActionAvailable: true, mtrolActionUnavailableReason: "", mtrolDharmaEligible: true
    }),
    getTurnContext: () => ({ combatId: null, round: 0 }),
    getItemCooldownStatus: () => ({ configured: 0, available: true }),
    getActionDefinition: () => ({ requiresOpposition: false, capabilities: [] }),
    getDamageFormula: () => "",
    calcularConsumoMP: () => ({ costoTotal: 0 }),
    getActionGuard: () => ({ allowed: true }),
    findSpecialAbilitySlotForItem: () => null,
    classifyCombatActionNature: () => null,
    getTargetToken: () => null
  };
}

const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

// Hoja falsa con la semántica de 3E. `pending` guarda un selector por llamada para resolverlo a mano.
function createSheet() {
  const sheet = {
    calls: [], pending: [], handled: [], invalid: [],
    _mtrolPreparedDharmaSpends: new Map(),
    _getDharmaActionControl: event => event?.currentTarget?.closest?.(".mtrol-dharma-action") ?? null,
    _preparedDharmaKey(control) {
      const key = control?.dataset?.mtrolActionKey;
      if (!key) return null;
      const intent = control.dataset.mtrolDharmaIntent;
      return intent ? `${key}#${intent}` : key;
    },
    _getPreparedDharmaSpend(event) {
      const key = this._preparedDharmaKey(this._getDharmaActionControl(event));
      return key ? this._mtrolPreparedDharmaSpends.get(key) ?? null : null;
    },
    _updatePreparedDharmaState(key, context = null) {
      if (!key) return;
      if (context) this._mtrolPreparedDharmaSpends.set(key, context);
      else this._mtrolPreparedDharmaSpends.delete(key);
    },
    async _onPrepareDharma(event) {
      const control = this._getDharmaActionControl(event);
      const key = this._preparedDharmaKey(control);
      sheet.calls.push({ name: "_onPrepareDharma", key });
      this._updatePreparedDharmaState(key, null);
      const gate = deferred();
      sheet.pending.push({ key, control, gate });
      const context = await gate.promise;
      if (context && (!control.dataset.mtrolDharmaIntent || control.mtrolRevalidate?.() === true)) {
        this._updatePreparedDharmaState(key, context);
      }
    },
    // Handler nativo: frontera fail-closed (A-R4-02 §5) y lectura del gasto del propio intento.
    async _onCompetenciaRoll(event) {
      const control = this._getDharmaActionControl(event);
      sheet.calls.push({ name: "_onCompetenciaRoll" });
      if (control?.dataset?.mtrolDharmaIntent && control.mtrolRevalidate?.() !== true) {
        sheet.invalid.push(control.dataset.mtrolDharmaIntent);
        const error = new Error("Intento de Dharma inválido.");
        error.reasonCode = "MTROL_DHARMA_INTENT_INVALID";
        throw error;
      }
      const spend = this._getPreparedDharmaSpend(event);
      sheet.handled.push({ spend, intentId: control?.dataset?.mtrolDharmaIntent ?? null });
      this._updatePreparedDharmaState(this._preparedDharmaKey(control), null);
      return true;
    },
    resolveNext(context) { sheet.pending.shift().gate.resolve(context); },
    resolveAt(index, context) { sheet.pending.splice(index, 1)[0].gate.resolve(context); }
  };
  return sheet;
}

const tick = () => new Promise(resolve => setImmediate(resolve));

function createFixture() {
  const sheetA = createSheet(), sheetB = createSheet();
  const actorA = createActor({ id: "aaaaaaaaaaaaaaa1", sheet: sheetA });
  const actorB = createActor({ id: "bbbbbbbbbbbbbbb2", sheet: sheetB });
  const notes = [];
  const notify = { warn: m => notes.push(["warn", m]), info: m => notes.push(["info", m]) };
  const user = createUser();
  const settings = createSettings();
  storage.registerActionHudSettings(settings, { scope: "user" });
  const service = actions.createActionHudService({ engine: createEngine(), notify, user });
  const activations = [];
  const spied = {
    ...service,
    activate: (...args) => { activations.push(args); return service.activate(...args); }
  };
  let current = actorA;
  let ids = 0;
  const app = { rendered: false, render() { this.rendered = true; }, close() { this.rendered = false; } };
  const controller = controllerModule.createActionHudController({
    user, settings, service: spied, resolveActor: () => current, createApp: () => app, notify,
    randomId: () => `intent${String(++ids).padStart(10, "0")}`
  });
  const assign = async (index, descriptor) => {
    for (const actor of [actorA, actorB]) {
      current = actor;
      await controller.assignFromDrop(0, index, JSON.stringify({ type: "MtrolHudAction", descriptor }));
    }
    current = actorA;
  };
  return {
    actorA, actorB, sheetA, sheetB, notes, user, controller, activations, app, settings,
    setActor: actor => { current = actor; },
    assign,
    state: () => controller.getDharmaState()
  };
}

async function ready() {
  const fx = createFixture();
  await fx.assign(0, { kind: "utility", utility: "burn-dharma" });
  await fx.assign(1, { kind: "item", itemId: "comp1" });
  // La misma acción en otra ranura: slotLockKey impide reentrar en la misma ranura, así que la concurrencia
  // de dos intentos sobre la misma acción (T31i/T31k) se produce desde dos ranuras.
  await fx.assign(2, { kind: "item", itemId: "comp1" });
  fx.activations.length = 0;
  return fx;
}
const spend = cost => ({ cost, formula: "1d10 + @atributos.fuerza", selectedDice: ["d0"] });

test("F3D T31f: BURN_DHARMA arma un intento único y el contexto refleja el mismo estado", async () => {
  const fx = await ready();
  assert.equal(fx.state().kind, "IDLE");
  assert.equal(await fx.controller.activateSlot(0), true);
  assert.equal(fx.state().kind, "ARMED");
  assert.match(fx.state().intent.intentId, /^intent\d{10}$/);
  assert.equal(fx.state().intent.actorUuid, fx.actorA.uuid);
  assert.equal(fx.state().intent.userId, fx.user.id);
  const context = fx.controller.buildContext();
  assert.equal(context.dharmaArmed, true);
  assert.equal(fx.controller.isDharmaArmed(), true);
  assert.equal(context.slots[0].armed, true, "aria-pressed de la ranura = estado del controlador");
  assert.equal(await fx.controller.activateSlot(0), true);
  assert.equal(fx.state().kind, "IDLE", "desarme consciente sin evidencia");
  assert.equal(fx.controller.buildContext().slots[0].armed, false);
});

test("F3D T31g: armar en A y activar en A con confirmación → exactamente un selector, un handler y el gasto del intento", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const intentId = fx.state().intent.intentId;
  const run = fx.controller.activateSlot(1);
  await tick();
  assert.equal(fx.state().kind, "PROMPTING");
  assert.equal(fx.sheetA.pending[0].key, `item:comp1#${intentId}`, "clave con dueño");
  fx.sheetA.resolveNext(spend(2));
  assert.equal(await run, true);
  assert.deepEqual(fx.sheetA.calls.map(c => c.name), ["_onPrepareDharma", "_onCompetenciaRoll"]);
  assert.deepEqual(fx.sheetA.handled, [{ spend: spend(2), intentId }]);
  assert.equal(fx.state().kind, "IDLE");
  assert.equal(fx.controller.isIntentInvalidated(intentId), true, "un intento consumido no se reutiliza");
  assert.equal(fx.sheetA._mtrolPreparedDharmaSpends.size, 0);
});

test("F3D T31b-1 (A-R4-03 caso 1): cambio A→B observado → INVALIDATED; 1.ª activación en B absorbida, 2.ª normal sin Dharma", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  fx.setActor(fx.actorB);
  assert.equal(fx.controller.observeDharmaIdentity(), true);
  assert.equal(fx.state().kind, "INVALIDATED");
  assert.equal(fx.state().evidence.reason, "ACTOR_CHANGED");
  assert.ok(fx.notes.some(([, m]) => /Dharma/.test(m)), "aviso visible");
  assert.equal(await fx.controller.activateSlot(1), false, "absorbida");
  assert.equal(fx.activations.length, 0);
  assert.equal(fx.sheetB.calls.length + fx.sheetA.calls.length, 0);
  assert.equal(fx.state().kind, "IDLE");
  assert.equal(await fx.controller.activateSlot(1), true);
  assert.equal(fx.activations.length, 1);
  assert.equal(fx.activations[0][2].dharma, false);
  assert.deepEqual(fx.sheetB.calls.map(c => c.name), ["_onCompetenciaRoll"]);
  assert.deepEqual(fx.sheetB.handled, [{ spend: null, intentId: null }]);
});

test("F3D T31b-2 (A-R4-03 caso 2): cambio detectado al activar → activación 1 cancelada, 2 absorbida, 3 normal", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  fx.setActor(fx.actorB);
  assert.equal(await fx.controller.activateSlot(1), false, "la afectada no ejecuta");
  assert.equal(fx.state().evidence.reason, "ACTOR_CHANGED_AT_ACTIVATION");
  assert.equal(fx.activations.length, 0);
  assert.equal(await fx.controller.activateSlot(1), false, "absorbida");
  assert.equal(fx.activations.length, 0);
  assert.equal(await fx.controller.activateSlot(1), true);
  assert.equal(fx.activations.length, 1);
  assert.equal(fx.activations[0][2].dharma, false);
  assert.equal(fx.sheetA.calls.length, 0, "nunca Dharma en B ni ejecución en A");
});

test("F3D T31c: pérdida de OWNER y HUD oculto invalidan; un rerender sin cambio de identidad no", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  fx.controller.rerender();
  fx.controller.buildContext();
  assert.equal(fx.state().kind, "ARMED", "rerender no invalida");
  fx.actorA.isOwner = false;
  assert.equal(fx.controller.observeDharmaIdentity(), true);
  assert.equal(fx.state().evidence.reason, "PERMISSION_LOST");
  fx.actorA.isOwner = true;

  const hidden = await ready();
  await hidden.controller.activateSlot(0);
  await hidden.controller.setEnabled(false);
  assert.equal(hidden.state().kind, "INVALIDATED");
  assert.equal(hidden.state().evidence.reason, "HUD_HIDDEN");
  assert.equal(hidden.activations.length, 0);
});

test("F3D T31d: con un selector abierto la misma ranura no reentra; otra ranura ejecuta sin Dharma y sin tocar el intento", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const intentId = fx.state().intent.intentId;
  const run = fx.controller.activateSlot(1);
  await tick();
  assert.equal(fx.controller.isDharmaArmed(), false, "en curso: ya no está armado para la siguiente");
  assert.equal(await fx.controller.activateSlot(0), false, "no se arma otro intento con uno en curso");
  assert.equal(await fx.controller.activateSlot(1), false, "slotLockKey: la misma ranura no reentra");
  assert.equal(await fx.controller.activateSlot(2), true, "otra ranura ejecuta");
  assert.deepEqual(fx.sheetA.handled, [{ spend: null, intentId: null }], "sin Dharma");
  fx.sheetA.resolveNext(spend(1));
  assert.equal(await run, true);
  assert.deepEqual(fx.sheetA.handled.at(-1), { spend: spend(1), intentId });
});

test("F3D T31e: selector cancelado → 0 handler, INVALIDATED(PROMPT_CANCELLED) y la siguiente activación absorbida", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const run = fx.controller.activateSlot(1);
  await tick();
  fx.sheetA.resolveNext(null);
  assert.equal(await run, false);
  assert.deepEqual(fx.sheetA.calls.map(c => c.name), ["_onPrepareDharma"]);
  assert.equal(fx.state().evidence.reason, "PROMPT_CANCELLED");
  assert.equal(await fx.controller.activateSlot(1), false);
  assert.equal(fx.activations.length, 1);
});

test("F3D T31h: A→B durante el selector, luego confirmado → 0 handler, preparación del intento ausente", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const intentId = fx.state().intent.intentId;
  const run = fx.controller.activateSlot(1);
  await tick();
  fx.setActor(fx.actorB);
  fx.controller.observeDharmaIdentity();
  assert.equal(fx.state().evidence.reason, "ACTOR_CHANGED_DURING_PROMPT");
  fx.sheetA.resolveNext(spend(2));
  assert.equal(await run, false);
  assert.deepEqual(fx.sheetA.calls.map(c => c.name), ["_onPrepareDharma"], "0 llamadas al handler");
  assert.equal(fx.sheetA._mtrolPreparedDharmaSpends.has(`item:comp1#${intentId}`), false);
  assert.equal(fx.controller.isIntentInvalidated(intentId), true);
});

test("F3D T31i: reloj constante; OWNER perdido o A→B→A durante el selector → descarte; rearme con id nuevo no afectado", async () => {
  const realNow = Date.now;
  Date.now = () => 1_000_000;
  try {
    const owner = await ready();
    await owner.controller.activateSlot(0);
    const run = owner.controller.activateSlot(1);
    await tick();
    owner.actorA.isOwner = false;
    owner.controller.observeDharmaIdentity();
    assert.equal(owner.state().evidence.reason, "PERMISSION_LOST_DURING_PROMPT");
    owner.actorA.isOwner = true;
    owner.sheetA.resolveNext(spend(1));
    assert.equal(await run, false);
    assert.equal(owner.sheetA.handled.length, 0);

    const aba = await ready();
    await aba.controller.activateSlot(0);
    const first = aba.state().intent.intentId;
    const runA = aba.controller.activateSlot(1);
    await tick();
    aba.setActor(aba.actorB);
    aba.controller.observeDharmaIdentity();
    aba.setActor(aba.actorA);
    aba.controller.observeDharmaIdentity();
    assert.equal(aba.controller.isIntentInvalidated(first), true, "volver a A no revalida");
    // Rearme inmediato con el mismo Date.now: intento nuevo, otro id.
    assert.equal(await aba.controller.activateSlot(0), true);
    const second = aba.state().intent.intentId;
    assert.notEqual(second, first);
    const runB = aba.controller.activateSlot(2);
    await tick();
    assert.equal(aba.sheetA.pending.length, 2);
    aba.sheetA.resolveAt(1, spend(3)); // segundo intento
    assert.equal(await runB, true);
    aba.sheetA.resolveAt(0, spend(1)); // resolución tardía del primero
    assert.equal(await runA, false);
    assert.deepEqual(aba.sheetA.handled, [{ spend: spend(3), intentId: second }], "un solo handler, gasto del segundo");
    assert.equal(aba.sheetA._mtrolPreparedDharmaSpends.size, 0, "la tardía no deja preparación");
    assert.equal(aba.controller.isIntentInvalidated(first), true, "el id sigue invalidado");
  } finally {
    Date.now = realNow;
  }
});

test("F3D T31j: desde INVALIDATED, limpiar la evidencia deja ejecutar; el rearme crea un id distinto", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const first = fx.state().intent.intentId;
  fx.setActor(fx.actorB);
  fx.controller.observeDharmaIdentity();
  assert.equal(fx.controller.clearDharmaEvidence(), true);
  assert.equal(await fx.controller.activateSlot(1), true, "tras limpiar ejecuta");
  fx.setActor(fx.actorA);
  await fx.controller.activateSlot(0);
  fx.setActor(fx.actorB);
  fx.controller.observeDharmaIdentity();
  fx.setActor(fx.actorA);
  assert.equal(await fx.controller.activateSlot(0), true, "rearme desde INVALIDATED");
  assert.equal(fx.state().kind, "ARMED");
  assert.notEqual(fx.state().intent.intentId, first);
});

test("F3D T31k/T31l: dos intentos sobre la misma acción y preparación nativa conservada", async () => {
  const fx = await ready();
  fx.sheetA._mtrolPreparedDharmaSpends.set("item:comp1", spend(5)); // preparación nativa N de la hoja
  await fx.controller.activateSlot(0);
  const first = fx.state().intent.intentId;
  const run1 = fx.controller.activateSlot(1);
  await tick();
  fx.setActor(fx.actorB);
  fx.controller.observeDharmaIdentity();
  fx.setActor(fx.actorA);
  await fx.controller.activateSlot(0);
  const second = fx.state().intent.intentId;
  const run2 = fx.controller.activateSlot(2);
  await tick();
  fx.sheetA.resolveAt(1, spend(2));
  assert.equal(await run2, true);
  fx.sheetA.resolveAt(0, spend(1));
  assert.equal(await run1, false);
  assert.deepEqual(fx.sheetA.handled, [{ spend: spend(2), intentId: second }]);
  assert.equal(fx.sheetA._mtrolPreparedDharmaSpends.has(`item:comp1#${first}`), false);
  assert.deepEqual(fx.sheetA._mtrolPreparedDharmaSpends.get("item:comp1"), spend(5), "N intacta");
});

test("F3D T31n (HUD): invalidación entre la confirmación y el handler → la frontera de la hoja cancela sin gasto", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const intentId = fx.state().intent.intentId;
  const original = fx.sheetA._onCompetenciaRoll.bind(fx.sheetA);
  fx.sheetA._onCompetenciaRoll = async event => {
    fx.setActor(fx.actorB);
    fx.controller.observeDharmaIdentity();
    return original(event);
  };
  const run = fx.controller.activateSlot(1);
  await tick();
  fx.sheetA.resolveNext(spend(2));
  assert.equal(await run, false);
  assert.deepEqual(fx.sheetA.invalid, [intentId]);
  assert.equal(fx.sheetA.handled.length, 0);
  assert.equal(fx.sheetA._mtrolPreparedDharmaSpends.has(`item:comp1#${intentId}`), false, "limpieza solo del intento");
  assert.equal(fx.state().kind, "INVALIDATED");
});

test("F3D: el control sintético lleva intento, usuario, actor y revalidación síncrona", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const intentId = fx.state().intent.intentId;
  const run = fx.controller.activateSlot(1);
  await tick();
  const control = fx.sheetA.pending[0].control;
  assert.equal(control.dataset.mtrolDharmaIntent, intentId);
  assert.equal(control.dataset.mtrolIntentUserId, fx.user.id);
  assert.equal(control.dataset.mtrolIntentActorUuid, fx.actorA.uuid);
  assert.equal(typeof control.mtrolRevalidate, "function");
  assert.equal(control.mtrolRevalidate(), true);
  fx.setActor(fx.actorB);
  assert.equal(control.mtrolRevalidate(), false, "revalida contra el actor actual, sin esperar al hook");
  fx.setActor(fx.actorA);
  fx.sheetA.resolveNext(null);
  await run;
});

test("F3D: retirada la guarda F2-H6 — con el intento terminado se puede rearmar y ejecutar otra vez", async () => {
  const fx = await ready();
  for (const cost of [1, 2]) {
    await fx.controller.activateSlot(0);
    const run = fx.controller.activateSlot(1);
    await tick();
    fx.sheetA.resolveNext(spend(cost));
    assert.equal(await run, true);
  }
  assert.deepEqual(fx.sheetA.handled.map(h => h.spend.cost), [1, 2]);
});

// R2 (revisión de Claude sobre d1c9482, P2): tras el despacho, un cambio de identidad no anuncia
// «No se ejecutó nada» ni absorbe la activación siguiente (R2.6 Q2.3); el id igual queda inválido.
test("F3D R2: cambio de identidad en EXECUTING después del despacho → sin aviso de cancelación ni absorción", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const intentId = fx.state().intent.intentId;
  const original = fx.sheetA._onCompetenciaRoll.bind(fx.sheetA);
  fx.sheetA._onCompetenciaRoll = async event => {
    const result = await original(event);       // despachado: gasto leído y tirada salida
    fx.setActor(fx.actorB);
    fx.controller.observeDharmaIdentity();
    fx.setActor(fx.actorA);
    return result;
  };
  const run = fx.controller.activateSlot(1);
  await tick();
  fx.sheetA.resolveNext(spend(2));
  assert.equal(await run, true);
  assert.deepEqual(fx.sheetA.handled, [{ spend: spend(2), intentId }]);
  assert.equal(fx.notes.some(([, m]) => /No se ejecutó nada/.test(m)), false, "no se afirma cero efectos");
  assert.equal(fx.state().kind, "IDLE");
  assert.equal(fx.controller.isIntentInvalidated(intentId), true);
  assert.equal(await fx.controller.activateSlot(1), true, "la siguiente activación no se absorbe");
});

// R2 (P2): con un cambio de identidad en EXECUTING antes del despacho, la frontera de la hoja cancela con su
// propio aviso; el controlador no agrega «No se ejecutó nada» por su cuenta.
test("F3D R2: cambio en EXECUTING antes del despacho → la hoja cancela; el controlador no duplica el aviso", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const original = fx.sheetA._onCompetenciaRoll.bind(fx.sheetA);
  fx.sheetA._onCompetenciaRoll = async event => {
    fx.setActor(fx.actorB);
    fx.controller.observeDharmaIdentity();
    return original(event);
  };
  const run = fx.controller.activateSlot(1);
  await tick();
  fx.sheetA.resolveNext(spend(2));
  assert.equal(await run, false);
  assert.equal(fx.sheetA.handled.length, 0);
  const cancelled = fx.notes.filter(([, m]) => /Se canceló el Dharma armado/.test(m));
  assert.equal(cancelled.length, 0, "el aviso es el de la hoja");
  assert.equal(fx.state().kind, "INVALIDATED");
});

// R2 (P2): en hud.js la revalidación de identidad no depende de que el Actor siga siendo el del HUD
// (al perder OWNER `getActor()` ya no lo devuelve).
test("F3D R2: hud.js revalida el Dharma en updateActor/deleteActor sin filtrar por el Actor actual del HUD", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../scripts/ui/hud.js", import.meta.url), "utf8");
  for (const hook of ["updateActor", "deleteActor"]) {
    const line = source.split("\n").find(l => l.includes(`Hooks.on("${hook}"`));
    assert.ok(line, hook);
    assert.match(line, /=>\s*\{\s*observeDharmaIdentity\(\);/, `${hook}: observeDharmaIdentity antes del filtro`);
  }
});

// R3 (segunda ronda de la revisión de Claude, P2-A): ocultar el HUD con la tirada ya despachada no anuncia
// «No se ejecutó nada» ni absorbe la activación siguiente; el id queda inválido igual.
test("F3D R3: HUD oculto en EXECUTING después del despacho → sin aviso de cancelación ni absorción", async () => {
  const fx = await ready();
  await fx.controller.activateSlot(0);
  const intentId = fx.state().intent.intentId;
  const original = fx.sheetA._onCompetenciaRoll.bind(fx.sheetA);
  fx.sheetA._onCompetenciaRoll = async event => {
    const result = await original(event);
    await fx.controller.setEnabled(false);
    return result;
  };
  const run = fx.controller.activateSlot(1);
  await tick();
  fx.sheetA.resolveNext(spend(2));
  assert.equal(await run, true);
  assert.equal(fx.notes.some(([, m]) => /No se ejecutó nada/.test(m)), false);
  assert.equal(fx.state().kind, "IDLE");
  assert.equal(fx.controller.isIntentInvalidated(intentId), true);
  await fx.controller.setEnabled(true);
  fx.app.rendered = true;
  assert.equal(await fx.controller.activateSlot(1), true, "la siguiente activación no se absorbe");
});

// R3 (P2-B, 3C / A-R2-04 §2): el atajo de ajustes abre el panel con el foco en su primer control, igual que el botón.
test("F3C R3: el atajo de ajustes pide el foco del panel al abrir y el del botón al cerrar", async () => {
  const fx = await ready();
  fx.controller.refresh();                     // crea y dibuja la app (contexto de teclas activo)
  const requests = [];
  fx.app.prepareConfigFocus = opening => requests.push(opening);
  assert.equal(fx.controller.handleSettingsKey(), true);
  assert.equal(fx.controller.isConfigMode(), true);
  assert.equal(fx.controller.handleSettingsKey(), true);
  assert.equal(fx.controller.isConfigMode(), false);
  assert.deepEqual(requests, [true, false]);
});

test("F3C R3: la app usa el mismo destino de foco para el botón y el atajo", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../scripts/ui/hud/action-hud-app.js", import.meta.url), "utf8");
  assert.match(source, /prepareConfigFocus\(opening\)\s*\{/);
  assert.match(source, /#onToggleConfig\(\)\s*\{[^}]*this\.prepareConfigFocus\(!this\.controller\.isConfigMode\(\)\)/);
});
