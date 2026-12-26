// CORE-01 R5 (Ola 1, A5 + A6 delegado) P1-A/P1-B: cierre del daño ligado a la
// resolución del recibo MP `resource.mp-cost` (`<damage.transactionId>:mp`) y
// distinción explícita de la evidencia del recibo (sin efectos confirmado,
// completado, recovery-required, ausente, ilegible). Cerrar (CANCELAR) un daño
// recovery-required resuelve primero su dependencia MP por evidencia durable o,
// si no alcanza, por decisión explícita del GM autorizado; nunca reembolsa ni
// debita MP automáticamente ni borra recibos. Harness idéntico al de R3/R4.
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

test("R5 P1-A (reproducción Codex): CANCELAR con débito ambiguo no cierra el daño ni deja el recibo bloqueando; exige decisión del GM", async () => {
  const context = await readyMp("r5-codex");
  await debitThenError(context);
  await assert.rejects(legitimateSpend(context, "r5-codex-legit-blocked"), /requiere reconciliación|conflicting-actor-transaction/,
    "antes del cierre el recibo ambiguo bloquea al Actor");
  assert.equal(context.attacker.system.vitales.mp.value, 27);

  const pending = await cancel(context);
  assert.equal(pending.damage.status, "close-pending", "no se declara el cierre definitivo con la dependencia sin resolver");
  assert.notEqual(pending.damage.cancellationReason, "gm-recovery-closed");
  assert.equal(pending.damage.closure.state, "awaiting-gm-mp-decision");
  assert.equal(pending.damage.closure.requestedByUserId, gmUser.id);
  assert.equal(receiptFor(context, mpId(context.pending)).status, "recovery-required", "el recibo no se elimina ni se fuerza");
  assert.equal(context.attacker.system.vitales.mp.value, 27, "sin reembolso automático");
  assert.match(resolutionMessageFor(context.pending.id).content, /MP FUE DEBITADO/);

  const closed = await cancel(context, { mpDecision: "debited" });
  assert.equal(closed.damage.status, "cancelled");
  assert.equal(closed.damage.cancellationReason, "gm-recovery-closed");
  assert.equal(closed.damage.closure.state, "closed");
  assert.equal(closed.damage.closure.mpOutcome, "debited");
  assert.equal(closed.damage.closure.mpResolutionSource, "gm-decision");
  const receipt = receiptFor(context, mpId(context.pending));
  assert.equal(receipt.status, "completed", "recibo resuelto como aplicado (sin reembolso)");
  assert.equal(receipt.resolution.source, "gm-decision");
  assert.equal(receipt.resolution.decision, "debited");
  assert.equal(receipt.resolution.decidedByUserId, gmUser.id);
  assert.equal(receipt.resolution.previousStatus, "recovery-required");
  assert.equal(receipt.resolution.pendingActionId, context.pending.id);
  assert.ok(Number.isFinite(receipt.resolution.decidedAt));
  assert.equal(receiptFor(context, `${mpId(context.pending)}:refund`), null, "sin reembolso");
  assert.equal(context.attacker.system.vitales.mp.value, 27);

  await legitimateSpend(context, "r5-codex-legit");
  assert.equal(context.attacker.system.vitales.mp.value, 26, "un consumo legítimo posterior ya no queda bloqueado");
  await assert.rejects(execute(context), error => error.reasonCode === "DAMAGE_OPERATION_CANCELLED");
  assert.equal(context.attacker.system.vitales.mp.value, 26);
  assert.equal(hpUpdatesFor(context.defender), 0);
  assert.deepEqual(mpCostReceipts(context.attacker, context.pending).map(r => r.transactionId), [mpId(context.pending)]);
});

