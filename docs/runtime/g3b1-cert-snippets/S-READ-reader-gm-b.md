# S-READ — Lector independiente (GM-B)

Procedimiento: `docs/runtime/g3b1-runtime-certification.md` (G3B1-CERT-01). Versión de snippets: `g3b1-snippets/1`.
**Estado: pendiente de revisión específica de Codex. No ejecutar** hasta QA específica favorable + GO runtime.

Cliente autorizado: **GM-B**, como **lector** (DEC-R2-03; R2.2 §6.1). GM-B **no se instrumenta**: este snippet no envuelve ningún método, no escribe documentos, settings ni flags y no emite por socket. Solo lee el estado replicado en GM-B y registra hooks **pasivos** de observación.

## 1. Qué lee (todas las claves según el código, [H] @ `adc9d5c`)

| Dato | Lectura | Referencia |
|---|---|---|
| Receipt TC del tx | `scene.getFlag("mtrol", "groundCommandReceipts").receipts[*]` con `transactionId === tx` (la clave persistente es `rk1_<hex>`, por eso se busca por campo) | `scripts/ground/ground-receipt-scope.js:5`, `:65–70`; `scripts/runtime/receipt-store.js:41–50`, `:64–67` |
| Authority Ground del tx | `scene.getFlag("mtrol", "groundAuthorityRecords").records[*]` con `provenance.operationId === tx` | `scripts/ground/ground-repository.js:12`; `scripts/runtime/ground-commands.js:582–588` |
| Public Ground | `scene.getFlag("mtrol", "groundPublicProjections").records[groundId]` | `scripts/ground/ground-repository.js:11` |
| Estado del par | `detectGroundPairState(public, authority)` (función pura) | `scripts/ground/ground-schema.js:305` |
| Reserva propia | `game.settings.get("mtrol", "tradeRuntime").reservations["ground:<tx>"]` | `scripts/trade/trade-runtime-repository.js:2`, `:84`; `scripts/runtime/ground-commands.js:189–191`; estados en `scripts/runtime/shared-reservation-ledger.js:2–5` |
| Fuente | `game.actors.get(actorId).items.get(itemId)`; huella con `createReceiptFingerprint(item.toObject())` (función pura) comparada con `receipt.prepared.expectedSourceFingerprint` | `scripts/runtime/receipt-store.js:33–39`; `scripts/runtime/ground-commands.js:241–263`, `:503` |
| Checkpoints TC | `receipt.checkpoints` (los receipts `ground.drop` no se compactan: el prefijo `ground.` no es replayable) | `scripts/runtime/transaction-coordinator.js:142–148`; `scripts/runtime/receipt-store.js:82–86`, `:117–129` |
| Primary efectivo | `game.mtrol.integration.getPrimaryGMId()` | `scripts/core/init.js:244`; `scripts/core/authority-service.js:36–40` |

**Importación de funciones puras.** `receipt-store.js` no importa nada; `ground-schema.js` importa `item-transfer-data.js` → `item-invariants.js` → `constants/body-slots.js`, todos sin efectos de nivel superior conocidos [H por lectura de imports; Codex confirma]. Si el import resolviera a otra instancia del módulo, el resultado sería el mismo porque las funciones usadas son puras.

**Réplica frente a relectura fresca.** GM-B lee su réplica local, que refleja actualizaciones aceptadas por el servidor. Para las observaciones finales y de cierre se exige además una **relectura fresca** (recargar GM-B y volver a leer) cuando GM-B **no** es el Primary; si GM-B es el Primary (F13/F15), la recarga provocaría otro relevo: se registra `fresh: false` y la relectura fresca se hace con un segundo lector no instrumentado (P3 para Scene y settings de mundo) o se difiere al momento en que GM-A haya retomado la primacía.

## 2. Código

