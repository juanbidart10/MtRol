# S-P1 — Observación y envíos del emisor (P1)

Procedimiento: `docs/runtime/g3b1-runtime-certification.md` (G3B1-CERT-01). Versión de snippets: `g3b1-snippets/1`.
**Estado: pendiente de revisión específica de Codex. No ejecutar** hasta QA específica favorable + GO runtime.

Cliente autorizado: **P1, solo en X1–X3, F12 y F14** (DEC-R2-03; R2.2 §6.1). **P2 no se instrumenta**: en X3 participa solo por la UI. P3 no se instrumenta.

## 1. Qué hace

| Función | Qué hace | Referencia del código [H] @ `adc9d5c` |
|---|---|---|
| Observador de `socket.emit` | Envoltura de **paso transparente síncrono** sobre `game.socket.emit` de P1: registra `action`, `requestId`, `transactionId`, `targetGMId` y la posición del payload. No altera argumentos ni retorno | `scripts/core/socket-requests.js:68–76` |
| Observador de respuestas | Listener pasivo `game.socket.on("system.mtrol")` que registra las `mtrolSocketResponse` dirigidas a P1 | `scripts/core/socket-requests.js:80–101`, `:111–119` |
| Control de identidad de módulo (CIM) | Importa `socket-requests.js` por su URL y envía `mtrolGroundInspect` (comando solo GM, sin receipt ni efectos). Si la respuesta llega a **esta** instancia (no `SOCKET_TIMEOUT`), la instancia importada es la cargada por el sistema | `scripts/runtime/ground-commands.js:119–130`, `:455–459`, `:873–878`; `scripts/runtime/command-registry.js:83–86` (valida antes de cualquier efecto) |
| Envío por la ruta real del adaptador | `createGroundDropCanvasHandler({transactionIdFactory: () => tx})` del módulo real, invocado con `canvas` y `{type: "Item", uuid, x, y}`; incluye el reintento real ante `SOCKET_TIMEOUT` con el mismo tx | `scripts/ground/ground-drop-adapter.js:30–62` |
| Corte de P1 (F14) | Hook pasivo `updateScene`: cuando el receipt del tx aparece **no terminal** en la Scene, P1 navega a `about:blank` (destrucción del cliente = cierre de la pestaña) | receipts en `scripts/ground/ground-receipt-scope.js:65–70` |

**Identidad de P1 preservada:** todos los envíos salen del socket de P1 con `requestingUserId: game.user.id` (`socket-requests.js:73`); el Primary autentica el emisor (`scripts/core/sockets.js:130`). No se fabrica ningún payload fuera de `buildGroundDropIntent` (`ground-drop-adapter.js:30–39`).

**Precondición de DevTools:** en P1, la consola de DevTools abierta con **"Preserve log"** activado, para conservar los registros `[G3B1][P1]` a través del corte o del reload. Exportar con `copy(G3B1J.export())` antes de cualquier reload planificado.

## 2. Código

```js
// G3B1-CERT-01 · S-P1 · Observación y envíos del emisor (P1) · g3b1-snippets/1
// Revisión específica de Codex obligatoria antes de cualquier ejecución.
(() => {
  "use strict";
  const VERSION = "g3b1-snippets/1";
  if (globalThis.G3B1J) throw new Error("G3B1J ya existe en esta pestaña.");
  if (game.user?.isGM) throw new Error("S-P1 sólo se instala en P1.");
  const J = { runId: null, caseId: null, seq: 0, log: [], emit: null, listener: null, hookIds: [], mods: null, cim: null };
  const copy = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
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
          tx: data.transactionId ?? null, targetGMId: data.targetGMId ?? null,
          sourceItemUuid: data.payload?.sourceItemUuid ?? null, position: data.payload?.position ?? null });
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

  async function loadAdapter({ sceneId }) {
    const base = location.origin;
    const sr = await import(new URL("/systems/mtrol/scripts/core/socket-requests.js", base).href);
    const t0 = Date.now();
    const r = await sr.requestPrimaryGM("mtrolGroundInspect", { sceneId, groundId: "ground:g3b1cim:0000000000000000" },
      { timeoutMs: 5000, notifyOnTimeout: false });
    const ok = r?.ok === false && r?.reasonCode !== sr.SOCKET_TIMEOUT_REASON_CODE;
    J.cim = { ok, reasonCode: r?.reasonCode ?? null, ms: Date.now() - t0 };
    rec({ type: "CIM", ...J.cim, verdictHint: ok ? null : "BLOCKED_MODULE_IDENTITY" });
    if (!ok) throw new Error("CIM falló: no se usa el adaptador importado.");
    const adapter = await import(new URL("/systems/mtrol/scripts/ground/ground-drop-adapter.js", base).href);
    J.mods = { adapter };
    return J.cim;
  }

  function sendDrop({ tx, itemUuid, x, y, label = "send" }) {
    if (!J.cim?.ok || !J.mods) throw new Error("Ejecutar loadAdapter (CIM) antes de enviar.");
    const handler = J.mods.adapter.createGroundDropCanvasHandler({ transactionIdFactory: () => tx });
    const data = { type: "Item", uuid: itemUuid, x, y };
    const claimed = handler(canvas, data);
    return rec({ type: "SEND", label, tx, itemUuid, x, y, claimed: claimed === false,
      verdictHint: claimed === false ? null : "BLOCKED_NOT_CLAIMED" });
  }

  function cutOnReceipt({ sceneId, tx }) {
    const id = Hooks.on("updateScene", scene => {
      if (scene.id !== sceneId) return;
      const r = Object.values(scene.getFlag("mtrol", "groundCommandReceipts")?.receipts ?? {}).find(x => x?.transactionId === tx);
      if (!r || r.status === "completed" || r.status === "failed") return;
      Hooks.off("updateScene", id);
      rec({ type: "CUT", tx, observedStatus: r.status, checkpoints: Object.keys(r.checkpoints ?? {}) });
      location.replace("about:blank");                                // destrucción del cliente P1
    });
    J.hookIds.push(["updateScene", id]);
    return rec({ type: "CUT_ARMED", tx });
  }

  globalThis.G3B1J = Object.freeze({
    VERSION, begin, loadAdapter, sendDrop, cutOnReceipt,
    export() {
      const out = JSON.stringify({ v: VERSION, kind: "S-P1", exportedAt: new Date().toISOString(), cim: J.cim, log: J.log }, null, 2);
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

| Caso | Secuencia en P1 |
|---|---|
| X1 | `begin` → `await loadAdapter({sceneId})` → `sendDrop({tx: T, …, label: "x1-a"}); sendDrop({tx: T, …, label: "x1-b"})` en la **misma** línea de consola (mismo tick) |
| X2 / F12-b | `begin` → `loadAdapter` → `sendDrop({tx: T, x, y})` → esperar el resultado → `copy(G3B1J.export())` → **recargar P1** → reinstalar → `begin` → `loadAdapter` → `sendDrop({tx: T, x, y})` (mismo payload) |
| X3 | `begin` → `loadAdapter` → `sendDrop({tx: T1, …}); sendDrop({tx: T2, …})` en la misma línea; variante con P2 por la UI sin instrumentar |
| F12-a | `begin` → `loadAdapter` → `sendDrop({tx: T, x, y})`; el Primary retiene la primera respuesta; esperar el reintento real a los 30 s (`socket-requests.js:5`, `ground-drop-adapter.js:52–55`) |
| F12-c | Tras un F12-b exitoso con `T`: `sendDrop({tx: T, x: x + gridSize, y})` (posición válida distinta) |
| F14 | `begin` → `loadAdapter` → `cutOnReceipt({sceneId, tx: T})` → `sendDrop({tx: T, x, y})`. Tras el corte: volver a `/game`, reinstalar, `begin`, `loadAdapter` y `sendDrop({tx: T, x, y})` con el mismo payload |

Antes de cerrar el caso: `copy(G3B1J.export())` y `G3B1J.restore()` (debe devolver `true`; si no, recargar P1).
