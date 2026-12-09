// CORE-01 R4 (Ola 1, A5) P1: consumo de MP ambiguo en la resolución de daño.
// El débito MP queda ligado a una identidad estable derivada de
// damage.transactionId (`<transactionId>:mp`, recibo resource.mp-cost ya
// existente). Antes de clasificar la operación como reintentable se consulta
// ese recibo: sin efecto ⇒ rechazo seguro; aplicado/confirmado ⇒ se reutiliza
// sin re-debitar; ambiguo ⇒ recovery-required. Harness idéntico al de R3
// (transporte real, timers simulados, sleep de dados inyectado).
import test from "node:test";
import assert from "node:assert/strict";
import { getReceiptFromRuntime } from "../scripts/runtime/receipt-store.js";

let randomCounter = 0;
let messageCounter = 0;

const warnings = [];
const socketEvents = [];
const socketHandlers = new Map();
const chatMessages = [];
const hookHandlers = new Map();
const uuidRegistry = new Map();
const rollQueue = [];

function deepClone(value) {
  return value === undefined
    ? undefined
    : structuredClone(value);
}

globalThis.foundry = {
  utils: {
    randomID: () => `flow-${++randomCounter}`,
    deepClone,
    duplicate: deepClone,
    escapeHTML: value => String(value ?? ""),
    mergeObject: (target, source) => Object.assign(target, source)
  }
};

class MockRoll {
  constructor(formula) {
    this.formula = formula;
    this.total = null;
    this.dice = [];
  }

  async evaluate() {
    const next = rollQueue.shift();

    if (!next) {
      throw new Error(`No hay resultado simulado para ${this.formula}`);
    }

    assert.equal(next.formula, this.formula);
    this.total = next.total;

    const simpleDie = /^1d(\d+)$/i.exec(this.formula);

    if (simpleDie) {
      this.dice = [{
        faces: Number(simpleDie[1]),
        results: [{
          result: next.total,
          active: true
        }]
      }];
    }

    return this;
  }

  async render({ flavor = "" } = {}) {
    return `
      <div class="dice-roll">
        <div class="dice-flavor">${flavor}</div>
        <h4 class="dice-total">${this.total}</h4>
      </div>
    `;
  }

  toJSON() {
    return {
      class: "Roll",
      formula: this.formula,
      total: this.total,
      evaluated: true,
      terms: this.dice.map(die => ({
        class: "Die",
        number: die.results.length,
        faces: die.faces,
        results: deepClone(die.results)
      }))
    };
  }

  static fromData(data) {
    const roll = new MockRoll(data.formula);
    roll.total = data.total;
    roll.dice = (data.terms ?? [])
      .filter(term => term.class === "Die")
      .map(term => ({
        faces: term.faces,
        results: deepClone(term.results ?? [])
      }));
    return roll;
  }
}

globalThis.Roll = MockRoll;

class MockUsers {
  constructor(users) {
    this.users = users;
    this.byId = new Map(users.map(user => [user.id, user]));
  }

  get(id) {
    return this.byId.get(id) ?? null;
  }

  filter(callback) {
    return this.users.filter(callback);
  }

  some(callback) {
    return this.users.some(callback);
  }

  [Symbol.iterator]() {
    return this.users[Symbol.iterator]();
  }
}

const gmUser = {
  id: "gm-a",
  name: "GM A",
  isGM: true,
  active: true
};

const gmUserB = {
  id: "gm-b",
  name: "GM B",
  isGM: true,
  active: false
};

// Id menor: al conectarse pasa a ser Primary aunque GM A siga activo.
const gmUserZero = {
  id: "gm-0",
  name: "GM 0",
  isGM: true,
  active: false
};

const attackerOwner = {
  id: "attacker-owner",
  isGM: false,
  active: true
};

const defenderOwner = {
  id: "defender-owner",
  isGM: false,
  active: true
};

const combat = {
  id: "combat-flow",
  flags: {},
  async update(changes) {
    this.flags.mtrol ??= {};
    this.flags.mtrol.runtime = deepClone(changes["flags.mtrol.runtime"]);
    return this;
  }
};

