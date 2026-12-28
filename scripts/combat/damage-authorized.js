import {
  MTROL_BODY_ROLL_TABLE,
  MTROL_BODY_SLOT_LABELS
} from "../constants/body-slots.js";

import {
  destroyEquippedItem
} from "../items/item-destruction-engine.js";

import {
  getEquipmentItemForSlot
} from "../items/item-invariants.js";

import {
  mtrolCreateRollMessage
} from "../rolls/chat-rolls.js";

import {
  applyDamageToHpAuthoritative,
  restoreActorResourceAuthoritative
} from "../actors/actor-resource-service.js";

import { transactionCoordinator } from "../runtime/runtime-foundation.js";
import { authoritativeWrite, isAuthorityLoss } from "../runtime/authority-boundary.js";
import { applicableDamageSteps } from "../actions/damage-execution.js";
import { logger } from "../utils/logger.js";
import { getCombatantForActor, getTurnContext } from "./turn-system.js";
import { createEffectContext } from "../effects/effect-context.js";
import { resolveEffects } from "../effects/effect-resolver.js";
import {
  MTROL_EFFECT_ATTRIBUTE_KEYS,
  MTROL_EFFECT_PHASES
} from "../effects/effect-types.js";

// =========================
// MTROL - DAMAGE AUTHORIZED
// =========================
// Este archivo contiene funciones ejecutadas por el GM client.
// Los jugadores pueden solicitar daño por socket,
// pero los updates reales del mundo los aplica el GM.
// =========================

function toNumber(value) {
  if (value === null || value === undefined || value === "") return 0;

  const n = Number(
    String(value).replace(",", ".")
  );

  return Number.isFinite(n) ? n : 0;
}

function getDeathUpdateOptions(targetTokenDocument) {
  return {
    mtrolDeathTargetTokenUuid: targetTokenDocument?.uuid ?? null
  };
}

function createDamageTransactionId(prefix) {
  return `${prefix}:${globalThis.foundry?.utils?.randomID?.() ?? crypto.randomUUID()}`;
}

// =========================
// LEGACY - DAÑO SIMPLE
// =========================

async function aplicarDanioAutorizadoLegacy({
  attackerActor,
  targetActor,
  targetTokenDocument,
  payload
}) {
  if (!game.user.isGM) return;

  const danio =
    Number(payload?.danio ?? 0);

  const slot =
    payload?.slot ?? null;

  if (!targetActor || !Number.isFinite(danio) || danio <= 0) {
    logger.warn("DAMAGE", "authorized damage rejected", {
      actorUuid: attackerActor?.uuid ?? null,
      targetActorUuid: targetActor?.uuid ?? null,
      tokenUuid: targetTokenDocument?.uuid ?? null,
      status: "rejected",
      reasonCode: "DAMAGE_PAYLOAD_INVALID"
    });
    return;
  }

  const hpActual =
    Number(targetActor.system?.vitales?.hp?.value ?? 0);

  let danioRestante =
    danio;

  let itemDefensivo =
    null;

  let defensaActual =
    0;

  let defensaNueva =
    0;

  let itemDestruido =
    false;

  if (slot) {
    const referencedItem =
      getEquipmentItemForSlot(targetActor, slot);

    if (
      referencedItem?.type === "objeto" &&
      Number(referencedItem.system?.defensa ?? 0) > 0
    ) {
      itemDefensivo = referencedItem;
    }

    if (itemDefensivo) {
      defensaActual =
        Number(itemDefensivo.system.defensa ?? 0);

      if (danio >= defensaActual) {
        danioRestante =
          danio - defensaActual;

        defensaNueva =
          0;

        itemDestruido =
          true;

        await destroyEquippedItem({
          actor: targetActor,
          item: itemDefensivo,
          slot,
          reason: "daño autorizado",
          createChatMessage: false
        });

      } else {
        defensaNueva =
          defensaActual - danio;

        danioRestante =
          0;

        await itemDefensivo.update({
          "system.defensa": defensaNueva
        });
      }
    }
  }

  const hpWrite = await applyDamageToHpAuthoritative(targetActor, danioRestante, {
    transactionId: createDamageTransactionId("damage-simple"),
    updateOptions: getDeathUpdateOptions(targetTokenDocument)
  });
  const hpNuevo = hpWrite.hpAfter;

  await mtrolCreateRollMessage({
    speaker: ChatMessage.getSpeaker({
      actor: attackerActor
    }),

    mtrolCard: {
      family: "damage",
      state: "normal",
      title: "Daño aplicado",
      categoryLabel: "Daño autorizado",
      formula: String(danio),
      total: danio,
      icon: attackerActor?.img ?? ""
    },

    content: `
      <div class="mtrol-chat-card">
        <h2>Daño aplicado</h2>

        <p><b>Atacante:</b> ${attackerActor?.name ?? "Desconocido"}</p>
        <p><b>Objetivo:</b> ${targetActor.name}</p>
        <p><b>Daño total:</b> ${danio}</p>

        ${slot ? `<p><b>Zona:</b> ${slot}</p>` : ""}

        ${itemDefensivo ? `<p><b>Armadura:</b> ${itemDefensivo.name}</p>` : ""}

        ${itemDefensivo ? `<p><b>Defensa:</b> ${defensaActual} → ${defensaNueva}</p>` : ""}

        ${itemDestruido ? `<p><b>Resultado:</b> Armadura destruida</p>` : ""}

        <p><b>Daño a HP:</b> ${danioRestante}</p>

        ${
          hpNuevo <= 0
            ? `<div class="mtrol-combat-alert death">${targetActor.name} ha muerto</div>`
            : ""
        }
      </div>
    `
  });
}

