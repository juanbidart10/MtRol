import { hasConsolidatedOpposition } from "../actions/action-lifecycle-evidence.js";
import { getReceiptFromRuntime } from "./receipt-store.js";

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

  async recoverRegisteredActorReceipts(actor) {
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
      try {
        const result = await reconcile(actor, receipt.transactionId);
        (result?.deferred ? deferredIds : completedIds).push(receipt.transactionId);
      } catch (error) {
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

  async recoverTransactionReceipts(target, store) {
    const runtime = store.repository.read(target);
    if (!runtime) return { completedIds: [], requiredIds: [] };
    const completedIds = [];
    const requiredIds = [];
    for (const receipt of Object.values(runtime.receipts ?? {})) {
      if (!/^(?:(?:damage|resource|consumable|movement|state|orb)\.|opposition\.(?:activation|response-activation)$)/.test(String(receipt?.command ?? ""))) continue;
      if (receipt.status === "applied" && receipt.result) {
        await store.complete(target, receipt.transactionId, receipt.result);
        completedIds.push(receipt.transactionId);
      } else if (["processing", "prepared", "applying"].includes(receipt.status)) {
        await store.transition(target, receipt.transactionId, "recovery-required", {
          recoveryReason: "authority-restarted-during-transaction"
        });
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

  async recoverActorTransactions(actors = [], { isPrimaryGM = false, notify = null } = {}) {
    if (!isPrimaryGM || !this.actorReceiptStore) {
      return { recovered: false, completedIds: [], requiredIds: [] };
    }
    const completedIds = [];
    const requiredIds = [];
    const deferredIds = [];
    for (const actor of Array.from(actors?.values?.() ?? actors ?? [])) {
      const recovered = await this.recoverTransactionReceipts(actor, this.actorReceiptStore);
      const domain = await this.recoverRegisteredActorReceipts(actor);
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
    readRuntime,
    recoverTransaction,
    notify = null
  } = {}) {
    if (!isPrimaryGM) return { recovered: false, completedIds: [], requiredIds: [] };
    if (typeof readRuntime !== "function" || typeof recoverTransaction !== "function") {
      throw new TypeError("Ground recovery requiere lectura de Scene y reconciliador transaccional.");
    }
    const completedIds = [];
    const requiredIds = [];
    for (const scene of Array.from(scenes?.values?.() ?? scenes ?? [])) {
      const runtime = readRuntime(scene);
      for (const receipt of Object.values(runtime?.receipts ?? {})) {
        if (receipt?.command !== "ground.drop" || receipt.status === "completed" ||
            (receipt.status === "failed" && ["no-effects", "rolled-back"].includes(receipt.failureSafety))) {
          continue;
        }
        try {
          await recoverTransaction(scene.id, receipt.transactionId);
          completedIds.push(receipt.transactionId);
        } catch (error) {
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

  configure({ hydrateCache = null, recoverPresentation = null } = {}) {
    this.hydrateCache = hydrateCache;
    this.recoverPresentation = recoverPresentation;
    return this;
  }

  async recover(combatOrId, {
    authorityUserId = null,
    isPrimaryGM = false,
    notify = null
  } = {}) {
    const combat = this.repository.resolveCombat(combatOrId);
    if (!combat) return { recovered: false, reason: "no-combat", runtime: null };

    if (!isPrimaryGM) {
      const runtime = this.repository.read(combat);
      if (!runtime) {
        return { recovered: false, authoritative: false, reason: "no-runtime", runtime: null };
      }
      await this.hydrateCache?.(runtime, combat);
      return { recovered: true, authoritative: false, runtime };
    }

    let runtime = await this.repository.ensure(combat);

    const transactionRecovery = await this.recoverTransactionReceipts(combat, this.receiptStore);
    if (transactionRecovery.requiredIds.length) notify?.(
      `MTROL | ${transactionRecovery.requiredIds.length} transacción(es) de combate requieren revisión del GM.`
    );

    const recoveredIds = new Set();
    const requiredIds = new Set();
    const waitingIds = new Set();
    const mutation = await this.repository.mutate(combat, draft => {
      for (const [id, pendingAction] of Object.entries(draft.pendingActions)) {
        if (!pendingAction || typeof pendingAction !== "object") continue;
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
            ["processing", "failed"].includes(receipt.status)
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
    });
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
      try {
        await this.recoverPresentation?.(pendingAction, combat);
      } catch (error) {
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
      notify?.(
        `MTROL | ${toNotify.length} oposicion(es) requieren revision manual del GM para evitar efectos duplicados.`
      );
      const notified = await this.repository.mutate(combat, draft => {
        const ids = new Set(draft.recovery.notifiedPendingActionIds ?? []);
        toNotify.forEach(id => ids.add(id));
        draft.recovery.notifiedPendingActionIds = Array.from(ids);
      });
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
