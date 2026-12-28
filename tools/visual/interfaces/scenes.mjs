// Escenas del arnés: cada una deja la interfaz en un estado y, si corresponde, comprueba que nada quede cortado.
import assert from "node:assert/strict";

const mount = (name, options) => page => page.evaluate(([fn, data]) => globalThis.__ui[fn](data).then(value => { globalThis.__app = value; }), [name, options]);
const steps = (...list) => async page => { for (const step of list) await step(page); };
const hover = selector => page => page.locator(selector).first().hover();
const click = selector => page => page.locator(selector).first().click();
const shift = page => page.keyboard.down("Shift");

/** Lo visible de `selector` entra entero en pantalla y ningún control desborda su contenedor a lo ancho. */
const fits = selector => async page => {
  const result = await page.evaluate(query => {
    const root = document.querySelector(query);
    const box = root.getBoundingClientRect();
    const cut = [...root.querySelectorAll("button, input, select, .mt-ficha, .mt-insignia")].filter(node => {
      const inner = node.getBoundingClientRect();
      return node.checkVisibility() && inner.width > 1 && (inner.left < box.left - 1 || inner.right > box.right + 1);
    }).map(node => node.className || node.name);
    return { box: [box.left, box.top, box.right, box.bottom].map(Math.round), cut, view: [innerWidth, innerHeight] };
  }, selector);
  const [left, top, right, bottom] = result.box;
  assert.ok(left >= 0 && top >= 0 && right <= result.view[0] && bottom <= result.view[1], `${selector} sale de pantalla: ${result.box}`);
  assert.deepEqual(result.cut, [], `controles cortados en ${selector}`);
};
/** Los grupos de una misma fila no se pisan. */
const apart = (...selectors) => async page => {
  const boxes = await page.evaluate(list => list.map(query => document.querySelector(query).getBoundingClientRect()).map(({ left, right }) => ({ left, right })), selectors);
  boxes.slice(1).forEach((box, index) => assert.ok(box.left >= boxes[index].right - 1, `${selectors[index + 1]} pisa ${selectors[index]}`));
};
const TOOLTIP = ".mt-tooltip:popover-open";
const PANEL = ".mtrol-action-hud__config";
const SLOT = ".mtrol-astrolabio [data-slot-index='0']";

const slotIds = page => page.evaluate(() => globalThis.__app.flags.mtrol.actionHud.actors.hero.banks[0].slots.map(slot => slot?.itemId ?? null));
const names = page => page.locator(".mt-ficha:visible .mt-ficha__nombre").allTextContents();

