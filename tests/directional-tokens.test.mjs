import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  facingAfterMovement,
  getDirectionalConfig,
  getPersistedFacing,
  isInvoluntaryMovement,
  resolveFacing
} from "../scripts/tokens/directional-facing.js";
import { DirectionalTokenLayer } from "../scripts/tokens/directional-token-layer.js";
import { buildDirectionalFieldset, injectDirectionalFieldset, loadDirectionalFolder, matchFolderViews } from "../scripts/tokens/directional-token-config.js";

const VIEWS = { front: "a/front.png", back: "a/back.png", left: "a/left.png", right: "a/right.png" };
const isTeleport = action => action === "displace" || action === "blink";
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

function createDocument({ enabled = true, views = VIEWS, facing, id = "t1" } = {}) {
  const mtrol = { directional: { enabled, views: { ...views } } };
  if (facing) mtrol.directionalFacing = facing;
  return { id, uuid: `Scene.s.Token.${id}`, x: 0, y: 0, texture: { src: "conv.png" }, flags: { mtrol } };
}

function createToken(document, name = "mov") {
  const base = { src: "conv.png", valid: true, baseTexture: { valid: true } };
  const token = {
    document,
    destroyed: false,
    texture: base,
    movementAnimationName: name,
    animationContexts: new Map(),
    refreshes: [],
    renderFlags: { set: flags => token.refreshes.push(flags) },
    swaps: []
  };
  let current = base;
  token.mesh = {
    destroyed: false,
    get texture() { return current; },
    set texture(value) { current = value; token.swaps.push(value.src); }
  };
  document.object = token;
  return token;
}

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

// Reproduce la cadena pública de animación de Foundry 14: un contexto en curso y sus eslabones.
function animate(token, positions, { append = false } = {}) {
  const links = positions.map(to => ({ to, options: { action: to.action }, ...deferred() }));
  const existing = token.animationContexts.get(token.movementAnimationName);
  if (append && existing) {
    existing.chain.push(...links);
    return links;
  }
  const [first, ...chain] = links;
  token.animationContexts.set(token.movementAnimationName, { to: first.to, promise: first.promise, chain });
  return links;
}

function createLayer({ missing = [], delayed = {} } = {}) {
  const loads = [];
  const warnings = [];
  const layer = new DirectionalTokenLayer({
    loadTexture: async src => {
      loads.push(src);
      if (delayed[src]) await delayed[src];
      return missing.includes(src) ? null : { src, valid: true, baseTexture: { valid: true } };
    },
    isTeleport,
    log: { warn: (...args) => warnings.push(args) }
  });
  return { layer, loads, warnings };
}

const movement = (points, extra = {}) => ({
  id: "m", method: "dragging", origin: { x: 0, y: 0 }, passed: { waypoints: points }, ...extra
});

// ---------- Dirección ----------

test("los cuatro cardinales usan coordenadas de pantalla", () => {
  assert.equal(resolveFacing("front", 0, -100), "back");
  assert.equal(resolveFacing("back", 0, 100), "front");
  assert.equal(resolveFacing("front", -100, 0), "left");
  assert.equal(resolveFacing("front", 100, 0), "right");
});

test("diagonal: manda el eje dominante; en empate se conserva el eje previo con el sentido nuevo", () => {
  assert.equal(resolveFacing("front", 300, 100), "right");
  assert.equal(resolveFacing("right", 100, -300), "back");
  assert.equal(resolveFacing("right", -100, -100), "left");
  assert.equal(resolveFacing("left", 100, 100), "right");
  assert.equal(resolveFacing("back", 100, 100), "front");
  assert.equal(resolveFacing("front", 100, -100), "back");
  // Sin orientación previa: eje vertical, siempre el mismo.
  assert.equal(resolveFacing(null, 100, -100), "back");
  // Foundry corre hasta 1 px el destino animado: sigue siendo empate.
  assert.equal(resolveFacing("right", 100, 99), "right");
  assert.equal(resolveFacing("front", 100, 99), "front");
});

