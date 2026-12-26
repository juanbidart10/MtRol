# S-P1 — Observación y envíos del emisor (P1)

Procedimiento: `docs/runtime/g3b1-runtime-certification.md` (G3B1-CERT-01). Versión de snippets: `g3b1-snippets/3` (procedimiento v1.2).
**Estado: pendiente de revisión específica de Codex. No ejecutar** hasta QA específica favorable + GO runtime.

Cliente autorizado: **P1, solo en X1–X3, F12 y F14** (DEC-R2-03; R2.2 §6.1). **Nunca en F15-c** (Q-10). **P2 no se instrumenta**: en X3 participa solo por la UI. P3 no se instrumenta.

## 1. Qué hace

| Función | Qué hace | Referencia del código [H] @ `adc9d5c` |
|---|---|---|
| Vinculación de la corrida (v1.2) | `begin({runId, caseId, sceneId})` exige los tres IDs (no vacíos) y que P1 esté viendo esa Scene (`canvas.scene.id === sceneId`); fija además `userId = game.user.id`. Todo registro y todo export llevan `runId`, `caseId`, `sceneId` y `user` | — |
| Observador de `socket.emit` | Envoltura de **paso transparente síncrono** sobre `game.socket.emit` de P1: registra `action`, `requestId`, `transactionId`, `targetGMId` y el payload. No altera argumentos ni retorno | `scripts/core/socket-requests.js:68–76` |
| Observador de respuestas | Listener pasivo `game.socket.on("system.mtrol")` que registra las `mtrolSocketResponse` dirigidas a P1 | `scripts/core/socket-requests.js:80–101`, `:111–119` |
| Control de identidad de módulo (CIM, Q-3) | Exige `begin` previo. Importa `socket-requests.js` por su URL y envía `mtrolGroundInspect` (comando solo GM, sin receipt ni efectos). Acredita la identidad **solo** si: (a) hay exactamente un `SOCKET_OUT` `mtrolGroundInspect` con `requestId` R; (b) llega un `SOCKET_RESP` del mismo R con `ok: false` y `reasonCode === "GROUND_GM_REQUIRED"`; (c) la promesa de `requestPrimaryGM` resuelve con ese mismo `reasonCode`. Un `ok: false` sin emisión (sin GM, `socket-requests.js:30–40`) o con otro motivo **no** acredita. Luego constata la **instancia del adaptador** (`registerGroundDropAdapterHooks` con dobles inertes debe devolver `false` sin llamarlos) e importa `receipt-store.js` (función pura `createReceiptFingerprint`). Si algo falla, BLOCKED | `scripts/runtime/ground-commands.js:119–128`, `:455–459`; `scripts/core/sockets.js:62–84`; `scripts/ground/ground-drop-adapter.js:73–92` (`:81`); `scripts/core/hooks.js:69`; `scripts/runtime/receipt-store.js:33–39` |
| Captura vinculada del intent (B-P1-02, v1.2) | `captureIntent({tx, itemUuid, x, y})` **antes** de cualquier envío de `tx` (si ya hubo un `SOCKET_OUT` de `tx`, BLOCKED): `buildGroundDropIntent(canvas, data)` del adaptador real (pura). Produce la **captura vinculada** `{kind: "G3B1_INTENT_CAPTURE", v, runId, caseId, userId, sceneId, transactionId, intent, payloadDigest, capturedAt, bindingDigest}`. `payloadDigest = createReceiptFingerprint(intent)`: la **misma** función que usa el Primary para la huella del receipt del drop (`ground-commands.js:468`), por lo que debe coincidir con `receipt.fingerprint` del tx. `bindingDigest` = SHA-256 de la captura canónica sin ese campo. Registra `INTENT_CAPTURED {tx, capture}` para copiar al acta **antes** de enviar | `scripts/ground/ground-drop-adapter.js:30–39`; `scripts/runtime/ground-commands.js:466–468`; `scripts/runtime/receipt-store.js:33–39` |
| Envío por la ruta real del adaptador | `sendDrop({tx, itemUuid, x, y})`: **los cuatro argumentos son obligatorios** y deben coincidir con la captura (`itemUuid === intent.sourceItemUuid`, `x`, `y` = `intent.position`); si falta o difiere alguno, `SEND_REFUSED` (BLOCKED) sin emitir. Invoca `createGroundDropCanvasHandler({transactionIdFactory: () => tx})` del módulo real con `canvas` y `{type: "Item", uuid: itemUuid, x, y}` (incluye el reintento real ante `SOCKET_TIMEOUT` con el mismo tx). Registra `SEND` (`intentMatch`: payload emitido idéntico a la captura) y `SEND_DIGEST` (`emittedDigest` = huella del payload emitido, igual a `payloadDigest`) | `scripts/ground/ground-drop-adapter.js:41–62` |
| Reenvío autorizado con procedencia acreditada (§12.11.1, v1.2) | `resendIntent({tx, capture, origin[, position]})`: solo en F12-b, F12-c, X2 y F14. Antes de emitir verifica la **procedencia** (lista de comprobaciones en el código, `provenance`): captura íntegra (`bindingDigest`), mismo `runId`, mismo usuario (P1), misma Scene, mismo `tx`, caso de origen permitido, `payloadDigest` recalculado igual, y en el **export de origen** (`origin`, íntegro por `exportDigest`) la captura registrada **antes** del primer `SOCKET_OUT` del tx y un `SEND` + `SEND_DIGEST` del tx con el mismo `payloadDigest`. Cualquier falta o discrepancia → `RESEND_REFUSED` (`BLOCKED_REPLAY_PROVENANCE`) **sin emitir**. Variación de posición **solo** con `caseId === "F12-c"` (en cualquier otro caso `position` se rechaza y el payload enviado debe tener `payloadDigest` idéntico). Emite con la misma llamada que el adaptador: `requestPrimaryGM("mtrolGroundDrop", intent, {transactionId: tx, notifyOnTimeout: false})`; un reintento único ante `SOCKET_TIMEOUT`. Nunca recrea el Item. **Requiere autorización (§4.9); si no, F12-b/c, X2 y replay de F14 BLOCKED** | `scripts/ground/ground-drop-adapter.js:51–55`; `scripts/core/socket-requests.js:24–78`; `scripts/runtime/ground-commands.js:33–35` |
| Corte de P1 (F14) | Hook pasivo `updateScene`: cuando el receipt del tx aparece **no terminal** en la Scene, registra `CUT` y preserva en `sessionStorage` de la pestaña **el `CUT` y el cuerpo completo del registro de origen** (captura + `SEND`); luego navega a `about:blank`. Tras volver a `/game`: `begin` y `await recoverCut()` → `CUT_RECOVERED` con `originDigest` (verifica `runId`, `caseId` y usuario) | receipts en `scripts/ground/ground-receipt-scope.js:65–70` |

