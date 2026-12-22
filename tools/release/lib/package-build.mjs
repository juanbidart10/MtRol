// D-12 / AST-08 — construcción y verificación de mtrol.zip desde un commit fijado.
// No publica ni sube nada. Nunca sobrescribe artefactos existentes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { listCommitTree, resolveCommit, selectPackageFiles, validatePackageSelection } from "./package-policy.mjs";
import { readZip, writeZip } from "./zip.mjs";

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function readBlob(repo, object) {
  return execFileSync("git", ["cat-file", "blob", object], { cwd: repo, maxBuffer: 1024 * 1024 * 1024 });
}

/** Calcula el contenido esperado del paquete para un commit. Lanza PACKAGE_INVALID si la selección no valida. */
export function computeExpectedPackage({ repo, ref, manifest }) {
  const commit = resolveCommit(repo, ref);
  const entries = listCommitTree(repo, commit);
  const treePaths = entries.map((e) => e.path);
  const { files, excluded } = selectPackageFiles(entries, manifest);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const systemEntry = byPath.get("system.json");
  const systemJson = systemEntry ? JSON.parse(readBlob(repo, systemEntry.object).toString("utf8")) : null;
  const errors = validatePackageSelection(files, manifest, { systemJson, treePaths });
  if (errors.length > 0) {
    throw new Error(`PACKAGE_INVALID: ${errors.map((e) => `${e.code}:${e.path}`).join(", ")}`);
  }
  const contents = files.map((path) => ({ path, data: readBlob(repo, byPath.get(path).object) }));
  return { commit, contents, excluded, version: systemJson?.version ?? null };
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
export function buildPackage({ repo, ref, outDir, manifest }) {
  const name = manifest.packageName ?? "mtrol.zip";
  const zipPath = join(outDir, name);
  const inventoryPath = `${zipPath}.inventory.json`;
  const shaPath = `${zipPath}.sha256`;
  for (const p of [zipPath, inventoryPath, shaPath]) {
    if (existsSync(p)) throw new Error(`PACKAGE_OUTPUT_EXISTS: ${p} (no se sobrescribe)`);
  }
  const expected = computeExpectedPackage({ repo, ref, manifest });
  const zip = writeZip(expected.contents);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(zipPath, zip, { flag: "wx" });
  const written = readFileSync(zipPath);
  const errors = verifyArchiveAgainstExpected(written, expected.contents);
  const digest = sha256(written);
  const inventory = {
    schema: 1,
    commit: expected.commit,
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
export function verifyPackage({ repo, ref, zipPath, manifest }) {
  const expected = computeExpectedPackage({ repo, ref, manifest });
  const buf = readFileSync(zipPath);
  return { commit: expected.commit, sha256: sha256(buf), bytes: buf.length, errors: verifyArchiveAgainstExpected(buf, expected.contents) };
}
