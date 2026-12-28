# MtRol v1.4.8 — Personajes antiguos y pasivas (PROPUESTA, sin publicar)

Sistema MtRol para **Foundry VTT v14**. Corrige el HUD en personajes creados con versiones viejas y el cálculo de tres pasivas de raza. **No migra ni modifica actores, objetos ni mundos.**

> Antes de actualizar, hacé una copia de respaldo de tus mundos.

## Lo que se corrige
- **HUD en personajes antiguos.** Los personajes del tipo anterior ya pueden usar el HUD, con las mismas reglas de propiedad de siempre.
- **Orco (Sed de Batalla) y Gnomo (Elemental).** El ×1,5 se aplica al resultado completo del atributo, dado más bonificador, también en las habilidades que no pasaron por la Forja. Las armas y los demás dados no se multiplican. Ejemplo: Fuerza 8 + 5 y armas 18 hacen 37.
- **Enano (Inquebrantable).** La reducción ya no se pierde cuando el GM está mirando otro combate.
- **Redondeo.** Todo multiplicador de atributo se redondea hacia abajo.
- **Tokens no vinculados.** Dos tokens del mismo personaje ya no comparten turno, respuestas ni movimiento de reacción.
- **Tarjeta de daño.** Al pasar el cursor se ve el cálculo del atributo. El GM y el dueño del objetivo ven además qué absorbió la armadura y qué redujo Inquebrantable.

## Para tener en cuenta
- Si en una fórmula no se sabe qué dado es el del atributo, como en `2d10 + @atributos.aura`, el ×1,5 toma el primer d10 y el bonificador. El otro d10 no se multiplica.
- Orco e Inquebrantable siguen valiendo sólo en combate; para Inquebrantable, el objetivo tiene que estar en el rastreador de combate.
- Un personaje sin raza reconocida no tiene pasiva racial hasta que el GM se la asigne.

## Actualizar
1. Terminá los comercios, las oposiciones y los daños pendientes.
2. Cerrá el mundo y hacé una copia de respaldo.
3. Actualizá el sistema desde Foundry y reinicialo.
4. Pedí a todos que recarguen la página.
