// =========================
// MTROL - DICE ENGINE
// =========================
// Reglas centrales de dados:
// - crítico
// - pifia
// - Dharma
// - Karma
// - cadenas críticas
// =========================

import {
  createDharmaDieId,
  finalizeDharmaCritical,
  resolveDharmaInitialDie
} from "./dharma-engine.js";
import { getDieComponentId } from "./attribute-roll-formula.js";
import { logger } from "../utils/logger.js";

// =========================
// DELAY CINEMÁTICO
// =========================
// CORE-01: 2.000 ms reales entre cada crítico y la evaluación de su
// siguiente dado. Inyectable por llamada (opción `sleep`) para tests.
// =========================

export const MTROL_CRITICAL_CHAIN_DELAY_MS = 2000;

function mtrolDelay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// CORE-01 R2 (C01/C02): la disponibilidad del motor no depende de Dice So
// Nice. Cada animación se espera como máximo MTROL_DICE_ANIMATION_TIMEOUT_MS
// y una cadena crítica gasta como máximo MTROL_CRITICAL_CHAIN_ANIMATION_BUDGET_MS
// esperando animaciones; agotado el presupuesto, la animación se emite sin
// esperarla. La mecánica (delay de 2.000 ms + evaluación) nunca se omite.
// 4.000 ms: una tirada DSN típica se asienta en ~1,5–3 s a velocidad 1x;
// el margen cubre clientes lentos sin que una promesa colgada bloquee.
// 10.000 ms: con N críticos la cadena dura ≤ N·2.000 + 10.000 ms, por debajo
// del timeout de socket de 30.000 ms hasta N = 9 (probabilidad 1e-9 en d10).
export const MTROL_DICE_ANIMATION_TIMEOUT_MS = 4000;
export const MTROL_CRITICAL_CHAIN_ANIMATION_BUDGET_MS = 10000;

// Temporizador de vigilancia capturado al cargar el módulo: independiente del
// delay mecánico (mtrolDelay usa el setTimeout vigente en cada llamada).
const mtrolNativeSetTimeout = globalThis.setTimeout;
const mtrolNativeClearTimeout = globalThis.clearTimeout;

function mtrolCrearEsperaAnimacion(ms) {
  let id = null;
  const promise = new Promise(resolve => {
    id = mtrolNativeSetTimeout(resolve, ms);
  });
  return {
    promise,
    cancel: () => mtrolNativeClearTimeout(id)
  };
}

// Estado visual por objeto Roll (WeakMap: sin estado global, tiradas
// concurrentes no se afectan):
// - "confirmed": DSN resolvió la animación dentro de la espera.
// - "declined": DSN resolvió false (local deshabilitado; el broadcast
//   sincronizado pudo haberse emitido) ⇒ entrega ambigua.
// - "rejected": la promesa de DSN rechazó ⇒ entrega ambigua.
// - "timeout": la espera acotada venció tras emitir la llamada ⇒ ambigua.
// - "not-started": DSN ausente, sin API o throw síncrono antes de emitir.
// Toda entrega emitida (todo salvo "not-started") cuenta como mostrada: nunca
// se reintenta y la tarjeta final lleva flags["dice-so-nice"].skip para que
// ningún cliente la re-anime (sin duplicados > recuperación visual).
const mtrolEstadosVisuales = new WeakMap();

const MTROL_ESTADOS_EMITIDOS = Object.freeze([
  "confirmed",
  "declined",
  "rejected",
  "timeout"
]);

function estadoEmitido(estado) {
  return MTROL_ESTADOS_EMITIDOS.includes(estado);
}

function isRollObject(roll) {
  return Boolean(roll) && typeof roll === "object";
}

export function mtrolEstadoVisualRoll(roll) {
  return isRollObject(roll) ? mtrolEstadosVisuales.get(roll) ?? null : null;
}

