# v1.4.8 — Protocolo de QA en Foundry (para Codex)

Sólo en un mundo de QA aislado, nunca en el de campaña. Este documento no contiene resultados: el veredicto es de Codex.

## Preparación

- Foundry v14, 1 GM y 2 jugadores conectados. Anotar SHA, versión de Foundry y módulos activos.
- **K**: Actor `character` («Kiotep QA»), prototipo **no vinculado**, dueño el jugador 1. **KL**: Actor `character` vinculado. **P**: `personaje` moderno. **E**: Enano, Resistencia 5, casco con defensa 20. **O**: Orco, Fuerza 5. **G**: Gnomo, Aura 5. **H**: Humano con un Despertar otorgado por el GM.
- Para obtener un Actor `character` en un mundo de QA, crearlo con `await Actor.create({ name: "Kiotep QA", type: "character" })` como GM.
- Habilidades de ataque con daño: `1d10 + @atributos.fuerza + @armas`, `1d10 + @atributos.aura + @armas` y sus versiones de la Forja.
- Los dados no se fuerzan: anotar los naturales y comprobar la cuenta. A = dado del atributo con su cadena, B = bonificador, W = armas.
- Evidencia de cada caso: captura de la tarjeta con el texto emergente, HP y durabilidad antes y después, y consola sin errores nuevos.

## Casos

| Id | Precondición | Pasos | Resultado esperado |
| --- | --- | --- | --- |
| R01 | GM, token de K | seleccionar y abrir el HUD | el HUD muestra a K; `canvas.tokens.controlled[0].actor.type` es `character` |
| R02 | token de KL | seleccionar y usar una habilidad | funciona igual que un `personaje` |
| R03 | token no vinculado de K | atacar y recibir daño | cambian HP y MP del token, no del Actor base |
| R04 | token de P | seleccionar y atacar | igual que en 1.4.7 |
| R05 | jugador 1, dueño de K | seleccionar K y actuar | HUD disponible |
| R06 | jugador 2, sin permiso | intentar con K | sin HUD y sin acciones |
| R07 | K y P en escena | alternar la selección, luego ambos, luego ninguno | sigue al token único; con dos o más, o con uno sin Actor válido, el HUD queda sin Actor aunque haya personaje asignado; sin tokens usa el asignado. Pasos completos en el handoff, §0 |
| R08 | dos tokens no vinculados de K en combate | turno de K1; probar K2; un enemigo ataca a K1 | K2 no puede actuar, finalizar turno ni responder; K1 sí. MP, HP y cooldown separados |
| R09 | E en combate, golpe de D ≥ 21 en la cabeza | aplicar daño | casco destruido; HP perdido = max(0, D − 20 − 10). Con 45: 15 |
| R10 | E sin armadura en la zona | aplicar daño D | HP perdido = max(0, D − 10) |
| R11 | O, un arma W | atacar | total = floor((A + B) × 1,5) + W. Con 8, 5 y 18: 37 |
| R12 | O, dos armas | atacar | igual, W = suma de las dos |
| R13 | G con Aura | atacar | misma cuenta con Aura. Con 9, 5 y 15: 36 |
| R14 | H con Despertar Sed de Batalla | atacar con Fuerza | igual que R11 |
| R15 | H con Despertar Elemental | atacar con Aura | igual que R13 |
| R16 | O, `1d10 + @atributos.fuerza + 1d10 + @atributos.aura + @armas` | atacar | sólo Fuerza ×1,5 |
| R17 | O, crítico natural en el dado de Fuerza | esperar la cadena | la cadena completa entra en A |
| R18 | O, fórmula con un `1d8` aparte que sale 1 | esperar la cadena | la cadena del d8 no se multiplica |
| R19 | O, 2 natural en el dado de Fuerza | atacar | daño 0 y karma como siempre |
| R20 | O defiende con Contraataque | ganar y tirar daño | usa la cuenta de R11 |
| R21 | daño en curso | recargar al GM o repetir la confirmación | un solo descuento; el mismo resultado |
| R22 | O | misma habilidad desde HUD y ficha | misma fórmula, costo y cuenta |
| R23 | K en dos escenas | cambiar de escena y volver a seleccionar | HUD con el token correcto |
| R24 | tras R03 y R09 | recargar todos los clientes | HP, MP, equipo y tarjetas se conservan |

Adicionales: E golpeado mientras el GM mira **otro** combate (la reducción se aplica); un jugador que no es dueño de E no ve el texto con casco e Inquebrantable; `2d10 + @atributos.aura` con G da `floor((primer d10 + Aura) × 1,5)` + segundo d10.

## Censo de fórmulas con Fuerza o Aura (sólo lectura, consola del GM)

```js
game.actors.contents.flatMap(a => a.items.filter(i => i.type === "competencia").flatMap(i =>
  [i.system.damageFormula, i.system.danio, i.system.counterDamageFormula].filter(f => /@atributos\.(fuerza|aura)/.test(f ?? ""))
    .map(f => ({ actor: a.name, tipo: a.type, raza: a.system.identidad?.raceId, item: i.name, formula: f }))))
```

## Pedido para Codex

> Auditá de forma independiente la v1.4.8 de MtRol en el SHA exacto indicado en el PR. Leé `AGENTS.md`, `docs/handoffs/release-1.4.8.md` y este protocolo.
> 1. Revisá el diff contra `develop` 9919296: identidad por uuid (`actor-identity.js`), `bindLegacyAttributeDice`, redondeo, Inquebrantable con otro combate a la vista y privacidad de la tarjeta.
> 2. Confirmá que no cambian autoridad, recibos, recovery ni idempotencia, y que las pruebas modificadas responden sólo a la regla nueva.
> 3. Ejecutá R01–R24 y los adicionales en el mundo de QA aislado, con evidencia por caso.
> 4. Devolvé `QA: PASS | CHANGES_REQUIRED | BLOCKED @ <sha>` con hallazgos P0/P1/P2, archivo, línea y reproducción. Sin merge ni publicación.
