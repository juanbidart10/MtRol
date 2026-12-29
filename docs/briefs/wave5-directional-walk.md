# Brief — DIR-TOKENS-ANIM-01 · Caminata por fotogramas

RIESGO: MEDIO (capa visual; sin flags de estado nuevos) · OWNER: MASTER · RAMA: `claude/project-thread-xyc64z` · BASE: PR #89 `59d239f` (DIR-TOKENS-01, sin integrar)
REVISIÓN PREVENTIVA CODEX: no aplica (sin autoridad, transacciones ni recovery nuevos)

OBJETIVO: que un token direccional reproduzca una secuencia de fotogramas mientras se desplaza y vuelva a su vista de reposo al detenerse. Extiende `scripts/tokens/`; no crea un segundo motor.

EXCLUIDO: motor de movimiento, combate, colisiones, visión, permisos, HUD, comercio, Ground, `actor.img`, `system.json`.

## Contrato
Los tres modos salen de dos casillas. Un token configurado con el PR #89 sigue en modo estático sin migración.

| Modo | `directional.enabled` | `directional.animated` |
| --- | --- | --- |
| Desactivado | no | — |
| Estático | sí | no |
| Animado | sí | sí |

| Dato en `flags.mtrol.directional` | Significado |
| --- | --- |
| `walk.{front,back,left,right}` | ruta del **primer** cuadro; los demás siguen su numeración y conservan los ceros |
| `frames` | cuadros por dirección, 2 a 24 (6) |
| `frameMs` | duración de un cuadro a la velocidad normal de Foundry, 40 a 1000 (150) |

- **Nada nuevo se persiste ni se transmite al caminar:** la única escritura sigue siendo la orientación, dentro de la actualización del movimiento (PR #89).
- **Cadencia por distancia:** un cuadro cada `frameMs × CONFIG.Token.movement.defaultSpeed × casilla` recorrida (0,9 casillas por defecto). A media velocidad los pasos van a la mitad; quieto no avanza. Como máximo un cuadro por refresco.
- **Fase continua:** se conserva en los giros y entre movimientos seguidos, para que los pasos de una casilla alternen los pies. No se guarda.
- **Cuándo camina:** sólo en tramos animados por Foundry, con desplazamiento en el plano y acción que no sea teletransporte. Cualquier otra acción (nadar, trepar, volar) usa la misma secuencia.
- **Ticker:** un único callback en `canvas.app.ticker` para todos los tokens, entre la animación de Foundry y sus render flags. Se agrega con el primer token que camina y se quita con el último, en `destroyToken` (borrado, cambio de escena) o al desactivar.
- **Recursos:** se precargan con `foundry.canvas.loadTexture` (caché común de Foundry). Una dirección se anima sólo con todos sus cuadros. Si falta uno o todavía carga, se mueve con su vista estática; si falta la vista de reposo, vuelve a la última válida. Un aviso por ruta.
- **Cargar carpeta:** además de las cuatro vistas reconoce `walk-<vista>-<número>`. Una caminata incompleta no carga nada; una carpeta sin caminata limpia la anterior, para no mezclar personajes.

## Políticas (las de DIR-TOKENS-01, sin cambios)
Diagonal: eje dominante; empate, eje previo. Teletransporte, sólo elevación, sin animación, deshacer y reversiones de MTROL: sin caminata.

## Piloto: Lerathiel
El ZIP recibido llegó cortado: faltaban `walk-front-02` y `walk-front-04`. Se recuperaron de `front/preview.gif`. Los otros 22 PNG son idénticos píxel a píxel (en lo visible) a su cuadro del GIF, por eso la recuperación no pierde nada respecto del material entregado.

Sólo se agregó margen transparente alrededor de cada cuadro de 440 × 440; paleta y píxeles visibles intactos (comprobado al generarlos). La proporción del cuerpo difiere del reposo (torso algo menor, piernas más largas de frente y de espalda): el lienzo reparte esa diferencia entre altura y torso.

| Vista | Lienzo | Desplazamiento (x, y) |
| --- | --- | --- |
| front | 458² | 12, 10 |
| back | 462² | 18, 18 |
| left | 454² | 14, 14 |
| right | 474² | 0, 23 |

24 PNG = 1,0 MB. En WebP sin pérdida serían 0,8 MB: no justifica otro formato. Sin atlas: son 24 texturas compartidas por todos los tokens del personaje (~21 MB en GPU).

Los cuadros son una prueba de concepto con paleta y transparencia de GIF (bordes sin suavizado), no masters HD. El MP4, el mapa y los GIF de demo no se incluyen.

## Riesgos y límites
- Las cuatro direcciones comparten cantidad de cuadros y velocidad.
- Quien configure por API rutas sin número al final queda en modo estático, con aviso.
- Los límites del PR #89 siguen vigentes.

TESTS: `tests/directional-walk.test.mjs` + `tools/qa/dir-tokens-anim/run.mjs` (Foundry real, 2 GM y 2 jugadores, y rendimiento).
