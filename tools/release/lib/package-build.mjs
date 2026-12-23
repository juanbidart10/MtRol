// D-12 / AST-08 — construcción y verificación de mtrol.zip desde un commit fijado.
// No publica ni sube nada. Nunca sobrescribe artefactos existentes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { listCommitTree, resolveCommit, selectPackageFiles, validatePackageSelection } from "./package-policy.mjs";
import { validateRuntimeDependencies } from "./runtime-dependencies.mjs";
import { readZip, writeZip } from "./zip.mjs";

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function readBlob(repo, object) {
  return execFileSync("git", ["cat-file", "blob", object], { cwd: repo, maxBuffer: 1024 * 1024 * 1024 });
}

/** Calcula el contenido esperado del paquete para un commit. Lanza PACKAGE_INVALID si la selección no valida. */
export function computeExpectedPackage({ repo, ref, manifest, allowRef = true }) {
  const commit = resolveCommit(repo, ref, { allowRef });
  const entries = listCommitTree(repo, commit);
  const treePaths = entries.map((e) => e.path);
  const { files, excluded } = selectPackageFiles(entries, manifest);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const systemEntry = byPath.get("system.json");
  const systemJson = systemEntry ? JSON.parse(readBlob(repo, systemEntry.object).toString("utf8")) : null;
  const errors = validatePackageSelection(files, manifest, { systemJson, treePaths });
  // D12-F01: dependencias runtime verificadas contra el contenido del commit,
  // antes de escribir cualquier artefacto.
  const blobCache = new Map();
  const blobOf = (path) => {
    if (!blobCache.has(path)) blobCache.set(path, readBlob(repo, byPath.get(path).object));
    return blobCache.get(path);
  };
  const dependencies = validateRuntimeDependencies({
    selected: files,
    readText: (path) => blobOf(path).toString("utf8"),
    readSha256: (path) => sha256(blobOf(path)),
    systemJson,
    nominal: manifest.required?.nominal ?? []
  });
  errors.push(...dependencies.errors);
  if (errors.length > 0) {
    throw new Error(`PACKAGE_INVALID: ${errors.map((e) => `${e.code}:${e.path}${e.from ? `<-${e.from}` : ""}`).join(", ")}`);
  }
  const contents = files.map((path) => ({ path, data: blobOf(path) }));
  return { commit, contents, excluded, version: systemJson?.version ?? null, dependencies: dependencies.stats };
}