test("sin desplazamiento planar no cambia la orientación", () => {
  assert.equal(resolveFacing("left", 0, 0), "left");
  assert.equal(resolveFacing("left", Number.NaN, 5), "left");
});

test("la orientación final es la del último tramo con desplazamiento", () => {
  const path = [{ x: 200, y: 0 }, { x: 200, y: -200 }, { x: 200, y: -200, elevation: 5 }];
  assert.equal(facingAfterMovement(movement(path), "front", isTeleport), "back");
});

test("los puntos intermedios no parten un tramo: decide el tramo completo", () => {
  const path = [
    { x: 100, y: 0, intermediate: true },
    { x: 200, y: 100, intermediate: true },
    { x: 300, y: 100 }
  ];
  assert.equal(facingAfterMovement(movement(path), "front", isTeleport), "right");
  const tail = [{ x: 200, y: 0, intermediate: true }, { x: 300, y: 0, intermediate: true }, { x: 300, y: 100 }];
  assert.equal(facingAfterMovement(movement(tail), "back", isTeleport), "right");
});

test("teletransporte y elevación conservan la orientación; un tramo posterior sí la cambia", () => {
  assert.equal(facingAfterMovement(movement([{ x: 500, y: 0, action: "blink" }]), "back", isTeleport), "back");
  assert.equal(facingAfterMovement(movement([{ x: 0, y: 0, elevation: 10 }]), "left", isTeleport), "left");
  assert.equal(facingAfterMovement(
    movement([{ x: 500, y: 0, action: "blink" }, { x: 400, y: 0, action: "walk" }]), "back", isTeleport), "left");
});

test("deshacer y las reversiones de MTROL son desplazamientos no voluntarios", () => {
  assert.equal(isInvoluntaryMovement({ method: "undo" }, {}), true);
  assert.equal(isInvoluntaryMovement({ method: "api" }, { mtrolMovementOperation: "rollback" }), true);
  assert.equal(isInvoluntaryMovement({ method: "api" }, { mtrolTradeMovementRevert: true }), true);
  assert.equal(isInvoluntaryMovement({ method: "api" }, { mtrolMovementOperation: "reconcile-position" }), false);
  assert.equal(isInvoluntaryMovement({ method: "keyboard" }, {}), false);
});

// ---------- Configuración ----------

test("sólo está activo con la opción marcada y las cuatro imágenes", () => {
  assert.equal(getDirectionalConfig(createDocument()).active, true);
  assert.equal(getDirectionalConfig(createDocument({ enabled: false })).active, false);
  assert.equal(getDirectionalConfig(createDocument({ views: { ...VIEWS, left: "  " } })).active, false);
  assert.equal(getDirectionalConfig({ flags: {} }).active, false);
  assert.equal(getDirectionalConfig(null).active, false);
  assert.equal(getPersistedFacing(createDocument()), "front");
  assert.equal(getPersistedFacing(createDocument({ facing: "arriba" })), "front");
  assert.equal(getPersistedFacing(createDocument({ facing: "left" })), "left");
});

// ---------- Persistencia ----------

test("la orientación viaja en la misma actualización del movimiento, sin segunda escritura", () => {
  const { layer } = createLayer();
  const document = createDocument();
  const operation = {};
  const changes = { x: 200, y: 0 };
  layer.onPreMove(document, movement([{ x: 200, y: 0 }]), operation);
  layer.onPreUpdate(document, changes, operation);
  assert.deepEqual(changes, { x: 200, y: 0, flags: { mtrol: { directionalFacing: "right" } } });
});

