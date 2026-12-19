// MT Action HUD (HUD-01): enlace a los puntos de entrada nativos existentes.
// Solo funciones de lectura del motor y la instancia de hoja del actor. Sin reglas propias.
import { prepareExecutableItemData } from "../../sheets/actors/personaje-sheet-view-model.js";
import { classifyItemDropData } from "../../sheets/actors/personaje-item-drag-policy.js";
import { endTurn, getActionGuard, getItemCooldownStatus, getPrepareGuard, getTurnContext } from "../../combat/turn-system.js";
import { findSpecialAbilitySlotForItem } from "../../combat/special-ability-service.js";
import { classifyCombatActionNature } from "../../combat/combat-library-view-model.js";
import { resolveActionDefinition } from "../../actions/action-definition-resolver.js";
import { getCanonicalDamageFormula } from "../../actions/combat-ability-policy.js";
import { canUserUseConsumable, getConsumableConfiguration } from "../../items/consumable-service.js";

export function createNativeActionHudEngine() {
  return Object.freeze({
    // Misma instancia de PersonajeSheet que usa la hoja abierta: comparte sus candados de reentrada.
    getSheet: actor => actor?.sheet ?? null,
    prepareExecutableItemData,
    getTurnContext: () => getTurnContext(),
    getItemCooldownStatus,
    getActionDefinition: item => resolveActionDefinition(item),
    getDamageFormula: item => getCanonicalDamageFormula(item),
    findSpecialAbilitySlotForItem,
    classifyCombatActionNature,
    getConsumableConfiguration,
    canUserUseConsumable,
    getPrepareGuard: actor => getPrepareGuard(actor),
    // Mismo guard que aplica _executeAtributoRoll antes de tirar (solo lectura).
    getActionGuard: actor => getActionGuard(actor),
    // Mismo punto de entrada que el botón «Finalizar turno» del tracker (turn-tracker-adapter.js).
    endTurn: () => endTurn(),
    classifyItemDropData
  });
}
