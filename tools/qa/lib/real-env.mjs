// PLAT-01A — adaptadores reales (Node 22, sin dependencias): fs, procesos, git, HTTP y CDP.
// Windows es la plataforma objetivo (entorno aislado de QA); Linux se soporta para desarrollo.
import fsp from "node:fs/promises";
import nodePath from "node:path";
import { execFile, spawn as cpSpawn } from "node:child_process";

const run = (file, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(file, args, { maxBuffer: 256 * 1024 * 1024, windowsHide: true, encoding: opts.encoding ?? "utf8", ...opts }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stdout, stderr }));
    else resolve(stdout);
  });
});
const toInt = v => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`PID/puerto inválido: ${v}`);
  return n;
};

// Reglas de CommandLineToArgvW (las mismas que usa Node para citar argumentos en Windows).
export function parseWindowsCommandLine(s) {
  const args = [];
  let i = 0;
  const n = s?.length ?? 0;
  while (i < n) {
    while (i < n && /\s/.test(s[i])) i++;
    if (i >= n) break;
    let arg = "";
    let inQ = false;
    while (i < n && (inQ || !/\s/.test(s[i]))) {
      if (s[i] === "\\") {
        let bs = 0;
        while (i < n && s[i] === "\\") { bs++; i++; }
        if (s[i] === "\"") {
          arg += "\\".repeat(Math.floor(bs / 2));
          if (bs % 2) { arg += "\""; i++; }
        } else arg += "\\".repeat(bs);
      } else if (s[i] === "\"") {
        if (inQ && s[i + 1] === "\"") { arg += "\""; i += 2; } else { inQ = !inQ; i++; }
      } else { arg += s[i]; i++; }
    }
    args.push(arg);
  }
  return args;
}

