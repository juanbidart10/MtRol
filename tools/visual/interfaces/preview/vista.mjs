// Vista previa publicable: monta una interfaz por vez con el arnés. Lo que necesita Foundry (dados, permisos, otros
// jugadores) avisa en lugar de ejecutarse.
globalThis.MTROL_TEXTS = await (await fetch("plantillas.json")).json();
await import("./modulos.mjs");
await import("./harness.mjs");
const { mountSheet, mountHud, mountObject, mountTrade } = globalThis.__ui;

const aviso = document.getElementById("aviso");
let reloj = 0;
function avisar(texto) {
  aviso.textContent = texto;
  aviso.hidden = false;
  clearTimeout(reloj);
  reloj = setTimeout(() => { aviso.hidden = true; }, 2600);
}
addEventListener("mtrol-aviso", event => avisar(event.detail.message));

let hud = null;
let desglose = false;
function verTooltip(indice) {
  hud.app.tooltip.show(indice, () => document.querySelector(`.mtrol-astrolabio [data-slot-index="${indice}"]`), { shiftKey: desglose });
}

const MONTAR = {
  ficha: opcion => mountSheet({ gm: opcion === "gm", tab: solapa }),
  async hud(opcion) {
    desglose = opcion === "desglose";
    hud = await mountHud({ blocked: opcion === "bloqueado", y: 0.9 });
    verTooltip(0);
    return hud;
  },
  async astrolabio(opcion) { hud = await mountHud({ config: true, full: opcion === "lleno" }); return hud; },
  objetos: opcion => mountObject({ kind: opcion }),
  comercio: opcion => mountTrade({ mode: opcion })
};

let actual = null;
let solapa;
let turno = Promise.resolve();
async function mostrar({ vista, opcion }) {
  aviso.hidden = true;
  solapa = actual?.sheet?.tab ?? solapa;
  hud?.app.tooltip.hide();
  hud = null;
  await (actual?.app ?? actual?.sheet ?? actual)?.close?.();
  document.querySelectorAll(".application, .window-app").forEach(nodo => nodo.remove());
  actual = await MONTAR[vista](opcion);
  document.getElementById("cargando").hidden = true;
}
addEventListener("message", event => {
  if (MONTAR[event.data?.vista]) turno = turno.then(() => mostrar(event.data)).catch(error => { console.error(error); avisar("No se pudo abrir esta interfaz."); });
});

const PROPIO = ".sheet-tabs, .mtrol-inventory-inspector-close, .mtrol-inventory-search, .mtrol-inventory-filter, summary";
addEventListener("click", event => {
  const boton = event.target.closest("button, a, .header-button");
  const frenar = texto => { event.preventDefault(); event.stopImmediatePropagation(); if (texto) avisar(texto); };
  if (boton?.matches(".close, [data-window]")) return frenar("En la vista previa la ventana queda abierta.");
  const ranura = event.target.closest(".mtrol-astrolabio [data-slot-index]");
  if (ranura) {
    frenar();
    if (ranura.dataset.empty === "true") hud.app.tooltip.hide(); else verTooltip(Number(ranura.dataset.slotIndex));
    return undefined;
  }
  if (event.target.closest(".mtrol-personaje") && boton && !boton.closest(PROPIO)) {
    return frenar(boton.dataset.mtrolOpenJournal === undefined ? "Esta acción se ejecuta en Foundry." : "El diario se abre en Foundry.");
  }
  if (event.target.closest(".mtrol-trade-app [data-action='cancel']")) return frenar("En Foundry, esto cancela el comercio.");
  return undefined;
}, true);
addEventListener("change", event => {
  if (event.target.closest(".mtrol-personaje") && !event.target.closest(PROPIO) && !event.target.name) event.stopImmediatePropagation();
}, true);

parent.postMessage("lista", "*");
