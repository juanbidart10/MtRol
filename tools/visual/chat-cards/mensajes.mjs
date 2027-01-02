// Mensajes de ejemplo con la misma forma que guarda el sistema (rolls, flags.mtrol.rollCard y contenido).
import { buildConsumableChatCardContent } from "../../../scripts/ui/consumable-chat-card.js";
import { buildRecoveryBlock } from "../../../scripts/ui/recovery-block.js";

const die = (faces, ...values) => ({ faces, results: values.map(result => ({ result, active: true })) });
const op = operator => ({ operator });
const num = (number, flavor) => ({ number, options: flavor ? { flavor } : {} });
const roll = (total, ...terms) => ({ total, formula: "", terms });
const dados = rolls => rolls.map(([flavor], i) => `<div class="mtrol-roll-block" data-mtrol-roll-index="${i}"><div class="dice-roll"><div class="dice-flavor">${flavor}</div></div></div>`).join("");
const carta = (id, rollCard, rolls, extra = {}) => ({ id, rolls: rolls.map(([, r]) => r), flags: { mtrol: { rollCard } }, content: `<div class="mtrol-chat-card">${dados(rolls)}</div>`, ...extra });
const img = name => `systems/mtrol/assets/skills/banners/${name}`;
const source = name => ({ itemUuid: "Actor.a.Item.b", img: img(name) });

const consumible = (id, result) => ({ id, rolls: [], flags: {}, content: buildConsumableChatCardContent({ actorName: "Lerathiel", itemImg: img("Meditacion.jpg"), ...result }) });

