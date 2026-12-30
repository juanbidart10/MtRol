import * as L from "./lib.mjs"; import fs from "node:fs"; const { T, wait, until, G } = L;
const res = []; let S, n = 0; const originales = {}; const t0 = Date.now();
const caso = (id, estado, det) => { res.push({ caso: id, estado, det }); console.log(`${estado.padEnd(9)} ${id} | ${JSON.stringify(det).slice(0, 700)}`); guardar(); };
const guardar = (extra = {}) => fs.writeFileSync(`${L.out}/resultado.json`, JSON.stringify({ grupo: G, seg: Math.round((Date.now() - t0) / 1000), ...meta, ...extra, casos: res, consola: L.consola.slice(-400) }, null, 1));
const meta = {}; const paso = async (id, f) => { try { await f(); } catch (e) { caso(id, "ERROR", String(e.stack).slice(0, 600)); } };
const gm = () => T["GM-1"] ?? T["GM-2"];
const primario = async () => { const id = await gm().ev(() => game.mtrol.integration.getPrimaryGMId()); return gm().ev(id => game.users.get(id)?.name, id); };

// Item descartable nuevo por caso, con datos variados. La copia original se toma del documento creado.
async function item(actor = "A", cambios = {}) {
  const nombre = `Prueba ${G}-${++n}`;
  const r = await gm().ev(async ({ a, nombre, cambios }) => {
    const act = game.actors.get(a); const dat = foundry.utils.mergeObject({ name: nombre, type: "objeto", img: "icons/svg/sword.svg",
      system: { cantidad: 1, peso: 3, valor: 17, descripcion: "<p>Única</p>", equipable: true, slot: "", danio: "1d8", defensa: 2, material: "acero" },
      flags: { "mtrol": { qaMejora: { nivel: 3, runas: ["fuego", "luz"] } }, "world": { qaAjeno: { a: 1, b: null, c: [1, { d: 2 }] } } },
      effects: [{ name: "Filo", img: "icons/svg/aura.svg", disabled: false, changes: [{ key: "system.qa", mode: 2, value: "1" }], flags: { world: { qa: true } } }] }, cambios);
    const [i] = await act.createEmbeddedDocuments("Item", [dat]); const [e] = i.effects; await e?.update({ origin: i.uuid });
    return { id: i.id, uuid: i.uuid, actor: act.id, nombre, obj: i.toObject() };
  }, { a: S[actor], nombre, cambios });
  await until(async () => (await Promise.all(Object.values(T).map(c => c.ev(u => !!fromUuidSync(u), r.uuid)))).every(Boolean), 8000);
  originales[r.uuid] = r; return r;
}
// Soltar por el camino real de Foundry: el mismo hook que dispara el lienzo.
const soltar = (c, it, x = 500 + n * 40, y = 600) => T[c].ev(({ u, x, y }) => { const d = { type: "Item", uuid: u, x, y }; return Hooks.call("dropCanvasData", canvas, d); }, { u: it.uuid, x, y });
const enviar = (c, it, tx, timeoutMs = 30000) => T[c].ev(async ({ u, tx, sc, timeoutMs }) => { const m = await import("/systems/mtrol/scripts/core/socket-requests.js"); const i = fromUuidSync(u);
  return m.requestPrimaryGM("mtrolGroundDrop", { sourceActorUuid: i?.parent.uuid ?? u.split(".Item.")[0], sourceItemUuid: u, sceneId: sc, position: { x: 700, y: 900 } }, { transactionId: tx, notifyOnTimeout: false, timeoutMs }); }, { u: it.uuid, tx, sc: S.escena, timeoutMs });

