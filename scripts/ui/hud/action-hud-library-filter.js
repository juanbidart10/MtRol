// Configurador del Astrolabio: búsqueda y elección de ranura. Funciones puras, sin DOM ni escrituras.

/** Sin mayúsculas ni tildes: «Presión» se encuentra escribiendo «presion». */
export function normalizeSearchText(value) {
  return String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

export function matchesLibraryFilter(entry, { query = "", category = "all", state = "all" } = {}) {
  if (category !== "all" && entry.category !== category) return false;
  if (state === "free" && entry.assigned) return false;
  if (state === "assigned" && !entry.assigned) return false;
  return normalizeSearchText(query).split(/\s+/).every(word => entry.searchText.includes(word));
}

/** Destino del botón +: la ranura elegida o la primera libre; `null` si el banco está lleno. */
export function chooseTargetSlot(slots, selected = null) {
  if (Number.isInteger(selected) && selected >= 0 && selected < slots.length) return selected;
  const free = slots.findIndex(descriptor => !descriptor);
  return free === -1 ? null : free;
}
