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
      reviews: {},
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

export class TradeRuntimeRepository {
  constructor({ logger = null, maxRetries = 2 } = {}) {
    this.logger = logger;
    this.maxRetries = Math.max(0, Math.trunc(Number(maxRetries) || 0));
    this.fallback = createDefaultTradeRuntime();
    this.queue = Promise.resolve();
    this.transitionGuards = new Set();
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

  // R4 (P1-H5-06): condición de dominio vigente hasta la escritura efectiva.
  // `guard(current, next)` es síncrona, corre en toda escritura (también las del
  // ledger, que comparte repositorio) y lanza para impedirla. Devuelve la baja.
  holdTransitionGuard(guard) {
    this.transitionGuards.add(guard);
    return () => this.transitionGuards.delete(guard);
  }

  // TRADE-AUTH-01: con `writeGuard`/`authority` la escritura cruza
  // `persistAtBoundary`. Desde la lectura hasta `game.settings.set` todo es
  // síncrono: ningún `await` separa la comprobación de revisión, la guarda y la
  // escritura efectiva. Sin scope es el contrato ordinario previo.
  async write(_target, nextRuntime, { expectedRevision, writeGuard = null, authority = null } = {}) {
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
    for (const guard of this.transitionGuards) guard(current, next);
    const payload = clone(next);
    return persistAtBoundary({ writeGuard, authority }, "tradeRuntime:settings.set", async () => {
      if (globalThis.game?.settings?.set) {
        await game.settings.set("mtrol", TRADE_RUNTIME_SETTING, payload);
      }
      this.fallback = clone(next);
      return normalizeTradeRuntime(next);
    });
  }

  async mutate(_target, mutator, { maxRetries = this.maxRetries, writeGuard = null, authority = null } = {}) {
    // The original caller receives the rejection; this catch only releases the
    // serialization queue so a later, independent operation is not poisoned.
    const operation = this.queue.catch(() => undefined).then(async () => {
      let lastConflict = null;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        const current = await this.ensure();
        const draft = clone(current);
        const value = await mutator(draft, { revision: current.revision, attempt });
        try {
          const runtime = await this.write(this.target, draft, { expectedRevision: current.revision, writeGuard, authority });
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
export const tradeReceiptScope = createReceiptScope(
  tradeRuntimeRepository,
  tradeRuntimeRepository.target,
  "trade-runtime"
);

// TRADE-AUTH-01: receipts de una operación Trade ligados a su AuthorityScope.
// Toda escritura cruza la frontera, incluida la marca G0 del
// TransactionCoordinator y los receipts de CommandRegistry, que no reciben
// opciones. Conserva id y target: misma identidad de receipts y de colas.
export function bindTradeReceiptScope(receiptScope, authority) {
  if (!(authority instanceof AuthorityScope)) return receiptScope;
  const { repository, target, id } = receiptScope;
  return createReceiptScope({
    read: (...args) => repository.read(...args),
    ensure: (...args) => repository.ensure(...args),
    mutate: (writeTarget, mutator, options = {}) =>
      repository.mutate(writeTarget, mutator, { ...options, authority })
  }, target, id);
}

import { AuthorityScope } from "../runtime/authority-boundary.js";
import { persistAtBoundary } from "../runtime/persistence-boundary.js";
import { createReceiptScope } from "../runtime/receipt-store.js";
import { SharedReservationLedger } from "../runtime/shared-reservation-ledger.js";
import { logger } from "../utils/logger.js";
