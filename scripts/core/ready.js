import {
  installMtrolDebugApi
} from "./debug.js";

import {
  initializeTradeAuthority,
  recoverTradeTransactionsAuthoritative
} from "../trade/trade-authority.js";

import {
  reconcileActiveTurn
} from "../combat/turn-system.js";

import {
  hydratePendingActionsFromRuntime,
  recoverPendingActionPresentation
} from "../actions/action-engine.js";
import { recoverDamageExecutions } from "../actions/action-damage-engine.js";

import {
  recoveryCoordinator
} from "../runtime/runtime-foundation.js";

import {
  isPrimaryActiveGM
} from "./socket-requests.js";

import { AuthorityBoundaryError, authorityService } from "./authority-service.js";
import { isAuthorityLoss } from "../runtime/transaction-coordinator.js";
import { createAuthorityScope } from "../runtime/authority-boundary.js";

import {
  logger
} from "../utils/logger.js";

import { recoverMovementTransactions } from "../combat/movement-service.js";
import { createGroundReceiptScope } from "../ground/ground-receipt-scope.js";
import { GROUND_RECOVERABLE_COMMANDS, recoverGroundTransaction } from "../runtime/ground-commands.js";
import { registerRecoveryStep, runRecoveryExtensions } from "../runtime/recovery-extensions.js";
import { recoverTurnAdvanceMarks } from "../runtime/turn-advance-recovery.js";

import {
  migrateCompetencyTechnicalIds
} from "../migrations/competency-technical-id-migration.js";

import {
  migrateRaceIdentities
} from "../migrations/race-identity-migration.js";
import { migrateAwakeningFoundation } from "../migrations/awakening-foundation-migration.js";

let recoveryHooksInstalled = false;

// =========================
// R5 — CONTRATO DE AUTORIDAD DEL RECOVERY
// =========================
// Resolución única: authorityService.resolvePrimaryGM() (GM activo de id menor),
// la misma que usan socket-requests, TransactionCoordinator y los dominios. No
// se usa game.users.activeGM (rol y luego id): mezclar ambas podría dar dos
// Primary distintos con GMs de rol diferente (Assistant GM vs Game Master).
// Cada pase crea un write context (createWriteContext) y valida con
// validateWriteContext + identidad local antes de cada paso, operación y
// escritura efectiva (writeGuard dentro de la cola del repositorio).

let observedPrimaryId = null;
let authorityEvaluationScheduled = false;
let authorityRecoveryRunning = null;
let authorityRecoveryRerun = false;
let lastPassAborted = false;
let passAuthority = null; // autoridad del pase en curso (null: sin primacía)


// R7: un AuthorityScope por pase. Valida identidad local + validateWriteContext
// y viaja como `{ authority }` a cada paso hasta la frontera efectiva.
function createRecoveryAuthority() {
  if (!authorityService.isPrimaryGM()) return null;
  const context = authorityService.createWriteContext();
  const service = {
    validateWriteContext(candidate) {
      if (String(game.user?.id ?? "") !== candidate.authorityUserId) {
        throw new AuthorityBoundaryError("Este cliente no es el Primary GM del pase de recovery.", "NOT_PRIMARY_GM");
      }
      return authorityService.validateWriteContext(candidate);
    }
  };
  const scope = createAuthorityScope(context, { service, origin: "recovery" });
  return { context, scope, assertAuthority: scope.assert, holds: () => scope.holds() };
}

function actorRuntimeTargets() {
  // Include loaded synthetic Actors; their receipts belong to the Token Actor,
  // not to the base world Actor. This list is rebuilt, never authoritative RAM.
  const actors = new Map();
  for (const actor of Array.from(game.actors?.values?.() ?? game.actors ?? [])) {
    if (actor?.uuid) actors.set(actor.uuid, actor);
  }
  for (const scene of Array.from(game.scenes?.values?.() ?? game.scenes ?? [])) {
    for (const token of Array.from(scene.tokens?.values?.() ?? scene.tokens ?? [])) {
      if (token.actor?.uuid) actors.set(token.actor.uuid, token.actor);
    }
  }
  return actors.values();
}