globalThis.game = {
  user: gmUser,
  users: new MockUsers([
    gmUser,
    gmUserB,
    gmUserZero,
    attackerOwner,
    defenderOwner
  ]),
  socket: {
    on(channel, handler) {
      socketHandlers.set(channel, handler);
    },
    emit(channel, data) {
      socketEvents.push({
        channel,
        data: deepClone(data)
      });
      routeSocket(deepClone(data));
    }
  },
  dice3d: null,
  combat,
  combats: new Map([[combat.id, combat]]),
  messages: {
    get: id => chatMessages.find(message => message.id === id) ?? null
  },
  mtrol: {}
};

const infos = [];
globalThis.ui = {
  notifications: {
    warn: message => warnings.push(message),
    info: message => infos.push(message),
    error: message => warnings.push(message)
  }
};

globalThis.Hooks = {
  on(name, handler) {
    const handlers = hookHandlers.get(name) ?? [];
    handlers.push(handler);
    hookHandlers.set(name, handlers);
  }
};

let chatCreateInterceptor = null;
globalThis.ChatMessage = {
  getSpeaker: ({ actor } = {}) => ({
    actor: actor?.id ?? null
  }),
  create: async data => {
    if (chatCreateInterceptor) await chatCreateInterceptor(data);
    const message = {
      id: `flow-message-${++messageCounter}`,
      ...data,
      async update(changes) {
        Object.assign(message, changes);
        return message;
      }
    };

    chatMessages.push(message);
    return message;
  }
};

globalThis.fromUuid = async uuid =>
  uuidRegistry.get(uuid) ?? null;

class MockItems {
  constructor(items = []) {
    this.values = new Map(items.map(item => [item.id, item]));
  }

  get(id) {
    return this.values.get(id) ?? null;
  }

  find(callback) {
    return Array.from(this.values.values()).find(callback);
  }

  filter(callback) {
    return Array.from(this.values.values()).filter(callback);
  }

  map(callback) {
    return Array.from(this.values.values()).map(callback);
  }

  delete(id) {
    return this.values.delete(id);
  }

  [Symbol.iterator]() {
    return this.values.values();
  }
}

function setByPath(target, path, value) {
  const parts = path.split(".");
  let current = target;

  for (const part of parts.slice(0, -1)) {
    current[part] ??= {};
    current = current[part];
  }

  current[parts.at(-1)] = value;
}

function createItem({
  id,
  name = id,
  type = "competencia",
  categoria,
  tipoObjeto = "general",
  actionType = null,
  formula = "1d20",
  resolutionResult = null,
  defenseType = null,
  effect = null,
  requiresOpposition = false,
  danio = "",
  ejecutaDanio = true,
  usaDanioLocalizado = true,
  damageResolution,
  damageMode,
  damageCostType,
  damageType = null,
  equipado = false,
  slot = "",
  defensa = 0
}) {
  const item = {
    id,
    uuid: `Item.${id}`,
    name,
    type,
    system: {
      tipoObjeto,
      ...(categoria ? { categoria } : {}),
      actionType,
      formula,
      ...(resolutionResult ? { resolutionResult } : {}),
      defenseType,
      effect,
      requiresOpposition,
      oppositionType: "free",
      effectDuration: 1,
      effectIntensity: 0,
      danio,
      damageFormula: danio,
      ejecutaDanio,
      usaDanioLocalizado,
      ...(damageResolution ? { damageResolution } : {}),
      ...(damageMode ? { damageMode } : {}),
      ...(damageCostType ? { damageCostType } : {}),
      damageType,
      equipado,
      slot,
      defensa,
      defensaBase: defensa,
      peso: 1,
      cantidad: 1
    },
    async update(changes) {
      for (const [path, value] of Object.entries(changes)) {
        setByPath(item, path, value);
      }

      return item;
    }
  };

  uuidRegistry.set(item.uuid, item);
  return item;
}