test("R5 P1-B: excepción al consultar el recibo tras el error ⇒ ilegible, nunca available; sin segundo débito", async () => {
  const context = await readyMp("r5-read-throws");
  const id = mpId(context.pending);
  const update = context.attacker.update;
  let written = false;
  context.attacker.update = async (changes, ...rest) => {
    const result = await update(changes, ...rest);
    if (!written && Object.hasOwn(changes ?? {}, "system.vitales.mp.value")) {
      written = true;
      throw new Error("fallo tras escribir el débito MP");
    }
    return result;
  };
  const get = coordinator().get;
  coordinator().get = function (scope, transactionId) {
    if (written && transactionId === id) throw new Error("lectura de recibo fallida");
    return get.call(this, scope, transactionId);
  };
  queueChain([6]);
  try {
    await assert.rejects(execute(context), error => error.recoveryRequired === true);
  } finally { coordinator().get = get; context.attacker.update = update; rollQueue.length = 0; }
  assert.notEqual(context.pending.damage.status, "available");
  assert.equal(context.pending.damage.status, "recovery-required");
  assert.equal(context.pending.damage.recoveryReason, "mp-receipt-unreadable");
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  const outcome = await query(context);
  assert.equal(outcome.state, STATES.UNKNOWN);
  assert.equal(outcome.retryable, false);
  await assert.rejects(execute(context), error => error.reasonCode === "DAMAGE_OPERATION_RECOVERY_REQUIRED");
  assert.equal(context.attacker.__mpWrites, 1);
  assert.equal(hpUpdatesFor(context.defender), 0);
});

test("R5 P1-B: recibo ilegible al elegir la identidad MP ⇒ no se escribe nada y no se elige otro id", async () => {
  const context = await readyMp("r5-read-throws-before");
  const id = mpId(context.pending);
  const get = coordinator().get;
  coordinator().get = function (scope, transactionId) {
    if (transactionId === id) throw new Error("lectura de recibo fallida");
    return get.call(this, scope, transactionId);
  };
  queueChain([6]);
  try {
    await assert.rejects(execute(context), error => error.reasonCode === "DAMAGE_MP_RECEIPT_UNREADABLE");
  } finally { coordinator().get = get; rollQueue.length = 0; }
  assert.equal(context.attacker.system.vitales.mp.value, 28);
  assert.equal(context.attacker.__mpWrites, 0);
  assert.equal(mpCostReceipts(context.attacker, context.pending).length, 0);
  assert.equal(hpUpdatesFor(context.defender), 0);
});

test("R5 P1-B: recibo ausente (fallo antes de crear el recibo) ⇒ sin efectos por protocolo; reintento con el mismo id debita una vez", async () => {
  const context = await readyMp("r5-absent");
  const restore = patchOnce(receiptStore(), "begin",
    (target, transactionId) => transactionId === mpId(context.pending),
    async () => { throw new Error("fallo al crear el recibo MP"); });
  try {
    await assert.rejects(execute(context), /fallo al crear el recibo MP/);
  } finally { restore(); }
  assert.equal(receiptFor(context, mpId(context.pending)), null);
  assert.equal(context.pending.damage.status, "available");
  assert.equal(context.attacker.system.vitales.mp.value, 28);
  const outcome = await query(context);
  assert.equal(outcome.retryable, true);
  queueChain([4]);
  await execute(context);
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1);
  assert.equal(context.pending.damage.additionalCostTransactionId, mpId(context.pending));
});

test("R5 P1-A: CANCELAR con débito confirmado (recibo completado) cierra sin decisión ni reembolso", async () => {
  const context = await readyMp("r5-close-debited");
  const restore = patchOnce(context.defender, "update",
    changes => Object.hasOwn(changes ?? {}, "system.vitales.hp.value"),
    async () => { throw new Error("fallo al escribir HP"); });
  queueChain([5]);
  try {
    await assert.rejects(execute(context), error => error.recoveryRequired === true);
  } finally { restore(); rollQueue.length = 0; }
  assert.equal(context.pending.damage.status, "recovery-required");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "completed");
  const pending = await cancel(context);
  assert.equal(pending.damage.status, "cancelled");
  assert.equal(pending.damage.cancellationReason, "gm-recovery-closed");
  assert.equal(pending.damage.closure.mpOutcome, "debited");
  assert.equal(pending.damage.closure.mpResolutionSource, "durable-evidence");
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(receiptFor(context, `${mpId(context.pending)}:refund`), null);
  await legitimateSpend(context, "r5-close-debited-legit");
  assert.equal(context.attacker.system.vitales.mp.value, 26);
});

