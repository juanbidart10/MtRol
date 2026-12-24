# Astrolabio · Contrato visual y funcional

## Qué se aprobó

La referencia visual es el HUD dentro del HTML. Conservar silueta, materiales, posiciones, escala relativa, pestañas y comportamiento de personalización. Si difieren ejemplos históricos, prevalece el HTML entregado. Las nueve capturas se tomaron en Chromium, viewport 1440 × 850, escala 1, recorte del HUD en coordenadas enteras. El mapa detrás de los huecos pertenece a la escena. No comparar su color como parte del HUD.

El escenario, barra superior, pie de instrucciones, mensajes de prueba, selector de personajes, avance manual de turnos, controles artificiales de HP/MP, bloqueo simulado, fichas, atajos de prueba de estado, costes y cooldowns de ejemplo no forman parte del runtime. No empaquetar el HTML, las capturas ni sus datos simulados como interfaz del sistema. El catálogo y los retratos de ejemplo solo sirven para reproducir la prueba visual.

## Montaje

Usar un contenedor flotante de 1280 × 400 unidades CSS. geometria.json contiene sus hijos directos en orden de pintura, medidos en el tema violeta. x e y parten de la esquina superior izquierda. Las geometrías se comparten entre familias. Aplicar una transformación uniforme al contenedor con origen superior izquierdo. Conservar relación de aspecto, zonas de clic y transparencia. Aislar estilos de Foundry, incluidos bordes de imágenes, alturas de botones y tipografía. El mapa debe seguir recibiendo eventos fuera de los controles y superficies de arrastre.

| Capa | Posición y tamaño en unidades base |
|---|---|
| Conectores | x 160 y 800, altura de inicio 228, 320 × 80 |
| Laterales | x 0 y 740, altura de inicio 85, 540 × 180 |
| Retrato | 550,82 · 180 × 180 · recorte circular centrado |
| Astrolabio y SVG de recursos | 480,0 · 320 × 320 |
| Medallón | 612,17 · 57 × 57 |
| Valores HP y MP | x 544 y 656, altura 256, 80 × 24 |
| Ajustes y ojo | x 1180, alturas 143 y 187, 38 × 38 con iconos de 26 |
| Soporte | 320,289 · 640 × 102 |
| Pestañas | x 345, 529, 755 · y 301 · anchos 184, 226, 180 · alto 50 |
| Gema | 622,257 · 36 × 68 |
| Acciones | y 151 · cuadrados de 80 · x 119,197,275,353,431 y 770,848,926,1004,1082 |

Reutilizar los WebP y SVG con transparencia. Familia de clase física/guerrera en carmesí con rubí, mágica en violeta con amatista, híbrida en esmeralda con esmeralda. Resolver con datos canónicos del personaje. No deducir la familia del dominio de una acción puntual. Documentar el tratamiento de personajes sin familia. Cargar el tema activo y los recursos comunes. Conservar la gema debajo del retrato, sobre el soporte y detrás del espacio de texto. Tipografía Georgia con alternativa serif. Pestañas de 21 px, recursos de 16 px y atajos en negrita de 15 px. Usar estilos del HTML para bordes y estado activo.

Por botón, recortar la imagen con el polígono de .action, añadir máscara de estado, marco y placa centrada a y −10. Texto generado desde la asignación. Mostrar + solo en espacios vacíos. Mantener libre el arte disponible según la maqueta final. Candado y contador son estados superpuestos. El contador refleja el dato real. En enfriamiento.svg, ajustar el desplazamiento del arco de longitud 138,23 según la fracción pendiente si existe duración total. No fijar el ejemplo de dos turnos. Para barras, aplicar al rectángulo de recorte la traslación vertical 306 × (1 − fracción) en el viewBox de 640. Limitar fracción a [0,1] y contemplar máximo cero. Insertar los SVG dinámicos con identificadores únicos y actualizar sus referencias internas. Una imagen externa no hereda las variables CSS del contenedor. No interpolar texto de usuarios como HTML.

