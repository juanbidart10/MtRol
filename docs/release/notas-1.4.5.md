# MtRol 1.4.5 — Notas de versión (BORRADOR, no publicado)

Versión pública anterior: 1.4.3 (`main` 49fc8a9). Versión del paquete propuesto: 1.4.5 (`system.json` de este PR; GO de Dirección del 2026-12-26 para el cambio de versión, no para publicar). Base funcional: develop `c8c924b` (código de juego; incluye #61, #62 y #63). El SHA de distribución todavía no existe: será el commit del que se construya `mtrol.zip`, después de integrar este PR y los que Dirección apruebe. Publicar (main, tag, release) necesita un GO aparte de Juan o Bauti.

## Novedades
- **HUD Astrolabio**: barra flotante con las acciones del personaje.
  - 3 bancos × 10 ranuras, con nombres editables.
  - Atajos 1–0, Alt+1/2/3, [ ] y Alt+H, reasignables y desactivados mientras se escribe.
  - Familias visuales carmesí, violeta y esmeralda.
  - Barras de vida y maná, disponibilidad y enfriamiento.
  - Tooltip calculado por el motor nativo, sin fórmulas paralelas.
  - Posición, escala y bloqueo guardados por usuario y personaje.
- **Dharma desde el HUD**: se arma desde la barra y usa el selector nativo.
  - Si el intento deja de ser válido (cambió el personaje, el usuario o el saldo), se cancela con aviso. Nunca tira sin el Dharma pedido.
  - Escape, con el foco en el HUD, limpia una cancelación.
- **Forja de Habilidades**: el editor único reemplaza al anterior y tiene un solo botón de guardado.
  - Daño en contraataque editable en las habilidades ofensivas.
  - Dados de atributo con críticos y pifias.
  - Una pasiva y un despertar.
- **Usos de una habilidad**: las habilidades por uso piden el uso (ataque, contraataque, defensa, esquiva o movimiento) desde la ficha antes de cobrar o tirar; el HUD muestra los usos y el daño en contraataque.
- **Comercios en revisión** (solo el GM): una ventana para diagnosticar y recuperar comercios retenidos, con informe exportable. Nunca cierra ni libera sin evidencia.
- **Cadenas críticas**: cada dado extra se tira de verdad 2 s después del crítico, con una tarjeta y una animación por dado.

## Correcciones
- LANZAR DAÑO ya no desaparece al recargar después de ganar la oposición.
- Al arrastrar una habilidad a una ficha se copian todos sus datos: fórmula, daño, categoría y nivel. Se rechaza una competencia de catálogo duplicada.
- El turno ya no se reinicia ni deja de avanzar después de mirar o activar otro combate.
- Cuando el GM principal cambia, un GM que quedó obsoleto ya no puede sobrescribir el registro de un comercio.
- La hoja ya no pierde el Dharma preparado cuando se redibuja durante una tirada. Si el saldo ya no alcanza, tira sin Dharma y lo avisa.
- Responder con una habilidad de modalidades ya no deja la oposición bloqueada para el GM: la respuesta válida cobra su costo una sola vez y cancelar no cobra.
- Los clics en las ranuras del HUD ya no se pierden por el brillo de los botones.
- Drag & drop en la hoja: no se equipa dos veces con un doble drop, no se equipan objetos reservados y se rechazan los drops ilegibles.
- Movimiento en combate: una sola operación por movimiento, con el costo validado sobre la posición guardada.
- Las escrituras de equipamiento, daño y recuperación pasan por el GM principal, con recuperación automática al cambiar de GM.
- Daño y maná: una operación interrumpida por un timeout o una reconexión se reconcilia con su identidad estable en lugar de aplicarse dos veces; si el resultado no se puede confirmar, queda para revisión del GM.
- LANZAR DAÑO se retira de una tarjeta ya mostrada cuando el daño deja de estar disponible (#65).
- Responder con una habilidad del Orbe sin un slot válido se rechaza antes de cobrar o tirar (#66).
- Cancelar un daño o una oposición, o renunciar a la Esquiva, pasa el turno del combate al que pertenece la acción aunque el GM principal mire otro, una sola vez; si la cancelación falla no se informa como hecha ni se escriben recibos en otro combate (#67).
- Defenderse mientras el GM principal mira otro combate ya no cobra el MP y deja la oposición trabada en revisión (#69).
- El panel de combate del GM empieza cerrado y conserva abierto o cerrado entre turnos y rondas, por combate; al recargar vuelve cerrado (#68).

## Límites conocidos
- **TRADE-LIM-01**: si un comercio queda en revisión con la entrega de un objeto completo sin terminar, no se puede cerrar desde la ventana de comercios en revisión.
  - Los objetos pueden quedar a medio entregar: el destino ya los recibió y el origen todavía no los descontó.
  - Esos dos personajes no pueden volver a comerciar.
  - Sus tokens solo los puede mover el GM.
- **TRADE-LIM-02**: si el GM principal se corta o recarga justo entre reservar e iniciar un comercio, la sesión queda retenida.
  - No se movió ningún objeto.
  - Queda sin acción disponible, porque cerrarla liberaría reservas sin evidencia.
- **Reconfirmar un comercio retenido** se rechaza correctamente: no cambian objetos, reservas ni el estado del comercio. Sólo se actualizan fechas y registros internos (unos 3 KB por intento).
- **Qué hacer**: exportar el informe desde «Comercios en revisión» y seguir el protocolo de contingencia. No editar receipts, reservas ni sesiones. En estos dos casos (TRADE-LIM-01/02), reponer un objeto a mano no cierra el comercio.
- **Cómo evitarlos**: no recargar ni desconectar al GM principal mientras se completa un comercio.
- Si le quitás todos los usos a una habilidad, la Forja muestra el que corresponde a su tipo: una de ataque conserva Ataque. Las de Utilidad piden elegir al menos uno.
- Algunas ventanas de comercio muestran botones vacíos en la barra de título y un historial apretado; no afecta el funcionamiento.
- Escape en el HUD también abre el menú de Foundry, porque el HUD no le quita la tecla.
- Con clics muy rápidos en el HUD (unos 6 por segundo) puede perderse alguna activación.
- **Dos combates activos**: si el GM principal pasa a otro combate, conviene que vuelva al de la oposición antes de que el defensor responda. Mientras mira el otro:
  - una habilidad en enfriamiento se puede usar para responder, y ese uso queda anotado en el combate que mira el GM;
  - si el defensor también está en turno en ese otro combate, un contraataque puede abrir allí un ataque nuevo, con su costo de MP y su acción, y la oposición original sigue esperando.
  Quedan para una próxima versión (decisión de Dirección del 26/12: en la 1.4.5 se corrige sólo la defensa trabada).
- Dice So Nice: el render simultáneo en cadenas críticas no está certificado visualmente. El funcionamiento sí está verificado.
- Soltar un objeto al suelo (ya en 1.4.3): certificación parcial.

## Paquete
- `mtrol.zip` se arma desde un commit fijado y se verifica contra un inventario. No incluye documentación, pruebas, herramientas de QA ni recursos de diseño.

## Fuera de esta versión
- Pickup nuevo, stacks, interacción de atributos con el entorno y reposición en el suelo (1.5.0).
- LEDGER-AUTH-01 (#24) y ST-H1 (#21).
- 1.4.6, renovación de interfaz: HUD reajustable entre 50 % y 130 % con control en la configuración, vista previa y persistencia; rediseño de la interfaz interna; traducción integral al español; unificación visual; interfaces del GM más simples.
