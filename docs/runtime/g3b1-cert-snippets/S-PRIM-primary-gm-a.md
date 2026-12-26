# S-PRIM — Instrumentación del Primary (GM-A)

Procedimiento: `docs/runtime/g3b1-runtime-certification.md` (G3B1-CERT-01). Versión de snippets: `g3b1-snippets/3` (procedimiento v1.2).
**Estado: pendiente de revisión específica de Codex. No ejecutar** hasta QA específica favorable + GO runtime (§4 del procedimiento).

Cliente autorizado: **solo GM-A, mientras sea el Primary efectivo** (DEC-R2-03, alcance por cliente; R2.2 §6.1). Pegar el bloque completo en la consola de DevTools de GM-A. Pegarlo **no** instala nada: solo crea `globalThis.G3B1P`. La instrumentación empieza con `G3B1P.begin(...)`.

## 1. Qué hace y qué no hace

| Hace | No hace |
|---|---|
| Envuelve, **sobre la instancia** (no el prototipo), `Scene#setFlag` de la Scene de la corrida, `game.settings.set`, `Actor#deleteEmbeddedDocuments` del Actor fuente, `globalThis.fromUuid` y `game.socket.emit` | No reemplaza métodos del prototipo de Foundry ni de MtRol |
| Clasifica cada llamada por **entidad + transición `prev → arg` + tx**; las llamadas ajenas pasan **sincrónicamente** al original | No inserta `await` entre la guarda de autoridad y la escritura (la clasificación es síncrona y el original se invoca en el mismo tick) |
| Una sola activación a la vez, de un solo disparo (`spent`) | No reanuda un HOLD: no guarda el `resolve` de la promesa retenida |
| REJECT / APPLY_THEN_THROW / HOLD según preset | No fabrica flags, receipts, permisos, Actors, Items ni respuestas de éxito |
| Registro inmutable exportable (`[G3B1][INJECT]`) y conteo de escrituras por tipo | No escribe en el mundo, en settings ni en el filesystem |
| Restauración verificada por identidad de función **y** por identidad de host frente a la instancia vigente (`hostsCurrent()`: `game.scenes.get`, `game.actors.get`, `game.settings`, `game.socket`; Q-2) | No sobrevive a un reload (el reload también es restauración válida) |

Hooks del código en los que se apoya (todos [H] @ `adc9d5c`):

| Objetivo | Llamada envuelta | Referencia |
|---|---|---|
| Receipts TC | `scene.setFlag("mtrol", "groundCommandReceipts", next)` | `scripts/ground/ground-receipt-scope.js:5`, `:83–84`; escrituras desde `scripts/runtime/transaction-coordinator.js:142–148` (checkpoint), `:198–214` (begin/prepared/applying/applied/complete), `:225–248` (G0) y `scripts/runtime/receipt-store.js:375–446` |
| Authority Ground | `scene.setFlag("mtrol", "groundAuthorityRecords", next)` | `scripts/ground/ground-repository.js:12`, `:163–164`, `:283`, `:332` |
| Public Ground | `scene.setFlag("mtrol", "groundPublicProjections", next)` | `scripts/ground/ground-repository.js:11`, `:163–164`, `:287`, `:310` |
| Ledger compartido | `game.settings.set("mtrol", "tradeRuntime", next)` | `scripts/trade/trade-runtime-repository.js:2`, `:116`; reserva `ground:<tx>` en `scripts/runtime/ground-commands.js:189–191` |
| Débito de la fuente | `actor.deleteEmbeddedDocuments("Item", [itemId], options)` | `scripts/runtime/ground-commands.js:297–298`, `:446` |
| Relectura de la fuente | `globalThis.fromUuid(sourceActorUuid)` | `scripts/runtime/ground-commands.js:246`, `:438` (resuelve `globalThis.fromUuid` en cada llamada) |
| Respuesta al emisor | `game.socket.emit("system.mtrol", {action: "mtrolSocketResponse", requestId, …})` | `scripts/core/socket-requests.js:103–121` |
| Peticiones entrantes | listener pasivo `game.socket.on("system.mtrol", …)` | `scripts/core/sockets.js:89–96`, `:181–186` |
| Primary efectivo | `game.mtrol.integration.getPrimaryGMId()` (solo lectura) | `scripts/core/init.js:244`; resolución en `scripts/core/authority-service.js:36–40` |

## 2. Presets (una fila por caso; el operador no compone filtros a mano)

`when.kind` se evalúa sobre la transición clasificada. `tx` es el de la corrida (vinculado según §3).

| Preset | Objetivo | Modo | Condición (`when`) | Escritura del mapa §9 del procedimiento |
|---|---|---|---|---|
| `F1-a` | authority | REJECT | `authority-create` (sin registro del tx → registro PENDING del tx) | W6 |
| `F1-b` | tradeRuntime | REJECT | `reservation` `null → RESERVED` | W4 |
| `F2-a` | authority | APPLY_THEN_THROW | `authority-create` | W6 |
| `F2-b` | public | REJECT | `public-create` | W7 |
| `F2-c` | public | APPLY_THEN_THROW | `public-create` | W7 |
| `F3` / `F13-a2` | tradeRuntime | HOLD | `reservation` `RESERVED → COMMITTING` | W9 |
| `F4-a` | delete | REJECT | `item-delete` | W12 |
| `F4-b` | delete | APPLY_THEN_THROW | `item-delete` | W12 |
| `F5-a` / `F13-a5` | receipts | HOLD | `receipt-checkpoint` `source-debit-confirmed` | W13 |
| `F5-b` / `F13-a6` | authority | HOLD | `authority-lifecycle` `PENDING → ACTIVE` | W14 |
| `F6-a` | fromUuid | REJECT | `actor-reread-after-delete` (solo armado tras el retorno del delete) | lectura posterior a W12 |
| `F7-a/R`, `F7-a/T` | authority | REJECT / APPLY_THEN_THROW | `authority-lifecycle` `PENDING → ACTIVE` | W14 |
| `F7-b/R`, `F7-b/T` | authority | REJECT / APPLY_THEN_THROW | `authority-visibility` `INVISIBLE → REVEALED` con `ACTIVE` | W16 |
| `F7-c/R`, `F7-c/T` | public | REJECT / APPLY_THEN_THROW | `public-visibility` `INVISIBLE → REVEALED` | W17 |
| `F8-a` / `F13-a7` | authority | HOLD | `authority-visibility` `INVISIBLE → REVEALED` | W16 |
| `F8-b` / `F13-a8` | tradeRuntime | HOLD | `reservation` `COMMITTING → COMMITTED` | W19 |
| `F9-a`, `F9-b` | tradeRuntime | REJECT / APPLY_THEN_THROW | `reservation` `COMMITTING → COMMITTED` | W19 |
| `F10` / `F13-a9` | receipts | HOLD | `receipt-status` `→ applied` | W21 |
| `F11-a.applied`, `F11-b.applied` | receipts | REJECT / APPLY_THEN_THROW | `receipt-status` `→ applied` | W21 |
| `F11-a.completed`, `F11-b.completed` | receipts | REJECT / APPLY_THEN_THROW | `receipt-status` `→ completed` | W22 |
| `F13-a1` | authority | HOLD | `authority-create` | W6 |
| `F13-a3` / `X5` | receipts | HOLD | `receipt-checkpoint` `source-delete-dispatching` | W11 |
| `F13-a4` / `X6` / `X7` | delete | HOLD | `item-delete` | W12 |

