# S-READ — Lector independiente (GM-B)

Procedimiento: `docs/runtime/g3b1-runtime-certification.md` (G3B1-CERT-01). Versión de snippets: `g3b1-snippets/2` (procedimiento v1.1).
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
| Fuente | `game.actors.get(actorId).items.get(itemId)` con Actor y colección `items` **legibles** e IDs **vinculados a la corrida**; huella con `createReceiptFingerprint(item.toObject())` (función pura) comparada con `receipt.prepared.expectedSourceFingerprint`; ausencia solo `ABSENT_PROVEN` con presencia previa exacta observada (B-P1-04) | `scripts/runtime/receipt-store.js:33–39`; `scripts/runtime/ground-commands.js:241–263`, `:503` |
| Checkpoints TC | `receipt.checkpoints` (los receipts `ground.drop` no se compactan: el prefijo `ground.` no es replayable) | `scripts/runtime/transaction-coordinator.js:142–148`; `scripts/runtime/receipt-store.js:82–86`, `:117–129` |
| Primary efectivo | `game.mtrol.integration.getPrimaryGMId()` | `scripts/core/init.js:244`; `scripts/core/authority-service.js:36–40` |

**Importación de funciones puras.** `receipt-store.js` no importa nada; `ground-schema.js` importa `item-transfer-data.js` → `item-invariants.js` → `constants/body-slots.js`, todos sin efectos de nivel superior conocidos [H por lectura de imports; Codex confirma]. Si el import resolviera a otra instancia del módulo, el resultado sería el mismo porque las funciones usadas son puras.

**Vinculación de la corrida (B-P1-04).** `begin({runId, caseId, sceneId, actorId, itemId})` fija los IDs de la corrida. `snapshot`, `watch` y `digestFor` rechazan otros IDs (`UNBOUND`). La fuente se clasifica como:

| Estado | Condición | Uso |
|---|---|---|
| `EXACT` / `CHANGED` / `PRESENT` | Actor y colección legibles, `G1` presente (con o sin huella esperada del receipt) | Registra la **presencia previa exacta** (salvo `CHANGED`) |
| `ABSENT_PROVEN` | Actor y colección legibles, IDs vinculados, `G1` ausente **y** presencia previa exacta observada en esta corrida (con huella igual a la esperada del receipt si existe) | Única ausencia que cuenta para el oráculo (P = 0) y único estado con digest de `delete` |
| `ABSENT_UNPROVEN` | `G1` ausente sin presencia previa observada, o con presencia previa no exacta | `UNDETERMINED`; no confirma un retorno perdido |
| `UNREADABLE` | Actor inexistente, colección ilegible, identidad del Item incoherente o excepción | `UNDETERMINED`; BLOCKED si se necesitaba la lectura |
| `UNBOUND` | IDs omitidos o distintos de los vinculados | Sin lectura certificable; BLOCKED |

**Listas de BASELINE.** Cada snapshot enumera receipts `{transactionId, command, status, sourceItemUuid}`, Authority `{groundId, operationId, lifecycle, visibility}`, `groundId` de Public y reservas `{operationId, domain, state, itemUuid}`. La etiqueta `BASELINE` las fija una vez por corrida; los demás snapshots informan `newSinceBaseline` (tx, Grounds, Public y reservas nuevos).

**Réplica frente a relectura fresca (acreditada).** GM-B lee su réplica local. La frescura **no** es una etiqueta del llamador: S-READ registra al instalarse `PAGE` (`performance.timeOrigin` y tipo de navegación) y cada snapshot recibe `freshAfter` = `at` de un registro del propio GM-B (normalmente el `EXPORT` previo a la recarga). `freshProof.proven` es `true` solo si la página se cargó después de `freshAfter`. Tras recargar GM-B se reinstala S-READ con `begin({…, carry})`, donde `carry` = `{exportedAt, bound, baseline, presence}` copiados **literalmente** del export anterior (cotejables en el acta). Si GM-B es el Primary (F13/F15), no se recarga (provocaría otro relevo): la relectura fresca se difiere hasta que GM-A haya retomado la primacía con cambio observado. P3 no se instrumenta y no acredita frescura.

## 2. Código

