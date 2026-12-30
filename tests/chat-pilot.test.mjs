import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { enhanceMtrolChatRollCard } from "../scripts/ui/chat-roll-card-renderer.js";
import { decoratePanel } from "../scripts/ui/chat-pilot.js";

test("MT01 · no inspecciona contenido oculto ni crea arte para mensajes ciegos", () => {
  const root = { nodeType: 1, matches: () => true, querySelector() { assert.fail("lectura privada"); } };
  for (const flag of ["visible", "isContentVisible"]) {
    assert.equal(enhanceMtrolChatRollCard({ [flag]: false }, root, { documentRef: {} }), false);
  }
});

test("MT01 · oposición conserva el control al resolver, cancelar y volver a renderizar", () => {
  let waiting;
  const button = { disabled: true };
  const heading = { setAttribute(k, v) { this[k] = v; } };
  const panel = { dataset: {}, button, classList: { toggle(k, active) { waiting = active; } },
    querySelector: s => s === "h2" ? heading : null };
  const content = { querySelector: s => s === ".mtrol-chat-card" ? panel : null };
  for (const state of ["Esperando respuesta","Resolviendo oposición","Cancelada","Resuelta","Requiere revisión del GM"]) {
    heading.textContent = "OPOSICIÓN · " + state;
    assert.equal(decoratePanel(content, { presentationType:"opposition-resolution" }), true);
    assert.equal(waiting, /^(Esperando|Resolviendo)/.test(state));
    assert.equal(heading.role, "status");
    assert.equal(panel.button, button);
    assert.equal(button.disabled, true);
  }
});

test("MT01 · comercio requiere flag propio y no copia ofertas", () => {
  const panel = { dataset: {}, textContent: "Intercambio completado" };
  const content = { querySelector: () => panel };
  assert.equal(decoratePanel(content, {}), false);
  assert.equal(decoratePanel(content, { trade:{ sessionId:"trade-test" } }), true);
  assert.equal(panel.dataset.mt01, "trade");
  assert.equal(panel.textContent, "Intercambio completado");
});

test("MT01 · los recursos locales usados existen y son WebP", async () => {
  const file = new URL("../styles/combat/mt-cards-01.css", import.meta.url);
  const css = await readFile(file,"utf8");
  const urls = [...css.matchAll(/url\("([^"]+)"\)/g)].map(match => match[1]);
  assert.ok(urls.length > 10);
  for (const path of new Set(urls)) {
    const bytes = await readFile(new URL(path, file));
    assert.equal(bytes.toString("ascii",8,12),"WEBP",path);
  }
  assert.match(css,/prefers-reduced-motion:no-preference/);
});

test("MT01 · arte público de habilidad, sin rutas privadas ni atributos inyectados", async () => {
  const { skillArtMarkup } = await import("../scripts/ui/skill-art.js");
  const prefix = "systems/mtrol/assets/skills/banners/";
  const markup = img => skillArtMarkup({ type: "competencia", img });
  assert.match(markup(prefix + "orbe-aumentado.png"), /mt01-skill-image/);
  for (const path of ["worlds/privado.png", "https://example.org/image.png", prefix + "../oculto.png",
    prefix + 'a" onerror="x.png', undefined]) assert.equal(markup(path), "");
  assert.equal(skillArtMarkup({ type: "personaje", img: prefix + "actor.png" }), "");
});
