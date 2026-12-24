// CORE-01 R3 (Ola 1, A5) P1: resultado ambiguo del daño. Identidad lógica
// estable de la operación (= transactionId del recibo durable damage.apply),
// estados pending/completed/rejected/unknown, SOCKET_TIMEOUT ≠ rechazo,
// consulta/reconciliación autoritativa, reenvío idempotente, cambio de
// Primary y ausencia de efectos duplicados. Transporte real
// (requestPrimaryGM + handler de sockets + CommandRegistry) con timers
// simulados (mock timers de node:test) y sleep de dados inyectado.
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

test("R3 P1: identidad lógica estable = transactionId del recibo durable damage.apply; transporte distinto por envío", async t => {
  const context = await readyDamage("r3-identity");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const expected = opId(context.pending);
  assert.equal(damageModule.getDamageOperationId(context.pending), expected);
  dropResponse = dropOnce(data => data.requestId && !data.result?.state); // pierde el ACK de la ejecución
  queueChain([6]);
  const before = socketEvents.length;
  const operation = damageModule.requestResolvedDamageOperation(context.pending.id, {
    request: clientRequest(attackerOwner),
    reconcile: { attempts: 2, sleep: async () => {} }
  });
  await flush();
  t.mock.timers.tick(30000);
  const result = await operation;
  assert.equal(result.totalFinalDanio, 6);
  const requests = socketEvents.slice(before).map(event => event.data).filter(data => data.targetGMId);
  assert.deepEqual(requests.map(data => data.action), ["mtrolExecuteResolvedDamage", "mtrolQueryDamageOperation"]);
  assert.ok(requests.every(data => data.transactionId === expected && data.payload.operationId === expected));
  assert.notEqual(requests[0].requestId, requests[1].requestId, "el id de transporte cambia, la identidad lógica no");
  const receipt = runtime.transactionCoordinator.get({ combat: game.combat, actor: context.defender }, expected);
  assert.equal(receipt?.status, "completed", "la operación se vincula al recibo durable existente");
  assert.equal(context.pending.damage.transactionId, expected);
});

test("R3 P1: cadena > 30 s, ACK tardío y reenvío mientras el GM procesa: unknown → pending → completed, efectos una vez", async t => {
  const context = await readyDamage("r3-long-chain");
  trackHpWrites(context.defender);
  const before = snapshot(context);
  // 16 críticos: base 1 + 15 extras en 1, cierre en 7 ⇒ x17, 16 delays = 32 s.
  queueChain([1, ...Array(15).fill(1), 7]);
  const release = gateDiceAt(16);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let resend = null;
  let queriesWhilePending = 0;
  const operation = damageModule.requestResolvedDamageOperation(context.pending.id, {
    request: clientRequest(attackerOwner),
    reconcile: {
      attempts: 3,
      sleep: async () => {
        queriesWhilePending += 1;
        if (!resend) {
          // Reenvío explícito con la MISMA identidad mientras el GM sigue.
          resend = clientRequest(attackerOwner)("mtrolExecuteResolvedDamage", {
            pendingActionId: context.pending.id,
            operationId: opId(context.pending)
          }, { transactionId: opId(context.pending), notifyOnTimeout: false, timeoutMs: 600000 });
          await flush();
          assert.equal(context.defender.system.vitales.hp.value, before.hp, "aún sin daño mientras el GM procesa");
          release();
          await flush();
        }
      }
    }
  });
  await flush();
  assert.equal(diceClock.now, 32000, "la cadena ya consumió más de 30 s de reloj del GM");
  t.mock.timers.tick(30000);
  await flush();
  const state = damageModule.getDamageOperationClientState(context.pending.id);
  assert.ok([STATES.UNKNOWN, STATES.PENDING].includes(state.state), "timeout ⇒ desconocido/pendiente, nunca rechazado");
  assert.equal(warnings.some(message => /no fue resuelta/.test(message)), false, "sin aviso de fallo por timeout");
  const result = await operation;
  const resendResponse = await resend;
  assert.equal(queriesWhilePending >= 1, true);
  assert.equal(result.totalFinalDanio, 119);
  assert.equal(resendResponse.ok, true);
  assert.equal(resendResponse.result.damageResult.totalFinalDanio, 119, "el reenvío se une a la ejecución en curso");
  assert.ok(lateResponses.length > 0, "el ACK tardío llega y se descarta sin efecto");
  const after = snapshot(context);
  assert.equal(after.hp, before.hp - 119);
  assert.equal(hpUpdatesFor(context.defender), 1, "HP escrito una sola vez");
  assert.equal(after.dharma, (before.dharma + 16) % 5, "Dharma de 16 críticos aplicado una vez");
  assert.equal(after.karma, before.karma);
  assert.equal(after.damageCards, before.damageCards + 1, "una tarjeta de daño");
  assert.equal(damageModule.getDamageOperationClientState(context.pending.id).state, STATES.COMPLETED);
});