```js
// G3B1-CERT-01 · S-READ · Lector independiente (GM-B) · g3b1-snippets/2
// Sólo lectura. Sin wrappers. Revisión específica de Codex obligatoria antes de cualquier ejecución.
(() => {
  "use strict";
  const VERSION = "g3b1-snippets/2";
  if (globalThis.G3B1R) throw new Error("G3B1R ya existe en esta pestaña.");
  if (!game.user?.isGM) throw new Error("S-READ se instala en GM-B.");

  // Prueba de carga de ESTA página (B-P1-04: la frescura se acredita, no se declara).
  const nav = performance.getEntriesByType?.("navigation")?.[0] ?? null;
  const PAGE = Object.freeze({ timeOrigin: performance.timeOrigin, timeOriginIso: new Date(performance.timeOrigin).toISOString(),
    navType: nav?.type ?? null, installedAt: new Date().toISOString() });

  const copy = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const stable = v => Array.isArray(v) ? v.map(stable)
    : (v && typeof v === "object") ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
  async function digest(value) {                                       // idéntica a S-PRIM
    const bytes = new TextEncoder().encode(JSON.stringify(stable(value ?? null)));
    const buf = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
  }
  const R = { runId: null, caseId: null, bound: null, presence: null, baseline: null, seq: 0, log: [], hookIds: [], watch: null };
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

  // IDs vinculados a la corrida (B-P1-04). Fuera de ellos no se certifica nada.
  const isBound = ({ sceneId, actorId, itemId }) => !!R.bound && sceneId === R.bound.sceneId
    && (actorId === undefined || actorId === R.bound.actorId) && (itemId === undefined || itemId === R.bound.itemId);

  // Estado de la fuente: EXACT | CHANGED | PRESENT | ABSENT_PROVEN | ABSENT_UNPROVEN | UNREADABLE | UNBOUND.
  async function sourceStatus({ sceneId, actorId, itemId, expectedFingerprint = null }) {
    if (!actorId || !itemId || !isBound({ sceneId, actorId, itemId })) return { status: "UNBOUND", item: null, fingerprint: null };
    try {
      const actor = game.actors.get(actorId);
      if (!actor || actor.id !== actorId) return { status: "UNREADABLE", reason: "ACTOR_MISSING", item: null, fingerprint: null };
      const items = actor.items;
      if (!items || typeof items.get !== "function" || typeof items.has !== "function") {
        return { status: "UNREADABLE", reason: "ITEMS_UNREADABLE", item: null, fingerprint: null };
      }
      const item = items.get(itemId) ?? null;
      if (item) {
        if (item.id !== itemId || item.parent !== actor) return { status: "UNREADABLE", reason: "ITEM_IDENTITY", item: null, fingerprint: null };
        const { createReceiptFingerprint } = await pureFns();
        const fingerprint = await createReceiptFingerprint(item.toObject());
        const status = expectedFingerprint ? (fingerprint === expectedFingerprint ? "EXACT" : "CHANGED") : "PRESENT";
        if (status !== "CHANGED") {                                    // presencia previa exacta observada por GM-B
          const prev = R.presence;
          R.presence = { actorId, itemId, fingerprint, firstSeq: prev?.firstSeq ?? R.seq + 1, lastAt: new Date().toISOString() };
        }
        return { status, item, fingerprint };
      }
      const p = R.presence;
      if (!p || p.actorId !== actorId || p.itemId !== itemId) return { status: "ABSENT_UNPROVEN", reason: "NO_PRIOR_PRESENCE", item: null, fingerprint: null };
      if (expectedFingerprint && p.fingerprint !== expectedFingerprint) {
        return { status: "ABSENT_UNPROVEN", reason: "PRIOR_PRESENCE_NOT_EXACT", item: null, fingerprint: null };
      }
      return { status: "ABSENT_PROVEN", priorPresence: copy(p), item: null, fingerprint: null };
    } catch (error) {
      return { status: "UNREADABLE", reason: String(error?.message ?? error), item: null, fingerprint: null };
    }
  }

  function oracle({ source, debitConfirmed, pairStatus, authority, pub, reservation, receipt }) {
    const rr = reservation?.state === "RECOVERY_REQUIRED" || authority?.lifecycle === "RECOVERY_REQUIRED"
      || receipt?.status === "recovery-required";
    const published = pairStatus === "MATCHED" && authority?.lifecycle === "ACTIVE"
      && authority?.visibility === "REVEALED" && pub?.visibility === "REVEALED";
    const L = reservation && ACTIVE_RES.includes(reservation.state) ? 1 : 0;
    const known = ["EXACT", "PRESENT", "ABSENT_PROVEN"].includes(source);   // resto: UNDETERMINED (nunca P = 0 por omisión)
    let state = "UNDETERMINED", P = null, V = null, D = null;
    if (!known) state = "UNDETERMINED";
    else if (published) { state = "PUBLISHED"; P = source === "ABSENT_PROVEN" ? 0 : 1; V = 1; D = 0; }
    else if (source === "ABSENT_PROVEN" && debitConfirmed) { state = "DEBIT_CONFIRMED"; P = 0; V = 0; D = 1; }
    else if (source === "ABSENT_PROVEN") { state = "PENDING_RECONCILIATION"; P = 0; V = 0; D = null; }
    else { state = "PRE_DEBIT"; P = 1; V = 0; D = 0; }
    const determinate = ["PRE_DEBIT", "DEBIT_CONFIRMED", "PUBLISHED"].includes(state);
    return { state, rrContainment: rr, P, V, D, L, N: 1,
      sum: determinate ? P + V + D : null, equality: determinate ? P + V + D === 1 : null,
      availability: state === "PRE_DEBIT" ? P - L : null };
  }

  // Listas enumeradas (no sólo conteos) de receipts, Authority, Public y reservas.
  function lists(receipts, authEnv, pubEnv, trade) {
    const sortBy = k => (a, b) => String(a[k]).localeCompare(String(b[k]));
    return {
      receipts: Object.values(receipts?.receipts ?? {}).map(r => ({ transactionId: r?.transactionId ?? null, command: r?.command ?? null,
        status: r?.status ?? null, sourceItemUuid: r?.sourceItemUuid ?? null })).sort(sortBy("transactionId")),
      authority: Object.values(authEnv?.records ?? {}).map(a => ({ groundId: a?.groundId ?? null, operationId: a?.provenance?.operationId ?? null,
        lifecycle: a?.lifecycle ?? null, visibility: a?.visibility ?? null })).sort(sortBy("groundId")),
      publicIds: Object.keys(pubEnv?.records ?? {}).sort(),
      reservations: Object.values(trade?.reservations ?? {}).map(r => ({ operationId: r?.operationId ?? null, domain: r?.domain ?? null,
        state: r?.state ?? null, itemUuid: r?.itemUuid ?? null })).sort(sortBy("operationId"))
    };
  }
  function diffSinceBaseline(now) {
    if (!R.baseline) return null;
    const b = R.baseline;
    const newOf = (cur, old, key) => cur.filter(x => !old.some(y => y[key] === x[key])).map(x => x[key]);
    return {
      tx: newOf(now.receipts, b.receipts, "transactionId"),
      groundIds: newOf(now.authority, b.authority, "groundId"),
      publicIds: now.publicIds.filter(id => !b.publicIds.includes(id)),
      reservations: newOf(now.reservations, b.reservations, "operationId")
    };
  }

  async function snapshot({ label, sceneId, tx = null, actorId, itemId, freshAfter = null }) {
    const { detectGroundPairState } = await pureFns();
    if (!isBound({ sceneId, actorId, itemId })) return rec({ type: "SNAPSHOT", label, readable: false, error: "IDs no vinculados a la corrida (UNBOUND)" });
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
    const actor = game.actors.get(actorId) ?? null;
    const itemUuid = actor ? `${actor.uuid}.Item.${itemId}` : null;
    const activeForItem = Object.values(trade?.reservations ?? {})
      .filter(r => r?.itemUuid === itemUuid && ACTIVE_RES.includes(r.state))
      .map(r => ({ operationId: r.operationId, domain: r.domain, state: r.state, quantity: r.quantity }));
    const src = await sourceStatus({ sceneId, actorId, itemId, expectedFingerprint: receipt?.prepared?.expectedSourceFingerprint ?? null });
    const debitConfirmed = Boolean(receipt?.checkpoints?.["source-debit-confirmed"]);
    const o = oracle({ source: src.status, debitConfirmed, pairStatus: pair.status, authority, pub, reservation, receipt });
    const now = lists(receipts, authEnv, pubEnv, trade);
    if (label === "BASELINE") {
      if (R.baseline) return rec({ type: "SNAPSHOT", label, readable: false, error: "BASELINE ya registrada en esta corrida" });
      R.baseline = copy(now);
    }
    const freshAfterMs = freshAfter ? Date.parse(freshAfter) : NaN;
    const freshProof = { freshAfter, pageTimeOrigin: PAGE.timeOriginIso, navType: PAGE.navType,
      proven: Number.isFinite(freshAfterMs) && PAGE.timeOrigin > freshAfterMs };
    return rec({
      type: "SNAPSHOT", label, readable: true, sceneId, tx, groundId, freshProof,
      primaryId: primaryId(),
      activeGMs: game.users.filter(u => u.isGM && u.active).map(u => u.id).sort(),
      receipt: receipt ? { status: receipt.status, kind: receipt.kind ?? null, failureSafety: receipt.failureSafety ?? null,
        recoveryReason: receipt.recoveryReason ?? null, checkpoints: Object.keys(receipt.checkpoints ?? {}),
        resultReasonCode: receipt.result?.reasonCode ?? null, resultGroundId: receipt.result?.groundId ?? null,
        fingerprint: receipt.fingerprint ?? null, reservationOperationId: receipt.prepared?.reservationOperationId ?? null } : null,
      receiptsForTx, groundsForTx: tx ? groundsForTx.length : null,
      authority: authority ? { lifecycle: authority.lifecycle, visibility: authority.visibility,
        pickupEnabled: authority.pickupEnabled, recoveryEvidence: authority.recoveryEvidence ?? null } : null,
      public: pub ? { visibility: pub.visibility, pickupEnabled: pub.pickupEnabled } : null,
      pair: { status: pair.status, issues: pair.issues ?? [] },
      reservation: reservation ? { state: reservation.state, quantity: reservation.quantity, revision: reservation.revision,
        domain: reservation.domain, evidence: reservation.evidence ?? null } : null,
      activeReservationsForItem: activeForItem,
      source: { status: src.status, reason: src.reason ?? null, present: Boolean(src.item), cantidad: src.item?.system?.cantidad ?? null,
        equipado: src.item?.system?.equipado ?? null, fingerprint: src.fingerprint, priorPresence: src.priorPresence ?? null },
      oracle: o,
      lists: now,
      newSinceBaseline: label === "BASELINE" ? null : diffSinceBaseline(now),
      revisions: { receipts: receipts?.revision ?? null, authority: authEnv?.revision ?? null,
        public: pubEnv?.revision ?? null, tradeRuntime: trade?.revision ?? null }
    });
  }

  // Digest del valor durable de la escritura concreta (misma proyección que S-PRIM).
  async function digestFor({ kind, sceneId, tx, groundId = null, actorId = null, itemId = null }) {
    if (!isBound({ sceneId })) {
      const e = rec({ type: "DIGEST_REFUSED", kind, tx, status: "UNBOUND" });
      return { digest: null, status: "UNBOUND", readerSeq: e.seq };
    }
    const scene = game.scenes.get(sceneId);
    let project, extra = {};
    if (kind === "receipts") {
      const f = scene.getFlag("mtrol", "groundCommandReceipts");
      const r = receiptOf(f, tx);
      project = { revision: f?.revision ?? null, receipt: r };
      extra = { receiptExists: !!r, receiptStatus: r?.status ?? null, resultGroundId: r?.result?.groundId ?? null };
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
      // B-P1-04: sólo una ausencia PROBADA produce digest. Actor inexistente, colección ilegible,
      // IDs no vinculados o falta de presencia previa exacta NO equivalen a un delete real.
      const src = await sourceStatus({ sceneId, actorId, itemId,
        expectedFingerprint: receiptOf(scene.getFlag("mtrol", "groundCommandReceipts"), tx)?.prepared?.expectedSourceFingerprint ?? null });
      if (src.status !== "ABSENT_PROVEN") {
        const e = rec({ type: "DIGEST_REFUSED", kind, tx, status: src.status, reason: src.reason ?? null, verdictHint: "BLOCKED_EFFECT_NOT_ACCREDITED" });
        return { digest: null, status: src.status, readerSeq: e.seq };
      }
      project = { kind: "delete", actorId, itemId, status: "ABSENT_PROVEN" };
      extra = { priorPresence: src.priorPresence };
    } else throw new Error(`kind desconocido: ${kind}`);
    const d = await digest(project);
    const e = rec({ type: "DIGEST", kind, tx, groundId, digest: d, project, ...extra });
    return { digest: d, status: kind === "delete" ? "ABSENT_PROVEN" : "READ", readerSeq: e.seq };
  }

  // Observación pasiva (hooks). No escribe; sólo registra transiciones durables vistas por GM-B.
  function watch({ sceneId, tx = null, actorId, itemId }) {
    if (R.watch) throw new Error("watch ya activo.");
    if (!isBound({ sceneId, actorId, itemId })) throw new Error("watch: IDs no vinculados a la corrida.");
    R.watch = { sceneId, tx, actorId, itemId };
    const quick = () => {
      const scene = game.scenes.get(sceneId);
      const t = R.watch?.tx ?? null;
      const r = t ? receiptOf(scene?.getFlag("mtrol", "groundCommandReceipts"), t) : null;
      const a = t ? authorityOf(scene?.getFlag("mtrol", "groundAuthorityRecords"), t) : null;
      const p = a ? scene?.getFlag("mtrol", "groundPublicProjections")?.records?.[a.groundId] ?? null : null;
      const res = t ? reservationOf(game.settings.get("mtrol", "tradeRuntime"), t) : null;
      return { tx: t, receipt: r ? { status: r.status, terminal: r.status === "completed" || r.status === "failed",
          checkpoints: Object.keys(r.checkpoints ?? {}) } : null,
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
    // Q-4: el estado del tx en el instante en que GM-B observa la (des)conexión es observación propia de GM-B.
    on("userConnected", (user, connected) => rec({ type: "WATCH", hook: "userConnected", userId: user?.id ?? null,
      connected: Boolean(connected), primaryId: primaryId(), state: quick() }));
    return rec({ type: "WATCH_ON", sceneId, tx, actorId, itemId, state: quick() });
  }

  globalThis.G3B1R = Object.freeze({
    VERSION, PAGE,
    // carry: tras recargar GM-B (relectura fresca), BASELINE y presencia previa se toman LITERALMENTE del export
    // anterior de esta misma corrida ({exportedAt, bound, baseline, presence}); quedan registrados para cotejo en el acta.
    begin({ runId, caseId, sceneId, actorId, itemId, carry = null }) {
      if (R.bound) throw new Error("begin ya ejecutado en esta pestaña.");
      if (!sceneId || !actorId || !itemId) throw new Error("begin exige sceneId, actorId e itemId de la corrida.");
      R.runId = runId; R.caseId = caseId; R.bound = Object.freeze({ sceneId, actorId, itemId });
      if (carry) {
        const b = carry.bound ?? {};
        if (b.sceneId !== sceneId || b.actorId !== actorId || b.itemId !== itemId || !carry.exportedAt) {
          throw new Error("carry no corresponde a los IDs de la corrida.");
        }
        R.baseline = carry.baseline ? copy(carry.baseline) : null;
        R.presence = carry.presence && carry.presence.actorId === actorId && carry.presence.itemId === itemId ? copy(carry.presence) : null;
      }
      return rec({ type: "BEGIN", bound: R.bound, page: PAGE, primaryId: primaryId(),
        carried: carry ? { fromExportAt: carry.exportedAt, baseline: !!R.baseline, presence: R.presence } : null });
    },
    setTx(tx) { if (R.watch) R.watch.tx = tx; return rec({ type: "TX_SET", tx }); },
    snapshot, digestFor, watch,
    export() {
      const out = JSON.stringify({ v: VERSION, kind: "S-READ", exportedAt: new Date().toISOString(), page: PAGE,
        bound: R.bound, baseline: R.baseline, presence: R.presence, log: R.log }, null, 2);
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

- `G3B1R.begin({runId, caseId, sceneId, actorId, itemId})`; `await G3B1R.snapshot({label: "BASELINE", sceneId, actorId, itemId})` (listas iniciales y presencia previa); `G3B1R.watch({sceneId, actorId, itemId})`; cuando se conoce el tx: `G3B1R.setTx(tx)`.
- Observaciones del acta: `await G3B1R.snapshot({label: "PRE" | "BOUNDARY" | "POST_RECOVERY" | "FINAL", sceneId, tx, actorId, itemId[, freshAfter]})`. Solo cuenta como fresca con `freshProof.proven: true`.
- APPLY_THEN_THROW: `await G3B1R.digestFor({kind, sceneId, tx, groundId, actorId, itemId})` → copiar `digest` y `readerSeq` a `G3B1P.confirmReread(...)` en GM-A. Para `delete`, si devuelve `digest: null` (`status` ≠ `ABSENT_PROVEN`), **no** se confirma: `G3B1P.abortUnconfirmed(callId, status)` → BLOCKED.
- `F12-a`: `await G3B1R.digestFor({kind: "receipts", sceneId, tx})` → comprobar en el registro `receiptExists: true`, `receiptStatus: "completed"` y `resultGroundId` → `G3B1P.confirmDurable({requestId, digest, reader: "GM-B", readerSeq})` (S-PRIM vuelve a exigir receipt `completed` y mismo Ground, Q-7).
- X3: snapshots con `tx: T1` y `tx: T2` (y `newSinceBaseline` sin otros tx).
- F14: el registro `WATCH userConnected` de la desconexión de P1 incluye el estado del receipt de `T` (`terminal: false` exigido, Q-4).
- Al cerrar el caso: `copy(G3B1R.export())` y `G3B1R.restore()`.
