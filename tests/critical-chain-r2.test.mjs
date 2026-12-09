// CORE-01 R2 (Ola 1, A1): reproducciones de QA-01 (Codex) convertidas en
// tests permanentes. Disponibilidad desacoplada de Dice So Nice (espera
// acotada), fallos de visualización sin duplicados y reentrada sobre el mismo
// Roll. Reloj, sleep y temporizador de animación inyectados: sin esperas reales.
import test from "node:test";
import assert from "node:assert/strict";

const rollQueue = [];
const events = [];
const messages = [];
const unhandled = [];

let clock = 0;
let rollSeq = 0;
let evaluations = 0;

process.on("unhandledRejection", reason => { unhandled.push(reason); });

class MockRoll {
  constructor(formula) {
    this.id = `extra-${++rollSeq}`;
    this.formula = formula;
    this.total = null;
    this.dice = [];
    this.evaluated = false;
  }

  async evaluate() {
    assert.equal(this.evaluated, false, "Un Roll no debe evaluarse dos veces.");
    const next = rollQueue.shift();
    assert.ok(next, `Falta resultado para ${this.formula}`);
    assert.equal(next.formula, this.formula);
    this.total = next.value;
    this.dice = [{ faces: next.faces, results: [{ result: next.value, active: true }] }];
    this.evaluated = true;
    evaluations++;
    events.push({ type: "evaluate", rollId: this.id, value: next.value, at: clock });
    return this;
  }
}

globalThis.Roll = MockRoll;

// Dice So Nice configurable por test: `behaviour(roll)` decide qué devuelve
// showForRoll (promesa pendiente, rechazo, false, throw síncrono...).
const calls = [];
let behaviour = async () => true;
const dice3d = {
  showForRoll(roll, user, synchronize) {
    calls.push({ rollId: roll.id, synchronize, at: clock });
    events.push({ type: "show", rollId: roll.id, at: clock });
    return behaviour(roll);
  }
};

globalThis.game = { user: { id: "author" }, dice3d };

globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  async create(data) {
    const message = { id: `message-${messages.length + 1}`, ...data };
    messages.push(message);
    return message;
  }
};

const engine = await import("../scripts/rolls/dice-engine.js");
const chat = await import("../scripts/rolls/chat-rolls.js");

const sleeps = [];
const timers = [];

function reset() {
  rollQueue.length = 0;
  events.length = 0;
  messages.length = 0;
  calls.length = 0;
  sleeps.length = 0;
  timers.length = 0;
  unhandled.length = 0;
  clock = 0;
  evaluations = 0;
  behaviour = async () => true;
  game.dice3d = dice3d;
}

async function fakeSleep(ms) {
  sleeps.push(ms);
  events.push({ type: "sleep", ms, at: clock });
  clock += ms;
}

// Temporizador de animación que vence en cuanto se arma (simula que la
// espera acotada se agotó) y avanza el reloj lo pedido.
function expiringTimer(ms) {
  timers.push(ms);
  events.push({ type: "timeout", ms, at: clock });
  clock += ms;
  return { promise: Promise.resolve(), cancel() {} };
}

// Temporizador que nunca vence: sólo para animaciones que sí resuelven.
function idleTimer(ms) {
  timers.push(ms);
  return { promise: new Promise(() => {}), cancel() {} };
}

const pendingForever = () => new Promise(() => {});

function baseRoll(id, faces, values) {
  return {
    id,
    formula: `${values.length}d${faces}`,
    total: values.reduce((sum, value) => sum + value, 0),
    dice: [{ faces, results: values.map(result => ({ result, active: true })) }],
    async render() {
      return `<div class="dice-roll">${id}</div>`;
    }
  };
}

function queue(faces, ...values) {
  for (const value of values) rollQueue.push({ formula: `1d${faces}`, faces, value });
}

const tick = () => new Promise(resolve => setImmediate(resolve));

function callsPerRoll() {
  const counts = new Map();
  for (const call of calls) counts.set(call.rollId, (counts.get(call.rollId) ?? 0) + 1);
  return counts;
}

async function createCard(roll, result) {
  return chat.mtrolCreateRollMessage({ rolls: [roll, ...result.extraRolls], content: "x" });
}

test("constantes R2: espera acotada por animación y presupuesto de cadena documentados", () => {
  assert.equal(engine.MTROL_CRITICAL_CHAIN_DELAY_MS, 2000);
  assert.equal(engine.MTROL_DICE_ANIMATION_TIMEOUT_MS, 4000);
  assert.equal(engine.MTROL_CRITICAL_CHAIN_ANIMATION_BUDGET_MS, 10000);
});