// Inverso de CommandLineToArgvW: cita un argumento para la línea de comando de Windows.
export function quoteWindowsArg(a) {
  a = String(a);
  if (a && !/[\s"]/.test(a)) return a;
  let out = "\"";
  let bs = 0;
  for (const ch of a) {
    if (ch === "\\") { bs++; continue; }
    if (ch === "\"") { out += "\\".repeat(bs * 2 + 1) + "\""; bs = 0; continue; }
    out += "\\".repeat(bs) + ch;
    bs = 0;
  }
  return out + "\\".repeat(bs * 2) + "\"";
}
const psQuote = s => "'" + String(s).replace(/'/g, "''") + "'";

// Envía Ctrl+C (SIGINT normal) a la consola propia del proceso: AttachConsole + GenerateConsoleCtrlEvent.
const CTRL_C_SCRIPT = pid => `
$sig = @"
using System; using System.Runtime.InteropServices;
public static class Plat01aCtrl {
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AttachConsole(uint p);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool FreeConsole();
  [DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(IntPtr h, bool add);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GenerateConsoleCtrlEvent(uint e, uint g);
}
"@
Add-Type -TypeDefinition $sig
[Plat01aCtrl]::FreeConsole() | Out-Null
if (-not [Plat01aCtrl]::AttachConsole(${pid})) { exit 3 }
[Plat01aCtrl]::SetConsoleCtrlHandler([IntPtr]::Zero, $true) | Out-Null
if (-not [Plat01aCtrl]::GenerateConsoleCtrlEvent(0, 0)) { exit 4 }
Start-Sleep -Milliseconds 300
exit 0`;

// Sin filas, Get-NetTCPConnection falla con CmdletizationQuery_NotFound (exit 1): eso, y sólo eso,
// es un puerto libre. Cualquier otro error se relanza (bloquea; nunca se asume libre).
export function windowsListenerScript(port) {
  const id = toInt(port);
  return `try { $c = @(Get-NetTCPConnection -State Listen -LocalPort ${id} -ErrorAction Stop) } catch { if ($_.FullyQualifiedErrorId -like 'CmdletizationQuery_NotFound*') { '[]'; exit 0 } else { throw } }; ConvertTo-Json -Compress -InputObject @($c | ForEach-Object { [pscustomobject]@{ pid = [int]$_.OwningProcess; address = [string]$_.LocalAddress } })`;
}

const runPowerShell = script => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);

export function windowsProc(ps = runPowerShell) {
  const parse = out => {
    const t = String(out).trim();
    if (!t) return [];
    const v = JSON.parse(t);
    return Array.isArray(v) ? v : [v];
  };
  return {
    async getProcess(pid) {
      const id = toInt(pid);
      const out = await ps(`$p = Get-CimInstance Win32_Process -Filter "ProcessId=${id}"; if ($p) { [pscustomobject]@{ pid = [int]$p.ProcessId; createdAt = $p.CreationDate.ToUniversalTime().ToString('o'); executable = $p.ExecutablePath; commandLine = $p.CommandLine } | ConvertTo-Json -Compress }`);
      const [p] = parse(out);
      if (!p) return null;
      return { pid: p.pid, createdAt: p.createdAt, executable: p.executable ?? null, args: parseWindowsCommandLine(p.commandLine ?? "").slice(1) };
    },
    async listeners(port) {
      const out = await ps(windowsListenerScript(port));
      return parse(out).map(l => ({ pid: l.pid, address: l.address }));
    },
    // Lanza con consola propia (Start-Process) para poder cerrarlo con Ctrl+C; devuelve el PID real del proceso.
    async spawn(executable, args, opts = {}) {
      const argLine = args.map(quoteWindowsArg).join(" ");
      const wd = opts.cwd ? ` -WorkingDirectory ${psQuote(opts.cwd)}` : "";
      const out = await ps(`$p = Start-Process -FilePath ${psQuote(executable)} -ArgumentList ${psQuote(argLine)}${wd} -WindowStyle Minimized -PassThru; [int]$p.Id`);
      return { pid: toInt(String(out).trim()) };
    },
    // Cierre limpio, nunca forzado: Ctrl+C a su consola; si no hay consola, taskkill SIN /F ni /T.
    async terminate(pid) {
      const id = toInt(pid);
      try {
        await ps(CTRL_C_SCRIPT(id));
        return { ok: true, method: "ctrl-c" };
      } catch {
        try {
          await run("taskkill.exe", ["/PID", String(id)]);
          return { ok: true, method: "taskkill" };
        } catch (error) {
          return { ok: false, output: String(error.stderr ?? error.message) };
        }
      }
    }
  };
}

function decodeProcIp(hex, v6) {
  if (!v6) return hex.match(/../g).reverse().map(b => parseInt(b, 16)).join(".");
  const words = hex.match(/.{8}/g).map(w => w.match(/../g).reverse().join(""));
  const full = words.join("");
  if (/^0{32}$/.test(full)) return "::";
  if (full === "00000000000000000000000000000001") return "::1";
  if (full.startsWith("00000000000000000000ffff")) return "::ffff:" + full.slice(24).match(/../g).map(b => parseInt(b, 16)).join(".");
  return full.match(/.{4}/g).join(":");
}

function linuxProc() {
  return {
    async getProcess(pid) {
      const id = toInt(pid);
      try {
        const stat = await fsp.readFile(`/proc/${id}/stat`, "utf8");
        const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        const createdAt = fields[19]; // starttime (campo 22)
        const executable = await fsp.readlink(`/proc/${id}/exe`).catch(() => null);
        const cmd = (await fsp.readFile(`/proc/${id}/cmdline`, "utf8")).split("\0").filter((x, i, a) => i < a.length - 1 || x);
        return { pid: id, createdAt, executable, args: cmd.slice(1) };
      } catch {
        return null;
      }
    },
    // /proc/net/tcp{,6} (estado 0A = LISTEN) + inodo → PID vía /proc/<pid>/fd.
    async listeners(port) {
      const id = toInt(port);
      const inodes = new Map();
      for (const [file, v6] of [["/proc/net/tcp", false], ["/proc/net/tcp6", true]]) {
        const text = await fsp.readFile(file, "utf8").catch(() => "");
        for (const line of text.split("\n").slice(1)) {
          const cols = line.trim().split(/\s+/);
          if (cols.length < 10 || cols[3] !== "0A") continue;
          const [hexIp, hexPort] = cols[1].split(":");
          if (parseInt(hexPort, 16) !== id) continue;
          inodes.set(cols[9], decodeProcIp(hexIp, v6));
        }
      }
      if (!inodes.size) return [];
      const res = [];
      for (const pid of (await fsp.readdir("/proc")).filter(n => /^\d+$/.test(n))) {
        const fds = await fsp.readdir(`/proc/${pid}/fd`).catch(() => []);
        for (const fd of fds) {
          const link = await fsp.readlink(`/proc/${pid}/fd/${fd}`).catch(() => "");
          const m = /^socket:\[(\d+)\]$/.exec(link);
          if (m && inodes.has(m[1])) res.push({ pid: Number(pid), address: inodes.get(m[1]) });
        }
      }
      return res;
    },
    async terminate(pid) {
      process.kill(toInt(pid), "SIGTERM");
      return { ok: true };
    }
  };
}

function git() {
  return {
    async lsTree(repo, sha) {
      const out = await run("git", ["-C", repo, "ls-tree", "-r", "-z", "--full-tree", sha]);
      return out.split("\0").filter(Boolean).map(line => {
        const tab = line.indexOf("\t");
        const [mode, type, object] = line.slice(0, tab).split(" ");
        return { mode, type, object, path: line.slice(tab + 1) };
      });
    },
    revParseHead: dir => run("git", ["-C", dir, "rev-parse", "HEAD"]),
    statusPorcelain: dir => run("git", ["-C", dir, "status", "--porcelain", "--untracked-files=normal"]),
    readBlobs(repo, ids) {
      return new Promise((resolve, reject) => {
        const child = cpSpawn("git", ["-C", repo, "cat-file", "--batch"], { windowsHide: true });
        const chunks = [];
        child.stdout.on("data", c => chunks.push(c));
        child.on("error", reject);
        child.on("close", code => {
          if (code !== 0) return reject(new Error(`git cat-file salió con ${code}`));
          const buf = Buffer.concat(chunks);
          const map = new Map();
          let pos = 0;
          while (pos < buf.length) {
            const nl = buf.indexOf(10, pos);
            const header = buf.subarray(pos, nl).toString();
            const [oid, type, size] = header.split(" ");
            pos = nl + 1;
            if (type === "missing" || size === undefined) continue;
            const len = Number(size);
            map.set(oid, Buffer.from(buf.subarray(pos, pos + len)));
            pos += len + 1;
          }
          resolve(map);
        });
        child.stdin.end(ids.join("\n") + "\n");
      });
    }
  };
}

function cdpCall(wsUrl, method, params, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => { try { ws.close(); } catch { /* */ } reject(new Error(`CDP timeout ${method}`)); }, timeoutMs);
    ws.addEventListener("open", () => ws.send(JSON.stringify({ id: 1, method, params })));
    ws.addEventListener("message", ev => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id !== 1) return;
      clearTimeout(timer);
      ws.close();
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    });
    ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error(`CDP error ${method}`)); });
  });
}

