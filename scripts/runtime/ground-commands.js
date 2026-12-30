import { authorityService } from "../core/authority-service.js";
import { AuthorityScope, authoritativeWrite, resolveAuthorityScope } from "./authority-boundary.js";
import { createLevel1GroundPersistence } from "../ground/ground-repository.js";
import { createGroundReceiptScope } from "../ground/ground-receipt-scope.js";
import { GroundReconciliationService } from "../ground/ground-reconciliation-service.js";
import { GroundLifecycleService } from "../ground/ground-lifecycle-service.js";
import {
  GROUND_APPEARANCE_MODE,
  GROUND_LIFECYCLE,
  GROUND_VISIBILITY,
  createGroundId,
  validateGroundPublicProjection
} from "../ground/ground-schema.js";
import {
  analyzeItemQuantity,
  isItemActuallyEquipped,
  isMtrolObject,
  normalizeEquippedFlag
} from "../items/item-invariants.js";
import { createItemTransferSnapshot } from "../items/item-transfer-data.js";
import { sharedReservationLedger } from "../trade/trade-runtime-repository.js";
import { logger } from "../utils/logger.js";
import { createReceiptFingerprint } from "./receipt-store.js";
import { RESERVATION_STATES, reservationFingerprint } from "./shared-reservation-ledger.js";
import { commandRegistry, transactionCoordinator } from "./runtime-foundation.js";

export const GROUND_COMMAND = Object.freeze({
  DROP: "ground.drop",
  INSPECT: "ground.inspect",
  RECONCILE: "ground.reconcile"
});

export const GROUND_SOCKET_ACTION = Object.freeze({
  DROP: "mtrolGroundDrop",
  INSPECT: "mtrolGroundInspect",
  RECONCILE: "mtrolGroundReconcile"
});

const SOCKET_COMMANDS = Object.freeze({
  [GROUND_SOCKET_ACTION.DROP]: GROUND_COMMAND.DROP,
  [GROUND_SOCKET_ACTION.INSPECT]: GROUND_COMMAND.INSPECT,
  [GROUND_SOCKET_ACTION.RECONCILE]: GROUND_COMMAND.RECONCILE
});

const INSPECT_FIELDS = Object.freeze(["sceneId", "groundId"]);
const DROP_FIELDS = Object.freeze(["sourceActorUuid", "sourceItemUuid", "sceneId", "position"]);
const POSITION_FIELDS = Object.freeze(["x", "y"]);
const RECONCILE_FIELDS = Object.freeze(["sceneId", "groundId", "repairPlan"]);
const REPAIR_PLAN_FIELDS = Object.freeze([
  "sceneId", "groundId", "pairStatus", "authorityLifecycle", "issues", "publicRevision",
  "authorityRevision", "authorityFingerprint", "projection"
]);
const GROUND_RESERVATION_DOMAIN = "ground";

function clone(value) {
  if (globalThis.foundry?.utils?.deepClone) return foundry.utils.deepClone(value);
  return value === undefined ? undefined : structuredClone(value);
}

export class GroundCommandError extends Error {
  constructor(message, reasonCode = "GROUND_COMMAND_REJECTED", { cause = null } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "GroundCommandError";
    this.reasonCode = reasonCode;
  }
}

function rejectUnknown(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new GroundCommandError(`${label} debe ser un objeto.`, "GROUND_COMMAND_PAYLOAD_INVALID");
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new GroundCommandError(`${label}.${key} no está permitido.`, "GROUND_COMMAND_PAYLOAD_INVALID");
    }
  }
  for (const key of allowed) {
    if (!Object.hasOwn(value, key)) {
      throw new GroundCommandError(`Falta ${label}.${key}.`, "GROUND_COMMAND_PAYLOAD_INVALID");
    }
  }
}

function validateSceneId(sceneId) {
  if (typeof sceneId !== "string" || !/^[A-Za-z0-9_-]+$/.test(sceneId)) {
    throw new GroundCommandError("sceneId Ground inválido.", "GROUND_COMMAND_PAYLOAD_INVALID");
  }
  return sceneId;
}

function validateDrop(payload, context, dependencies) {
  rejectUnknown(payload, DROP_FIELDS, "ground.drop payload");
  const sceneId = validateSceneId(payload.sceneId);
  for (const field of ["sourceActorUuid", "sourceItemUuid"]) {
    if (typeof payload[field] !== "string" || !payload[field].trim()) {
      throw new GroundCommandError(`${field} inválido.`, "GROUND_COMMAND_PAYLOAD_INVALID");
    }
  }
  rejectUnknown(payload.position, POSITION_FIELDS, "ground.drop payload.position");
  if (POSITION_FIELDS.some(axis => typeof payload.position[axis] !== "number" || !Number.isFinite(payload.position[axis]))) {
    throw new GroundCommandError("position Ground inválida.", "GROUND_COMMAND_PAYLOAD_INVALID");
  }
  if (!dependencies.resolveScene(sceneId)) {
    throw new GroundCommandError(`Scene Ground no encontrada: ${sceneId}.`, "GROUND_SCENE_NOT_FOUND");
  }
  const user = dependencies.authorityService.resolveUser(context.requestingUserId);
  if (!user || user.viewedScene !== sceneId) {
    throw new GroundCommandError("La Scene activa del solicitante cambió.", "GROUND_DROP_SCENE_STALE");
  }
}

function validateGroundId(groundId) {
  if (typeof groundId !== "string" || !/^ground:[A-Za-z0-9_-]+:[A-Za-z0-9_-]{16,64}$/.test(groundId)) {
    throw new GroundCommandError("groundId inválido.", "GROUND_COMMAND_PAYLOAD_INVALID");
  }
  return groundId;
}

