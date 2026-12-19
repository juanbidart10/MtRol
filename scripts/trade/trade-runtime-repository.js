export const TRADE_RUNTIME_SCHEMA_VERSION = 1;
export const TRADE_RUNTIME_SETTING = "tradeRuntime";

function clone(value) {
  if (globalThis.foundry?.utils?.deepClone) return foundry.utils.deepClone(value);
  return value === undefined ? undefined : structuredClone(value);
}

export function createDefaultTradeRuntime() {
  return {
    schemaVersion: TRADE_RUNTIME_SCHEMA_VERSION,
    revision: 0,
    sessions: {},
    operationReceipts: {},
    receipts: {},
    // Canonical shared inventory reservation ledger. Trade projects this data.
    reservations: {},
    reservationMutations: {},
    resourceCapacityQuarantines: {},
    authority: {
      gmUserId: null,
      epoch: null,
      updatedAt: null
    },
    recovery: {
      lastRunAt: null,
      lastResult: null,
      requiredTradeIds: [],
      notifiedTradeIds: []
    }
  };
}

export function normalizeTradeRuntime(value) {
  const source = value && typeof value === "object" ? clone(value) : {};
  if (source.schemaVersion !== undefined && Number(source.schemaVersion) !== TRADE_RUNTIME_SCHEMA_VERSION) {
    throw new Error(`Schema runtime Trade no soportado: ${source.schemaVersion}`);
  }
  const base = createDefaultTradeRuntime();
  return {
    ...base,
    ...source,
    schemaVersion: TRADE_RUNTIME_SCHEMA_VERSION,
    revision: Math.max(0, Math.trunc(Number(source.revision ?? 0))),
    sessions: source.sessions && typeof source.sessions === "object" ? source.sessions : {},
    operationReceipts: source.operationReceipts && typeof source.operationReceipts === "object"
      ? source.operationReceipts
      : {},
    receipts: source.receipts && typeof source.receipts === "object" ? source.receipts : {},
    reservations: source.reservations && typeof source.reservations === "object" ? source.reservations : {},
    reservationMutations: source.reservationMutations && typeof source.reservationMutations === "object" ? source.reservationMutations : {},
    resourceCapacityQuarantines: source.resourceCapacityQuarantines && typeof source.resourceCapacityQuarantines === "object" ? source.resourceCapacityQuarantines : {},
    authority: { ...base.authority, ...(source.authority ?? {}) },
    recovery: { ...base.recovery, ...(source.recovery ?? {}) }
  };
}

export function registerTradeRuntimeSetting() {
  if (!globalThis.game?.settings?.register) return false;
  game.settings.register("mtrol", TRADE_RUNTIME_SETTING, {
    name: "MTROL Trade Runtime",
    scope: "world",
    config: false,
    type: Object,
    default: createDefaultTradeRuntime()
  });
  return true;
}

// LEDGER-AUTH-01 R3.1 (Q-C4): inventario cerrado de escritores Trade directos
// que todavía persisten `tradeRuntime` sin AuthorityScope ni writeGuard
// (riesgo residual H5, opción B pendiente tras #21). Cualquier otra escritura
// sin scope se rechaza antes de persistir con AUTHORITY_CONTEXT_REQUIRED.
// Inventario: docs/architecture/ledger-auth-legacy-writers.md. No es permiso
// para rutas nuevas ni para mutaciones autoritativas del ledger.
export const LEGACY_UNSCOPED_TRADE_WRITERS = Object.freeze([
  "trade.session.persistRuntime",
  "trade.recovery.marker",
  "trade.tc.receipts"
]);

function hasWriteScope({ writeGuard = null, authority = null } = {}) {
  return typeof writeGuard === "function" || authority instanceof AuthorityScope;
}

export function assertTradeRuntimeWriteAllowed(options = {}, { isolatedTestDouble = false } = {}) {
  if (hasWriteScope(options)) return true;
  const legacyId = options?.legacyUnscopedWriter ?? null;
  if (legacyId === null || legacyId === undefined) {
    // Sólo un repositorio aislado de test construido explícitamente con
    // `isolatedTestDouble` (true) conserva el contrato sin contexto. La
    // instancia de producción nunca lo declara (guardrail R3.1).
    if (isolatedTestDouble === true) return true;
    throw new AuthorityBoundaryError(
      "Escritura de tradeRuntime sin AuthorityScope ni escritor legado inventariado.",
      "AUTHORITY_CONTEXT_REQUIRED"
    );
  }
  if (!LEGACY_UNSCOPED_TRADE_WRITERS.includes(String(legacyId))) {
    throw new AuthorityBoundaryError(
      `Escritor legado no inventariado: ${String(legacyId)}.`,
      "LEGACY_WRITER_NOT_INVENTORIED"
    );
  }
  return true;
}

export class TradeRuntimeRepository {
  constructor({ logger = null, maxRetries = 2, isolatedTestDouble = false } = {}) {
    this.isolatedTestDouble = isolatedTestDouble === true;
    this.logger = logger;
    this.maxRetries = Math.max(0, Math.trunc(Number(maxRetries) || 0));
    this.fallback = createDefaultTradeRuntime();
    this.queue = Promise.resolve();
    this.target = Object.freeze({ id: "trade-runtime", uuid: "World.mtrol.tradeRuntime" });
  }

