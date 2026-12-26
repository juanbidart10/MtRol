#!/usr/bin/env node
// PLAT-01B — escenario de movimiento R12 (contrato docs/briefs/wave2-plat01b-movement-r12.md R3).
// Uso: node tools/qa/plat01b.mjs movement-r12 [--config <ruta>] [--json <archivo en reportRoot>]
// Reutiliza la config local y plat01a.authorized.json de PLAT-01A. Sin --unpause (exclusivo de plat01a prepare).
import { pathToFileURL } from "node:url";
import nodePath from "node:path";
import { AUTHORIZED_FILE, REPO_ROOT } from "./plat01a.mjs";
import { runMovementR12, minimalReport, SCENARIO_ID } from "./lib/scenario-movement-r12.mjs";
import { evaluateConfig } from "./lib/config.mjs";
import { EXIT, exitCodeFor } from "./lib/report.mjs";
import { pathOps } from "./lib/paths.mjs";

const USAGE = `uso: node tools/qa/plat01b.mjs ${SCENARIO_ID} [--config <ruta>] [--json <archivo en reportRoot>]`;

export function parseArgs(argv) {
  const out = { command: null, config: null, json: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--config" || a === "--json") {
      const v = argv[++i];
      if (!v || v.startsWith("--")) return { error: `${a} requiere un valor` };
      out[a.slice(2)] = v;
    } else if (a.startsWith("-")) return { error: `opción desconocida: ${a}` };
    else if (!out.command) out.command = a;
    else return { error: `argumento inesperado: ${a}` };
  }
  if (out.command !== SCENARIO_ID) return { error: `escenario inválido: ${out.command ?? "(ninguno)"}` };
  return out;
}

const readJson = async (env, p) => JSON.parse(String(await env.fs.readFile(p)));

// R6 (R2.1 A.2 nivel 2): ante una excepción, stdout recibe siempre un plat01b/1 mínimo parseable (verdict FAIL,
// failure.phase CLI_CONFIG | CLI_JSON_PATH | CLI_RUN | CLI_SERIALIZE, error original), exit 1 y nunca --json.
function emitFailure(io, phase, error, extra = {}) {
  let text;
  try { text = JSON.stringify(minimalReport({ phase, error, ...extra }), null, 2); } catch {
    text = JSON.stringify({ schema: "plat01b/1", command: SCENARIO_ID, verdict: "FAIL", failure: { phase, error: { message: "error ilegible" }, original: true }, effectsStarted: null, obligations: [], scenario: { residual: { scenarioStarted: null, unknown: true } } });
  }
  try { io.stdout(text + "\n"); } catch { /* sin salida posible */ }
  try { io.stderr(`plat01b ${SCENARIO_ID}: FAIL — ${phase}: ${String(error?.message ?? error)}\n`); } catch { /* */ }
  return EXIT.FAIL;
}
const NOT_STARTED = { effectsStarted: [], obligations: [], scenarioStarted: false };
const RUN_UNKNOWN = { effectsStarted: null, scenarioStarted: null,
  obligations: ["La corrida terminó con una excepción fuera del informe del escenario: revisar a mano el lock (`plat01a status`), receipts movement.*, saldo y posición 5/5, la about:blank propia del perfil P1 y recargar /game de P1 y del Primary."] };

// io: { env, stdout, stderr, envVars, authorizedFile? }. Misma confinación de config (I1) y --json que PLAT-01A.
export async function main(argv, io) {
  const { env } = io;
  const args = parseArgs(argv);
  if (args.error) { io.stderr(`${args.error}\n${USAGE}\n`); return EXIT.USAGE; }
  const configPath = args.config ?? io.envVars?.PLAT01A_CONFIG;
  if (!configPath) { io.stderr(`falta la config: --config <ruta> o PLAT01A_CONFIG\n${USAGE}\n`); return EXIT.USAGE; }
  let phase = "CLI_CONFIG";
  let jsonTarget = null;
  let report;
  try {
    const ops = pathOps(env);
    const configCanon = await ops.canonical(configPath);
    if (ops.inside(configCanon.path, env.repoRoot)) { io.stderr("la config local debe estar fuera del repo (I1)\n"); return EXIT.USAGE; }
    let config = null, authorized = null;
    try { config = await readJson(env, configCanon.path); } catch (error) { io.stderr(`config ilegible: ${error.message}\n`); }
    try { authorized = await readJson(env, io.authorizedFile ?? AUTHORIZED_FILE); } catch (error) { io.stderr(`plat01a.authorized.json ilegible: ${error.message}\n`); }

    if (args.json) {
      phase = "CLI_JSON_PATH";
      const pre = await evaluateConfig(env, config, authorized);
      if (!pre.ctx) io.stderr("--json omitido: C0 FAIL (no se puede confinar el informe)\n");
      else {
        const ctx = pre.ctx;
        const target = (await ops.canonical(args.json)).path;
        const forbidden = [env.repoRoot, ctx.dataPath, ctx.backupRoot, ctx.stateDir, ...Object.values(ctx.authorizedWorldDirs ?? {})];
        if (!ops.inside(target, ctx.reportRoot, { strict: true }) || forbidden.some(d => d && ops.inside(target, d))) {
          io.stderr(`--json debe estar dentro de reportRoot (${ctx.reportRoot})\n`);
          return EXIT.USAGE;
        }
        jsonTarget = { path: target, reportRoot: ctx.reportRoot };
      }
    }
    phase = "CLI_RUN";
    ({ report } = await runMovementR12(env, { config, authorized }));
  } catch (error) {
    return emitFailure(io, phase, error, phase === "CLI_RUN" ? RUN_UNKNOWN : NOT_STARTED);
  }

  let text;
  try {
    text = JSON.stringify(report, null, 2);
    if (typeof text !== "string") throw new Error("el informe no es serializable");
  } catch (error) {
    // Se conservan efectos, obligaciones y scenarioStarted del informe original (sólo valores primitivos).
    const extra = { effectsStarted: null, obligations: RUN_UNKNOWN.obligations, scenarioStarted: null };
    try {
      if (Array.isArray(report?.effectsStarted)) extra.effectsStarted = report.effectsStarted.map(String);
      if (Array.isArray(report?.obligations)) extra.obligations = [...report.obligations.map(String), ...RUN_UNKNOWN.obligations];
      if (typeof report?.scenario?.residual?.scenarioStarted === "boolean") extra.scenarioStarted = report.scenario.residual.scenarioStarted;
      extra.startedAt = typeof report?.startedAt === "string" ? report.startedAt : null;
    } catch { /* se emite lo que haya */ }
    return emitFailure(io, "CLI_SERIALIZE", error, extra);
  }
  io.stdout(text + "\n");
  if (jsonTarget) {
    try {
      await env.fs.mkdir(jsonTarget.reportRoot, { recursive: true });
      await env.fs.writeFile(jsonTarget.path, text, { flag: "wx" });
    } catch (error) {
      io.stderr(`no se escribió --json (${error.code ?? error.message}); no se sobrescribe\n`);
    }
  }
  try {
    const summary = report.blockers.map(b => `${b.check}:${b.code}${b.profile ? `@${b.profile}` : ""}`).join(", ");
    io.stderr(`plat01b ${SCENARIO_ID}: ${report.verdict}${summary ? ` — ${summary}` : ""} (${report.metrics.totalMs} ms)\n`);
  } catch { /* el resumen es opcional; el informe ya salió por stdout */ }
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
    process.stderr.write(`plat01b: error inesperado: ${error?.stack ?? error}\n`);
    code = EXIT.FAIL;
  }
  process.exitCode = code;
}