test("showForRoll pendiente para siempre: la mecánica continúa tras la espera acotada, sin reintentos y con skip", async () => {
  reset();
  behaviour = pendingForever;
  queue(10, 1, 7);
  const roll = baseRoll("base", 10, [1]);

  const result = await engine.mtrolEvaluarDadosMtrol(roll, {
    sleep: fakeSleep,
    animationTimer: expiringTimer,
    now: () => clock
  });

  assert.equal(result.pifia, false);
  assert.equal(result.totalExtra, 21);
  assert.equal(evaluations, 2);
  assert.deepEqual(sleeps, [2000, 2000]);
  assert.ok(timers.every(ms => ms <= 4000), "cada espera visual está acotada");
  assert.equal(engine.mtrolEstadoVisualRoll(roll), "timeout");
  for (const extra of result.extraRolls) assert.equal(engine.mtrolEstadoVisualRoll(extra), "timeout");

  await createCard(roll, result);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].flags["dice-so-nice"].skip, true, "entrega ambigua: nunca re-animar");
  assert.deepEqual([...callsPerRoll().values()], [1, 1, 1], "un único intento por dado, sin reintento");
});

test("el delay de 2000 ms precede a cada evaluación aunque la animación expire (sin precálculo)", async () => {
  reset();
  behaviour = pendingForever;
  queue(10, 1, 4);
  const roll = baseRoll("base", 10, [1]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, {
    sleep: fakeSleep,
    animationTimer: expiringTimer,
    now: () => clock
  });
  const [e1, e2] = result.extraRolls.map(extra => extra.id);
  assert.deepEqual(
    events.map(({ type, rollId, ms }) => [type, rollId ?? ms]),
    [
      ["show", "base"], ["timeout", 4000],
      ["sleep", 2000], ["evaluate", e1], ["show", e1], ["timeout", 4000],
      ["sleep", 2000], ["evaluate", e2], ["show", e2], ["timeout", 2000]
    ],
    "la tercera espera se recorta al presupuesto restante (10000 - 8000)"
  );
});

test("rechazo de showForRoll: resultado mecánico intacto, estado 'rejected', sin reintento ni rechazo no gestionado", async () => {
  reset();
  behaviour = async () => { throw new Error("DSN boom"); };
  queue(12, 1, 6);
  const roll = baseRoll("base", 12, [1]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, {
    sleep: fakeSleep,
    animationTimer: idleTimer,
    now: () => clock
  });

  assert.equal(result.pifia, false);
  assert.equal(result.totalExtra, 18);
  assert.equal(evaluations, 2);
  assert.equal(engine.mtrolEstadoVisualRoll(roll), "rejected");

  await createCard(roll, result);
  await tick();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].flags["dice-so-nice"].skip, true);
  assert.equal(calls.length, 3, "sin reintento tras rechazo");
  assert.deepEqual(unhandled, []);
});

test("showForRoll devuelve false: se trata como entrega no confirmada (posible broadcast), sin reintento y con skip", async () => {
  reset();
  behaviour = async () => false;
  queue(8, 5);
  const roll = baseRoll("base", 8, [1]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, {
    sleep: fakeSleep,
    animationTimer: idleTimer,
    now: () => clock
  });

  assert.equal(result.totalExtra, 10);
  assert.equal(engine.mtrolEstadoVisualRoll(roll), "declined");
  assert.equal(engine.mtrolRollYaMostrado(roll), true);
  await createCard(roll, result);
  assert.equal(messages[0].flags["dice-so-nice"].skip, true);
  assert.equal(calls.length, 2);
});

test("entrega ambigua: un rechazo o resolución tardía tras el timeout no reintenta ni duplica la tarjeta", async () => {
  reset();
  const late = [];
  behaviour = () => new Promise((resolve, reject) => late.push({ resolve, reject }));
  queue(10, 3);
  const roll = baseRoll("base", 10, [1]);
  const location = baseRoll("location", 10, [6]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, {
    sleep: fakeSleep,
    animationTimer: expiringTimer,
    now: () => clock
  });
  assert.equal(result.totalExtra, 6);

  late[0].reject(new Error("late failure"));
  late[1].resolve(true);
  await tick();
  assert.equal(engine.mtrolEstadoVisualRoll(roll), "timeout", "el estado no se reescribe por el resultado tardío");

  await chat.mtrolCreateRollMessage(
    { rolls: [roll, ...result.extraRolls, location], content: "x" },
    {}
  );
  // Segundo intento de mostrar el mismo Roll ambiguo (p. ej. otro consumidor).
  assert.equal(await engine.mtrolMostrarDados(roll), true);
  await tick();

  const perRoll = callsPerRoll();
  assert.equal(perRoll.get("base"), 1);
  assert.equal(perRoll.get(result.extraRolls[0].id), 1);
  assert.equal(perRoll.get("location"), 1, "el Roll restante se anima una sola vez");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].flags["dice-so-nice"].skip, true);
  assert.deepEqual(unhandled, []);
});