export function mtrolRollYaMostrado(roll) {
  return estadoEmitido(mtrolEstadoVisualRoll(roll));
}

function registrarEstadoVisual(roll, estado) {
  if (isRollObject(roll)) mtrolEstadosVisuales.set(roll, estado);
  return estado;
}

function logVisualFailure(reasonCode, error = null) {
  logger.warn("DICE", "dice animation not confirmed", {
    command: "dice3d.show",
    status: "isolated",
    reasonCode,
    error
  });
}

// Emite la animación como máximo una vez por Roll y espera como máximo
// `timeoutMs` (0 = emitir sin esperar). Devuelve el estado visual.
async function mtrolEntregarAnimacion(roll, {
  user = game.user,
  synchronize = true,
  timeoutMs = MTROL_DICE_ANIMATION_TIMEOUT_MS,
  animationTimer = mtrolCrearEsperaAnimacion
} = {}) {
  if (!roll) return "not-started";

  if (mtrolRollYaMostrado(roll)) {
    return mtrolEstadoVisualRoll(roll);
  }

  const dice3d = game.dice3d;
  const show = dice3d?.showForRoll;
  if (typeof show !== "function") {
    return registrarEstadoVisual(roll, "not-started");
  }

  let pending;
  try {
    pending = Promise.resolve(show.call(dice3d, roll, user, synchronize));
  } catch (error) {
    logVisualFailure("DICE_ANIMATION_NOT_STARTED", error);
    return registrarEstadoVisual(roll, "not-started");
  }

  // La llamada ya se emitió: desde aquí la entrega es, como mínimo, ambigua.
  registrarEstadoVisual(roll, "timeout");

  const outcome = pending.then(
    value => (value === false ? "declined" : "confirmed"),
    error => {
      logVisualFailure("DICE_ANIMATION_FAILED", error);
      return "rejected";
    }
  );

  const waitMs = Math.max(0, Number(timeoutMs) || 0);
  if (waitMs === 0) {
    logVisualFailure("DICE_ANIMATION_UNAWAITED");
    return "timeout";
  }

  const timer = animationTimer(waitMs);
  const estado = await Promise.race([
    outcome,
    Promise.resolve(timer?.promise).then(() => "timeout")
  ]);
  timer?.cancel?.();

  if (estado === "timeout") {
    logVisualFailure("DICE_ANIMATION_TIMEOUT");
    return "timeout";
  }

  return registrarEstadoVisual(roll, estado);
}

// API pública compatible: true si la animación se emitió (confirmada o
// ambigua), false si no llegó a iniciarse. Nunca reintenta un Roll emitido.
export async function mtrolMostrarDados(roll, options = {}) {
  const estado = await mtrolEntregarAnimacion(roll, options);
  return estadoEmitido(estado);
}

// =========================
// REGLAS POR DADO
// =========================

export function mtrolReglaDado(caras, valor) {

  // =========================
  // D4
  // SIN CRÍTICO NI PIFIA
  // =========================

  if (caras === 4) {
    return {
      critico: false,
      pifia: false,
      dharma: false,
      karma: false
    };
  }

  // =========================
  // D6
  // 1 = PIFIA/KARMA
  // =========================

  if (caras === 6) {
    return {
      critico: false,
      pifia: valor === 1,
      dharma: false,
      karma: valor === 1
    };
  }

  // =========================
  // RESTO DE DADOS
  // =========================

  return {
    critico: valor === 1,
    pifia: valor === 2,
    dharma: valor === 1,
    karma: valor === 2
  };
}

