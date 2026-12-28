import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hojaRule, readHojaCss } from "./helpers/hoja-css.mjs";

test("todas las familias de cards de chat aumentan 15% desde la escala anterior", async () => {
  const css = await readFile(
    new URL("../styles/combat/combat-chat.css", import.meta.url),
    "utf8"
  );

  assert.match(
    css,
    /\.chat-message\s+:is\(\.mtrol-chat-card,\s*\.mtrol-roll-card,\s*\.mtrol-destiny-card\)\s*{[^}]*zoom:\s*\.575/s
  );
});

test("la pestaña activa permanece visible al actualizar la ficha", async () => {
  const [transitions, hoja] = await Promise.all([
    readFile(new URL("../styles/animations/transitions.css", import.meta.url), "utf8"),
    readHojaCss()
  ]);

  assert.match(hojaRule(hoja, ".mt-cuerpo>.tab.active"), /display:block/);
  assert.doesNotMatch(hoja, /\banimation(?:-name)?\s*:|@keyframes/);
  assert.doesNotMatch(transitions, /mtrolSectionEnter/);
});
