#!/usr/bin/env node
// Convierte los íconos SVG de la hoja en WebP sin pérdida al doble de su tamaño de diseño.
// Los SVG llevan ruido y desenfoques que el navegador recalcula en cada redibujo; la imagen ya resuelta se copia y listo.
// El SVG sigue siendo el original: al cambiar uno, volver a correr este archivo.
// Uso: node tools/visual/interfaces/iconos.mjs   (requiere Playwright con Chromium en la máquina)
import { createRequire } from "node:module";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const LIBRARY = new URL("../../../assets/ui/hoja/", import.meta.url);
const FOLDERS = ["atributos", "iconos", "inventario", "progresion", "recursos"];
const SCALE = 2;

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
const page = await browser.newPage();
let count = 0;
for (const folder of FOLDERS) {
  const directory = new URL(`${folder}/`, LIBRARY);
  for (const name of (await readdir(directory)).filter(file => file.endsWith(".svg"))) {
    const source = (await readFile(new URL(name, directory))).toString("base64");
    const data = await page.evaluate(async ([svg, scale]) => {
      const image = new Image();
      image.src = `data:image/svg+xml;base64,${svg}`;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.naturalWidth * scale, height: image.naturalHeight * scale });
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/webp", 1); // calidad 1: sin pérdida
    }, [source, SCALE]);
    if (!data.startsWith("data:image/webp")) throw new Error(`${folder}/${name}: el navegador no generó WebP`);
    await writeFile(new URL(name.replace(/\.svg$/, ".webp"), directory), Buffer.from(data.split(",")[1], "base64"));
    count += 1;
  }
}
await browser.close();
console.log(`${count} íconos en ${fileURLToPath(LIBRARY)}`);
