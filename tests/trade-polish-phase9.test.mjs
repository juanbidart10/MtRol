import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";

const cssUrl = new URL("../styles/ui/trade-dialog.css", import.meta.url);
const css = await readFile(cssUrl, "utf8");
const app = await readFile(new URL("../scripts/ui/trade-app.js", import.meta.url), "utf8");
const template = await readFile(new URL("../templates/apps/trade-app.html", import.meta.url), "utf8");

test("9-01 usa los materiales de la biblioteca visual, compartidos con la hoja", async () => { assert.match(app, /classes: \["mtrol", "mt-ui", "mtrol-trade-app"\]/); assert.match(css, /var\(--mt-texture-panel\)/); await access(new URL("../assets/ui/hoja/texturas", import.meta.url)); });
test("9-02 reutiliza marco de retrato existente", async () => { assert.match(css, /mt-frame-icon-circle\.svg/); await access(new URL("../assets/ui/hoja/marcos/mt-frame-icon-circle.svg", import.meta.url)); assert.match(template, /src="\{\{uiState\.ownImg\}\}"/); assert.match(template, /src="\{\{uiState\.otherImg\}\}"/); });
test("9-03 reutiliza el separador de la biblioteca", async () => { assert.match(template, /mt-divisor/); await access(new URL("../assets/ui/hoja/marcos/mt-divider-horizontal.svg", import.meta.url)); });
test("9-04 la tipografía sale de la variable de la hoja", () => { assert.match(css, /var\(--mt-fuente\)/); assert.doesNotMatch(css, /font-family:\s*["'A-Z]/); });
test("9-05 cards dan jerarquía a imagen, nombre, cantidad y tipo", () => { assert.match(template, /mtrol-trade-runtime__item/); assert.match(template, /<img src="\{\{img\}\}"/); assert.match(template, /×\{\{quantity\}\}/); });
test("9-06 confirmar y cancelar tienen jerarquías distintas", () => { assert.match(template, /class="mt-btn mt-dorado is-primary" data-action="confirm"/); assert.match(template, /class="mt-btn mt-borgona is-cancel" data-action="cancel"/); assert.match(css, /\.is-primary/); });
test("9-07 confirmación no depende sólo del color", () => { assert.equal((template.match(/fa-circle-check" aria-hidden="true"><\/i>Confirmada/g) ?? []).length, 2); assert.equal((template.match(/<\/i>Pendiente/g) ?? []).length, 2); });
test("9-08 EXECUTING posee feedback discreto y reduced-motion", () => { assert.match(css, /mtrol-trade-processing/); assert.match(css, /prefers-reduced-motion/); });
test("9-09 invalidación identifica la entrada problemática", () => { assert.match(template, /\{\{invalidReason\}\}/); assert.match(css, /\.is-invalid/); });
test("9-10 responsive conserva acciones principales", () => { assert.match(css, /@container \(max-width: 520px\)/); assert.match(css, /__actions button[\s\S]*flex:/); });
