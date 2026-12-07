# Handoff — wave1/core01-critical-delay

Agente: A1 · Rama: `wave1/core01-critical-delay` · PR: (lo abre MASTER) · Base: `develop@7c88237` · Código: `756c777`

## Resultado
Veredicto: PASS — cadena crítica secuencial real con 2.000 ms, una visual por dado y cliente, una tarjeta, sin toggle global.

## Cambios
- `scripts/rolls/dice-engine.js`: `MTROL_CRITICAL_CHAIN_DELAY_MS = 2000`; `mtrolEvaluarDadosMtrol(roll, { dharmaContext, sleep, delayMs })` (opcionales, API compatible). La base se anima una vez al primer crítico; cada extra se evalúa tras `sleep(2000)` y se anima al instante. `mtrolMostrarDados` devuelve `true/false` y registra el Roll en un `WeakSet` (estado por Roll). `mtrolReglaDado` y la cadena (x2, +1 por crítico, valor×mult, pifia anula) sin cambios.
- `scripts/rolls/chat-rolls.js`: si el mensaje contiene Rolls ya animados por la cadena, anima los restantes (p. ej. localización, iniciativa secundaria) y crea la tarjeta con `flags["dice-so-nice"].skip = true`. Sin cadena: v1.4.2 intacto (el ChatMessage es la única fuente visual).
- `tests/chat-roll-breakdown.test.mjs:328`: la assertion `animaciones == 0` codificaba v1.4.2, sustituida por D03 opción B; ahora exige exactamente una visual por Roll en orden, flag skip y delays `[2000, 2000]` (más estricta).

## Mecanismo DSN (fuente)
Dice So Nice 6.4.6 (Foundry v14, verified 14.371), doc oficial `docs/src/content/docs/api/roll.md` § "Skip animation for a specific message (recommended)": flag por mensaje, multijugador, sin hooks ni estado global; `module/main.js` `shouldInterceptMessage` lo lee en cada cliente. `troubleshooting/dev/dice-show-twice.md` recomienda justo esto para "API show + post en chat". Repo: gitlab.com/riccisi/foundryvtt-dice-so-nice. Se descartó `rollOrder` (anima resultados precalculados) y `messageHookDisabled` (global, con carreras).

## Tests
- Rojos antes (`784517c`): `tests/critical-chain-sequence.test.mjs` 7/9 fallaban (sin constante, sin sleep inyectable, sin visual por dado, sin skip).
- Nuevos (9): d10 1→1→7 = x3 / +21 / 2 delays medidos con reloj inyectado y orden show→sleep→evaluate; pifia en cadena; d4/d6 nunca encadenan, d6 pifia en 1; evaluaciones == extras, visuales == dados por cliente, 1 `ChatMessage.create`; Roll mixto; sin cadena = v1.4.2; 2 tiradas concurrentes; sin DSN.
- Suite: `npm test` → 1647 tests, 1646 pass, 0 fail, 1 skip (delta +9 tests / +9 pass vs 1638/1637/0/1).

## Contratos y riesgos
- Consumidores A5 (`initiative-engine.js`, `action-damage-engine.js`, `combat-card.js`) sin cambios: firma compatible y el skip se aplica en el helper compartido. Nada pedido a otros dueños.
- Sin DSN en el autor: no se registra nada como mostrado y la tarjeta sale sin skip; un remoto con DSN animaría la cadena entera al final (como v1.4.2). Mismo delay y mecánica.
- `showForRoll` sincroniza con `whisper=null`: hoy las tiradas MtRol son públicas (no se usa rollMode); si se añaden tiradas privadas/ciegas habrá que pasar whisper/blind.
- La tirada tarda (animación + 2 s) por crítico; la tarjeta aparece al final. Una pifia en la base posterior a un crítico (p. ej. 2d10 [1,2]) sigue evaluando la cadena antes de anular (comportamiento previo preservado).
- Si `showForRoll` lanza, el Roll queda marcado (evita duplicado; peor caso: un dado sin animación).

