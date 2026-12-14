# Brief y contrato: PLAT-01B, escenario de movimiento R12 reproducible

| Campo | Valor |
| --- | --- |
| Riesgo | **ALTO**, con revisión preventiva de Codex |
| Owner | A6 |
| Rama | `wave2/plat01b-movement` |
| Base | `develop@adc9d5c` (baseline 1974/1973/0/1) |
| Protocolo | V2.1 |
| Revisión | R1 `b95091d` CHANGES_REQUIRED → R2 `bef5c4a` CHANGES_REQUIRED (P1-2) → **R3 este documento** |

Implementación sólo con PASS preventivo y autorización.

**Clasificación.** No toca código de juego, pero el harness produce efectos de juego (movimientos de token de P1) más allá de PLAT-01A. Por eso se pide revisión preventiva, aunque el riesgo no sea CRÍTICO: el cambio amplía un invariante y muta el mundo sintético.

**Objetivo.** Ejecutar con un solo comando el escenario funcional R12 sobre el entorno autorizado. El comando devuelve un veredicto medible y evidencia JSON. Como referencia, el runtime R12 (`fce9f8f`) dio PASS: 800→900→800 con P1 oculto, 2 receipts, gasto 2 y tercer intento rechazado.

**Excluido:**
- framework general de escenarios;
- otros escenarios;
- colisión (Q4: diferida; el PASS v1 no la cubre);
- relevo de Primary;
- fault injection;
- restore;
- `--setup` (Q1);
- PLAT-01C;
- cambios en `scripts/`.

## 1. Reutilización y exclusión (R2-1)
- **CLI:** `node tools/qa/plat01b.mjs movement-r12 [--config <ruta>] [--json <archivo en reportRoot>]`. Usa la misma config local y el mismo `authorized.json` que PLAT-01A, más el bloque `scenarios.movementR12` (§3).
- **Lock único sin huecos.** `movement-r12` toma el lock de entorno de PLAT-01A (`stateDir/plat01a.lock`) **una sola vez** y lo retiene durante todo el recorrido: Fase 0 (`prepare`), F, B, M1–M3, V y la limpieza (`finally`).
  - Ajuste interno mínimo permitido: `runCommand` acepta un lock ya tomado por el llamador (`heldLock`), en lugar de adquirirlo y liberarlo él mismo.
  - No hay doble adquisición, y no hay ventana entre `prepare` y F en la que puedan intercalarse `stop`, `backup`, `start`, `prepare` u otro `movement-r12`.
  - Cualquier otra operación mutante durante la corrida termina en BLOCKED `LOCKED`, sin efectos.
- **Fase 0:** `prepare` de PLAT-01A sin `--unpause`. Exige el veredicto READY: C0–C10 en PASS, 5/5 identidades, Primary concordante, escena esperada y sin pausa. Si no es READY, el escenario no corre y se devuelven los bloqueos de PLAT-01A.
- **Reutilización sin copias:** CDP, adopción de perfiles, `snapshot`, informe, agregación y exit. La lib existente sólo cambia en exports y en el parámetro `heldLock`.

## 2. Identidades fijadas y revalidación (R2-2)
Valores fijos del contrato. No son configurables:
- El mover es el perfil `P1`, con `role: "player"` y `isGM === false` verificado en sesión. Un GM se rechaza con FAIL `FIXTURE_INVALID`.
- `expectedAllowance = 2` es constante; la config no puede cambiarla.
- El actor `Runtime A` debe ser inequívoco: exactamente 1 token de ese actor en `expectedSceneId` y exactamente 1 combatiente de ese token. Si no, FAIL `FIXTURE_INVALID`.

**Vínculo por ID.** En F se capturan:
- `sessionUserId` de P1 y el `targetId` CDP de su pestaña `/game`;
- `sceneId`, `actorId`, `tokenId`;
- `combatId`, `combatantId`, `round` y `turn`;
- `primaryId` y `worldId`.