  read() {
    if (typeof globalThis.game?.settings?.get !== "function") {
      return normalizeTradeRuntime(this.fallback);
    }
    try {
      const stored = game.settings.get("mtrol", TRADE_RUNTIME_SETTING);
      return normalizeTradeRuntime(stored ?? this.fallback);
    } catch (error) {
      this.logger?.error?.("TRADE", "trade runtime read failed", {
        command: "trade.runtime.read",
        status: "failed",
        reasonCode: "TRADE_RUNTIME_READ_FAILED",
        error
      });
      throw error;
    }
  }

  async ensure() {
    return this.read();
  }

  // LEDGER-AUTH-01 (opción A): con `writeGuard`/`authority` la escritura cruza
  // `persistAtBoundary("tradeRuntime:settings.set")`. Desde la lectura hasta
  // `game.settings.set` todo es síncrono: ningún `await` separa la comprobación
  // de revisión, la revalidación de autoridad y la escritura efectiva. Sin
  // scope es el contrato ordinario previo. Sin CAS ni fencing servidor.
  async write(_target, nextRuntime, { expectedRevision, writeGuard = null, authority = null, legacyUnscopedWriter = null } = {}) {
    assertTradeRuntimeWriteAllowed({ writeGuard, authority, legacyUnscopedWriter }, this);
    const current = this.read();
    const expected = expectedRevision ?? Number(nextRuntime?.revision ?? current.revision);
    if (current.revision !== expected) {
      const error = new Error(
        `Conflicto de revision Trade: esperada ${expected}, actual ${current.revision}.`
      );
      error.name = "TradeRuntimeRevisionConflictError";
      error.expectedRevision = expected;
      error.actualRevision = current.revision;
      throw error;
    }
    const next = normalizeTradeRuntime(nextRuntime);
    next.revision = current.revision + 1;
    const payload = clone(next);
    return persistAtBoundary({ writeGuard, authority }, "tradeRuntime:settings.set", async () => {
      if (globalThis.game?.settings?.set) {
        await game.settings.set("mtrol", TRADE_RUNTIME_SETTING, payload);
      }
      this.fallback = clone(next);
      return normalizeTradeRuntime(next);
    });
  }

  async mutate(_target, mutator, { maxRetries = this.maxRetries, writeGuard = null, authority = null, legacyUnscopedWriter = null } = {}) {
    // R3.1: el rechazo por falta de scope ocurre antes de encolar y de ejecutar
    // el mutator (cero efectos, cero escrituras).
    assertTradeRuntimeWriteAllowed({ writeGuard, authority, legacyUnscopedWriter }, this);
    // The original caller receives the rejection; this catch only releases the
    // serialization queue so a later, independent operation is not poisoned.
    const operation = this.queue.catch(() => undefined).then(async () => {
      let lastConflict = null;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        const current = await this.ensure();
        const draft = clone(current);
        const value = await mutator(draft, { revision: current.revision, attempt });
        try {
          const runtime = await this.write(this.target, draft, { expectedRevision: current.revision, writeGuard, authority, legacyUnscopedWriter });
          return { runtime, value, attempts: attempt + 1 };
        } catch (error) {
          if (error.name !== "TradeRuntimeRevisionConflictError") throw error;
          lastConflict = error;
          this.logger?.warn?.("TRADE", "trade runtime revision conflict", {
            expectedRevision: error.expectedRevision,
            actualRevision: error.actualRevision,
            attempt: attempt + 1
          });
        }
      }
      throw lastConflict;
    });
    this.queue = operation;
    return operation;
  }

  resetForTests() {
    this.fallback = createDefaultTradeRuntime();
    this.queue = Promise.resolve();
  }
}

export const tradeRuntimeRepository = new TradeRuntimeRepository({ logger });
export const sharedReservationLedger = new SharedReservationLedger({ repository: tradeRuntimeRepository });
// R3.1: los receipts del TC Trade sin writeGuard/authority son el escritor
// legado inventariado "trade.tc-receipts". Con scope, la llamada pasa intacta
// y cruza la frontera; sin scope, se marca explícitamente (nunca implícito).
export function createLegacyUnscopedTradeRepository(repository, legacyUnscopedWriter) {
  if (!LEGACY_UNSCOPED_TRADE_WRITERS.includes(String(legacyUnscopedWriter))) {
    throw new AuthorityBoundaryError(
      `Escritor legado no inventariado: ${String(legacyUnscopedWriter)}.`,
      "LEGACY_WRITER_NOT_INVENTORIED"
    );
  }
  const mark = (options = {}) => hasWriteScope(options ?? {})
    ? options
    : { ...(options ?? {}), legacyUnscopedWriter };
  return Object.freeze({
    get target() { return repository.target; },
    legacyUnscopedWriter,
    read: (...args) => repository.read(...args),
    ensure: (...args) => repository.ensure(...args),
    write: (target, next, options) => repository.write(target, next, mark(options)),
    mutate: (target, mutator, options) => repository.mutate(target, mutator, mark(options))
  });
}

export const tradeReceiptScope = createReceiptScope(
  createLegacyUnscopedTradeRepository(tradeRuntimeRepository, "trade.tc.receipts"),
  tradeRuntimeRepository.target,
  "trade-runtime"
);
import { AuthorityBoundaryError } from "../core/authority-service.js";
import { AuthorityScope } from "../runtime/authority-boundary.js";
import { persistAtBoundary } from "../runtime/persistence-boundary.js";
import { createReceiptScope } from "../runtime/receipt-store.js";
import { SharedReservationLedger } from "../runtime/shared-reservation-ledger.js";
import { logger } from "../utils/logger.js";
