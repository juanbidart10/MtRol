import { hasConsolidatedOpposition } from "../actions/action-lifecycle-evidence.js";
import {
  getOpenResponseAttempt,
  hasExternalCost,
  markResponseReview,
  reopenForLateEvidence,
  RESPONSE_ACTIVATION_COMMAND
} from "../actions/response-attempt.js";
import { ensureDamageExecutionRegistry } from "../actions/damage-execution.js";
import { getReceiptFromRuntime } from "./receipt-store.js";
import { AuthorityBoundaryError } from "../core/authority-service.js";
import { isAuthorityLoss } from "./transaction-coordinator.js";
import { AuthorityScope, resolveAuthorityScope } from "./authority-boundary.js";

/**
 * R5 — contrato de autoridad del recovery. `assertAuthority` (dinámico) lanza
 * AuthorityBoundaryError cuando la autoridad del pase caducó; se invoca antes de
 * cada operación y, vía `writeGuard`, dentro de la cola del repositorio justo
 * antes de cada escritura efectiva. Sin él, `isPrimaryGM` (booleano) conserva el
 * contrato previo para invocaciones directas.
 */
const GUARD = Symbol("mtrol.recoveryAuthorityGuard");

// R7: el pase de recovery crea UN AuthorityScope (`{ authority }`) y lo
// propaga a cada paso; `guard.scope` es ese scope (o uno derivado del guard en
// las formas R5/R6) y viaja hasta la frontera efectiva de cada escritura.
function authorityGuard({ isPrimaryGM = false, assertAuthority = null, authority = null } = {}) {
  if (assertAuthority?.[GUARD]) return assertAuthority; // guard ya construido
  const guard = buildAuthorityGuard({ isPrimaryGM, assertAuthority, authority });
  guard[GUARD] = true;
  // El modo booleano (`isPrimaryGM`, invocaciones directas R3) no fabrica un
  // scope: los dominios conservan su propio contexto de escritura.
  guard.scope = authority instanceof AuthorityScope
    ? authority
    : guard.dynamic ? resolveAuthorityScope({ assertAuthority: guard }) : null;
  return guard;
}

// Opciones de escritura (cola del repositorio) y de propagación a dominios.
const guardedWrites = guard => ({ writeGuard: guard, ...(guard.scope ? { authority: guard.scope } : {}) });
const propagated = guard => ({ assertAuthority: guard, ...(guard.scope ? { authority: guard.scope } : {}) });

function buildAuthorityGuard({ isPrimaryGM, assertAuthority, authority }) {
  if (authority instanceof AuthorityScope) {
    return Object.assign(() => { authority.assert(); return true; }, { dynamic: true });
  }
  if (typeof assertAuthority === "function") {
    return Object.assign(() => { assertAuthority(); return true; }, { dynamic: true });
  }
  return () => {
    if (isPrimaryGM !== true) throw new AuthorityBoundaryError("Sólo el Primary GM ejecuta recovery.", "NOT_PRIMARY_GM");
    return true;
  };
}

function authorityHolds(guard) {
  try { return guard() === true; } catch { return false; }
}

// Con autoridad dinámica, un fallo de dominio con la autoridad ya caducada se
// trata como pérdida de autoridad (detener, sin recovery-required); con
// autoridad vigente, es dominio. El modo booleano conserva el reporte R3.
function rethrowIfAuthorityLost(error, guard) {
  if (!guard.dynamic) return;
  if (isAuthorityLoss(error)) throw error;
  if (!authorityHolds(guard)) guard();
}

function clone(value) {
  if (globalThis.foundry?.utils?.deepClone) return foundry.utils.deepClone(value);
  return value === undefined ? undefined : structuredClone(value);
}

export class RecoveryCoordinator {
  constructor({ repository, receiptStore, actorRepository = null, actorReceiptStore = null, logger = null } = {}) {
    if (!repository || !receiptStore) {
      throw new Error("RecoveryCoordinator requiere repository y receiptStore.");
    }
    this.repository = repository;
    this.receiptStore = receiptStore;
    this.actorRepository = actorRepository;
    this.actorReceiptStore = actorReceiptStore;
    this.logger = logger;
    this.hydrateCache = null;
    this.recoverPresentation = null;
    this.isTransactionInFlight = () => false;
    // R3: reconciliadores de dominio para receipts de Actor (command exacto).
    this.actorReconcilers = new Map();
  }

  registerActorReconciler(command, reconcile) {
    const key = String(command ?? "").trim();
    if (!key || typeof reconcile !== "function") {
      throw new TypeError("El reconciliador de Actor requiere command y función.");
    }
    this.actorReconcilers.set(key, reconcile);
    return this;
  }

