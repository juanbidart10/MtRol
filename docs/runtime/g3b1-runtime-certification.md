# G3B1-CERT-01 — Procedimiento de certificación runtime G3B.1 (Ground destructivo, Q = 1)

| Campo | Valor |
|---|---|
| Procedimiento | **G3B1-CERT-01** |
| Versión del procedimiento | **1.2** (R3 del procedimiento: resuelve exclusivamente B-P1-02 y B-P1-04, abiertos tras la QA de R2; §17.2). Base: v1.1 (R2; §17.1) · snippets `g3b1-snippets/3` |
| Estado | **PROCEDURE_READY_FOR_QA** (v1.2). **No ejecutado.** No se ejecuta sin QA específica favorable de Codex + GO runtime de Dirección (§4). El restore en frío (§6.2) **no está autorizado** (Q-9) |
| Base documental | `develop` `adc9d5c` |
| Diseño fuente | `WAVE2-FUNCTIONAL-DECOUPLING-01-R2.1` (frente B: B.1–B.6, §3, §5) con las cláusulas sustitutivas de `R2.2` (G1, G2, G3, §6, §7). QA preventiva de diseño de Codex: PASS |
| Decisiones | DEC-R2-02 (delta documental G6) y DEC-R2-03 (exclusivamente redactar este procedimiento y sus snippets), ambas concedidas por Dirección el 2026-12-18. DEC-R2-11 diferida (no aplica al frente B). G3B1-CERT-01 R2 autorizado por Dirección (solo documentación, solo hallazgos B-P1-01…B-P2-06 y Q-1…Q-11 de Codex). G3B1-CERT-01 R3 autorizado por Dirección (solo documentación, solo B-P1-02 y B-P1-04) |
| Investigación de motor relacionada | `LEDGER-AUTH-01` (DESIGN_READY_FOR_PREVENTIVE_QA, **no implementada**): investigación independiente de la frontera del ledger (B-P1-01). Este procedimiento la referencia; no corrige el motor (§9.1) |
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
- §9: mapa de escrituras del Primary (base de todos los filtros). §9.1: **excepción de autoridad del ledger** (B-P1-01).
- §10–§11: prueba positiva de frontera, modos, oráculo de conservación y reconciliación.
- §12–§13: matriz F0–F15 y X1–X7.
- §14: veredictos por caso y agregado; `RISK_ACCEPTANCE`.
- §15: snippets. §16: puntos de Codex con su dictamen (Q-1…Q-11) y el tratamiento en v1.1. §17: registro de cambios (§17.1 v1.1 y §17.2 v1.2: mapa hallazgo → cambio).

---

## 1. Alcance y garantías declaradas

**Objetivo.** Certificar en runtime el G3B.1 ya implementado (drop destructivo a Ground con Q = N = 1): transacción coordinada por el `TransactionCoordinator` en la Scene, reserva en el ledger compartido, par Authority/Public, débito de la fuente, recovery durable y relevos de Primary. **No se reimplementa nada.**

**Incluido:** matriz F0–F15 con todos sus subcasos (§12), casos transversales X1–X7 (§13), ejecuciones válidas de GM y de Owner y denegaciones.

**Excluido:** pickup, stacks y cantidades parciales (G3B.2; los ejemplos de §19 de la auditoría con Comercio 4 de 5 y Ground 3 quedan como futuros G3B.2), G3B.3 (equipados y sintéticos como fuente admitida), Gate 2 de PLAT-01B, PLAT-01B en general (no participa: PLAT-01A solo opera el entorno), caída abrupta del servidor (F15-b, BLOCKED).

**Garantía declarada (no se afirma más):** fencing local + recovery durable, **sin CAS ni fencing servidor** (ADR 0001; R2.2 G2.6). Una escritura ya enviada a Foundry no se cancela. El procedimiento observa el cliente donde está instalado cada wrapper; no observa el servidor.

**Excepción declarada: ledger compartido (`tradeRuntime`).** El fencing local descrito arriba (guarda inmediatamente antes del despacho) **no** rige para las escrituras de `game.settings.set("mtrol", "tradeRuntime", …)`: la guarda corre **dentro del mutador asíncrono**, la escritura ocurre **después de un `await`** y **no se revalida la autoridad al despachar**; esas escrituras no pasan por `persistAtBoundary` [H, Codex B-P1-01; §9.1]. Para el ledger el procedimiento solo declara recovery durable del sucesor; no declara que la guarda detenga a un escritor vivo caducado. La guarda de `Scene#setFlag` **no se extrapola** al ledger. Ver §9.1 y `LEDGER-AUTH-01` (investigación independiente del motor, no implementada).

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
| P1 | S-P1: observador de `socket.emit` (paso transparente), captura del intent previa al envío, envío por el adaptador real, **reenvío por el servicio real** `requestPrimaryGM` con la captura vinculada y procedencia acreditada (§12.11.1; sujeto a autorización, si no BLOCKED), corte F14 | **Solo** X1–X3, F12, F14 (nunca F15-c) |
| GM-B | S-READ: **solo lectura** (snapshots, digests, hooks pasivos) | Todos |
| P2, P3 | **Ninguna** (no se infiere permiso para P2) | — |

### 3.4 Clases de escritura en los relevos (R2.2 G2.3.4)

El acta clasifica toda escritura cercana a un relevo en una de tres clases:

1. **Envíos previos:** llamadas con `invoked: true` en el registro de S-PRIM antes del corte. Son ambiguas: se inspeccionan con GM-B y **no** se atribuyen a la generación nueva. Las de `tradeRuntime` se marcan además como **envío del ledger sin fencing** (excepción §9.1): su guarda corrió dentro del mutador, antes de un `await`.
2. **Excepción G0:** el TC marca su propio receipt sin validar autoridad al interrumpirse la operación viva (`documentedException("receipt:g0-live-interrupted", …)`) [H, `scripts/runtime/transaction-coordinator.js:216–248`]. En REJECT y APPLY_THEN_THROW es **esperable** (la operación viva recibe la excepción) y se registra aparte; **no** es una violación de autoridad. Con HOLD no es esperable: la operación retenida no llega al `catch`; si aparece una escritura G0 del cliente viejo, se registra y se analiza.
3. **Relevo efectivo:** escrituras del nuevo Primary tras el cambio observado (recovery).

### 3.5 Corridas obligatorias de GM, Owner y denegaciones

- **GM válida:** la realiza **GM-B** por la UI (GM no Primary). [I] Un drop iniciado por el propio Primary GM-A emite la petición con `targetGMId` igual a sí mismo (`scripts/core/socket-requests.js:68–76`; el adaptador no tiene camino local, `scripts/ground/ground-drop-adapter.js:52`), y no está verificado que Foundry entregue un mensaje de socket a su emisor. Ese camino se registra como observación (§16, Q-6), no como requisito. Codex confirmó (Q-6): el control válido de GM lo hace GM-B; GM-A solo observación.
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
7. Para cada caso de F13-a{k}.2: CI verde del SHA exacto con `authority-fault-injection-ground-r8` y `authority-generation-ground-r9` citados (evidencia complementaria, §12.12). Para las fronteras del ledger (k = 2, W9; k = 8, W19; y W4 por equivalencia) esa evidencia **no cubre** la escritura de `tradeRuntime` (§9.1); se cita igual, como no cubriente.
8. **Restore en frío:** permiso **separado** de Dirección para restaurar (Q-9 **no autorizado** en v1.1 ni en v1.2). Sin ese permiso no se ejecuta ningún restore (§6.2) y solo son ejecutables los bloques sin efectos durables (F0-R); el primer bloque con efectos dejaría la baseline alterada y todos los siguientes quedarían **BLOCKED** (§7.2).
9. **Reenvío autorizado** (§12.11.1): autorización expresa (QA de Codex + GO) de la vía de reenvío por `requestPrimaryGM` desde S-P1. Aun autorizada, cada reenvío exige **procedencia acreditada** en P1 (`provenance`, sin `RESEND_REFUSED`) y en el Primary (`REPLAY_PROVEN`); si no, el caso es BLOCKED. Sin la autorización, F12-b, F12-c, X2 y el replay de F14 quedan **BLOCKED** (repetir el gesto del adaptador no llega al coordinador tras el débito).
10. Aprobación expresa de la baseline con los auxiliares `G-EQ`, `G-Q2`, `G-SYN` (Q-8). Sin ella, F0-R2, F0-R3 y F0-R4 quedan **BLOCKED**; el resto no se ve afectado.

Si falta cualquiera de 1–7, nada se ejecuta. Si falta 8, 9 o 10, solo quedan BLOCKED las unidades indicadas en cada punto.

## 5. Exclusión operativa: TEE y consulta `LQ` (R2.1 B.1 sustituido por R2.2 G1)

### 5.1 Turno exclusivo del entorno (TEE)

Control **operativo** documentado, no un lock técnico. `prepare` de PLAT-01A libera su lock al terminar [H, `tools/qa/lib/harness.mjs:105–139`]: no serializa la sesión manual siguiente, y no se fabrica un lock de PLAT-01A.

- **Adquisición:** registro en el acta (inicio, `TARGET_SHA`, operador, confirmación de Juan) → `LQ` (momento 1) → `plat01a status` → confirmación de que no hay corridas PLAT-01B ni otras sesiones de agentes sobre el entorno → recién entonces `backup` y `prepare`.
- **Durante:** solo actúan los contendientes previstos por el caso; sin ejecuciones paralelas; sin acciones sobre el fixture fuera del caso. `LQ` y `plat01a status` antes y después de cada bloque y de cada comando PLAT-01A.
- **Liberación:** exportar la evidencia → restaurar si corresponde **y solo con el permiso separado de §4.8** (§6.2) → `plat01a stop` con salida confirmada → `LQ` (momento 4) → cierre del acta.

**Bloque** = un caso o subcaso completo (preparación, inducción, observación, recovery, export, restauración de la instrumentación).

### 5.2 `LQ` — consulta de exclusión de solo lectura

- **Objetivo:** `<stateDir>\plat01a.lock` y `<stateDir>\plat01a.lock.recover` [H, nombres en `tools/qa/lib/process.mjs:7`, `:15–16`]. `stateDir` es el de la config autorizada de PLAT-01A (el mismo que usa `acquireLock`; C0 lo informa en `evidence.stateDir`, `tools/qa/lib/config.mjs:191`) y se copia **literalmente** en el acta.
- **Cómo:** consola PowerShell del operador, solo lectura. Solo `ItemNotFoundException` **en el primer `Get-Item`** (antes de detectar presencia) acredita ausencia. Si la presencia ya se detectó y la lectura posterior (hash o contenido) falla, **incluso con `ItemNotFoundException`** (el lock desapareció entre `Get-Item` y `Get-Content`), el resultado es `UNREADABLE` con `fase: AFTER_PRESENT` (lectura incierta), nunca `ABSENT`. Cualquier otro error también es `UNREADABLE`:

```powershell
# G3B1-CERT-01 · LQ (solo lectura). $stateDir se copia literal de la config de PLAT-01A.
$stateDir = '<stateDir literal>'; $momento = '<momento>'
foreach ($f in 'plat01a.lock', 'plat01a.lock.recover') {
  $p = Join-Path $stateDir $f
  $seen = $false                                   # presencia detectada por el primer Get-Item
  try {
    $i = Get-Item -LiteralPath $p -ErrorAction Stop
    $seen = $true
    $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256 -ErrorAction Stop).Hash
    $c = Get-Content -LiteralPath $p -Raw -ErrorAction Stop
    [pscustomobject]@{ momento = $momento; archivo = $f; estado = 'PRESENT'; size = $i.Length
      mtime = $i.LastWriteTimeUtc.ToString('o'); sha256 = $h; contenido = $c } | ConvertTo-Json -Compress
  } catch [System.Management.Automation.ItemNotFoundException] {
    if ($seen) {                                   # desapareció tras detectar presencia: lectura incierta
      [pscustomobject]@{ momento = $momento; archivo = $f; estado = 'UNREADABLE'; fase = 'AFTER_PRESENT'
        error = $_.Exception.Message } | ConvertTo-Json -Compress
    } else {                                       # ausencia inicial: única vía de ABSENT
      [pscustomobject]@{ momento = $momento; archivo = $f; estado = 'ABSENT' } | ConvertTo-Json -Compress
    }
  } catch {
    [pscustomobject]@{ momento = $momento; archivo = $f; estado = 'UNREADABLE'
      fase = $(if ($seen) { 'AFTER_PRESENT' } else { 'INITIAL' }); error = $_.Exception.Message } | ConvertTo-Json -Compress
  }
}
```

