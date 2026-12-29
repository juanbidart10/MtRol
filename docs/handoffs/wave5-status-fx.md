# Handoff — STATUS-FX-01 (estados animados en tokens)

```
TASK: STATUS-FX-01
REVISION: R1
PR: #94 → develop
BASE_SHA: 1013eef (develop, v1.4.9)
CODE_SHA: 628b7c83f773a1dfcdcc4b194ab88c363c27b521 (después, sólo este documento)
HEAD_SHA: HEAD del PR #94
FOUNDRY: 14.365
STATUS: STATUS-FX-01_READY_FOR_QA
DELTA:
- scripts/tokens/status-fx-art.js (nuevo): dibujo del ZIP (src/fx.js); sólo se agrega caché de roca y llama
- scripts/tokens/status-fx-registry.js (nuevo): reglas puras ID → diseño y alta de «Confundido»
- scripts/tokens/status-fx-layer.js (nuevo): capa por token, piedra, ticker y limpieza
- scripts/tokens/status-fx.js (nuevo): opción por equipo, reemplazo del icono y del texto flotante
- scripts/tokens/directional-token-layer.js: pose de reposo mientras hay piedra o hielo
- scripts/core/init.js, scripts/core/hooks.js: registro · lang/es.json, lang/en.json: 3 textos
- tests/status-fx.test.mjs, tools/qa/status-fx/run.mjs (nuevos; el segundo, fuera del paquete)
- RED 64f0fdb → GREEN 628b7c8
TESTS:
- Suite: 3735 tests / 3734 pass / 0 fail / 1 skip @ 628b7c8 (CI, run 52573566937, success)
- Dibujo contra el original del ZIP en Chromium: 0 píxeles distintos en los 12 diseños
- Foundry real, 2 GM + 2 jugadores en una PC: 38/38 @ 628b7c8, guion sin cambios
CONTRACTS:
- El cliente que dibuja no escribe documentos ni usa la red. Sin cambios de permisos, combate, costos ni recuperación
RISKS:
- ver «Observaciones» y «Sin ejecutar»
NEXT:
- QA independiente de Codex; después, autorización de Juan para integrar
BLOCKERS:
- NONE
```

## Tabla real ID → efecto
Los ID de MASTER.md no coincidían todos con Foundry; se usaron los del registro real (`CONFIG.statusEffects`).

| ID | Efecto | | ID | Efecto |
| --- | --- | --- | --- | --- |
| `paralysis` | Paralizado (piedra) | | `bleeding` | Sangrado |
| `sleep` | Dormido | | `silence` | Silenciado |
| `stun`, `stunned` | Aturdido | | `blind` | Cegado |
| `poison` | Envenenado | | `restrain` | Inmovilizado |
| `frozen` | Congelado | | `fear` | Asustado |
| `burning` | Quemado | | `mtrol-confused` | Confundido |

- `stunned` lo escribe el motor de estados de combate de MTROL; no está en el selector.
- Foundry no trae «Confundido»: se agrega al selector con un icono que ya existe en Foundry (`icons/svg/aura.svg`). Sólo visual, sin reglas.

## Comportamiento
- Selector, ficha y registro de combate siguen igual. En el token, el estado cubierto muestra sólo el FX: sin icono, sin overlay (clic derecho) y sin texto flotante.
- Los estados no cubiertos (muerto, caído, etc.) y los efectos de objetos conservan su icono. Un efecto con varios estados conserva el icono si alguno no está cubierto.
- La piedra reemplaza la textura del token por una copia tallada; los otros once se pintan en un lienzo hijo del token, debajo de las barras, a 24 cuadros por segundo como máximo.
- Paralizado o congelado, un token 4D conserva la pose de reposo al moverse.
- Si la imagen no se puede leer, ese cliente vuelve al icono de Foundry para la piedra.

## Matriz de MASTER.md (Foundry real)
| Requisito | Resultado |
| --- | --- |
| Los 12 estados desde el HUD: FX único en los 4 clientes, sin icono, retirada limpia | PASS |
| Overlay por clic derecho | PASS en veneno y parálisis; los otros diez usan el mismo código, sin ejecutar |
| Tres estados, dos fuentes, deshabilitado, alta y baja rápida, efecto ajeno, muerte | PASS |
| `stunned` aplicado por el motor de combate | PASS |
| Dos tokens sintéticos | PASS |
| Recarga de un jugador, cambio de escena | PASS (con tres estados a la vez) |
| Con visión y sin visión | PASS |
| 4D: quemado caminando, piedra en movimiento, vista correcta al salir | PASS |
| Espejo, rotación, ancla, tamaño, zoom | PASS |
| Fallo de textura y respaldo; opción apagada en un equipo | PASS |
| 20 ciclos, borrar el token con estados | PASS, sin texturas ni ticker acumulados |
| Consola | PASS, sólo los avisos del fallo provocado |

Evidencia en la PC de Juan: `C:\FoundryRuntime\QA\evidencia\status-fx` (`resultado.json`, `RESULTADO.md`, `contacto.png`).

## Rendimiento
RTX 3060 Ti, un solo cliente, dos estados por token (medición aparte del guion). Las filas de 10 y 30 tokens del guion comparten la placa con otros tres clientes animando y no sirven para juzgar.

| Tokens | fps sin FX | fps con FX | p95 con FX | CPU sin → con |
| --- | --- | --- | --- | --- |
| 1 | 59 | 59 | 22 ms | 4 → 6 % |
| 5 | 59 | 59 | 21–22 ms | 4 → 6–7 % |
| 10 | 59 | 59 | 22 ms | 5 → 9–10 % |
| 30 | 59 | 43–44 | 32–34 ms | 7 → 14–15 % |

## Observaciones
1. Cegado y Silenciado usan la posición de rostro fija del diseño. En Lerathiel la sombra cae sobre la frente y los ojos quedan descubiertos, y el símbolo de silencio tapa el centro de la cara. El ajuste existe como dato (`flags.mtrol.statusFx.face {x, y}`, en el token o el actor; unidades del ZIP, altura 220), pero no hay campo en pantalla. Estimación a ojo para Cegado: x 15, y 16, sin probar.
2. `stunned` puesto por el combate no aparece marcado en el selector (ya pasaba antes).
3. Un efecto configurado en Foundry para no mostrar nunca su icono tampoco muestra FX.
4. El registro de combate sigue mostrando los iconos de Foundry.
5. Texturas comprimidas o rotadas en atlas: la piedra usa el icono de Foundry; los demás usan una silueta genérica.
6. `_drawEffects` replica la lógica de Foundry 14.365: revisar al cambiar de versión.

## Sin ejecutar (BLOCKED)
- Dos tokens vinculados al mismo actor a la vez.
- Dos PC reales, módulos de terceros, texturas en atlas o comprimidas.
- Unión con el PR #93 en Foundry; se combinan sin conflicto de texto.

## Reversión
- En un equipo: apagar la opción «Efectos animados de estado» de MTROL; vuelven los iconos de Foundry.
- Completa: revertir el PR. No hay datos que migrar ni efectos que borrar; un «Confundido» ya aplicado queda como efecto común.
- El módulo de prueba `mtrol-estados` debe estar desactivado donde se instale esto.
