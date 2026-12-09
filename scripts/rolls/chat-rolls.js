// =========================
// MTROL - CHAT ROLLS
// =========================
// Presentacion compartida de Rolls ya evaluados.
// Este helper nunca evalua ni modifica una tirada.
// =========================

import {
  buildMtrolCardMetadata
} from "../ui/chat-card-assets.js";
import { logger } from "../utils/logger.js";
import { authoritativeWrite, resolveAuthorityScope } from "../runtime/authority-boundary.js";
import {
  mtrolMostrarDados,
  mtrolRollYaMostrado
} from "./dice-engine.js";

function normalizeEntry(entry) {
  if (!entry) return null;

  if (entry.roll) {
    return {
      roll: entry.roll,
      label: entry.label ?? null
    };
  }

  return {
    roll: entry,
    label: null
  };
}

export function mtrolSerializeRoll(roll) {
  if (!roll) return null;

  if (typeof roll.toJSON === "function") {
    const serialized =
      roll.toJSON();

    if (typeof serialized !== "string") {
      return serialized;
    }

    try {
      return JSON.parse(serialized);
    } catch (_error) {
      return serialized;
    }
  }

  if (typeof roll.toObject === "function") {
    return roll.toObject();
  }

  return typeof roll === "object" ? roll : null;
}

export function mtrolSerializeRolls(rolls = []) {
  return (Array.isArray(rolls) ? rolls : [rolls])
    .map(mtrolSerializeRoll)
    .filter(Boolean);
}

export function mtrolRestoreRoll(serializedRoll) {
  if (!serializedRoll) return null;

  if (typeof serializedRoll.render === "function") {
    return serializedRoll;
  }

  try {
    const rollData =
      typeof serializedRoll === "string"
        ? JSON.parse(serializedRoll)
        : serializedRoll;

    if (!Array.isArray(rollData?.terms)) {
      return null;
    }

    if (
      typeof serializedRoll === "string" &&
      typeof Roll?.fromJSON === "function"
    ) {
      return Roll.fromJSON(serializedRoll);
    }

    if (typeof Roll?.fromData !== "function") {
      return null;
    }

    return Roll.fromData(rollData);
  } catch (error) {
    logger.warn("CHAT_ROLL", "evaluated Roll restoration failed", {
      command: "chat-roll.restore",
      status: "fallback",
      reasonCode: "CHAT_ROLL_RESTORE_FAILED",
      error
    });

    return null;
  }
}

export function mtrolRestoreRolls(serializedRolls = []) {
  return (Array.isArray(serializedRolls) ? serializedRolls : [serializedRolls])
    .map(mtrolRestoreRoll)
    .filter(Boolean);
}

export async function mtrolPrepareChatRolls(entries = []) {
  const normalizedEntries =
    (Array.isArray(entries) ? entries : [entries])
      .map(normalizeEntry)
      .filter(entry => entry?.roll);

  const rolls =
    normalizedEntries.map(entry => entry.roll);

  const rendered = [];

  for (const [index, entry] of normalizedEntries.entries()) {
    if (typeof entry.roll.render !== "function") continue;

    const rollHTML =
      await entry.roll.render(
        entry.label
          ? { flavor: entry.label }
          : {}
      );

    rendered.push(`
      <div class="mtrol-roll-block" data-mtrol-roll-index="${index}">
        ${rollHTML}
      </div>
    `);
  }

  return {
    rolls,
    html: rendered.join("")
  };
}

function rollHasDice(roll) {
  return (roll?.dice ?? []).some(die => (die?.results ?? []).length > 0);
}

export async function mtrolCreateRollMessage(data = {}, options = {}) {
  // R6 autoridad: guard opcional validado justo antes de ChatMessage.create
  // (tras la espera de animación); no se reenvía a Foundry.
  // R7: `mtrolAuthority` (AuthorityScope) o `mtrolWriteGuard` (R6) → frontera
  // `authoritativeWrite`. Sin ninguno: tirada ordinaria (contrato previo).
  const { mtrolWriteGuard = null, mtrolAuthority = null, ...createOptions } = options ?? {};
  const scope = resolveAuthorityScope({ authority: mtrolAuthority, assertAuthority: mtrolWriteGuard });
  const {
    mtrolCard = null,
    ...baseMessageData
  } = data;

  const hasRolls =
    Array.isArray(baseMessageData.rolls) && baseMessageData.rolls.length > 0;

  let messageData =
    hasRolls || mtrolCard
      ? {
          ...baseMessageData,
          flags: {
            ...(baseMessageData.flags ?? {}),
            mtrol: {
              ...(baseMessageData.flags?.mtrol ?? {}),
              rollCard: buildMtrolCardMetadata(
                mtrolCard ?? {},
                baseMessageData.rolls ?? []
              )
            }
          }
        }
      : baseMessageData;

  // Por defecto el ChatMessage es la fuente canónica de visualización (v1.4.2):
  // Dice So Nice observa sus Rolls una sola vez en cada cliente conectado.
  // CORE-01: si una cadena crítica ya animó dado por dado alguno de estos
  // Rolls (showForRoll sincronizado), se animan aquí los Rolls restantes y el
  // mensaje se crea con flags["dice-so-nice"].skip (flag por mensaje, leído en
  // cada cliente; DSN >= 6, API "Skip animation for a specific message").
  // R2: "mostrado" = entrega emitida (confirmada o ambigua: false, rechazo o
  // timeout); esos Rolls nunca se reintentan. Sólo los "not-started" o nunca
  // intentados se animan aquí, una vez y con espera acotada.
  const rolls = hasRolls ? baseMessageData.rolls : [];

  if (rolls.some(mtrolRollYaMostrado)) {
    await Promise.all(
      rolls
        .filter(roll => !mtrolRollYaMostrado(roll) && rollHasDice(roll))
        .map(roll => mtrolMostrarDados(roll))
    );

    messageData = {
      ...messageData,
      flags: {
        ...(messageData.flags ?? {}),
        "dice-so-nice": {
          ...(messageData.flags?.["dice-so-nice"] ?? {}),
          skip: true
        }
      }
    };
  }

  if (scope) return authoritativeWrite(scope, "chatMessage:create:roll", () => ChatMessage.create(messageData, createOptions));
  return ChatMessage.create(messageData, createOptions);
}