test("no escribe nada si la orientación no cambia, si no hay movimiento o si el token es convencional", () => {
  const { layer } = createLayer();
  const same = createDocument({ facing: "right" });
  let operation = {};
  let changes = { x: 200 };
  layer.onPreMove(same, movement([{ x: 200, y: 0 }]), operation);
  layer.onPreUpdate(same, changes, operation);
  assert.deepEqual(changes, { x: 200 });

  changes = { name: "Otro" };
  layer.onPreUpdate(same, changes, {});
  assert.deepEqual(changes, { name: "Otro" });

  const conventional = createDocument({ enabled: false });
  operation = {};
  changes = { x: 200 };
  layer.onPreMove(conventional, movement([{ x: 200, y: 0 }]), operation);
  layer.onPreUpdate(conventional, changes, operation);
  assert.deepEqual(changes, { x: 200 });
});

test("una reversión no escribe orientación y los flags existentes del cambio se conservan", () => {
  const { layer } = createLayer();
  const document = createDocument();
  let operation = { mtrolMovementOperation: "rollback" };
  let changes = { x: 200 };
  layer.onPreMove(document, movement([{ x: 200, y: 0 }]), operation);
  layer.onPreUpdate(document, changes, operation);
  assert.deepEqual(changes, { x: 200 });

  operation = {};
  changes = { x: 200, flags: { mtrol: { otro: 1 }, core: { a: 1 } } };
  layer.onPreMove(document, movement([{ x: 200, y: 0 }]), operation);
  layer.onPreUpdate(document, changes, operation);
  assert.deepEqual(changes.flags, { mtrol: { otro: 1, directionalFacing: "right" }, core: { a: 1 } });
});

test("mover varios tokens en una operación no cruza sus orientaciones", () => {
  const { layer } = createLayer();
  const a = createDocument({ id: "a" });
  const b = createDocument({ id: "b" });
  const operation = {};
  layer.onPreMove(a, movement([{ x: 200, y: 0 }]), operation);
  layer.onPreMove(b, movement([{ x: 0, y: -200 }]), operation);
  const [ca, cb] = [{ x: 200 }, { y: -200 }];
  layer.onPreUpdate(a, ca, operation);
  layer.onPreUpdate(b, cb, operation);
  assert.equal(ca.flags.mtrol.directionalFacing, "right");
  assert.equal(cb.flags.mtrol.directionalFacing, "back");
});

// ---------- Render ----------

test("al dibujar carga las cuatro vistas y muestra la orientación guardada", async () => {
  const { layer, loads } = createLayer();
  const token = createToken(createDocument({ facing: "left" }));
  layer.onDraw(token);
  await flush();
  assert.deepEqual([...loads].sort(), Object.values(VIEWS).sort());
  assert.equal(token.mesh.texture.src, VIEWS.left);
  assert.equal(token.texture.src, "conv.png", "la textura convencional del token no se toca");
  assert.equal(token.document.texture.src, "conv.png");
});

test("un redibujado con texturas ya cargadas aplica la vista sin esperar ni volver a descargar", async () => {
  const { layer, loads } = createLayer();
  const token = createToken(createDocument({ facing: "left" }));
  layer.onDraw(token);
  await flush();
  token.mesh.texture = token.texture;
  layer.onDraw(token);
  assert.equal(token.mesh.texture.src, VIEWS.left);
  assert.equal(loads.length, 4);
});

test("token convencional: no carga, no toca la malla ni pide refrescos", async () => {
  const { layer, loads } = createLayer();
  const token = createToken(createDocument({ enabled: false }));
  layer.onDraw(token);
  layer.onUpdate(token.document, { x: 100 });
  layer.onMove(token.document, movement([{ x: 100, y: 0 }]), {});
  await flush();
  assert.deepEqual([loads.length, token.swaps.length, token.refreshes.length], [0, 0, 0]);
});

