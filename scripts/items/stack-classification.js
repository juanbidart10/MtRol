// STACKS-01 S1 (puro): clasificación de objetos apilables, clave de compatibilidad, compatibilidad
// entre dos entradas y validación de cantidad.
//
// Módulo PURO: sin globals de Foundry, sin escrituras, sin red ni mensajería, sin tiradas. Funciones
// deterministas sobre datos serializados (objeto plano o documento con toObject()). Nunca muta la
// entrada. NO está conectado todavía a ningún flujo runtime (crédito, merge, split, Trade, pickup):
// esos consumidores quedan bloqueados por STK-01, ST-FIX-01 y LEDGER-AUTH-01 (QA Codex Wave 3 §8).
//
// Regla vinculante de procedencia (STK-02). La clave incluye:
//   1. tipo de Item normalizado (`objeto`/`item` → `objeto`) y categoría apilable;
//   2. nombre e imagen;
//   3. procedencia de compendio: `_stats.compendiumSource` Y `flags.core.sourceId` (legacy), ambas
//      por separado cuando existen (una no sustituye a la otra);
//   4. `_stats.duplicateSource`;
//   5. datos funcionales normalizados de `system` (mejoras, durabilidad, propiedades y cualquier campo
//      futuro, por EXCLUSIÓN) salvo: `cantidad`, `equipado`, `equipadaCombate`, `slot` (asignación de
//      slot: un apilable exige slot vacío, ver isStackable);
//   6. efectos normalizados: sin `_id`, `_stats` ni `sort`, `origin` auto-referente → "self" SÓLO si
//      es igual al UUID completo verificado del propio Item (S1-QA-01; nunca por id o sufijo),
//      ordenados por su forma canónica;
//   7. flags: igualdad profunda opaca de todas (terceros incluidos, p. ej. item-piles, sin
//      interpretarlas), salvo `flags.core.sourceId` (ya contada en 3) y las marcas transitorias o de
//      estado runtime de MtRol: `consumableDebit`, `cooldown` (enfriamiento runtime), `tradeTransfer`,
//      `groundPickup`, `stackCredits`, `stackDebits`, `stackSplit`, `groundDebits`.
// Fuera de la clave: `_id`, `id`, `uuid`, `sort`, `folder`, `ownership`, `parent` y el resto de
// `_stats` (fechas, autor).

export const MTROL_STACK_QUANTITY_MAX = 999_999;

// tipoObjeto (inventory-view-model.js) → categoría apilable.
export const MTROL_STACK_CATEGORIES = Object.freeze({
  consumible: "consumable",
  material: "material",
  moneda: "resource",
  general: "common",
  llave: "common"
});

export const MTROL_NEVER_STACKABLE_TYPES = Object.freeze(["arma", "armadura", "escudo"]);

const OBJECT_TYPES = Object.freeze(["objeto", "item"]);
const NEVER = Object.freeze([...MTROL_NEVER_STACKABLE_TYPES]);
const EXCLUDED_SYSTEM_FIELDS = Object.freeze(["cantidad", "equipado", "equipadaCombate", "slot"]);
export const MTROL_STACK_EXCLUDED_MTROL_FLAGS = Object.freeze([
  "consumableDebit", "cooldown", "tradeTransfer", "groundPickup",
  "stackCredits", "stackDebits", "stackSplit", "groundDebits"
]);
const EXCLUDED_MTROL_FLAGS = Object.freeze([...MTROL_STACK_EXCLUDED_MTROL_FLAGS]);
const EXCLUDED_EFFECT_FIELDS = Object.freeze(["_id", "_stats", "sort"]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// Lectura sin escrituras: toObject() de Foundry devuelve una copia serializada.
function readData(itemOrData) {
  if (!itemOrData || typeof itemOrData !== "object") return null;
  const data = typeof itemOrData.toObject === "function" ? itemOrData.toObject() : itemOrData;
  return isPlainObject(data) ? data : null;
}

// Forma canónica: claves ordenadas, undefined omitido, -0 → 0. Arrays conservan el orden.
function canonical(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "number") return Object.is(value, -0) ? 0 : (Number.isFinite(value) ? value : String(value));
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(entry => (entry === undefined ? null : canonical(entry)));
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const entry = canonical(value[key]);
    if (entry !== undefined) out[key] = entry;
  }
  return out;
}

const serialize = value => JSON.stringify(canonical(value) ?? null);

/**
 * Valida una cantidad de pila: sólo enteros positivos seguros ≤ MTROL_STACK_QUANTITY_MAX.
 * Sin coerción (cadenas, bigint, objetos con valueOf se rechazan).
 * @returns {{ valid: boolean, code: string|null, quantity: number|null }}
 */
export function validateQuantity(quantity) {
  const reject = code => Object.freeze({ valid: false, code, quantity: null });
  if (typeof quantity !== "number") return reject("STACK_QUANTITY_NOT_NUMBER");
  if (!Number.isFinite(quantity) || !Number.isInteger(quantity)) return reject("STACK_QUANTITY_NOT_INTEGER");
  if (quantity <= 0) return reject("STACK_QUANTITY_NOT_POSITIVE");
  if (!Number.isSafeInteger(quantity)) return reject("STACK_QUANTITY_UNSAFE_INTEGER");
  if (quantity > MTROL_STACK_QUANTITY_MAX) return reject("STACK_QUANTITY_LIMIT_EXCEEDED");
  return Object.freeze({ valid: true, code: null, quantity });
}

function normalizedTipoObjeto(system) {
  return String(system?.tipoObjeto ?? "").trim().toLowerCase();
}

