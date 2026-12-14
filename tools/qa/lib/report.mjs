// PLAT-01A — modelo de chequeos, agregación y salida (contrato §6/§8).
export const SCHEMA = "plat01a/2";
export const EXIT = Object.freeze({ READY: 0, FAIL: 1, BLOCKED: 2, USAGE: 64 });
export const STATUS = Object.freeze({ PASS: "PASS", BLOCKED: "BLOCKED", FAIL: "FAIL", SKIP: "SKIP" });

// Comandos que bloquea cada chequeo (§6). Los chequeos de operación (LOCK/START/STOP/BACKUP/UNPAUSE)
// sólo aparecen en el comando que los ejecuta.
export const GATES = Object.freeze({
  C0: ["status", "backup", "start", "stop", "prepare"],
  C1: ["prepare"],
  C2: ["prepare"],
  "C3-D": ["start", "prepare"],
  "C3-H": ["start", "prepare"],
  "C4-D": ["backup", "start", "stop", "prepare"],
  "C4-S0": ["start", "prepare"],
  "C4-S1": ["prepare"],
  C5: ["start", "prepare"],
  C6: ["prepare"],
  C7: ["prepare"],
  C8: ["prepare"],
  C9: ["prepare"],
  C10: ["prepare"],
  LOCK: ["backup", "start", "stop", "prepare"],
  BACKUP: ["backup"],
  START: ["start", "prepare"],
  STOP: ["stop"],
  UNPAUSE: ["prepare"]
});

export function check(id, status, { code = null, evidence = {}, action = null, blockers = null } = {}) {
  const out = { id, status, evidence, gates: GATES[id] ?? [] };
  if (code) out.code = code;
  if (action) out.action = action;
  if (blockers) out.blockers = blockers;
  return out;
}

export const pass = (id, evidence = {}) => check(id, STATUS.PASS, { evidence });
export const skip = (id, reason, evidence = {}) => check(id, STATUS.SKIP, { evidence: { reason, ...evidence } });
export const blocked = (id, code, action, evidence = {}, blockers = null) =>
  check(id, STATUS.BLOCKED, { code, action, evidence, blockers });
export const fail = (id, code, action, evidence = {}, blockers = null) =>
  check(id, STATUS.FAIL, { code, action, evidence, blockers });

export function aggregate(checks) {
  if (checks.some(c => c.status === STATUS.FAIL)) return "FAIL";
  if (checks.some(c => c.status === STATUS.BLOCKED)) return "BLOCKED";
  return "READY";
}

export function exitCodeFor(verdict) {
  return EXIT[verdict] ?? EXIT.FAIL;
}

export function collectBlockers(checks) {
  const out = [];
  for (const c of checks) {
    if (c.status !== STATUS.FAIL && c.status !== STATUS.BLOCKED) continue;
    if (Array.isArray(c.blockers) && c.blockers.length) {
      for (const b of c.blockers) out.push({ code: b.code ?? c.code, check: c.id, ...(b.profile ? { profile: b.profile } : {}), action: b.action ?? c.action ?? null });
    } else {
      out.push({ code: c.code ?? "NO_EVIDENCE", check: c.id, action: c.action ?? null });
    }
  }
  return out;
}

export function buildReport({ command, startedAt, finishedAt, config, checks, clients = [], processes = {}, backups = {} }) {
  const verdict = aggregate(checks);
  return {
    schema: SCHEMA,
    command,
    startedAt,
    finishedAt,
    config: config ? { origin: config.origin, worldId: config.worldId, expected: config.expected } : null,
    verdict,
    checks,
    blockers: collectBlockers(checks),
    clients,
    processes: { registered: null, alive: false, revalidated: false, ...processes },
    backups: { latest: null, verified: false, partials: [], ...backups }
  };
}

// Lista acotada para evidencias (evita informes gigantes).
export function capped(list, max = 50) {
  return list.length > max ? { count: list.length, items: list.slice(0, max), truncated: true } : { count: list.length, items: list };
}
