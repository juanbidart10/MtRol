// FG-H12 — Dobles de Foundry para interrumpir respuestas de oposición.
// `combat.update` combina objetos como Foundry (los campos omitidos se
// conservan) y puede "morir" tras un checkpoint: desde ese punto ninguna
// escritura del cliente llega al servidor, igual que en una recarga.
import assert from "node:assert/strict";

const clone = value => value === undefined ? undefined : structuredClone(value);
const isPlain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
let counter = 0;

function merge(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (isPlain(value) && isPlain(target[key])) merge(target[key], value);
    else target[key] = clone(value);
  }
  return target;
}

function setByPath(target, path, value) {
  const parts = path.split(".");
  const last = parts.pop();
  const parent = parts.reduce((current, part) => (current[part] ??= {}), target);
  parent[last] = clone(value);
}

export const state = { dead: false, rolls: [], rolled: 0, messages: [], hooks: new Map(), registry: new Map(), onRuntime: null, beforeRoll: null,
  // E1: cada escritura que llega al servidor avisa antes y después. `onWrite`
  // puede relevar al GM o fallar para simular una respuesta perdida.
  onWrite: null };

async function send(kind, detail, write) {
  if (state.dead) throw new Error("CLIENT_GONE");
  await state.onWrite?.({ phase: "before", kind, detail });
  const result = await write();
  await state.onWrite?.({ phase: "after", kind, detail });
  return result;
}

globalThis.foundry = { utils: {
  randomID: () => `fgh12-${++counter}`, deepClone: clone, duplicate: clone,
  escapeHTML: value => String(value ?? ""), mergeObject: (a, b) => Object.assign(a, b)
} };

class FakeRoll {
  constructor(formula) { this.formula = formula; this.total = null; this.dice = []; }
  async evaluate() {
    if (state.dead) throw new Error("CLIENT_GONE");
    state.rolled += 1;
    await state.beforeRoll?.();
    const next = state.rolls.shift();
    assert.notEqual(next, undefined, `Tirada inesperada: ${this.formula}`);
    // Una lista son varios dados en la misma tirada.
    const results = [next].flat();
    this.total = results.reduce((sum, result) => sum + result, 0);
    this.dice = [{ faces: 20, results: results.map(result => ({ result, active: true })) }];
    return this;
  }
  async render() { return `<div class="dice-roll">${this.total}</div>`; }
  toJSON() {
    return { class: "Roll", formula: this.formula, total: this.total, evaluated: true,
      terms: this.dice.map(die => ({ class: "Die", number: 1, faces: die.faces, results: clone(die.results) })) };
  }
  static fromData(data) {
    const roll = new FakeRoll(data.formula);
    roll.total = data.total;
    roll.dice = (data.terms ?? []).map(term => ({ faces: term.faces, results: clone(term.results ?? []) }));
    return roll;
  }
}
globalThis.Roll = FakeRoll;