**Revalidación inmediata antes de cada efecto** (B, M1, M2, M3), en P1 y en el Primary. Se revalidan:
- las identidades anteriores, sin cambios;
- la autoridad: Primary igual y activo;
- los permisos: P1 sigue siendo Owner del actor;
- `paused === false`;
- la pestaña de P1 sigue `hidden` (salvo antes de B);
- el estado esperado del paso: `_source` XY y `movementSpent` según la tabla de §3;
- **el saldo efectivo de movimiento (R3)**, leído de `mtrol.turnState` en P1 y en el Primary, que deben coincidir:
  - `baseMovementRemaining + extraMovementRemaining` debe ser **exactamente 2, 1 y 0** antes de M1, M2 y M3, con `extraMovementRemaining === 0` en los tres casos;
  - el saldo efectivo usa el mismo criterio que el motor (`movementRemaining`, `scripts/combat/turn-state.js:67–78`; `spendMovement` suma ambos saldos);
  - `movementSpent` solo no alcanza, porque no determina el saldo;
  - una concesión extra (`grantedMovement` o `extraMovementRemaining > 0`), aunque esté completada y sin operación pendiente, es deriva;
- que no hay operaciones de movimiento del escenario pendientes: sin receipts `movement.*` del combate en estados no terminales.

Ante cualquier deriva (cambio de turno, ronda, combatiente o escena, Primary, pausa, visibilidad, posición, gasto o **saldo efectivo** inesperados): **abortar sin el siguiente efecto**, con FAIL o BLOCKED (§4) y el residual declarado.

Ejemplo determinista (R3): tras M2, con origen, turno, identidades y `movementSpent=2` intactos, pero `baseMovementRemaining=0` y `extraMovementRemaining=1` por una concesión ya completada. Resultado: BLOCKED `BINDING_DRIFT` antes de M3, **cero llamadas M3** y residual declarado. Nunca se envía M3 para detectar `MOVE_NOT_REJECTED` después.

## 3. Escenario
Sea `g` el tamaño de grilla de la escena y `(x0, y0)` el origen.

| Paso | Efecto (único autor: P1) | Esperado antes | Esperado después (5/5 clientes, en `stepTimeoutMs`) |
| --- | --- | --- | --- |
| F | ninguno (lectura) | fixture §3.1 | — |
| B | P1: crear y activar **una** pestaña `about:blank` propia en el perfil P1 verificado (Q3) | P1 `visible` u `hidden` | `/game` de P1 `hidden`, observado con cambios (§5) |
| M1 | P1: `tokenDoc.update({ x: x0 + g })` | `_source = (x0, y0)`, gasto 0, saldo efectivo 2 (base 2, extra 0) | `_source = (x0+g, y0)`, gasto 1, 1 receipt nuevo (§5) |
| M2 | P1: `tokenDoc.update({ x: x0 })` | `_source = (x0+g, y0)`, gasto 1, saldo efectivo 1 (base 1, extra 0) | `_source = (x0, y0)`, gasto 2, 1 receipt nuevo (§5) |
| M3 | P1: `tokenDoc.update({ x: x0 + g })` | `_source = (x0, y0)`, gasto 2, saldo efectivo 0 (base 0, extra 0) | rechazo positivo (§5); `_source = (x0, y0)`; gasto 2; sin receipt nuevo |
| V | ninguno | — | sin receipts del escenario pendientes o `recovery-required`; identidades sin cambio |

### 3.1 Fixture (precondición manual, Q1)
- Lo preparan y lo resetean personas, fuera de la ejecución. No hay `--setup`.
- Config: `scenarios.movementR12 = { originY, stepTimeoutMs }`.
  - `originX` es fijo en 800, igual que R12.
  - `actorName` (`Runtime A`), el mover (`P1`) y la allowance (2) también son fijos (§2).
- **Se verifica:**
  - combate activo en `expectedSceneId`;
  - el combatiente actual es el de `Runtime A`;
  - P1 es Owner;
  - `_source = (800, originY)`;
  - `movementSpent === 0`, `baseMovementRemaining === 2`, `extraMovementRemaining === 0` y sin `grantedMovement` (flags `mtrol.turnState` y `mtrol.grantedMovement`), igual en P1 y en el Primary;
  - celda `+g` libre y dentro de la escena.
- Si algo no coincide: BLOCKED `FIXTURE_NOT_READY`, con el campo y la acción exacta.

## 4. Efectos permitidos e invariantes (R2-2)
- **I5′ (PLAT-01B):** los únicos efectos son:
  - B: crear, activar y cerrar sólo la pestaña `about:blank` creada por el harness;
  - M1–M3: `TokenDocument.update` de P1 con su sesión;
  - instrumentación local de cliente: `CONFIG.debug.mtrolMovementTrace` y suscripción CDP a la consola, restauradas en `finally`.
- **`--unpause` no está disponible en PLAT-01B.** Sigue siendo exclusivo de `plat01a prepare --unpause`.
- **Prohibido al harness:** cualquier escritura directa a documentos, flags, settings o archivos del mundo, y cualquier acción de GM. **Permitido y esperado:** el procesamiento normal que el propio sistema hace en el Primary GM como consecuencia de M1–M3 (guardas, `requestPrimaryGM`, TC, receipts, `turnState`). El harness lo observa, no lo invoca.
- **I8:** sólo `worldId` autorizado, `expectedSceneId` e identidades de §2; revalidación antes de cada efecto.
- **I9:** sin reintentos de pasos con efecto. Un resultado ambiguo da BLOCKED con la evidencia.
- **I10:** el residual se declara siempre, incluso en abortos y excepciones: `tokenX/Y`, `movementSpent`, receipts del escenario y pestaña `about:blank` cerrada o no.
- Se heredan I1–I7.

## 5. Evidencia y criterios por paso (R2-3)
**Fuente primaria.** Delta, por `transactionId`, de `combat.flags.mtrol.runtime.receipts` leído en el cliente **Primary**.
- Se toma un baseline en F y otro antes de cada paso.
- La compactación conserva `transactionId`, `command` y `status` (`scripts/runtime/receipt-store.js:145–162`).

**Correlación obligatoria:**
- la traza `[MTROL][MOVEMENT-TRACE]` (consola, capturada por CDP en P1 y el Primary con la traza activada sólo durante la corrida);
- `turnState.movementSpent` persistido;
- `_source` XY en 5/5.

`getMetrics()` es sólo complementario.

**M1 y M2 pasan sólo si se cumple todo esto:**
1. Exactamente **un** receipt nuevo `movement.commit` en `completed`, con `transactionId` distinto del baseline y del otro paso.
2. La traza del mismo `transactionId` vincula `initiatingUserId = P1`, `tokenUuid` del token fijado, `combatId`, `round` y `turn` fijados, trayecto `from→to` esperado y `distance = 1`.
3. `_source` XY esperado en 5/5.
4. `movementSpent` 0→1 en M1 y 1→2 en M2, en 5/5.

**M3 pasa sólo si se cumple todo esto:**
- Hay evidencia positiva del intento y del rechazo por agotamiento: traza `MOVEMENT_VALIDATE_RESULT` con `allowed: false`, `reason: "MOVEMENT_INSUFFICIENT"`, `tokenUuid` fijado y `userId = P1` (`scripts/combat/turn-system.js:1218–1233`).
- No hay receipt `movement.*` nuevo del escenario, en ningún estado.
- `_source` sigue en el origen y el gasto sigue en 2 en 5/5, tras una ventana de observación de `stepTimeoutMs` desde el rechazo.
- No hay transacciones del escenario pendientes.

**Visibilidad (Q3).** Durante todo el intervalo M1–M3, una suscripción CDP a cambios de `visibilitychange` en la pestaña `/game` de P1 debe registrar `hidden` sin ninguna transición a `visible`. Una transición invalida el paso en curso: BLOCKED `BACKGROUND_LOST`, sin siguiente efecto.

**Evidencia no concluyente** (timeout, lectura previa al procesamiento, receipts ajenos sin vínculo, traza faltante): BLOCKED con el código del paso, **sin reintento**. Dos receipts globales ajenos al vínculo nunca cuentan como éxito.

**Informe `plat01b/1`** (extiende `plat01a/2`):

```
scenario: {
  id: "movement-r12",
  binding: { userId, targetId, sceneId, actorId, tokenId, combatId, combatantId, round, turn, primaryId, worldId },
  steps: [{ id, startedAt, durationMs, status, code?, before: {...}, after: {...},
            receiptsDelta: [{ transactionId, command, status }], trace: [{ stage, transactionId, ... }],
            clients: [{ profile, sourceX, sourceY, preparedX, preparedY, movementSpent, visibilityState }] }],
  visibility: [{ at, state }],
  residual: { tokenX, tokenY, movementSpent, scenarioReceipts, blankTabClosed }
}
metrics: { totalMs, phase0Ms, scenarioMs, humanInterventions: [{ code, profile? }] }
```