function requireGM(context, dependencies, command) {
  const user = dependencies.authorityService.resolveUser(context.requestingUserId);
  if (!user?.isGM) {
    dependencies.logger?.warn?.("GROUND", "Ground GM-only command rejected", {
      command,
      userId: context.requestingUserId ?? null,
      reasonCode: "GROUND_GM_REQUIRED"
    });
    throw new GroundCommandError("La operación Ground requiere GM.", "GROUND_GM_REQUIRED");
  }
  return user;
}

function validateTarget(payload, dependencies, fields, label) {
  rejectUnknown(payload, fields, label);
  const sceneId = validateSceneId(payload.sceneId);
  const groundId = validateGroundId(payload.groundId);
  if (!dependencies.resolveScene(sceneId)) {
    throw new GroundCommandError(`Scene Ground no encontrada: ${sceneId}.`, "GROUND_SCENE_NOT_FOUND");
  }
  return { sceneId, groundId };
}

function validateRepairPlan(repairPlan, sceneId, groundId) {
  rejectUnknown(repairPlan, REPAIR_PLAN_FIELDS, "repairPlan");
  if (repairPlan.sceneId !== sceneId || repairPlan.groundId !== groundId) {
    throw new GroundCommandError("El repair plan no corresponde al Ground solicitado.", "GROUND_REPAIR_PLAN_TARGET_MISMATCH");
  }
  if (typeof repairPlan.pairStatus !== "string" || typeof repairPlan.authorityLifecycle !== "string" ||
      typeof repairPlan.authorityFingerprint !== "string" || !repairPlan.authorityFingerprint) {
    throw new GroundCommandError("Identidad del repair plan inválida.", "GROUND_COMMAND_PAYLOAD_INVALID");
  }
  if (!Array.isArray(repairPlan.issues) || repairPlan.issues.some(issue => typeof issue !== "string")) {
    throw new GroundCommandError("Issues del repair plan inválidos.", "GROUND_COMMAND_PAYLOAD_INVALID");
  }
  if (!Number.isSafeInteger(repairPlan.publicRevision) || repairPlan.publicRevision < 0 ||
      !Number.isSafeInteger(repairPlan.authorityRevision) || repairPlan.authorityRevision < 0) {
    throw new GroundCommandError("Revisiones del repair plan inválidas.", "GROUND_COMMAND_PAYLOAD_INVALID");
  }
  try {
    validateGroundPublicProjection(repairPlan.projection);
  } catch (error) {
    throw new GroundCommandError("Proyección del repair plan inválida.", "GROUND_COMMAND_PAYLOAD_INVALID", { cause: error });
  }
  return clone(repairPlan);
}

function projectInspection(inspection) {
  return {
    sceneId: inspection.sceneId,
    groundId: inspection.groundId,
    pairStatus: inspection.pairStatus,
    authorityLifecycle: inspection.authorityLifecycle,
    classification: inspection.classification,
    issues: clone(inspection.issues ?? []),
    recoverability: inspection.recoverability,
    proposedAction: inspection.proposedAction
  };
}

function normalizeError(error) {
  if (error?.reasonCode) return error;
  const reasonCode = error?.code ?? (error?.name === "GroundSchemaError"
    ? "GROUND_SCHEMA_INVALID"
    : error instanceof TypeError
      ? "GROUND_COMMAND_PAYLOAD_INVALID"
      : "GROUND_COMMAND_FAILED");
  return new GroundCommandError(error?.message ?? "Ground command rechazado.", reasonCode, { cause: error });
}

function groundReservationId(transactionId) {
  return `ground:${transactionId}`;
}

function groundReservationMutationId(transactionId) {
  return `ground-reserve:${transactionId}`;
}

function validateGroundQuantity(item, analysis) {
  const quantityFieldPresent = Object.hasOwn(item?.toObject?.()?.system ?? item?.system ?? {}, "cantidad");
  if (!analysis?.valid || !Number.isSafeInteger(analysis.effectiveValue) || analysis.effectiveValue !== 1 ||
      (quantityFieldPresent && !Number.isSafeInteger(analysis.original ?? item.system?.cantidad))) {
    throw new GroundCommandError(
      "G3B.1 sólo admite Items con cantidad efectiva exactamente 1.",
      "GROUND_SOURCE_QUANTITY_UNSUPPORTED"
    );
  }
  return 1;
}

async function resolveSupportedSource(payload, context, dependencies) {
  const actor = await dependencies.resolveUuid(payload.sourceActorUuid);
  if (actor?.documentName !== "Actor") {
    throw new GroundCommandError("Actor fuente no encontrado.", "GROUND_SOURCE_ACTOR_NOT_FOUND");
  }
  if (actor.isToken === true) {
    throw new GroundCommandError(
      "Ground Drop MVP no admite Actors synthetic/unlinked.",
      "GROUND_SYNTHETIC_SOURCE_UNSUPPORTED"
    );
  }
  dependencies.authorityService.assertActorOwnership(actor, context.requestingUserId);
  const item = await dependencies.resolveUuid(payload.sourceItemUuid);
  if (item?.documentName !== "Item") {
    throw new GroundCommandError("Item fuente no encontrado.", "GROUND_SOURCE_ITEM_NOT_FOUND");
  }
  if (item.parent !== actor || actor.items?.get?.(item.id) !== item || item.uuid !== payload.sourceItemUuid) {
    throw new GroundCommandError("El Item no pertenece exactamente al Actor fuente.", "GROUND_SOURCE_ITEM_MISMATCH");
  }
  if (!isMtrolObject(item)) {
    throw new GroundCommandError("Item fuente no soportado.", "GROUND_SOURCE_ITEM_UNSUPPORTED");
  }
  if (normalizeEquippedFlag(item.system?.equipado) || isItemActuallyEquipped(actor, item)) {
    throw new GroundCommandError(
      "Un Item equipado no puede dropearse en Ground durante el MVP.",
      "GROUND_SOURCE_ITEM_EQUIPPED"
    );
  }
  validateGroundQuantity(item, dependencies.analyzeQuantity(item));
  return { actor, item };
}

