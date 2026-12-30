// STACKS-01 S1 (puro): clasificación de apilables, clave de compatibilidad (regla vinculante STK-02),
// compatibilidad y validación de cantidad. Sin Foundry, sin escrituras, sin crédito ni merge.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = () => import("../scripts/items/stack-classification.js");

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function potion(overrides = {}) {
  const base = {
    _id: "itemPotion0001",
    uuid: "Actor.a1.Item.itemPotion0001",
    name: "Poción de vida",
    type: "objeto",
    img: "systems/mtrol/assets/items/pocion.webp",
    sort: 100000,
    folder: null,
    ownership: { default: 0 },
    system: {
      tipoObjeto: "consumible",
      cantidad: 3,
      peso: 0.5,
      valor: 10,
      material: "vidrio",
      descripcion: "<p>Restaura vida.</p>",
      equipable: false,
      slot: "",
      equipado: false,
      equipadaCombate: false,
      consumible: { operacion: "restaurar", recurso: "hp", valor: 5 }
    },
    effects: [
      { _id: "effectA000000001", name: "Regeneración", origin: "Actor.a1.Item.itemPotion0001", disabled: false,
        changes: [{ key: "system.recursos.hp.regen", mode: 2, value: "1" }], _stats: { createdTime: 1 }, sort: 0 },
      { _id: "effectB000000002", name: "Brillo", origin: "Compendium.mtrol.efectos.Item.brillo", disabled: false,
        changes: [], sort: 1 }
    ],
    flags: {
      core: { sourceId: "Compendium.mtrol.objetos.legacyPotion" },
      mtrol: { narrativeCapability: { kind: "light" } },
      "item-piles": { item: { hidden: false } },
      "other-module": { nested: { a: [1, 2, { b: true }] } }
    },
    _stats: {
      compendiumSource: "Compendium.mtrol.objetos.Item.potion",
      duplicateSource: null,
      createdTime: 123,
      modifiedTime: 456,
      lastModifiedBy: "user0000000001"
    }
  };
  return mergeDeep(structuredClone(base), overrides);
}