function createActor({
  id,
  ownerIds = [],
  items = [],
  hp = 20,
  mp = 30,
  equipment = {}
}) {
  const actor = {
    id,
    uuid: `Actor.${id}`,
    name: id,
    type: "personaje",
    ownerIds: new Set(ownerIds),
    system: {
      identidad: { classId: "guerrero" },
      atributos: {
        fuerza: 3
      },
      vitales: {
        hp: {
          value: hp,
          max: hp
        },
        mp: {
          value: mp,
          max: mp
        }
      },
      recursos: {
        dharma: 0,
        karma: 0
      },
      equipamiento: {
        cabeza: "",
        cuello: "",
        hombros: "",
        brazos: "",
        pecho: "",
        piernas: "",
        pies: "",
        manoIzq: "",
        manoDer: "",
        extra: "",
        ...equipment
      }
    },
    flags: {
      mtrol: {
        mpStacks: {}
      }
    },
    items: new MockItems(items),
    get isOwner() {
      return game.user?.isGM || actor.ownerIds.has(game.user?.id);
    },
    testUserPermission(user, level) {
      return level === "OWNER" && (
        user?.isGM || actor.ownerIds.has(user?.id)
      );
    },
    getRollData() {
      return deepClone(actor.system);
    },
    getFlag(scope, key) {
      return actor.flags?.[scope]?.[key];
    },
    async setFlag(scope, key, value) {
      actor.flags[scope] ??= {};
      actor.flags[scope][key] = deepClone(value);
    },
    getActiveTokens() {
      return [];
    },
    async update(changes) {
      for (const [path, value] of Object.entries(changes)) {
        setByPath(actor, path, value);
      }

      return actor;
    },
    async deleteEmbeddedDocuments(documentName, ids) {
      assert.equal(documentName, "Item");

      for (const idToDelete of ids) {
        actor.items.delete(idToDelete);
      }

      return ids;
    }
  };

  uuidRegistry.set(actor.uuid, actor);
  return actor;
}

function createAttackSkill(id, {
  categoria,
  ejecutaDanio = true,
  danio = "1d6",
  damageResolution,
  damageMode,
  damageCostType,
  resolutionResult = "damage"
} = {}) {
  return createItem({
    id,
    name: `Ataque ${id}`,
    categoria,
    actionType: "attack",
    resolutionResult,
    damageType: "physical",
    effect: "damage",
    requiresOpposition: true,
    danio,
    ejecutaDanio,
    damageResolution,
    damageMode,
    damageCostType
  });
}

function createDefenseSkill(id) {
  return createItem({
    id,
    name: `Defensa ${id}`,
    actionType: "defense",
    resolutionResult: "movement",
    defenseType: "dodge",
    effect: "none"
  });
}

function createArmor(id, defensa = 4) {
  return createItem({
    id,
    name: `Armadura ${id}`,
    type: "objeto",
    tipoObjeto: "armadura",
    equipado: true,
    slot: "pecho",
    defensa
  });
}

function queueRoll(formula, total) {
  rollQueue.push({
    formula,
    total
  });
}

const actionModule =
  await import("../scripts/actions/action-engine.js");

const damageModule =
  await import("../scripts/actions/action-damage-engine.js");

const mpModule =
  await import("../scripts/combat/mp-engine.js");

const socketModule =
  await import("../scripts/core/sockets.js");

const runtimeFoundation =
  await import("../scripts/runtime/runtime-foundation.js");

const turnModule = await import("../scripts/combat/turn-system.js");
const presentationModule = await import("../scripts/actions/pending-action-presentation.js");

game.mtrol.actions = {
  getPendingAction: actionModule.getPendingAction,
  serializePendingAction: actionModule.serializePendingAction,
  receivePendingActionSync: actionModule.receivePendingActionSync,
  receivePendingActionCleared: actionModule.receivePendingActionCleared
};

