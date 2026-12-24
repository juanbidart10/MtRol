import {
  mtrolCreateRollMessage,
  mtrolPrepareChatRolls,
  mtrolRestoreRolls
} from "../rolls/chat-rolls.js";
import { authoritativeWrite, resolveAuthorityScope } from "../runtime/authority-boundary.js";

export const REACTION_MOVEMENT_ACTION = "mtrol-close-reaction-movement";
export const RESPONSE_DECISION_ACTION = "mtrol-response-decision";

export function escapeHTML(value) {
  return foundry.utils.escapeHTML(String(value ?? ""));
}

// R6 autoridad: `assertAuthority` (opcional, lanza si la autoridad del pase de
// recovery caducó) se valida tras cada await y justo antes de cada escritura.
// R7: también `{ authority }` (AuthorityScope); la escritura pasa por la frontera
// `authoritativeWrite`. Sin scope: contrato previo de la oposición viva.
function presentationWrite(scope, label, write) {
  return scope ? authoritativeWrite(scope, label, write) : write();
}

export async function createPendingActionMessage(pendingAction, { assertAuthority = null, authority = null } = {}) {
  const scope = resolveAuthorityScope({ authority, assertAuthority });
  const actor = pendingAction.sourceActorUuid
    ? await fromUuid(pendingAction.sourceActorUuid)
    : null;
  return presentationWrite(scope, "chatMessage:create:pending", () => ChatMessage.create({
    user: pendingAction.sourceUserId ?? game.user?.id,
    speaker: actor ? ChatMessage.getSpeaker({ actor }) : undefined,
    content: buildResolutionContent(pendingAction, pendingAction.result),
    flags: { mtrol: {
      pendingActionId: pendingAction.id,
      transactionId: pendingAction.createTransactionId ?? null,
      presentationType: "opposition-pending"
    } }
  }));
}

export function findPendingActionMessage(pendingActionId, presentationType) {
  if (!pendingActionId) return null;
  const messages = game.messages?.contents ?? (game.messages?.[Symbol.iterator] ? Array.from(game.messages) : []);
  return messages.find(message =>
    message.flags?.mtrol?.pendingActionId === pendingActionId &&
    message.flags?.mtrol?.presentationType === presentationType
  ) ?? null;
}

function canShowDamageButton(pendingAction, result) {
  return pendingAction.status === "resolved" &&
    pendingAction.winnerResolutionResult === "damage" &&
    pendingAction.damage?.available === true &&
    pendingAction.damage?.rolled !== true &&
    pendingAction.damage?.status === "available" &&
    pendingAction.damage?.mode === "enabled" &&
    Boolean(pendingAction.targetActorUuid || pendingAction.targetTokenUuid);
}

function canShowReactionMovementButton(pendingAction) {
  return pendingAction.status === "resolved" &&
    pendingAction.reactionMovement?.status === "available";
}

const RESPONSE_LABELS = { DEFENSE: "Defensa", DODGE: "Esquiva", COUNTERATTACK: "Contraataque" };
const CONSEQUENCE_LABELS = { damage: "Daño", movement: "Movimiento", defense: "Ataque evitado",
  utility: "Utilidad", state: "Estado", control: "Control", none: "Sin consecuencia" };
const MODE_LABELS = { attack: "Ataque", movement: "Movimiento", "recover-mp": "Recuperar MP",
  "astral-projection": "Proyección astral" };

const REVIEW_LABELS = {
  NO_EFFECTS: "No hay registro de débito ni de tirada.",
  DEBIT_AMBIGUOUS: "No se pudo confirmar si el MP se cobró.",
  DEBITED_NOT_ROLLED: "El MP se cobró y no hay registro de tirada.",
  ROLL_AMBIGUOUS: "La tirada empezó y su resultado no quedó registrado.",
  ROLL_DURABLE: "La tirada quedó registrada y se conserva.",
  RESOLUTION_AMBIGUOUS: "Se interrumpió mientras se resolvía; puede haber efectos aplicados.",
  RESOLVED_DURABLE: "El resultado quedó registrado completo."
};
const DECISION_LABELS = { resume: "CONTINUAR", reroll: "AUTORIZAR NUEVA TIRADA", cancel: "CANCELAR OPOSICIÓN", adjudicate: "CONFIRMAR" };
const COST_ISSUES = { missing: "recibo ausente", unreadable: "recibo ilegible", contradictory: "registros contradictorios", unconfirmed: "escritura sin confirmar" };
const MP_LABELS = { debited: "MP COBRADO", "not-debited": "MP NO COBRADO" };