export const SCENES = [
  { id: "01-tooltip-compacto", run: steps(mount("mountHud", {}), hover(SLOT)), check: fits(TOOLTIP) },
  { id: "02-tooltip-ampliado", run: steps(mount("mountHud", {}), hover(SLOT), shift), check: fits(TOOLTIP) },
  { id: "03-tooltip-bloqueado", run: steps(mount("mountHud", { blocked: true }), hover(SLOT)), check: fits(TOOLTIP) },
  { id: "04-tooltip-enfriamiento", run: steps(mount("mountHud", {}), hover(SLOT.replace("'0'", "'1'"))), check: fits(TOOLTIP) },
  { id: "05-configurador", run: mount("mountHud", { config: true }), check: steps(fits(PANEL), apart(".mt-config__cabeza h2", ".mt-config__tamano label", ".mt-config__tamano output", ".mt-config__tema select")) },
  { id: "06-configurador-busqueda", run: steps(mount("mountHud", { config: true }), page => page.locator("[data-library-search]").fill("orbe")), check: fits(PANEL) },
  { id: "07-configurador-completo", run: steps(mount("mountHud", { config: true, full: true }), click("[data-library-add]")), check: fits(PANEL) },
  { id: "08-hud-reducido", run: steps(mount("mountHud", { scale: 0.5 }), hover(SLOT)), check: fits(TOOLTIP) },
  { id: "09-consumible", run: mount("mountObject", { kind: "pocion" }), check: fits(".objeto") },
  { id: "10-arma", run: mount("mountObject", { kind: "espada" }), check: fits(".objeto") },
  { id: "11-armadura", run: mount("mountObject", { kind: "coraza" }), check: fits(".objeto") },
  { id: "12-equipamiento-desplegado", run: steps(mount("mountObject", { kind: "pocion" }), click("[data-seccion='equipamiento'] [data-seccion-boton]"), page => page.locator("[data-seccion='descripcion']").scrollIntoViewIfNeeded()), check: fits(".objeto") },
  { id: "13-comercio-pendiente", run: mount("mountTrade", {}), check: fits(".mtrol-trade-app") },
  { id: "14-comercio-confirmado", run: mount("mountTrade", { mode: "confirmed" }), check: fits(".mtrol-trade-app") },
  { id: "15-comercio-invalidado", run: mount("mountTrade", { mode: "invalid" }), check: fits(".mtrol-trade-app") },
  { id: "16-comercio-inspeccion", run: steps(mount("mountTrade", {}), click("[data-action='inspect']")), check: fits(".mtrol-trade-app") },
  { id: "17-monitor-gm", run: mount("mountGM", {}), check: fits(".mtrol-trade-gm-monitor") },
  { id: "19-historial-gm", run: mount("mountGM", { kind: "history" }), check: fits(".mtrol-trade-audit-history") },
  { id: "20-recuperacion-gm", run: mount("mountGM", { kind: "recovery" }), check: fits(".mtrol-trade-recovery") },
  { id: "21-comercio-solicitud", run: mount("mountTrade", { mode: "requested" }), check: fits(".mtrol-trade-app") },
  { id: "22-tooltip-objeto", run: steps(mount("mountTrade", {}), hover("[data-trade-list='other'] .mt-ficha"), shift), check: fits(TOOLTIP) },

  ...["personaje", "combate", "competencias", "inventario", "progresion"].map((tab, index) => ({ id: `${23 + index}-hoja-${tab}`, run: mount("mountSheet", { tab }) })),

  // ---------- Comportamiento ----------
  { id: "50-agregar-reemplazar-vaciar", run: mount("mountHud", { config: true }), async check(page) {
    await page.locator("[data-library-search]").fill("orbe aum");
    assert.deepEqual(await names(page), ["Orbe Aumentado"]);
    await page.locator("[data-library-add]:visible").click();
    await page.waitForFunction(() => globalThis.__app.app.renders > 1);
    assert.equal((await slotIds(page))[4], "orbe-a", "+ usa la primera ranura libre");
    assert.equal(await page.locator("[data-library-search]").inputValue(), "orbe aum", "la búsqueda sobrevive al redibujado");
    await page.locator("[data-library-search]").fill("");
    await page.locator(`${PANEL} [data-slot-index='0'] [data-pick-slot]`).click();
    await page.locator("[data-library-entry]", { hasText: "Orbe Control" }).locator("[data-library-add]").click();
    assert.equal((await slotIds(page))[0], "muro", "no reemplaza sin confirmar");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("[data-config-notice]").isVisible(), false);
    assert.ok(await page.locator(PANEL).isVisible(), "Escape cierra la pregunta, no el panel");
    await page.locator("[data-library-entry]", { hasText: "Orbe Control" }).locator("[data-library-add]").click();
    await page.locator("[data-config-confirm]").click();
    await page.waitForFunction(() => globalThis.__app.flags.mtrol.actionHud.actors.hero.banks[0].slots[0]?.itemId === "orbe-c");
    await page.locator("[data-clear-bank]").click();
    assert.equal((await slotIds(page)).filter(Boolean).length, 5, "vaciar también pregunta");
    await page.locator("[data-config-confirm]").click();
    await page.waitForFunction(() => globalThis.__app.flags.mtrol.actionHud.actors.hero.banks[0].slots.every(slot => slot === null));
    assert.equal(await page.evaluate(() => globalThis.__app.flags.mtrol.actionHud.actors.hero.banks[1].slots.filter(Boolean).length), 2, "los otros bancos quedan");
  } },
  { id: "51-arrastrar", run: mount("mountHud", { config: true }), async check(page) {
    await page.locator("[data-library-entry]", { hasText: "Orbe Aumentado" }).dragTo(page.locator(`${PANEL} [data-slot-index='7']`));
    await page.waitForFunction(() => globalThis.__app.flags.mtrol.actionHud.actors.hero.banks[0].slots[7]?.itemId === "orbe-a");
    await page.locator(`${PANEL} [data-slot-index='0']`).dragTo(page.locator(`${PANEL} [data-slot-index='1']`));
    await page.waitForFunction(() => globalThis.__app.flags.mtrol.actionHud.actors.hero.banks[0].slots[0]?.itemId === "aliento");
    assert.equal((await slotIds(page))[1], "muro", "entre ranuras se intercambian");
  } },
  { id: "52-shift", run: steps(mount("mountHud", {}), hover(SLOT)), async check(page) {
    const view = () => page.locator(TOOLTIP).getAttribute("data-view");
    assert.equal(await view(), "compact");
    await page.keyboard.down("Shift");
    assert.equal(await view(), "expanded");
    await page.keyboard.up("Shift");
    assert.equal(await view(), "compact");
    await page.evaluate(() => globalThis.__app.app.render());
    assert.equal(await page.locator(TOOLTIP).count(), 1, "sobrevive al redibujado del HUD");
    await page.waitForTimeout(100);
    await page.mouse.move(5, 5);
    assert.equal(await page.locator(TOOLTIP).count(), 0);
  } },
  { id: "56-tooltip-no-tapa", run: mount("mountHud", { config: true }), async check(page) {
    const tooltip = page.locator(TOOLTIP);
    await page.locator(`${PANEL} [data-slot-index='0'] [data-pick-slot]`).click();
    assert.equal(await tooltip.count(), 0, "activar una ranura lo cierra");
    await page.locator("[data-library-entry]", { hasText: "Orbe Aumentado" }).locator("[data-library-add]").click();
    await page.locator("[data-config-confirm]").waitFor();
    await page.waitForTimeout(150);
    assert.equal(await tooltip.count(), 0, "el aviso corre la lista bajo el mouse quieto");
    await page.locator("[data-library-entry]").nth(1).hover();
    assert.equal(await tooltip.count(), 0, "con la pregunta abierta no aparece");
    for (const index of [8, 9]) {
      await page.locator(`${PANEL} [data-slot-index='${index}']`).hover();
      assert.equal(await tooltip.count(), 0, "tampoco el de las ranuras");
    }
    await page.locator("[data-config-dismiss]").click();
    await page.locator("[data-library-entry]").nth(1).hover();
    assert.equal(await tooltip.count(), 1, "después vuelve");
    await page.locator(`${PANEL} [data-slot-index='0']`).hover();
    assert.equal(await tooltip.count(), 1, "también en las ranuras");
  } },
  { id: "57-hoja-arrastrar", run: mount("mountSheet", { tab: "inventario" }), async check(page) {
    await page.locator(".mtrol-inventory-item-row[data-item-id='guantes']").dragTo(page.locator("[data-slot='brazos']"));
    await page.waitForFunction(() => globalThis.__app.actor.system.equipamiento.brazos === "guantes");
  } },
  { id: "53-objeto-conserva-campos", run: mount("mountObject", { kind: "pocion" }), async check(page) {
    const read = () => page.evaluate(() => Object.fromEntries(new FormData(document.querySelector(".mtrol-objeto-sheet"))));
    const before = await read();
    await page.locator("[data-seccion='equipamiento'] [data-seccion-boton]").click();
    await page.locator("[name='system.tipoObjeto']").selectOption("arma");
    assert.equal(await page.locator("[data-mtrol-consumable-config]").isVisible(), false);
    assert.deepEqual(await read(), { ...before, "system.tipoObjeto": "arma" }, "ocultar secciones no cambia ningún valor");
    await page.locator("[name='system.tipoObjeto']").selectOption("consumible");
    await page.locator("[name='system.consumible.recurso']").selectOption("mp");
    assert.equal(await page.locator("[data-consumible-vista] span").textContent(), "Restaura 10 MP al usarlo.");
  } },
  { id: "54-comercio-cantidades", run: mount("mountTrade", {}), async check(page) {
    const more = page.locator("[data-trade-list='own'] [data-item-id='pocion'] [data-step='1']");
    await more.click();
    await more.click();
    await more.click();
    assert.equal(await page.locator("[data-action='confirm']").isDisabled(), true, "no se confirma con cambios sin enviar");
    await page.waitForFunction(() => globalThis.__app.calls.length === 1);
    await page.waitForTimeout(500);
    const calls = await page.evaluate(() => globalThis.__app.calls);
    assert.equal(calls.length, 1, "tres toques, un envío");
    assert.deepEqual([calls[0][1].revision, calls[0][1].entries.find(entry => entry.itemId === "pocion").quantity], [3, 5]);
    await page.locator("[data-trade-list='inventory'] [data-item-id='mana'] [data-action='add']").click();
    await page.waitForFunction(() => globalThis.__app.session.publicOffers.participantA.length === 3);
    await page.locator("[data-action='confirm']").click();
    await page.waitForFunction(() => globalThis.__app.calls.at(-1)[0] === "confirm");
    assert.equal(await page.evaluate(() => globalThis.__app.calls.at(-1)[1].revision === globalThis.__app.session.revision), true);
    assert.equal(await page.locator("[data-confirmation='own']").textContent(), "Confirmada");
  } },
  { id: "55-cierre-limpio", run: mount("mountTrade", {}), async check(page) {
    await page.evaluate(async () => {
      const add = window.addEventListener.bind(window);
      const remove = window.removeEventListener.bind(window);
      globalThis.__open = 0;
      window.addEventListener = (...args) => { globalThis.__open += 1; add(...args); };
      window.removeEventListener = (...args) => { globalThis.__open -= 1; remove(...args); };
    });
    await page.locator("[data-trade-list='own'] .mt-ficha").first().hover();
    assert.ok(await page.evaluate(() => globalThis.__open) > 0);
    await page.evaluate(() => globalThis.__app.app.close());
    assert.equal(await page.evaluate(() => globalThis.__open), 0, "al cerrar no quedan oyentes");
  } }
];
