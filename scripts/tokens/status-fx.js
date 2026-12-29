// Integración de los estados animados con Foundry 14 (comprobado en 14.365).
//
// Puntos de extensión:
// - CONFIG.Token.objectClass: se extiende `Token#_drawEffects` y `Token#_draw` (protegidos).
//   `_drawEffects` sólo se reemplaza si hay iconos que omitir; reproduce el método de 14.365.
//   Para Invisible: `_configureFilterEffect` apaga el filtro de Foundry en este token, y
//   `_refreshMesh` y `_refreshState`, que calculan la opacidad de la malla, le aplican la nuestra.
//   Quién ve el token (`isVisible`, modos de detección) no se toca.
// - CONFIG.ActiveEffect.documentClass: se extiende `_displayScrollingStatus`, el texto
//   flotante «+(Estado)». No cambia datos ni operaciones.
// - CONFIG.statusEffects: se agrega «Confundido», el único estado que falta.

import { logger } from "../utils/logger.js";
import { getDirectionalTokenLayer } from "./directional-token-layer.js";
import { StatusFxLayer } from "./status-fx-layer.js";
import { registerConfusedStatus } from "./status-fx-registry.js";

const SETTING = "statusFxEnabled";
let installed = false;
let hooked = false;

function isEnabled() {
  try {
    return game.settings.get("mtrol", SETTING) !== false;
  } catch {
    return false;
  }
}

export const statusFxLayer = new StatusFxLayer({
  isEnabled,
  getRestTexture: token => getDirectionalTokenLayer()?.getRestTexture(token) ?? null
});

export function createStatusFxTokenClass(Base, layer) {
  return class MtrolToken extends Base {
    async _draw(options) {
      layer.onDrawStart(this);
      return super._draw(options);
    }

    _configureFilterEffect(statusId, active) {
      const ours = active && statusId === CONFIG.specialStatusEffects.INVISIBLE && layer.veils(this);
      super._configureFilterEffect(statusId, active && !ours);
    }

    _refreshMesh() {
      super._refreshMesh();
      this.mesh.alpha *= layer.opacityOf(this);
    }

    _refreshState() {
      super._refreshState();
      this.mesh.alpha *= layer.opacityOf(this);
    }

    async _drawEffects() {
      let kept = null;
      try {
        layer.sync(this);
        const { ALWAYS, CONDITIONAL } = CONST.ACTIVE_EFFECT_SHOW_ICON;
        const shown = (this.actor?.appliedEffects ?? []).filter(effect =>
          effect.showIcon === ALWAYS || (effect.showIcon === CONDITIONAL && effect.isTemporary));
        const others = shown.filter(effect => !layer.replaces(this, effect));
        if (others.length < shown.length) kept = others;
      } catch (error) {
        logger.warn("TOKENS", "No se pudieron actualizar los efectos de estado; se muestran los iconos de Foundry", {
          tokenUuid: this.document?.uuid ?? null, error: error.message
        });
      }
      if (!kept) return super._drawEffects();

      // Token#_drawEffects de 14.365 con la lista filtrada: así, si el último «overlay» era
      // nuestro, el anterior (por ejemplo, muerto) recupera su lugar.
      this.effects.renderable = false;
      this.effects.removeChildren().forEach(child => child.destroy());
      this.effects.bg = this.effects.addChild(new PIXI.Graphics());
      this.effects.bg.zIndex = -1;
      this.effects.overlay = null;
      const overlay = kept.findLast(effect => effect.flags.core?.overlay);
      await Promise.allSettled(kept.map(async (effect, index) => {
        const icon = effect === overlay
          ? await this._drawOverlay(effect.img, effect.tint)
          : await this._drawEffect(effect.img, effect.tint);
        if (icon) icon.zIndex = index;
      }));
      this.effects.sortChildren();
      this.effects.renderable = true;
      this.renderFlags.set({ refreshEffects: true });
    }
  };
}

export function createStatusFxEffectClass(Base, layer) {
  return class MtrolActiveEffect extends Base {
    _displayScrollingStatus(enabled) {
      if (!layer.announces(this)) super._displayScrollingStatus(enabled);
    }
  };
}

/** Los tokens a la vista vuelven a pedir sus iconos y con eso se recalculan los efectos. */
function redrawAll() {
  for (const token of [...(canvas.tokens?.placeables ?? []), ...(canvas.tokens?.preview?.children ?? [])]) {
    token.renderFlags.set({ redrawEffects: true });
  }
}

/** Fase init: antes de que exista algún token. */
export function installStatusFx() {
  if (installed) return false;
  installed = true;
  game.settings.register("mtrol", SETTING, {
    name: "MTROL.StatusFx.SettingName",
    hint: "MTROL.StatusFx.SettingHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: redrawAll
  });
  registerConfusedStatus(CONFIG.statusEffects);
  CONFIG.Token.objectClass = createStatusFxTokenClass(CONFIG.Token.objectClass, statusFxLayer);
  CONFIG.ActiveEffect.documentClass = createStatusFxEffectClass(CONFIG.ActiveEffect.documentClass, statusFxLayer);
  return true;
}

/** Después de los tokens direccionales: su `drawToken` lee la textura original de la malla. */
export function registerStatusFxHooks() {
  if (hooked) return false;
  hooked = true;
  const directional = getDirectionalTokenLayer();
  if (directional) directional.holdsPose = token => statusFxLayer.holdsPose(token);
  Hooks.on("drawToken", token => { statusFxLayer.onDrawEnd(token); });
  Hooks.on("destroyToken", token => { statusFxLayer.remove(token); });
  return true;
}
