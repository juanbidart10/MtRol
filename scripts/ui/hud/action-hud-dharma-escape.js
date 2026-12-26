// HUD Astrolabio · Fase 3D · T31j (UAT en Foundry, 2026-12-25): Escape con el foco en el HUD o en su panel
// limpia la evidencia de una invalidación de Dharma (tabla de estados A-R3-02). Se escucha en la raíz del HUD
// (no en document ni window, T16) y no se registra como atajo (T15: Escape es tecla reservada del núcleo).
// Solo actúa en INVALIDATED y nunca consume la tecla: el Escape de Foundry sigue funcionando igual.
export function handleHudDharmaEscape(event, controller) {
  if (event?.key !== "Escape" || event.repeat === true) return false;
  if (controller?.getDharmaState?.()?.kind !== "INVALIDATED") return false;
  return controller.clearDharmaEvidence?.() === true;
}
