import { isAuthorityLoss } from "./transaction-coordinator.js";
import { logger as centralLogger } from "../utils/logger.js";

// W3-INFRA R3 (wave3-turn-consume-api.md, «Extensión de recovery R3»): pasos de
// recovery de dominio registrados fuera de ready.js. Cada paso está aislado: un
// error de dominio se registra y el pase continúa; la pérdida de autoridad
// (resultado `authorityLost`, error de autoridad o `holds()` falso) lo corta.
// Sin autoridad del pase (cliente no Primary) no se ejecuta ningún paso.
export function createRecoveryExtensionRegistry({ logger = null } = {}) {
  const steps = new Map();

  function register(name, run) {
    const key = typeof name === "string" ? name.trim() : "";
    if (!key) throw new TypeError("El paso de recovery requiere un nombre no vacío.");
    if (typeof run !== "function") throw new TypeError(`El paso de recovery "${key}" requiere una función.`);
    if (steps.has(key)) throw new TypeError(`El paso de recovery "${key}" ya está registrado.`);
    steps.set(key, run);
    return key;
  }

  function list() {
    return [...steps.keys()];
  }

  function clear() {
    steps.clear();
  }

  async function run(authority, { reason = null } = {}) {
    const completed = [];
    const failed = [];
    if (!authority) return { completed, failed, skipped: true, authorityLost: false };
    for (const [step, execute] of [...steps]) {
      if (typeof authority.holds === "function" && !authority.holds()) {
        return { completed, failed, skipped: false, authorityLost: true };
      }
      try {
        const result = await execute(authority, { reason });
        if (result?.authorityLost) return { completed, failed, skipped: false, authorityLost: true };
        completed.push(step);
      } catch (error) {
        if (isAuthorityLoss(error)) return { completed, failed, skipped: false, authorityLost: true };
        const reasonCode = error?.reasonCode ?? "RECOVERY_STEP_FAILED";
        failed.push({ step, reasonCode });
        logger?.error?.("RECOVERY", "recovery extension step failed", {
          step, reason, reasonCode, error: error?.message ?? String(error)
        });
      }
    }
    return { completed, failed, skipped: false, authorityLost: false };
  }

  return { register, list, run, clear };
}

const defaultRegistry = createRecoveryExtensionRegistry({ logger: centralLogger });

export function registerRecoveryStep(name, run) {
  return defaultRegistry.register(name, run);
}

export function listRecoverySteps() {
  return defaultRegistry.list();
}

export function runRecoveryExtensions(authority, options = {}) {
  return defaultRegistry.run(authority, options);
}

// Sólo tests: deja el registro por defecto vacío.
export function clearRecoverySteps() {
  defaultRegistry.clear();
}
