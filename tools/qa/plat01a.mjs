#!/usr/bin/env node
// PLAT-01A — preflight y control del entorno QA (contrato docs/briefs/wave2-plat01a-preflight.md R5).
// Uso: node tools/qa/plat01a.mjs <status|backup|start|stop|prepare> [--config <ruta>] [--json <archivo>] [--unpause]
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import nodePath from "node:path";
import { runCommand, COMMANDS } from "./lib/harness.mjs";
import { evaluateConfig } from "./lib/config.mjs";
import { EXIT, exitCodeFor } from "./lib/report.mjs";
import { pathOps } from "./lib/paths.mjs";

const HERE = nodePath.dirname(fileURLToPath(import.meta.url));
export const AUTHORIZED_FILE = nodePath.join(HERE, "plat01a.authorized.json");
export const REPO_ROOT = nodePath.resolve(HERE, "..", "..");
const USAGE = "uso: node tools/qa/plat01a.mjs <status|backup|start|stop|prepare> [--config <ruta>] [--json <archivo en reportRoot>] [--unpause (sólo prepare)]";

export function parseArgs(argv) {
  const out = { command: null, config: null, json: null, unpause: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--config" || a === "--json") {
      const v = argv[++i];
      if (!v || v.startsWith("--")) return { error: `${a} requiere un valor` };
      out[a.slice(2)] = v;
    } else if (a === "--unpause") out.unpause = true;
    else if (a.startsWith("-")) return { error: `opción desconocida: ${a}` };
    else if (!out.command) out.command = a;
    else return { error: `argumento inesperado: ${a}` };
  }
  if (!COMMANDS.includes(out.command)) return { error: `comando inválido: ${out.command ?? "(ninguno)"}` };
  if (out.unpause && out.command !== "prepare") return { error: "--unpause sólo es válido con prepare" };
  return out;
}

async function readJson(env, p) {
  return JSON.parse(String(await env.fs.readFile(p)));
}

// io: { env, stdout(str), stderr(str), envVars }
export async function main(argv, io) {
  const { env } = io;
  const args = parseArgs(argv);
  if (args.error) {
    io.stderr(`${args.error}\n${USAGE}\n`);
    return EXIT.USAGE;
  }
  const configPath = args.config ?? io.envVars?.PLAT01A_CONFIG;
  if (!configPath) {
    io.stderr(`falta la config: --config <ruta> o PLAT01A_CONFIG\n${USAGE}\n`);
    return EXIT.USAGE;
  }
  const ops = pathOps(env);
  const configCanon = await ops.canonical(configPath);
  if (ops.inside(configCanon.path, env.repoRoot)) {
    io.stderr("la config local debe estar fuera del repo (I1)\n");
    return EXIT.USAGE;
  }
  let config = null;
  try {
    config = await readJson(env, configCanon.path);
  } catch (error) {
    io.stderr(`config ilegible: ${error.message}\n`);
    config = null;
  }
  let authorized = null;
  try {
    authorized = await readJson(env, io.authorizedFile ?? AUTHORIZED_FILE);
  } catch (error) {
    io.stderr(`plat01a.authorized.json ilegible: ${error.message}\n`);
  }

  // --json: sólo dentro de reportRoot (y nunca en repo/mundo/respaldos/stateDir). Se valida antes de actuar.
  let jsonTarget = null;
  if (args.json) {
    const pre = await evaluateConfig(env, config, authorized);
    if (pre.ctx) {
      const target = (await ops.canonical(args.json)).path;
      const ctx = pre.ctx;
      const forbidden = [env.repoRoot, ctx.dataPath, ctx.backupRoot, ctx.stateDir, ...Object.values(ctx.authorizedWorldDirs ?? {})];
      if (!ops.inside(target, ctx.reportRoot, { strict: true }) || forbidden.some(d => d && ops.inside(target, d))) {
        io.stderr(`--json debe estar dentro de reportRoot (${ctx.reportRoot})\n`);
        return EXIT.USAGE;
      }
      jsonTarget = { path: target, reportRoot: ctx.reportRoot };
    } else {
      io.stderr("--json omitido: C0 FAIL (no se puede confinar el informe)\n");
    }
  }

  const { report } = await runCommand(env, { command: args.command, config, authorized, unpause: args.unpause });
  const text = JSON.stringify(report, null, 2);
  io.stdout(text + "\n");
  if (jsonTarget) {
    try {
      await env.fs.mkdir(jsonTarget.reportRoot, { recursive: true });
      await env.fs.writeFile(jsonTarget.path, text, { flag: "wx" });
    } catch (error) {
      io.stderr(`no se escribió --json (${error.code ?? error.message}); no se sobrescribe\n`);
    }
  }
  const summary = report.blockers.map(b => `${b.check}:${b.code}${b.profile ? `@${b.profile}` : ""}`).join(", ");
  io.stderr(`plat01a ${args.command}: ${report.verdict}${summary ? ` — ${summary}` : ""}\n`);
  return exitCodeFor(report.verdict);
}

const invoked = process.argv[1] && pathToFileURL(nodePath.resolve(process.argv[1])).href === import.meta.url;
if (invoked) {
  const { createRealEnv } = await import("./lib/real-env.mjs");
  let code;
  try {
    const env = createRealEnv({ repoRoot: REPO_ROOT });
    code = await main(process.argv.slice(2), { env, envVars: process.env, stdout: s => process.stdout.write(s), stderr: s => process.stderr.write(s) });
  } catch (error) {
    process.stderr.write(`plat01a: error inesperado: ${error?.stack ?? error}\n`);
    code = EXIT.FAIL;
  }
  process.exitCode = code;
}