function buildDecisionButton(pendingAction, { generation, decision, mpDecision = null, cost = null, confirmStop = false }) {
  const label = [cost ? `${DECISION_LABELS[decision]} DÉBITO ${cost.number}` : DECISION_LABELS[decision], mpDecision ? MP_LABELS[mpDecision] : null,
    confirmStop ? "CONFIRMO QUE EL GM ANTERIOR SE DETUVO" : null].filter(Boolean).join(" · ");
  return `<button type="button" data-action="${RESPONSE_DECISION_ACTION}" data-pending-action-id="${escapeHTML(pendingAction.id)}"
    data-decision="${decision}" data-generation="${escapeHTML(generation)}" data-mp-decision="${mpDecision ?? ""}"
    data-cost-transaction-id="${escapeHTML(cost?.transactionId ?? "")}"
    data-previous-stopped="${confirmStop}">${label}</button>`;
}

// FG-H12: los botones sólo quedan activos para el Primary GM (ver el handler).
function buildResponseReview(pendingAction) {
  const review = pendingAction.responseReview;
  const attempt = pendingAction.responseAttempt;
  if (pendingAction.status === "waiting-defense" && attempt?.state === "authorized") {
    return attempt.durableRoll
      ? `<p>El GM autorizó retomar la respuesta con la tirada registrada.</p>${buildDecisionButton(pendingAction,
          { generation: Number(attempt.generation) - 1, decision: "resume" })}`
      : `<p>El GM autorizó retomar la respuesta con la misma habilidad.${attempt.paid ? " El MP ya está cobrado." : ""}</p>`;
  }
  if (pendingAction.status !== "recovery-required" || !review) return "";
  const mpOptions = review.needsMpDecision ? Object.keys(MP_LABELS) : [null];
  const costs = (review.ambiguousCosts ?? []).map((cost, index) => ({ ...cost, number: index + 1 }));
  const buttons = review.allowed.flatMap(decision => (decision === "adjudicate" ? costs : [null])
    .flatMap(cost => mpOptions.map(mpDecision => buildDecisionButton(pendingAction, {
      generation: review.generation, decision, mpDecision, cost, confirmStop: review.needsStopConfirmation
    }))));
  const costList = costs.length ? `<p>Débitos sin confirmar:</p><ul>${costs.map(cost => `<li>Débito ${cost.number}${
    cost.costoTotal == null ? "" : ` (${escapeHTML(cost.costoTotal)} MP)`}: ${escapeHTML(COST_ISSUES[cost.issue] ?? "sin confirmar")}
    · ${escapeHTML(cost.transactionId)}</li>`).join("")}</ul>${costs.length > 1
    ? "<p>Confirmá cada débito por separado. Después se puede cancelar la oposición.</p>" : ""}` : "";
  return `<p>Respuesta interrumpida. ${REVIEW_LABELS[review.classification] ?? ""} No se repite nada automáticamente.</p>
    ${review.needsStopConfirmation ? "<p>No consta que el GM que la ejecutaba se haya detenido. Verificalo antes de decidir.</p>" : ""}
    ${costList}${buttons.join("\n")}`;
}

export const DAMAGE_TURN_DECISION_ACTION = "mtrol-damage-turn-decision";

// Muestra sólo lo persistido en el derecho; no resuelve ninguna fórmula.
function buildDamageFormula(pendingAction) {
  const { damage } = pendingAction;
  if (pendingAction.winnerResolutionResult !== "damage" || !damage?.damageVariant || !damage.formula) return "";
  const label = damage.damageVariant === "COUNTERATTACK" ? "Daño en contraataque" : "Daño";
  return `<p>${label}: <strong>${escapeHTML(damage.formula)}</strong>${damage.inherited ? " (heredada de la normal)" : ""}</p>`;
}

const DAMAGE_MP_LABELS = { debited: "cobrado", "not-debited": "no cobrado", none: "sin costo" };
const DAMAGE_STEPS = { destiny: "Dharma/Karma", armor: "Armadura", hp: "HP", effects: "Efectos posteriores" };
const DAMAGE_STEP_LABELS = { applied: "aplicado", skipped: "sin objeto que dañar", "not-applicable": "no corresponde",
  "not-started": "sin aplicar", unconfirmed: "sin confirmar", contradictory: "registros contradictorios", unknown: "sin registro" };

