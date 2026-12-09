// R11 MOV-03: en Foundry v13+/v14 los valores preparados x/y del TokenDocument
// están animados; la API exige `_source` para la posición no animada. Toda
// decisión de movimiento (costo, origen, colisión, confirmación, rollback,
// reconciliación) usa la posición persistida. Sin `_source` (dobles de test o
// datos parciales) se usa x/y.
export function persistedPosition(token) {
  const source = token?._source;
  return source && source.x !== undefined && source.y !== undefined ? source : token;
}

export function persistedPoint(token) {
  const position = persistedPosition(token);
  return { x: Number(position?.x), y: Number(position?.y) };
}
