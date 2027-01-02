# Handoff — DESTINY-REVEAL-01 (carta animada de Dharma y Karma)

```
TASK: DESTINY-REVEAL-01
REVISION: R1
PR: #93 → develop
BASE_SHA: 1013eef (develop, v1.4.9)
CODE_SHA: c6a6a85 (3c8dd57 más el tamaño del mensaje; después sólo documentación)
HEAD_SHA: HEAD del PR #93
FOUNDRY: 14.365
STATUS: DESTINY-REVEAL-01_READY_FOR_QA
DELTA:
- scripts/ui/destiny-reveal-events.js (nuevo): contrato del evento, puro
- scripts/ui/destiny-reveal.js (nuevo): audiencia, cola y render portado de cartas.js
- scripts/rolls/mtrol-dharma-karma.js: la escritura final declara las cartas completadas en sus options
- scripts/core/hooks.js: registro único en REGISTER
- assets/ui/destiny-reveal/{MT,Dharma,Karma}.webp: los tres archivos entregados, byte a byte
- tests/destiny-reveal.test.mjs, tools/qa/destiny-reveal/run.mjs (nuevos)
- RED d488990 → GREEN 39990ab; carta doble: RED 3c8dd57~1 → GREEN 3c8dd57
TESTS:
- Focalizados: 14/14
- CI: `npm test` success @ 3c8dd57; el HEAD, en los checks del PR
- Foundry real, 2 GM + 2 jugadores: 22/22 @ 3c8dd57, más 30/30 en la carrera de dos GM
CONTRACTS:
- Sin cambios en reglas, permisos, valores, recibos, Quemar Dharma ni aviso del chat. La UI no escribe en el Actor
RISKS:
- ver «Límites»
NEXT:
- QA independiente de Codex; después, autorización de Juan para integrar
BLOCKERS:
- NONE
```

## R2 — La ven todos (2027-01-02)
```
BASE_SHA: 37c80d2 (develop, v1.4.11)
HEAD_SHA: HEAD del PR
DELTA:
- scripts/ui/destiny-reveal.js: se quita el filtro por permiso (canSeeDestinyReveal)
- tests/destiny-reveal.test.mjs: RED 67bacdc → GREEN en el commit siguiente
- tools/qa/destiny-reveal/run.mjs: los cuatro clientes esperan la misma carta; suma un jugador sin permiso que mira otra escena
TESTS: `npm test` 3782/3781/0/1; focalizados 14/14
FOUNDRY: 14.365, 2 GM + 2 jugadores, 22/22 @ 5943867 (después sólo documentación), 166 s; evidencia en C:\FoundryRuntime\QA\evidencia\destiny-reveal-todos
```
Pedido de Juan: la carta debe verse en todos los usuarios. Foundry ya entrega `updateActor` a cada cliente, tenga o no permiso sobre el Actor, así que no hace falta un mensaje nuevo. No cambian permisos, reglas, valores ni el aviso del chat. Efecto a tener en cuenta: el nombre de un enemigo que saca carta aparece en grande para todos; el chat público ya lo mostraba en las tiradas. Las tablas de Foundry de abajo son de R1.

## Por qué no alcanza con observar el valor
`mtrolAplicarDharmaKarma` reinicia el contador en la misma escritura: 4+1 se guarda como 0. El módulo de prueba, que compara valores en `updateActor`, no ve ninguna carta obtenida por dados. Sólo ve un valor fijado en 5, y la hoja no ofrece ese clic (`resource-segments.js` deja pulsar del 1 al 4).

## Rutas que asignan Dharma o Karma
| Ruta | Llega a 5 | Cómo se anuncia |
| --- | --- | --- |
| Tiradas, competencias, daño e iniciativa → `mtrolAplicarDharmaKarma` | nunca: vuelve a 0 | la propia escritura declara las cartas |
| Hoja del GM → `setActorSpiritualResourceAuthoritative` | sólo por el controlador, no por clic | cruce en `preUpdateActor` |
| Macro, consola u otro `actor.update` | sí | cruce en `preUpdateActor` |
| Quemar Dharma → `consumeDharmaSpendAuthoritative` | sólo resta | nada |

## Fuente única
`updateActor`, confirmado por el servidor. La marca `mtrolDestinyReveal: [{ uuid, cards, crossing? }]` viaja en las options de esa escritura.
- El valor anterior lo conoce quien escribe, así que no hace falta un WeakMap por cliente: cubre tokens no vinculados, actores sintéticos e instancias reemplazadas.
- El uuid separa actores en una escritura en lote, que comparte options.
- Un cruce cuenta sólo si la escritura cambió el recurso: con dos GM simultáneos, la segunda llega marcada pero sin cambio.
- Si una tirada completa una carta, la escritura lleva `diff: false`. Con el saldo final igual al inicial (2+5) Foundry la descartaría en el cliente. Las demás escrituras no cambian.
- Un rechazo o un veto no emite `updateActor`: no hay carta.