function mergeDeep(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === "object" && !Array.isArray(value) && target[key] && typeof target[key] === "object" && !Array.isArray(target[key])) {
      mergeDeep(target[key], value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

function setPath(object, path, value) {
  const parts = path.split(".");
  let node = object;
  for (const part of parts.slice(0, -1)) node = (node[part] ??= {});
  if (value === undefined) delete node[parts.at(-1)];
  else node[parts.at(-1)] = value;
  return object;
}

// ---------- clasificación ----------
test("STACKS S1 clasificación: consumibles, materiales, recursos y comunes son apilables", async () => {
  const { isStackable, MTROL_STACK_CATEGORIES } = await load();
  const cases = [["consumible", "consumable"], ["material", "material"], ["moneda", "resource"], ["general", "common"], ["llave", "common"]];
  for (const [tipoObjeto, category] of cases) {
    const result = isStackable(potion({ system: { tipoObjeto } }));
    assert.deepEqual(result, { stackable: true, reasonCode: null, category }, tipoObjeto);
  }
  assert.ok(Object.isFrozen(MTROL_STACK_CATEGORIES));
  assert.equal(isStackable(potion({ type: "item" })).stackable, true, "tipo legacy item = objeto");
  assert.equal(isStackable(potion({ system: { tipoObjeto: " Consumible " } })).category, "consumable", "normaliza mayúsculas/espacios");
});

test("STACKS S1 clasificación: armas, armaduras, escudos, equipables y competencias nunca se apilan", async () => {
  const { isStackable } = await load();
  for (const tipoObjeto of ["arma", "armadura", "escudo"]) {
    assert.deepEqual(isStackable(potion({ system: { tipoObjeto } })), { stackable: false, reasonCode: "STACK_CATEGORY_NEVER", category: null }, tipoObjeto);
  }
  assert.equal(isStackable(potion({ system: { equipable: true } })).reasonCode, "STACK_EQUIPABLE");
  assert.equal(isStackable(potion({ system: { slot: "manoDer" } })).reasonCode, "STACK_DECLARED_SLOT");
  assert.equal(isStackable(potion({ type: "competencia" })).reasonCode, "STACK_TYPE_NOT_OBJECT");
  assert.equal(isStackable(potion({ system: { tipoObjeto: "" } })).reasonCode, "STACK_CATEGORY_UNKNOWN");
  assert.equal(isStackable(potion({ system: { tipoObjeto: "reliquia" } })).reasonCode, "STACK_CATEGORY_UNKNOWN");
  assert.equal(isStackable(null).reasonCode, "STACK_INVALID_DATA");
  assert.equal(isStackable({ type: "objeto" }).reasonCode, "STACK_INVALID_DATA", "sin system");
});

test("STACKS S1 clasificación: cantidad legacy (decimal, cadena, 0, negativa) no es apilable; ausente = 1", async () => {
  const { isStackable } = await load();
  for (const cantidad of [2.5, "3", 0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1_000_000]) {
    const result = isStackable(potion({ system: { cantidad } }));
    assert.equal(result.stackable, false, `cantidad ${String(cantidad)}`);
    assert.equal(result.reasonCode, "STACK_QUANTITY_INVALID", `cantidad ${String(cantidad)}`);
  }
  const absent = potion();
  delete absent.system.cantidad;
  assert.equal(isStackable(absent).stackable, true, "cantidad ausente = 1 (item-invariants)");
});

// ---------- validación de cantidad ----------
test("STACKS S1 cantidad: sólo enteros positivos seguros hasta el máximo técnico, con códigos explícitos", async () => {
  const { validateQuantity, MTROL_STACK_QUANTITY_MAX } = await load();
  assert.equal(MTROL_STACK_QUANTITY_MAX, 999_999);
  for (const quantity of [1, 2, 42, MTROL_STACK_QUANTITY_MAX]) {
    assert.deepEqual(validateQuantity(quantity), { valid: true, code: null, quantity }, String(quantity));
  }
  const rejected = [
    [0, "STACK_QUANTITY_NOT_POSITIVE"],
    [-3, "STACK_QUANTITY_NOT_POSITIVE"],
    [-0, "STACK_QUANTITY_NOT_POSITIVE"],
    [1.5, "STACK_QUANTITY_NOT_INTEGER"],
    [0.1, "STACK_QUANTITY_NOT_INTEGER"],
    [Number.NaN, "STACK_QUANTITY_NOT_INTEGER"],
    [Number.POSITIVE_INFINITY, "STACK_QUANTITY_NOT_INTEGER"],
    ["3", "STACK_QUANTITY_NOT_NUMBER"],
    ["", "STACK_QUANTITY_NOT_NUMBER"],
    [null, "STACK_QUANTITY_NOT_NUMBER"],
    [undefined, "STACK_QUANTITY_NOT_NUMBER"],
    [3n, "STACK_QUANTITY_NOT_NUMBER"],
    [{ valueOf: () => 3 }, "STACK_QUANTITY_NOT_NUMBER"],
    [MTROL_STACK_QUANTITY_MAX + 1, "STACK_QUANTITY_LIMIT_EXCEEDED"],
    [Number.MAX_SAFE_INTEGER, "STACK_QUANTITY_LIMIT_EXCEEDED"],
    [Number.MAX_SAFE_INTEGER + 1, "STACK_QUANTITY_UNSAFE_INTEGER"],
    [2 ** 60, "STACK_QUANTITY_UNSAFE_INTEGER"]
  ];
  for (const [quantity, code] of rejected) {
    const result = validateQuantity(quantity);
    assert.equal(result.valid, false, String(quantity));
    assert.equal(result.code, code, String(quantity));
    assert.equal(result.quantity, null);
  }
});

// ---------- clave: determinismo y exclusiones ----------
test("STACKS S1 clave: determinista, independiente del orden de claves y sin mutar la entrada", async () => {
  const { stackKey } = await load();
  const data = deepFreeze(potion());
  const key = stackKey(data);
  assert.equal(typeof key, "string");
  assert.equal(stackKey(data), key);
  // Orden de claves invertido en todos los niveles (el replacer-array de JSON.stringify filtraría
  // claves anidadas, por eso se invierte recursivamente).
  const reverseKeys = value => Array.isArray(value)
    ? value.map(reverseKeys)
    : (value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverseKeys(v)]))
      : value);
  const reordered = reverseKeys(potion());
  assert.notDeepEqual(Object.keys(reordered), Object.keys(potion()), "el fixture realmente reordena");
  assert.equal(stackKey(reordered), key, "el orden de claves no cuenta");
  assert.equal(stackKey({ toObject: () => potion() }), key, "acepta documentos con toObject()");
  assert.equal(stackKey(potion({ system: { tipoObjeto: "arma" } })), null, "no apilable → sin clave");
});

