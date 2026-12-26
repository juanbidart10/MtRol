// HUD Astrolabio · UAT Foundry 2026-12-25 (D3): el brillo decorativo de `.mtrol button::before`
// (styles/themes/mtrol-premium.css: inset 0 auto 0 -100%, width 100%) sale de la ranura porque las ranuras del
// Astrolabio usan overflow: visible, tapa la ranura anterior y se come la mitad de los clics. En las ranuras del
// Astrolabio el pseudo-elemento se anula y, en cualquier botón del Astrolabio, no recibe clics.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../styles/ui/action-hud-astrolabio.css", import.meta.url), "utf8");

test("UAT D3: el brillo de los botones no se dibuja en las ranuras del Astrolabio", () => {
  assert.match(css, /\.mtrol-astrolabio \.mtrol-astrolabio__slot \.mtrol-action-hud__slot-button::before\s*\{[^}]*content:\s*none/);
});

test("UAT D3: ningún pseudo-elemento ::before de un botón del Astrolabio intercepta clics", () => {
  assert.match(css, /\.mtrol-astrolabio button::before\s*\{[^}]*pointer-events:\s*none/);
});
