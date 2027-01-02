# Handoff — CHAT-CARDS-V11 (rediseño de las cards unificadas del chat)

```
TASK: CHAT-CARDS-V11
REVISION: R1
PR: #107 → develop
BASE_SHA: 9139dfc (develop, v1.4.11 + #106)
CODE_SHA: 119677bed582f876c47cfa59bc7e6c51de857946 (ee6750c + pedidos de Juan al ver la vista previa)
HEAD_SHA: HEAD del PR (después del CODE_SHA sólo documentación y guion de QA)
FOUNDRY: 14.365
RIESGO: MEDIO (presentación; los archivos de reglas sólo pasan datos ya calculados a la tarjeta)
STATUS: CHAT-CARDS-V11_READY_FOR_QA
DELTA:
- scripts/ui/unified-roll-card-model.js (nuevo): modelo puro, sin DOM
- scripts/ui/unified-roll-card.js (nuevo): dibujo, «Ver tirada», ajuste de diseño
- scripts/rolls/modifier-labels.js (nuevo): nombre de cada bonificador de la fórmula
- scripts/ui/chat-card-assets.js: tres datos nuevos y opcionales en flags.mtrol.rollCard
- scripts/ui/chat-roll-card-renderer.js: exporta ayudas; el enganche respeta isContentVisible
- mtrol-rolls, initiative-engine, combat-card, action-damage-engine: entregan esos datos
- personaje-sheet: el aviso de «día restaurado» pasa a ser una tarjeta (nombre escapado)
- scripts/ui/recovery-block.js (nuevo): cantidad recuperada en consumibles y Meditar; azul MP, verde HP
- styles/combat/unified-card.css, assets/ui/chat/cards-v11 (19 WebP, 171 KB)
- lang es/en: ajuste «Diseño de las cards del chat»
TESTS:
- Focalizados: tests/unified-chat-cards.test.mjs 32/32
- Regresión: npm test en CI sobre 119677b → 3814 / 3813 pass / 0 fail / 1 skip (baseline 3782/3781/0/1)
- CI: checks del PR
- Foundry 14.365 con el ZIP instalado, 2 GM + 2 jugadores: 54/54 en 119677b; botones con clic real 10/10. Reglas comparadas contra develop 9139dfc en ee6750c (18 estados con caras fijas): idénticas
- Paquete de 119677b: 304.506.607 bytes, 804 archivos, sha256 97e30920412748b2df61bd852c9567d12cb1ed7388ecec58f561bceb65452159
CONTRACTS:
- Sin cambios en reglas, azar, fórmulas, costes, permisos, sockets ni escritura de Actores
- El registro persistido de la ejecución del daño (breakdown) no cambia: modifierSources viaja aparte
BLOCKERS:
- NONE
```

## Cómo funciona
1. El motor resuelve igual que antes y crea el mismo ChatMessage. `buildMtrolCardMetadata` agrega, si los recibe, `source` (Item usado y su imagen en ese momento), `modifierSources` (nombre y valor) y `outcome` (base, cadena y ajustes). No reemplaza ningún dato anterior.
2. En cada cliente, `renderChatMessage` arma el modelo y dibuja. No tira, no escribe y no cambia el mensaje guardado.
3. El total es siempre el del motor. La cuenta se muestra sólo si sus sumandos dan ese total; si no cierran, la tarjeta muestra el total y el desglose. Lo que el motor sumó sin nombre aparece como «Otros efectos».

## Imagen de la habilidad
| Caso | Qué se ve |
| --- | --- |
| GM o usuario con permiso LIMITED o más | la imagen actual del Item |
| Otro jugador | la que tenía al tirar, guardada en el mensaje |
| Mensaje anterior | la del Item con el mismo nombre, si hay una sola y el usuario puede verla |
| Sin imagen, ícono por defecto, rota, video u origen externo | el emblema del tipo de tirada |

Las imágenes de otro sitio no se piden, para no exponer la conexión de cada jugador. Se admite el S3 configurado en Foundry.

## Arte
- Originales en `tools/visual/chat-cards/originales` (fuera del paquete). `derivar.py` produce los WebP: cierra agujeros del recorte, suaviza bordes y pasa los emblemas a máscara, para que tomen el color de la familia.
- **D8 rechazado**: el archivo entregado dibuja la cara en cometa de un D10. Se usa el octaedro de Foundry (`icons/svg/d8-grey.svg`), oscurecido. Sustitución aprobada por Juan el 2027-01-02.
- D10 revisado: cara en cometa, geometría correcta. D4, D6, D12 y D20, correctos.
- «Tirada final» no se repite: el rótulo sobraba junto a la cuenta y el total.

## Defectos previos corregidos
- **Botones perdidos en un empate**: la oposición con desempate lleva un dado en el mensaje y la tarjeta anterior le reemplazaba el contenido, con LANZAR DAÑO y CANCELAR DAÑO adentro. Ahora los mensajes de oposición y los que tienen botones conservan su contenido, también con el diseño anterior.
- **Tirada a ciegas o privada**: la tarjeta anterior se dibujaba aunque Foundry hubiera ocultado el contenido. Ahora no se dibuja si `isContentVisible` es falso.
- La tirada de atributo decía «Modificador +3»; ahora dice el nombre del atributo.
- El D10 de localización se mezclaba con los dados del daño; ahora va en el desglose.