test("STACKS S1 clave: campos excluidos no rompen la compatibilidad", async () => {
  const { stackKey, areStackCompatible } = await load();
  const base = potion();
  const key = stackKey(base);
  const excluded = {
    "sort": 5,
    "folder": "folder000000001",
    "ownership": { default: 3 },
    "system.cantidad": 99,
    "system.equipado": true,
    "system.equipadaCombate": true,
    "system.slot": undefined,
    "flags.mtrol.consumableDebit": { transactionId: "tx1", quantityBefore: 4, quantityAfter: 3 },
    "flags.mtrol.cooldown": { round: 3, turn: 1 },
    "flags.mtrol.tradeTransfer": { executionId: "e1" },
    "flags.mtrol.groundPickup": { transactionId: "t1" },
    "flags.mtrol.stackCredits": { op1: 2 },
    "flags.mtrol.stackDebits": { op2: 1 },
    "flags.mtrol.stackSplit": { op3: 1 },
    "flags.mtrol.groundDebits": { op4: 1 },
    "_stats.createdTime": 999,
    "_stats.modifiedTime": 999,
    "_stats.lastModifiedBy": "user0000000002",
    "effects.0._id": "effectZ999999999",
    "effects.0._stats": { createdTime: 77 },
    "effects.0.sort": 9
  };
  for (const [path, value] of Object.entries(excluded)) {
    const mutated = setPath(potion(), path, value);
    assert.equal(stackKey(mutated), key, `excluido: ${path}`);
    assert.deepEqual(areStackCompatible(base, mutated), { compatible: true, reasonCode: null }, `compatible: ${path}`);
  }
  // _id distinto (otro documento) sin efectos auto-referentes: misma clave.
  const plain = potion({ effects: [] });
  assert.equal(stackKey(setPath(potion({ effects: [] }), "_id", "otroId00000000001")), stackKey(plain), "_id excluido");
  assert.deepEqual(areStackCompatible(plain, setPath(potion({ effects: [] }), "_id", "otroId00000000001")), { compatible: true, reasonCode: null }, "compatible: _id");
  // Con efecto auto-referente, cambiar _id sin cambiar origin convierte el origin en referencia ajena.
  assert.notEqual(stackKey(setPath(potion(), "_id", "otroId00000000001")), key, "origin deja de ser auto-referente");
  // Orden de efectos y autorreferencia de origin normalizados.
  const swapped = potion();
  swapped.effects.reverse();
  assert.equal(stackKey(swapped), key, "orden de efectos no cuenta");
  const moved = potion({ _id: "itemPotion0002", uuid: "Actor.b2.Item.itemPotion0002" });
  moved.effects[0].origin = "Actor.b2.Item.itemPotion0002";
  assert.equal(stackKey(moved), key, "origin auto-referente en otro Actor/Item normalizado");
  const byUuid = potion({ uuid: "Actor.c3.Item.itemPotion0001" });
  byUuid.effects[0].origin = "Actor.c3.Item.itemPotion0001";
  assert.equal(stackKey(byUuid), key, "origin = uuid propio normalizado");
});

// ---------- clave: procedencia y marcas vinculantes (STK-02) ----------
test("STACKS S1 clave (STK-02): mutar cada origen y marca de procedencia rompe la compatibilidad", async () => {
  const { stackKey, areStackCompatible } = await load();
  const base = potion();
  const key = stackKey(base);
  const provenance = {
    "_stats.compendiumSource": "Compendium.mtrol.objetos.Item.otherPotion",
    "_stats.duplicateSource": "Actor.a1.Item.original000001",
    "flags.core.sourceId": "Compendium.mtrol.objetos.otherLegacy"
  };
  for (const [path, value] of Object.entries(provenance)) {
    const mutated = setPath(potion(), path, value);
    assert.notEqual(stackKey(mutated), key, `procedencia: ${path}`);
    assert.deepEqual(areStackCompatible(base, mutated), { compatible: false, reasonCode: "STACK_INCOMPATIBLE" }, path);
    // Ausente vs presente: quitar un origen presente cambia la clave. Si la base ya lo tiene en null
    // (duplicateSource típico), ausente ≡ null, y se comprueba la retirada sobre la variante mutada.
    const baseValue = path.split(".").reduce((node, part) => node?.[part], potion());
    if (baseValue !== null && baseValue !== undefined) {
      assert.notEqual(stackKey(setPath(potion(), path, undefined)), key, `procedencia ausente: ${path}`);
    }
    assert.notEqual(stackKey(setPath(setPath(potion(), path, value), path, undefined)), stackKey(mutated), `procedencia retirada: ${path}`);
  }
  // Dos sourceId distintos con el mismo compendiumSource NO colapsan (ambos cuentan).
  const a = setPath(potion(), "flags.core.sourceId", "Compendium.x.A");
  const b = setPath(potion(), "flags.core.sourceId", "Compendium.x.B");
  assert.notEqual(stackKey(a), stackKey(b));
  // Dos duplicateSource distintos NO colapsan.
  assert.notEqual(stackKey(setPath(potion(), "_stats.duplicateSource", "Item.d1")), stackKey(setPath(potion(), "_stats.duplicateSource", "Item.d2")));
  // Ausencia de _stats completa equivale a procedencias null (no lanza).
  const noStats = potion();
  delete noStats._stats;
  assert.equal(typeof stackKey(noStats), "string");
});