async function createPending({
  suffix,
  attackerTotal,
  attackerMP = 30,
  categoria,
  ejecutaDanio = true,
  danio = "1d6",
  damageResolution,
  damageMode,
  damageCostType,
  resolutionResult,
  activateSource = false,
  defender = null
}) {
  const attackSkill = createAttackSkill(
    `attack-${suffix}`,
    {
      categoria,
      ejecutaDanio,
      danio,
      damageResolution,
      damageMode,
      damageCostType,
      resolutionResult
    }
  );

  const attacker = createActor({
    id: `attacker-${suffix}`,
    mp: attackerMP,
    ownerIds: [attackerOwner.id],
    items: [attackSkill]
  });

  const target = defender ?? createActor({
    id: `defender-${suffix}`,
    ownerIds: [defenderOwner.id],
    items: [createDefenseSkill(`defense-${suffix}`)]
  });

  let combatant = null;
  if (activateSource) {
    turnModule.configureTurnActionIntegration({
      getPendingOppositionForActor: actionModule.getPendingOppositionForActor,
      getReactionMovementForActor: actionModule.getReactionMovementForActor,
      completeReactionMovementAuthoritative: actionModule.completeReactionMovementAuthoritative
    });
    combatant = {
      id: `combatant-${suffix}`,
      actor: attacker,
      flags: { mtrol: {} },
      getFlag(scope, key) { return this.flags[scope]?.[key]; },
      async setFlag(scope, key, value) {
        this.flags[scope] ??= {};
        this.flags[scope][key] = deepClone(value);
      }
    };
    Object.assign(combat, {
      started: true,
      round: 1,
      turn: 0,
      combatant,
      combatants: [combatant],
      turns: [combatant],
      nextTurnCalls: 0,
      async nextTurn() { this.nextTurnCalls += 1; }
    });
    await turnModule.startCombatantTurnAuthoritative(combatant, turnModule.getTurnContext());
  }

  const pending =
    await actionModule.createPendingActionAuthoritative({
      sourceActorId: attacker.id,
      sourceActorUuid: attacker.uuid,
      sourceItemId: attackSkill.id,
      sourceItemName: attackSkill.name,
      targetActorId: target.id,
      targetActorUuid: target.uuid,
      attackerRoll: {
        total: attackerTotal
      },
      damage: {
        available: true,
        formula: "99d99"
      }
    }, {
      requestingUserId: attackerOwner.id
    });

  return {
    pending,
    attacker,
    defender: target,
    attackSkill,
    combatant
  };
}

async function defend({
  pending,
  defender,
  total,
  defenseSkill = null
}) {
  const item = defenseSkill ??
    defender.items.find(candidate => candidate.system?.actionType === "defense");

  return actionModule.attachDefenseRollAuthoritative({
    pendingActionId: pending.id,
    defenderActorUuid: defender.uuid,
    defenseItemId: item.id,
    defenderRoll: {
      total
    },
    requestingUserId: defenderOwner.id
  });
}

function resolutionMessageFor(pendingActionId) {
  return chatMessages.findLast(message =>
    message.flags?.mtrol?.pendingActionId === pendingActionId
  );
}

// ---------------------------------------------------------------------------
// R3 harness: transporte real con enrutado simulado cliente ⇄ Primary GM.
// ---------------------------------------------------------------------------
const socketRequests = await import("../scripts/core/socket-requests.js");
const actionCommands = await import("../scripts/runtime/action-commands.js");
const runtime = runtimeFoundation;

let dropResponse = () => false;
const droppedResponses = [];
const lateResponses = [];

function asUser(user, fn) {
  const previous = game.user;
  game.user = user;
  try { return fn(); } finally { game.user = previous; }
}

function routeSocket(data) {
  if (data.action === "mtrolSocketResponse") {
    const emitterId = game.user?.id ?? null;
    if (dropResponse(data)) { droppedResponses.push(data); return; }
    const target = game.users.get(data.targetUserId);
    const handled = asUser(target, () => socketRequests.handleSocketResponse(data, { senderUserId: emitterId }));
    lateResponses.push({ requestId: data.requestId, handled });
    return;
  }
  if (data.requestId && data.targetGMId) {
    const handler = socketHandlers.get("system.mtrol");
    setImmediate(() => handler(data, data.requestingUserId));
  }
}

function dropOnce(predicate) {
  let used = false;
  return data => {
    if (used || !predicate(data)) return false;
    used = true;
    return true;
  };
}

const clientRequest = user => (action, payload, options) =>
  asUser(user, () => socketRequests.requestPrimaryGM(action, payload, options));

async function flush(rounds = 60) {
  for (let i = 0; i < rounds; i += 1) await new Promise(resolve => setImmediate(resolve));
}

