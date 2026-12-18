# S-P1 — Observación y envíos del emisor (P1)

Procedimiento: `docs/runtime/g3b1-runtime-certification.md` (G3B1-CERT-01). Versión de snippets: `g3b1-snippets/2` (procedimiento v1.1).
**Estado: pendiente de revisión específica de Codex. No ejecutar** hasta QA específica favorable + GO runtime.

Cliente autorizado: **P1, solo en X1–X3, F12 y F14** (DEC-R2-03; R2.2 §6.1). **Nunca en F15-c** (Q-10). **P2 no se instrumenta**: en X3 participa solo por la UI. P3 no se instrumenta.

## 1. Qué hace

| Función | Qué hace | Referencia del código [H] @ `adc9d5c` |
|---|---|---|
| Observador de `socket.emit` | Envoltura de **paso transparente síncrono** sobre `game.socket.emit` de P1: registra `action`, `requestId`, `transactionId`, `targetGMId` y el payload. No altera argumentos ni retorno | `scripts/core/socket-requests.js:68–76` |
| Observador de respuestas | Listener pasivo `game.socket.on("system.mtrol")` que registra las `mtrolSocketResponse` dirigidas a P1 | `scripts/core/socket-requests.js:80–101`, `:111–119` |
| Control de identidad de módulo (CIM, Q-3) | Exige `begin` previo. Importa `socket-requests.js` por su URL y envía `mtrolGroundInspect` (comando solo GM, sin receipt ni efectos). Acredita la identidad **solo** si: (a) hay exactamente un `SOCKET_OUT` `mtrolGroundInspect` con `requestId` R; (b) llega un `SOCKET_RESP` del mismo R con `ok: false` y `reasonCode === "GROUND_GM_REQUIRED"`; (c) la promesa de `requestPrimaryGM` resuelve con ese mismo `reasonCode` (la respuesta llegó a **esta** instancia). Un `ok: false` sin emisión (sin GM, `socket-requests.js:30–40`) o con otro motivo **no** acredita. Luego constata la **instancia del adaptador**: `registerGroundDropAdapterHooks({Hooks: doble, game: doble})` debe devolver `false` sin llamar al doble (la instancia del sistema ya registró sus hooks; una segunda instancia llamaría al doble inerte y devolvería `true`). Si algo falla, BLOCKED | `scripts/runtime/ground-commands.js:119–128` (`GROUND_GM_REQUIRED`), `:455–459`; `scripts/core/sockets.js:62–84` (propaga `reasonCode`); `scripts/ground/ground-drop-adapter.js:73–92` (`:81`); `scripts/core/hooks.js:69` |
| Captura del intent (B-P1-02) | `captureIntent({tx, itemUuid, x, y})`: `buildGroundDropIntent(canvas, data)` del adaptador real (pura) **antes** del envío; registra `INTENT_CAPTURED {tx, intent, payloadDigest}` para copiar al acta | `scripts/ground/ground-drop-adapter.js:30–39` |
| Envío por la ruta real del adaptador | `createGroundDropCanvasHandler({transactionIdFactory: () => tx})` del módulo real, invocado con `canvas` y `{type: "Item", uuid, x, y}`; incluye el reintento real ante `SOCKET_TIMEOUT` con el mismo tx. Exige `INTENT_CAPTURED` del tx y comprueba que el payload emitido sea idéntico (`intentMatch`) | `scripts/ground/ground-drop-adapter.js:41–62` |
| Reenvío autorizado (§12.11.1) | `resendIntent({tx, intent, payloadDigest[, position]})`: la misma llamada que hace el adaptador, `requestPrimaryGM("mtrolGroundDrop", intent, {transactionId: tx, notifyOnTimeout: false})`, con el intent literal del acta (verificado por `payloadDigest`); `position` solo en F12-c (otra posición válida, `changedKeys = ["position"]`). Un reintento único ante `SOCKET_TIMEOUT`, como el adaptador. Nunca recrea el Item. **Requiere autorización (§4.9); si no, F12-b/c, X2 y replay de F14 BLOCKED** | `scripts/ground/ground-drop-adapter.js:51–55`; `scripts/core/socket-requests.js:24–78`; `scripts/runtime/ground-commands.js:33–35` |
| Corte de P1 (F14) | Hook pasivo `updateScene`: cuando el receipt del tx aparece **no terminal** en la Scene, registra `CUT`, lo preserva en `sessionStorage` de la pestaña (fuera de la página; sin escritura en el mundo) y navega a `about:blank` (destrucción del cliente = cierre de la pestaña). Tras volver a `/game`: `recoverCut()` → `CUT_RECOVERED` | receipts en `scripts/ground/ground-receipt-scope.js:65–70` |

