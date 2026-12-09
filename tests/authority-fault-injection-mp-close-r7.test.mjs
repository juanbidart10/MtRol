// CORE-01 R7 (A5) — fault injection de autoridad en el cierre transaccional MP.
// Harness idéntico a damage-mp-close-r5 (copiado sin cambios de comportamiento).
// El relevo es real: se activa "gm-0" (id menor) y el contexto firmado caduca.
// Ninguna publicación del cierre (close-pending, cancelled, errores, reintentos,
// tarjeta) debe iniciarse desde el contexto caducado; el Primary vigente retoma
// sin repetir débitos, reembolsos ni decisiones consolidadas.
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

// ---------------------------------------------------------------------------
// R5: cierre del daño ligado al recibo MP y evidencia explícita del recibo.
// ---------------------------------------------------------------------------
const cancel = (context, extra = {}) =>
  damageModule.cancelResolvedDamageAuthoritative(context.pending.id, {
    requestingUserId: gmUser.id, ...extra
  });
const coordinator = () => runtime.transactionCoordinator;
const legitIntent = (context, id) => ({
  ...mpModule.validarCostoResolucionMP(context.attacker, "basic"), transactionId: id
});
// Consumo MP legítimo posterior, con otra identidad.
const legitimateSpend = (context, id) => mpModule.aplicarConsumoMP(context.attacker, legitIntent(context, id));
const damageCards = () => chatMessages.filter(message =>
  JSON.stringify(message.flags ?? {}).includes('"category":"Daño localizado"')).length;

// Reproducción Codex: MP 28 → 27, la escritura aplica y la operación lanza.
async function debitThenError(context) {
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
  await assert.rejects(execute(context), error => error.recoveryRequired === true);
  rollQueue.length = 0;
  context.attacker.update = update;
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.pending.damage.status, "recovery-required");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "recovery-required");
}

// Daño recovery-required con un recibo MP fabricado en el estado indicado.
async function recoveryWithReceipt(context, { status, checkpoints = null, mp = 28 } = {}) {
  const id = mpId(context.pending);
  if (status) {
    await receiptStore().begin(game.combat, id, { command: "resource.mp-cost" });
    await receiptStore().transition(game.combat, id, "prepared", { actorUuid: context.attacker.uuid, origin: "mp-cost" });
    await receiptStore().update(game.combat, id, receipt => {
      receipt.status = status;
      if (checkpoints) receipt.checkpoints = checkpoints;
      if (status === "recovery-required") receipt.recoveryReason = "authority-restarted-during-transaction";
      return receipt;
    });
  }
  context.attacker.system.vitales.mp.value = mp;
  Object.assign(context.pending.damage, {
    status: "recovery-required",
    transactionId: opId(context.pending),
    additionalCostTransactionId: id,
    additionalCostApplied: false,
    recoveryReason: "damage-authority-lost-mp-debit-ambiguous"
  });
  return id;
}

// ---------------------------------------------------------------------------
// R7: fault injection.
// ---------------------------------------------------------------------------
const { createAuthorityFaultInjector } = await import("./helpers/authority-fault-injection.mjs");
const boundary = await import("../scripts/runtime/authority-boundary.js");
const { authorityService } = await import("../scripts/core/authority-service.js");
const injector = createAuthorityFaultInjector({ users: game.users, lowerGMId: "gm-0" });
injector.install();
const injectorProbe = boundary.setAuthorityWriteProbe(null);
let probeHook = null;
boundary.setAuthorityWriteProbe(event => { injectorProbe(event); probeHook?.(event); });

const persistedDamage = context =>
  game.combat.flags.mtrol.runtime.pendingActions[context.pending.id]?.damage ?? null;

// Registra las actualizaciones de la tarjeta de resolución (antes/después del relevo).
function trackCard(context) {
  const message = resolutionMessageFor(context.pending.id);
  const update = message.update;
  message.__updates = [];
  message.update = async function (changes, ...rest) {
    message.__updates.push({ afterRelay: injector.relayed, damageStatus: changes?.flags?.mtrol?.damageStatus ?? null });
    return update.call(this, changes, ...rest);
  };
  return message;
}

async function readyR7(suffix) {
  injector.reset();
  probeHook = null;
  const context = await readyMp(suffix);
  await debitThenError(context);
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  return { context, card: trackCard(context) };
}

function assertNoStaleWrites(card) {
  assert.deepEqual(injector.startedAfterRelay(), [], "cero escrituras iniciadas tras el relevo");
  assert.deepEqual(card.__updates.filter(entry => entry.afterRelay), [], "sin tarjeta desde el contexto caducado");
}