// =========================
// NUEVO - DAÑO LOCALIZADO AUTORITATIVO
// =========================

async function aplicarDanioLocalizadoAutorizadoLegacy({
  attackerActor = null,
  targetActor = null,
  targetTokenDocument = null,
  payload = {}
} = {}) {
  if (!game.user.isGM) return null;

  if (!attackerActor || !targetActor) {
    logger.warn("DAMAGE", "localized damage rejected", {
      actorUuid: attackerActor?.uuid ?? null,
      targetActorUuid: targetActor?.uuid ?? null,
      tokenUuid: targetTokenDocument?.uuid ?? null,
      status: "rejected",
      reasonCode: "DAMAGE_ACTOR_INVALID"
    });
    return null;
  }

  const danioFinal =
    Math.max(0, toNumber(payload?.danio ?? 0));

  const numeroLocalizacion =
    Number(payload?.numeroLocalizacion ?? 5);

  const slotObjetivo =
    payload?.slot ??
    MTROL_BODY_ROLL_TABLE[numeroLocalizacion] ??
    "pecho";

  const labelLocalizacion =
    payload?.zona ??
    MTROL_BODY_SLOT_LABELS[slotObjetivo] ??
    slotObjetivo;

  if (danioFinal <= 0) {
    logger.warn("DAMAGE", "localized damage rejected", {
      actorUuid: attackerActor.uuid,
      targetActorUuid: targetActor.uuid,
      tokenUuid: targetTokenDocument?.uuid ?? null,
      status: "rejected",
      reasonCode: "DAMAGE_VALUE_INVALID"
    });
    return null;
  }

  const itemId =
    targetActor.system?.equipamiento?.[slotObjetivo] ?? "";

  const item =
    itemId ? targetActor.items.get(itemId) : null;

  const hpActual =
    Number(targetActor.system?.vitales?.hp?.value ?? 0);

  const resultado = {
    numeroLocalizacion,
    slot: slotObjetivo,
    zona: labelLocalizacion,
    item: item?.name ?? null,
    defensaInicial: 0,
    defensaFinal: 0,
    danioOriginal: danioFinal,
    danioAbsorbido: 0,
    hpPerdido: 0,
    itemDestruido: false,
    hpAnterior: hpActual,
    hpNuevo: hpActual
  };

  if (!item) {
    const hpWrite = await applyDamageToHpAuthoritative(targetActor, danioFinal, {
      transactionId: createDamageTransactionId("damage-localized-unarmored"),
      updateOptions: getDeathUpdateOptions(targetTokenDocument)
    });
    const hpNuevo = hpWrite.hpAfter;

    resultado.hpPerdido =
      danioFinal;

    resultado.hpNuevo =
      hpNuevo;
  }

  if (item) {
    const defensaActual =
      Math.max(0, toNumber(item.system?.defensa ?? 0));

    resultado.defensaInicial =
      defensaActual;

    const danioAbsorbido =
      Math.min(defensaActual, danioFinal);

    const danioSobrante =
      Math.max(0, danioFinal - defensaActual);

    const defensaNueva =
      Math.max(0, defensaActual - danioFinal);

    resultado.danioAbsorbido =
      danioAbsorbido;

    resultado.defensaFinal =
      defensaNueva;

    resultado.hpPerdido =
      danioSobrante;

    if (defensaNueva <= 0) {
      resultado.itemDestruido =
        true;

      await destroyEquippedItem({
        actor: targetActor,
        item,
        slot: slotObjetivo,
        reason: "daño localizado autorizado",
        createChatMessage: false
      });
    } else {
      await item.update({
        "system.defensa": defensaNueva
      });
    }

    if (danioSobrante > 0) {
      const hpWrite = await applyDamageToHpAuthoritative(targetActor, danioSobrante, {
        transactionId: createDamageTransactionId("damage-localized-armored"),
        updateOptions: getDeathUpdateOptions(targetTokenDocument)
      });
      const hpNuevo = hpWrite.hpAfter;

      resultado.hpNuevo =
        hpNuevo;
    }
  }

  return resultado;
}

