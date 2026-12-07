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

import {
  recoveryCoordinator
} from "../runtime/runtime-foundation.js";

import {
  isPrimaryActiveGM
} from "./socket-requests.js";

import {
  logger
} from "../utils/logger.js";

import { recoverMovementTransactions } from "../combat/movement-service.js";
import { createGroundReceiptScope } from "../ground/ground-receipt-scope.js";
import { recoverGroundDropTransaction } from "../runtime/ground-commands.js";

import {
  migrateCompetencyTechnicalIds
} from "../migrations/competency-technical-id-migration.js";

import {
  migrateRaceIdentities
} from "../migrations/race-identity-migration.js";
import { migrateAwakeningFoundation } from "../migrations/awakening-foundation-migration.js";

let recoveryHooksInstalled = false;
let authorityRecoveryScheduled = false;

async function recoverActorRuntime() {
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
  return recoveryCoordinator.recoverActorTransactions(actors.values(), {
    isPrimaryGM: isPrimaryActiveGM(), notify: message => ui.notifications?.warn?.(message)
  });
}

async function recoverActiveCombatRuntime() {
  if (!game.combat) return null;
  recoveryCoordinator.configure({
    hydrateCache: hydratePendingActionsFromRuntime,
    recoverPresentation: recoverPendingActionPresentation
  });
  return recoveryCoordinator.recover(game.combat, {
    authorityUserId: game.user?.id ?? null,
    isPrimaryGM: isPrimaryActiveGM(),
    notify: message => ui.notifications?.warn?.(message)
  });
}

async function recoverGroundRuntime() {
  return recoveryCoordinator.recoverGroundTransactions(game.scenes, {
    isPrimaryGM: isPrimaryActiveGM(),
    readRuntime: scene => {
      const scope = createGroundReceiptScope(scene.id);
      return scope.repository.read(scope.target);
    },
    recoverTransaction: (sceneId, transactionId) => recoverGroundDropTransaction(sceneId, transactionId),
    notify: message => ui.notifications?.warn?.(message)
  });
}

function installRuntimeRecoveryHooks() {
  if (recoveryHooksInstalled) return;
  recoveryHooksInstalled = true;
  // R4: Foundry v14 entrega conexión/desconexión por el socket `userActivity`
  // (`user.active` + `userConnected`); `active` no es campo persistido del User
  // y `updateUser` nunca lo trae. Se conserva `updateUser` como vía redundante.
  Hooks.on("userConnected", () => scheduleAuthorityRecovery());
  Hooks.on("updateUser", (_user, changes) => {
    if ("active" in (changes ?? {})) scheduleAuthorityRecovery();
  });
}

let authorityRecoveryRunning = null;
let authorityRecoveryRerun = false;

function scheduleAuthorityRecovery() {
  // La primacía se evalúa en la tarea diferida (no en el hook): el orden entre
  // `user.active`/`activeGM` y el disparo del hook no condiciona el resultado.
  if (authorityRecoveryRunning) { authorityRecoveryRerun = true; return; }
  if (authorityRecoveryScheduled) return;
  authorityRecoveryScheduled = true;
  queueMicrotask(() => {
    authorityRecoveryScheduled = false;
    if (!isPrimaryActiveGM()) return;
    authorityRecoveryRunning = runAuthorityRecovery().finally(() => {
      authorityRecoveryRunning = null;
      if (authorityRecoveryRerun) { authorityRecoveryRerun = false; scheduleAuthorityRecovery(); }
    });
  });
}

async function runAuthorityRecovery() {
  // Cada paso es independiente: un fallo previo no impide recoverActorRuntime().
  // Cada paso re-evalúa isPrimaryActiveGM() y el dominio valida autoridad antes
  // de cada escritura.
  const steps = [
    ["combat", () => recoverActiveCombatRuntime()],
    ["movement", () => recoverMovementTransactions(game.combat)],
    ["actor", () => recoverActorRuntime()],
    ["ground", () => recoverGroundRuntime()]
  ];
  for (const [step, run] of steps) {
    try {
      await run();
    } catch (error) {
      logger.error("RECOVERY", "authority change recovery failed", {
        step,
        combatId: game.combat?.id ?? null,
        error: error.message
      });
    }
  }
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
  installRuntimeRecoveryHooks();
  await recoverActiveCombatRuntime();
  await recoverMovementTransactions(game.combat);
  await recoverActorRuntime();
  await recoverGroundRuntime();
}