// Reloj virtual del motor de dados: cada delay de cadena suma ms; una
// compuerta opcional retiene al GM en un delay concreto (GM "lento").
const diceClock = { now: 0, sleeps: 0, gateAt: null, gate: null };
function resetDiceClock() {
  diceClock.now = 0; diceClock.sleeps = 0; diceClock.gateAt = null; diceClock.gate = null;
}
function gateDiceAt(sleepNumber) {
  let release;
  diceClock.gate = new Promise(resolve => { release = resolve; });
  diceClock.gateAt = sleepNumber;
  return () => release();
}
damageModule.configureResolvedDamageDiceOptions?.({
  sleep: async ms => {
    diceClock.sleeps += 1;
    diceClock.now += ms;
    if (diceClock.gateAt === diceClock.sleeps) await diceClock.gate;
  },
  now: () => diceClock.now
});

socketModule.registerMtrolSockets();

function setPrimary(user) {
  gmUser.active = user === gmUser;
  gmUserB.active = user === gmUserB;
  gmUserZero.active = false;
  game.user = user;
}

async function readyDamage(suffix, options = {}) {
  rollQueue.length = 0; // un GM colgado del test anterior no consume dados ajenos
  resetDiceClock();
  dropResponse = () => false;
  setPrimary(gmUser);
  const context = await createPending({ suffix, attackerTotal: 9, danio: "1d10", ...options });
  context.defender.system.vitales.hp.value = options.targetHp ?? 500;
  context.defender.system.vitales.hp.max = options.targetHp ?? 500;
  await defend({ pending: context.pending, defender: context.defender, total: 4 });
  assert.equal(context.pending.damage.status, "available");
  return context;
}

function queueChain(values, location = 5) {
  queueRoll("1d10", values[0]);
  queueRoll("1d10", location);
  for (const value of values.slice(1)) queueRoll("1d10", value);
}

function snapshot(context) {
  return {
    hp: context.defender.system.vitales.hp.value,
    mp: context.attacker.system.vitales.mp.value,
    dharma: context.attacker.system.recursos.dharma,
    karma: context.attacker.system.recursos.karma,
    attackerSystem: deepClone(context.attacker.system),
    damageCards: chatMessages.filter(message => JSON.stringify(message.flags ?? {}).includes('"category":"Daño localizado"')).length,
    messages: chatMessages.length
  };
}

function hpUpdatesFor(actor) {
  return actor.__hpWrites ?? 0;
}

function trackHpWrites(actor) {
  const update = actor.update.bind(actor);
  actor.__hpWrites = 0;
  actor.update = async (changes, ...rest) => {
    if (Object.hasOwn(changes ?? {}, "system.vitales.hp.value")) actor.__hpWrites += 1;
    return update(changes, ...rest);
  };
}

const opId = pending => `damage:${pending.id}:${pending.damage.id ?? "1"}`;
const STATES = { PENDING: "pending", COMPLETED: "completed", REJECTED: "rejected", UNKNOWN: "unknown" };


// ---------------------------------------------------------------------------
// R4: identidad estable del consumo MP de la resolución de daño.
// ---------------------------------------------------------------------------
const BASIC = { damageResolution: "onOppositionWin", damageMode: "enabled", damageCostType: "basic" };
const mpId = pending => `${opId(pending)}:mp`;
const receiptStore = () => runtime.transactionCoordinator.combatReceiptStore;
const receiptFor = (context, id) =>
  runtime.transactionCoordinator.get({ combat: game.combat, actor: context.attacker }, id);
// Consumos MP de la resolución de daño (excluye el de la activación).
const mpCostReceipts = (actor, pending) =>
  Object.values(game.combat.flags?.mtrol?.runtime?.receipts ?? {})
    .filter(receipt => receipt?.command === "resource.mp-cost" && receipt.actorUuid === actor.uuid &&
      String(receipt.transactionId).startsWith(`${opId(pending)}:mp`));
const execute = (context, extra = {}) =>
  damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: opId(context.pending), ...extra
  });
const query = context => damageModule.queryDamageOperationAuthoritative(context.pending.id, {
  requestingUserId: attackerOwner.id, operationId: opId(context.pending)
});

function trackMpWrites(actor) {
  const update = actor.update.bind(actor);
  actor.__mpWrites = 0;
  actor.update = async (changes, ...rest) => {
    if (Object.hasOwn(changes ?? {}, "system.vitales.mp.value")) actor.__mpWrites += 1;
    return update(changes, ...rest);
  };
}