async function inspectSourceState(prepared, dependencies) {
  try {
    if (typeof dependencies.inspectSourceState === "function") {
      return await dependencies.inspectSourceState(prepared);
    }
    const actor = await dependencies.resolveUuid(prepared.sourceActorUuid);
    if (actor?.documentName !== "Actor" || actor.isToken === true) return { status: "UNREADABLE", actor: null, item: null };
    const item = actor.items?.get?.(prepared.sourceItemId) ?? null;
    if (!item) return { status: "ABSENT", actor, item: null };
    if (item.uuid !== prepared.sourceItemUuid || item.parent !== actor) {
      return { status: "CHANGED", actor, item, fingerprint: null };
    }
    const fingerprint = await createReceiptFingerprint(item.toObject());
    return {
      status: fingerprint === prepared.expectedSourceFingerprint ? "EXACT" : "CHANGED",
      actor,
      item,
      fingerprint
    };
  } catch (error) {
    return { status: "UNREADABLE", actor: null, item: null, error };
  }
}

async function hydrateReservationLedger(ledger) {
  if (ledger?.repository) await ledger.hydrateFromPersistence?.();
}

function assertGroundReservation(record, prepared) {
  if (!record || record.domain !== GROUND_RESERVATION_DOMAIN ||
      record.actorUuid !== prepared.sourceActorUuid || record.itemUuid !== prepared.sourceItemUuid ||
      record.quantity !== 1 || ![RESERVATION_STATES.RESERVED, RESERVATION_STATES.COMMITTING,
        RESERVATION_STATES.RECOVERY_REQUIRED, RESERVATION_STATES.COMMITTED].includes(record.state)) {
    throw new GroundCommandError("La reserva Ground no coincide con la operación.", "GROUND_RESERVATION_STATE_INVALID");
  }
  return record;
}

async function transitionReservation(ledger, prepared, state, authorityContext, evidence = {}) {
  const current = assertGroundReservation(ledger.get(prepared.reservationOperationId), prepared);
  if (current.state === state) return current;
  return ledger.transition(prepared.reservationOperationId, state, { authorityContext, evidence });
}

async function deleteGroundReservationOwnerSource(prepared, dependencies, authorityContext, actor, item, boundary = null) {
  const reservation = assertGroundReservation(
    dependencies.reservationLedger.get(prepared.reservationOperationId),
    prepared
  );
  return dependencies.reservationLedger.withReservationOwnerDeleteAuthorization({
    operationId: prepared.reservationOperationId,
    domain: GROUND_RESERVATION_DOMAIN,
    actorUuid: prepared.sourceActorUuid,
    itemUuid: prepared.sourceItemUuid,
    fingerprint: reservation.fingerprint,
    authorityContext
  }, options => authoritativeWrite(boundary, "ground:source-item.deleteEmbeddedDocuments",
    () => dependencies.deleteSourceItem(actor, item, options)));
}

async function retainRecoveryEvidence({ prepared, dependencies, lifecycle, authorityContext, reasonCode, checkpoints = [] }) {
  const errors = [];
  try {
    const pair = dependencies.repository.read(prepared.sceneId, prepared.groundId);
    if (pair.authorityRecord && pair.authorityRecord.lifecycle !== GROUND_LIFECYCLE.RECOVERY_REQUIRED &&
        pair.authorityRecord.lifecycle !== GROUND_LIFECYCLE.TOMBSTONED) {
      await lifecycle.markRecoveryRequired(prepared.sceneId, prepared.groundId, {
        transactionId: prepared.transactionId,
        reasonCode,
        checkpoints
      });
    }
  } catch (error) { errors.push(error); }
  try {
    const reservation = dependencies.reservationLedger.get(prepared.reservationOperationId);
    if (reservation && ![RESERVATION_STATES.RECOVERY_REQUIRED, RESERVATION_STATES.COMMITTED,
      RESERVATION_STATES.ROLLED_BACK, RESERVATION_STATES.RELEASED].includes(reservation.state)) {
      await dependencies.reservationLedger.recoveryRequired(prepared.reservationOperationId, {
        authorityContext,
        evidence: { transactionId: prepared.transactionId, reasonCode, checkpoints: clone(checkpoints) }
      });
    }
  } catch (error) { errors.push(error); }
  return { retained: errors.length === 0, errors };
}

async function compensateBeforeDelete({ prepared, dependencies, lifecycle, authorityContext }) {
  try {
    const pair = dependencies.repository.read(prepared.sceneId, prepared.groundId);
    if (pair.authorityRecord && pair.authorityRecord.lifecycle !== GROUND_LIFECYCLE.TOMBSTONED) {
      if (pair.status !== "MATCHED") return false;
      await lifecycle.tombstoneGround(prepared.sceneId, prepared.groundId, {
        transactionId: `${prepared.transactionId}:pre-debit-rollback`
      });
    }
    const reservation = dependencies.reservationLedger.get(prepared.reservationOperationId);
    if (reservation?.state === RESERVATION_STATES.RESERVED) {
      await dependencies.reservationLedger.release(prepared.reservationOperationId, {
        authorityContext,
        evidence: { transactionId: prepared.transactionId, reasonCode: "GROUND_PRE_DEBIT_ROLLBACK" }
      });
    } else if ([RESERVATION_STATES.COMMITTING, RESERVATION_STATES.RECOVERY_REQUIRED].includes(reservation?.state)) {
      await dependencies.reservationLedger.rollback(prepared.reservationOperationId, {
        authorityContext,
        evidence: { transactionId: prepared.transactionId, reasonCode: "GROUND_PRE_DEBIT_ROLLBACK" }
      });
    }
    return true;
  } catch (_error) {
    return false;
  }
}

