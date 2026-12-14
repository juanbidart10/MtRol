// PLAT-01A — inventario, respaldo atómico verificado (backup) y validación C5 (contrato §2, I3).
import { createHash } from "node:crypto";
import { pass, fail, blocked, capped } from "./report.mjs";
import { isNotFound } from "./paths.mjs";

export const MANIFEST = "manifest.json";
export const CONTENT_DIR = "world";
const STAMP_RE = "\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z";

export const sha256 = buf => createHash("sha256").update(buf).digest("hex");
export const stampOf = ms => new Date(ms).toISOString().replace(/[:.]/g, "-");
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Recorre un árbol: sólo directorios y archivos regulares; cualquier otro tipo (enlace, junction…) se reporta.
export async function walk(env, root) {
  const files = [];
  const links = [];
  async function rec(dir, rel) {
    const names = (await env.fs.readdir(dir)).slice().sort();
    for (const name of names) {
      const abs = env.path.join(dir, name);
      const relPath = rel ? `${rel}/${name}` : name;
      const st = await env.fs.lstat(abs);
      if (st.isSymbolicLink()) links.push(relPath);
      else if (st.isDirectory()) await rec(abs, relPath);
      else if (st.isFile()) files.push({ path: relPath, abs, size: st.size });
      else links.push(relPath);
    }
  }
  await rec(root, "");
  return { files, links };
}

export async function inventory(env, worldDir) {
  const { files, links } = await walk(env, worldDir);
  const out = [];
  for (const f of files) {
    const data = await env.fs.readFile(f.abs);
    out.push({ path: f.path, size: data.length, sha256: sha256(data) });
  }
  return { files: out, links };
}

// Verifica que un respaldo publicado coincide EXACTAMENTE con su manifiesto.
export async function verifyBackupDir(env, dir, worldId) {
  const reasons = [];
  try {
    const st = await env.fs.lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) return { valid: false, reasons: ["no es un directorio regular"] };
    const top = (await env.fs.readdir(dir)).slice().sort();
    const extraTop = top.filter(n => n !== MANIFEST && n !== CONTENT_DIR);
    if (extraTop.length) reasons.push(`entradas extra en la raíz: ${extraTop.join(", ")}`);
    const mst = await env.fs.lstat(env.path.join(dir, MANIFEST));
    if (!mst.isFile() || mst.isSymbolicLink()) return { valid: false, reasons: [...reasons, "manifest.json no es un archivo regular"] };
    const manifest = JSON.parse(String(await env.fs.readFile(env.path.join(dir, MANIFEST))));
    if (manifest?.worldId !== worldId) reasons.push(`manifest.worldId=${manifest?.worldId}`);
    if (!Array.isArray(manifest?.files)) return { valid: false, reasons: [...reasons, "manifest sin files[]"] };
    const cst = await env.fs.lstat(env.path.join(dir, CONTENT_DIR));
    if (!cst.isDirectory() || cst.isSymbolicLink()) return { valid: false, reasons: [...reasons, "world/ no es un directorio regular"] };
    const { files, links } = await walk(env, env.path.join(dir, CONTENT_DIR));
    if (links.length) reasons.push(`enlaces/no regulares: ${links.join(", ")}`);
    const expected = new Map(manifest.files.map(f => [f.path, f]));
    const actual = new Map(files.map(f => [f.path, f]));
    for (const p of expected.keys()) if (!actual.has(p)) reasons.push(`falta ${p}`);
    for (const p of actual.keys()) if (!expected.has(p)) reasons.push(`extra ${p}`);
    for (const [p, f] of actual) {
      const e = expected.get(p);
      if (!e) continue;
      const data = await env.fs.readFile(f.abs);
      if (data.length !== e.size || sha256(data) !== e.sha256) reasons.push(`difiere ${p}`);
    }
    return { valid: reasons.length === 0, reasons, manifest };
  } catch (error) {
    return { valid: false, reasons: [...reasons, `ilegible: ${error.code ?? error.message}`] };
  }
}