const leer = (it, c = gm()) => c.ev(({ u, sc }) => {
  const s = game.scenes.get(sc), f = s._source.flags?.mtrol ?? {}, plano = o => Object.values(o ?? {}).filter(x => x && typeof x === "object");
  const auth = plano(f.groundAuthorityRecords?.records ?? f.groundAuthorityRecords?.entries ?? f.groundAuthorityRecords).filter(r => r.provenance?.sourceItemUuid === u);
  const ids = auth.map(a => a.groundId), pub = plano(f.groundPublicProjections?.records ?? f.groundPublicProjections?.entries ?? f.groundPublicProjections).filter(r => ids.includes(r.groundId));
  const rc = plano(f.groundCommandReceipts?.receipts).filter(r => (r.prepared?.sourceItemUuid ?? r.sourceItemUuid) === u);
  const led = plano(game.settings.get("mtrol", "tradeRuntime")?.reservations).filter(r => r.itemUuid === u);
  const capa = canvas.ground ?? canvas.primary?.ground;
  return { item: !!fromUuidSync(u), auth: auth.map(a => ({ id: a.groundId, l: a.lifecycle, v: a.visibility, snap: a.itemSnapshot, motivo: a.recoveryEvidence?.reasonCode ?? null })),
    pub: pub.map(p => ({ id: p.groundId, v: p.visibility, img: p.appearance?.img, claves: Object.keys(p).sort().join() })),
    rec: rc.map(r => ({ tx: r.transactionId, st: r.status, seg: r.failureSafety ?? null, cp: Object.keys(r.checkpoints ?? {}), err: r.error ?? r.reasonCode ?? null })), res: led.map(r => r.state),
    sprites: ids.filter(i => capa?.spriteEntries?.has?.(i)).length, estructura: Object.keys(f.groundAuthorityRecords ?? {}).slice(0, 4) };
}, { u: it.uuid, sc: S.escena });
// Iguales salvo sellos internos de Foundry (_stats): conserva atributos, mejoras, efectos, orígenes y flags.
const limpio = v => Array.isArray(v) ? v.map(limpio) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).filter(k => k !== "_stats").sort().map(k => [k, limpio(v[k])])) : v;
const dif = (a, b, p = "") => { if (JSON.stringify(a) === JSON.stringify(b)) return []; if (!a || !b || typeof a !== "object" || typeof b !== "object") return [`${p}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`]; return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(k => dif(a[k], b[k], `${p}.${k}`)); };
// Oráculo P + V = 1. PASS = estado limpio; CONTENIDO = nada perdido ni duplicado pero queda bloqueado para revisión.
function juzgar(e, it) {
  const vivos = e.auth.filter(a => a.l !== "TOMBSTONED"), act = vivos.filter(a => a.l === "ACTIVE" && a.v === "REVEALED"), abiertas = e.res.filter(r => ["RESERVED", "COMMITTING", "RECOVERY_REQUIRED"].includes(r));
  const datos = vivos.length ? dif(limpio(it.obj), limpio(vivos[0].snap?.item)) : e.item ? dif(limpio(it.obj), limpio(it.ahora ?? it.obj)) : [];
  const r = { P: +e.item, V: vivos.length, vida: vivos.map(a => `${a.l}/${a.v}${a.motivo ? "/" + a.motivo : ""}`), rec: e.rec.map(r => `${r.st}${r.seg ? "/" + r.seg : ""}`), cp: e.rec.at(-1)?.cp?.at(-1) ?? null, res: e.res, sprites: e.sprites, datos: datos.slice(0, 6) };
  if (!e.item && !vivos.length) return ["PERDIDA", r]; if (e.item && act.length || vivos.length > 1) return ["DUPLICADO", r]; if (datos.length) return ["DATOS", r];
  if (!e.item && act.length === 1 && !abiertas.length && e.rec.every(x => x.st === "completed" || x.st === "failed") && e.rec.some(x => x.st === "completed") && e.pub.length === 1 && e.pub[0].v === "REVEALED") return ["PASS", { ...r, final: "EN_SUELO" }];
  if (e.item && !vivos.length && !abiertas.length && !e.rec.some(x => ["pending", "recovery-required"].includes(x.st))) return ["PASS", { ...r, final: "EN_INVENTARIO" }];
  return ["CONTENIDO", r];
}
const estable = async (it, ms = 12000) => { let u, r; await until(async () => { u = await leer(it); r = juzgar(u, it); return r[0] === "PASS"; }, ms, 250); return [...r, u]; };