async function finishGroundAfterConfirmedDebit({
  prepared, dependencies, lifecycle, authorityContext, assertAuthority, checkpoint
}) {
  let pair = dependencies.repository.read(prepared.sceneId, prepared.groundId);
  if (!pair.authorityRecord) {
    throw new GroundCommandError("Falta Authority Ground después del débito.", "GROUND_POST_DELETE_AMBIGUOUS");
  }
  if (pair.authorityRecord.lifecycle === GROUND_LIFECYCLE.RECOVERY_REQUIRED) {
    assertAuthority();
    await dependencies.repository.updateAuthority(prepared.sceneId, prepared.groundId, {
      lifecycle: GROUND_LIFECYCLE.ACTIVE,
      recoveryEvidence: {
        transactionId: prepared.transactionId,
        checkpoints: [...new Set([...(pair.authorityRecord.recoveryEvidence?.checkpoints ?? []), "source-debit-confirmed", "authority-activated"])],
        reasonCode: null
      }
    }, { assertAuthority });
    pair = dependencies.repository.read(prepared.sceneId, prepared.groundId);
  } else if (pair.authorityRecord.lifecycle === GROUND_LIFECYCLE.PENDING) {
    if (pair.status !== "MATCHED") {
      throw new GroundCommandError("Ground PENDING incompleto después del débito.", "GROUND_POST_DELETE_AMBIGUOUS");
    }
    assertAuthority();
    pair = await lifecycle.activateGround(prepared.sceneId, prepared.groundId, {
      transactionId: prepared.transactionId
    });
  }
  if (checkpoint) await checkpoint("ground-active", { groundId: prepared.groundId });

  pair = dependencies.repository.read(prepared.sceneId, prepared.groundId);
  if (pair.authorityRecord?.lifecycle === GROUND_LIFECYCLE.ACTIVE && pair.status !== "MATCHED") {
    const inspection = dependencies.reconciliation.inspectGroundRecovery(prepared.sceneId, prepared.groundId);
    if (inspection.recoverability !== "REPAIRABLE" || !inspection.repairPlan) {
      throw new GroundCommandError("Ground ACTIVE no puede reconstruirse desde Authority.", "GROUND_POST_DELETE_AMBIGUOUS");
    }
    assertAuthority();
    await dependencies.reconciliation.repairGround(inspection.repairPlan, { assertAuthority });
    pair = dependencies.repository.read(prepared.sceneId, prepared.groundId);
  }
  if (pair.authorityRecord?.lifecycle === GROUND_LIFECYCLE.ACTIVE &&
      (pair.authorityRecord.visibility !== prepared.intendedVisibility ||
       pair.publicProjection?.visibility !== prepared.intendedVisibility ||
       pair.publicProjection?.pickupEnabled !== false)) {
    assertAuthority();
    pair = await lifecycle.updateGroundPublicState(
      prepared.sceneId,
      prepared.groundId,
      { visibility: prepared.intendedVisibility, pickupEnabled: false },
      { transactionId: prepared.transactionId }
    );
  }
  if (checkpoint) await checkpoint("ground-published", { groundId: prepared.groundId });
  if (pair.status !== "MATCHED" || pair.authorityRecord?.lifecycle !== GROUND_LIFECYCLE.ACTIVE ||
      pair.publicProjection?.visibility !== prepared.intendedVisibility || pair.publicProjection?.pickupEnabled !== false) {
    throw new GroundCommandError("Ground final no pudo verificarse.", "GROUND_POST_DELETE_AMBIGUOUS");
  }

  await hydrateReservationLedger(dependencies.reservationLedger);
  const reservation = assertGroundReservation(
    dependencies.reservationLedger.get(prepared.reservationOperationId),
    prepared
  );
  if (reservation.state !== RESERVATION_STATES.COMMITTED) {
    if (![RESERVATION_STATES.COMMITTING, RESERVATION_STATES.RECOVERY_REQUIRED].includes(reservation.state)) {
      throw new GroundCommandError("La reserva no puede confirmarse después del débito.", "GROUND_RESERVATION_STATE_INVALID");
    }
    assertAuthority();
    await dependencies.reservationLedger.commit(prepared.reservationOperationId, {
      authorityContext,
      evidence: { transactionId: prepared.transactionId, groundId: prepared.groundId, sourceDebit: "confirmed" }
    });
  }
  if (checkpoint) await checkpoint("capacity-committed", { reservationOperationId: prepared.reservationOperationId });
  return groundDropResult(prepared.transactionId, prepared.sceneId, pair);
}

const defaultRepository = createLevel1GroundPersistence();
const defaultReconciliation = new GroundReconciliationService({ repository: defaultRepository });

const DEFAULT_DEPENDENCIES = Object.freeze({
  authorityService,
  repository: defaultRepository,
  reconciliation: defaultReconciliation,
  resolveScene: sceneId => globalThis.game?.scenes?.get?.(sceneId) ?? null,
  resolveUuid: uuid => globalThis.fromUuid?.(uuid) ?? null,
  createLifecycle: assertAuthority => new GroundLifecycleService({ repository: defaultRepository, assertAuthority }),
  createSnapshot: createItemTransferSnapshot,
  analyzeQuantity: analyzeItemQuantity,
  now: () => Date.now(),
  createReceiptTarget: sceneId => createGroundReceiptScope(sceneId),
  transactionCoordinator,
  reservationLedger: sharedReservationLedger,
  deleteSourceItem: (actor, item, options = {}) => actor.deleteEmbeddedDocuments("Item", [item.id], options),
  createGroundId,
  logger
});

function dependenciesWith(overrides = {}) {
  return { ...DEFAULT_DEPENDENCIES, ...overrides };
}

function inspectValidation(dependencies) {
  return (payload, context) => {
    requireGM(context, dependencies, GROUND_COMMAND.INSPECT);
    validateTarget(payload, dependencies, INSPECT_FIELDS, "ground.inspect payload");
  };
}

function dropValidation(dependencies) {
  return (payload, context) => validateDrop(payload, context, dependencies);
}