**Identidad de P1 preservada:** todos los envíos salen del socket de P1 con `requestingUserId: game.user.id` (`socket-requests.js:73`); el Primary autentica el emisor (`scripts/core/sockets.js:130`). No se fabrica ningún payload fuera de `buildGroundDropIntent` (`ground-drop-adapter.js:30–39`): el reenvío usa el intent capturado (o, en F12-c, ese intent con **solo** la posición cambiada).

**Precondición de DevTools:** en P1, la consola de DevTools abierta con **"Preserve log"** activado, para conservar los registros `[G3B1][P1]` a través del corte o del reload. Exportar con `copy(G3B1J.export())` antes de cualquier reload planificado.

## 2. Código

```js
// G3B1-CERT-01 · S-P1 · Observación y envíos del emisor (P1) · g3b1-snippets/2
// Revisión específica de Codex obligatoria antes de cualquier ejecución.
(() => {
  "use strict";
  const VERSION = "g3b1-snippets/2";
  if (globalThis.G3B1J) throw new Error("G3B1J ya existe en esta pestaña.");
  if (game.user?.isGM) throw new Error("S-P1 sólo se instala en P1.");
  const DROP_ACTION = "mtrolGroundDrop";                              // GROUND_SOCKET_ACTION.DROP (ground-commands.js:34)
  const DROP_FIELDS = ["position", "sceneId", "sourceActorUuid", "sourceItemUuid"];
  const CUT_KEY = "G3B1J.CUT";
  const J = { runId: null, caseId: null, seq: 0, log: [], emit: null, listener: null, hookIds: [], mods: null, cim: null,
    intents: new Map() };
  const copy = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const stable = v => Array.isArray(v) ? v.map(stable)
    : (v && typeof v === "object") ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
  const canon = v => JSON.stringify(stable(v ?? null));
  async function digest(value) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canon(value)));
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
  }
  function rec(entry) {
    const e = Object.freeze(copy({ v: VERSION, user: game.user.id, runId: J.runId, caseId: J.caseId,
      seq: ++J.seq, at: new Date().toISOString(), ...entry }));
    J.log.push(e);
    console.info("[G3B1][P1]", JSON.stringify(e));
    return e;
  }

  function begin({ runId, caseId }) {
    if (J.emit) throw new Error("begin ya ejecutado.");
    J.runId = runId; J.caseId = caseId;
    const original = game.socket.emit;
    const ownBefore = Object.prototype.hasOwnProperty.call(game.socket, "emit");
    const wrapper = function g3b1P1Emit(...args) {
      const [channel, data] = args;
      if (channel === "system.mtrol" && data && typeof data === "object") {
        rec({ type: "SOCKET_OUT", action: data.action ?? null, requestId: data.requestId ?? null,
          tx: data.transactionId ?? null, targetGMId: data.targetGMId ?? null, payload: data.payload ?? null });
      }
      return original.apply(this, args);                               // paso transparente, mismo tick
    };
    game.socket.emit = wrapper;
    J.emit = { original, ownBefore };
    J.listener = (data, sender) => {
      if (data?.action !== "mtrolSocketResponse" || data.targetUserId !== game.user.id) return;
      rec({ type: "SOCKET_RESP", requestId: data.requestId ?? null, sender: sender ?? null, ok: data.ok === true,
        reasonCode: data.reasonCode ?? null, groundId: data.result?.groundId ?? null, lifecycle: data.result?.lifecycle ?? null });
    };
    game.socket.on("system.mtrol", J.listener);
    return rec({ type: "BEGIN", ownBefore });
  }

  // CIM (Q-3): denegación GROUND_GM_REQUIRED correlacionada con solicitud y respuesta reales + instancia del adaptador.
  async function loadAdapter({ sceneId }) {
    if (!J.emit) throw new Error("Ejecutar begin antes de loadAdapter (el CIM exige el observador de socket).");
    const base = location.origin;
    const sr = await import(new URL("/systems/mtrol/scripts/core/socket-requests.js", base).href);
    const fromSeq = J.seq;
    const t0 = Date.now();
    const r = await sr.requestPrimaryGM("mtrolGroundInspect", { sceneId, groundId: "ground:g3b1cim:0000000000000000" },
      { timeoutMs: 5000, notifyOnTimeout: false });
    const outs = J.log.filter(e => e.seq > fromSeq && e.type === "SOCKET_OUT" && e.action === "mtrolGroundInspect");
    const out = outs.length === 1 ? outs[0] : null;
    const resp = out ? J.log.find(e => e.seq > out.seq && e.type === "SOCKET_RESP" && e.requestId === out.requestId) : null;
    const correlated = !!out && !!resp && resp.ok === false && resp.reasonCode === "GROUND_GM_REQUIRED"
      && r?.ok === false && r?.reasonCode === "GROUND_GM_REQUIRED";
    // Instancia del adaptador: la instancia cargada por el sistema ya registró sus hooks (core/hooks.js:69), así que
    // registerGroundDropAdapterHooks sin force devuelve false sin tocar Hooks (ground-drop-adapter.js:81). Se le pasan
    // dobles inertes: si fuese una SEGUNDA instancia, llamaría al doble (sin efecto en Foundry) y devolvería true.
    let adapter = null, adapterSame = false, probeCalls = 0, adapterError = null;
    if (correlated) {
      try {
        adapter = await import(new URL("/systems/mtrol/scripts/ground/ground-drop-adapter.js", base).href);
        const probeHooks = { on: () => { probeCalls += 1; return 0; } };
        const probeGame = { modules: { get: () => null } };
        const res = adapter.registerGroundDropAdapterHooks({ Hooks: probeHooks, game: probeGame });
        adapterSame = res === false && probeCalls === 0;
      } catch (error) { adapterError = String(error?.message ?? error); }
    }
    const ok = correlated && adapterSame;
    J.cim = { ok, correlated, requestId: out?.requestId ?? null, responseReasonCode: resp?.reasonCode ?? null,
      serviceReasonCode: r?.reasonCode ?? null, adapterSame, probeCalls, adapterError, ms: Date.now() - t0 };
    rec({ type: "CIM", ...J.cim, verdictHint: ok ? null : "BLOCKED_MODULE_IDENTITY" });
    if (!ok) throw new Error("CIM falló: no se usa el adaptador ni el servicio importados (caso BLOCKED).");
    J.mods = { sr, adapter };
    return J.cim;
  }

  // Intent real capturado ANTES del envío (B-P1-02). buildGroundDropIntent es puro (ground-drop-adapter.js:30–39).
  async function captureIntent({ tx, itemUuid, x, y }) {
    if (!J.cim?.ok || !J.mods) throw new Error("Ejecutar loadAdapter (CIM) antes de capturar.");
    if (J.intents.has(tx)) throw new Error(`Intent ya capturado para ${tx}.`);
    const intent = J.mods.adapter.buildGroundDropIntent(canvas, { type: "Item", uuid: itemUuid, x, y });
    if (!intent) { rec({ type: "INTENT_UNAVAILABLE", tx, itemUuid, verdictHint: "BLOCKED" }); throw new Error("Intent no construible."); }
    const frozen = Object.freeze(copy(intent)), payloadDigest = await digest(frozen);
    J.intents.set(tx, { intent: frozen, payloadDigest });
    return rec({ type: "INTENT_CAPTURED", tx, intent: frozen, payloadDigest, note: "copiar al acta ANTES de enviar" });
  }

  function sendDrop({ tx, itemUuid, x, y, label = "send" }) {
    if (!J.cim?.ok || !J.mods) throw new Error("Ejecutar loadAdapter (CIM) antes de enviar.");
    const cap = J.intents.get(tx) ?? null;
    if (!cap) throw new Error(`Sin INTENT_CAPTURED para ${tx}: capturar antes de enviar.`);
    const handler = J.mods.adapter.createGroundDropCanvasHandler({ transactionIdFactory: () => tx });
    const fromSeq = J.seq;
    const claimed = handler(canvas, { type: "Item", uuid: itemUuid, x, y });
    // requestPrimaryGM emite en el mismo tick (socket-requests.js:45–76): el SOCKET_OUT ya está registrado.
    const out = J.log.find(e => e.seq > fromSeq && e.type === "SOCKET_OUT" && e.action === DROP_ACTION && e.tx === tx) ?? null;
    const intentMatch = !!out && canon(out.payload) === canon(cap.intent);
    return rec({ type: "SEND", label, tx, itemUuid, x, y, claimed: claimed === false, requestId: out?.requestId ?? null,
      intentMatch, verdictHint: claimed !== false ? "BLOCKED_NOT_CLAIMED" : (intentMatch ? null : "BLOCKED_INTENT_MISMATCH") });
  }

  // Reenvío autorizado (§12.11.1): misma llamada que el adaptador (ground-drop-adapter.js:51–55) sobre el servicio
  // real requestPrimaryGM (socket-requests.js:24–78), con el intent capturado y el mismo tx. Nunca recrea el Item.
  async function resendIntent({ tx, intent, payloadDigest, position = null, label = "resend" }) {
    if (!J.cim?.ok || !J.mods) throw new Error("Ejecutar loadAdapter (CIM) antes de reenviar.");
    const keys = Object.keys(intent ?? {}).sort();
    if (canon(keys) !== canon(DROP_FIELDS)) throw new Error("intent con campos distintos de buildGroundDropIntent.");
    if ((await digest(intent)) !== payloadDigest) {
      rec({ type: "RESEND_REFUSED", tx, reason: "payloadDigest distinto del INTENT_CAPTURED", verdictHint: "BLOCKED" });
      throw new Error("El intent no coincide con el capturado.");
    }
    const local = J.intents.get(tx);
    if (local && local.payloadDigest !== payloadDigest) throw new Error("El intent no coincide con el capturado en esta página.");
    let payload = copy(intent), changedKeys = [];
    if (position) {                                                    // F12-c: sólo una posición válida distinta
      const px = Number(position.x), py = Number(position.y);
      const d = canvas?.dimensions;
      const inside = Number.isFinite(px) && Number.isFinite(py) && !!d && px >= 0 && py >= 0 && px <= d.width && py <= d.height;
      if (!inside || (px === intent.position.x && py === intent.position.y)) throw new Error("position no válida o idéntica.");
      payload = { ...payload, position: { x: px, y: py } };
      changedKeys = ["position"];
    }
    const sentDigest = await digest(payload);
    const fromSeq = J.seq;
    const options = { transactionId: tx, notifyOnTimeout: false };
    const pending = J.mods.sr.requestPrimaryGM(DROP_ACTION, payload, options);
    const out = J.log.find(e => e.seq > fromSeq && e.type === "SOCKET_OUT" && e.action === DROP_ACTION && e.tx === tx) ?? null;
    rec({ type: "RESEND", label, tx, requestId: out?.requestId ?? null, payloadDigest: sentDigest, capturedDigest: payloadDigest,
      changedKeys, emitted: !!out, verdictHint: out ? null : "BLOCKED_NOT_EMITTED" });
    let res = await pending;
    if (res?.reasonCode === J.mods.sr.SOCKET_TIMEOUT_REASON_CODE) {    // mismo reintento único que el adaptador
      rec({ type: "RESEND_TIMEOUT_RETRY", tx });
      res = await J.mods.sr.requestPrimaryGM(DROP_ACTION, payload, options);
    }
    return rec({ type: "RESEND_RESULT", label, tx, ok: res?.ok === true, reasonCode: res?.reasonCode ?? null,
      groundId: res?.result?.groundId ?? null });
  }

  function cutOnReceipt({ sceneId, tx }) {
    if (!J.intents.has(tx)) throw new Error(`Sin INTENT_CAPTURED para ${tx}: el replay de F14 lo necesita.`);
    const id = Hooks.on("updateScene", scene => {
      if (scene.id !== sceneId) return;
      const r = Object.values(scene.getFlag("mtrol", "groundCommandReceipts")?.receipts ?? {}).find(x => x?.transactionId === tx);
      if (!r || r.status === "completed" || r.status === "failed") return;
      Hooks.off("updateScene", id);
      const e = rec({ type: "CUT", tx, observedStatus: r.status, checkpoints: Object.keys(r.checkpoints ?? {}) });
      try { sessionStorage.setItem(CUT_KEY, JSON.stringify(e)); } catch (error) { console.warn("[G3B1][P1] CUT no preservado en sessionStorage", error); }
      location.replace("about:blank");                                // destrucción del cliente P1 (Q-4)
    });
    J.hookIds.push(["updateScene", id]);
    return rec({ type: "CUT_ARMED", tx });
  }

  function recoverCut() {                                              // tras volver a /game en la misma pestaña
    let raw = null;
    try { raw = sessionStorage.getItem(CUT_KEY); } catch (error) { raw = null; }
    const cut = raw ? JSON.parse(raw) : null;
    return rec({ type: cut ? "CUT_RECOVERED" : "CUT_NOT_RECOVERED", cut, verdictHint: cut ? null : "BLOCKED" });
  }

  globalThis.G3B1J = Object.freeze({
    VERSION, begin, loadAdapter, captureIntent, sendDrop, resendIntent, cutOnReceipt, recoverCut,
    export() {
      const out = JSON.stringify({ v: VERSION, kind: "S-P1", exportedAt: new Date().toISOString(), cim: J.cim,
        intents: [...J.intents].map(([tx, c]) => ({ tx, ...c })), log: J.log }, null, 2);
      rec({ type: "EXPORT", entries: J.log.length });
      return out;
    },
    restore() {
      let identityOk = true;
      if (J.emit) {
        if (J.emit.ownBefore) game.socket.emit = J.emit.original; else delete game.socket.emit;
        identityOk = game.socket.emit === J.emit.original;
      }
      if (J.listener) game.socket.off("system.mtrol", J.listener);
      const listenerRemoved = !game.socket.listeners?.("system.mtrol")?.includes?.(J.listener);
      for (const [name, id] of J.hookIds) Hooks.off(name, id);
      const allOk = identityOk && listenerRemoved;
      rec({ type: "RESTORE", identityOk, listenerRemoved, allOk, action: allOk ? null : "RECARGAR P1" });
      return allOk;
    }
  });
  console.info("[G3B1][P1] S-P1 cargado (sin instalar).", VERSION);
})();
```

