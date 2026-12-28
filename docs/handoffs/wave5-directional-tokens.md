# Handoff — DIR-TOKENS-01

```
TASK: DIR-TOKENS-01
REVISION: R1
BASE_SHA: 2a2f62574c60c96b2a11ae942ab890a0c29925e8 (develop, v1.4.8)
CODE_SHA: 8e4eddc84592500b149282fd6c0b329b2b2106a0 (después sólo hay documentación)
STATUS: DIR-TOKENS-01_READY_FOR_QA
DELTA:
- scripts/tokens/ (nuevo): directional-facing.js, directional-token-layer.js, directional-token-config.js
- scripts/core/hooks.js: import y registro · lang/es.json, lang/en.json: MTROL.DirectionalToken
- assets/tokens/lerathiel/: cuatro vistas · RED fc418b8 → GREEN 8e4eddc
TESTS:
- Focalizados: tests/directional-tokens.test.mjs 29/29
- CI: run 52336090406 success @ d36a7b1 → 3679 tests / 3678 pass / 0 fail / 1 skip
- Runtime: Foundry 14.365, 2 GM + 2 jugadores en navegadores separados, @ 8e4eddc: 36/37
CONTRACTS:
- docs/briefs/wave5-directional-tokens.md
RISKS:
- ver «Riesgos y límites» del brief
NEXT:
- QA independiente de Codex; después, autorización de Juan para integrar en develop
BLOCKERS:
- NONE
```

## Runtime
Evidencia: `C:\FoundryRuntime\QA\evidencia\dir-tokens-01` (PC de Juan). Mundo sintético aparte, sin módulos.

- **Bien:** configuración de token y prototipo; teclado en cuatro sentidos; arrastre; recorrido con tres giros; reversa rápida; ráfaga de teclas; seis diagonales; teletransporte; elevación; pared; combate (gasto y rechazo); autorrotación con visión direccional; recarga; reconexión tras un movimiento perdido; redibujado de NPC no vinculado; token convencional; textura faltante; desactivar. Una sola actualización por movimiento y ningún cuadro con la imagen convencional.
- **La que falló:** el guion esperaba que «deshacer» conservara la última orientación. Foundry restaura también la anterior, igual en los cuatro clientes. No se cambió código: se corrigió la política (punto 4 del brief). El caso no se volvió a correr con la expectativa nueva.
- **Consola:** sólo el error de carga provocado por el caso de la textura faltante.
- **Sin probar:** textos en español dentro de Foundry (la interfaz estaba en inglés), rechazo en combate con saldo parcial, anillo dinámico de token, cuadrícula hexagonal o sin cuadrícula, dos PC distintas.

## Pedido a Codex
Auditar `2a2f625..HEAD` del PR #89. Foco sugerido:
1. La orientación se escribe sólo dentro de la actualización del movimiento y después de las guardas de carga, comercio y turno; un rechazo no deja rastro.
2. Costo, colisión, turno, rollback y reconciliación de movimiento sin cambios.
3. `DirectionalTokenLayer.onMove` con movimientos encadenados, animación cortada y redibujado a mitad de camino.
4. Uso de `Token#animationContexts` (accesor público de Foundry 14.365) y costo cero para tokens convencionales.
5. Lo que quedó sin probar en runtime.