// PLAT-01B §7: sesión CDP persistente (eventos de consola y bindings de visibilidad). Sin dependencias:
// WebSocket global de Node 22. send() resuelve por id; on() registra oyentes de eventos.
// R6 (A-S1, R2.2 A1.3.2): el evento close del websocket se escucha desde la construcción y su estado se conserva
// en todos los caminos (closeState). close() devuelve una promesa idempotente que nunca rechaza y resuelve con
// closeState al llegar el evento close o al vencer confirmTimeoutMs. Errores tipados {kind} en send/evaluate.
export function openCdpSession(wsUrl, { timeoutMs = 15000, confirmTimeoutMs = 5000, WebSocketImpl = globalThis.WebSocket } = {}) {
  return new Promise((resolve, reject) => {
    const closeState = { requested: false, requestedAt: null, closed: false, closedAt: null, code: null, reason: null, wasClean: null, kind: null };
    const snapshot = () => ({ ...closeState });
    const typed = (kind, message, original) => Object.assign(new Error(message), { kind }, original !== undefined ? { original } : {});
    const pending = new Map();
    const listeners = new Map();
    let nextId = 1;
    let opened = false;
    let settled = false;
    let closePromise = null;
    let resolveClose = null;
    let confirmTimer = null;
    let ws = null;
    const fail = error => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); } pending.clear(); };
    const finishClose = () => {
      if (!resolveClose) return;
      clearTimeout(confirmTimer);
      const done = resolveClose;
      resolveClose = null;
      done(snapshot());
    };
    const openFailed = error => {
      clearTimeout(openTimer);
      closeState.kind = "OPEN_FAILED";
      error.closeState = snapshot();
      if (!settled) { settled = true; reject(error); }
    };
    const session = {
      get closeState() { return snapshot(); },
      send(method, params = {}) {
        if (closeState.requested || closeState.closed) return Promise.reject(typed("CLOSED", `CDP cerrado (${method})`));
        const id = nextId++;
        return new Promise((res, rej) => {
          const timer = setTimeout(() => { pending.delete(id); rej(typed("TIMEOUT", `CDP timeout ${method}`)); }, timeoutMs);
          pending.set(id, { resolve: res, reject: rej, timer, method });
          try { ws.send(JSON.stringify({ id, method, params })); } catch (error) {
            clearTimeout(timer);
            pending.delete(id);
            rej(typed("TRANSPORT", `CDP envío fallido (${method}): ${String(error?.message ?? error)}`, String(error?.message ?? error)));
          }
        });
      },
      on(event, fn) { listeners.set(event, [...(listeners.get(event) ?? []), fn]); },
      async evaluate(expression) {
        const r = await session.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        if (r?.exceptionDetails) throw typed("PROTOCOL", r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "excepción");
        return r?.result?.value;
      },
      // R7 (A-P1-01): close({confirmTimeoutMs}) acepta el presupuesto del escenario para esta confirmación.
      close({ confirmTimeoutMs: closeBudgetMs } = {}) {
        if (closePromise) return closePromise;
        const budgetMs = Number.isFinite(closeBudgetMs) && closeBudgetMs > 0 ? closeBudgetMs : confirmTimeoutMs;
        closePromise = new Promise(res => {
          const already = closeState.closed;
          closeState.requested = true;
          closeState.requestedAt = Date.now();
          if (already) { res(snapshot()); return; } // PREMATURE_DISCONNECT u OPEN_FAILED: el pedido no lo convierte en limpieza
          resolveClose = res;
          confirmTimer = setTimeout(() => { if (!closeState.closed) closeState.kind = "CLOSE_UNCONFIRMED"; finishClose(); }, budgetMs);
          fail(typed("CLOSED", "CDP cerrado"));
          try { ws.close(); } catch { /* el plazo de confirmación decide */ }
        });
        return closePromise;
      }
    };
    const openTimer = setTimeout(() => {
      openFailed(typed("TIMEOUT", "CDP timeout open"));
      try { ws?.close(); } catch { /* */ }
    }, timeoutMs);
    try { ws = new WebSocketImpl(wsUrl); } catch (error) {
      openFailed(typed("TRANSPORT", `CDP error open: ${String(error?.message ?? error)}`, String(error?.message ?? error)));
      return;
    }
    ws.addEventListener("close", ev => {
      closeState.closed = true;
      closeState.closedAt = Date.now();
      closeState.code = ev?.code ?? null;
      closeState.reason = ev?.reason ?? null;
      closeState.wasClean = ev?.wasClean ?? null;
      if (!opened) { if (!settled) openFailed(typed("TRANSPORT", `CDP cerrado antes de abrir (code ${ev?.code ?? "?"})`)); }
      else if (!closeState.requested) closeState.kind = "PREMATURE_DISCONNECT";
      else if (closeState.kind !== "CLOSE_UNCONFIRMED") closeState.kind = "REQUESTED_CLOSE_CONFIRMED";
      fail(typed("CLOSED", "CDP cerrado"));
      finishClose();
    });
    ws.addEventListener("open", () => {
      clearTimeout(openTimer);
      if (settled) return;
      opened = true;
      settled = true;
      resolve(session);
    });
    ws.addEventListener("message", ev => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.id !== undefined) {
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(typed("PROTOCOL", msg.error.message)); else p.resolve(msg.result);
      } else if (msg.method) {
        for (const fn of listeners.get(msg.method) ?? []) { try { fn(msg.params ?? {}); } catch { /* oyente defectuoso: no rompe la sesión */ } }
      }
    });
    ws.addEventListener("error", ev => {
      const detail = String(ev?.message ?? ev?.error?.message ?? "");
      if (!opened) { openFailed(typed("TRANSPORT", `CDP error open${detail ? `: ${detail}` : ""}`, detail || null)); return; }
      fail(typed("TRANSPORT", `CDP error${detail ? `: ${detail}` : ""}`, detail || null));
    });
  });
}