test("R5 P1-A: CANCELAR con débito aplicado sin confirmar (checkpoint resource-applied) reconcilia el mismo recibo sin re-debitar", async () => {
  const context = await readyMp("r5-close-confirmed");
  const id = await recoveryWithReceipt(context, {
    status: "recovery-required",
    mp: 27,
    checkpoints: {
      "resource-write-intent": { at: 1, actorUuid: context.attacker.uuid },
      "resource-applied": { at: 2, costoTotal: 1, mpAnterior: 28, mpNuevo: 27 }
    }
  });
  const pending = await cancel(context);
  assert.equal(pending.damage.status, "cancelled");
  assert.equal(pending.damage.closure.mpOutcome, "debited");
  assert.equal(receiptFor(context, id).status, "completed");
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 0, "la reconciliación no vuelve a escribir MP");
});

test("R5 P1-A: CANCELAR con ausencia de débito confirmada (recibo sin intención de escritura / ausente) cierra como no debitado", async () => {
  const context = await readyMp("r5-close-no-debit");
  const id = await recoveryWithReceipt(context, { status: "recovery-required" });
  await assert.rejects(legitimateSpend(context, "r5-no-debit-blocked"), /requiere reconciliación/);
  const pending = await cancel(context);
  assert.equal(pending.damage.status, "cancelled");
  assert.equal(pending.damage.closure.mpOutcome, "not-debited");
  assert.equal(pending.damage.closure.mpResolutionSource, "durable-evidence");
  const receipt = receiptFor(context, id);
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.failureSafety, "no-effects");
  assert.equal(receipt.resolution.source, "durable-evidence");
  assert.equal(receipt.resolution.evidence, "no-write-intent-checkpoint");
  assert.equal(context.attacker.system.vitales.mp.value, 28);
  await legitimateSpend(context, "r5-no-debit-legit");
  assert.equal(context.attacker.system.vitales.mp.value, 27);

  const absent = await readyMp("r5-close-absent");
  await recoveryWithReceipt(absent, { status: null });
  const closedAbsent = await cancel(absent);
  assert.equal(closedAbsent.damage.status, "cancelled");
  assert.equal(closedAbsent.damage.closure.mpOutcome, "not-debited");
  assert.equal(receiptFor(absent, mpId(absent.pending)), null, "no se inventa un recibo");
});

test("R5 P1-A: CANCELAR con resultado ambiguo exige decisión explícita; 'no debitado' no reembolsa ni debita", async () => {
  const context = await readyMp("r5-close-ambiguous");
  const id = await recoveryWithReceipt(context, {
    status: "applying",
    checkpoints: { "resource-write-intent": { at: 1, actorUuid: context.attacker.uuid } }
  });
  await assert.rejects(cancel(context, { mpDecision: "tal-vez" }), /Decisión MP inválida/);
  await assert.rejects(cancel(context, { requestingUserId: attackerOwner.id, mpDecision: "not-debited" }), /Sólo un GM/);
  const waiting = await cancel(context);
  assert.equal(waiting.damage.status, "close-pending");
  assert.equal(waiting.damage.closure.state, "awaiting-gm-mp-decision");
  assert.equal(receiptFor(context, id).status, "applying");
  const closed = await cancel(context, { mpDecision: "not-debited" });
  assert.equal(closed.damage.status, "cancelled");
  assert.equal(closed.damage.closure.mpOutcome, "not-debited");
  assert.equal(closed.damage.closure.decision, "not-debited");
  assert.equal(closed.damage.closure.decidedByUserId, gmUser.id);
  const receipt = receiptFor(context, id);
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.failureSafety, "no-effects");
  assert.equal(receipt.resolution.source, "gm-decision");
  assert.equal(receipt.resolution.decision, "not-debited");
  assert.deepEqual(receipt.resolution.evidenceCheckpoints, ["resource-write-intent"]);
  assert.equal(context.attacker.system.vitales.mp.value, 28, "sin reembolso ni débito automáticos");
  assert.equal(context.attacker.__mpWrites, 0);
  await legitimateSpend(context, "r5-ambiguous-legit");
  assert.equal(context.attacker.system.vitales.mp.value, 27);
});

test("R5 P1-A: CANCELAR repetido es idempotente (esperando decisión y tras el cierre)", async () => {
  const context = await readyMp("r5-close-repeat");
  await debitThenError(context);
  await cancel(context);
  await cancel(context);
  assert.equal(context.pending.damage.status, "close-pending");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "recovery-required");
  await cancel(context, { mpDecision: "debited" });
  const closure = deepClone(context.pending.damage.closure);
  const receipt = receiptFor(context, mpId(context.pending));
  const again = await cancel(context, { mpDecision: "not-debited" });
  assert.equal(again.damage.status, "cancelled");
  assert.deepEqual(again.damage.closure, closure, "el segundo cierre no reescribe la decisión");
  assert.deepEqual(receiptFor(context, mpId(context.pending)), receipt);
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1);
});

