// D-12 / AST-08 — política de contenido del paquete distribuible.
// Sin dependencias npm ni imports de scripts/ (Node 22). Sólo lectura de git.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Rutas que nunca pueden distribuirse, aunque el manifiesto las incluyera.
// El filtro de HTML es por ruta, nunca por extensión: las plantillas
// Handlebars (templates/**/*.html) son runtime.
export const FORBIDDEN_PACKAGE_PATTERNS = Object.freeze([
  "^docs/",
  "^tests/",
  "^tools/",
  "^\\.github/",
  "\\.zip$",
  "(^|/)referencia/",
  "MT-HUD-Interactivo\\.html$",
  "SHA256SUMS",
  "(^|/)RECEPCION\\.md$",
  "(^|/)PLAN-INTEGRACION\\.md$",
  "(^|/)BRIEF-[^/]*\\.md$"
]);

function compile(patterns) {
  return patterns.map((p) => new RegExp(p, "i"));
}

export function loadPackageManifest(path) {
  const raw = readFileSync(path);
  const manifest = JSON.parse(raw.toString("utf8"));
  if (manifest?.schema !== 1) throw new Error(`PACKAGE_MANIFEST_SCHEMA: se esperaba schema 1 en ${path}`);
  if (!Array.isArray(manifest.include) || manifest.include.length === 0) throw new Error("PACKAGE_MANIFEST_INCLUDE: include vacío");
  if (!Array.isArray(manifest.exclude)) throw new Error("PACKAGE_MANIFEST_EXCLUDE: exclude debe ser una lista");
  // D12-F01: inventario nominal independiente (ruta + SHA-256).
  const files = [{ path, bytes: raw }];
  if (manifest.required?.nominalFile) {
    const nominalPath = join(dirname(path), manifest.required.nominalFile);
    const nominalRaw = readFileSync(nominalPath);
    const nominal = JSON.parse(nominalRaw.toString("utf8"));
    if (nominal?.schema !== 1 || !Array.isArray(nominal.files) || nominal.files.length === 0) {
      throw new Error(`PACKAGE_NOMINAL_SCHEMA: inventario nominal inválido en ${nominalPath}`);
    }
    manifest.required.nominal = nominal.files;
    files.push({ path: nominalPath, bytes: nominalRaw });
  }
  // D12-F04: identidad de la política efectiva (manifiesto + inventario nominal).
  Object.defineProperty(manifest, "policyFiles", { value: files, enumerable: false });
  return manifest;
}

const FULL_SHA = /^[0-9a-f]{40}$/;

/**
 * Resuelve una referencia a un SHA de commit completo.
 * D12-F03: por defecto sólo acepta un SHA completo de 40 hex (inmutable) y
 * exige que resuelva exactamente a sí mismo. `allowRef: true` acepta ramas,
 * HEAD o SHA abreviados para desarrollo; esos builds no son certificables.
 */
