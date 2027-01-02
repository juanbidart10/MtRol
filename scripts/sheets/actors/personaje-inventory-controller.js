import { desequiparObjeto } from "../../items/equipment-engine.js";
import { getItemUnitWeight, isMtrolCompetence, isMtrolObject } from "../../items/item-invariants.js";
import { createItemTransferSnapshot, reconstructItemTransferData } from "../../items/item-transfer-data.js";
import {
  assertCanAddItems, assertNoDuplicateCompetency, createCompetenceCopy, importCompetence, isCatalogCompetence
} from "../../competencies/competence-import-service.js";
import { createBlankCompetencyItemData } from "../../competencies/competency-item-factory.js";

function requireGM(user) {
  if (!user?.isGM) throw new Error("Esta operación de inventario es exclusiva para GM.");
}

export function createCompetenceData() {
  return createBlankCompetencyItemData();
}

export function createCombatAbilityData() {
  return {
    name: "Nueva habilidad de combate",
    type: "competencia",
    system: {
      nivel: 1, categoria: "combate", actionType: "combatSkill", effect: "none",
      requiresTarget: false, requiresOpposition: false, oppositionType: "free",
      effectDuration: 1, effectIntensity: 0, equipadaCombate: false,
      formula: "", danio: "", atributo: "", tipo: "habilidad-combate",
      usaDanioLocalizado: false, ejecutaDanio: true,
      damageResolution: "onOppositionWin", damageMode: "enabled", damageCostType: "none",
      banner: "", cooldown: 0,
      fx: { visual: "", autocast: "", proyectil: "", target: "", sonido: "", duracion: 5000, escala: 1 },
      descripcion: ""
    }
  };
}

export function createObjectData() {
  return {
    name: "Nuevo objeto",
    type: "objeto",
    system: {
      tipoObjeto: "general", cantidad: 1, material: "", peso: 1,
      equipable: false, equipado: false, slot: "", defensa: 0, defensaBase: 0,
      danio: "", valor: 0, descripcion: ""
    }
  };
}

export async function createSheetItem(actor, itemData, { user = game.user } = {}) {
  requireGM(user);
  return actor.createEmbeddedDocuments("Item", [itemData]);
}

// ST-H1: copia sin pérdidas. Los valores por defecto sólo completan lo que a un
// objeto heredado le falta; nunca reemplazan ni descartan un campo del origen.
function createObjectCopy(actor, item) {
  const id = foundry.utils.randomID();
  const { data } = reconstructItemTransferData(createItemTransferSnapshot(item), {
    destinationItemUuid: `${actor.uuid}.Item.${id}`,
    preserveProvenanceStats: true,
    stripTransientFlags: true
  });
  if (data.type === "item") data.type = "objeto";
  const { system } = data;
  data.system = {
    ...system,
    tipoObjeto: system.tipoObjeto ?? "general",
    cantidad: system.cantidad ?? 1,
    material: system.material ?? "",
    peso: getItemUnitWeight(data),
    equipable: system.equipable ?? false,
    equipado: false,
    slot: system.slot ?? "",
    defensa: system.defensa ?? 0,
    defensaBase: system.defensaBase ?? system.defensa ?? 0,
    danio: system.danio ?? "",
    valor: system.valor ?? 0,
    descripcion: system.descripcion ?? system.description ?? ""
  };
  return actor.createEmbeddedDocuments("Item", [{ ...data, _id: id }], { keepId: true });
}

export async function importDroppedItem(actor, data, { user = game.user } = {}) {
  requireGM(user);
  const item = await Item.implementation.fromDropData(data);
  if (!item) throw new Error("No se pudo leer el objeto arrastrado.");
  // El rol o el permiso pudieron cambiar mientras se leía el origen. Desde acá
  // no hay esperas hasta pedir la creación.
  assertCanAddItems(user.id, actor);
  if (isCatalogCompetence(item)) {
    assertNoDuplicateCompetency(actor, item);
    const { createdIds } = await importCompetence(actor, data, { user });
    return { created: createdIds, sourceName: item.name };
  }
  if (isMtrolCompetence(item)) return { created: await createCompetenceCopy(actor, item), sourceName: item.name };
  const created = await createObjectCopy(actor, item);
  return { created, sourceName: item.name };
}

export async function setCombatBarEquipped(item, equipped, { user = game.user } = {}) {
  requireGM(user);
  await item.update({ "system.equipadaCombate": equipped === true });
  return item;
}

export async function deleteSheetItem(actor, item, { user = game.user } = {}) {
  requireGM(user);
  if (isMtrolObject(item)) {
    const unequipped = await desequiparObjeto(actor, item);
    if (!unequipped) return { deleted: false, reason: "unequip-rejected" };
  }
  await item.delete();
  return { deleted: true };
}

