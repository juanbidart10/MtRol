// JOURNAL-01: el Diario del Personaje es un JournalEntry nativo de Foundry.
// Este módulo sólo guarda qué entrada corresponde a cada Actor, la abre desde
// la ficha y le aplica el tema a esa ventana. No crea entradas ni toca permisos.

import { logger } from "../utils/logger.js";

export const JOURNAL_FLAG_SCOPE = "mtrol";
export const JOURNAL_FLAG_KEY = "characterJournalId";
export const JOURNAL_THEME_CLASS = "mtrol-character-journal";
export const JOURNAL_TRIGGER_SELECTOR = "[data-mtrol-open-journal]";

export const JOURNAL_STATUS = Object.freeze({
  READY: "ready",
  MISSING: "missing",
  STALE: "stale",
  DUPLICATE: "duplicate",
  FORBIDDEN: "forbidden"
});

// Los clientes reciben todos los diarios del mundo: al jugador no se le dice si
// existe uno que no puede leer, sólo que no hay uno disponible para él.
const PLAYER_MESSAGE = "No hay un diario de este personaje disponible para vos. Pedile al GM que revise el vínculo y tus permisos.";

const GM_MESSAGES = Object.freeze({
  [JOURNAL_STATUS.MISSING]: "Este personaje no tiene un diario vinculado. Usá Mayús + clic en el libro para vincular uno.",
  [JOURNAL_STATUS.STALE]: "El diario vinculado ya no existe. Usá Mayús + clic en el libro para vincular otro.",
  [JOURNAL_STATUS.DUPLICATE]: "Hay más de un diario con el nombre de este personaje. Usá Mayús + clic en el libro para elegir el correcto."
});

// Hojas abiertas como Diario del Personaje. La marca dura hasta que se cierran:
// la misma entrada abierta desde la barra lateral conserva el aspecto nativo.
const themedSheets = new WeakSet();
let hooksRegistered = false;

function linkedJournalId(actor) {
  const value = actor.getFlag(JOURNAL_FLAG_SCOPE, JOURNAL_FLAG_KEY);
  return typeof value === "string" ? value.trim().replace(/^JournalEntry\./, "") : "";
}

/** Decide qué entrada corresponde al Actor, sin abrirla ni modificar nada. */
export function resolveCharacterJournal(actor, { journal = game.journal, user = game.user } = {}) {
  const id = linkedJournalId(actor);
  let entry;
  if (id) {
    // Un vínculo explícito roto se informa; no se reemplaza por una coincidencia de nombre.
    entry = journal.get(id);
    if (!entry) return { status: JOURNAL_STATUS.STALE, entry: null };
  } else {
    const matches = journal.filter(candidate => candidate.name === `Diario de ${actor.name}`);
    if (!matches.length) return { status: JOURNAL_STATUS.MISSING, entry: null };
    if (matches.length > 1) return { status: JOURNAL_STATUS.DUPLICATE, entry: null };
    [entry] = matches;
  }
  if (!entry.testUserPermission(user, "OBSERVER")) return { status: JOURNAL_STATUS.FORBIDDEN, entry: null };
  return { status: JOURNAL_STATUS.READY, entry };
}

function applyTheme(app) {
  if (themedSheets.has(app)) app.element?.classList?.add(JOURNAL_THEME_CLASS);
}

function releaseTheme(app) {
  if (!themedSheets.delete(app)) return;
  app.element?.classList?.remove(JOURNAL_THEME_CLASS);
}

/** Se registra una sola vez desde core/hooks.js. */
export function registerCharacterJournalHooks() {
  if (hooksRegistered) return false;
  hooksRegistered = true;
  Hooks.on("renderJournalEntrySheet", applyTheme);
  Hooks.on("closeJournalEntrySheet", releaseTheme);
  return true;
}

