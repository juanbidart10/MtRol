// HUD Astrolabio · geometría base (Fase 1, función pura).
// Copia congelada e idéntica de geometria.json del paquete de diseño MT-HUD-MASTER (inmutable, PR #25):
// hijos directos del contenedor 1280 × 400 en orden de pintura, medidos en el tema violeta; x/y desde la
// esquina superior izquierda. Las geometrías se comparten entre familias. No editar a mano: el test T2
// exige igualdad profunda contra el fixture verificado por SHA-256.

function deepFreeze(value) {
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

export const ASTROLABIO_BASE_SIZE = deepFreeze({ width: 1280, height: 400 });

export const ASTROLABIO_GEOMETRY = deepFreeze([
  { pieza: "conector-izquierdo-violeta", x: 160, y: 228, w: 320, h: 80 },
  { pieza: "marco-izquierdo-violeta", x: 0, y: 85, w: 540, h: 180 },
  { pieza: "conector-derecho-violeta", x: 800, y: 228, w: 320, h: 80 },
  { pieza: "marco-derecho-violeta", x: 740, y: 85, w: 540, h: 180 },
  { pieza: "face0", x: 550, y: 82, w: 180, h: 180 },
  { pieza: "astrolabio-violeta", x: 480, y: 0, w: 320, h: 320 },
  { pieza: "medallon-mt", x: 612, y: 17, w: 57, h: 57 },
  { pieza: "HP", x: 480, y: 0, w: 320, h: 320 },
  { pieza: "val", x: 544, y: 256, w: 80, h: 24 },
  { pieza: "control", x: 1180, y: 143, w: 38, h: 38 },
  { pieza: "MP", x: 480, y: 0, w: 320, h: 320 },
  { pieza: "val", x: 656, y: 256, w: 80, h: 24 },
  { pieza: "control", x: 1180, y: 187, w: 38, h: 38 },
  { pieza: "soporte-violeta", x: 320, y: 289, w: 640, h: 102 },
  { pieza: "tab active", x: 345, y: 301, w: 184, h: 50 },
  { pieza: "tab ", x: 529, y: 301, w: 226, h: 50 },
  { pieza: "tab ", x: 755, y: 301, w: 180, h: 50 },
  { pieza: "gema-amatista", x: 622, y: 257, w: 36, h: 68 },
  { pieza: "slot", x: 119, y: 151, w: 80, h: 80 },
  { pieza: "slot", x: 197, y: 151, w: 80, h: 80 },
  { pieza: "slot", x: 275, y: 151, w: 80, h: 80 },
  { pieza: "slot", x: 353, y: 151, w: 80, h: 80 },
  { pieza: "slot", x: 431, y: 151, w: 80, h: 80 },
  { pieza: "slot", x: 770, y: 151, w: 80, h: 80 },
  { pieza: "slot", x: 848, y: 151, w: 80, h: 80 },
  { pieza: "slot", x: 926, y: 151, w: 80, h: 80 },
  { pieza: "slot", x: 1004, y: 151, w: 80, h: 80 },
  { pieza: "slot", x: 1082, y: 151, w: 80, h: 80 }
]);

export const ASTROLABIO_SLOT_BOXES = deepFreeze(ASTROLABIO_GEOMETRY.filter(entry => entry.pieza === "slot").map(entry => ({ ...entry })));

export const ASTROLABIO_TAB_BOXES = deepFreeze(ASTROLABIO_GEOMETRY.filter(entry => entry.pieza.startsWith("tab")).map(entry => ({ ...entry })));
