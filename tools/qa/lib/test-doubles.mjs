// PLAT-01A — dobles de prueba (fs con enlaces, procesos, git, HTTP, CDP, reloj). Sólo los usan los tests;
// el CLI nunca importa este módulo.
import nodePath from "node:path";
import { gitBlobId } from "./sha.mjs";

const path = nodePath.posix;
const err = (code, p) => Object.assign(new Error(`${code}: ${p}`), { code });

export class FakeFs {
  constructor() {
    this.nodes = new Map([["/", { type: "dir" }]]);
    this.writes = [];
  }
  // --- helpers de construcción ---
  dir(p) { const parts = path.resolve(p).split("/").filter(Boolean); let cur = "/"; for (const s of parts) { cur = path.join(cur, s); if (!this.nodes.has(cur)) this.nodes.set(cur, { type: "dir" }); } return this; }
  file(p, data) { this.dir(path.dirname(p)); this.nodes.set(path.resolve(p), { type: "file", data: Buffer.from(data) }); return this; }
  link(p, target) { this.dir(path.dirname(p)); this.nodes.set(path.resolve(p), { type: "symlink", target }); return this; }
  snapshot() { return JSON.stringify([...this.nodes].map(([k, v]) => [k, v.type, v.data ? v.data.toString("base64") : v.target ?? null]).sort()); }
  // --- resolución ---
  _resolve(p, followLast = true, depth = 0) {
    if (depth > 40) throw err("ELOOP", p);
    const parts = path.resolve(p).split("/").filter(Boolean);
    let cur = "/";
    for (let i = 0; i < parts.length; i++) {
      const cand = path.join(cur, parts[i]);
      const node = this.nodes.get(cand);
      if (!node) throw err("ENOENT", p);
      const last = i === parts.length - 1;
      if (node.type === "symlink" && (!last || followLast)) cur = this._resolve(path.resolve(path.dirname(cand), node.target), true, depth + 1);
      else {
        if (!last && node.type !== "dir") throw err("ENOTDIR", p);
        cur = cand;
      }
    }
    return cur;
  }
  _parentReal(p) { const abs = path.resolve(p); return path.join(this._resolve(path.dirname(abs)), path.basename(abs)); }
  _stats(node) {
    return { isFile: () => node.type === "file", isDirectory: () => node.type === "dir", isSymbolicLink: () => node.type === "symlink", size: node.data?.length ?? 0 };
  }
  // --- API fs/promises mínima ---
  async realpath(p) { return this._resolve(p); }
  async lstat(p) { const r = path.resolve(p) === "/" ? "/" : this._parentReal(p); const n = this.nodes.get(r); if (!n) throw err("ENOENT", p); return this._stats(n); }
  async stat(p) { return this._stats(this.nodes.get(this._resolve(p))); }
  async readdir(p) { const r = this._resolve(p); if (this.nodes.get(r).type !== "dir") throw err("ENOTDIR", p); return [...this.nodes.keys()].filter(k => k !== "/" && path.dirname(k) === r).map(k => path.basename(k)); }
  async readFile(p) { const n = this.nodes.get(this._resolve(p)); if (n.type !== "file") throw err("EISDIR", p); return Buffer.from(n.data); }
  async writeFile(p, data, opts = {}) {
    const r = this._parentReal(p);
    if (this.nodes.get(path.dirname(r))?.type !== "dir") throw err("ENOENT", p);
    if (this.nodes.has(r) && (opts.flag === "wx")) throw err("EEXIST", p);
    this.nodes.set(r, { type: "file", data: Buffer.from(data) });
    this.writes.push({ op: "writeFile", path: r });
  }
  async mkdir(p, opts = {}) {
    const abs = path.resolve(p);
    let exists = false;
    try { this._resolve(abs); exists = true; } catch { /* no existe */ }
    if (exists) { if (opts.recursive) return; throw err("EEXIST", p); }
    if (opts.recursive) { const parent = path.dirname(abs); if (parent !== abs) await this.mkdir(parent, { recursive: true }); }
    const r = this._parentReal(abs);
    if (this.nodes.get(path.dirname(r))?.type !== "dir") throw err("ENOENT", p);
    this.nodes.set(r, { type: "dir" });
    this.writes.push({ op: "mkdir", path: r });
  }
  async rename(a, b, opts = {}) {
    const ra = this._parentReal(a), rb = this._parentReal(b);
    if (!this.nodes.has(ra)) throw err("ENOENT", a);
    if (this.nodes.has(rb) && !(opts.replace && this.nodes.get(rb).type === "file")) throw err("EEXIST", b);
    for (const k of [...this.nodes.keys()]) {
      if (k === ra || k.startsWith(ra + "/")) { this.nodes.set(rb + k.slice(ra.length), this.nodes.get(k)); this.nodes.delete(k); }
    }
    this.writes.push({ op: "rename", path: ra, to: rb });
  }
  async unlink(p) { const r = this._parentReal(p); const n = this.nodes.get(r); if (!n) throw err("ENOENT", p); if (n.type === "dir") throw err("EISDIR", p); this.nodes.delete(r); this.writes.push({ op: "unlink", path: r }); }
}