function cdp() {
  const base = port => `http://127.0.0.1:${toInt(port)}`;
  // Endpoint de navegador del puerto CDP (sólo loopback y el mismo puerto ya adoptado).
  const browserWs = async port => {
    const res = await fetch(`${base(port)}/json/version`, { signal: AbortSignal.timeout(5000) });
    const ws = new URL((await res.json()).webSocketDebuggerUrl);
    if (!["127.0.0.1", "localhost"].includes(ws.hostname) || Number(ws.port) !== toInt(port)) throw new Error("endpoint CDP de navegador no local");
    return ws.href;
  };
  return {
    async listTargets(port) {
      const res = await fetch(`${base(port)}/json/list`, { signal: AbortSignal.timeout(5000) });
      return res.json();
    },
    async evaluate(ws, expression) {
      const r = await cdpCall(ws, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "excepción");
      return r.result?.value;
    },
    navigate: (ws, url) => cdpCall(ws, "Page.navigate", { url }),
    async newTarget(port, url) {
      const res = await fetch(`${base(port)}/json/new?${encodeURIComponent(url)}`, { method: "PUT", signal: AbortSignal.timeout(5000) });
      return res.json();
    },
    openSession: ws => openCdpSession(ws),
    // PLAT-01B (Q3): sólo para la pestaña about:blank propia del harness.
    async createTarget(port, url) {
      const r = await cdpCall(await browserWs(port), "Target.createTarget", { url, newWindow: false, background: false });
      return { id: r.targetId };
    },
    activateTarget: async (port, id) => cdpCall(await browserWs(port), "Target.activateTarget", { targetId: id }),
    closeTarget: async (port, id) => cdpCall(await browserWs(port), "Target.closeTarget", { targetId: id })
  };
}

