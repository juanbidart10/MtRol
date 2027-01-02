// Bloque «cuánto recuperó» de las cards de consumible y de Meditar. Sólo texto: los números ya los resolvió el motor.
const LABELS = Object.freeze({ hp: "HP", mp: "MP" });
const finite = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));

/** Azul para MP, verde para HP. Sin valores previos muestra sólo la cantidad. */
export function buildRecoveryBlock({ resource, restored, before, after, max, caption = "Recupera" } = {}) {
  const key = String(resource ?? "").toLowerCase() === "mp" ? "mp" : "hp";
  const label = LABELS[key];
  const amount = finite(restored) ? Number(restored) : 0;
  const range = [before, after, max].every(finite) ? [before, after, max].map(Number) : null;
  const data = range ? ` data-before="${range[0]}" data-after="${range[1]}" data-max="${range[2]}"` : "";
  return `<div class="mtrol-recovery" data-resource="${key}"${amount > 0 ? "" : ' data-empty="true"'}${data}>
        <p class="mtrol-recovery__amount">${caption}: <strong>+${amount} ${label}</strong></p>
        ${range ? `<p class="mtrol-recovery__range">${range[0]} / ${range[2]} → ${range[1]} / ${range[2]}</p>` : ""}
      </div>`;
}

/** Barra del recurso con el tramo recuperado. Se dibuja en cada cliente; el mensaje guarda sólo los números. */
export function addRecoveryBar(content, documentRef) {
  for (const block of content.querySelectorAll?.(".mtrol-recovery") ?? []) {
    if (block.querySelector(".mtrol-recovery__bar")) continue;
    const [before, after, max] = ["before", "after", "max"].map(key => Number(block.dataset[key]));
    if (![before, after, max].every(Number.isFinite) || max <= 0) continue;
    const percent = value => Math.min(100, Math.max(0, value / max * 100));
    const bar = documentRef.createElement("div");
    bar.className = "mtrol-recovery__bar";
    bar.setAttribute("aria-hidden", "true");
    bar.setAttribute("style", `--from: ${percent(before).toFixed(1)}%; --to: ${percent(after).toFixed(1)}%`);
    block.append(bar);
  }
}