async function dropGround(payload, context, envelope, dependencies) {
  const writeContext = dependencies.authorityService.createWriteContext();
  const fingerprint = await createReceiptFingerprint(payload);
  const receiptScope = dependencies.createReceiptTarget(payload.sceneId);
  const candidateGroundId = dependencies.createGroundId();
  dependencies.logger?.info?.("GROUND", "Ground drop command started", {
    transactionId: envelope.transactionId,
    groundId: null,
    sourceActorUuid: payload.sourceActorUuid,
    sourceItemUuid: payload.sourceItemUuid,
    sceneId: payload.sceneId,
    callerUserId: context.requestingUserId,
    checkpoint: "source-resolution",
    outcome: "started",
    reasonCode: null
  });
  try {
    const result = await dependencies.transactionCoordinator.execute({ receiptScope }, {
      transactionId: envelope.transactionId,
      command: GROUND_COMMAND.DROP,
      fingerprint,
      authorityContext: writeContext,
      metadata: {
        sourceActorUuid: payload.sourceActorUuid,
        sourceItemUuid: payload.sourceItemUuid,
        sceneId: payload.sceneId
      },
      prepare: async () => {
        const { item } = await resolveSupportedSource(payload, context, dependencies);
        return {
          transactionId: envelope.transactionId,
          fingerprint,
          groundId: candidateGroundId,
          reservationOperationId: groundReservationId(envelope.transactionId),
          sourceActorUuid: payload.sourceActorUuid,
          sourceItemUuid: payload.sourceItemUuid,
          sourceItemId: item.id,
          expectedSourceFingerprint: await createReceiptFingerprint(item.toObject()),
          itemSnapshot: dependencies.createSnapshot(item),
          itemImg: item.img,
          sceneId: payload.sceneId,
          position: clone(payload.position),
          intendedVisibility: GROUND_VISIBILITY.REVEALED
        };
      },
      apply: async ({ prepared, checkpoint, assertAuthority, authority }) => {
        await hydrateReservationLedger(dependencies.reservationLedger);
        const initialSource = await inspectSourceState(prepared, dependencies);
        if (initialSource.status !== "EXACT") {
          const error = new GroundCommandError(
            initialSource.status === "ABSENT" ? "El Item fuente ya no existe." : "El Item fuente cambió antes de reservar.",
            initialSource.status === "ABSENT" ? "GROUND_SOURCE_ITEM_NOT_FOUND" : "GROUND_SOURCE_STATE_CHANGED"
          );
          error.transactionNoEffects = true;
          throw error;
        }
        assertAuthority();
        const reservationInput = {
          type: "CREATE",
          operationId: prepared.reservationOperationId,
          domain: GROUND_RESERVATION_DOMAIN,
          actorUuid: prepared.sourceActorUuid,
          itemUuid: prepared.sourceItemUuid,
          quantity: 1,
          fingerprint: reservationFingerprint({
            domain: GROUND_RESERVATION_DOMAIN,
            actorUuid: prepared.sourceActorUuid,
            itemUuid: prepared.sourceItemUuid,
            quantity: 1,
            payload: { transactionId: prepared.transactionId, groundId: prepared.groundId }
          }),
          evidence: {
            transactionId: prepared.transactionId,
            groundId: prepared.groundId,
            expectedSourceFingerprint: prepared.expectedSourceFingerprint
          }
        };
        try {
          await dependencies.reservationLedger.mutateReservationSet({
            mutationId: groundReservationMutationId(prepared.transactionId),
            mutationFingerprint: reservationInput.fingerprint,
            operations: [reservationInput]
          }, {
            authorityContext: writeContext,
            realQuantity: async () => {
              const state = await inspectSourceState(prepared, dependencies);
              return state.status === "EXACT" ? 1 : 0;
            }
          });
        } catch (error) {
          const normalized = new GroundCommandError(
            error?.message ?? "No existe capacidad disponible para Ground.",
            error?.reasonCode ?? "GROUND_CAPACITY_CONFLICT",
            { cause: error }
          );
          // La persistencia puede completarse aunque se pierda la confirmación.
          // Sólo el conflicto de capacidad previo a escribir prueba que no hubo efectos.
          normalized.transactionNoEffects = error?.reasonCode === "RESERVATION_CAPACITY_CONFLICT";
          if (!normalized.transactionNoEffects) {
            // Sólo este ejecutor puede certificar que abortó antes de crear Ground.
            await checkpoint("reserve-ack-uncertain", { operationId: prepared.reservationOperationId });
          }
          throw normalized;
        }
        await checkpoint("capacity-reserved", {
          reservationOperationId: prepared.reservationOperationId,
          expectedSourceFingerprint: prepared.expectedSourceFingerprint
        });
        const lifecycle = dependencies.createLifecycle(assertAuthority);
        let deleteDispatched = false;
        let deleteConfirmed = false;
        try {
          assertAuthority();
          const pending = await lifecycle.createPendingGround({
            groundId: prepared.groundId,
            sceneId: payload.sceneId,
            position: clone(payload.position),
            visibility: GROUND_VISIBILITY.INVISIBLE,
            pickupEnabled: false,
            appearance: { mode: GROUND_APPEARANCE_MODE.REAL, img: prepared.itemImg },
            quantity: 1,
            itemSnapshot: clone(prepared.itemSnapshot),
            provenance: {
              sourceActorUuid: prepared.sourceActorUuid,
              sourceItemUuid: prepared.sourceItemUuid,
              createdBy: context.requestingUserId,
              createdAt: dependencies.now(),
              operationId: prepared.transactionId
            }
          });
          await checkpoint("ground-pending", { groundId: pending.authorityRecord.groundId });
          assertAuthority();
          await transitionReservation(
            dependencies.reservationLedger,
            prepared,
            RESERVATION_STATES.COMMITTING,
            writeContext,
            { transactionId: prepared.transactionId, groundId: prepared.groundId }
          );
          await checkpoint("capacity-committing", { reservationOperationId: prepared.reservationOperationId });

          const beforeDelete = await inspectSourceState(prepared, dependencies);
          if (beforeDelete.status !== "EXACT") {
            throw new GroundCommandError(
              beforeDelete.status === "ABSENT" ? "El Item fuente desapareció antes del débito." : "El Item fuente cambió antes del débito.",
              beforeDelete.status === "ABSENT" ? "GROUND_SOURCE_ITEM_NOT_FOUND" : "GROUND_SOURCE_STATE_CHANGED"
            );
          }
          assertGroundReservation(dependencies.reservationLedger.get(prepared.reservationOperationId), prepared);
          assertAuthority();
          await checkpoint("source-delete-dispatching", {
            sourceItemUuid: prepared.sourceItemUuid,
            expectedSourceFingerprint: prepared.expectedSourceFingerprint
          });
          assertAuthority();
          deleteDispatched = true;
          try {
            await deleteGroundReservationOwnerSource(
              prepared, dependencies, writeContext, beforeDelete.actor, beforeDelete.item,
              resolveAuthorityScope({ authority, assertAuthority })
            );
          } catch (_deleteError) {
            // The return channel is not proof. The authoritative reread below decides.
          }
          const afterDelete = await inspectSourceState(prepared, dependencies);
          if (afterDelete.status === "EXACT") {
            const error = new GroundCommandError("El delete no se aplicó; el source permanece intacto.", "GROUND_SOURCE_DELETE_NOT_APPLIED");
            if (await compensateBeforeDelete({ prepared, dependencies, lifecycle, authorityContext: writeContext })) {
              error.transactionRolledBack = true;
            }
            throw error;
          }
          if (afterDelete.status !== "ABSENT") {
            const error = new GroundCommandError(
              "El resultado del delete no puede determinarse con seguridad.",
              "GROUND_POST_DELETE_AMBIGUOUS"
            );
            await retainRecoveryEvidence({
              prepared, dependencies, lifecycle, authorityContext: writeContext,
              reasonCode: error.reasonCode, checkpoints: ["source-delete-dispatching"]
            });
            throw error;
          }
          deleteConfirmed = true;
          await checkpoint("source-debit-confirmed", { sourceItemUuid: prepared.sourceItemUuid });
          return await finishGroundAfterConfirmedDebit({
            prepared, dependencies, lifecycle, authorityContext: writeContext, assertAuthority, checkpoint
          });
        } catch (error) {
          if (!deleteDispatched) {
            if (await compensateBeforeDelete({ prepared, dependencies, lifecycle, authorityContext: writeContext })) {
              error.transactionRolledBack = true;
            } else {
              await retainRecoveryEvidence({
                prepared, dependencies, lifecycle, authorityContext: writeContext,
                reasonCode: error?.reasonCode ?? "GROUND_PRE_DELETE_RECOVERY_REQUIRED",
                checkpoints: ["capacity-reserved"]
              });
            }
          } else if (deleteConfirmed || error?.reasonCode !== "GROUND_SOURCE_DELETE_NOT_APPLIED") {
            await retainRecoveryEvidence({
              prepared, dependencies, lifecycle, authorityContext: writeContext,
              reasonCode: error?.reasonCode ?? "GROUND_POST_DELETE_AMBIGUOUS",
              checkpoints: ["source-delete-dispatching", ...(deleteConfirmed ? ["source-debit-confirmed"] : [])]
            });
          }
          throw error;
        }
      },
      reconcile: (receipt, recovery) => reconcileGroundDropReceipt(receipt, recovery, dependencies)
    });
    if (result?.ok === false) {
      throw new GroundCommandError("No se completó la operación de suelo.", result.reasonCode ?? "TRANSACTION_FAILED");
    }
    dependencies.logger?.info?.("GROUND", "Ground drop command completed", {
      transactionId: envelope.transactionId,
      groundId: result.groundId,
      sourceActorUuid: payload.sourceActorUuid,
      sourceItemUuid: payload.sourceItemUuid,
      sceneId: payload.sceneId,
      callerUserId: context.requestingUserId,
      checkpoint: "ground-active",
      outcome: "completed",
      reasonCode: null
    });
    return result;
  } catch (error) {
    const normalized = normalizeError(error);
    dependencies.logger?.error?.("GROUND", "Ground drop command failed", {
      transactionId: envelope.transactionId,
      groundId: error?.groundId ?? null,
      sourceActorUuid: payload.sourceActorUuid,
      sourceItemUuid: payload.sourceItemUuid,
      sceneId: payload.sceneId,
      callerUserId: context.requestingUserId,
      checkpoint: error?.lastCheckpoint ?? "ground-drop",
      outcome: "failed",
      reasonCode: normalized.reasonCode
    });
    throw normalized;
  }
}