// Sustituye un método una sola vez cuando el predicado coincide.
function patchOnce(target, method, predicate, impl) {
  const original = target[method];
  let used = false;
  target[method] = async function (...args) {
    if (!used && predicate(...args)) {
      used = true;
      return impl.call(this, original.bind(this), ...args);
    }
    return original.apply(this, args);
  };
  return () => { target[method] = original; };
}

async function readyMp(suffix, extra = {}) {
  const context = await readyDamage(suffix, { attackerMP: 30, ...BASIC, ...extra });
  assert.equal(context.attacker.system.vitales.mp.value, 28, "MP inicial de la resolución: 28");
  trackHpWrites(context.defender);
  trackMpWrites(context.attacker);
  return context;
}

test("R4 P1 (reproducción Codex): MP 28 → 27, error tras escribir ⇒ nunca available; reenvío con el mismo id sin segundo débito", async () => {
  const context = await readyMp("r4-codex");
  const before = snapshot(context);
  assert.equal(before.mp, 28);
  const update = context.attacker.update;
  let thrown = false;
  context.attacker.update = async (changes, ...rest) => {
    const result = await update(changes, ...rest);
    if (!thrown && Object.hasOwn(changes ?? {}, "system.vitales.mp.value")) {
      thrown = true;
      throw new Error("fallo tras escribir el débito MP");
    }
    return result;
  };
  queueChain([6]);
  await assert.rejects(execute(context), error =>
    error.recoveryRequired === true && error.damageOperationState === STATES.UNKNOWN);
  rollQueue.length = 0;
  assert.equal(context.attacker.system.vitales.mp.value, 27, "la escritura aplicó el débito");
  assert.notEqual(context.pending.damage.status, "available", "el daño no vuelve a available");
  assert.equal(context.pending.damage.status, "recovery-required");
  assert.equal(context.pending.damage.recoveryReason, "mp-debit-ambiguous");
  assert.equal(context.pending.damage.additionalCostTransactionId, mpId(context.pending),
    "consumo MP ligado a <damage.transactionId>:mp");

  const outcome = await query(context);
  assert.equal(outcome.state, STATES.UNKNOWN);
  assert.equal(outcome.recoveryRequired, true);
  assert.equal(outcome.retryable, false);

  await assert.rejects(execute(context), error => error.reasonCode === "DAMAGE_OPERATION_RECOVERY_REQUIRED");
  await assert.rejects(execute(context, { operationId: null }), /ya esta en ejecucion, fallo o ya fue ejecutado/);
  assert.equal(context.attacker.system.vitales.mp.value, 27, "MP final 27: un solo débito");
  assert.equal(context.attacker.__mpWrites, 1);
  assert.equal(hpUpdatesFor(context.defender), 0);
  const consumptions = mpCostReceipts(context.attacker, context.pending);
  assert.deepEqual(consumptions.map(receipt => receipt.transactionId), [mpId(context.pending)],
    "el reenvío no genera otro id de consumo");
  assert.equal(context.pending.damage.additionalCostTransactionId, mpId(context.pending));
});

test("R4 P1: fallo antes del débito ⇒ rechazo seguro, MP intacto; el reintento debita una sola vez", async () => {
  const context = await readyMp("r4-before-debit");
  const restore = patchOnce(receiptStore(), "transition",
    (target, transactionId, status) => transactionId === mpId(context.pending) && status === "applying",
    async () => { throw new Error("fallo antes de escribir MP"); });
  try {
    await assert.rejects(execute(context), /fallo antes de escribir MP/);
  } finally { restore(); }
  assert.equal(context.pending.damage.status, "available");
  assert.equal(context.attacker.system.vitales.mp.value, 28);
  assert.equal(context.attacker.__mpWrites, 0);
  const failed = receiptFor(context, mpId(context.pending));
  assert.equal(failed.status, "failed");
  assert.equal(failed.failureSafety, "no-effects");
  const outcome = await query(context);
  assert.equal(outcome.state, STATES.REJECTED);
  assert.equal(outcome.retryable, true);

  queueChain([4]);
  const result = await execute(context);
  assert.equal(result.totalFinalDanio, 4);
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1);
  assert.equal(context.pending.damage.additionalCostTransactionId, `${mpId(context.pending)}:2`,
    "id derivado estable del siguiente intento (el recibo fallido sin efectos no se reutiliza)");
  assert.equal(receiptFor(context, `${mpId(context.pending)}:2`).status, "completed");
  assert.equal(hpUpdatesFor(context.defender), 1);
});