export class FakeClock {
  constructor(t = Date.parse("2026-12-14T10:00:00.000Z")) { this.t = t; this.listeners = []; }
  now() { return this.t; }
  async sleep(ms) { this.t += ms; for (const fn of this.listeners) await fn(this.t); }
  onTick(fn) { this.listeners.push(fn); }
}

export class FakeProc {
  constructor(clock) {
    this.clock = clock;
    this.procs = new Map();
    this.ports = new Map();
    this.spawned = [];
    this.terminated = [];
    this.nextPid = 5000;
    this.selfPid = 1;
    this.procs.set(1, { pid: 1, createdAt: "self", executable: "/usr/bin/node", args: ["plat01a.mjs"] });
    this.onSpawn = null;
    this.onTerminate = null;
  }
  add(p) { this.procs.set(p.pid, { ...p }); return this; }
  listen(port, pid, address = "127.0.0.1") { this.ports.set(port, [...(this.ports.get(port) ?? []), { pid, address }]); return this; }
  unlisten(port, pid) { this.ports.set(port, (this.ports.get(port) ?? []).filter(l => l.pid !== pid)); }
  exit(pid) { this.procs.delete(pid); for (const port of this.ports.keys()) this.unlisten(port, pid); }
  async getProcess(pid) { if (this.beforeGetProcess) await this.beforeGetProcess(pid); const p = this.procs.get(pid); return p ? { ...p, args: [...(p.args ?? [])] } : null; }
  async listeners(port) { return (this.ports.get(port) ?? []).map(l => ({ ...l })); }
  async spawn(executable, args, opts) {
    const pid = this.nextPid++;
    const p = { pid, createdAt: `t${this.clock.now()}-${pid}`, executable, args: [...args] };
    this.procs.set(pid, p);
    this.spawned.push({ pid, executable, args: [...args], opts });
    if (this.onSpawn) await this.onSpawn(p);
    return { pid };
  }
  async terminate(pid) { this.terminated.push({ pid, forced: false }); if (this.onTerminate) await this.onTerminate(pid); }
}

export class FakeGit {
  constructor() { this.trees = new Map(); this.heads = new Map(); this.status = new Map(); this.blobs = new Map(); }
  commit(sha, files) {
    const entries = Object.entries(files).map(([p, content]) => {
      const buf = Buffer.from(content);
      const object = gitBlobId(buf);
      this.blobs.set(object, buf);
      return { mode: "100644", type: "blob", object, path: p };
    });
    this.trees.set(sha, entries);
    return this;
  }
  async lsTree(repo, sha) { if (!this.trees.has(sha)) throw new Error(`fatal: not a tree object: ${sha}`); return this.trees.get(sha).map(e => ({ ...e })); }
  async revParseHead(dir) { if (!this.heads.has(dir)) throw new Error("not a git repository"); return this.heads.get(dir) + "\n"; }
  async statusPorcelain(dir) { return this.status.get(dir) ?? ""; }
  async readBlobs(repo, ids) { return new Map(ids.map(id => [id, this.blobs.get(id)])); }
}

// HTTP: handler(url, opts) → { status, body?, location? } | throw.
export class FakeHttp {
  constructor(handler) { this.handler = handler; this.requests = []; }
  async fetch(url, opts = {}) {
    this.requests.push({ url, opts });
    const r = await this.handler(url, opts);
    if (r.status >= 300 && r.status < 400 && opts.redirect === "error") throw new TypeError("fetch failed", { cause: new Error("unexpected redirect") });
    const headers = new Headers(r.location ? { location: r.location } : {});
    return { status: r.status, headers, arrayBuffer: async () => { const b = Buffer.from(r.body ?? ""); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } };
  }
}