async function resumeAsNewPrimary(context) {
  probeHook = null;
  setPrimary(gmUserB);
  try {
    return await damageModule.cancelResolvedDamageAuthoritative(context.pending.id, { requestingUserId: gmUserB.id });
  } finally { setPrimary(gmUser); }
}

test("R7-MP1 (sonda Codex): recibo MP resuelto, relevo antes de publicar el cierre; el GM anterior no persiste cancelled", async () => {
  const { context, card } = await readyR7("r7-codex");
  const restore = patchOnce(receiptStore(), "update",
    (target, transactionId) => transactionId === mpId(context.pending),
    async (original, ...args) => { const result = await original(...args); injector.relay(); return result; });
  try {
    await assert.rejects(cancel(context, { mpDecision: "debited" }), boundary.isAuthorityLoss);
  } finally { restore(); }
  assert.equal(injector.relayed, true);
  assert.equal(receiptFor(context, mpId(context.pending)).status, "completed", "el recibo MP se resolvió con autoridad vigente");
  assert.equal(persistedDamage(context).status, "close-pending", "no se persiste cancelled desde el contexto caducado");
  assert.equal(persistedDamage(context).closure.decision, "debited", "la decisión GM persistida se conserva");
  assert.equal(context.pending.damage.status, "close-pending", "la vista local vuelve al estado persistido");
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1);
  assertNoStaleWrites(card);
  assert.ok(injector.rejected().some(entry => entry.label === "pendingAction:runtime"), "rechazo en la frontera efectiva");
});

test("R7-MP2: el Primary vigente retoma la sonda Codex sin repetir débito, reembolso ni decisión", async () => {
  const { context, card } = await readyR7("r7-resume");
  const restore = patchOnce(receiptStore(), "update",
    (target, transactionId) => transactionId === mpId(context.pending),
    async (original, ...args) => { const result = await original(...args); injector.relay(); return result; });
  try {
    await assert.rejects(cancel(context, { mpDecision: "debited" }), boundary.isAuthorityLoss);
  } finally { restore(); }
  const closed = await resumeAsNewPrimary(context);
  assert.equal(closed.damage.status, "cancelled");
  assert.equal(persistedDamage(context).status, "cancelled", "evidencia persistida");
  assert.equal(closed.damage.closure.decision, "debited");
  assert.equal(closed.damage.closure.decidedByUserId, gmUser.id, "decisión consolidada del GM anterior");
  assert.equal(closed.damage.closure.closedByUserId, gmUserB.id);
  assert.equal(closed.damage.closure.mpOutcome, "debited");
  assert.equal(receiptFor(context, `${mpId(context.pending)}:refund`), null, "sin reembolso");
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1, "sin segundo débito");
  assert.equal(card.__updates.at(-1).damageStatus, "cancelled", "la tarjeta la publica el Primary vigente");
  await assert.rejects(execute(context), error => error.reasonCode === "DAMAGE_OPERATION_CANCELLED");
});

test("R7-MP3: relevo dentro de la cola antes de persistir close-pending; nada se publica y el recibo queda intacto", async () => {
  const { context, card } = await readyR7("r7-before-close-pending");
  probeHook = event => { if (event.label === "pendingAction:runtime" && event.phase === "start") injector.relay(); };
  await assert.rejects(cancel(context, { mpDecision: "debited" }), boundary.isAuthorityLoss);
  probeHook = null;
  assert.equal(persistedDamage(context).status, "recovery-required", "close-pending no se persiste tras el relevo (validación en cola)");
  assert.equal(context.pending.damage.status, "recovery-required");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "recovery-required", "recibo intacto");
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assertNoStaleWrites(card);
  const closed = await resumeAsNewPrimary(context);
  assert.equal(closed.damage.status, "close-pending", "sin decisión persistida el Primary vigente la solicita");
  assert.equal(closed.damage.closure.state, "awaiting-gm-mp-decision");
});

test("R7-MP4: relevo durante la resolución MP; la publicación del error/reintento no se emite desde el contexto caducado", async () => {
  const { context, card } = await readyR7("r7-error-publication");
  const restore = patchOnce(receiptStore(), "update",
    (target, transactionId) => transactionId === mpId(context.pending),
    async () => { injector.relay(); throw new Error("GM A pierde la autoridad durante el cierre"); });
  try {
    await assert.rejects(cancel(context, { mpDecision: "debited" }), /GM A pierde la autoridad/);
  } finally { restore(); }
  assert.equal(persistedDamage(context).status, "close-pending");
  assert.equal(persistedDamage(context).closure.decision, "debited");
  assert.equal(persistedDamage(context).closure.lastError, null, "el error no se publica desde el contexto caducado");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "recovery-required");
  assertNoStaleWrites(card);
  const closed = await resumeAsNewPrimary(context);
  assert.equal(closed.damage.status, "cancelled");
  assert.equal(closed.damage.closure.decision, "debited");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "completed");
  assert.equal(receiptFor(context, mpId(context.pending)).resolution.decidedByUserId, gmUser.id);
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1);
});