test("R4 P1: fallo después del débito con resultado aplicado pero no confirmado ⇒ se reconcilia el mismo recibo, sin re-debitar", async () => {
  const context = await readyMp("r4-after-debit");
  const restore = patchOnce(receiptStore(), "complete",
    (target, transactionId) => transactionId === mpId(context.pending),
    async () => { throw new Error("fallo al confirmar el recibo MP"); });
  queueChain([5]);
  let result;
  try { result = await execute(context); } finally { restore(); }
  assert.equal(result.totalFinalDanio, 5);
  assert.equal(context.pending.damage.status, "rolled");
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1, "el débito no se repite");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "completed");
  assert.equal(mpCostReceipts(context.attacker, context.pending).length, 1);
});

test("R4 P1: fallo después del débito confirmado y antes de efectos ⇒ reembolso con id derivado y reintento con nuevo id derivado", async () => {
  const context = await readyMp("r4-after-debit-refund");
  // Sin dados simulados: la evaluación del daño falla antes de emitir efectos.
  await assert.rejects(execute(context), /Formula de dano invalida/);
  assert.equal(context.pending.damage.status, "available");
  assert.equal(context.attacker.system.vitales.mp.value, 28, "MP reembolsado");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "completed");
  assert.equal(receiptFor(context, `${mpId(context.pending)}:refund`).status, "completed");
  queueChain([3]);
  const result = await execute(context);
  assert.equal(result.totalFinalDanio, 3);
  assert.equal(context.attacker.system.vitales.mp.value, 27, "neto: un solo débito");
  assert.equal(context.pending.damage.additionalCostTransactionId, `${mpId(context.pending)}:2`);
});

test("R4 P1: ACK perdido del débito MP (recibo completado) y ACK perdido del daño ⇒ reutiliza el recibo; reenvío idempotente", async t => {
  const context = await readyMp("r4-lost-ack");
  const restore = patchOnce(receiptStore(), "complete",
    (target, transactionId) => transactionId === mpId(context.pending),
    async (original, ...args) => { await original(...args); throw new Error("ACK MP perdido"); });
  queueChain([1, 4]);
  dropResponse = dropOnce(data => data.result?.damageResult && !data.result?.state);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let result;
  try {
    const operation = damageModule.requestResolvedDamageOperation(context.pending.id, {
      request: clientRequest(attackerOwner),
      reconcile: { attempts: 2, sleep: async () => {} }
    });
    await flush();
    t.mock.timers.tick(30000);
    result = await operation;
  } finally { restore(); }
  assert.equal(result.totalFinalDanio, 8);
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  const replay = clientRequest(attackerOwner)("mtrolExecuteResolvedDamage", {
    pendingActionId: context.pending.id, operationId: opId(context.pending)
  }, { transactionId: opId(context.pending), notifyOnTimeout: false });
  await flush();
  const replayResponse = await replay;
  assert.equal(replayResponse.ok, true);
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1);
  assert.equal(hpUpdatesFor(context.defender), 1);
  assert.equal(mpCostReceipts(context.attacker, context.pending).length, 1);
});

test("R4 P1: reenvío con el mismo id durante y después de la ejecución ⇒ un solo recibo MP y un solo débito", async () => {
  const context = await readyMp("r4-resend");
  queueChain([1, 3]);
  const release = gateDiceAt(1);
  const first = execute(context);
  await flush();
  const second = execute(context);
  await flush();
  release();
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map(r => r.totalFinalDanio), [6, 6]);
  const replay = await execute(context);
  assert.equal(replay.totalFinalDanio, 6);
  // Un intento directo de re-debitar con la misma identidad devuelve el recibo.
  const intent = mpModule.validarCostoResolucionMP(context.attacker, "basic");
  const direct = await mpModule.aplicarConsumoMP(context.attacker, { ...intent, transactionId: mpId(context.pending) });
  assert.equal(direct.transactionId, mpId(context.pending));
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1);
  assert.deepEqual(mpCostReceipts(context.attacker, context.pending).map(r => r.transactionId), [mpId(context.pending)]);
});

