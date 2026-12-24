// FORGE-01 V1b — Refresco de la Forja sin reconstruir el formulario.
//
// Copia a la ventana lo que cambió en una versión recién generada. Reemplazar
// los controles perdería el foco, el cursor o el clic que se está haciendo.
const ATTRIBUTES = Object.freeze(["disabled", "title", "placeholder"]);

function copyAttributes(current, next) {
  for (const name of ATTRIBUTES) {
    if (next.hasAttribute(name)) current.setAttribute(name, next.getAttribute(name));
    else current.removeAttribute(name);
  }
}

function replaceContent(current, next) {
  if (current && next && current.innerHTML !== next.innerHTML) current.innerHTML = next.innerHTML;
}

function syncControl(current, next, focused) {
  copyAttributes(current, next);
  if (current.type === "checkbox") {
    current.checked = next.checked;
    return;
  }
  if (current.tagName === "SELECT" && current.innerHTML !== next.innerHTML) current.innerHTML = next.innerHTML;
  if (!focused && current.value !== next.value) current.value = next.value;
}

export function syncCompetenceForgeForm(form, next) {
  const focused = form.ownerDocument.activeElement;
  for (const control of next.querySelectorAll("[name]")) {
    const current = form.elements.namedItem(control.name);
    if (current) syncControl(current, control, current === focused && current.tagName !== "SELECT");
  }
  for (const button of next.querySelectorAll("button[data-action]")) {
    const current = form.querySelector(`button[data-action="${button.dataset.action}"]`);
    if (current) copyAttributes(current, button);
  }
  form.querySelector(".mtrol-forja-icon img").src = next.querySelector(".mtrol-forja-icon img").getAttribute("src");

  for (const section of next.querySelectorAll("[data-forge-section]")) {
    const current = form.querySelector(`[data-forge-section="${section.dataset.forgeSection}"] .mtrol-forja-fields`);
    for (const note of current.querySelectorAll(":scope > .mtrol-forja-note")) note.remove();
    current.prepend(...section.querySelectorAll(".mtrol-forja-note"));
    syncHelp(current, section);
  }
  const preview = form.querySelector(".mtrol-forja-preview"), nextPreview = next.querySelector(".mtrol-forja-preview");
  for (const [index, block] of [...nextPreview.children].entries()) {
    const current = preview.children[index];
    current.className = block.className;
    if (block.hasAttribute("title")) current.title = block.title;
    replaceContent(current, block);
  }
}

function syncHelp(current, section) {
  const fields = [...current.querySelectorAll(".mtrol-forja-field")];
  for (const [index, field] of [...section.querySelectorAll(".mtrol-forja-field")].entries()) {
    const help = field.querySelector(":scope > small"), previous = fields[index].querySelector(":scope > small");
    if (help && previous) replaceContent(previous, help);
    else if (help) fields[index].append(help);
    else previous?.remove();
  }
}
