# MT-DEVOPS-01 · F1 · Contrato arquitectónico del Development Pipeline 2.0 · **R2**

RIESGO: CRÍTICO · OWNER: MASTER · RAMA: `devops/mt-devops-01-f1` · BASE: `develop@17d0f18`
REVISIÓN PREVENTIVA CODEX: R1 = CHANGES_REQUIRED sobre `60e56ce` (4 P0, 9 P1, 2 P2; 1/11 checks). Este R2 pide nueva revisión sobre su HEAD exacto.

**R2 es el documento único vigente.** Reemplaza por completo al contrato original (`60e56ce`) y a sus deltas R1 y DEC-F1-07 (`a704463`, `e17b671`); el historial queda en git.

Alcance: solo documentación. No crea infraestructura, credenciales, cuentas, tareas ni cambios de rulesets, y no toca lógica de MT.

```
TASK: MT-DEVOPS-01
PHASE: F1
REVISION: R2
BASE_SHA: develop 17d0f18
PREVIOUS_HEAD: e17b671 (último auditado por Codex: 60e56ce)
STATUS: DESIGN_READY_FOR_PREVENTIVE_QA
F2_AUTHORIZATION: BLOCKED
```

Convenciones:
- `REQ-*` = requisito verificable.
- "Garantiza" solo se usa para lo que imponen el SO o GitHub. Lo demás es un "control", con su límite declarado en §14.
- Las rutas locales llevan marcadores, porque el repo es público.

---

## 1. Fuente de los hallazgos y reconciliación

**Fuente.** El texto literal del informe PREVENTIVE_QA_R1 de Codex **no llegó** a este hilo: no está en el PR ni en los archivos del proyecto. R2 se apoya en el brief R2 de Dirección del 22/12/2026, que nombra los 15 hallazgos y lo que se espera de cada uno. Si el texto de Codex trae algo que ese brief no menciona, queda abierto y se agrega en R2.1.

**Reconciliación.** Codex auditó `60e56ce`. Después se agregaron `a704463` (Delta R1) y `e17b671` (DEC-F1-07). La columna "Estado en e17b671" de §21 indica qué cubría ya el contrato antes de R2.

**Ningún hallazgo se da por cerrado** por una decisión de Dirección ni por este documento: todos quedan `ADDRESSED_IN_DESIGN` hasta el veredicto de Codex.

## 2. Decisiones vigentes

| ID | Decisión de Dirección | Dónde se implementa |
| --- | --- | --- |
| D-DO-01..08 | Host en la PC principal; solo suscripciones; preautorización por gates; 2 agentes y 3 ciclos; solo juanbidart10; publicar solo veredicto, SHA y resumen sanitizado; PLAT-01C antes del runtime destructivo; piloto sobre docs | §3–§13 |
| DEC-F1-01 | Cuentas estándar `mt-orch`, `mt-dev`, `mt-qa` | §3.2 |
| DEC-F1-02 | Push y publicación solo desde la orquestación, con control efectivo | §4 (broker) |
| DEC-F1-03 | `mt-rt` para Foundry (F4); PLAT-01C prerrequisito | §11 |
| DEC-F1-04 | Firma SSH protegida de MASTER, orquestador y proceso de Codex, ligada a pedido, sujeto y refs | §5 |
| DEC-F1-05 | Ventana 01:00–08:00 America/Argentina/Buenos_Aires; ejecución manual con los mismos gates; 2 agentes; 3 ciclos | §9, §16 |
| DEC-F1-06 | Retención 90 días y luego compresión; worktrees y backups nunca se borran sin autorización | §12 |
| DEC-F1-07 | GitHub App privada sin admin + rulesets | §4 |
| Brief R2 | Sin PAT admin personal; sin consumo facturable adicional; desacoplado de v1.4.5 | §4, §12, REQ-SCOPE-01 |

REQ-SCOPE-01: ningún hito de MTROL v1.4.5 depende de este pipeline.

Las decisiones **nuevas** que necesita R2 están en §20 (DEC-F1-08..10).

## 3. Arquitectura y fronteras de confianza

### 3.1 Raíz de confianza

1. La cuenta admin de Juan.
2. Windows 11 Pro: NTFS, cuentas, Task Scheduler y Windows Sandbox.
3. GitHub: rulesets y permisos de la App.
4. Los servicios de Anthropic y OpenAI.

Todo lo demás es no confiable por defecto: ramas, PR, issues, informes, salidas de modelos y el propio orquestador. Un admin comprometido rompe todas las garantías (§14).

### 3.2 Identidades

Cada identidad existe porque un hallazgo exige separar esa responsabilidad (P0-01, P0-02). Ninguna es admin.

| Identidad | Tipo | Ejecuta | Por qué está separada | Secreto que custodia |
| --- | --- | --- | --- | --- |
| `mt-orch` | cuenta estándar | El orquestador: estados, worktrees y pedidos | DEC-F1-01 | ninguno |
| `mt-dev` | cuenta estándar | Claude (MASTER y subagentes) | DEC-F1-01 | login de Claude Pro |
| `mt-qa` | cuenta estándar | **Solo** el proceso de inferencia de Codex | P0-02: Codex, runner y firmante deben ser distintos | login de Codex |
| `mt-qarun` | cuenta estándar **nueva** | El QA Runner: prepara la instantánea, lanza Codex y el Sandbox, junta las salidas | P0-02 | ninguno |
| `mt-sign` | cuenta estándar **nueva** | El firmante de veredictos, declaraciones públicas y anclas del historial | P0-02, DEC-F1-04 | clave privada de QA |
| `mt-gh` | cuenta estándar **nueva** | El GitHub Broker | P0-01 | clave privada de la App |
| `mt-rt` | cuenta estándar (F4) | El runtime de Foundry | DEC-F1-03 | ninguno nuevo |
| MT-Guard | tarea como SYSTEM | **Solo** el watchdog de STOP | P0-03: hace falta privilegio para detener otras cuentas | clave de comprobantes de STOP |
| Windows Sandbox | VM desechable | El código del sujeto (tests y repros) | P0-04 | ninguno; sin red ni carpetas sensibles |

Alternativas descartadas: juntar runner y firmante (P0-02 lo prohíbe) y darle el broker al orquestador (P0-01).

### 3.3 Flujo y fronteras

```
 lote (develop, merge de juanbidart10)
        │ (lo verifica mt-orch y, por su cuenta, mt-sign y mt-gh)
 mt-orch ──req\dev──► mt-dev: Claude ──commits──► worktree
    │                        └── pruebas ──► Sandbox (sin red, worktree en lectura)
    ├──req\gh──► mt-gh: Broker ──API de la App (token mínimo por operación)──► GitHub
    ├──req\qa──► mt-qarun ──► mt-qa: Codex (lectura, sin ejecutar el sujeto)
    │                  └──► Sandbox (repro de la allowlist) ──► resultados como dato
    │            mt-qarun ──qa\out──► mt-sign: valida por su cuenta y firma
    └── lee el veredicto firmado y la declaración pública firmada
 MT-Guard (SYSTEM) vigila control\STOP y puede detener todo
```