test("R7-MP5: relevo tras persistir cancelled; ni difusión, ni tarjeta, ni cierre de turno desde el contexto caducado", async () => {
  const { context, card } = await readyR7("r7-after-cancelled");
  // Relevo justo después de que combat.update persista `cancelled`.
  const update = combat.update;
  combat.update = async function (changes) {
    const result = await update.call(this, changes);
    if (persistedDamage(context)?.status === "cancelled") injector.relay();
    return result;
  };
  const broadcasts = socketEvents.length;
  try {
    await assert.rejects(cancel(context, { mpDecision: "debited" }), boundary.isAuthorityLoss);
  } finally { combat.update = update; }
  assert.equal(persistedDamage(context).status, "cancelled", "la escritura enviada con autoridad vigente se conserva");
  assert.equal(context.pending.damage.status, "cancelled");
  assert.equal(socketEvents.slice(broadcasts).filter(event => event.data?.action === "mtrolPendingActionSync" &&
    event.data?.pendingAction?.damage?.status === "cancelled").length, 0, "sin difusión tras el relevo");
  assertNoStaleWrites(card);
  assert.equal(context.attacker.system.vitales.mp.value, 27);
});

test("R7-MP6: cierre ordinario sin contexto heredado intacto (scope vivo en la entrada autoritativa)", async () => {
  injector.reset();
  const context = await readyMp("r7-ordinary");
  const pending = await cancel(context);
  assert.equal(pending.damage.status, "cancelled");
  assert.equal(persistedDamage(context).status, "cancelled");
  assert.equal(context.attacker.system.vitales.mp.value, 28);
  assert.deepEqual(injector.startedAfterRelay(), []);
  assert.ok(injector.startedBeforeRelay().some(entry => entry.label === "pendingAction:runtime" && entry.origin === "live"));
});

test("R7-MP7: un GM que no es Primary no publica un cierre aunque el daño esté disponible", async () => {
  injector.reset();
  const context = await readyMp("r7-not-primary");
  const before = deepClone(persistedDamage(context));
  injector.relay();
  await assert.rejects(cancel(context), boundary.isAuthorityLoss);
  assert.deepEqual(persistedDamage(context), before);
  assert.equal(context.pending.damage.status, "available");
  injector.restore();
});

test("R7-MP8: cierre reactivo con { authority } (desde movimiento DND): relevo durante la resolución del Actor no persiste ni publica", async () => {
  injector.reset();
  setPrimary(gmUser);
  const context = await createPending({ suffix: "r7-reaction", attackerTotal: 4 });
  await defend({ pending: context.pending, defender: context.defender, total: 37 });
  assert.equal(context.pending.reactionMovement.status, "available");
  const persistedMovement = () => game.combat.flags.mtrol.runtime.pendingActions[context.pending.id]?.reactionMovement;
  const authority = boundary.createAuthorityScope(authorityService.createWriteContext());
  const restore = patchOnce(globalThis, "fromUuid", uuid => uuid === context.defender.uuid,
    async (original, uuid) => { injector.relay(); return original(uuid); });
  try {
    await assert.rejects(actionModule.completeReactionMovementAuthoritative(context.pending.id, {
      actorUuid: context.defender.uuid, cost: 1, requestingUserId: defenderOwner.id, reason: "used"
    }, { authority }), boundary.isAuthorityLoss);
  } finally { restore(); }
  assert.equal(persistedMovement().status, "available", "sin PendingAction desde el contexto caducado");
  assert.deepEqual(injector.startedAfterRelay(), []);
  injector.restore();
  const fresh = boundary.createAuthorityScope(authorityService.createWriteContext());
  assert.equal(context.pending.reactionMovement.status, "available", "vista local intacta");
  const result = await actionModule.completeReactionMovementAuthoritative(context.pending.id, {
    actorUuid: context.defender.uuid, cost: 1, requestingUserId: defenderOwner.id, reason: "used"
  }, { authority: fresh });
  assert.equal(result.movement.status, "used");
  assert.equal(persistedMovement().status, "used");
});
