# S-READ — Lector independiente (GM-B)

Procedimiento: `docs/runtime/g3b1-runtime-certification.md` (G3B1-CERT-01). Versión de snippets: `g3b1-snippets/3` (procedimiento v1.2).
**Estado: pendiente de revisión específica de Codex. No ejecutar** hasta QA específica favorable + GO runtime.

Cliente autorizado: **GM-B**, como **lector** (DEC-R2-03; R2.2 §6.1). GM-B **no se instrumenta**: este snippet no envuelve ningún método, no escribe documentos, settings ni flags y no emite por socket. Solo lee el estado replicado en GM-B y registra hooks **pasivos** de observación.

## 1. Qué lee (todas las claves según el código, [H] @ `adc9d5c`)

| Dato | Lectura | Referencia |
|---|---|---|
| Receipt TC del tx | `scene.getFlag("mtrol", "groundCommandReceipts").receipts[*]` con `transactionId === tx` (la clave persistente es `rk1_<hex>`, por eso se busca por campo) | `scripts/ground/ground-receipt-scope.js:5`, `:65–70`; `scripts/runtime/receipt-store.js:41–50`, `:64–67` |
| Huella preparada del receipt (v1.2) | `receipt.prepared` del tx: `transactionId`, `sceneId`, `sourceActorUuid`, `sourceItemUuid`, `sourceItemId`, `expectedSourceFingerprint` (= `createReceiptFingerprint(item.toObject())` en el Primary al preparar) | `scripts/runtime/ground-commands.js:493–509` (`:502–503`); `scripts/runtime/transaction-coordinator.js:203–209` |
| Authority Ground del tx | `scene.getFlag("mtrol", "groundAuthorityRecords").records[*]` con `provenance.operationId === tx` | `scripts/ground/ground-repository.js:12`; `scripts/runtime/ground-commands.js:582–588` |
| Public Ground | `scene.getFlag("mtrol", "groundPublicProjections").records[groundId]` | `scripts/ground/ground-repository.js:11` |
| Estado del par | `detectGroundPairState(public, authority)` (función pura) | `scripts/ground/ground-schema.js:305` |
| Reserva propia | `game.settings.get("mtrol", "tradeRuntime").reservations["ground:<tx>"]` | `scripts/trade/trade-runtime-repository.js:2`, `:84`; `scripts/runtime/ground-commands.js:189–191`; estados en `scripts/runtime/shared-reservation-ledger.js:2–5` |
| Fuente | `game.actors.get(actorId).items.get(itemId)` con Actor y colección `items` **legibles** e IDs **vinculados a la corrida**; huella con `createReceiptFingerprint(item.toObject())` (función pura) comparada con `receipt.prepared.expectedSourceFingerprint`; ausencia solo `ABSENT_PROVEN` (abajo) | `scripts/runtime/receipt-store.js:33–39`; `scripts/runtime/ground-commands.js:241–263`, `:503` |
| Checkpoints TC | `receipt.checkpoints` (los receipts `ground.drop` no se compactan: el prefijo `ground.` no es replayable) | `scripts/runtime/transaction-coordinator.js:142–148`; `scripts/runtime/receipt-store.js:82–86`, `:117–129` |
| Primary efectivo | `game.mtrol.integration.getPrimaryGMId()` | `scripts/core/init.js:244`; `scripts/core/authority-service.js:36–40` |

**Importación de funciones puras.** `receipt-store.js` no importa nada; `ground-schema.js` importa `item-transfer-data.js` → `item-invariants.js` → `constants/body-slots.js`, todos sin efectos de nivel superior conocidos [H por lectura de imports; Codex confirma]. Si el import resolviera a otra instancia del módulo, el resultado sería el mismo porque las funciones usadas son puras.

**Vinculación de la corrida (B-P1-04).** `await begin({runId, caseId, sceneId, actorId, itemId[, tx][, carry]})` exige los cinco IDs y fija la corrida. Los tx se vinculan con `tx` en `begin` o con `setTx(tx)` (uno; dos **solo** en X3; un tercero → `TX_REFUSED`, BLOCKED). `snapshot`, `watch` y `digestFor` rechazan Scene, Actor, Item o tx no vinculados (`UNBOUND`). **Todo registro y todo export llevan `runId` y `caseId`**; el export lleva además `reader`, `txs`, `baselineSeq`, `presence` (con `observedSeq`), `carry` y `exportDigest` (SHA-256 del cuerpo canónico). La fuente se clasifica como:

| Estado | Condición | Uso |
|---|---|---|
| `EXACT` / `CHANGED` / `PRESENT` | Actor y colección legibles, `G1` presente (con o sin huella esperada del receipt) | `EXACT`/`PRESENT` registran la **presencia previa exacta** con el `seq` del propio `SNAPSHOT` (`CHANGED` no) |
| `ABSENT_PROVEN` | Actor y colección legibles, IDs vinculados, `G1` ausente, **huella preparada del receipt del tx presente** y **presencia previa exacta** observada por GM-B en esta corrida **con esa misma huella**, y ningún `carry` rechazado | Única ausencia que cuenta para el oráculo (P = 0) |
| `ABSENT_UNPROVEN` | `G1` ausente sin presencia previa (`NO_PRIOR_PRESENCE`), sin huella preparada (`NO_PREPARED_FINGERPRINT`), con presencia previa de otra huella (`PRIOR_PRESENCE_NOT_EXACT`) o con `carry` rechazado (`CARRY_UNPROVEN`) | `UNDETERMINED`; no confirma un retorno perdido |
| `UNREADABLE` | Actor inexistente, colección ilegible, identidad del Item incoherente o excepción | `UNDETERMINED`; BLOCKED si se necesitaba la lectura |
| `UNBOUND` | IDs o tx omitidos o distintos de los vinculados | Sin lectura certificable; BLOCKED |

**Digest nulo bajo incertidumbre (v1.2).** `digestFor` devuelve `{digest: null, status, verdictHint: "BLOCKED"}` y registra `DIGEST_REFUSED` ante: Scene o tx no vinculados (`UNBOUND`), Scene ausente, registro objetivo ausente (`RECORD_ABSENT`: receipt, Authority, Public o reserva del tx; un registro nulo nunca produce digest, Q-7), `groundId` que no corresponde al tx, excepción de lectura (`UNREADABLE`) y, para `delete`: receipt del tx no observado o sin `prepared` coherente con la fuente vinculada (`RECEIPT_UNPROVEN`: `command === "ground.drop"`, `prepared.transactionId`, `sceneId`, `sourceItemId`, `sourceActorUuid`, `sourceItemUuid` y `expectedSourceFingerprint` presentes y coincidentes) o fuente distinta de `ABSENT_PROVEN`. La proyección del delete es `{kind: "delete", tx, actorId, itemId, expectedSourceFingerprint, status: "ABSENT_PROVEN"}` (idéntica en S-PRIM). Un digest `null` nunca coincide con el esperado: S-PRIM lo rechaza (`REREAD_REFUSED`) y el caso queda BLOCKED.

**Listas de BASELINE.** Cada snapshot enumera receipts `{transactionId, command, status, sourceItemUuid}`, Authority `{groundId, operationId, lifecycle, visibility}`, `groundId` de Public y reservas `{operationId, domain, state, itemUuid}`. La etiqueta `BASELINE` las fija una vez por corrida (`baselineSeq` = `seq` de ese `SNAPSHOT`); los demás snapshots informan `newSinceBaseline`.

**Réplica frente a relectura fresca (acreditada).** GM-B lee su réplica local. La frescura **no** es una etiqueta del llamador: S-READ registra al instalarse `PAGE` (`performance.timeOrigin` y tipo de navegación) y cada snapshot recibe `freshAfter` = `at` de un registro del propio GM-B (normalmente el `EXPORT` previo a la recarga). `freshProof.proven` es `true` solo si la página se cargó después de `freshAfter`. Si GM-B es el Primary (F13/F15), no se recarga (provocaría otro relevo): la relectura fresca se difiere hasta que GM-A haya retomado la primacía con cambio observado. P3 no se instrumenta y no acredita frescura.