// Falla inyectada en el Primary, en la frontera exacta. antes: no se escribe; despues: se escribe y se corta; rechazo; ack: se aplica y lanza error.
const inyectar = (c, it, punto, modo) => T[c].ev(({ u, sc, punto, modo }) => {
  const s = game.scenes.get(sc), act = fromUuidSync(u).parent, plano = o => Object.values(o ?? {}).filter(x => x && typeof x === "object"); const hit = window.__hit = { n: 0, ok: false, err: null }; const rest = [];
  const ruta = o => plano(o?.records ?? o?.entries ?? o);
  const es = (clase, v) => { const [k, q] = punto.split(":"); if (k !== clase || hit.n) return false; if (k === "delete") return true;
    if (k === "led") return plano(v?.reservations).some(r => r.itemUuid === u && r.state === q);
    if (k === "rec") return plano(v?.receipts).some(r => (r.prepared?.sourceItemUuid ?? r.sourceItemUuid) === u && (q === "completed" ? r.status === "completed" : r.checkpoints?.[q]));
    if (k === "auth") return ruta(v).some(r => r.provenance?.sourceItemUuid === u && (r.lifecycle === q || (q === "REVEALED" && r.visibility === q)));
    if (k === "pub") { const ids = ruta(s.getFlag("mtrol", "groundAuthorityRecords")).filter(r => r.provenance?.sourceItemUuid === u).map(r => r.groundId); return ruta(v).some(r => ids.includes(r.groundId) && r.visibility === q); } };
  const corte = async real => { hit.n++; if (modo === "antes") { hit.ok = true; return new Promise(() => {}); } if (modo === "rechazo") { hit.ok = true; throw new Error("QA: rechazo inyectado"); }
    await real(); hit.ok = true; if (modo === "despues") return new Promise(() => {}); throw new Error("QA: confirmación perdida"); };
  const env = (o, m, clase, val) => { const propio = Object.hasOwn(o, m), orig = o[m]; Object.defineProperty(o, m, { configurable: true, writable: true, value: function (...a) { const cl = clase(a); const real = () => orig.apply(this, a); return cl && es(cl, val(a)) ? corte(real) : real(); } }); rest.push(() => propio ? (o[m] = orig) : delete o[m]); };
  env(s, "setFlag", a => ({ groundCommandReceipts: "rec", groundAuthorityRecords: "auth", groundPublicProjections: "pub" })[a[1]], a => a[2]);
  env(game.settings, "set", a => a[1] === "tradeRuntime" ? "led" : null, a => a[2]);
  env(act, "deleteEmbeddedDocuments", a => a[0] === "Item" ? "delete" : null, a => a[1]);
  window.__restaurar = () => { rest.forEach(f => f()); return hit; };
}, { u: it.uuid, sc: S.escena, punto, modo });
const golpe = (c, ms = 12000) => until(() => T[c].ev(() => window.__hit?.ok && { ...window.__hit }), ms);
const PUNTOS = ["led:RESERVED", "rec:capacity-reserved", "auth:PENDING", "pub:INVISIBLE", "rec:ground-pending", "led:COMMITTING", "rec:capacity-committing", "rec:source-delete-dispatching", "delete:x", "rec:source-debit-confirmed", "auth:ACTIVE", "rec:ground-active", "auth:REVEALED", "pub:REVEALED", "rec:ground-published", "led:COMMITTED", "rec:capacity-committed", "rec:completed"];
const releer = []; const registrar = (id, it, estado) => releer.push({ id, it, estado });

