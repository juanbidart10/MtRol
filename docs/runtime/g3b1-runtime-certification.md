# G3B1-CERT-01 — Procedimiento de certificación runtime G3B.1 (Ground destructivo, Q = 1)

| Campo | Valor |
|---|---|
| Procedimiento | **G3B1-CERT-01** |
| Versión del procedimiento | **1.0** (R1 del procedimiento) · snippets `g3b1-snippets/1` |
| Estado | **PROCEDURE_READY_FOR_QA**. **No ejecutado.** No se ejecuta sin QA específica favorable de Codex + GO runtime de Dirección (§4) |
| Base documental | `develop` `adc9d5c` |
| Diseño fuente | `WAVE2-FUNCTIONAL-DECOUPLING-01-R2.1` (frente B: B.1–B.6, §3, §5) con las cláusulas sustitutivas de `R2.2` (G1, G2, G3, §6, §7). QA preventiva de diseño de Codex: PASS |
| Decisiones | DEC-R2-02 (delta documental G6) y DEC-R2-03 (exclusivamente redactar este procedimiento y sus snippets), ambas concedidas por Dirección el 2026-12-18. DEC-R2-11 diferida (no aplica al frente B) |
| SHA objetivo | **`<TARGET_SHA — se fija en el GO runtime>`**. Ninguna certificación se transfiere entre SHAs. develop primero; main solo con mandato separado sobre copia aislada (R2.1 §C) |
| Entorno | Foundry **14.365**, DataPath autorizado de PLAT-01A, mundo sintético **`mtrol-dnd-runtime`**, Scene **`Runtime`** |
| Perfiles | **GM-A** (Primary = GM activo de menor id), **GM-B** (lector), **P1**, **P2**, **P3** |
| Snippets | `docs/runtime/g3b1-cert-snippets/` (S-PRIM, S-READ, S-P1) |

Leyenda: [H] hecho verificado en el código o en el diseño al SHA indicado · [I] inferencia a confirmar en runtime o por Codex · [D] garantía de diseño · [RT] solo verificable en runtime.

---

## 0. Cómo leer este documento

- §1–§4: alcance, garantías, prohibiciones, roles y precondiciones.
- §5–§6: exclusión operativa (TEE + `LQ`), respaldo y restore en frío.
- §7–§8: fixture, baseline y esquema del acta.
- §9: mapa de escrituras del Primary (base de todos los filtros).
- §10–§11: prueba positiva de frontera, modos, oráculo de conservación y reconciliación.
- §12–§13: matriz F0–F15 y X1–X7.
- §14: veredictos por caso y agregado; `RISK_ACCEPTANCE`.
- §15: snippets. §16: puntos que requieren confirmación de Codex. §17: registro de cambios.

---

## 1. Alcance y garantías declaradas

**Objetivo.** Certificar en runtime el G3B.1 ya implementado (drop destructivo a Ground con Q = N = 1): transacción coordinada por el `TransactionCoordinator` en la Scene, reserva en el ledger compartido, par Authority/Public, débito de la fuente, recovery durable y relevos de Primary. **No se reimplementa nada.**

**Incluido:** matriz F0–F15 con todos sus subcasos (§12), casos transversales X1–X7 (§13), ejecuciones válidas de GM y de Owner y denegaciones.

**Excluido:** pickup, stacks y cantidades parciales (G3B.2; los ejemplos de §19 de la auditoría con Comercio 4 de 5 y Ground 3 quedan como futuros G3B.2), G3B.3 (equipados y sintéticos como fuente admitida), Gate 2 de PLAT-01B, PLAT-01B en general (no participa: PLAT-01A solo opera el entorno), caída abrupta del servidor (F15-b, BLOCKED).

**Garantía declarada (no se afirma más):** fencing local + recovery durable, **sin CAS ni fencing servidor** (ADR 0001; R2.2 G2.6). Una escritura ya enviada a Foundry no se cancela. El procedimiento observa el cliente donde está instalado cada wrapper; no observa el servidor.

**Independencia.** El procedimiento no depende técnicamente de PLAT-01B (DEC-R2-02). No inicia Gate 2, HUD-01 ni otros frentes.

## 2. Prohibiciones

Durante toda la certificación está **prohibido**:

1. Forzar flags, receipts, permisos o respuestas de éxito; editar a mano `groundCommandReceipts`, `groundAuthorityRecords`, `groundPublicProjections` o `mtrol.tradeRuntime`.
2. Devolver o crear Actors o Items ficticios desde un wrapper; fabricar un estado `CHANGED`.
3. Eludir guardas (autoridad, ownership, reserva, equipado) para fabricar una mutación.
4. Reanudar una llamada retenida por HOLD. Los snippets no tienen API para hacerlo (§15).
5. Insertar esperas entre la guarda de autoridad y la escritura que después se liberen.
6. Pruebas destructivas fuera de las previstas por el caso; matar procesos; `plat01a stop` forzado (PLAT-01A nunca fuerza).
7. Restaurar en caliente, sobrescribir un backup, restaurar otro mundo que no sea `mtrol-dnd-runtime`.
8. Borrar, mover, renombrar o cambiar permisos de `plat01a.lock` o `plat01a.lock.recover`. **Esta regla prevalece** sobre la indicación general de `docs/runtime/plat01a-usage.md:59` ("borrarlo a mano"): bajo el TEE, un `.recover` presente bloquea y se escala (§5.3).
9. Instrumentar clientes fuera del alcance DEC-R2-03 (§3.3): P2, P3 y GM-B no se instrumentan.
10. Solicitar o presumir aceptación de riesgo. Una aceptación de Dirección no cambia ningún veredicto (§14.4).
11. Ejecutar cualquier caso antes de cumplir §4.

## 3. Roles, perfiles y autoridad

### 3.1 Perfiles

| Perfil | Rol Foundry | Uso en G3B1-CERT-01 |
|---|---|---|
| GM-A | GM | **Primary** al inicio de cada caso. Único cliente con S-PRIM |
| GM-B | GM | **Lector independiente** (S-READ). Ejecutor de las corridas válidas de GM (§12, F0-C1). Sucesor en los relevos |
| P1 | Jugador, Owner de `Runtime A` | Emisor principal (UI o S-P1 en X1–X3, F12, F14) |
| P2 | Jugador, Owner de `Runtime A` | Emisor por UI en X3 y en la corrida Owner alternativa. Sin instrumentación |
| P3 | Jugador, Owner de `Runtime B`, **no** Owner de `Runtime A` | Denegación F0-R5; observador visual de jugador (PENDING invisible) |

**Responsable del TEE y operador QA:** Codex. Juan lo confirma al inicio del turno (R2.1 B.1).

### 3.2 Resolución del Primary y relevo efectivo

- Primary = GM **activo** con el **menor id** (orden lexicográfico de `user.id`) [H, `scripts/core/authority-service.js:36–40`]. Antes del primer caso se registra `game.users.filter(u => u.isGM).map(u => u.id).sort()` y se exige que el primero sea GM-A. Si no lo es, el procedimiento queda **BLOCKED** (no se renombra ni se recrea ningún usuario).
- Cada cambio de Primary abre una época nueva y caduca para siempre los contextos anteriores (R9) [H, `authority-service.js:30–51`, `:76–84`].
- **Relevo efectivo** = cambio de Primary **observado por los sobrevivientes**: `game.mtrol.integration.getPrimaryGMId()` [H, `scripts/core/init.js:244`] leído en GM-B (S-READ `WATCH userConnected` y `snapshot.primaryId`) y, cuando existe, la línea de consola `MTROL | RECOVERY | recovery pass started` del nuevo Primary [H, `scripts/core/ready.js:197`]. **B→A solo cuenta si se observa el cambio efectivo** (R2.1 B.4).
- La recovery corre al adquirir la primacía (`primary-acquired`) o al arrancar (`startup`) [H, `ready.js:157–174`, `:260`], y descubre los receipts Ground no terminales de todas las Scenes [H, `scripts/runtime/recovery-coordinator.js:197–237`; `ready.js:137–149`].

### 3.3 Alcance de instrumentación (DEC-R2-03, R2.2 §6.1)

| Cliente | Instrumentación permitida | Casos |
|---|---|---|
| GM-A (Primary) | S-PRIM: wrappers de escritura y de relectura, observación de sockets, retención de respuesta | Todos los casos A+C |
| P1 | S-P1: observador de `socket.emit` (paso transparente), envío por el adaptador real, corte F14 | **Solo** X1–X3, F12, F14 |
| GM-B | S-READ: **solo lectura** (snapshots, digests, hooks pasivos) | Todos |
| P2, P3 | **Ninguna** (no se infiere permiso para P2) | — |

### 3.4 Clases de escritura en los relevos (R2.2 G2.3.4)

El acta clasifica toda escritura cercana a un relevo en una de tres clases:

1. **Envíos previos:** llamadas con `invoked: true` en el registro de S-PRIM antes del corte. Son ambiguas: se inspeccionan con GM-B y **no** se atribuyen a la generación nueva.
2. **Excepción G0:** el TC marca su propio receipt sin validar autoridad al interrumpirse la operación viva (`documentedException("receipt:g0-live-interrupted", …)`) [H, `scripts/runtime/transaction-coordinator.js:216–248`]. En REJECT y APPLY_THEN_THROW es **esperable** (la operación viva recibe la excepción) y se registra aparte; **no** es una violación de autoridad. Con HOLD no es esperable: la operación retenida no llega al `catch`; si aparece una escritura G0 del cliente viejo, se registra y se analiza.
3. **Relevo efectivo:** escrituras del nuevo Primary tras el cambio observado (recovery).

### 3.5 Corridas obligatorias de GM, Owner y denegaciones

- **GM válida:** la realiza **GM-B** por la UI (GM no Primary). [I] Un drop iniciado por el propio Primary GM-A emite la petición con `targetGMId` igual a sí mismo (`scripts/core/socket-requests.js:68–76`; el adaptador no tiene camino local, `scripts/ground/ground-drop-adapter.js:52`), y no está verificado que Foundry entregue un mensaje de socket a su emisor. Ese camino se registra como observación (§16, Q-6), no como requisito.
- **Owner válida:** P1 por la UI (P2 como alternativa por la UI).
- **Denegaciones:** F0-R2…F0-R6.

## 4. Precondiciones de ejecución (el procedimiento NO se ejecuta ahora)

Todas obligatorias y registradas en el acta antes del primer caso:

1. QA preventiva **específica** de Codex sobre este procedimiento y los tres snippets con resultado favorable.
2. **GO runtime** de Dirección, por escrito, que fije `TARGET_SHA`.
3. TEE adquirido con `LQ` conforme (§5).
4. Backup válido de `mtrol-dnd-runtime` creado **después** de adquirir el TEE (§6.1).
5. Despliegue del sistema en `TARGET_SHA` verificado por PLAT-01A (C3-D y C3-H en PASS).
6. Fixture y baseline conformes (§7).
7. Para cada caso de F13-a{k}.2: CI verde del SHA exacto con `authority-fault-injection-ground-r8` y `authority-generation-ground-r9` citados (evidencia complementaria, §12.13).

Si falta cualquiera, nada se ejecuta.

## 5. Exclusión operativa: TEE y consulta `LQ` (R2.1 B.1 sustituido por R2.2 G1)

### 5.1 Turno exclusivo del entorno (TEE)

Control **operativo** documentado, no un lock técnico. `prepare` de PLAT-01A libera su lock al terminar [H, `tools/qa/lib/harness.mjs:105–139`]: no serializa la sesión manual siguiente, y no se fabrica un lock de PLAT-01A.

- **Adquisición:** registro en el acta (inicio, `TARGET_SHA`, operador, confirmación de Juan) → `LQ` (momento 1) → `plat01a status` → confirmación de que no hay corridas PLAT-01B ni otras sesiones de agentes sobre el entorno → recién entonces `backup` y `prepare`.
- **Durante:** solo actúan los contendientes previstos por el caso; sin ejecuciones paralelas; sin acciones sobre el fixture fuera del caso. `LQ` y `plat01a status` antes y después de cada bloque y de cada comando PLAT-01A.
- **Liberación:** exportar la evidencia → restaurar si corresponde (§6.2) → `plat01a stop` con salida confirmada → `LQ` (momento 4) → cierre del acta.

**Bloque** = un caso o subcaso completo (preparación, inducción, observación, recovery, export, restauración de la instrumentación).

### 5.2 `LQ` — consulta de exclusión de solo lectura

- **Objetivo:** `<stateDir>\plat01a.lock` y `<stateDir>\plat01a.lock.recover` [H, nombres en `tools/qa/lib/process.mjs:7`, `:15–16`]. `stateDir` es el de la config autorizada de PLAT-01A (el mismo que usa `acquireLock`; C0 lo informa en `evidence.stateDir`, `tools/qa/lib/config.mjs:191`) y se copia **literalmente** en el acta.
- **Cómo:** consola PowerShell del operador, solo lectura. Solo `ItemNotFoundException` acredita ausencia; cualquier otro error es `UNREADABLE`:

```powershell
# G3B1-CERT-01 · LQ (solo lectura). $stateDir se copia literal de la config de PLAT-01A.
$stateDir = '<stateDir literal>'; $momento = '<momento>'
foreach ($f in 'plat01a.lock', 'plat01a.lock.recover') {
  $p = Join-Path $stateDir $f
  try {
    $i = Get-Item -LiteralPath $p -ErrorAction Stop
    $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256 -ErrorAction Stop).Hash
    $c = Get-Content -LiteralPath $p -Raw -ErrorAction Stop
    [pscustomobject]@{ momento = $momento; archivo = $f; estado = 'PRESENT'; size = $i.Length
      mtime = $i.LastWriteTimeUtc.ToString('o'); sha256 = $h; contenido = $c } | ConvertTo-Json -Compress
  } catch [System.Management.Automation.ItemNotFoundException] {
    [pscustomobject]@{ momento = $momento; archivo = $f; estado = 'ABSENT' } | ConvertTo-Json -Compress
  } catch {
    [pscustomobject]@{ momento = $momento; archivo = $f; estado = 'UNREADABLE'; error = $_.Exception.Message } | ConvertTo-Json -Compress
  }
}
```

Prohibido borrar, mover, renombrar, abrir para escritura o cambiar permisos.

- **Registro:** `{momento, archivo, estado: ABSENT | PRESENT | UNREADABLE, sha256, contenido, mtime}`.

**Momentos obligatorios:**

1. al adquirir el TEE, **antes del backup**;
2. **antes y después de cada bloque**, y antes y después de cada comando PLAT-01A del bloque (`prepare`, `stop`, `start`, `backup`);
3. antes del restore en frío;
4. al liberar el TEE.

Un bloque sin `LQ` antes y después queda **BLOCKED**.

### 5.3 Interpretación de `LQ`

| Resultado | Acción |
|---|---|
| Ambos ABSENT | Conforme |
| PRESENT durante un comando PLAT-01A propio del TEE observado en curso | Esperado; debe quedar ABSENT al terminar ese comando |
| PRESENT fuera de un comando propio en curso (**presencia no aclarada**) | Bloque **BLOCKED `TEE_LOCK_PRESENT`**. **Sin borrado.** Se identifica al holder (pid del contenido; `plat01a status`; `Get-CimInstance Win32_Process -Filter "ProcessId=<pid>"`) y se registra |
| UNREADABLE o lectura incierta | Bloque **BLOCKED `TEE_LOCK_UNREADABLE`**. Sin borrado |
| `.recover` PRESENT | Ídem `TEE_LOCK_PRESENT` (recuperación en curso o abandonada) |

La única vía de resolución es que el holder termine o, si el pid murió, la recuperación de huérfanos de PLAT-01A en un comando posterior (`acquireLock` + `plat01a.lock.recover`, `replacedOrphan`) [H, `process.mjs:13–56`]. Nunca un borrado manual.

### 5.4 `plat01a status`

Se mantiene para servidor, procesos y clientes, pero **no** es evidencia de exclusión del lock: la rama `status` ejecuta la Fase D y `statusServerPhase` y ninguna lee `plat01a.lock` [H, `tools/qa/lib/harness.mjs:47–51`, `:141–169`]. `LQ` y `status` son complementarios y se registran por separado.

### 5.5 Límite declarado (texto literal para el acta)

> "El TEE es un control operativo que depende del compromiso de los operadores. `LQ` y `plat01a status` son observaciones puntuales: no detectan una intrusión breve ocurrida entre dos observaciones. Con ese límite, el TEE es suficiente como control operativo para G3B1-CERT-01. No es un lock técnico."

### 5.6 Comandos PLAT-01A utilizados

Desde el checkout del harness (Node 22), con la config local fuera del repo [H, `docs/runtime/plat01a-usage.md:20–39`; `tools/qa/plat01a.mjs:15–33`]:

```
set PLAT01A_CONFIG=<ruta local de la config autorizada>
node tools\qa\plat01a.mjs status  --json <reportRoot>\G3B1-CERT-01\<runId>\<bloque>-status-<n>.json
node tools\qa\plat01a.mjs backup  --json <reportRoot>\G3B1-CERT-01\<runId>\backup.json
node tools\qa\plat01a.mjs prepare --unpause --json <reportRoot>\G3B1-CERT-01\<runId>\<bloque>-prepare.json
node tools\qa\plat01a.mjs stop    --json <reportRoot>\G3B1-CERT-01\<runId>\<bloque>-stop.json
node tools\qa\plat01a.mjs start   --json <reportRoot>\G3B1-CERT-01\<runId>\<bloque>-start.json
```

Exit: 0 READY, 2 BLOCKED, 1 FAIL, 64 uso. `--json` solo dentro de `reportRoot` y nunca sobrescribe [H, `plat01a.mjs:72–100`]. Cualquier resultado distinto de READY en un comando del bloque deja el bloque **BLOCKED** (salvo `status` con `SERVER_DOWN` cuando se espera el servidor detenido).

## 6. Respaldo y restore en frío

### 6.1 Backup