  hasActorReconciler(command) {
    return this.actorReconcilers.has(String(command ?? ""));
  }

  async recoverRegisteredActorReceipts(actor, { assertAuthority = null, isPrimaryGM = true, authority = null } = {}) {
    const guard = authorityGuard({ assertAuthority, isPrimaryGM, authority });
    // Discovery de receipts no terminales con reconciliador registrado. El
    // dominio valida autoridad antes de cada escritura y respeta lo terminal;
    // aquí solo se descubren y se reportan. Nunca se re-aplica un efecto.
    const completedIds = [];
    const requiredIds = [];
    const deferredIds = [];
    if (!this.actorReconcilers.size) return { completedIds, requiredIds, deferredIds };
    const runtime = this.actorReceiptStore.repository.read(actor);
    for (const receipt of Object.values(runtime?.receipts ?? {})) {
      const reconcile = this.actorReconcilers.get(String(receipt?.command ?? ""));
      if (!reconcile || receipt.status === "completed" || (receipt.status === "failed" &&
          ["no-effects", "rolled-back"].includes(receipt.failureSafety))) continue;
      guard(); // R5: no se inicia otra reconciliación sin autoridad vigente.
      try {
        const result = await reconcile(actor, receipt.transactionId, propagated(guard));
        (result?.deferred ? deferredIds : completedIds).push(receipt.transactionId);
      } catch (error) {
        rethrowIfAuthorityLost(error, guard);
        requiredIds.push(receipt.transactionId);
        this.logger?.warn?.("RECOVERY", "Actor domain transaction requires review", {
          actorUuid: actor?.uuid ?? null,
          command: receipt.command,
          transactionId: receipt.transactionId,
          reasonCode: error?.reasonCode ?? "RECOVERY_REQUIRED",
          error: error?.message ?? String(error)
        });
      }
    }
    return { completedIds, requiredIds, deferredIds };
  }

  async recoverTransactionReceipts(target, store, { assertAuthority = null, isPrimaryGM = true, authority = null } = {}) {
    const guard = authorityGuard({ assertAuthority, isPrimaryGM, authority });
    const guarded = guardedWrites(guard);
    const runtime = store.repository.read(target);
    if (!runtime) return { completedIds: [], requiredIds: [] };
    const completedIds = [];
    const requiredIds = [];
    for (const receipt of Object.values(runtime.receipts ?? {})) {
      // R10: `movement.*` queda fuera: su dueño es recoverMovementTransactions
      // (re-ejecución idempotente por transactionId vía TransactionCoordinator,
      // que se une a la operación viva en curso). Marcarlo aquí degradaba un
      // movimiento VIVO (esperando POSITION_SYNC) a recovery-required huérfano.
      if (!/^(?:(?:damage|resource|consumable|state|orb)\.|opposition\.(?:activation|response-activation)$)/.test(String(receipt?.command ?? ""))) continue;
      if (receipt.command === RESPONSE_ACTIVATION_COMMAND &&
          this.isTransactionInFlight(target, receipt.transactionId)) continue;
      if (receipt.status === "applied" && receipt.result) {
        guard();
        await store.complete(target, receipt.transactionId, receipt.result, guarded);
        completedIds.push(receipt.transactionId);
      } else if (["processing", "prepared", "applying"].includes(receipt.status)) {
        guard();
        await store.transition(target, receipt.transactionId, "recovery-required", {
          recoveryReason: "authority-restarted-during-transaction"
        }, guarded);
        requiredIds.push(receipt.transactionId);
      } else if (receipt.status === "recovery-required") {
        requiredIds.push(receipt.transactionId);
      } else if (receipt.status !== "completed" && !(receipt.status === "failed" &&
          ["no-effects", "rolled-back"].includes(receipt.failureSafety))) {
        // Report legacy/unknown evidence without rewriting or inventing it.
        requiredIds.push(receipt.transactionId);
      }
    }
    return { completedIds, requiredIds };
  }

