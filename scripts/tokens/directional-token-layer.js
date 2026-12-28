// DIR-TOKENS-01: capa visual de tokens direccionales.
//
// - Render local: sólo cambia la textura de la malla (`token.mesh`). No toca
//   `texture.src`, `token.texture`, posición, tamaño, rotación ni visión.
// - Persistencia: la orientación se agrega a la misma actualización que mueve el
//   token, en el cliente que lo mueve. No hay escrituras propias.
// - Recorrido: cada tramo cambia la vista cuando termina el anterior, usando las
//   promesas de la animación de Foundry (`Token#animationContexts`).

import { preUpdateTokenDispatcher, updateTokenDispatcher } from "../core/hook-dispatcher.js";
import { logger } from "../utils/logger.js";
import {
  FACINGS,
  FACING_FLAG,
  facingAfterMovement,
  facingAfterStep,
  getDirectionalConfig,
  getPersistedFacing,
  isInvoluntaryMovement
} from "./directional-facing.js";
import { registerDirectionalTokenConfigHooks } from "./directional-token-config.js";

const usable = texture => texture?.valid === true && texture.baseTexture?.valid === true;

export class DirectionalTokenLayer {
  constructor({
    loadTexture = src => foundry.canvas.loadTexture(src),
    isTeleport = action => CONFIG.Token.movement.actions[action]?.teleport === true,
    log = logger
  } = {}) {
    this.loadTexture = loadTexture;
    this.isTeleport = isTeleport;
    this.log = log;
    this.states = new WeakMap();
    this.pendingFacings = new WeakMap();
    this.reported = new Set();
  }

  // ---------- Persistencia (cliente que mueve) ----------

  onPreMove(document, movement, operation) {
    if (!getDirectionalConfig(document).active || isInvoluntaryMovement(movement, operation)) return;
    const previous = getPersistedFacing(document);
    const facing = facingAfterMovement(movement, previous, this.isTeleport);
    if (facing === previous) return;
    if (!this.pendingFacings.has(operation)) this.pendingFacings.set(operation, new Map());
    this.pendingFacings.get(operation).set(document.id, facing);
  }

  onPreUpdate(document, changes, operation) {
    const pending = this.pendingFacings.get(operation);
    const facing = pending?.get(document.id);
    if (!facing) return;
    pending.delete(document.id);
    changes.flags ??= {};
    changes.flags.mtrol ??= {};
    changes.flags.mtrol[FACING_FLAG] ??= facing;
  }

  // ---------- Render (todos los clientes) ----------

  // Foundry acaba de poner la textura convencional en la malla.
  onDraw(token) {
    let state = this.states.get(token);
    if (!state) {
      state = { token, textures: {}, signature: null, running: false, sequence: 0, applied: 0, seen: new WeakSet() };
      this.states.set(token, state);
    }
    state.conventional = token.mesh?.texture ?? null;
    state.shown = null;
    // Foundry descarta texturas sin uso al cambiar de escena: se vuelven a pedir.
    if (Object.values(state.textures).some(texture => !usable(texture))) state.signature = null;
    this.synchronize(state);
  }

  onUpdate(document, changes) {
    // Los cambios de posición los atiende `onMove`, con su recorrido.
    if ("x" in changes || "y" in changes) return;
    const state = this.states.get(document.object);
    if (state && changes.flags?.mtrol) this.synchronize(state);
  }