`F15-a{k}` usa el preset de `F13-a{k}`; `F15-c` usa `F13-a5`. `F13-a10`, `F12-*`, `F14` y `X1–X4` no arman escritura (solo observación; `F12-a` usa `armResponseDrop`).

## 3. Vinculación del tx

El tx lo genera el emisor (P1 o GM-B por la UI; `scripts/ground/ground-drop-adapter.js:43`, `:50`). S-PRIM lo vincula **pasivamente**: al primer receipt `ground.drop` del Item de la corrida que no estaba en la baseline y que aparece en una escritura de `groundCommandReceipts` (el receipt recibe `sourceItemUuid` en la transición `prepared`, `transaction-coordinator.js:203` con la metadata de `ground-commands.js:488–492`). Si ya se conoce (envíos desde S-P1), se pasa en `begin({expectTx})`.

Si aparece un **segundo tx distinto** para el mismo Item durante la corrida, se registra `TX_AMBIGUOUS`, la activación queda desarmada (paso transparente) y el caso es **BLOCKED**. Esta regla rige en **todos los casos salvo X3**.

**Modo X3 (B-P2-06).** Solo en X3: `begin({…, contenders: {senders: [P1] | [P1, P2], expectedTx: [T1, T2] | [T1, null]}})`. No admite `arm` (observación pura). Cada `SOCKET_IN` `mtrolGroundDrop` del Item de la corrida se correlaciona por `requestId` y tx: si el emisor está en `senders` y el tx es uno de `expectedTx` (o llena el hueco `null` del emisor previsto sin tx conocido), se registra `CONTENDER_REGISTERED {tx, requestId, sender}`; un reintento del mismo tx con otro `requestId` se asocia al mismo contendiente (`CONTENDER_RETRY`). Un tercer tx, o un emisor no previsto, registra `TX_UNEXPECTED` (BLOCKED). En las escrituras se registra `X3_OBS` por contendiente (receipts y `tradeRuntime`, con transición) y el conteo `delete` total. Veredicto X3: exactamente una reserva ganadora y cero efectos del perdedor (§13).

**Identidad de hosts (Q-2).** `hostsCurrent()` compara cada host retenido con la instancia vigente (`game.scenes.get(sceneId)`, `game.actors.get(actorId)`, `game.settings`, `game.socket`) y que el método instalado siga siendo el wrapper. Se invoca en `arm`, en el BOUNDARY y FINAL del acta (operador) y dentro de `restore()`. Cualquier discrepancia registra `HOST_IDENTITY_MISMATCH` y el caso es **BLOCKED** (Foundry pudo recrear la instancia y las llamadas reales ya no pasarían por el wrapper).

## 4. Código

