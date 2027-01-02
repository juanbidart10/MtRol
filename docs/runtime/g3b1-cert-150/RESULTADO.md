# G3B1-CERT-01, ST-H1 y LEDGER-AUTH-01 en Foundry 14.365

30/12/2026, una PC, 2 GM y 2 jugadores, mundos sintéticos con copia previa verificada por hash. Evidencia: `C:/FoundryRuntime/QA/evidencia/g3b1-cert-150/`. Sin dictamen de Codex.

**G3B1: PARTIAL.** Ningún objeto se perdió, se duplicó ni cambió. Falla que el GM primario suelte.

| Grupo | Commit | PASS | CONTENIDO | FAIL | Sondas |
| --- | --- | --- | --- | --- | --- |
| A: soltar, permisos, reintentos | 37c80d2 | 42 | 6 | 1 | 3 |
| B1: cae el GM antes de escribir | 37c80d2 | 15 | 4 | 0 | |
| B2: cae el GM después de escribir | 37c80d2 | 16 | 3 | 0 | |
| C: reinicio de Foundry | 37c80d2 | 9 | 2 | 0 | |
| T: PR #103 | 9b991b5 | 17 | 0 | 0 | |
| L: PR #104 | 177faf0 | 7 | 0 | 0 | |
| K: control de L sin el arreglo | 37c80d2 | 4 | 0 | 3 (esperados) | |

CONTENIDO: el objeto sigue en el inventario y la operación queda retenida. No es PASS.

## Hallazgos
1. **PK-H2, FAIL (A04).** El GM primario suelta y no pasa nada; a los 60 s el objeto sigue en su inventario. El pedido va por socket y Foundry no lo devuelve a quien lo emite. `dispatchGroundCommandLocal` existe y nadie lo llama. Con un solo GM, ese GM no puede soltar.
2. **Reserva huérfana.** Si la reserva se guarda y falla su confirmación, el recibo queda `failed/no-effects` y la reserva `RESERVED`. El objeto no se puede volver a soltar, ni recargando, y nada pide revisión.
3. **Reintento engañoso.** Repetir ese pedido responde `ok: true` por fuera y `ok: false` por dentro (`transaction-coordinator.js:200`).
4. **Imagen residual.** Al revertir, los GM siguen viendo una imagen translúcida del objeto. Los jugadores no.
5. **S1.** El lote de Foundry no es todo o nada si un hook cancela la segunda operación.

CONTENIDO, 15 casos, todos anteriores a que el objeto salga del personaje. A rechazo: `rec:capacity-reserved`, `pub:INVISIBLE`. A ack: `led:RESERVED`, `rec:capacity-reserved`, `auth:PENDING`, `led:COMMITTING`. B1: `led:RESERVED`, `rec:capacity-reserved`, `auth:PENDING`, `pub:INVISIBLE`. B2: `led:RESERVED`, `rec:capacity-reserved`, `auth:PENDING`. C: `rec:capacity-reserved`, `auth:PENDING`.

## No probado
Corte abrupto del servidor (F15-b), GM anterior todavía activo tras el relevo en el drop (F13-a.2), relevo A→B→A en el mismo instante (F13-b), cambio de escena (A12 sólo recarga), dos PC distintas. Sólo A01 usa el mouse; el resto llama al hook o envía el pedido. La poción de H1-5 usa un evento armado.