test("R4 P1: cambio de Primary tras el débito MP ⇒ recovery-required con evidencia MP; el nuevo Primary no re-debita", async t => {
  const context = await readyMp("r4-primary");
  queueChain([1, 1, 5]);
  gateDiceAt(1);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const operation = damageModule.requestResolvedDamageOperation(context.pending.id, {
    request: clientRequest(attackerOwner),
    reconcile: { attempts: 1, sleep: async () => {} }
  });
  await flush();
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(receiptFor(context, mpId(context.pending)).status, "completed");
  setPrimary(gmUserB);
  try {
    const settled = operation.then(() => null, error => error);
    t.mock.timers.tick(30000);
    await flush();
    const failure = await settled;
    assert.equal(failure?.recoveryRequired, true);
    assert.equal(context.pending.damage.status, "recovery-required");
    assert.equal(context.pending.damage.recoveryReason, "damage-authority-lost-after-mp-debit");
    const response = await (async () => {
      const resend = clientRequest(attackerOwner)("mtrolExecuteResolvedDamage", {
        pendingActionId: context.pending.id, operationId: opId(context.pending)
      }, { transactionId: opId(context.pending), notifyOnTimeout: false });
      await flush();
      return resend;
    })();
    assert.equal(response.ok, false);
    assert.equal(response.reasonCode, "DAMAGE_OPERATION_RECOVERY_REQUIRED");
    assert.equal(context.attacker.system.vitales.mp.value, 27);
    assert.equal(context.attacker.__mpWrites, 1);
    assert.equal(hpUpdatesFor(context.defender), 0);
  } finally {
    rollQueue.length = 0;
    setPrimary(gmUser);
  }
});

test("R4 P1: recibo MP ya completado con el id estable (estado de daño perdido) ⇒ se reutiliza sin segundo débito", async () => {
  const context = await readyMp("r4-completed-receipt");
  const intent = mpModule.validarCostoResolucionMP(context.attacker, "basic");
  await mpModule.aplicarConsumoMP(context.attacker, { ...intent, transactionId: mpId(context.pending) });
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  queueChain([6]);
  const result = await execute(context);
  assert.equal(result.totalFinalDanio, 6);
  assert.equal(context.attacker.system.vitales.mp.value, 27, "el recibo existente se reutiliza");
  assert.equal(context.attacker.__mpWrites, 1);
  assert.equal(context.pending.damage.additionalCostTransactionId, mpId(context.pending));
  assert.equal(mpCostReceipts(context.attacker, context.pending).length, 1);
});

test("R4 P1: recibo MP ambiguo (en curso, sin resultado) ⇒ recovery-required sin débito ni reintento automático", async () => {
  const context = await readyMp("r4-ambiguous-receipt");
  const id = mpId(context.pending);
  await receiptStore().begin(game.combat, id, { command: "resource.mp-cost" });
  await receiptStore().transition(game.combat, id, "prepared", { actorUuid: context.attacker.uuid, origin: "mp-cost" });
  await receiptStore().transition(game.combat, id, "applying", {
    checkpoints: { "resource-write-intent": { at: 1, actorUuid: context.attacker.uuid } }
  });
  queueChain([6]);
  await assert.rejects(execute(context), error => error.recoveryRequired === true);
  rollQueue.length = 0;
  assert.equal(context.pending.damage.status, "recovery-required");
  assert.equal(context.pending.damage.recoveryReason, "mp-debit-ambiguous");
  assert.equal(context.attacker.system.vitales.mp.value, 28);
  assert.equal(context.attacker.__mpWrites, 0);
  const outcome = await query(context);
  assert.equal(outcome.state, STATES.UNKNOWN);
  assert.equal(outcome.retryable, false);
  await assert.rejects(execute(context), error => error.reasonCode === "DAMAGE_OPERATION_RECOVERY_REQUIRED");
  assert.equal(context.attacker.__mpWrites, 0);
  assert.equal(hpUpdatesFor(context.defender), 0);
});
