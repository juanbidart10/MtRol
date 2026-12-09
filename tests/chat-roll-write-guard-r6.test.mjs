// CORE-01 R6 autoridad — sonda de pérdida en el camino "mensaje de resolución
// nuevo": la autoridad cae mientras se anima un Roll restante (espera previa a
// ChatMessage.create). El guard (`mtrolWriteGuard`) se valida tras la espera y
// ningún ChatMessage se crea; el guard nunca se reenvía a Foundry.
import test from "node:test";
import assert from "node:assert/strict";

const created = [];
let gate = null;
let onShow = null;
globalThis.Roll = class {};
globalThis.game = {
  user: { id: "gm" },
  dice3d: {
    async showForRoll(roll) {
      onShow?.(roll);
      if (gate && roll.id === "pending") await gate;
      return true;
    }
  }
};
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  async create(data, options) { created.push({ data, options }); return { id: `m-${created.length}`, ...data }; }
};

const engine = await import("../scripts/rolls/dice-engine.js");
const chat = await import("../scripts/rolls/chat-rolls.js");

class AuthorityLost extends Error {}
const roll = id => ({ id, formula: "1d10", total: 5, dice: [{ faces: 10, results: [{ result: 5, active: true }] }] });
function authority() {
  const state = { valid: true, calls: 0 };
  state.guard = () => { state.calls += 1; if (!state.valid) throw new AuthorityLost("stale"); return true; };
  return state;
}

test("R6: pérdida de autoridad durante la animación del Roll restante ⇒ sin ChatMessage.create", async () => {
  created.length = 0;
  const shown = roll("shown");
  await engine.mtrolMostrarDados(shown); // ya animado dado por dado por la cadena
  const pending = roll("pending");
  const auth = authority();
  let release;
  gate = new Promise(resolve => { release = resolve; });
  onShow = r => { if (r.id === "pending") auth.valid = false; };
  const run = chat.mtrolCreateRollMessage({ rolls: [shown, pending], content: "x" }, { mtrolWriteGuard: auth.guard });
  await new Promise(resolve => setImmediate(resolve));
  release();
  await assert.rejects(run, AuthorityLost);
  assert.equal(created.length, 0, "ningún ChatMessage tras la pérdida");
  gate = null; onShow = null;
});

test("R6: con autoridad vigente crea una vez y no reenvía el guard a Foundry", async () => {
  created.length = 0;
  const shown = roll("shown-2");
  await engine.mtrolMostrarDados(shown);
  const auth = authority();
  await chat.mtrolCreateRollMessage({ rolls: [shown, roll("rest-2")], content: "x" }, { mtrolWriteGuard: auth.guard, foo: 1 });
  assert.equal(created.length, 1);
  assert.equal(auth.calls, 1);
  assert.equal(Object.hasOwn(created[0].options, "mtrolWriteGuard"), false);
  assert.equal(created[0].options.foo, 1);
});
