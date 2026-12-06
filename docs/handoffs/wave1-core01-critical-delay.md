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