test("recorrido con esquina: cada tramo muestra su vista y al final queda la guardada", async () => {
  const { layer } = createLayer();
  const document = createDocument();
  const token = createToken(document);
  layer.onDraw(token);
  await flush();
  const points = [{ x: 200, y: 0 }, { x: 200, y: -200 }, { x: 0, y: -200 }];
  const links = animate(token, points);
  document.flags.mtrol.directionalFacing = "left";
  layer.onMove(document, movement(points), {});
  assert.equal(token.mesh.texture.src, VIEWS.right);
  links[0].resolve();
  await flush();
  assert.equal(token.mesh.texture.src, VIEWS.back);
  links[1].resolve();
  await flush();
  assert.equal(token.mesh.texture.src, VIEWS.left);
  links[2].resolve();
  await flush();
  assert.equal(token.mesh.texture.src, VIEWS.left);
});

test("reversa rápida: el segundo movimiento espera su tramo y termina en la última orientación", async () => {
  const { layer } = createLayer();
  const document = createDocument();
  const token = createToken(document);
  layer.onDraw(token);
  await flush();
  const first = animate(token, [{ x: 200, y: 0 }]);
  document.flags.mtrol.directionalFacing = "right";
  layer.onMove(document, movement([{ x: 200, y: 0 }]), {});
  const second = animate(token, [{ x: 0, y: 0 }], { append: true });
  document.flags.mtrol.directionalFacing = "left";
  layer.onMove(document, movement([{ x: 0, y: 0 }], { origin: { x: 200, y: 0 } }), {});
  assert.equal(token.mesh.texture.src, VIEWS.right);
  first[0].resolve();
  await flush();
  assert.equal(token.mesh.texture.src, VIEWS.left);
  second[0].resolve();
  await flush();
  assert.equal(token.mesh.texture.src, VIEWS.left);
});

test("si la animación se corta y las promesas resuelven en desorden, gana la orientación guardada", async () => {
  const { layer } = createLayer();
  const document = createDocument();
  const token = createToken(document);
  layer.onDraw(token);
  await flush();
  const points = [{ x: 200, y: 0 }, { x: 200, y: -200 }, { x: 0, y: -200 }];
  const links = animate(token, points);
  document.flags.mtrol.directionalFacing = "left";
  layer.onMove(document, movement(points), {});
  links[2].resolve();
  await flush();
  links[1].resolve();
  links[0].resolve();
  await flush();
  assert.equal(token.mesh.texture.src, VIEWS.left);
});

test("sin animación aplica directamente la orientación guardada", async () => {
  const { layer } = createLayer();
  const document = createDocument();
  const token = createToken(document);
  layer.onDraw(token);
  await flush();
  document.flags.mtrol.directionalFacing = "back";
  layer.onMove(document, movement([{ x: 0, y: -200 }]), {});
  assert.equal(token.mesh.texture.src, VIEWS.back);
});

test("un tramo de teletransporte y una reversión no cambian la vista", async () => {
  const { layer } = createLayer();
  const document = createDocument({ facing: "back" });
  const token = createToken(document);
  layer.onDraw(token);
  await flush();
  animate(token, [{ x: 500, y: 0, action: "blink" }]);
  layer.onMove(document, movement([{ x: 500, y: 0, action: "blink" }]), {});
  assert.equal(token.mesh.texture.src, VIEWS.back);
  token.animationContexts.clear();
  animate(token, [{ x: 0, y: 0 }]);
  layer.onMove(document, movement([{ x: 0, y: 0 }], { origin: { x: 500, y: 0 } }), { mtrolMovementOperation: "rollback" });
  assert.equal(token.mesh.texture.src, VIEWS.back);
});

test("una carga lenta no pisa la vista de un movimiento posterior", async () => {
  const slow = deferred();
  const { layer } = createLayer({ delayed: { [VIEWS.right]: slow.promise } });
  const document = createDocument({ facing: "right" });
  const token = createToken(document);
  layer.onDraw(token);
  await flush();
  assert.equal(token.mesh.texture.src, "conv.png");
  document.flags.mtrol.directionalFacing = "back";
  layer.onMove(document, movement([{ x: 0, y: -200 }]), {});
  assert.equal(token.mesh.texture.src, VIEWS.back);
  slow.resolve();
  await flush();
  assert.equal(token.mesh.texture.src, VIEWS.back);
});