test("R3 P1: ACK perdido ⇒ reconciliación autoritativa completed; reenvío posterior devuelve el resultado sin reaplicar", async t => {
  const context = await readyDamage("r3-lost-ack", {
    damageResolution: "onOppositionWin", damageMode: "enabled", damageCostType: "basic"
  });
  trackHpWrites(context.defender);
  const before = snapshot(context);
  queueChain([1, 4]);
  dropResponse = dropOnce(data => data.result?.damageResult && !data.result?.state);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const operation = damageModule.requestResolvedDamageOperation(context.pending.id, {
    request: clientRequest(attackerOwner),
    reconcile: { attempts: 2, sleep: async () => {} }
  });
  await flush();
  assert.equal(context.pending.damage.status, "rolled", "el GM completó aunque el ACK se perdió");
  t.mock.timers.tick(30000);
  const result = await operation;
  assert.equal(droppedResponses.length >= 1, true);
  assert.equal(result.totalFinalDanio, 8);
  const afterFirst = snapshot(context);
  assert.ok(afterFirst.mp < before.mp, "MP adicional cobrado");

  const replay = clientRequest(attackerOwner)("mtrolExecuteResolvedDamage", {
    pendingActionId: context.pending.id, operationId: opId(context.pending)
  }, { transactionId: opId(context.pending), notifyOnTimeout: false });
  await flush();
  const replayResponse = await replay;
  assert.equal(replayResponse.ok, true);
  assert.equal(replayResponse.result.damageResult.totalFinalDanio, 8);
  const afterReplay = snapshot(context);
  assert.deepEqual(afterReplay, afterFirst, "sin daño, MP, Dharma/Karma, preparación ni tarjetas adicionales");
  assert.equal(hpUpdatesFor(context.defender), 1);
});

test("R3 P1: recarga del cliente durante resultado desconocido: estado derivado del pendingAction y consulta posterior", async t => {
  const context = await readyDamage("r3-reload");
  queueChain([1, 3]);
  const release = gateDiceAt(1);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const operation = damageModule.requestResolvedDamageOperation(context.pending.id, {
    request: clientRequest(attackerOwner),
    reconcile: { attempts: 1, sleep: async () => {} }
  });
  const settled = operation.then(() => null, error => error);
  await flush();
  t.mock.timers.tick(30000);
  const failure = await settled;
  assert.ok([STATES.PENDING, STATES.UNKNOWN].includes(failure?.damageOperationState));
  // F5: se pierde el estado local; el pendingAction sincronizado dice "rolling".
  damageModule.resetDamageOperationClientState();
  const derived = damageModule.getDamageOperationClientState(context.pending.id);
  assert.equal(derived.state, STATES.PENDING);
  assert.equal(derived.operationId, opId(context.pending));
  assert.match(resolutionMessageFor(context.pending.id).content, /Lanzando daño/);
  assert.doesNotMatch(resolutionMessageFor(context.pending.id).content, /mtrol-resolved-damage/, "sin botón para repetir");
  release();
  await flush();
  const reconciled = damageModule.reconcileDamageOperation(context.pending.id, {
    request: clientRequest(attackerOwner), attempts: 1, sleep: async () => {}
  });
  await flush();
  const outcome = await reconciled;
  assert.equal(outcome.state, STATES.COMPLETED);
  assert.equal(outcome.damageResult.totalFinalDanio, 6);
});

