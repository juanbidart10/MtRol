# MTROL Development Preview

Instancia local de Foundry VTT 14 para ver los avances de v1.4.5. No es un release y esta rama no se integra a `develop` ni a `main`.

## Iniciar
Doble clic en `tools\preview\Start-MTROL-Preview.cmd`, o:

```
powershell -ExecutionPolicy Bypass -File C:\FoundryRuntime\MtRolPreview\repo\tools\preview\Start-MTROL-Preview.ps1
```

- URL: `http://localhost:30002`. Entrar como **Gamemaster**, sin clave.
- Datos: `C:\FoundryRuntime\MtRolPreview\data`. Mundo: `mtrol-dev-preview`.
- Apagar: Ctrl+C en la ventana de Foundry.
- Empezar de cero: apagar y borrar `data\Data\worlds\mtrol-dev-preview`. El próximo arranque lo recrea.

El cartel naranja muestra el commit en uso y abre la hoja, la Forja y el HUD.

La Preview sólo acepta conexiones de esta PC (`localhost-only.cjs`), porque el Gamemaster no tiene clave.

## Paquetes incluidos (base `develop` 17d0f18)

| Paquete | Commit | PR |
| --- | --- | --- |
| E3 parcial, parser y traza de dados | `d306290` | #34 |
| V1, pantalla de la Forja | `03a64d5` | #36 |
| V1b, servicio de guardado | `be0ba9a` | #35 |
| E4a, cupos de Despertar | `3093820` | #33 |
| HUD Astrolabio Fase 2 | `5b05bda` | #29 |
| D12/AST-08, empaquetado | `58629f8` | #31 |

## Límites
- La Forja se abre desde el script del mundo (`world/dev-preview.mjs`), no desde el sistema. Es interactiva, pero **no guarda**: la conexión real es V2, que sigue bloqueada.
- E3 y V1b todavía no tienen consumidores en el juego.
- `system.json` sigue declarando 1.4.3. La copia instalada cambia sólo el título y quita las URLs de actualización.

## Actualizar

**1. Sumar un paquete aprobado a la rama** (lo hace Claude):

```
git switch preview/v1.4.5
git diff --stat origin/develop...<SHA>     # revisar que no arrastre commits bloqueados
git merge --no-ff <SHA>                    # nunca rebase ni cherry-pick: conserva el SHA auditado
npm test
```

Agregar la fila en la tabla de arriba y hacer push. Si hay conflictos, `git merge --abort`, informar y seguir con el resto.

**2. Traerlo a la PC:** apagar la Preview y ejecutar `Start-MTROL-Preview.cmd -Update`. El mundo y las pruebas se conservan.

**Volver atrás:** `git -C C:\FoundryRuntime\MtRolPreview\repo checkout --detach <SHA anterior>` y arrancar sin `-Update`.
