# PLAT-01A — uso del preflight y control del entorno QA

Contrato: `docs/briefs/wave2-plat01a-preflight.md` (R5, PREVENTIVE_QA_PASS). Código: `tools/qa/`. Node 22, sin dependencias.

## 1. Preparación (una vez)
1. **Entorno autorizado** (`tools/qa/plat01a.authorized.json`, versionado, sólo cambia por PR + QA):
   - `authorizedDataPath`: `C:\FoundryRuntime\MtRolR3` (canónica, verificada por Codex en Windows, QA R1).
   - `authorizedWorlds`: `mtrol-dnd-runtime` → `C:\FoundryRuntime\MtRolR3\Data\worlds\mtrol-dnd-runtime` (verificado por Codex en Windows con realpath y world.json, QA R1). Agregar otro mundo requiere PR + QA.
   - `profilesRoot`: `C:\FoundryRuntime\ChromeProfiles`.
2. **Config local fuera del repo**:
   - Copiar `tools/qa/plat01a.config.example.json` a, por ejemplo, `C:\FoundryRuntime\QA\plat01a.config.json` y completar el SHA, el `worldId`, la escena y los `userId`.
   - Pasarla con `--config <ruta>` o con la variable `PLAT01A_CONFIG`.
   - `backupRoot`, `reportRoot` y `stateDir` deben ser disjuntos entre sí y quedar fuera del DataPath, del repo y de los mundos.
3. **Despliegue del sistema**: `Data\systems\mtrol` es un checkout Git separado, en el SHA esperado, con `core.autocrlf=false` y sin cambios.
4. **Perfiles de Chrome**:
   - Hay uno por usuario dentro de `profilesRoot`, con `cdpPort` de 9222 a 9226.
   - La primera vez, iniciar sesión **a mano** en cada perfil. El harness nunca escribe contraseñas.
   - Si un perfil ya está abierto sin CDP, cerrarlo: `prepare` lo abre con su puerto.

## 2. Comandos
`node tools/qa/plat01a.mjs <comando> [--config <ruta>] [--json <archivo dentro de reportRoot>] [--unpause]`

| Comando | Qué hace |
| --- | --- |
| `status` | Sólo lectura. Ejecuta la Fase D (C0, C3-D, C4-D, C5) y, si el servidor responde, S0 (C1, C3-H, C4-S0) y S1 (C2, C4-S1, C6–C10). No escribe, no navega y no inicia procesos. Con el servidor apagado devuelve BLOCKED `SERVER_DOWN`. |
| `backup` | Exige el servidor detenido. Copia el mundo a `.partial-<id>-<ISO>`, verifica SHA-256, escribe `manifest.json` y lo publica con un rename atómico a `<id>-<ISO>`. Nunca sobrescribe ni borra. |
| `start` | Exige la Fase D en PASS. Lanza `node <foundryAppDir>\main.js --dataPath= --port= --world=` con consola propia y confirma S0 (proceso propio, listener, C1, C4-S0 y C3-H). |
| `stop` | Detiene sólo el proceso registrado y revalidado (PID, hora de creación, ejecutable y argumentos). El cierre es limpio: Ctrl+C a su consola o `taskkill` sin `/F`. Nunca fuerza. |
| `prepare` | Hace `start` si hace falta, abre o recupera los perfiles y luego corre S1. Con `--unpause` despausa una sola vez desde el Primary (§7). |

`npm run qa:preflight` equivale a `status`. Ejemplo de corrida completa:

```
set PLAT01A_CONFIG=C:\FoundryRuntime\QA\plat01a.config.json
node tools\qa\plat01a.mjs backup                     (primera vez, servidor detenido)
node tools\qa\plat01a.mjs prepare --unpause --json C:\FoundryRuntime\QA\reports\run.json
```

Códigos de salida: 0 READY, 2 BLOCKED, 1 FAIL, 64 error de uso. El informe JSON (`plat01a/2`) sale por stdout y el resumen por stderr.

