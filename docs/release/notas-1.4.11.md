# MtRol v1.4.11 — Karma y Dharma completos en las tiradas y dieciséis estados animados

Sistema MtRol para **Foundry VTT v14**. Las tiradas cuentan todas las pifias y todos los críticos, y cuatro estados más se ven animados sobre el token. **Cambia una regla de dados** (ver abajo). No migra actores, objetos ni mundos.

> Antes de actualizar, hacé una copia de respaldo de tus mundos.

## Karma y Dharma en las tiradas
- Cada pifia da un punto de Karma y cada crítico, uno de Dharma, sin importar el orden en que salgan. Antes, la primera pifia cortaba la tirada y se perdían los puntos de los dados siguientes.
- Una pifia ya no frena los demás dados ni sus cadenas críticas: todo se resuelve. Sin protección, el resultado de la tirada sigue siendo cero.
- **Un dado protegido con Dharma queda protegido durante toda su cadena crítica.** Si la cadena termina en pifia, conserva los críticos y el multiplicador, no da Karma y suma el +1 una sola vez, al final. Antes, esa pifia anulaba la tirada.
- La protección vale sólo para el dado elegido. Una pifia de otro dado sin proteger anula la tirada igual que antes.
- No cambian las excepciones del d4 y el d6, los dados descartados, las fórmulas, las pasivas ni el azar.

## Estados animados
- Se suman **Muerto, Regeneración, Invisible y Potenciado** («Empowered» en Foundry). Ya son dieciséis. Inmovilizado estrena cadenas.
- **Muerto:** el espíritu sube una vez y queda la imagen final. Al revivir vuelve el aspecto normal.
- **Invisible:** quién ve el token lo sigue decidiendo Foundry. Quien lo ve, lo ve casi transparente y con contorno.
- Regeneración y Potenciado son sólo visuales: no curan ni modifican tiradas.
- Con 30 tokens con dos estados cada uno, la fluidez ya no baja como en la 1.4.10.
- La opción **Efectos animados de estado** de MTROL sigue apagándolos en cada equipo.

## Para tener en cuenta
- Una tirada con pifia y críticos ahora dura más: cada dado adicional se muestra con su pausa de dos segundos.
- Si instalaste los módulos de prueba `mtrol-estados` o `mtrol-cartas`, desactivalos: pueden duplicar los efectos.
- Cegado y Silenciado usan una posición fija del rostro. En algunos tokens, como Lerathiel, quedan altos respecto de los ojos y la boca.
- La llama de Quemado puede mostrar un corte vertical en el centro.
- El registro de combate sigue mostrando los iconos de Foundry.
- «Aturdido» aplicado por el combate se ve en el token, pero no aparece marcado en el selector.
- Siguen vigentes las indicaciones de la [1.4.10](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.10) sobre las cartas de Dharma y Karma, las de la [1.4.9](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.9), la [1.4.8](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.8) y la [1.4.6](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.6), y las [limitaciones conocidas de la 1.4.5](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.5), salvo la del tamaño del HUD, resuelta en la 1.4.6.

## Actualizar
1. Terminá los comercios, las oposiciones y los daños pendientes.
2. Cerrá el mundo y hacé una copia de respaldo.
3. Actualizá el sistema desde Foundry y reinicialo.
4. Pedí a todos que recarguen la página.

Requiere Foundry VTT v14. La descarga pesa cerca de 300 MB.