export async function listBackups(env, ctx) {
  let names = [];
  try {
    names = await env.fs.readdir(ctx.backupRoot);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  const published = new RegExp(`^${esc(ctx.worldId)}-(${STAMP_RE})$`);
  const partial = new RegExp(`^\\.partial-${esc(ctx.worldId)}-`);
  return {
    published: names.filter(n => published.test(n)).sort().reverse(),
    partials: names.filter(n => partial.test(n)).sort()
  };
}

// C5: ≥1 respaldo publicado de ESE worldId íntegro. Verifica del más reciente al más antiguo.
export async function evaluateC5(env, ctx) {
  const { published, partials } = await listBackups(env, ctx);
  const invalid = [];
  for (const name of published) {
    const res = await verifyBackupDir(env, env.path.join(ctx.backupRoot, name), ctx.worldId);
    if (res.valid) {
      const backups = { latest: name, verified: true, partials, invalid };
      return { check: pass("C5", { latest: name, partials, invalid }), backups };
    }
    invalid.push({ name, reasons: res.reasons.slice(0, 20) });
  }
  const backups = { latest: null, verified: false, partials, invalid };
  return {
    check: blocked("C5", "NO_VALID_BACKUP", "Ejecutar `plat01a backup` con el servidor detenido.", { published: published.length, partials, invalid }),
    backups
  };
}

// backup: copia a .partial-*, re-hash, manifiesto, verificación y rename atómico. Nunca borra ni sobrescribe.
export async function createBackup(env, ctx) {
  const { path } = env;
  const stamp = stampOf(env.clock.now());
  const finalName = `${ctx.worldId}-${stamp}`;
  const finalDir = path.join(ctx.backupRoot, finalName);
  const partialDir = path.join(ctx.backupRoot, `.partial-${ctx.worldId}-${stamp}`);
  await env.fs.mkdir(ctx.backupRoot, { recursive: true });
  if (await exists(env, finalDir)) return fail("BACKUP", "BACKUP_EXISTS", "Reintentar más tarde; no se sobrescribe.", { target: finalDir });
  try {
    await env.fs.mkdir(partialDir);
  } catch (error) {
    return fail("BACKUP", "BACKUP_EXISTS", "Existe un parcial con el mismo sello; no se toca.", { partial: partialDir, error: error.code });
  }
  const inv = await inventory(env, ctx.worldDir);
  if (inv.links.length) {
    return fail("BACKUP", "LINK_IN_WORLD", "El mundo contiene enlaces/junctions; revisar manualmente.", { links: capped(inv.links), partial: partialDir });
  }
  const contentRoot = path.join(partialDir, CONTENT_DIR);
  await env.fs.mkdir(contentRoot);
  for (const f of inv.files) {
    const src = path.join(ctx.worldDir, ...f.path.split("/"));
    const data = await env.fs.readFile(src);
    if (sha256(data) !== f.sha256) {
      return fail("BACKUP", "BACKUP_FAILED", "El mundo cambió durante el respaldo; ¿servidor vivo?", { file: f.path, partial: partialDir });
    }
    const dst = path.join(contentRoot, ...f.path.split("/"));
    await env.fs.mkdir(path.dirname(dst), { recursive: true });
    await env.fs.writeFile(dst, data, { flag: "wx" });
    const back = await env.fs.readFile(dst);
    if (sha256(back) !== f.sha256) return fail("BACKUP", "BACKUP_FAILED", "Copia corrupta; el parcial queda para inspección.", { file: f.path, partial: partialDir });
  }
  const manifest = { schema: "plat01a-backup/1", worldId: ctx.worldId, createdAt: new Date(env.clock.now()).toISOString(), expectedSha: ctx.config.expected.sha, files: inv.files };
  await env.fs.writeFile(path.join(partialDir, MANIFEST), JSON.stringify(manifest, null, 2), { flag: "wx" });
  const verify = await verifyBackupDir(env, partialDir, ctx.worldId);
  if (!verify.valid) return fail("BACKUP", "BACKUP_FAILED", "Verificación del parcial falló; queda para inspección.", { partial: partialDir, reasons: verify.reasons.slice(0, 20) });
  if (await exists(env, finalDir)) return fail("BACKUP", "BACKUP_EXISTS", "Destino apareció durante el respaldo; no se sobrescribe.", { target: finalDir, partial: partialDir });
  await env.fs.rename(partialDir, finalDir);
  return pass("BACKUP", { backup: finalName, files: inv.files.length, bytes: inv.files.reduce((a, f) => a + f.size, 0) });
}

async function exists(env, p) {
  try {
    await env.fs.lstat(p);
    return true;
  } catch (error) {
    if (isNotFound(error)) return false;
    throw error;
  }
}
