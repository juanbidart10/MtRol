// R7 — Fault injection de autoridad reutilizable (tests).
// Simula un relevo de Primary real (se activa un GM de id menor, el contexto
// firmado caduca) en un punto asincrónico elegido, y registra cada escritura
// iniciada en una frontera autoritativa, antes o después del relevo.
import { setAuthorityWriteProbe } from "../../scripts/runtime/authority-boundary.js";

export function createAuthorityFaultInjector({ users, lowerGMId = "a-gm" } = {}) {
  const log = [];
  let relayed = false;
  const lower = () => users.get(lowerGMId);
  const injector = {
    log,
    get relayed() { return relayed; },
    relay() { if (!relayed) { relayed = true; lower().active = true; log.push({ label: "<relay>", phase: "relay" }); } },
    restore() { relayed = false; lower().active = false; },
    // Devuelve un hook para inyectar en un await: relevo en la n-ésima llamada que cumpla `when`.
    at(when = () => true, nth = 1) {
      let seen = 0;
      return (...args) => { if (when(...args) && ++seen === nth) injector.relay(); };
    },
    install() {
      const previous = setAuthorityWriteProbe(event => log.push({ ...event, afterRelay: relayed }));
      return () => setAuthorityWriteProbe(previous);
    },
    startedAfterRelay() { return log.filter(entry => entry.phase === "start" && entry.afterRelay && entry.origin !== "exception"); },
    startedBeforeRelay() { return log.filter(entry => entry.phase === "start" && !entry.afterRelay); },
    rejected() { return log.filter(entry => entry.phase === "rejected"); },
    reset() { log.length = 0; injector.restore(); }
  };
  return injector;
}
