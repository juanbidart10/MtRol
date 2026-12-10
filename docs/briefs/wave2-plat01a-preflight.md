# Brief + contrato — wave2/plat01-harness · PLAT-01A (preflight y control del entorno QA)

RIESGO: CRÍTICO (entorno de certificación, procesos, respaldos) · OWNER: A6 · RAMA: `wave2/plat01-harness` · BASE: `develop@43f501b`
REVISIÓN PREVENTIVA CODEX: **requerida** antes de implementar. Implementación sólo con PASS preventivo + autorización de Dirección.

OBJETIVO: eliminar las intervenciones repetitivas de preparación del entorno QA: un comando deja el entorno verificado o dice exactamente qué lo bloquea.

ALCANCE: incluido — reutilizar Foundry 14.365 y el DataPath sintético existentes; verificar servidor, versión y SHA servido; preparar los perfiles locales; detectar sesiones autenticadas y bloqueos; preflight de identidad, Primary, pausa y escenario; informe JSON consolidado; arranque y parada controlados; preservación de respaldos.
EXCLUIDO: interfaz gráfica; harness completo (fixtures, fault injection, invariantes de juego: PLAT-01B+); código de juego (`scripts/`, `templates/`, `styles/`, `system.json`); mundos originales; certificación G3B.1; DSN-VIS-01 (sólo se *reporta* visibilidad).

## Contrato

ENTRADA: `node tools/qa/plat01a.mjs <comando> [--config <ruta>] [--json <salida>] [--unpause]`
- Config local fuera del repo (`PLAT01A_CONFIG` o `--config`); en el repo sólo `tools/qa/plat01a.config.example.json` sin secretos. Campos: `foundryAppDir`, `dataPath`, `port` (30001), `expectedVersion` ("14.365"), `expectedSha`, `repoDir`, `syntheticWorldIds[]` (allowlist), `expectedSceneId`, `backupDir`, `profiles[]` `{ name, expectedUserId, role: "gm"|"player", cdpPort, browserProfileDir }`.

COMANDOS:
| Comando | Efecto | Escribe |
| --- | --- | --- |
| `status` | Preflight completo de sólo lectura (C1–C10) | Sólo el informe |
| `prepare` | `status`; si el servidor está caído y el respaldo es válido → `start`; abre los perfiles faltantes con su `browserProfileDir` y `--remote-debugging-port`; navega a `/game`; repite el preflight | Procesos locales del harness |
| `start` | Arranca Foundry con el `dataPath` sintético y `port` de la config; guarda PID en el directorio de trabajo del harness | PID file |
| `stop` | Detiene sólo el proceso cuyo PID registró el harness y que sigue escuchando en `port` con ese `dataPath` | PID file |
| `backup` | Con el servidor detenido: copia en frío del mundo sintético a `backupDir/<worldId>-<ISO>` + manifiesto SHA-256 | Nuevo directorio de respaldo |

CHEQUEOS (cada uno: `id`, `status` PASS|BLOCKED|FAIL|SKIP, `evidence`, `action` humana si BLOCKED):
- C1 Servidor: responde en `http://localhost:<port>`.
- C2 Versión: Foundry 14.365 (vía `/api/status` si 14.365 lo expone; si no, desde el cliente con `game.version`). *Pregunta preventiva Q1.*
- C3 SHA servido: manifiesto de `Data/systems/mtrol/` (hash Git de blob por archivo) idéntico a `git ls-tree -r <expectedSha>` (excluye `*.zip` de la raíz). Cualquier diferencia → FAIL con la lista de archivos.
- C4 Mundo: el mundo activo pertenece a `syntheticWorldIds`; un mundo fuera de la allowlist → FAIL y el harness no escribe nada más.
- C5 Respaldo: existe al menos un respaldo en frío con manifiesto válido del mundo sintético; nunca se borra ni sobrescribe uno.
- C6 Perfiles/sesión: por perfil, URL (`/game`, `/join`, `/setup`, `/auth`) y `game.ready`. `/join` o `/auth` → BLOCKED_AUTH con el perfil exacto. El harness **nunca** escribe contraseñas: la autenticación es manual una sola vez por perfil y persiste en el `browserProfileDir`.
- C7 Identidad: `game.user.id === expectedUserId` y rol GM/jugador esperado; usuario duplicado entre perfiles → FAIL.
- C8 Primary: GM activo de menor id (contrato R5/R9) calculado igual en todos los clientes; si `game.mtrol` expone el resolver, debe coincidir. Divergencia → FAIL.
- C9 Pausa: `game.paused === false` en todos los clientes. Pausado → BLOCKED_PAUSED; sólo con `--unpause` el harness despausa desde el Primary (único efecto de juego permitido, en el mundo sintético).
- C10 Escenario: escena activa `expectedSceneId` en todos los clientes; combate, ronda/turno y `visibilityState` por cliente se reportan (no se exigen).