test("si falta una textura conserva la última válida, avisa una sola vez y no lanza", async () => {
  const { layer, warnings } = createLayer({ missing: [VIEWS.right] });
  const document = createDocument({ facing: "back" });
  const token = createToken(document);
  layer.onDraw(token);
  await flush();
  for (let i = 0; i < 2; i++) {
    document.flags.mtrol.directionalFacing = "right";
    layer.onMove(document, movement([{ x: 200, y: 0 }]), {});
    await flush();
  }
  assert.equal(token.mesh.texture.src, VIEWS.back);
  assert.equal(warnings.length, 1);
});

test("desactivar la opción devuelve la imagen convencional; cambiar una ruta recarga", async () => {
  const { layer, loads } = createLayer();
  const document = createDocument();
  const token = createToken(document);
  layer.onDraw(token);
  await flush();
  document.flags.mtrol.directional.views.front = "b/front.png";
  layer.onUpdate(document, { flags: { mtrol: { directional: { views: { front: "b/front.png" } } } } });
  await flush();
  assert.equal(token.mesh.texture.src, "b/front.png");
  assert.ok(loads.includes("b/front.png"));
  document.flags.mtrol.directional.enabled = false;
  layer.onUpdate(document, { flags: { mtrol: { directional: { enabled: false } } } });
  assert.equal(token.mesh.texture.src, "conv.png");
});

test("activar la opción en un token ya dibujado muestra su vista", async () => {
  const { layer } = createLayer();
  const document = createDocument({ enabled: false });
  const token = createToken(document);
  layer.onDraw(token);
  document.flags.mtrol.directional.enabled = true;
  layer.onUpdate(document, { flags: { mtrol: { directional: { enabled: true } } } });
  await flush();
  assert.equal(token.mesh.texture.src, VIEWS.front);
});

test("un token destruido durante la carga no se toca", async () => {
  const { layer } = createLayer();
  const token = createToken(createDocument());
  layer.onDraw(token);
  token.destroyed = true;
  await flush();
  assert.equal(token.swaps.length, 0);
});

// ---------- Configuración en la hoja del token ----------

const labels = key => key;