## Interacción y datos

- Usar el personaje controlado según la resolución existente y verificar permisos. Ante selección ambigua impedir ejecución sobre un actor incorrecto. Actualizar retrato, tema y referencias al cambiar de personaje o escena.
- Tres páginas de diez espacios. Solo la activa responde. Atajos compartidos entre páginas del mismo perfil. Equipar desde la ficha o selector contextual, intercambiar al arrastrar y desequipar sin borrar ni transferir documentos. Guardar referencias estables, nunca una copia de las fórmulas. Resolver referencias obsoletas con aviso y opción de limpiar.
- Preferencias individuales por usuario y personaje en el mecanismo persistente de Foundry que corresponda. Conservar asignaciones, posición normalizada, escala, bloqueo y visibilidad. Evitar escrituras en cada movimiento. Ajustar a la zona disponible al redimensionar. Mantener acceso para volver a mostrar o centrar el HUD aunque esté oculto. El candado de posición está en ajustes.
- Perfiles Q–P, 1–0, F1–F10 y personalización. Detectar duplicados y conflictos. Respetar atajos reservados y el foco en chat, formularios, diálogos, edición de texto y captura de teclas. Ignorar repeticiones y eventos ya consumidos. Con el HUD oculto, desactivar sus teclas como en la maqueta. Registrar y limpiar listeners una sola vez.
- Clic y teclado delegan al mismo flujo de la ficha. Revalidar antes de ejecutar. Conservar selección de objetivo, confirmaciones, turnos, oposición, dominios, requisitos, críticos encadenados, pifias, Dice So Nice, recursos, cooldowns, permisos y recuperación vigentes. Un ataque mágico no admite contraataque físico incompatible. Las competencias deben seguir disponibles fuera de combate cuando las reglas lo permitan. No introducir automatismos de ataque, costes, sockets ni tiradas paralelas en la capa visual.
- Refrescar al cambiar el actor, objetos, efectos, combate y datos autorizados. Evitar doble gasto por clic y tecla simultáneos. El HUD no modifica HP/MP directamente. Al desactivarlo, la ficha y los controles normales deben seguir funcionando.

## Matriz de QA para la entrega

| Prueba | Resultado esperado |
|---|---|
| Nueve vistas a escala base | Comparar captura y medidas con referencia. Mismos controles y posiciones. Separar diferencias de retrato, contenido y escena. Documentar desvíos. |
| 1366 × 768, 1920 × 1080 y ventana reducida | Probar escala 50, 100 y 130 % limitada al espacio disponible. Verificar sidebar, chat, hotbar y recuperación tras cambio de tamaño. |
| Recursos | 0, mitad, máximo y máximo ausente. Sin desborde. Verificar HP y MP independientes, incluido cambio remoto. |
| Personalización | Cambiar página, equipar, intercambiar, vaciar, recargar, alternar dos actores del mismo usuario y dos usuarios del mismo actor. Sin cruces de perfiles. |
| Foco y eventos | Chat, teclado sostenido, edición de formulario, doble entrada, HUD oculto, reabrir, cambio de escena y tecla reservada. Cero ejecuciones involuntarias. |
| Paridad con ficha | Con mismos datos y resultados controlados comparar acción física, mágica, híbrida, competencia fuera de combate y uso de objeto por ficha, clic y tecla. Mismas validaciones, gasto, tirada y mensajes. |
| Oposición y fallos | Contraataque incompatible, falta de MP, cooldown, permiso revocado, objeto eliminado, cancelación, crítico y pifia. Ningún gasto o mensaje duplicado. |
| Multicliente | GM, propietario y observador. Confirmar autoridad y sincronización, recarga y reconexión. Verificar limpieza al desactivar. |

Registrar PASS, FAIL o BLOCKED con versión, SHA y evidencia para cada caso. Reversión propuesta mediante desactivación del HUD y restauración del cambio aislado sin alterar los documentos de juego. La aprobación visual de la maqueta no equivale a certificación en Foundry.
