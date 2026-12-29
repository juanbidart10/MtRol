# MtRol v1.4.10 — Estados animados y cartas de Dharma y Karma

Sistema MtRol para **Foundry VTT v14**. Doce estados se ven animados sobre el token, y completar cinco puntos de Dharma o Karma muestra su carta en pantalla. Son cambios visuales: **no cambian reglas, combate ni costos, y no migran actores, objetos ni mundos.**

> Antes de actualizar, hacé una copia de respaldo de tus mundos.

## Estados animados
- Se marcan en el selector de estados de siempre. El token muestra sólo la animación, sin el icono de Foundry.
- Los doce: paralizado, dormido, aturdido, envenenado, congelado, quemado, sangrado, silenciado, cegado, inmovilizado, asustado y confundido.
- **Confundido** es nuevo en el selector y es sólo visual.
- Funcionan con los tokens direccionales y animados. Paralizado o congelado, el token no camina: conserva la pose de reposo al moverse.
- Los demás estados, como muerto o caído, y los efectos de objetos conservan su icono.
- Cada usuario puede apagarlos en su equipo con la opción **Efectos animados de estado** de MTROL. Vuelven los iconos de Foundry.

## Cartas de Dharma y Karma
- Al completar cinco puntos, la carta aparece animada en pantalla durante unos seis segundos. No bloquea los clics.
- Si se completan varias a la vez, se muestran una detrás de otra.
- La ven los GM y quienes tengan permiso de Observador o mayor sobre ese personaje. El aviso del chat sigue igual.

## Para tener en cuenta
- Si instalaste los módulos de prueba `mtrol-estados` o `mtrol-cartas`, desactivalos: pueden duplicar los efectos.
- Cegado y Silenciado usan una posición fija del rostro. En algunos tokens, como Lerathiel, quedan corridos respecto de los ojos y la boca.
- Con unos 30 tokens con dos estados cada uno puede bajar la fluidez. Con 10 no se notó diferencia.
- El registro de combate sigue mostrando los iconos de Foundry.
- «Aturdido» aplicado por el combate se ve en el token, pero no aparece marcado en el selector.
- Siguen vigentes las indicaciones de la [1.4.9](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.9), la [1.4.8](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.8) y la [1.4.6](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.6), y las [limitaciones conocidas de la 1.4.5](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.5), salvo la del tamaño del HUD, resuelta en la 1.4.6.

## Actualizar
1. Terminá los comercios, las oposiciones y los daños pendientes.
2. Cerrá el mundo y hacé una copia de respaldo.
3. Actualizá el sistema desde Foundry y reinicialo.
4. Pedí a todos que recarguen la página.

Requiere Foundry VTT v14. La descarga pesa cerca de 300 MB.