## 3. Bloqueos y acciones
| Código | Chequeo | Acción |
| --- | --- | --- |
| `UNAUTHORIZED_ENVIRONMENT` | C0/C4-D | DataPath, perfiles o mundo fuera de `plat01a.authorized.json`: corregir la config o abrir un PR. |
| `CONFIG_INVALID` | C0 | Corregir la config (ver `evidence.errors`). |
| `PATH_CONFINEMENT` | C0 | Una ruta escapa (enlace o junction) o los roots se solapan. |
| `WORLD_REPARSE_POINT` / `WORLD_MISSING` | C4-D | Hay un enlace o junction en `Data\worlds\<id>`, o el mundo no existe. |
| `FOREIGN_WORLD` | C4-* | Hay otro mundo activo. No se ejecuta ninguna acción. |
| `SHA_UNKNOWN` | C3 | Hacer `git fetch` en el repo del harness. |
| `DEPLOY_MISSING` / `DEPLOY_HEAD_MISMATCH` / `DEPLOY_DIRTY` / `DEPLOY_CONTENT_MISMATCH` | C3-D | Re-sincronizar el checkout desplegado. |
| `EOL_DIVERGENCE` | C3-D/C3-H | Hay CRLF en el despliegue (EOL-01): `core.autocrlf=false` y volver a hacer checkout. |
| `HTTP_CONTENT_MISMATCH` / `ORIGIN_REDIRECT` | C3-H/C1 | El servidor no sirve los bytes del SHA (caché, otro despliegue o redirección). |
| `NO_VALID_BACKUP` | C5 | Ejecutar `backup` con el servidor detenido. |
| `SERVER_DOWN` / `WORLD_NOT_ACTIVE` | C1/C4-S0 | Ejecutar `start` o `prepare`. |
| `PORT_BUSY` | START/C4-S0 | Otro proceso usa el puerto: detenerlo a mano (no se toca). |
| `START_INCOMPLETE` | START | El arranque no se confirmó. `stop` cierra el proceso propio. |
| `PID_STALE` / `PID_MISMATCH` | STOP/START | El registro está obsoleto o no coincide. No se detiene nada. |
| `STOP_TIMEOUT` | STOP | Foundry no salió con el cierre limpio: cerrarlo a mano. |
| `LOCKED` / `LOCK_UNREADABLE` | LOCK | Hay otra corrida activa, o el lock está dañado (revisar a mano). Si quedó `plat01a.lock.recover` sin ninguna corrida activa, borrarlo a mano. |
| `SERVER_RUNNING` | BACKUP | Ejecutar `stop` antes del respaldo. |
| `CDP_DOWN` / `CDP_FOREIGN` | C6 | Cerrar el Chrome de ese perfil o el proceso ajeno del puerto CDP. |
| `AUTH_REQUIRED` / `NO_SESSION` / `SESSION_NOT_READY` | C6/C7 | Iniciar sesión a mano en ese perfil y volver a ejecutar. |
| `IDENTITY_MISMATCH` / `DUPLICATE_USER` | C6/C7 | Iniciar sesión con el usuario esperado. |
| `VERSION_MISMATCH` | C2 | Usar Foundry 14.365. |
| `PRIMARY_INACTIVE` / `PRIMARY_DIVERGENT` | C8 | Abrir un GM, o revisar la divergencia del Primary. |
| `PAUSED` | C9 | Ejecutar `prepare --unpause` o despausar a mano. |
| `UNPAUSE_UNCONFIRMED` | UNPAUSE | El resultado es ambiguo y no se reintenta: verificar a mano. |
| `SCENE_MISMATCH` / `NO_EVIDENCE` | C10/varios | Activar la escena esperada o revisar la evidencia. |

## 4. Notas de implementación
- **Chequeos de operación**: además de C0–C10, el informe incluye `LOCK`, `BACKUP`, `START`, `STOP` y `UNPAUSE` con el mismo formato.
- **Bajo lock** (`backup`, `start`, `stop`, `prepare`): se relee el registro y se revalida C4-D antes de cualquier efecto. La recuperación de un lock huérfano es exclusiva (`plat01a.lock.recover`) y sólo reemplaza el lock si sigue siendo el huérfano observado.
- **`prepare` e I2**: antes de arrancar Foundry lee los perfiles ya abiertos; luego vuelve a leer todos sin abrir ni navegar. Cuenta como mundo ajeno cualquier pestaña `/game` lista del origin, incluidas las duplicadas y las de otro usuario. Si algún cliente muestra un mundo ajeno, no hay ninguna acción. Después abre o navega, uno por uno, sólo los perfiles sin sesión válida, y se detiene ante el primer mundo ajeno.
- **`stop` e I4**: si el registro tuvo listener, el listener actual debe ser exactamente ese PID; si no, `PID_MISMATCH` sin actuar.
- **Mundo**: `world.json` del mundo debe declarar `id === worldId`; si no, `FOREIGN_WORLD`.
- **Registro de proceso**: tras un `stop` confirmado, el registro queda en `state: "stopped"`. Si el proceso registrado ya no existe, `start` reemplaza el registro obsoleto. Un PID vivo que no coincide nunca se toca.
- **C3-D**: `hash-object` se calcula en Node, con el mismo formato de blob de Git y sin filtros, sobre los bytes en disco.
- **C3-H, rutas no servidas**: además de `.git*`, `tests/`, `docs/` y `tools/` (contrato §4), queda excluido el directorio raíz `.codex-spell-v9-validation/`, porque Foundry 14.365 no lo sirve (404 verificado por Codex en QA R4). Es una excepción acotada: el resto se compara byte a byte y cualquier otro 404 sigue siendo FAIL. C3-D no cambia y verifica también ese directorio en disco.
- **C3-H**: compara el SHA-256 de lo servido contra `git cat-file --batch` del repo del harness.
- **Pendiente de runtime en Windows (Codex)**:
  - el `spawn` con `Start-Process` (consola propia, PID real);
  - el cierre con Ctrl+C (AttachConsole y GenerateConsoleCtrlEvent, con `taskkill` sin `/F` como respaldo);
  - la lectura de procesos y listeners con `Get-CimInstance` y `Get-NetTCPConnection`;
  - la adopción CDP de Chrome por `--user-data-dir`.
- **Validado en Linux**: con procesos reales, un servidor simulado y Chromium headless real, `status`, `backup`, `start`, `stop` y `prepare --unpause` terminaron READY.