```js
// G3B1-CERT-01 · S-PRIM · Instrumentación del Primary (GM-A) · g3b1-snippets/3
// Revisión específica de Codex obligatoria antes de cualquier ejecución (R2.1 B.2; R2.2 §6.6).
(() => {
  "use strict";
  const VERSION = "g3b1-snippets/3";
  if (globalThis.G3B1P) throw new Error("G3B1P ya existe: exportar, restaurar y recargar la pestaña antes de reinstalar.");
  if (!game.user?.isGM) throw new Error("S-PRIM sólo se instala en GM-A.");

  const PRESETS = Object.freeze({
    "F1-a":            { target: "authority", mode: "REJECT",           when: { kind: "authority-create" } },
    "F1-b":            { target: "tradeRuntime", mode: "REJECT",        when: { kind: "reservation", from: null, to: "RESERVED" } },
    "F2-a":            { target: "authority", mode: "APPLY_THEN_THROW", when: { kind: "authority-create" } },
    "F2-b":            { target: "public", mode: "REJECT",              when: { kind: "public-create" } },
    "F2-c":            { target: "public", mode: "APPLY_THEN_THROW",    when: { kind: "public-create" } },
    "F3":              { target: "tradeRuntime", mode: "HOLD",          when: { kind: "reservation", from: "RESERVED", to: "COMMITTING" } },
    "F4-a":            { target: "delete", mode: "REJECT",              when: { kind: "item-delete" } },
    "F4-b":            { target: "delete", mode: "APPLY_THEN_THROW",    when: { kind: "item-delete" } },
    "F5-a":            { target: "receipts", mode: "HOLD",              when: { kind: "receipt-checkpoint", name: "source-debit-confirmed" } },
    "F5-b":            { target: "authority", mode: "HOLD",             when: { kind: "authority-lifecycle", from: "PENDING", to: "ACTIVE" } },
    "F6-a":            { target: "fromUuid", mode: "REJECT",            when: { kind: "actor-reread-after-delete" } },
    "F7-a/R":          { target: "authority", mode: "REJECT",           when: { kind: "authority-lifecycle", from: "PENDING", to: "ACTIVE" } },
    "F7-a/T":          { target: "authority", mode: "APPLY_THEN_THROW", when: { kind: "authority-lifecycle", from: "PENDING", to: "ACTIVE" } },
    "F7-b/R":          { target: "authority", mode: "REJECT",           when: { kind: "authority-visibility", from: "INVISIBLE", to: "REVEALED" } },
    "F7-b/T":          { target: "authority", mode: "APPLY_THEN_THROW", when: { kind: "authority-visibility", from: "INVISIBLE", to: "REVEALED" } },
    "F7-c/R":          { target: "public", mode: "REJECT",              when: { kind: "public-visibility", from: "INVISIBLE", to: "REVEALED" } },
    "F7-c/T":          { target: "public", mode: "APPLY_THEN_THROW",    when: { kind: "public-visibility", from: "INVISIBLE", to: "REVEALED" } },
    "F8-a":            { target: "authority", mode: "HOLD",             when: { kind: "authority-visibility", from: "INVISIBLE", to: "REVEALED" } },
    "F8-b":            { target: "tradeRuntime", mode: "HOLD",          when: { kind: "reservation", from: "COMMITTING", to: "COMMITTED" } },
    "F9-a":            { target: "tradeRuntime", mode: "REJECT",        when: { kind: "reservation", from: "COMMITTING", to: "COMMITTED" } },
    "F9-b":            { target: "tradeRuntime", mode: "APPLY_THEN_THROW", when: { kind: "reservation", from: "COMMITTING", to: "COMMITTED" } },
    "F10":             { target: "receipts", mode: "HOLD",              when: { kind: "receipt-status", to: "applied" } },
    "F11-a.applied":   { target: "receipts", mode: "REJECT",            when: { kind: "receipt-status", to: "applied" } },
    "F11-a.completed": { target: "receipts", mode: "REJECT",            when: { kind: "receipt-status", to: "completed" } },
    "F11-b.applied":   { target: "receipts", mode: "APPLY_THEN_THROW",  when: { kind: "receipt-status", to: "applied" } },
    "F11-b.completed": { target: "receipts", mode: "APPLY_THEN_THROW",  when: { kind: "receipt-status", to: "completed" } },
    "F13-a1":          { target: "authority", mode: "HOLD",             when: { kind: "authority-create" } },
    "F13-a3":          { target: "receipts", mode: "HOLD",              when: { kind: "receipt-checkpoint", name: "source-delete-dispatching" } },
    "F13-a4":          { target: "delete", mode: "HOLD",                when: { kind: "item-delete" } }
  });
  const ALIASES = Object.freeze({ "F13-a2": "F3", "F13-a5": "F5-a", "F13-a6": "F5-b", "F13-a7": "F8-a",
    "F13-a8": "F8-b", "F13-a9": "F10", "X5": "F13-a3", "X6": "F13-a4", "X7": "F13-a4", "F15-c": "F5-a" });

  const S = {
    runId: null, caseId: null, sceneId: null, actorId: null, itemId: null,
    sourceActorUuid: null, sourceItemUuid: null, tx: null, groundId: null,
    baselineTx: new Set(), txConflict: false, hosts: new Map(), activation: null,
    afterDelete: false, seq: 0, log: [], counts: {}, confirmations: new Map(),
    requests: new Map(), responseDrop: null, socketListener: null, hookIds: [], begun: false,
    x3: null                                                         // modo X3: { senders, expectedTx, contenders: Map(tx → {...}) }
  };

  const copy = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const stable = v => Array.isArray(v) ? v.map(stable)
    : (v && typeof v === "object") ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
  async function digest(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(stable(value ?? null)));
    const buf = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
  }
  function rec(entry) {
    const e = Object.freeze(copy({ v: VERSION, runId: S.runId, caseId: S.caseId, seq: ++S.seq,
      at: new Date().toISOString(), ...entry }));
    S.log.push(e);
    console.info("[G3B1][INJECT]", JSON.stringify(e));
    return e;
  }
  const primaryId = () => game.mtrol?.integration?.getPrimaryGMId?.() ?? null;
  const isId = v => typeof v === "string" && v.length > 0;
  const isHex64 = v => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
  const without = (o, k) => Object.fromEntries(Object.entries(o ?? {}).filter(([key]) => key !== k));
  const canon = v => JSON.stringify(stable(v ?? null));
  // B-P1-02: misma huella que el Primary usa para el receipt del drop (ground-commands.js:468; receipt-store.js:33–39).
  let rsModule = null;
  const fingerprintOf = async v => {
    rsModule ??= import(new URL("/systems/mtrol/scripts/runtime/receipt-store.js", location.origin).href);
    return (await rsModule).createReceiptFingerprint(v);
  };
  const CAPTURE_KIND = "G3B1_INTENT_CAPTURE";
  const REPLAY_ORIGIN = Object.freeze({ "F12-b": "F12-b", "X2": "X2", "F14": "F14", "F12-c": "F12-b" });   // = S-P1

  // ---- lectores puros sobre prev / arg (sin efectos) ----
  const receiptOf = (rt, tx) => Object.values(rt?.receipts ?? {}).find(r => r?.transactionId === tx) ?? null;
  const authorityOf = (env, tx) => Object.values(env?.records ?? {}).find(r => r?.provenance?.operationId === tx) ?? null;
  const reservationOf = (rt, tx) => rt?.reservations?.[`ground:${tx}`] ?? null;
  const rSum = r => r ? { status: r.status, checkpoints: Object.keys(r.checkpoints ?? {}), failureSafety: r.failureSafety ?? null } : null;
  const aSum = a => a ? { groundId: a.groundId, lifecycle: a.lifecycle, visibility: a.visibility, pickupEnabled: a.pickupEnabled } : null;
  const pSum = p => p ? { groundId: p.groundId, visibility: p.visibility, pickupEnabled: p.pickupEnabled } : null;

  function bindTxFrom(runtime) {
    const fresh = Object.values(runtime?.receipts ?? {})
      .filter(r => r?.command === "ground.drop" && r?.sourceItemUuid === S.sourceItemUuid && !S.baselineTx.has(r.transactionId))
      .map(r => r.transactionId);
    if (S.x3) {                                                        // X3: sin S.tx; sólo contendientes previstos
      for (const tx of new Set(fresh)) {
        if (!S.x3.contenders.has(tx) && !S.x3.unexpected.has(tx)) {
          S.x3.unexpected.add(tx); rec({ type: "TX_UNEXPECTED", tx, where: "receipt", verdictHint: "BLOCKED" });
        }
      }
      return;
    }
    for (const tx of new Set(fresh)) {
      if (!S.tx) { S.tx = tx; rec({ type: "TX_BOUND", tx }); }
      else if (tx !== S.tx && !S.txConflict) { S.txConflict = true; S.activation = null; rec({ type: "TX_AMBIGUOUS", bound: S.tx, other: tx, verdictHint: "BLOCKED" }); }
    }
  }

  // Clasificación SÍNCRONA. Devuelve null para llamadas ajenas (paso transparente).
  function x3Observe(kind, host, args) {                             // registro síncrono, siempre paso transparente
    if (kind === "scene.setFlag" && args[0] === "mtrol" && args[1] === "groundCommandReceipts") {
      bindTxFrom(args[2]);
      for (const tx of S.x3.contenders.keys()) {
        const p = receiptOf(host.getFlag("mtrol", "groundCommandReceipts"), tx), a = receiptOf(args[2], tx);
        if (p || a) rec({ type: "X3_OBS", target: "receipts", tx, transition: { prev: rSum(p), arg: rSum(a) } });
      }
    } else if (kind === "settings.set" && args[0] === "mtrol" && args[1] === "tradeRuntime") {
      const cur = game.settings.get("mtrol", "tradeRuntime");
      for (const tx of S.x3.contenders.keys()) {
        const p = reservationOf(cur, tx), a = reservationOf(args[2], tx);
        if (p || a) rec({ type: "X3_OBS", target: "tradeRuntime", tx, transition: { prev: p?.state ?? null, arg: a?.state ?? null } });
      }
    }
  }

  function classify(kind, host, args) {
    if (S.x3 && kind !== "actor.deleteEmbeddedDocuments") { x3Observe(kind, host, args); return null; }
    if (kind === "scene.setFlag") {
      const [scope, key, value] = args;
      if (scope !== "mtrol") return null;
      if (key === "groundCommandReceipts") {
        bindTxFrom(value);
        if (!S.tx) return null;
        const p = receiptOf(host.getFlag("mtrol", key), S.tx), a = receiptOf(value, S.tx);
        if (!p && !a) return null;
        if (a?.prepared?.groundId && !S.groundId) S.groundId = a.prepared.groundId;
        return { target: "receipts", entity: `receipt:${S.tx}`, transition: { prev: rSum(p), arg: rSum(a) },
          project: { revision: value?.revision ?? null, receipt: a } };
      }
      if (key === "groundAuthorityRecords") {
        if (!S.tx) return null;
        const p = authorityOf(host.getFlag("mtrol", key), S.tx), a = authorityOf(value, S.tx);
        if (!p && !a) return null;
        if (a?.groundId && !S.groundId) S.groundId = a.groundId;
        return { target: "authority", entity: `authority:${a?.groundId ?? p?.groundId}`, transition: { prev: aSum(p), arg: aSum(a) },
          project: { revision: value?.revision ?? null, record: a } };
      }
      if (key === "groundPublicProjections") {
        if (!S.groundId) return null;
        const p = host.getFlag("mtrol", key)?.records?.[S.groundId] ?? null, a = value?.records?.[S.groundId] ?? null;
        if (!p && !a) return null;
        return { target: "public", entity: `public:${S.groundId}`, transition: { prev: pSum(p), arg: pSum(a) },
          project: { revision: value?.revision ?? null, record: a } };
      }
      return null;
    }
    if (kind === "settings.set") {
      const [ns, key, value] = args;
      if (ns !== "mtrol" || key !== "tradeRuntime" || !S.tx) return null;
      const p = reservationOf(game.settings.get("mtrol", "tradeRuntime"), S.tx), a = reservationOf(value, S.tx);
      if (!p && !a) return null;
      return { target: "tradeRuntime", entity: `reservation:ground:${S.tx}`, transition: { prev: p?.state ?? null, arg: a?.state ?? null },
        project: { revision: value?.revision ?? null, reservation: a } };
    }
    if (kind === "actor.deleteEmbeddedDocuments") {
      const [name, ids, options] = args;
      if (name !== "Item" || !Array.isArray(ids) || ids.length !== 1 || ids[0] !== S.itemId) return null;
      return { target: "delete", entity: `item:${S.sourceItemUuid}`,
        transition: { prev: host.items?.has?.(S.itemId) ? "PRESENT" : "ABSENT", arg: "DELETE" },
        // = G3B1R.digestFor (B-P1-04, v1.2): tx y huella preparada del receipt del tx; si faltan, ningún digest de GM-B coincide.
        project: { kind: "delete", tx: S.tx, actorId: S.actorId, itemId: S.itemId,
          expectedSourceFingerprint: receiptOf(game.scenes.get(S.sceneId)?.getFlag("mtrol", "groundCommandReceipts"), S.tx)
            ?.prepared?.expectedSourceFingerprint ?? null, status: "ABSENT_PROVEN" },
        ownerDeleteToken: Boolean(options?.mtrolReservationOwnerDeleteToken) };
    }
    if (kind === "fromUuid") {
      if (args[0] !== S.sourceActorUuid) return null;
      return { target: "fromUuid", entity: `actor:${S.sourceActorUuid}`,
        transition: { prev: S.afterDelete ? "AFTER_DELETE" : "BEFORE_DELETE", arg: "READ" }, project: null };
    }
    return null;
  }

  function matches(w, c) {
    const t = c.transition;
    switch (w.kind) {
      case "receipt-checkpoint": return !!t.arg && t.arg.checkpoints.includes(w.name) && !(t.prev?.checkpoints ?? []).includes(w.name);
      case "receipt-status": return t.arg?.status === w.to && t.prev?.status !== w.to;
      case "reservation": return t.prev === w.from && t.arg === w.to;
      case "authority-create": return !t.prev && t.arg?.lifecycle === "PENDING";
      case "authority-lifecycle": return t.prev?.lifecycle === w.from && t.arg?.lifecycle === w.to;
      case "authority-visibility": return t.prev?.lifecycle === "ACTIVE" && t.arg?.lifecycle === "ACTIVE"
        && t.prev?.visibility === w.from && t.arg?.visibility === w.to;
      case "public-create": return !t.prev && !!t.arg;
      case "public-visibility": return t.prev?.visibility === w.from && t.arg?.visibility === w.to;
      case "item-delete": return t.prev === "PRESENT" && t.arg === "DELETE";
      case "actor-reread-after-delete": return t.prev === "AFTER_DELETE";
      default: return false;
    }
  }

  function trackSettle(p, base) {
    Promise.resolve(p).then(
      () => rec({ ...base, type: "SETTLED", originalSettled: "resolved" }),
      e => rec({ ...base, type: "SETTLED", originalSettled: "rejected", error: String(e?.message ?? e) }));
  }

  async function applyThenThrow(c, base, pending) {
    // El original YA fue invocado en el mismo tick que la clasificación (sin await previo).
    const expectedDigest = await digest(c.project);
    let result;
    try { result = await pending; }
    catch (error) {
      rec({ ...base, invoked: true, originalSettled: "rejected", thrown: false, error: String(error?.message ?? error),
        verdictHint: "BLOCKED_EFFECT_NOT_APPLIED" });
      throw error; // transparente: el error real del original
    }
    const callId = `${S.caseId}#${S.seq + 1}`;
    rec({ ...base, callId, invoked: true, originalSettled: "resolved", thrown: false,
      state: "AWAITING_INDEPENDENT_REREAD", expectedDigest });
    const decision = await new Promise(resolve => S.confirmations.set(callId, { resolve, expectedDigest }));
    S.confirmations.delete(callId);
    if (decision.confirmed) {
      rec({ ...base, callId, invoked: true, originalSettled: "resolved", thrown: true,
        rereadDigest: decision.digest, reader: decision.reader, readerSeq: decision.readerSeq });
      throw new Error(`G3B1_INJECTED_LOST_RETURN ${S.caseId}`);
    }
    rec({ ...base, callId, invoked: true, originalSettled: "resolved", thrown: false,
      verdictHint: "BLOCKED_EFFECT_NOT_ACCREDITED", reason: decision.reason ?? null });
    return result; // sin relectura confirmada no se lanza (R2.2 G2.3.2)
  }

  function wrap(kind, host, method) {
    if (S.hosts.has(kind)) throw new Error(`Host ya instrumentado: ${kind}`);
    const original = host[method];
    if (typeof original !== "function") throw new Error(`${kind}: método ausente`);
    const ownBefore = Object.prototype.hasOwnProperty.call(host, method);
    const wrapper = function g3b1Wrapper(...args) {
      let c = null;
      try { c = classify(kind, host, args); }
      catch (error) { rec({ type: "CLASSIFY_ERROR", target: kind, error: String(error?.message ?? error) }); c = null; }
      if (!c) return original.apply(this, args);                      // ajena: paso transparente
      S.counts[c.target] = (S.counts[c.target] ?? 0) + 1;
      const act = S.activation;
      const base = { target: c.target, entity: c.entity, transition: c.transition, tx: S.tx,
        ownerDeleteToken: c.ownerDeleteToken ?? null, primaryId: primaryId() };
      const fire = !!act && !act.spent && !S.txConflict && act.target === c.target && matches(act.when, c);
      if (!fire) {
        const pending = original.apply(this, args);                   // mismo tick
        const e = rec({ ...base, type: "CALL", mode: "PASS", invoked: true });
        trackSettle(pending, { ref: e.seq, target: c.target, entity: c.entity });
        if (kind === "actor.deleteEmbeddedDocuments" && S.activation?.when?.kind === "actor-reread-after-delete") {
          Promise.resolve(pending).finally(() => { S.afterDelete = true; rec({ type: "ARMED_AFTER_DELETE", ref: e.seq }); }).catch(() => {});
        }
        return pending;
      }
      act.spent = true;
      const inj = { ...base, type: "INJECT", mode: act.mode, preset: act.preset };
      if (act.mode === "REJECT") {
        rec({ ...inj, invoked: false, originalSettled: "not-invoked", thrown: true });
        return Promise.reject(new Error(`G3B1_INJECTED_REJECT ${S.caseId}`));
      }
      if (act.mode === "HOLD") {
        rec({ ...inj, invoked: false, originalSettled: "pending", thrown: false });
        return new Promise(() => {});                                 // nunca se resuelve ni se reanuda
      }
      const pending = original.apply(this, args);                     // APPLY_THEN_THROW: original real, mismo tick
      return applyThenThrow(c, inj, pending);
    };
    host[method] = wrapper;
    S.hosts.set(kind, { host, method, original, ownBefore, wrapper });
    rec({ type: "INSTALL", target: kind, ownBefore });
  }

  function x3Register(tx, requestId, sender) {
    const X = S.x3, known = X.contenders.get(tx);
    if (known) {                                                       // reintento real del mismo tx
      if (known.sender !== sender) { rec({ type: "TX_UNEXPECTED", tx, requestId, sender, reason: "emisor distinto", verdictHint: "BLOCKED" }); return; }
      known.requestIds.push(requestId); rec({ type: "CONTENDER_RETRY", tx, requestId, sender }); return;
    }
    const slot = X.slots.find(sl => !sl.tx && sl.sender === sender && (sl.expectedTx === null || sl.expectedTx === tx));
    if (!slot || X.contenders.size >= 2) {
      X.unexpected.add(tx); rec({ type: "TX_UNEXPECTED", tx, requestId, sender, where: "socket", verdictHint: "BLOCKED" }); return;
    }
    slot.tx = tx; X.contenders.set(tx, { sender, requestIds: [requestId] });
    rec({ type: "CONTENDER_REGISTERED", tx, requestId, sender, contenders: X.contenders.size });
  }

  function hostsCurrent() {
    const live = { "scene.setFlag": game.scenes.get(S.sceneId), "actor.deleteEmbeddedDocuments": game.actors.get(S.actorId),
      "settings.set": game.settings, "fromUuid": globalThis, "socket.emit": game.socket };
    const results = [];
    for (const [kind, h] of S.hosts) {
      const sameHost = live[kind] === h.host, wrapperInPlace = h.host[h.method] === h.wrapper;
      results.push({ target: kind, sameHost, wrapperInPlace });
    }
    const ok = results.length > 0 && results.every(r => r.sameHost && r.wrapperInPlace);
    rec({ type: ok ? "HOSTS_CURRENT" : "HOST_IDENTITY_MISMATCH", results, verdictHint: ok ? null : "BLOCKED" });
    return ok;
  }

  function observeSockets() {
    const listener = (data, senderUserId) => {
      if (data?.action !== "mtrolGroundDrop") return;
      const tx = data.transactionId ?? data.payload?.transactionId ?? null;
      if (data.requestId) S.requests.set(data.requestId, { tx, sender: senderUserId ?? null });
      rec({ type: "SOCKET_IN", action: data.action, requestId: data.requestId ?? null, tx, sender: senderUserId ?? null,
        requestingUserId: data.requestingUserId ?? null, sourceItemUuid: data.payload?.sourceItemUuid ?? null,
        position: data.payload?.position ?? null, payload: data.payload ?? null });
      // B-P1-02: huella del payload recibido (misma función que el receipt), para acreditar el replay.
      const requestId = data.requestId ?? null, payload = copy(data.payload ?? null);
      void fingerprintOf(payload).then(d => rec({ type: "SOCKET_IN_DIGEST", requestId, tx, sender: senderUserId ?? null, payloadDigest: d }),
        error => rec({ type: "SOCKET_IN_DIGEST", requestId, tx, sender: senderUserId ?? null, payloadDigest: null, error: String(error?.message ?? error) }));
      if (S.x3 && data.payload?.sourceItemUuid === S.sourceItemUuid) x3Register(tx, data.requestId ?? null, senderUserId ?? null);
    };
    game.socket.on("system.mtrol", listener);
    S.socketListener = listener;
    const original = game.socket.emit;
    const ownBefore = Object.prototype.hasOwnProperty.call(game.socket, "emit");
    const wrapper = function g3b1Emit(...args) {
      const [channel, data] = args;
      if (channel !== "system.mtrol" || data?.action !== "mtrolSocketResponse") return original.apply(this, args);
      const req = S.requests.get(data.requestId) ?? null;
      const d = S.responseDrop;
      const base = { requestId: data.requestId, tx: req?.tx ?? null, targetUserId: data.targetUserId ?? null,
        ok: data.ok === true, reasonCode: data.reasonCode ?? null, resultGroundId: data.result?.groundId ?? null };
      if (d && !d.spent && req && req.tx === d.tx) {
        d.spent = true; d.requestId = data.requestId; d.ok = data.ok === true; d.resultGroundId = data.result?.groundId ?? null;
        rec({ type: "RESPONSE_RETAINED", ...base, invoked: false, state: "AWAITING_DURABLE_CONFIRMATION" });
        return this;                                                   // nunca se envía; no hay API de liberación
      }
      rec({ type: "RESPONSE_OUT", ...base, invoked: true });
      return original.apply(this, args);
    };
    game.socket.emit = wrapper;
    S.hosts.set("socket.emit", { host: game.socket, method: "emit", original, ownBefore, wrapper });
    rec({ type: "INSTALL", target: "socket.emit", ownBefore });
    S.hookIds.push(["userConnected", Hooks.on("userConnected", (user, connected) =>
      rec({ type: "USER", userId: user?.id ?? null, connected: Boolean(connected), primaryId: primaryId() }))]);
  }

  globalThis.G3B1P = Object.freeze({
    VERSION, PRESETS, ALIASES, hostsCurrent,
    begin({ runId, caseId, sceneId, actorId, itemId, expectTx = null, contenders = null }) {
      if (S.begun) throw new Error("begin ya ejecutado en esta pestaña.");
      const scene = game.scenes.get(sceneId), actor = game.actors.get(actorId), item = actor?.items?.get(itemId);
      if (!scene || !actor || !item) throw new Error("Scene, Actor o Item de la corrida no encontrados.");
      if (primaryId() !== game.user.id) throw new Error("GM-A no es el Primary efectivo: no se instrumenta.");
      Object.assign(S, { runId, caseId, sceneId, actorId, itemId, sourceActorUuid: actor.uuid, sourceItemUuid: item.uuid,
        tx: expectTx, begun: true });
      for (const r of Object.values(scene.getFlag("mtrol", "groundCommandReceipts")?.receipts ?? {})) S.baselineTx.add(r?.transactionId);
      if (expectTx) S.baselineTx.delete(expectTx);
      if (contenders) {                                                // sólo X3
        if (expectTx) throw new Error("X3: no combinar expectTx con contenders.");
        const senders = contenders.senders ?? [], expected = contenders.expectedTx ?? [];
        if (senders.length < 1 || senders.length > 2 || expected.length !== 2) throw new Error("X3: contenders inválido.");
        const slots = expected.map((t, i) => ({ sender: senders[Math.min(i, senders.length - 1)], expectedTx: t ?? null, tx: null }));
        for (const t of expected) if (t) S.baselineTx.delete(t);
        S.x3 = { senders, expectedTx: expected, slots, contenders: new Map(), unexpected: new Set() };
      }
      wrap("scene.setFlag", scene, "setFlag");
      wrap("settings.set", game.settings, "set");
      wrap("actor.deleteEmbeddedDocuments", actor, "deleteEmbeddedDocuments");
      wrap("fromUuid", globalThis, "fromUuid");
      observeSockets();
      return rec({ type: "BEGIN", sceneId, actorId, itemId, sourceActorUuid: actor.uuid, sourceItemUuid: item.uuid,
        expectTx, x3: S.x3 ? { senders: S.x3.senders, expectedTx: S.x3.expectedTx } : null,
        selfId: game.user.id, primaryId: primaryId(), baselineTxCount: S.baselineTx.size });
    },
    arm(caseId) {
      const key = ALIASES[caseId] ?? caseId;
      const p = PRESETS[key];
      if (!p) throw new Error(`Sin preset para ${caseId}`);
      if (S.activation && !S.activation.spent) throw new Error("Ya hay una activación vigente (una sola por corrida).");
      if (S.x3) throw new Error("X3 es observación pura: no se arma ninguna escritura.");
      if (!hostsCurrent()) throw new Error("HOST_IDENTITY_MISMATCH: no se arma (caso BLOCKED).");
      S.activation = { ...p, preset: key, spent: false };
      return rec({ type: "ARM", preset: key, requested: caseId, target: p.target, mode: p.mode, when: p.when });
    },
    armResponseDrop({ tx }) {
      if (S.responseDrop) throw new Error("armResponseDrop ya usado en esta corrida.");
      S.responseDrop = { tx, spent: false, requestId: null, ok: null, resultGroundId: null };
      return rec({ type: "ARM_RESPONSE_DROP", tx });
    },
    async confirmDurable({ requestId, digest: readerDigest, reader, readerSeq }) {
      const d = S.responseDrop;
      if (!d?.spent || d.requestId !== requestId) throw new Error("No hay respuesta retenida con ese requestId.");
      const flag = game.scenes.get(S.sceneId)?.getFlag("mtrol", "groundCommandReceipts") ?? null;
      const receipt = receiptOf(flag, d.tx);
      const expected = await digest({ revision: flag?.revision ?? null, receipt });
      // Q-7: no basta el hash (dos lecturas nulas coincidirían). Exige receipt existente `completed`
      // y éxito del MISMO Ground que la respuesta retenida.
      const receiptGroundId = receipt?.result?.groundId ?? null;
      const checks = { receiptExists: !!receipt, completed: receipt?.status === "completed", responseOk: d.ok === true,
        sameGround: !!receiptGroundId && receiptGroundId === d.resultGroundId
          && (receipt?.prepared?.groundId ?? receiptGroundId) === receiptGroundId,
        readerDigestValid: isHex64(readerDigest), digestMatch: isHex64(readerDigest) && readerDigest === expected };
      const ok = Object.values(checks).every(Boolean);
      return rec({ type: ok ? "RESPONSE_DROPPED_CONFIRMED" : "RESPONSE_DROP_UNCONFIRMED", requestId, tx: d.tx, checks,
        receiptGroundId, responseGroundId: d.resultGroundId, expectedDigest: expected, readerDigest, reader, readerSeq,
        verdictHint: ok ? null : "BLOCKED" });
    },
    confirmReread(callId, { digest: readerDigest, reader, readerSeq }) {
      const c = S.confirmations.get(callId);
      if (!c) throw new Error(`Sin llamada en espera: ${callId}`);
      if (!isHex64(readerDigest)) {                                    // v1.2: digest nulo o inválido = incertidumbre → BLOCKED
        rec({ type: "REREAD_REFUSED", callId, readerDigest: readerDigest ?? null, reader, readerSeq, verdictHint: "BLOCKED" });
        c.resolve({ confirmed: false, reason: "READER_DIGEST_NULL" });
        return false;
      }
      if (readerDigest !== c.expectedDigest) {
        return rec({ type: "REREAD_MISMATCH", callId, expectedDigest: c.expectedDigest, readerDigest, reader, readerSeq });
      }
      c.resolve({ confirmed: true, digest: readerDigest, reader, readerSeq });
      return true;
    },
    abortUnconfirmed(callId, reason) {
      const c = S.confirmations.get(callId);
      if (!c) throw new Error(`Sin llamada en espera: ${callId}`);
      c.resolve({ confirmed: false, reason: String(reason ?? "sin relectura confirmada") });
      return true;
    },
    status() {
      return copy({ runId: S.runId, caseId: S.caseId, tx: S.tx, groundId: S.groundId, txConflict: S.txConflict,
        activation: S.activation, afterDelete: S.afterDelete, counts: S.counts,
        awaitingReread: [...S.confirmations.keys()], responseDrop: S.responseDrop, primaryId: primaryId(),
        x3: S.x3 ? { contenders: [...S.x3.contenders].map(([tx, c]) => ({ tx, ...c })), unexpected: [...S.x3.unexpected] } : null });
    },
    // B-P1-02: procedencia del replay en el Primary. capture = captura literal del acta (S-P1 INTENT_CAPTURED);
    // requestId = el del SOCKET_IN del reenvío; caseId = caso del reenvío (F12-b, F12-c, X2, F14).
    async verifyReplay({ capture, requestId, caseId }) {
      const f = [];
      const chk = (ok, code) => { if (!ok) f.push(code); };
      const inE = S.log.find(e => e.type === "SOCKET_IN" && e.requestId === requestId) ?? null;
      const dE = S.log.find(e => e.type === "SOCKET_IN_DIGEST" && e.requestId === requestId) ?? null;
      if (!(capture?.kind === CAPTURE_KIND && capture?.v === VERSION)) f.push("CAPTURE_MISSING_OR_SHAPE");
      else {
        chk((await digest(without(capture, "bindingDigest"))) === capture.bindingDigest, "CAPTURE_BINDING_DIGEST");
        chk((await fingerprintOf(capture.intent)) === capture.payloadDigest, "PAYLOAD_DIGEST");
        chk(capture.runId === S.runId, "RUN_MISMATCH");
        chk(capture.sceneId === S.sceneId && capture.intent?.sceneId === S.sceneId, "SCENE_MISMATCH");
        chk(capture.intent?.sourceActorUuid === S.sourceActorUuid && capture.intent?.sourceItemUuid === S.sourceItemUuid, "SOURCE_MISMATCH");
        chk(REPLAY_ORIGIN[caseId] !== undefined && capture.caseId === REPLAY_ORIGIN[caseId], "CASE_NOT_REPLAYABLE_OR_ORIGIN_MISMATCH");
        chk(!!inE && inE.action === "mtrolGroundDrop" && inE.tx === capture.transactionId, "SOCKET_IN_TX");
        chk(!!inE && isId(inE.sender) && inE.sender === capture.userId && inE.requestingUserId === capture.userId, "SENDER_MISMATCH");
        chk(isId(dE?.payloadDigest), "SOCKET_IN_DIGEST_MISSING");
        if (caseId === "F12-c") {                                      // sólo F12-c: misma carga salvo una posición distinta
          chk(dE?.payloadDigest !== capture.payloadDigest
            && canon(without(inE?.payload, "position")) === canon(without(capture.intent, "position")), "F12C_NOT_POSITION_ONLY");
        } else chk(dE?.payloadDigest === capture.payloadDigest, "PAYLOAD_NOT_IDENTICAL");
        const flag = game.scenes.get(S.sceneId)?.getFlag("mtrol", "groundCommandReceipts") ?? null;
        const forTx = Object.values(flag?.receipts ?? {}).filter(r => r?.transactionId === capture.transactionId);
        chk(forTx.length === 1 && forTx[0].fingerprint === capture.payloadDigest, "RECEIPT_NOT_FROM_CAPTURE");
      }
      const ok = f.length === 0;
      return rec({ type: ok ? "REPLAY_PROVEN" : "REPLAY_UNPROVEN", requestId, caseId, tx: capture?.transactionId ?? null,
        bindingDigest: capture?.bindingDigest ?? null, failures: f, verdictHint: ok ? null : "BLOCKED_REPLAY_PROVENANCE" });
    },
    async export() {
      const body = copy({ v: VERSION, kind: "S-PRIM", runId: S.runId, caseId: S.caseId, exportedAt: new Date().toISOString(),
        status: this.status(), log: S.log });
      const exportDigest = await digest(body);
      rec({ type: "EXPORT", entries: S.log.length, exportDigest });
      return JSON.stringify({ ...body, exportDigest }, null, 2);
    },
    restore() {
      const hostsOk = S.hosts.size ? hostsCurrent() : true;            // Q-2: identidad frente a la instancia vigente
      const results = [];
      for (const [kind, h] of S.hosts) {
        if (h.ownBefore) h.host[h.method] = h.original; else delete h.host[h.method];
        const identityOk = h.host[h.method] === h.original;
        results.push({ target: kind, identityOk });
      }
      if (S.socketListener) game.socket.off("system.mtrol", S.socketListener);
      const listenerRemoved = !game.socket.listeners?.("system.mtrol")?.includes?.(S.socketListener);
      for (const [name, id] of S.hookIds) Hooks.off(name, id);
      const allOk = hostsOk && results.every(r => r.identityOk) && listenerRemoved;
      rec({ type: "RESTORE", hostsOk, results, listenerRemoved, allOk, action: allOk ? null : "RECARGAR GM-A; caso BLOCKED si hostsOk = false" });
      return allOk;
    }
  });
  console.info("[G3B1][INJECT] S-PRIM cargado (sin instalar). Usar G3B1P.begin(...).", VERSION);
})();
```

## 5. Uso por caso (resumen)

1. `G3B1P.begin({runId, caseId, sceneId, actorId, itemId[, expectTx]})` → registro `BEGIN` con `primaryId === selfId`.
2. `G3B1P.arm("<preset>")` → registro `HOSTS_CURRENT` + `ARM` (sin identidad de hosts no arma). Para `F12-a`: `G3B1P.armResponseDrop({tx})`. Para `X3`: `begin({…, contenders})` y ningún `arm`.
3. Inducción por el emisor del caso (UI o S-P1).
4. APPLY_THEN_THROW: al ver `AWAITING_INDEPENDENT_REREAD`, leer en GM-B con `G3B1R.digestFor(...)` (para `delete`, solo sirve un resultado `status: "ABSENT_PROVEN"`, con receipt del tx y huella preparada coincidentes; cualquier otro estado trae `digest: null` y obliga a `abortUnconfirmed`; un `confirmReread` con digest nulo o inválido se rechaza solo: `REREAD_REFUSED`, BLOCKED); si coincide, `G3B1P.confirmReread(callId, {digest, reader: "GM-B", readerSeq})`; si no hay coincidencia demostrable, `G3B1P.abortUnconfirmed(callId, motivo)` → el caso queda BLOCKED y la operación sigue sin excepción inyectada.
5. En BOUNDARY y FINAL: `G3B1P.hostsCurrent()` debe devolver `true` (si no, BLOCKED). `F12-a`: `confirmDurable` solo confirma con `checks` todos verdaderos (receipt existente, `completed`, respuesta `ok`, mismo `groundId`, digest).
5 bis. **Replay (F12-b, F12-c, X2, F14; B-P1-02, v1.2):** al ver el `SOCKET_IN` del reenvío de P1, `await G3B1P.verifyReplay({capture, requestId, caseId})` con `capture` = la captura literal del acta (`INTENT_CAPTURED` de S-P1). Exige `REPLAY_PROVEN`: captura íntegra (`bindingDigest`), `payloadDigest` recalculado igual, misma corrida, Scene y fuente, caso de origen permitido, `SOCKET_IN` del mismo tx enviado por el **mismo usuario** de la captura (`sender` y `requestingUserId`), `SOCKET_IN_DIGEST` del payload recibido **idéntico** a `payloadDigest` (en F12-c: distinto, con todo igual salvo `position`) y un único receipt del tx cuya huella (`receipt.fingerprint`, `ground-commands.js:468`) es `payloadDigest` (el receipt nació de la captura). Cualquier fallo → `REPLAY_UNPROVEN` (`BLOCKED_REPLAY_PROVENANCE`). F12-c se observa con la **misma** instalación de S-PRIM de F12-b (la fuente ya no existe y `begin` exige el Item), pasando `caseId: "F12-c"`.
6. **Antes de cerrar o recargar GM-A**: `copy(await G3B1P.export())` (utilidad `copy` de la consola de DevTools) y pegar en el acta.
7. Si GM-A sobrevive: `G3B1P.restore()` debe devolver `true` (identidad verificada); si devuelve `false`, recargar GM-A. Si GM-A se cierra o recarga, la destrucción de la pestaña es la restauración (R2.1 B.2).
