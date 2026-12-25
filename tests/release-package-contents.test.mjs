// D-12 / AST-08 — Integridad del paquete distribuible (mtrol.zip).
// El paquete se arma desde un commit fijado (no desde el working tree), con
// allowlist + exclusiones explícitas, inventario exacto y verificación del
// artefacto generado. Nada se publica.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadPackageManifest,
  listCommitTree,
  selectPackageFiles,
  validatePackageSelection,
  FORBIDDEN_PACKAGE_PATTERNS
} from "../tools/release/lib/package-policy.mjs";
import { writeZip, readZip } from "../tools/release/lib/zip.mjs";
import { buildPackage, verifyPackage, verifyArchiveAgainstExpected } from "../tools/release/lib/package-build.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function fakeEntry(path, mode = "100644") {
  return { mode, type: "blob", object: "0".repeat(40), path };
}

function makeTempRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), "mtrol-pkg-"));
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "test@example.invalid");
  git(dir, "config", "user.name", "test");
  git(dir, "config", "commit.gpgsign", "false");
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "fixture");
  return { dir, sha: git(dir, "rev-parse", "HEAD") };
}

const MINI_MANIFEST = {
  schema: 1,
  packageName: "mtrol.zip",
  include: ["system.json", "template.json", "scripts/", "templates/", "styles/", "lang/", "assets/", "models/", "packs/"],
  exclude: FORBIDDEN_PACKAGE_PATTERNS,
  required: { paths: ["system.json", "template.json"], prefixes: [], allTemplates: true, systemJsonReferences: true }
};

function miniSystemJson() {
  return JSON.stringify({
    id: "mtrol", esmodules: ["scripts/mtrol.js"], styles: ["styles/mtrol.css"],
    languages: [{ lang: "es", path: "lang/es.json" }],
    media: [{ type: "cover", url: "systems/mtrol/assets/ui/cover.webp" }]
  });
}

const MINI_FILES = {
  "system.json": miniSystemJson(),
  "template.json": "{}",
  "scripts/mtrol.js": "export const x = 1;\n",
  "styles/mtrol.css": "a{}\n",
  "lang/es.json": "{}",
  "assets/ui/cover.webp": "WEBPDATA",
  "templates/sheet.html": "<div>{{x}}</div>\n",
  "docs/design/hud-astrolabio/referencia/c1.png": "PNG",
  "docs/notes.md": "# notes\n",
  "tests/a.test.mjs": "//\n",
  "tools/qa/x.mjs": "//\n",
  "assets/big.zip": "PK",
  "README.md": "# r\n"
};

// ---------- 1. Política sobre el árbol real del repositorio ----------

test("D12-01 el manifiesto versionado excluye documentación, pruebas, QA, ZIP y referencias de diseño", () => {
  const manifest = loadPackageManifest(join(REPO_ROOT, "tools/release/package-manifest.json"));
  const entries = listCommitTree(REPO_ROOT, "HEAD");
  const { files } = selectPackageFiles(entries, manifest);
  const forbidden = files.filter((p) =>
    /^docs\//.test(p) || /^tests\//.test(p) || /^tools\//.test(p) || /\.zip$/i.test(p) ||
    /referencia\//.test(p) || /MT-HUD-Interactivo\.html$/.test(p) || /SHA256SUMS/.test(p) ||
    /RECEPCION\.md$/.test(p) || /PLAN-INTEGRACION\.md$/.test(p) || /BRIEF-.*\.md$/.test(p));
  assert.deepEqual(forbidden, []);
  assert.ok(files.includes("system.json"));
  assert.ok(files.includes("template.json"));
});

test("D12-02 el paquete real contiene todos los assets runtime del Astrolabio, todas las plantillas y lo referenciado por system.json", () => {
  const manifest = loadPackageManifest(join(REPO_ROOT, "tools/release/package-manifest.json"));
  const entries = listCommitTree(REPO_ROOT, "HEAD");
  const treePaths = entries.map((e) => e.path);
  const { files } = selectPackageFiles(entries, manifest);
  const astro = treePaths.filter((p) => p.startsWith("assets/ui/hud/astrolabio/"));
  assert.ok(astro.length >= 37, `assets del Astrolabio en el árbol: ${astro.length}`);
  for (const p of astro) assert.ok(files.includes(p), `falta ${p}`);
  const templates = treePaths.filter((p) => p.startsWith("templates/") && p.endsWith(".html"));
  assert.ok(templates.length > 0);
  for (const p of templates) assert.ok(files.includes(p), `falta plantilla ${p}`);
  const systemJson = JSON.parse(readFileSync(join(REPO_ROOT, "system.json"), "utf8"));
  const errors = validatePackageSelection(files, manifest, { systemJson, treePaths });
  assert.deepEqual(errors, []);
});