  onMove(document, movement, operation) {
    const token = document.object;
    const state = this.states.get(token);
    if (!state || !getDirectionalConfig(document).active) return;

    const animation = token.animationContexts?.get(token.movementAnimationName);
    if (isInvoluntaryMovement(movement, operation) || !animation) {
      if (!state.running || !animation) this.finish(state, ++state.sequence);
      return;
    }

    // Con un movimiento en curso, los tramos nuevos son los eslabones aún no vistos.
    const steps = [animation, ...animation.chain];
    const first = state.running ? steps.findIndex((step, index) => index > 0 && !state.seen.has(step)) : 0;
    if (first < 0) return;
    let facing = state.running ? state.lastFacing : state.wanted;
    let from = { x: movement.origin.x, y: movement.origin.y };
    for (let index = first; index < steps.length; index++) {
      const step = steps[index];
      const action = step.options?.action ?? (index === first ? movement.passed.waypoints[0]?.action : undefined);
      facing = facingAfterStep(facing, from, step.to, action, this.isTeleport);
      from = { x: step.to.x ?? from.x, y: step.to.y ?? from.y };
      state.seen.add(step);
      const sequence = ++state.sequence;
      const view = facing;
      if (index === 0) this.advance(state, sequence, view);
      else steps[index - 1].promise.then(() => this.advance(state, sequence, view));
    }
    state.running = true;
    state.lastFacing = facing;
    const sequence = ++state.sequence;
    steps.at(-1).promise.then(() => this.finish(state, sequence));
  }

  // Si la animación se corta, las promesas pueden resolver en desorden: un paso
  // viejo nunca pisa a uno posterior.
  advance(state, sequence, facing) {
    if (sequence < state.applied) return;
    state.applied = sequence;
    state.wanted = facing;
    this.render(state);
  }

  finish(state, sequence) {
    if (sequence === state.sequence) state.running = false;
    this.advance(state, sequence, getPersistedFacing(state.token.document));
  }

  synchronize(state) {
    const { token } = state;
    const { active, views } = getDirectionalConfig(token.document);
    if (!state.running) state.wanted = getPersistedFacing(token.document);
    if (!active) {
      state.signature = null;
      state.textures = {};
      if (state.shown) this.swap(state, state.conventional);
      state.shown = null;
      return;
    }
    const signature = JSON.stringify(views);
    if (signature !== state.signature) {
      state.signature = signature;
      state.textures = {};
      for (const facing of FACINGS) void this.preload(state, signature, facing, views[facing]);
    }
    this.render(state);
  }

  async preload(state, signature, facing, src) {
    let texture = null;
    let failure = null;
    try {
      texture = await this.loadTexture(src);
    } catch (error) {
      failure = error;
    }
    if (state.token.destroyed || state.signature !== signature) return;
    if (!usable(texture)) {
      if (this.reported.has(src)) return;
      this.reported.add(src);
      this.log.warn("TOKENS", "No se pudo cargar una vista del token direccional; se mantiene la última imagen válida", {
        tokenUuid: state.token.document?.uuid ?? null,
        facing,
        src,
        error: failure?.message ?? null
      });
      return;
    }
    state.textures[facing] = texture;
    if (state.wanted === facing) this.render(state);
  }

  render(state) {
    const texture = state.textures[state.wanted];
    if (!usable(texture) || state.shown === texture) return;
    if (this.swap(state, texture)) state.shown = texture;
  }

  swap({ token }, texture) {
    if (token.destroyed || !token.mesh || token.mesh.destroyed || !texture) return false;
    token.mesh.texture = texture;
    // Recalcula escala y anclaje con las reglas de Foundry para el nuevo lienzo.
    token.renderFlags.set({ refreshMesh: true });
    return true;
  }
}

let registered = false;

export function registerDirectionalTokenHooks() {
  if (registered) return false;
  registered = true;
  const layer = new DirectionalTokenLayer();
  Hooks.on("preMoveToken", (document, movement, operation) => { layer.onPreMove(document, movement, operation); });
  Hooks.on("moveToken", (document, movement, operation) => { layer.onMove(document, movement, operation); });
  Hooks.on("drawToken", token => { layer.onDraw(token); });
  // Después de todas las guardas: un movimiento rechazado no llega acá.
  preUpdateTokenDispatcher.subscribe("tokens.directional-facing", (document, changes, operation) => {
    layer.onPreUpdate(document, changes, operation);
  }, { priority: 900, critical: false });
  updateTokenDispatcher.subscribe("tokens.directional-view", (document, changes) => {
    layer.onUpdate(document, changes);
  }, { priority: 900, critical: false });
  registerDirectionalTokenConfigHooks();
  return true;
}