## 3. Uso por caso

Común: `begin` → `await loadAdapter({sceneId})` (CIM correlacionado; si lanza, BLOCKED) → `await captureIntent({tx, itemUuid, x, y})` y copiar `INTENT_CAPTURED` al acta **antes** de enviar.

| Caso | Secuencia en P1 |
|---|---|
| X1 | Común con `T` → `sendDrop({tx: T, …, label: "x1-a"}); sendDrop({tx: T, …, label: "x1-b"})` en la **misma** línea de consola (mismo tick) |
| X2 / F12-b | Común con `T` → `sendDrop({tx: T, x, y})` → esperar el resultado (drop completo) → `copy(G3B1J.export())` → **recargar P1** → reinstalar → `begin` → `loadAdapter` → `await resendIntent({tx: T, intent, payloadDigest})` con `intent` y `payloadDigest` **literales** del `INTENT_CAPTURED` del acta. Requiere §4.9 |
| X3 | `begin` → `loadAdapter` → `captureIntent` de `T1` y de `T2` → `sendDrop({tx: T1, …}); sendDrop({tx: T2, …})` en la misma línea; variante con P2 por la UI sin instrumentar (solo `T1` en P1). GM-A usa el modo X3 de S-PRIM |
| F12-a | Común con `T` → `sendDrop({tx: T, x, y})`; el Primary retiene la primera respuesta; esperar el reintento real del adaptador a los 30 s (`socket-requests.js:5`, `ground-drop-adapter.js:52–55`) |
| F12-c | Tras un F12-b exitoso con `T`: `await resendIntent({tx: T, intent, payloadDigest, position: {x: x + gridSize, y}})` (posición válida distinta; nada más cambia). Requiere §4.9 |
| F14 | Común con `T` → `cutOnReceipt({sceneId, tx: T})` → `sendDrop({tx: T, x, y})`. Tras el corte: guardar el log de consola preservado, volver a `/game` en la misma pestaña, reinstalar, `begin`, `recoverCut()` (`CUT_RECOVERED` exigido), `loadAdapter` y `await resendIntent({tx: T, intent, payloadDigest})`. Requiere §4.9 para el replay |

Antes de cerrar el caso: `copy(G3B1J.export())` y `G3B1J.restore()` (debe devolver `true`; si no, recargar P1).