function commandResult(transactionId, result, reasonCode = null) {
  return {
    ok: reasonCode === null,
    transactionId,
    status: "completed",
    changed: Boolean(result?.hpPerdido || result?.danioAbsorbido),
    result,
    reasonCode
  };
}

async function rollLocalization() {
  const roll = await new Roll("1d10").evaluate();
  return Number(roll.total ?? 5);
}

export function resolveAuthorizedDamageMitigation({
  attackerActor = null,
  targetActor = null,
  damage = 0,
  combatId = null,
  mitigationPolicy = "standard"
} = {}) {
  // El combate es el de la acción, no el que el GM tenga a la vista.
  const turnContext = getTurnContext(combatId ? game.combats?.get?.(combatId) ?? game.combat : game.combat);
  const isCombat = Boolean(
    turnContext.combatId &&
    (!combatId || combatId === turnContext.combatId) &&
    getCombatantForActor(targetActor, turnContext.combat)
  );
  const context = createEffectContext({
    phase: MTROL_EFFECT_PHASES.DAMAGE_MITIGATION,
    sourceActor: attackerActor,
    targetActor,
    rawDamage: Math.max(0, toNumber(damage)),
    currentDamage: Math.max(0, toNumber(damage)),
    isCombat,
    combatId: isCombat ? turnContext.combatId : null,
    mitigationPolicy
  });
  return { context, resolution: resolveEffects(context) };
}

export function resolveAfterDamageEffects({
  sourceActor = null,
  targetActor = null,
  damageApplied = 0,
  damageSourceAttribute = null,
  parentTransactionId = null
} = {}) {
  const canonicalAttribute = MTROL_EFFECT_ATTRIBUTE_KEYS.includes(damageSourceAttribute)
    ? damageSourceAttribute
    : null;
  const context = createEffectContext({
    phase: MTROL_EFFECT_PHASES.AFTER_DAMAGE_APPLIED,
    sourceActor,
    targetActor,
    currentDamage: Math.max(0, Number(damageApplied) || 0),
    damageSourceAttribute: canonicalAttribute,
    metadata: { parentTransactionId }
  });
  return { context, resolution: resolveEffects(context) };
}