async function recoverActorRuntime(authority = passAuthority) {
  return recoveryCoordinator.recoverActorTransactions(actorRuntimeTargets(), {
    isPrimaryGM: Boolean(authority),
    assertAuthority: authority?.assertAuthority ?? null,
    authority: authority?.scope ?? null,
    notify: message => ui.notifications?.warn?.(message)
  });
}

async function recoverActiveCombatRuntime(authority = passAuthority) {
  if (!game.combat) return null;
  recoveryCoordinator.configure({
    hydrateCache: hydratePendingActionsFromRuntime,
    recoverPresentation: recoverPendingActionPresentation
  });
  // Sin autoridad: ruta de solo lectura (hidrata la caché local del cliente).
  return recoveryCoordinator.recover(game.combat, {
    authorityUserId: game.user?.id ?? null,
    isPrimaryGM: Boolean(authority),
    assertAuthority: authority?.assertAuthority ?? null,
    authority: authority?.scope ?? null,
    notify: message => ui.notifications?.warn?.(message)
  });
}

async function recoverMovementRuntime(authority = passAuthority) {
  if (!authority) return null;
  authority.assertAuthority();
  // R7: `authority` (scope) + formas R6 para compatibilidad antes/después de A5.
  return recoverMovementTransactions(game.combat, {
    authority: authority.scope,
    authorityContext: authority.context,
    assertAuthority: authority.assertAuthority
  });
}

async function recoverGroundRuntime(authority = passAuthority) {
  return recoveryCoordinator.recoverGroundTransactions(game.scenes, {
    isPrimaryGM: Boolean(authority),
    assertAuthority: authority?.assertAuthority ?? null,
    authority: authority?.scope ?? null,
    commands: GROUND_RECOVERABLE_COMMANDS,
    readRuntime: scene => {
      const scope = createGroundReceiptScope(scene.id);
      return scope.repository.read(scope.target);
    },
    recoverTransaction: (sceneId, transactionId, options = {}) =>
      recoverGroundTransaction(sceneId, transactionId, {}, { authority: options.authority ?? null }),
    notify: message => ui.notifications?.warn?.(message)
  });
}

// R9: observación ≠ programación. La observación (AuthorityService) es
// inmediata en cada evento y nunca se consolida: cada transición del Primary
// abre una época nueva y caduca para siempre los scopes anteriores, aunque la
// primacía vuelva antes de la evaluación diferida (A→B→A). La programación del
// recovery sí se consolida y sólo arranca un pase ante un cambio efectivo de
// Primary o tras un pase abortado por pérdida de autoridad (re-ejecución).
function evaluateAuthorityChange() {
  authorityService.observeAuthority();
  // Se evalúa en una tarea diferida: Foundry asigna `user.active` y emite
  // `userConnected`; el orden entre ambos en el mismo tick no condiciona el
  // resultado y varios eventos del mismo tick se consolidan en una evaluación.
  if (authorityEvaluationScheduled) return;
  authorityEvaluationScheduled = true;
  queueMicrotask(() => {
    authorityEvaluationScheduled = false;
    const previous = observedPrimaryId;
    const current = authorityService.resolvePrimaryGM()?.id ?? null;
    observedPrimaryId = current;
    const self = game.user?.id ?? null;
    if (!self || current !== self) return; // este cliente no es Primary
    if (previous === self && !lastPassAborted) return; // sin relevo efectivo
    startRecoveryPass("primary-acquired");
  });
}