async function preparar() {
  meta.backup = L.mundoLimpio(); await L.arrancar(); await L.join("GM-1");
  S = await T["GM-1"].ev(async () => {
    const [u1, u2] = ["Jug-1", "Jug-2"].map(x => game.users.getName(x).id), cre = (name, own) => Actor.create({ name, type: "personaje", ownership: { default: 0, ...own }, prototypeToken: { actorLink: true, name, texture: { src: "icons/svg/mystery-man.svg" } } });
    const s = await Scene.create({ name: "G3B1", width: 4000, height: 2000, padding: 0, grid: { type: 1, size: 100 }, tokenVision: false, ownership: { default: 2 } });
    const A = await cre("Personaje A", { [u1]: 3 }), B = await cre("Personaje B", { [u2]: 3 }); await s.activate(); await s.view();
    for (const [a, x] of [[A, 500], [B, 900]]) await s.createEmbeddedDocuments("Token", [(await a.getTokenDocument({ x, y: 500 })).toObject()]);
    return { escena: s.id, A: A.id, B: B.id, version: game.version, sistema: game.system.version };
  });
  for (const c of ["GM-2", "Jug-1", "Jug-2"]) await L.join(c); await wait(1500); meta.entorno = { foundry: S.version, sistema: S.sistema, sha: process.env.SHA ?? null, primario: await primario() };
}

