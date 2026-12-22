// HUD Astrolabio · Fase 1 · T1 (paquete/arte) + guardrail de pureza de los módulos de Fase 1.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/hud-astrolabio/sha256sums.json"), "utf8"));
const RUNTIME_DIR = join(ROOT, FIXTURE.runtimePath);
const MODULE_DIR = join(ROOT, "scripts/ui/hud/astrolabio");
const sha256 = buffer => createHash("sha256").update(buffer).digest("hex");

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

test("T1 · el fixture embebe exactamente las 37 entradas arte/ de SHA256SUMS", () => {
  assert.equal(Object.keys(FIXTURE.arte).length, 37);
  for (const hash of Object.values(FIXTURE.arte)) assert.match(hash, /^[0-9a-f]{64}$/);
});

test("T1 · los 37 assets runtime existen y son byte a byte los del paquete (SHA-256)", () => {
  assert.ok(existsSync(RUNTIME_DIR), `falta ${FIXTURE.runtimePath}`);
  const files = readdirSync(RUNTIME_DIR).sort();
  assert.deepEqual(files, Object.keys(FIXTURE.arte).sort());
  assert.equal(files.length, 37);
  for (const name of files) {
    assert.equal(sha256(readFileSync(join(RUNTIME_DIR, name))), FIXTURE.arte[name], `SHA-256 distinto: ${name}`);
  }
});

test("T1 · la ruta runtime no contiene referencias, capturas, HTML, documentos ni ZIP", () => {
  assert.ok(existsSync(RUNTIME_DIR));
  for (const file of walk(RUNTIME_DIR)) {
    const ext = extname(file).toLowerCase();
    assert.ok([".webp", ".svg"].includes(ext), `archivo no runtime en ${FIXTURE.runtimePath}: ${file}`);
    assert.doesNotMatch(file, /referencia|MT-HUD-Interactivo|SHA256SUMS|\.md$|\.zip$|\.png$|\.html?$/i);
  }
  // AST-INT-01 (Dirección 21/12): el paquete de diseño PUEDE estar versionado en docs/; lo que se exige es aislamiento
  // real (ningún archivo de diseño dentro de la ruta runtime ni referenciado por el runtime/manifiesto). Ver tests abajo.
  assert.ok(!RUNTIME_DIR.startsWith(join(ROOT, "docs")), "la ruta runtime no puede estar bajo docs/");
});

// ── AST-INT-01 · aislamiento runtime ↔ paquete de diseño ─────────────────────────────────────────────────────
// Patrones del paquete de diseño que nunca pueden aparecer referenciados desde runtime ni manifiesto.
const DESIGN_LEAK_PATTERN = /docs\/design\/hud-astrolabio|referencia\/|MT-HUD-Interactivo|MT-HUD-MASTER\.zip|SHA256SUMS|PLAN-INTEGRACION|BRIEF-CODEX/;
const RUNTIME_ROOTS = ["scripts", "templates", "styles", "lang"];

/** Devuelve [{file, match}] para cada archivo cuyo contenido referencia el paquete de diseño. Pura sobre el mapa recibido. */
function findDesignPackageLeaks(files) {
  const leaks = [];
  for (const [file, source] of Object.entries(files)) {
    const match = DESIGN_LEAK_PATTERN.exec(source);
    if (match) leaks.push({ file, match: match[0] });
  }
  return leaks;
}

function manifestPaths(manifest) {
  return [
    ...(manifest.esmodules ?? []), ...(manifest.scripts ?? []), ...(manifest.styles ?? []),
    ...(manifest.languages ?? []).map(entry => entry.path), ...(manifest.packs ?? []).map(entry => entry.path)
  ].filter(Boolean);
}

test("AST-INT-01 · regresión: una referencia prohibida deliberada se detecta (el chequeo no es trivial)", () => {
  const leaks = findDesignPackageLeaks({
    "templates/apps/fake.html": '<img src="systems/mtrol/docs/design/hud-astrolabio/referencia/carmesi-combate.png">',
    "styles/fake.css": ".x { background: url(../referencia/a.png); }",
    "scripts/fake.js": 'import x from "../../MT-HUD-Interactivo.html";',
    "scripts/clean.js": 'const p = "systems/mtrol/assets/ui/hud/astrolabio/medallon-mt.webp";'
  });
  assert.deepEqual(leaks.map(leak => leak.file).sort(), ["scripts/fake.js", "styles/fake.css", "templates/apps/fake.html"]);
  const manifest = { esmodules: ["docs/design/hud-astrolabio/x.js"], styles: ["styles/mtrol.css"] };
  assert.ok(manifestPaths(manifest).some(path => path.startsWith("docs/")), "el chequeo de manifiesto detecta rutas bajo docs/");
});