function installRuntimeRecoveryHooks() {
  if (recoveryHooksInstalled) return;
  recoveryHooksInstalled = true;
  // W3-INFRA R3: detección (sólo lectura) de marcas de avance huérfanas.
  registerRecoveryStep("turn-advance-marks", () => recoverTurnAdvanceMarks(passAuthority, {
    combats: game.combats ?? (game.combat ? [game.combat] : []),
    logger,
    notify: message => ui.notifications?.warn?.(message)
  }));
  // FORGE-01 E1: ejecuciones de daño interrumpidas y turnos por cerrar.
  registerRecoveryStep("damage-execution", authority => recoverDamageExecutions(authority.scope, {
    combats: game.combat ? [game.combat] : []
  }));
  // Foundry v14 entrega conexión/desconexión por el socket `userActivity`
  // (`user.active` + `userConnected`); `updateUser{active}` queda como vía
  // redundante. Ninguno dispara recovery salvo adquisición efectiva de primacía.
  Hooks.on("userConnected", () => evaluateAuthorityChange());
  Hooks.on("updateUser", (_user, changes) => {
    if ("active" in (changes ?? {})) evaluateAuthorityChange();
  });
}

async function runRecoveryPass(reason) {
  // Pasos aislados (un fallo de dominio no aborta los siguientes). La pérdida
  // de autoridad detiene el pase: no hay escrituras nuevas y el Primary
  // siguiente (o este cliente al recuperar la primacía) reconcilia.
  const authority = createRecoveryAuthority();
  passAuthority = authority;
  lastPassAborted = false;
  // Línea observable en runtime: un pase por arranque o por adquisición de primacía.
  logger.info("RECOVERY", "recovery pass started", { reason, primary: Boolean(authority) });
  const steps = [
    ["combat", () => recoverActiveCombatRuntime()],
    ["movement", () => recoverMovementRuntime()],
    ["actor", () => recoverActorRuntime()],
    ["ground", () => recoverGroundRuntime()]
  ];
  for (const [step, run] of steps) {
    if (authority && !authority.holds()) { lastPassAborted = true; break; }
    try {
      const result = await run();
      if (result?.authorityLost) { lastPassAborted = true; break; }
    } catch (error) {
      if (isAuthorityLoss(error)) { lastPassAborted = true; break; }
      logger.error("RECOVERY", "authority recovery step failed", {
        reason, step, combatId: game.combat?.id ?? null, error: error.message
      });
    }
  }
  // W3-INFRA R3: pasos de dominio registrados, aislados entre sí; la pérdida
  // de autoridad corta el pase como en los pasos base.
  if (!lastPassAborted) {
    const extensions = await runRecoveryExtensions(authority, { reason });
    if (extensions.authorityLost) lastPassAborted = true;
  }
  passAuthority = null;
  if (lastPassAborted) {
    logger.warn("RECOVERY", "recovery pass stopped: authority expired", { reason });
  }
}

function startRecoveryPass(reason) {
  // Serialización: nunca dos pases a la vez; las peticiones durante un pase se
  // consolidan en una única re-ejecución, solo si este cliente sigue siendo Primary.
  if (authorityRecoveryRunning) { authorityRecoveryRerun = true; return authorityRecoveryRunning; }
  authorityRecoveryRunning = runRecoveryPass(reason).finally(() => {
    authorityRecoveryRunning = null;
    const rerun = authorityRecoveryRerun || lastPassAborted;
    authorityRecoveryRerun = false;
    observedPrimaryId = authorityService.resolvePrimaryGM()?.id ?? null;
    if (rerun && authorityService.isPrimaryGM()) startRecoveryPass("authority-rerun");
  });
  return authorityRecoveryRunning;
}

// =========================
// MTROL - READY
// =========================

export async function readyMtrol() {

  // =====================================
  // API GLOBAL
  // =====================================

  game.mtrol = game.mtrol || {};

  installMtrolDebugApi();
  if (isPrimaryActiveGM()) {
    await migrateCompetencyTechnicalIds();
    await migrateRaceIdentities();
    await migrateAwakeningFoundation();
  }
  const tradeAuthority = await initializeTradeAuthority();
  if (tradeAuthority.primary) await recoverTradeTransactionsAuthoritative();
  await reconcileActiveTurn();
  // Recovery de arranque: mismo pase serializado que el relevo (sin solape).
  observedPrimaryId = authorityService.resolvePrimaryGM()?.id ?? null;
  installRuntimeRecoveryHooks();
  await startRecoveryPass("startup");
}
