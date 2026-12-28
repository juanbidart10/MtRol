// Biblioteca visual: tooltip compartido. No conoce habilidades ni objetos: cada interfaz aporta `describe` (lee los
// datos) y `render` (arma el HTML). Acá vive lo común: abrir, cerrar, repintar, ubicar y mostrar el detalle con Shift.
const ESCAPES = Object.freeze({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" });

export function escapeMtHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ESCAPES[character]);
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * Lugar del tooltip en pantalla. Prefiere arriba del elemento, después abajo; si no entra en ninguno, al costado.
 * Siempre queda entero dentro de la ventana. `arrow` es la posición horizontal de la flecha dentro del tooltip.
 */
export function computeTooltipPlacement({ anchor, size, viewport, gap = 18, margin = 8 }) {
  const center = anchor.left + anchor.width / 2;
  const left = clamp(center - size.width / 2, margin, viewport.width - size.width - margin);
  const arrow = clamp(center - left, 20, size.width - 20);
  const above = anchor.top - gap - size.height;
  if (above >= margin) return { side: "top", left, top: above, arrow };
  const below = anchor.top + anchor.height + gap;
  if (below + size.height <= viewport.height - margin) return { side: "bottom", left, top: below, arrow };
  const right = anchor.left + anchor.width + gap;
  const top = clamp(anchor.top + anchor.height / 2 - size.height / 2, margin, viewport.height - size.height - margin);
  if (right + size.width <= viewport.width - margin) return { side: "right", left: right, top, arrow };
  const before = anchor.left - gap - size.width;
  if (before >= margin) return { side: "left", left: before, top, arrow };
  return { side: "none", left, top, arrow };
}

function viewportSize() {
  return { width: globalThis.window?.innerWidth ?? 1280, height: globalThis.window?.innerHeight ?? 800 };
}

/**
 * Estado del tooltip abierto, independiente del DOM: tras cada render se reengancha el elemento nuevo y, si había
 * algo abierto, se vuelve a pintar con datos frescos. Solo lectura.
 * `anchor` puede ser un elemento o una función que lo busque (sobrevive al reemplazo del DOM).
 * Shift sólo cambia la vista: no consume la tecla ni toca el clic. Sus oyentes existen mientras el tooltip está abierto.
 */
export function createMtTooltipPresenter({ describe, render, keyTarget = () => globalThis.window } = {}) {
  let element = null;
  let open = null;
  let anchor = null;
  let expanded = false;
  let listening = null;
  let observer = null;

  const resolveAnchor = () => (typeof anchor === "function" ? anchor() : anchor) ?? null;

  function setExpanded(next) {
    if (expanded === next) return;
    expanded = next;
    if (open !== null) paint();
  }
  const onKeyDown = event => { if (event.key === "Shift") setExpanded(true); };
  const onKeyUp = event => { if (event.key === "Shift") setExpanded(false); };
  const onBlur = () => setExpanded(false);

  function listen() {
    if (listening) return;
    listening = keyTarget() ?? null;
    listening?.addEventListener?.("keydown", onKeyDown, true);
    listening?.addEventListener?.("keyup", onKeyUp, true);
    listening?.addEventListener?.("blur", onBlur);
    // La tipografía o la imagen pueden terminar de cargar con el tooltip abierto y cambiarle el alto.
    if (globalThis.ResizeObserver && element?.isConnected) {
      observer = new globalThis.ResizeObserver(() => { if (open !== null) place(); });
      observer.observe(element);
    }
  }
  function unlisten() {
    observer?.disconnect();
    observer = null;
    listening?.removeEventListener?.("keydown", onKeyDown, true);
    listening?.removeEventListener?.("keyup", onKeyUp, true);
    listening?.removeEventListener?.("blur", onBlur);
    listening = null;
    expanded = false;
  }

  function conceal() {
    if (!element) return;
    element.hidden = true;
    if (element.matches?.(":popover-open")) element.hidePopover();
  }

  function place() {
    const target = resolveAnchor();
    const rect = target?.getBoundingClientRect?.();
    const own = element.getBoundingClientRect?.();
    if (!rect || !own) return;
    const position = computeTooltipPlacement({ anchor: rect, size: own, viewport: viewportSize() });
    element.dataset.side = position.side;
    element.style.setProperty("--mt-tooltip-x", `${Math.round(position.left)}px`);
    element.style.setProperty("--mt-tooltip-y", `${Math.round(position.top)}px`);
    element.style.setProperty("--mt-tooltip-flecha", `${Math.round(position.arrow)}px`);
  }

  function paint() {
    if (!element) return;
    const html = open === null ? "" : render(describe?.(open) ?? null, { expanded });
    element.innerHTML = html;
    if (!html) { conceal(); return; }
    if (element.dataset) element.dataset.view = expanded ? "expanded" : "compact";
    element.hidden = false;
    if (element.isConnected && element.showPopover && !element.matches(":popover-open")) element.showPopover();
    place();
  }

  function hide() {
    open = null;
    anchor = null;
    unlisten();
    conceal();
  }

  return Object.freeze({
    attach(next) {
      if (observer && next !== element) {
        observer.disconnect();
        if (next) observer.observe(next);
      }
      element = next ?? null;
      if (open !== null) paint();
    },
    show(key, nextAnchor = null, { shiftKey = false } = {}) {
      if (key === null || key === undefined || Number.isNaN(key)) { hide(); return; }
      open = key;
      anchor = nextAnchor;
      expanded = shiftKey === true;
      listen();
      paint();
    },
    hide,
    refresh() {
      if (open !== null) paint();
    },
    isExpanded: () => expanded,
    openKey: () => open
  });
}

/**
 * Engancha el tooltip a un elemento, igual con mouse y con foco de teclado. Al arrastrar o activar se cierra, para no
 * tapar lo que la acción abra. Si después el contenido se mueve bajo un mouse quieto, no vuelve a aparecer.
 * `allowed` permite a la interfaz no mostrarlo por un rato (por ejemplo, mientras hace una pregunta).
 */
let activatedAt = null;
export function bindMtTooltip(presenter, target, key, anchor = target, { allowed = () => true } = {}) {
  const show = event => { if (allowed()) presenter.show(key, anchor, { shiftKey: event.shiftKey === true }); };
  const hide = () => presenter.hide();
  target.addEventListener("pointerenter", event => {
    if (activatedAt && event.clientX === activatedAt.x && event.clientY === activatedAt.y) return;
    activatedAt = null;
    show(event);
  });
  target.addEventListener("click", event => {
    // Con el teclado no hay posición de mouse que recordar.
    if (event.detail > 0) activatedAt = { x: event.clientX, y: event.clientY };
    hide();
  });
  target.addEventListener("pointerleave", hide);
  target.addEventListener("focusin", show);
  target.addEventListener("focusout", hide);
  target.addEventListener("dragstart", hide);
}

/** Marco común de cualquier tooltip: cabecera con imagen, nombre y tipo; adentro, lo que arme cada adaptador. */
export function renderMtTooltipCard({ name, img, subtitle = "", body = "", expanded = false, attributes = "", className = "", hint = true, detailLabel = "Ver desglose" }) {
  return `
  <div class="mt-escala mt-marco mt-tooltip__ficha ${className}" role="group" aria-label="${escapeMtHtml(name)}"${attributes}>
    <header class="mt-tooltip__cabeza">
      <img src="${escapeMtHtml(img)}" alt="" />
      <div>
        <strong>${escapeMtHtml(name)}</strong>
        <span>${escapeMtHtml(subtitle)}</span>
      </div>
    </header>
    <div class="mt-divisor" aria-hidden="true"></div>${body}${hint && !expanded ? `
    <footer class="mt-tooltip__pie"><kbd class="mt-tecla">Shift</kbd> ${escapeMtHtml(detailLabel)}</footer>` : ""}
    <i class="mt-tooltip__flecha" aria-hidden="true"></i>
  </div>`;
}

/** Renglón compacto: dibujo de la biblioteca (`img`) o de la fuente de íconos (`icon`) y texto. */
export function renderMtTooltipFacts(facts) {
  if (!facts.length) return "";
  return `
    <ul class="mt-tooltip__datos" role="list">${facts.map(fact => `
      <li data-fact="${escapeMtHtml(fact.id)}">${fact.img ? `<img src="${escapeMtHtml(fact.img)}" alt="" />` : `<i class="fas ${escapeMtHtml(fact.icon)}" aria-hidden="true"></i>`}<span${fact.tone ? ` class="${escapeMtHtml(fact.tone)}"` : ""}>${escapeMtHtml(fact.text)}</span></li>`).join("")}
    </ul>`;
}

export function renderMtTooltipAlert(message) {
  return message ? `
    <div class="mt-aviso is-alerta" data-alert><i class="fas fa-triangle-exclamation" aria-hidden="true"></i><span>${escapeMtHtml(message)}</span></div>` : "";
}