const git = (repo, args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

/**
 * D12-F04: identidad del builder y de la política efectiva. `clean` es true
 * sólo si tools/release del working tree coincide con el commit del builder
 * (sin cambios ni archivos sin seguimiento).
 */
export function describeBuilder({ builderRepo, manifest }) {
  const commit = git(builderRepo, ["rev-parse", "HEAD"]);
  const toolsTree = git(builderRepo, ["rev-parse", "HEAD:tools/release"]);
  const status = git(builderRepo, ["status", "--porcelain", "--untracked-files=all", "--", "tools/release"]);
  const policy = (manifest.policyFiles ?? []).map((f) => ({
    file: f.path.replace(/\\/g, "/").split("/").slice(-1)[0],
    sha256: sha256(f.bytes)
  }));
  return {
    commit,
    toolsTree,
    clean: status.length === 0,
    node: process.version,
    policy,
    policySha256: sha256(Buffer.from(policy.map((p) => `${p.file}:${p.sha256}`).join("\n")))
  };
}

function isUnsafePath(path) {
  return path.startsWith("/") || path.includes("\\") || /^[A-Za-z]:/.test(path) || path.split("/").some((seg) => seg === ".." || seg === "");
}

/** Compara un ZIP con el contenido esperado. Devuelve [] si coincide exactamente. */
export function verifyArchiveAgainstExpected(zipBuffer, expected) {
  const errors = [];
  let actual;
  try {
    actual = readZip(zipBuffer);
  } catch (err) {
    return [{ code: "ZIP_UNREADABLE", path: "", detail: err.message }];
  }
  const want = new Map(expected.map((e) => [e.path, sha256(e.data)]));
  const seen = new Map();
  for (const entry of actual) {
    if (seen.has(entry.path)) {
      errors.push({ code: "DUPLICATE_ENTRY", path: entry.path });
      continue;
    }
    seen.set(entry.path, true);
    if (isUnsafePath(entry.path)) errors.push({ code: "UNSAFE_PATH", path: entry.path });
    if (/\.zip$/i.test(entry.path)) errors.push({ code: "NESTED_ARCHIVE", path: entry.path });
    if (!want.has(entry.path)) {
      errors.push({ code: "EXTRA_ENTRY", path: entry.path });
      continue;
    }
    if (sha256(entry.data) !== want.get(entry.path)) errors.push({ code: "CONTENT_MISMATCH", path: entry.path });
  }
  for (const path of want.keys()) if (!seen.has(path)) errors.push({ code: "MISSING_ENTRY", path });
  return errors;
}

/** Arma mtrol.zip + inventario + .sha256 en outDir desde el commit `ref`, y verifica el artefacto escrito. */
export function buildPackage({ repo, ref, outDir, manifest, mode = "dev", builder = null }) {
  const release = mode === "release";
  if (release) {
    if (!builder) throw new Error("PACKAGE_BUILDER_UNIDENTIFIED: modo release requiere identidad del builder");
    if (!builder.clean) throw new Error("PACKAGE_BUILDER_DIRTY: tools/release tiene cambios sin commitear (modo release)");
    if (manifest.overridden) throw new Error("PACKAGE_MANIFEST_OVERRIDE: --manifest no se admite en modo release");
  }
  const name = manifest.packageName ?? "mtrol.zip";
  const zipPath = join(outDir, name);
  const inventoryPath = `${zipPath}.inventory.json`;
  const shaPath = `${zipPath}.sha256`;
  for (const p of [zipPath, inventoryPath, shaPath]) {
    if (existsSync(p)) throw new Error(`PACKAGE_OUTPUT_EXISTS: ${p} (no se sobrescribe)`);
  }
  const expected = computeExpectedPackage({ repo, ref, manifest, allowRef: !release });
  const zip = writeZip(expected.contents);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(zipPath, zip, { flag: "wx" });
  const written = readFileSync(zipPath);
  const errors = verifyArchiveAgainstExpected(written, expected.contents);
  const digest = sha256(written);
  const inventory = {
    schema: 2,
    mode,
    certifiable: release && errors.length === 0,
    requestedRef: ref,
    commit: expected.commit,
    builder,
    dependencies: expected.dependencies,
    version: expected.version,
    zip: { name, bytes: written.length, sha256: digest },
    files: expected.contents.map((e) => ({ path: e.path, bytes: e.data.length, sha256: sha256(e.data) })),
    excludedCount: expected.excluded.length,
    verification: errors.length === 0 ? "PASS" : "FAIL"
  };
  writeFileSync(inventoryPath, `${JSON.stringify(inventory, null, 2)}\n`, { flag: "wx" });
  writeFileSync(shaPath, `${digest}  ${name}\n`, { flag: "wx" });
  return { commit: expected.commit, zip: inventory.zip, files: inventory.files.length, errors, zipPath, inventoryPath };
}

/** Verifica un ZIP existente (p. ej. uno armado a mano) contra el commit `ref`. */
export function verifyPackage({ repo, ref, zipPath, manifest, allowRef = true }) {
  const expected = computeExpectedPackage({ repo, ref, manifest, allowRef });
  const buf = readFileSync(zipPath);
  return { commit: expected.commit, sha256: sha256(buf), bytes: buf.length, errors: verifyArchiveAgainstExpected(buf, expected.contents) };
}

/**
 * D12-F04: compara dos inventarios. Dos builds son equivalentes sólo si
 * coinciden commit fuente, política, árbol del builder, versión de Node y
 * digest del ZIP.
 */
export function compareInventories(a, b) {
  const fields = {
    commit: [a.commit, b.commit],
    policySha256: [a.builder?.policySha256, b.builder?.policySha256],
    builderToolsTree: [a.builder?.toolsTree, b.builder?.toolsTree],
    node: [a.builder?.node, b.builder?.node],
    zipSha256: [a.zip?.sha256, b.zip?.sha256]
  };
  const differences = Object.entries(fields).filter(([, [x, y]]) => x === undefined || x !== y).map(([k, [x, y]]) => ({ field: k, a: x ?? null, b: y ?? null }));
  return { equivalent: differences.length === 0, differences };
}
