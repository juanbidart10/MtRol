// Configurador del Astrolabio (HUD-CONFIG-02): comportamiento del panel. Todo lo que se guarda pasa por el
// controlador del HUD, con la misma persistencia de siempre. Lo que se elige acá (búsqueda, categoría, ranura destino,
// desplazamiento) vive sólo mientras el panel está abierto y sobrevive a los rerender del HUD.
import { hudFormat, hudLocalize } from "./action-hud-i18n.js";
import { chooseTargetSlot, matchesLibraryFilter } from "./action-hud-library-filter.js";
import { bindMtTooltip } from "../library/mt-tooltip.js";

const initialState = () => ({ query: "", category: "all", state: "all", target: null, editingBank: null, scroll: 0, notice: null });

export function createActionHudConfigurator({ controller, tooltip } = {}) {
  let view = initialState();
  let root = null;
  let focusDrag = null;

  const activeBank = () => controller.getConfig().activeBank;
  const keyOf = index => controller.slotKeyPlate(index) || String(index + 1);
  const panel = () => root?.querySelector(".mtrol-action-hud__config") ?? null;

  const findCard = drag => [...panel()?.querySelectorAll("[data-library-entry]") ?? []]
    .find(card => card.dataset.hudDrag === drag && !card.hidden) ?? null;

  // ---------- Aviso con confirmación, dentro del panel ----------
  function setNotice(notice) {
    view.notice = notice;
    if (notice) tooltip.hide();
    syncNotice();
    if (notice) panel()?.querySelector(notice.confirm ? "[data-config-confirm]" : "[data-config-dismiss]")?.focus();
  }

  function syncNotice() {
    const box = panel()?.querySelector("[data-config-notice]");
    if (!box) return;
    const { notice } = view;
    box.hidden = !notice;
    if (!notice) return;
    box.querySelector("[data-config-notice-text]").textContent = notice.text;
    const confirm = box.querySelector("[data-config-confirm]");
    confirm.hidden = !notice.confirm;
    confirm.querySelector("span").textContent = notice.confirmLabel ?? "";
    confirm.setAttribute("aria-label", notice.confirmLabel ?? "");
    const dismissLabel = hudLocalize(notice.confirm ? "MTROL.ActionHud.UI.Cancel" : "MTROL.ActionHud.UI.Understood");
    const dismissButton = box.querySelector("[data-config-dismiss]");
    dismissButton.textContent = dismissLabel;
    dismissButton.setAttribute("aria-label", dismissLabel);
  }

  // ---------- Asignar ----------
  /** Suelta una acción en una ranura. Si taparía otra, pregunta antes; entre ranuras se intercambian. */
  async function drop(index, rawText) {
    const bank = activeBank();
    const plan = controller.planDrop(bank, index, rawText);
    if (plan.kind === "same") { setNotice(null); return false; }
    if (plan.kind !== "occupied") {
      view.notice = null;
      view.target = null;
      return controller.assignFromDrop(bank, index, rawText);
    }
    setNotice({
      text: hudFormat("MTROL.ActionHud.UI.ConfirmReplace", { key: keyOf(index), current: plan.currentName, next: plan.nextName }),
      confirmLabel: hudLocalize("MTROL.ActionHud.UI.Replace"),
      confirm: () => {
        // Si la ranura cambió desde la pregunta (otra ventana del mismo usuario), se vuelve a evaluar.
        const now = activeBank() === bank ? controller.planDrop(bank, index, rawText) : { kind: "invalid" };
        if (now.kind === "occupied" && now.currentKey !== plan.currentKey) return drop(index, rawText);
        view.notice = null;
        view.target = null;
        syncNotice();
        return now.kind === "invalid" ? false : controller.assignFromDrop(bank, index, rawText);
      }
    });
    return false;
  }

  function add(rawText) {
    const bank = activeBank();
    const config = controller.getConfig();
    const index = chooseTargetSlot(config.banks[bank].slots, view.target);
    if (index === null) {
      const label = controller.buildContext().banks[bank].label;
      setNotice({ text: hudFormat("MTROL.ActionHud.UI.BankFull", { label }) });
      return Promise.resolve(false);
    }
    return drop(index, rawText);
  }

  function askClearBank() {
    const bank = activeBank();
    const { label, occupied } = controller.buildContext().banks[bank];
    if (!occupied) return;
    setNotice({
      text: hudFormat("MTROL.ActionHud.UI.ConfirmClear", { label, count: occupied }),
      confirmLabel: hudLocalize("MTROL.ActionHud.UI.Clear"),
      confirm: () => {
        view.notice = null;
        view.target = null;
        syncNotice();
        return controller.clearBank(bank);
      }
    });
  }

  // ---------- Vista: se aplica sobre el DOM sin volver a dibujar el HUD ----------
  function syncLibrary() {
    const box = panel();
    if (!box) return;
    let visible = 0;
    for (const card of box.querySelectorAll("[data-library-entry]")) {
      const show = matchesLibraryFilter({
        category: card.dataset.category, searchText: card.dataset.search, assigned: card.dataset.assigned === "true"
      }, view);
      card.hidden = !show;
      if (show) visible += 1;
    }
    box.querySelector("[data-library-empty]").hidden = visible > 0;
    for (const button of box.querySelectorAll("[data-library-category]")) {
      button.setAttribute("aria-pressed", String(button.dataset.libraryCategory === view.category));
    }
  }

  function syncTarget() {
    for (const slot of panel()?.querySelectorAll("[data-slot-index]") ?? []) {
      const selected = Number(slot.dataset.slotIndex) === view.target;
      slot.classList.toggle("is-selected", selected);
      slot.querySelector("[data-pick-slot]")?.setAttribute("aria-pressed", String(selected));
    }
  }

  function syncBankEditor(focus = false) {
    for (const editor of panel()?.querySelectorAll("[data-bank-editor]") ?? []) {
      const editing = Number(editor.dataset.bankEditor) === view.editingBank;
      editor.hidden = !editing;
      const button = panel().querySelector(`[data-edit-bank="${editor.dataset.bankEditor}"]`);
      button?.setAttribute("aria-expanded", String(editing));
      if (editing && focus) editor.querySelector("input")?.select();
      else if (!editing && focus && editor.contains(editor.ownerDocument.activeElement)) button?.focus();
    }
  }

  function bind(nextRoot) {
    root = nextRoot;
    const box = panel();
    if (!box) { view = initialState(); return; }

    const search = box.querySelector("[data-library-search]");
    search.value = view.query;
    search.addEventListener("input", () => { view.query = search.value; syncLibrary(); });
    const state = box.querySelector("[data-library-state]");
    state.value = view.state;
    state.addEventListener("change", () => { view.state = state.value; syncLibrary(); });
    for (const button of box.querySelectorAll("[data-library-category]")) {
      button.addEventListener("click", () => { view.category = button.dataset.libraryCategory; syncLibrary(); list.scrollTop = 0; });
    }

    const list = box.querySelector("[data-library-list]");
    for (const card of box.querySelectorAll("[data-library-entry]")) {
      const { descriptor } = JSON.parse(card.dataset.hudDrag);
      bindMtTooltip(tooltip, card, descriptor, () => findCard(card.dataset.hudDrag), { allowed: () => !isAsking() });
      card.querySelector("[data-library-add]")?.addEventListener("click", event => {
        // Con teclado, el foco vuelve a la misma acción cuando el HUD se redibuja.
        if (event.detail === 0) focusDrag = card.dataset.hudDrag;
        void add(card.dataset.hudDrag);
      });
    }

    for (const slot of box.querySelectorAll("[data-slot-index]")) {
      const index = Number(slot.dataset.slotIndex);
      slot.querySelector("[data-pick-slot]").addEventListener("click", () => {
        view.target = view.target === index ? null : index;
        syncTarget();
      });
      slot.addEventListener("keydown", event => {
        if (event.key !== "Delete" || slot.dataset.empty === "true") return;
        event.preventDefault();
        event.stopPropagation();
        void controller.clearSlot(activeBank(), index);
      });
    }

    for (const button of box.querySelectorAll("[data-edit-bank]")) {
      button.addEventListener("click", () => {
        const bank = Number(button.dataset.editBank);
        view.editingBank = view.editingBank === bank ? null : bank;
        syncBankEditor(true);
      });
    }
    for (const input of box.querySelectorAll("[data-bank-label]")) {
      input.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.stopPropagation();
        event.preventDefault();
        if (event.key === "Escape") input.value = input.defaultValue;
        view.editingBank = null;
        input.blur();
        syncBankEditor(true);
      });
    }
    box.querySelector("[data-clear-bank]").addEventListener("click", askClearBank);
    box.querySelector("[data-config-confirm]").addEventListener("click", () => void view.notice?.confirm?.());
    box.querySelector("[data-config-dismiss]").addEventListener("click", () => setNotice(null));

    syncLibrary();
    syncTarget();
    syncBankEditor();
    syncNotice();
    list.scrollTop = view.scroll;
    if (focusDrag !== null && !view.notice) {
      const card = findCard(focusDrag);
      focusDrag = null;
      card?.focus();
    }
    list.addEventListener("scroll", () => { view.scroll = list.scrollTop; tooltip.hide(); }, { passive: true });
  }

  /** Cambiar de banco descarta el destino y la pregunta pendiente: se referían al banco anterior. */
  function forgetBank() {
    view.target = null;
    view.notice = null;
  }

  /** Hay un aviso o una pregunta a la vista: ningún tooltip debe taparlo. */
  function isAsking() {
    return Boolean(view.notice);
  }

  /** Escape cierra primero la pregunta abierta. Devuelve true si la consumió. */
  function dismiss() {
    if (!view.notice) return false;
    setNotice(null);
    return true;
  }

  return Object.freeze({ bind, drop, add, dismiss, forgetBank, isAsking, getView: () => ({ ...view }) });
}