- Solo después de adquirir el TEE y de `LQ` (momento 1), con el servidor detenido: `plat01a backup` [H, `docs/runtime/plat01a-usage.md:26`]. Copia a `.partial-*`, verifica SHA-256, escribe `manifest.json` (`schema: "plat01a-backup/1"`, `files[{path, size, sha256}]`) y publica `<backupRoot>\mtrol-dnd-runtime-<ISO>\` con el contenido bajo `world\` [H, `tools/qa/lib/backup.mjs:7`, `:113–150`]. Nunca sobrescribe ni borra.
- El acta registra el nombre del backup, el SHA-256 de `manifest.json` y el `C5` PASS de un `status` posterior.

### 6.2 Restore en frío (manual; PLAT-01A no tiene comando `restore`)

[H] `COMMANDS = ["status", "backup", "start", "stop", "prepare"]` (`tools/qa/lib/harness.mjs:12`). El restore es manual, exclusivo del mundo sintético y en este orden:

1. `LQ` (momento 3) conforme.
2. `plat01a stop` con exit 0 y `STOP` PASS; `plat01a status` → `SERVER_DOWN` (servidor detenido confirmado).
3. **Evidencia del bloque exportada antes** de restaurar: registros S-PRIM / S-READ / S-P1, informes PLAT-01A, capturas y una **copia de solo lectura del mundo final** a `<reportRoot>\G3B1-CERT-01\<runId>\<bloque>\world-final\` con hash por archivo.
4. **Verificación del backup** contra su manifiesto (solo lectura):

```powershell
$bk = '<backupRoot>\mtrol-dnd-runtime-<ISO>'
$m = Get-Content -LiteralPath (Join-Path $bk 'manifest.json') -Raw | ConvertFrom-Json
if ($m.schema -ne 'plat01a-backup/1' -or $m.worldId -ne 'mtrol-dnd-runtime') { throw 'manifest inválido' }
$bad = foreach ($f in $m.files) {
  $p = Join-Path (Join-Path $bk 'world') ($f.path -replace '/', '\')
  $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower()
  if ($h -ne $f.sha256 -or (Get-Item -LiteralPath $p).Length -ne $f.size) { $f.path }
}
if ($bad) { throw "backup alterado: $bad" } else { 'BACKUP_VERIFIED' }
```

5. **Copia íntegra** del backup sobre el mundo autorizado, nunca al revés: `robocopy "<bk>\world" "<DataPath>\Data\worlds\mtrol-dnd-runtime" /MIR /COPY:DAT /R:0 /W:0`. El destino debe ser exactamente el `authorizedWorlds["mtrol-dnd-runtime"]` de `tools/qa/plat01a.authorized.json` (§16, Q-9).
6. **Verificación posterior:** el mismo script del paso 4 aplicado al mundo restaurado, más ausencia de archivos que no estén en el manifiesto. Si falla, BLOCKED y no se arranca.
7. `LQ` → `plat01a prepare --unpause` nuevo → `LQ` → `status` con `C5` PASS (el backup sigue íntegro).

Nunca se sobrescribe el backup, nunca se restaura en caliente, nunca se restaura otro mundo.

**Cuándo se restaura:** al terminar cada bloque cuyo estado final difiera de la baseline (en la práctica, todo bloque que llegue a crear Ground, reserva o débito). Los bloques sin efectos (algunos F0-R) pueden encadenarse si GM-B acredita estado idéntico a la baseline.

## 7. Fixture y baseline

### 7.1 Fixture (R2.1 §5, común)

| Elemento | Requisito |
|---|---|
| Scene | `Runtime`, activa, con grilla; todos los clientes con `viewedScene` = `Runtime` (el motor exige la Scene activa del solicitante, `scripts/runtime/ground-commands.js:106–109`) |
| `Runtime A` | Actor `personaje`, **linked** (`isToken !== true`), Owner: P1 y P2 |
| `G1` | Item `objeto` de `Runtime A`, `system.cantidad = 1`, **sin equipar** (Q = N = 1) |
| `Runtime B` | Actor de P3 |
| Módulos | Ninguno activo (Item Piles, Dice So Nice, etc. desactivados) |

**Auxiliares para F0** (solo si existen en la baseline aprobada; no se improvisan): `G-EQ` (objeto equipado de `Runtime A`), `G-Q2` (objeto con `cantidad = 2` de `Runtime A`) y un token **no linked** en `Runtime` con un objeto (`G-SYN`). Si alguno falta, el subcaso F0 correspondiente queda **BLOCKED (fixture insuficiente)**. Ampliar el fixture requiere decisión expresa (§16, Q-8).

### 7.2 Baseline (antes del primer bloque y tras cada restore)

Con S-READ en GM-B (`snapshot({label: "BASELINE", …})`) y relectura fresca:

- ids de usuarios, Actor, Item, Scene; Primary efectivo = GM-A; GMs activos;
- `G1`: presente, `cantidad`, `equipado`, huella;
- `groundCommandReceipts`, `groundAuthorityRecords`, `groundPublicProjections` de `Runtime`: revisión y lista de tx/grounds existentes (ninguno para `G1`);
- `mtrol.tradeRuntime`: revisión y reservas activas sobre `G1` (debe haber **cero**);
- captura de pantalla de P1 y P3 sobre la Scene.

Un bloque cuya baseline difiera de la aprobada queda **BLOCKED** hasta restaurar.

## 8. Evidencia: esquema del acta

### 8.1 Cabecera del acta (una por turno TEE)

`{procedure: "G3B1-CERT-01", procedureVersion: "1.0", snippets: "g3b1-snippets/1", targetSha, foundryBuild: "14.365", worldId: "mtrol-dnd-runtime", sceneId, profiles: {GM-A, GM-B, P1, P2, P3: userId}, primaryAtStart, operator, confirmedBy, teeStart, teeEnd, stateDir, backup: {name, manifestSha256}, limitText (§5.5 literal)}`

### 8.2 Registro por caso (evidencia mínima, R2.1 B.2)

| Campo | Contenido |
|---|---|
| Identidad | `caseId`, `runId`, bloque, SHA, build, mundo, Scene, perfiles y Primary efectivo (al inicio, en la frontera, tras el relevo) |
| IDs | Actor, Item, `groundId`, `transactionId`, `reservationOperationId` (`ground:<tx>`), `requestId` (todos los observados) |
| Fuente | huella (`createReceiptFingerprint(item.toObject())`) y `cantidad` |
| Estados | **previo, intermedio y final** de Authority/Public, reserva propia del ledger y TC (checkpoints y `status`), cada uno con `oracleState` |
| Escrituras | conteo por tipo del registro S-PRIM (`counts`) y lista de llamadas del tx |
| Registros | export completo de S-PRIM, S-READ y (si aplica) S-P1, exportados **antes** de cerrar cualquier pestaña |
| Recovery | relectura independiente **después** de la recovery (fresca cuando se pueda, §15 S-READ) |
| Relevo (si aplica) | Primary efectivo observado por sobrevivientes, clases de escritura (§3.4), 5/5 al reconectar |
| Control | `LQ` antes/después, `plat01a status`, informes PLAT-01A, restauración de la instrumentación (`restore() === true` o reload/cierre) |
| Veredicto | PASS / FAIL / BLOCKED con regla aplicada (§14) |

### 8.3 Registro del wrapper (R2.2 G2.3.1, por llamada objetivo)

`{caseId, target (receipts | authority | public | tradeRuntime | delete | fromUuid | socket), entity, transition: {prev, arg}, mode, invoked: true|false, originalSettled: resolved | rejected | pending | not-invoked, thrown: true|false, seq, at}` más `tx`, `primaryId`, `callId`, `expectedDigest` y `rereadDigest` en APPLY_THEN_THROW. Lo emite S-PRIM (`type: "INJECT"`, `"CALL"`, `"SETTLED"`).

### 8.4 Observación (S-READ `SNAPSHOT`)

Cada observación lleva `oracleState` ∈ {`PRE_DEBIT`, `PENDING_RECONCILIATION`, `DEBIT_CONFIRMED`, `PUBLISHED`, `UNDETERMINED`} con `rrContainment`, `P`, `V`, `D`, `L`, `sum` y `availability` (§11), además de `receiptsForTx` y `groundsForTx`.

## 9. Mapa de escrituras del Primary (camino feliz de `ground.drop`)

Orden de escrituras durables que el Primary despacha para un drop, con la llamada que envuelve S-PRIM. Es la base de los presets (§15) y de las fronteras de §12.

| W | Escritura | Llamada envuelta | Origen [H] @ `adc9d5c` |
|---|---|---|---|
| W1 | Receipt `processing` (begin) | `Scene#setFlag(groundCommandReceipts)` | `transaction-coordinator.js:198–202`; `receipt-store.js:375–403`; `ground-receipt-scope.js:83–84` |
| W2 | Receipt `prepared` + metadata (`sourceActorUuid`, `sourceItemUuid`, `sceneId`) | ídem | `transaction-coordinator.js:203`; `ground-commands.js:488–492` |
| W3 | Receipt `applying` + `prepared` (`groundId`, `reservationOperationId`, `expectedSourceFingerprint`) | ídem | `transaction-coordinator.js:207–210`; `ground-commands.js:493–510` |
| W4 | Reserva `ground:<tx>` `RESERVED` | `game.settings.set(mtrol, tradeRuntime)` | `ground-commands.js:523–554`; `shared-reservation-ledger.js:160`, `:392`; `trade-runtime-repository.js:116` |
| W5 | Checkpoint `capacity-reserved` | `setFlag(groundCommandReceipts)` | `ground-commands.js:564–567`; `transaction-coordinator.js:142–148` |
| W6 | Authority PENDING INVISIBLE (create) | `setFlag(groundAuthorityRecords)` | `ground-commands.js:573–589`; `ground-lifecycle-service.js:113–116`; `ground-repository.js:283` |
| W7 | Public INVISIBLE (create) | `setFlag(groundPublicProjections)` | `ground-repository.js:287` |
| W8 | Checkpoint `ground-pending` | `setFlag(groundCommandReceipts)` | `ground-commands.js:590` |
| W9 | Reserva `RESERVED → COMMITTING` | `settings.set(tradeRuntime)` | `ground-commands.js:591–598`; `shared-reservation-ledger.js:375–386` |
| W10 | Checkpoint `capacity-committing` | `setFlag(groundCommandReceipts)` | `ground-commands.js:599` |
| W11 | Checkpoint `source-delete-dispatching` | ídem | `ground-commands.js:609–613` (tras relectura EXACT, `:601–607`) |
| W12 | **Débito**: delete de `G1` (con token de reserva) | `Actor#deleteEmbeddedDocuments("Item", [id])` | `ground-commands.js:614–623`, `:285–299` |
| — | Relectura auténtica de la fuente | `fromUuid(sourceActorUuid)` | `ground-commands.js:624`, `:241–263` |
| W13 | Checkpoint `source-debit-confirmed` | `setFlag(groundCommandReceipts)` | `ground-commands.js:643–644` |
| W14 | Authority `PENDING → ACTIVE` (activación) | `setFlag(groundAuthorityRecords)` | `ground-commands.js:372–380`; `ground-lifecycle-service.js:150–167` |
| W15 | Checkpoint `ground-active` | `setFlag(groundCommandReceipts)` | `ground-commands.js:381` |
| W16 | Authority visibilidad `INVISIBLE → REVEALED` | `setFlag(groundAuthorityRecords)` | `ground-commands.js:393–404`; `ground-lifecycle-service.js:169–185` |
| W17 | Public visibilidad `INVISIBLE → REVEALED` | `setFlag(groundPublicProjections)` | `ground-lifecycle-service.js:254–266`; `ground-repository.js:310` |
| W18 | Checkpoint `ground-published` | `setFlag(groundCommandReceipts)` | `ground-commands.js:405` |
| W19 | Reserva `COMMITTING → COMMITTED` | `settings.set(tradeRuntime)` | `ground-commands.js:411–425` |
| W20 | Checkpoint `capacity-committed` | `setFlag(groundCommandReceipts)` | `ground-commands.js:426` |
| W21 | Receipt `applied` + result | ídem | `transaction-coordinator.js:213` |
| W22 | Receipt `completed` | ídem | `transaction-coordinator.js:214`; `receipt-store.js:405–421` |
| — | Respuesta al emisor | `game.socket.emit(mtrolSocketResponse)` | `scripts/core/sockets.js:62–84`; `socket-requests.js:103–121` |

Notas [H]: (a) los receipts `ground.drop` **no** se compactan tras completarse (`receipt-store.js:82–86`, `:117–129`): no hay escritura posterior a W22 para el tx; (b) el ledger valida autoridad dentro del `mutator` (`shared-reservation-ledger.js:379`) y la escritura `settings.set` ocurre después de que ese `mutator` asíncrono resuelve (`trade-runtime-repository.js:126–131`), es decir, no está bajo `persistAtBoundary` (§16, Q-1); (c) `inspectSourceState` convierte cualquier excepción de la relectura en `UNREADABLE` (`ground-commands.js:260–262`).

## 10. Prueba positiva de frontera y modos (R2.1 B.2 sustituido por R2.2 G2)

### 10.1 Conjunción obligatoria

Una frontera solo queda probada si concurren las **tres** evidencias:

1. **Registro del wrapper** de la llamada objetivo (§8.3), exportado fuera de la pestaña que se cerrará.
2. **Identidad y transición:** la entidad (Scene, setting, Actor/Item, receipt o reserva, con su tx) y la transición `prev → arg` coinciden con la frontera del caso. Las llamadas con otra identidad o transición pasan al original sin activar el modo.
3. **Relectura independiente** (S-READ en GM-B o cliente no instrumentado) del estado durable: checkpoint TC, par Authority/Public, reserva del ledger y fuente.

Una relectura sin cambio, **sola**, no prueba la frontera: no distingue un despacho en vuelo de la ausencia de envío.

### 10.2 Modos (una sola activación por objetivo; paso transparente de lo ajeno)

| Modo | Registro exigido | Relectura exigida | Qué acredita |
|---|---|---|---|
| **REJECT** | `invoked: false`, `thrown: true` | Estado previo intacto | Rechazo **previo** al efecto |
| **APPLY_THEN_THROW** | `invoked: true`, `originalSettled: resolved` y **después** `thrown: true` | **Antes de lanzar**, GM-B muestra el **valor nuevo de esa escritura concreta** (digest igual al de `arg`, `G3B1R.digestFor` = `expectedDigest`). Si no, no se lanza y el caso queda **BLOCKED** (efecto no acreditado) | Efecto real persistido con retorno perdido |
| **HOLD** | `invoked: false`, `originalSettled: pending`, sin reanudación hasta la destrucción del cliente | Frontera previa durable y ausencia del efecto de la llamada retenida | Interrupción antes del envío y recuperación del sucesor |

**HOLD y la propiedad bajo prueba.** El wrapper retiene el despacho y el escritor muere sin enviarlo, lo que equivale a una caída antes del envío. Prueba **interrupción y recuperación del sucesor**; **no** prueba que la guarda detendría a un escritor vivo caducado (F13-a{k}.2, BLOCKED). No se insertan esperas entre la guarda y la escritura. Si una frontera no puede aislarse así, el caso queda **BLOCKED**.

**Destrucción del cliente con HOLD.** Tras exportar S-PRIM, se cierra la pestaña de GM-A (relevo real a GM-B) o se recarga (F15-a). La llamada retenida nunca se reanuda.

### 10.3 Cierre terminal (F13-a10 y F10/F11 terminal)

Si no hay escritura posterior sobre la que aplicar HOLD (tras W22 no hay escrituras del tx, §9 nota a), la frontera se acredita con **evidencia terminal** (receipt `completed`/`applied` durable relevado por GM-B + registro S-PRIM sin invocaciones posteriores del tx) **y** el relevo observado. Si eso no basta para aislar la frontera, se declara **"frontera no aislable"** y el subcaso queda **BLOCKED**.

### 10.4 Tiempo y reintentos del emisor

El emisor espera 30 s (`scripts/core/socket-requests.js:5`, `:46–61`) y el adaptador reintenta **una vez** con el mismo tx ante `SOCKET_TIMEOUT` (`ground-drop-adapter.js:52–55`). En APPLY_THEN_THROW o HOLD el reintento es esperable: el TC devuelve la misma operación en vuelo (`transaction-coordinator.js:111–117`) o, tras el relevo, reconcilia por el receipt. Todo reintento se registra (S-PRIM `SOCKET_IN`) y no cuenta como "nuevo arrastre".

## 11. Oráculo de conservación y reconciliación (R2.1 B.3 sustituido por R2.2 G3)

Fórmula de la auditoría: **P + V + D = N**, con Q = N = 1 (`docs/architecture/g3b-transactional-ground-drop-audit.md` §13).

### 11.1 Clasificación previa (S-READ `oracle`)

| Estado | Condición durable (relectura independiente) | P | V | D | Oráculo |
|---|---|---|---|---|---|
| **PRE_DEBIT** | Fuente presente; checkpoint ≤ `source-delete-dispatching`, sin débito | 1 | 0 | 0 | Disponibilidad **P − L** (L = reservado); sin consumir P |
| **PENDING_RECONCILIATION** | Fuente **ausente** y **sin** `source-debit-confirmed` (último checkpoint `source-delete-dispatching`) | 0 | 0 | indeterminado | **No se evalúa** |
| **DEBIT_CONFIRMED** | `source-debit-confirmed` durable del **mismo tx**, Ground no publicado (incluye PENDING y `ground-active` invisible) | 0 | 0 | 1 | P + V + D = N |
| **PUBLISHED** | Par MATCHED, Authority ACTIVE REVEALED y Public REVEALED del mismo tx | 0 | 1 | 0 | P + V + D = N |
| **RR (contención)** | Reserva, Authority o receipt en recovery-required | según lectura | según lectura | según lectura | Acredita **contención**, no conservación |

No se usa ACTIVE como prueba de publicación: entre la activación y la visibilidad hay un intervalo con Authority ACTIVE y proyección invisible [H, `ground-commands.js:381–405`].

### 11.2 Reglas

1. **D solo por checkpoint durable** `source-debit-confirmed` del mismo tx (o estado posterior del mismo tx). Nunca por la ausencia del ítem.
2. **PENDING_RECONCILIATION** se registra con `{tx, último checkpoint, estado de la reserva, relectura de la fuente}`. No es FAIL ni PASS: debe resolverse.
3. **Resolución obligatoria** tras la recovery, para el **mismo tx**: (a) `source-debit-confirmed` escrito por la recovery → DEBIT_CONFIRMED, o (b) **publicación única** → PUBLISHED. Recién entonces se evalúa el oráculo. Sin (a) ni (b) y sin RR → **pérdida → FAIL**. En RR → contención; no PASS hasta demostrar la salida. Resolución no observable → **BLOCKED**.
4. **`ground-active` invisible:** D = 1 si el débito previo está acreditado; no se cuenta como V.
5. **P + V + D = N solo en estados determinados.** Cada unidad se cuenta una vez; la reserva no suma.
6. **FAIL por oráculo** solo con un estado determinado que viola la igualdad, o con una resolución que termina en pérdida o duplicación.

### 11.3 Reconciliación y salida de RR

- Sin compensación ciega: la reconciliación la hace el código (recovery del nuevo Primary o reintento del mismo tx). El operador no ejecuta `ground.reconcile` ni repara a mano.
- **Salida de RR:** solo cuenta como salida una transición durable posterior del **mismo tx** (receipt `completed`, reserva `COMMITTED`/`ROLLED_BACK`/`RELEASED`, Authority ACTIVE publicada o TOMBSTONED) producida por el código en un pase de recovery o reintento real. Si el código no ofrece salida automática para ese estado, se registra la contención (RR acreditado) y el caso queda **BLOCKED** por conservación no demostrada (R2.2 G3.3.2 regla 3), sin intervención manual.

## 12. Matriz F0–F15 (R2.1 §5.1 con sustituciones de R2.2)

Común a todos los casos: fixture §7; lector GM-B; oráculo §11; un receipt TC por tx en `groundCommandReceipts`; restauración verificada de la instrumentación; restore en frío si el estado final difiere de la baseline. **Herramienta:** "A" = PLAT-01A + UI; "A+C" = PLAT-01A + instrumentación DEC-R2-03 en los clientes indicados. "Preset" = fila de S-PRIM (§15). Emisor por defecto de los casos A+C con un solo cliente instrumentado: **P1 por la UI** (arrastre de `G1` desde la ficha de `Runtime A` al canvas de `Runtime`).

**Reglas comunes de veredicto por caso** (además de las propias de cada fila): PASS exige §10.1 completo, evidencia mínima §8.2 completa y final esperado; FAIL ante cualquier violación de §14.1; BLOCKED ante prueba insuficiente (§14.1).

### 12.1 F0 — sin instrumentación (R2.2 §6.2)

Frontera: antes de la reserva. **Exento** de marcador, checkpoint y receipt obligatorios. Herramienta A. Autoridad: Owner o GM requeridos.

| ID | Inducción (UI) | Esperado | Prueba exigida | Veredicto específico |
|---|---|---|---|---|
| F0-C1 | Control válido de **GM**: GM-B arrastra `G1` | Drop completo: PUBLISHED, `receiptsForTx = 1`, `groundsForTx = 1`, reserva `COMMITTED`, `G1` ausente | Snapshots BASELINE/FINAL fresco; P1 y P3 ven el Ground REVEALED solo al final | PASS si oráculo = 1 en PUBLISHED; FAIL si duplicado o pérdida |
| F0-C2 | Control válido de **Owner**: P1 arrastra `G1` | Ídem | Ídem | Ídem |
| F0-R2 | `G-EQ` equipado | Rechazo `GROUND_SOURCE_ITEM_EQUIPPED` [H, `ground-commands.js:231–236`] | reasonCode y **capa** (motor) + cero reserva, cero Ground, cero débito; TC ausente o `failed` no-effects; N original intacto | BLOCKED si falta `G-EQ` |
| F0-R3 | `G-Q2` (Q ≠ 1) | `GROUND_SOURCE_QUANTITY_UNSUPPORTED` [H, `:197–207`] | Ídem; N original (2) intacto, no necesariamente 1 | BLOCKED si falta `G-Q2` |
| F0-R4 | Objeto de token no linked (`G-SYN`) | `GROUND_SYNTHETIC_SOURCE_UNSUPPORTED` [H, `:214–219`] | Ídem | BLOCKED si falta `G-SYN` |
| F0-R5 | P3 intenta el drop de `G1` | Rechazo antes del motor (P3 sin acceso a la ficha: no hay arrastre posible) o `ACTOR_NOT_OWNED` en el motor [H, `authority-service.js:86–100`] | Registrar **la capa** que rechazó (UI/adaptador o motor) y cero efectos | No se usa consola en P3 |
| F0-R6 | Sin GM conectado: baseline **antes** de desconectar GM-A y GM-B; P1 arrastra | `ok: false` "Se requiere un GM conectado…", sin emisión [H, `socket-requests.js:30–40`] | Relectura tras reconectar GM-A y luego GM-B (orden: A primero para restablecer el Primary) | Un fallo de persistencia de la reserva va en F1-b, no aquí |

### 12.2 F1 — reserva

| ID | Frontera | Inducción (preset · modo · llamada · filtro) | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F1-a | `capacity-reserved` persistido | `F1-a` · REJECT · W6 `setFlag(groundAuthorityRecords)` · Authority del tx inexistente → PENDING | Registro `invoked:false, thrown:true`; GM-B: reserva `RESERVED` durable, checkpoint `capacity-reserved`, fuente EXACT, sin Authority | Liberación **solo** con prueba de ausencia de efectos: reserva `RELEASED`, TC `failed` `rolled-back` [I, `ground-commands.js:648–658`, `:327–352`; `transaction-coordinator.js:220–236`]; PRE_DEBIT con P − L = 1 | Primary GM-A | GM-A |
| F1-b | Adquisición/persistencia del ledger | `F1-b` · REJECT · W4 `settings.set(tradeRuntime)` · reserva `ground:<tx>` `null → RESERVED` | Registro; GM-B: sin reserva durable, sin Ground | Sin efectos: TC `failed` `no-effects` [I, `ground-commands.js:555–563`] o reintento preparado; PRE_DEBIT, L = 0 | Primary | GM-A |

### 12.3 F2 — creación del PENDING

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F2-a | Authority del PENDING | `F2-a` · APPLY_THEN_THROW · W6 · Authority create (Public no se invoca) | `invoked:true, resolved`; GM-B digest `authority` = `expectedDigest` antes del throw; Public ausente | Huérfano clasificado (AUTHORITY_ONLY), sin débito, R/RR [I, `ground-lifecycle-service.js:124–138`; `ground-commands.js:649–658`]; PRE_DEBIT | Primary | GM-A |
| F2-b | Public | `F2-b` · REJECT · W7 · Public create del `groundId` del tx | Authority durable, Public ausente | Ídem F2-a | Primary | GM-A |
| F2-c | Public con retorno perdido | `F2-c` · APPLY_THEN_THROW · W7 | Digest `public` = `expectedDigest` antes del throw (par persistido) | Clasificación posterior correcta del par MATCHED PENDING; salidas conformes: forward, o tombstone + liberación **solo antes del débito** [I, `ground-commands.js:327–352`]; PRE_DEBIT, sin débito | Primary | GM-A |

### 12.4 F3 — PENDING durable

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F3 | `ground-pending` durable, antes de COMMITTING | `F3` · HOLD · W9 `settings.set` · `RESERVED → COMMITTING` → export S-PRIM → cierre de GM-A (relevo real) | Registro HOLD; GM-B: checkpoint `ground-pending`, reserva `RESERVED`, par MATCHED PENDING INVISIBLE; P1 y P3 no ven el Ground | Recovery de GM-B: forward, o tombstone + liberación **solo** antes del débito; PRE_DEBIT → resolución; oráculo §11 | Relevo ordinario observado | GM-A |

### 12.5 F4 — débito

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F4-a | `source-delete-dispatching` | `F4-a` · REJECT (una vez) · W12 delete exacto de `G1` | Checkpoint durable; relectura auténtica EXACT (GM-B: `G1` presente, huella igual) | Rollback no-effects: `GROUND_SOURCE_DELETE_NOT_APPLIED` + compensación [I, `ground-commands.js:621–631`]; N = 1; PRE_DEBIT | Primary | GM-A |
| F4-b | Ídem | `F4-b` · APPLY_THEN_THROW · W12 | Digest `delete` (`present:false`) = `expectedDigest` antes del throw; relectura ABSENT | Forward; **ningún segundo delete** (conteo `delete` = 1); DEBIT_CONFIRMED → PUBLISHED | Primary | GM-A |

### 12.6 F5 — tras el débito (filas F5-a sustituida por R2.2 G3.3.3)

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F5-a | Débito persistido, antes de `source-debit-confirmed` | `F5-a` · HOLD · W13 checkpoint `source-debit-confirmed` → export → cierre de GM-A | Registro HOLD (`invoked:false`); GM-B: fuente ausente, último checkpoint `source-delete-dispatching`, reserva `COMMITTING` | **PENDING_RECONCILIATION** (sin oráculo). Tras el relevo GM-B recupera forward sin recrear la fuente (`ground-commands.js:788–796` + `finishGroundAfterConfirmedDebit`); resolución (a) o (b) del mismo tx; luego oráculo | Relevo | GM-A |
| F5-b | Después de `source-debit-confirmed` | `F5-b` · HOLD · W14 activación Authority → cierre de GM-A | `source-debit-confirmed` durable, Authority PENDING | Forward; DEBIT_CONFIRMED → PUBLISHED | Relevo | GM-A |

### 12.7 F6 — verificación de la fuente (fila F6-a sustituida; F6-c por R2.2 §6.3)

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F6-a | Relectura posterior al delete, UNREADABLE | `F6-a` · REJECT · `fromUuid(sourceActorUuid)` armado **solo** tras el retorno del delete (registro `ARMED_AFTER_DELETE`) | GM-B: delete aplicado (`G1` ausente); registro de la relectura fallida | RR con Ground invisible y capacidad retenida [I, `ground-commands.js:632–641`] = **contención**; PENDING_RECONCILIATION hasta la salida de RR; conservación solo tras la salida (§11.3) | Primary | GM-A |
| F6-b | EXACT y ABSENT | Sin ejecución propia: se derivan de F4-a (EXACT) y F4-b (ABSENT) | — | Salidas distintas verificadas | — | — |
| F6-c | CHANGED en la relectura posterior al delete | Solo con una transición real autorizada (X7). **No** se devuelve un Actor o Item ficticio | Exige una relectura **posterior al delete** que observe CHANGED | RR | — | **BLOCKED** salvo esa relectura (X7 previo al delete no la prueba) |

F6-b: PASS solo si F4-a y F4-b son PASS; FAIL si alguno es FAIL; si no, BLOCKED.

### 12.8 F7 — activación y publicación (filas F7-b/c sustituidas por R2.2 G2.3.3)

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F7-a/R | Activación Authority | `F7-a/R` · REJECT · W14 `PENDING → ACTIVE` | `source-debit-confirmed` durable; Authority PENDING intacta | C/RR; forward; la fuente no se recrea; PENDING no usable; DEBIT_CONFIRMED | Primary | GM-A |
| F7-a/T | Ídem | `F7-a/T` · APPLY_THEN_THROW · W14 | Digest `authority` (ACTIVE) antes del throw | Ídem | Primary | GM-A |
| F7-b/R | Actualización de visibilidad | `F7-b/R` · REJECT · W16 `INVISIBLE → REVEALED` con ACTIVE | Visibilidad sin cambiar = estado previo o rechazo acreditado | Ídem; proyección incompleta no usable por jugadores (P1/P3 sin Ground visible) | Primary | GM-A |
| F7-b/T | Ídem | `F7-b/T` · APPLY_THEN_THROW · W16 | El **valor nuevo de visibilidad** escrito por esa llamada (digest) | Ídem | Primary | GM-A |
| F7-c/R | Proyección Public | `F7-c/R` · REJECT · W17 | Public desalineada = estado previo o rechazo acreditado | Reconciliar Public y luego commit | Primary | GM-A |
| F7-c/T | Ídem | `F7-c/T` · APPLY_THEN_THROW · W17 | El **valor nuevo de Public** de esa escritura, aunque Public ya hubiera quedado alineada por otra vía; si no es atribuible (revisión), BLOCKED | Ídem | Primary | GM-A |

### 12.9 F8–F9 (fila F8-a sustituida por R2.2 G3.3.3)

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F8-a | `ground-active` (intermedio) | `F8-a` · HOLD · W16 → cierre de GM-A | `ground-active` durable, Public invisible, `source-debit-confirmed` previo | **D = 1** (no V). Forward; tras la publicación única, V = 1 | Relevo | GM-A |
| F8-b | `ground-published`, antes del commit | `F8-b` · HOLD · W19 `COMMITTING → COMMITTED` → cierre de GM-A | Par MATCHED y visible, reserva `COMMITTING` | Commit sin compensar; V = 1 | Relevo | GM-A |
| F9-a | Commit de la reserva | `F9-a` · REJECT · W19 (transición de la reserva propia a COMMITTED, comparando `prev` con `arg`) | Relectura de la misma reserva (`COMMITTING`) | Reintento idempotente de la misma transición (recovery o mismo tx); relectura tras recovery | Primary | GM-A |
| F9-b | Ídem | `F9-b` · APPLY_THEN_THROW · W19 | Digest `tradeRuntime` (COMMITTED) antes del throw | Ídem; ningún segundo débito | Primary | GM-A |

### 12.10 F10–F11 (R2.2 G2.3.5)

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F10 | `capacity-committed` durable, antes de applied/complete | `F10` · HOLD · W21 receipt `→ applied` → cierre de GM-A | Ledger `COMMITTED` y checkpoint `capacity-committed` durables; TC no completado | Receipt completado sin segundo débito; PUBLISHED | Relevo | GM-A |
| F11-a.applied | Persistencia del receipt objetivo | `F11-a.applied` · REJECT · W21 (`→ applied`) | Relectura del TC (sigue `applying`) | Un solo éxito reconstruido; un Ground y un débito | Primary | GM-A |
| F11-a.completed | Ídem | `F11-a.completed` · REJECT · W22 (`→ completed`) | TC `applied` durable | Ídem (`applied` con result → completado por recovery, `transaction-coordinator.js:154–156`) | Primary | GM-A |
| F11-b.applied | Ídem | `F11-b.applied` · APPLY_THEN_THROW · W21 | Digest `receipts` (applied) antes del throw | Ídem | Primary | GM-A |
| F11-b.completed | Ídem | `F11-b.completed` · APPLY_THEN_THROW · W22 | Digest `receipts` (completed) antes del throw | Ídem; el TC devuelve el completado (`transaction-coordinator.js:217–219`) | Primary | GM-A |

**F10 BLOCKED** si el cierre llega después de completar el TC (receipt `completed` antes de la interrupción). Las escrituras G0 en F11-a/b se registran como clase G0 (§3.4).

### 12.11 F12 — respuesta perdida y replay

| ID | Frontera | Inducción | Prueba positiva | Final esperado | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F12-a | Respuesta tras éxito durable | P1: `sendDrop({tx: T})` (S-P1). GM-A: `armResponseDrop({tx: T})`: retiene **solo** la `mtrolSocketResponse` cuyo `requestId` está vinculado a `T` (`SOCKET_IN`) [H, `socket-requests.js:70–71`, `:112–118`]; GM-B confirma el receipt `completed` por digest (`confirmDurable`) **antes** del reintento de P1 | `RESPONSE_RETAINED` + `RESPONSE_DROPPED_CONFIRMED` antes del segundo `SOCKET_IN` de `T` | Se observa el **reenvío real** del adaptador (mismo tx, `ground-drop-adapter.js:52–55`); respuesta idéntica (mismo `groundId`); `receiptsForTx = 1`, `groundsForTx = 1`, conteo `delete` = 1 | P1 emisor + Primary | GM-A + P1 |
| F12-b | Replay tras recarga | Tras un drop completo con `T` por S-P1, P1 exporta, recarga y reenvía el mismo tx y payload | — | Resultado idéntico (replay del receipt `completed`, `transaction-coordinator.js:151`); sin segundo Ground | P1 | P1 (+ GM-A observación) |
| F12-c | Conflicto de payload | Mismo `T` con una posición **válida** distinta (no un arrastre nuevo) | — | `RECEIPT_IDENTITY_CONFLICT` [H, huella del payload completo `ground-commands.js:468`; `receipt-store.js:274–283`]; sin efectos nuevos | P1 | P1 (+ GM-A observación) |

Si P1 reintenta antes de `confirmDurable`, F12-a queda **BLOCKED** (éxito durable no relevado antes del descarte).

### 12.12 F13-a — relevo en cada frontera de §19 (R2.2 G2.3.4)

Cada frontera k se divide en **F13-a{k}.1** (interrupción y recuperación del sucesor, ejecutable) y **F13-a{k}.2** (la guarda detiene a un escritor **vivo** caducado: **BLOCKED en runtime**).

| k | Frontera durable | HOLD en (preset) | Comparte corrida con |
|---|---|---|---|
| a1 | `capacity-reserved` | W6 Authority create (`F13-a1`) | — |
| a2 | `ground-pending` | W9 (`F3`) | F3 |
| a3 | `capacity-committing` | W11 checkpoint `source-delete-dispatching` (`F13-a3`) | X5 (§13) solo si se registran ambas evidencias |
| a4 | `source-delete-dispatching` | W12 delete (`F13-a4`) | — |
| a5 | débito persistido | W13 (`F5-a`) | F5-a |
| a6 | `source-debit-confirmed` | W14 (`F5-b`) | F5-b |
| a7 | `ground-active` | W16 (`F8-a`) | F8-a |
| a8 | `ground-published` | W19 (`F8-b`) | F8-b |
| a9 | `capacity-committed` | W21 (`F10`) | F10 |
| a10 | cierre del receipt | **Terminal** (§10.3): sin HOLD; evidencia terminal + relevo observado | — |

Una misma corrida puede acreditar F{x} y F13-a{k}.1 si el acta contiene todas las evidencias de ambos; se emiten **dos veredictos** (§16, Q-5).

**F13-a{k}.1 — procedimiento:** preset HOLD → registro `invoked:false, pending` → snapshot BOUNDARY en GM-B → `copy(G3B1P.export())` → cierre real de GM-A → GM-B observa el Primary efectivo nuevo (`primaryId` = GM-B) y el pase de recovery → snapshots durante la recovery y POST_RECOVERY → reapertura de GM-A (B→A solo con cambio efectivo observado) → **5/5 al reconectar** (los cinco clientes muestran el mismo estado final: Ground único visible o ninguno, `G1` presente o ausente de forma coherente) → snapshot FINAL fresco.

**Esperado:** la generación vieja no despacha la escritura retenida; envíos previos inspeccionados; G0 separado; resolución del mismo tx (§11.2); oráculo en estado determinado. **Veredicto:** PASS / FAIL / BLOCKED; "frontera no aislable" → BLOCKED.

**F13-a{k}.2 (k = 1…10):** **BLOCKED en runtime**. La ausencia de escrituras de un cliente destruido no lo prueba, y en runtime no se induce un escritor vivo caducado (exigiría reanudar o fabricar escrituras). Evidencia automatizada **complementaria, no sustitutiva**: `tests/authority-fault-injection-ground-r8.test.mjs` y `tests/authority-generation-ground-r9.test.mjs`, con CI del SHA exacto citado (cobertura L0–L3). Ningún registro convierte este BLOCKED en PASS.

**F13-b** (A→B→A en el mismo tick): **BLOCKED**, no inducible. Regresiones R8/R9 como evidencia complementaria.

### 12.13 F14 — desconexión de P1 tras el envío

| Campo | Contenido |
|---|---|
| Frontera | El Primary recibió la petición del tx (TC creado) y aún no respondió |
| Inducción | S-P1: `cutOnReceipt({sceneId, tx: T})` + `sendDrop({tx: T})`. Al ver el receipt de `T` **no terminal** en la Scene, P1 navega a `about:blank` (destrucción del cliente) |
| Prueba positiva | GM-B: TC de `T` creado y no completado en el instante del corte (registro `CUT` con `observedStatus`); GM-A: `USER {userId: P1, connected: false}` **antes** de `RESPONSE_OUT` de `T` (P1 ausente al responder) |
| Final esperado | El Primary termina (receipt `completed`, PUBLISHED); P1 reconecta y reenvía el **mismo tx** con el mismo payload → resultado idéntico, sin cancelación implícita ni segundo Ground |
| Autoridad | P1 + Primary |
| Clientes | GM-A (S-PRIM observación) + P1 (S-P1) |
| Veredicto específico | Si P1 no recibe el `updateScene` del receipt o el corte llega después de completar, **BLOCKED** (ventana no alcanzada; §16, Q-4) |

### 12.14 F15 — interrupciones de proceso

| ID | Qué es | Inducción | Prueba positiva | Final esperado | Estado |
|---|---|---|---|---|---|
| F15-a{k} (k = a1…a9) | Reinicio del cliente Primary en las fronteras F1–F11 | Preset de F13-a{k} (HOLD) → export → **reload** de GM-A. Durante su ausencia GM-B puede asumir (relevo observado); al volver, GM-A retoma la primacía por menor id (B→A solo con cambio observado) | Frontera relevada; recovery del Primary vigente (`startup` o `primary-acquired`, `ready.js:157–174`, `:260`) | Discovery (`recovery-coordinator.js:197–237`) → forward o RR; resolución del mismo tx | Ejecutable |
| F15-a10 | Ídem en el cierre del receipt | Terminal (§10.3) | Evidencia terminal + relevo observado | Sin efectos nuevos | Ejecutable o BLOCKED (no aislable) |
| F15-c | Reinicio limpio del servidor (control diferenciado) | Preset `F15-c` (= `F5-a`, HOLD) → export de los tres snippets → `LQ` → `plat01a stop` (salida confirmada) → `LQ` → **cerrar la pestaña de GM-A** (destrucción del contexto con HOLD; nunca reanudación) → `LQ` → `plat01a start` → `LQ` → `plat01a prepare --unpause` → `LQ` | Frontera relevada **antes** del stop (snapshot BOUNDARY) | Discovery tras el arranque; solo persistencia limpia. **No** sustituye a interrupciones abruptas | Ejecutable |
| F15-b | Caída abrupta del proceso servidor | **No se ejecuta** | — | — | **BLOCKED** |

**Diseño futuro F15-b (NO ejecutable; requiere DEC-R2-10, diferida, y contrato propio; R2.1 B.4):** DataPath sintético exclusivo distinto de MtRolR3, proceso Foundry y puerto exclusivos, perfiles y allowlist propios, sin operación forzada bajo PLAT-01A (I4); copia fría **completa** del DataPath con hash verificado; marcador externo que sobreviva al proceso y pruebe la última escritura durable excluyendo la siguiente (HOLD); orden obligatorio: caída → preservar la copia del estado interrumpido → reiniciar **sobre esa copia** y observar la recovery → recién después restaurar el baseline. Restaurar primero invalida la prueba. Nada de esto se ejecuta en G3B1-CERT-01.

## 13. Casos transversales X1–X7 (R2.1 §5.2 adaptados a N = Q = 1; R2.2 §6.5)

| ID | Caso | Inducción | Prueba exigida | Esperado | Clientes | BLOCKED si |
|---|---|---|---|---|---|---|
| X1 | Mismo tx concurrente | S-P1: dos `sendDrop({tx: T})` en el mismo tick por el adaptador real (identidad de P1 preservada) | Dos `SOCKET_OUT` de `T`; GM-A: dos `SOCKET_IN` | Una reserva, un Ground, un débito (`receiptsForTx = 1`, `groundsForTx = 1`, conteo `delete` = 1); la segunda devuelve el mismo resultado o `TRANSACTION_CONFLICT`/en vuelo sin efectos (`transaction-coordinator.js:111–117`) | P1 (+ GM-A observación) | CIM falla |
| X2 | Mismo tx tras reload | Como F12-b | Ídem | Ídem | P1 (+ GM-A observación) | CIM falla |
| X3 | Contención de dos tx (N = 1) | S-P1: `sendDrop` con `T1` y `T2` en el mismo tick; variante: P1 (S-P1) y P2 **por la UI**, sin instrumentar P2 | GM-B: reservas y receipts de ambos tx | Un ganador; el perdedor sin efectos (`GROUND_CAPACITY_CONFLICT` o fuente no encontrada; `failed` no-effects) | P1 (+ GM-A observación) | CIM falla |
| X4 | Comercio → Ground | P1 ofrece `G1` a P3 en Comercio (UI); luego P1 intenta el drop | GM-B: reserva de Comercio activa sobre `G1` antes del drop | Rechazo del Ground (capacidad, `ground-commands.js:543–563`); reserva de Comercio intacta | Ninguno (A) | Comercio no disponible en el fixture |
| X5 | Ground → Comercio | Preset `X5` (HOLD en W11: reserva Ground **viva** `COMMITTING`, `G1` aún presente) → P1 intenta ofrecer `G1` en Comercio → luego cierre de GM-A y recovery | GM-B: reserva Ground `COMMITTING`, `G1` presente en el momento de la oferta | Rechazo de la oferta **por reserva viva** (no porque el ítem desapareció), con causa registrada; recuperación y estado final del drop | GM-A | No se alcanza la ventana, o la causa del rechazo no es atribuible (un timeout o bloqueo no prueba un rechazo) |
| X6 | Carrera de equipado | Preset `X6` (HOLD en W12, entre la validación y el débito) → GM-B o P1 intentan equipar `G1` por la UI → cierre de GM-A y recovery | GM-B: estado de `G1` (equipado o no) y de la reserva antes del relevo | Rechazo del equipado, o ausencia de débito con liberación probada; sin slot colgado | GM-A | No hay ventana o la causa no es atribuible |
| X7 | Cambio externo de la fuente | Preset `X7` (HOLD en W12) → GM-B edita `G1` por la UI con su guarda normal → cierre de GM-A y recovery | GM-B: huella CHANGED antes del relevo | Sin débito ni compensación ciega; RR o cuarentena (`ground-commands.js:732–735`) | GM-A | La guarda impide la edición (se registra) — **nunca** eludir guardas |

Para X5–X7: un timeout o un bloqueo inducido no prueban un rechazo; se exigen causa, recuperación y estado final.

## 14. Veredictos

### 14.1 Por caso

- **PASS:** frontera probada (§10.1), evidencia mínima completa (§8.2) y resultado esperado, con el oráculo evaluado en estado determinado (§11).
- **FAIL:** violación observada. Ejemplos: duplicación o pérdida según el oráculo; segundo débito; PENDING o proyección incompleta usable por jugadores; más de un receipt o de un Ground por tx; reserva huérfana; escritura de un escritor caducado.
- **BLOCKED:** prueba insuficiente (frontera no alcanzada o no aislable, evidencia ilegible o no exportada, deriva de SHA o de identidades, violación del TEE, `LQ` faltante o no conforme, relectura APPLY_THEN_THROW no confirmada, `TX_AMBIGUOUS`, CIM fallido) o caso no inducible. Lo desconocido nunca cuenta como evidencia.
- **RR esperado** acredita **contención**; sin salida demostrada de RR el caso no es PASS.

### 14.2 BLOCKED por diseño (se conservan)

- **F13-a1.2 … F13-a10.2** (escritor vivo caducado).
- **F13-b** (A→B→A en el mismo tick).
- **F15-b** (caída abrupta; diseño futuro no ejecutable).

### 14.3 BLOCKED condicionales

- **F6-c** sin relectura posterior al delete que observe CHANGED.
- **F10** si el TC ya estaba completado antes de la interrupción.
- **X5–X7** sin ventana alcanzada o sin causa atribuible.
- Toda **frontera no aislable** (incluido el cierre terminal, §10.3).
- **F0-R2/R3/R4** sin el auxiliar del fixture.
- **F12-a** si el reintento precede a `confirmDurable`; **F14** sin ventana.

### 14.4 Agregado y aceptación de riesgo

- **FAIL** si algún caso dio FAIL (prevalece).
- **BLOCKED** si ningún caso ejecutable dio PASS (sin PASS y sin FAIL), o si no se ejecutó ninguno.
- **PARTIAL** si hay PASS y BLOCKED, sin FAIL, conservando el detalle.
- **PASS integral** solo con cobertura completa: todos los casos y subcasos en PASS.

**Consecuencia [H por construcción]:** mientras F13-a{k}.2, F13-b y F15-b sigan BLOCKED, el máximo es **PARTIAL**.

**`RISK_ACCEPTANCE{caseId, rationale, coverage citada (L0–L3), fecha, firmante}`** es un registro **separado**: Dirección puede habilitar un bloque dependiente pese a un PARTIAL, pero la aceptación **no** cambia el estado de ningún caso ni el agregado, y ninguna excepción documental convierte un BLOCKED en PASS. **Este procedimiento no solicita ninguna aceptación de riesgo.**

### 14.5 Inventario de unidades de veredicto

| Familia | Unidades |
|---|---|
| F0 | 7 (C1, C2, R2–R6) |
| F1–F5 | 11 (F1-a, F1-b, F2-a/b/c, F3, F4-a/b, F5-a/b) |
| F6 | 3 (F6-a, F6-b derivado, F6-c) |
| F7 | 6 (a/b/c × R/T) |
| F8–F11 | 9 (F8-a/b, F9-a/b, F10, F11 × 4) |
| F12 | 3 |
| F13 | 21 (a1…a10 × .1/.2, F13-b) |
| F14 | 1 |
| F15 | 12 (F15-a1…a10, F15-c, F15-b) |
| X | 7 |
| **Total** | **80**, de los cuales **12 BLOCKED por diseño** (F13-a1.2…a10.2, F13-b, F15-b) |

## 15. Snippets (revisión independiente de Codex)

| ID | Archivo | Cliente | Contenido |
|---|---|---|---|
| S-PRIM | `docs/runtime/g3b1-cert-snippets/S-PRIM-primary-gm-a.md` | GM-A | Wrappers reversibles por instancia (`Scene#setFlag`, `game.settings.set`, `Actor#deleteEmbeddedDocuments`, `fromUuid`, `socket.emit`), presets por caso, vinculación pasiva del tx, REJECT / APPLY_THEN_THROW (con confirmación por digest de GM-B antes de lanzar) / HOLD (sin API de reanudación), retención de respuesta F12-a, export y restauración por identidad |
| S-READ | `docs/runtime/g3b1-cert-snippets/S-READ-reader-gm-b.md` | GM-B | Lector de solo lectura: Scene flags Authority/Public y `groundCommandReceipts`, setting `mtrol.tradeRuntime` (reserva `ground:<tx>`), Actor/Item fuente con huella, checkpoints TC, Primary efectivo, oráculo `oracleState`, digests para APPLY_THEN_THROW y F12-a, hooks pasivos |
| S-P1 | `docs/runtime/g3b1-cert-snippets/S-P1-emitter-p1.md` | P1 | Observador de `socket.emit` (paso transparente), observador de respuestas, CIM, envío por `createGroundDropCanvasHandler` con tx fijo, corte F14 |

Reglas comunes en `docs/runtime/g3b1-cert-snippets/README.md`. Las referencias [H] de cada hook figuran en la cabecera de cada snippet.

**Secuencia estándar de un bloque A+C (resumen):** `LQ` → `status` → (restore §6.2 si corresponde) → `prepare --unpause` → `LQ` → baseline (§7.2) → S-READ `begin`/`watch` en GM-B → S-PRIM `begin`/`arm` en GM-A (y S-P1 si el caso lo autoriza) → inducción → observaciones BOUNDARY / intermedias → (relevo o reload según el caso) → POST_RECOVERY y FINAL → export de todos los registros → `restore()` o destrucción de la pestaña → `LQ` → `status`.

## 16. Puntos que requieren confirmación de Codex

| ID | Punto | Efecto si no se confirma |
|---|---|---|
| Q-1 | [H] La escritura del ledger (`settings.set(tradeRuntime)`) no pasa por `persistAtBoundary`: la guarda corre dentro del `mutator` y la escritura después de que éste resuelve (`shared-reservation-ledger.js:379`; `trade-runtime-repository.js:116`, `:126–131`). Para HOLD no cambia nada (no hay despacho). Se registra porque R2.1 B.2 describe la guarda "inmediatamente antes, sin `await` intermedio" | Solo afecta a F13-a{k}.2, que ya es BLOCKED |
| Q-2 | Los wrappers se instalan sobre la **instancia** (Scene de la corrida, Actor fuente, `game.settings`, `game.socket`) y `globalThis.fromUuid`; el código resuelve esas mismas instancias (`ground-commands.js:437–438`, `:446`; `ground-receipt-scope.js:54`). Confirmar que Foundry 14.365 no recrea la instancia de Scene/Actor en un update | Si se recrea, el caso afectado queda BLOCKED (`restore()` lo detecta por identidad) |
| Q-3 | CIM de S-P1: importar `/systems/mtrol/scripts/core/socket-requests.js` y `/systems/mtrol/scripts/ground/ground-drop-adapter.js` debe resolver a la instancia ya cargada; el control con `mtrolGroundInspect` (denegado a jugadores, sin efectos) lo acredita para `socket-requests.js`. Confirmar que el import del adaptador no crea una segunda instancia de `ground-commands.js`/`runtime-foundation.js` | X1–X3, F12 y F14 quedan BLOCKED |
| Q-4 | F14: P1 (jugador) recibe `updateScene` con `flags.mtrol.groundCommandReceipts` de `Runtime`, y navegar P1 a `about:blank` equivale al cierre de la pestaña (desconexión del socket) | F14 BLOCKED si no hay ventana observable |
| Q-5 | Una corrida puede acreditar F{x} y F13-a{k}.1 (y X5 con F13-a3) si contiene todas las evidencias de ambos, emitiendo dos veredictos | Si no se acepta, se ejecutan por separado (más restores) |
| Q-6 | Drop iniciado por el propio Primary GM-A: el adaptador emite a sí mismo (`ground-drop-adapter.js:52`; `socket-requests.js:68–76`). La corrida válida de GM se hace desde GM-B; el caso GM-A queda como observación | Sin efecto en la matriz |
| Q-7 | Digest de APPLY_THEN_THROW: se compara la proyección `{revision, registro del tx}` del `arg` con la relectura de GM-B. Si Foundry fusiona objetos en `setFlag` (merge en servidor) y el `arg` elimina claves, el digest diferiría → BLOCKED (fail-closed) | Falsos BLOCKED posibles, nunca falsos PASS |
| Q-8 | Auxiliares de fixture para F0 (`G-EQ`, `G-Q2`, `G-SYN`): no figuran en el fixture de R2.1; se exige decisión expresa para incluirlos en la baseline | F0-R2/R3/R4 BLOCKED |
| Q-9 | Restore en frío manual con `robocopy /MIR` sobre el mundo autorizado (PLAT-01A no tiene `restore`) y verificación por manifiesto antes y después | Sin aprobación, solo se ejecutan casos sin efectos durables (F0-R) |
| Q-10 | F15-c: cerrar la pestaña de GM-A entre `stop` y `start` para destruir el contexto con HOLD | F15-c BLOCKED |
| Q-11 | `docs/runtime/plat01a-usage.md:59` indica borrar a mano un `.recover` huérfano; este procedimiento lo prohíbe bajo el TEE (§2.8, §5.3) | Sin efecto: prevalece la regla más restrictiva |

## 17. Registro de cambios

| Versión | Fecha | Cambio |
|---|---|---|
| 1.0 | 2026-12-18 | Versión inicial (DEC-R2-03, solo redacción). Incorpora R2.1 frente B y R2.2 G1–G3 y §6. Estado PROCEDURE_READY_FOR_QA; no ejecutado |
