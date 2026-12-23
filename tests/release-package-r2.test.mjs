// D-12 / AST-08 R2 — correcciones de la QA de Codex sobre d2c2476.
//   D12-F01 dependencias runtime verificadas contra el contenido (no contra el árbol)
//   D12-F02 coherencia cabecera local / directorio central del ZIP
//   D12-F03 modo release sólo con SHA inmutable
//   D12-F04 identidad del builder y de la política en el inventario
//   D12-F05 symlink real vía índice git (sin depender de la plataforma)
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

import { loadPackageManifest, resolveCommit, FORBIDDEN_PACKAGE_PATTERNS } from "../tools/release/lib/package-policy.mjs";
import { writeZip, readZip } from "../tools/release/lib/zip.mjs";
import * as build from "../tools/release/lib/package-build.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(REPO_ROOT, "tools/release/build-package.mjs");
const REAL_MANIFEST = join(REPO_ROOT, "tools/release/package-manifest.json");
const git = (cwd, args, input) => execFileSync("git", args, { cwd, encoding: "utf8", input, maxBuffer: 1 << 30 }).trim();
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function gitObjectsDir() {
  const common = git(REPO_ROOT, ["rev-parse", "--git-common-dir"]);
  return join(isAbsolute(common) ? common : resolve(REPO_ROOT, common), "objects");
}

/**
 * Repo temporario que comparte objetos con el real (alternates) y cuyo único
 * commit es el árbol de HEAD con las mutaciones pedidas. No copia assets.
 */
function mutatedRealCommit(mutate) {
  const dir = mkdtempSync(join(tmpdir(), "mtrol-pkg-mut-"));
  git(dir, ["init", "-q"]);
  writeFileSync(join(dir, ".git/objects/info/alternates"), `${gitObjectsDir()}\n`);
  const head = git(REPO_ROOT, ["rev-parse", "HEAD"]);
  const env = { ...process.env, GIT_INDEX_FILE: join(dir, ".git/mut-index") };
  const g = (args, input) => execFileSync("git", args, { cwd: dir, encoding: "utf8", input, env }).trim();
  g(["read-tree", `${head}^{tree}`]);
  mutate({ g });
  const tree = g(["write-tree"]);
  const commit = execFileSync("git", ["commit-tree", tree, "-m", "mutation"], {
    cwd: dir, encoding: "utf8",
    env: { ...env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" }
  }).trim();
  return { dir, commit };
}

function makeTempRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), "mtrol-pkg-r2-"));
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.invalid"]);
  git(dir, ["config", "user.name", "test"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "fixture"]);
  return { dir, sha: git(dir, ["rev-parse", "HEAD"]) };
}

const MINI_MANIFEST = {
  schema: 1,
  packageName: "mtrol.zip",
  include: ["system.json", "template.json", "scripts/", "templates/", "styles/", "lang/", "assets/"],
  exclude: FORBIDDEN_PACKAGE_PATTERNS,
  required: { paths: ["system.json", "template.json"], prefixes: [], allTemplates: true, systemJsonReferences: true }
};

const MINI_FILES = {
  "system.json": JSON.stringify({ id: "mtrol", esmodules: ["scripts/mtrol.js"], styles: ["styles/mtrol.css"], languages: [{ lang: "es", path: "lang/es.json" }] }),
  "template.json": "{}",
  "scripts/mtrol.js": [
    'import { a } from "./core/a.js";',
    'export { b } from "./core/b.js";',
    'const tpl = `systems/${game.system.id}/templates/sheet.html`;',
    'const img = "systems/mtrol/assets/ui/icon.webp";',
    'async function lazy() { return import("./core/lazy.js"); }',
    ""
  ].join("\n"),
  "scripts/core/a.js": "export const a = 1;\n",
  "scripts/core/b.js": "export const b = 2;\n",
  "scripts/core/lazy.js": "export default 3;\n",
  "styles/mtrol.css": '@import "./parts/base.css";\n',
  "styles/parts/base.css": ".x { background: url(\"../../assets/ui/bg.webp\"); }\n",
  "lang/es.json": "{}",
  "assets/ui/icon.webp": "ICON",
  "assets/ui/bg.webp": "BG",
  "assets/ui/emblem one.png": "EMB",
  "templates/sheet.html": [
    '<img src="systems/mtrol/assets/ui/emblem%20one.png" />',
    "{{> \"systems/mtrol/templates/parts/row.html\"}}",
    '<input placeholder="systems/mtrol/assets/skills/no-existe.webp" />',
    ""
  ].join("\n"),
  "templates/parts/row.html": "<div></div>\n"
};