export function resolveCommit(repo, ref, { allowRef = false } = {}) {
  if (typeof ref !== "string" || ref.length === 0) throw new Error("PACKAGE_REF_REQUIRED: falta --sha");
  if (!allowRef && !FULL_SHA.test(ref)) {
    throw new Error(`PACKAGE_REF_NOT_IMMUTABLE: --sha exige un SHA completo de 40 caracteres hex en minúsculas (recibido: ${ref})`);
  }
  const commit = execFileSync("git", ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`], { cwd: repo, encoding: "utf8" }).trim();
  if (!allowRef && commit !== ref) throw new Error(`PACKAGE_REF_NOT_IMMUTABLE: ${ref} resuelve a ${commit}`);
  return commit;
}

/** Lista el árbol completo de un commit (no el working tree). */
export function listCommitTree(repo, ref, { allowRef = true } = {}) {
  const commit = resolveCommit(repo, ref, { allowRef });
  const raw = execFileSync("git", ["ls-tree", "-r", "-z", "--full-tree", commit], { cwd: repo, maxBuffer: 64 * 1024 * 1024 });
  const entries = [];
  for (const record of raw.toString("utf8").split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    const [mode, type, object] = record.slice(0, tab).split(" ");
    entries.push({ mode, type, object, path: record.slice(tab + 1) });
  }
  return entries;
}

function isIncluded(path, include) {
  return include.some((root) => (root.endsWith("/") ? path.startsWith(root) : path === root));
}

/**
 * Aplica allowlist + exclusiones. Devuelve rutas ordenadas y el motivo de cada exclusión.
 * Lanza PACKAGE_UNSUPPORTED_ENTRY ante symlinks o submódulos dentro de raíces incluidas.
 */
export function selectPackageFiles(entries, manifest) {
  const exclude = compile([...FORBIDDEN_PACKAGE_PATTERNS, ...manifest.exclude]);
  const files = [];
  const excluded = [];
  for (const entry of entries) {
    if (!isIncluded(entry.path, manifest.include)) {
      excluded.push({ path: entry.path, reason: "not-included" });
      continue;
    }
    if (exclude.some((re) => re.test(entry.path))) {
      excluded.push({ path: entry.path, reason: "excluded" });
      continue;
    }
    if (entry.type !== "blob" || (entry.mode !== "100644" && entry.mode !== "100755")) {
      throw new Error(`PACKAGE_UNSUPPORTED_ENTRY: ${entry.path} (mode ${entry.mode}, ${entry.type})`);
    }
    files.push(entry.path);
  }
  files.sort();
  return { files, excluded };
}

function systemJsonReferences(systemJson) {
  if (!systemJson) return [];
  const refs = [];
  for (const p of systemJson.esmodules ?? []) refs.push(p);
  for (const p of systemJson.scripts ?? []) refs.push(p);
  for (const p of systemJson.styles ?? []) refs.push(typeof p === "string" ? p : p?.src);
  for (const l of systemJson.languages ?? []) refs.push(l?.path);
  for (const m of systemJson.media ?? []) refs.push(m?.url);
  for (const pack of systemJson.packs ?? []) refs.push(pack?.path);
  if (systemJson.template) refs.push(systemJson.template);
  const prefix = `systems/${systemJson.id}/`;
  return refs
    .filter((r) => typeof r === "string" && r.length > 0 && !/^https?:\/\//i.test(r))
    .map((r) => (r.startsWith(prefix) ? r.slice(prefix.length) : r));
}

/**
 * Valida la selección contra el árbol del commit. Devuelve [] si es válida.
 * opts: { systemJson, treePaths }
 */
export function validatePackageSelection(files, manifest, { systemJson, treePaths }) {
  const errors = [];
  const selected = new Map(files.map((p) => [p, true]));
  const forbidden = compile(FORBIDDEN_PACKAGE_PATTERNS);
  for (const p of files) {
    if (forbidden.some((re) => re.test(p))) errors.push({ code: "FORBIDDEN_PATH", path: p });
  }
  const required = manifest.required ?? {};
  for (const p of required.paths ?? []) {
    if (!selected.has(p)) errors.push({ code: "REQUIRED_PATH_MISSING", path: p });
  }
  for (const { prefix, minCount } of required.prefixes ?? []) {
    const inTree = treePaths.filter((p) => p.startsWith(prefix));
    if (inTree.length < (minCount ?? 1)) errors.push({ code: "REQUIRED_PREFIX_UNDERPOPULATED", path: prefix, detail: `${inTree.length} < ${minCount}` });
    for (const p of inTree) if (!selected.has(p)) errors.push({ code: "REQUIRED_PREFIX_INCOMPLETE", path: p });
  }
  if (required.allTemplates) {
    for (const p of treePaths) {
      if (p.startsWith("templates/") && p.endsWith(".html") && !selected.has(p)) errors.push({ code: "TEMPLATE_MISSING", path: p });
    }
  }
  if (required.systemJsonReferences) {
    for (const ref of systemJsonReferences(systemJson)) {
      if (!selected.has(ref)) errors.push({ code: "SYSTEM_REFERENCE_MISSING", path: ref });
    }
  }
  return errors;
}