export const MESSAGES = [
  carta("Hechizo", { family: "spell", title: "Gravitas Absolutem", formula: "1d10 + 4 + 2 + 1", total: 14, source: source("explosion-primordial.png"),
    modifierSources: [{ label: "Inteligencia", value: 4 }, { label: "Afinidad arcana", value: 2 }, { label: "Especialización", value: 1 }], outcome: { base: 14, extra: 0 } },
  [["Tirada", roll(14, die(10, 7), op("+"), num(4), op("+"), num(2), op("+"), num(1))]]),
  carta("Crítico en cadena", { family: "attack", state: "critical", title: "Combate con armas", formula: "2d10 + COMBATE CON ARMAS + FUERZA", total: 45.5, source: source("ojo-de-ulghur.png"),
    modifierSources: [{ label: "Combate con armas", value: 3 }, { label: "Fuerza", value: 5 }], outcome: { base: 17.5, extra: 24, adjustments: [{ label: "Dharma", value: 1 }, { label: "Preparación", value: 3 }] } },
  [["Tirada", roll(18.5, die(10, 1, 6), op("+"), num(3), op("+"), num(5), op("+"), num(3.5))], ["Cadena critica 1", roll(1, die(10, 1))], ["Cadena critica 2", roll(8, die(10, 8))]], { open: true }),
  carta("Daño", { family: "damage", title: "Tajo del dragón", formula: "1d8 + (1d10 + 5) + 7.5", total: 34.5, source: source("cadenas-infernales.png"),
    modifierSources: [{ label: "Fuerza", value: 5 }, { label: "Armas", value: 7.5 }], outcome: { base: 28.5 }, attributeAdjustments: [{ attribute: "fuerza", value: 13, adjusted: 19, adjustment: 6, die: 8, bonus: 5, multiplier: 1.5 }],
    received: { targetActorUuid: "Actor.x", initial: 34.5, armorName: "Casco", absorbed: 20, passiveReduction: 0, hpLoss: 14.5 } },
  [["Tirada de Daño", roll(28.5, die(8, 8), op("+"), { roll: { terms: [die(10, 8), op("+"), num(5)] } }, op("+"), num(7.5))], ["Tirada de Localización", roll(5, die(10, 5))]], { open: true }),
  carta("Pifia", { family: "attack", state: "fumble", title: "Flecha a ciegas", formula: "1d12 + 4", total: 0, source: source("farol-del-eter.png") }, [["Tirada", roll(6, die(12, 2), op("+"), num(4))]]),
  carta("Defensa", { family: "defense", title: "Muro de fuego", formula: "1d20 - 2", total: 9, source: source("muro-de-fuego.png"), outcome: { base: 9 } }, [["Tirada", roll(9, die(20, 11), op("-"), num(2))]]),
  carta("Atributo", { family: "attack", categoryLabel: "Atributo", title: "Percepción", formula: "1d10 + PERCEPCIÓN", total: 9, modifierSources: [{ label: "Percepción", value: 3 }], outcome: { base: 9 } }, [["Tirada", roll(9, die(10, 6), op("+"), num(3))]]),
  carta("Iniciativa", { family: "attack", categoryLabel: "Iniciativa", title: "Iniciativa MtROL", formula: "1D10 + DESTREZA + 1D10", total: 15, modifierSources: [{ label: "Destreza", value: 4 }], outcome: { base: 11, adjustments: [{ label: "Dado secundario", value: 4 }] } },
  [["Iniciativa principal", roll(11, die(10, 7), op("+"), num(4))], ["Iniciativa secundaria", roll(4, die(10, 4))]]),
  carta("Muchos dados", { family: "spell", title: "Lluvia de meteoritos primordiales del norte", formula: "4d6 + 3d8 + 2d4 + 1d12 + 1d20", total: 71, source: source("Meditacion.jpg"), outcome: { base: 71 } },
  [["Tirada", roll(71, die(6, 4, 5, 6, 3), op("+"), die(8, 8, 7, 5), op("+"), die(4, 2, 3), op("+"), die(12, 9), op("+"), die(20, 19))]], { open: true }),
  carta("Siete bonificadores", { family: "attack", title: "Golpe", formula: "x", total: 137, source: source("rota.png"), outcome: { base: 137 } },
  [["Tirada", roll(137, die(10, 9), op("+"), num(10, "Aura"), op("+"), num(20, "Percepción"), op("+"), num(30), op("+"), num(40), op("+"), num(12), op("-"), num(4), op("+"), num(20))]]),
  carta("Sin dados", { family: "damage", title: "Daño aplicado", categoryLabel: "Daño autorizado", formula: "12", total: 12 }, []),
  { id: "Histórico", rolls: [roll(11, die(10, 7), op("+"), num(4))], flags: {}, content: `<div class="mtrol-chat-card"><h2>⚔️ Fuego fatuo | MAGIA</h2>${dados([["Tirada"]])}</div>` },
  { id: "Oposición", rolls: [roll(4, die(10, 4))], flags: { mtrol: { presentationType: "opposition-resolution" } }, content: `<div class="mtrol-chat-card"><h2>OPOSICIÓN · Esperando lanzamiento de daño</h2><p><strong>Lerathiel — Tajo</strong><br>Resultado: 24</p><p>Empate · 1d10: 4. Ganador: Lerathiel.</p><p>Ahora: Lerathiel debe lanzar daño contra Orco.</p><button type="button" data-action="mtrol-resolved-damage">LANZAR DAÑO</button><button type="button" data-action="mtrol-cancel-damage">CANCELAR DAÑO</button></div>` },
  { id: "Daño en otro combate", rolls: [], flags: {}, content: `<div class="mtrol-chat-card"><h2>OPOSICIÓN · Esperando lanzamiento de daño</h2><button type="button" data-action="mtrol-resolved-damage" disabled>VOLVÉ A SU COMBATE PARA LANZAR DAÑO</button><button type="button" data-action="mtrol-cancel-damage">CERRAR DAÑO (GM)</button></div>` },
  consumible("Consumible", { itemName: "Poción menor", resource: "hp", before: 20, after: 35, max: 60, amount: 15, restored: 15, remainingQuantity: 2 }),
  consumible("Consumible de MP", { itemName: "Elixir de maná", resource: "mp", before: 30, after: 50, max: 50, amount: 25, restored: 20, overflow: 5, remainingQuantity: 1 }),
  consumible("Consumible sin efecto", { itemName: "Poción menor", resource: "hp", before: 60, after: 60, max: 60, amount: 15, restored: 0, overflow: 15, remainingQuantity: 2 }),
  { id: "Consumible anterior", rolls: [], flags: {}, content: `<div class="mtrol-chat-card mtrol-consumable-card"><header class="mtrol-consumable-card__header"><img src="${img("Meditacion.jpg")}" alt=""><h2>Lerathiel utiliza Poción menor</h2></header><p class="mtrol-consumable-card__resource"><strong>HP</strong></p><p>20 / 60 → 35 / 60</p><p>Potencia: <strong>+15 HP</strong></p></div>` },
  { id: "Meditar", rolls: [], flags: {}, content: `<div class="mtrol-chat-card mtrol-chat-success"><h2>Meditar exitoso</h2>${buildRecoveryBlock({ resource: "mp", restored: 12, before: 24, after: 36, max: 50 })}<p>Restauración calculada: 12 MP.</p></div>` },
  { id: "Estado", rolls: [], flags: {}, content: `<div class="mtrol-chat-card"><h2>Estado aplicado</h2><p><strong>Orco</strong> recibe <strong>Envenenado</strong>.</p></div>` },
  { id: "Comercio", rolls: [], flags: {}, content: `<div class="mtrol-trade-chat"><strong>Intercambio completado</strong><p>Lerathiel y Orco</p></div>` }
];
