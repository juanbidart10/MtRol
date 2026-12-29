// Capa visual de estados: un efecto animado por estado y por token.
//
// - Fuente: los efectos activos del Actor del token (`actor.appliedEffects`), los mismos que
//   usa Foundry para sus iconos. No lee el registro `flags.mtrol.states`.
// - Render local: no escribe documentos, no crea efectos y no usa sockets.
// - La piedra (paralizado) reemplaza la textura de la malla por una copia tallada: hereda
//   posición, escala, espejo, rotación, luz y oclusión, y no duplica la silueta.
// - El resto se dibuja en un sprite hijo del token, que hereda su visibilidad y niebla.
// - Un solo callback del ticker para todos los tokens, presente sólo mientras haya efectos.

import { logger } from "../utils/logger.js";
import { fit, paint, statue } from "./status-fx-art.js";
import { replacementFor, resolveStatusFx } from "./status-fx-registry.js";

const STONE = "paralizado";
const ICE = "congelado";
const STONE_IN_MS = 2400;
const STONE_OUT_MS = 1600;
const ART_SIZE = 384;
const ART_FIGURE_HEIGHT = 220;
const FRAME_MS = 1000 / 24;
/** Tiempo de pintura por cuadro de pantalla. Con muchos tokens, cada uno se pinta menos seguido. */
const PAINT_BUDGET_MS = 6;
const FIT_EASING = 0.25;
const MAX_IMAGE = 1024;
const MIN_STONE = 512;

const usable = texture => texture?.valid === true && texture.baseTexture?.valid === true && texture.orig?.width > 0;

const images = new WeakMap();

/** Imagen 2D de una textura, respetando su recorte de atlas. Lanza si no se puede leer. */
export function textureImage(texture, createCanvas) {
  if (images.has(texture)) return images.get(texture);
  const source = texture.baseTexture.resource?.source;
  if (!source || texture.rotate) throw new Error("La textura del token no se puede leer.");
  const { frame, orig, trim } = texture;
  const resolution = texture.baseTexture.resolution ?? 1;
  const scale = Math.min(1, MAX_IMAGE / Math.max(orig.width, orig.height));
  const image = createCanvas(Math.max(1, Math.round(orig.width * scale)), Math.max(1, Math.round(orig.height * scale)));
  const target = trim ?? { x: 0, y: 0, width: orig.width, height: orig.height };
  image.getContext("2d").drawImage(
    source,
    frame.x * resolution, frame.y * resolution, frame.width * resolution, frame.height * resolution,
    target.x * scale, target.y * scale, target.width * scale, target.height * scale
  );
  images.set(texture, image);
  return image;
}

function newCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export class StatusFxLayer {
  constructor({
    art = { fit, paint, statue },
    createCanvas = newCanvas,
    createSprite = canvas => {
      const sprite = new PIXI.Sprite(new PIXI.Texture(new PIXI.BaseTexture(canvas)));
      sprite.anchor.set(0.5);
      sprite.eventMode = "none";
      return sprite;
    },
    // Mismas medidas lógicas que la textura original: Foundry no recalcula tamaño ni ancla.
    createTexture = (canvas, { width, height }) => {
      const base = new PIXI.BaseTexture(canvas);
      return new PIXI.Texture(base, new PIXI.Rectangle(0, 0, canvas.width, canvas.height), new PIXI.Rectangle(0, 0, width, height));
    },
    getTicker = () => canvas.app.ticker,
    // Después de los render flags de Foundry y de los tokens direccionales, antes de dibujar.
    getTickerPriority = () => PIXI.UPDATE_PRIORITY.OBJECTS - 0.5,
    isOnScreen = sprite => sprite.getBounds(true).intersects(canvas.app.renderer.screen),
    getRestTexture = () => null,
    isEnabled = () => true,
    now = () => performance.now(),
    log = logger
  } = {}) {
    Object.assign(this, { art, createCanvas, createSprite, createTexture, getTicker, getTickerPriority, isOnScreen, getRestTexture, isEnabled, now, log });
    this.items = new Map();
    this.drawing = new WeakSet();
    this.ticker = null;
  }

  // ---------- Consultas ----------

  statesOf(token) {
    if (!this.isEnabled() || !token.actor || token.document.isSecret) return [];
    // showIcon 0 (NEVER): el GM eligió que ese efecto no se vea en el token.
    return resolveStatusFx(token.actor.appliedEffects.filter(effect => effect.showIcon !== 0));
  }

  /** El efecto se ve entero con diseños de MTROL en este token: su icono sobra. */
  replaces(token, effect) {
    const item = this.items.get(token);
    const fx = item && replacementFor(effect);
    return Boolean(fx?.every(state => item.states.includes(state) && !item.failed.has(state)));
  }

  /** Igual que `replaces`, pero para avisos previos a que el token se actualice. */
  announces(effect) {
    const fx = this.isEnabled() && effect.showIcon !== 0 && replacementFor(effect);
    return Boolean(fx) && ![...this.items.values()].some(item => item.token.actor === effect.target && fx.some(state => item.failed.has(state)));
  }

  /** Un cuerpo de piedra o dentro de un bloque de hielo no mueve las piernas al desplazarse. */
  holdsPose(token) {
    const item = this.items.get(token);
    return Boolean(item) && (Boolean(item.stone) || (item.states.includes(ICE) && !item.failed.has(ICE)));
  }

  // ---------- Ciclo de vida ----------

  /** Foundry empieza a redibujar el token: su malla todavía no es definitiva. */
  onDrawStart(token) {
    this.drawing.add(token);
    this.items.get(token)?.failed.clear();
  }

  onDrawEnd(token) {
    this.drawing.delete(token);
    const item = this.items.get(token);
    if (item) this.update(item, { force: true });
  }

  /** Toma los estados vigentes. Se llama cada vez que Foundry redibuja los iconos del token. */
  sync(token) {
    const states = this.statesOf(token);
    let item = this.items.get(token);
    if (!item) {
      if (!states.length || token.destroyed) return;
      item = { token, states: [], failed: new Set(), stone: null, sprite: null, context: null, texture: null, fit: null, iceAt: null, paintedAt: -Infinity, progress: 0 };
      this.items.set(token, item);
      this.startTicker();
    }
    const drawing = this.drawing.has(token);
    const before = item.states;
    item.states = states;
    for (const state of item.failed) if (!states.includes(state)) item.failed.delete(state);
    // Un estado que ya estaba al dibujar el token (carga, reconexión, cambio de escena) no repite su entrada.
    if (states.includes(STONE) && !before.includes(STONE) && drawing) item.progress = 1;
    if (!states.includes(ICE)) item.iceAt = null;
    else item.iceAt ??= drawing ? -Infinity : this.now();
    if (token.document.isSecret || !this.isEnabled()) this.remove(token);
    else if (!drawing) this.update(item, { force: true });
  }

  remove(token) {
    const item = this.items.get(token);
    if (!item) return;
    this.items.delete(token);
    this.dropStone(item);
    this.dropSprite(item);
    if (this.items.size || !this.ticker) return;
    this.ticker.remove(this.tick, this);
    this.ticker = null;
  }

  startTicker() {
    if (this.ticker) return;
    this.ticker = this.getTicker();
    this.ticker.add(this.tick, this, this.getTickerPriority());
  }

  tick() {
    const started = this.now();
    // Primero los que hace más tiempo que no se pintan.
    const items = [...this.items.values()].sort((a, b) => a.paintedAt - b.paintedAt);
    for (const item of items) {
      if (item.token.destroyed) this.remove(item.token);
      else if (!this.drawing.has(item.token)) this.update(item, { time: started, canPaint: this.now() - started < PAINT_BUDGET_MS });
    }
  }

  update(item, frame) {
    const { force = false, canPaint = true, time = this.now() } = frame;
    const { token } = item;
    if (!token.mesh || token.mesh.destroyed) return;
    this.attempt(item, [STONE], () => this.updateStone(item, time, force));
    const overlay = item.states.filter(state => state !== STONE && !item.failed.has(state));
    this.attempt(item, overlay, () => this.updateSprite(item, overlay, time, force, canPaint));
    if (!item.states.length && !item.stone) this.remove(token);
  }

  /** Si algo falla, ese estado vuelve a su icono de Foundry. */
  attempt(item, states, fn) {
    try {
      fn();
    } catch (error) {
      for (const state of states) item.failed.add(state);
      if (states.includes(STONE)) this.dropStone(item);
      else this.dropSprite(item);
      item.token.renderFlags.set({ redrawEffects: true });
      this.log.warn("TOKENS", "No se pudo dibujar un efecto de estado; se muestra el icono de Foundry", {
        tokenUuid: item.token.document?.uuid ?? null, states, error: error.message
      });
    }
  }

  // ---------- Piedra ----------

  updateStone(item, time, force) {
    const { mesh } = item.token;
    const active = item.states.includes(STONE) && !item.failed.has(STONE);
    if (!active && !item.stone) return;
    if (!item.stone || mesh.texture !== item.stone.texture) {
      // Foundry o los tokens direccionales cambiaron la imagen: se talla la nueva.
      if (!usable(mesh.texture)) return;
      this.carve(item, mesh.texture, item.stone?.steppedAt ?? time);
    }
    const { stone } = item;
    if (!force && time - stone.steppedAt < FRAME_MS) return;
    const elapsed = time - stone.steppedAt;
    const progress = Math.min(1, Math.max(0, item.progress + elapsed / (active ? STONE_IN_MS : -STONE_OUT_MS)));
    stone.steppedAt = time;
    if (!active && progress === 0) {
      item.progress = 0;
      this.dropStone(item);
      return;
    }
    if (progress === item.progress) return;
    item.progress = progress;
    this.drawStone(stone, progress);
  }

  carve(item, source, steppedAt) {
    const image = textureImage(source, this.createCanvas);
    const art = this.art.statue(image);
    const scale = Math.max(1, MIN_STONE / Math.max(image.width, image.height));
    const canvas = this.createCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
    const stone = { source, image, art, canvas, context: canvas.getContext("2d"), steppedAt, texture: null };
    this.drawStone(stone, item.progress);
    stone.texture = this.createTexture(canvas, source.orig);
    const previous = item.stone;
    item.stone = stone;
    item.token.mesh.texture = stone.texture;
    previous?.texture.destroy(true);
  }

  drawStone(stone, progress) {
    const { canvas, context, image, art } = stone;
    art.draw(progress);
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (progress < 1) context.drawImage(image, 0, 0, canvas.width, canvas.height);
    context.drawImage(art.canvas, 0, 0, canvas.width, canvas.height);
    stone.texture?.baseTexture.update();
  }

  dropStone(item) {
    const { stone, token: { mesh } } = item;
    if (!stone) return;
    item.stone = null;
    item.progress = 0;
    if (mesh && !mesh.destroyed && mesh.texture === stone.texture) mesh.texture = stone.source;
    stone.texture.destroy(true);
  }

  // ---------- Capa animada ----------

  updateSprite(item, states, time, force, canPaint) {
    const { token } = item;
    if (!states.length) {
      this.dropSprite(item);
      return;
    }
    const source = item.stone?.source ?? token.mesh.texture;
    if (!usable(source)) return;
    if (!item.sprite || item.sprite.destroyed) {
      const canvas = this.createCanvas(ART_SIZE, ART_SIZE);
      item.context = canvas.getContext("2d");
      item.sprite = this.createSprite(canvas);
      // Por encima del recorte de la malla y por debajo de barras, iconos y nombre.
      token.addChildAt(item.sprite, token.getChildIndex(token.bars));
      force = true;
    }
    this.place(item, source, states);
    if (!force && (!canPaint || time - item.paintedAt < FRAME_MS || !item.sprite.worldVisible || !this.isOnScreen(item.sprite))) return;
    // Mientras camina, llama y sangre usan la figura en reposo: no saltan con cada paso.
    const rest = this.getRestTexture(token);
    const image = this.readable(usable(rest) && !states.includes(ICE) ? rest : source);
    const face = token.document.flags?.mtrol?.statusFx?.face ?? token.actor?.flags?.mtrol?.statusFx?.face ?? {};
    const iceSeconds = item.iceAt === null ? 0 : (time - item.iceAt) / 1000;
    this.art.paint(item.context, time / 1000, states, face, image, iceSeconds);
    item.sprite.texture.baseTexture.update();
    item.paintedAt = time;
  }

  /** Sin imagen legible los diseños usan su silueta genérica. */
  readable(texture) {
    try {
      return textureImage(texture, this.createCanvas);
    } catch {
      return null;
    }
  }

  /** Copia la transformación de la malla y centra el diseño en la figura visible. */
  place(item, source, states) {
    const { token, sprite } = item;
    const { mesh } = token;
    if (item.texture !== source || !item.fit) {
      item.texture = source;
      item.target = this.art.fit(this.readable(source));
    }
    // Los cuadros de caminata difieren unos píxeles: se acompaña sin temblar. El hielo contiene la figura y va exacto.
    const exact = !item.fit || states.includes(ICE);
    item.fit = exact ? [...item.target] : item.fit.map((value, i) => value + (item.target[i] - value) * FIT_EASING);
    const [u, v, height] = item.fit;
    const signX = Math.sign(mesh.scale.x) || 1;
    const signY = Math.sign(mesh.scale.y) || 1;
    const x = (u - mesh.anchor.x) * mesh.width * signX;
    const y = (v - mesh.anchor.y) * mesh.height * signY;
    const cos = Math.cos(mesh.rotation);
    const sin = Math.sin(mesh.rotation);
    sprite.position.set(mesh.position.x - token.position.x + x * cos - y * sin, mesh.position.y - token.position.y + x * sin + y * cos);
    sprite.rotation = mesh.rotation;
    const scale = (mesh.height * height) / ART_FIGURE_HEIGHT;
    const stretch = (mesh.width / mesh.height) / (source.orig.width / source.orig.height);
    sprite.scale.set(signX * scale * stretch, signY * scale);
    sprite.alpha = token.document.alpha ?? 1;
  }

  dropSprite(item) {
    const { sprite } = item;
    item.sprite = item.context = item.texture = item.fit = null;
    if (sprite && !sprite.destroyed) sprite.destroy({ texture: true, baseTexture: true });
  }
}