// ---------- 2. Selección y validación (unidad) ----------

test("D12-03 la selección filtra por ruta: plantillas Handlebars entran, HTML de diseño y ZIP anidados no", () => {
  const entries = [
    "system.json", "template.json", "templates/a.html", "templates/hud/b.html",
    "docs/design/hud-astrolabio/MT-HUD-Interactivo.html", "docs/design/hud-astrolabio/referencia/x.png",
    "assets/ui/hud/astrolabio/frame.webp", "assets/skills/pack.zip", "assets/skills/PACK.ZIP",
    "tests/x.test.mjs", "tools/qa/plat01a.mjs", "README.md", "SHA256SUMS.txt", "scripts/mtrol.js"
  ].map((p) => fakeEntry(p));
  const { files, excluded } = selectPackageFiles(entries, MINI_MANIFEST);
  assert.deepEqual(files, ["assets/ui/hud/astrolabio/frame.webp", "scripts/mtrol.js", "system.json", "template.json", "templates/a.html", "templates/hud/b.html"]);
  assert.ok(excluded.some((e) => e.path === "assets/skills/pack.zip" && e.reason === "excluded"));
  assert.ok(excluded.some((e) => e.path === "assets/skills/PACK.ZIP" && e.reason === "excluded"));
  assert.ok(excluded.some((e) => e.path === "README.md" && e.reason === "not-included"));
});

test("D12-04 la selección rechaza symlinks y submódulos en raíces incluidas", () => {
  assert.throws(() => selectPackageFiles([fakeEntry("assets/link.png", "120000")], MINI_MANIFEST), /PACKAGE_UNSUPPORTED_ENTRY/);
  assert.throws(() => selectPackageFiles([{ mode: "160000", type: "commit", object: "1".repeat(40), path: "scripts/sub" }], MINI_MANIFEST), /PACKAGE_UNSUPPORTED_ENTRY/);
});

test("D12-05 la validación detecta recurso del Astrolabio ausente, plantilla ausente y referencia de system.json ausente", () => {
  const manifest = { ...MINI_MANIFEST, required: { ...MINI_MANIFEST.required, prefixes: [{ prefix: "assets/ui/hud/astrolabio/", minCount: 2 }] } };
  const treePaths = ["system.json", "template.json", "scripts/mtrol.js", "styles/mtrol.css", "lang/es.json", "assets/ui/cover.webp",
    "templates/a.html", "assets/ui/hud/astrolabio/a.webp", "assets/ui/hud/astrolabio/b.webp"];
  const systemJson = JSON.parse(miniSystemJson());
  const ok = validatePackageSelection(treePaths.slice(), manifest, { systemJson, treePaths });
  assert.deepEqual(ok, []);
  const errs = validatePackageSelection(treePaths.filter((p) => p !== "assets/ui/hud/astrolabio/b.webp" && p !== "templates/a.html" && p !== "styles/mtrol.css"), manifest, { systemJson, treePaths });
  const codes = errs.map((e) => `${e.code}:${e.path}`);
  assert.ok(codes.includes("REQUIRED_PREFIX_INCOMPLETE:assets/ui/hud/astrolabio/b.webp"), codes.join(","));
  assert.ok(codes.includes("TEMPLATE_MISSING:templates/a.html"), codes.join(","));
  assert.ok(codes.includes("SYSTEM_REFERENCE_MISSING:styles/mtrol.css"), codes.join(","));
});

