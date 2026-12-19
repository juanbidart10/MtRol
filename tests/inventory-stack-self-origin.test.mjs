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

// ---------- R2 · QA incremental Codex (bloque F, S1-QA-01) ----------
const LOCAL_ID = "1234567890123456";
function codexObj(origin, uuid = `Actor.A.Item.${LOCAL_ID}`) {
  return { _id: LOCAL_ID, uuid, name: "p", type: "objeto", system: { tipoObjeto: "consumible", cantidad: 1 }, effects: [{ origin }] };
}

test("S1-QA-01 R2 (bloque F literal): mismo id local, origin de otro padre ⇒ incompatible", () => {
  const a = codexObj(`Actor.A.Item.${LOCAL_ID}`);
  const b = codexObj(`Actor.B.Item.${LOCAL_ID}`);
  assert.deepEqual(areStackCompatible(a, b), { compatible: false, reasonCode: "STACK_INCOMPATIBLE" });
  // toObject sin uuid: la identidad completa del documento se conserva al serializar.
  const aDoc = { ...a, toObject() { const { uuid, toObject, ...d } = this; return d; } };
  assert.deepEqual(areStackCompatible(aDoc, b), { compatible: false, reasonCode: "STACK_INCOMPATIBLE" });
  assert.equal(stackKey(aDoc), stackKey(a));
});

test("S1-QA-01 R2: mismo id local en dos padres con autorreferencias genuinas ⇒ compatibles (remapeo)", () => {
  const inA = codexObj(`Actor.A.Item.${LOCAL_ID}`, `Actor.A.Item.${LOCAL_ID}`);
  const inB = codexObj(`Actor.B.Item.${LOCAL_ID}`, `Actor.B.Item.${LOCAL_ID}`);
  assert.deepEqual(areStackCompatible(inA, inB), { compatible: true, reasonCode: null });
  // Cruce: cada uno apunta al otro padre ⇒ no son autorreferencias.
  const crossA = codexObj(`Actor.B.Item.${LOCAL_ID}`, `Actor.A.Item.${LOCAL_ID}`);
  assert.equal(areStackCompatible(crossA, inB).compatible, false);
  assert.equal(areStackCompatible(crossA, inA).compatible, false);
});

test("S1-QA-01 R2: origen de compendio es opaco (no se normaliza a self, se compara exacto)", () => {
  const packUuid = `Compendium.mtrol.objetos.Item.${LOCAL_ID}`;
  const packSelf = codexObj(packUuid, packUuid);
  const actorSelf = codexObj(`Actor.A.Item.${LOCAL_ID}`);
  assert.notEqual(stackKey(packSelf), stackKey(actorSelf));
  assert.match(stackKey(packSelf), /Compendium\.mtrol\.objetos\.Item\.1234567890123456/);
  // Dos ítems con el mismo origen de compendio (opaco, idéntico) sí coinciden; otro pack no.
  const fromPackA = codexObj(packUuid, `Actor.A.Item.${LOCAL_ID}`);
  const fromPackB = codexObj(packUuid, `Actor.B.Item.${LOCAL_ID}`);
  assert.deepEqual(areStackCompatible(fromPackA, fromPackB), { compatible: true, reasonCode: null });
  const otherPack = codexObj(`Compendium.otro.objetos.Item.${LOCAL_ID}`, `Actor.B.Item.${LOCAL_ID}`);
  assert.equal(areStackCompatible(fromPackA, otherPack).compatible, false);
});

test("S1-QA-01 R2: documento sin UUID en documento ni en toObject ⇒ origin opaco", () => {
  const plain = codexObj(`Actor.A.Item.${LOCAL_ID}`);
  const { uuid, ...data } = plain;
  const noIdentityDoc = { toObject: () => structuredClone(data) };
  assert.notEqual(stackKey(noIdentityDoc), stackKey(plain));
  assert.match(stackKey(noIdentityDoc), /Actor\.A\.Item\.1234567890123456/);
  const otherParent = { toObject: () => ({ ...structuredClone(data), effects: [{ origin: `Actor.B.Item.${LOCAL_ID}` }] }) };
  assert.equal(areStackCompatible(noIdentityDoc, otherParent).compatible, false);
});