SALIDA (stdout o `--json`): `{ schema: "plat01a/1", startedAt, finishedAt, config: { port, expectedVersion, expectedSha, worldId }, verdict: "READY"|"BLOCKED"|"FAIL", checks: [...], blockers: [{ code, profile?, action }], clients: [{ profile, userId, url, ready, primaryId, paused, sceneId, visibilityState }], processes: { startedByHarness, pid } }`. Códigos de salida: 0 READY, 2 BLOCKED, 1 FAIL.

ERRORES E IDEMPOTENCIA: `status` repetido no cambia nada. `prepare` repetido no abre perfiles ni procesos duplicados (usa los CDP vivos). `start` con el puerto ocupado → no arranca y reporta quién lo ocupa. `stop` sin PID propio → no detiene nada. Falla cerrado ante SHA, versión o mundo inesperados.

## Invariantes
- I1 Sin credenciales ni rutas personales en el repo; config y PID fuera del árbol.
- I2 Mundos originales intocables (allowlist estricta; el harness nunca abre `/setup` para cambiar de mundo).
- I3 Respaldos: sólo se crean; nunca se borran, mueven ni sobrescriben.
- I4 Sólo se detienen procesos iniciados por el harness.
- I5 Evaluaciones CDP de sólo lectura, salvo `--unpause`.
- I6 Ningún import de `scripts/` del sistema; sin dependencias npm nuevas (Node 22: `fetch`, `WebSocket`, `child_process`, `crypto`).
- I7 CDP sólo en `127.0.0.1`.

## Ownership
Nuevos: `tools/qa/plat01a.mjs`, `tools/qa/lib/*.mjs`, `tools/qa/plat01a.config.example.json`, `tests/plat01a-*.test.mjs`, `docs/runtime/plat01a-usage.md`. Editado: `AGENTS.md` (A6 incorpora `tools/qa/`), `package.json` (script opcional `qa:preflight`).

## Riesgos
Foundry en Windows (rutas, señales de parada: se usa el PID propio y verificación de puerto); perfiles de navegador ya abiertos fuera del harness (se adoptan sólo si su CDP responde en el puerto de config); `/api/status` puede no existir o no exponer la versión (fallback por cliente); hash del manifiesto sensible a EOL (EOL-01: se compara el hash Git de blob, que normaliza según `.gitattributes`; si hay CRLF en el despliegue, FAIL explícito con la causa).

## Criterios de aceptación
1. Con el entorno listo, `prepare` termina READY sin intervención humana.
2. Cada bloqueo conocido (servidor caído, SHA distinto, mundo no sintético, sin respaldo, `/join`, usuario equivocado, Primary divergente, pausa, escena distinta) da BLOCKED/FAIL con su código y la acción exacta.
3. `status` no produce ninguna escritura (verificado por tests con dobles de fs/CDP/proceso).
4. Ninguna corrida borra o sobrescribe respaldos ni detiene procesos ajenos.
5. Guardrail: `tools/qa/` no importa `scripts/` y el repo no contiene config real.

## Tests
Node sin Foundry: dobles de `fetch`, CDP, `fs` y `child_process` para C1–C10, idempotencia de `prepare`/`stop`, fail-closed, códigos de salida y esquema JSON; RED antes de GREEN por chequeo. Runtime de aceptación (Codex): una corrida sobre el entorno aislado con el SHA vigente de `develop`.

## Preguntas para la revisión preventiva
- Q1 ¿14.365 expone `/api/status` con la versión? Si no, ¿se acepta `game.version` del cliente como fuente?
- Q2 ¿Cómo se lanzan hoy los 5 perfiles (navegador, flags, puertos CDP)? El harness reutiliza esa convención en lugar de crear una nueva.
- Q3 ¿El despliegue de `Data/systems/mtrol/` es copia o enlace al repo? Define si C3 compara contra el árbol de trabajo o contra `git ls-tree`.
- Q4 ¿Se autoriza `--unpause` como único efecto de juego del harness?