test("STACKS S1 clave: datos funcionales, efectos, flags opacas, tipo, nombre e imagen cuentan", async () => {
  const { stackKey } = await load();
  const key = stackKey(potion());
  const functional = {
    "type": "objeto-raro",
    "name": "Poción de maná",
    "img": "systems/mtrol/assets/items/otra.webp",
    "system.tipoObjeto": "material",
    "system.peso": 0.6,
    "system.valor": 11,
    "system.material": "cristal",
    "system.descripcion": "<p>Otra.</p>",
    "system.consumible.operacion": "danar",
    "system.consumible.recurso": "mp",
    "system.consumible.valor": 6,
    "system.defensa": 2,
    "system.defensaBase": 3,
    "system.mejoras": [{ id: "afilado", nivel: 1 }],
    "system.durabilidad": { actual: 3, maxima: 5 },
    "system.propiedades": ["brillante"],
    "effects.0.name": "Otra regeneración",
    "effects.0.disabled": true,
    "effects.0.changes.0.value": "2",
    "effects.1.origin": "Compendium.mtrol.efectos.Item.otro",
    "flags.mtrol.narrativeCapability.kind": "dark",
    "flags.item-piles.item.hidden": true,
    "flags.other-module.nested.a.2.b": false,
    "flags.new-module": { x: 1 },
    "flags.core.otherCoreFlag": "x"
  };
  for (const [path, value] of Object.entries(functional)) {
    const mutated = setPath(potion(), path, value);
    const mutatedKey = stackKey(mutated);
    if (path === "type") {
      assert.equal(mutatedKey, null, "tipo desconocido → no apilable");
      continue;
    }
    assert.notEqual(mutatedKey, key, `funcional: ${path}`);
  }
  const extraEffect = potion();
  extraEffect.effects.push({ _id: "effectC", name: "Extra", changes: [] });
  assert.notEqual(stackKey(extraEffect), key, "efecto adicional");
  const noEffects = potion({ effects: [] });
  assert.notEqual(stackKey(noEffects), key, "sin efectos");
  // Tipo legacy item ≡ objeto.
  assert.equal(stackKey(potion({ type: "item" })), key, "item y objeto normalizan igual");
});

test("STACKS S1 compatibilidad: no apilables y entradas inválidas nunca son compatibles", async () => {
  const { areStackCompatible } = await load();
  const sword = potion({ system: { tipoObjeto: "arma" } });
  assert.deepEqual(areStackCompatible(sword, structuredClone(sword)), { compatible: false, reasonCode: "STACK_NOT_STACKABLE" });
  assert.deepEqual(areStackCompatible(potion(), sword), { compatible: false, reasonCode: "STACK_NOT_STACKABLE" });
  assert.deepEqual(areStackCompatible(potion(), null), { compatible: false, reasonCode: "STACK_NOT_STACKABLE" });
  assert.deepEqual(areStackCompatible(potion(), potion({ system: { cantidad: 2.5 } })), { compatible: false, reasonCode: "STACK_NOT_STACKABLE" });
  assert.deepEqual(areStackCompatible(potion(), potion({ system: { cantidad: 7 } })), { compatible: true, reasonCode: null });
});

test("STACKS S1 guardrail: el módulo es puro (sin Foundry, escrituras, sockets, tiradas ni runtime)", () => {
  const code = readFileSync(new URL("../scripts/items/stack-classification.js", import.meta.url), "utf8");
  assert.doesNotMatch(code, /\bgame\.|\bui\.|\bHooks\b|\bcanvas\b|\bfoundry\.|socket|setFlag|\.update\(|createEmbeddedDocuments|deleteEmbeddedDocuments|\bRoll\b|ChatMessage/);
  assert.doesNotMatch(code, /from "\.\.\/runtime\//, "no importa scripts/runtime");
  assert.doesNotMatch(code, /from "\.\.\/trade\//, "no importa scripts/trade");
});
