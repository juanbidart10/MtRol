#!/usr/bin/env node
// D-12 / AST-08 — arma o verifica mtrol.zip desde un commit fijado. No publica nada.
//
//   node tools/release/build-package.mjs build  --sha <commit> --out <dir>
//   node tools/release/build-package.mjs verify --sha <commit> --zip <ruta/mtrol.zip>
//   node tools/release/build-package.mjs list   --sha <commit>
//
// Exit 0 = PASS, 1 = FAIL de verificación, 2 = error de uso o de entrada.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadPackageManifest } from "./lib/package-policy.mjs";
import { buildPackage, computeExpectedPackage, verifyPackage } from "./lib/package-build.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i];
    if (!key?.startsWith("--") || rest[i + 1] === undefined) throw new Error(`USAGE: argumento inválido ${key ?? ""}`);
    opts[key.slice(2)] = rest[i + 1];
  }
  return { command, opts };
}

function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
    if (!parsed.opts.sha) throw new Error("USAGE: --sha es obligatorio (se arma desde un commit, nunca desde el working tree)");
  } catch (err) {
    console.error(err.message);
    return 2;
  }
  const { command, opts } = parsed;
  const manifest = loadPackageManifest(opts.manifest ? resolve(opts.manifest) : join(HERE, "package-manifest.json"));
  try {
    if (command === "build") {
      if (!opts.out) throw new Error("USAGE: build requiere --out <dir>");
      const r = buildPackage({ repo: REPO, ref: opts.sha, outDir: resolve(opts.out), manifest });
      console.log(JSON.stringify({ result: r.errors.length ? "FAIL" : "PASS", commit: r.commit, zip: r.zip, files: r.files, errors: r.errors, inventory: r.inventoryPath }, null, 2));
      return r.errors.length ? 1 : 0;
    }
    if (command === "verify") {
      if (!opts.zip) throw new Error("USAGE: verify requiere --zip <ruta>");
      const r = verifyPackage({ repo: REPO, ref: opts.sha, zipPath: resolve(opts.zip), manifest });
      console.log(JSON.stringify({ result: r.errors.length ? "FAIL" : "PASS", ...r }, null, 2));
      return r.errors.length ? 1 : 0;
    }
    if (command === "list") {
      const e = computeExpectedPackage({ repo: REPO, ref: opts.sha, manifest });
      for (const c of e.contents) console.log(c.path);
      console.error(`commit ${e.commit} · ${e.contents.length} archivos · ${e.excluded.length} excluidos`);
      return 0;
    }
    throw new Error(`USAGE: comando desconocido ${command ?? ""} (build | verify | list)`);
  } catch (err) {
    console.error(err.message);
    return 2;
  }
}

process.exitCode = main();
