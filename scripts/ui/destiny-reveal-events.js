// =========================
// MTROL - CARTA DE DHARMA / KARMA: EVENTO
// =========================
// Fuente única: la escritura confirmada del Actor (updateActor). Las cartas que
// anuncia viajan en las options de esa misma escritura, que Foundry replica a
// cada cliente, y hay dos formas de completar una:
// - una tirada: el contador vuelve a 0 en la misma escritura, así que el cruce no
//   se ve en el valor; lo declara mtrolAplicarDharmaKarma (destinyRevealOptions);
// - un valor que pasa a 5 (GM u otra escritura): lo registra quien escribe, que
//   es quien conoce el valor anterior (recordDestinyCrossing, en preUpdateActor).
// Las options son compartidas por una actualización en lote: se indexa por uuid,
// que también distingue un Actor sintético de su Actor base.

export const DESTINY_REVEAL_OPTION = "mtrolDestinyReveal";
export const DESTINY_REVEAL_THRESHOLD = 5;

const TYPES = Object.freeze(["dharma", "karma"]);
const MAX_CARDS = 10;

const changedValue = (changes, type) =>
  changes?.system?.recursos?.[type] ?? changes?.[`system.recursos.${type}`];

/** Options para una escritura que completa `cards`; vacías si no hay ninguna. */
export function destinyRevealOptions(actor, cards) {
  if (!cards.length) return {};
  // diff: false: con cinco puntos en una sola tirada el saldo final puede ser igual
  // al inicial y Foundry descartaría la escritura, sin confirmarla a nadie.
  return { diff: false, [DESTINY_REVEAL_OPTION]: [{ uuid: actor.uuid ?? null, cards: [...cards] }] };
}

/** preUpdateActor: registra en `options` los recursos que pasan de 0–4 a 5. */
export function recordDestinyCrossing(actor, changes, options) {
  const before = (actor?._source ?? actor)?.system?.recursos;
  if (!before || !options) return;
  const cards = TYPES.filter(type => {
    const previous = before[type];
    return Number(changedValue(changes, type)) === DESTINY_REVEAL_THRESHOLD
      && Number.isInteger(previous) && previous >= 0 && previous < DESTINY_REVEAL_THRESHOLD;
  });
  if (!cards.length) return;
  (options[DESTINY_REVEAL_OPTION] ??= []).push({ uuid: actor.uuid ?? null, cards, crossing: true });
}

/**
 * updateActor: cartas que la escritura confirmada anuncia para este Actor.
 * Un cruce vale sólo si la escritura cambió ese recurso: si dos GM fijan 5 a la
 * vez, ambas salen marcadas y la segunda llega sin cambio.
 */
export function readDestinyReveal(actor, changes, options) {
  const entries = options?.[DESTINY_REVEAL_OPTION];
  if (!Array.isArray(entries)) return [];
  return entries
    .filter(entry => entry?.uuid === (actor?.uuid ?? null) && Array.isArray(entry.cards))
    .flatMap(entry => entry.crossing
      ? entry.cards.filter(card => changedValue(changes, card) !== undefined)
      : entry.cards)
    .filter(card => TYPES.includes(card))
    .slice(0, MAX_CARDS);
}