test("R3 P1: cambio de Primary durante la resolución sin recibo de daño ⇒ recovery-required, nunca se repite", async t => {
  const context = await readyDamage("r3-primary-lost");
  trackHpWrites(context.defender);
  const before = snapshot(context);
  queueChain([1, 1, 5]);
  gateDiceAt(1); // el GM A queda colgado en la cadena (proceso perdido)
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const operation = damageModule.requestResolvedDamageOperation(context.pending.id, {
    request: clientRequest(attackerOwner),
    reconcile: { attempts: 1, sleep: async () => {} }
  });
  await flush();
  assert.equal(context.pending.damage.executorUserId, gmUser.id);
  setPrimary(gmUserB); // GM A se desconecta; GM B asume
  try {
    const settled = operation.then(() => null, error => error);
    t.mock.timers.tick(30000);
    await flush();
    const failure = await settled;
    assert.equal(failure?.recoveryRequired, true);
    assert.equal(failure.reasonCode, "DAMAGE_OPERATION_RECOVERY_REQUIRED");
    assert.equal(context.pending.damage.status, "recovery-required");
    const resend = clientRequest(attackerOwner)("mtrolExecuteResolvedDamage", {
      pendingActionId: context.pending.id, operationId: opId(context.pending)
    }, { transactionId: opId(context.pending), notifyOnTimeout: false });
    await flush();
    const response = await resend;
    assert.equal(response.ok, false);
    assert.equal(response.reasonCode, "DAMAGE_OPERATION_RECOVERY_REQUIRED");
    assert.equal(hpUpdatesFor(context.defender), 0);
    assert.equal(snapshot(context).hp, before.hp);
    assert.match(resolutionMessageFor(context.pending.id).content, /no se repetirá automáticamente/);
    await damageModule.cancelResolvedDamageAuthoritative(context.pending.id, { requestingUserId: gmUserB.id });
    assert.equal(context.pending.damage.status, "cancelled");
    assert.equal(context.pending.damage.cancellationReason, "gm-recovery-closed");
  } finally {
    setPrimary(gmUser);
  }
});

test("R3 P1: cambio de Primary tras recibo damage.apply completado ⇒ el nuevo Primary reconcilia completed sin reaplicar", async t => {
  const context = await readyDamage("r3-primary-receipt");
  trackHpWrites(context.defender);
  const before = snapshot(context);
  queueChain([5]);
  // GM A muere al crear la tarjeta, tras aplicar el daño. La del GM B sí se crea.
  chatCreateInterceptor = data => game.user?.id === gmUser.id && JSON.stringify(data.flags ?? {}).includes('"category":"Daño localizado"')
    ? new Promise(() => {})
    : undefined;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const operation = damageModule.requestResolvedDamageOperation(context.pending.id, {
      request: clientRequest(attackerOwner),
      reconcile: { attempts: 1, sleep: async () => {} }
    });
    await flush();
    assert.equal(context.pending.damage.status, "rolling");
    assert.equal(hpUpdatesFor(context.defender), 1);
    setPrimary(gmUserB);
    t.mock.timers.tick(30000);
    await flush();
    const result = await operation;
    assert.equal(result.totalFinalDanio, 5);
    assert.equal(context.pending.damage.status, "rolled");
    assert.ok(context.pending.damage.reconciledAt);
    assert.equal(hpUpdatesFor(context.defender), 1, "sin reaplicar");
    assert.equal(snapshot(context).hp, before.hp - 5);
  } finally {
    chatCreateInterceptor = null;
    setPrimary(gmUser);
  }
});

test("R3 P1: nuevo Primary con el anterior todavía activo ⇒ recovery-required al consultar (E1); el anterior ya no escribe ni se repite", async () => {
  const context = await readyDamage("r3-previous-active");
  trackHpWrites(context.defender);
  queueChain([1, 3]);
  const release = gateDiceAt(1);
  const execution = damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: opId(context.pending)
  });
  await flush();
  gmUserZero.active = true; // GM 0 (id menor) se conecta: pasa a Primary; GM A sigue activo
  game.user = gmUserZero;
  try {
    const outcome = await damageModule.queryDamageOperationAuthoritative(context.pending.id, {
      requestingUserId: attackerOwner.id, operationId: opId(context.pending)
    });
    // FORGE-01 E1 (§7.6): el alcance de la operación impide que GM A siga
    // escribiendo, así que se clasifica sin esperarlo. Una operación anterior a
    // E1 conserva la espera (forge-e1-damage-authority, M2-A14).
    assert.equal(outcome.state, STATES.UNKNOWN);
    assert.equal(outcome.recoveryRequired, true);
    await assert.rejects(damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
      requestingUserId: attackerOwner.id, operationId: opId(context.pending)
    }), error => error.reasonCode === "DAMAGE_OPERATION_RECOVERY_REQUIRED");
    release();
    await assert.rejects(execution, error => error.reasonCode === "AUTHORITY_CONTEXT_STALE" || error.name === "AuthorityBoundaryError");
    assert.equal(context.pending.damage.status, "recovery-required");
    assert.equal(hpUpdatesFor(context.defender), 0);
  } finally {
    setPrimary(gmUser);
    release();
  }
});