/**
 * ¿El objeto puede formar pila? Armas, armaduras, escudos, equipables, slot declarado, competencias,
 * categorías desconocidas y cantidades inválidas (legacy decimal/cadena, ≤ 0, > máximo) → no.
 * Cantidad ausente = 1 (criterio de item-invariants).
 * @returns {{ stackable: boolean, reasonCode: string|null, category: string|null }}
 */
export function isStackable(itemOrData) {
  const result = (stackable, reasonCode, category = null) => Object.freeze({ stackable, reasonCode, category });
  const data = readData(itemOrData);
  if (!data || !isPlainObject(data.system)) return result(false, "STACK_INVALID_DATA");
  if (!OBJECT_TYPES.includes(data.type)) return result(false, "STACK_TYPE_NOT_OBJECT");
  const tipo = normalizedTipoObjeto(data.system);
  if (NEVER.includes(tipo)) return result(false, "STACK_CATEGORY_NEVER");
  const category = Object.hasOwn(MTROL_STACK_CATEGORIES, tipo) ? MTROL_STACK_CATEGORIES[tipo] : null;
  if (!category) return result(false, "STACK_CATEGORY_UNKNOWN");
  if (data.system.equipable === true) return result(false, "STACK_EQUIPABLE");
  if (String(data.system.slot ?? "").trim() !== "") return result(false, "STACK_DECLARED_SLOT");
  if (Object.hasOwn(data.system, "cantidad") && !validateQuantity(data.system.cantidad).valid) {
    return result(false, "STACK_QUANTITY_INVALID");
  }
  return result(true, null, category);
}

// S1-QA-01: identidad verificada del propio Item. Sólo un UUID completo `Actor.<actorId>.Item.<itemId>`
// o `Item.<itemId>` cuyo <itemId> coincide con `_id` (si existe). Sin UUID verificable no hay identidad
// y ningún origin se normaliza (conservador: claves distintas).
const SELF_UUID = /^(?:Actor\.([A-Za-z0-9]+)\.)?Item\.([A-Za-z0-9]+)$/;

function verifiedItemUuid(uuid, data) {
  if (typeof uuid !== "string" || uuid === "") return null;
  const match = uuid.match(SELF_UUID);
  if (!match) return null;
  const id = data._id ?? data.id;
  if (id !== undefined && id !== null && String(id) !== match[2]) return null;
  return uuid;
}

function isSelfOrigin(origin, selfUuid) {
  return typeof origin === "string" && origin !== "" && selfUuid !== null && origin === selfUuid;
}

function normalizeEffects(effects, selfUuid) {
  if (!Array.isArray(effects)) return [];
  return effects
    .map(effect => {
      if (!isPlainObject(effect)) return serialize(effect);
      const copy = {};
      for (const [key, value] of Object.entries(effect)) {
        if (EXCLUDED_EFFECT_FIELDS.includes(key)) continue;
        copy[key] = key === "origin" && isSelfOrigin(value, selfUuid) ? "self" : value;
      }
      return serialize(copy);
    })
    .sort();
}

function normalizeFlags(flags) {
  if (!isPlainObject(flags)) return {};
  const out = {};
  for (const [scope, value] of Object.entries(flags)) {
    if (scope === "core" && isPlainObject(value)) {
      const { sourceId, ...rest } = value;
      if (Object.keys(rest).length) out.core = rest;
      continue;
    }
    if (scope === "mtrol" && isPlainObject(value)) {
      const rest = Object.fromEntries(Object.entries(value).filter(([key]) => !EXCLUDED_MTROL_FLAGS.includes(key)));
      if (Object.keys(rest).length) out.mtrol = rest;
      continue;
    }
    out[scope] = value;
  }
  return out;
}

function normalizeSystem(system) {
  return Object.fromEntries(Object.entries(system).filter(([key]) => !EXCLUDED_SYSTEM_FIELDS.includes(key)));
}

/**
 * Clave de compatibilidad de pila (cadena canónica determinista) o null si el objeto no es apilable.
 */
export function stackKey(itemOrData) {
  const data = readData(itemOrData);
  const classification = isStackable(data);
  if (!classification.stackable) return null;
  // El documento expone `uuid`; su toObject() no. Se prefiere el del documento.
  const declaredUuid = typeof itemOrData?.uuid === "string" ? itemOrData.uuid : data.uuid;
  const selfUuid = verifiedItemUuid(declaredUuid, data);
  const stats = isPlainObject(data._stats) ? data._stats : {};
  const legacySourceId = isPlainObject(data.flags?.core) ? (data.flags.core.sourceId ?? null) : null;
  return serialize({
    v: 1,
    type: "objeto",
    category: classification.category,
    tipoObjeto: normalizedTipoObjeto(data.system),
    name: data.name ?? null,
    img: data.img ?? null,
    provenance: {
      compendiumSource: stats.compendiumSource ?? null,
      legacySourceId,
      duplicateSource: stats.duplicateSource ?? null
    },
    system: normalizeSystem(data.system),
    effects: normalizeEffects(data.effects, selfUuid),
    flags: normalizeFlags(data.flags)
  });
}

/**
 * ¿Dos entradas pueden fusionarse en una pila? Sin crédito ni merge: sólo la decisión.
 * @returns {{ compatible: boolean, reasonCode: string|null }}
 */
export function areStackCompatible(a, b) {
  const keyA = stackKey(a);
  const keyB = stackKey(b);
  if (keyA === null || keyB === null) return Object.freeze({ compatible: false, reasonCode: "STACK_NOT_STACKABLE" });
  if (keyA !== keyB) return Object.freeze({ compatible: false, reasonCode: "STACK_INCOMPATIBLE" });
  return Object.freeze({ compatible: true, reasonCode: null });
}
