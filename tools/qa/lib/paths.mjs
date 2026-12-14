// PLAT-01A — operaciones de ruta canónica y confinamiento (contrato §1).
export function pathOps(env) {
  const path = env.path;
  const win = env.platform === "win32";
  const norm = p => {
    const r = path.resolve(p);
    return win ? r.toLowerCase() : r;
  };
  const same = (a, b) => norm(a) === norm(b);
  const inside = (child, parent, { strict = false } = {}) => {
    const rel = path.relative(norm(parent), norm(child));
    if (rel === "") return !strict;
    return rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
  };
  const overlap = (a, b) => inside(a, b) || inside(b, a);

  // Ruta canónica: realpath de la ruta, o del ancestro existente más cercano + resto.
  async function canonical(p) {
    const abs = path.resolve(p);
    try {
      return { path: await env.fs.realpath(abs), exists: true };
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      const parent = path.dirname(abs);
      if (parent === abs) throw error;
      const base = await canonical(parent);
      return { path: path.join(base.path, path.basename(abs)), exists: false };
    }
  }

  return { path, win, norm, same, inside, overlap, canonical };
}

export function isNotFound(error) {
  return error?.code === "ENOENT" || error?.code === "ENOTDIR";
}
