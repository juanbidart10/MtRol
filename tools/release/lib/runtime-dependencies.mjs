// D-12 / AST-08 R2 (D12-F01) — dependencias runtime obligatorias, verificadas
// contra el contenido del commit y no contra el propio árbol.
//
// Tres comprobaciones independientes del recuento de archivos:
//   1. Inventario nominal (ruta + SHA-256) de archivos runtime obligatorios
//      (los 37 assets del Astrolabio): ni ausentes ni sustituidos.
//   2. Grafo de módulos ES desde `system.json.esmodules` (imports estáticos,
//      re-exports e `import("…")` literales) y cadena de `@import` CSS desde
//      `system.json.styles`: todo destino local debe estar en el paquete.
//   3. Referencias literales a `systems/<id>/…` en JS, CSS y plantillas
//      (cadenas completas, `src`/`href`, parciales y `url()`): todo destino debe
//      estar en el paquete. Las rutas calculadas en tiempo de ejecución no se
//      pueden ver estáticamente (límite declarado).
import { posix } from "node:path";

const TEXT_EXTENSIONS = Object.freeze([".js", ".mjs", ".css", ".html", ".hbs"]);
const REFERENCE_EXTENSIONS = "html|hbs|js|mjs|css|json|webp|png|jpg|jpeg|gif|svg|webm|mp3|ogg|wav|m4a|woff2?|ttf|otf";