class Collection extends Map {
  constructor(values) { super(values.map(value => [value.id, value])); }
  get contents() { return [...this.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
  some(fn) { return this.contents.some(fn); }
  map(fn) { return this.contents.map(fn); }
  [Symbol.iterator]() { return this.values(); }
}

export const users = {
  gm: { id: "gm-m", isGM: true, active: true },
  // Id menor: al activarse pasa a ser el Primary GM.
  relief: { id: "a-gm", isGM: true, active: false },
  // Id mayor: GM secundario.
  secondary: { id: "z-gm", isGM: true, active: true },
  attacker: { id: "attacker-owner", isGM: false, active: true },
  defender: { id: "defender-owner", isGM: false, active: true }
};

export const combat = {
  id: "combat-fgh12", flags: {},
  async update(changes) {
    return send("runtime", changes["flags.mtrol.runtime"], () => {
      this.flags.mtrol ??= {};
      this.flags.mtrol.runtime = merge(this.flags.mtrol.runtime ?? {}, changes["flags.mtrol.runtime"]);
      state.onRuntime?.(this.flags.mtrol.runtime);
      return this;
    });
  }
};

globalThis.game = {
  user: users.gm, users: new Collection(Object.values(users)), socket: { on() {}, emit() {} }, dice3d: null,
  combat, combats: new Map([[combat.id, combat]]), modules: new Map(), mtrol: {},
  messages: { get contents() { return state.messages; }, get: id => state.messages.find(message => message.id === id) ?? null }
};
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.Hooks = { on(name, fn) { state.hooks.set(name, [...(state.hooks.get(name) ?? []), fn]); } };
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({ actor: actor?.id ?? null }),
  create(data) {
    return send("message", data, () => {
      const message = { id: `message-${++counter}`, ...data, async update(changes) { return Object.assign(message, changes); } };
      state.messages.push(message);
      return message;
    });
  }
};
globalThis.fromUuid = async uuid => state.registry.get(uuid) ?? null;

const [actions, damage, turn, foundation, receipts, cache] = await Promise.all([
  import("../../scripts/actions/action-engine.js"),
  import("../../scripts/actions/action-damage-engine.js"),
  import("../../scripts/combat/turn-system.js"),
  import("../../scripts/runtime/runtime-foundation.js"),
  import("../../scripts/runtime/receipt-store.js"),
  import("../../scripts/actions/pending-action-cache.js")
]);
export { actions, damage, turn, foundation };
foundation.recoveryCoordinator.configure({
  hydrateCache: actions.hydratePendingActionsFromRuntime,
  recoverPresentation: actions.recoverPendingActionPresentation
});

function createItem(id, system) {
  const item = { id, uuid: `Item.${id}`, name: id, type: "competencia", flags: {},
    system: { formula: "1d20", oppositionType: "free", effectDuration: 1, effectIntensity: 0, usaDanioLocalizado: true, ...system },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    async setFlag(scope, key, value) { (this.flags[scope] ??= {})[key] = clone(value); },
    update: changes => send("item", changes, () => {
      for (const [path, value] of Object.entries(changes)) setByPath(item, path, value);
      return item;
    }) };
  state.registry.set(item.uuid, item);
  return item;
}

function createActor(id, owner, items, mp) {
  const actor = {
    id, uuid: `Actor.${id}`, name: id, type: "personaje", items: new Collection(items), flags: { mtrol: { mpStacks: {} } },
    system: { identidad: { classId: "guerrero" }, atributos: { fuerza: 3 }, recursos: { dharma: 0, karma: 0 },
      vitales: { hp: { value: 20, max: 20 }, mp: { value: mp, max: 30 } },
      equipamiento: Object.fromEntries(["cabeza", "cuello", "hombros", "brazos", "pecho", "piernas", "pies", "manoIzq", "manoDer", "extra"].map(key => [key, ""])) },
    get isOwner() { return game.user.isGM || game.user.id === owner.id; },
    testUserPermission: (user, level) => level === "OWNER" && (user?.isGM || user?.id === owner.id),
    getRollData: () => clone(actor.system), getActiveTokens: () => [],
    getFlag: (scope, key) => actor.flags[scope]?.[key],
    async setFlag(scope, key, value) { (actor.flags[scope] ??= {})[key] = clone(value); },
    statuses: new Set(), effects: [],
    toggleStatusEffect: (id, { active }) => send("status", { id, active }, () => {
      if (active) actor.statuses.add(id); else actor.statuses.delete(id);
      return true;
    }),
    deleteEmbeddedDocuments: (_type, ids) => send("delete", ids, () => { ids.forEach(id => actor.items.delete(id)); return ids; }),
    update: changes => send("actor", { id, changes }, () => {
      for (const [path, value] of Object.entries(changes)) setByPath(actor, path, value);
      return actor;
    })
  };
  state.registry.set(actor.uuid, actor);
  return actor;
}

export const runtime = () => combat.flags.mtrol.runtime;
export const receiptOf = transactionId => receipts.getReceiptFromRuntime(runtime(), transactionId);
export const mpOf = actor => actor.system.vitales.mp.value;

/** Oposición en espera con dos respuestas: Contraataque (5 MP) y Esquiva. */
export async function openOpposition(t, { mp = 10, attackSystem = {}, counterSystem = {}, attackerMp = 30, attackerRoll = { total: 8 }, declaredMode = null, create = {} } = {}) {
  const id = `case-${++counter}`;
  Object.assign(state, { dead: false, rolls: [], rolled: 0, onRuntime: null, beforeRoll: null, onWrite: null });
  users.gm.active = true;
  users.relief.active = false;
  game.user = users.gm;
  combat.flags = {};
  const attack = createItem(`attack-${id}`, { categoria: "combate", actionType: "attack", resolutionResult: "damage",
    effect: "damage", damageType: "physical", requiresOpposition: true, danio: "1d6", damageFormula: "1d6", ejecutaDanio: true, ...attackSystem });
  const counter5 = createItem(`counter-${id}`, { categoria: "contraataque", actionType: "attack", effect: "damage",
    damageType: "physical", danio: "1d6", damageFormula: "1d6", ejecutaDanio: true, ...counterSystem });
  const dodge = createItem(`dodge-${id}`, { categoria: "combate", actionType: "defense", resolutionResult: "movement", defenseType: "dodge", effect: "none" });
  const attacker = createActor(`attacker-${id}`, users.attacker, [attack], attackerMp);
  const defender = createActor(`defender-${id}`, users.defender, [counter5, dodge], mp);
  const combatant = { id: `combatant-${id}`, actor: attacker, flags: { mtrol: {} },
    getFlag(scope, key) { return this.flags[scope]?.[key]; },
    setFlag(scope, key, value) {
      return send(key, value, () => { (this.flags[scope] ??= {})[key] = clone(value); });
    } };
  Object.assign(combat, { started: true, round: 1, turn: 0, combatant, combatants: [combatant], turns: [combatant],
    nextTurnCalls: 0, nextTurn() { return send("nextTurn", null, () => { this.nextTurnCalls += 1; }); } });
  turn.configureTurnActionIntegration({
    getPendingOppositionForActor: actions.getPendingOppositionForActor,
    getReactionMovementForActor: actions.getReactionMovementForActor,
    completeReactionMovementAuthoritative: actions.completeReactionMovementAuthoritative
  });
  await turn.startCombatantTurnAuthoritative(combatant, turn.getTurnContext());
  const pending = await actions.createPendingActionAuthoritative({
    id: `pending-${id}`, sourceActorUuid: attacker.uuid, sourceItemId: attack.id, targetActorUuid: defender.uuid, attackerRoll, declaredMode, ...create
  }, { requestingUserId: users.attacker.id });
  t.after(() => { state.dead = false; state.onRuntime = null; state.beforeRoll = null; state.onWrite = null; users.relief.active = false; game.user = users.gm; });

  const fixture = {
    id: pending.id, attacker, defender, attack, counter: counter5, dodge, combatant,
    persisted: () => runtime().pendingActions[pending.id],
    card: () => state.messages.findLast(message => message.flags?.mtrol?.pendingActionId === pending.id)?.content ?? "",
    activation: transactionId => receiptOf(`${transactionId}:activation`),
    respond: (transactionId, options = {}) => actions.attachDefenseRollAuthoritative({
      pendingActionId: pending.id, defenderActorUuid: defender.uuid, defenseItemId: (options.item ?? counter5).id,
      executeRoll: options.defenderRoll == null, defenderRoll: options.defenderRoll ?? null, transactionId,
      selectedCapability: options.selectedCapability ?? null, mode: options.mode ?? null, requestingUserId: options.userId ?? users.defender.id
    }),
    decide: options => actions.decideResponseAttempt(pending.id, options),
    recover: (user = game.user) => foundation.recoveryCoordinator.recover(combat, { isPrimaryGM: true, authorityUserId: user.id }),
    /** Corta el cliente justo después de persistir el checkpoint indicado. */
    async interrupt(checkpoint, transactionId = "r1", options = {}) {
      state.onRuntime = data => {
        const receipt = receipts.getReceiptFromRuntime(data, `${transactionId}:activation`);
        const reached = checkpoint === "opened" ? data.pendingActions[pending.id]?.responseAttempt?.state === "open"
          : checkpoint === "mp-write-intent" ? receipts.getReceiptFromRuntime(data, `${transactionId}:activation:mp`)?.checkpoints?.["resource-write-intent"]
          : receipt?.checkpoints?.[checkpoint];
        if (reached) state.dead = true;
      };
      await assert.rejects(fixture.respond(transactionId, options));
      assert.equal(state.dead, true, `No se alcanzó ${checkpoint}`);
      reload();
    },
    async interruptAndRecover(checkpoint, transactionId, options) {
      await fixture.interrupt(checkpoint, transactionId, options);
      await fixture.recover();
    }
  };
  return fixture;
}

/** Otro cliente (o el mismo tras recargar): sin memoria de operaciones en curso. */
export function reload() {
  state.dead = false;
  state.onRuntime = null;
  state.onWrite = null;
  forgetLocalOperations();
  cache.pendingActionCache.actions.clear();
}

export function forgetLocalOperations() {
  foundation.transactionCoordinator.inFlight.clear();
  foundation.transactionCoordinator.operationQueues.clear();
  foundation.runtimeRepository.mutationQueues.clear();
  cache.pendingActionCache.attachingDefense.clear();
  cache.pendingActionCache.resolving.clear();
}

/** Relevo: `a-gm` se conecta y pasa a ser Primary en otro cliente. */
export function relieve() {
  users.relief.active = true;
  game.user = users.relief;
  reload();
}