  async recoverActorTransactions(actors = [], { isPrimaryGM = false, assertAuthority = null, authority = null, notify = null } = {}) {
    const guard = authorityGuard({ isPrimaryGM, assertAuthority, authority });
    if (!this.actorReceiptStore || !authorityHolds(guard)) {
      return { recovered: false, completedIds: [], requiredIds: [] };
    }
    const completedIds = [];
    const requiredIds = [];
    const deferredIds = [];
    const options = propagated(guard);
    for (const actor of Array.from(actors?.values?.() ?? actors ?? [])) {
      let recovered;
      let domain;
      try {
        recovered = await this.recoverTransactionReceipts(actor, this.actorReceiptStore, options);
        domain = await this.recoverRegisteredActorReceipts(actor, options);
      } catch (error) {
        if (!isAuthorityLoss(error)) throw error;
        // R5: se detienen nuevas mutaciones; lo pendiente queda para el Primary siguiente.
        this.logger?.warn?.("RECOVERY", "Actor recovery stopped: authority expired", {
          actorUuid: actor?.uuid ?? null, reasonCode: error.reasonCode
        });
        return { recovered: false, authorityLost: true, completedIds, requiredIds, deferredIds };
      }
      completedIds.push(...recovered.completedIds, ...domain.completedIds);
      requiredIds.push(...recovered.requiredIds, ...domain.requiredIds);
      deferredIds.push(...domain.deferredIds);
      const actorRequired = recovered.requiredIds.length + domain.requiredIds.length;
      if (actorRequired) this.logger?.warn?.("RECOVERY", "Actor transactions require review", {
        actorUuid: actor.uuid, count: actorRequired
      });
    }
    if (requiredIds.length) notify?.(`MTROL | ${requiredIds.length} transacción(es) de Actor requieren revisión del GM.`);
    return { recovered: true, completedIds, requiredIds, deferredIds };
  }

  async recoverGroundTransactions(scenes = [], {
    isPrimaryGM = false,
    assertAuthority = null,
    authority = null,
    commands = null,
    readRuntime,
    recoverTransaction,
    notify = null
  } = {}) {
    const guard = authorityGuard({ isPrimaryGM, assertAuthority, authority });
    if (!authorityHolds(guard)) return { recovered: false, completedIds: [], requiredIds: [] };
    if (typeof readRuntime !== "function" || typeof recoverTransaction !== "function") {
      throw new TypeError("Ground recovery requiere lectura de Scene y reconciliador transaccional.");
    }
    // W3-INFRA R3: comandos recuperables por opción; sin ella, sólo ground.drop.
    const recoverable = new Set(Array.isArray(commands) ? commands.map(String) : ["ground.drop"]);
    const completedIds = [];
    const requiredIds = [];
    for (const scene of Array.from(scenes?.values?.() ?? scenes ?? [])) {
      const runtime = readRuntime(scene);
      for (const receipt of Object.values(runtime?.receipts ?? {})) {
        if (!recoverable.has(receipt?.command) || receipt.status === "completed" ||
            (receipt.status === "failed" && ["no-effects", "rolled-back"].includes(receipt.failureSafety))) {
          continue;
        }
        try {
          guard(); // R5: autoridad vigente antes de cada reconciliación Ground.
          // R7: el scope del pase llega hasta la frontera de cada escritura Ground.
          await recoverTransaction(scene.id, receipt.transactionId, propagated(guard));
          completedIds.push(receipt.transactionId);
        } catch (error) {
          if (guard.dynamic && (isAuthorityLoss(error) || !authorityHolds(guard))) {
            this.logger?.warn?.("RECOVERY", "Ground recovery stopped: authority expired", {
              sceneId: scene.id, transactionId: receipt.transactionId
            });
            return { recovered: false, authorityLost: true, completedIds, requiredIds };
          }
          requiredIds.push(receipt.transactionId);
          this.logger?.warn?.("RECOVERY", "Ground transaction requires review", {
            sceneId: scene.id,
            transactionId: receipt.transactionId,
            reasonCode: error?.reasonCode ?? "RECOVERY_REQUIRED",
            error: error?.message ?? String(error)
          });
        }
      }
    }
    if (requiredIds.length) {
      notify?.(`MTROL | ${requiredIds.length} transacción(es) Ground requieren revisión del GM.`);
    }
    return { recovered: true, completedIds, requiredIds };
  }

  // FG-H12: `isTransactionInFlight(target, transactionId)` evita revisar una
  // respuesta que este mismo cliente todavía ejecuta.
  trackInFlight(isTransactionInFlight) {
    this.isTransactionInFlight = isTransactionInFlight;
    return this;
  }

  configure({ hydrateCache = null, recoverPresentation = null } = {}) {
    this.hydrateCache = hydrateCache;
    this.recoverPresentation = recoverPresentation;
    return this;
  }