async function grupoA() {
  await paso("A01 soltar arrastrando desde la ficha", async () => { const it = await item(), p = T["Jug-1"].page;
    await T["Jug-1"].ev(async a => { const s = game.actors.get(a).sheet; await s.render(true); }, S.A); const fila = `tr.mtrol-draggable-objeto[data-item-id="${it.id}"]`;
    await p.waitForSelector(fila, { state: "attached", timeout: 10000 }); await p.evaluate(() => document.querySelector('a.item[data-tab="inventario"]')?.click()); await p.evaluate(a => game.actors.get(a).sheet.setPosition({ left: 700, top: 20 }), S.A); await wait(500);
    await p.locator(fila).scrollIntoViewIfNeeded(); const r = await p.locator(fila).boundingBox(); await p.mouse.move(r.x + 60, r.y + r.height / 2); await p.mouse.down(); await p.mouse.move(400, 500, { steps: 12 }); await wait(150); await p.mouse.move(380, 520, { steps: 3 }); await p.mouse.up();
    const [e, d] = await estable(it); await p.screenshot({ path: `${L.out}/A01.png` }).catch(() => {}); registrar("A01", it, e); caso("A01 soltar arrastrando desde la ficha", e, d); await T["Jug-1"].ev(a => game.actors.get(a).sheet.close(), S.A); });
  await paso("A02 visible en los 4 clientes", async () => { const it = await item(); await soltar("Jug-1", it); const [e, d, u] = await estable(it); await wait(800); const s = {}; for (const c of Object.values(T)) s[c.nombre] = (await leer(it, c)).sprites; registrar("A02", it, e);
    caso("A02 visible en los 4 clientes", e === "PASS" && Object.values(s).every(x => x === 1) ? "PASS" : "FAIL", { ...d, s, pub: u.pub }); });
  for (const [id, c] of [["A03 suelta el GM asistente", "GM-2"], ["A04 suelta el propio GM primario", "GM-1"]]) await paso(id, async () => { const real = c === "GM-1" ? await primario() : ["GM-1", "GM-2"].find(x => x !== meta.entorno.primario); const it = await item(); const t = Date.now(); await soltar(real, it); const [e, d] = await estable(it, c === "GM-1" ? 65000 : 12000); registrar(id, it, e);
    caso(id, e === "PASS" && d.final === "EN_SUELO" ? "PASS" : e === "PASS" ? "FAIL" : e, { ...d, cliente: real, ms: Date.now() - t, nota: e === "PASS" && d.final !== "EN_SUELO" ? "no se creó nada; el objeto sigue en el inventario" : undefined }); });
  for (const [id, c, actor, cambios] of [["A05 rechaza objeto ajeno", "Jug-2", "A", {}], ["A06 rechaza cantidad 2", "Jug-1", "A", { system: { cantidad: 2 } }], ["A07 rechaza equipado", "Jug-1", "A", { system: { slot: "manoDer", equipado: true } }]]) await paso(id, async () => { const it = await item(actor, cambios); const r = await enviar(c, it, `qa-${G}-${n}`); await wait(500); const [e, d] = await estable(it, 2000); caso(id, r.ok === false && e === "PASS" && d.final === "EN_INVENTARIO" ? "PASS" : "FAIL", { ...d, motivo: r.reasonCode ?? r.error }); });
  await paso("A08 doble envío simultáneo", async () => { const it = await item(); const r = await T["Jug-1"].ev(async ({ u, sc }) => { const m = await import("/systems/mtrol/scripts/core/socket-requests.js"), i = fromUuidSync(u); return Promise.all(["x", "y"].map(k => m.requestPrimaryGM("mtrolGroundDrop", { sourceActorUuid: i.parent.uuid, sourceItemUuid: u, sceneId: sc, position: { x: 800, y: 800 } }, { transactionId: `qa-doble-${i.id}-${k}`, notifyOnTimeout: false }))); }, { u: it.uuid, sc: S.escena });
    const [e, d] = await estable(it); registrar("A08", it, e); caso("A08 doble envío simultáneo", e === "PASS" && r.filter(x => x.ok).length === 1 ? "PASS" : e === "PASS" ? "FAIL" : e, { ...d, r: r.map(x => x.ok || x.reasonCode || x.error) }); });
  await paso("A09 repetir un pedido ya completado", async () => { const it = await item(), tx = `qa-rep-${it.id}`; const a = await enviar("Jug-1", it, tx), b = await enviar("Jug-1", it, tx); const [e, d] = await estable(it); registrar("A09", it, e); caso("A09 repetir un pedido ya completado", e === "PASS" && a.ok && b.ok && a.result?.groundId === b.result?.groundId ? "PASS" : e === "PASS" ? "FAIL" : e, { ...d, a: a.result?.groundId, b: b.result?.groundId ?? b.error }); });
  await paso("A10 se pierde la confirmación", async () => { const it = await item(); const p = await primario();
    await T[p].ev(() => { const o = game.socket.emit; let q = 1; game.socket.emit = function (ev, m, ...r) { if (q && m?.action === "mtrolSocketResponse") { q--; window.__tragado = true; return this; } return o.call(this, ev, m, ...r); }; window.__sock = () => { game.socket.emit = o; }; });
    const t = Date.now(), r = await T["Jug-1"].ev(async ({ u, sc }) => { const m = await import("/systems/mtrol/scripts/core/socket-requests.js"), i = fromUuidSync(u), pl = { sourceActorUuid: i.parent.uuid, sourceItemUuid: u, sceneId: sc, position: { x: 900, y: 900 } }, o = { transactionId: `qa-ack-${i.id}`, notifyOnTimeout: false }; const a = await m.requestPrimaryGM("mtrolGroundDrop", pl, o); const b = await m.requestPrimaryGM("mtrolGroundDrop", pl, o); return { a: a.reasonCode, b: b.ok }; }, { u: it.uuid, sc: S.escena });
    const tr = await T[p].ev(() => { window.__sock(); return !!window.__tragado; }); const [e, d] = await estable(it); registrar("A10", it, e); caso("A10 se pierde la confirmación", !tr ? "BLOCKED" : e === "PASS" && r.a === "SOCKET_TIMEOUT" && r.b ? "PASS" : e === "PASS" ? "FAIL" : e, { ...d, r, ms: Date.now() - t }); });
  await paso("A11 el jugador se desconecta al soltar y vuelve", async () => { const it = await item(); await soltar("Jug-1", it); await L.salir("Jug-1"); const [e, d] = await estable(it); await L.join("Jug-1"); await wait(1200); const j = await leer(it, T["Jug-1"]); registrar("A11", it, e); caso("A11 el jugador se desconecta al soltar y vuelve", e === "PASS" && (d.final === "EN_INVENTARIO" ? j.item : j.sprites === 1 && !j.item) ? "PASS" : e === "PASS" ? "FAIL" : e, { ...d, alVolver: { item: j.item, sprites: j.sprites } }); });
  await paso("A12 cambio de escena y recarga", async () => { const it = await item(); await soltar("Jug-1", it); const [e, d] = await estable(it); const c = T["Jug-1"]; await c.page.reload(); await L.listo(c); await wait(1200); const j = await leer(it, c); registrar("A12", it, e); caso("A12 recarga del jugador", e === "PASS" && j.sprites === 1 ? "PASS" : e === "PASS" ? "FAIL" : e, { ...d, sprites: j.sprites }); });
  // Sondas para PICKUP-01, no son parte de G3B1: ¿el lote de Foundry es todo o nada?, ¿se rechaza un id repetido?
  await paso("S1 lote: crear en personaje y escribir en escena", async () => { const r = await T[await primario()].ev(async ({ a, sc }) => { const act = game.actors.get(a), s = game.scenes.get(sc), id = () => foundry.utils.randomID(), out = {}; const dato = _id => ({ _id, name: "Sonda", type: "objeto", system: { cantidad: 1 } });
      const lote = async (nombre, segunda, _id = id()) => { const antes = act.items.has(_id); let err = null; try { await foundry.documents.modifyBatch([{ action: "create", documentName: "Item", parent: act, keepId: true, data: [dato(_id)] }, segunda]); } catch (e) { err = String(e.message ?? e).slice(0, 200); } await new Promise(z => setTimeout(z, 500)); out[nombre] = { err, creado: !antes && act.items.has(_id), escena: s._source.flags?.world?.sonda ?? null }; return _id; };
      const i1 = await lote("ok", { action: "update", documentName: "Scene", updates: [{ _id: s.id, "flags.world.sonda": "ok" }] });
      const i2 = await lote("segundaInvalida", { action: "update", documentName: "Scene", updates: [{ _id: s.id, "flags.world.sonda": "mal", "grid.size": -5 }] });
      const i3 = await lote("segundaInexistente", { action: "delete", documentName: "Item", parent: act, ids: [id()] });
      const h = Hooks.on("preUpdateScene", () => false); const i4 = await lote("segundaCancelada", { action: "update", documentName: "Scene", updates: [{ _id: s.id, "flags.world.sonda": "cancelada" }] }); Hooks.off("preUpdateScene", h);
      let rep = null; const n0 = act.items.size; try { const z = await act.createEmbeddedDocuments("Item", [{ ...dato(i1), name: "Repetido" }], { keepId: true }); rep = `sin error (${z.length})`; } catch (e) { rep = String(e.message ?? e).slice(0, 200); } out.idRepetido = { rep, nombre: act.items.get(i1)?.name ?? null, delta: act.items.size - n0 }; out.ids = [i1, i2, i3, i4]; return out; }, { a: S.B, sc: S.escena });
    const c = T["Jug-2"]; await c.page.reload(); await L.listo(c); r.trasRecargar = await c.ev(({ a, ids }) => ids.map(i => game.actors.get(a).items.has(i)), { a: S.B, ids: r.ids });
    caso("S1 lote", "DATO", { ...r, todoONada: r.ok.creado && r.ok.escena === "ok" && !r.trasRecargar.slice(1).some(Boolean) }); });
  for (const modo of ["rechazo", "ack"]) for (const punto of PUNTOS) { const id = `A2 ${modo} ${punto}`; await paso(id, async () => { const it = await item(), p = await primario(); await inyectar(p, it, punto, modo); const r = await enviar("Jug-1", it, `qa-${modo}-${it.id}`, 8000); const h = await T[p].ev(() => window.__restaurar());
    if (!h.ok) return caso(id, "BLOCKED", { nota: "la frontera no se alcanzó", r: r.reasonCode ?? r.ok }); let [e, d] = await estable(it, 2500); let reintento; if (e === "CONTENIDO") { reintento = await enviar("Jug-1", it, `qa-${modo}-${it.id}`, 8000); [e, d] = await estable(it, 3000); } registrar(id, it, e); caso(id, e, { ...d, r: r.reasonCode ?? r.ok, reintento: reintento && (reintento.reasonCode ?? reintento.ok) }); }); }
}
// Se cae el GM primario en cada frontera; el otro GM hereda; luego vuelve el primero.
async function grupoB(modo) {
  for (const punto of PUNTOS) { const id = `B ${modo} ${punto}`; await paso(id, async () => { const it = await item(), a = await primario(), b = a === "GM-1" ? "GM-2" : "GM-1"; await inyectar(a, it, punto, modo); await soltar("Jug-1", it); const h = await golpe(a); 
    if (!h) { await T[a].ev(() => window.__restaurar()); return caso(id, "BLOCKED", { nota: "la frontera no se alcanzó" }); }
    const corte = juzgar(await leer(it), it); await L.salir(a); const heredo = await until(async () => await T[b].ev(() => game.mtrol.integration.getPrimaryGMId() === game.user.id), 15000); const [e1, d1] = await estable(it, 8000);
    await L.join(a); await until(async () => (await primario()) === a, 10000); const [e2, d2] = await estable(it, 5000); registrar(id, it, e2); caso(id, !heredo ? "BLOCKED" : e2, { alCortar: corte[0], conElOtroGM: e1, final: d2, d1: e1 === e2 ? undefined : d1 }); }); }
}
async function grupoC() {
  const its = []; for (let i = 0; i < 3; i++) await paso(`C0${i + 1} previo`, async () => { const it = await item(); await soltar("Jug-1", it); const [e, d] = await estable(it); its.push([`C0${i + 1} completado antes de reiniciar`, it]); if (e !== "PASS") caso(`C0${i + 1} previo`, e, d); });
  for (const punto of ["rec:capacity-reserved", "auth:PENDING", "rec:source-delete-dispatching", "delete:x", "rec:source-debit-confirmed", "auth:ACTIVE", "led:COMMITTED"]) { const it = await item(), a = await primario(); its.push([`C reinicio con corte en ${punto}`, it]);
    await inyectar(a, it, punto, "despues"); await soltar("Jug-1", it); const h = await golpe(a);
    // Un reinicio por corte: así cada operación interrumpida se recupera sola.
    const limpioFin = await reiniciar(); if (!h || !limpioFin) { caso(its.at(-1)[0], "BLOCKED", { frontera: !!h, apagadoLimpio: limpioFin }); its.pop(); } else { const [e, d] = await estable(it, 10000); registrar(its.at(-1)[0], it, e); caso(its.at(-1)[0], e, d); } }
  for (const [id, it] of its.filter(([i]) => i.startsWith("C0"))) { const [e, d] = await estable(it, 5000); const s = (await leer(it, T["Jug-1"])).sprites; registrar(id, it, e); caso(id, e === "PASS" && s === 1 ? "PASS" : e === "PASS" ? "FAIL" : e, { ...d, vistoPorJugador: s }); }
}
async function reiniciar() {
  const otro = T["GM-2"]; await otro.ev(() => { game.shutDown(); }).catch(() => {});
  const ok = !!await until(async () => { const r = await (await fetch(`${L.URL0}/api/status`)).json(); return r.active === false; }, 30000, 250);
  for (const c of Object.keys(T)) await L.salir(c); if (!ok) return false; await wait(1500); await L.apagarServidor(); await wait(1000); await L.arrancar(); for (const c of ["GM-1", "GM-2", "Jug-1", "Jug-2"]) await L.join(c); await wait(1500); return true;
}
try {
  await preparar(); if (G === "A") await grupoA(); if (G === "B1") await grupoB("antes"); if (G === "B2") await grupoB("despues"); if (G === "C") await grupoC();
  // Relectura final: pasados los reintentos tardíos, nada se duplicó, apareció ni desapareció.
  await wait(35000); let cambios = 0; for (const r of releer) { const [e, d] = juzgar(await leer(r.it), r.it); if (e !== r.estado) { cambios++; caso(`relectura ${r.id}`, e, { antes: r.estado, ...d }); } } caso("Z relectura final a los 35 s", cambios ? "FAIL" : "PASS", { revisados: releer.length, cambios });
} catch (e) { caso("arranque", "BLOCKED", String(e.stack).slice(0, 800)); } finally { await L.cerrar(); const cuenta = {}; for (const r of res) cuenta[r.estado] = (cuenta[r.estado] ?? 0) + 1; guardar({ cuenta }); console.log(JSON.stringify(cuenta)); process.exit(0); }