**Importación de `carry` con procedencia (B-P1-04, v1.2).** Tras recargar GM-B se reinstala S-READ con `await begin({…, carry})`, donde `carry` es el **export anterior completo y literal** (`JSON.parse` del texto copiado) de **este** GM-B en la **misma** corrida y caso. `verifyCarry` exige: `kind`/`v`; `exportDigest` recalculado igual; mismo `runId`, `caseId` y `reader`; mismos `sceneId`/`actorId`/`itemId`; página de origen y `exportedAt` **anteriores** a la página actual; `txs` compatibles con el `tx` de `begin`; secuencia del log contigua (`seq` 1…n) con `runId`/`caseId`/`reader` constantes; BASELINE = el `SNAPSHOT` de `seq === baselineSeq` (único) cuyas listas tienen el mismo digest que `carry.baseline`; presencia previa = el `SNAPSHOT` de `seq === presence.observedSeq` con fuente `EXACT`/`PRESENT` y la misma huella. En recargas encadenadas la referencia es la entrada `CARRY_ACCEPTED` del export intermedio, que contiene esas dos entradas. Si todo coincide: `CARRY_ACCEPTED` (con `fromExportDigest`). Si falta o difiere cualquier punto: `CARRY_REFUSED` (`BLOCKED_CARRY_PROVENANCE`, con la lista de fallos), no se adopta ni BASELINE ni presencia, y ninguna ausencia podrá acreditarse en esa página (`CARRY_UNPROVEN`).

## 2. Código

