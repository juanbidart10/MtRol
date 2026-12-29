# Brief — DIR-TOKENS-01 · Tokens direccionales estáticos

RIESGO: MEDIO (capa visual + un flag de Token) · OWNER: MASTER · RAMA: `claude/project-thread-w32gto` · BASE: `develop@2a2f625` (v1.4.8)
REVISIÓN PREVENTIVA CODEX: no aplica (sin autoridad, transacciones ni recovery nuevos)

OBJETIVO: que un token configurado muestre una de cuatro imágenes según hacia dónde se mueve y conserve la última al detenerse.

ALCANCE: `scripts/tokens/` (nuevo), una línea de registro en `scripts/core/hooks.js`, textos en `lang/`, `assets/tokens/lerathiel/`. Excluido: animaciones, transiciones, rotación, motor de movimiento, combate, HUD, comercio, Ground, `system.json`.

## Contrato
| Dato (Token o prototipo) | Significado |
| --- | --- |
| `flags.mtrol.directional.enabled` | opción «Token direccional» |
| `flags.mtrol.directional.views.{front,back,left,right}` | rutas de las cuatro imágenes |
| `flags.mtrol.directionalFacing` | última orientación; sin valor o inválido = `front` |

- Sólo está activo con la opción marcada **y** las cuatro rutas. En cualquier otro caso la capa no carga, no escribe y no toca la malla.
- **Persistencia:** `preMoveToken` calcula la orientación con el recorrido aprobado y `preUpdateToken` (prioridad 900, después de carga 10, comercio 15 y turno 20) la agrega a la misma actualización del movimiento. Escribe quien mueve, con su permiso. No hay segunda escritura, comando nuevo ni update propio. Movimiento rechazado = orientación sin cambios.
- **Render:** sólo `token.mesh.texture`. No cambian `texture.src`, `token.texture`, `actor.img`, x/y, tamaño, rotación ni visión. `drawToken` aplica la vista en el mismo ciclo del redibujado, antes de que la malla vuelva a ser visible.
- **Recorrido:** `moveToken` lee los tramos de `Token#animationContexts` (accesor público) y cambia la vista cuando resuelve la promesa del tramo anterior. Sin temporizadores ni hooks por cuadro. Al terminar se aplica siempre la orientación guardada.
- **Carreras:** cada paso lleva número de secuencia y cada carga la firma de su configuración: ni una promesa ni una textura vieja pisan a una nueva.
- **Textura faltante:** queda la última válida o la convencional, con un aviso por ruta.

- **Cargar carpeta** (pedido de Juan, R2): abre el selector de carpetas de Foundry y completa los cuatro campos con las imágenes llamadas `front`, `back`, `left` y `right` (cualquier formato de imagen, sin distinguir mayúsculas; no busca en subcarpetas). Marca la opción y no guarda: guarda el formulario. Si falta una vista o hay dos imágenes para la misma, avisa y no cambia ningún campo, para no mezclar personajes. Sin permiso `FILES_BROWSE` el botón no aparece, igual que el de Foundry. La raíz de un origen no se puede elegir (límite de Foundry).

## Política de orientación
1. Un tramo va entre dos puntos no intermedios (igual que la rotación automática de Foundry). Decide el último tramo con desplazamiento en el plano.
2. Diagonal: eje dominante. En empate (≤ 2 px) se conserva el eje previo y el sentido lo da el movimiento.
3. Conservan la orientación: acciones de teletransporte (`blink`, `displace`: teletransporte, pegar, editar X/Y), cambios sólo de elevación, rollback de movimiento y reversión por comercio.
4. Deshacer (Ctrl+Z) no calcula una orientación nueva: Foundry restaura los datos previos de esa actualización, posición y orientación juntas.

Los puntos 2 a 4 siguen la propuesta de MASTER.md; se informan a Juan en el hilo; se cambian en `directional-facing.js`.

## Lerathiel: alineación
Sólo se agregó espacio transparente alrededor de cada original (1024 × 1536); los píxeles originales están intactos y se recuperan recortando 1024 × 1536 desde el desplazamiento. El lienzo cuadrado evita deformaciones con cualquier ajuste de imagen de Foundry. Lienzos distintos dan la misma altura de cabeza a suela (89 % de la casilla) y los pies en el mismo punto.

| Vista | Lienzo | Desplazamiento (x, y) | SHA-256 del original |
| --- | --- | --- | --- |
| front | 1536² | 253, 0 | `f81578a14c377c3d434bdf9b4d6b3d57b78cce37aee876313f42b29e7c12b247` |
| back | 1598² | 319, 26 | `3091afb11d24acc62c8414ec76d2c794bd43dc6ff1539af6a59328515b89cc9c` |
| left | 1592² | 370, 18 | `0b5c497ef3bde6174606ce99c746686b7d11344491fa74b295fba7f904c08e2e` |
| right | 1654² | 257, 50 | `f5312730a6fb983b990ed0f7c6bbd7cab3cf8637853b3fd78ff560e37f26d924` |

Para otro personaje: cuatro PNG con la misma altura del cuerpo respecto del lienzo y los pies en el mismo punto.

## Riesgos y límites
- Rotación automática de Foundry: gira la imagen si «Bloquear rotación» está apagado. Al activar la opción se marca en el mismo formulario; quien la desmarque o active el flag por API vuelve al comportamiento de Foundry.
- Módulos de vista 3D usan `texture.src`: siguen mostrando la imagen convencional.
- La vista previa de la ventana de configuración muestra el cambio recién al guardar.
- Una actualización con `noHook: true` no recalcula la orientación.

TESTS: `tests/directional-tokens.test.mjs` (dirección, configuración, persistencia, render, carreras, textura faltante, formulario, fronteras estáticas) + runtime Foundry con 2 GM y 2 jugadores.