test("R5 P1-A: fallo durante el cierre ⇒ queda close-pending con la decisión persistida; el reintento completa sin duplicar", async () => {
  const context = await readyMp("r5-close-failure");
  await debitThenError(context);
  const restore = patchOnce(receiptStore(), "update",
    (target, transactionId) => transactionId === mpId(context.pending),
    async () => { throw new Error("fallo al resolver el recibo MP"); });
  try {
    await assert.rejects(cancel(context, { mpDecision: "debited" }), /fallo al resolver el recibo MP/);
  } finally { restore(); }
  assert.equal(context.pending.damage.status, "close-pending");
  assert.equal(context.pending.damage.closure.decision, "debited");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "recovery-required");
  const closed = await cancel(context);
  assert.equal(closed.damage.status, "cancelled");
  assert.equal(closed.damage.closure.mpOutcome, "debited");
  assert.equal(receiptFor(context, mpId(context.pending)).status, "completed");
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1);
});

test("R5 P1-A: cambio de Primary durante el cierre ⇒ el GM anterior no escribe; el nuevo Primary completa con la decisión trazada", async () => {
  const context = await readyMp("r5-close-primary");
  await debitThenError(context);
  const restore = patchOnce(receiptStore(), "update",
    (target, transactionId) => transactionId === mpId(context.pending),
    async () => { throw new Error("GM A se desconecta durante el cierre"); });
  try {
    await assert.rejects(cancel(context, { mpDecision: "debited" }), /GM A se desconecta/);
  } finally { restore(); }
  assert.equal(context.pending.damage.status, "close-pending");
  setPrimary(gmUserB);
  try {
    await assert.rejects(asUser(gmUser, () => cancel(context, { mpDecision: "not-debited" })), /Primary GM/);
    const closed = await damageModule.cancelResolvedDamageAuthoritative(context.pending.id, { requestingUserId: gmUserB.id });
    assert.equal(closed.damage.status, "cancelled");
    assert.equal(closed.damage.closure.decision, "debited");
    assert.equal(closed.damage.closure.decidedByUserId, gmUser.id);
    assert.equal(closed.damage.closure.closedByUserId, gmUserB.id);
    assert.equal(receiptFor(context, mpId(context.pending)).resolution.decidedByUserId, gmUser.id);
    assert.equal(context.attacker.system.vitales.mp.value, 27);
    await assert.rejects(execute(context), error => error.reasonCode === "DAMAGE_OPERATION_CANCELLED");
  } finally { setPrimary(gmUser); }
});

test("R5: reenvío de la operación original tras el cierre ⇒ rechazado sin efectos; sin duplicación de daño, MP ni tarjetas", async () => {
  const context = await readyMp("r5-resend-after-close");
  await debitThenError(context);
  await cancel(context, { mpDecision: "debited" });
  const cards = damageCards();
  const messages = chatMessages.length;
  const response = await (async () => {
    const resend = clientRequest(attackerOwner)("mtrolExecuteResolvedDamage", {
      pendingActionId: context.pending.id, operationId: opId(context.pending)
    }, { transactionId: opId(context.pending), notifyOnTimeout: false });
    await flush();
    return resend;
  })();
  assert.equal(response.ok, false);
  assert.equal(response.reasonCode, "DAMAGE_OPERATION_CANCELLED");
  const outcome = await query(context);
  assert.equal(outcome.state, STATES.REJECTED);
  assert.equal(outcome.retryable, false);
  await assert.rejects(execute(context, { operationId: null }), /no tiene dano valido|ya esta en ejecucion/);
  assert.equal(context.attacker.system.vitales.mp.value, 27);
  assert.equal(context.attacker.__mpWrites, 1);
  assert.equal(hpUpdatesFor(context.defender), 0);
  assert.equal(damageCards(), cards);
  assert.ok(chatMessages.length <= messages + 1);
  assert.equal(mpCostReceipts(context.attacker, context.pending).length, 1);
});