**Identidad de P1 preservada:** todos los envíos salen del socket de P1 con `requestingUserId: game.user.id` (`socket-requests.js:73`); el Primary autentica el emisor (`scripts/core/sockets.js:130`). No se fabrica ningún payload fuera de `buildGroundDropIntent` (`ground-drop-adapter.js:30–39`): el reenvío usa la captura vinculada (o, solo en F12-c, ese intent con **solo** la posición cambiada).

**Contrato real del envío** [H @ `93e1e41`]: `buildGroundDropIntent` devuelve exactamente `{sourceActorUuid, sourceItemUuid, sceneId, position: {x, y}}` (`scripts/ground/ground-drop-adapter.js:33–38`), resuelto desde `data = {type: "Item", uuid: <itemUuid>, x, y}` (`:14–24`, `:30–32`); el handler lo envía con `requestPrimary(GROUND_SOCKET_ACTION.DROP, intent, {transactionId, notifyOnTimeout: false})` (`:50–55`), y `requestPrimaryGM` emite `{action, requestId, transactionId, combatId, requestingUserId, targetGMId, payload}` (`scripts/core/socket-requests.js:24–29`, `:68–76`). Sin `itemUuid` el adaptador no construye intent (`:15`) y no emite: por eso `sendDrop` lo exige.

**Precondición de DevTools:** en P1, la consola de DevTools abierta con **"Preserve log"** activado. Exportar con `copy(await G3B1J.export())` antes de cualquier reload planificado: ese export es el **origen** que exige el reenvío.

## 2. Código