function buildDamageEvidence(damage) {
  const evidence = damage?.recoveryEvidence;
  if (!evidence) return "";
  const roll = evidence.roll === "durable" ? evidence.fumble ? "registrada, pifia" : `registrada, total ${evidence.total}`
    : evidence.roll === "unconfirmed" ? "empezada, sin resultado registrado" : "no empezó";
  const steps = Object.entries(DAMAGE_STEPS)
    .map(([key, label]) => `${label}: ${DAMAGE_STEP_LABELS[evidence.steps?.[key]] ?? "sin registro"}`);
  return `<ul>${[`MP: ${DAMAGE_MP_LABELS[evidence.mp] ?? "sin confirmar"}`, `Tirada: ${roll}`, ...steps]
    .map(line => `<li>${escapeHTML(line)}</li>`).join("")}</ul>`;
}

function buildDamageTurnReview(pendingAction) {
  if (pendingAction.damage?.execution?.turnClose?.state !== "review") return "";
  const button = (decision, label) => `<button type="button" data-action="${DAMAGE_TURN_DECISION_ACTION}"
    data-pending-action-id="${escapeHTML(pendingAction.id)}" data-decision="${decision}">${label}</button>`;
  return `<p>No se pudo confirmar si el turno avanzó. No se vuelve a avanzar solo: el GM debe verificarlo en el combate.</p>
    ${button("advanced", "EL TURNO YA AVANZÓ")}
    ${button("not-advanced", "EL TURNO NO AVANZÓ")}`;
}

