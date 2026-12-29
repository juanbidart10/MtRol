# Handoff — DIR-TOKENS-ANIM-01

```
TASK: DIR-TOKENS-ANIM-01
REVISION: R1
PR: #90 → rama del PR #89 (claude/project-thread-w32gto); integrar primero el #89
BASE_SHA: 59d239f78310ccfdffe59fec9a946b890ec570b1 (PR #89, sobre develop 2a2f625, v1.4.8)
CODE_SHA: 40f576ac425ad79fca77a6126094dfc2df76e6ab (después sólo docs, tests y tools/qa)
HEAD_SHA: HEAD del PR #90
FOUNDRY: 14.365
STATUS: DIR-TOKENS-ANIM-01_READY_FOR_QA
DELTA:
- scripts/tokens/directional-walk.js (nuevo): reglas puras de secuencia, fase y configuración
- scripts/tokens/directional-token-layer.js: reproducción, precarga y limpieza
- scripts/tokens/directional-token-config.js: campos de caminata y «Cargar carpeta»
- lang/es.json, lang/en.json · assets/tokens/lerathiel/walk-*.png (24)
- tests/directional-walk.test.mjs (nuevo); tests/directional-tokens.test.mjs: el formulario simulado suma los campos nuevos, sin cambiar comprobaciones
- tools/qa/dir-tokens-anim/run.mjs (nuevo, fuera del paquete)
- RED 5afdfb6 → GREEN aa033e3, b4c8f67
TESTS:
- Focalizados: 65/65 (29 nuevos + 36 del PR #89)
- Suite: 3715 tests / 3714 pass / 0 fail / 1 skip en el HEAD (CI: ver checks del PR; el run 52407669919 @ 51b9268 dio success sin la última prueba)
- Foundry real, 2 GM + 2 jugadores: 47/50; los 3 restantes se explican abajo
- Foundry real, regresión del PR #89 en este SHA: 33/33
CONTRACTS:
- docs/briefs/wave5-directional-walk.md
RISKS:
- ver «Riesgos y límites» del brief y «Observaciones» de este archivo
NEXT:
- QA independiente de Codex; después, autorización de Juan para integrar
BLOCKERS:
- NONE
```

## Matriz de MASTER.md
| ID | Resultado | Evidencia |
| --- | --- | --- |
| DIR-01 | PASS | regresión PR #89 |
| DIR-02 | PASS | 8 casillas por dirección, seis cuadros en orden, 150–155 ms por cuadro, reposo al final |
| DIR-03 | PASS | giros, reversa, tecla mantenida (13 pasos sin parpadeo de reposo), ráfaga |
| DIR-04 | PASS | recorrido de cuatro tramos y diagonales |
| DIR-05 | PASS | teclado y arrastre de jugador, movimiento de GM |
| DIR-06 | PASS con observación 1 | 447 / 153 / 53 ms a velocidad 2 / 6 / 18 (esperado 450 / 150 / 50) |
| DIR-07 | PASS | teletransporte, elevación, sin animación, deshacer, animación cortada. La reversión de MTROL sólo en prueba automatizada |
| DIR-08 | PASS | regresión PR #89 y token convencional |
| DIR-09 | PASS | cuadros faltantes, corruptos, sin número y precarga lenta |
| DIR-10 | PASS | borrar el token y cambiar de escena mientras camina: 12 callbacks en el ticker antes y después |
| DIR-11 | PASS | recarga a mitad de movimiento, reconexión; una escritura por movimiento |
| DIR-12 | PASS | combate con y sin caminata: mismo costo, posición y rechazo; pared |
| DIR-13 | PASS con observaciones 3 y 4 | tamaño 100×100 constante; fotos 06-* |
| DIR-14 | Medido | tabla siguiente |
| DIR-15 | PASS | CI y consola sin errores, salvo los provocados por los casos de archivos rotos |

Evidencia en la PC de Juan: `C:\FoundryRuntime\QA\evidencia\dir-tokens-anim-01` (`resultado.json`, `consola.txt`, fotos; `perf`, `regresion-pr89`, `extra`).

## Rendimiento
Mismo build, escena y recorrido (23 casillas ida y vuelta); cliente Jug-2; RTX 3060 Ti, Chrome sin ventana con D3D11, dpr 1. Una corrida por fila.

| Tokens | Modo | p50 ms | p95 ms | fps | CPU % | Heap MB | Mensajes recibidos |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | convencional | 19,2 | 20,7 | 58,2 | 7,6 | 33 | 2 |
| 1 | estático | 19,1 | 21,2 | 58,2 | 7,2 | 29 | 3 |
| 1 | animado | 19,1 | 21,1 | 58,3 | 7,2 | 27 | 3 |
| 10 | convencional | 19,1 | 21,2 | 58,3 | 9,0 | 29 | 3 |
| 10 | estático | 19,1 | 21,1 | 58,3 | 8,5 | 32 | 2 |
| 10 | animado | 19,1 | 20,7 | 58,2 | 8,6 | 30 | 4 |
| 30 | convencional | 19,0 | 21,1 | 58,2 | 12,6 | 32 | 2 |
| 30 | estático | 19,1 | 21,0 | 58,3 | 12,2 | 42 | 3 |
| 30 | animado | 18,8 | 21,2 | 58,1 | 13,1 | 42 | 3 |

Las diferencias entre modos están dentro del ruido de una sola corrida. La memoria de GPU no se midió: ~21 MB es un cálculo.

## Observaciones
1. **Un cuadro al llegar.** El reposo entra en el cuadro de pantalla siguiente a la llegada (máximo medido 24,7 ms, 0 px). El guion lo tolera dentro de cada caso (`walkAfter <= 1`) y conserva aparte el criterio estricto, que por eso da MAL.
2. **Hoja del token abierta.** El GM que tiene abierta la configuración de un token no ve su movimiento animado. Pasa igual con un token convencional: es de Foundry. Son los otros dos MAL.
3. **Arte de frente.** Los pies oscilan entre −3,2 y +2,4 px por casilla de 100 px; las demás vistas, hasta 2,6.
4. **Calidad de los cuadros.** Algo más claros que el reposo (brillo medio 64–71 contra 55–59) y con borde sin suavizar: vienen de GIF. Se resuelve reemplazando los PNG, sin tocar código.

## Sin probar
Dos PC distintas, módulos de terceros, S3, rechazo en combate con saldo parcial, sesiones de más de 15 minutos con cambio de escena (Foundry descarta texturas; la recarga sólo está cubierta en pruebas automatizadas). El único ensayo con 30 tokens caminando a la vez se hizo con un guion auxiliar que no está en el repositorio (`extra`).

## Reproducir
`tools/qa/dir-tokens-anim/run.mjs`; variables al comienzo del archivo. Esperar unos 20 s entre corridas. Resultado esperado: 47/50 sin el bloque de rendimiento.

## Pedido a Codex
Auditar `59d239f..HEAD` del PR #90. Foco sugerido:
1. `setWalking` / `tick` / `onDestroy`: el ticker nunca queda huérfano ni se duplica.
2. `onMove` con tramos encadenados, cortados o en desorden: ningún cuadro de una dirección anterior.
3. `preloadWalk` y `load`: una carga tardía o de otra configuración no se aplica.
4. Cero escrituras y cero tráfico por cuadro; modo estático y convencional sin costo nuevo.
5. `matchFolderWalk` y `loadDirectionalFolder`: todo o nada, sin mezclar personajes.
6. Lo que quedó sin probar.