export function isTextRuntimeFile(path) {
  const lower = path.toLowerCase();
  return TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function systemPrefix(systemJson) {
  return `systems/${systemJson?.id ?? "mtrol"}/`;
}

/** Normaliza una referencia a ruta del paquete; null si no es local. */
export function resolveLocalReference(reference, fromPath, systemJson) {
  if (typeof reference !== "string") return null;
  let ref = reference.trim().split(/[?#]/)[0];
  if (!ref || /^(data:|blob:|https?:|\/\/|mailto:|#)/i.test(ref)) return null;
  try { ref = decodeURI(ref); } catch { return `!undecodable:${ref}`; }
  const prefix = systemPrefix(systemJson);
  if (ref.startsWith(`/${prefix}`)) return posix.normalize(ref.slice(prefix.length + 1));
  if (ref.startsWith(prefix)) return posix.normalize(ref.slice(prefix.length));
  if (ref.startsWith("./") || ref.startsWith("../")) {
    const resolved = posix.normalize(posix.join(posix.dirname(fromPath), ref));
    return resolved.startsWith("../") ? `!outside:${ref}` : resolved;
  }
  return null; // especificadores desnudos, rutas de Foundry (icons/…) u otros sistemas
}

const IMPORT_PATTERNS = Object.freeze([
  /^[ \t]*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gms,
  /^[ \t]*import\s*["']([^"']+)["']/gm,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g
]);

export function extractModuleSpecifiers(source) {
  const out = [];
  for (const pattern of IMPORT_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of source.matchAll(pattern)) out.push(match[1]);
  }
  return out;
}

export function extractCssImports(source) {
  const out = [];
  for (const m of source.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?/g)) out.push(m[1]);
  return out;
}

export function extractCssUrls(source) {
  const out = [];
  for (const m of source.matchAll(/url\(\s*["']?([^"')]+?)["']?\s*\)/g)) out.push(m[1]);
  return out;
}

/**
 * Referencias a systems/<id>/… en código: cadena literal completa o plantilla
 * cuyo único segmento interpolado es el id del sistema
 * (`systems/${game.system.id}/templates/…`). El resto de la ruta debe ser
 * literal; las rutas armadas con más interpolaciones no se ven (límite).
 */
export function extractSystemLiteralReferences(source, systemJson) {
  const id = (systemJson?.id ?? "mtrol").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`["'\`]\\/?systems\\/(?:${id}|\\$\\{[^}\`]+\\})\\/([^"'\`$\\s{}]+?\\.(?:${REFERENCE_EXTENSIONS}))["'\`]`, "gi");
  return [...source.matchAll(re)].map((m) => `systems/${systemJson?.id ?? "mtrol"}/${m[1]}`);
}

/** En plantillas: atributos que cargan recursos y parciales; nunca `placeholder` ni texto. */
export function extractTemplateLoadReferences(source) {
  const out = [];
  for (const m of source.matchAll(/\b(?:src|href|data-src|poster)\s*=\s*["']([^"'{}]+)["']/gi)) out.push(m[1]);
  for (const m of source.matchAll(/\{\{~?>\s*["']([^"']+)["']/g)) out.push(m[1]);
  for (const m of source.matchAll(/url\(\s*["']?([^"'){}]+?)["']?\s*\)/g)) out.push(m[1]);
  return out;
}

/**
 * Valida dependencias runtime.
 * input: {
 *   selected: string[]                — rutas del paquete
 *   readText(path) → string           — contenido de un archivo seleccionado
 *   readSha256(path) → string         — digest de un archivo seleccionado
 *   systemJson, nominal: [{ path, sha256 }]
 * }
 * Devuelve { errors, stats }.
 */
export function validateRuntimeDependencies({ selected, readText, readSha256, systemJson, nominal = [] }) {
  const inPackage = new Map(selected.map((p) => [p, true]));
  const errors = [];
  const stats = { nominal: 0, modules: 0, styles: 0, literalReferences: 0, templateReferences: 0, templatesReferenced: [] };
  const templatesReferenced = new Set();
  const report = (code, path, from) => errors.push(from ? { code, path, from } : { code, path });

  // 1. Inventario nominal.
  for (const entry of nominal) {
    if (!inPackage.has(entry.path)) { report("REQUIRED_NOMINAL_MISSING", entry.path); continue; }
    if (entry.sha256 && readSha256(entry.path) !== entry.sha256) { report("REQUIRED_NOMINAL_MISMATCH", entry.path); continue; }
    stats.nominal += 1;
  }

  // 2a. Grafo de módulos ES.
  const seenModules = new Map();
  const moduleQueue = [];
  for (const root of systemJson?.esmodules ?? []) {
    const p = resolveLocalReference(root, "system.json", systemJson) ?? root;
    moduleQueue.push({ path: p, from: "system.json" });
  }
  while (moduleQueue.length) {
    const { path, from } = moduleQueue.shift();
    if (seenModules.has(path)) continue;
    seenModules.set(path, true);
    if (path.startsWith("!") || !inPackage.has(path)) { report("MODULE_REFERENCE_MISSING", path, from); continue; }
    stats.modules += 1;
    for (const spec of extractModuleSpecifiers(readText(path))) {
      const target = resolveLocalReference(spec, path, systemJson);
      if (target) moduleQueue.push({ path: target, from: path });
    }
  }

  // 2b. Cadena de estilos.
  const seenStyles = new Map();
  const styleQueue = [];
  for (const root of systemJson?.styles ?? []) {
    const src = typeof root === "string" ? root : root?.src;
    const p = resolveLocalReference(src, "system.json", systemJson) ?? src;
    if (p) styleQueue.push({ path: p, from: "system.json" });
  }
  while (styleQueue.length) {
    const { path, from } = styleQueue.shift();
    if (seenStyles.has(path)) continue;
    seenStyles.set(path, true);
    if (path.startsWith("!") || !inPackage.has(path)) { report("STYLE_REFERENCE_MISSING", path, from); continue; }
    stats.styles += 1;
    const css = readText(path);
    for (const spec of extractCssImports(css)) {
      const target = resolveLocalReference(spec, path, systemJson);
      if (target) styleQueue.push({ path: target, from: path });
    }
  }

  // 3. Referencias literales en todo archivo de texto del paquete.
  for (const path of selected) {
    if (!isTextRuntimeFile(path)) continue;
    const text = readText(path);
    const lower = path.toLowerCase();
    const refs = new Map();
    const isTemplate = lower.endsWith(".html") || lower.endsWith(".hbs");
    // En plantillas sólo cuentan los atributos que cargan recursos: un
    // `placeholder` o un texto de ejemplo no es una dependencia.
    if (isTemplate) for (const r of extractTemplateLoadReferences(text)) refs.set(r, "template");
    else for (const r of extractSystemLiteralReferences(text, systemJson)) refs.set(r, "literal");
    if (lower.endsWith(".css")) for (const r of extractCssUrls(text)) refs.set(r, "css-url");
    for (const [ref, kind] of refs) {
      const target = resolveLocalReference(ref, path, systemJson);
      if (!target) continue;
      if (kind === "template") stats.templateReferences += 1; else stats.literalReferences += 1;
      if (/^templates\/.+\.(html|hbs)$/i.test(target)) templatesReferenced.add(target);
      if (target.startsWith("!") || !inPackage.has(target)) report("RUNTIME_REFERENCE_MISSING", target, path);
    }
  }
  stats.templatesReferenced = [...templatesReferenced].sort();
  return { errors, stats };
}