export function createRealEnv({ repoRoot }) {
  const platform = process.platform;
  if (platform !== "win32" && platform !== "linux") throw new Error(`plataforma no soportada: ${platform}`);
  const proc = platform === "win32" ? windowsProc() : linuxProc();
  proc.selfPid = process.pid;
  proc.spawn ??= async (executable, args, opts = {}) => {
    const child = cpSpawn(executable, args, { cwd: opts.cwd, detached: true, stdio: "ignore", windowsHide: false });
    const pid = await new Promise((resolve, reject) => {
      child.once("spawn", () => resolve(child.pid));
      child.once("error", reject);
    });
    child.unref();
    return { pid };
  };
  return {
    platform,
    path: platform === "win32" ? nodePath.win32 : nodePath.posix,
    repoRoot,
    fs: {
      realpath: p => fsp.realpath(p),
      lstat: p => fsp.lstat(p),
      stat: p => fsp.stat(p),
      readdir: p => fsp.readdir(p),
      readFile: p => fsp.readFile(p),
      writeFile: (p, d, o = {}) => fsp.writeFile(p, d, { flag: o.flag ?? "w" }),
      mkdir: (p, o = {}) => fsp.mkdir(p, o).then(() => undefined),
      rename: (a, b) => fsp.rename(a, b),
      unlink: p => fsp.unlink(p)
    },
    clock: { now: () => Date.now(), sleep: ms => new Promise(r => setTimeout(r, ms)) },
    proc,
    git: git(),
    http: { fetch: (url, opts) => fetch(url, opts) },
    cdp: cdp()
  };
}