// CDP: pestañas por puerto; cada pestaña tiene url y snap() (estado del juego) mutable.
export class FakeCdp {
  constructor() { this.tabs = new Map(); this.navigations = []; this.evaluations = []; this.created = []; this.nextId = 1; this.unpauseCalls = 0; }
  tab(port, { url, snap = null, onNavigate = null, onUnpause = null, throwOnUnpause = false }) {
    const id = `T${this.nextId++}`;
    const t = { id, port, url, snap, onNavigate, onUnpause, throwOnUnpause };
    this.tabs.set(port, [...(this.tabs.get(port) ?? []), t]);
    return t;
  }
  _find(ws) { for (const list of this.tabs.values()) for (const t of list) if (`ws://127.0.0.1:${t.port}/devtools/page/${t.id}` === ws) return t; throw new Error("no target"); }
  async listTargets(port) { return (this.tabs.get(port) ?? []).map(t => ({ id: t.id, type: "page", url: t.url, webSocketDebuggerUrl: `ws://127.0.0.1:${t.port}/devtools/page/${t.id}` })); }
  async evaluate(ws, expr) {
    const t = this._find(ws);
    this.evaluations.push({ id: t.id, expr });
    if (expr.includes("togglePause(false")) {
      this.unpauseCalls++;
      if (t.throwOnUnpause) throw new Error("transport closed");
      if (t.onUnpause) await t.onUnpause();
      return { paused: false };
    }
    if (!new URL(t.url).pathname.startsWith("/game")) return { path: new URL(t.url).pathname, ready: false };
    return typeof t.snap === "function" ? t.snap() : t.snap ?? { ready: false };
  }
  async navigate(ws, url) { const t = this._find(ws); this.navigations.push({ id: t.id, url }); if (t.onNavigate) await t.onNavigate(t, url); else t.url = url; }
  async newTarget(port, url) { const t = this.tab(port, { url }); this.created.push({ port, url, id: t.id }); return t; }
}

export function makeEnv() {
  const clock = new FakeClock();
  return {
    platform: "linux",
    path,
    repoRoot: "/repo",
    fs: new FakeFs(),
    clock,
    proc: new FakeProc(clock),
    git: new FakeGit(),
    http: new FakeHttp(() => ({ status: 404 })),
    cdp: new FakeCdp()
  };
}

// Entorno sintético completo (DataPath, mundo, despliegue, perfiles, servidor y navegadores simulados).
export const SHA = "a".repeat(40);
export const USERS = { "gm-a": "AAAgmA00000001", "gm-b": "BBBgmB00000002", p1: "PPPp1000000003", p2: "PPPp2000000004", p3: "PPPp3000000005" };
export const COMMIT_FILES = {
  "system.json": "{\"id\":\"mtrol\"}\n",
  "scripts/core/init.js": "export const x = 1;\n",
  "assets/ui/frame.webp": "RIFF....WEBP",
  "tests/a.test.mjs": "test\n",
  "docs/STATUS.md": "# status\n",
  "tools/qa/x.mjs": "tool\n",
  ".gitignore": "*.zip\n",
  "bundle.zip": "PK"
};

