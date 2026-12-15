# PLAT-01B — uso del escenario de movimiento R12

Contrato: `docs/briefs/wave2-plat01b-movement-r12.md` (R3, PREVENTIVE_QA_PASS). Código: `tools/qa/plat01b.mjs` y `tools/qa/lib/scenario-movement-r12.mjs`. Reutiliza PLAT-01A: la misma config local, `plat01a.authorized.json`, lock, `prepare`, CDP e informe.

## 1. Preparación
1. Entorno PLAT-01A listo: `plat01a backup` hecho, perfiles con sesión iniciada a mano y juego sin pausa (`plat01a prepare --unpause` si hace falta; PLAT-01B nunca despausa).
2. Agregar a la config local:
   ```json
   "scenarios": { "movementR12": { "originY": 800, "stepTimeoutMs": 15000 } }
   ```
   No hay más claves: `originX` (800), el actor (`Runtime A`), el mover (perfil `P1`, jugador) y la allowance (2) son fijos. Cualquier otra clave da FAIL `FIXTURE_INVALID`.
3. **Fixture manual (Q1)**, antes de cada corrida, hecho por una persona en la escena `expectedSceneId`:
   - combate activo y turno en el combatiente de `Runtime A` (1 actor, 1 token, 1 combatiente);
   - `P1` Owner del actor;
   - token en `(800, originY)` y celda `+g` libre;
   - turno reseteado: `movementSpent 0`, `baseMovementRemaining 2`, `extraMovementRemaining 0`, sin `grantedMovement`.

   Si algo no coincide, la corrida termina BLOCKED `FIXTURE_NOT_READY` con el campo y la acción. Tras una corrida (READY o abortada) el reset vuelve a ser manual: el residual del informe dice dónde quedó todo.

## 2. Ejecución
```
node tools/qa/plat01b.mjs movement-r12 --config C:\FoundryRuntime\QA\plat01a.config.json --json C:\FoundryRuntime\QA\reports\movement-r12-<fecha>.json
```
Exit: 0 READY, 2 BLOCKED, 1 FAIL, 64 uso. Mientras corre, el lock de PLAT-01A está tomado: cualquier `stop`, `backup`, `start`, `prepare` u otro `movement-r12` termina BLOCKED `LOCKED`.

Recorrido: Fase 0 (`prepare` sin `--unpause`, debe dar READY) → F (lectura y vínculo por ID) → B (abre una `about:blank` propia en el perfil P1; la pestaña `/game` de P1 queda `hidden`) → M1 (800→900) → M2 (900→800) → M3 (800→900, debe rechazarse por `MOVEMENT_INSUFFICIENT`) → V. Antes de cada efecto revalida identidades, Primary, pausa, visibilidad, posición, gasto y saldo efectivo. Ante cualquier deriva aborta sin el siguiente efecto y sin reintentos.

Durante la corrida el harness activa `CONFIG.debug.mtrolMovementTrace` en P1 y en el Primary y un oyente de `visibilitychange` en P1; todo se restaura en la limpieza, junto con el cierre de la `about:blank`. No pasar a la pestaña `/game` de P1 mientras corre: da BLOCKED `BACKGROUND_LOST`.

## 3. Informe `plat01b/1`
Extiende `plat01a/2` (checks de la Fase 0 + check `SCENARIO`) con `scenario` (`binding`, `steps[]` con `receiptsDelta`, `trace` y `clients` por paso, `visibility`, `residual`) y `metrics` (`totalMs`, `phase0Ms`, `scenarioMs`, `humanInterventions`). El residual (posición, gasto, receipts del escenario, `about:blank` cerrada, instrumentación restaurada) aparece siempre.

`metrics.humanInterventions` lista sólo los bloqueos que exigen una acción humana (fixture, sesión, pausa, recovery, limpieza…); `metrics.blockingCodes` lista todos los códigos. Si la `about:blank` no se cierra o la instrumentación no se restaura, el veredicto no es READY (check `CLEANUP`, BLOCKED `CLEANUP_UNCONFIRMED`).

Condiciones de READY (centralizadas en `readyGate`): los 6 pasos en PASS sin anomalías registradas (`scenario.anomalies`), cierre efectivo de la `about:blank` confirmado (target ausente, sin respuesta negativa ni excepción), instrumentación restaurada, baseline disponible y residual consistente: exactamente los receipts admitidos, `movement.commit` y `completed`, token en el origen y gasto 2 (check `RESIDUAL`). Toda lectura posterior al vínculo pasa por la misma compuerta 5/5 (usuario, rol, mundo, escena vista, Primary, pausa, combate y receipts admitidos): una deriva observada aborta aunque luego revierta.

`residual.receipts` distingue `BASELINE_UNAVAILABLE` (aborto antes de F), `ATTRIBUTED_EMPTY_BASELINE`, `historical`, `scenario` (admitidos) y `unknown`. `residual.recovery` lista las acciones manuales si la limpieza no se confirmó. La restauración se verifica leyendo el estado (traza igual al valor previo, sin oyente de visibilidad), no por la respuesta. La lectura final del residual pasa por la misma compuerta 5/5 (`residual.provenance`); IDs admitidos repetidos, faltantes o receipts ilegibles impiden READY. Los receipts se validan antes de usarse: fuente ilegible (`null`) ≠ inventario vacío, IDs únicos y sin operaciones `movement.*` abiertas ya observadas (también en F). El estado final se exige en las 5 lecturas. La traza sólo se activa tras una lectura previa legible; el binding se prueba con un sondeo de control al instalarlo. Una excepción en la Fase 0 conserva el informe (check `PHASE0`). M3 sólo pasa con llamada confirmada y rechazo de esa ejecución: `MOVEMENT_PREUPDATE_ENTER` con el trayecto esperado seguido de `MOVEMENT_VALIDATE_RESULT` rechazado, ambos en P1, únicos tras la llamada (sin emparejamientos ambiguos), con timestamps no anteriores a la llamada y vinculados a usuario, token, combate, ronda y turno enteros.

La config debe tener las 5 identidades (Gm-A, Gm-B, P1, P2, P3); con menos, FAIL `FIXTURE_INVALID`. El plazo `stepTimeoutMs` de cada paso incluye la llamada; en M3 la ventana de observación de `stepTimeoutMs` empieza en el rechazo.

Códigos FAIL: `FIXTURE_INVALID`, `MOVE_DIVERGENT`, `MOVE_NOT_REJECTED`, `RECOVERY_REQUIRED`, `RECEIPT_MISMATCH` con duplicado vinculado (MOV-02) y `BINDING_DRIFT` por mundo ajeno. El resto (`FIXTURE_NOT_READY`, `BINDING_DRIFT`, `PRIMARY_CHANGED`, `PAUSED`, `BACKGROUND_*`, `MOVE_NOT_CONVERGED`, `TRACE_MISSING`, `REJECTION_UNPROVEN`, `SCENARIO_PENDING`, `LOCKED`, `RECEIPT_MISMATCH` sin vínculo) es BLOCKED: evidencia no concluyente o acción humana.

## 4. Fuera de alcance (v1)
Colisión (Q4), relevo de Primary, fault injection, restore, `--setup` y otros escenarios.