## Runtime Foundry requerido
- [ ] DSN ON, GM + jugador conectados: el jugador tira 1d10 hasta sacar 1 (o macro con Roll forzado). Ver: base → pausa 2 s → extra → (si 1) pausa 2 s → extra. En ambos clientes cada dado se ve una vez; una sola tarjeta al final; ninguna re-animación al aparecer la tarjeta.
- [ ] Repetir tirando el GM; y daño con localización: el d10 de localización se ve una vez.
- [ ] Iniciativa con crítico en combate: misma secuencia, iniciativa correcta en el tracker.
- [ ] Pifia en cadena (1 → 2 en d10): tarjeta de pifia, Karma +1, Dharma +2.
- [ ] Tiradas sin crítico (d4, d6, d10 ≠ 1): animación desde la tarjeta como antes, sin pausas.
- [ ] Dos jugadores con crítico a la vez: ninguna se bloquea ni pierde dados.
- [ ] DSN OFF (desactivado en GM y jugador): mismas pausas de 2 s, mismo total, consola sin errores.

## QA Codex
Veredicto:
Hallazgos:

## R2 (QA-01 PARTIAL → correcciones C01–C03)
Base: `develop@bebe035` (merge `d20f19f`) · Tests rojos: `4fc997f` · Código: `d81ed67`. Veredicto A1: READY_FOR_QA.
- **C01 Disponibilidad.** Causa: `mtrolMostrarDados` hacía `await showForRoll` sin límite; una promesa DSN colgada detenía la cadena (y el request al Primary GM). Fix: `MTROL_DICE_ANIMATION_TIMEOUT_MS = 4000` por dado (DSN se asienta en ~1,5–3 s a 1x; margen para clientes lentos) y `MTROL_CRITICAL_CHAIN_ANIMATION_BUDGET_MS = 10000` por evaluación; agotado el presupuesto la animación se emite sin esperarla. Delay de 2.000 ms y evaluación real intactos, sin precálculo. Peor caso: N·2.000 + 10.000 ms (+≤4.000 ms de Rolls restantes en la tarjeta).
- **C02 Fallos visuales.** Causa: rechazo/`false`/timeout no se distinguían y R1 devolvía `true` siempre. Fix: estado por Roll (WeakMap) `confirmed` | `declined` (false: local deshabilitado, el broadcast pudo salir) | `rejected` | `timeout` (llamada emitida, sin confirmar) | `not-started` (DSN ausente, sin API o throw síncrono). Todo lo emitido cuenta como mostrado: nunca se reintenta y la tarjeta lleva `flags["dice-so-nice"].skip = true`. `not-started` no marca: la tarjeta reintenta ese Roll una vez (si otro Roll ya se emitió) o sale sin skip (si ninguno) para que los clientes con DSN animen desde el mensaje. Rechazos tardíos capturados (sin unhandled). Una sola `ChatMessage.create`; la mecánica no lee el estado visual.
- **C03 Reentrada.** Causa: nada impedía evaluar dos veces el mismo Roll (cadena extra + Dharma/Karma doble en el llamador). Fix: WeakSet por Roll; segunda llamada (concurrente o posterior) lanza `reasonCode: "MTROL_ROLL_EVALUATION_REENTRANT"`; si la evaluación falla, el Roll se libera. Los consumidores no pasan transaction/receipt ids al motor: la identidad del objeto Roll es el id de operación. Rechazar (no compartir resultado) garantiza que el segundo llamador no aplica efectos ni crea tarjeta. Tiradas independientes no comparten estado.

