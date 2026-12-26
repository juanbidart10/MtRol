const monitors = new Map();
let historyApp = null;
let recoveryApp = null;
let registered = false;
const TERMINAL = new Set(["COMPLETED", "CANCELLED", "INVALID"]);
let tradeApi = null;

export function configureTradeGMRuntimeApi(api) {
  if (!api || typeof api.getGMMonitorView !== "function" || typeof api.getAuditHistory !== "function") {
    throw new TypeError("Trade GM Runtime requiere la API canónica de Trade.");
  }
  tradeApi = api;
}

function api() {
  if (!tradeApi) throw new Error("Trade GM Runtime no fue configurado durante setup.");
  return tradeApi;
}

export function getOpenTradeGMMonitor(sessionId) {
  return monitors.get(String(sessionId ?? "")) ?? null;
}

export function countOpenTradeGMMonitors() {
  return monitors.size;
}

export async function openTradeGMMonitor(sessionId) {
  if (!game.user?.isGM) throw new Error("La supervisión de comercio es exclusiva para GM.");
  const id = String(sessionId ?? "").trim();
  if (!id) return null;
  const existing = monitors.get(id);
  if (existing) {
    existing.render?.();
    existing.bringToTop?.();
    return existing;
  }
  const { MtrolTradeGMMonitorApp } = await import("../ui/trade-gm-monitor-app.js");
  const app = new MtrolTradeGMMonitorApp(id, { api: api(), onClosed: () => monitors.delete(id) });
  monitors.set(id, app);
  app.render({ force: true });
  return app;
}

export async function openTradeAuditHistory() {
  if (!game.user?.isGM) throw new Error("El historial de comercio es exclusivo para GM.");
  if (historyApp) {
    historyApp.render?.();
    historyApp.bringToTop?.();
    return historyApp;
  }
  const { MtrolTradeAuditHistoryApp } = await import("../ui/trade-audit-history-app.js");
  historyApp = new MtrolTradeAuditHistoryApp({ api: api(), onClosed: () => { historyApp = null; } });
  historyApp.render({ force: true });
  return historyApp;
}

/** TRADE-GM-RECOVERY-01: "Comercios en revisión", opcionalmente en uno puntual. */
export async function openTradeRecovery(sessionId = null) {
  if (!game.user?.isGM) throw new Error("La revisión de comercios es exclusiva para GM.");
  if (recoveryApp) {
    if (sessionId) recoveryApp.select(sessionId);
    else recoveryApp.render?.();
    recoveryApp.bringToFront?.();
    return recoveryApp;
  }
  const { MtrolTradeRecoveryApp } = await import("../ui/trade-recovery-app.js");
  recoveryApp = new MtrolTradeRecoveryApp({ api: api(), sessionId, onClosed: () => { recoveryApp = null; } });
  recoveryApp.render({ force: true });
  return recoveryApp;
}

/** Entrada del menú de configuración del sistema, restringida a GM. */
export function registerTradeRecoveryMenu() {
  const ApplicationV2 = globalThis.foundry?.applications?.api?.ApplicationV2;
  if (!ApplicationV2 || typeof game.settings?.registerMenu !== "function") return false;
  game.settings.registerMenu("mtrol", "tradeRecovery", {
    name: "Comercios en revisión",
    label: "Abrir comercios en revisión",
    hint: "Comercios retenidos porque no se pudo comprobar cómo terminaron.",
    icon: "fas fa-scale-balanced",
    restricted: true,
    type: class MtrolTradeRecoveryMenu extends ApplicationV2 {
      async render() {
        await openTradeRecovery();
        return this;
      }
    }
  });
  return true;
}

export function registerTradeGMRuntimeHooks() {
  if (registered) return;
  registered = true;
  Hooks.on("mtrolTradeSessionUpdated", (session, reason) => {
    if (!game.user?.isGM) return;
    Hooks.callAll("mtrolTradeGMSessionUpdated", session, reason);
  });
  Hooks.on("mtrolTradeGMSessionUpdated", (session, reason) => {
    if (!game.user?.isGM || !session?.id) return;
    recoveryApp?.render?.();
    const monitor = monitors.get(session.id);
    if (TERMINAL.has(session.state)) {
      monitor?.setTerminalSnapshot?.(session);
      monitor?.render?.();
      ui.notifications?.info?.(`Comercio ${session.state}: ${session.participants?.participantA?.actorName ?? "A"} ↔ ${session.participants?.participantB?.actorName ?? "B"}`);
      return;
    }
    if (session.state === "REQUESTED") {
      ui.notifications?.info?.("Nueva solicitud de comercio P2P.");
      return;
    }
    if (session.state === "NEGOTIATING" && reason === "session-accepted") {
      // Foundry does not await hook return values: terminate this host-owned
      // Promise here so an import/render failure cannot become unhandled.
      void openTradeGMMonitor(session.id).catch(error => {
        logger.warn("TRADE_UI", "trade GM monitor open failed", {
          transactionId: session.transactionId ?? null,
          command: "trade.monitor.open",
          status: "failed",
          reasonCode: "TRADE_MONITOR_OPEN_FAILED",
          error
        });
      });
      return;
    }
    monitor?.render?.();
  });
  // Lo emite el Primary una sola vez por comercio, no en cada pase.
  Hooks.on("mtrolTradeReviewRequired", sessionIds => {
    if (!game.user?.isGM || !sessionIds?.length) return;
    ui.notifications?.warn?.(sessionIds.length === 1
      ? "Un comercio quedó en revisión. Abrilo desde Configuración › Comercios en revisión."
      : `${sessionIds.length} comercios quedaron en revisión. Abrilos desde Configuración › Comercios en revisión.`);
    recoveryApp?.render?.();
  });
  // Los demás GM ven el cambio cuando les llega la setting.
  Hooks.on("updateSetting", setting => {
    if (setting?.key === "mtrol.tradeRuntime") recoveryApp?.render?.();
  });
  Hooks.on("mtrolTradeAuditCreated", () => historyApp?.render?.());
}
import { logger } from "../utils/logger.js";