function groundDropResult(transactionId, sceneId, pair) {
  return {
    transactionId,
    groundId: pair.authorityRecord.groundId,
    sceneId,
    lifecycle: pair.authorityRecord.lifecycle,
    publicProjection: validateGroundPublicProjection(pair.publicProjection)
  };
}

async function reconcileGroundDropReceipt(
  receipt,
  { assertAuthority, authority = null, authorityContext, checkpoint, transactionId },
  dependencies
) {
  const boundary = resolveAuthorityScope({ authority, assertAuthority });
  const prepared = receipt?.prepared;
  if (!prepared?.sceneId || !prepared?.groundId || !prepared?.reservationOperationId ||
      !prepared?.expectedSourceFingerprint || !prepared?.sourceItemId) {
    return { resolved: false };
  }
  await hydrateReservationLedger(dependencies.reservationLedger);
  let pair = dependencies.repository.read(prepared.sceneId, prepared.groundId);
  const lifecycle = dependencies.createLifecycle(assertAuthority);

  const retain = async (reasonCode, checkpoints = []) => {
    await retainRecoveryEvidence({
      prepared, dependencies, lifecycle, authorityContext, reasonCode, checkpoints
    });
    return { resolved: false };
  };

  let source = await inspectSourceState(prepared, dependencies);
  if (source.status === "CHANGED" || source.status === "UNREADABLE") {
    return retain("GROUND_POST_DELETE_AMBIGUOUS", Object.keys(receipt.checkpoints ?? {}));
  }

  if (source.status === "EXACT") {
    const abort = receipt.checkpoints?.["reserve-ack-uncertain"];
    if (abort && pair.status === "ABSENT" && Object.keys(receipt.checkpoints).length === 1 &&
        prepared.transactionId === transactionId && prepared.reservationOperationId === groundReservationId(transactionId)) {
      const ledger = dependencies.reservationLedger;
      const id = prepared.reservationOperationId;
      const matches = record => record?.domain === GROUND_RESERVATION_DOMAIN &&
        record.actorUuid === prepared.sourceActorUuid && record.itemUuid === prepared.sourceItemUuid &&
        record.quantity === 1 && record.evidence?.transactionId === transactionId &&
        record.evidence.groundId === prepared.groundId &&
        record.evidence.expectedSourceFingerprint === prepared.expectedSourceFingerprint;
      const record = ledger.get(id);
      if (!matches(record)) return { resolved: false };
      if (record.state === RESERVATION_STATES.RESERVED) {
        assertAuthority();
        await ledger.release(id, { authorityContext, evidence: { abortedBeforeGround: true } });
        await hydrateReservationLedger(ledger);
      }
      assertAuthority();
      const final = ledger.get(id);
      if (!matches(final) || final.state !== RESERVATION_STATES.RELEASED ||
          final.evidence.abortedBeforeGround !== true) return { resolved: false };
      return { resolved: true, result: { ok: false, changed: false, transactionId,
        reasonCode: "GROUND_RESERVATION_ABORTED" } };
    }
    if (pair.status !== "MATCHED" || !pair.authorityRecord || !pair.publicProjection ||
        ![GROUND_LIFECYCLE.PENDING, GROUND_LIFECYCLE.RECOVERY_REQUIRED].includes(pair.authorityRecord.lifecycle) ||
        pair.publicProjection.visibility !== GROUND_VISIBILITY.INVISIBLE ||
        pair.publicProjection.pickupEnabled !== false) {
      return retain("GROUND_PRE_DELETE_RECOVERY_REQUIRED", Object.keys(receipt.checkpoints ?? {}));
    }
    let reservation;
    try {
      reservation = assertGroundReservation(
        dependencies.reservationLedger.get(prepared.reservationOperationId), prepared
      );
    } catch (_error) {
      return retain("GROUND_RESERVATION_STATE_INVALID", Object.keys(receipt.checkpoints ?? {}));
    }
    if (reservation.state === RESERVATION_STATES.RESERVED) {
      assertAuthority();
      await transitionReservation(
        dependencies.reservationLedger,
        prepared,
        RESERVATION_STATES.COMMITTING,
        authorityContext,
        { transactionId, groundId: prepared.groundId, recovery: true }
      );
      await checkpoint("capacity-committing", { reservationOperationId: prepared.reservationOperationId });
    }
    assertAuthority();
    await checkpoint("source-delete-dispatching", {
      sourceItemUuid: prepared.sourceItemUuid,
      expectedSourceFingerprint: prepared.expectedSourceFingerprint,
      recovery: true
    });
    assertAuthority();
    try {
      await deleteGroundReservationOwnerSource(
        prepared, dependencies, authorityContext, source.actor, source.item, boundary
      );
    } catch (_deleteError) {
      // The authoritative reread below is the only proof of the debit outcome.
    }
    source = await inspectSourceState(prepared, dependencies);
    if (source.status === "EXACT") {
      if (await compensateBeforeDelete({ prepared, dependencies, lifecycle, authorityContext })) {
        return { resolved: false };
      }
      return retain("GROUND_SOURCE_DELETE_NOT_APPLIED", ["source-delete-dispatching"]);
    }
    if (source.status !== "ABSENT") {
      return retain("GROUND_POST_DELETE_AMBIGUOUS", ["source-delete-dispatching"]);
    }
    await checkpoint("source-debit-confirmed", { sourceItemUuid: prepared.sourceItemUuid, recovery: true });
  } else {
    const debitWasDispatched = Boolean(
      receipt.checkpoints?.["source-delete-dispatching"] ||
      receipt.checkpoints?.["source-debit-confirmed"]
    );
    if (!debitWasDispatched) {
      return retain("GROUND_DEBIT_EVIDENCE_MISSING", Object.keys(receipt.checkpoints ?? {}));
    }
  }

  try {
    const result = await finishGroundAfterConfirmedDebit({
      prepared, dependencies, lifecycle, authorityContext, assertAuthority, checkpoint
    });
    return { resolved: true, result };
  } catch (error) {
    await retainRecoveryEvidence({
      prepared, dependencies, lifecycle, authorityContext,
      reasonCode: error?.reasonCode ?? "GROUND_POST_DELETE_AMBIGUOUS",
      checkpoints: ["source-delete-dispatching", "source-debit-confirmed"]
    });
    return { resolved: false };
  }
}

