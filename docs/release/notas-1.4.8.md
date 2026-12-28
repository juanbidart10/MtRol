# MtRol v1.4.8 — Personajes antiguos, pasivas y partidas con varios GM

Sistema MtRol para **Foundry VTT v14**. Corrige el HUD en personajes creados con versiones viejas, el cálculo de tres pasivas de raza y un error al equipar con más de un GM conectado. **No migra ni modifica actores, objetos ni mundos.**

> Antes de actualizar, hacé una copia de respaldo de tus mundos.

## Lo que se corrige
- **HUD en personajes antiguos.** Los personajes del tipo anterior ya pueden usar el HUD, con las mismas reglas de propiedad de siempre.
- **HUD con varios tokens seleccionados.** El HUD queda sin personaje en lugar de mostrar el que tenés asignado. Con un solo token usa siempre el de ese token.
- **Varios GM conectados.** Equipar, soltar objetos en la escena, comerciar y resolver o cancelar oposiciones ya no fallan con un error de SHA-256 cuando un GM entra por una dirección `http://` con IP.
- **Cambio de GM a mitad de un equipamiento.** Si el GM que lo procesaba se desconecta, el que toma su lugar termina el cambio.
- **Orco (Sed de Batalla) y Gnomo (Elemental).** El ×1,5 se aplica al resultado completo del atributo, dado más bonificador, también en las habilidades que no pasaron por la Forja. Las armas y los demás dados no se multiplican. Ejemplo: Fuerza 8 + 5 y armas 18 hacen 37.
- **Enano (Inquebrantable).** La reducción ya no se pierde cuando el GM está mirando otro combate.
- **Redondeo.** Todo multiplicador de atributo se redondea hacia abajo.
- **Tokens no vinculados.** Dos tokens del mismo personaje ya no comparten turno, respuestas ni movimiento de reacción.
- **Tarjeta de daño.** Al pasar el cursor se ve el cálculo del atributo. El GM y el dueño del objetivo ven además qué absorbió la armadura y qué redujo Inquebrantable.

## Para tener en cuenta
- Si en una fórmula no se sabe qué dado es el del atributo, como en `2d10 + @atributos.aura`, el ×1,5 toma el primer d10 y el bonificador. El otro d10 no se multiplica.
- Orco e Inquebrantable siguen valiendo sólo en combate; para Inquebrantable, el objetivo tiene que estar en el rastreador de combate.
- Un personaje sin raza reconocida no tiene pasiva racial hasta que el GM se la asigne.
- Siguen vigentes las indicaciones de la [1.4.6](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.6) y las [limitaciones conocidas de la 1.4.5](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.5), salvo la del tamaño del HUD, resuelta en la 1.4.6.

## Actualizar
1. Terminá los comercios, las oposiciones y los daños pendientes.
2. Cerrá el mundo y hacé una copia de respaldo.
3. Actualizá el sistema desde Foundry y reinicialo.
4. Pedí a todos que recarguen la página.

Requiere Foundry VTT v14. La descarga pesa cerca de 290 MB.