export function buildResolutionContent(pendingAction, result = pendingAction.result, rollsHTML = "") {
  const p = pendingAction;
  const source = p.sourceActorName ?? "Iniciador";
  const target = p.targetActorName ?? "Objetivo";
  const capability = RESPONSE_LABELS[p.responseDeclaration?.selectedCapability] ?? "Respuesta";
  const damageAvailable = canShowDamageButton(p, result);
  const movementAvailable = canShowReactionMovementButton(p);
  const status = p.status === "cancelled" ? "Cancelada"
    : p.status === "recovery-required" ? "Requiere revisión del GM"
    : p.status === "waiting-defense" ? "Esperando respuesta"
    : p.status === "resolving" ? "Resolviendo oposición"
    : damageAvailable ? "Esperando lanzamiento de daño"
    : p.damage?.status === "rolling" ? "Lanzando daño"
    : p.damage?.status === "recovery-required" ? "Daño requiere revisión del GM"
    : p.damage?.status === "close-pending" ? "Cierre de daño pendiente (GM)"
    : movementAvailable ? "Esperando movimiento o renuncia" : "Resuelta";
  const winner = result ? (result.success ? source : target) : null;
  const winnerItem = result ? (result.success ? p.sourceItemName : p.responseItemName ?? p.defenseItemName) : null;
  const consequence = CONSEQUENCE_LABELS[p.winnerResolutionResult] ?? "Resultado aplicado";
  const damageSource = p.damage?.sourceActorUuid === p.targetActorUuid ? target : source;
  const damageTarget = p.damage?.targetActorUuid === p.sourceActorUuid ? source : target;
  const response = p.responseDeclaration || p.defenderRoll
    ? `<p><strong>${escapeHTML(target)} — ${escapeHTML(p.responseItemName ?? p.defenseItemName ?? "Respuesta declarada")}</strong>
        ${escapeHTML(p.defenderRoll?.total ?? "—")}<br>Respuesta: ${escapeHTML(capability)}
        ${p.responseResolutionResult ? `<br>Consecuencia de respuesta: ${escapeHTML(CONSEQUENCE_LABELS[p.responseResolutionResult] ?? "Resultado aplicado")}` : ""}</p>`
    : `<p>VS <strong>${escapeHTML(target)}</strong></p>`;
  const waiting = p.status === "waiting-defense"
    ? `<p>Debe responder: <strong>${escapeHTML(target)}</strong></p><p>Respuestas válidas:
        ${(p.allowedResponses ?? []).map(value => RESPONSE_LABELS[value]).filter(Boolean).map(escapeHTML).join(" · ")}</p>` : "";
  const outcome = winner && !["cancelled", "recovery-required"].includes(p.status)
    ? `<p>Ganador: <strong>${escapeHTML(winner)} — ${escapeHTML(winnerItem ?? "Habilidad")}</strong></p>
       <p>Consecuencia: <strong>${escapeHTML(consequence)}</strong>${p.winnerResolutionResult === "damage" ? ` contra ${escapeHTML(damageTarget)}` : ""}</p>` : "";
  const tie = result?.tieBreaker ? `<p>Empate · 1d10: ${escapeHTML(result.tieBreaker.total)}. Ganador: ${escapeHTML(winner)}.</p>` : "";
  const damage = damageAvailable
    ? `<p>Ahora: ${escapeHTML(damageSource)} debe lanzar daño contra ${escapeHTML(damageTarget)}.</p>
       <button type="button" data-action="mtrol-resolved-damage" data-pending-action-id="${escapeHTML(p.id)}">LANZAR DAÑO</button>
       <button type="button" data-action="mtrol-cancel-damage" data-pending-action-id="${escapeHTML(p.id)}">CANCELAR DAÑO</button>` : "";
  const movement = movementAvailable
    ? `<p>Movimiento concedido: ${escapeHTML(p.reactionMovement.allowance ?? 0)} cuadro(s). ${escapeHTML(target)} puede mover o renunciar.</p>
       <button type="button" data-action="${REACTION_MOVEMENT_ACTION}" data-pending-action-id="${escapeHTML(p.id)}">NO MOVER</button>` : "";
  const canonicalMovement = p.movementGrant?.granted > 0
    ? `<p>${escapeHTML(p.movementGrant.targetActorName ?? "Actor")} obtiene ${escapeHTML(p.movementGrant.granted)} cuadro(s) de movimiento.</p>`
    : "";
  const error = damageAvailable && p.damage?.error ? "<p>No se pudo completar el daño. Reintentá el lanzamiento o solicitá revisión del GM.</p>" : "";
  const shield = p.shieldWear?.destroyed ? `<p>${escapeHTML(p.shieldWear.shieldName)} se rompe y queda destruido.</p>` : "";
  // CORE-01 R3: resultado desconocido ⇒ sin botón de lanzar (no se repite);
  // el GM revisa y cierra.
  const damageRecovery = p.damage?.status === "recovery-required"
    ? `<p>Resultado del daño desconocido: no se repetirá automáticamente. El GM debe revisar y cerrar.</p>
       ${buildDamageEvidence(p.damage)}
       <button type="button" data-action="mtrol-cancel-damage" data-pending-action-id="${escapeHTML(p.id)}">CERRAR DAÑO (GM)</button>` : "";
  // CORE-01 R5: cierre iniciado con el MP de la resolución sin resolver; el
  // GM decide sólo si la evidencia durable no alcanza.
  const pid = escapeHTML(p.id);
  const closeState = p.damage?.closure?.state;
  const damageClosePending = p.damage?.status === "close-pending"
    ? closeState === "awaiting-gm-mp-decision"
      ? `<p>Cierre pendiente: no hay evidencia durable del débito MP de la resolución. El GM debe decidir (no se reembolsa ni se descuenta MP).</p>
       <button type="button" data-action="mtrol-cancel-damage" data-pending-action-id="${pid}" data-mp-decision="debited">MP FUE DEBITADO</button>
       <button type="button" data-action="mtrol-cancel-damage" data-pending-action-id="${pid}" data-mp-decision="not-debited">MP NO FUE DEBITADO</button>`
      : `<p>Cierre pendiente (${escapeHTML(closeState ?? "en curso")}): el recibo MP de la resolución no está resuelto.</p>
       <button type="button" data-action="mtrol-cancel-damage" data-pending-action-id="${pid}">REINTENTAR CIERRE (GM)</button>`
    : "";
  const closed = p.damage?.status === "cancelled"
    ? p.damage?.cancellationReason === "gm-recovery-closed"
      ? "<p>Daño cerrado por GM tras revisión.</p>"
      : "<p>Daño cancelado por GM.</p>"
    : p.damage?.rolled === true ? "<p>Lanzamiento de daño completado.</p>" : "";
  return `<div class="mtrol-chat-card"><h2>OPOSICIÓN · ${escapeHTML(status)}</h2>
    <p><strong>${escapeHTML(source)} — ${escapeHTML(p.sourceItemName)}</strong><br>Resultado: ${escapeHTML(p.attackerRoll?.total ?? "—")}
    ${p.declaredMode ? `<br>Modo: ${escapeHTML(MODE_LABELS[p.declaredMode] ?? "Modo declarado")}` : ""}
    <br>Consecuencia configurada: ${escapeHTML(CONSEQUENCE_LABELS[p.resolutionResult] ?? "Resultado aplicado")}</p>
    ${response}${waiting}${buildResponseReview(p)}${rollsHTML}${tie}${outcome}${buildDamageFormula(p)}${canonicalMovement}${damage}${movement}${error}${damageRecovery}${damageClosePending}${shield}${closed}${buildDamageTurnReview(p)}</div>`;
}

