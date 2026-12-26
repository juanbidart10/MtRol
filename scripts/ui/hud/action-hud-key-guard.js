// MT Action HUD (HUD-01 R4): protección contra activaciones accidentales al escribir.
// Funciones puras (duck typing sobre elementos DOM), testeables sin Foundry ni navegador.
// Defensa en profundidad: el núcleo de Foundry ya trata como "con foco" input/select/textarea,
// contenteditable y data-keyboard-focus (KeyboardManager#hasFocus); el HUD lo vuelve a comprobar
// y además cubre editores ProseMirror y el elemento activo del documento.

const TYPING_TAGS = Object.freeze(new Set(["INPUT", "TEXTAREA", "SELECT"]));
// Contenedores de edición: editor ProseMirror abierto (diarios, chat de v14) y contenteditable.
const TYPING_CONTAINER_SELECTOR = '.ProseMirror, prose-mirror, [contenteditable]:not([contenteditable="false"])';

function isElementLike(value) {
  return Boolean(value) && typeof value === "object" && typeof value.tagName === "string";
}

function isKeyboardFocusFlag(dataset) {
  const flag = dataset?.keyboardFocus;
  return flag === "true" || flag === "";
}

// R5 (QA Codex HUD-01 P1): un FORM enfocado, cualquier control asociado a un formulario (propiedad
// `form`, p. ej. BUTTON con atributo form=) o cualquier descendiente de un FORM también es contexto de
// edición/navegación de formulario. El HUD es un <section> sin formulario, así que sus controles no
// quedan afectados.
function isFormContext(element) {
  if (element.tagName.toUpperCase() === "FORM") return true;
  if (isElementLike(element.form)) return true;
  try {
    return Boolean(element.closest?.("form"));
  } catch {
    return false;
  }
}

// ¿El elemento acepta texto del teclado o pertenece a un formulario? (input, textarea, select,
// contenteditable, ProseMirror, data-keyboard-focus, FORM y sus controles, o cualquier descendiente
// de un contenedor editable o de un formulario).
export function isHudTypingTarget(element) {
  if (!isElementLike(element)) return false;
  if (TYPING_TAGS.has(element.tagName.toUpperCase())) return true;
  if (element.isContentEditable === true) return true;
  if (isKeyboardFocusFlag(element.dataset)) return true;
  if (isFormContext(element)) return true;
  try {
    return Boolean(element.closest?.(TYPING_CONTAINER_SELECTOR));
  } catch {
    return false;
  }
}

// ¿El contexto de teclado (KeyboardEventContext de Foundry) ocurre mientras se escribe?
// Mira el target del evento y, si se pasa, el elemento activo del documento.
export function isHudTypingContext(context, { activeElement = null } = {}) {
  return isHudTypingTarget(context?.event?.target) || isHudTypingTarget(activeElement);
}

// ¿Es una repetición automática por mantener la tecla? (context.repeat o event.repeat).
export function isHudKeyRepeat(context) {
  return context?.repeat === true || context?.event?.repeat === true;
}
