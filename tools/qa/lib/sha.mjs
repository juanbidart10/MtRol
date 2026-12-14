// PLAT-01A — SHA en disco (C3-D) y SHA servido por HTTP (C3-H) (contrato §4).
import { createHash } from "node:crypto";
import { pass, fail, capped } from "./report.mjs";
import { sha256 } from "./backup.mjs";
import { isNotFound } from "./paths.mjs";

// Identificador de blob Git de bytes exactos (equivale a `git hash-object --no-filters`).
export function gitBlobId(buf, algo = "sha1") {
  return createHash(algo).update(`blob ${buf.length}\0`).update(buf).digest("hex");
}
export const crlfToLf = buf => Buffer.from(buf.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
const isRootZip = p => !p.includes("/") && p.toLowerCase().endsWith(".zip");
// No servibles por diseño (contrato §4): .git*, tests/, docs/, tools/.
// Excepción acotada QA R4 (Gate 2 Windows): Foundry no sirve .codex-spell-v9-validation/ (404 verificado
// en 14.365). Sólo ese directorio raíz; cualquier otro 404 en una ruta servible sigue siendo FAIL.
export const NOT_SERVED_DIRS = Object.freeze(["tests/", "docs/", "tools/", ".codex-spell-v9-validation/"]);
export const isServable = p => !/^\.git/.test(p) && !NOT_SERVED_DIRS.some(d => p.startsWith(d));

export async function loadExpectedInventory(env, ctx) {
  const entries = await env.git.lsTree(ctx.repoRoot, ctx.config.expected.sha);
  return entries.filter(e => !isRootZip(e.path));
}

export async function evaluateC3D(env, ctx) {
  const sha = ctx.config.expected.sha;
  const deploy = ctx.deployDir;
  let entries;
  try {
    entries = await loadExpectedInventory(env, ctx);
  } catch (error) {
    return { check: fail("C3-D", "SHA_UNKNOWN", "`git fetch` en el repo del harness: el SHA esperado no existe localmente.", { sha, error: String(error.message ?? error) }) };
  }
  try {
    const st = await env.fs.lstat(deploy);
    if (!st.isDirectory()) throw Object.assign(new Error("no dir"), { code: "ENOTDIR" });
  } catch {
    return { check: fail("C3-D", "DEPLOY_MISSING", "Crear el checkout Git del sistema en Data/systems/mtrol.", { deploy }), entries };
  }
  let head;
  try {
    head = (await env.git.revParseHead(deploy)).trim();
  } catch (error) {
    return { check: fail("C3-D", "DEPLOY_MISSING", "Data/systems/mtrol no es un checkout Git.", { deploy, error: String(error.message ?? error) }), entries };
  }
  if (head !== sha) return { check: fail("C3-D", "DEPLOY_HEAD_MISMATCH", `git -C <deploy> checkout ${sha}`, { deploy, head, sha }), entries };
  const porcelain = (await env.git.statusPorcelain(deploy)).split(/\r?\n/).filter(Boolean);
  if (porcelain.length) return { check: fail("C3-D", "DEPLOY_DIRTY", "Limpiar el checkout desplegado (cambios/extras no ignorados).", { deploy, status: capped(porcelain) }), entries };

  const algo = sha.length === 64 ? "sha256" : "sha1";
  const missing = [], differ = [], eol = [], unsupported = [];
  for (const e of entries) {
    if (e.type !== "blob" || e.mode === "120000") { unsupported.push(e.path); continue; }
    let data;
    try {
      data = await env.fs.readFile(env.path.join(deploy, ...e.path.split("/")));
    } catch (error) {
      if (isNotFound(error)) { missing.push(e.path); continue; }
      throw error;
    }
    if (gitBlobId(data, algo) === e.object) continue;
    if (gitBlobId(crlfToLf(data), algo) === e.object) eol.push(e.path);
    else differ.push(e.path);
  }
  const ev = { deploy, head, files: entries.length, missing: capped(missing), differ: capped(differ), eol: capped(eol), unsupported: capped(unsupported) };
  if (missing.length || differ.length || unsupported.length) return { check: fail("C3-D", "DEPLOY_CONTENT_MISMATCH", "Re-sincronizar el checkout desplegado al SHA esperado.", ev), entries };
  if (eol.length) return { check: fail("C3-D", "EOL_DIVERGENCE", "Desactivar core.autocrlf en el checkout desplegado y re-checkout (EOL-01).", ev), entries };
  return { check: pass("C3-D", { deploy, head, files: entries.length }), entries };
}

async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

export async function evaluateC3H(env, ctx, entries = null) {
  try {
    entries ??= await loadExpectedInventory(env, ctx);
  } catch (error) {
    return fail("C3-H", "SHA_UNKNOWN", "`git fetch` en el repo del harness.", { error: String(error.message ?? error) });
  }
  const blobs = entries.filter(e => e.type === "blob" && e.mode !== "120000");
  const servable = blobs.filter(e => isServable(e.path));
  const notServed = blobs.filter(e => !isServable(e.path)).map(e => e.path);
  const contents = await env.git.readBlobs(ctx.repoRoot, servable.map(e => e.object));
  const notFound = [], redirected = [], differ = [], eol = [], errors = [];
  await pool(servable, 8, async e => {
    const url = `${ctx.origin}/systems/mtrol/${e.path.split("/").map(encodeURIComponent).join("/")}`;
    let res;
    try {
      res = await env.http.fetch(url, {
        headers: { "Cache-Control": "no-cache", Pragma: "no-cache" },
        redirect: "error",
        signal: AbortSignal.timeout(ctx.timeouts.httpTimeoutMs)
      });
    } catch (error) {
      const msg = String(error?.cause?.message ?? error?.message ?? error);
      if (/redirect/i.test(msg)) redirected.push(e.path);
      else errors.push(`${e.path}: ${msg}`);
      return;
    }
    if (res.status >= 300 && res.status < 400) { redirected.push(e.path); return; }
    if (res.status !== 200) { notFound.push(`${e.path} (${res.status})`); return; }
    const body = Buffer.from(await res.arrayBuffer());
    const expected = contents.get(e.object);
    if (!expected) { errors.push(`${e.path}: blob ${e.object} ilegible`); return; }
    const want = sha256(expected);
    if (sha256(body) === want) return;
    if (sha256(crlfToLf(body)) === want) eol.push(e.path);
    else differ.push(e.path);
  });
  const ev = { served: servable.length, notServed: capped(notServed, 20), notFound: capped(notFound), redirected: capped(redirected), differ: capped(differ), eol: capped(eol), errors: capped(errors) };
  if (notFound.length || redirected.length || differ.length || errors.length) {
    return fail("C3-H", "HTTP_CONTENT_MISMATCH", "El servidor no sirve los bytes del SHA esperado (caché/despliegue/redirección).", ev);
  }
  if (eol.length) return fail("C3-H", "EOL_DIVERGENCE", "Se sirven CRLF: desactivar core.autocrlf en el despliegue (EOL-01).", ev);
  return pass("C3-H", { served: servable.length, notServed: notServed.length });
}