function appendRestoredRollEntries(entries, serializedRolls, label) {
  for (const [index, roll] of mtrolRestoreRolls(serializedRolls).entries()) {
    entries.push({ roll, label: index === 0 ? label : `${label} · cadena ${index}` });
  }
}

export async function prepareResolutionChatRolls(pendingAction, result) {
  const entries = [];
  appendRestoredRollEntries(entries, pendingAction.attackerRoll?.rolls ?? [], "Tirada atacante");
  appendRestoredRollEntries(entries, pendingAction.defenderRoll?.rolls ?? [], "Tirada de respuesta");
  const tieBreakerRoll = result.tieBreaker?.roll ?? mtrolRestoreRolls(result.tieBreaker?.rollData ?? [])[0] ?? null;
  if (tieBreakerRoll) entries.push({ roll: tieBreakerRoll, label: "Desempate" });
  return mtrolPrepareChatRolls(entries);
}

export async function createInvalidDefenseMessage(actor, message) {
  await ChatMessage.create({
    speaker: actor ? ChatMessage.getSpeaker({ actor }) : undefined,
    content: `<div class="mtrol-chat-card mtrol-chat-warning"><h2>Defensa con escudos rechazada</h2><p>${escapeHTML(message)}</p></div>`
  });
}

export async function createResolutionMessage(pendingAction, result, { assertAuthority = null, authority = null } = {}) {
  const scope = resolveAuthorityScope({ authority, assertAuthority });
  const actor = pendingAction.sourceActorUuid ? await fromUuid(pendingAction.sourceActorUuid) : null;
  const target = pendingAction.targetActorUuid ? await fromUuid(pendingAction.targetActorUuid) : null;
  pendingAction.sourceActorName = actor?.name ?? "Atacante";
  pendingAction.targetActorName = target?.name ?? "Defensor";
  const chatRolls = await prepareResolutionChatRolls(pendingAction, result);
  const existing = game.messages?.get?.(pendingAction.resolutionMessageId ?? pendingAction.pendingMessageId);
  if (existing) {
    scope?.assert();
    pendingAction.resolutionMessageId = existing.id;
    return presentationWrite(scope, "chatMessage:update:resolution", () => existing.update({
      content: buildResolutionContent(pendingAction, result, chatRolls.html),
      rolls: chatRolls.rolls,
      flags: { ...(existing.flags ?? {}), mtrol: { ...(existing.flags?.mtrol ?? {}),
        presentationType: "opposition-resolution", damageStatus: pendingAction.damage?.status ?? "unavailable" } } }));
  }
  const sourceItem = actor?.items?.get?.(pendingAction.sourceItemId) ?? null;
  const resolutionState = ["attacker-fumble", "defender-fumble"].includes(result.reason)
    ? "fumble"
    : (["attacker-critical", "defender-critical"].includes(result.reason) ||
       pendingAction.attackerRoll?.isCritical === true || pendingAction.defenderRoll?.isCritical === true)
      ? "critical"
      : "normal";
  scope?.assert();
  const message = await mtrolCreateRollMessage({
    user: pendingAction.sourceUserId ?? game.user?.id,
    speaker: actor ? ChatMessage.getSpeaker({ actor }) : undefined,
    content: buildResolutionContent(pendingAction, result, chatRolls.html),
    rolls: chatRolls.rolls,
    mtrolCard: {
      family: result.success ? "attack" : "defense",
      state: resolutionState,
      title: "Resolución enfrentada",
      categoryLabel: "Oposición resuelta",
      formula: `Iniciador ${result.attackerTotal} vs Respuesta ${result.defenderTotal}`,
      total: result.success ? result.attackerTotal : result.defenderTotal,
      icon: sourceItem?.img ?? actor?.img ?? ""
    },
    flags: { mtrol: {
      pendingActionId: pendingAction.id,
      transactionId: pendingAction.resolutionTransactionId ?? null,
      presentationType: "opposition-resolution",
      damageStatus: pendingAction.damage?.status ?? "unavailable"
    } }
  }, scope ? { mtrolAuthority: scope } : {});
  pendingAction.resolutionMessageId = message?.id ?? null;
  return message;
}