```js
// G3B1-CERT-01 · S-READ · Lector independiente (GM-B) · g3b1-snippets/1
// Sólo lectura. Sin wrappers. Revisión específica de Codex obligatoria antes de cualquier ejecución.
(() => {
  "use strict";
  const VERSION = "g3b1-snippets/1";
  if (globalThis.G3B1R) throw new Error("G3B1R ya existe en esta pestaña.");
  if (!game.user?.isGM) throw new Error("S-READ se instala en GM-B.");

  const copy = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const stable = v => Array.isArray(v) ? v.map(stable)
    : (v && typeof v === "object") ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
  async function digest(value) {                                       // idéntica a S-PRIM
    const bytes = new TextEncoder().encode(JSON.stringify(stable(value ?? null)));
    const buf = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
  }
  const R = { runId: null, caseId: null, seq: 0, log: [], hookIds: [], watch: null };
  function rec(entry) {
    const e = Object.freeze(copy({ v: VERSION, reader: game.user.id, runId: R.runId, caseId: R.caseId,
      seq: ++R.seq, at: new Date().toISOString(), ...entry }));
    R.log.push(e);
    console.info("[G3B1][READ]", JSON.stringify(e));
    return e;
  }
  const receiptOf = (rt, tx) => Object.values(rt?.receipts ?? {}).find(r => r?.transactionId === tx) ?? null;
  const authorityOf = (env, tx) => Object.values(env?.records ?? {}).find(r => r?.provenance?.operationId === tx) ?? null;
  const reservationOf = (rt, tx) => rt?.reservations?.[`ground:${tx}`] ?? null;
  const ACTIVE_RES = ["RESERVED", "COMMITTING", "RECOVERY_REQUIRED"];
  const primaryId = () => game.mtrol?.integration?.getPrimaryGMId?.() ?? null;

  let pure = null;
  async function pureFns() {
    if (pure) return pure;
    const base = location.origin;
    const [rs, gs] = await Promise.all([
      import(new URL("/systems/mtrol/scripts/runtime/receipt-store.js", base).href),
      import(new URL("/systems/mtrol/scripts/ground/ground-schema.js", base).href)]);
    pure = { createReceiptFingerprint: rs.createReceiptFingerprint, detectGroundPairState: gs.detectGroundPairState };
    return pure;
  }

  function oracle({ source, debitConfirmed, pairStatus, authority, pub, reservation, receipt }) {
    const rr = reservation?.state === "RECOVERY_REQUIRED" || authority?.lifecycle === "RECOVERY_REQUIRED"
      || receipt?.status === "recovery-required";
    const published = pairStatus === "MATCHED" && authority?.lifecycle === "ACTIVE"
      && authority?.visibility === "REVEALED" && pub?.visibility === "REVEALED";
    const L = reservation && ACTIVE_RES.includes(reservation.state) ? 1 : 0;
    let state = "UNDETERMINED", P = null, V = null, D = null;
    if (source === "UNREADABLE" || source === "CHANGED") state = "UNDETERMINED";
    else if (published) { state = "PUBLISHED"; P = source === "ABSENT" ? 0 : 1; V = 1; D = 0; }
    else if (source === "ABSENT" && debitConfirmed) { state = "DEBIT_CONFIRMED"; P = 0; V = 0; D = 1; }
    else if (source === "ABSENT") { state = "PENDING_RECONCILIATION"; P = 0; V = 0; D = null; }
    else { state = "PRE_DEBIT"; P = 1; V = 0; D = 0; }
    const determinate = ["PRE_DEBIT", "DEBIT_CONFIRMED", "PUBLISHED"].includes(state);
    return { state, rrContainment: rr, P, V, D, L, N: 1,
      sum: determinate ? P + V + D : null, equality: determinate ? P + V + D === 1 : null,
      availability: state === "PRE_DEBIT" ? P - L : null };
  }

  async function snapshot({ label, sceneId, tx = null, actorId, itemId, fresh = false }) {
    const { createReceiptFingerprint, detectGroundPairState } = await pureFns();
    const scene = game.scenes.get(sceneId);
    if (!scene) return rec({ type: "SNAPSHOT", label, readable: false, error: "Scene ausente" });
    const receipts = scene.getFlag("mtrol", "groundCommandReceipts") ?? null;
    const authEnv = scene.getFlag("mtrol", "groundAuthorityRecords") ?? null;
    const pubEnv = scene.getFlag("mtrol", "groundPublicProjections") ?? null;
    const trade = game.settings.get("mtrol", "tradeRuntime") ?? null;
    const receipt = tx ? receiptOf(receipts, tx) : null;
    const receiptsForTx = tx ? Object.values(receipts?.receipts ?? {}).filter(r => r?.transactionId === tx).length : null;
    const groundsForTx = tx ? Object.values(authEnv?.records ?? {}).filter(r => r?.provenance?.operationId === tx) : [];
    const authority = groundsForTx[0] ?? null;
    const groundId = authority?.groundId ?? receipt?.prepared?.groundId ?? null;
    const pub = groundId ? (pubEnv?.records?.[groundId] ?? null) : null;
    const pair = (authority || pub) ? detectGroundPairState(pub, authority) : { status: "NONE", issues: [] };
    const reservation = tx ? reservationOf(trade, tx) : null;
    const actor = game.actors.get(actorId);
    const item = actor?.items?.get(itemId) ?? null;
    const itemUuid = actor && itemId ? `${actor.uuid}.Item.${itemId}` : null;
    const activeForItem = Object.values(trade?.reservations ?? {})
      .filter(r => r?.itemUuid === itemUuid && ACTIVE_RES.includes(r.state))
      .map(r => ({ operationId: r.operationId, domain: r.domain, state: r.state, quantity: r.quantity }));
    let source = "UNREADABLE", fingerprint = null;
    try {
      if (!actor) source = "UNREADABLE";
      else if (!item) source = "ABSENT";
      else {
        fingerprint = await createReceiptFingerprint(item.toObject());
        const expected = receipt?.prepared?.expectedSourceFingerprint ?? null;
        source = expected ? (fingerprint === expected ? "EXACT" : "CHANGED") : "PRESENT";
      }
    } catch (error) { source = "UNREADABLE"; }
    const debitConfirmed = Boolean(receipt?.checkpoints?.["source-debit-confirmed"]);
    const o = oracle({ source, debitConfirmed, pairStatus: pair.status, authority, pub, reservation, receipt });
    return rec({
      type: "SNAPSHOT", label, fresh: Boolean(fresh), readable: true, sceneId, tx, groundId,
      primaryId: primaryId(),
      activeGMs: game.users.filter(u => u.isGM && u.active).map(u => u.id).sort(),
      receipt: receipt ? { status: receipt.status, kind: receipt.kind ?? null, failureSafety: receipt.failureSafety ?? null,
        recoveryReason: receipt.recoveryReason ?? null, checkpoints: Object.keys(receipt.checkpoints ?? {}),
        resultReasonCode: receipt.result?.reasonCode ?? null, fingerprint: receipt.fingerprint ?? null,
        reservationOperationId: receipt.prepared?.reservationOperationId ?? null } : null,
      receiptsForTx, groundsForTx: groundsForTx.length,
      authority: authority ? { lifecycle: authority.lifecycle, visibility: authority.visibility,
        pickupEnabled: authority.pickupEnabled, recoveryEvidence: authority.recoveryEvidence ?? null } : null,
      public: pub ? { visibility: pub.visibility, pickupEnabled: pub.pickupEnabled } : null,
      pair: { status: pair.status, issues: pair.issues ?? [] },
      reservation: reservation ? { state: reservation.state, quantity: reservation.quantity, revision: reservation.revision,
        domain: reservation.domain, evidence: reservation.evidence ?? null } : null,
      activeReservationsForItem: activeForItem,
      source: { status: source, present: Boolean(item), cantidad: item?.system?.cantidad ?? null,
        equipado: item?.system?.equipado ?? null, fingerprint },
      oracle: o,
      revisions: { receipts: receipts?.revision ?? null, authority: authEnv?.revision ?? null,
        public: pubEnv?.revision ?? null, tradeRuntime: trade?.revision ?? null }
    });
  }

  // Digest del valor durable de la escritura concreta (misma proyección que S-PRIM).
  async function digestFor({ kind, sceneId, tx, groundId = null, actorId = null, itemId = null }) {
    const scene = game.scenes.get(sceneId);
    let project;
    if (kind === "receipts") {
      const f = scene.getFlag("mtrol", "groundCommandReceipts");
      project = { revision: f?.revision ?? null, receipt: receiptOf(f, tx) };
    } else if (kind === "authority") {
      const f = scene.getFlag("mtrol", "groundAuthorityRecords");
      project = { revision: f?.revision ?? null, record: authorityOf(f, tx) };
    } else if (kind === "public") {
      const f = scene.getFlag("mtrol", "groundPublicProjections");
      project = { revision: f?.revision ?? null, record: f?.records?.[groundId] ?? null };
    } else if (kind === "tradeRuntime") {
      const t = game.settings.get("mtrol", "tradeRuntime");
      project = { revision: t?.revision ?? null, reservation: reservationOf(t, tx) };
    } else if (kind === "delete") {
      project = { present: Boolean(game.actors.get(actorId)?.items?.get(itemId)) };
    } else throw new Error(`kind desconocido: ${kind}`);
    const d = await digest(project);
    const e = rec({ type: "DIGEST", kind, tx, groundId, digest: d, project });
    return { digest: d, readerSeq: e.seq };
  }

  // Observación pasiva (hooks). No escribe; sólo registra transiciones durables vistas por GM-B.
  function watch({ sceneId, tx = null, actorId, itemId }) {
    if (R.watch) throw new Error("watch ya activo.");
    R.watch = { sceneId, tx, actorId, itemId };
    const quick = () => {
      const scene = game.scenes.get(sceneId);
      const t = R.watch.tx;
      const r = t ? receiptOf(scene?.getFlag("mtrol", "groundCommandReceipts"), t) : null;
      const a = t ? authorityOf(scene?.getFlag("mtrol", "groundAuthorityRecords"), t) : null;
      const p = a ? scene?.getFlag("mtrol", "groundPublicProjections")?.records?.[a.groundId] ?? null : null;
      const res = t ? reservationOf(game.settings.get("mtrol", "tradeRuntime"), t) : null;
      return { receipt: r ? { status: r.status, checkpoints: Object.keys(r.checkpoints ?? {}) } : null,
        authority: a ? { lifecycle: a.lifecycle, visibility: a.visibility } : null,
        public: p ? { visibility: p.visibility } : null, reservation: res?.state ?? null,
        sourcePresent: Boolean(game.actors.get(actorId)?.items?.get(itemId)), primaryId: primaryId() };
    };
    const on = (name, fn) => R.hookIds.push([name, Hooks.on(name, fn)]);
    on("updateScene", (scene, changes) => {
      if (scene.id !== sceneId || !changes?.flags?.mtrol) return;
      rec({ type: "WATCH", hook: "updateScene", keys: Object.keys(changes.flags.mtrol), state: quick() });
    });
    for (const h of ["updateSetting", "createSetting"]) on(h, setting => {
      if (setting?.key !== "mtrol.tradeRuntime") return;
      rec({ type: "WATCH", hook: h, state: quick() });
    });
    on("deleteItem", item => { if (item?.id === itemId) rec({ type: "WATCH", hook: "deleteItem", state: quick() }); });
    on("updateItem", item => { if (item?.id === itemId) rec({ type: "WATCH", hook: "updateItem", state: quick() }); });
    on("userConnected", (user, connected) => rec({ type: "WATCH", hook: "userConnected", userId: user?.id ?? null,
      connected: Boolean(connected), primaryId: primaryId() }));
    return rec({ type: "WATCH_ON", sceneId, tx, actorId, itemId, state: quick() });
  }

  globalThis.G3B1R = Object.freeze({
    VERSION,
    begin({ runId, caseId }) { R.runId = runId; R.caseId = caseId; return rec({ type: "BEGIN", primaryId: primaryId() }); },
    setTx(tx) { if (R.watch) R.watch.tx = tx; return rec({ type: "TX_SET", tx }); },
    snapshot, digestFor, watch,
    export() {
      const out = JSON.stringify({ v: VERSION, kind: "S-READ", exportedAt: new Date().toISOString(), log: R.log }, null, 2);
      rec({ type: "EXPORT", entries: R.log.length });
      return out;
    },
    restore() {
      for (const [name, id] of R.hookIds) Hooks.off(name, id);
      R.hookIds = []; R.watch = null;
      return rec({ type: "RESTORE", hooksRemoved: true });
    }
  });
  console.info("[G3B1][READ] S-READ cargado. Sólo lectura.", VERSION);
})();
```

## 3. Uso

- `G3B1R.begin({runId, caseId})`; `G3B1R.watch({sceneId, actorId, itemId})`; cuando se conoce el tx: `G3B1R.setTx(tx)`.
- Observaciones del acta: `await G3B1R.snapshot({label: "PRE" | "BOUNDARY" | "POST_RECOVERY" | "FINAL", sceneId, tx, actorId, itemId, fresh})`.
- APPLY_THEN_THROW: `await G3B1R.digestFor({kind, sceneId, tx, groundId, actorId, itemId})` → copiar `digest` y `readerSeq` a `G3B1P.confirmReread(...)` en GM-A.
- `F12-a`: `await G3B1R.digestFor({kind: "receipts", sceneId, tx})` con el receipt `completed` → `G3B1P.confirmDurable({requestId, digest, reader: "GM-B", readerSeq})`.
- Al cerrar el caso: `copy(G3B1R.export())` y `G3B1R.restore()`.
