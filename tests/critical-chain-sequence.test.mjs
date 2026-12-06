// CORE-01 (Ola 1, A1): cadena crítica secuencial con 2.000 ms reales entre
// cada crítico y la evaluación de su siguiente dado. Reloj y sleep
// inyectados: ningún test espera tiempo real.
import test from "node:test";
import assert from "node:assert/strict";

const rollQueue = [];
const events = [];
const visuals = [];
const messages = [];

let clock = 0;
let rollSeq = 0;
let evaluations = 0;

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

// Modelo Dice So Nice (v6.4.6, Foundry v14): showForRoll con synchronize
// anima en el autor y en los demás clientes; un ChatMessage con Rolls se
// anima en cada cliente salvo que lleve flags["dice-so-nice"].skip.
const dice3d = {
  async showForRoll(roll, user, synchronize) {
    events.push({ type: "show", rollId: roll.id, at: clock });
    for (const clientId of synchronize ? ["author", "remote"] : ["author"]) {
      for (const die of roll.dice ?? []) {
        for (const _result of die.results ?? []) {
          visuals.push({ clientId, rollId: roll.id, source: "api" });
        }
      }
    }
    return true;
  }
};

globalThis.game = { user: { id: "author" }, dice3d };

globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  async create(data) {
    const message = { id: `message-${messages.length + 1}`, ...data };
    messages.push(message);
    if (data.flags?.["dice-so-nice"]?.skip !== true && game.dice3d) {
      for (const clientId of ["author", "remote"]) {
        for (const roll of data.rolls ?? []) {
          for (const die of roll.dice ?? []) {
            for (const _result of die.results ?? []) {
              visuals.push({ clientId, rollId: roll.id, source: "message" });
            }
          }
        }
      }
    }
    return message;
  }
};

const engine = await import("../scripts/rolls/dice-engine.js");
const chat = await import("../scripts/rolls/chat-rolls.js");

function reset() {
  rollQueue.length = 0;
  events.length = 0;
  visuals.length = 0;
  messages.length = 0;
  clock = 0;
  evaluations = 0;
  game.dice3d = dice3d;
}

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

const sleeps = [];
async function fakeSleep(ms) {
  sleeps.push(ms);
  events.push({ type: "sleep", ms, at: clock });
  clock += ms;
}

function countDice(rolls) {
  return rolls.reduce(
    (sum, roll) => sum + roll.dice.reduce((acc, die) => acc + die.results.length, 0),
    0
  );
}

test("el delay es una constante exportada de 2000 ms y el sleep por defecto usa setTimeout", async () => {
  reset();
  assert.equal(engine.MTROL_CRITICAL_CHAIN_DELAY_MS, 2000);

  const original = globalThis.setTimeout;
  const requested = [];
  globalThis.setTimeout = (callback, ms) => {
    requested.push(ms);
    queueMicrotask(callback);
    return 0;
  };
  try {
    queue(10, 5);
    await engine.mtrolEvaluarDadosMtrol(baseRoll("base", 10, [1]));
  } finally {
    globalThis.setTimeout = original;
  }
  assert.deepEqual(requested, [2000]);
});

test("d10 crítico → crítico → 7: x3, extra 21, dos delays de 2000 ms y evaluación real tras cada delay", async () => {
  reset();
  sleeps.length = 0;
  queue(10, 1, 7);
  const roll = baseRoll("base", 10, [1]);

  const result = await engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep });

  assert.equal(result.pifia, false);
  assert.equal(result.totalExtra, 21);
  assert.equal(result.cantidadDharma, 2);
  assert.equal(result.cantidadKarma, 0);
  assert.equal(result.extraRolls.length, 2);
  assert.deepEqual(sleeps, [2000, 2000]);

  const [e1, e2] = result.extraRolls.map(extra => extra.id);
  assert.deepEqual(
    events.map(({ type, rollId, ms, at }) => [type, rollId ?? ms, at]),
    [
      ["show", "base", 0],
      ["sleep", 2000, 0],
      ["evaluate", e1, 2000],
      ["show", e1, 2000],
      ["sleep", 2000, 2000],
      ["evaluate", e2, 4000],
      ["show", e2, 4000]
    ]
  );
  assert.equal(evaluations, 2);
});

test("una pifia a mitad de cadena anula la tirada y se muestra una sola vez", async () => {
  reset();
  sleeps.length = 0;
  queue(10, 1, 2);
  const result = await engine.mtrolEvaluarDadosMtrol(baseRoll("base", 10, [1]), { sleep: fakeSleep });

  assert.equal(result.pifia, true);
  assert.equal(result.cantidadDharma, 2);
  assert.equal(result.cantidadKarma, 1);
  assert.equal(result.extraRolls.length, 2);
  assert.equal(evaluations, 2);
  assert.deepEqual(sleeps, [2000, 2000]);
  assert.equal(events.filter(event => event.type === "show").length, 3);
});