## Quién recibe cada aviso
| Aviso | Clientes |
| --- | --- |
| Notificación «… obtuvo una Carta de …» | sólo el GM primario, que ejecuta la operación (sin cambios) |
| Tarjeta del chat «alcanzó 5 puntos de …» | todos: `ChatMessage.create` sin `whisper` ni modo es público (sin cambios) |
| Carta animada | R1 (v1.4.10 y v1.4.11): GM y usuarios con permiso OBSERVER o mayor sobre ese Actor. **Desde R2: todos los usuarios conectados** |

La tarjeta del chat ya mostraba el nombre del Actor a todos, también a quien no lo observa. No se tocó.

## Resultado en Foundry
Corrida completa sin modificar el guion, 163 s. «—» es ninguna carta. Cada carta duró 6,000–6,018 s y nunca hubo dos en pantalla.

| Caso | GM-1 | GM-2 | Jug-1 (dueño de Ana) | Jug-2 (observa Beto y Duende) |
| --- | --- | --- | --- | --- |
| 4→5 por el controlador de la hoja | 1 | 1 | 1 | — |
| 3→4 con clic, 5→5, 5→4, HP, otro recurso a 5 | — | — | — | — |
| 5→4→5 | 1 | 1 | 1 | — |
| Recarga con 5 y actualización ajena | — | — | — | — |
| 0→5 en Dharma y Karma a la vez | 2 en cola | 2 en cola | 2 en cola | — |
| Dos actores en una escritura | Ana, Beto | Ana, Beto | Ana | Beto |
| Tirada real de atributo con pifia (Karma 4→0) | 1 | 1 | 1 | — |
| Diez críticos (Dharma 2+10=2) | 2 | 2 | 2 | — |
| Sin permiso, tirada ajena, veto de un hook | — | — | — | — |
| Token vinculado | 1 | 1 | 1 | — |
| Token no vinculado (valor y tirada) | 2 | 2 | — | 2 |
| Token no vinculado tras cambiar de escena | 1 | 1 | — | 1 |
| Dos GM a la vez, por la hoja y por escritura directa | 1 y 1 | 1 y 1 | 1 y 1 | — |
| HUD y combate: el clic atraviesa la carta y el turno avanza | 1 | 1 | 1 | — |
| Nombre con HTML, movimiento reducido, pestaña sin cuadros | 1 | 1 | 1 | — |

En la tirada, el aviso del chat llegó una vez a los cuatro clientes y la notificación sólo al GM primario. Sin restos en la página. Único error de consola: el rechazo provocado.

La primera corrida (cef988a) dio 19/21: con dos GM simultáneos la carta salía dos veces. Corregido en 3c8dd57 y repetido 30 veces (hoja, `actor.update` y token no vinculado), siempre con las dos escrituras marcadas: una carta por cliente autorizado.

Evidencia en la PC de Juan: `C:\FoundryRuntime\QA\evidencia\destiny-reveal-r2` (capturas 01–08, `resultado.json`, `carrera`).

## Tamaño en pantalla
Medido en Foundry 14.365 @ 3c8dd57, de 1024×768 a 3840×2160: conjunto centrado, nada cortado, carta al 57 % del alto. El mensaje se quedaba en 30 px desde los 1000 px de alto. Desde c6a6a85 crece por encima de 1080p (40 px a 1440, 60 px a 2160), con un tope por ancho para pantallas verticales; hasta 1080p no cambia. Medido en Chromium con el mismo CSS; captura en Foundry pendiente.

## Límites
- Si un valor quedó en 5 por escritura directa, el siguiente punto por dados completa otra carta (regla actual, igual que el aviso del chat).
- Con la pestaña oculta la carta se cierra igual a los 6 s y no se repite al volver. Queda el aviso del chat.
- Un usuario con permiso para escribir su Actor podría fabricar la marca desde la consola: sólo muestra la animación, como máximo diez cartas por escritura.
- Sin probar: dos PC distintas, módulos de terceros, otro navegador.
- El módulo de prueba `mtrol-cartas` debe quedar desactivado o borrado: junto con esta versión duplicaría la carta cuando un valor se fija en 5.

## Pedido a Codex
Auditar `1013eef..HEAD`. Foco: (1) `diff: false` en la escritura de `mtrolAplicarDharmaKarma` y su recibo; (2) carta única por cruce y por cliente; (3) audiencia; (4) limpieza y cola si falla una imagen.
