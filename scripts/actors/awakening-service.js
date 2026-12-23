import { createEffectContext } from "../effects/effect-context.js";
import { resolveEffects } from "../effects/effect-resolver.js";
import {
  MTROL_EFFECT_PHASES,
  MTROL_EFFECT_TYPES
} from "../effects/effect-types.js";
import { racePassiveSourceProvider, resolveActivePassives } from "../effects/passive-assignment-resolver.js";
import { getRacialPassiveDefinition } from "../races/racial-passive-catalog.js";
import { runActorResourceTransaction } from "./actor-resource-service.js";
import { preUpdateActorDispatcher } from "../core/hook-dispatcher.js";
import { authoritativeWrite, isAuthorityLoss, liveAuthorityScope } from "../runtime/authority-boundary.js";
import {
  AWAKENING_ACTIVATION_VERSION,
  getAwakeningLevel as levelOf,
  getRacialPassiveId,
  isAwakeningSelectionConfirmed,
  resolveAwakeningSlots
} from "./awakening-selection-rules.js";

export const MTROL_BASE_AWAKENING_CAPACITY = 1;
export const AWAKENING_INTERNAL_UPDATE_OPTION = "mtrolAwakeningTransition";

function actorWithRaceOverride(actor, raceIdOverride) {
  if (!raceIdOverride) return actor;
  return {
    ...actor,
    system: {
      ...(actor?.system ?? {}),
      identidad: { ...(actor?.system?.identidad ?? {}), raceId: raceIdOverride }
    }
  };
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

export function resolveAwakeningCapacity(actor, { raceIdOverride = null } = {}) {
  return resolveEffects(createEffectContext({
    phase: MTROL_EFFECT_PHASES.AWAKENING_CAPACITY_POLICY,
    sourceActor: actorWithRaceOverride(actor, raceIdOverride),
    policyValue: MTROL_BASE_AWAKENING_CAPACITY,
    metadata: { raceIdOverride }
  }), {
    // La capacidad depende sólo de la Raza: un Despertar elegido no suma cupos.
    resolvePassives: current => resolveActivePassives(current, { providers: [racePassiveSourceProvider] })
  });
}

export function getEffectiveAwakeningCapacity(actor, options = {}) {
  return resolveAwakeningCapacity(actor, options).value;
}

export function getDerivedAwakeningGrants(actor, {
  raceIdOverride = null,
  grantedBy = "system",
  grantedAt = Date.now()
} = {}) {
  const resolution = resolveAwakeningCapacity(actor, { raceIdOverride });
  const grants = [];
  for (const applied of resolution.appliedEffects) {
    if (applied.effectType !== MTROL_EFFECT_TYPES.GRANT_AWAKENING_SLOT) continue;
    const count = Math.max(0, Math.trunc(Number(applied.delta) || 0));
    for (let slot = 0; slot < count; slot++) {
      grants.push(Object.freeze({
        grantId: `passive:${applied.passiveId}:effect:${applied.effectIndex}:slot:${slot}`,
        source: "racialPassive",
        sourcePassiveId: applied.passiveId,
        grantedAtLevel: levelOf(actor),
        grantedBy,
        grantedAt,
        reason: "Slot adicional concedido por pasiva racial."
      }));
    }
  }
  return Object.freeze(grants);
}

export function planDerivedAwakeningGrantUpdate(actor, options = {}) {
  const current = array(actor?.system?.awakening?.grants);
  const existingIds = new Set(current.map(grant => grant?.grantId));
  const additions = getDerivedAwakeningGrants(actor, options)
    .filter(grant => !existingIds.has(grant.grantId));
  return Object.freeze({
    changed: additions.length > 0,
    additions: Object.freeze(additions),
    grants: Object.freeze([...current, ...additions])
  });
}

export function getAwakeningState(actor, options = {}) {
  const persistedGrants = array(actor?.system?.awakening?.grants);
  const persistedIds = new Set(persistedGrants.map(grant => grant?.grantId));
  const virtualDerived = getDerivedAwakeningGrants(actor, options)
    .filter(grant => !persistedIds.has(grant.grantId));
  const grants = [...persistedGrants, ...virtualDerived];
  const selections = array(actor?.system?.awakening?.selections);
  const slots = resolveAwakeningSlots(actorWithRaceOverride(actor, options.raceIdOverride), { grants });
  const capacity = getEffectiveAwakeningCapacity(actor, options);
  return Object.freeze({
    capacity,
    grants: Object.freeze(grants),
    selections: Object.freeze(selections),
    granted: grants.length,
    selected: selections.length,
    validSlots: slots.validSlots,
    usableSlots: slots.usableSlots,
    availableGrantedSlots: slots.availableSlots,
    freeGrantIds: slots.freeGrantIds,
    activeSelections: slots.active,
    inactiveSelections: slots.inactive,
    overCapacity: grants.length > capacity || selections.length > capacity,
    virtualDerivedGrantIds: Object.freeze(virtualDerived.map(grant => grant.grantId))
  });
}

function selectionErrors(passiveId, { actor, state, takenIds }) {
  const passive = getRacialPassiveDefinition(passiveId);
  const errors = [];
  if (!passive) errors.push("PASSIVE_UNKNOWN");
  if (passive && passive.unlockLevel > levelOf(actor)) errors.push("PASSIVE_LEVEL_LOCKED");
  // Las únicas pasivas no elegibles son las excepciones raciales de cupo.
  if (passive?.awakeningEligible === false) errors.push("PASSIVE_EXCEPTION_NOT_TRANSFERABLE");
  if (passiveId === getRacialPassiveId(actor) || takenIds.has(passiveId)) errors.push("PASSIVE_DUPLICATE");
  if (state.availableGrantedSlots < 1) errors.push("AWAKENING_GRANT_UNAVAILABLE");
  return { passive, errors };
}

export function validateAwakeningSelection(actor, passiveId, options = {}) {
  const state = getAwakeningState(actor, options);
  const { passive, errors } = selectionErrors(passiveId, {
    actor: actorWithRaceOverride(actor, options.raceIdOverride),
    state,
    takenIds: new Set(state.selections.map(selection => selection.passiveId))
  });
  return Object.freeze({ eligible: errors.length === 0, errors: Object.freeze(errors), state, passive });
}

function getUser(userId) {
  if (typeof game.users?.get === "function") return game.users.get(userId);
  return Array.from(game.users ?? []).find(user => user.id === userId) ?? null;
}

// P1-E4A-03: identidad y rol GM del solicitante se releen en cada frontera
// (entrada, dentro de la cola del actor, tras resolver el documento y justo
// antes de persistir). Un rol retirado durante una espera rechaza sin escribir.
function assertRequesterIsGM(requestingUserId, message) {
  const id = String(requestingUserId ?? "");
  const user = id ? getUser(id) : null;
  if (!user || String(user.id) !== id || user.isGM !== true) {
    throw Object.assign(new Error(message), { reasonCode: "AWAKENING_FORBIDDEN" });
  }
  return user;
}

const GRANT_FORBIDDEN = "Sólo un GM puede otorgar un Despertar.";
const SELECTION_FORBIDDEN = "Sólo un GM puede modificar un Despertar.";

export async function grantAwakeningSlotAuthoritative(payload = {}, {
  requestingUserId = game.user?.id,
  trustedActor = null
} = {}) {
  const allowed = new Set(["actorUuid", "transactionId", "reason", "source"]);
  const unexpected = Object.keys(payload).filter(key => !allowed.has(key));
  if (unexpected.length) throw new Error(`Payload de Despertar inválido: ${unexpected.join(", ")}.`);
  const user = assertRequesterIsGM(requestingUserId, GRANT_FORBIDDEN);
  // P1-E4A-04: el Primary se fija al recibir el pedido; si cambia mientras
  // espera o antes de enviar la escritura, este cliente ya no escribe.
  const authority = liveAuthorityScope();
  const actor = trustedActor?.uuid === payload.actorUuid
    ? trustedActor
    : await fromUuid(String(payload.actorUuid ?? ""));
  if (!actor) throw new Error("No se encontró el Actor para otorgar Despertar.");
  assertRequesterIsGM(requestingUserId, GRANT_FORBIDDEN);
  const source = payload.source ?? "normalNarrative";
  if (!["normalNarrative", "gmOverride"].includes(source)) {
    throw new Error("El source del grant GM no es válido.");
  }
  const grantId = `gm:${payload.transactionId}`;
  const grantPersisted = canonicalActor => array(canonicalActor.system?.awakening?.grants)
    .some(grant => grant?.grantId === grantId && grant?.source === source);

  const receipt = await runActorResourceTransaction(actor, {
    transactionId: payload.transactionId,
    origin: "awakening-grant",
    tracksWrites: true,
    // P1-E4A-02: un resultado ambiguo se completa sólo si el cupo de este
    // transactionId está persistido; si no, sigue en revisión sin reescribir.
    reconcileFromState: (canonicalActor, persisted) => {
      const intent = persisted.checkpoints?.[AWAKENING_GRANT_INTENT];
      if (!intent || intent.grantId !== grantId || !grantPersisted(canonicalActor)) return null;
      return { authorized: true, changed: true, grantId, reconciled: true, state: getAwakeningState(canonicalActor) };
    }
  }, async (canonicalActor, { beforeWrite, checkpoint }) => {
    assertRequesterIsGM(requestingUserId, GRANT_FORBIDDEN);
    authority.assert();
    const state = getAwakeningState(canonicalActor);
    // Sólo cuentan los cupos válidos: uno racial de otra Raza no bloquea al GM.
    if (state.validSlots >= state.capacity) {
      throw new Error("La capacidad de Despertar del Actor ya está completa.");
    }
    const persisted = array(canonicalActor.system?.awakening?.grants);
    if (persisted.some(grant => grant.grantId === grantId)) {
      return { authorized: true, changed: false, grantId, state };
    }
    const grant = {
      grantId,
      source,
      sourcePassiveId: null,
      grantedAtLevel: levelOf(canonicalActor),
      grantedBy: user.id,
      grantedAt: Date.now(),
      reason: String(payload.reason ?? "")
    };
    await beforeWrite();
    // Intención durable antes del efecto.
    await checkpoint(AWAKENING_GRANT_INTENT, { grantId, source, before: persisted.length });
    let dispatched = false;
    let updateResult;
    try {
      updateResult = await authoritativeWrite(authority, "awakening:grant", () => {
        // Frontera inmediata: sin esperas entre estas lecturas y el envío.
        assertRequesterIsGM(requestingUserId, GRANT_FORBIDDEN);
        dispatched = true;
        return canonicalActor.update({
          "system.awakening.grants": [...persisted, grant]
        }, { [AWAKENING_INTERNAL_UPDATE_OPTION]: true });
      });
    } catch (error) {
      // Autoridad o permiso perdidos antes del envío: sin efecto, el recibo
      // no bloquea al Primary siguiente. Después del envío: en revisión.
      if (!dispatched && (isAuthorityLoss(error) || error?.reasonCode === "AWAKENING_FORBIDDEN")) {
        error.transactionRolledBack = true;
      }
      throw error;
    }
    // P1-E4A-02: confirmar el efecto persistido antes de emitir un éxito.
    if (!grantPersisted(canonicalActor)) {
      const unchanged = array(canonicalActor.system?.awakening?.grants).length === persisted.length;
      if (updateResult === null || updateResult === undefined || updateResult === false) {
        throw writeOutcomeError("AWAKENING_WRITE_NOT_APPLIED",
          "La escritura del cupo de Despertar fue cancelada o no produjo cambios; no se otorgó.",
          { rolledBack: unchanged });
      }
      throw writeOutcomeError("AWAKENING_WRITE_UNCONFIRMED",
        "No se pudo confirmar que el cupo de Despertar quedara persistido.", { rolledBack: false });
    }
    return { authorized: true, changed: true, grantId, grant, state: getAwakeningState(canonicalActor) };
  });
  return rejectFailedReplay(receipt, "Ese transactionId corresponde a un otorgamiento de Despertar que no se aplicó.");
}

const AWAKENING_GRANT_INTENT = "awakening-grant-intent";

// El reenvío de un intento fallido devuelve su sobre de error: nunca es un
// éxito y se informa como rechazo explícito.
function rejectFailedReplay(receipt, message) {
  if (receipt?.ok === false) {
    throw Object.assign(new Error(message), {
      reasonCode: receipt.reasonCode ?? "TRANSACTION_FAILED",
      transactionId: receipt.transactionId
    });
  }
  return receipt;
}

const SELECTION_OPERATIONS = Object.freeze(["choose", "confirm", "discard"]);

const SELECTION_ERROR_MESSAGES = Object.freeze({
  PASSIVE_UNKNOWN: "La pasiva elegida no existe.",
  PASSIVE_LEVEL_LOCKED: "El personaje no alcanza el nivel que requiere la pasiva.",
  PASSIVE_EXCEPTION_NOT_TRANSFERABLE: "Celestial y Subyugador no pueden elegirse como Despertar.",
  PASSIVE_DUPLICATE: "El personaje ya tiene esa pasiva.",
  AWAKENING_GRANT_UNAVAILABLE: "El personaje no tiene un cupo de Despertar disponible.",
  AWAKENING_SELECTION_NOT_PENDING: "No hay una selección pendiente de confirmar con esos datos.",
  TRANSACTION_CONFLICT: "El transactionId ya fue utilizado por otra selección."
});

function selectionError(reasonCode) {
  return Object.assign(new Error(SELECTION_ERROR_MESSAGES[reasonCode]), { reasonCode });
}

function normalizeSelectionPayload(payload) {
  const operation = payload.operation;
  if (!SELECTION_OPERATIONS.includes(operation)) throw new Error("La operación de Despertar es inválida.");
  // Al elegir, el cupo lo asigna la autoridad: el cliente no puede proponerlo.
  const allowed = ["actorUuid", "transactionId", "operation", "passiveId",
    ...(operation === "choose" ? ["reason"] : ["grantId"])];
  const unexpected = Object.keys(payload).filter(key => !allowed.includes(key));
  if (unexpected.length) throw new Error(`Payload de Despertar inválido: ${unexpected.join(", ")}.`);
  return {
    operation,
    passiveId: String(payload.passiveId ?? "").trim(),
    requestedGrantId: operation === "choose" ? null : String(payload.grantId ?? "").trim(),
    reason: String(payload.reason ?? "")
  };
}

// Devuelve las selecciones resultantes sin escribir, o lanza el primer rechazo.
function planSelectionUpdate(actor, request, userId) {
  const { operation, passiveId, requestedGrantId, reason } = request;
  const state = getAwakeningState(actor);
  if (operation === "choose") {
    const { errors } = validateAwakeningSelection(actor, passiveId);
    if (errors.length) throw selectionError(errors[0]);
    const [grantId] = state.freeGrantIds;
    return {
      grantId,
      selections: [...state.selections, {
        passiveId,
        grantId,
        selectedAtLevel: levelOf(actor),
        selectedBy: userId,
        selectedAt: Date.now(),
        reason,
        activationVersion: AWAKENING_ACTIVATION_VERSION
      }]
    };
  }

  const index = state.selections.findIndex(selection =>
    selection.passiveId === passiveId && selection.grantId === requestedGrantId &&
    !isAwakeningSelectionConfirmed(selection));
  if (index < 0) throw selectionError("AWAKENING_SELECTION_NOT_PENDING");
  if (operation === "discard") {
    return { grantId: requestedGrantId, selections: state.selections.filter((_entry, position) => position !== index) };
  }

  const { errors } = selectionErrors(passiveId, {
    actor,
    state,
    takenIds: new Set(state.selections.filter(isAwakeningSelectionConfirmed).map(selection => selection.passiveId))
  });
  if (errors.length) throw selectionError(errors[0]);
  const grantId = state.freeGrantIds.includes(requestedGrantId) ? requestedGrantId : state.freeGrantIds[0];
  return {
    grantId,
    selections: state.selections.map((selection, position) => position === index
      ? { ...selection, grantId, activationVersion: AWAKENING_ACTIVATION_VERSION }
      : selection)
  };
}

// Huella estable de las selecciones: identifica lo que se quiso escribir y lo
// que quedó persistido, sin depender del orden de claves ni de campos que el
// modelo pueda normalizar.
export function awakeningSelectionsFingerprint(selections) {
  return JSON.stringify(array(selections).map(selection => [
    String(selection?.passiveId ?? ""),
    String(selection?.grantId ?? ""),
    Number(selection?.activationVersion ?? 0),
    String(selection?.selectedBy ?? ""),
    Number(selection?.selectedAtLevel ?? 0)
  ]));
}

const AWAKENING_WRITE_INTENT = "awakening-write-intent";

function writeOutcomeError(reasonCode, message, { rolledBack }) {
  return Object.assign(new Error(message), {
    reasonCode,
    // Sólo con el estado previo intacto y la escritura terminada sin
    // excepción se sabe que no hubo efecto; si no, queda en revisión.
    ...(rolledBack ? { transactionRolledBack: true } : {})
  });
}

function selectionReceipt(request, grantId) {
  return {
    authorized: true,
    changed: true,
    operation: request.operation,
    passiveId: request.passiveId,
    requestedGrantId: request.requestedGrantId,
    grantId
  };
}

export async function updateAwakeningSelectionAuthoritative(payload = {}, {
  requestingUserId = game.user?.id,
  trustedActor = null
} = {}) {
  const request = normalizeSelectionPayload(payload);
  const user = assertRequesterIsGM(requestingUserId, SELECTION_FORBIDDEN);
  const authority = liveAuthorityScope();
  const actor = trustedActor?.uuid === payload.actorUuid
    ? trustedActor
    : await fromUuid(String(payload.actorUuid ?? ""));
  if (!actor) throw new Error("No se encontró el Actor para modificar su Despertar.");
  assertRequesterIsGM(requestingUserId, SELECTION_FORBIDDEN);

  const receipt = await runActorResourceTransaction(actor, {
    transactionId: payload.transactionId,
    origin: "awakening-selection",
    tracksWrites: true,
    // Recuperación de un resultado ambiguo (excepción tras el envío, relevo
    // de Primary): se completa sólo si el estado persistido es exactamente
    // la intención registrada. Estado previo o distinto: sigue en revisión.
    reconcileFromState: (canonicalActor, persisted) => {
      const intent = persisted.checkpoints?.[AWAKENING_WRITE_INTENT];
      if (!intent || intent.operation !== request.operation || intent.passiveId !== request.passiveId ||
          intent.requestedGrantId !== request.requestedGrantId) return null;
      const current = awakeningSelectionsFingerprint(canonicalActor.system?.awakening?.selections);
      return current === intent.planned ? { ...selectionReceipt(request, intent.grantId), reconciled: true } : null;
    }
  }, async (canonicalActor, { beforeWrite, checkpoint }) => {
    assertRequesterIsGM(requestingUserId, SELECTION_FORBIDDEN);
    authority.assert();
    const plan = planSelectionUpdate(canonicalActor, request, user.id);
    const before = awakeningSelectionsFingerprint(canonicalActor.system?.awakening?.selections);
    const planned = awakeningSelectionsFingerprint(plan.selections);
    let dispatched = false;
    let updateResult;
    try {
      await beforeWrite();
      // Intención durable antes del efecto: permite reconciliar por evidencia.
      await checkpoint(AWAKENING_WRITE_INTENT, {
        operation: request.operation,
        passiveId: request.passiveId,
        requestedGrantId: request.requestedGrantId,
        grantId: plan.grantId,
        before,
        planned
      });
      updateResult = await authoritativeWrite(authority, "awakening:selection", () => {
        // Frontera inmediata: sin esperas entre esta lectura y el envío.
        assertRequesterIsGM(requestingUserId, SELECTION_FORBIDDEN);
        dispatched = true;
        return canonicalActor.update({
          "system.awakening.selections": plan.selections
        }, { [AWAKENING_INTERNAL_UPDATE_OPTION]: true });
      });
    } catch (error) {
      // Autoridad perdida antes de enviar la escritura: no hubo efecto y el
      // recibo no debe bloquear al personaje para el Primary siguiente.
      // Una excepción después del envío es ambigua y queda en revisión.
      if (!dispatched && (isAuthorityLoss(error) || error?.reasonCode === "AWAKENING_FORBIDDEN")) {
        error.transactionRolledBack = true;
      }
      throw error;
    }
    // P1-E4A-01: confirmar el efecto persistido antes de emitir un éxito.
    const after = awakeningSelectionsFingerprint(canonicalActor.system?.awakening?.selections);
    if (after !== planned) {
      const unchanged = after === before;
      if (updateResult === null || updateResult === undefined || updateResult === false) {
        throw writeOutcomeError("AWAKENING_WRITE_NOT_APPLIED",
          "La escritura del Despertar fue cancelada o no produjo cambios; no se registró la selección.",
          { rolledBack: unchanged });
      }
      throw writeOutcomeError("AWAKENING_WRITE_UNCONFIRMED",
        "No se pudo confirmar que la selección de Despertar quedara persistida.",
        { rolledBack: false });
    }
    return selectionReceipt(request, plan.grantId);
  });
  rejectFailedReplay(receipt, "Ese transactionId corresponde a un intento de Despertar que no se aplicó.");
  // Un reenvío devuelve el recibo guardado: debe ser de esta misma selección.
  if (receipt.authorized === true && (receipt.operation !== request.operation ||
      receipt.passiveId !== request.passiveId || receipt.requestedGrantId !== request.requestedGrantId)) {
    throw selectionError("TRANSACTION_CONFLICT");
  }
  return receipt;
}

export function guardActorAwakeningUpdate(_actor, changes, options = {}) {
  if (options[AWAKENING_INTERNAL_UPDATE_OPTION] === true) return true;
  for (const key of Object.keys(changes ?? {})) {
    if (key === "system.awakening" || key.startsWith("system.awakening.")) delete changes[key];
  }
  if (changes?.system?.awakening) delete changes.system.awakening;
  return Object.keys(changes ?? {}).length > 0;
}

let installed = false;
export function installAwakeningAuthorityHooks() {
  if (installed) return;
  preUpdateActorDispatcher.subscribe("awakening.guard", guardActorAwakeningUpdate, {
    priority: 8,
    critical: true
  });
  installed = true;
}