function prepareDharmaTraceState(roll, context) {
  const empty = {
    byResult: new Map(),
    traces: []
  };

  if (!context) return empty;

  if (
    context.enabled !== true ||
    context.state !== "consumed" ||
    context.receipt?.authorized !== true
  ) {
    throw new Error("El contexto de Dharma no posee un consumo autorizado.");
  }

  const selectedIds =
    new Set(context.selectedIds ?? []);

  const foundIds = new Set();
  const byResult = new Map();
  const traces = [];

  for (const [termIndex, term] of Array.from(roll?.terms ?? []).entries()) {
    if (!Array.isArray(term?.results)) continue;

    for (const [resultIndex, result] of term.results.entries()) {
      const id =
        createDharmaDieId(termIndex, resultIndex);

      if (!selectedIds.has(id)) continue;

      const trace =
        resolveDharmaInitialDie({
          die: {
            id,
            termIndex,
            resultIndex,
            faces: Number(term.faces)
          },
          naturalResult: Number(result?.result)
        });

      const traceIndex = traces.length;
      traces.push(trace);
      byResult.set(result, {
        trace,
        traceIndex
      });
      foundIds.add(id);
    }
  }

  if (foundIds.size !== selectedIds.size) {
    throw new Error(
      "Los dados seleccionados para Dharma no coinciden con el Roll evaluado."
    );
  }

  return {
    byResult,
    traces
  };
}

// =========================
// EVALUACIÓN CENTRAL MTROL
// =========================

// CORE-01 R2 (C03): un Roll es una operación de evaluación. La identidad del
// objeto Roll es el identificador (los consumidores no pasan ids al motor);
// el registro es por objeto (WeakMap), no global: tiradas independientes no
// se bloquean. Una segunda evaluación del mismo Roll, concurrente o posterior,
// se rechaza con reasonCode MTROL_ROLL_EVALUATION_REENTRANT: devolver el
// resultado compartido permitiría al segundo llamador aplicar Dharma/Karma y
// crear otra tarjeta.
// CORE-01 R3 (P2): un fallo ANTES de la primera emisión (animación de la base
// emitida o primer dado extra evaluado) libera el Roll: no se vio ni se tiró
// nada adicional. Un fallo DESPUÉS deja el Roll en estado "partial": la cadena
// ya fue (parcialmente) transmitida y no se regenera; un reintento se rechaza
// con MTROL_ROLL_EVALUATION_PARTIAL. Las animaciones ya emitidas no se
// cancelan (no hay API para ello): se registra la degradación visual.
const mtrolEstadosEvaluacion = new WeakMap();

export const MTROL_ROLL_EVALUATION_REENTRANT = "MTROL_ROLL_EVALUATION_REENTRANT";
export const MTROL_ROLL_EVALUATION_PARTIAL = "MTROL_ROLL_EVALUATION_PARTIAL";

// null | "evaluating" | "completed" | "partial"
export function mtrolEstadoEvaluacionRoll(roll) {
  return isRollObject(roll) ? mtrolEstadosEvaluacion.get(roll) ?? null : null;
}

export async function mtrolEvaluarDadosMtrol(roll, options = {}) {
  const progreso = { emitida: false, extrasEvaluados: 0 };

  if (isRollObject(roll)) {
    const estadoPrevio = mtrolEstadosEvaluacion.get(roll);
    if (estadoPrevio) {
      const reasonCode = estadoPrevio === "partial"
        ? MTROL_ROLL_EVALUATION_PARTIAL
        : MTROL_ROLL_EVALUATION_REENTRANT;
      logger.warn("DICE", "critical chain re-entrance rejected", {
        command: "dice.evaluate",
        status: "rejected",
        reasonCode
      });
      const error = new Error(estadoPrevio === "partial"
        ? "Este Roll falló tras emitir parte de su cadena crítica; no se regenera."
        : "Este Roll ya fue evaluado por el motor MtRol.");
      error.reasonCode = reasonCode;
      throw error;
    }
    mtrolEstadosEvaluacion.set(roll, "evaluating");
  }

  try {
    const result = await mtrolEvaluarDadosMtrolUnaVez(roll, options, progreso);
    if (isRollObject(roll)) mtrolEstadosEvaluacion.set(roll, "completed");
    return result;
  } catch (error) {
    const parcial = progreso.emitida || progreso.extrasEvaluados > 0;
    if (isRollObject(roll)) {
      if (parcial) mtrolEstadosEvaluacion.set(roll, "partial");
      else mtrolEstadosEvaluacion.delete(roll);
    }
    if (parcial && error && typeof error === "object") {
      error.mtrolEvaluationPartial = true;
      error.mtrolExtraRollsEvaluated = progreso.extrasEvaluados;
      logger.warn("DICE", "critical chain interrupted after emission", {
        command: "dice.evaluate",
        status: "recovery-required",
        reasonCode: "DICE_CHAIN_VISUAL_DEGRADED",
        extraRollsEvaluated: progreso.extrasEvaluados,
        error: error.message
      });
    }
    throw error;
  }
}