Prohibido borrar, mover, renombrar, abrir para escritura o cambiar permisos.

- **Registro:** `{momento, archivo, estado: ABSENT | PRESENT | UNREADABLE, fase (INITIAL | AFTER_PRESENT, solo en UNREADABLE), sha256, contenido, mtime}`.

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
| UNREADABLE o lectura incierta (incluida `fase: AFTER_PRESENT`: presencia detectada y lectura posterior fallida) | Bloque **BLOCKED `TEE_LOCK_UNREADABLE`**. Sin borrado. Una `AFTER_PRESENT` **nunca** se registra como ABSENT |
| `.recover` PRESENT | Ídem `TEE_LOCK_PRESENT` (recuperación en curso o abandonada). **Nunca** se borra un `.recover` bajo el TEE: se bloquea y se escala a Dirección (Q-11) |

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
- El acta registra el nombre del backup, el SHA-256 de `manifest.json`, el número de archivos del manifiesto (> 0) y el `C5` PASS de un `status` posterior. Esos valores son la **identidad** contra la que se verificaría cualquier restore (§6.2, paso 4).

### 6.2 Restore en frío (manual; PLAT-01A no tiene comando `restore`) — **NO AUTORIZADO (Q-9)**

> **Compuerta.** Codex dictaminó que el espejo de v1.0 no se autoriza (Q-9, B-P1-03). En v1.1 el texto del restore se conserva **solo como procedimiento revisable**: **no se ejecuta ninguna restauración** sin un **permiso separado y escrito de Dirección** posterior a una QA favorable de Codex sobre esta sección (§4.8). Sin ese permiso, el operador se detiene antes del paso 1 y el bloque siguiente que necesite baseline queda **BLOCKED**.

[H] `COMMANDS = ["status", "backup", "start", "stop", "prepare"]` (`tools/qa/lib/harness.mjs:12`). El restore es manual, exclusivo del mundo sintético y en este orden. **Regla general: ante cualquier incertidumbre se bloquea antes de copiar** (ningún paso posterior compensa una duda anterior).