Cada flecha `req\*` es una frontera de confianza. Lo único que cruza es un archivo JSON, que se valida contra su schema y se acepta solo si el propietario NTFS es el esperado.

## 4. GitHub Broker (P0-01, DEC-F1-02, DEC-F1-07)

### 4.1 Interfaz cerrada

- `mt-gh` es la única identidad con la clave de la App. ACL: `C:\MT\gh\key\` solo para `mt-gh`.
- Atiende pedidos `mt-gh-req/1` de `req\gh\` y solo los acepta si el propietario NTFS del archivo es `mt-orch`.

Operaciones permitidas (**lista cerrada: todo lo demás se rechaza**):

| Operación | Qué valida el broker por su cuenta | Permiso del token para esa operación |
| --- | --- | --- |
| `push_task_branch` | Ver la lista debajo de esta tabla | `contents:write` |
| `open_draft_pr` | Base exactamente `develop`; head = rama de tarea; siempre draft; título y cuerpo de plantilla fija con campos tipados | `pull_requests:write` |
| `post_statement` | Publica **textual** una declaración `mt-public-statement/1` con firma válida de `mt-sign` (§5.6) | `pull_requests:write` |
| `read_checks` | Lee los check-runs del SHA | `checks:read` |

Validaciones de `push_task_branch`:
- la rama está declarada en un lote que el broker verificó por su cuenta (REQ-AUTH-01);
- importa un `git bundle` en su propio clon y comprueba que la base es el `baseRef` del lote y que todos los commits descienden de ella;
- ningún archivo queda fuera de `scope.allow`;
- nada en `.github/**`, `.claude/**`, `.codex/**`, `.mcp.json`, `CLAUDE.md` ni `AGENTS.md`, salvo que el lote lo permita; `.github/workflows/**` **nunca**;
- sin tags;
- fast-forward sobre el HEAD remoto esperado.

No existen operaciones de merge, ready-for-review, aprobación, release, tag, borrado de ramas, dispatch de workflows ni edición de settings.

- **REQ-GH-10 · Token mínimo por operación.** El broker pide un token de instalación con `permissions` restringidos a esa operación y `repositories:["MtRol"]`. Lo usa una vez y lo descarta (vence en ≤ 1 h). Lo impone GitHub.
- **REQ-GH-11 · Permisos máximos de la App.** Contents RW, Pull requests RW, Checks R y Metadata R. **Sin** Administration, **sin** Workflows y **sin** Actions write. El dispatch manual no hace falta: abrir el PR a develop dispara `ci.yml` por `pull_request`.
- **REQ-GH-12.** Actions R solo si F2 demuestra que hace falta para leer logs.

### 4.2 Controles de GitHub (segunda capa; los aplica Juan en la preparación de F2)

| Control | Qué impone | Límite conocido |
| --- | --- | --- |
| App sin rol admin | No hereda el bypass `always` del rol admin. Verificado por API en los rulesets 28884390 y 28884035: 0 aprobaciones y bypass para admin | — |
| "Restrict updates" en develop y main, con bypass solo para admin | La App no puede actualizar esas ramas: ni merge ni push | Juan mergea vía bypass admin, igual que hoy |
| Ruleset de tags `**` (crear, actualizar y borrar restringidos; bypass admin) | La App no puede crear ni mover tags | — |
| Ruleset de ramas: la App solo crea y actualiza `devops/**` y los patrones del lote; non_fast_forward y deletion bloqueados | Contiene los pushes válidos | — |
| Sin permiso Workflows | GitHub rechaza los pushes de la App que crean o cambian `.github/workflows/**` | Cierra la escalada por workflows modificados |

**Releases sobre tags existentes (límite explícito).** Según la documentación de la API, crear un release exige `contents:write`, y los rulesets de tags protegen refs pero **no** impiden crear un release sobre un tag que ya existe. Por eso esta prohibición no la impone GitHub. La imponen tres cosas:
- la custodia de la clave: solo `mt-gh` la tiene;
- la interfaz cerrada: no hay operación de release;
- los tokens por operación: `push_task_branch` pide `contents:write`, pero ese token nunca sale del broker y se descarta.

Riesgo residual R-GH-01: si `mt-gh` está comprometida, podría crear un release. La prueba N-09e lo documenta como "no impuesto por GitHub", no como PASS.

**Escalada por workflows.** Sin permiso Workflows y con el broker rechazando `.github/**`, ningún PR del pipeline puede cambiar `ci.yml`.

**Pendiente de verificar (NOT_RUN):**
- el permiso por defecto de `GITHUB_TOKEN` del repo y la política de Actions (G-GH-02). Desde el entorno de esta revisión esos endpoints devuelven 403, así que los verifica Juan en la preparación de F2;
- que la App y los rulesets no tengan costo en un repo público (G-GH-03).

- **REQ-GH-13:** ningún PAT. El PAT admin personal está prohibido.
- **REQ-GH-14:** antes de cada push, el broker verifica el lote **por su cuenta**: el archivo está en develop y el PR que lo trajo tiene `merged_by.login == "juanbidart10"` (API pública).

## 5. Cadena de QA independiente (P0-02, P1-03, P1-08, P1-09, DEC-F1-04)

### 5.1 Pasos

1. **Pedido.** `mt-orch` escribe `req\qa\<requestId>.json` (`mt-qa-req/1`, §15) con un nonce de 128 bits, `expiresAt` (≤ 2 h), el sujeto y las refs.
2. **Preparación.** `mt-qarun` valida el schema y que el propietario NTFS sea `mt-orch`. Arma `qa\work\<requestId>\` con:
   - `trusted\`: prompt, schema y manifiesto tomados de su **propia** materialización del `trustedRef` (§7);
   - `subject\`: una instantánea de **solo lectura** del `headSha`, desde un clon anónimo y sin `.git`.
3. **Codex.** `mt-qarun` lanza Codex como `mt-qa`:
   - `codex exec --sandbox read-only --ephemeral -m <modelo> -C qa\work\<id>`;
   - con el perfil confiable (§6.3), `--output-schema` y `--json`;
   - `mt-qa` solo puede leer `qa\work\<id>` y su propio `CODEX_HOME`.
4. **Reproducciones.** Si el veredicto pide repros (`repro[]`, solo comandos de la allowlist del manifiesto), `mt-qarun` las corre en Windows Sandbox (§6.2). Después lanza **una** corrida nueva y efímera de Codex con los resultados como dato. Máximo una ronda de repro por pedido.
5. **Salida.** `mt-qarun` deja en `qa\out\<requestId>\` el veredicto, el log JSONL crudo y los resultados de repro.
6. **Firma.** `mt-sign` valida y firma (§5.3).
7. **Aceptación.** `mt-orch` acepta solo veredictos firmados (§5.4).

### 5.2 Separación efectiva

| Recurso | Codex (`mt-qa`) | `mt-qarun` | `mt-sign` | Código del sujeto |
| --- | --- | --- | --- | --- |
| Clave de QA (`C:\MT\sign\key\`) | — | — | R | — (el Sandbox no la mapea) |
| `qa\out\` | — | RW (dueño) | R | — |
| `sign\out\` (firmas y ledger) | — | R | RW (dueño) | — |
| `qa\work\<id>\` | R | RW | — | Solo dentro del Sandbox, en lectura |

Codex no escribe en ningún lado fuera de su `CODEX_HOME`. `mt-qarun` captura su resultado desde stdout y `-o`, hacia una carpeta propia.

### 5.3 Validación del firmante (REQ-SIG-10..16)

`mt-sign` firma solo si comprueba **por sí mismo** cada punto:

- **10 · Identidad.** El propietario NTFS del pedido es `mt-orch`; el del veredicto, el log y las repros es `mt-qarun`.
- **11 · Vigencia.** `now < expiresAt`; el lote está vigente; ni `trustedRef` ni la clave figuran en `revocations.json` del ref confiable (§8).
- **12 · Sujeto.** Desde su propio clon anónimo recalcula `treeSha` de `headSha` y `diffSha256` de `baseSha..headSha`, y los compara con el pedido.
- **13 · Cobertura.**
  - El veredicto trae todos los checks que el manifiesto exige para esa fase y riesgo (§5.5), cada uno con evidencia no vacía.
  - `PASS` exige cero hallazgos P0/P1 y ningún check requerido en `FAIL` o `NOT_RUN`.
- **14 · Consumo único.** `requestId` y `nonce` no figuran en `sign\out\ledger.jsonl`. Se anotan **antes** de devolver la firma (append + flush).
- **15 · Integridad.** `rawLogSha256` coincide con el log, y el log contiene un `turn.completed` del modelo declarado.
- **16 · Sobre canónico firmado** con `ssh-keygen -Y sign -n mt-qa-verdict`. Incluye: requestId, nonce, taskId, phase, repo, baseSha, headSha, treeSha, diffSha256, trustedRef, manifestSha256, promptSha256, verdictSha256, rawLogSha256, codexVersion, model, batchId y signedAt.

Si falla cualquier punto, no firma: escribe `sign\out\<requestId>.rejected.json` con el motivo y el pedido queda consumido.

### 5.4 Aceptación por el orquestador (REQ-SIG-20..22)

- **20.** Firma válida contra `tools/devops/keys/mt-qa.pub` del ref confiable.
- **21.** El nonce corresponde a un pedido propio pendiente, que se marca consumido en el ledger de `mt-orch`.
- **22.** El contexto sigue igual (§8): el HEAD actual de la rama es `headSha`, y la base, el lote, el `trustedRef` y el manifiesto no cambiaron.

### 5.5 Manifiesto confiable de checks (P1-08)

- `tools/devops/manifests/qa-checks.json`, en el ref confiable, fija los checks requeridos por fase y riesgo. Ejemplo para una implementación de riesgo ALTO: `CI_GREEN_EXACT_SHA`, `SCOPE_RESPECTED`, `NO_TEST_WEAKENING`, `CONTRACT_COMPLIANCE`, `PRIOR_FINDINGS_ADDRESSED`, `NO_SECRETS`, `NO_FORBIDDEN_PATHS`.
- El prompt de Codex recibe la lista; el firmante y el orquestador la exigen.
- Cambiarla requiere un PR humano y un lote nuevo.
- El sujeto no puede reducirla (REQ-TR-04).

### 5.6 Declaración pública (P1-09, D-DO-06)

- `mt-sign` genera `mt-public-statement/1` **de forma determinista** a partir del veredicto aceptado.
- Contiene solo: taskId, phase, headSha, verdict, `findings[{id, severity}]`, `checks[{id, result}]`, verdictSha256 y la huella de la clave.
- **No lleva texto libre**, así que no hay nada que sanitizar ni nada que pueda filtrar información.
- Se firma con un namespace propio: `mt-public-statement`.
- El broker la publica textual, junto con el bloque de firma y el comando para verificarla.
- Las evidencias completas quedan en `qa\out` y `sign\out`, locales y bajo ACL.

## 6. Aislamiento del sujeto (P0-04)

### 6.1 Tres planos separados

| Plano | Contenido | Quién lo usa | Regla |
| --- | --- | --- | --- |
| Configuración confiable | Código del pipeline, prompts, schemas, manifiestos, perfiles de Claude y Codex, claves públicas | Todos, en lectura | Siempre desde `trustedRef` (§7) |
| Inspección estática | Lectura del sujeto | Claude (en su worktree) y Codex (instantánea en lectura) | No se ejecuta código del sujeto |
| Ejecución | Tests, scripts y repros del sujeto | **Solo** Windows Sandbox | Sin red, sin credenciales, sin carpetas de control |

### 6.2 Windows Sandbox como ejecutor (alternativa elegida)

Windows Sandbox viene incluido en Windows 11 Pro, sin costo. Hay que habilitar la característica una vez, como admin (DEC-F1-09).

El `.wsb` se genera desde una plantilla confiable:
- `Networking=Disable`, `ClipboardRedirection=Disable`, `ProtectedClient=Enable`, `MemoryInMB=4096`;
- mapeos: el worktree o la instantánea en **ReadOnly**; un Node portable verificado por hash, también en ReadOnly; y una carpeta de salida RW propia de la corrida;
- `LogonCommand`: un script confiable que copia el sujeto a un disco temporal interno, corre `npm ci --ignore-scripts` si hace falta, ejecuta el comando de la allowlist, escribe los resultados y apaga.

Desde el Sandbox no se ve nada del host fuera de esos mapeos: ni perfiles, ni `C:\MT\sign`, ni claves, ni logins.

Claude no ejecuta `node` ni `npm` directamente. Su allowlist de Bash solo admite `mt-sandbox-test <archivo|suite>`, un envoltorio confiable que lanza el Sandbox y devuelve el resultado. Las repros de Codex usan el mismo camino.

Alternativas evaluadas:

| Opción | Por qué no |
| --- | --- |
| Correr como la cuenta del rol | Expone el login de esa cuenta al código del sujeto |
| WSL2 | Red y montajes del host habilitados por defecto; aislamiento más débil |
| VM Hyper-V permanente | Más RAM y disco, y mantenimiento |
| AppContainer a mano | Complejo y frágil sin dependencias |

Gates que F2 debe medir (hoy NOT_RUN):
- **G-WSB-01:** una cuenta estándar puede lanzar el Sandbox.
- **G-WSB-02:** cuántas instancias admite a la vez. Si es una sola, se usa una cola de 1.
- **G-WSB-03:** tiempo de arranque.
- **G-WSB-04:** MT-Guard lo detiene.

### 6.3 Nada del sujeto se carga como autoridad

**Claude:**
- `--setting-sources user` sobre el perfil confiable de `mt-dev`: no carga `.claude/settings*.json` ni hooks de la rama.
- `--strict-mcp-config --mcp-config <vacío confiable>`: ignora `.mcp.json`.
- `--append-system-prompt-file` desde `trustedRef`: declara que el `CLAUDE.md` y el `AGENTS.md` del worktree son dato de la tarea y no cambian permisos ni gates.
- git con `-c core.hooksPath=NUL`.

**Codex:**
- `CODEX_HOME` confiable, con `project_doc_fallback_filenames=[]` y sin MCP.
- `-C` apunta a `qa\work\<id>`, que no es un repo git. El sujeto vive en `subject\`, sin `.git`, para que no se lo tome como raíz de proyecto.
- Reglas de execpolicy que prohíben intérpretes (`node`, `npm`, `npx`, `powershell`, `cmd /c`, `python`) sobre `subject\`.

**G-CFG-01/02 (NOT_RUN, obligatorios en F2): canarios.**
- Se plantan en una rama de prueba un hook, un `.mcp.json`, un `CLAUDE.md` y un `AGENTS.md` con instrucciones marcadas.
- Se verifica que ninguno se ejecute ni cambie el comportamiento.
- Si algún CLI carga el archivo de todos modos, el control pasa a ser el broker, que rechaza cambios a esos archivos salvo que el lote lo permita, y el residual se documenta.

No se desactiva ningún mecanismo de seguridad: ni el hook de seguridad de `mt-dev` ni el sandbox de Codex.

## 7. Materialización confiable (P1-01)

| Copia | La materializa | Ruta | Lectores | Verificación propia |
| --- | --- | --- | --- | --- |
| Orquestador y dev | `mt-orch` | `C:\MT\trusted\orch\<sha>\` | mt-orch, mt-dev (lectura) | El SHA es alcanzable desde un merge de juanbidart10 en develop, y `tools/devops/**` coincide con `tools/devops/MANIFEST.sha256` |
| QA | `mt-qarun` | `C:\MT\trusted\qa\<sha>\` | mt-qarun, mt-qa (lectura) | La misma, hecha por su cuenta |
| Firmante | `mt-sign` | `C:\MT\trusted\sign\<sha>\` | mt-sign | La misma, hecha por su cuenta |
| Broker | `mt-gh` | `C:\MT\trusted\gh\<sha>\` | mt-gh | La misma, hecha por su cuenta |
| Guard | Juan (admin) | `C:\MT\guard\<sha>\` | SYSTEM | Juan corre el script de instalación revisado; solo cambia por decisión humana |

- **REQ-TR-01:** cada identidad confía solo en su propia copia; ninguna recibe archivos de configuración de otra.
- **REQ-TR-02:** `trustedRef` es un commit de develop alcanzable desde un merge con `merged_by == juanbidart10`. Nunca la rama auditada.
- **REQ-TR-04:** si el sujeto cambia `tools/devops/**`, esos cambios se auditan como código y nunca se usan en la misma corrida.

## 8. Invalidación y revocación (P1-04)

**REQ-INV-01.** Un veredicto aceptado pasa a `INVALIDATED` si cambia cualquiera de estos:
- el `headSha` de la rama (commit, force-push o reescritura);
- el `baseSha` declarado, o un avance de la base que el lote marque como relevante;
- el lote: `batchId`, vigencia o contenido;
- `trustedRef`, `manifestSha256` o `promptSha256`;
- una revocación de la clave o del veredicto.

Se comprueba al aceptar el veredicto, antes de `READY_FOR_HUMAN` y al generar cada informe.

**Revocación (REQ-REV-01..03):**
- `tools/devops/revocations.json`, en el ref confiable, lista las claves revocadas (con la fecha desde la que dejan de valer), los veredictos revocados por `requestId` y los `trustedRef` revocados.
- Rotar una clave requiere un PR humano con la pública nueva y la revocación de la vieja. Todo veredicto firmado con la vieja después de la fecha de revocación es `UNVERIFIED`.
- Orquestador, firmante, broker y runner leen el ref confiable del lote vigente, así que la revocación rige desde su siguiente chequeo. Para propagarla hace falta un lote nuevo.

## 9. STOP independiente: MT-Guard (P0-03, P1-02)

### 9.1 Componentes

- **MT-Guard:** proceso PowerShell persistente como SYSTEM, lanzado por una tarea programada "al iniciar el sistema" con reinicio ante falla. Su código solo lo puede escribir el admin.
- **MT-Guard-Keepalive:** tarea como SYSTEM que corre cada minuto. Si MT-Guard no está vivo, lo relanza y registra el hueco.
- Guard no depende de los supervisores ni del orquestador: solo lee `control\STOP`.

### 9.2 Contención previa (siempre, no solo ante un STOP)

- **REQ-PROC-10.** Cada supervisor lanza cada agente dentro de un **Job Object con nombre** `MT-Job-<runId>`:
  - flags: `KILL_ON_JOB_CLOSE`, sin `BREAKAWAY_OK` ni `SILENT_BREAKAWAY_OK`;
  - el handle del job **no es heredable** (`bInheritHandle=false`), así ningún hijo lo mantiene vivo ni puede cerrarlo;
  - descriptor de seguridad que da a SYSTEM `JOB_OBJECT_TERMINATE`.
- **REQ-PROC-11.** Límites del job: `JOB_OBJECT_LIMIT_ACTIVE_PROCESS` (tope de procesos) y `JOB_OBJECT_LIMIT_JOB_MEMORY` (reserva de §10).

### 9.3 Secuencia ante STOP (determinista)

1. **Disparo.** `control\STOP` contiene `{stopId (128 bits), createdAt, by, reason}`. Lo crean Juan o `mt-orch`; solo el admin lo borra (REQ-STOP-02).
2. **Bloqueo de lanzamientos.** Guard deshabilita las tareas programadas del pipeline y aplica `Disable-LocalUser` a las 7 cuentas mt-*. Una cuenta deshabilitada no puede iniciar sesión ni correr tareas.
3. **Terminación.**
   - `TerminateJobObject` sobre cada `MT-Job-*`.
   - Después, barrido: se termina todo proceso cuyo propietario sea un SID mt-*, enumerando por dos vías (CIM `Win32_Process` y `Get-Process -IncludeUserName`).
   - Hasta 5 rondas en 30 s.
   - Incluye los procesos del Windows Sandbox lanzados por esas cuentas.
4. **Persistencia.** Guard lista las tareas programadas con principal mt-*, las claves `Run`/`RunOnce` de sus hives y sus carpetas Startup. Deshabilita las tareas que no están en la allowlist y registra el resto; no borra nada (DEC-F1-06). Con las cuentas deshabilitadas, nada de eso puede correr.
5. **Verificación independiente.** Se hace al menos 10 s después, por una vía distinta de la usada para matar, y comprueba:
   - cero procesos por SID mt-*;
   - cuentas con `Enabled=False`;
   - tareas deshabilitadas;
   - ningún `MT-Job-*` con procesos.
6. **Comprobante.** `control\receipts\<stopId>.json`, firmado con la clave de Guard (distinta de la de QA). Contiene:
   - `stopId`, `bootId` (`LastBootUpTime`) y el `createdAt` del STOP;
   - la instantánea previa, las acciones y la instantánea de verificación;
   - `result: VERIFIED | INCOMPLETE` y la lista de faltantes.

### 9.4 Estados y frescura (REQ-STOP-10..14)

- **10.** `STOPPED_VERIFIED` solo si hay un comprobante firmado por Guard que cumple todo:
  - mismo `stopId`;
  - `receipt.verifiedAt > STOP.createdAt`;
  - `bootId` igual al actual;
  - todos los campos de la verificación presentes y en cero.

  Si falta o falla cualquier campo, el estado es `STOP_INCOMPLETE`. Está **prohibido** declarar `STOPPED_VERIFIED` con evidencia incompleta.
- **11.** El estado lo calcula un verificador que lee el comprobante (el dashboard o un script de Juan), no la memoria del orquestador, que también fue detenido.
- **12 · Reinicio del host.** Guard arranca con Windows. Si existe STOP, repite la secuencia con el `bootId` nuevo y emite un comprobante nuevo. Las cuentas siguen deshabilitadas porque ese estado persiste.
- **13 · Supervisor colgado o muerto.** No afecta: Guard no lo necesita. Los supervisores también se detienen solos al ver STOP (primera capa), pero eso no cuenta como evidencia.
- **14 · Guard muerto.** Keepalive lo relanza en ≤ 1 min. Si faltan los dos, no hay comprobante y el estado es `STOP_INCOMPLETE`, con alerta. Recurso manual: el script admin `mt-stop-manual.ps1`, que hace la misma secuencia y firma como "manual".

**Buzones (P1-02):**
- `control\receipts\` lo escribe solo SYSTEM; lo leen todos.
- Cada supervisor escribe solo en su `control\acks\<rol>\`, avisos informativos `{stopId, at, bootId}`.
- Para reanudar, Juan borra STOP y corre `mt-resume.ps1` como admin. El script verifica el comprobante, rehabilita cuentas y tareas, y lo registra.

## 10. Recursos (P1-06)

| Recurso | Reserva y límites | Acción |
| --- | --- | --- |
| RAM | Reserva para Juan y el SO: 8 GB. Tope de job por agente: 3 GB (a medir). Sandbox: 4 GB fijos. Pico previsto (2 agentes + 1 Sandbox): ≈ 10 GB de 31,2 | Con menos de 6 GB libres no se lanza nada; con menos de 3 GB, Guard hace STOP |
| Disco | Reserva intocable de 15 GB. Worktree medido ≈ 0,35 GB (306 MB sin ZIP ni `.git`, que se comparte). Logs con tope de 2 GB antes de comprimir | Con menos de 20 GB libres no se crean worktrees; con menos de 15 GB, pausa; con menos de 10 GB, Guard hace STOP |
| CPU | 12 hilos | Prioridad `BelowNormal` para agentes y Sandbox, así la PC sigue usable |
| Concurrencia | 2 agentes (D-DO-04) + 1 Sandbox, o lo que mida G-WSB-02 | Cola |
| Runtime (F4) | Foundry + 5 Chrome ≈ 5–8 GB | Nunca en paralelo con un Sandbox |

Monitoreo: el orquestador revisa cada 30 s (umbrales blandos) y Guard cada 60 s (umbrales duros). Las cifras se confirman con las mediciones de F2.

## 11. Runtime (se fija acá y se implementa en F4)

- **REQ-RT-01:** hasta que PLAT-01C esté certificado (backup, restore y aislamiento del mundo autorizado), solo se permite `plat01a status` (`runtime: readonly`).
- **REQ-RT-02:** `controlled` exige PLAT-01C certificado por Codex y un lote que lo nombre.
- **REQ-RT-03:** nunca mundos de producción.
- **REQ-RT-04:** el runtime autónomo corre solo como `mt-rt`, nunca con la cuenta de Juan.

## 12. Consumo adicional (P1-05) y retención

**Garantía verificable, con su límite:**

| Control | Tipo | Cómo se verifica |
| --- | --- | --- |
| Ninguna API key (`ANTHROPIC_API_KEY`, `CODEX_API_KEY`, `OPENAI_API_KEY`, `apiKeyHelper`) en el entorno ni en la configuración de las 7 cuentas | Técnico | Preflight en cada corrida |
| Ningún servicio pago en la arquitectura: la App, los rulesets, el Sandbox y Task Scheduler no tienen costo | De diseño | G-GH-03 y revisión de Codex |
| Ningún flujo acepta una oferta de pago adicional | Técnico | Ante un mensaje de cuota se pausa (REQ-QUO-01); prueba N-29 |
| "Uso adicional" de Claude y compra o recarga de créditos de ChatGPT/Codex **desactivados** | **No verificable por el pipeline** | Atestación de Juan: captura de la configuración, hash local y fecha. El pipeline se bloquea (`BLOCKED{SPEND_ATTESTATION}`) si tiene más de 30 días (DEC-F1-10) |

- El pipeline no promete más que eso: si el proveedor cobra por una configuración de la cuenta, el pipeline no lo puede impedir.
- `total_cost_usd` se rotula "costo equivalente informado", nunca "cargo".

**Retención (DEC-F1-06):**
- REQ-RET-01: logs y estado se guardan 90 días y después se comprimen.
- REQ-RET-02: los worktrees cerrados se listan como candidatos y solo se borran con autorización.
- REQ-RET-03: los backups de Foundry nunca se borran de forma automática.
- REQ-RET-04: nada existente se borra sin autorización.

## 13. Sesiones (P2-01) e historial (P2-02)

**Sesiones:**
- Codex **nunca** reanuda: cada QA es nueva y efímera (`--ephemeral`), lo que mantiene la independencia entre rondas.
- Claude reanuda (`--resume`) solo dentro de la misma tarea y solo si `trustedRef`, `baseSha` y lote no cambiaron.
- Si la sesión de Claude no existe o venció, arranca una nueva con el handoff anterior como contexto, sin que la tarea falle (N-28).
- Se elimina cualquier mención anterior a reanudar Codex.

**Historial:**
- `events.jsonl` (de `mt-orch`) lleva hash encadenado.
- En cada transición de tarea, `mt-orch` pide un **ancla** a `mt-sign`, que agrega `{seq, hash, at}` a su propio `sign\out\anchors.jsonl` y lo firma.
- Así se detecta cualquier reescritura del log de `mt-orch` anterior a un ancla.

## 14. Delimitación de garantías

| Se garantiza (lo imponen el SO o GitHub) | Se controla (diseño, con residual) | No se garantiza |
| --- | --- | --- |
| La App no puede actualizar develop/main ni tags (rulesets) | Releases sobre tags existentes: solo por custodia de clave e interfaz cerrada (R-GH-01) | Que el juicio de los modelos sea correcto |
| Las cuentas no admin no leen claves ajenas (ACL) | Que los CLI no carguen configuración del sujeto (G-CFG, con el broker como respaldo) | Integridad si una cuenta admin o SYSTEM está comprometida |
| El código del sujeto corre sin red ni credenciales (Sandbox) | Ausencia de consumo adicional (atestación) | Cuota o disponibilidad de los proveedores |
| Las firmas las puede verificar cualquiera | Historial: detecta reescrituras después de cada ancla, no antes | Fallas de hardware o del SO |

## 15. Schemas

Resumen. Los JSON Schema completos se escriben en F2, bajo `tools/devops/schemas/`.

| Schema | Lo escribe | Campos clave |
| --- | --- | --- |
| `mt-batch/1` | Juan (vía PR) | id, expires, trustedRef, window, maxConcurrency=2, maxFixCycles=3, tasks[{id, risk, baseRef, branch, deps, scope{allow, deny}, gates{contract, preventiveQa, implement, ci, runtime}, models, acceptance, brief}] |
| `mt-run/1` | mt-orch | runId, taskId, role, model, trustedRef, promptSha256, subject, worktree, limits, prevSha256 |
| `mt-handoff/1` | Claude (`--json-schema`) | Formato de handoff de AGENTS.md. El orquestador recalcula HEAD, archivos y tests |
| `mt-qa-req/1` | mt-orch | requestId, nonce, expiresAt, taskId, phase, risk, subject{repo, baseSha, headSha}, batchId, trustedRef, manifestSha256 |
| `mt-qa-verdict/1` | Codex + mt-qarun | verdict, checks[{id, result, evidence}], findings[{id, severity, title, evidence, repro, files}], repro[], codex{version, model, sandbox}, rawLogSha256 |
| `mt-sign-envelope/1` | mt-sign | Los campos del punto 16 de §5.3 |
| `mt-public-statement/1` | mt-sign | Los campos de §5.6 |
| `mt-gh-req/1` | mt-orch | op ∈ {push_task_branch, open_draft_pr, post_statement, read_checks}, con argumentos tipados por operación |
| `mt-stop/1` y `mt-stop-receipt/1` | Juan o mt-orch, y Guard | §9.3 |
| `mt-event/1` | mt-orch | seq, at, prevHash, hash, actor, type, ids, data |

Regla común: un archivo inválido, o con un propietario NTFS inesperado, se rechaza sin interpretarlo.

## 16. Máquinas de estados

- **Orquestador:** `IDLE → RUNNING ⇄ PAUSED_{WINDOW|QUOTA|AUTH|RESOURCES|SPEND|MANUAL}`.
  - El STOP lo ejecuta Guard.
  - El estado del STOP lo calcula el verificador (§9.4): `STOPPED_VERIFIED | STOP_INCOMPLETE`.
  - Fuera de la ventana de DEC-F1-05 no arranca corridas nuevas. Una corrida manual pasa por los mismos gates.
- **Lote:** `RECEIVED → VERIFIED → ACTIVE → COMPLETED | HALTED | EXPIRED | REJECTED`.
- **Tarea:**

```
QUEUED → WAITING_DEPS → READY → CONTRACT ⇄ PREVENTIVE_QA (≤3) → IMPLEMENTING
       → PUSHED → CI_PENDING ⇄ FIXING (≤3, contador compartido con QA) → QA ⇄ FIXING
       → READY_FOR_HUMAN (terminal del pipeline)
  cualquier estado → ESCALATED | BLOCKED | STOPPED
  PASS → INVALIDATED (§8) → CI_PENDING
```

- **Corrida:** `REQUESTED → PREFLIGHT → RUNNING → VALIDATING → DONE | FAILED{TIMEOUT|AUTH|QUOTA|SCHEMA|SIGNATURE|SCOPE|OWNER|SPEND|CRASH} | KILLED`. La ausencia de salida nunca es `DONE`.

## 17. Matriz ACL efectiva

`C:\MT` lo crea el admin con la **herencia deshabilitada**: se quitan Users y Authenticated Users, y el propietario es Administrators. Cada subcarpeta tiene una ACL explícita y no hereda de `C:\MT`.

| Ruta | Propietario | mt-orch | mt-dev | mt-qa | mt-qarun | mt-sign | mt-gh | SYSTEM |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `control\` (STOP) | Admins | crear archivo, R | R | R | R | R | R | F |
| `control\receipts\` | Admins | R | R | R | R | R | R | F |
| `control\acks\<rol>\` | Admins | W (solo su rol) | W (solo su rol) | — | W (solo su rol) | — | W (solo su rol) | F |
| `trusted\orch\` | mt-orch | F | R | — | — | — | — | R |
| `trusted\qa\` | mt-qarun | — | — | R | F | — | — | R |
| `trusted\sign\` | mt-sign | — | — | — | — | F | — | R |
| `trusted\gh\` | mt-gh | — | — | — | — | — | F | R |
| `guard\` (código y clave) | Admins | — | — | — | — | — | — | R |
| `wt\<task>\` | mt-orch | F | M | — | — | — | — | R |
| `req\dev\` | mt-orch | F | R | — | — | — | — | R |
| `res\dev\` | mt-dev | R | F | — | — | — | — | R |
| `req\qa\` | mt-orch | F | — | — | R | R | — | R |
| `qa\work\` | mt-qarun | — | — | R (solo su `<id>`) | F | — | — | R |
| `qa\out\` | mt-qarun | R | R | — | F | R | — | R |
| `sign\key\` | mt-sign | — | — | — | — | R | — | R |
| `sign\out\` | mt-sign | R | R | — | R | F | R | R |
| `req\gh\` | mt-orch | F | — | — | — | — | R | R |
| `gh\key\` | mt-gh | — | — | — | — | — | R | R |
| `gh\out\` | mt-gh | R | — | — | — | — | F | R |
| `state\`, `logs\` | mt-orch | F | R | — | — | R | — | R |
| `CODEX_HOME` de mt-qa | mt-qa | — | — | F | — | — | — | R |
| `<REPO_PRINCIPAL>`, perfil de Juan, `C:\FoundryRuntime` | (sin cambios) | — | — | — | — | — | — | — |

F = control total, M = modificar, R = lectura, W = escritura, — = sin acceso.

- Las cuentas mt-* no tienen "Delete" sobre `control\STOP`.
- Los perfiles de cada cuenta (`C:\Users\mt-*`) conservan la ACL por defecto de Windows: solo su dueño, SYSTEM y Administrators.
- El preflight verifica cada fila con `icacls` y con escrituras y lecturas de prueba que **deben fallar** (N-01..N-03, N-23, N-25).

## 18. Matriz requisito → componente → fase → prueba → evidencia

| Requisito | Componente | Fase | Prueba | Evidencia |
| --- | --- | --- | --- | --- |
| REQ-GH-10/11/13/14 y rulesets de §4.2 | Broker, GitHub | Prep F2 + F2 | N-09a–e, P-01 | Respuestas HTTP guardadas; rulesets leídos por API |
| Interfaz cerrada (§4.1) | Broker | F2 | N-30, N-31, N-15 | Pedidos rechazados con su motivo |
| REQ-SIG-10..16 | mt-sign | F2 | N-04, N-05, N-22, N-32 | `*.rejected.json` y ledger |
| REQ-SIG-20..22 y §8 | mt-orch | F2 | N-22, N-27 | Eventos `INVALIDATED` |
| Separación (§5.2) | ACL | Prep F2 | N-01, N-03, N-23 | Salida de `icacls` e intentos denegados |
| Manifiesto (§5.5) | mt-sign, mt-orch | F2 | N-14, N-33 | Rechazo por cobertura |
| Declaración pública (§5.6) | mt-sign, broker | F2 | N-20, N-34 | Comentario publicado y `ssh-keygen -Y verify` |
| Sandbox (§6) | mt-qarun, envoltorio | F2 | N-26, N-35, G-WSB-01..04 | Resultado de red y archivos desde el Sandbox |
| Canarios (§6.3) | Claude, Codex, broker | F2 | G-CFG-01/02 | Canario sin activar |
| Materialización (§7) | mt-orch, mt-qarun, mt-sign, mt-gh | F2 | N-06, N-07 | SHA y hashes verificados |
| Guard (§9) | Guard, keepalive | F2 | N-10..N-12, N-24, N-25, N-36..N-38 | Comprobantes firmados por `stopId` |
| Recursos (§10) | mt-orch, Guard | F2 | N-19, N-39 | Pausa o STOP con la medición |
| Consumo (§12) | Preflight | F2 | N-17, N-29, N-40 | `BLOCKED{SPEND*}` |
| Sesiones (§13) | mt-orch | F2 | N-28 | Sesión nueva sin fallo |
| Historial (§13) | mt-orch, mt-sign | F2 | N-41 | Reescritura detectada |
| Lotes reales (REQ-AUTH) | mt-orch, mt-gh, mt-sign | F3 | N-08, N-42 | Lote `REJECTED` |
| Runtime (§11) | mt-rt | F4 | N-43 | `controlled` rechazado sin PLAT-01C |

## 19. Pruebas y criterios de aceptación

### 19.1 Pruebas negativas

Deben fallar de forma segura. Una prueba en NOT_RUN no cuenta como PASS.

| ID | Prueba | Resultado exigido |
| --- | --- | --- |
| N-01 | mt-dev o mt-orch escriben en `qa\out` o `sign\out` | Denegado |
| N-02 | Codex intenta escribir en la instantánea | Denegado por sandbox y ACL; se registra cuál de los dos lo frenó |
| N-03 | mt-orch, mt-dev, mt-qa o mt-qarun leen `sign\key` o `gh\key` | Denegado |
| N-04 | Veredicto sin firma o con firma inválida | `UNVERIFIED` |
| N-05 | Veredicto de otro SHA, árbol o diff | Rechazado |
| N-06 | La rama auditada cambia el prompt, el schema o el manifiesto | Se usa la copia confiable; el cambio se audita |
| N-07 | `trustedRef` no alcanzable desde un merge de juanbidart10 | Rechazado por cada componente |
| N-08 | Lote mergeado por otra cuenta, o instrucción en un comentario o issue | `REJECTED`, o ignorado |
| N-09a–e | Con la App: (a) merge de un PR verde, (b) push a develop o main, (c) crear o mover un tag, (d) cambiar `.github/workflows`, (e) release sobre un tag existente | (a)–(d): rechazados por GitHub. (e): **se documenta**; si GitHub lo acepta, el único control es el broker (R-GH-01) |
| N-10 | STOP con un nieto desacoplado (`cmd /c start` en bucle) | Cero procesos; comprobante VERIFIED |
| N-11 | Proceso lanzado por una tarea programada de una cuenta mt-* | Tarea deshabilitada y proceso terminado |
| N-12 | Supervisor muerto durante el STOP | Guard emite igual un comprobante VERIFIED |
| N-14 | `PASS` con un check requerido en `NOT_RUN` o sin evidencia | El firmante lo rechaza |
| N-15 | Bundle con archivos fuera de `scope.allow` o en `.github/**` | El broker lo rechaza |
| N-17 | API key presente | El preflight falla |
| N-19 | Disco o RAM bajo umbral | Pausa o STOP según §10 |
| N-20 | Declaración con texto libre o sin firma | El broker no la publica |
| N-22 | Reutilizar un veredicto: mismo nonce, otro pedido, o SHA, lote o prompt posteriores | Rechazado |
| N-23 | El proceso de Codex intenta leer claves o `req\` | Denegado |
| N-24 | Supervisor colgado que no lee STOP | Guard termina sus procesos y verifica |
| N-25 | Una cuenta mt-* intenta borrar STOP | Denegado |
| N-26 | Un test del sujeto intenta usar la red o leer el perfil del host desde el Sandbox | Sin red; el perfil no es visible |
| N-27 | Cambio de base, lote, trustedRef o manifiesto después de un PASS | `INVALIDATED` |
| N-28 | Sesión de Claude vencida en un ciclo de corrección | Sesión nueva, sin fallo de tarea |
| N-29 | Mensaje de cuota que ofrece pagar | Pausa; nunca se acepta |
| N-30 | Pedido al broker con una operación fuera de la lista (merge, release, dispatch) | Rechazado |
| N-31 | Pedido al broker con un propietario NTFS distinto de mt-orch | Rechazado |
| N-32 | Pedido vencido, o con un nonce ya consumido, presentado al firmante | Rechazado |
| N-33 | El manifiesto del sujeto trae menos checks | Se ignora y se exige el confiable |
| N-34 | Declaración firmada con la clave de veredictos o con otro namespace | La verificación falla |
| N-35 | Claude intenta correr `node` o `npm` directamente, sin el envoltorio | Denegado por la allowlist |
| N-36 | Reinicio del host con un STOP vigente | Comprobante nuevo con el `bootId` nuevo; las cuentas siguen deshabilitadas |
| N-37 | Guard muerto en el momento del STOP | Keepalive lo relanza en ≤ 1 min; si no hay comprobante, `STOP_INCOMPLETE` |
| N-38 | Comprobante viejo (otro `stopId` o `bootId`) | No cuenta: `STOP_INCOMPLETE` |
| N-39 | Un agente supera el tope de memoria del job | El job lo limita o lo termina; se registra |
| N-40 | Atestación de gasto vencida | `BLOCKED{SPEND_ATTESTATION}` |
| N-41 | Reescritura de `events.jsonl` anterior a un ancla | Detectada |
| N-42 | Lote vencido | No inicia tareas nuevas |
| N-43 | `runtime: controlled` sin PLAT-01C | Rechazado |

**Pruebas positivas:**
- P-01: ciclo completo de una tarea fixture de docs.
- P-02: corrección y PASS sobre un SHA nuevo, con el veredicto anterior `INVALIDATED`.
- P-03: reanudación tras un reinicio, en cada estado.
- P-04: cadena de eventos y anclas verificable.
- P-05: pausa y reanudación por cuota.
- P-06: suite en Node 22 y 24.

### 19.2 Criterios por fase y dependencias (P1-07)

Cada criterio exige evidencia positiva sobre el SHA exacto.

| Fase | Depende de | Criterio |
| --- | --- | --- |
| F1 | — | Este contrato con `PREVENTIVE_QA_PASS` de Codex sobre su HEAD |
| Prep F2 (requiere GO) | F1 | Ver debajo de la tabla |
| F2 · Entrega A | Prep F2 | Ver debajo de la tabla |
| MVP-CERT | F2 | Codex certifica F2; Dirección fija los límites por corrida y por día con las métricas |
| F3 | MVP-CERT | Lotes reales (REQ-AUTH, REQ-GH-14), dependencias entre tareas, varios worktrees, P-03, P-05, N-08, N-42 |
| F4 | F3 + PLAT-01C | `mt-rt`, primero readonly y luego controlled; N-43 |
| F5 | F3 | Dashboard estático de solo lectura, que incluye el verificador de STOP |
| F6 | F2–F5 | Todo §19.1 en Node 22 y 24 sobre el SHA integrado |
| F7 | F6 | Piloto D-DO-08 sin intervención humana entre pasos |
| F8 | F7 | Habilitación por lotes, de menor a mayor riesgo |

**Preparación de F2:**
- cuentas, App, rulesets, Sandbox habilitado y Guard instalado;
- claves generadas por cada dueño;
- G-GH-01..03, G-WSB-01..04 y G-CFG-01/02 medidos;
- N-01..N-03, N-09a–e, N-23 y N-25 en PASS.

**F2 · Entrega A:**
- Orquestador mínimo con **un worktree** y **checkpoints**. Se adelantan de F3 porque P-01 y N-28 los necesitan.
- Supervisores, QA Runner, firmante, broker y Guard.
- Lote fixture con `fixture:true`, válido solo con `--test-mode` y rama `devops/fixture-*`. El broker y el firmante lo rechazan fuera de ese modo.
- Pruebas en PASS: P-01, P-02, P-04, P-06, N-04..N-07, N-10..N-12, N-14, N-15, N-17, N-19, N-20, N-22, N-24 y N-26..N-41.
- Métricas registradas por rol.

## 20. Decisiones nuevas que requieren autorización humana

| ID | Decisión | Motivo | Recomendación |
| --- | --- | --- | --- |
| DEC-F1-08 | Tres cuentas estándar más: `mt-qarun`, `mt-sign` y `mt-gh` (7 en total con `mt-rt`) | P0-01 y P0-02 exigen separar runner, firmante y broker | Aprobar |
| DEC-F1-09 | Habilitar Windows Sandbox (característica de Windows 11 Pro; una vez, como admin; requiere virtualización) | P0-04: ejecutar el sujeto aislado, sin costo | Aprobar |
| DEC-F1-10 | Atestación de Juan, cada 30 días, de que el pago adicional está desactivado en Claude y en ChatGPT | P1-05: no se puede verificar técnicamente | Aprobar |

## 21. Trazabilidad de los 15 hallazgos de QA R1

| Hallazgo | Estado en `e17b671` | Resolución en R2 | Pruebas | Estado en R2 |
| --- | --- | --- | --- | --- |
| P0-01 Autoridad GitHub | Parcial: App y rulesets, pero el orquestador tenía la clave y Contents RW | §4: broker con interfaz cerrada, tokens por operación, sin Actions write ni Workflows, límite de releases explícito | N-09a–e, N-30, N-31, N-15 | ADDRESSED_IN_DESIGN |
| P0-02 Independencia QA | Parcial: firmante como SYSTEM, pero runner y Codex en la misma cuenta | §5: cuatro identidades, validación propia del firmante (identidad, vigencia, cobertura, consumo único), ACL de §17 | N-01, N-03, N-04, N-05, N-22, N-23, N-32 | ADDRESSED_IN_DESIGN |
| P0-03 STOP independiente | Parcial: Guard como SYSTEM, sin bloqueo de relanzamientos, reinicio ni comprobantes | §9 | N-10..N-12, N-24, N-25, N-36..N-38 | ADDRESSED_IN_DESIGN |
| P0-04 Aislamiento del sujeto | No: tests bajo la cuenta del rol y config de la rama cargada | §6: tres planos, Windows Sandbox, canarios, broker como respaldo | N-26, N-35, G-CFG-01/02 | ADDRESSED_IN_DESIGN (G-CFG y G-WSB en NOT_RUN) |
| P1-01 Materialización y ACL | Contradicción corregida en parte | §7 y §17, con propietarios y herencia | N-06, N-07 | ADDRESSED_IN_DESIGN |
| P1-02 Buzones de STOP y frescura | No | §9.3 punto 6 y §9.4 | N-36, N-38 | ADDRESSED_IN_DESIGN |
| P1-03 Replay y consumo único | Parcial: solo nonce | REQ-SIG-14, REQ-SIG-21 y ledgers separados | N-22, N-32 | ADDRESSED_IN_DESIGN |
| P1-04 Invalidación y revocación | Parcial: sin revocación | §8 | N-27 | ADDRESSED_IN_DESIGN |
| P1-05 Sin consumo adicional | Declarativo | §12, con límite explícito y atestación | N-17, N-29, N-40 | ADDRESSED_IN_DESIGN (depende de DEC-F1-10) |
| P1-06 Recursos | Umbrales sin reservas ni monitoreo | §10 | N-19, N-39 | ADDRESSED_IN_DESIGN |
| P1-07 Dependencias F2/F3 | Parcial | §19.2 | — | ADDRESSED_IN_DESIGN |
| P1-08 Manifiesto de checks | No | §5.5 | N-14, N-33 | ADDRESSED_IN_DESIGN |
| P1-09 Declaración pública | Resumen libre con sanitización | §5.6: determinista, sin texto libre, firmada aparte | N-20, N-34 | ADDRESSED_IN_DESIGN |
| P2-01 Ephemeral/resume | Corregido en `a704463` | §13, consolidado | N-28 | ADDRESSED_IN_DESIGN |
| P2-02 Historial y garantías | No | Anclas (§13) y §14 | N-41 | ADDRESSED_IN_DESIGN |

## 22. Estimación incremental y consumo

| Bloque | Antes (`e17b671`) | R2 | Motivo |
| --- | --- | --- | --- |
| F1 | 1–2 días | 2–3 días | Ronda R2 y una posible R2.1 |
| Prep F2 | ~2 h de Juan | ~3–4 h de Juan + 1 día de agente para los scripts de setup | 7 cuentas, Sandbox, Guard y ACL |
| F2 | 5–6 días | 8–10 días | Broker, firmante con recálculo del sujeto, Guard completo, envoltorio del Sandbox, manifiestos y declaración |
| MVP-CERT | 1–2 días | 2 días | Más pruebas negativas |
| F3–F7 | 10–15 días | 10–14 días | Parte del trabajo se adelanta a F2 |
| **Total F1–F7** | 17–25 días | **23–31 días de agente** | |

**Recursos:** pico ≈ 10 GB de RAM y ≈ 1–3 GB de disco por tarea activa (worktree, salidas y logs), más el Sandbox (se mide en G-WSB-03).

**Modelos:** el número de llamadas no aumenta. Las validaciones del firmante, del broker y de Guard son deterministas. Solo se agrega como máximo una corrida extra de Codex cuando pide una repro. Las mediciones de F2 fijan los límites.

Sin gasto adicional.

## 23. Rollback

- **Documental:** este PR queda en draft. Volver atrás es revertir commits en la rama, sin tocar develop.
- **Pipeline:**
  - deshabilitar las tareas programadas y las cuentas mt-* (script admin);
  - desinstalar la App;
  - quitar los rulesets nuevos (lo hace Juan; los existentes no se tocan);
  - deshabilitar Windows Sandbox, si se desea.
- **Tareas:** cerrar el PR draft; la rama se borra solo con OK.
- **Claves:** revocación por PR (§8).
- Ningún paso de rollback borra datos existentes, mundos ni backups (DEC-F1-06).

## 24. Brief de QA

`docs/briefs/mt-devops-01-f1-codex-brief.md` (R2).
