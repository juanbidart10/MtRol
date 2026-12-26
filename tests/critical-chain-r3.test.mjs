// CORE-01 R3 (Ola 1, A1) P2: fallo parcial de la evaluación. Un Roll que falla
// tras emitir parte de su cadena crítica (animación de la base o primer dado
// extra) queda consumido: nunca se regenera en silencio. Un fallo anterior a
// toda emisión lo libera. Reloj, sleep y temporizador inyectados.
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

function failingSleep(message = "sleep interrumpido") {
  return async ms => {
    sleeps.push(ms);
    throw new Error(message);
  };
}

test("R3 P2: fallo después del primer dado extra deja el Roll 'partial' y el reintento se rechaza con reasonCode propio", async () => {
  reset();
  const roll = baseRoll("base", 10, [1]);
  queue(10, 1); // primer extra (crítico otra vez); el segundo extra falta ⇒ falla
  let failure = null;
  await engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep, animationTimer: idleTimer })
    .catch(error => { failure = error; });
  assert.ok(failure, "la evaluación debía fallar al pedir el segundo extra");
  assert.equal(failure.mtrolEvaluationPartial, true);
  assert.equal(failure.mtrolExtraRollsEvaluated, 1);
  assert.equal(engine.mtrolEstadoEvaluacionRoll(roll), "partial");
  const showsBefore = calls.length;
  const evaluationsBefore = evaluations;

  queue(10, 7);
  await assert.rejects(
    engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep, animationTimer: idleTimer }),
    error => error.reasonCode === engine.MTROL_ROLL_EVALUATION_PARTIAL
  );
  assert.equal(evaluations, evaluationsBefore, "no se regenera la cadena");
  assert.equal(calls.length, showsBefore, "no se re-anima nada ya emitido");
  assert.notEqual(engine.MTROL_ROLL_EVALUATION_PARTIAL, engine.MTROL_ROLL_EVALUATION_REENTRANT);
  assert.equal(rollQueue.length, 1, "el dado preparado para el reintento no se consume");
});

test("R3 P2: fallo tras emitir la animación de la base y antes del primer extra también es parcial", async () => {
  reset();
  const roll = baseRoll("base", 10, [1]);
  let failure = null;
  await engine.mtrolEvaluarDadosMtrol(roll, { sleep: failingSleep(), animationTimer: idleTimer })
    .catch(error => { failure = error; });
  assert.equal(failure?.mtrolEvaluationPartial, true);
  assert.equal(failure.mtrolExtraRollsEvaluated, 0);
  assert.deepEqual(calls.map(call => call.rollId), ["base"], "la base se emitió una vez");
  assert.equal(engine.mtrolEstadoEvaluacionRoll(roll), "partial");
  await assert.rejects(
    engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep }),
    error => error.reasonCode === engine.MTROL_ROLL_EVALUATION_PARTIAL
  );
  assert.equal(calls.length, 1);
});

test("R3 P2: fallo antes de toda emisión (sin DSN y sin dado extra) libera el Roll para un reintento explícito", async () => {
  reset();
  game.dice3d = null;
  const roll = baseRoll("base", 10, [1]);
  let failure = null;
  await engine.mtrolEvaluarDadosMtrol(roll, { sleep: failingSleep() })
    .catch(error => { failure = error; });
  assert.ok(failure);
  assert.notEqual(failure.mtrolEvaluationPartial, true);
  assert.equal(engine.mtrolEstadoEvaluacionRoll(roll), null);
  queue(10, 7);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep });
  assert.equal(result.totalExtra, 14);
  assert.equal(engine.mtrolEstadoEvaluacionRoll(roll), "completed");
});

test("R3 P2: Roll completado ⇒ el reintento sigue siendo REENTRANT (contrato R2) y el estado es 'completed'", async () => {
  reset();
  const roll = baseRoll("base", 10, [1]);
  queue(10, 1, 4);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep, animationTimer: idleTimer });
  assert.equal(result.totalExtra, 12, "1→1→4 = 4×3, regla intacta");
  assert.deepEqual(sleeps, [2000, 2000], "evaluación secuencial con delay intacta");
  assert.equal(engine.mtrolEstadoEvaluacionRoll(roll), "completed");
  await assert.rejects(
    engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep }),
    error => error.reasonCode === engine.MTROL_ROLL_EVALUATION_REENTRANT
  );
});

test("R3 P2: fallo parcial con animación colgada no promete cancelarla ni deja rechazos sin gestionar", async () => {
  reset();
  behaviour = pendingForever;
  const roll = baseRoll("base", 10, [1]);
  queue(10, 1);
  await assert.rejects(engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep, animationTimer: expiringTimer }));
  await tick();
  assert.equal(engine.mtrolEstadoEvaluacionRoll(roll), "partial");
  assert.equal(engine.mtrolEstadoVisualRoll(roll), "timeout", "la base queda como emitida/ambigua, no cancelada");
  assert.deepEqual(unhandled, []);
});