test("D12-06 la validación rechaza una selección que contiene rutas prohibidas aunque el manifiesto las incluya", () => {
  const manifest = { ...MINI_MANIFEST, include: [...MINI_MANIFEST.include, "docs/"], exclude: [] };
  const errs = validatePackageSelection(["system.json", "template.json", "docs/design/x.md"], manifest, { systemJson: null, treePaths: ["system.json", "template.json", "docs/design/x.md"] });
  assert.ok(errs.some((e) => e.code === "FORBIDDEN_PATH" && e.path === "docs/design/x.md"));
});

// ---------- 3. ZIP determinista ----------

test("D12-07 writeZip es determinista y readZip recupera nombres UTF-8 y contenido con CRC verificado", () => {
  const entries = [
    { path: "a.txt", data: Buffer.from("hola\n".repeat(100)) },
    { path: "assets/skills/banners/Simbología.jpg", data: Buffer.from([0xff, 0xd8, 1, 2, 3]) }
  ];
  const z1 = writeZip(entries);
  const z2 = writeZip(entries.map((e) => ({ ...e })));
  assert.ok(z1.equals(z2));
  const back = readZip(z1);
  assert.deepEqual(back.map((e) => e.path), entries.map((e) => e.path));
  back.forEach((e, i) => assert.ok(e.data.equals(entries[i].data)));
  const corrupted = Buffer.from(z1);
  corrupted[40] ^= 0xff; // byte dentro de los datos del primer archivo
  assert.throws(() => readZip(corrupted), /ZIP_/);
});

// ---------- 4. Verificación del artefacto contra el inventario ----------

function expectedFrom(entries) {
  return entries.map((e) => ({ path: e.path, data: e.data }));
}

test("D12-08 la verificación detecta archivo sobrante, recurso ausente, ZIP anidado, duplicado y contenido divergente", () => {
  const base = [
    { path: "system.json", data: Buffer.from("{}") },
    { path: "assets/ui/hud/astrolabio/a.webp", data: Buffer.from("A") }
  ];
  assert.deepEqual(verifyArchiveAgainstExpected(writeZip(base), expectedFrom(base)), []);

  const extra = verifyArchiveAgainstExpected(writeZip([...base, { path: "docs/x.md", data: Buffer.from("x") }]), expectedFrom(base));
  assert.ok(extra.some((e) => e.code === "EXTRA_ENTRY" && e.path === "docs/x.md"));

  const missing = verifyArchiveAgainstExpected(writeZip([base[0]]), expectedFrom(base));
  assert.ok(missing.some((e) => e.code === "MISSING_ENTRY" && e.path === "assets/ui/hud/astrolabio/a.webp"));

  const nested = verifyArchiveAgainstExpected(writeZip([...base, { path: "assets/inner.zip", data: Buffer.from("PK") }]), expectedFrom(base));
  assert.ok(nested.some((e) => e.code === "NESTED_ARCHIVE" && e.path === "assets/inner.zip"));

  const divergent = verifyArchiveAgainstExpected(writeZip([base[0], { path: base[1].path, data: Buffer.from("B") }]), expectedFrom(base));
  assert.ok(divergent.some((e) => e.code === "CONTENT_MISMATCH" && e.path === base[1].path));

  const dup = verifyArchiveAgainstExpected(writeZip([...base, base[1]]), expectedFrom(base));
  assert.ok(dup.some((e) => e.code === "DUPLICATE_ENTRY" && e.path === base[1].path));

  const unsafe = verifyArchiveAgainstExpected(writeZip([...base, { path: "../evil.js", data: Buffer.from("x") }]), expectedFrom(base));
  assert.ok(unsafe.some((e) => e.code === "UNSAFE_PATH"));
});

// ---------- 5. Construcción desde un SHA fijado ----------

