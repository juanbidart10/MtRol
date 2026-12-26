# MtRol v1.4.5 — HUD Astrolabio, Forja de Habilidades y combate más confiable

Sistema MtRol para **Foundry VTT v14**. Esta versión reúne todo lo incorporado desde la 1.4.3.

**Lo más importante**

- **HUD Astrolabio**: una barra flotante para jugar sin tener la ficha abierta.
- **Forja de Habilidades**: un editor nuevo, con vista previa, que reemplaza a la ficha de habilidad anterior.
- **Habilidades con varios usos** y fórmula propia para el **daño en contraataque**.
- **Combate que se recupera mejor** de recargas, cortes de conexión y cambios de GM.
- **Comercios en revisión**: una herramienta para que el GM vea y cierre, cuando hay pruebas suficientes, un intercambio interrumpido.

> Antes de actualizar, hacé una copia de respaldo de tus mundos. Leé también [Limitaciones conocidas](#14-limitaciones-conocidas) y [Recomendaciones](#15-recomendaciones).

**Cómo leer estas notas**

- 🆕 **Nuevo**: algo que antes no existía.
- 🔧 **Corregido**: algo que fallaba y se arregló.
- 🛡️ **Más sólido**: mejora interna. No cambia cómo se juega, pero reduce errores.

El **GM principal** es el GM que el sistema usa para guardar los resultados. Si hay un solo GM conectado, es ese. Si hay varios, el sistema elige siempre a uno, y si se desconecta pasa a otro.

---

## 1. Motor de combate

- 🛡️ **Un GM decide y guarda.** Si el GM principal cambia en medio de una acción, el que quedó reemplazado deja de escribir y el nuevo revisa lo que quedó pendiente.
- 🆕 **Respuestas interrumpidas con decisión del GM.** Si una defensa, esquiva o contraataque se corta a mitad de camino, la tarjeta de la oposición muestra qué se sabe (si se cobró el MP, si hubo tirada) y le da al GM las opciones que corresponden: continuar, autorizar una nueva tirada, cancelar o confirmar un cobro dudoso. Nada se repite ni se devuelve solo.
- 🔧 **El turno pasa en el combate correcto.** Al cancelar un daño o una oposición, o al renunciar al movimiento de la Esquiva, avanza el turno del combate de esa acción, aunque el GM principal esté mirando otro. Si todavía queda movimiento pendiente, el turno espera.
- 🔧 **Activar otro combate ya no reinicia el turno** del que estaba en curso.
- 🔧 **Una oposición vieja ya no pasa un turno ajeno.** Al vencer una oposición ya resuelta, o al cerrar tarde una Esquiva después de que el GM pasó el turno a mano, se podía adelantar el turno siguiente del atacante. Ahora solo se cierra el turno que todavía la estaba esperando.
- 🔧 **Defenderse mientras el GM principal mira otro combate** ya no deja la oposición trabada: el MP se cobra una vez y la respuesta se resuelve.
- 🔧 **Habilidades con modalidades en combate.** Las habilidades con más de una modalidad (por ejemplo, Meditar) fallaban al usarse en combate. Ahora funcionan, y al responder se respeta la modalidad que elegiste.
- 🛡️ **Una cancelación solo se informa como hecha cuando quedó guardada.**
- 🔧 **El estado de muerte sigue a la vida real del personaje**, también si la vida cambia mientras se está aplicando.

Con dos combates activos a la vez quedan dos casos sin corregir. Están explicados en [Limitaciones conocidas](#dos-combates-activos-al-mismo-tiempo).

## 2. Sistema de daño

- 🔧 **LANZAR DAÑO sobrevive a una recarga.** Si ganaste la oposición y recargás la página, o se reinicia el servidor, el botón vuelve a estar disponible.
- 🔧 **El botón se retira cuando ya no corresponde**, por ejemplo si el GM canceló el daño. Si alguien llega a tocarlo tarde, aparece «DAÑO NO DISPONIBLE» y no se aplica nada.
- 🔧 **Si el GM está mirando otro combate**, el botón aparece deshabilitado para el GM y explica el motivo. Al volver, funciona sin recargar.
- 🔧 **CANCELAR DAÑO se lee bien.** Antes el texto casi se perdía contra el fondo.
- 🆕 **Daño en contraataque.** Una habilidad puede hacer un daño distinto cuando gana contraatacando. La variante queda fijada al ganar la oposición y la tarjeta muestra la fórmula que se va a usar.
- 🛡️ **Daño interrumpido.** El sistema registra cada paso (MP, tirada, armadura, vida). Si algo se corta, primero comprueba qué llegó a aplicarse. Si no puede confirmarlo, no repite el daño: se lo muestra al GM para que decida.
- 🆕 **Turno dudoso después del daño.** Si no se puede confirmar que el turno avanzó, la tarjeta le pregunta al GM en lugar de avanzar dos veces.

## 3. Tiradas

- 🔧 **Cadenas de críticos dado por dado.** Cada dado extra se tira de verdad unos dos segundos después del crítico anterior, con su propia animación. Antes todos se animaban juntos. Las reglas de críticos y pifias no cambiaron.
- 🔧 **Una sola tarjeta por cadena**, con todos los dados.
- 🛡️ **Dice So Nice ya no puede frenar una tirada.** La espera de cada animación tiene un máximo. Si no responde, el resultado sigue igual. El módulo es opcional.
- 🆕 **Dados de atributo dentro de una habilidad.** Una fórmula puede sumar una tirada de atributo real (1d10 más el atributo), con sus críticos, pifias y cadenas.
- 🆕 **Desglose más completo.** La tarjeta muestra también los dados y bonificadores que estaban entre paréntesis, y cuánto aportó una pasiva sobre un atributo.
- 🔧 **Pasivas que multiplican atributos.** En algunos daños seguidos, el multiplicador se acumulaba. Ahora se aplica sobre el valor original.
- 🔧 **El Dharma preparado no se pierde** si la ficha se redibuja durante la tirada. Si el saldo ya no alcanza, la ficha tira sin Dharma y lo avisa.

## 4. Forja de Habilidades

🆕 Un editor nuevo, negro y dorado, que reemplaza a la ficha de habilidad anterior. **Solo el GM puede editar**; los jugadores la ven en modo lectura.

- **Vista previa** con el costo, la tirada, el daño, el daño en contraataque y los usos.
- **Nada se guarda hasta tocar «Guardar habilidad».** Cancelar o cerrar descarta el borrador. Se guarda todo junto o no se guarda nada.
- **Aviso de cambios cruzados.** Si otra persona modificó la misma habilidad mientras la editabas, la Forja te muestra las diferencias y te deja conservar los valores actuales o usar los tuyos.
- **Revisión antes de guardar.** Si falta algo o una fórmula no es válida, te dice qué corregir.
- **Fórmulas separadas** para la tirada, el daño normal y el daño en contraataque.
- **Herencia de daño.** Si dejás vacío el daño en contraataque, usa el normal y la vista previa lo indica. Si escribís 0, es cero.
- **Usos**: Ataque, Movimiento, Defensa, Esquiva y Contraataque. Una habilidad puede tener varios.
- **Consecuencia según el uso elegido** (opcional): con Defensa se defiende, con Esquiva o Movimiento se mueve y con Contraataque se hace daño. Al usarla desde la ficha, si hay más de un uso posible, el juego pregunta antes de cobrar o tirar. Cerrar esa ventana no gasta nada.
- **Opciones avanzadas** para el resto: respuestas permitidas al rival, enfriamiento, costos adicionales y orbe, entre otras.

**Compatibilidad:** las habilidades que ya tenías siguen funcionando con su regla de siempre. Ninguna pasa a «según el uso elegido» por su cuenta.

**Modalidades:** el motor las respeta, incluso con su propia fórmula de contraataque, pero la Forja todavía no permite crearlas ni editarlas.

## 5. HUD Astrolabio

🆕 Una barra flotante con las acciones de tu personaje. Aparece con el token propio que tengas seleccionado o, si no hay ninguno, con tu personaje asignado.

**Qué muestra**

- Retrato y barras de vida y maná con sus valores.
- **3 bancos de 10 ranuras**: Combate, Competencias y Utilidades. Podés cambiarles el nombre.
- Si cada ranura está disponible, cuántas rondas le faltan de enfriamiento o por qué está bloqueada.
- **Información al pasar el mouse**: fórmula, daño, daño en contraataque, usos, bonificadores, costo, enfriamiento y restricciones. Sale del mismo cálculo que usa el juego al ejecutar la acción.

**Qué se puede poner en una ranura**

Ataques, habilidades especiales, hechizos, competencias, consumibles, atributos y tres utilidades: Preparar, Quemar Dharma y Finalizar turno. Se arrastran desde el panel de ajustes del HUD (el engranaje). Los consumibles también se pueden arrastrar desde el inventario de la ficha. En modo ajustes también podés moverlas de lugar o quitarlas.

**Atajos de teclado**

| Tecla | Acción |
| --- | --- |
| 1 a 0 | Usar una ranura |
| Alt + 1, 2 o 3 | Elegir banco |
| [ y ] | Banco anterior o siguiente |
| Alt + H | Mostrar u ocultar el HUD |

Se cambian en «Configurar controles» de Foundry y no actúan mientras escribís. Los números también los usa la barra de macros de Foundry: el HUD tiene prioridad solo cuando está visible y esa ranura tiene algo asignado.

**Personalización**

- Tres familias visuales: carmesí (física), violeta (mágica) y esmeralda (híbrida). Puede elegirse sola según tu clase.
- Se mueve arrastrando el retrato, o con el teclado: flechas para mover, Enter para guardar y Escape para cancelar.
- La posición se guarda por usuario y por personaje. Si la ventana es chica, el HUD se achica solo.
- Cada usuario puede desactivarlo en la configuración del sistema.

**Integración con el juego**

- Cada ranura ejecuta la misma acción que el botón de la ficha, con las mismas reglas y permisos.
- **Dharma**: usá «Quemar Dharma» y después la acción. Se abre el selector de dados de siempre. Si algo cambia en el medio, como el personaje o el saldo, el HUD cancela y avisa en vez de tirar sin el Dharma que pediste.

## 6. Personajes y habilidades especiales

- 🆕 **Base para los Despertares.** Hasta ahora, elegir una pasiva de Despertar no tenía efecto en el juego. El motor ya puede aplicar las que estén confirmadas, con sus límites de nivel y cantidad y sin repetidas. **Todavía no hay botones en la ficha para otorgarlas o confirmarlas**, así que para la mayoría de las mesas este cambio aún no se nota.
- 🛡️ **Sin activaciones sorpresa.** Las elecciones viejas de Despertar se conservan, pero no se activan solas al actualizar.
- 🔧 **Habilidades del Orbe al responder.** Una respuesta con una ranura de Orbe que no es válida se rechaza antes de cobrar MP o tirar.
- 🆕 **Más control al elegir.** El juego pide el uso o la modalidad antes de cobrar cuando hay más de una opción posible.

## 7. Movimiento

- 🔧 **Un movimiento se cuenta una sola vez.** En algunos casos se consumía el doble.
- 🔧 **La distancia se mide desde la posición guardada del token**, no desde la animación en curso.
- 🛡️ **Movimiento interrumpido.** Si el GM principal se desconecta durante un movimiento, el siguiente retoma la verificación sin volver a cobrarlo.
- 🆕 **Movimiento y Esquiva como usos de una habilidad.** Según lo que elijas, la habilidad concede movimiento extra o el cuadro de la Esquiva.
- Se conservan las reglas de movimiento concedido, movimiento reactivo y renuncia («NO MOVER»). Los cuadros de más se rechazan.

## 8. Inventario y equipamiento

- 🔧 **Equipar y desequipar una sola vez**, aunque se suelte el objeto dos veces o lo intenten dos personas a la vez.
- 🔧 **Los objetos reservados no se pueden equipar** si forman parte de un comercio o se están soltando al suelo.
- 🛡️ **Si el cambio falla, el equipamiento vuelve a como estaba**, con un aviso.
- 🔧 **Arrastrar una habilidad a una ficha copia todo**: fórmula, daño, categoría, nivel, modalidades y efectos. Antes podían perderse datos. Solo un GM puede agregarlas.
- 🔧 **Sin competencias repetidas.** Si el personaje ya tiene esa competencia del catálogo, no se agrega otra y se avisa.
- 🔧 **Lo que no se puede leer se rechaza** sin modificar la ficha.

Para equipar y desequipar tiene que haber un GM conectado.

## 9. Comercio entre jugadores

- 🔧 **La ventana de quien pide el comercio se actualiza al ser aceptado.** En el primer comercio después de cargar la página podía quedar mostrando «REQUESTED» aunque el otro ya hubiera aceptado (pasaba también en la 1.4.3).
- 🛡️ **Un GM que quedó desactualizado ya no puede pisar** el registro de un intercambio.
- 🛡️ **Intercambio interrumpido.** El siguiente GM principal revisa qué pasó de verdad con objetos y monedas. Lo termina o lo cierra solo si puede comprobarlo, y con el resultado real: completado o revertido.
- 🆕 **Comercios en revisión** para los casos que necesitan al GM (ver el punto 10).

Hay casos poco frecuentes en los que un comercio queda retenido y esta versión no puede cerrarlo. Están en [Limitaciones conocidas](#comercio-retenido-con-una-entrega-a-medias).

## 10. Herramientas del GM

- 🔧 **Panel de combate minimizable de verdad.** Empieza cerrado, y si lo abrís o lo cerrás queda así entre turnos y rondas, por separado en cada combate. Al recargar vuelve cerrado.
- 🆕 **Ventana «Comercios en revisión»** (en la configuración del sistema, solo para el GM). Por cada comercio retenido muestra qué se acordó, qué había antes y qué hay ahora, con un veredicto en palabras.
  - Ofrece como mucho una acción, y solo si las pruebas la respaldan: cerrar como completado, cerrar como revertido o reintentar.
  - **Exportar informe** guarda un archivo con el detalle para pedir ayuda.
- 🆕 **Decisiones en las tarjetas** para respuestas, daños y turnos que quedaron sin confirmar.
- 🆕 **Avisos** cuando algo necesita revisión.

## 11. Estabilidad y rendimiento

- 🛡️ **Recuperación al entrar y al cambiar de GM.** El sistema busca operaciones a medio hacer de combate, movimiento, equipamiento, objetos en el suelo y comercio. Un problema en un área no frena la revisión de las demás.
- 🛡️ **Protección contra repeticiones.** Cada acción importante tiene su propia identidad, así un reintento no debería cobrar ni aplicar dos veces.
- 🛡️ **Permisos revisados justo antes de guardar**, no solo al empezar.
- 🛡️ **Ante la duda, frena y avisa.** Si no se puede probar qué pasó, se le pregunta al GM.
- 🛡️ **Más pruebas.** Las pruebas automáticas del proyecto pasaron de unas 1.600 a más de 3.400, y además se probó en Foundry con varios usuarios conectados.
- 🛡️ **Paquete de instalación verificado**, sin archivos de desarrollo.

Esta versión apunta a la confiabilidad. No incluye una mejora de velocidad medida.

## 12. Otras correcciones

- 🔧 Las respuestas permitidas y el daño respetan el uso elegido durante toda la oposición, y no se puede cambiar a mitad de camino.
- 🔧 La tirada registrada de una respuesta interrumpida se conserva al retomarla.
- 🔧 Mensajes más claros cuando falta un GM conectado, MP o permisos.

## 13. Compatibilidad y actualización

- Requiere **Foundry VTT v14**. No es compatible con v13 ni anteriores.
- Se puede actualizar directamente desde la 1.4.3.
- Personajes, objetos y habilidades existentes se conservan. No hace falta rehacerlos.
- El HUD aparece activado para cada usuario y las ranuras se arman a gusto.
- La descarga pesa cerca de 290 MB, sobre todo por las imágenes y animaciones.

**Pasos sugeridos**

1. Terminá los comercios, las oposiciones y los daños pendientes.
2. Cerrá el mundo y hacé una copia de respaldo completa.
3. Actualizá el sistema desde Foundry.
4. Reiniciá Foundry y pedí a todos que recarguen la página.
5. Entrá primero como GM y mirá si aparece algún aviso.

Para volver a la 1.4.3, restaurá el respaldo. No alcanza con reinstalar la versión anterior sobre un mundo que ya se usó con la nueva.

## 14. Limitaciones conocidas

Ninguna impide jugar, pero conviene conocerlas. Una regla general sirve para casi todas: **que el GM principal no recargue ni cambie de combate mientras hay algo a medio resolver**.

### Comercio retenido con una entrega a medias
- **Qué puede pasar:** el comercio queda en revisión y no se puede cerrar desde la ventana. Quien recibe ya puede tener el objeto y quien entrega todavía figurar con él. Esos dos personajes no pueden volver a comerciar y solo el GM puede mover sus tokens.
- **Cuándo:** si el intercambio se interrumpe mientras se entrega un objeto completo.
- **Cómo prevenirlo:** no recargar ni desconectar al GM principal hasta que el comercio termine.
- **Qué hace el GM:** exportar el informe desde «Comercios en revisión», mover esos tokens cuando haga falta y pedir ayuda con ese informe. No editar a mano los datos del comercio. Reponer un objeto a mano no lo cierra.

### Comercio retenido antes de empezar
- **Qué puede pasar:** el comercio queda sin acciones disponibles. **No se movió ningún objeto**, pero siguen reservados, con las mismas restricciones del caso anterior.
- **Cuándo:** si el GM principal se corta o recarga justo entre la confirmación y el comienzo del intercambio.
- **Cómo prevenirlo:** igual que el anterior.
- **Qué hace el GM:** exportar el informe y no liberar las reservas a mano.

### Volver a confirmar un comercio retenido
- **Qué puede pasar:** el sistema lo rechaza, que es lo correcto. No cambian objetos ni monedas, pero cada intento agrega un pequeño registro interno y actualiza la hora.
- **Cuándo:** si un jugador insiste en confirmar un comercio que ya está en revisión.
- **Cómo prevenirlo:** no insistir.
- **Qué hace el GM:** revisar el comercio en la ventana y avisar a los jugadores.

### Dos combates activos al mismo tiempo
- **Qué puede pasar:** mientras el GM principal mira otro combate:
  - se puede responder con una habilidad que estaba en enfriamiento, y ese uso queda anotado en el otro combate;
  - si quien responde también tiene el turno en ese otro combate, su contraataque puede abrir allí un ataque nuevo, con su costo, y la oposición original sigue esperando.
- **Cuándo:** solo con dos combates iniciados y el GM principal fuera del combate de la oposición.
- **Cómo prevenirlo:** volver al combate de la oposición **antes** de que el defensor responda. Si podés, llevá un solo combate activo.
- **Qué hace el GM:** controlar el enfriamiento a mano. Si se abrió un ataque por error, resolverlo con una respuesta en ese combate y cancelar el daño si aparece. Después, corregir el MP si corresponde y volver al primer combate para que respondan allí.
- Además, para **iniciar** un ataque el GM principal tiene que tener activo ese combate. Si no, se rechaza antes de cobrar.

### Oposición que ya estaba trabada antes de actualizar
- **Qué puede pasar:** sigue trabada; la actualización no la repara.
- **Cuándo:** si quedó en revisión en una versión anterior.
- **Cómo prevenirlo:** cerrar las oposiciones pendientes antes de actualizar.
- **Qué hace el GM:** usar **CANCELAR OPOSICIÓN** en la tarjeta. Si antes pide confirmar un cobro, revisar el MP del personaje y elegir lo que corresponda. El MP no se devuelve solo.

### Oposición que solo espera una respuesta
- **Qué puede pasar:** no hay un botón para cancelarla. CANCELAR OPOSICIÓN aparece cuando la respuesta se interrumpió y quedó en revisión.
- **Cuándo:** si alguien atacó por error y el defensor todavía no respondió.
- **Cómo prevenirlo:** revisar la habilidad y el objetivo antes de atacar.
- **Qué hace el GM:** pedir una respuesta para cerrarla y, si queda un daño disponible, usar **CANCELAR DAÑO**.

### Corte de conexión del GM principal
- **Qué puede pasar:** las acciones que necesitan un GM quedan esperando. Si se le corta internet sin cerrar Foundry, el reemplazo por otro GM puede tardar: en una prueba no había ocurrido a los 47 segundos.
- **Cuándo:** cortes de red del GM principal, o partidas sin GM conectado.
- **Cómo prevenirlo:** que el GM principal tenga la conexión más estable.
- **Qué hace el GM:** esperar la reconexión y no repetir la acción hasta ver cómo quedó.

### Cambio de GM justo al cerrar un turno
- **Qué puede pasar:** el turno no avanza solo o una tarjeta muestra un estado viejo. No se pierden ni se duplican datos.
- **Cuándo:** si el GM principal cambia en ese instante.
- **Cómo prevenirlo:** no recargar durante el cierre del turno.
- **Qué hace el GM:** usar «Siguiente turno» en el rastreador de combate.

### Panel de combate del GM con varios participantes
- **Qué puede pasar:** con el panel abierto, la lista de turnos puede quedar tapada y no se llega a los controles de abajo.
- **Cuándo:** se vio con cuatro participantes.
- **Cómo prevenirlo y qué hacer:** cerrar el panel. Por defecto ya empieza cerrado.

### Límites del HUD
- **Tamaño:** no hay un control para agrandarlo o achicarlo. Solo se ajusta a ventanas chicas.
- **Clics muy rápidos** (unos seis por segundo): alguno puede perderse. Esperá a ver el resultado antes de repetir.
- **Escape** también abre el menú de Foundry. Se cierra con otra pulsación.
- **Al responder**, el HUD no anticipa si la oposición admite cada uso de la habilidad. Si no lo admite, el juego lo rechaza al intentarlo.

Si algo no se ve bien en el HUD, la ficha sigue ofreciendo las mismas acciones.

### Límites de las ventanas de comercio
- **Qué puede pasar:** el monitor y el historial pueden mostrar botones vacíos en la barra de título, y el historial se ve apretado.
- **Cuándo:** al abrir esas ventanas. Es solo visual.
- **Cómo prevenirlo:** no se puede evitar en esta versión.
- **Qué hace el GM:** usar la ventana normalmente; el comercio no se ve afectado.

### Ventana de comercio cerrada antes de terminar
- **Qué puede pasar:** si uno de los dos jugadores cierra su ventana, el botón de comercio de la ficha no la vuelve a abrir: intenta un comercio nuevo y avisa que uno de los personajes ya está en un comercio activo.
- **Cuándo:** al cerrar la ventana con el comercio todavía abierto. Recargar la página tampoco la recupera: si el intercambio todavía no empezó a ejecutarse, el comercio se cancela al desconectarse.
- **Cómo prevenirlo:** dejar la ventana abierta hasta terminar o cancelar el comercio.
- **Qué hace el GM:** pedirle al otro jugador que acepte la solicitud o, si ya la aceptó, que cambie algo de su oferta: la ventana vuelve a aparecer. También se puede cancelar y empezar de nuevo: lo hace el otro jugador desde su ventana o el GM desde «Supervisión de Comercio».

### Despertares y modalidades sin controles propios
- **Qué puede pasar:** la ficha puede mostrar una pasiva de Despertar como «Asignada» aunque no esté activa. La Forja no permite crear ni editar modalidades. Una modalidad propia que no use oposición puede rechazarse antes de tirar.
- **Cuándo:** con elecciones hechas en versiones anteriores o habilidades con modalidades personalizadas.
- **Cómo prevenirlo:** no dar por activa una pasiva de Despertar hasta comprobar su efecto en una tirada.
- **Qué hace el GM:** aplicar ese efecto a mano por ahora.

### Detalles de la Forja y la ficha
- Si le quitás todos los usos a una habilidad de ataque, la Forja sigue mostrando Ataque.
- Una habilidad no se puede arrastrar con el mouse de una ficha a otra. Usá la lista de objetos o un compendio.
- Un cliente modificado puede perder MP propio al iniciar una acción del Orbe con una ranura no válida. No ocurre con el uso normal ni afecta a otros personajes.

### Partes con verificación parcial
Funcionan en las pruebas hechas, pero no se probaron en todas las situaciones:
- las animaciones de **Dice So Nice** vistas a la vez por varios usuarios durante una cadena de críticos;
- **soltar objetos al suelo**, que ya existía en la 1.4.3;
- responder **desde el HUD** con dos combates activos;
- el cambio de GM principal mientras hay dos combates activos.

Si notás algo raro en alguna de ellas, el GM debería mirar el resultado en la ficha antes de repetir la acción.

## 15. Recomendaciones

**Para el GM**

- Hacé un respaldo antes de actualizar y con regularidad.
- No recargues durante un comercio, una oposición o un daño sin resolver.
- Llevá un solo combate activo cuando sea posible.
- Ante un aviso de revisión, leé la tarjeta antes de decidir y verificá vida, MP y objetos. No edites a mano los registros internos.
- Probá primero en una copia del mundo si usás muchos módulos.
- Revisá en la Forja una o dos habilidades importantes para conocer el editor.

**Para jugadores**

- Armá tu HUD antes de la partida: engranaje, arrastrar y listo.
- Si una acción tarda, esperá el resultado antes de volver a tocar el botón.
- Si se te cierra la página, volvé a entrar: el derecho a lanzar daño se conserva.
- Si tu personaje quedó en un comercio retenido, avisale al GM y no vuelvas a confirmarlo.

---

**Al informar un problema**, contá qué estabas haciendo, cuántos GM y combates había, la versión de Foundry y los módulos activos. Si es un comercio, sumá el informe exportado, después de comprobar que no tenga datos que no quieras compartir.
