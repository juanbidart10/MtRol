// STACKS-01 S1 · S1-QA-01: la autorreferencia de `origin` en efectos sólo se normaliza a "self"
// cuando coincide EXACTAMENTE con el UUID completo y verificado del propio Item
// (`Actor.<actorId>.Item.<itemId>` o `Item.<itemId>`, con <itemId> = _id). Coincidencias
// parciales (mismo id bajo otro Actor, sufijo, datos sin UUID) conservan el origin y claves distintas.
import test from "node:test";
import assert from "node:assert/strict";

const { stackKey, areStackCompatible } = await import("../scripts/items/stack-classification.js");

function item({ id, uuid, origin }) {
  const data = {
    _id: id,
    name: "Poción de vida",
    type: "objeto",
    img: "pocion.webp",
    system: { tipoObjeto: "consumible", cantidad: 1, equipable: false, slot: "" },
    effects: [{ _id: "fx0000000000001", name: "Regeneración", origin, disabled: false, changes: [] }],
    flags: {},
    _stats: { compendiumSource: "Compendium.mtrol.objetos.Item.potion" }
  };
  if (uuid !== undefined) data.uuid = uuid;
  return data;
}

const selfA = item({ id: "potA", uuid: "Actor.A.Item.potA", origin: "Actor.A.Item.potA" });
const selfB = item({ id: "potB", uuid: "Actor.B.Item.potB", origin: "Actor.B.Item.potB" });

test("S1-QA-01: UUID completo verificado se normaliza (Actor y mundo)", () => {
  assert.equal(stackKey(selfA), stackKey(selfB));
  assert.deepEqual(areStackCompatible(selfA, selfB), { compatible: true, reasonCode: null });
  const world = item({ id: "potW", uuid: "Item.potW", origin: "Item.potW" });
  assert.equal(stackKey(world), stackKey(selfA));
});

test("S1-QA-01: mismo id de Item bajo otro Actor NO es autorreferencia", () => {
  const foreign = item({ id: "potA", uuid: "Actor.A.Item.potA", origin: "Actor.Z.Item.potA" });
  assert.notEqual(stackKey(foreign), stackKey(selfA));
  assert.deepEqual(areStackCompatible(foreign, selfA), { compatible: false, reasonCode: "STACK_INCOMPATIBLE" });
  assert.match(stackKey(foreign), /Actor\.Z\.Item\.potA/);
});

test("S1-QA-01: coincidencia por sufijo NO es autorreferencia", () => {
  for (const origin of ["Scene.S.Token.T.Actor.A.Item.potA", "Compendium.x.Actor.A.Item.potA", "Actor.A.Item.potA.ActiveEffect.e1"]) {
    const suffix = item({ id: "potA", uuid: "Actor.A.Item.potA", origin });
    assert.notEqual(stackKey(suffix), stackKey(selfA), origin);
    assert.equal(areStackCompatible(suffix, selfA).compatible, false, origin);
  }
});

test("S1-QA-01: sin UUID propio no se puede verificar → origin conservado", () => {
  const noUuid = item({ id: "potA", origin: "Actor.A.Item.potA" });
  const noUuidOther = item({ id: "potA", origin: "Actor.Z.Item.potA" });
  assert.notEqual(stackKey(noUuid), stackKey(selfA));
  assert.notEqual(stackKey(noUuid), stackKey(noUuidOther), "Actor distinto ⇒ clave distinta");
  assert.equal(stackKey(item({ id: "potA", origin: "Item.potA" })) === stackKey(selfA), false);
});

test("S1-QA-01: UUID declarado incoherente con _id no se acepta como identidad", () => {
  const mismatch = item({ id: "potA", uuid: "Actor.A.Item.other", origin: "Actor.A.Item.other" });
  assert.notEqual(stackKey(mismatch), stackKey(selfA));
  const malformed = item({ id: "potA", uuid: "potA", origin: "potA" });
  assert.notEqual(stackKey(malformed), stackKey(selfA));
});

test("S1-QA-01: documento con uuid (toObject sin uuid) usa el UUID del documento", () => {
  const data = item({ id: "potA", origin: "Actor.A.Item.potA" });
  const document = { uuid: "Actor.A.Item.potA", toObject: () => structuredClone(data) };
  assert.equal(stackKey(document), stackKey(selfA));
  const foreignDoc = { uuid: "Actor.Z.Item.potA", toObject: () => structuredClone(data) };
  assert.notEqual(stackKey(foreignDoc), stackKey(selfA));
});