  async recover(combatOrId, {
    authorityUserId = null,
    isPrimaryGM = false,
    assertAuthority = null,
    authority = null,
    notify = null
  } = {}) {
    const combat = this.repository.resolveCombat(combatOrId);
    if (!combat) return { recovered: false, reason: "no-combat", runtime: null };
    const guard = authorityGuard({ isPrimaryGM, assertAuthority, authority });

    if (!authorityHolds(guard)) {
      const runtime = this.repository.read(combat);
      if (!runtime) {
        return { recovered: false, authoritative: false, reason: "no-runtime", runtime: null };
      }
      await this.hydrateCache?.(runtime, combat);
      return { recovered: true, authoritative: false, runtime };
    }

    try {
      return await this.recoverAuthoritative(combat, {
        authorityUserId: authorityUserId ?? guard.scope?.context?.authorityUserId ?? null, guard, notify
      });
    } catch (error) {
      if (!isAuthorityLoss(error)) throw error;
      // R5: sin escrituras nuevas tras caducar la autoridad (ni recovery-required
      // ni notificaciones persistentes); el Primary siguiente reconcilia.
      this.logger?.warn?.("RECOVERY", "combat recovery stopped: authority expired", {
        combatId: combat.id, reasonCode: error.reasonCode
      });
      return { recovered: false, authoritative: false, authorityLost: true, runtime: this.repository.read(combat) };
    }
  }

