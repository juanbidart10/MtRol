// DIR-TOKENS-01: capa visual de tokens direccionales.
//
// - Render local: sólo cambia la textura de la malla (`token.mesh`). No toca
//   `texture.src`, `token.texture`, posición, tamaño, rotación ni visión.
// - Persistencia: la orientación se agrega a la misma actualización que mueve el
//   token, en el cliente que lo mueve. No hay escrituras propias.
// - Recorrido: cada tramo cambia la vista cuando termina el anterior, usando las
//   promesas de la animación de Foundry (`Token#animationContexts`).
// - Caminata (DIR-TOKENS-ANIM-01): mientras un tramo se anima, cada cliente elige el
//   cuadro según lo recorrido. Un solo callback del ticker para todos los tokens,
//   presente sólo mientras alguno camina. Nada de esto se guarda ni se transmite.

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
import { advancePhase, frameIndex, getWalkConfig } from "./directional-walk.js";
import { registerDirectionalTokenConfigHooks } from "./directional-token-config.js";

const usable = texture => texture?.valid === true && texture.baseTexture?.valid === true;

export class DirectionalTokenLayer {
  constructor({
    loadTexture = src => foundry.canvas.loadTexture(src),
    isTeleport = action => CONFIG.Token.movement.actions[action]?.teleport === true,
    getTicker = () => canvas.app.ticker,
    // Entre la animación de Foundry (OBJECTS + 1) y sus render flags (OBJECTS):
    // el cuadro nuevo se dibuja con su escala ya calculada.
    getTickerPriority = () => PIXI.UPDATE_PRIORITY.OBJECTS + 0.5,
    getFrameDistance = frameMs => (frameMs / 1000) * CONFIG.Token.movement.defaultSpeed * canvas.dimensions.size,
    log = logger
  } = {}) {
    this.loadTexture = loadTexture;
    this.isTeleport = isTeleport;
    this.getTicker = getTicker;
    this.getTickerPriority = getTickerPriority;
    this.getFrameDistance = getFrameDistance;
    // Otra capa visual puede pedir que el token conserve su pose de reposo mientras se mueve.
    this.holdsPose = () => false;
    this.log = log;
    this.states = new WeakMap();
    this.pendingFacings = new WeakMap();
    this.reported = new Set();
    this.walkers = new Set();
    this.ticker = null;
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
      state = {
        token, textures: {}, walks: {}, signature: null, running: false, sequence: 0, applied: 0, seen: new WeakSet(),
        phase: 0, position: null
      };
      this.states.set(token, state);
    }
    state.conventional = token.mesh?.texture ?? null;
    state.shown = null;
    // Foundry descarta texturas sin uso al cambiar de escena: se vuelven a pedir.
    if ([state.textures, ...Object.values(state.walks)].flatMap(Object.values).some(texture => !usable(texture))) state.signature = null;
    this.synchronize(state);
  }

  // Foundry avisa antes de destruir la malla, también al cambiar de escena.
  onDestroy(token) {
    const state = this.states.get(token);
    if (state) this.setWalking(state, false);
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
      const to = { x: step.to.x ?? from.x, y: step.to.y ?? from.y };
      const walking = !this.isTeleport(action) && (to.x !== from.x || to.y !== from.y);
      from = to;
      state.seen.add(step);
      const sequence = ++state.sequence;
      const view = facing;
      if (index === 0) this.advance(state, sequence, view, walking);
      else steps[index - 1].promise.then(() => this.advance(state, sequence, view, walking));
    }
    state.running = true;
    state.lastFacing = facing;
    const sequence = ++state.sequence;
    steps.at(-1).promise.then(() => this.finish(state, sequence));
  }

  // Si la animación se corta, las promesas pueden resolver en desorden: un paso
  // viejo nunca pisa a uno posterior.
  advance(state, sequence, facing, walking = false) {
    if (sequence < state.applied) return;
    state.applied = sequence;
    state.wanted = facing;
    this.setWalking(state, walking);
    this.render(state);
  }

  finish(state, sequence) {
    if (sequence === state.sequence) state.running = false;
    this.advance(state, sequence, getPersistedFacing(state.token.document));
  }

  // ---------- Caminata (local, sin escrituras) ----------

  setWalking(state, walking) {
    const { token } = state;
    if (walking && !token.destroyed && getWalkConfig(token.document).animated) {
      if (this.walkers.has(state)) return;
      state.position = { x: token.document.x, y: token.document.y };
      this.walkers.add(state);
      if (this.ticker) return;
      this.ticker = this.getTicker();
      this.ticker.add(this.tick, this, this.getTickerPriority());
      return;
    }
    if (!this.walkers.delete(state) || this.walkers.size) return;
    this.ticker.remove(this.tick, this);
    this.ticker = null;
  }

  // Durante el movimiento, `token.document` tiene la posición animada.
  tick() {
    for (const state of this.walkers) {
      const { token, position } = state;
      if (token.destroyed) {
        this.setWalking(state, false);
        continue;
      }
      const { x, y } = token.document;
      const { frames, frameMs } = state.walk;
      state.phase = advancePhase(state.phase, Math.hypot(x - position.x, y - position.y), this.getFrameDistance(frameMs), frames);
      state.position = { x, y };
      this.render(state);
    }
  }

  synchronize(state) {
    const { token } = state;
    const { active, views } = getDirectionalConfig(token.document);
    if (!state.running) state.wanted = getPersistedFacing(token.document);
    if (!active) {
      this.setWalking(state, false);
      state.signature = null;
      state.textures = {};
      state.walks = {};
      if (state.shown) this.swap(state, state.conventional);
      state.shown = null;
      return;
    }
    const walk = getWalkConfig(token.document);
    state.walk = walk;
    if (!walk.animated) this.setWalking(state, false);
    const signature = JSON.stringify([views, walk.animated && walk.sequences]);
    if (signature !== state.signature) {
      state.signature = signature;
      state.textures = {};
      state.walks = {};
      for (const facing of FACINGS) {
        void this.preload(state, signature, facing, views[facing]);
        if (walk.animated) void this.preloadWalk(state, signature, facing, walk);
      }
    }
    this.render(state);
  }

  async preload(state, signature, facing, src) {
    const texture = await this.load(state, signature, facing, src);
    if (!texture) return;
    state.textures[facing] = texture;
    if (state.wanted === facing) this.render(state);
  }

  // Una dirección se anima sólo con todos sus cuadros; si no, camina con su vista estática.
  async preloadWalk(state, signature, facing, { first, sequences }) {
    if (!sequences[facing]) {
      this.report(state, facing, first[facing], null);
      return;
    }
    const textures = await Promise.all(sequences[facing].map(src => this.load(state, signature, facing, src)));
    if (!textures.every(Boolean)) return;
    state.walks[facing] = textures;
    if (state.wanted === facing) this.render(state);
  }

  // Devuelve null si la textura falta o si ya no corresponde a la configuración vigente.
  async load(state, signature, facing, src) {
    let texture = null;
    let failure = null;
    try {
      texture = await this.loadTexture(src);
    } catch (error) {
      failure = error;
    }
    if (state.token.destroyed || state.signature !== signature) return null;
    if (usable(texture)) return texture;
    this.report(state, facing, src, failure);
    return null;
  }

  /** Vista de reposo de un token direccional, o null si usa su imagen convencional. */
  getRestTexture(token) {
    const state = this.states.get(token);
    return state?.shown ? state.still ?? null : null;
  }

  report(state, facing, src, failure) {
    if (this.reported.has(src)) return;
    this.reported.add(src);
    this.log.warn("TOKENS", "No se pudo cargar una imagen del token direccional; se mantiene la última vista válida", {
      tokenUuid: state.token.document?.uuid ?? null,
      facing,
      src,
      error: failure?.message ?? null
    });
  }

  render(state) {
    const walking = this.walkers.has(state) && !this.holdsPose(state.token);
    const sequence = walking ? state.walks[state.wanted] : null;
    const frame = sequence?.[frameIndex(state.phase, sequence.length)];
    const still = state.textures[state.wanted];
    let texture = usable(frame) ? frame : still;
    // Sin vista de reposo para esta dirección: nunca queda un cuadro de caminata congelado.
    if (!usable(texture) && !walking && state.shown && state.shown !== state.still) texture = state.still ?? state.conventional;
    if (!usable(texture) || state.shown === texture) return;
    if (!this.swap(state, texture)) return;
    state.shown = texture;
    if (texture !== frame) state.still = texture;
  }

  swap({ token }, texture) {
    if (token.destroyed || !token.mesh || token.mesh.destroyed || !texture) return false;
    token.mesh.texture = texture;
    // Recalcula escala y anclaje con las reglas de Foundry para el nuevo lienzo.
    token.renderFlags.set({ refreshMesh: true });
    return true;
  }
}

let registeredLayer = null;

/** Capa activa, o null si todavía no se registraron sus hooks. */
export const getDirectionalTokenLayer = () => registeredLayer;

export function registerDirectionalTokenHooks() {
  if (registeredLayer) return false;
  const layer = registeredLayer = new DirectionalTokenLayer();
  Hooks.on("preMoveToken", (document, movement, operation) => { layer.onPreMove(document, movement, operation); });
  Hooks.on("moveToken", (document, movement, operation) => { layer.onMove(document, movement, operation); });
  Hooks.on("drawToken", token => { layer.onDraw(token); });
  Hooks.on("destroyToken", token => { layer.onDestroy(token); });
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
