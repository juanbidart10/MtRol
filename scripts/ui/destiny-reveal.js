// =========================
// MTROL - CARTA DE DHARMA / KARMA: ANIMACIÓN
// =========================
// Sólo presentación local: no escribe en el Actor ni envía nada. El aviso del
// chat (destiny-chat-card.js) es independiente y no cambia.

import { preUpdateActorDispatcher, updateActorDispatcher } from "../core/hook-dispatcher.js";
import { logger } from "../utils/logger.js";
import { readDestinyReveal, recordDestinyCrossing } from "./destiny-reveal-events.js";

const DURATION_MS = 6000;
const LABELS = Object.freeze({ dharma: "Dharma", karma: "Karma" });

export const destinyRevealImage = name =>
  new URL(`../../assets/ui/destiny-reveal/${name}.webp`, import.meta.url).href;

export function canSeeDestinyReveal(actor, user) {
  return Boolean(user && (user.isGM || actor?.testUserPermission?.(user, "OBSERVER")));
}

/** Muestra las cartas de a una; un fallo no frena a las siguientes. */
export function createRevealQueue(reveal, onError) {
  const pending = [];
  let draining = null;
  const drain = async () => {
    while (pending.length) {
      try { await reveal(pending.shift()); }
      catch (error) { onError(error); }
    }
    draining = null;
  };
  return cards => {
    pending.push(...cards);
    return draining ??= drain();
  };
}

async function revealDestinyCard({ type, name }) {
  const label = LABELS[type];
  const host = document.createElement("div");
  host.dataset.mtrolDestinyReveal = type;
  host.style.cssText = "position:fixed;inset:0;z-index:99999;pointer-events:none";
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
  section{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:3vh;background:radial-gradient(ellipse,#170e08bf,#08080985);text-align:center;pointer-events:none}
  main{perspective:1100px}
  article{height:min(57vh,105vw);aspect-ratio:.621;position:relative}
  img{position:absolute;inset:0;width:100%;height:100%;border-radius:7% / 4.35%}
  [hidden]{display:none}
  p{margin:0;font:max(clamp(17px,3vh,30px),min(2.78vh,2.5vw))/1.4 Georgia,serif;width:94vw;color:#ffe8bd;text-shadow:0 2px 5px black,0 0 12px black;overflow-wrap:anywhere}
  strong{display:block;letter-spacing:.05em;color:white}
  </style><section style="opacity:0"><main><article></article></main><p role="status"></p></section>`;
  const panel = root.querySelector("section");
  const card = root.querySelector("article");
  const message = root.querySelector("p");
  const who = document.createElement("strong");
  who.textContent = name;
  message.append(who, "ha logrado sacar una carta de " + label);
  const [back, face] = ["MT", label].map(image => {
    const element = new Image();
    element.alt = image;
    element.src = destinyRevealImage(image);
    card.append(element);
    return element;
  });
  await Promise.all([back.decode(), face.decode()]);

  document.body.append(host);
  let frame = 0;
  let timer = 0;
  try {
    const start = performance.now();
    const clamp = value => Math.min(1, Math.max(0, value));
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    await new Promise((resolve, reject) => {
      // Una pestaña oculta no recibe cuadros: el reloj cierra igual a los 6 s y la
      // cola no se acumula hasta que el jugador vuelve.
      timer = setTimeout(resolve, DURATION_MS);
      const draw = () => {
        try {
          const elapsed = performance.now() - start;
          const turn = clamp((elapsed - 1200) / 1500);
          const angle = 90 * (1 - Math.cos(Math.PI * turn));
          const front = angle >= 90;
          back.hidden = front;
          face.hidden = !front;
          panel.style.opacity = Math.min(clamp(elapsed / 550), clamp((DURATION_MS - elapsed) / 700));
          if (!reduced) {
            const pulse = Math.sin(turn * Math.PI);
            const scale = 0.84 + 0.16 * clamp(elapsed / 650) + 0.06 * pulse;
            card.style.transform = `rotateY(${front ? angle - 180 : angle}deg) scale(${scale})`;
            card.style.filter = `brightness(${1 + 0.28 * pulse})`;
          }
          message.style.opacity = clamp((elapsed - 2270) / 480);
          frame = requestAnimationFrame(draw);
        } catch (error) { reject(error); }
      };
      draw();
    });
  } finally {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    host.remove();
  }
}

const showDestinyCards = createRevealQueue(revealDestinyCard, error =>
  logger.warn("DESTINY", "no se pudo mostrar la carta", { reasonCode: "DESTINY_REVEAL_FAILED", error: error?.message ?? String(error) }));

export function registerDestinyReveal({
  preUpdate = preUpdateActorDispatcher,
  update = updateActorDispatcher,
  show = showDestinyCards
} = {}) {
  // Después de los guards del Actor: una escritura que ellos rechazan no llega acá.
  const installed = preUpdate.subscribe("destiny-reveal.record", (actor, changes, options) => {
    recordDestinyCrossing(actor, changes, options);
  }, { priority: 200 });
  if (!installed) return false;
  update.subscribe("destiny-reveal.show", (actor, changes, options) => {
    const cards = readDestinyReveal(actor, changes, options);
    if (!cards.length || !canSeeDestinyReveal(actor, game.user)) return;
    // Sin await: la animación no demora a los demás suscriptores de updateActor.
    void show(cards.map(type => ({ type, name: actor.name })));
  }, { priority: 200 });
  return true;
}