  async recoverAuthoritative(combat, { authorityUserId, guard, notify }) {
    const guarded = guardedWrites(guard);
    guard();
    let runtime = await this.repository.ensure(combat, guarded);

    const transactionRecovery = await this.recoverTransactionReceipts(combat, this.receiptStore, propagated(guard));
    if (transactionRecovery.requiredIds.length) notify?.(
      `MTROL | ${transactionRecovery.requiredIds.length} transacción(es) de combate requieren revisión del GM.`
    );

    const recoveredIds = new Set();
    const requiredIds = new Set();
    const waitingIds = new Set();
    const otherRuntimes = Array.from(globalThis.game?.combats?.values?.() ?? [])
      .filter(other => other !== combat).map(other => this.repository.read(other));
    const mutation = await this.repository.mutate(combat, draft => {
      ensureDamageExecutionRegistry(draft);
      for (const [id, pendingAction] of Object.entries(draft.pendingActions)) {
        if (!pendingAction || typeof pendingAction !== "object") continue;
        // FG-H12: una respuesta interrumpida sólo se clasifica. Ninguna se
        // libera por falta de evidencia: el escritor anterior puede seguir vivo.
        const response = getOpenResponseAttempt(pendingAction, draft);
        if (response && this.isTransactionInFlight(combat, response.attemptId)) continue;
        const responseOptions = {
          currentUserId: globalThis.game?.user?.id ?? null,
          externalCost: Boolean(response) && hasExternalCost(pendingAction, draft, otherRuntimes),
          ...(hasConsolidatedOpposition(pendingAction, draft) ? {} : { reason: "activation-not-consolidated" })
        };
        if (reopenForLateEvidence(pendingAction, draft, responseOptions) ||
            markResponseReview(pendingAction, draft, responseOptions)) {
          requiredIds.add(id);
          continue;
        }
        if (["waiting-defense", "resolving"].includes(pendingAction.status) ||
            (pendingAction.status === "resolved" && pendingAction.damage?.available === true)) {
          if (!hasConsolidatedOpposition(pendingAction, draft)) {
            pendingAction.status = "recovery-required";
            pendingAction.recoveryReason = "activation-not-consolidated";
            pendingAction.updatedAt = Date.now();
            requiredIds.add(id);
            continue;
          }
        }

        const processingReceipts = Object.values(draft.receipts).filter(receipt =>
          receipt?.pendingActionId === id && receipt.status === "processing"
        );
        if (pendingAction.status === "waiting-defense") {
          const createReceipt = processingReceipts.find(receipt =>
            receipt.command === "opposition.create"
          );
          const ambiguousReceipt = processingReceipts.find(receipt =>
            receipt.command !== "opposition.create"
          );
          if (ambiguousReceipt) {
            pendingAction.status = "recovery-required";
            pendingAction.recoveryReason = `command-interrupted:${ambiguousReceipt.command}`;
            pendingAction.updatedAt = Date.now();
            requiredIds.add(id);
            continue;
          }
          if (createReceipt) {
            createReceipt.status = "completed";
            createReceipt.updatedAt = Date.now();
            createReceipt.completedAt = createReceipt.updatedAt;
            createReceipt.result = { pendingAction: clone(pendingAction) };
            recoveredIds.add(id);
          }
          waitingIds.add(id);
          continue;
        }
        if (pendingAction.status === "recovery-required") {
          requiredIds.add(id);
          continue;
        }
        if (["resolved", "cancelled"].includes(pendingAction.status)) {
          const interrupted = Object.values(draft.receipts).find(receipt =>
            receipt?.pendingActionId === id &&
            ["processing", "failed"].includes(receipt.status) &&
            // Un rechazo previo a efectos no deja nada que revisar.
            !(receipt.command === RESPONSE_ACTIVATION_COMMAND && receipt.failureSafety === "no-effects")
          ) ?? null;
          if (interrupted) {
            pendingAction.previousStatus = pendingAction.status;
            pendingAction.status = "recovery-required";
            pendingAction.recoveryReason = `terminal-command-interrupted:${interrupted.command}`;
            pendingAction.updatedAt = Date.now();
            requiredIds.add(id);
          }
          continue;
        }
        if (pendingAction.status !== "resolving") continue;

        const transactionId = pendingAction.resolutionTransactionId ?? null;
        const receipt = getReceiptFromRuntime(draft, transactionId);
        const receiptAction = receipt?.result?.pendingAction ?? null;

        if (receipt?.status === "completed" && receiptAction?.status === "resolved") {
          draft.pendingActions[id] = clone(receiptAction);
          recoveredIds.add(id);
          continue;
        }

        pendingAction.status = "recovery-required";
        pendingAction.recoveryReason = receipt?.status === "processing"
          ? "resolution-receipt-processing"
          : "resolution-state-ambiguous";
        pendingAction.updatedAt = Date.now();
        requiredIds.add(id);
      }

      draft.authority.lastAuthorityUserId = authorityUserId;
      draft.authority.lastAuthorityAt = Date.now();
      draft.recovery.lastRunAt = Date.now();
      draft.recovery.lastResult = requiredIds.size > 0
        ? "recovery-required"
        : "recovered";
      draft.recovery.requiredPendingActionIds = Array.from(requiredIds);
    }, guarded);
    runtime = mutation.runtime;

    await this.hydrateCache?.(runtime, combat);
    for (const pendingAction of Object.values(runtime.pendingActions)) {
      this.logger?.debug?.("RECOVERY", "opposition metadata restored", {
        combatId: combat.id,
        pendingActionId: pendingAction?.id ?? null,
        actionDomain: pendingAction?.actionDomain ?? null,
        allowedResponses: pendingAction?.allowedResponses ?? [],
        selectedCapability: pendingAction?.responseDeclaration?.selectedCapability ?? null,
        responseDomain: pendingAction?.responseDeclaration?.responseDomain ?? null,
        transactionId: pendingAction?.responseDeclaration?.transactionId ?? null
      });
      guard(); // R5: la presentación persiste ChatMessages; nunca sin autoridad.
      try {
        // R6 (contrato cruzado con PR #5): la presentación revalida con la
        // autoridad del pase antes de cada escritura interna.
        // R7: además `{ authority }` (AuthorityScope del pase) para la frontera.
        await this.recoverPresentation?.(pendingAction, combat, propagated(guard));
      } catch (error) {
        rethrowIfAuthorityLost(error, guard);
        this.logger?.warn?.("RECOVERY", "presentation recovery failed", {
          combatId: combat.id,
          pendingActionId: pendingAction?.id ?? null,
          error: error.message
        });
      }
    }

    const alreadyNotified = new Set(runtime.recovery.notifiedPendingActionIds ?? []);
    const toNotify = Array.from(requiredIds).filter(id => !alreadyNotified.has(id));
    if (toNotify.length > 0) {
      guard();
      notify?.(
        `MTROL | ${toNotify.length} oposicion(es) requieren revision manual del GM para evitar efectos duplicados.`
      );
      const notified = await this.repository.mutate(combat, draft => {
        const ids = new Set(draft.recovery.notifiedPendingActionIds ?? []);
        toNotify.forEach(id => ids.add(id));
        draft.recovery.notifiedPendingActionIds = Array.from(ids);
      }, guarded);
      runtime = notified.runtime;
      await this.hydrateCache?.(runtime, combat);
    }

    this.logger?.info?.("RECOVERY", "combat runtime recovered", {
      combatId: combat.id,
      authorityUserId,
      waiting: waitingIds.size,
      recovered: recoveredIds.size,
      recoveryRequired: requiredIds.size
    });

    return {
      recovered: true,
      authoritative: true,
      runtime,
      waitingIds: Array.from(waitingIds),
      recoveredIds: Array.from(recoveredIds),
      requiredIds: Array.from(requiredIds)
    };
  }
}
