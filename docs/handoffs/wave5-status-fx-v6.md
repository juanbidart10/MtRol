# Handoff — STATUS-FX-02 (estados animados V6: 16 estados)

```
TASK: STATUS-FX-02
REVISION: R1
PR: #98 → develop
BASE_SHA: 9319b00 (develop, v1.4.10)
CODE_SHA: 96478ef9e7b05c3d5d1e7e31cfb704aedee95d80 (después, sólo documentos)
HEAD_SHA: HEAD del PR #98
FOUNDRY: 14.365
STATUS: STATUS-FX-02_READY_FOR_QA
DELTA (sobre STATUS-FX-01, PR #94, ya en 1.4.10):
- status-fx-art.js: dibujos V6 (muerte, regeneración, invisible, potenciado, cadenas nuevas); caché de roca y llama; resplandor por grupo
- status-fx-registry.js: 4 ID nuevos
- status-fx-layer.js: reloj por estado, Invisible (opacidad y retiro de capas), imagen obligatoria para muerte e Invisible, tiempo de pintura repartido
- status-fx.js: Invisible usa nuestro aspecto en lugar del filtro de Foundry; la opacidad se multiplica sobre la que Foundry calcula
- states/death-engine.js: sin humo de Sequencer cuando el diseño propio está activo
- tests/status-fx.test.mjs, tools/qa/status-fx/run.mjs (el segundo, fuera del paquete)
- RED aac352e → 16030ac; correcciones de la primera corrida en Foundry: ca40e41 (guion), 96478ef
TESTS:
- Suite completa en CI @ 96478ef: success (run 52612289886). Local: tests/status-fx.test.mjs 32/32
- Foundry real, 2 GM + 2 jugadores en una PC, guion del commit sin cambios: 75/75 @ 96478ef
CONTRACTS:
- El cliente que dibuja no escribe documentos ni usa la red. Sin cambios de permisos, combate, costos ni fórmulas de recuperación
RISKS: ver «Observaciones» y «Sin ejecutar»
NEXT: QA independiente de Codex; después, autorización de Juan para integrar
BLOCKERS: NONE
```

## Tabla real ID → efecto
| ID | Efecto | | ID | Efecto |
| --- | --- | --- | --- | --- |
| `paralysis` | Paralizado (piedra) | | `blind` | Cegado |
| `sleep` | Dormido | | `restrain` | Inmovilizado (cadenas V6) |
| `stun`, `stunned` | Aturdido | | `fear` | Asustado |
| `poison` | Envenenado | | `mtrol-confused` | Confundido (propio) |
| `frozen` | Congelado | | `dead` | **Muerto** |
| `burning` | Quemado | | `regen` | **Regeneración** |
| `bleeding` | Sangrado | | `invisible` | **Invisible** |
| `silence` | Silenciado | | `upgrade` | **Potenciado** |

- `upgrade` es «Empowered» en Foundry. `bless` («Blessed») es otro estado y conserva su icono.
- Regeneración y Potenciado son sólo visuales: no curan ni modifican tiradas.

## Comportamiento nuevo
- **Muerte:** sigue al estado `dead` efectivo. El espíritu sube una vez (3,6 s); al recargar aparece la fase final. La piedra no la tapa. Al revivir vuelve el aspecto normal.
- **Invisible:** quién ve el token lo decide Foundry (visión, niebla, detección, permisos). A quien lo ve se le muestra la figura al 20 % con contorno y sin otros efectos. A quien no lo ve, o sólo percibe una silueta, no se le crea ninguna capa.
- **Opacidad:** factor sobre la que calcula Foundry, una sola vez y reversible. Medido con opacidad base 1 y 0,5: 0,2 y 0,1; al quitarlo, 1 y 0,5.
- Si no hay imagen legible, muerte e Invisible vuelven al aspecto de Foundry.

## Matriz en Foundry real
| Requisito | Resultado |
| --- | --- |
| Los 16 desde el HUD y como overlay, en los 4 clientes, sin icono y con retirada limpia | PASS |
| Muerte: 0 PV, revivir, recarga, convivencia con piedra | PASS |
| Invisible: dueño, GM, jugador sin detección, jugador que detecta, token oculto, reversión | PASS |
| Ninguna capa a quien no puede ver el token, contado cuadro a cuadro | PASS; el bloque, 5 veces más, 14/14 cada una |
| Token 4D muerto, atado, helado o petrificado en movimiento | PASS |
| 20 ciclos sin recursos acumulados; la animación no usa la red | PASS |
| Consola | 0 errores; sólo avisos de los fallos provocados y uno ajeno («3D Canvas inactive») |

### Corregido entre corridas
La primera corrida (`16030ac`) dio 74/75:
1. Al aplicar Invisible sobre un token con otro efecto, la capa anterior duraba un cuadro más para quien lo perdía. Ahora se retira en el mismo cuadro. Pruebas nuevas, en rojo sobre el código anterior.
2. Un desenfoque por trazo ahogaba la placa de video con 30 tokens. Ahora hay uno por grupo.

## Rendimiento
Un cliente medido, los otros tres detenidos, Chrome sin ventana, RTX 3060 Ti.

| Caso | 16030ac | 96478ef |
| --- | --- | --- |
| 1 / 10 tokens con dos estados | 58 / 57 fps | 59 / 59 |
| 30 tokens con dos estados | 23 | 58 (p95 23 ms, CPU 20 %) |
| 30 tokens, opción apagada | 58 | 59 |
| 30 en Regeneración / Potenciado / Inmovilizado / Quemado | 7 / 20 / 37 / 29 | 59 / 58 / 59 / 58 |

## Fidelidad al diseño
Comparado en Chromium con el recurso del ZIP, sobre un fondo, en cuatro instantes por diseño, escala 0–255:
- Once diseños pintados (los que no figuran abajo): idénticos. La piedra no cambió desde la comparación previa, también idéntica.
- Regeneración, Potenciado, Quemado e Inmovilizado, por el resplandor agrupado: diferencia media de 0,1 o menos; píxeles que difieren más de 16, 0,006 % o menos. Máximo aislado: 113 en Potenciado y 70 en Quemado. A la vista, iguales.

## Observaciones
1. **Cegado y Silenciado en Lerathiel siguen altos.** La V6 usa la misma posición fija de rostro. Se ajusta sólo como dato: `flags.mtrol.statusFx.face {x, y}`.
2. La llama de Quemado tiene un corte vertical en el centro. Viene del recurso entregado (`noise()` en `src/fx.js`) y no se tocó por ser parte del diseño aprobado.
3. `_drawEffects` replica la lógica de Foundry 14.365: revisar al cambiar de versión.
4. Se corrige el handoff de STATUS-FX-01: dos tokens vinculados al mismo actor sí se probaron.

## Sin ejecutar (BLOCKED)
- Dos PC reales.
- Módulos de terceros.
- Texturas en atlas o comprimidas en Foundry (el atlas sólo tiene prueba automática).

## Reversión
- En un equipo: apagar «Efectos animados de estado» de MTROL; vuelven los iconos y el filtro de Foundry.
- Completa: revertir el PR. Vuelven los 12 estados de 1.4.10. No hay datos que migrar.
- El módulo de prueba `mtrol-estados` debe estar desactivado donde se instale. El demo y el arte de prueba del ZIP no se distribuyen.

Evidencia en la PC de Juan: `C:\FoundryRuntime\QA\evidencia\status-fx-v6` y `status-fx-v6-r2`.
