// =========================
// MTROL - OBJETO SHEET
// =========================

import {
  installMtrolCustomResizeHandle
} from "../mtrol-resize-handle.js";
import { logger } from "../../utils/logger.js";
import { MT_ICONS } from "../../ui/library/mt-icons.js";
import {
  MTROL_MATERIAL_LABELS,
  describeConsumableEffect,
  getObjectTypeIcon,
  getObjectTypeLabel,
  isSectionOpen,
  withCurrentOption
} from "./objeto-presentation.js";

const { ItemSheet } =
  foundry.appv1.sheets;

const MTROL_FALLBACK_ITEM_IMG = "icons/svg/item-bag.svg";

function getSafeImageSrc(src, fallback = MTROL_FALLBACK_ITEM_IMG) {
  if (typeof src === "string" && src.trim()) return src.trim();

  logger.warnOnce("SHEET", "invalid item image replaced", {
    command: "object-sheet.image.resolve",
    status: "fallback",
    reasonCode: "ITEM_IMAGE_INVALID",
    fallback
  }, { key: "object-sheet:image-invalid" });

  return fallback;
}

export const MTROL_MATERIAL_WEIGHTS = {
  papiros_bitacoras: 0,
  consumibles_libros: 1,
  tela_cuero: 1,
  madera: 2,
  hierro: 3,
  plata: 2,
  oro: 2,
  obsidiana: 4,
  platino: 4,
  titanio: 5,
  zafiro: 5,
  rubi: 6,
  diamante: 6,
  dragonil: 7,
  astralitio: 7
};

export class ObjetoSheet extends ItemSheet {

  static get defaultOptions() {

    return foundry.utils.mergeObject(
      super.defaultOptions,
      {
        classes: ["mtrol", "mt-ui", "sheet", "objeto"],
        template: `systems/${game.system.id}/templates/items/objeto-sheet.html`,
        width: 620,
        height: 700,
        scrollY: ["[data-objeto-scroll]"],
        minHeight: 300,
        resizable: true
      }
    );

  }

  get title() {
    return `${game.user.isGM ? "Editar objeto" : "Objeto"}: ${this.item.name}`;
  }

  getData(options) {

    const context =
      super.getData(options);

    context.item = this.item;
    context.system = this.item.system;
    context.esGM = game.user.isGM;
    context.itemImg = getSafeImageSrc(this.item.img);

    const slotActual =
      this.item.system.slot ?? "";

    const tipoActual =
      this.item.system.tipoObjeto ?? "general";

    const materialActual =
      this.item.system.material ?? "";

    const operacionConsumible =
      this.item.system.consumible?.operacion ?? "";

    const recursoConsumible =
      this.item.system.consumible?.recurso ?? "";

    context.esConsumible = tipoActual === "consumible";
    context.operacionesConsumible = [
      { value: "", label: "-", selected: operacionConsumible === "" },
      { value: "restore", label: "Restaurar", selected: operacionConsumible === "restore" }
    ];
    context.recursosConsumible = [
      { value: "", label: "-", selected: recursoConsumible === "" },
      { value: "hp", label: "HP", selected: recursoConsumible === "hp" },
      { value: "mp", label: "MP", selected: recursoConsumible === "mp" }
    ];

    context.slotsCorporales = withCurrentOption([
      { value: "", label: "-", selected: slotActual === "" },
      { value: "cabeza", label: "Cabeza", selected: slotActual === "cabeza" },
      { value: "cuello", label: "Cuello", selected: slotActual === "cuello" },
      { value: "hombros", label: "Hombros", selected: slotActual === "hombros" },
      { value: "brazos", label: "Brazos", selected: slotActual === "brazos" },
      { value: "pecho", label: "Pecho", selected: slotActual === "pecho" },
      { value: "piernas", label: "Piernas", selected: slotActual === "piernas" },
      { value: "pies", label: "Pies", selected: slotActual === "pies" },
      { value: "manoIzq", label: "Mano Izquierda", selected: slotActual === "manoIzq" },
      { value: "manoDer", label: "Mano Derecha", selected: slotActual === "manoDer" },
      { value: "extra", label: "Extra", selected: slotActual === "extra" }
    ], slotActual);

    context.tiposObjeto = withCurrentOption([
      { value: "general", label: "General", selected: tipoActual === "general" },
      { value: "arma", label: "Arma", selected: tipoActual === "arma" },
      { value: "armadura", label: "Armadura", selected: tipoActual === "armadura" },
      { value: "escudo", label: "Escudo", selected: tipoActual === "escudo" },
      { value: "consumible", label: "Consumible", selected: tipoActual === "consumible" },
      { value: "material", label: "Material", selected: tipoActual === "material" },
      { value: "llave", label: "Llave", selected: tipoActual === "llave" },
      { value: "moneda", label: "Moneda", selected: tipoActual === "moneda" }
    ], tipoActual);

    context.materialesObjeto = withCurrentOption([
      { value: "", label: "-", selected: materialActual === "" },
      ...Object.entries(MTROL_MATERIAL_LABELS).map(([value, label]) => ({
        value,
        label,
        selected: materialActual === value
      }))
    ], materialActual);

    context.icons = MT_ICONS;
    context.tipoIcono = getObjectTypeIcon(tipoActual);
    context.tipoEtiqueta = getObjectTypeLabel(tipoActual);
    context.efectoConsumible = describeConsumableEffect(this.item.system.consumible);
    context.secciones = {
      equipamiento: this._isSectionOpen("equipamiento"),
      descripcion: this._isSectionOpen("descripcion")
    };

    return context;

  }

