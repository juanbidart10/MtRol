import test from "node:test";
import assert from "node:assert/strict";
import { access, readdir, readFile } from "node:fs/promises";
import { hojaRule, readHojaCss } from "./helpers/hoja-css.mjs";

const ROOT = new URL("../", import.meta.url);
const LIBRARY = new URL("assets/ui/hoja/", ROOT);
const FOLDERS = ["atributos", "iconos", "inventario", "progresion", "recursos"];

async function sources(directory, extension) {
  const names = await readdir(new URL(directory, ROOT), { recursive: true });
  return Promise.all(names.filter(name => name.endsWith(extension))
    .map(async name => [`${directory}${name}`, await readFile(new URL(`${directory}${name}`, ROOT), "utf8")]));
}

test("cada ícono SVG de la hoja tiene su imagen WebP ya resuelta", async () => {
  for (const folder of FOLDERS) {
    for (const name of (await readdir(new URL(`${folder}/`, LIBRARY))).filter(file => file.endsWith(".svg"))) {
      await access(new URL(`${folder}/${name.replace(/\.svg$/, ".webp")}`, LIBRARY));
    }
  }
});

test("ninguna interfaz dibuja los SVG con ruido y desenfoque, que se recalculan en cada redibujo", async () => {
  const files = [...await sources("templates/", ".html"), ...await sources("styles/", ".css"), ...await sources("scripts/", ".js")];
  const direct = new RegExp(`(${FOLDERS.join("|")})/mt-[^"'\`) ]*\\.svg`);
  assert.deepEqual(files.filter(([, text]) => direct.test(text)).map(([name]) => name), []);
  const model = files.find(([name]) => name.endsWith("personaje-sheet-view-model.js"))[1];
  assert.match(model, /MTROL_PROGRESSION_ICON_PATH\}\$\{visual\.drawing\}\.webp/);
});

test("la ventana y las pestañas se mueven como capas, sin redibujar la hoja", async () => {
  const css = await readHojaCss();
  assert.match(css, /&\.window-app\{transform:translateZ\(0\)\}/);
  assert.match(hojaRule(css, ".mt-cuerpo>.tab"), /will-change:scroll-position/);
});