test("R3 P1: fallo entre efectos mecánicos (tras Dharma, al escribir HP) ⇒ recovery-required sin reembolso ni repetición", async () => {
  const context = await readyDamage("r3-between-effects", {
    damageResolution: "onOppositionWin", damageMode: "enabled", damageCostType: "basic"
  });
  const before = snapshot(context);
  queueChain([1, 6]);
  const update = context.defender.update.bind(context.defender);
  context.defender.update = async changes => {
    if (Object.hasOwn(changes ?? {}, "system.vitales.hp.value")) throw new Error("fallo de escritura HP");
    return update(changes);
  };
  await assert.rejects(
    damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
      requestingUserId: attackerOwner.id, operationId: opId(context.pending)
    }),
    error => error.recoveryRequired === true
  );
  context.defender.update = update;
  const afterFail = snapshot(context);
  assert.equal(context.pending.damage.status, "recovery-required");
  assert.equal(afterFail.dharma, before.dharma + 1, "Dharma del crítico aplicado una vez");
  assert.ok(afterFail.mp < before.mp, "el MP no se reembolsa automáticamente con efectos parciales");
  const outcome = await damageModule.queryDamageOperationAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: opId(context.pending)
  });
  assert.equal(outcome.state, STATES.UNKNOWN);
  assert.equal(outcome.recoveryRequired, true);
  await assert.rejects(
    damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
      requestingUserId: attackerOwner.id, operationId: opId(context.pending)
    }),
    error => error.reasonCode === "DAMAGE_OPERATION_RECOVERY_REQUIRED"
  );
  await assert.rejects(
    damageModule.executeResolvedDamageAuthoritative(context.pending.id, { requestingUserId: attackerOwner.id }),
    /ya esta en ejecucion, fallo o ya fue ejecutado/
  );
  assert.deepEqual(snapshot(context), afterFail, "ningún efecto repetido");
});

test("R3 P1+P2: fallo parcial del Roll de daño después del primer dado extra ⇒ recovery-required, sin regenerar la cadena", async () => {
  const context = await readyDamage("r3-partial-roll");
  const before = snapshot(context);
  queueRoll("1d10", 1);  // daño: crítico
  queueRoll("1d10", 5);  // localización
  queueRoll("1d10", 1);  // primer extra: crítico; el segundo extra no existe ⇒ fallo
  await assert.rejects(
    damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
      requestingUserId: attackerOwner.id, operationId: opId(context.pending)
    }),
    error => error.mtrolEvaluationPartial === true && error.recoveryRequired === true
  );
  assert.equal(context.pending.damage.status, "recovery-required");
  assert.equal(context.pending.damage.recoveryReason, "critical-chain-partially-emitted");
  queueRoll("1d10", 9);
  await assert.rejects(
    damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
      requestingUserId: attackerOwner.id, operationId: opId(context.pending)
    }),
    error => error.reasonCode === "DAMAGE_OPERATION_RECOVERY_REQUIRED"
  );
  assert.equal(rollQueue.length, 1, "no se evalúan dados nuevos");
  rollQueue.length = 0;
  assert.deepEqual(snapshot(context), before, "sin HP, Dharma/Karma ni MP");
});

test("R3 P1: fallo antes de cualquier efecto sigue siendo rechazo seguro (reintentable con la misma identidad)", async () => {
  const context = await readyDamage("r3-safe-reject", { danio: "formula-invalida" });
  await assert.rejects(damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: opId(context.pending)
  }), /Formula de dano invalida/);
  const outcome = await damageModule.queryDamageOperationAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: opId(context.pending)
  });
  assert.equal(outcome.state, STATES.REJECTED);
  assert.equal(outcome.retryable, true);
  context.attackSkill.system.damageFormula = "1d6";
  queueRoll("1d6", 4);
  queueRoll("1d10", 5);
  const result = await damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: opId(context.pending)
  });
  assert.equal(result.totalFinalDanio, 4);
});

test("R3 P1: permisos en consulta y reenvío; identidad ajena rechazada", async () => {
  const context = await readyDamage("r3-permissions");
  queueChain([3]);
  await damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: opId(context.pending)
  });
  await assert.rejects(damageModule.queryDamageOperationAuthoritative(context.pending.id, {
    requestingUserId: defenderOwner.id, operationId: opId(context.pending)
  }), error => error.reasonCode === "DAMAGE_OPERATION_FORBIDDEN");
  await assert.rejects(damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
    requestingUserId: defenderOwner.id, operationId: opId(context.pending)
  }), error => error.reasonCode === "DAMAGE_OPERATION_FORBIDDEN");
  await assert.rejects(damageModule.queryDamageOperationAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: "damage:otra:1"
  }), error => error.reasonCode === "DAMAGE_OPERATION_MISMATCH");
  const asGM = await damageModule.queryDamageOperationAuthoritative(context.pending.id, {
    requestingUserId: gmUserB.id, operationId: opId(context.pending)
  });
  assert.equal(asGM.state, STATES.COMPLETED);
  // Por socket: el emisor real (defensor) no puede consultar.
  const query = clientRequest(defenderOwner)("mtrolQueryDamageOperation", {
    pendingActionId: context.pending.id, operationId: opId(context.pending)
  }, { transactionId: opId(context.pending), notifyOnTimeout: false });
  await flush();
  const response = await query;
  assert.equal(response.ok, false);
  assert.equal(response.reasonCode, "DAMAGE_OPERATION_FORBIDDEN");
});