## Defectos propios encontrados en Foundry (primera vuelta, 2de0608) y corregidos en 8873378
- Daño e iniciativa arman sus dados en dos tandas con el mismo índice: la tarjeta los asociaba mal. Si los índices se repiten, se usa el orden del mensaje.
- La categoría de la tirada se perdía al volver a leer el mensaje.
- Una habilidad con «cadena» en el nombre se tomaba por cadena crítica.

Los tres tienen prueba de regresión.

## Pedidos de Juan (2027-01-02, 12:34 ART) al ver la vista previa
- LANZAR DAÑO y CANCELAR DAÑO con diseño propio. Sólo CSS: `data-action`, permisos y textos no cambian.
- MP recuperado en azul y cantidad destacada en consumibles y Meditar. El mensaje guarda los números ya resueltos; la barra se dibuja en cada cliente. Los mensajes anteriores de consumible o Meditar quedan como estaban.

## Vuelta atrás
1. Sin reinstalar: Ajustes del sistema → «Diseño de las cards del chat» → anterior. Pide recargar.
2. Código: `git revert` del merge. Los mensajes creados con v11 se leen igual con la 1.4.11, que ignora los datos nuevos.
3. Paquete: reinstalar el ZIP de la 1.4.11. No hay migración de datos.

## Límites y riesgos
- MTROL no aplica el modo de tirada de Foundry (privada, a ciegas): sus tiradas salen públicas, como en la 1.4.11. La prueba de privacidad usa mensajes con destinatarios.
- Un número suelto en la fórmula, o un mensaje anterior, dice «Modificador»: no hay un nombre guardado.
- En la fórmula, una multiplicación no se separa en sumandos.
- `codex/cards-01-pilot` toca los mismos archivos (mtrol-rolls.js, chat-roll-card-renderer.js, mtrol.css). Hay que integrar una sola de las dos.
- No probado: dos PC distintas, módulos de terceros (Dice So Nice incluido), Firefox y Safari.
- El HUD del jugador puede tapar la parte baja del chat en ventanas de unos 1400 px de ancho. Lo decide la posición del HUD, no la card.
- Estado sin nombre en español: la card repite el identificador («poison»), como antes.
- Un GM que no es el principal ve LANZAR DAÑO y recibe el rechazo al usarlo: regla previa, sin cambios.
- El dibujo a ciegas que ve el autor es el de Foundry.

## Matriz de aceptación (MASTER.md)
| Caso | Resultado | Evidencia |
| --- | --- | --- |
| Ataque físico, mágico e híbrido; defensa y oposición; contraataque | PASS | Foundry r4 |
| Daño localizado, crítico y pifia; armadura que se rompe por daño | PASS | r4, cmp2-nuevo |
| Atributo, iniciativa, estado, día restaurado | PASS | r4 |
| Consumible de HP y MP, MP al máximo, Meditar | PASS | r4, r4-botones |
| Comercio | PASS | cmp2-nuevo: intercambio real por las funciones del sistema; r4 usa el mismo HTML |
| Aviso de objeto destruido | PASS parcial | mismo HTML en r4; destrucción real en la primera vuelta (2de0608) |
| Cadenas críticas, pifias, modificadores positivos y negativos | PASS | r4 |
| Coste de MP y HP, enfriamientos, turno, Dharma y Karma iguales a develop | PASS | cmp2-nuevo contra cmp2-develop |
| LANZAR DAÑO y CANCELAR DAÑO: un solo efecto con doble clic, permisos por rol | PASS | r4-botones |
| GM, jugador, mensaje privado y a ciegas | PASS | r4 |
| Históricos, recarga, reconexión | PASS | r4 |
| Imagen ausente, rota o de otro sitio | PASS | r4 |
| Chat angosto, ancho y zoom | PASS | r4 y tools/visual/chat-cards |
| Recursos en el paquete instalado y en los cuatro clientes, sin 404 | PASS | r4 |
| Vuelta al diseño anterior | PASS | r4-botones |
| Clientes en dos PC distintas | BLOCKED | una sola PC disponible: cuatro navegadores contra el servidor local |
| Dice So Nice y otros módulos, Firefox, Safari | BLOCKED | no instalados en el entorno de QA |
| Auditoría independiente | PENDIENTE | Codex, sobre el HEAD del PR |
| Aprobación visual y autorización de merge | PENDIENTE | Juan |

Evidencia en la PC de QA: `C:\FoundryRuntime\QA\evidencia\chat-cards-v11` (r3, r4, r4-botones, cmp2-nuevo, cmp2-develop).

## Cómo repetirlo
- `npm test`; focalizado: `node --test tests/unified-chat-cards.test.mjs`
- `node tools/visual/chat-cards/run.mjs --width 290,250,560` y con `--zoom 1.5`
- Foundry: encabezado de `tools/qa/chat-cards/run.mjs`

## Para auditar
1. Que `enhanceUnifiedChatCard` no escriba ni revele datos a quien no debe verlos (imagen, daño recibido, mensajes ocultos).
2. Que los datos nuevos de `flags.mtrol.rollCard` sean aditivos y no lleguen a las reglas.
3. Que `buildEquation` nunca muestre una cuenta distinta del total del motor.
4. Los cambios en mtrol-rolls, initiative-engine, combat-card, action-damage-engine, consumable-chat-card y personaje-sheet.