```js
// G3B1-CERT-01 · S-READ · Lector independiente (GM-B) · g3b1-snippets/3
// Sólo lectura. Sin wrappers. Revisión específica de Codex obligatoria antes de cualquier ejecución.
(() => {
  "use strict";
  const VERSION = "g3b1-snippets/3";
  if (globalThis.G3B1R) throw new Error("G3B1R ya existe en esta pestaña.");
  if (!game.user?.isGM) throw new Error("S-READ se instala en GM-B.");
  const DROP_COMMAND = "ground.drop";                                 // GROUND_COMMAND.DROP (ground-commands.js:28)

  // Prueba de carga de ESTA página (B-P1-04: la frescura se acredita, no se declara).
  const nav = performance.getEntriesByType?.("navigation")?.[0] ?? null;
  const PAGE = Object.freeze({ timeOrigin: performance.timeOrigin, timeOriginIso: new Date(performance.timeOrigin).toISOString(),
    navType: nav?.type ?? null, installedAt: new Date().toISOString() });

  const copy = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const stable = v => Array.isArray(v) ? v.map(stable)
    : (v && typeof v === "object") ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
  const isId = v => typeof v === "string" && v.length > 0;
  const without = (o, k) => Object.fromEntries(Object.entries(o ?? {}).filter(([key]) => key !== k));
  async function digest(value) {                                       // idéntica a S-PRIM y S-P1
    const bytes = new TextEncoder().encode(JSON.stringify(stable(value ?? null)));
    const buf = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
  }
  const R = { runId: null, caseId: null, bound: null, txs: [], presence: null, baseline: null, baselineSeq: null,
    carry: null, carryBlocked: false, seq: 0, log: [], hookIds: [], watch: null };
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

  // IDs vinculados a la corrida (B-P1-04). Fuera de ellos no se certifica nada. tx: sólo los vinculados (setTx/begin).
  const isBound = ({ sceneId, actorId, itemId }) => !!R.bound && sceneId === R.bound.sceneId
    && (actorId === undefined || actorId === R.bound.actorId) && (itemId === undefined || itemId === R.bound.itemId);
  const txBound = tx => isId(tx) && R.txs.includes(tx);

  // Estado de la fuente: EXACT | CHANGED | PRESENT | ABSENT_PROVEN | ABSENT_UNPROVEN | UNREADABLE | UNBOUND.
  // No fija la presencia previa: sólo snapshot la registra, con el seq de su propio registro (v1.2).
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
        return { status, item, fingerprint, actorUuid: actor.uuid };
      }
      // Ausencia: sólo ABSENT_PROVEN con carry acreditado (si lo hubo), huella preparada del receipt del tx
      // y presencia previa exacta observada por GM-B con esa misma huella.
      if (R.carryBlocked) return { status: "ABSENT_UNPROVEN", reason: "CARRY_UNPROVEN", item: null, fingerprint: null };
      const p = R.presence;
      if (!p || p.actorId !== actorId || p.itemId !== itemId) return { status: "ABSENT_UNPROVEN", reason: "NO_PRIOR_PRESENCE", item: null, fingerprint: null };
      if (!isId(expectedFingerprint)) return { status: "ABSENT_UNPROVEN", reason: "NO_PREPARED_FINGERPRINT", item: null, fingerprint: null };
      if (p.fingerprint !== expectedFingerprint) return { status: "ABSENT_UNPROVEN", reason: "PRIOR_PRESENCE_NOT_EXACT", item: null, fingerprint: null };
      return { status: "ABSENT_PROVEN", priorPresence: copy(p), item: null, fingerprint: null, actorUuid: actor.uuid };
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
    if (!isBound({ sceneId, actorId, itemId }) || (tx !== null && !txBound(tx))) {
      return rec({ type: "SNAPSHOT", label, readable: false, tx, error: "IDs o tx no vinculados a la corrida (UNBOUND)", verdictHint: "BLOCKED" });
    }
    const scene = game.scenes.get(sceneId);
    if (!scene) return rec({ type: "SNAPSHOT", label, readable: false, error: "Scene ausente", verdictHint: "BLOCKED" });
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
    if (label === "BASELINE" && R.baseline) return rec({ type: "SNAPSHOT", label, readable: false, error: "BASELINE ya registrada en esta corrida" });
    const freshAfterMs = freshAfter ? Date.parse(freshAfter) : NaN;
    const freshProof = { freshAfter, pageTimeOrigin: PAGE.timeOriginIso, navType: PAGE.navType,
      proven: Number.isFinite(freshAfterMs) && PAGE.timeOrigin > freshAfterMs };
    const e = rec({
      type: "SNAPSHOT", label, readable: true, sceneId, tx, groundId, freshProof,
      primaryId: primaryId(),
      activeGMs: game.users.filter(u => u.isGM && u.active).map(u => u.id).sort(),
      receipt: receipt ? { status: receipt.status, kind: receipt.kind ?? null, failureSafety: receipt.failureSafety ?? null,
        recoveryReason: receipt.recoveryReason ?? null, checkpoints: Object.keys(receipt.checkpoints ?? {}),
        resultReasonCode: receipt.result?.reasonCode ?? null, resultGroundId: receipt.result?.groundId ?? null,
        fingerprint: receipt.fingerprint ?? null, reservationOperationId: receipt.prepared?.reservationOperationId ?? null,
        expectedSourceFingerprint: receipt.prepared?.expectedSourceFingerprint ?? null } : null,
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
    if (label === "BASELINE") { R.baseline = copy(now); R.baselineSeq = e.seq; }
    // Presencia previa exacta: sólo desde este registro (seq propio), nunca desde CHANGED.
    if (src.status === "EXACT" || src.status === "PRESENT") {
      R.presence = { actorId, itemId, fingerprint: src.fingerprint, observedSeq: e.seq, observedAt: e.at, label };
    }
    return e;
  }

  // Digest del valor durable de la escritura concreta (misma proyección que S-PRIM).
  // v1.2: ante cualquier incertidumbre devuelve digest null + BLOCKED; nunca un digest que pueda coincidir.
  async function digestFor({ kind, sceneId, tx, groundId = null, actorId = null, itemId = null }) {
    const refused = (status, reason = null) => {
      const e = rec({ type: "DIGEST_REFUSED", kind, tx: tx ?? null, status, reason, verdictHint: "BLOCKED_EFFECT_NOT_ACCREDITED" });
      return { digest: null, status, verdictHint: "BLOCKED", readerSeq: e.seq };
    };
    try {
      if (!isBound({ sceneId }) || !txBound(tx)) return refused("UNBOUND", "Scene o tx no vinculados a la corrida");
      const scene = game.scenes.get(sceneId);
      if (!scene) return refused("UNREADABLE", "SCENE_MISSING");
      let project, extra = {};
      if (kind === "receipts") {
        const f = scene.getFlag("mtrol", "groundCommandReceipts");
        const r = receiptOf(f, tx);
        if (!r) return refused("RECORD_ABSENT", "receipt del tx ausente");
        project = { revision: f?.revision ?? null, receipt: r };
        extra = { receiptExists: true, receiptStatus: r.status ?? null, resultGroundId: r.result?.groundId ?? null };
      } else if (kind === "authority") {
        const f = scene.getFlag("mtrol", "groundAuthorityRecords");
        const a = authorityOf(f, tx);
        if (!a) return refused("RECORD_ABSENT", "Authority del tx ausente");
        project = { revision: f?.revision ?? null, record: a };
      } else if (kind === "public") {
        const auth = authorityOf(scene.getFlag("mtrol", "groundAuthorityRecords"), tx);
        const gid = auth?.groundId ?? receiptOf(scene.getFlag("mtrol", "groundCommandReceipts"), tx)?.prepared?.groundId ?? null;
        if (!isId(groundId) || groundId !== gid) return refused("UNBOUND", "groundId no corresponde al tx");
        const f = scene.getFlag("mtrol", "groundPublicProjections");
        const p = f?.records?.[groundId] ?? null;
        if (!p) return refused("RECORD_ABSENT", "Public del Ground ausente");
        project = { revision: f?.revision ?? null, record: p };
      } else if (kind === "tradeRuntime") {
        const t = game.settings.get("mtrol", "tradeRuntime");
        const res = reservationOf(t, tx);
        if (!res) return refused("RECORD_ABSENT", "reserva ground:<tx> ausente");
        project = { revision: t?.revision ?? null, reservation: res };
      } else if (kind === "delete") {
        // B-P1-04: receipt del tx observado + huella preparada de ESA fuente + ABSENT_PROVEN con esa huella.
        if (!isBound({ sceneId, actorId, itemId }) || !actorId || !itemId) return refused("UNBOUND", "actorId/itemId no vinculados");
        const r = receiptOf(scene.getFlag("mtrol", "groundCommandReceipts"), tx);
        const p = r?.prepared ?? null;
        const actor = game.actors.get(actorId) ?? null;
        const receiptChecks = { receiptExists: !!r, command: r?.command === DROP_COMMAND, receiptTx: r?.transactionId === tx,
          preparedTx: p?.transactionId === tx, preparedScene: p?.sceneId === sceneId, preparedItemId: p?.sourceItemId === itemId,
          preparedActor: !!actor && p?.sourceActorUuid === actor.uuid,
          preparedItemUuid: !!actor && p?.sourceItemUuid === `${actor.uuid}.Item.${itemId}`,
          preparedFingerprint: isId(p?.expectedSourceFingerprint) };
        const failed = Object.entries(receiptChecks).filter(([, ok]) => !ok).map(([k]) => k);
        if (failed.length) return refused("RECEIPT_UNPROVEN", failed.join(","));
        const src = await sourceStatus({ sceneId, actorId, itemId, expectedFingerprint: p.expectedSourceFingerprint });
        if (src.status !== "ABSENT_PROVEN") return refused(src.status, src.reason ?? null);
        project = { kind: "delete", tx, actorId, itemId, expectedSourceFingerprint: p.expectedSourceFingerprint, status: "ABSENT_PROVEN" };
        extra = { priorPresence: src.priorPresence, receiptChecks };
      } else return refused("UNKNOWN_KIND", String(kind));
      const d = await digest(project);
      const e = rec({ type: "DIGEST", kind, tx, groundId, digest: d, project, ...extra });
      return { digest: d, status: kind === "delete" ? "ABSENT_PROVEN" : "READ", readerSeq: e.seq };
    } catch (error) {
      return refused("UNREADABLE", String(error?.message ?? error));
    }
  }

  // B-P1-04: carry = export literal anterior de ESTE GM-B en esta corrida y caso. Se acredita o se bloquea.
  async function verifyCarry(carry, { runId, caseId, sceneId, actorId, itemId, tx }) {
    const f = [];
    const chk = (ok, code) => { if (!ok) f.push(code); };
    chk(carry?.kind === "S-READ" && carry?.v === VERSION && Array.isArray(carry?.log), "CARRY_MISSING_OR_SHAPE");
    if (f.length) return f;
    chk(isId(carry.exportDigest) && (await digest(without(carry, "exportDigest"))) === carry.exportDigest, "CARRY_EXPORT_DIGEST");
    chk(carry.runId === runId, "CARRY_RUN");
    chk(carry.caseId === caseId, "CARRY_CASE");
    chk(carry.reader === game.user.id, "CARRY_READER");
    chk(carry.bound?.sceneId === sceneId && carry.bound?.actorId === actorId && carry.bound?.itemId === itemId, "CARRY_IDS");
    chk(Number.isFinite(carry.page?.timeOrigin) && carry.page.timeOrigin < PAGE.timeOrigin
      && Date.parse(carry.exportedAt) < PAGE.timeOrigin, "CARRY_NOT_FROM_EARLIER_PAGE");
    chk(Array.isArray(carry.txs) && (!tx || carry.txs.length === 0 || carry.txs.includes(tx)), "CARRY_TX");
    chk(carry.log.every((e, i) => e?.seq === i + 1 && e.runId === runId && e.caseId === caseId && e.reader === game.user.id), "CARRY_SEQUENCE");
    // BASELINE y presencia: o bien SNAPSHOT propio de ese export, o bien CARRY_ACCEPTED de ese export (recarga encadenada),
    // que ya contiene la entrada SNAPSHOT acreditada al aceptarse.
    const snapOf = e => e?.type === "SNAPSHOT" ? e : (e?.type === "CARRY_ACCEPTED" ? e : null);
    const baseE = carry.log.find(e => e.seq === carry.baselineSeq) ?? null;
    const baseSnap = baseE?.type === "SNAPSHOT" ? baseE : baseE?.type === "CARRY_ACCEPTED" ? baseE.baselineEntry : null;
    const baseCount = carry.log.filter(e => e.type === "SNAPSHOT" && e.label === "BASELINE").length;
    chk(!!carry.baseline && baseSnap?.label === "BASELINE" && baseSnap.readable === true
      && baseCount === (baseE?.type === "SNAPSHOT" ? 1 : 0)
      && (await digest(baseSnap.lists)) === (await digest(carry.baseline)), "CARRY_BASELINE");
    const p = carry.presence;
    const obsE = p ? snapOf(carry.log.find(e => e.seq === p.observedSeq)) : null;
    const obs = obsE?.type === "CARRY_ACCEPTED" ? obsE.presenceEntry : obsE;
    chk(!!p && p.actorId === actorId && p.itemId === itemId && obs?.type === "SNAPSHOT" && obs.readable === true
      && ["EXACT", "PRESENT"].includes(obs.source?.status) && obs.source?.fingerprint === p.fingerprint, "CARRY_PRESENCE");
    return f;
  }

  // Observación pasiva (hooks). No escribe; sólo registra transiciones durables vistas por GM-B.
  function watch({ sceneId, tx = null, actorId, itemId }) {
    if (R.watch) throw new Error("watch ya activo.");
    if (!isBound({ sceneId, actorId, itemId }) || (tx !== null && !txBound(tx))) throw new Error("watch: IDs o tx no vinculados a la corrida.");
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
        sourcePresentHint: Boolean(game.actors.get(actorId)?.items?.get(itemId)),   // indicio; no certifica ausencia
        primaryId: primaryId() };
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

  function exportBody() {
    return copy({ v: VERSION, kind: "S-READ", runId: R.runId, caseId: R.caseId, reader: game.user.id,
      exportedAt: new Date().toISOString(), page: PAGE, bound: R.bound, txs: R.txs, baseline: R.baseline,
      baselineSeq: R.baselineSeq, presence: R.presence, carry: R.carry, carryBlocked: R.carryBlocked, log: R.log });
  }

  globalThis.G3B1R = Object.freeze({
    VERSION, PAGE,
    // carry: tras recargar GM-B, el export ANTERIOR completo y literal de esta corrida y caso (JSON.parse del texto
    // copiado). Se verifica (verifyCarry); si falla, CARRY_REFUSED y ninguna ausencia podrá acreditarse.
    async begin({ runId, caseId, sceneId, actorId, itemId, tx = null, carry = null }) {
      if (R.bound) throw new Error("begin ya ejecutado en esta pestaña.");
      if (![runId, caseId, sceneId, actorId, itemId].every(isId)) throw new Error("begin exige runId, caseId, sceneId, actorId e itemId.");
      if (tx !== null && !isId(tx)) throw new Error("tx inválido.");
      R.runId = runId; R.caseId = caseId; R.bound = Object.freeze({ sceneId, actorId, itemId });
      if (tx) R.txs = [tx];
      if (carry) {
        const failures = await verifyCarry(carry, { runId, caseId, sceneId, actorId, itemId, tx });
        if (failures.length) {
          R.carryBlocked = true;
          rec({ type: "CARRY_REFUSED", failures, fromExportDigest: carry?.exportDigest ?? null, verdictHint: "BLOCKED_CARRY_PROVENANCE" });
        } else {
          const entryOf = (seq, key) => { const e = carry.log.find(x => x.seq === seq); return e?.type === "CARRY_ACCEPTED" ? e[key] : e; };
          R.txs = [...new Set([...(carry.txs ?? []), ...R.txs])];
          R.carry = { fromExportDigest: carry.exportDigest, fromExportAt: carry.exportedAt, fromPageTimeOrigin: carry.page.timeOrigin,
            fromBaselineSeq: carry.baselineSeq, fromPresenceObservedSeq: carry.presence.observedSeq };
          // La entrada CARRY_ACCEPTED contiene las observaciones acreditadas: pasa a ser su referencia en esta página.
          const acc = rec({ type: "CARRY_ACCEPTED", ...R.carry, baselineEntry: entryOf(carry.baselineSeq, "baselineEntry"),
            presenceEntry: entryOf(carry.presence.observedSeq, "presenceEntry") });
          R.baseline = copy(carry.baseline); R.baselineSeq = acc.seq;
          R.presence = { ...copy(carry.presence), observedSeq: acc.seq, observedAt: acc.at, carried: true };
        }
      }
      return rec({ type: "BEGIN", bound: R.bound, txs: R.txs, page: PAGE, primaryId: primaryId(),
        carried: R.carry, carryBlocked: R.carryBlocked });
    },
    // Vincula un tx a la corrida (uno; dos sólo en X3). watch pasa a observarlo.
    setTx(tx) {
      if (!R.bound || !isId(tx)) throw new Error("setTx exige begin y un tx.");
      if (!R.txs.includes(tx)) {
        if (R.txs.length >= (R.caseId === "X3" ? 2 : 1)) {
          rec({ type: "TX_REFUSED", tx, bound: R.txs, verdictHint: "BLOCKED" });
          throw new Error("tx adicional no previsto (sólo X3 admite dos).");
        }
        R.txs.push(tx);
      }
      if (R.watch) R.watch.tx = tx;
      return rec({ type: "TX_SET", tx, txs: R.txs });
    },
    snapshot, digestFor, watch,
    async export() {
      const body = exportBody();
      const exportDigest = await digest(body);
      rec({ type: "EXPORT", entries: R.log.length, exportDigest });
      return JSON.stringify({ ...body, exportDigest }, null, 2);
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

- `await G3B1R.begin({runId, caseId, sceneId, actorId, itemId})`; `await G3B1R.snapshot({label: "BASELINE", sceneId, actorId, itemId})` (listas iniciales y presencia previa exacta con su `seq`); `G3B1R.watch({sceneId, actorId, itemId})`; cuando se conoce el tx: `G3B1R.setTx(tx)` (vincula el tx; en X3, `T1` y `T2`).
- Observaciones del acta: `await G3B1R.snapshot({label: "PRE" | "BOUNDARY" | "POST_RECOVERY" | "FINAL", sceneId, tx, actorId, itemId[, freshAfter]})`. Solo cuenta como fresca con `freshProof.proven: true`.
- Tras recargar GM-B: `await G3B1R.begin({runId, caseId, sceneId, actorId, itemId, tx, carry: <export anterior literal>})`. Exigido `CARRY_ACCEPTED`; `CARRY_REFUSED` → BLOCKED para toda ausencia del caso.
- APPLY_THEN_THROW: `await G3B1R.digestFor({kind, sceneId, tx, groundId, actorId, itemId})` → si `digest` no es `null`, copiar `digest` y `readerSeq` a `G3B1P.confirmReread(...)` en GM-A. Si devuelve `digest: null` (cualquier `status`), **no** se confirma: `G3B1P.abortUnconfirmed(callId, status)` → BLOCKED.
- `F12-a`: `await G3B1R.digestFor({kind: "receipts", sceneId, tx})` → comprobar en el registro `receiptExists: true`, `receiptStatus: "completed"` y `resultGroundId` → `G3B1P.confirmDurable({requestId, digest, reader: "GM-B", readerSeq})` (S-PRIM vuelve a exigir receipt `completed` y mismo Ground, Q-7).
- X3: `setTx(T1)` y `setTx(T2)`; snapshots con `tx: T1` y `tx: T2` (y `newSinceBaseline` sin otros tx).
- F14: el registro `WATCH userConnected` de la desconexión de P1 incluye el estado del receipt de `T` (`terminal: false` exigido, Q-4).
- Al cerrar el caso: `copy(await G3B1R.export())` y `G3B1R.restore()`.