export function buildFixture() {
  const env = makeEnv();
  const { fs, proc, git, clock, cdp } = env;
  const worldDir = "/qa/data/Data/worlds/mtrol-qa";
  fs.dir("/repo").dir("/qa/profiles").dir("/qa/foundry").file("/qa/foundry/main.js", "//").file("/usr/bin/node", "").file("/usr/bin/chrome", "");
  fs.file(`${worldDir}/world.json`, JSON.stringify({ id: "mtrol-qa" }));
  fs.file(`${worldDir}/data/actors/000003.ldb`, "actors-v1");
  fs.file(`${worldDir}/data/scenes/CURRENT`, "MANIFEST-1");
  fs.file("/qa/data/Data/worlds/other-world/world.json", JSON.stringify({ id: "other-world" }));
  git.commit(SHA, COMMIT_FILES);
  const deploy = "/qa/data/Data/systems/mtrol";
  for (const [p, c] of Object.entries(COMMIT_FILES)) fs.file(`${deploy}/${p}`, c);
  git.heads.set(deploy, SHA);
  for (const name of Object.keys(USERS)) fs.dir(`/qa/profiles/${name}`);

  const profiles = Object.entries(USERS).map(([name, id], i) => ({ name, profileDir: `/qa/profiles/${name}`, cdpPort: 9222 + i, expectedUserId: id, role: name.startsWith("gm") ? "gm" : "player" }));
  const config = {
    foundryAppDir: "/qa/foundry", nodeExecutable: "/usr/bin/node", dataPath: "/qa/data", port: 30001,
    origin: "http://localhost:30001", expected: { generation: 14, build: 365, sha: SHA },
    worldId: "mtrol-qa", syntheticWorldIds: ["mtrol-qa"], expectedSceneId: "SCENE0000000001",
    backupRoot: "/qa/backups", reportRoot: "/qa/reports", stateDir: "/qa/state",
    profilesRoot: "/qa/profiles", chromeExecutable: "/usr/bin/chrome", profiles,
    timeouts: { startTimeoutMs: 10000, stopTimeoutMs: 5000, readyTimeoutMs: 3000, confirmTimeoutMs: 3000, httpTimeoutMs: 1000, pollMs: 500 }
  };
  const authorized = { schema: "plat01a-authorized/1", authorizedDataPath: "/qa/data", authorizedWorlds: { "mtrol-qa": worldDir }, profilesRoot: "/qa/profiles" };

  const fx = {
    env, config, authorized, worldDir, deploy,
    server: { pid: null, up: false, joinStatus: 200, startDelayMs: 1000, listens: true, servedOverride: null, exitsOnTerminate: true },
    game: { worldId: "mtrol-qa", paused: false, sceneId: "SCENE0000000001", activeGMIds: [USERS["gm-a"], USERS["gm-b"]], generation: 14, build: 365, resolver: true },
    loggedIn: Object.fromEntries(Object.keys(USERS).map(n => [n, true])),
    userOverride: {}
  };

  fx.snapFor = name => () => {
    const ids = [...fx.game.activeGMIds].sort((a, b) => a.localeCompare(b));
    const userId = fx.userOverride[name] ?? USERS[name];
    return {
      path: "/game", ready: true, userId, isGM: Object.entries(USERS).some(([n, id]) => id === userId && n.startsWith("gm")),
      worldId: fx.game.worldId, generation: fx.game.generation, build: fx.game.build, activeGMIds: ids, primaryId: ids[0] ?? null,
      resolverExposed: fx.game.resolver, resolverPrimaryId: fx.game.resolver ? (fx.game.resolverOverride ?? ids[0] ?? null) : null,
      paused: fx.game.paused, sceneId: fx.game.sceneId, visibilityState: "visible", combat: null
    };
  };
  fx.openTab = (name, path = "/game") => {
    const port = profiles.find(p => p.name === name).cdpPort;
    return cdp.tab(port, {
      url: `http://localhost:30001${path}`, snap: fx.snapFor(name),
      onNavigate: (t, url) => { t.url = fx.loggedIn[name] ? url : "http://localhost:30001/join"; },
      onUnpause: async () => { fx.game.paused = false; }
    });
  };
  // Navegador del perfil ya abierto con CDP (adoptable).
  fx.openBrowser = (name, { path = "/game", tabs = true } = {}) => {
    const prof = profiles.find(p => p.name === name);
    const pid = 7000 + prof.cdpPort;
    proc.add({ pid, createdAt: `chrome-${pid}`, executable: "/usr/bin/chrome", args: [`--user-data-dir=${prof.profileDir}`, `--remote-debugging-port=${prof.cdpPort}`] });
    proc.listen(prof.cdpPort, pid);
    if (tabs) fx.openTab(name, fx.loggedIn[name] ? path : "/join");
    return pid;
  };
  fx.openAllBrowsers = () => Object.keys(USERS).forEach(n => fx.openBrowser(n));

  proc.onSpawn = async p => {
    if (p.executable === "/usr/bin/node") {
      fx.server.pid = p.pid;
      const readyAt = clock.now() + fx.server.startDelayMs;
      clock.onTick(async t => {
        if (fx.server.pid === p.pid && !fx.server.up && t >= readyAt && proc.procs.has(p.pid) && fx.server.listens) {
          proc.listen(30001, p.pid, "::");
          fx.server.up = true;
        }
      });
    } else if (p.executable === "/usr/bin/chrome") {
      const port = Number(p.args.find(a => a.startsWith("--remote-debugging-port=")).split("=")[1]);
      const prof = profiles.find(x => x.cdpPort === port);
      proc.listen(port, p.pid);
      fx.openTab(prof.name, fx.loggedIn[prof.name] ? "/game" : "/join");
    }
  };
  proc.onTerminate = async pid => {
    if (pid === fx.server.pid && fx.server.exitsOnTerminate) {
      clock.onTick(async () => { if (proc.procs.has(pid)) { proc.exit(pid); fx.server.up = false; } });
    }
  };

  env.http = new FakeHttp((url, opts) => {
    if (!fx.server.up) throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    const u = new URL(url);
    if (u.pathname === "/join") return fx.server.joinStatus === 200 ? { status: 200, body: "<html>join</html>" } : { status: 302, location: fx.server.joinLocation ?? "/setup" };
    const m = /^\/systems\/mtrol\/(.*)$/.exec(u.pathname);
    if (m) {
      const p = m[1].split("/").map(decodeURIComponent).join("/");
      if (fx.server.servedOverride && p in fx.server.servedOverride) return fx.server.servedOverride[p];
      if (p in COMMIT_FILES) return { status: 200, body: COMMIT_FILES[p] };
    }
    return { status: 404 };
  });
  return fx;
}