```js
// G3B1-CERT-01 · S-P1 · Observación y envíos del emisor (P1) · g3b1-snippets/3
// Revisión específica de Codex obligatoria antes de cualquier ejecución.
(() => {
  "use strict";
  const VERSION = "g3b1-snippets/3";
  if (globalThis.G3B1J) throw new Error("G3B1J ya existe en esta pestaña.");
  if (game.user?.isGM) throw new Error("S-P1 sólo se instala en P1.");
  const DROP_ACTION = "mtrolGroundDrop";                              // GROUND_SOCKET_ACTION.DROP (ground-commands.js:34)
  const DROP_FIELDS = ["position", "sceneId", "sourceActorUuid", "sourceItemUuid"];  // ground-drop-adapter.js:33–38
  const CAPTURE_KIND = "G3B1_INTENT_CAPTURE";
  // B-P1-02: caso con reenvío → caso de origen exigido de la captura. Ningún otro caso reenvía.
  const REPLAY_ORIGIN = Object.freeze({ "F12-b": "F12-b", "X2": "X2", "F14": "F14", "F12-c": "F12-b" });
  const POSITION_CASE = "F12-c";                                      // único caso con variación de posición
  const CUT_KEY = "G3B1J.CUT";
  const J = { runId: null, caseId: null, sceneId: null, userId: null, seq: 0, log: [], emit: null, listener: null,
    hookIds: [], mods: null, cim: null, captures: new Map(), recovered: null };
  const copy = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const stable = v => Array.isArray(v) ? v.map(stable)
    : (v && typeof v === "object") ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
  const canon = v => JSON.stringify(stable(v ?? null));
  const isId = v => typeof v === "string" && v.length > 0;
  const without = (o, k) => Object.fromEntries(Object.entries(o ?? {}).filter(([key]) => key !== k));
  async function digest(value) {                                       // idéntica a S-PRIM y S-READ
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canon(value)));
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
  }
  const fingerprint = v => J.mods.rs.createReceiptFingerprint(v);     // = huella del receipt (ground-commands.js:468)
  function rec(entry) {
    const e = Object.freeze(copy({ v: VERSION, user: game.user.id, runId: J.runId, caseId: J.caseId, sceneId: J.sceneId,
      seq: ++J.seq, at: new Date().toISOString(), ...entry }));
    J.log.push(e);
    console.info("[G3B1][P1]", JSON.stringify(e));
    return e;
  }
  function refuse(type, data) {
    rec({ type, ...data, verdictHint: data.verdictHint ?? "BLOCKED" });
    throw new Error(`${type}: ${JSON.stringify(data.failures ?? data.reason ?? data.verdictHint)}`);
  }

  function begin({ runId, caseId, sceneId }) {
    if (J.emit) throw new Error("begin ya ejecutado.");
    if (!isId(runId) || !isId(caseId) || !isId(sceneId)) throw new Error("begin exige runId, caseId y sceneId.");
    if (canvas?.scene?.id !== sceneId) throw new Error("P1 no está viendo la Scene de la corrida.");
    Object.assign(J, { runId, caseId, sceneId, userId: game.user.id });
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
    return rec({ type: "BEGIN", ownBefore, userId: J.userId });
  }

  // CIM (Q-3): denegación GROUND_GM_REQUIRED correlacionada con solicitud y respuesta reales + instancia del adaptador.
  async function loadAdapter() {
    if (!J.emit) throw new Error("Ejecutar begin antes de loadAdapter (el CIM exige el observador de socket).");
    const base = location.origin;
    const sr = await import(new URL("/systems/mtrol/scripts/core/socket-requests.js", base).href);
    const fromSeq = J.seq;
    const t0 = Date.now();
    const r = await sr.requestPrimaryGM("mtrolGroundInspect", { sceneId: J.sceneId, groundId: "ground:g3b1cim:0000000000000000" },
      { timeoutMs: 5000, notifyOnTimeout: false });
    const outs = J.log.filter(e => e.seq > fromSeq && e.type === "SOCKET_OUT" && e.action === "mtrolGroundInspect");
    const out = outs.length === 1 ? outs[0] : null;
    const resp = out ? J.log.find(e => e.seq > out.seq && e.type === "SOCKET_RESP" && e.requestId === out.requestId) : null;
    const correlated = !!out && !!resp && resp.ok === false && resp.reasonCode === "GROUND_GM_REQUIRED"
      && r?.ok === false && r?.reasonCode === "GROUND_GM_REQUIRED";
    // Instancia del adaptador: la instancia del sistema ya registró sus hooks (core/hooks.js:69); sin force,
    // registerGroundDropAdapterHooks devuelve false sin tocar Hooks (ground-drop-adapter.js:81). Una SEGUNDA
    // instancia llamaría al doble inerte y devolvería true.
    let adapter = null, rs = null, adapterSame = false, probeCalls = 0, adapterError = null;
    if (correlated) {
      try {
        adapter = await import(new URL("/systems/mtrol/scripts/ground/ground-drop-adapter.js", base).href);
        rs = await import(new URL("/systems/mtrol/scripts/runtime/receipt-store.js", base).href);   // pura, sin imports
        const probeHooks = { on: () => { probeCalls += 1; return 0; } };
        const probeGame = { modules: { get: () => null } };
        const res = adapter.registerGroundDropAdapterHooks({ Hooks: probeHooks, game: probeGame });
        adapterSame = res === false && probeCalls === 0 && typeof rs.createReceiptFingerprint === "function";
      } catch (error) { adapterError = String(error?.message ?? error); }
    }
    const ok = correlated && adapterSame;
    J.cim = { ok, correlated, requestId: out?.requestId ?? null, responseReasonCode: resp?.reasonCode ?? null,
      serviceReasonCode: r?.reasonCode ?? null, adapterSame, probeCalls, adapterError, ms: Date.now() - t0 };
    rec({ type: "CIM", ...J.cim, verdictHint: ok ? null : "BLOCKED_MODULE_IDENTITY" });
    if (!ok) throw new Error("CIM falló: no se usa el adaptador ni el servicio importados (caso BLOCKED).");
    J.mods = { sr, adapter, rs };
    return J.cim;
  }

  // B-P1-02: captura del intent real ANTES de cualquier envío del tx, vinculada a corrida, usuario, Scene, tx e intent.
  async function captureIntent({ tx, itemUuid, x, y }) {
    if (!J.cim?.ok || !J.mods) throw new Error("Ejecutar loadAdapter (CIM) antes de capturar.");
    if (!isId(tx) || !isId(itemUuid) || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error("captureIntent exige tx, itemUuid, x, y.");
    if (J.captures.has(tx)) throw new Error(`Intent ya capturado para ${tx}.`);
    if (J.log.some(e => e.type === "SOCKET_OUT" && e.tx === tx)) refuse("CAPTURE_REFUSED", { tx, reason: "CAPTURE_AFTER_SEND" });
    if (canvas?.scene?.id !== J.sceneId) refuse("CAPTURE_REFUSED", { tx, reason: "SCENE_MISMATCH" });
    const intent = J.mods.adapter.buildGroundDropIntent(canvas, { type: "Item", uuid: itemUuid, x, y });
    if (!intent) refuse("INTENT_UNAVAILABLE", { tx, itemUuid, reason: "buildGroundDropIntent devolvió null" });
    if (canon(Object.keys(intent).sort()) !== canon(DROP_FIELDS) || intent.sourceItemUuid !== itemUuid || intent.sceneId !== J.sceneId) {
      refuse("CAPTURE_REFUSED", { tx, reason: "INTENT_SHAPE" });
    }
    const frozen = copy(intent);
    const body = { kind: CAPTURE_KIND, v: VERSION, runId: J.runId, caseId: J.caseId, userId: J.userId, sceneId: J.sceneId,
      transactionId: tx, intent: frozen, payloadDigest: await fingerprint(frozen), capturedAt: new Date().toISOString() };
    const capture = Object.freeze({ ...body, bindingDigest: await digest(body) });
    J.captures.set(tx, capture);
    return rec({ type: "INTENT_CAPTURED", tx, capture, note: "copiar la captura al acta ANTES de enviar" });
  }

  function sendDrop({ tx, itemUuid, x, y, label = "send" } = {}) {
    if (!J.cim?.ok || !J.mods) throw new Error("Ejecutar loadAdapter (CIM) antes de enviar.");
    const cap = J.captures.get(tx) ?? null;
    if (!cap) throw new Error(`Sin INTENT_CAPTURED para ${tx}: capturar antes de enviar.`);
    // v1.2: itemUuid, x, y obligatorios e iguales a la captura (sin itemUuid el adaptador no emite, :15).
    const same = isId(itemUuid) && itemUuid === cap.intent.sourceItemUuid && x === cap.intent.position.x && y === cap.intent.position.y;
    if (!same || canvas?.scene?.id !== J.sceneId) {
      refuse("SEND_REFUSED", { tx, label, itemUuid: itemUuid ?? null, x: x ?? null, y: y ?? null, verdictHint: "BLOCKED_SEND_MISMATCH" });
    }
    const handler = J.mods.adapter.createGroundDropCanvasHandler({ transactionIdFactory: () => tx });
    const fromSeq = J.seq;
    const claimed = handler(canvas, { type: "Item", uuid: itemUuid, x, y });
    // requestPrimaryGM emite en el mismo tick (socket-requests.js:45–76): el SOCKET_OUT ya está registrado.
    const out = J.log.find(e => e.seq > fromSeq && e.type === "SOCKET_OUT" && e.action === DROP_ACTION && e.tx === tx) ?? null;
    const intentMatch = !!out && canon(out.payload) === canon(cap.intent);
    const e = rec({ type: "SEND", label, tx, itemUuid, x, y, claimed: claimed === false, requestId: out?.requestId ?? null,
      intentMatch, bindingDigest: cap.bindingDigest,
      verdictHint: claimed !== false ? "BLOCKED_NOT_CLAIMED" : (intentMatch ? null : "BLOCKED_INTENT_MISMATCH") });
    if (out) void fingerprint(out.payload).then(d => rec({ type: "SEND_DIGEST", tx, requestId: out.requestId, emittedDigest: d,
      payloadDigest: cap.payloadDigest, match: d === cap.payloadDigest, verdictHint: d === cap.payloadDigest ? null : "BLOCKED_INTENT_MISMATCH" }));
    return e;
  }

  // B-P1-02: procedencia del reenvío. Devuelve la lista de fallos (vacía = acreditada). Nada se presume.
  async function provenance({ tx, capture, origin, position }) {
    const f = [];
    const chk = (ok, code) => { if (!ok) f.push(code); };
    chk(capture?.kind === CAPTURE_KIND && capture?.v === VERSION, "CAPTURE_MISSING_OR_SHAPE");
    if (f.length) return f;
    chk((await digest(without(capture, "bindingDigest"))) === capture.bindingDigest, "CAPTURE_BINDING_DIGEST");
    chk(capture.runId === J.runId, "RUN_MISMATCH");
    chk(capture.userId === game.user.id && capture.userId === J.userId, "USER_MISMATCH");
    chk(capture.sceneId === J.sceneId && capture.intent?.sceneId === J.sceneId && canvas?.scene?.id === J.sceneId, "SCENE_MISMATCH");
    chk(capture.transactionId === tx, "TX_MISMATCH");
    chk(REPLAY_ORIGIN[J.caseId] !== undefined && capture.caseId === REPLAY_ORIGIN[J.caseId], "CASE_NOT_REPLAYABLE_OR_ORIGIN_MISMATCH");
    chk(canon(Object.keys(capture.intent ?? {}).sort()) === canon(DROP_FIELDS), "INTENT_FIELDS");
    chk((await fingerprint(capture.intent)) === capture.payloadDigest, "PAYLOAD_DIGEST");
    const local = J.captures.get(tx);
    chk(!local || local.bindingDigest === capture.bindingDigest, "LOCAL_CAPTURE_MISMATCH");
    chk(position == null || J.caseId === POSITION_CASE, "POSITION_OUTSIDE_F12C");
    chk(position != null || J.caseId !== POSITION_CASE, "F12C_WITHOUT_POSITION");
    // Export de origen: íntegro, misma corrida/caso/usuario/Scene, captura antes del primer envío y SEND con el mismo digest.
    const o = origin ?? null;
    chk(o?.kind === "S-P1" && o?.v === VERSION && o.runId === capture.runId && o.caseId === capture.caseId
      && o.userId === capture.userId && o.sceneId === capture.sceneId && Array.isArray(o.log), "ORIGIN_MISSING_OR_BINDING");
    if (!Array.isArray(o?.log)) return f;
    if (J.recovered && o === J.recovered.origin) chk((await digest(o)) === J.recovered.originDigest, "ORIGIN_DIGEST");
    else chk(isId(o.exportDigest) && (await digest(without(o, "exportDigest"))) === o.exportDigest, "ORIGIN_DIGEST");
    chk(o.log.every((e, i) => e?.seq === i + 1 && e.runId === o.runId && e.caseId === o.caseId && e.user === o.userId), "ORIGIN_SEQUENCE");
    const caps = o.log.filter(e => e.type === "INTENT_CAPTURED" && e.tx === tx);
    const capE = caps.length === 1 && canon(caps[0].capture) === canon(capture) ? caps[0] : null;
    chk(!!capE, "ORIGIN_CAPTURE");
    const firstOut = o.log.find(e => e.type === "SOCKET_OUT" && e.action === DROP_ACTION && e.tx === tx) ?? null;
    chk(!!capE && !!firstOut && capE.seq < firstOut.seq, "CAPTURE_NOT_BEFORE_FIRST_SEND");
    const send = capE ? o.log.find(e => e.type === "SEND" && e.tx === tx && e.seq > capE.seq && e.intentMatch === true
      && isId(e.requestId) && e.bindingDigest === capture.bindingDigest) ?? null : null;
    chk(!!send, "ORIGIN_SEND");
    const sd = send ? o.log.find(e => e.type === "SEND_DIGEST" && e.requestId === send.requestId) ?? null : null;
    chk(!!sd && sd.match === true && sd.emittedDigest === capture.payloadDigest, "ORIGIN_SEND_DIGEST");
    return f;
  }

  // Reenvío autorizado (§12.11.1): misma llamada que el adaptador (ground-drop-adapter.js:51–55) sobre el servicio
  // real requestPrimaryGM (socket-requests.js:24–78), con la captura vinculada y el mismo tx. Nunca recrea el Item.
  async function resendIntent({ tx, capture, origin = null, position = null, label = "resend" } = {}) {
    if (!J.cim?.ok || !J.mods) throw new Error("Ejecutar loadAdapter (CIM) antes de reenviar.");
    const src = origin ?? (J.caseId === "F14" ? J.recovered?.origin ?? null : null);
    const failures = await provenance({ tx, capture, origin: src, position });
    if (failures.length) refuse("RESEND_REFUSED", { tx, failures, verdictHint: "BLOCKED_REPLAY_PROVENANCE" });
    let payload = copy(capture.intent), changedKeys = [];
    if (position != null) {                                            // sólo F12-c: una posición válida distinta
      const px = Number(position.x), py = Number(position.y), d = canvas?.dimensions;
      const inside = Number.isFinite(px) && Number.isFinite(py) && !!d && px >= 0 && py >= 0 && px <= d.width && py <= d.height;
      if (!inside || (px === payload.position.x && py === payload.position.y)) refuse("RESEND_REFUSED", { tx, failures: ["POSITION_INVALID"] });
      payload = { ...payload, position: { x: px, y: py } };
      changedKeys = ["position"];
    }
    const sentDigest = await fingerprint(payload);
    const sameRest = canon(without(payload, "position")) === canon(without(capture.intent, "position"));
    const digestRule = changedKeys.length ? (sameRest && sentDigest !== capture.payloadDigest) : sentDigest === capture.payloadDigest;
    if (!digestRule) refuse("RESEND_REFUSED", { tx, failures: ["SENT_DIGEST_RULE"], sentDigest });
    const fromSeq = J.seq;
    const options = { transactionId: tx, notifyOnTimeout: false };
    const pending = J.mods.sr.requestPrimaryGM(DROP_ACTION, payload, options);
    const out = J.log.find(e => e.seq > fromSeq && e.type === "SOCKET_OUT" && e.action === DROP_ACTION && e.tx === tx) ?? null;
    rec({ type: "RESEND", label, tx, requestId: out?.requestId ?? null, payloadDigest: sentDigest, capturedDigest: capture.payloadDigest,
      bindingDigest: capture.bindingDigest, originExportDigest: src?.exportDigest ?? J.recovered?.originDigest ?? null,
      provenance: "PROVEN", changedKeys, emitted: !!out, verdictHint: out ? null : "BLOCKED_NOT_EMITTED" });
    let res = await pending;
    if (res?.reasonCode === J.mods.sr.SOCKET_TIMEOUT_REASON_CODE) {    // mismo reintento único que el adaptador
      rec({ type: "RESEND_TIMEOUT_RETRY", tx });
      res = await J.mods.sr.requestPrimaryGM(DROP_ACTION, payload, options);
    }
    return rec({ type: "RESEND_RESULT", label, tx, ok: res?.ok === true, reasonCode: res?.reasonCode ?? null,
      groundId: res?.result?.groundId ?? null });
  }

  function exportBody() {
    return copy({ v: VERSION, kind: "S-P1", runId: J.runId, caseId: J.caseId, userId: J.userId, sceneId: J.sceneId,
      exportedAt: new Date().toISOString(), cim: J.cim, captures: [...J.captures.values()],
      recovered: J.recovered ? { cut: J.recovered.cut, originDigest: J.recovered.originDigest, origin: J.recovered.origin } : null,
      log: J.log });
  }

  function cutOnReceipt({ tx }) {
    if (!J.captures.has(tx)) throw new Error(`Sin INTENT_CAPTURED para ${tx}: el replay de F14 lo necesita.`);
    const sceneId = J.sceneId;
    const id = Hooks.on("updateScene", scene => {
      if (scene.id !== sceneId) return;
      const r = Object.values(scene.getFlag("mtrol", "groundCommandReceipts")?.receipts ?? {}).find(x => x?.transactionId === tx);
      if (!r || r.status === "completed" || r.status === "failed") return;
      Hooks.off("updateScene", id);
      const e = rec({ type: "CUT", tx, observedStatus: r.status, checkpoints: Object.keys(r.checkpoints ?? {}) });
      // Síncrono antes de navegar: CUT + cuerpo del registro de origen (captura, SEND, SEND_DIGEST).
      try { sessionStorage.setItem(CUT_KEY, JSON.stringify({ cut: e, origin: exportBody() })); }
      catch (error) { console.warn("[G3B1][P1] CUT no preservado en sessionStorage", error); }
      location.replace("about:blank");                                // destrucción del cliente P1 (Q-4)
    });
    J.hookIds.push(["updateScene", id]);
    return rec({ type: "CUT_ARMED", tx });
  }

  async function recoverCut() {                                        // tras volver a /game, en la misma pestaña, después de begin
    if (!J.runId) throw new Error("Ejecutar begin antes de recoverCut.");
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(CUT_KEY) ?? "null"); } catch (error) { saved = null; }
    const cut = saved?.cut ?? null, origin = saved?.origin ?? null;
    const ok = !!cut && !!origin && cut.runId === J.runId && cut.caseId === J.caseId && cut.user === game.user.id
      && origin.runId === J.runId && origin.caseId === J.caseId && origin.userId === game.user.id;
    if (!ok) return rec({ type: "CUT_NOT_RECOVERED", cut, verdictHint: "BLOCKED" });
    const originDigest = await digest(origin);
    J.recovered = { cut, origin, originDigest };
    return rec({ type: "CUT_RECOVERED", cut, originDigest, originEntries: origin.log?.length ?? 0 });
  }

  globalThis.G3B1J = Object.freeze({
    VERSION, begin, loadAdapter, captureIntent, sendDrop, resendIntent, cutOnReceipt, recoverCut,
    async export() {
      const body = exportBody();
      const exportDigest = await digest(body);
      rec({ type: "EXPORT", entries: J.log.length, exportDigest });
      return JSON.stringify({ ...body, exportDigest }, null, 2);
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

Común: `G3B1J.begin({runId, caseId, sceneId})` → `await G3B1J.loadAdapter()` (CIM correlacionado; si lanza, BLOCKED) → `await G3B1J.captureIntent({tx: T, itemUuid, x, y})` y copiar **la captura completa** (`capture`, con `payloadDigest` y `bindingDigest`) al acta **antes** de enviar. `itemUuid` es el UUID del Item fuente (`Actor.<actorId>.Item.<itemId>`); `x`, `y` son coordenadas válidas de la Scene.

| Caso | Secuencia en P1 |
|---|---|
| X1 | Común con `T` → `sendDrop({tx: T, itemUuid, x, y, label: "x1-a"}); sendDrop({tx: T, itemUuid, x, y, label: "x1-b"})` en la **misma** línea de consola (mismo tick) |
| X2 / F12-b | Común con `T` → `sendDrop({tx: T, itemUuid, x, y})` → esperar el resultado (drop completo) → `copy(await G3B1J.export())` (**export de origen**, al acta) → **recargar P1** → reinstalar → `begin({runId, caseId, sceneId})` (mismos valores) → `loadAdapter()` → `await resendIntent({tx: T, capture, origin})` con `capture` = la captura **literal** del acta y `origin` = el export de origen **literal** (`JSON.parse` del texto copiado). Si falta o no coincide cualquiera de los dos, `RESEND_REFUSED` (BLOCKED). Requiere §4.9 |
| X3 | Común sin captura → `captureIntent` de `T1` y de `T2` (mismo `itemUuid`, misma posición) → `sendDrop({tx: T1, itemUuid, x, y}); sendDrop({tx: T2, itemUuid, x, y})` en la misma línea; variante con P2 por la UI sin instrumentar (solo `T1` en P1). GM-A usa el modo X3 de S-PRIM. Sin reenvío |
| F12-a | Común con `T` → `sendDrop({tx: T, itemUuid, x, y})`; el Primary retiene la primera respuesta; esperar el reintento real del adaptador a los 30 s (`socket-requests.js:5`, `ground-drop-adapter.js:52–55`). Sin reenvío |
| F12-c | Tras un F12-b con veredicto PASS con `T`: `copy(await G3B1J.export())` y `restore()` de la página de F12-b → recargar P1 → reinstalar → `begin({runId, caseId: "F12-c", sceneId})` → `loadAdapter()` → `await resendIntent({tx: T, capture, origin, position: {x: x + gridSize, y}})` con la captura y el export de origen **de F12-b** (la captura de origen de F12-c es la de F12-b). Solo cambia `position` a otra posición válida. Requiere §4.9 |
| F14 | Común con `T` → `cutOnReceipt({tx: T})` → `sendDrop({tx: T, itemUuid, x, y})`. Tras el corte: guardar el log de consola preservado, volver a `/game` en la misma pestaña, reinstalar, `begin({runId, caseId: "F14", sceneId})`, `await recoverCut()` (`CUT_RECOVERED` exigido, con `originDigest`), `loadAdapter()` y `await resendIntent({tx: T, capture})` (el origen es el recuperado de `sessionStorage`; también puede pasarse `origin` explícito). Requiere §4.9 para el replay |

Antes de cerrar el caso: `copy(await G3B1J.export())` y `G3B1J.restore()` (debe devolver `true`; si no, recargar P1).

**Códigos de bloqueo de S-P1 (v1.2):** `CAPTURE_REFUSED` (`CAPTURE_AFTER_SEND`, `SCENE_MISMATCH`, `INTENT_SHAPE`), `INTENT_UNAVAILABLE`, `SEND_REFUSED` (`BLOCKED_SEND_MISMATCH`), `SEND_DIGEST` con `match: false`, `RESEND_REFUSED` (`BLOCKED_REPLAY_PROVENANCE`, con `failures` ⊆ {`CAPTURE_MISSING_OR_SHAPE`, `CAPTURE_BINDING_DIGEST`, `RUN_MISMATCH`, `USER_MISMATCH`, `SCENE_MISMATCH`, `TX_MISMATCH`, `CASE_NOT_REPLAYABLE_OR_ORIGIN_MISMATCH`, `INTENT_FIELDS`, `PAYLOAD_DIGEST`, `LOCAL_CAPTURE_MISMATCH`, `POSITION_OUTSIDE_F12C`, `F12C_WITHOUT_POSITION`, `ORIGIN_MISSING_OR_BINDING`, `ORIGIN_DIGEST`, `ORIGIN_SEQUENCE`, `ORIGIN_CAPTURE`, `CAPTURE_NOT_BEFORE_FIRST_SEND`, `ORIGIN_SEND`, `ORIGIN_SEND_DIGEST`, `POSITION_INVALID`, `SENT_DIGEST_RULE`}), `CUT_NOT_RECOVERED`, `CIM` fallido.