async function mtrolEvaluarDadosMtrolUnaVez(roll, {
  dharmaContext = null,
  sleep = mtrolDelay,
  delayMs = MTROL_CRITICAL_CHAIN_DELAY_MS,
  animationTimeoutMs = MTROL_DICE_ANIMATION_TIMEOUT_MS,
  animationBudgetMs = MTROL_CRITICAL_CHAIN_ANIMATION_BUDGET_MS,
  animationTimer = mtrolCrearEsperaAnimacion,
  now = Date.now
} = {}, progreso = { emitida: false, extrasEvaluados: 0 }) {

  // La tirada base se muestra una sola vez, al detectar el primer crítico.
  let baseMostrada = false;

  // Presupuesto de espera visual de toda la cadena (C01). La animación se
  // emite siempre; sólo se deja de esperarla.
  let presupuestoVisual = Math.max(0, Number(animationBudgetMs) || 0);

  async function mostrarEnCadena(targetRoll) {
    const inicio = Number(now());
    const estado = await mtrolEntregarAnimacion(targetRoll, {
      timeoutMs: Math.min(Math.max(0, Number(animationTimeoutMs) || 0), presupuestoVisual),
      animationTimer
    });
    if (estadoEmitido(estado) || mtrolRollYaMostrado(targetRoll)) progreso.emitida = true;
    const esperado = Math.max(0, Number(now()) - inicio) || 0;
    presupuestoVisual = Math.max(0, presupuestoVisual - esperado);
  }

  let totalExtra = 0;

  let dharmaBonus = 0;

  const detalles = [];

  const extraRolls = [];

  // FORGE-01 E3: traza aditiva, una entrada por resultado inicial activo.
  // Cada extra se asigna al tirarlo; no cambia tiradas, orden ni pausas.
  const diceTrace = [];

  let cantidadDharma = 0;
  let cantidadKarma = 0;
  // Una pifia anula el resultado, pero no el recuento ni las cadenas de otros dados.
  let motivoPifia = "";

  const dharmaState =
    prepareDharmaTraceState(roll, dharmaContext);

  let dieIndex = -1;

  for (const die of roll.dice ?? []) {

    dieIndex++;
    let resultIndex = -1;

    for (const result of die.results ?? []) {

      resultIndex++;

      if (result.active === false) continue;

      const caras =
        Number(die.faces);

      const valor =
        Number(result.result);

      const traceEntry = {
        componentId: getDieComponentId(die),
        dieIndex,
        resultIndex,
        initial: valor,
        extraIndexes: [],
        chainValue: null
      };

      diceTrace.push(traceEntry);

      const dharmaEntry =
        dharmaState.byResult.get(result) ?? null;

      const valorEfectivo =
        Number(dharmaEntry?.trace?.effectiveResult ?? valor);

      const regla =
        mtrolReglaDado(caras, valorEfectivo);

      // =========================
      // DHARMA / KARMA
      // =========================

      if (regla.dharma) {
        cantidadDharma++;
      }

      if (regla.karma) {
        cantidadKarma++;
      }

      // =========================
      // PIFIA DIRECTA
      // =========================

      if (regla.pifia) {
        motivoPifia ||= `El D${caras} mostró un ${valor}.`;
        continue;
      }

      // =========================
      // NO FUE CRÍTICO
      // =========================

      if (!regla.critico) {
        dharmaBonus +=
          Number(dharmaEntry?.trace?.dharmaBonus ?? 0);

        continue;
      }

      // =========================
      // CRÍTICO
      // =========================

      let multiplicador = 2;

      if (!baseMostrada) {
        baseMostrada = true;
        await mostrarEnCadena(roll);
      }

      detalles.push(
        `🎯 Crítico en D${caras}`
      );

      while (true) {

        // =========================
        // DELAY CINEMÁTICO
        // =========================

        await sleep(delayMs);

        const extraRoll =
          await new Roll(`1d${caras}`).evaluate();

        extraRolls.push(extraRoll);
        traceEntry.extraIndexes.push(extraRolls.length - 1);
        progreso.extrasEvaluados++;

        // Una visual por dado: cada extra se anima justo tras evaluarse.
        await mostrarEnCadena(extraRoll);

        const extraValor =
          Number(extraRoll.total);

        const reglaExtra =
          mtrolReglaDado(
            caras,
            extraValor
          );

        // =========================
        // DHARMA / KARMA EXTRA
        // =========================

        if (reglaExtra.dharma) {
          cantidadDharma++;
        }

        // La protección pertenece al dado de origen durante toda su cadena.
        // El +1 se concede una sola vez, después del multiplicador.
        const pifiaProtegida = reglaExtra.pifia && dharmaEntry?.trace?.protectedByDharma === true;
        if (reglaExtra.karma && !pifiaProtegida) {
          cantidadKarma++;
        }

        detalles.push(
          `↳ D${caras}: ${extraValor} x${multiplicador}`
        );

        // =========================
        // PIFIA DURANTE CADENA
        // =========================

        if (reglaExtra.pifia && !pifiaProtegida) {
          motivoPifia ||= "La tirada fue cancelada durante la cadena crítica.";
          break;
        }

        // =========================
        // NUEVO CRÍTICO
        // =========================

        if (reglaExtra.critico) {
          multiplicador++;
          continue;
        }

        // =========================
        // SUMA FINAL
        // =========================

        const criticalResolvedResult =
          extraValor * multiplicador;

        traceEntry.chainValue =
          criticalResolvedResult;

        totalExtra +=
          criticalResolvedResult;

        if (dharmaEntry?.trace?.requiresPostCriticalBonus) {
          const finalizedTrace =
            finalizeDharmaCritical(
              pifiaProtegida ? { ...dharmaEntry.trace, fumblePrevented: true } : dharmaEntry.trace,
              criticalResolvedResult
            );

          dharmaState.traces[dharmaEntry.traceIndex] =
            finalizedTrace;

          dharmaEntry.trace =
            finalizedTrace;

          dharmaBonus +=
            finalizedTrace.dharmaBonusAfterCritical;
        }

        break;
      }
    }
  }

  return {
    pifia: Boolean(motivoPifia),
    motivo: motivoPifia,
    totalExtra,
    dharmaBonus,
    dharmaTraces: dharmaState.traces,
    detalles,
    cantidadDharma,
    cantidadKarma,
    extraRolls,
    diceTrace
  };
}

// =========================
// TOTAL BASE
// =========================
// Elimina los "1" críticos
// del total base.
// =========================

export function mtrolCalcularTotalBaseSinCriticos(roll) {

  let totalBase =
    Number(roll.total ?? 0);

  for (const die of roll.dice ?? []) {

    for (const result of die.results ?? []) {

      if (result.active === false) continue;

      const caras =
        Number(die.faces);

      const valor =
        Number(result.result);

      const regla =
        mtrolReglaDado(
          caras,
          valor
        );

      if (regla.critico) {
        totalBase -= valor;
      }
    }
  }

  return totalBase;
}