test("R3 P1: solicitud perdida antes de llegar al GM ⇒ rejected NOT_STARTED; el reenvío con la misma identidad ejecuta una vez", async t => {
  const context = await readyDamage("r3-lost-request");
  trackHpWrites(context.defender);
  const handler = socketHandlers.get("system.mtrol");
  let dropNextExecute = true;
  socketHandlers.set("system.mtrol", (data, sender) => {
    if (dropNextExecute && data.action === "mtrolExecuteResolvedDamage") { dropNextExecute = false; return; }
    return handler(data, sender);
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const operation = damageModule.requestResolvedDamageOperation(context.pending.id, {
      request: clientRequest(attackerOwner),
      reconcile: { attempts: 1, sleep: async () => {} }
    });
    const settled = operation.then(() => null, error => error);
    await flush();
    t.mock.timers.tick(30000);
    await flush();
    const failure = await settled;
    assert.equal(failure?.reasonCode, "DAMAGE_OPERATION_NOT_STARTED");
    assert.equal(failure.retryable, true);
    queueChain([2 + 2]);
    const retry = damageModule.requestResolvedDamageOperation(context.pending.id, {
      request: clientRequest(attackerOwner)
    });
    await flush();
    const result = await retry;
    assert.equal(result.totalFinalDanio, 4);
    assert.equal(hpUpdatesFor(context.defender), 1);
  } finally {
    socketHandlers.set("system.mtrol", handler);
  }
});

test("R3 P1: ausencia de duplicación con original + reenvíos + consultas concurrentes (daño, MP, Dharma/Karma, preparación)", async () => {
  const context = await readyDamage("r3-no-dup", {
    damageResolution: "onOppositionWin", damageMode: "enabled", damageCostType: "basic"
  });
  trackHpWrites(context.defender);
  const before = snapshot(context);
  queueChain([1, 2 + 1]);
  const release = gateDiceAt(1);
  const id = opId(context.pending);
  const calls = [
    damageModule.executeResolvedDamageAuthoritative(context.pending.id, { requestingUserId: attackerOwner.id, operationId: id }),
    damageModule.executeResolvedDamageAuthoritative(context.pending.id, { requestingUserId: attackerOwner.id, operationId: id }),
    damageModule.executeResolvedDamageAuthoritative(context.pending.id, { requestingUserId: gmUser.id, operationId: id })
  ];
  await flush();
  const pendingQuery = await damageModule.queryDamageOperationAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: id
  });
  assert.equal(pendingQuery.state, STATES.PENDING);
  release();
  const results = await Promise.all(calls);
  assert.deepEqual(results.map(result => result.totalFinalDanio), [6, 6, 6]);
  const replay = await damageModule.executeResolvedDamageAuthoritative(context.pending.id, {
    requestingUserId: attackerOwner.id, operationId: id
  });
  assert.equal(replay.totalFinalDanio, 6);
  const after = snapshot(context);
  assert.equal(after.hp, before.hp - 6);
  assert.equal(hpUpdatesFor(context.defender), 1);
  assert.equal(after.dharma, before.dharma + 1);
  assert.equal(after.karma, before.karma);
  assert.equal(before.mp - after.mp > 0, true);
  assert.equal(after.damageCards, before.damageCards + 1);
  const expectedSystem = deepClone(before.attackerSystem);
  expectedSystem.vitales.mp.value = after.mp;
  expectedSystem.recursos.dharma = after.dharma;
  assert.deepEqual(after.attackerSystem, expectedSystem, "preparación y demás recursos del atacante intactos");
  const destinyReceipt = runtime.transactionCoordinator.get({ combat: game.combat, actor: context.attacker }, `${id}:destiny`);
  assert.equal(destinyReceipt?.status, "completed", "Dharma/Karma ligado a un id hijo estable");
});