**Archivos:** `scripts/rolls/dice-engine.js`, `scripts/rolls/chat-rolls.js` (comentario), `tests/critical-chain-r2.test.mjs` (nuevo, 15 tests).
**Contratos:** nuevos exports `MTROL_DICE_ANIMATION_TIMEOUT_MS`, `MTROL_CRITICAL_CHAIN_ANIMATION_BUDGET_MS`, `MTROL_ROLL_EVALUATION_REENTRANT`, `mtrolEstadoVisualRoll(roll)`. `mtrolEvaluarDadosMtrol(roll, { dharmaContext, sleep, delayMs, animationTimeoutMs, animationBudgetMs, animationTimer, now })` (todo opcional). `mtrolMostrarDados(roll, { user, synchronize, timeoutMs, animationTimer })` sigue devolviendo boolean (true = emitida). Flag: `flags["dice-so-nice"].skip`. Sin toggles globales; un solo `showForRoll` en el motor (guardrail v1.4.2).
**Tests:** focalizados 80/79/0/1; `npm test` 1661/1660/0/1 (+14 vs R1 1647, +23 vs develop 1638). Cubre: pendiente infinito, rechazo, false, ambigua con resolución/rechazo tardío, DSN ausente/sin API/throw síncrono, reentrada concurrente y secuencial, liberación tras fallo, cadena de 7 críticos (x8, ≤ 24 s simulados), tiradas simultáneas con animación colgada, pifia en cadena, resolución mecánica única.

**Auditoría de timeouts de consumidores (solo lectura, A5/A6):**
| Consumidor | Límite | ¿Contiene la cadena? | Riesgo |
| --- | --- | --- | --- |
| `requestPrimaryGM` (`socket-requests.js`) para `mtrolExecuteResolvedDamage` | 30.000 ms | Sí: el GM tira el daño dentro del request | Seguro hasta N=7 críticos en la tirada (≤ 28 s); N≥8 (p≈1e-8 en d10) puede dar SOCKET_TIMEOUT al jugador mientras el GM completa el daño |
| `PREPARATION_RESERVATION_TTL_MS` (`turn-system.js`) | 120.000 ms | No: la reserva cubre solo `roll.evaluate()`; la cadena corre después de completar | Ninguno |
| `executingResolvedDamageActions` / `preparationOperationLocks` | sin TTL | Sí / No | Ninguno (se liberan en finally) |
| `PENDING_ACTION_TERMINAL_RETENTION_MS` (`action-engine.js`) | 600.000 ms | No | Ninguno |
| Iniciativa (`initiative-foundry-adapter.js` "tirar todos") | sin timeout | Secuencial por combatiente | UX: las cadenas se suman; sin fallo |
| `combat-card.js`, `MTROL_TIE_BREAK_DELAY_MS` | sin timeout / 450 ms | No | Ninguno |
**Pedido a A5/A6 (no bloqueante):** tratar `SOCKET_TIMEOUT` de `mtrolExecuteResolvedDamage` como "resultado desconocido" y reconciliar por sync del pendingAction (o pasar `timeoutMs` ≥ 60.000 a ese request).

**Riesgos residuales:** `declined` asume que DSN emitió el broadcast antes de su check local; si no lo hizo, los remotos no ven ese dado (se prefiere no duplicar). Animaciones no esperadas pueden solaparse con el dado siguiente (cola DSN). C03 protege el mismo objeto Roll; un doble clic crea Rolls nuevos (tiradas independientes legítimas) y su debounce es de UI, fuera de A1. Tiradas privadas/ciegas: deuda futura — ningún flujo actual con Rolls usa whisper/blind/rollMode (solo `narrative-capability-service.js` susurra, sin Rolls); `showForRoll` sincroniza a todos.

**Matriz runtime Foundry R2:**
- [ ] GM DSN on + jugador DSN on; cadenas de 1, 2 y 3+ críticos (tirando GM y jugador): dado por dado con 2 s, una visual por cliente, una tarjeta sin re-animación.
- [ ] Autor con DSN on, remoto con DSN desactivado en sus ajustes: el remoto no anima ni recibe duplicados al llegar la tarjeta.
- [ ] Autor con DSN desactivado en ajustes de usuario (módulo activo), remoto on: el remoto ve la cadena por broadcast o nada, nunca dos veces; mecánica idéntica.
- [ ] Módulo DSN desactivado en el mundo: mismas pausas de 2 s, tarjeta sin skip, sin errores.
- [ ] Jugador ejecuta daño resuelto con crítico (request al GM): resultado sin aviso de timeout.
- [ ] Dos clientes tiran crítico a la vez, uno con la pestaña en segundo plano (animación DSN retenida): el otro no se bloquea; el retenido continúa tras ≤ 4 s por dado.

## QA Codex R2
Veredicto:
Hallazgos:
