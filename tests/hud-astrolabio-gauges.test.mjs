// HUD Astrolabio · Fase 1 · T5 (barras HP/MP), T6 (cooldown), T6b (sin duración total, D-10) y T12b (nunca arco + candado).
import test from "node:test";
import assert from "node:assert/strict";
import {
  ASTROLABIO_BAR_TRAVEL, ASTROLABIO_COOLDOWN_ARC_LENGTH,
  resourceFraction, barClipTranslate, describeResourceBar, cooldownDashOffset, resolveSlotOverlay
} from "../scripts/ui/hud/astrolabio/astrolabio-gauges.js";

const near = (actual, expected, eps = 0.01) => assert.ok(Math.abs(actual - expected) <= eps, `${actual} ≉ ${expected}`);

test("T5 · traslación 306 × (1 − f) con f limitada a [0,1]; max 0/ausente/NaN → barra vacía", () => {
  assert.equal(ASTROLABIO_BAR_TRAVEL, 306);
  const cases = [
    [0, 100, 306], [50, 100, 153], [100, 100, 0], [150, 100, 0], [-20, 100, 306],
    [10, 0, 306], [10, undefined, 306], [10, NaN, 306], [10, -5, 306], [NaN, 100, 306], [undefined, 100, 306]
  ];
  for (const [value, max, expected] of cases) assert.equal(barClipTranslate(value, max), expected, `${value}/${max}`);
  assert.equal(resourceFraction(25, 100), 0.25);
  assert.equal(resourceFraction(250, 100), 1);
});

test("T5 · descriptor de barra: atributo transform (no variable CSS) y texto plano", () => {
  assert.deepEqual(describeResourceBar({ value: 50, max: 100 }), { fraction: 0.5, translate: 153, transform: "translate(0 153)", text: "50 / 100" });
  assert.deepEqual(describeResourceBar({ value: 7, max: 0 }), { fraction: 0, translate: 306, transform: "translate(0 306)", text: "7 / —" });
  assert.deepEqual(describeResourceBar({}), { fraction: 0, translate: 306, transform: "translate(0 306)", text: "— / —" });
  assert.deepEqual(describeResourceBar(null), { fraction: 0, translate: 306, transform: "translate(0 306)", text: "— / —" });
});

test("T5 · HP y MP son independientes (sin estado compartido entre llamadas)", () => {
  const hp = describeResourceBar({ value: 10, max: 40 });
  const mp = describeResourceBar({ value: 40, max: 40 });
  assert.equal(hp.translate, 229.5);
  assert.equal(mp.translate, 0);
  assert.deepEqual(describeResourceBar({ value: 10, max: 40 }), hp);
});

test("T6 · dashoffset = 138,23 × (1 − remaining/total) con duración válida", () => {
  assert.equal(ASTROLABIO_COOLDOWN_ARC_LENGTH, 138.23);
  near(cooldownDashOffset({ configured: 3, roundsRemaining: 2 }), 46.08);
  near(cooldownDashOffset({ configured: 3, roundsRemaining: 0 }), 138.23);
  near(cooldownDashOffset({ configured: 3, roundsRemaining: 3 }), 0);
  near(cooldownDashOffset({ configured: 3, roundsRemaining: 7 }), 0);
  near(cooldownDashOffset({ configured: 4, roundsRemaining: 1 }), 103.67);
  near(cooldownDashOffset({ configured: 2, roundsRemaining: -1 }), 138.23);
});

test("T6 · sin duración total válida no hay arco (D-10)", () => {
  for (const cooldown of [
    { configured: 0, roundsRemaining: 1 }, { roundsRemaining: 1 }, { configured: NaN, roundsRemaining: 1 },
    { configured: -2, roundsRemaining: 1 }, { configured: 3, roundsRemaining: NaN }, { configured: 3 }, null, undefined
  ]) assert.equal(cooldownDashOffset(cooldown), null, JSON.stringify(cooldown));
});

test("T6 · el overlay de cooldown usa el contador real (nunca el «2» del ejemplo)", () => {
  const overlay = resolveSlotOverlay({
    empty: false,
    cooldown: { configured: 5, roundsRemaining: 4, available: false },
    availability: { allowed: false, reasonCode: "cooldown", humanReason: "Enfriamiento: 4 rondas" }
  });
  assert.equal(overlay.kind, "cooldown");
  assert.equal(overlay.counter, 4);
  near(overlay.arc, 138.23 * (1 - 4 / 5));
  assert.equal(overlay.reason, "Enfriamiento: 4 rondas");
});

test("T6b · configured 0/ausente/NaN con available:false → arc null, overlay candado, motivo del motor", () => {
  const availability = { allowed: false, reasonCode: "turn-guard", humanReason: "Ya actuaste este turno" };
  for (const cooldown of [
    { configured: 0, roundsRemaining: 1, available: false },
    { roundsRemaining: 1, available: false },
    { configured: NaN, roundsRemaining: 1, available: false },
    { configured: 0, roundsRemaining: 0, available: false }
  ]) {
    const overlay = resolveSlotOverlay({ empty: false, cooldown, availability });
    assert.equal(overlay.arc, null, JSON.stringify(cooldown));
    assert.equal(overlay.kind, "lock");
    assert.equal(overlay.reason, "Ya actuaste este turno");
    assert.equal(overlay.counter, null);
  }
});

test("T6b · vacío → «+»; disponible → sin superposición; bloqueado sin cooldown → candado", () => {
  assert.deepEqual(resolveSlotOverlay({ empty: true, availability: { allowed: false, humanReason: "x" } }), { kind: "empty", arc: null, counter: null, reason: null });
  assert.deepEqual(resolveSlotOverlay({ empty: false, cooldown: { configured: 3, roundsRemaining: 0, available: true }, availability: { allowed: true } }), { kind: "none", arc: null, counter: null, reason: null });
  assert.deepEqual(resolveSlotOverlay({ empty: false, availability: { allowed: false, humanReason: "Sin MP" } }), { kind: "lock", arc: null, counter: null, reason: "Sin MP" });
  assert.deepEqual(resolveSlotOverlay(undefined), { kind: "none", arc: null, counter: null, reason: null });
});

test("T12b · nunca arco + candado simultáneos (barrido combinatorio)", () => {
  const cooldowns = [undefined, null, { configured: 3, roundsRemaining: 2, available: false }, { configured: 0, roundsRemaining: 2, available: false },
    { configured: 3, roundsRemaining: 0, available: true }, { configured: NaN, available: false }, { configured: 2, roundsRemaining: 5, available: false }];
  const availabilities = [undefined, { allowed: true }, { allowed: false, humanReason: "r" }, { allowed: false }];
  for (const empty of [true, false]) for (const cooldown of cooldowns) for (const availability of availabilities) {
    const overlay = resolveSlotOverlay({ empty, cooldown, availability });
    assert.ok(["empty", "none", "lock", "cooldown"].includes(overlay.kind));
    if (overlay.kind !== "cooldown") assert.equal(overlay.arc, null);
    if (overlay.kind === "cooldown") assert.equal(typeof overlay.arc, "number");
    if (overlay.kind === "lock") assert.equal(overlay.counter, null);
  }
});