function reconcileValidation(dependencies) {
  return (payload, context) => {
    requireGM(context, dependencies, GROUND_COMMAND.RECONCILE);
    const { sceneId, groundId } = validateTarget(
      payload,
      dependencies,
      RECONCILE_FIELDS,
      "ground.reconcile payload"
    );
    validateRepairPlan(payload.repairPlan, sceneId, groundId);
  };
}

async function inspectGround(payload, dependencies) {
  try {
    return projectInspection(dependencies.reconciliation.inspectGroundRecovery(payload.sceneId, payload.groundId));
  } catch (error) {
    throw normalizeError(error);
  }
}

async function reconcileGround(payload, context, envelope, dependencies) {
  const writeContext = dependencies.authorityService.createWriteContext();
  const assertAuthority = () => dependencies.authorityService.validateWriteContext(writeContext);
  try {
    const repaired = await dependencies.reconciliation.repairGround(clone(payload.repairPlan), { assertAuthority });
    const inspection = dependencies.reconciliation.inspectGroundRecovery(payload.sceneId, payload.groundId);
    return {
      transactionId: envelope.transactionId,
      outcome: repaired.outcome,
      ...projectInspection(inspection)
    };
  } catch (error) {
    const normalized = normalizeError(error);
    dependencies.logger?.error?.("GROUND", "Ground reconciliation command failed", {
      command: GROUND_COMMAND.RECONCILE,
      transactionId: envelope.transactionId,
      sceneId: payload.sceneId,
      groundId: payload.groundId,
      userId: context.requestingUserId,
      reasonCode: normalized.reasonCode
    });
    throw normalized;
  }
}