test("sin Dice So Nice (ausente, sin showForRoll o throw síncrono): 'not-started', misma mecánica y tarjeta sin skip", async () => {
  for (const variant of ["absent", "no-api", "sync-throw"]) {
    reset();
    if (variant === "absent") game.dice3d = undefined;
    if (variant === "no-api") game.dice3d = {};
    if (variant === "sync-throw") {
      game.dice3d = { showForRoll() { calls.push({ rollId: "x" }); throw new Error("sync"); } };
    }
    queue(20, 1, 7);
    const roll = baseRoll(`base-${variant}`, 20, [1]);
    const result = await engine.mtrolEvaluarDadosMtrol(roll, {
      sleep: fakeSleep,
      animationTimer: expiringTimer,
      now: () => clock
    });

    assert.equal(result.totalExtra, 21, variant);
    assert.deepEqual(sleeps, [2000, 2000], variant);
    assert.equal(evaluations, 2, variant);
    assert.deepEqual(timers, [], `${variant}: no se espera animación que nunca empezó`);
    assert.equal(engine.mtrolEstadoVisualRoll(roll), "not-started", variant);
    assert.equal(engine.mtrolRollYaMostrado(roll), false, variant);

    await createCard(roll, result);
    assert.equal(messages.length, 1, variant);
    assert.equal(messages[0].flags["dice-so-nice"], undefined, `${variant}: los clientes con DSN animan desde la tarjeta`);
  }
});

test("throw síncrono sólo en la base: la tarjeta reintenta ese Roll no iniciado una única vez", async () => {
  reset();
  behaviour = roll => {
    if (roll.id === "base") throw new Error("sync base");
    return Promise.resolve(true);
  };
  queue(10, 5);
  const roll = baseRoll("base", 10, [1]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, {
    sleep: fakeSleep,
    animationTimer: idleTimer,
    now: () => clock
  });
  assert.equal(engine.mtrolEstadoVisualRoll(roll), "not-started");
  assert.equal(engine.mtrolEstadoVisualRoll(result.extraRolls[0]), "confirmed");

  await createCard(roll, result);
  assert.equal(callsPerRoll().get("base"), 2, "no iniciado ⇒ un reintento seguro en la tarjeta");
  assert.equal(callsPerRoll().get(result.extraRolls[0].id), 1);
  assert.equal(messages[0].flags["dice-so-nice"].skip, true);
});

test("reentrada concurrente sobre el mismo Roll: una sola cadena, la segunda llamada se rechaza de forma determinista", async () => {
  reset();
  let release;
  const gatedSleep = ms => {
    sleeps.push(ms);
    return new Promise(resolve => { release = resolve; });
  };
  queue(10, 5);
  const roll = baseRoll("base", 10, [1]);

  const first = engine.mtrolEvaluarDadosMtrol(roll, { sleep: gatedSleep, animationTimer: idleTimer });
  await tick();
  await assert.rejects(
    engine.mtrolEvaluarDadosMtrol(roll, { sleep: gatedSleep, animationTimer: idleTimer }),
    error => error.reasonCode === "MTROL_ROLL_EVALUATION_REENTRANT"
  );
  release();
  const result = await first;

  assert.equal(result.totalExtra, 10);
  assert.equal(evaluations, 1, "los dados extra se evalúan una vez");
  assert.deepEqual(sleeps, [2000]);
  assert.equal(callsPerRoll().get("base"), 1);

  await assert.rejects(
    engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep }),
    error => error.reasonCode === "MTROL_ROLL_EVALUATION_REENTRANT",
    "reentrada secuencial tras resolver: también rechazada"
  );
  assert.equal(evaluations, 1);
});

test("una evaluación fallida libera el Roll para un reintento explícito", async () => {
  reset();
  const roll = baseRoll("base", 10, [5]);
  await assert.rejects(
    engine.mtrolEvaluarDadosMtrol(roll, {
      dharmaContext: { enabled: true, state: "pending" }
    })
  );
  const result = await engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep });
  assert.equal(result.pifia, false);
});

