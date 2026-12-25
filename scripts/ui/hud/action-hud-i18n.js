// MT Action HUD (HUD-01): textos visibles del HUD por claves i18n (HUD-F04).
// `hudLocalize`/`hudFormat` delegan en `game.i18n` cuando la clave existe en el idioma activo
// (o en el idioma de respaldo del núcleo). Si no hay `game.i18n` (tests, arranque temprano) o la
// clave falta, usan esta tabla en español, idéntica a `lang/es.json` (paridad fijada por test).
// Las claves de settings y atajos se pasan sin traducir: Foundry las localiza al mostrarlas.
export const ACTION_HUD_I18N_FALLBACK = Object.freeze({
  "MTROL.ActionHud.Category.Attack": "Ataque",
  "MTROL.ActionHud.Category.Special": "Habilidad especial",
  "MTROL.ActionHud.Category.Spell": "Hechizo",
  "MTROL.ActionHud.Category.Competency": "Competencia",
  "MTROL.ActionHud.Category.Consumable": "Consumible",
  "MTROL.ActionHud.Category.Attribute": "Atributo",
  "MTROL.ActionHud.Category.Utility": "Utilidad",
  "MTROL.ActionHud.Utility.PrepareTurn.Label": "Preparar",
  "MTROL.ActionHud.Utility.PrepareTurn.Description": "Pasa a En preparación. Misma acción que el botón Preparar de la hoja.",
  "MTROL.ActionHud.Utility.BurnDharma.Label": "Quemar Dharma",
  "MTROL.ActionHud.Utility.BurnDharma.Description": "Arma Dharma para la siguiente acción: abre el mismo selector de dados que «Quemar/Gastar Dharma» de la hoja y luego ejecuta la acción.",
  "MTROL.ActionHud.Utility.EndTurn.Label": "Finalizar turno",
  "MTROL.ActionHud.Utility.EndTurn.Description": "Finaliza el turno activo de este personaje. Mismo punto de entrada que el botón «Finalizar turno» del tracker de combate.",
  "MTROL.ActionHud.Slot.Missing": "Acción no encontrada",
  "MTROL.ActionHud.Slot.MissingReason": "El ítem de esta ranura ya no está en el personaje.",
  "MTROL.ActionHud.Slot.Unsupported": "{name} no es una acción admitida por el HUD.",
  "MTROL.ActionHud.Field.Pending": "Pendiente ({api})",
  "MTROL.ActionHud.Field.Formula": "Fórmula",
  "MTROL.ActionHud.Field.FormulaResolved": "Fórmula resuelta",
  "MTROL.ActionHud.Field.Damage": "Daño",
  "MTROL.ActionHud.Field.Bonuses": "Bonificadores y desglose",
  "MTROL.ActionHud.Field.Dharma": "Dharma",
  "MTROL.ActionHud.Field.DharmaAvailable": "Dharma disponible",
  "MTROL.ActionHud.Field.MpCost": "Coste MP",
  "MTROL.ActionHud.Field.HpCost": "Coste HP",
  "MTROL.ActionHud.Field.Cooldown": "Enfriamiento",
  "MTROL.ActionHud.Field.Availability": "Disponibilidad",
  "MTROL.ActionHud.Field.Requirements": "Requisitos y restricciones",
  "MTROL.ActionHud.Field.Description": "Descripción",
  "MTROL.ActionHud.Field.Effect": "Efecto",
  "MTROL.ActionHud.Field.Quantity": "Cantidad",
  "MTROL.ActionHud.Field.Value": "Valor",
  "MTROL.ActionHud.Field.Conditional": "Factores condicionales",
  "MTROL.ActionHud.Field.Restrictions": "Restricciones",
  "MTROL.ActionHud.Value.NoRoll": "Sin tirada configurada",
  "MTROL.ActionHud.Value.NoDamage": "Sin daño",
  "MTROL.ActionHud.Value.DharmaEligible": "Admite Quemar Dharma",
  "MTROL.ActionHud.Value.DharmaNotEligible": "No admite Dharma",
  "MTROL.ActionHud.Value.MpCost": "{cost} MP",
  "MTROL.ActionHud.Value.MpCostStack": "{cost} MP · acumulado {stack}",
  "MTROL.ActionHud.Value.NoCooldown": "Sin enfriamiento",
  "MTROL.ActionHud.Value.CooldownReady": "{rounds} rondas · disponible",
  "MTROL.ActionHud.Value.CooldownWaiting": "{rounds} rondas · faltan {remaining} rondas (ronda {round})",
  "MTROL.ActionHud.Value.Available": "Disponible",
  "MTROL.ActionHud.Value.Unavailable": "No disponible: {reason}",
  "MTROL.ActionHud.Value.NoRequirements": "Sin restricciones declaradas",
  "MTROL.ActionHud.Value.NoDescription": "Sin descripción",
  "MTROL.ActionHud.Value.KnownTotal": "Conocido: {total}",
  "MTROL.ActionHud.Value.NoKnownBonuses": "Sin bonificadores conocidos",
  "MTROL.ActionHud.Value.ConditionalHint": "Se resuelven al tirar",
  "MTROL.ActionHud.Value.NoConditional": "Sin factores condicionales",
  "MTROL.ActionHud.Value.HpCost": "{cost} HP",
  "MTROL.ActionHud.Value.NoHpCost": "Sin coste de HP",
  "MTROL.ActionHud.Value.DamageResolved": "{formula} → {resolved}",
  "MTROL.ActionHud.Value.RestrictionSummary": "Bloqueantes: {blocking} · avisos: {notices}",
  "MTROL.ActionHud.Value.NoRestrictions": "Sin restricciones",
  "MTROL.ActionHud.Reason.OnCooldown": "En enfriamiento",
  "MTROL.ActionHud.Reason.ActionUnavailable": "Acción no disponible.",
  "MTROL.ActionHud.Reason.EvaluationUnavailable": "Evaluación del motor no disponible.",
  "MTROL.ActionHud.Reason.ConsumableNotOwner": "El usuario no posee OWNER sobre el personaje.",
  "MTROL.ActionHud.Reason.ConsumableInvalid": "Consumible no válido.",
  "MTROL.ActionHud.Requirement.Opposition": "Requiere oposición del objetivo",
  "MTROL.ActionHud.Requirement.ReactionOnly": "Solo como respuesta a una oposición activa",
  "MTROL.ActionHud.Requirement.NatureMagical": "Naturaleza mágica",
  "MTROL.ActionHud.Requirement.NaturePhysical": "Naturaleza física",
  "MTROL.ActionHud.Requirement.Role": "Rol: {role}",
  "MTROL.ActionHud.Requirement.SpecialRoute": "Se ejecuta como {label}",
  "MTROL.ActionHud.Warn.DharmaNotEligible": "Esta acción no admite Dharma: la hoja no ofrece «Quemar Dharma» para ella o no tiene dados iniciales elegibles.",
  "MTROL.ActionHud.Warn.SheetNoDharma": "La hoja de este personaje no expone la preparación de Dharma.",
  "MTROL.ActionHud.Warn.NoCombat": "No hay un combate activo.",
  "MTROL.ActionHud.Warn.NotActiveTurn": "No es el turno activo de {name}.",
  "MTROL.ActionHud.Warn.ThisCharacter": "este personaje",
  "MTROL.ActionHud.Warn.NotOwner": "No controlás a este personaje.",
  "MTROL.ActionHud.Warn.SheetNoAction": "La hoja de este personaje no expone esta acción.",
  "MTROL.ActionHud.Warn.ExecutionFailed": "No se pudo ejecutar la acción.",
  "MTROL.ActionHud.Warn.DharmaCancelledIdentity": "Se canceló el Dharma armado: cambió el personaje, el usuario o el permiso, o se ocultó el HUD. No se ejecutó nada.",
  "MTROL.ActionHud.Warn.DharmaPreviousCancelled": "La acción con Dharma anterior se canceló; esta activación no se ejecutó. Volvé a activarla si la querés.",
  "MTROL.ActionHud.Warn.DharmaBusy": "Ya hay un Dharma del HUD en curso. Terminá o cancelá el selector abierto antes de armar otro.",
  "MTROL.ActionHud.Warn.LayoutDrift": "La posición del HUD cambió en otra sesión ({field}). Se recolocó con lo guardado: repetí el arrastre para moverlo.",
  "MTROL.ActionHud.Warn.LayoutLockedRemotely": "El HUD se bloqueó en otra sesión. El arrastre se canceló sin guardar.",
  "MTROL.ActionHud.Warn.LayoutWriteFailed": "No se pudo guardar la posición del HUD. Se restauró la posición guardada.",
  "MTROL.ActionHud.Warn.OperationFailed": "MT Action HUD: operación fallida.",
  "MTROL.ActionHud.Warn.DropRejected": "MT Action HUD: esa acción no se puede asignar a una ranura.",
  "MTROL.ActionHud.Error.CurrentUserOnly": "El HUD solo puede escribir en el usuario actual.",
  "MTROL.ActionHud.Error.InvalidActorId": "Id de actor inválido para el HUD: {id}",
  "MTROL.ActionHud.Error.InvalidBank": "Banco de HUD inválido: {bank}",
  "MTROL.ActionHud.Error.InvalidSlot": "Ranura de HUD inválida: {slot}",
  "MTROL.ActionHud.Error.UnsupportedAction": "Acción de HUD no soportada.",
  "MTROL.ActionHud.Error.EngineRequired": "El HUD requiere los puntos de entrada nativos del motor.",
  "MTROL.ActionHud.Theme.Auto": "Automático (dominio de clase)",
  "MTROL.ActionHud.Theme.Physical": "Físico (carmesí)",
  "MTROL.ActionHud.Theme.Magical": "Mágico (violeta)",
  "MTROL.ActionHud.Theme.Hybrid": "Híbrido (esmeralda)",
  "MTROL.ActionHud.Theme.Neutral": "Neutro",
  "MTROL.ActionHud.Setting.Enabled.Name": "MT Action HUD",
  "MTROL.ActionHud.Setting.Enabled.Hint": "Muestra el HUD flotante de acciones de MtRol para este usuario.",
  "MTROL.ActionHud.Setting.Position.Name": "Posición del MT Action HUD",
  "MTROL.ActionHud.Keybinding.Hint": "Atajo del MT Action HUD de MtRol. Solo actúa con el HUD visible y un personaje propio (en las ranuras, si están asignadas) y nunca mientras escribís; si no, la tecla queda para Foundry. Reasignable en Configurar controles.",
  "MTROL.ActionHud.Keybinding.Slot1": "MT Action HUD | Ranura 1",
  "MTROL.ActionHud.Keybinding.Slot2": "MT Action HUD | Ranura 2",
  "MTROL.ActionHud.Keybinding.Slot3": "MT Action HUD | Ranura 3",
  "MTROL.ActionHud.Keybinding.Slot4": "MT Action HUD | Ranura 4",
  "MTROL.ActionHud.Keybinding.Slot5": "MT Action HUD | Ranura 5",
  "MTROL.ActionHud.Keybinding.Slot6": "MT Action HUD | Ranura 6",
  "MTROL.ActionHud.Keybinding.Slot7": "MT Action HUD | Ranura 7",
  "MTROL.ActionHud.Keybinding.Slot8": "MT Action HUD | Ranura 8",
  "MTROL.ActionHud.Keybinding.Slot9": "MT Action HUD | Ranura 9",
  "MTROL.ActionHud.Keybinding.Slot10": "MT Action HUD | Ranura 0",
  "MTROL.ActionHud.Keybinding.Bank1": "MT Action HUD | Banco 1",
  "MTROL.ActionHud.Keybinding.Bank2": "MT Action HUD | Banco 2",
  "MTROL.ActionHud.Keybinding.Bank3": "MT Action HUD | Banco 3",
  "MTROL.ActionHud.Keybinding.PrevBank": "MT Action HUD | Banco anterior",
  "MTROL.ActionHud.Keybinding.NextBank": "MT Action HUD | Banco siguiente",
  "MTROL.ActionHud.Keybinding.Toggle": "MT Action HUD | Mostrar u ocultar",
  "MTROL.ActionHud.Keybinding.Settings": "MT Action HUD: abrir o cerrar ajustes",
  "MTROL.ActionHud.UI.DragHud": "Arrastrar HUD",
  "MTROL.ActionHud.UI.NoShortcut": "sin atajo",
  "MTROL.ActionHud.UI.DragHudKeyboard": "Mover HUD: flechas para desplazar (Mayús = paso fino), Enter para guardar, Escape para cancelar",
  "MTROL.ActionHud.UI.Banks": "Bancos",
  "MTROL.ActionHud.UI.PrevBank": "Banco anterior",
  "MTROL.ActionHud.UI.NextBank": "Banco siguiente",
  "MTROL.ActionHud.UI.DefaultBank": "Banco {number}",
  "MTROL.ActionHud.UI.BankAria": "Banco {number}: {label}",
  "MTROL.ActionHud.UI.DharmaArmed": "Dharma armado: la siguiente acción abre el selector de dados de la hoja",
  "MTROL.ActionHud.UI.DharmaIdle": "Quemar Dharma en la siguiente acción",
  "MTROL.ActionHud.UI.Configure": "Configurar HUD",
  "MTROL.ActionHud.UI.Hide": "Ocultar HUD (Alt+H)",
  "MTROL.ActionHud.UI.NoActor": "Seleccioná un personaje propio",
  "MTROL.ActionHud.UI.Slots": "Ranuras del banco activo",
  "MTROL.ActionHud.UI.SlotAria": "Ranura {key}: {name} ({type})",
  "MTROL.ActionHud.UI.SlotEmptyAria": "Ranura {key} vacía",
  "MTROL.ActionHud.UI.ClearSlot": "Vaciar ranura",
  "MTROL.ActionHud.UI.Theme": "Tema",
  "MTROL.ActionHud.UI.ConfigHint": "Arrastrá una acción a una ranura. Arrastrá entre ranuras para moverlas; clic derecho o × para vaciar.",
  "MTROL.ActionHud.UI.CloseConfig": "Cerrar ajustes (Escape)",
  "MTROL.ActionHud.UI.TabCombat": "Combate",
  "MTROL.ActionHud.UI.TabCompetencies": "Competencias",
  "MTROL.ActionHud.UI.TabUtilities": "Utilidades",
  "MTROL.ActionHud.UI.ResetBankLabel": "Restablecer nombre del banco {number}",
  "MTROL.ActionHud.UI.HudRegion": "MT Action HUD: {name}",
  "MTROL.ActionHud.UI.SlotCooldownAria": "{slot}. En enfriamiento: {rounds} rondas restantes",
  "MTROL.ActionHud.UI.SlotLockedAria": "{slot}. No disponible: {reason}",
  "MTROL.ActionHud.UI.SlotLockedNoReason": "motivo no informado",
  "MTROL.ActionHud.UI.VitalHp": "Vida {value}",
  "MTROL.ActionHud.UI.VitalMp": "Maná {value}",
  "MTROL.ActionHud.Restriction.Blocking": "Bloquea",
  "MTROL.ActionHud.Restriction.Notice": "Aviso",
  "MTROL.ActionHud.Bonus.UnlessFumble": "salvo pifia",
  "MTROL.ActionHud.Conditional.Preparation": "Preparación",
  "MTROL.ActionHud.Conditional.Dharma": "Dharma",
  "MTROL.ActionHud.Conditional.CriticalChain": "Cadena crítica",
  "MTROL.ActionHud.Conditional.Fumble": "Pifia (total 0)",
  "MTROL.ActionHud.Conditional.RollResultEffects": "Efectos sobre el resultado"
});

function substitute(template, data = {}) {
  return String(template).replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(data ?? {}, name) ? String(data[name] ?? "") : match));
}

function activeI18n(key) {
  const i18n = globalThis.game?.i18n;
  try {
    return typeof i18n?.has === "function" && i18n.has(key) ? i18n : null;
  } catch {
    return null;
  }
}

export function hudLocalize(key) {
  const i18n = activeI18n(key);
  if (i18n && typeof i18n.localize === "function") {
    try { return i18n.localize(key); } catch { /* respaldo abajo */ }
  }
  return ACTION_HUD_I18N_FALLBACK[key] ?? key;
}

export function hudFormat(key, data = {}) {
  const i18n = activeI18n(key);
  if (i18n && typeof i18n.format === "function") {
    try { return i18n.format(key, data); } catch { /* respaldo abajo */ }
  }
  return substitute(ACTION_HUD_I18N_FALLBACK[key] ?? key, data);
}
