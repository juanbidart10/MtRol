import test from "node:test";
import assert from "node:assert/strict";
import { installCombatTracker } from "../scripts/combat/turn-tracker-adapter.js";

test("Panel GM: inicia cerrado y recuerda cada combate al redibujar", t => {
  const previous = globalThis.game;
  t.after(() => { globalThis.game = previous; });
  globalThis.game = { user: { isGM: true } };
  const combat = { combatants: [] };
  function render(current) {
    let panel;
    const root = {
      querySelectorAll: () => [],
      querySelector: selector => selector === ".mtrol-gm-combat-state" ? panel : null,
      insertAdjacentHTML(_, html) {
        panel = {
          open: /<details[^>]* open>/.test(html), isConnected: true,
          addEventListener(name, handler) { this[name] = handler; }
        };
      }
    };
    installCombatTracker(null, root, {
      getTurnContext: () => ({ combat: current }),
      getCombatantTurnState: () => ({}),
      getGrantedMovement: () => null, userCanControl: () => false
    });
    return panel;
  }
  const first = render(combat);
  assert.equal(first.open, false);
  first.open = true;
  first.toggle();
  combat.turn = 1;
  const next = render(combat);
  assert.equal(next.open, true);
  assert.equal(render({ combatants: [] }).open, false);
  next.open = false;
  next.toggle();
  first.isConnected = false;
  first.toggle();
  assert.equal(render(combat).open, false);
  game.user.isGM = false;
  assert.equal(render(combat), undefined);
});
