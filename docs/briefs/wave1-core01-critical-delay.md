# Brief — wave1/core01-critical-delay (A1)

Estado: preparado, sin GO. Decisión D03: opción B, condicionada a validación técnica.

## Objetivo
Restaurar 2.000 ms entre cada crítico y la ejecución de su siguiente dado en las cadenas críticas, con una única tarjeta de chat definitiva y sin duplicados locales ni remotos.

## Diagnóstico (auditoría Ola 0)
- `scripts/rolls/dice-engine.js` `mtrolEvaluarDadosMtrol`: el bucle de cadena ya evalúa cada dado extra en secuencia real (`new Roll(1d<caras>).evaluate()` tras `mtrolDelay(900)`), pero no lo muestra.
- v1.0.1 (`62b74be`) animaba cada extra con `mtrolMostrarDados`. v1.2.4 (`6d08942`) lo quitó y apagaba el hook de Dice So Nice. v1.4.2 (`7aab12b`) hizo del ChatMessage la única fuente visual (`tests/roll-visualization-single-source.test.mjs`): base + extras van en un mensaje y DSN los tira juntos.
- Nunca existió 2000 ms en el historial: el valor es nuevo.

## Tabla de dados soportados (código actual, `mtrolReglaDado`)
| Dado | Crítico | Pifia | Dharma | Karma |
| --- | --- | --- | --- | --- |
| d4 | No | No | No | No |
| d6 | No | 1 | No | 1 |
| d8, d10, d12, d20 y cualquier otro | 1 | 2 | 1 | 2 |

Uso en fórmulas del sistema: d4, d6, d8, d10, d12 (competencias niveles 1-5); d20 y otros vía fórmulas libres. Dharma puede neutralizar la pifia del d6 antes de Karma (`dharma-roll-integration.test.mjs:528`). **Confirmar con Dirección que la regla del d6 (pifia en 1, sin crítico) es la oficial.**

Cadena: cada crítico encadena un dado del mismo tipo; multiplicador x2, sube +1 por cada crítico seguido; el dado no crítico suma `valor × multiplicador`; una pifia en cualquier eslabón anula la tirada. No alterar.

## Ownership
`scripts/rolls/dice-engine.js`, `scripts/rolls/chat-rolls.js`, `scripts/rolls/mtrol-rolls.js`, tests nuevos `tests/critical-chain-sequence*.test.mjs`. Consumidores (`initiative-engine.js`, `action-damage-engine.js`, `combat-card.js`) son de A5: solo pedir cambios por handoff si la firma cambia.

## Contrato requerido
1. Exactamente una evaluación por dado; la secuencia es real (el siguiente dado se evalúa después del delay), no animación diferida de resultados precalculados.
2. 2.000 ms entre el crítico y la evaluación de su siguiente dado (constante exportada, inyectable en tests).
3. Exactamente una visualización por dado en cada cliente; una única tarjeta de chat definitiva; una resolución mecánica.
4. Sin bloqueos globales: no reintroducir el toggle global `dice3d.messageHookDisabled` (carrera entre tiradas concurrentes) salvo justificación técnica en el handoff.
5. Preservar fuente visual única de v1.4.2 o justificar la adaptación.
6. Sin Dice So Nice: mismo resultado mecánico, mismo delay, sin errores.

## Investigación previa (antes de codificar)
Verificar en la documentación vigente de Dice So Nice para Foundry v14 qué mecanismo permite mostrar un Roll ya mostrado sin que el ChatMessage lo re-anime, por Roll y no global (p. ej. opciones por mensaje o por Roll, `rollOrder`, `showForRoll` con `synchronize`). Documentar la elección y su fuente en el handoff.

## Tests (rojos primero)
- Cadena d10: crítico → crítico → 7 ⇒ x3, total extra 21, 2 delays de 2.000 ms medidos con reloj inyectado.
- Pifia a mitad de cadena anula; d4 nunca encadena; d6 nunca encadena y pifia en 1.
- Conteo: evaluaciones == dados, visualizaciones == dados, un `ChatMessage.create`.
- Dos tiradas concurrentes no se bloquean ni comparten estado.
- Regresión: `roll-visualization-single-source`, `chat-roll-breakdown`, `dharma-*` en verde.

## Criterio de salida
Suite completa 0 fail. Runtime Foundry con GM + jugador: cadena de 2+ críticos se ve dado por dado con 2 s, una tarjeta, sin dados repetidos en ningún cliente.
