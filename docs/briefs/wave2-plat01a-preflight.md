# Brief + contrato — wave2/plat01-harness · PLAT-01A (preflight y control del entorno QA)

RIESGO: CRÍTICO (entorno de certificación, procesos, respaldos) · OWNER: A6 · RAMA: `wave2/plat01-harness` · BASE: `develop@43f501b`
REVISIÓN PREVENTIVA CODEX: R1 CHANGES_REQUIRED (9cb427a) → **R2 este documento**. Implementación sólo con PASS preventivo + autorización de Dirección.

OBJETIVO: un comando deja el entorno QA verificado o dice exactamente qué lo bloquea, sin intervenciones repetitivas.

ALCANCE: reutilizar Foundry 14.365 y el DataPath sintético; verificar servidor, versión y SHA servido; preparar perfiles locales; detectar sesiones y bloqueos; preflight de identidad, Primary, pausa y escena; informe JSON; arranque/parada controlados; preservación de respaldos.
EXCLUIDO: interfaz gráfica; harness completo (PLAT-01B+); código de juego; mundos originales; G3B.1; DSN-VIS-01 (visibilidad y combate sólo se reportan, no bloquean).

## 1. Configuración y confinamiento (bloqueante 1)
Config local fuera del repo (`PLAT01A_CONFIG` o `--config`); en el repo sólo `tools/qa/plat01a.config.example.json`. Campos: `foundryAppDir`, `nodeExecutable`, `dataPath`, `port` (30001), `origin` (`http://localhost:30001`), `expected: { generation: 14, build: 365, sha }`, `worldId` (objetivo explícito), `syntheticWorldIds[]` (allowlist; debe contener `worldId`), `expectedSceneId`, `backupRoot`, `reportRoot`, `stateDir` (PID/lock), `profilesRoot` (`C:\FoundryRuntime\ChromeProfiles`), `chromeExecutable`, `profiles[]` `{ name, profileDir, cdpPort (9222–9226), expectedUserId, role }`.
- Toda ruta se resuelve a canónica (`fs.realpath`, enlaces simbólicos y junctions resueltos) antes de usarla. Confinamiento: `dataPath/Data/worlds/<worldId>` ⊂ `dataPath`; `profileDir` ⊂ `profilesRoot`; `backupRoot`, `reportRoot`, `stateDir` disjuntos entre sí y fuera de `dataPath`, del repo y de los mundos. Una ruta que escapa, un enlace que apunta fuera, o roots solapados → FAIL `PATH_CONFINEMENT` y ninguna acción.
- `worldId` ∈ `syntheticWorldIds`. El mundo se fija al arrancar (`--world=<worldId>`). Si el servidor (C4) o un cliente (C7) reporta otro mundo → FAIL `FOREIGN_WORLD`: sin navegación, sin mutación, sin `stop`/`start`.

## 2. Respaldos (bloqueante 1, I3)
- Inventario: todos los archivos regulares bajo `Data/worlds/<worldId>/` (enlaces → FAIL), con ruta relativa, tamaño y SHA-256.
- `backup` (sólo con servidor detenido y lock tomado): copia a `backupRoot/.partial-<worldId>-<ISO>/`, re-hash de cada archivo copiado contra el inventario, escritura de `manifest.json` (worldId, ISO, sha esperado, inventario) y `rename` atómico a `backupRoot/<worldId>-<ISO>/`. Si el destino existe → FAIL sin escribir. Un `.partial-*` nunca cuenta como respaldo y nunca se borra automáticamente (se reporta).
- C5 válido = existe ≥1 respaldo publicado de **ese** `worldId` cuyo manifiesto verifica íntegro (re-hash). `start` y `prepare` exigen C5 PASS.

## 3. Procesos, lock y CDP (bloqueante 2, I4, I7)
- Lock exclusivo por entorno (`stateDir/plat01a.lock`, creación exclusiva con PID+creación+comando; lock huérfano = su PID ya no existe con esa hora de creación) serializa `start`, `prepare`, `stop`, `backup`. `status` no toma lock ni escribe.
- Registro de proceso propio (`stateDir/foundry.json`): PID, hora de creación del proceso, ejecutable canónico, argumentos (`--dataPath`, `--port`, `--world`), puerto y PID dueño del listener. Revalidación antes de `stop`: los cinco datos deben coincidir con el proceso vivo y el listener de `port` debe ser ese PID; si no → no se detiene nada (`PID_STALE`/`PID_MISMATCH`).
- `start`: puerto ocupado por un proceso que no es el registrado → BLOCKED `PORT_BUSY` con PID/ejecutable del dueño. Arranque incompleto (proceso vivo sin listener o sin `/game` sirviendo `worldId` en `startTimeoutMs`) → FAIL `START_INCOMPLETE`; el registro queda marcado `incomplete` y sólo `stop` (revalidado) puede cerrarlo.
- `stop`: cierre limpio (señal normal / `taskkill` sin `/F`), espera hasta `stopTimeoutMs` a que caiga el listener; si no cae → BLOCKED `STOP_TIMEOUT` (sin forzar). Registro obsoleto → se reporta, no se actúa.
- CDP: sólo `127.0.0.1:<cdpPort>` de la config. Se adopta un navegador si el listener es loopback, su proceso es `chromeExecutable` y su `--user-data-dir` canónico es el `profileDir` del perfil. Puerto 9222–9226 con otro dueño o perfil → BLOCKED `CDP_FOREIGN`. Targets: sólo páginas cuyo URL tiene exactamente `origin`.

## 4. SHA servido (bloqueante 3, C3)
- Inventario esperado: `git ls-tree -r <expected.sha>` del repo, excluido `/*.zip` (lista cerrada: ruta, modo, blob). El despliegue QA es un checkout Git separado en `Data/systems/mtrol/`.
- Disco: `git -C <deploy> rev-parse HEAD` = `sha` y `git status --porcelain` vacío; además, para cada ruta del inventario, `git hash-object` del archivo en disco = blob esperado. Faltantes, extras no ignorados y distintos → FAIL con lista.
- HTTP: para cada ruta servible del inventario (todo salvo `.git*`, `tests/`, `docs/`, `tools/`), `GET <origin>/systems/mtrol/<ruta>` con `Cache-Control: no-cache`, `Pragma: no-cache`, `redirect: "error"`; status 200 y SHA-256 de los bytes recibidos = SHA-256 de `git cat-file blob <blob>` (bytes exactos del commit). No se normaliza EOL: si el checkout tiene `core.autocrlf` y sirve CRLF, FAIL `EOL_DIVERGENCE` (EOL-01) con los archivos. 404/redirección/bytes distintos → FAIL con lista; rutas no servibles por diseño se listan como `not-served`.

## 5. Comandos y escrituras (bloqueante 4)
| Comando | Navega | Procesos | Juego | Escribe |
| --- | --- | --- | --- | --- |
| `status` | no | no | no | nada (stdout); sólo con `--json <archivo>` dentro de `reportRoot` |
| `backup` | no | no | no | nuevo respaldo (§2) + lock |
| `start` | no | inicia Foundry (§3) | no | registro + lock |
| `stop` | no | detiene el propio (§3) | no | registro + lock |
| `prepare` | sí (sólo targets del `origin` hacia `/game`) | `start` si hace falta; abre perfiles faltantes con su `profileDir` y `cdpPort` | sólo `--unpause` (§7) | registro + lock + informe opcional |
`status --unpause` → error de uso (exit 64). `--json` fuera de `reportRoot` o dentro de repo/mundo/respaldos/`stateDir` → error de uso.

## 6. Chequeos y agregación (bloqueantes 4–5)
Cada chequeo: `{ id, status: PASS|BLOCKED|FAIL|SKIP, evidence, action?, gates: [comandos que bloquea] }`. SKIP sólo si el chequeo no aplica (p. ej. C6–C10 con servidor caído en `status`); falta de evidencia ≠ PASS (→ BLOCKED `NO_EVIDENCE`). Veredicto: FAIL > BLOCKED > READY.
- C0 Config/confinamiento (§1). Gates: todos.
- C1 Servidor: responde en `origin` sin redirección. Gates: prepare (sin servidor → intenta `start`).
- C2 Versión: `game.release.generation === 14` y `game.release.build === 365` leídos de un `/game` autenticado del `origin` verificado; `/api/status` sólo si se demuestra que da ambos. Sin build comprobable → BLOCKED. Gates: prepare.
- C3 SHA servido (§4). Gates: prepare, start.
- C4 Mundo del servidor = `worldId` (desde `/game` y argumentos del proceso registrado). Ajeno → FAIL `FOREIGN_WORLD`. Gates: todos.
- C5 Respaldo íntegro del `worldId` (§2). Gates: start, prepare.
- C6 Sesión por perfil: target en `origin/game` con `game.ready === true`; `/join`/`/auth` → BLOCKED `AUTH_REQUIRED` (acción: iniciar sesión manual en ese perfil; persiste en el `profileDir`, también tras reinicios). El harness nunca escribe contraseñas.
- C7 Identidad: `game.user.id === expectedUserId`, rol esperado, ids únicos entre perfiles, mismo `game.world.id` en todos. Ausencia o divergencia → FAIL/BLOCKED, nunca READY.
- C8 Primary: GM activo de menor id (contrato R5/R9), mismo valor en todos los clientes y activo; si `game.mtrol` expone el resolver, debe coincidir.
- C9 Pausa: `game.paused === false` en todos. Pausado → BLOCKED `PAUSED` (acción: `prepare --unpause` o despausar manualmente).
- C10 Escena: `canvas.scene.id === expectedSceneId` en todos. Se reportan sin bloquear: combate, ronda/turno, `document.visibilityState`.