export async function applyAfterDamageEffects({
  sourceActor = null,
  targetActor = null,
  damageApplied = 0,
  damageSourceAttribute = null,
  parentTransactionId,
  authority = null
} = {}) {
  const resolved = resolveAfterDamageEffects({
    sourceActor,
    targetActor,
    damageApplied,
    damageSourceAttribute,
    parentTransactionId
  });
  const operations = [];
  const diagnostics = [...resolved.resolution.diagnostics];

  for (const intent of resolved.resolution.resourceIntents) {
    const transactionId = [
      parentTransactionId,
      "effect",
      intent.passiveId,
      intent.effectIndex,
      intent.resource
    ].join(":");
    try {
      const receipt = await restoreActorResourceAuthoritative(
        sourceActor,
        intent.resource,
        intent.amount,
        {
          transactionId,
          origin: "passive-effect",
          parentTransactionId,
          authority
        }
      );
      operations.push(Object.freeze({
        ...intent,
        parentTransactionId,
        transactionId,
        resourceBefore: receipt.before,
        resourceAfter: receipt.after,
        resourceDelta: receipt.restored,
        replayed: receipt.replayed === true
      }));
    } catch (error) {
      // Un Primary relevado no sigue con el próximo recurso.
      if (authority && (isAuthorityLoss(error) || !authority.holds())) throw error;
      const diagnostic = Object.freeze({
        code: "AFTER_DAMAGE_RESOURCE_FAILED",
        passiveId: intent.passiveId,
        effectType: intent.effectType,
        parentTransactionId,
        transactionId,
        error: error.message,
        reasonCode: error.reasonCode ?? "RESOURCE_RESTORE_FAILED"
      });
      diagnostics.push(diagnostic);
      logger.errorOnce?.("EFFECT", "after-damage resource restore failed", diagnostic, {
        key: `after-damage-resource:${transactionId}`
      });
    }
  }

  return Object.freeze({
    ...resolved.resolution,
    operations: Object.freeze(operations),
    diagnostics: Object.freeze(diagnostics)
  });
}

/**
 * CANONICAL: única ruta autoritativa de mutación de daño. Con `authority` cada
 * escritura revalida su frontera; con `execution` además deja constancia de cada
 * paso y sólo se reconcilia con esa constancia (FORGE-01 E1).
 */
