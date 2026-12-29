# Handoff — DIR-TOKENS-01

```
TASK: DIR-TOKENS-01
REVISION: R2 (suma el botón «Cargar carpeta», pedido por Juan)
BASE_SHA: 2a2f62574c60c96b2a11ae942ab890a0c29925e8 (develop, v1.4.8)
CODE_SHA: HEAD del PR #89 (movimiento y render sin cambios desde 8e4eddc84592500b149282fd6c0b329b2b2106a0)
STATUS: DIR-TOKENS-01_READY_FOR_QA
DELTA:
- scripts/tokens/ (nuevo): directional-facing.js, directional-token-layer.js, directional-token-config.js
- scripts/core/hooks.js: import y registro · lang/es.json, lang/en.json: MTROL.DirectionalToken
- assets/tokens/lerathiel/: cuatro vistas · RED fc418b8 → GREEN 8e4eddc
- R2: sólo directional-token-config.js, lang/, pruebas y docs · RED 0a98c38 → GREEN 7243f8e; después sólo se aclararon dos textos de ayuda
TESTS:
- Focalizados: tests/directional-tokens.test.mjs 36/36
- CI: run 52374937507 success @ 7243f8e → 3686 tests / 3685 pass / 0 fail / 1 skip
- Runtime: Foundry 14.365, 2 GM + 2 jugadores en navegadores separados, @ 8e4eddc: 36/37
- Runtime R2: Foundry 14.365, 1 GM + 1 jugador, @ 7243f8e: 12/12 casos de «Cargar carpeta»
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
- **Sin probar:** rechazo en combate con saldo parcial, anillo dinámico de token, cuadrícula hexagonal o sin cuadrícula, dos PC distintas.

## Runtime R2: «Cargar carpeta»
Evidencia: `C:\FoundryRuntime\QA\evidencia\dir-tokens-01-r2`. Selector real de Foundry, textos de MtRol en español.

- **Bien:** token colocado y prototipo; carpeta con espacios, acentos y mayúsculas; nada se guarda antes de guardar; falta una vista; vista repetida; cancelar; reabrir en la carpeta actual; ventana cerrada con el selector abierto; carpeta borrada o inexistente; jugador sin `FILES_BROWSE`; elegir una imagen sola; consola sin errores.
- **Sin probar:** S3, módulos que reemplazan el selector. No se repitió la matriz de movimiento, porque ese código no cambió. Los dos textos de ayuda aclarados después no se volvieron a ver en Foundry.

## Pedido a Codex
Auditar `2a2f625..HEAD` del PR #89. Foco sugerido:
1. La orientación se escribe sólo dentro de la actualización del movimiento y después de las guardas de carga, comercio y turno; un rechazo no deja rastro.
2. Costo, colisión, turno, rollback y reconciliación de movimiento sin cambios.
3. `DirectionalTokenLayer.onMove` con movimientos encadenados, animación cortada y redibujado a mitad de camino.
4. Uso de `Token#animationContexts` (accesor público de Foundry 14.365) y costo cero para tokens convencionales.
5. `loadDirectionalFolder`: cambia los cuatro campos o ninguno, no guarda y no toca una ventana cerrada.
6. Lo que quedó sin probar en runtime.