test("cadena larga (7 críticos): x8, 7 delays, espera visual total acotada por el presupuesto", async () => {
  reset();
  behaviour = pendingForever;
  queue(10, 1, 1, 1, 1, 1, 1, 5);
  const roll = baseRoll("base", 10, [1]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, {
    sleep: fakeSleep,
    animationTimer: expiringTimer,
    now: () => clock
  });

  assert.equal(result.pifia, false);
  assert.equal(result.totalExtra, 40);
  assert.equal(result.cantidadDharma, 7);
  assert.equal(result.extraRolls.length, 7);
  assert.equal(evaluations, 7);
  assert.deepEqual(sleeps, Array(7).fill(2000));
  assert.equal(calls.length, 8, "un intento visual por dado aunque se agote el presupuesto");
  const waited = timers.reduce((sum, ms) => sum + ms, 0);
  assert.ok(waited <= 10000, `espera visual ${waited} ≤ 10000`);
  assert.ok(clock <= 7 * 2000 + 10000, `duración ${clock} ≤ 24000 (< socket 30000)`);
  for (const extra of result.extraRolls) {
    assert.ok(engine.mtrolRollYaMostrado(extra));
  }
  await tick();
  assert.deepEqual(unhandled, []);
});

test("tiradas independientes simultáneas: una animación colgada no bloquea otra tirada", async () => {
  reset();
  behaviour = roll => (roll.id === "A" ? pendingForever() : Promise.resolve(true));
  let fireA;
  const timerA = ms => {
    timers.push(ms);
    return { promise: new Promise(resolve => { fireA = resolve; }), cancel() {} };
  };
  const rollA = baseRoll("A", 10, [1]);
  const rollB = baseRoll("B", 12, [1]);

  const pendingA = engine.mtrolEvaluarDadosMtrol(rollA, { sleep: fakeSleep, animationTimer: timerA });
  await tick();
  assert.equal(typeof fireA, "function", "A espera su animación acotada");

  queue(12, 5);
  const resultB = await engine.mtrolEvaluarDadosMtrol(rollB, { sleep: fakeSleep, animationTimer: idleTimer });
  assert.equal(resultB.totalExtra, 10);
  assert.equal(engine.mtrolEstadoVisualRoll(rollB), "confirmed");

  queue(10, 3);
  fireA();
  await tick();
  fireA();
  const resultA = await pendingA;
  assert.equal(resultA.totalExtra, 6);
  assert.equal(engine.mtrolEstadoVisualRoll(rollA), "timeout");
});

test("pifia durante cadena con animaciones fallidas: anula, cuenta Karma y no evalúa más dados", async () => {
  reset();
  behaviour = async () => { throw new Error("DSN boom"); };
  queue(10, 1, 2);
  const result = await engine.mtrolEvaluarDadosMtrol(baseRoll("base", 10, [1]), {
    sleep: fakeSleep,
    animationTimer: idleTimer,
    now: () => clock
  });
  assert.equal(result.pifia, true);
  assert.equal(result.cantidadDharma, 2);
  assert.equal(result.cantidadKarma, 1);
  assert.equal(result.extraRolls.length, 2);
  assert.equal(evaluations, 2);
  assert.equal(rollQueue.length, 0);
});

test("resolución mecánica única: un consumidor que repite la secuencia no aplica efectos ni tarjeta dos veces", async () => {
  reset();
  queue(10, 1, 7);
  const roll = baseRoll("base", 10, [1]);
  const applied = [];

  async function consumer() {
    const result = await engine.mtrolEvaluarDadosMtrol(roll, {
      sleep: fakeSleep,
      animationTimer: idleTimer,
      now: () => clock
    });
    applied.push({ dharma: result.cantidadDharma, karma: result.cantidadKarma });
    await createCard(roll, result);
    return result;
  }

  const outcomes = await Promise.allSettled([consumer(), consumer()]);
  assert.deepEqual(outcomes.map(outcome => outcome.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(applied.length, 1, "Dharma/Karma se aplican una sola vez");
  assert.deepEqual(applied[0], { dharma: 2, karma: 0 });
  assert.equal(evaluations, 2);
  assert.equal(messages.length, 1, "una única tarjeta definitiva");
  assert.equal(messages[0].flags["dice-so-nice"].skip, true);
  assert.deepEqual([...callsPerRoll().values()], [1, 1, 1]);
});