test("D12-09 buildPackage arma desde el commit fijado e ignora cambios del working tree; verifyPackage lo confirma", () => {
  const { dir, sha } = makeTempRepo(MINI_FILES);
  try {
    writeFileSync(join(dir, "scripts/mtrol.js"), "export const x = 'MODIFICADO';\n");
    writeFileSync(join(dir, "scripts/untracked.js"), "//\n");
    const out = mkdtempSync(join(tmpdir(), "mtrol-pkg-out-"));
    const result = buildPackage({ repo: dir, ref: sha, outDir: out, manifest: MINI_MANIFEST });
    assert.equal(result.commit, sha);
    assert.deepEqual(result.errors, []);
    const zip = readFileSync(join(out, "mtrol.zip"));
    const names = readZip(zip).map((e) => e.path);
    assert.deepEqual(names, ["assets/ui/cover.webp", "lang/es.json", "scripts/mtrol.js", "styles/mtrol.css", "system.json", "template.json", "templates/sheet.html"]);
    const js = readZip(zip).find((e) => e.path === "scripts/mtrol.js").data.toString("utf8");
    assert.equal(js, "export const x = 1;\n");
    const inventory = JSON.parse(readFileSync(join(out, "mtrol.zip.inventory.json"), "utf8"));
    assert.equal(inventory.commit, sha);
    assert.equal(inventory.files.length, names.length);
    assert.match(inventory.zip.sha256, /^[0-9a-f]{64}$/);
    assert.equal(readFileSync(join(out, "mtrol.zip.sha256"), "utf8").split(/\s+/)[0], inventory.zip.sha256);
    assert.deepEqual(verifyPackage({ repo: dir, ref: sha, zipPath: join(out, "mtrol.zip"), manifest: MINI_MANIFEST }).errors, []);

    // Reproducible: el mismo commit produce el mismo ZIP.
    const out2 = mkdtempSync(join(tmpdir(), "mtrol-pkg-out-"));
    const again = buildPackage({ repo: dir, ref: sha, outDir: out2, manifest: MINI_MANIFEST });
    assert.equal(again.zip.sha256, inventory.zip.sha256);

    // Nunca sobrescribe un artefacto existente.
    assert.throws(() => buildPackage({ repo: dir, ref: sha, outDir: out, manifest: MINI_MANIFEST }), /PACKAGE_OUTPUT_EXISTS/);
    rmSync(out, { recursive: true, force: true });
    rmSync(out2, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("D12-10 verifyPackage detecta un ZIP armado a mano que diverge del commit", () => {
  const { dir, sha } = makeTempRepo(MINI_FILES);
  try {
    const out = mkdtempSync(join(tmpdir(), "mtrol-pkg-out-"));
    const manual = writeZip([
      { path: "system.json", data: Buffer.from(MINI_FILES["system.json"]) },
      { path: "template.json", data: Buffer.from("{\"cambiado\":true}") },
      { path: "docs/notes.md", data: Buffer.from(MINI_FILES["docs/notes.md"]) }
    ]);
    writeFileSync(join(out, "manual.zip"), manual);
    const { errors } = verifyPackage({ repo: dir, ref: sha, zipPath: join(out, "manual.zip"), manifest: MINI_MANIFEST });
    const codes = new Map(errors.map((e) => [`${e.code}:${e.path}`, true]));
    assert.ok(codes.has("CONTENT_MISMATCH:template.json"));
    assert.ok(codes.has("EXTRA_ENTRY:docs/notes.md"));
    assert.ok(codes.has("MISSING_ENTRY:scripts/mtrol.js"));
    rmSync(out, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("D12-11 buildPackage falla cerrado si la selección no valida (no escribe ZIP)", () => {
  const files = { ...MINI_FILES };
  delete files["styles/mtrol.css"];
  const { dir, sha } = makeTempRepo(files);
  try {
    const out = mkdtempSync(join(tmpdir(), "mtrol-pkg-out-"));
    assert.throws(() => buildPackage({ repo: dir, ref: sha, outDir: out, manifest: MINI_MANIFEST }), /PACKAGE_INVALID[\s\S]*SYSTEM_REFERENCE_MISSING/);
    assert.equal(existsSync(join(out, "mtrol.zip")), false);
    rmSync(out, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("D12-12 buildPackage rechaza un symlink versionado dentro de una raíz incluida", { skip: process.platform === "win32" }, () => {
  const { dir } = makeTempRepo(MINI_FILES);
  try {
    symlinkSync("../system.json", join(dir, "assets/link.json"));
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "symlink");
    const sha = git(dir, "rev-parse", "HEAD");
    const out = mkdtempSync(join(tmpdir(), "mtrol-pkg-out-"));
    assert.throws(() => buildPackage({ repo: dir, ref: sha, outDir: out, manifest: MINI_MANIFEST }), /PACKAGE_UNSUPPORTED_ENTRY/);
    rmSync(out, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