export async function aplicarDanioCanonicoAutorizado({
  attackerActor = null,
  targetActor = null,
  targetTokenDocument = null,
  payload = {},
  transactionId = payload?.transactionId ?? null,
  authority = null,
  execution = null
} = {}) {
  if (!game.user?.isGM) throw new Error("Solo el Primary GM puede aplicar daño.");
  if (!targetActor) throw new Error("No se encontró el Actor objetivo.");
  const rawDamage = Math.max(0, toNumber(payload?.danio ?? payload?.damage ?? payload?.total ?? 0));
  const damageSourceAttribute = MTROL_EFFECT_ATTRIBUTE_KEYS.includes(payload?.damageSourceAttribute)
    ? payload.damageSourceAttribute
    : null;
  const rootId = String(transactionId || createDamageTransactionId("damage"));
  const scope = game.combat ? { combat: game.combat, actor: targetActor } : { actor: targetActor };
  const boundary = (label, write) => authority ? authoritativeWrite(authority, label, write) : write();

  const damageReceipt = await transactionCoordinator.execute(scope, {
    transactionId: rootId,
    command: "damage.apply",
    authority,
    metadata: {
      ...(execution ? {
        executionVersion: execution.version,
        damageVariant: execution.damageVariant ?? null,
        formula: execution.formula ?? null,
        inherited: execution.inherited === true
      } : {}),
      sourceActorUuid: attackerActor?.uuid ?? null,
      targetActorUuid: targetActor.uuid,
      sourceItemUuid: payload?.sourceItemUuid ?? null,
      damageDomain: payload?.damageDomain ?? payload?.damageType ?? null,
      damageSourceAttribute,
      rawDamage
    },
    prepare: async () => {
      const localizationNumber = payload?.slot
        ? Number(payload?.numeroLocalizacion ?? 0)
        : Number(payload?.numeroLocalizacion ?? await rollLocalization());
      const slot = payload?.slot ?? MTROL_BODY_ROLL_TABLE[localizationNumber] ?? "pecho";
      const armor = getEquipmentItemForSlot(targetActor, slot);
      const durabilityBefore = armor?.type === "objeto"
        ? Math.max(0, toNumber(armor.system?.defensa ?? 0))
        : 0;
      const absorbed = Math.min(durabilityBefore, rawDamage);
      const hpBefore = Number(targetActor.system?.vitales?.hp?.value ?? 0);
      const postArmorDamage = Math.max(0, rawDamage - absorbed);
      const mitigation = resolveAuthorizedDamageMitigation({
        attackerActor,
        targetActor,
        damage: postArmorDamage,
        combatId: payload?.combatId ?? null,
        mitigationPolicy: payload?.mitigationPolicy ?? "standard"
      });
      const hpDamage = mitigation.resolution.value;
      return {
        localization: {
          roll: localizationNumber || null,
          slot,
          label: payload?.zona ?? MTROL_BODY_SLOT_LABELS[slot] ?? slot
        },
        armorItemUuid: armor?.uuid ?? null,
        armorItemId: armor?.id ?? null,
        armorName: armor?.name ?? null,
        durabilityBefore,
        durabilityAfter: Math.max(0, durabilityBefore - rawDamage),
        absorbed,
        postArmorDamage,
        effectResolution: mitigation.resolution,
        hpBefore,
        hpDamage,
        hpAfter: Math.max(0, hpBefore - hpDamage)
      };
    },
    apply: async ({ prepared, checkpoint }) => {
      let destroyedItemUuid = null;
      const armor = prepared.armorItemId ? targetActor.items?.get?.(prepared.armorItemId) : null;
      const steps = applicableDamageSteps(prepared);
      const evidence = { armor: null, hp: null };
      if (!armor && steps.armor && execution) {
        evidence.armor = { armorItemUuid: prepared.armorItemUuid, skipped: "missing" };
        await checkpoint("armor-applied", evidence.armor);
      }
      if (armor && steps.armor) {
        if (execution) await checkpoint("armor-write-intent", { armorItemUuid: prepared.armorItemUuid });
        if (prepared.durabilityAfter <= 0) {
          await destroyEquippedItem({
            actor: targetActor,
            item: armor,
            slot: prepared.localization.slot,
            reason: "damage canonical",
            createChatMessage: false,
            boundary
          });
          destroyedItemUuid = prepared.armorItemUuid;
        } else {
          await boundary("item:durability", () => armor.update({ "system.defensa": prepared.durabilityAfter }));
        }
        evidence.armor = {
          armorItemUuid: prepared.armorItemUuid,
          durabilityAfter: prepared.durabilityAfter,
          destroyedItemUuid
        };
        await checkpoint("armor-applied", evidence.armor);
      }
      if (steps.hp) {
        if (execution) await checkpoint("hp-write-intent", { hpAfter: prepared.hpAfter });
        await boundary("actor:hp", () => targetActor.update({
          "system.vitales.hp.value": prepared.hpAfter
        }, getDeathUpdateOptions(targetTokenDocument)));
        evidence.hp = { hpAfter: prepared.hpAfter };
        await checkpoint("hp-applied", evidence.hp);
      }
      const result = {
        numeroLocalizacion: prepared.localization.roll,
        slot: prepared.localization.slot,
        zona: prepared.localization.label,
        item: prepared.armorName,
        defensaInicial: prepared.durabilityBefore,
        defensaFinal: prepared.durabilityAfter,
        danioOriginal: rawDamage,
        danioAbsorbido: prepared.absorbed,
        danioMitigadoPasiva: prepared.postArmorDamage - prepared.hpDamage,
        effectResolution: prepared.effectResolution,
        hpPerdido: prepared.hpDamage,
        itemDestruido: Boolean(destroyedItemUuid),
        destroyedItemUuid,
        hpAnterior: prepared.hpBefore,
        hpNuevo: prepared.hpAfter,
        // Los checkpoints se descartan al compactar el recibo; esto los resume.
        ...(execution ? { execution: { version: execution.version, ...evidence } } : {})
      };
      logger.info("DAMAGE", "damage transaction completed", {
        transactionId: rootId,
        targetUuid: targetActor.uuid,
        hpBefore: prepared.hpBefore,
        hpAfter: prepared.hpAfter
      });
      return commandResult(rootId, result);
    },
    reconcile: async receipt => {
      const prepared = receipt.prepared;
      if (!prepared) return { resolved: false };
      const applied = receipt.checkpoints ?? {};
      const steps = applicableDamageSteps(prepared);
      // Que el valor coincida no prueba que lo haya escrito esta operación.
      if (receipt.executionVersion != null &&
          ((steps.armor && !applied["armor-applied"]) || (steps.hp && !applied["hp-applied"]))) return { resolved: false };
      const hpNow = Number(targetActor.system?.vitales?.hp?.value ?? 0);
      const armorNow = prepared.armorItemId ? targetActor.items?.get?.(prepared.armorItemId) : null;
      const armorApplied = receipt.executionVersion != null || prepared.durabilityBefore <= 0 ||
        (prepared.durabilityAfter <= 0 ? !armorNow : Number(armorNow?.system?.defensa) === prepared.durabilityAfter);
      const hpApplied = receipt.executionVersion != null || prepared.hpDamage <= 0 || hpNow === prepared.hpAfter;
      if (!armorApplied || !hpApplied) return { resolved: false };
      return { resolved: true, result: receipt.result ?? commandResult(rootId, {
        numeroLocalizacion: prepared.localization.roll,
        slot: prepared.localization.slot,
        zona: prepared.localization.label,
        item: prepared.armorName,
        defensaInicial: prepared.durabilityBefore,
        defensaFinal: prepared.durabilityAfter,
        danioOriginal: rawDamage,
        danioAbsorbido: prepared.absorbed,
        danioMitigadoPasiva: prepared.postArmorDamage - prepared.hpDamage,
        effectResolution: prepared.effectResolution,
        hpPerdido: prepared.hpDamage,
        itemDestruido: prepared.durabilityAfter <= 0 && prepared.durabilityBefore > 0,
        destroyedItemUuid: prepared.durabilityAfter <= 0 ? prepared.armorItemUuid : null,
        hpAnterior: prepared.hpBefore,
        hpNuevo: prepared.hpAfter,
        ...(receipt.executionVersion != null ? { execution: {
          version: receipt.executionVersion,
          armor: steps.armor ? applied["armor-applied"] : null,
          hp: steps.hp ? applied["hp-applied"] : null
        } } : {})
      }) };
    }
  });

  const domainResult = damageReceipt?.result ?? damageReceipt;
  if (domainResult?.afterDamageEffects) return damageReceipt;
  const damageApplied = Math.max(
    0,
    Number(domainResult?.hpAnterior ?? 0) - Number(domainResult?.hpNuevo ?? 0)
  );
  const afterDamageEffects = await applyAfterDamageEffects({
    sourceActor: attackerActor,
    targetActor,
    damageApplied,
    damageSourceAttribute,
    parentTransactionId: rootId,
    authority
  });

  const enrichedReceipt = damageReceipt?.result
    ? {
        ...damageReceipt,
        result: {
          ...damageReceipt.result,
          damageSourceAttribute,
          afterDamageEffects
        }
      }
    : {
        ...damageReceipt,
        damageSourceAttribute,
        afterDamageEffects
      };
  const resourceFailure = afterDamageEffects.diagnostics.some(
    diagnostic => diagnostic.code === "AFTER_DAMAGE_RESOURCE_FAILED"
  );
  if (!resourceFailure && damageReceipt?.result) {
    return transactionCoordinator.amendCompletedResult(scope, rootId, completed => ({
      ...completed,
      result: {
        ...completed.result,
        damageSourceAttribute,
        afterDamageEffects
      }
    }), authority ? { ...authority.guarded, authority } : {});
  }

  return enrichedReceipt;
}

/** DEPRECATED compatibility wrapper. */
export async function aplicarDanioAutorizado(args = {}) {
  return aplicarDanioCanonicoAutorizado(args);
}

/** DEPRECATED compatibility wrapper. */
export async function aplicarDanioLocalizadoAutorizado(args = {}) {
  return aplicarDanioCanonicoAutorizado(args);
}
