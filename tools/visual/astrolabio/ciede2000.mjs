// CIEDE2000 (Sharma, Wu, Dalal 2005) sobre sRGB D65. Puro: se usa en Node (test del arnés) y en Chromium.
const toLinear = c => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const f = t => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);

export function rgbToLab(r, g, b) {
  const R = toLinear(r);
  const G = toLinear(g);
  const B = toLinear(b);
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const rad = deg => (deg * Math.PI) / 180;
const deg = r => (r * 180) / Math.PI;

export function deltaE00([L1, a1, b1], [L2, a2, b2]) {
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h = (bb, ap) => (bb === 0 && ap === 0 ? 0 : (deg(Math.atan2(bb, ap)) + 360) % 360);
  const h1p = h(b1, a1p);
  const h2p = h(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dhp / 2));
  const Lbp = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    else hbp = (h1p + h2p) / 2;
  }
  const T = 1 - 0.17 * Math.cos(rad(hbp - 30)) + 0.24 * Math.cos(rad(2 * hbp)) + 0.32 * Math.cos(rad(3 * hbp + 6)) - 0.2 * Math.cos(rad(4 * hbp - 63));
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(rad(2 * dTheta)) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

/**
 * Compara una captura propia con fondo transparente contra un objetivo opaco (PNG aprobada o maqueta
 * local). La captura propia se compone SOBRE `scene`, la misma escena del objetivo renderizada sin HUD:
 * así el mapa no se compara como parte del HUD (CONTRATO) y los bordes y la sombra semitransparentes se
 * comparan con su mezcla real, sin sumar la sombra dos veces. `coverage` (opcional) = alfa esperado
 * (maqueta local transparente): un píxel donde una cubre (α ≥ 128) y la otra no cuenta como fuera de
 * tolerancia aunque el color coincida (pieza ausente o sobrante = FAIL, R2.1).
 * `regions` = cajas excluidas declaradas antes de ejecutar. `opaqueOnly` (contra las PNG oficiales, cuya escena
 * no se puede reproducir): solo se compara color donde la cobertura es prácticamente opaca (α ≥ opaqueOnly);
 * el resto es escena o mezcla con escena y se informa aparte (`sceneDependent`). La cobertura se verifica igual.
 */
export function compareRgba(own, scene, target, { width, height, threshold = 3, regions = [], coverage = null, ownIsOpaque = false, opaqueOnly = 0, checkCoverage = true, boxes = [] }) {
  const excluded = (x, y) => regions.some(r => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  let count = 0;
  let inRegions = 0;
  let coverageMismatch = 0;
  let maxDelta = 0;
  let sceneDependent = 0;
  const diff = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      diff[i + 3] = 255;
      if (excluded(x, y)) { inRegions += 1; diff[i + 2] = 255; continue; }
      const mismatch = coverage && checkCoverage ? (own[i + 3] >= 128) !== (coverage[i + 3] >= 128) : false;
      if (opaqueOnly && !mismatch && (coverage?.[i + 3] ?? 255) < opaqueOnly) {
        sceneDependent += 1;
        diff[i + 1] = 90;
        continue;
      }
      const a = ownIsOpaque ? 1 : own[i + 3] / 255;
      const mine = [0, 1, 2].map(k => Math.round(own[i + k] * a + scene[i + k] * (1 - a)));
      const d = deltaE00(rgbToLab(...mine), rgbToLab(target[i], target[i + 1], target[i + 2]));
      if (d > maxDelta) maxDelta = d;
      if (mismatch) coverageMismatch += 1;
      if (d > threshold || mismatch) {
        count += 1;
        diff[i] = 255;
        if (mismatch) diff[i + 1] = 200;
      } else {
        const gray = Math.round((mine[0] + mine[1] + mine[2]) / 9);
        diff[i] = gray; diff[i + 1] = gray; diff[i + 2] = gray;
      }
    }
  }
  const total = width * height;
  // Por pieza (caja de geometria.json): una pieza ausente, desplazada o con estado distinto concentra la
  // diferencia en su caja aunque el total quede bajo el 0,5 % (R2.1: eso también es FAIL).
  const perBox = boxes.map(box => {
    let boxOver = 0;
    let area = 0;
    for (let y = box.y; y < Math.min(height, box.y + box.h); y += 1) {
      for (let x = box.x; x < Math.min(width, box.x + box.w); x += 1) {
        if (excluded(x, y)) continue;
        area += 1;
        const i = (y * width + x) * 4;
        if (diff[i] === 255 && diff[i + 2] !== 255 && diff[i + 1] !== 90) boxOver += 1;
      }
    }
    return { pieza: box.pieza, x: box.x, y: box.y, over: boxOver, ratio: area ? boxOver / area : 0 };
  });
  return { perBox, total, over: count, coverageMismatch, inRegions, sceneDependent, compared: total - inRegions - sceneDependent, maxDelta, overPercent: (count / total) * 100, diff };
}
