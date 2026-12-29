# MtRol v1.4.9 — Tokens direccionales y caminata animada

Sistema MtRol para **Foundry VTT v14**. Los tokens pueden mirar hacia donde se mueven y caminar cuadro por cuadro. Es **opcional por token**: los que no lo activen se ven y se mueven igual que antes. **No cambia reglas, movimiento, combate ni costos, y no migra ni modifica actores, objetos ni mundos.**

> Antes de actualizar, hacé una copia de respaldo de tus mundos.

## Lo nuevo
- **Token direccional.** El token muestra una de cuatro imágenes (frente, espalda, izquierda o derecha) según hacia dónde se mueve y conserva la última al detenerse. La ven igual todos los jugadores y se mantiene al recargar.
- **Animar al caminar.** Además puede reproducir una caminata mientras se desplaza y volver a su vista de reposo al detenerse. Los pasos acompañan la velocidad del token.
- **Cargar carpeta.** Un botón completa todas las imágenes de una vez si siguen estos nombres: `front`, `back`, `left`, `right` y, para la caminata, `walk-front-01`, `walk-front-02`…, igual en las cuatro direcciones.
- **Lerathiel incluido** como primer ejemplo, con sus cuatro vistas y su caminata.

Sirve para cualquier personaje, NPC o criatura.

## Cómo activarlo
1. Abrí la configuración del token, o la del prototipo para que valga en los tokens nuevos, y andá a la pestaña **Apariencia**.
2. En **Token direccional**, tocá **Cargar carpeta** y elegí la carpeta de imágenes. La de Lerathiel es `systems/mtrol/assets/tokens/lerathiel`. También podés elegir las imágenes una por una.
3. Marcá o desmarcá **Animar al caminar** y guardá.

## Para tener en cuenta
- Hacen falta las cuatro vistas. Si falta alguna, el token usa su imagen convencional.
- En diagonal manda el eje de mayor recorrido. Un teletransporte o un cambio de elevación no gira al token ni lo anima. Deshacer un movimiento recupera también la orientación anterior.
- Al activar la opción se marca «Bloquear rotación». Si la desmarcás, Foundry puede girar la imagen.
- Mientras tenés abierta la configuración de un token, no ves su movimiento animado. Es de Foundry y pasa con cualquier token.
- Los cuadros de la caminata de Lerathiel son una primera versión: se ven algo más claros y con bordes más duros que las vistas de reposo.
- Siguen vigentes las indicaciones de la [1.4.8](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.8) y la [1.4.6](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.6), y las [limitaciones conocidas de la 1.4.5](https://github.com/juanbidart10/MtRol/releases/tag/v1.4.5), salvo la del tamaño del HUD, resuelta en la 1.4.6.

## Actualizar
1. Terminá los comercios, las oposiciones y los daños pendientes.
2. Cerrá el mundo y hacé una copia de respaldo.
3. Actualizá el sistema desde Foundry y reinicialo.
4. Pedí a todos que recarguen la página.

Requiere Foundry VTT v14. La descarga pesa cerca de 300 MB.