**Códigos:**
- `FIXTURE_NOT_READY`, `FIXTURE_INVALID`, `BINDING_DRIFT`, `PRIMARY_CHANGED`, `PAUSED`;
- `BACKGROUND_UNCONFIRMED`, `BACKGROUND_LOST`;
- `MOVE_NOT_CONVERGED`, `MOVE_DIVERGENT`, `RECEIPT_MISMATCH`, `TRACE_MISSING`;
- `MOVE_NOT_REJECTED`, `REJECTION_UNPROVEN`;
- `SCENARIO_PENDING`, `RECOVERY_REQUIRED`, `LOCKED`.

Exit: 0 READY, 2 BLOCKED, 1 FAIL, 64 uso.

## 6. Criterios de aceptación
1. Con el entorno READY y el fixture válido, `movement-r12` termina READY con `humanInterventions = []`. El reset del fixture entre corridas es manual y queda fuera de la ejecución (Q1).
2. M1, M2 y M3 cumplen §5 con evidencia vinculada por ID.
3. Fail-closed: ante deriva de identidades, autoridad, pausa, visibilidad o estado, no se ejecuta el siguiente efecto.
4. Exclusión: un `stop`, `backup`, `prepare` o `movement-r12` concurrente queda BLOCKED `LOCKED` desde la Fase 0 hasta la limpieza.
5. El residual (I10) está presente en todo informe, incluidos abortos. La pestaña `about:blank` se cierra y la instrumentación se restaura en `finally`.
6. Métricas: `totalMs`, `phase0Ms`, `scenarioMs` e intervenciones humanas. Los tokens consumidos por MASTER y QA se reportan en el handoff.

## 7. Ownership
- **Nuevos:**
  - `tools/qa/plat01b.mjs`
  - `tools/qa/lib/scenario-movement-r12.mjs`
  - `tests/plat01b-*.test.mjs`
  - `docs/runtime/plat01b-usage.md`
- **Editados (mínimo):**
  - `tools/qa/lib/harness.mjs` (`heldLock`)
  - `tools/qa/lib/clients.mjs` (exports)
  - `tools/qa/lib/real-env.mjs` (sesión CDP persistente para consola y eventos de visibilidad; `Target.createTarget`, `activateTarget` y `closeTarget` sólo para la pestaña propia)
  - `tools/qa/lib/test-doubles.mjs`
  - `tools/qa/plat01a.config.example.json`

## 8. Tests (V2.1)
- **L0:** RED/GREEN con dobles de CDP, token, `turnState`, receipts y traza por cliente. Cubren:
  - camino feliz;
  - lock retenido sin huecos (stop o prepare concurrentes → `LOCKED`);
  - mover GM o config que intenta allowance 3 → `FIXTURE_INVALID`;
  - cambio de turno tras M1 → `BINDING_DRIFT` sin M2;
  - tras M2, concesión completada con base 0 y extra 1 (gasto 2, sin pendientes) → `BINDING_DRIFT`, cero llamadas M3, residual declarado;
  - dos receipts ajenos sin vínculo → no PASS;
  - lectura antes del procesamiento de M3 → `REJECTION_UNPROVEN` sin reintento;
  - M3 aceptado → `MOVE_NOT_REJECTED`;
  - receipt duplicado (MOV-02);
  - divergencia de `_source` (MOV-03);
  - pestaña vuelve a `visible` → `BACKGROUND_LOST`;
  - mundo ajeno o Primary cambiado a mitad;
  - `recovery-required`;
  - residual e instrumentación restaurados en abortos y excepciones.
- **L1:** `plat01a-*` y `plat01b-*`.
- **L3:** CI.
- **Runtime de aceptación (Codex):** entorno aislado, `develop` vigente.

## 9. Respuestas preventivas incorporadas
- **Q1:** fixture y reset manuales, sin `--setup`; residual siempre declarado (§3.1, I10).
- **Q2:** fuente primaria `flags.mtrol.runtime.receipts` en el Primary, con delta por ID y correlación con traza, gasto persistido y XY; métricas sólo complementarias (§5).
- **Q3:** una sola `about:blank` propia y temporal en el perfil P1 verificado; `hidden` observado durante M1–M3; sin emulación; se cierra sólo esa pestaña y se restaura en `finally` (§3, §4, §5).
- **Q4:** colisión diferida; el PASS v1 no la cubre.