/** Abre el diario del Actor, o trae al frente la ventana que ya está abierta. */
export async function openCharacterJournal(actor) {
  try {
    const { status, entry } = resolveCharacterJournal(actor);
    if (status !== JOURNAL_STATUS.READY) {
      ui.notifications.warn((game.user.isGM && GM_MESSAGES[status]) || PLAYER_MESSAGE);
      return null;
    }
    // document.sheet es única por documento: no puede haber dos ventanas del mismo diario.
    const app = entry.sheet;
    themedSheets.add(app);
    if (app.rendered) {
      applyTheme(app);
      if (app.minimized) await app.maximize();
    } else {
      await app.render({ force: true });
      applyTheme(app);
    }
    app.bringToFront?.();
    return app;
  } catch (error) {
    logger.error("CHARACTER_JOURNAL", "open failed", { actorUuid: actor?.uuid ?? null, error });
    ui.notifications.error("No se pudo abrir el diario del personaje.");
    return null;
  }
}

function journalOptions(currentId) {
  const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
  return game.journal.contents
    .map(entry => ({
      id: entry.id,
      label: entry.folder?.name ? `${entry.name} (${entry.folder.name})` : entry.name
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "es"))
    .map(({ id, label }) =>
      `<option value="${escape(id)}"${id === currentId ? " selected" : ""}>${escape(label)}</option>`)
    .join("");
}

/** Sólo GM: vincula o desvincula una entrada existente. */
export async function configureCharacterJournal(actor) {
  if (!game.user.isGM) return false;
  const escape = value => foundry.utils.escapeHTML(String(value ?? ""));
  const currentId = linkedJournalId(actor);
  const stale = Boolean(currentId) && !game.journal.get(currentId);
  try {
    const data = await foundry.applications.api.DialogV2.input({
      window: { title: `Diario del personaje: ${actor.name}` },
      content: `${stale ? "<p>El diario vinculado ya no existe.</p>" : ""}
        <div class="form-group">
          <label for="mtrol-journal-${escape(actor.id)}">Diario vinculado</label>
          <select id="mtrol-journal-${escape(actor.id)}" name="journalId" autofocus>
            <option value="">Sin vínculo</option>${journalOptions(currentId)}
          </select>
        </div>
        <p class="hint">Vincular no cambia los permisos del diario. Sin vínculo se busca una única entrada llamada «Diario de ${escape(actor.name)}».</p>`,
      ok: { label: "Guardar", icon: "fa-solid fa-link" },
      buttons: [{ action: "cancel", label: "Cancelar", icon: "fa-solid fa-xmark" }],
      rejectClose: false
    });
    // Sólo «Guardar» devuelve los datos del formulario; cancelar o cerrar, no.
    if (typeof data?.journalId !== "string" || data.journalId === currentId) return false;
    const selected = data.journalId;
    if (!selected) {
      await actor.unsetFlag(JOURNAL_FLAG_SCOPE, JOURNAL_FLAG_KEY);
      ui.notifications.info(`${actor.name} quedó sin diario vinculado.`);
      return true;
    }
    const entry = game.journal.get(selected);
    if (!entry) {
      ui.notifications.warn("Ese diario ya no existe. Elegí otro.");
      return false;
    }
    await actor.setFlag(JOURNAL_FLAG_SCOPE, JOURNAL_FLAG_KEY, entry.id);
    ui.notifications.info(`«${entry.name}» quedó vinculado a ${actor.name}.`);
    return true;
  } catch (error) {
    logger.error("CHARACTER_JOURNAL", "link failed", { actorUuid: actor?.uuid ?? null, error });
    ui.notifications.error("No se pudo guardar el vínculo del diario.");
    return false;
  }
}

/**
 * Conecta el libro de la ficha. Cualquier plantilla sirve mientras el elemento
 * visual del libro sea un <button> con el atributo data-mtrol-open-journal.
 */
export function bindCharacterJournalTrigger(html, actor) {
  // Foundry deshabilita los botones de una ficha de sólo lectura; abrir el
  // diario depende del permiso del diario, no del de la ficha.
  html[0]?.querySelectorAll?.(JOURNAL_TRIGGER_SELECTOR).forEach(book => { book.disabled = false; });
  html.find(JOURNAL_TRIGGER_SELECTOR)
    .off("click.mtrolJournal")
    .on("click.mtrolJournal", event => {
      event.preventDefault();
      if (event.shiftKey && game.user.isGM) void configureCharacterJournal(actor);
      else void openCharacterJournal(actor);
    });
}