  // Lo que la persona abre o cierra se respeta mientras la ventana siga abierta; si no eligió, decide el tipo de objeto.
  _isSectionOpen(section) {
    return this._mtrolSections?.[section] ?? isSectionOpen(section, this.item.system);
  }

  _toggleSection(form, section) {
    const open = !this._isSectionOpen(section);
    this._mtrolSections = { ...this._mtrolSections, [section]: open };
    this._syncSection(form, section);
  }

  // Plegar sólo oculta: los campos siguen en el formulario, habilitados, y conservan su valor al guardar.
  _syncSection(form, section) {
    const open = this._isSectionOpen(section);
    const box = form?.querySelector?.(`[data-seccion="${section}"]`);
    box?.querySelector("[data-seccion-boton]")?.setAttribute("aria-expanded", String(open));
    const content = box?.querySelector("[data-seccion-contenido]");
    if (content) content.hidden = !open;
  }

  _syncConsumablePreview(form) {
    const field = name => form?.querySelector?.(`[name="system.consumible.${name}"]`)?.value;
    const effect = describeConsumableEffect({ operacion: field("operacion"), recurso: field("recurso"), valor: field("valor") });
    const preview = form?.querySelector?.("[data-consumible-vista]");
    if (!preview) return;
    preview.querySelector("span").textContent = effect.text;
    preview.querySelector("img").src = effect.icon;
  }

  activateListeners(html) {
    super.activateListeners(html);

    html.find("[data-seccion-boton]").on("click.mtrolSection", event => {
      const button = event.currentTarget;
      this._toggleSection(button.closest("form"), button.closest("[data-seccion]").dataset.seccion);
    });
    html.find("[name^='system.consumible.']").on("input.mtrolConsumable", event => {
      this._syncConsumablePreview(event.currentTarget.closest("form"));
    });

    installMtrolCustomResizeHandle(this, html);

    html.find("img")
      .off("error.mtrolImageGuard")
      .on("error.mtrolImageGuard", event => {
        const img = event.currentTarget;
        if (img.src?.endsWith(MTROL_FALLBACK_ITEM_IMG)) return;

        logger.warnOnce("SHEET", "item image load failed", {
          command: "object-sheet.image.load",
          itemUuid: this.item?.uuid ?? null,
          status: "fallback",
          reasonCode: "ITEM_IMAGE_LOAD_FAILED",
          fallback: MTROL_FALLBACK_ITEM_IMG
        }, { key: `object-sheet:image-load:${this.item?.uuid ?? "unknown"}` });

        img.src = MTROL_FALLBACK_ITEM_IMG;
      });

    html.find('select[name="system.material"]')
      .off("change")
      .on("change", this._onMaterialChange.bind(this));

    html.find('select[name="system.tipoObjeto"]')
      .off("change.mtrolConsumable")
      .on("change.mtrolConsumable", event => {
        const form = event.currentTarget.closest("form");
        const section = form?.querySelector?.("[data-mtrol-consumable-config]");
        if (section) section.hidden = event.currentTarget.value !== "consumible";
      });
  }

  async _onMaterialChange(event) {
    if (!game.user.isGM) return;

    const material =
      event.currentTarget.value;

    if (!(material in MTROL_MATERIAL_WEIGHTS)) return;

    const peso =
      MTROL_MATERIAL_WEIGHTS[material];

    const pesoInput =
      this.element.find('input[name="system.peso"]');

    pesoInput.val(peso);

    await this.item.update({
      "system.material": material,
      "system.peso": peso
    });
  }

  async _updateObject(event, formData) {
    if (game.user.isGM) {
      const material =
        formData["system.material"];

      if (material in MTROL_MATERIAL_WEIGHTS) {
        formData["system.peso"] =
          MTROL_MATERIAL_WEIGHTS[material];
      }

      return super._updateObject(event, formData);
    }

    const img =
      formData.img;

    if (img) {
      return this.item.update({ img });
    }

    return null;
  }

}                  