function outDir() {
  return mkdtempSync(join(tmpdir(), "mtrol-pkg-r2-out-"));
}

function assertBlockedBeforeWrite(fn, pattern, out) {
  assert.throws(fn, pattern);
  assert.deepEqual(readdirSync(out), [], "no debe escribirse ningún artefacto");
}

function mutatedFixture(mutations) {
  const files = { ...MINI_FILES };
  for (const [path, content] of Object.entries(mutations)) {
    if (content === null) delete files[path]; else files[path] = content;
  }
  return makeTempRepo(files);
}

// ---------- D12-F01: dependencias runtime ----------

test("R2-01 control: el fixture con grafo completo arma y el inventario registra las dependencias verificadas", () => {
  const { dir, sha } = makeTempRepo(MINI_FILES);
  const out = outDir();
  try {
    const r = build.buildPackage({ repo: dir, ref: sha, outDir: out, manifest: MINI_MANIFEST });
    assert.deepEqual(r.errors, []);
    const inv = JSON.parse(readFileSync(r.inventoryPath, "utf8"));
    assert.equal(inv.dependencies.modules, 4, "mtrol.js + a.js + b.js (re-export) + lazy.js (import dinámico)");
    assert.equal(inv.dependencies.styles, 2, "mtrol.css + @import parts/base.css");
    assert.deepEqual(inv.dependencies.templatesReferenced, ["templates/parts/row.html", "templates/sheet.html"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

const F01_MUTATIONS = [
  ["import estático ausente", { "scripts/core/a.js": null }, /MODULE_REFERENCE_MISSING:scripts\/core\/a\.js/],
  ["re-export ausente", { "scripts/core/b.js": null }, /MODULE_REFERENCE_MISSING:scripts\/core\/b\.js/],
  ["import dinámico literal ausente", { "scripts/core/lazy.js": null }, /MODULE_REFERENCE_MISSING:scripts\/core\/lazy\.js/],
  ["@import CSS ausente", { "styles/parts/base.css": null }, /STYLE_REFERENCE_MISSING:styles\/parts\/base\.css/],
  ["url() CSS ausente", { "assets/ui/bg.webp": null }, /RUNTIME_REFERENCE_MISSING:assets\/ui\/bg\.webp/],
  ["plantilla con id interpolado ausente", { "templates/sheet.html": null }, /RUNTIME_REFERENCE_MISSING:templates\/sheet\.html/],
  ["parcial Handlebars ausente", { "templates/parts/row.html": null }, /RUNTIME_REFERENCE_MISSING:templates\/parts\/row\.html/],
  ["src= codificado ausente", { "assets/ui/emblem one.png": null }, /RUNTIME_REFERENCE_MISSING:assets\/ui\/emblem one\.png/],
  ["literal systems/mtrol en JS ausente", { "assets/ui/icon.webp": null }, /RUNTIME_REFERENCE_MISSING:assets\/ui\/icon\.webp/],
  ["import fuera del paquete", { "scripts/core/a.js": 'import "../../../fuera.js";\nexport const a = 1;\n' }, /MODULE_REFERENCE_MISSING:!outside/]
];

for (const [label, mutation, pattern] of F01_MUTATIONS) {
  test(`R2-02 dependencia runtime ausente bloquea antes de escribir el ZIP: ${label}`, () => {
    const { dir, sha } = mutatedFixture(mutation);
    const out = outDir();
    try {
      assertBlockedBeforeWrite(() => build.buildPackage({ repo: dir, ref: sha, outDir: out, manifest: MINI_MANIFEST }), pattern, out);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  });
}

test("R2-03 un placeholder o texto de ejemplo en plantilla no es dependencia (no bloquea)", () => {
  // MINI_FILES ya contiene placeholder="systems/mtrol/assets/skills/no-existe.webp"; R2-01 arma igual.
  const { dir, sha } = makeTempRepo(MINI_FILES);
  try {
    const expected = build.computeExpectedPackage({ repo: dir, ref: sha, manifest: MINI_MANIFEST });
    assert.ok(!expected.contents.some((c) => c.path.includes("no-existe")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("R2-04 inventario nominal: 37 assets del Astrolabio con ruta y SHA-256 que coinciden con el commit", () => {
  const manifest = loadPackageManifest(REAL_MANIFEST);
  const nominal = manifest.required.nominal;
  assert.equal(nominal.length, 37);
  const head = git(REPO_ROOT, ["rev-parse", "HEAD"]);
  const tree = git(REPO_ROOT, ["ls-tree", "-r", head, "--", "assets/ui/hud/astrolabio/"]).split("\n").map((l) => {
    const [meta, path] = l.split("\t");
    return { path, object: meta.split(" ")[2] };
  });
  assert.deepEqual(nominal.map((n) => n.path).sort(), tree.map((t) => t.path).sort());
  for (const t of tree) {
    const data = execFileSync("git", ["cat-file", "blob", t.object], { cwd: REPO_ROOT, maxBuffer: 1 << 30 });
    assert.equal(nominal.find((n) => n.path === t.path).sha256, sha256(data), t.path);
  }
});

const REAL_MUTATIONS = [
  ["action-engine.js ausente (importado desde scripts/core/init.js)",
    ({ g }) => g(["rm", "--cached", "-q", "scripts/actions/action-engine.js"]),
    /MODULE_REFERENCE_MISSING:scripts\/actions\/action-engine\.js/],
  ["personaje-sheet.html ausente (referenciada desde personaje-sheet.js)",
    ({ g }) => g(["rm", "--cached", "-q", "templates/actors/personaje-sheet.html"]),
    /RUNTIME_REFERENCE_MISSING:templates\/actors\/personaje-sheet\.html/],
  ["astrolabio-carmesi.webp sustituido manteniendo 37 entradas",
    ({ g }) => {
      const blob = g(["hash-object", "-w", "--stdin"], "SUSTITUTO");
      g(["update-index", "--cacheinfo", `100644,${blob},assets/ui/hud/astrolabio/astrolabio-carmesi.webp`]);
    },
    /REQUIRED_NOMINAL_MISMATCH:assets\/ui\/hud\/astrolabio\/astrolabio-carmesi\.webp/]
];

for (const [label, mutate, pattern] of REAL_MUTATIONS) {
  test(`R2-05 árbol fuente real mutado bloquea el empaquetado antes de escribir: ${label}`, () => {
    const { dir, commit } = mutatedRealCommit(mutate);
    const out = outDir();
    try {
      const manifest = loadPackageManifest(REAL_MANIFEST);
      assertBlockedBeforeWrite(() => build.buildPackage({ repo: dir, ref: commit, outDir: out, manifest }), pattern, out);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  });
}

// ---------- D12-F02: cabecera local vs directorio central ----------

function twoEntryZip() {
  return writeZip([
    { path: "system.json", data: Buffer.from('{"id":"mtrol"}') },
    { path: "styles/a.css", data: Buffer.from("a{}".repeat(200)) }
  ]);
}

const F02_CORRUPTIONS = [
  ["nombre local alterado", (z) => { z[30] = "S".charCodeAt(0); }, /ZIP_LOCAL_CENTRAL_MISMATCH: system\.json \(name\)/],
  ["método local alterado", (z) => { z.writeUInt16LE(z.readUInt16LE(8) === 8 ? 0 : 8, 8); }, /ZIP_LOCAL_CENTRAL_MISMATCH: system\.json \(.*method/],
  ["flags locales alterados", (z) => { z.writeUInt16LE(z.readUInt16LE(6) & ~0x800, 6); }, /ZIP_LOCAL_CENTRAL_MISMATCH: system\.json \(.*flags/],
  ["bytes sobrantes después del EOCD", (z) => Buffer.concat([z, Buffer.from("XX")]), /ZIP_TRAILING_BYTES/],
  ["offset del directorio central fuera de límites", (z) => {
    const eocd = z.length - 22;
    z.writeUInt32LE(z.readUInt32LE(eocd + 16) - 1, eocd + 16);
  }, /ZIP_CENTRAL_DIRECTORY_BOUNDS|ZIP_BAD_CENTRAL_HEADER/],
  ["bytes ocultos entre entradas", (z) => {
    // Inserta 4 bytes antes del directorio central y corrige offsets del EOCD.
    const eocd = z.length - 22;
    const cdOffset = z.readUInt32LE(eocd + 16);
    const out = Buffer.concat([z.subarray(0, cdOffset), Buffer.from("HIDE"), z.subarray(cdOffset)]);
    out.writeUInt32LE(cdOffset + 4, out.length - 22 + 16);
    return out;
  }, /ZIP_UNACCOUNTED_BYTES/]
];

for (const [label, corrupt, pattern] of F02_CORRUPTIONS) {
  test(`R2-06 ZIP estructuralmente incoherente da error de integridad explícito: ${label}`, () => {
    let zip = twoEntryZip();
    zip = corrupt(zip) ?? zip;
    assert.throws(() => readZip(zip), pattern);
    const errors = build.verifyArchiveAgainstExpected(zip, [
      { path: "system.json", data: Buffer.from('{"id":"mtrol"}') },
      { path: "styles/a.css", data: Buffer.from("a{}".repeat(200)) }
    ]);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, "ZIP_UNREADABLE");
    assert.match(errors[0].detail, pattern);
  });
}

test("R2-07 el ZIP propio sigue siendo legible tras las verificaciones estrictas", () => {
  const entries = readZip(twoEntryZip());
  assert.deepEqual(entries.map((e) => e.path), ["system.json", "styles/a.css"]);
});

// ---------- D12-F03: SHA inmutable ----------

test("R2-08 resolveCommit en modo release rechaza refs móviles y SHA abreviados; dev los acepta", () => {
  const head = git(REPO_ROOT, ["rev-parse", "HEAD"]);
  for (const ref of ["HEAD", "develop", head.slice(0, 12), head.toUpperCase(), `${head}^{commit}`]) {
    assert.throws(() => resolveCommit(REPO_ROOT, ref), /PACKAGE_REF_NOT_IMMUTABLE/, ref);
  }
  assert.equal(resolveCommit(REPO_ROOT, head), head);
  assert.equal(resolveCommit(REPO_ROOT, "HEAD", { allowRef: true }), head);
});

test("R2-09 la CLI en modo release (por defecto) rechaza --sha HEAD con exit 2 antes de leer el árbol", () => {
  const r = spawnSync(process.execPath, [CLI, "verify", "--sha", "HEAD", "--zip", join(tmpdir(), "no-existe.zip")], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /PACKAGE_REF_NOT_IMMUTABLE/);
});

// ---------- D12-F04: builder y política ----------

test("R2-10 la CLI en modo release rechaza --manifest", () => {
  const head = git(REPO_ROOT, ["rev-parse", "HEAD"]);
  const r = spawnSync(process.execPath, [CLI, "list", "--sha", head, "--manifest", REAL_MANIFEST], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /PACKAGE_MANIFEST_OVERRIDE/);
});

test("R2-11 describeBuilder registra commit, árbol de tools/release, política y detecta builder sucio", () => {
  const { dir } = makeTempRepo({ "tools/release/package-manifest.json": JSON.stringify(MINI_MANIFEST), "tools/release/x.mjs": "//\n" });
  try {
    const manifest = loadPackageManifest(join(dir, "tools/release/package-manifest.json"));
    const clean = build.describeBuilder({ builderRepo: dir, manifest });
    assert.equal(clean.clean, true);
    assert.equal(clean.commit, git(dir, ["rev-parse", "HEAD"]));
    assert.equal(clean.toolsTree, git(dir, ["rev-parse", "HEAD:tools/release"]));
    assert.equal(clean.node, process.version);
    assert.match(clean.policySha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(clean.policy.map((p) => p.file), ["package-manifest.json"]);
    writeFileSync(join(dir, "tools/release/x.mjs"), "// cambiado\n");
    assert.equal(build.describeBuilder({ builderRepo: dir, manifest }).clean, false, "modificado");
    git(dir, ["checkout", "--", "tools/release/x.mjs"]);
    writeFileSync(join(dir, "tools/release/nuevo.mjs"), "//\n");
    assert.equal(build.describeBuilder({ builderRepo: dir, manifest }).clean, false, "sin seguimiento");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("R2-12 buildPackage en modo release exige builder identificado y limpio, y rechaza manifiesto sustituido", () => {
  const { dir, sha } = makeTempRepo(MINI_FILES);
  const out = outDir();
  try {
    const call = (extra) => build.buildPackage({ repo: dir, ref: sha, outDir: out, manifest: MINI_MANIFEST, mode: "release", ...extra });
    assertBlockedBeforeWrite(() => call({}), /PACKAGE_BUILDER_UNIDENTIFIED/, out);
    assertBlockedBeforeWrite(() => call({ builder: { clean: false } }), /PACKAGE_BUILDER_DIRTY/, out);
    assertBlockedBeforeWrite(() => build.buildPackage({ repo: dir, ref: sha, outDir: out, manifest: { ...MINI_MANIFEST, overridden: true }, mode: "release", builder: { clean: true } }), /PACKAGE_MANIFEST_OVERRIDE/, out);
    assertBlockedBeforeWrite(() => call({ ref: "HEAD", builder: { clean: true } }), /PACKAGE_REF_NOT_IMMUTABLE/, out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test("R2-13 doble build: inventarios comparables por commit, política, builder, Node y digest; dev no es certificable", () => {
  const { dir, sha } = makeTempRepo(MINI_FILES);
  const outs = [outDir(), outDir(), outDir()];
  try {
    const builder = { commit: "b".repeat(40), toolsTree: "c".repeat(40), clean: true, node: process.version, policy: [], policySha256: "d".repeat(64) };
    const a = build.buildPackage({ repo: dir, ref: sha, outDir: outs[0], manifest: MINI_MANIFEST, mode: "release", builder });
    const b = build.buildPackage({ repo: dir, ref: sha, outDir: outs[1], manifest: MINI_MANIFEST, mode: "release", builder });
    const invA = JSON.parse(readFileSync(a.inventoryPath, "utf8"));
    const invB = JSON.parse(readFileSync(b.inventoryPath, "utf8"));
    assert.equal(invA.mode, "release");
    assert.equal(invA.certifiable, true);
    assert.equal(invA.requestedRef, sha);
    assert.equal(invA.commit, sha);
    assert.deepEqual(invA.builder, builder);
    assert.deepEqual(build.compareInventories(invA, invB), { equivalent: true, differences: [] });
    const c = build.buildPackage({ repo: dir, ref: "HEAD", outDir: outs[2], manifest: MINI_MANIFEST, mode: "dev", builder: { ...builder, policySha256: "e".repeat(64) } });
    const invC = JSON.parse(readFileSync(c.inventoryPath, "utf8"));
    assert.equal(invC.certifiable, false);
    assert.equal(invC.requestedRef, "HEAD");
    assert.equal(invC.zip.sha256, invA.zip.sha256, "mismo commit → mismo ZIP");
    const cmp = build.compareInventories(invA, invC);
    assert.equal(cmp.equivalent, false);
    assert.deepEqual(cmp.differences.map((d) => d.field), ["policySha256"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    for (const o of outs) rmSync(o, { recursive: true, force: true });
  }
});

// ---------- D12-F05: symlink real ----------

test("R2-14 symlink versionado (modo 120000 creado por índice git, sin symlink del sistema) se rechaza en cualquier plataforma", () => {
  const { dir } = makeTempRepo(MINI_FILES);
  const out = outDir();
  try {
    const blob = git(dir, ["hash-object", "-w", "--stdin"], "../system.json");
    git(dir, ["update-index", "--add", "--cacheinfo", `120000,${blob},assets/link.json`]);
    git(dir, ["commit", "-q", "-m", "symlink"]);
    const sha = git(dir, ["rev-parse", "HEAD"]);
    assert.match(git(dir, ["ls-tree", sha, "assets/link.json"]), /^120000 blob /);
    assertBlockedBeforeWrite(() => build.buildPackage({ repo: dir, ref: sha, outDir: out, manifest: MINI_MANIFEST }), /PACKAGE_UNSUPPORTED_ENTRY/, out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