test("d4 y d6 nunca encadenan; d6 pifia con 1", async () => {
  reset();
  sleeps.length = 0;
  for (const value of [1, 2, 3, 4]) {
    const result = await engine.mtrolEvaluarDadosMtrol(baseRoll("d4", 4, [value]), { sleep: fakeSleep });
    assert.equal(result.pifia, false, `d4=${value}`);
    assert.equal(result.cantidadDharma + result.cantidadKarma, 0, `d4=${value}`);
    assert.equal(result.extraRolls.length, 0);
  }
  for (const value of [1, 2, 3, 4, 5, 6]) {
    const result = await engine.mtrolEvaluarDadosMtrol(baseRoll("d6", 6, [value]), { sleep: fakeSleep });
    assert.equal(result.pifia, value === 1, `d6=${value}`);
    assert.equal(result.cantidadKarma, value === 1 ? 1 : 0, `d6=${value}`);
    assert.equal(result.cantidadDharma, 0, `d6=${value}`);
    assert.equal(result.extraRolls.length, 0);
  }
  assert.deepEqual(sleeps, []);
  assert.equal(evaluations, 0);
  assert.equal(events.length, 0, "sin cadena no hay visual directa ni delay");
});

test("pipeline completo: evaluaciones == dados extra, una visual por dado y cliente, un único ChatMessage.create", async () => {
  reset();
  queue(10, 1, 7);
  const roll = baseRoll("base", 10, [1, 9]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep });
  const prepared = await chat.mtrolPrepareChatRolls([{ roll }, ...result.extraRolls.map(extra => ({ roll: extra }))]);

  await chat.mtrolCreateRollMessage({ rolls: prepared.rolls, content: prepared.html });

  assert.equal(messages.length, 1);
  assert.equal(messages[0].flags["dice-so-nice"].skip, true);
  assert.ok(messages[0].flags.mtrol.rollCard, "conserva la metadata de tarjeta");
  assert.equal(evaluations, result.extraRolls.length);
  const totalDice = countDice(prepared.rolls);
  for (const clientId of ["author", "remote"]) {
    assert.equal(visuals.filter(visual => visual.clientId === clientId).length, totalDice, clientId);
  }
  assert.equal(visuals.filter(visual => visual.source === "message").length, 0);
});

test("un Roll no encadenado en un mensaje con cadena se muestra una vez antes de crear la tarjeta", async () => {
  reset();
  queue(10, 4);
  const roll = baseRoll("base", 10, [1]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep });
  const location = baseRoll("location", 10, [6]);

  await chat.mtrolCreateRollMessage({ rolls: [roll, ...result.extraRolls, location], content: "x" });

  assert.equal(messages.length, 1);
  assert.equal(messages[0].flags["dice-so-nice"].skip, true);
  const locationVisuals = visuals.filter(visual => visual.rollId === "location");
  assert.deepEqual(locationVisuals.map(visual => visual.clientId).sort(), ["author", "remote"]);
  for (const clientId of ["author", "remote"]) {
    assert.equal(visuals.filter(visual => visual.clientId === clientId).length, 3, clientId);
  }
});

test("una tirada sin cadena conserva la fuente visual única del ChatMessage (v1.4.2)", async () => {
  reset();
  const roll = baseRoll("plain", 10, [5]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep });
  await chat.mtrolCreateRollMessage({ rolls: [roll, ...result.extraRolls], content: "x" });

  assert.equal(events.length, 0);
  assert.equal(messages[0].flags["dice-so-nice"], undefined);
  assert.deepEqual(visuals.map(visual => visual.source), ["message", "message"]);
});

test("dos tiradas concurrentes no se bloquean ni comparten estado", async () => {
  reset();
  let releaseA;
  const sleepA = ms => {
    events.push({ type: "sleep-a", ms });
    return new Promise(resolve => { releaseA = resolve; });
  };
  const sleepB = async ms => { events.push({ type: "sleep-b", ms }); };

  const rollA = baseRoll("A", 10, [1]);
  const rollB = baseRoll("B", 12, [1]);

  const pendingA = engine.mtrolEvaluarDadosMtrol(rollA, { sleep: sleepA });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof releaseA, "function", "A espera su delay");

  queue(12, 5);
  const resultB = await engine.mtrolEvaluarDadosMtrol(rollB, { sleep: sleepB });
  assert.equal(resultB.totalExtra, 10);
  assert.equal(resultB.extraRolls.length, 1);

  queue(10, 3);
  releaseA();
  const resultA = await pendingA;
  assert.equal(resultA.totalExtra, 6);
  assert.equal(resultA.extraRolls.length, 1);
  assert.notEqual(resultA.extraRolls[0], resultB.extraRolls[0]);

  await chat.mtrolCreateRollMessage({ rolls: [rollB, ...resultB.extraRolls], content: "B" });
  const plain = baseRoll("plain-concurrent", 10, [5]);
  await chat.mtrolCreateRollMessage({ rolls: [plain], content: "plain" });
  assert.equal(messages[0].flags["dice-so-nice"].skip, true);
  assert.equal(messages[1].flags["dice-so-nice"], undefined, "el estado de B no se filtra a otra tirada");
  assert.equal(Object.hasOwn(dice3d, "messageHookDisabled"), false, "sin toggle global");
});

test("sin Dice So Nice: misma mecánica, mismos delays, sin errores y la tarjeta queda sin skip", async () => {
  reset();
  sleeps.length = 0;
  game.dice3d = undefined;
  queue(20, 1, 7);
  const roll = baseRoll("base", 20, [1]);
  const result = await engine.mtrolEvaluarDadosMtrol(roll, { sleep: fakeSleep });

  assert.equal(result.totalExtra, 21);
  assert.deepEqual(sleeps, [2000, 2000]);
  assert.equal(evaluations, 2);
  assert.equal(events.filter(event => event.type === "show").length, 0);

  await chat.mtrolCreateRollMessage({ rolls: [roll, ...result.extraRolls], content: "x" });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].flags["dice-so-nice"], undefined);
  assert.equal(await engine.mtrolMostrarDados(roll), false);
});