test("el formulario usa los campos de flags, escapa rutas y no se duplica", () => {
  const html = buildDirectionalFieldset({
    enabled: true, views: { ...VIEWS, front: 'x"><img onerror=1>.png' }, localize: labels, idPrefix: "app"
  });
  for (const view of ["front", "back", "left", "right"]) {
    assert.match(html, new RegExp(`name="flags\\.mtrol\\.directional\\.views\\.${view}"`));
  }
  assert.match(html, /name="flags\.mtrol\.directional\.enabled"[^>]* checked/);
  assert.doesNotMatch(html, /<img/);

  const inserted = [];
  const lockRotation = { checked: false };
  const listeners = {};
  let present = false;
  const toggle = { checked: true, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const tab = {
    insertAdjacentHTML: (where, value) => { inserted.push(value); present = true; },
    querySelector: selector => {
      if (selector === "[data-mtrol-directional]") return present ? {} : null;
      if (selector.includes("directional.enabled")) return toggle;
      return null;
    }
  };
  const element = {
    querySelector: selector => selector.includes("data-tab") ? tab : selector.includes("lockRotation") ? lockRotation : null
  };
  const app = { id: "app", token: createDocument(), isEditable: true };
  assert.equal(injectDirectionalFieldset(app, element, { localize: labels }), true);
  assert.equal(injectDirectionalFieldset(app, element, { localize: labels }), false);
  assert.equal(inserted.length, 1);
  listeners.change();
  assert.equal(lockRotation.checked, true, "activar bloquea la rotación de la imagen");
  assert.equal(injectDirectionalFieldset(app, { querySelector: () => null }, { localize: labels }), false);
});

// ---------- Cargar carpeta ----------

const FOLDER = ["front", "back", "left", "right"].map(view => `worlds/mesa/Mi%20h%C3%A9roe/${view}.webp`);

test("una carpeta se reconoce por el nombre de cada imagen, sin importar mayúsculas ni otros archivos", () => {
  const { views, missing, repeated } = matchFolderViews([
    "a/retrato.png", "a/front/otra.png", "a/FRONT.PNG", "a/back.webp", "a/Left.jpg", "a/right.png", "a/right-old.png"
  ]);
  assert.deepEqual(views, { front: "a/FRONT.PNG", back: "a/back.webp", left: "a/Left.jpg", right: "a/right.png" });
  assert.deepEqual([missing, repeated], [[], []]);
});

test("una carpeta incompleta o con una vista repetida dice cuál es el problema", () => {
  assert.deepEqual(matchFolderViews(["a/front.png", "a/back.png"]).missing, ["left", "right"]);
  assert.deepEqual(matchFolderViews([...FOLDER, "x/left.png"]).repeated, ["left"]);
  assert.deepEqual(matchFolderViews(undefined).missing, ["front", "back", "left", "right"]);
});

function createFolderForm({ enabled = false } = {}) {
  const fields = Object.fromEntries(Object.keys(VIEWS).map(view => [view, { value: `antes/${view}.png` }]));
  const walkFields = {};
  const changes = [];
  const toggle = { checked: enabled, dispatchEvent: event => { changes.push(event.type); } };
  return {
    fields, toggle, changes,
    fieldset: {
      isConnected: true,
      querySelector: selector => selector.includes("directional.enabled")
        ? toggle
        : fields[selector.match(/views\.(\w+)"/)?.[1]] ?? (walkFields[selector] ??= {})
    }
  };
}

const folderOptions = (files, warnings = []) => ({
  browse: async () => ({ files }),
  notify: message => { warnings.push(message); },
  localize: labels,
  log: { warn() {} }
});

test("cargar una carpeta completa los cuatro campos y activa la opción; guardar queda en manos del usuario", async () => {
  const form = createFolderForm();
  const warnings = [];
  assert.equal(await loadDirectionalFolder(form.fieldset, folderOptions(FOLDER, warnings)), true);
  assert.deepEqual(Object.keys(VIEWS).map(view => form.fields[view].value).sort(), [...FOLDER].sort());
  assert.equal(form.toggle.checked, true);
  assert.deepEqual(form.changes, ["change"], "avisa el cambio para que se marque «Bloquear rotación»");
  assert.deepEqual(warnings, []);
});

test("si falta una vista, está repetida o la carpeta no abre, avisa y no cambia ningún campo", async () => {
  const cases = [
    [folderOptions(FOLDER.slice(0, 3)), /FolderMissing.*Right/],
    [folderOptions([...FOLDER, "x/front.png"]), /FolderRepeated.*Front/],
    [{ ...folderOptions([]), browse: async () => { throw new Error("sin permiso"); } }, /FolderError/]
  ];
  for (const [options, expected] of cases) {
    const form = createFolderForm();
    const warnings = [];
    assert.equal(await loadDirectionalFolder(form.fieldset, { ...options, notify: message => { warnings.push(message); } }), false);
    assert.deepEqual(Object.values(form.fields).map(field => field.value), Object.keys(form.fields).map(view => `antes/${view}.png`));
    assert.equal(form.toggle.checked, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], expected);
  }
});

test("el botón abre el selector de carpetas y pide las imágenes de la carpeta elegida", async () => {
  const saved = { foundry: globalThis.foundry, CONST: globalThis.CONST, ui: globalThis.ui };
  const opened = [];
  const requests = [];
  class FilePicker {
    constructor(options) { opened.push(options); }
    async browse() { return this; }
    static async browse(...request) { requests.push(request); return { files: FOLDER }; }
  }
  globalThis.foundry = { applications: { apps: { FilePicker: { implementation: FilePicker } } } };
  globalThis.CONST = { IMAGE_FILE_EXTENSIONS: { png: "image/png", webp: "image/webp" } };
  globalThis.ui = { notifications: { warn: assert.fail } };
  try {
    const form = createFolderForm();
    let click;
    const button = { addEventListener: (name, fn) => { click = fn; }, closest: () => form.fieldset };
    const tab = {
      insertAdjacentHTML() {},
      querySelector: selector => selector === "[data-mtrol-directional-folder]" ? button : null
    };
    injectDirectionalFieldset({ id: "app", token: createDocument() }, { querySelector: () => tab }, { localize: labels });
    click();
    assert.equal(opened[0].type, "folder");
    assert.equal(opened[0].current, "antes/front.png");
    const extensions = [".png", ".webp"];
    opened[0].callback("worlds/mesa", { activeSource: "data", source: {} });
    opened[0].callback("vistas", { activeSource: "s3", source: { bucket: "mesa" } });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests, [["data", "worlds/mesa", { extensions }], ["s3", "vistas", { extensions, bucket: "mesa" }]]);
    assert.equal(form.fields.back.value, FOLDER[1]);
  } finally {
    Object.assign(globalThis, saved);
  }
});

test("sin permiso para explorar archivos no se ofrece el botón", () => {
  const options = { enabled: false, views: VIEWS, localize: labels, idPrefix: "app" };
  assert.match(buildDirectionalFieldset(options), /data-mtrol-directional-folder/);
  assert.doesNotMatch(buildDirectionalFieldset({ ...options, canBrowse: false }), /data-mtrol-directional-folder/);
});

test("si la ventana se cerró mientras se leía la carpeta, no toca nada", async () => {
  const form = createFolderForm();
  form.fieldset.isConnected = false;
  assert.equal(await loadDirectionalFolder(form.fieldset, folderOptions(FOLDER)), false);
  assert.equal(form.fields.front.value, "antes/front.png");
});

// ---------- Integración y fronteras ----------

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("la capa no escribe documentos ni usa temporizadores o hooks por frame", () => {
  const code = ["facing", "token-layer", "token-config"]
    .map(name => source(`scripts/tokens/directional-${name}.js`)).join("\n").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /\.update\(|setFlag|updateSource|setTimeout|setInterval|requestAnimationFrame/);
  assert.doesNotMatch(code, /refreshToken|combat|Lerathiel/i);
  assert.match(source("scripts/core/hooks.js"), /registerDirectionalTokenHooks\(\)/);
});

test("los textos existen en español e inglés", () => {
  for (const lang of ["es", "en"]) {
    const group = JSON.parse(source(`lang/${lang}.json`)).MTROL.DirectionalToken;
    for (const key of [
      "Legend", "Enabled", "Hint", "Front", "Back", "Left", "Right",
      "Folder", "FolderHint", "FolderMissing", "FolderRepeated", "FolderError"
    ]) assert.ok(group[key], `${lang}.${key}`);
  }
  assert.equal(JSON.parse(source("lang/es.json")).MTROL.DirectionalToken.Enabled, "Token direccional");
});

test("las cuatro vistas de Lerathiel son PNG RGBA de lienzo cuadrado", () => {
  for (const view of Object.keys(VIEWS)) {
    const png = readFileSync(new URL(`../assets/tokens/lerathiel/${view}.png`, import.meta.url));
    assert.equal(png.toString("latin1", 1, 4), "PNG");
    assert.equal(png.readUInt32BE(16), png.readUInt32BE(20), view);
    assert.equal(png[25], 6, `${view} con canal alfa`);
  }
});