export function registerGroundCommands(registry = commandRegistry, dependencyOverrides = {}) {
  const dependencies = dependenciesWith(dependencyOverrides);
  if (!registry.has(GROUND_COMMAND.DROP)) {
    registry.register(
      GROUND_COMMAND.DROP,
      (payload, context, envelope) => dropGround(payload, context, envelope, dependencies),
      {
        scope: "world",
        idempotent: false,
        validate: dropValidation(dependencies),
        receiptTarget: null
      }
    );
  }
  if (!registry.has(GROUND_COMMAND.INSPECT)) {
    registry.register(
      GROUND_COMMAND.INSPECT,
      payload => inspectGround(payload, dependencies),
      { scope: "world", idempotent: false, validate: inspectValidation(dependencies) }
    );
  }
  if (!registry.has(GROUND_COMMAND.RECONCILE)) {
    registry.register(
      GROUND_COMMAND.RECONCILE,
      (payload, context, envelope) => reconcileGround(payload, context, envelope, dependencies),
      {
        scope: "world",
        idempotent: true,
        validate: reconcileValidation(dependencies),
        receiptTarget: payload => dependencies.createReceiptTarget(payload.sceneId)
      }
    );
  }
  return registry;
}

export function getGroundCommandForSocketAction(action) {
  return Object.hasOwn(SOCKET_COMMANDS, action) ? SOCKET_COMMANDS[action] : null;
}

// W3-INFRA R3: comandos Ground con reconciliador de recovery y despachador por
// comando. Sin `command` explícito se resuelve desde el receipt de la Scene
// (ausente: ruta ground.drop, que informa GROUND_RECEIPT_NOT_FOUND como antes).
// Un comando sin reconciliador nunca se aplica: RECOVERY_REQUIRED.
export const GROUND_RECOVERABLE_COMMANDS = Object.freeze([GROUND_COMMAND.DROP]);

export async function recoverGroundTransaction(sceneId, transactionId, dependencyOverrides = {}, {
  authority = null,
  command = null
} = {}) {
  const resolved = command ?? resolveGroundReceiptCommand(sceneId, transactionId, dependencyOverrides);
  if (resolved === GROUND_COMMAND.DROP) {
    return recoverGroundDropTransaction(sceneId, transactionId, dependencyOverrides, { authority });
  }
  throw new GroundCommandError(`Recovery Ground sin reconciliador para ${resolved}.`, "RECOVERY_REQUIRED");
}

function resolveGroundReceiptCommand(sceneId, transactionId, dependencyOverrides) {
  const dependencies = dependenciesWith(dependencyOverrides);
  const receiptScope = dependencies.createReceiptTarget(validateSceneId(sceneId));
  return dependencies.transactionCoordinator.get({ receiptScope }, transactionId)?.command ?? GROUND_COMMAND.DROP;
}

export async function recoverGroundDropTransaction(sceneId, transactionId, dependencyOverrides = {}, { authority = null } = {}) {
  const dependencies = dependenciesWith(dependencyOverrides);
  const receiptScope = dependencies.createReceiptTarget(validateSceneId(sceneId));
  const receipt = dependencies.transactionCoordinator.get({ receiptScope }, transactionId);
  if (!receipt || receipt.command !== GROUND_COMMAND.DROP) {
    throw new GroundCommandError("Receipt Ground Drop no encontrado.", "GROUND_RECEIPT_NOT_FOUND");
  }
  if (receipt.status === "completed") return clone(receipt.result);
  // R7: con el scope del pase se reutiliza su contexto (sin contexto nuevo).
  const scope = authority instanceof AuthorityScope ? authority : null;
  scope?.assert();
  const writeContext = scope?.context ?? dependencies.authorityService.createWriteContext();
  return dependencies.transactionCoordinator.execute({ receiptScope }, {
    transactionId,
    command: GROUND_COMMAND.DROP,
    fingerprint: receipt.fingerprint ?? null,
    authorityContext: writeContext,
    ...(scope ? { authority: scope } : {}),
    apply: async () => {
      throw new GroundCommandError(
        "Recovery Ground no inicia efectos sin evidencia preparada.",
        "RECOVERY_REQUIRED"
      );
    },
    reconcile: (current, recovery) => reconcileGroundDropReceipt(current, recovery, dependencies)
  });
}

export async function dispatchGroundSocketCommand(request = {}, {
  registry = commandRegistry,
  dependencies = {},
  isPrimaryGM = () => authorityService.isPrimaryGM()
} = {}) {
  const command = getGroundCommandForSocketAction(request.action);
  if (!command) return { handled: false, result: null };
  registerGroundCommands(registry, dependencies);
  const payload = request.payload ?? {};
  const result = await registry.dispatch({
    command,
    transactionId: request.transactionId ?? payload.transactionId ?? request.requestId,
    payload
  }, {
    requestingUserId: request.requestingUserId,
    isPrimaryGM: isPrimaryGM()
  });
  return { handled: true, result };
}

export async function dispatchGroundCommandLocal(action, payload = {}, requestingUserId = globalThis.game?.user?.id) {
  const { transactionId, ...intent } = payload;
  return (await dispatchGroundSocketCommand({
    action,
    transactionId,
    requestingUserId,
    payload: intent
  })).result;
}
