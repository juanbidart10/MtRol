// FORGE-01 E2b — Elección del uso de una habilidad `by-use` desde la ficha.
//
// Sólo pregunta cuando hay más de una opción. Qué usos valen lo deciden las
// mismas funciones que usa la autoridad, que vuelve a validar lo elegido.
import { listExecutableResponseUses } from "../actions/combat-ability-policy.js";
import { resolveActionUse } from "../actions/opposition-policy.js";

const USE_LABELS = Object.freeze({
  OFFENSIVE: "Ataque", MOVEMENT: "Movimiento", DEFENSE: "Defensa", DODGE: "Esquiva", COUNTERATTACK: "Contraataque"
});

function askActionUse({ abilityName, uses, suggested }) {
  return new Promise(resolve => {
    // Cerrar la ventana después de elegir no cambia la respuesta: vale la primera.
    new Dialog({
      title: `${abilityName}: elegir uso`,
      content: "<p>Elegí para qué usás la habilidad. Se ejecuta al elegir.</p>",
      buttons: Object.fromEntries(uses.map(use => [use, { label: USE_LABELS[use], callback: () => resolve(use) }])),
      default: uses.includes(suggested) ? suggested : uses[0],
      close: () => resolve(null)
    }).render(true);
  });
}

async function chooseUse(item, uses, suggested = null) {
  if (uses.length < 2) return { cancelled: false, use: uses[0] ?? null };
  const use = await askActionUse({ abilityName: item.name, uses, suggested });
  return { cancelled: use === null, use };
}

/** Uso del turno propio. */
export function selectOwnTurnUse(item, { declaredMode = null } = {}) {
  return chooseUse(item, resolveActionUse({ item, declaredMode }).available);
}

/** Uso con el que se responde. Una respuesta ya declarada conserva el suyo. */
export async function selectResponseUse({ actor, item, opposition, mode = item.system?.responseMode ?? null }) {
  const preset = item.system?.responseCapability ?? null;
  const declared = opposition?.responseDeclaration;
  if (declared?.itemId === item.id) return { cancelled: false, use: declared.selectedCapability ?? null };
  // Una oposición anterior a las variantes termina con la consecuencia única.
  if (opposition?.rulesVersion === undefined) return { cancelled: false, use: preset };
  const uses = listExecutableResponseUses({
    actionDefinition: opposition, actor, item, mode
  });
  return chooseUse(item, uses, preset);
}