## 7. `prepare --unpause` (Q4)
Precondiciones: C0–C8 y C10 PASS (todo salvo C9); mundo sintético e identidad del Primary verificados. Inmediatamente antes: revalidar C4, C7 y C8 en el cliente Primary. Operación: una única llamada normal `game.togglePause(false, { broadcast: true })` desde el Primary. Después: confirmar `game.paused === false` en todos los clientes dentro de `confirmTimeoutMs`. Resultado ambiguo (timeout, error de transporte) → BLOCKED `UNPAUSE_UNCONFIRMED`, **sin reintento**.

## 8. Salida
`{ schema: "plat01a/2", command, startedAt, finishedAt, config: { origin, worldId, expected }, verdict, checks: [...], blockers: [{ code, check, profile?, action }], clients: [{ profile, cdpPort, userId, url, ready, worldId, primaryId, paused, sceneId, visibilityState, combat }], processes: { registered, alive, revalidated }, backups: { latest, verified, partials: [] } }`. Exit: 0 READY, 2 BLOCKED, 1 FAIL, 64 uso.

## Invariantes
I1 Sin credenciales ni rutas personales en el repo. I2 Mundos ajenos intocables (allowlist + `worldId` fijado + FOREIGN_WORLD sin acciones). I3 Respaldos sólo se crean (atómicos, verificados, nunca sobrescritos ni borrados). I4 Sólo se detienen procesos propios revalidados; sin forzado. I5 `status` sin escrituras salvo `--json` confinado; único efecto de juego: `prepare --unpause` (§7). I6 Sin imports de `scripts/`, sin dependencias npm nuevas (Node 22). I7 CDP sólo loopback y perfiles dedicados verificados.

## Ownership
Nuevos: `tools/qa/plat01a.mjs`, `tools/qa/lib/*.mjs`, `tools/qa/plat01a.config.example.json`, `tests/plat01a-*.test.mjs`, `docs/runtime/plat01a-usage.md`. Editados: `AGENTS.md` (A6 incorpora `tools/qa/`), `package.json` (script opcional `qa:preflight`).

## Criterios de aceptación
1. Con el entorno listo, `prepare` termina READY sin intervención humana.
2. Cada bloqueo (servidor caído, versión/build, SHA en disco o HTTP, EOL, mundo ajeno, sin respaldo íntegro, `/join`, identidad, Primary divergente, pausa, escena, puerto/CDP ajeno, PID obsoleto) da su código y acción.
3. `status` no escribe nada (salvo `--json` confinado), no navega ni inicia procesos.
4. Ninguna corrida borra/sobrescribe respaldos, acepta copias parciales ni detiene procesos ajenos.
5. Guardrail: `tools/qa/` no importa `scripts/`; el repo no contiene config real.

## Tests (node, sin Foundry; RED antes de GREEN)
Dobles de fs/realpath, procesos (PID, creación, argumentos, listener), CDP y HTTP: confinamiento con enlaces/junctions; FOREIGN_WORLD sin acciones; respaldo parcial no cuenta y no se sobrescribe; PID reutilizado (misma cifra, otra hora de creación) no se detiene; carrera start/stop/backup serializada por lock; lock huérfano; arranque incompleto; CDP ajeno; recuperación de autenticación (`/join` → BLOCKED → sesión válida → PASS); contenido HTTP divergente, redirección, 404, CRLF; agregación FAIL > BLOCKED > READY; `status` sin escrituras; `status --unpause` rechazado; `--unpause` sin reintento ante ambigüedad. Runtime de aceptación (Codex) sobre el entorno aislado con el SHA vigente de `develop`.