1. `LQ` (momento 3) conforme.
2. `plat01a stop` con exit 0 y `STOP` PASS; `plat01a status` → `SERVER_DOWN` (servidor detenido confirmado).
3. **Evidencia del bloque exportada antes** de restaurar: registros S-PRIM / S-READ / S-P1, informes PLAT-01A, capturas y una **copia de solo lectura del mundo final** a `<reportRoot>\G3B1-CERT-01\<runId>\<bloque>\world-final\` con hash por archivo.
4. **Verificación del respaldo elegido, antes de cualquier copia** (solo lectura). Entradas copiadas **literalmente del acta** (§6.1, §8.1): nombre del backup, SHA-256 de su `manifest.json` y destino autorizado. Exige, en este orden: (a) **identidad**: el directorio es exactamente el backup del acta y el SHA-256 de su `manifest.json` coincide con el del acta; (b) `schema`/`worldId` correctos; (c) **inventario no vacío**; (d) **rutas canónicas confinadas** bajo `world\` (sin rutas absolutas, `..`, `:` ni duplicados por mayúsculas) y **sin enlaces, junctions ni puntos de reparse** en el backup ni en sus ancestros; (e) tamaño y SHA-256 de cada archivo; (f) **inventario exacto en ambos sentidos**: ningún archivo del manifiesto falta y ningún archivo del disco sobra.

```powershell
# G3B1-CERT-01 · verificación de respaldo (solo lectura). Todo valor entre <> se copia literal del acta.
$ErrorActionPreference = 'Stop'
$bk        = '<backupRoot>\<nombre del backup registrado en el acta>'
$actaName  = '<nombre del backup registrado en el acta>'
$actaMfSha = '<SHA-256 de manifest.json registrado en el acta>'
function Test-NoReparse([string]$path, [string]$stopAt) {
  $cur = Get-Item -LiteralPath $path -Force
  while ($cur) {
    if ($cur.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "punto de reparse/enlace: $($cur.FullName)" }
    if ($stopAt -and $cur.FullName.TrimEnd('\') -ieq $stopAt.TrimEnd('\')) { break }
    $cur = if ($cur -is [IO.DirectoryInfo]) { $cur.Parent } else { $cur.Directory }
  }
}
function Test-ExactTree([string]$root, $files) {            # mismo control para backup y destino
  $root = [IO.Path]::GetFullPath($root).TrimEnd('\') + '\'
  Test-NoReparse $root $null
  if (Get-ChildItem -LiteralPath $root -Recurse -Force -Attributes ReparsePoint) { throw "enlace/reparse dentro de $root" }
  $expected = @{}
  foreach ($f in $files) {
    $rel = [string]$f.path
    if (-not $rel -or $rel.StartsWith('/') -or $rel.Contains('\') -or $rel.Contains(':') -or ($rel -split '/') -contains '..') { throw "ruta no canónica: $rel" }
    $full = [IO.Path]::GetFullPath((Join-Path $root ($rel -replace '/', '\')))
    if (-not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { throw "ruta fuera de confinamiento: $rel" }
    if ($expected.ContainsKey($full.ToLowerInvariant())) { throw "ruta duplicada: $rel" }
    $expected[$full.ToLowerInvariant()] = $f
    $it = Get-Item -LiteralPath $full -Force                 # falta → excepción → bloqueo
    Test-NoReparse $full $root
    $h = (Get-FileHash -LiteralPath $full -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($it.Length -ne [int64]$f.size -or $h -ne ([string]$f.sha256).ToLowerInvariant()) { throw "archivo alterado: $rel" }
  }
  $actual = Get-ChildItem -LiteralPath $root -Recurse -Force -File | ForEach-Object { $_.FullName.ToLowerInvariant() }
  $extra = @($actual | Where-Object { -not $expected.ContainsKey($_) })
  $missing = @($expected.Keys | Where-Object { $actual -notcontains $_ })
  if ($extra.Count -or $missing.Count) { throw "inventario no exacto: sobran $($extra.Count), faltan $($missing.Count)" }
}
if ((Split-Path -Leaf $bk) -ne $actaName) { throw 'el backup no es el del acta' }
Test-NoReparse $bk $null
$mf = Join-Path $bk 'manifest.json'
Test-NoReparse $mf $bk
if ((Get-FileHash -LiteralPath $mf -Algorithm SHA256).Hash.ToLowerInvariant() -ne $actaMfSha.ToLowerInvariant()) { throw 'manifest.json no coincide con el acta' }
$m = Get-Content -LiteralPath $mf -Raw | ConvertFrom-Json
if ($m.schema -ne 'plat01a-backup/1' -or $m.worldId -ne 'mtrol-dnd-runtime') { throw 'manifest inválido' }
$files = @($m.files)
if ($files.Count -eq 0) { throw 'inventario vacío' }
Test-ExactTree (Join-Path $bk 'world') $files
'BACKUP_VERIFIED'
```

   Cualquier `throw` o salida distinta de `BACKUP_VERIFIED` → **BLOCKED antes de copiar**. Un manifiesto válido con `files` vacío ya no puede declarar `BACKUP_VERIFIED`.

5. **Destino autorizado revalidado justo antes de copiar** (en la misma sesión de PowerShell y sin otra acción intermedia que `LQ`): `$dest` se lee de `tools/qa/plat01a.authorized.json` (`authorizedWorlds["mtrol-dnd-runtime"]`) en el checkout del `TARGET_SHA` y se compara con el valor literal del acta; debe ser ruta absoluta, terminar en `\mtrol-dnd-runtime`, quedar dentro de `authorizedDataPath` y no tener puntos de reparse en él ni en sus ancestros (`Test-NoReparse`). `LQ` conforme y `plat01a status` → `SERVER_DOWN` inmediatamente antes. Cualquier diferencia o duda → **BLOCKED antes de copiar**.
6. **Copia íntegra** del backup sobre el mundo autorizado, nunca al revés: `robocopy "<bk>\world" "$dest" /MIR /COPY:DAT /XJ /R:0 /W:0`. **Salida satisfactoria exigida:** `$LASTEXITCODE` ∈ {0, 1, 2, 3}; cualquier otro valor (≥ 4: discrepancias o errores) → **BLOCKED**, no se arranca y se escala.
7. **Verificación posterior:** `Test-ExactTree $dest $files` (mismo manifiesto ya verificado en el paso 4): tamaño y hash de cada archivo, **inventario exacto en ambos sentidos** y sin enlaces. Si falla, BLOCKED y no se arranca.
8. `LQ` → `plat01a prepare --unpause` nuevo → `LQ` → `status` con `C5` PASS (el backup sigue íntegro).

Nunca se sobrescribe el backup, nunca se restaura en caliente, nunca se restaura otro mundo.

**Cuándo se restauraría (solo con el permiso de §4.8):** al terminar cada bloque cuyo estado final difiera de la baseline (en la práctica, todo bloque que llegue a crear Ground, reserva o débito). Los bloques sin efectos (algunos F0-R) pueden encadenarse si GM-B acredita estado idéntico a la baseline (§7.2, listas iniciales). **Sin el permiso**, ningún bloque posterior a uno con efectos durables puede iniciar: su baseline difiere de la aprobada y queda **BLOCKED**.

## 7. Fixture y baseline

### 7.1 Fixture (R2.1 §5, común)

| Elemento | Requisito |
|---|---|
| Scene | `Runtime`, activa, con grilla; todos los clientes con `viewedScene` = `Runtime` (el motor exige la Scene activa del solicitante, `scripts/runtime/ground-commands.js:106–109`) |
| `Runtime A` | Actor `personaje`, **linked** (`isToken !== true`), Owner: P1 y P2 |
| `G1` | Item `objeto` de `Runtime A`, `system.cantidad = 1`, **sin equipar** (Q = N = 1) |
| `Runtime B` | Actor de P3 |
| Módulos | Ninguno activo (Item Piles, Dice So Nice, etc. desactivados) |

**Auxiliares para F0** (solo si existen en la baseline aprobada; no se improvisan): `G-EQ` (objeto equipado de `Runtime A`), `G-Q2` (objeto con `cantidad = 2` de `Runtime A`) y un token **no linked** en `Runtime` con un objeto (`G-SYN`). Si alguno falta, el subcaso F0 correspondiente queda **BLOCKED (fixture insuficiente)**. Ampliar el fixture requiere decisión expresa (§16, Q-8): `G-EQ`, `G-Q2` y `G-SYN` exigen **aprobación expresa de la baseline**; sin ella F0-R2, F0-R3 y F0-R4 quedan **BLOCKED** aunque los objetos existan.

### 7.2 Baseline (antes del primer bloque y tras cada restore)

Con S-READ en GM-B: `await G3B1R.begin({runId, caseId, sceneId, actorId, itemId})` (vincula los IDs de la corrida; los tx se vinculan con `setTx`) y `snapshot({label: "BASELINE", …})`, con relectura fresca **acreditada** (abajo):

- ids de usuarios, Actor, Item, Scene; Primary efectivo = GM-A; GMs activos;
- `G1`: presente, `cantidad`, `equipado`, huella; el snapshot BASELINE registra la **presencia previa exacta** de `G1` (Actor y colección `items` legibles, IDs vinculados), requisito para certificar después su ausencia (§15, B-P1-04);
- `groundCommandReceipts`, `groundAuthorityRecords`, `groundPublicProjections` de `Runtime`: revisión y **listas iniciales enumeradas** (no solo conteos): cada receipt `{transactionId, command, status, sourceItemUuid}`, cada Authority `{groundId, operationId, lifecycle, visibility}` y cada `groundId` de Public. Ninguno para `G1`;
- `mtrol.tradeRuntime`: revisión y **lista inicial de reservas** `{operationId, domain, state, itemUuid}`; reservas activas sobre `G1`: **cero**;
- captura de pantalla de P1 y P3 sobre la Scene.

Todo snapshot posterior compara sus listas con las de BASELINE (`newSinceBaseline`): un tx, receipt, Ground o reserva nuevo que no sea del tx de la corrida (o de los contendientes previstos en X3) se registra y el caso queda **BLOCKED**.

**Relectura fresca acreditada (no es una etiqueta).** `fresh` ya no es un argumento del llamador. S-READ registra al instalarse la prueba de carga de la página (`performance.timeOrigin`, tipo de navegación) y cada snapshot recibe `freshAfter` = el `at` de un registro **del propio GM-B** (mismo reloj) posterior al último evento que la lectura debe reflejar (p. ej. el `EXPORT` previo a la recarga). El snapshot declara `freshProof.proven: true` **solo** si la página de S-READ se cargó **después** de `freshAfter` (`timeOrigin > freshAfter`, ambos del reloj de GM-B); como Foundry carga el estado del mundo desde el servidor al cargar la página, esa lectura no puede ser la réplica anterior. Si no, `freshProof.proven: false` y la observación no cuenta como fresca. **Tras una recarga de GM-B** (v1.2, B-P1-04), BASELINE y presencia previa solo se importan con `begin({…, carry})`, donde `carry` es el export anterior **completo y literal** de ese GM-B en la misma corrida y caso, y S-READ lo acredita (`CARRY_ACCEPTED`): `exportDigest`, `runId`, `caseId`, lector, IDs, página anterior, `txs`, secuencia contigua del log, `SNAPSHOT` BASELINE de `baselineSeq` y `SNAPSHOT` de la presencia (`observedSeq`) con la misma huella. Falta o discrepancia → `CARRY_REFUSED` (BLOCKED) y ninguna ausencia se acredita en esa página. Cuando GM-B es el Primary (F13/F15) no se recarga (provocaría otro relevo): la relectura fresca se difiere hasta que GM-A haya retomado la primacía con cambio observado y recién entonces se recarga GM-B. P3 es solo observador visual (no se instrumenta, §2.9) y **no** acredita frescura.

Un bloque cuya baseline difiera de la aprobada queda **BLOCKED** hasta restaurar.

## 8. Evidencia: esquema del acta

### 8.1 Cabecera del acta (una por turno TEE)

`{procedure: "G3B1-CERT-01", procedureVersion: "1.2", snippets: "g3b1-snippets/3", targetSha, foundryBuild: "14.365", worldId: "mtrol-dnd-runtime", sceneId, profiles: {GM-A, GM-B, P1, P2, P3: userId}, primaryAtStart, operator, confirmedBy, teeStart, teeEnd, stateDir, backup: {name, manifestSha256, fileCount}, authorizedWorldDir (literal), restoreAuthorization (null en v1.1: Q-9 no autorizado), resendAuthorization (§12.11.1), baselineAuxApproval (Q-8), limitText (§5.5 literal)}`

### 8.2 Registro por caso (evidencia mínima, R2.1 B.2)

| Campo | Contenido |
|---|---|
| Identidad | `caseId`, `runId`, bloque, SHA, build, mundo, Scene, perfiles y Primary efectivo (al inicio, en la frontera, tras el relevo) |
| IDs | Actor, Item, `groundId`, `transactionId`, `reservationOperationId` (`ground:<tx>`), `requestId` (todos los observados); cuando el caso usa S-P1, la **captura vinculada** completa (`INTENT_CAPTURED.capture`: `runId`, `caseId`, `userId`, `sceneId`, `transactionId`, `intent`, `payloadDigest`, `bindingDigest`), copiada **antes** del primer envío |
| Fuente | huella (`createReceiptFingerprint(item.toObject())`) y `cantidad` |
| Estados | **previo, intermedio y final** de Authority/Public, reserva propia del ledger y TC (checkpoints y `status`), cada uno con `oracleState` |
| Escrituras | conteo por tipo del registro S-PRIM (`counts`) y lista de llamadas del tx |
| Registros | export completo de S-PRIM, S-READ y (si aplica) S-P1 (`copy(await <ns>.export())`), exportados **antes** de cerrar cualquier pestaña. **Todo export lleva `runId`, `caseId` y `exportDigest`** (SHA-256 del cuerpo canónico) y todo registro interno lleva `runId`, `caseId` y `seq` (v1.2, B-P1-04); un export sin ellos o con `exportDigest` que no se recalcula igual no es evidencia |
| Recovery | relectura independiente **después** de la recovery; la frescura solo cuenta con `freshProof.proven: true` (§7.2), nunca por etiqueta |
| Relevo (si aplica) | Primary efectivo observado por sobrevivientes, clases de escritura (§3.4), 5/5 al reconectar |
| Control | `LQ` antes/después, `plat01a status`, informes PLAT-01A, identidad de hosts (`G3B1P.hostsCurrent()` sin discrepancias, Q-2), restauración de la instrumentación (`restore() === true` o reload/cierre) |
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
| W4 | Reserva `ground:<tx>` `RESERVED` — **excepción del ledger (§9.1)** | `game.settings.set(mtrol, tradeRuntime)` | `ground-commands.js:523–554`; `shared-reservation-ledger.js:147–160` (guardas dentro del mutador), `:392`; `trade-runtime-repository.js:116`, `:130` |
| W5 | Checkpoint `capacity-reserved` | `setFlag(groundCommandReceipts)` | `ground-commands.js:564–567`; `transaction-coordinator.js:142–148` |
| W6 | Authority PENDING INVISIBLE (create) | `setFlag(groundAuthorityRecords)` | `ground-commands.js:573–589`; `ground-lifecycle-service.js:113–116`; `ground-repository.js:283` |
| W7 | Public INVISIBLE (create) | `setFlag(groundPublicProjections)` | `ground-repository.js:287` |
| W8 | Checkpoint `ground-pending` | `setFlag(groundCommandReceipts)` | `ground-commands.js:590` |
| W9 | Reserva `RESERVED → COMMITTING` — **excepción del ledger (§9.1)** | `settings.set(tradeRuntime)` | `ground-commands.js:279–283`, `:592–599`; `shared-reservation-ledger.js:375–386` (guarda `:379`); `trade-runtime-repository.js:100–131` |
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
| W19 | Reserva `COMMITTING → COMMITTED` — **excepción del ledger (§9.1)** | `settings.set(tradeRuntime)` | `ground-commands.js:411–425`; `shared-reservation-ledger.js:375–386`; `trade-runtime-repository.js:100–131` |
| W20 | Checkpoint `capacity-committed` | `setFlag(groundCommandReceipts)` | `ground-commands.js:426` |
| W21 | Receipt `applied` + result | ídem | `transaction-coordinator.js:213` |
| W22 | Receipt `completed` | ídem | `transaction-coordinator.js:214`; `receipt-store.js:405–421` |
| — | Respuesta al emisor | `game.socket.emit(mtrolSocketResponse)` | `scripts/core/sockets.js:62–84`; `socket-requests.js:103–121` |

Notas [H]: (a) los receipts `ground.drop` **no** se compactan tras completarse (`receipt-store.js:82–86`, `:117–129`): no hay escritura posterior a W22 para el tx; (b) el ledger valida autoridad dentro del `mutator` (`shared-reservation-ledger.js:379`) y la escritura `settings.set` ocurre después de que ese `mutator` asíncrono resuelve (`trade-runtime-repository.js:100–131`), sin revalidar al despachar: **no está bajo `persistAtBoundary`**. Es la excepción de autoridad del ledger (§9.1; §16, Q-1); (c) `inspectSourceState` convierte cualquier excepción de la relectura en `UNREADABLE` (`ground-commands.js:260–262`).

### 9.1 Excepción de autoridad del ledger (B-P1-01; LEDGER-AUTH-01)

**Hechos [H] @ `adc9d5c`** (Codex B-P1-01; confirmados por la investigación independiente `LEDGER-AUTH-01`, H1–H2):

- Toda escritura de `game.settings.set("mtrol", "tradeRuntime", …)` pasa por `TradeRuntimeRepository.write` (`scripts/trade/trade-runtime-repository.js:100–120`, `set` en `:116`), que **no** usa `persistAtBoundary` ni valida autoridad.
- La autoridad se valida **dentro del mutador asíncrono** del ledger (`scripts/runtime/shared-reservation-ledger.js:375–386`, guarda en `:379`; en la creación, `:147–155`). El repositorio **espera** el resultado del mutador (`trade-runtime-repository.js:130`, más el `await` del envoltorio en `shared-reservation-ledger.js:392`) y **después** escribe, **sin revalidar al despachar**. Ground entra por `transitionReservation` (`scripts/runtime/ground-commands.js:279–283`) en W9 (`:592–599`) y por `commit` en W19 (`:411–425`).
- Prueba Node aislada de Codex (fuera de Foundry): orden observado `guard(A) → relay(B) → set` con B ya como Primary y el cliente A escribiendo; al revalidar el contexto inicial, `AUTHORITY_CONTEXT_STALE`. **Ventana lógica demostrada; ningún daño runtime demostrado.**

**Alcance de la excepción.** Rige para **toda** escritura de `tradeRuntime` del Primary en un drop: W4 (creación `RESERVED`), W9 (`COMMITTING`), W19 (`COMMITTED`) y también las liberaciones, rollbacks y `recoveryRequired` de compensación o de recovery (F1-a, F2, F3, F4-a, F6-a, X4–X6). La guarda de `Scene#setFlag` (`persistAtBoundary` / `authoritativeWrite`, inmediatamente antes del despacho) **no se extrapola** a estas escrituras.

**Consecuencias para el procedimiento (sin corregir el motor):**

1. **Qué prueban los casos del ledger.** REJECT (F1-b, F9-a), APPLY_THEN_THROW (F9-b) y HOLD (F3, F8-b, F13-a2.1, F13-a8.1, F15-a2, F15-a8) sobre `settings.set(tradeRuntime)` acreditan rechazo previo, efecto con retorno perdido o **interrupción antes del envío** y recuperación del sucesor. **Ninguno** acredita que la guarda del ledger detenga a un escritor vivo caducado: con HOLD no hay despacho (equivale a morir antes de enviar) y la ventana de B-P1-01 está **después** de la guarda.
2. **Escrituras del ledger cerca de un relevo.** Toda llamada `tradeRuntime` registrada por S-PRIM con `invoked: true` cuyo `primaryId` (al despachar) no sea GM-A, o que se despache después de un registro `USER` que muestre el cambio de Primary, se clasifica como **"envío del ledger sin fencing (excepción §9.1)"**, se inspecciona con GM-B y **no** se atribuye a la generación nueva. Si se observa que un cliente caducado **persistió** una escritura de `tradeRuntime` después de haber observado el relevo, el caso es **FAIL** (§14.1, escritura de un escritor caducado). La **ausencia** de esa observación **no** prueba la guarda.
3. **F13-a{k}.2 del ledger.** F13-a2.2 (W9) y F13-a8.2 (W19), y la frontera W4 por equivalencia, siguen **BLOCKED en runtime por diseño**. La evidencia complementaria R8/R9 (§12.12) **no cubre** la frontera del ledger (LEDGER-AUTH-01, "Dominios afectados"); se cita como no cubriente. Ningún registro convierte estos BLOCKED en PASS. Todas las F13-a{k}.2 (k = 1…10) siguen BLOCKED.
4. **Sin CAS ni fencing servidor.** El procedimiento no afirma ni exige CAS servidor, comparación de revisión atómica ni fencing en el servidor para `tradeRuntime` (la comprobación de revisión de `trade-runtime-repository.js:104–112` es local).
5. **Motor fuera de alcance.** La corrección del motor y su regresión aislada (escenario de la reproducción de Codex) se derivan a MASTER; `LEDGER-AUTH-01` (DESIGN_READY_FOR_PREVENTIVE_QA, **no implementada**) es la investigación independiente de referencia. Esta excepción se retira del procedimiento **solo** tras la QA PASS de esa corrección, con su SHA citado y una nueva revisión del procedimiento (las referencias de línea de W4/W9/W19 cambiarían). Si el `TARGET_SHA` incluye una corrección del ledger, el procedimiento no se ejecuta hasta esa revisión.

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
| **APPLY_THEN_THROW** | `invoked: true`, `originalSettled: resolved` y **después** `thrown: true` | **Antes de lanzar**, GM-B muestra el **valor nuevo de esa escritura concreta** (digest igual al de `arg`, `G3B1R.digestFor` = `expectedDigest`) con revisión, tx, entidad y transición exactas (Q-7). Para el **delete**, el digest solo existe con estado `ABSENT_PROVEN` (Actor y colección legibles, IDs vinculados a la corrida, presencia previa exacta observada; §15, B-P1-04); `UNREADABLE`/`UNBOUND`/`NO_PRIOR_PRESENCE` no producen digest. Diferencia o atribución incierta: no se lanza, no se confirma el retorno perdido y el caso queda **BLOCKED** (efecto no acreditado) | Efecto real persistido con retorno perdido |
| **HOLD** | `invoked: false`, `originalSettled: pending`, sin reanudación hasta la destrucción del cliente | Frontera previa durable y ausencia del efecto de la llamada retenida | Interrupción antes del envío y recuperación del sucesor |

**HOLD y la propiedad bajo prueba.** El wrapper retiene el despacho y el escritor muere sin enviarlo, lo que equivale a una caída antes del envío. Prueba **interrupción y recuperación del sucesor**; **no** prueba que la guarda detendría a un escritor vivo caducado (F13-a{k}.2, BLOCKED). No se insertan esperas entre la guarda y la escritura. Si una frontera no puede aislarse así, el caso queda **BLOCKED**.

**Destrucción del cliente con HOLD.** Tras exportar S-PRIM, se cierra la pestaña de GM-A (relevo real a GM-B) o se recarga (F15-a). La llamada retenida nunca se reanuda.

### 10.3 Cierre terminal (F13-a10 y F10/F11 terminal)

Si no hay escritura posterior sobre la que aplicar HOLD (tras W22 no hay escrituras del tx, §9 nota a), la frontera se acredita con **evidencia terminal** (receipt `completed`/`applied` durable relevado por GM-B + registro S-PRIM sin invocaciones posteriores del tx) **y** el relevo observado. Si eso no basta para aislar la frontera, se declara **"frontera no aislable"** y el subcaso queda **BLOCKED**.

### 10.4 Tiempo y reintentos del emisor

El emisor espera 30 s (`scripts/core/socket-requests.js:5`, `:46–61`) y el adaptador reintenta **una vez** con el mismo tx ante `SOCKET_TIMEOUT` (`ground-drop-adapter.js:52–55`). En APPLY_THEN_THROW o HOLD el reintento es esperable: el TC devuelve la misma operación en vuelo (`transaction-coordinator.js:111–117`) o, tras el relevo, reconcilia por el receipt. Todo reintento se registra (S-PRIM `SOCKET_IN`) y no cuenta como "nuevo arrastre". El reenvío de F12-b/c, X2 y F14 no es un reintento del adaptador sino la vía de §12.11.1 (mismo servicio, intent capturado).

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

1. **D solo por checkpoint durable** `source-debit-confirmed` del mismo tx (o estado posterior del mismo tx). Nunca por la ausencia del ítem. Además, una fuente solo cuenta como **ausente** con `ABSENT_PROVEN` (§15 S-READ): Actor inexistente, colección ilegible, IDs no vinculados o falta de presencia previa observada → `UNDETERMINED`, nunca P = 0. Ningún PASS se imputa a partir de un booleano de presencia.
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
| F0-C1 | Control válido de **GM**: GM-B arrastra `G1` | Drop completo: PUBLISHED, `receiptsForTx = 1`, `groundsForTx = 1`, reserva `COMMITTED`, `G1` ausente | Snapshots BASELINE (listas iniciales) y FINAL con `freshProof.proven: true` y `G1` en `ABSENT_PROVEN`; `newSinceBaseline` solo con el tx del caso; P1 y P3 ven el Ground REVEALED solo al final | PASS si oráculo = 1 en PUBLISHED; FAIL si duplicado o pérdida |
| F0-C2 | Control válido de **Owner**: P1 arrastra `G1` | Ídem | Ídem | Ídem |
| F0-R2 | `G-EQ` equipado | Rechazo `GROUND_SOURCE_ITEM_EQUIPPED` [H, `ground-commands.js:231–236`] | reasonCode y **capa** (motor) + cero reserva, cero Ground, cero débito; TC ausente o `failed` no-effects; N original intacto | BLOCKED si falta `G-EQ` |
| F0-R3 | `G-Q2` (Q ≠ 1) | `GROUND_SOURCE_QUANTITY_UNSUPPORTED` [H, `:197–207`] | Ídem; N original (2) intacto, no necesariamente 1 | BLOCKED si falta `G-Q2` |
| F0-R4 | Objeto de token no linked (`G-SYN`) | `GROUND_SYNTHETIC_SOURCE_UNSUPPORTED` [H, `:214–219`] | Ídem | BLOCKED si falta `G-SYN` |
| F0-R5 | P3 intenta el drop de `G1` | Rechazo antes del motor (P3 sin acceso a la ficha: no hay arrastre posible) o `ACTOR_NOT_OWNED` en el motor [H, `authority-service.js:86–100`] | Registrar **la capa** que rechazó (UI/adaptador o motor) y cero efectos | No se usa consola en P3 |
| F0-R6 | Sin GM conectado: baseline **antes** de desconectar GM-A y GM-B; P1 arrastra | `ok: false` "Se requiere un GM conectado…", sin emisión [H, `socket-requests.js:30–40`] | Relectura tras reconectar GM-A y luego GM-B (orden: A primero para restablecer el Primary) | Un fallo de persistencia de la reserva va en F1-b, no aquí |

### 12.2 F1 — reserva

| ID | Frontera | Inducción (preset · modo · llamada · filtro) | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F1-a | `capacity-reserved` persistido | `F1-a` · REJECT · W6 `setFlag(groundAuthorityRecords)` · Authority del tx inexistente → PENDING | Registro `invoked:false, thrown:true`; GM-B: reserva `RESERVED` durable, checkpoint `capacity-reserved`, fuente EXACT, sin Authority | Liberación **solo** con prueba de ausencia de efectos: reserva `RELEASED`, TC `failed` `rolled-back` [I, `ground-commands.js:648–658`, `:327–352`; `transaction-coordinator.js:220–236`]; PRE_DEBIT con P − L = 1. La liberación es una escritura `tradeRuntime` bajo la excepción §9.1 (no se afirma fencing al despachar) | Primary GM-A | GM-A |
| F1-b | Adquisición/persistencia del ledger | `F1-b` · REJECT · W4 `settings.set(tradeRuntime)` · reserva `ground:<tx>` `null → RESERVED` | Registro; GM-B: sin reserva durable, sin Ground | Sin efectos: TC `failed` `no-effects` [I, `ground-commands.js:555–563`] o reintento preparado; PRE_DEBIT, L = 0. **Excepción §9.1:** acredita el rechazo previo de W4 por inyección; no prueba la guarda del ledger frente a un escritor caducado | Primary | GM-A |

### 12.3 F2 — creación del PENDING

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F2-a | Authority del PENDING | `F2-a` · APPLY_THEN_THROW · W6 · Authority create (Public no se invoca) | `invoked:true, resolved`; GM-B digest `authority` = `expectedDigest` antes del throw; Public ausente | Huérfano clasificado (AUTHORITY_ONLY), sin débito, R/RR [I, `ground-lifecycle-service.js:124–138`; `ground-commands.js:649–658`]; PRE_DEBIT | Primary | GM-A |
| F2-b | Public | `F2-b` · REJECT · W7 · Public create del `groundId` del tx | Authority durable, Public ausente | Ídem F2-a | Primary | GM-A |
| F2-c | Public con retorno perdido | `F2-c` · APPLY_THEN_THROW · W7 | Digest `public` = `expectedDigest` antes del throw (par persistido) | Clasificación posterior correcta del par MATCHED PENDING; salidas conformes: forward, o tombstone + liberación **solo antes del débito** [I, `ground-commands.js:327–352`]; PRE_DEBIT, sin débito | Primary | GM-A |

### 12.4 F3 — PENDING durable

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F3 | `ground-pending` durable, antes de COMMITTING | `F3` · HOLD · W9 `settings.set` · `RESERVED → COMMITTING` → export S-PRIM → cierre de GM-A (relevo real) | Registro HOLD; GM-B: checkpoint `ground-pending`, reserva `RESERVED`, par MATCHED PENDING INVISIBLE; P1 y P3 no ven el Ground | Recovery de GM-B: forward, o tombstone + liberación **solo** antes del débito; PRE_DEBIT → resolución; oráculo §11. **Excepción §9.1:** HOLD en W9 prueba interrupción antes del envío y recuperación; no prueba la guarda del ledger (F13-a2.2 BLOCKED); escrituras `tradeRuntime` del cliente viejo tras el relevo se clasifican según §9.1.2 | Relevo ordinario observado | GM-A |

### 12.5 F4 — débito

| ID | Frontera | Inducción | Prueba positiva | Final esperado · recovery · oráculo | Autoridad | Clientes |
|---|---|---|---|---|---|---|
| F4-a | `source-delete-dispatching` | `F4-a` · REJECT (una vez) · W12 delete exacto de `G1` | Checkpoint durable; relectura auténtica EXACT (GM-B: `G1` presente, huella igual) | Rollback no-effects: `GROUND_SOURCE_DELETE_NOT_APPLIED` + compensación [I, `ground-commands.js:621–631`]; N = 1; PRE_DEBIT | Primary | GM-A |
| F4-b | Ídem | `F4-b` · APPLY_THEN_THROW · W12 | Digest `delete` (`status: ABSENT_PROVEN`, §15) = `expectedDigest` antes del throw; sin `ABSENT_PROVEN` no se lanza ni se confirma el retorno perdido (BLOCKED) | Forward; **ningún segundo delete** (conteo `delete` = 1); DEBIT_CONFIRMED → PUBLISHED | Primary | GM-A |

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
| F8-b | `ground-published`, antes del commit | `F8-b` · HOLD · W19 `COMMITTING → COMMITTED` → cierre de GM-A | Par MATCHED y visible, reserva `COMMITTING` | Commit sin compensar; V = 1. **Excepción §9.1:** HOLD en W19 prueba interrupción y recuperación; no la guarda del ledger (F13-a8.2 BLOCKED) | Relevo | GM-A |
| F9-a | Commit de la reserva | `F9-a` · REJECT · W19 (transición de la reserva propia a COMMITTED, comparando `prev` con `arg`) | Relectura de la misma reserva (`COMMITTING`) | Reintento idempotente de la misma transición (recovery o mismo tx); relectura tras recovery. **Excepción §9.1** (rechazo previo de W19 por inyección; no prueba la guarda del ledger) | Primary | GM-A |
| F9-b | Ídem | `F9-b` · APPLY_THEN_THROW · W19 | Digest `tradeRuntime` (COMMITTED, revisión y reserva exactas del tx) antes del throw | Ídem; ningún segundo débito. **Excepción §9.1** (efecto con retorno perdido; no prueba la guarda del ledger) | Primary | GM-A |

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
| F12-a | Respuesta tras éxito durable | P1: `captureIntent({tx: T, itemUuid, x, y})` (captura vinculada `INTENT_CAPTURED`, copiada al acta antes de enviar) → `sendDrop({tx: T, itemUuid, x, y})` (S-P1, adaptador real; los cuatro argumentos obligatorios e iguales a la captura). GM-A: `armResponseDrop({tx: T})`: retiene **solo** la `mtrolSocketResponse` cuyo `requestId` está vinculado a `T` (`SOCKET_IN`) [H, `socket-requests.js:70–71`, `:112–118`]. GM-B confirma por `confirmDurable` **antes** del reintento de P1 que el receipt de `T` **existe**, está **`completed`** y su resultado es el **éxito del mismo Ground** que la respuesta retenida (`ok: true`, mismo `groundId`), además del digest (Q-7) | `RESPONSE_RETAINED` + `RESPONSE_DROPPED_CONFIRMED` antes del segundo `SOCKET_IN` de `T`. Un digest de dos lecturas nulas, un receipt no `completed` o un `groundId` distinto dan `RESPONSE_DROP_UNCONFIRMED` (BLOCKED) | Se observa el **reenvío real** del adaptador (mismo tx, `ground-drop-adapter.js:52–55`; el intent sigue en el cierre del handler, no se reconstruye); respuesta idéntica (mismo `groundId`); `receiptsForTx = 1`, `groundsForTx = 1`, conteo `delete` = 1 | P1 emisor + Primary | GM-A + P1 |
| F12-b | Replay tras recarga | `captureIntent({tx: T, itemUuid, x, y})` + `sendDrop({tx: T, itemUuid, x, y})` → drop completo → `copy(await G3B1J.export())` (**export de origen**) → recarga de P1 → reinstalar S-P1 → `begin({runId, caseId: "F12-b", sceneId})` → `loadAdapter()` (CIM) → **`resendIntent({tx: T, capture: <captura literal del acta>, origin: <export de origen literal>})`** por la vía de §12.11.1. Antes de emitir, S-P1 **recalcula y verifica `payloadDigest`** (`createReceiptFingerprint(capture.intent)`) y la procedencia completa; el payload enviado debe tener **el mismo `payloadDigest`** | S-P1: `RESEND` con `provenance: "PROVEN"` y `payloadDigest` **igual** al `payloadDigest` de la captura, y `SOCKET_OUT` de `T`; **GM-A: `SOCKET_IN` de `T` con el `requestId` nuevo (entrada al Primary), `SOCKET_IN_DIGEST` igual a `payloadDigest` y `verifyReplay({capture, requestId, caseId: "F12-b"})` → `REPLAY_PROVEN`** (incluye `receipt.fingerprint` del tx = `payloadDigest`), y `RESPONSE_OUT` de ese `requestId`; S-P1: `SOCKET_RESP` del mismo `requestId` con `ok: true` y el mismo `groundId`; GM-B: receipt de `T` `completed` sin cambio de revisión. `RESEND_REFUSED` o `REPLAY_UNPROVEN` → BLOCKED | Resultado idéntico (replay del receipt `completed`, `transaction-coordinator.js:151`); `receiptsForTx = 1`, `groundsForTx = 1`, conteo `delete` = 1 (ninguno durante el replay); sin segundo Ground | P1 | P1 (+ GM-A observación) |
| F12-c | Conflicto de payload | Tras un F12-b con PASS con `T`: P1 recargado, `begin({runId, caseId: "F12-c", sceneId})`, `loadAdapter()` y `resendIntent({tx: T, capture: <captura de F12-b>, origin: <export de origen de F12-b>, position: {x, y}})` donde **solo** cambia `position` a otra posición **válida** de la Scene (no un arrastre nuevo; el resto del payload idéntico, `changedKeys = ["position"]`). **F12-c es el único caso con variación de posición**: S-P1 rechaza `position` en cualquier otro caso (`POSITION_OUTSIDE_F12C`) y exige que en F12-c el caso de origen de la captura sea F12-b | Ídem F12-b, con `verifyReplay({…, caseId: "F12-c"})` → `REPLAY_PROVEN` en la **misma** instalación de S-PRIM de F12-b (payload recibido distinto solo en `position`; receipt del tx nacido de la captura): `SOCKET_IN` de `T` en GM-A y respuesta correlacionada por `requestId` con `ok: false` y `reasonCode` `RECEIPT_IDENTITY_CONFLICT` | `RECEIPT_IDENTITY_CONFLICT` [H, huella del payload completo `ground-commands.js:468`; `receipt-store.js:274–283`]; sin efectos nuevos (conteos S-PRIM sin escrituras del tx; GM-B sin cambio de revisión) | P1 | P1 (+ GM-A observación) |

Si P1 reintenta antes de `confirmDurable`, F12-a queda **BLOCKED** (éxito durable no relevado antes del descarte).

#### 12.11.1 Vía autorizada de reenvío (B-P1-02)

[H] Tras un drop completo el Item fuente ya no existe: `resolveEligibleItem` del adaptador devuelve `null` (`fromUuidSync` → `null`, `scripts/ground/ground-drop-adapter.js:10–24`) y `buildGroundDropIntent` devuelve `null` **antes** de pedir el `transactionId` (`:30–39`, `:47–50`): el handler devuelve `undefined` y **no** llama a `requestPrimary`. Repetir el gesto del adaptador tras el débito **no llega al coordinador**. F12-a sí conserva el intent (el reintento ocurre dentro del mismo handler).

**Vía de reenvío.** El adaptador envía con `requestPrimaryGM(GROUND_SOCKET_ACTION.DROP, intent, { transactionId, notifyOnTimeout: false })` (`ground-drop-adapter.js:51–55`; `GROUND_SOCKET_ACTION.DROP = "mtrolGroundDrop"`, `scripts/runtime/ground-commands.js:33–35`; servicio real en `scripts/core/socket-requests.js:24–78`, que emite con `requestingUserId: game.user.id` y `targetGMId` del Primary, `:68–76`). S-P1 reutiliza **exactamente esa llamada** del módulo `socket-requests.js` ya cargado (CIM, Q-3) con:

1. **Captura vinculada antes del primer envío (v1.2):** `captureIntent({tx, itemUuid, x, y})` invoca `buildGroundDropIntent(canvas, data)` del adaptador real (función pura, sin efectos) **antes** de cualquier `SOCKET_OUT` del tx (si ya hubo uno, `CAPTURE_REFUSED`) y produce `capture = {kind: "G3B1_INTENT_CAPTURE", v, runId, caseId, userId (P1), sceneId, transactionId, intent, payloadDigest, capturedAt, bindingDigest}`. `payloadDigest = createReceiptFingerprint(intent)` es la **misma** huella que el Primary graba como `receipt.fingerprint` del drop (`scripts/runtime/ground-commands.js:468`; `scripts/runtime/receipt-store.js:33–39`); `bindingDigest` = SHA-256 de la captura canónica sin ese campo. El operador copia la captura al acta **antes** de enviar.
2. **Envío original con el intent completo:** `sendDrop({tx, itemUuid, x, y})` exige los cuatro argumentos e iguales a la captura (`SEND_REFUSED` si falta `itemUuid` o difiere algo: el adaptador real no construye intent sin `uuid`, `ground-drop-adapter.js:15`, `:30–32`). El payload real es `{sourceActorUuid, sourceItemUuid, sceneId, position: {x, y}}` (`ground-drop-adapter.js:33–38`), enviado con `{transactionId, notifyOnTimeout: false}` (`:50–55`). `SEND` (`intentMatch`) y `SEND_DIGEST` (`emittedDigest = payloadDigest`) quedan en el registro.
3. **Procedencia acreditada o bloqueo (P1):** `resendIntent({tx, capture, origin[, position]})` verifica, antes de emitir: captura íntegra (`bindingDigest`), mismo `runId`, mismo usuario (P1), misma Scene (captura, intent y `canvas`), mismo tx, caso de reenvío permitido con su caso de origen (F12-b←F12-b, X2←X2, F14←F14, F12-c←F12-b), campos del intent = los de `buildGroundDropIntent`, `payloadDigest` recalculado igual, y en el **export de origen** (íntegro por `exportDigest`; en F14, el recuperado de `sessionStorage` con `originDigest`) la misma captura registrada **antes** del primer `SOCKET_OUT` del tx, seguida de un `SEND` del tx con `intentMatch` y de un `SEND_DIGEST` con el mismo `payloadDigest`. Cualquier falta o discrepancia → `RESEND_REFUSED` (`BLOCKED_REPLAY_PROVENANCE`) **sin emitir**.
4. **Mismo tx y mismo payload** (F12-b, X2, F14: `payloadDigest` del envío idéntico al capturado) o **solo la posición** cambiada a otra válida (**solo F12-c**). `resendIntent` rechaza cualquier otra diferencia (`POSITION_OUTSIDE_F12C`, `F12C_WITHOUT_POSITION`, `SENT_DIGEST_RULE`).
5. **Nunca se recrea el Item** ni se fabrica un payload que no provenga de la captura.
6. **Procedencia en el Primary y evidencia exigida:** entrada al Primary (`SOCKET_IN` de `T` en GM-A con el `requestId` del reenvío, `SOCKET_IN_DIGEST` del payload recibido) y `G3B1P.verifyReplay({capture, requestId, caseId})` → `REPLAY_PROVEN`: emisor (`sender` y `requestingUserId`) = `capture.userId`, misma corrida, Scene y fuente, payload recibido con `payloadDigest` idéntico (F12-c: distinto solo en `position`) y **un único receipt del tx con `receipt.fingerprint = payloadDigest`** (el receipt nació de la captura). `REPLAY_UNPROVEN` → BLOCKED. Además, resultado del receipt (respuesta correlacionada por `requestId` en GM-A y P1, y relectura de GM-B).

**Autorización.** Esta vía amplía lo que hace S-P1 (de "envío por el adaptador" a "reenvío por el servicio real que usa el adaptador") y requiere autorización expresa (§4.9). **Si solo se autoriza repetir el gesto del adaptador, F12-b, F12-c, X2 y el replay de F14 quedan BLOCKED.**

### 12.12 F13-a — relevo en cada frontera de §19 (R2.2 G2.3.4)

Cada frontera k se divide en **F13-a{k}.1** (interrupción y recuperación del sucesor, ejecutable) y **F13-a{k}.2** (la guarda detiene a un escritor **vivo** caducado: **BLOCKED en runtime**).

| k | Frontera durable | HOLD en (preset) | Comparte corrida con |
|---|---|---|---|
| a1 | `capacity-reserved` | W6 Authority create (`F13-a1`) | — |
| a2 | `ground-pending` | W9 (`F3`) — **ledger, excepción §9.1** | F3 |
| a3 | `capacity-committing` | W11 checkpoint `source-delete-dispatching` (`F13-a3`) | X5 (§13) solo si se registran ambas evidencias |
| a4 | `source-delete-dispatching` | W12 delete (`F13-a4`) | — |
| a5 | débito persistido | W13 (`F5-a`) | F5-a |
| a6 | `source-debit-confirmed` | W14 (`F5-b`) | F5-b |
| a7 | `ground-active` | W16 (`F8-a`) | F8-a |
| a8 | `ground-published` | W19 (`F8-b`) — **ledger, excepción §9.1** | F8-b |
| a9 | `capacity-committed` | W21 (`F10`) | F10 |
| a10 | cierre del receipt | **Terminal** (§10.3): sin HOLD; evidencia terminal + relevo observado | — |

Una misma corrida puede acreditar F{x} y F13-a{k}.1 si el acta contiene todas las evidencias completas de ambos; se emiten **dos veredictos independientes**, sin duplicar el recuento de escrituras ni confundir causas (§16, Q-5, confirmado por Codex).

**F13-a{k}.1 — procedimiento:** preset HOLD → registro `invoked:false, pending` → snapshot BOUNDARY en GM-B → `copy(await G3B1P.export())` → cierre real de GM-A → GM-B observa el Primary efectivo nuevo (`primaryId` = GM-B) y el pase de recovery → snapshots durante la recovery y POST_RECOVERY → reapertura de GM-A (B→A solo con cambio efectivo observado) → **5/5 al reconectar** (los cinco clientes muestran el mismo estado final: Ground único visible o ninguno, `G1` presente o ausente de forma coherente) → snapshot FINAL con frescura acreditada (`freshProof.proven: true`, §7.2) → `G3B1P.hostsCurrent()` en BOUNDARY (antes del cierre) cuando GM-A sigue vivo.

**Esperado:** la generación vieja no despacha la escritura retenida; envíos previos inspeccionados; G0 separado; resolución del mismo tx (§11.2); oráculo en estado determinado. **Veredicto:** PASS / FAIL / BLOCKED; "frontera no aislable" → BLOCKED.

**F13-a{k}.2 (k = 1…10):** **BLOCKED en runtime**. La ausencia de escrituras de un cliente destruido no lo prueba, y en runtime no se induce un escritor vivo caducado (exigiría reanudar o fabricar escrituras). Evidencia automatizada **complementaria, no sustitutiva**: `tests/authority-fault-injection-ground-r8.test.mjs` y `tests/authority-generation-ground-r9.test.mjs`, con CI del SHA exacto citado (cobertura L0–L3). **Para k = 2 (W9) y k = 8 (W19) esa evidencia no cubre la frontera del ledger** (excepción §9.1; LEDGER-AUTH-01): la escritura de `tradeRuntime` ocurre tras un `await` sin revalidación, y no existe aún evidencia automatizada de que un escritor caducado no la persista. Ningún registro convierte estos BLOCKED en PASS; la guarda de `Scene#setFlag` no se extrapola al ledger.

**F13-b** (A→B→A en el mismo tick): **BLOCKED**, no inducible. Regresiones R8/R9 como evidencia complementaria.

### 12.13 F14 — desconexión de P1 tras el envío

| Campo | Contenido |
|---|---|
| Frontera | El Primary recibió la petición del tx (TC creado) y aún no respondió |
| Inducción | S-P1: `captureIntent({tx: T, itemUuid, x, y})` → `cutOnReceipt({tx: T})` + `sendDrop({tx: T, itemUuid, x, y})`. Al ver el receipt de `T` **no terminal** en la Scene, P1 navega a `about:blank` (destrucción del cliente) |
| Prueba positiva | Las tres, todas exigidas (Q-4): (1) **GM-A** registra `USER {userId: P1, connected: false}` **antes** de `RESPONSE_OUT` de `T` (P1 ausente al responder); (2) **GM-B, observación propia**: el receipt de `T` existe y es **no terminal** en el `WATCH userConnected` de la desconexión de P1 (S-READ registra el estado en ese hook); (3) el registro `CUT` de P1 (local a P1, S-P1) **preservado fuera de la página antes de perder el contexto**: se escribe en la consola con "Preserve log" y en `sessionStorage` de la pestaña antes de navegar, y tras volver a `/game` se recupera con `G3B1J.recoverCut()` (`CUT_RECOVERED`) y se adjunta el log preservado al acta. Si falta cualquiera, **BLOCKED** |
| Final esperado | El Primary termina (receipt `completed`, PUBLISHED); P1 reconecta (`begin({runId, caseId: "F14", sceneId})`, `await recoverCut()` → `CUT_RECOVERED` con `originDigest`) y reenvía el **mismo tx** con la **captura vinculada** por la vía de §12.11.1 (`resendIntent({tx: T, capture})`, origen = el registro recuperado; el gesto del adaptador ya no llega al coordinador tras el débito); `RESEND` con `provenance: "PROVEN"` y GM-A `REPLAY_PROVEN` → entrada al Primary (`SOCKET_IN` de `T`) y resultado idéntico correlacionado por `requestId`, sin cancelación implícita ni segundo Ground. Sin la autorización de §4.9, el replay de F14 queda **BLOCKED** (la parte de desconexión se registra igual, sin veredicto PASS) |
| Autoridad | P1 + Primary |
| Clientes | GM-A (S-PRIM observación) + P1 (S-P1) |
| Veredicto específico | Si P1 no recibe el `updateScene` del receipt, el corte llega después de completar, GM-A no confirma la desconexión antes de `RESPONSE_OUT`, GM-B no observa el TC no terminal al corte o el `CUT` no se preservó, **BLOCKED** (ventana no alcanzada o no acreditada; §16, Q-4) |

### 12.14 F15 — interrupciones de proceso

| ID | Qué es | Inducción | Prueba positiva | Final esperado | Estado |
|---|---|---|---|---|---|
| F15-a{k} (k = a1…a9) | Reinicio del cliente Primary en las fronteras F1–F11 | Preset de F13-a{k} (HOLD) → export → **reload** de GM-A. Durante su ausencia GM-B puede asumir (relevo observado); al volver, GM-A retoma la primacía por menor id (B→A solo con cambio observado) | Frontera relevada; recovery del Primary vigente (`startup` o `primary-acquired`, `ready.js:157–174`, `:260`) | Discovery (`recovery-coordinator.js:197–237`) → forward o RR; resolución del mismo tx | Ejecutable |
| F15-a10 | Ídem en el cierre del receipt | Terminal (§10.3) | Evidencia terminal + relevo observado | Sin efectos nuevos | Ejecutable o BLOCKED (no aislable) |
| F15-c | Reinicio limpio del servidor (control diferenciado) | Preset `F15-c` (= `F5-a`, HOLD) → export de **S-PRIM y S-READ** (S-P1 **no** se instala en F15-c, Q-10) → `LQ` → `plat01a stop` (salida confirmada) → `LQ` → **cerrar la pestaña de GM-A** (destrucción del contexto con HOLD; nunca reanudación) → `LQ` → `plat01a start` → `LQ` → `plat01a prepare --unpause` → `LQ` | Frontera relevada **antes** del stop (snapshot BOUNDARY) | Discovery tras el arranque; solo persistencia limpia. **No** sustituye a interrupciones abruptas. Orden confirmado por Codex (Q-10): parada confirmada → destrucción de GM-A → arranque; el HOLD **nunca** se reanuda | Ejecutable |
| F15-b | Caída abrupta del proceso servidor | **No se ejecuta** | — | — | **BLOCKED** |

**Diseño futuro F15-b (NO ejecutable; requiere DEC-R2-10, diferida, y contrato propio; R2.1 B.4):** DataPath sintético exclusivo distinto de MtRolR3, proceso Foundry y puerto exclusivos, perfiles y allowlist propios, sin operación forzada bajo PLAT-01A (I4); copia fría **completa** del DataPath con hash verificado; marcador externo que sobreviva al proceso y pruebe la última escritura durable excluyendo la siguiente (HOLD); orden obligatorio: caída → preservar la copia del estado interrumpido → reiniciar **sobre esa copia** y observar la recovery → recién después restaurar el baseline. Restaurar primero invalida la prueba. Nada de esto se ejecuta en G3B1-CERT-01.

## 13. Casos transversales X1–X7 (R2.1 §5.2 adaptados a N = Q = 1; R2.2 §6.5)

| ID | Caso | Inducción | Prueba exigida | Esperado | Clientes | BLOCKED si |
|---|---|---|---|---|---|---|
| X1 | Mismo tx concurrente | S-P1: `captureIntent({tx: T, itemUuid, x, y})` y dos `sendDrop({tx: T, itemUuid, x, y})` en el mismo tick por el adaptador real (identidad de P1 preservada) | Dos `SOCKET_OUT` de `T`; GM-A: dos `SOCKET_IN` | Una reserva, un Ground, un débito (`receiptsForTx = 1`, `groundsForTx = 1`, conteo `delete` = 1); la segunda devuelve el mismo resultado o `TRANSACTION_CONFLICT`/en vuelo sin efectos (`transaction-coordinator.js:111–117`) | P1 (+ GM-A observación) | CIM falla (Q-3) |
| X2 | Mismo tx tras reload | Como F12-b (`caseId: "X2"`): captura vinculada antes del envío y, tras la recarga, `resendIntent({tx: T, capture, origin})` con el mismo tx y `payloadDigest` idéntico por la vía de §12.11.1 | `RESEND` `PROVEN`; `SOCKET_IN` de `T` en GM-A con el `requestId` del reenvío, `REPLAY_PROVEN` y respuesta correlacionada; GM-B sin segundo receipt ni Ground | Ídem X1 | P1 (+ GM-A observación) | CIM falla; vía de reenvío no autorizada (§4.9); `RESEND_REFUSED` o `REPLAY_UNPROVEN` |
| X3 | Contención de dos tx (N = 1) | S-PRIM `begin({…, contenders: {senders, expectedTx}})` (modo X3, sin activación). S-P1: `captureIntent` de `T1` y `T2` y `sendDrop({tx, itemUuid, x, y})` con `T1` y `T2` en el mismo tick (`expectedTx = [T1, T2]`, `senders = [P1]`); variante: P1 (S-P1, `T1`) y P2 **por la UI**, sin instrumentar P2 (`expectedTx = [T1, null]`, `senders = [P1, P2]`; el tx de P2 se fija al ver su `SOCKET_IN`) | **Solo en X3** se distinguen los **dos contendientes previstos**, correlacionados por `requestId` y tx (`CONTENDER_REGISTERED` por cada `SOCKET_IN` de un emisor previsto; reintentos del mismo tx con otro `requestId` se asocian al mismo contendiente). GM-B: listas de reservas, receipts y Grounds de ambos tx frente a BASELINE | **Exactamente una** reserva ganadora (`ground:<tx>` del ganador) y **cero efectos del perdedor**: sin reserva, sin Authority/Public, sin débito, receipt `failed` no-effects (`GROUND_CAPACITY_CONFLICT` o fuente no encontrada); conteo `delete` = 1 en total | P1 (+ GM-A observación) | CIM falla; un **tercer tx inesperado** (o un emisor no previsto) → `TX_UNEXPECTED`, **BLOCKED**; más de una reserva ganadora o efectos del perdedor → FAIL |
| X4 | Comercio → Ground | P1 ofrece `G1` a P3 en Comercio (UI); luego P1 intenta el drop | GM-B: reserva de Comercio activa sobre `G1` antes del drop | Rechazo del Ground (capacidad, `ground-commands.js:543–563`); reserva de Comercio intacta. Ambas reservas viven en `tradeRuntime` (excepción §9.1: sin fencing al despachar; no se afirma CAS) | Ninguno (A) | Comercio no disponible en el fixture |
| X5 | Ground → Comercio | Preset `X5` (HOLD en W11: reserva Ground **viva** `COMMITTING`, `G1` aún presente) → P1 intenta ofrecer `G1` en Comercio → luego cierre de GM-A y recovery | GM-B: reserva Ground `COMMITTING`, `G1` presente en el momento de la oferta | Rechazo de la oferta **por reserva viva** (no porque el ítem desapareció), con causa registrada; recuperación y estado final del drop. **Excepción §9.1:** la reserva viva y la oferta de Comercio son escrituras/lecturas de `tradeRuntime`; los escritores Trade tampoco tienen fencing al despachar (LEDGER-AUTH-01 H5). X5 prueba el rechazo por reserva viva, no la guarda del ledger; toda escritura `tradeRuntime` del cliente viejo tras el relevo se clasifica según §9.1.2 | GM-A | No se alcanza la ventana, o la causa del rechazo no es atribuible (un timeout o bloqueo no prueba un rechazo) |
| X6 | Carrera de equipado | Preset `X6` (HOLD en W12, entre la validación y el débito) → GM-B o P1 intentan equipar `G1` por la UI → cierre de GM-A y recovery | GM-B: estado de `G1` (equipado o no) y de la reserva antes del relevo | Rechazo del equipado, o ausencia de débito con liberación probada; sin slot colgado | GM-A | No hay ventana o la causa no es atribuible |
| X7 | Cambio externo de la fuente | Preset `X7` (HOLD en W12) → GM-B edita `G1` por la UI con su guarda normal → cierre de GM-A y recovery | GM-B: huella CHANGED antes del relevo | Sin débito ni compensación ciega; RR o cuarentena (`ground-commands.js:732–735`) | GM-A | La guarda impide la edición (se registra) — **nunca** eludir guardas |

Para X5–X7: un timeout o un bloqueo inducido no prueban un rechazo; se exigen causa, recuperación y estado final.

## 14. Veredictos

### 14.1 Por caso

- **PASS:** frontera probada (§10.1), evidencia mínima completa (§8.2) y resultado esperado, con el oráculo evaluado en estado determinado (§11).
- **FAIL:** violación observada. Ejemplos: duplicación o pérdida según el oráculo; segundo débito; PENDING o proyección incompleta usable por jugadores; más de un receipt o de un Ground por tx; reserva huérfana; escritura de un escritor caducado.
- **BLOCKED:** prueba insuficiente (frontera no alcanzada o no aislable, evidencia ilegible o no exportada, deriva de SHA o de identidades —incluida la identidad de hosts de S-PRIM frente a `game.scenes.get`/`game.actors.get` (Q-2)—, violación del TEE, `LQ` faltante o no conforme —incluida `UNREADABLE` `AFTER_PRESENT`—, relectura APPLY_THEN_THROW no confirmada, fuente sin `ABSENT_PROVEN` cuando se certifica una ausencia, frescura sin `freshProof.proven`, elementos nuevos frente a las listas de BASELINE no atribuibles al caso, `TX_AMBIGUOUS` —en **todos** los casos salvo los dos contendientes previstos de X3, que se correlacionan por `requestId` y tx; un tercer tx en X3 es `TX_UNEXPECTED` y también BLOCKED—, CIM fallido, intent capturado ausente o distinto del enviado, procedencia del replay no acreditada —`RESEND_REFUSED`, `REPLAY_UNPROVEN`—, `carry` no acreditado —`CARRY_REFUSED`—, digest `null` o inválido de GM-B —`DIGEST_REFUSED`, `REREAD_REFUSED`—, export sin `runId`/`caseId`/`exportDigest` verificable) o caso no inducible. Lo desconocido nunca cuenta como evidencia.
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
- **F0-R2/R3/R4** sin el auxiliar del fixture **o sin aprobación expresa de la baseline** con `G-EQ`/`G-Q2`/`G-SYN` (Q-8).
- **F12-a** si el reintento precede a `confirmDurable`, o si `confirmDurable` no acredita receipt `completed` y éxito del mismo Ground (Q-7).
- **F12-b, F12-c, X2 y replay de F14** sin la vía de reenvío autorizada (§4.9, §12.11.1), o con procedencia no acreditada (`RESEND_REFUSED` en P1, `REPLAY_UNPROVEN` en GM-A; v1.2).
- **Toda unidad que certifique una ausencia o una relectura APPLY_THEN_THROW** si GM-B devuelve `digest: null` (sin receipt del tx, sin huella preparada coincidente, sin presencia previa exacta, registro ausente, IDs/tx no vinculados) o si el `carry` tras recargar GM-B es `CARRY_REFUSED` (v1.2).
- **F14** sin ventana o sin las tres evidencias de Q-4.
- **X1–X3, F12, F14** con CIM fallido (Q-3: denegación `GROUND_GM_REQUIRED` correlacionada e instancia del adaptador constatada).
- **X3** con un tercer tx o un emisor no previsto.
- Todo bloque que requiera baseline tras un bloque con efectos durables mientras el restore no esté autorizado (Q-9, §4.8).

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
| F1–F5 | 10 (F1-a, F1-b, F2-a/b/c, F3, F4-a/b, F5-a/b) |
| F6 | 3 (F6-a, F6-b derivado, F6-c) |
| F7 | 6 (a/b/c × R/T) |
| F8–F11 | 9 (F8-a/b, F9-a/b, F10, F11 × 4) |
| F12 | 3 |
| F13 | 21 (a1…a10 × .1/.2, F13-b) |
| F14 | 1 |
| F15 | 12 (F15-a1…a10, F15-c, F15-b) |
| X | 7 |
| **Total** | **79** unidades identificables: **67 evaluables** y **12 BLOCKED por diseño** (F13-a1.2…a10.2, F13-b, F15-b) |

Suma: 7 + 10 + 3 + 6 + 9 + 3 + 21 + 1 + 12 + 7 = **79**. La v1.0 declaraba 11 en F1–F5 y 80 en total: se revisó la matriz de diseño (R2.1 §5.1, F1-a…F5-b) y **no falta ninguna unidad** (F1–F5 tiene diez filas); el total se corrige a 79 sin añadir ejecuciones (B-P2-05). De las 67 evaluables, las BLOCKED condicionales de §14.3 (p. ej. F0-R2/R3/R4 sin Q-8, F12-b/c, X2 y el replay de F14 sin §4.9) se determinan al ejecutar; no cambian el inventario. F6-b es derivada (sin corrida propia) y cuenta como unidad evaluable.

## 15. Snippets (revisión independiente de Codex)

| ID | Archivo | Cliente | Contenido |
|---|---|---|---|
| S-PRIM | `docs/runtime/g3b1-cert-snippets/S-PRIM-primary-gm-a.md` | GM-A | Wrappers reversibles por instancia (`Scene#setFlag`, `game.settings.set`, `Actor#deleteEmbeddedDocuments`, `fromUuid`, `socket.emit`), presets por caso, vinculación pasiva del tx, REJECT / APPLY_THEN_THROW (con confirmación por digest de GM-B antes de lanzar) / HOLD (sin API de reanudación), retención de respuesta F12-a con `confirmDurable` reforzado (receipt `completed` + mismo Ground, Q-7), digest de delete solo `ABSENT_PROVEN` con tx y huella preparada (v1.2), rechazo de digest nulo (`REREAD_REFUSED`), `SOCKET_IN_DIGEST` y `verifyReplay` (procedencia del replay, v1.2), modo X3 de dos contendientes correlacionados por `requestId` y tx, `hostsCurrent()` (identidad frente a `game.scenes.get`/`game.actors.get`, Q-2), export y restauración por identidad |
| S-READ | `docs/runtime/g3b1-cert-snippets/S-READ-reader-gm-b.md` | GM-B | Lector de solo lectura: Scene flags Authority/Public y `groundCommandReceipts`, setting `mtrol.tradeRuntime` (reserva `ground:<tx>`), Actor/Item fuente con huella, checkpoints TC, Primary efectivo, oráculo `oracleState`, IDs vinculados a la corrida, listas iniciales enumeradas de BASELINE (tx, receipts, Authority/Public, reservas) y `newSinceBaseline`, fuente `EXACT`/`CHANGED`/`ABSENT_PROVEN`/`UNREADABLE`/`UNBOUND`/`ABSENT_UNPROVEN`, `freshProof` (frescura acreditada, no etiqueta), digests para APPLY_THEN_THROW y F12-a con **digest nulo bajo incertidumbre** (v1.2), `carry` con procedencia verificada (v1.2), `runId`/`caseId`/`exportDigest` en el export, hooks pasivos |
| S-P1 | `docs/runtime/g3b1-cert-snippets/S-P1-emitter-p1.md` | P1 | Observador de `socket.emit` (paso transparente), observador de respuestas, CIM correlacionado (`GROUND_GM_REQUIRED`) + constatación de la instancia del adaptador (Q-3), `captureIntent` previo al envío con captura vinculada (`runId`, `caseId`, `userId`, `sceneId`, tx, intent, `payloadDigest`, `bindingDigest`; v1.2), envío por `createGroundDropCanvasHandler` con tx fijo y `itemUuid`/`x`/`y` obligatorios, `resendIntent` por `requestPrimaryGM` con procedencia acreditada (§12.11.1), corte F14 preservado con su registro de origen (`recoverCut`) |

Reglas comunes en `docs/runtime/g3b1-cert-snippets/README.md`. Las referencias [H] de cada hook figuran en la cabecera de cada snippet.

**Secuencia estándar de un bloque A+C (resumen):** `LQ` → `status` → (restore §6.2 solo con el permiso de §4.8) → `prepare --unpause` → `LQ` → S-READ `begin` (IDs de la corrida) y baseline (§7.2, listas iniciales) → `watch` en GM-B → S-PRIM `begin`/`arm` en GM-A (`arm` verifica `hostsCurrent()`) (y S-P1 si el caso lo autoriza: `begin` → `loadAdapter` con CIM → `captureIntent`, captura copiada al acta) → inducción → observaciones BOUNDARY / intermedias → (relevo o reload según el caso) → POST_RECOVERY y FINAL → export de todos los registros → `restore()` o destrucción de la pestaña → `LQ` → `status`.

## 16. Puntos de Codex: dictamen (QA 2026-12-18) y tratamiento en v1.1

| ID | Punto (v1.0) | Dictamen de Codex | Tratamiento en v1.1 |
|---|---|---|---|
| Q-1 | La escritura del ledger (`settings.set(tradeRuntime)`) no pasa por `persistAtBoundary`: la guarda corre dentro del `mutator` y la escritura después | Confirmado el `await`. HOLD no despacha. Protección del escritor vivo sin acreditar; reproducción B-P1-01 | Excepción de autoridad del ledger documentada (§1, §9 W4/W9/W19 y nota b, §9.1) y aplicada a F1-a, F1-b, F3, F8-b, F9-a/b, F13-a2/a8, X4, X5. F13-a{k}.2 BLOCKED (todas). Sin CAS ni fencing servidor. Referencia a `LEDGER-AUTH-01`; motor derivado a MASTER |
| Q-2 | Wrappers sobre la **instancia** (Scene, Actor, `game.settings`, `game.socket`, `globalThis.fromUuid`); confirmar que 14.365 no recrea Scene/Actor en un update | Condicional a V14.365. `restore` comparaba el método del objeto guardado, no la instancia vigente. Comparar además `game.scenes.get` y `game.actors.get` con los hosts retenidos. Sin identidad, BLOCKED | S-PRIM `hostsCurrent()`: compara `game.scenes.get(sceneId)`, `game.actors.get(actorId)`, `game.settings`, `game.socket` con los hosts retenidos; se invoca al armar, en cada snapshot BOUNDARY/FINAL y dentro de `restore()`. Discrepancia → `HOST_IDENTITY_MISMATCH`, caso BLOCKED (§14.1) |
| Q-3 | CIM de S-P1 con `mtrolGroundInspect` | CIM insuficiente: aceptaba cualquier `ok:false` distinto de timeout, y sin GM `socket-requests.js:30–40` devuelve eso sin emitir. Exigir denegación `GROUND_GM_REQUIRED` correlacionada con solicitud y respuesta reales y constatar la instancia del adaptador antes de usarla | S-P1 `loadAdapter`: exige `SOCKET_OUT` `mtrolGroundInspect` con `requestId` R, `SOCKET_RESP` del mismo R con `reasonCode === "GROUND_GM_REQUIRED"` (`ground-commands.js:119–128`; propagado por `sockets.js:62–84`) y respuesta de `requestPrimaryGM` igual; luego constata la instancia del adaptador (§15, S-P1). Si no, BLOCKED |
| Q-4 | F14: P1 recibe `updateScene` del receipt; navegar a `about:blank` equivale a cerrar la pestaña | Navegar solo vale si GM-A confirma USER disconnected antes de RESPONSE_OUT y existe TC no terminal al corte. CUT es local a P1: preservarlo fuera de la página antes de perder contexto y exigir observación propia de GM-B. Si no, BLOCKED | §12.13: las tres evidencias obligatorias; `CUT` en consola preservada y `sessionStorage` antes de navegar (`recoverCut()`); S-READ registra el estado del tx en `WATCH userConnected` |
| Q-5 | Una corrida puede acreditar F{x} y F13-a{k}.1 (y X5 con F13-a3) | Sí, con evidencia completa y veredictos independientes; sin duplicar recuento de escrituras ni confundir causas | §12.12 actualizado |
| Q-6 | Drop iniciado por el propio Primary GM-A | Sí al control GM-B. GM-A solo observación | §3.5 actualizado; sin efecto en la matriz |
| Q-7 | Digest de APPLY_THEN_THROW por proyección `{revision, registro del tx}` | Aceptable con revisión, tx, entidad y transición exactas; diferencia o atribución incierta bloquea. Exceptuar el digest débil de delete (B-P1-04). Para F12-a exigir receipt existente `completed` y éxito del mismo Ground además del hash | §10.2; digest de delete solo con `ABSENT_PROVEN` (S-READ/S-PRIM); `confirmDurable` exige receipt existente, `completed`, respuesta retenida `ok: true` y mismo `groundId`, además del digest (S-PRIM) |
| Q-8 | Auxiliares `G-EQ`, `G-Q2`, `G-SYN` | Requieren aprobación expresa de baseline; sin ella F0-R2/R3/R4 BLOCKED | §4.10, §7.1, §14.3 |
| Q-9 | Restore en frío con `robocopy /MIR` y verificación por manifiesto | No autorizar el espejo actual (B-P1-03) | §6.2 reescrito (identidad y hash del manifiesto contra el acta, inventario no vacío y exacto en ambos sentidos, rutas confinadas sin enlaces, destino revalidado, salida de copia y verificación posterior) y **compuerta**: sin permiso separado no se ejecuta ningún restore (§4.8) |
| Q-10 | F15-c: cerrar GM-A entre `stop` y `start` | Sí al orden parada confirmada → destrucción de GM-A → arranque, sin reanudar HOLD. F15-c solo persistencia limpia. No instalar S-P1 para F15-c | §12.14 corregido ("export de S-PRIM y S-READ"); §3.3 excluye F15-c de S-P1 |
| Q-11 | `plat01a-usage.md:59` indica borrar a mano un `.recover` huérfano | Prevalece la prohibición de borrar `.recover` bajo TEE. Bloquear y escalar | §2.8 y §5.3: nunca se borra; se bloquea y se escala |

## 17. Registro de cambios

| Versión | Fecha | Cambio |
|---|---|---|
| 1.0 | 2026-12-18 | Versión inicial (DEC-R2-03, solo redacción). Incorpora R2.1 frente B y R2.2 G1–G3 y §6. Estado PROCEDURE_READY_FOR_QA; no ejecutado |
| 1.1 | 2026-12-18 | R2 (G3B1-CERT-01 R2, autorizado por Dirección): corrige **exclusivamente** los hallazgos de QA de procedimiento de Codex (sección B). Solo documentación; sin cambios de motor. Snippets `g3b1-snippets/2`. Estado PROCEDURE_READY_FOR_QA; no ejecutado |
| 1.2 | 2026-12-18 | R3 (G3B1-CERT-01 R3, autorizado por Dirección): resuelve **exclusivamente** B-P1-02 y B-P1-04 (abiertos tras la QA de R2). Solo documentación; sin cambios de motor. Snippets `g3b1-snippets/3`. Se conservan las 79 unidades (67 + 12 BLOCKED por diseño) y todos los cierres anteriores. Estado PROCEDURE_READY_FOR_QA; no ejecutado |

### 17.1 Mapa hallazgo → cambio (v1.1)

| Hallazgo Codex | Cambio | Dónde |
|---|---|---|
| **B-P1-01** frontera local del ledger | Excepción de autoridad del ledger: guarda dentro del mutador asíncrono, escritura tras `await`, sin revalidación al despachar, `tradeRuntime` fuera de `persistAtBoundary`; sin extrapolar la guarda de `Scene#setFlag`; F13-a{k}.2 BLOCKED (todas; R8/R9 no cubren k = 2, 8); sin CAS ni fencing servidor; referencia a `LEDGER-AUTH-01`; clasificación de escrituras del ledger cerca de un relevo | §1 (garantía), §4.7, §9 (W4, W9, W19, nota b), **§9.1**, §12.2 (F1-a, F1-b), §12.4 (F3), §12.9 (F8-b, F9-a/b), §12.12 (a2, a8, F13-a{k}.2), §13 (X4, X5), §16 Q-1 |
| **B-P1-02** replay imposible tras borrar la fuente | Intent real capturado antes del envío (`captureIntent`, `INTENT_CAPTURED`); reenvío por el servicio real `requestPrimaryGM(GROUND_SOCKET_ACTION.DROP, intent, {transactionId})` (`ground-drop-adapter.js:51–55`; `socket-requests.js:24–78`) con mismo tx y payload; F12-c varía solo una posición válida; nunca se recrea el Item; exige entrada al Primary y resultado del receipt; sin autorización → BLOCKED | §3.3, §4.9, **§12.11** (F12-b, F12-c, **§12.11.1**), §12.13 (F14), §13 (X2), §14.3; S-P1 |
| **B-P1-03** restore sin verificación exacta | Identidad y hash del manifiesto contra el acta; inventario no vacío y exacto en ambos sentidos; rutas canónicas confinadas sin enlaces/reparse; destino revalidado justo antes; incertidumbre → bloqueo antes de copiar; salida de `robocopy` ∈ {0–3} y verificación posterior exacta; **compuerta Q-9** (no autorizado, permiso separado) | §4.8, §5.1, §6.1, **§6.2**, §8.1 |
| **B-P1-04** evidencia de lectura falsa | Digest de delete solo con `ABSENT_PROVEN` (Actor y colección legibles, IDs vinculados, presencia previa exacta); estados `UNREADABLE`/`UNBOUND`/`ABSENT_UNPROVEN`; sin evidencia no se confirma el retorno perdido; BASELINE con listas iniciales enumeradas y `newSinceBaseline`; frescura acreditada por `freshProof` (no etiqueta) | §7.2, §8.2, §10.2, §11.2, §12.5 (F4-b), §14.1; S-READ, S-PRIM |
| **B-P2-05** inventario 79 vs 80 | F1–F5 = 10 (no falta ninguna unidad frente a R2.1 §5.1); total 79 = 67 evaluables + 12 BLOCKED por diseño | §14.5 |
| **B-P2-06** X3 invalida su evidencia | Solo en X3: dos contendientes previstos correlacionados por `requestId` y tx; tercer tx → BLOCKED; exactamente una reserva ganadora y cero efectos del perdedor; `TX_AMBIGUOUS` se mantiene en todos los demás casos | §13 (X3), §14.1; S-PRIM (modo X3) |
| **Q-1…Q-11** | Dictámenes incorporados tal como los escribió Codex | §16 (columna "Tratamiento en v1.1") |
| **Controles y límites** (LQ) | `ItemNotFoundException` tras detectar presencia → `UNREADABLE` `AFTER_PRESENT` (bloquea); solo la ausencia inicial acredita ABSENT | §5.2, §5.3 |

### 17.2 Mapa ítem → cambio (v1.2, R3)

El texto literal de la QA de Codex sobre R2 no estaba disponible al redactar R3; los ítems siguientes son los del mandato de Dirección para R3, que los derivan de esa QA.

| Hallazgo | Ítem del mandato | Cambio | Dónde |
|---|---|---|---|
| **B-P1-02** | Vincular la captura original con `runId`, usuario, escena, `transactionId`, intent y digest | `captureIntent` produce la captura vinculada `{kind, v, runId, caseId, userId, sceneId, transactionId, intent, payloadDigest, capturedAt, bindingDigest}` antes de cualquier `SOCKET_OUT` del tx; `payloadDigest = createReceiptFingerprint(intent)` (= `receipt.fingerprint` del drop); `bindingDigest` sobre la captura canónica; `begin` de S-P1 exige `runId`, `caseId`, `sceneId` | §8.2 (IDs), §12.11.1 (1); S-P1 §1, `begin`, `captureIntent` |
| **B-P1-02** | Bloquear cualquier replay cuya procedencia no pueda acreditarse | P1: `provenance` (captura íntegra, corrida, usuario, Scene, tx, caso de origen, campos, `payloadDigest`, export de origen íntegro con captura previa al primer envío y `SEND`/`SEND_DIGEST`) → si falla, `RESEND_REFUSED` sin emitir. Primary: `SOCKET_IN_DIGEST` + `verifyReplay` (emisor = usuario de la captura, payload idéntico, receipt único con huella = `payloadDigest`) → `REPLAY_UNPROVEN` = BLOCKED. F14: registro de origen preservado en `sessionStorage` y `CUT_RECOVERED` con `originDigest` | §4.9, §12.11 (F12-b/c), §12.11.1 (3, 6), §12.13, §13 (X2), §14.1, §14.3; S-P1 `provenance`, `resendIntent`, `cutOnReceipt`, `recoverCut`; S-PRIM `observeSockets`, `verifyReplay` |
| **B-P1-02** | Restringir la variación de posición a F12-c | `REPLAY_ORIGIN` y `POSITION_CASE`: `position` solo con `caseId === "F12-c"` (si no, `POSITION_OUTSIDE_F12C`); F12-c exige `position` (`F12C_WITHOUT_POSITION`) y captura de origen F12-b; en los demás, `payloadDigest` enviado idéntico (`SENT_DIGEST_RULE`); en el Primary, `PAYLOAD_NOT_IDENTICAL` / `F12C_NOT_POSITION_ONLY` | §12.11 (F12-c), §12.11.1 (4); S-P1 `provenance`, `resendIntent`; S-PRIM `verifyReplay` |
| **B-P1-02** | Corregir las instrucciones `sendDrop` que omiten `itemUuid` | Todas las instrucciones usan `sendDrop({tx, itemUuid, x, y})`; `sendDrop` exige los cuatro y los compara con la captura (`SEND_REFUSED`, `BLOCKED_SEND_MISMATCH`). Contrato real citado: `ground-drop-adapter.js:14–24`, `:30–39`, `:50–55`; `socket-requests.js:24–29`, `:68–76` | §12.11 (F12-a, F12-b), §12.11.1 (2), §12.13 (F14), §13 (X1, X3); S-P1 §1, `sendDrop`, §3 |
| **B-P1-02** | Incluir `payloadDigest` en las instrucciones de F12-b | F12-b: `resendIntent({tx, capture, origin})` con la captura literal (contiene `payloadDigest`), verificación de `payloadDigest` antes de emitir y exigencia de `RESEND.payloadDigest` = `payloadDigest` = `SOCKET_IN_DIGEST` en GM-A | §12.11 (F12-b); S-P1 §3 |
| **B-P1-04** | Incorporar `runId` y `caseId` a la evidencia exportada | Export de S-P1, S-READ y S-PRIM con `runId`, `caseId` y `exportDigest`; S-READ y S-P1 exigen `runId`/`caseId` en `begin`; cada registro lleva `runId`, `caseId`, `seq` | §8.2 (Registros); S-P1, S-READ, S-PRIM `export` |
| **B-P1-04** | Verificar la procedencia al importar `carry` | `carry` = export anterior literal; `verifyCarry` (digest, corrida, caso, lector, IDs, página anterior, `txs`, secuencia, BASELINE por `baselineSeq`, presencia por `observedSeq` con huella) → `CARRY_ACCEPTED` o `CARRY_REFUSED` (BLOCKED; ninguna ausencia acreditable) | §7.2, §14.1, §14.3; S-READ `verifyCarry`, `begin` |
| **B-P1-04** | Exigir receipt y huella preparada correspondientes a la transacción y fuente observadas | `digestFor(delete)` exige tx vinculado, receipt `ground.drop` del tx con `prepared` coherente (tx, Scene, `sourceItemId`, `sourceActorUuid`, `sourceItemUuid`) y `expectedSourceFingerprint`; `ABSENT_PROVEN` exige presencia previa con esa huella (`NO_PREPARED_FINGERPRINT`, `PRIOR_PRESENCE_NOT_EXACT`); proyección `{kind, tx, actorId, itemId, expectedSourceFingerprint, status}` igual en S-PRIM | §14.3; S-READ `sourceStatus`, `digestFor`; S-PRIM `classify` (delete) |
| **B-P1-04** | Ante incertidumbre, digest nulo y BLOCKED | `digestFor` devuelve `digest: null` + `verdictHint: "BLOCKED"` ante IDs/tx no vinculados, Scene ausente, registro ausente, `groundId` ajeno, receipt no probado, fuente no `ABSENT_PROVEN` o excepción; S-PRIM rechaza digest nulo o inválido (`REREAD_REFUSED`, `readerDigestValid` en `confirmDurable`) | §14.1, §14.3; S-READ `digestFor`; S-PRIM `confirmReread`, `confirmDurable` |

**Sin cambios en v1.2:** inventario (§14.5: 79 = 67 evaluables + 12 BLOCKED por diseño), BLOCKED por diseño (§14.2), y los cierres de B-P1-01, B-P1-03, B-P2-05, B-P2-06 y Q-1…Q-11 (§16, §17.1).