test("AST-INT-01 · runtime (scripts/templates/styles/lang) y system.json no referencian el paquete de diseño", () => {
  const files = {};
  for (const dir of RUNTIME_ROOTS.map(name => join(ROOT, name)).filter(existsSync)) {
    for (const file of walk(dir)) files[file.slice(ROOT.length)] = readFileSync(file, "utf8");
  }
  files["system.json"] = readFileSync(join(ROOT, "system.json"), "utf8");
  assert.ok(Object.keys(files).length > 50, "el recorrido cubre el runtime real");
  assert.deepEqual(findDesignPackageLeaks(files), []);
});

test("AST-INT-01 · el manifiesto solo declara rutas runtime existentes, ninguna bajo docs/ ni del paquete de diseño", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "system.json"), "utf8"));
  const paths = manifestPaths(manifest);
  assert.ok(paths.length >= 3);
  for (const path of paths) {
    assert.doesNotMatch(path, /^docs\/|^tests\/|^tools\/|\.zip$/i, path);
    assert.doesNotMatch(path, DESIGN_LEAK_PATTERN, path);
    assert.ok(existsSync(join(ROOT, path)), `ruta del manifiesto inexistente: ${path}`);
  }
});

test("AST-INT-01 · si el paquete de diseño está versionado, su arte/ coincide byte a byte con la copia runtime y no hay copias de referencias en runtime", () => {
  const designDir = join(ROOT, "docs/design/hud-astrolabio");
  const runtimeNames = readdirSync(RUNTIME_DIR);
  for (const name of runtimeNames) assert.doesNotMatch(name, /\.png$|\.html?$|\.md$|\.zip$/i, name);
  if (!existsSync(designDir)) return; // rama sin paquete versionado: las garantías de arriba ya aplican.
  const arteDir = join(designDir, "arte");
  assert.ok(existsSync(arteDir), "paquete versionado sin arte/");
  assert.deepEqual(readdirSync(arteDir).sort(), runtimeNames.sort(), "arte/ y runtime difieren en contenido");
  for (const name of runtimeNames) {
    assert.equal(sha256(readFileSync(join(arteDir, name))), sha256(readFileSync(join(RUNTIME_DIR, name))), name);
  }
  const referencias = existsSync(join(designDir, "referencia")) ? readdirSync(join(designDir, "referencia")) : [];
  for (const name of referencias) assert.equal(runtimeNames.includes(name), false, `referencia copiada a runtime: ${name}`);
});

test("T1 · scripts/, templates/, styles/ y system.json no referencian el paquete de diseño", () => {
  const roots = ["scripts", "templates", "styles"].map(dir => join(ROOT, dir)).filter(existsSync);
  const files = roots.flatMap(dir => walk(dir)).concat(join(ROOT, "system.json"));
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /docs\/design\/hud-astrolabio|referencia\/|MT-HUD-Interactivo|MT-HUD-MASTER\.zip/, file);
  }
});

test("T1 · geometria.json del fixture coincide con su SHA-256 del paquete", () => {
  const bytes = readFileSync(join(ROOT, "tests/fixtures/hud-astrolabio/geometria.json"));
  assert.equal(sha256(bytes), FIXTURE.geometriaJson);
});

test("Fase 1 · los módulos del Astrolabio son puros (sin globals de Foundry, DOM ni estado module-level)", () => {
  assert.ok(existsSync(MODULE_DIR), "falta scripts/ui/hud/astrolabio/");
  const files = readdirSync(MODULE_DIR).filter(name => name.endsWith(".js"));
  assert.ok(files.length >= 5);
  for (const name of files) {
    const source = readFileSync(join(MODULE_DIR, name), "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /\b(?:game|ui|canvas|foundry|Hooks|CONFIG|document|window|globalThis)\s*[.[]/, `${name}: global de Foundry/DOM`);
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|DOMParser|fetch\s*\(/, `${name}: DOM/IO`);
    assert.doesNotMatch(code, /\bnew\s+(?:Set|Map|WeakMap)\s*\(/, `${name}: colección module-level`);
    assert.doesNotMatch(code, /\bconsole\.|Math\.random|Date\.now/, `${name}: efecto/no determinismo`);
    for (const match of code.matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
      assert.match(match[1], /^\.\/astrolabio-[a-z-]+\.js$/, `${name}: import fuera del módulo puro (${match[1]})`);
    }
  }
});

test("AST-F1-01 · las pruebas del Astrolabio convierten file URL con fileURLToPath (sin .pathname, roto en Windows)", () => {
  const testsDir = fileURLToPath(new URL(".", import.meta.url));
  for (const name of readdirSync(testsDir).filter(file => /^hud-astrolabio-.*\.test\.mjs$/.test(file))) {
    const code = readFileSync(join(testsDir, name), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/(["'`]).*?\1/g, "\"\"");
    assert.doesNotMatch(code, /import\.meta\.url\)\s*\.pathname|\)\.pathname\b/, `${name}: usa URL#pathname`);
  }
  assert.equal(ROOT, fileURLToPath(new URL("..", import.meta.url)));
});
