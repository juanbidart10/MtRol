# Brief y contrato: PLAT-01B, escenario de movimiento R12 reproducible

| Campo | Valor |
| --- | --- |
| Riesgo | **ALTO**, con revisión preventiva de Codex |
| Owner | A6 |
| Rama | `wave2/plat01b-movement` |
| Base | `develop@adc9d5c` (baseline 1974/1973/0/1) |
| Protocolo | V2.1 |
| Revisión | R1. Implementación sólo con PASS preventivo y autorización |

**Clasificación.** No toca código de juego, pero el harness pasa a producir efectos de juego (movimientos de token) más allá del único efecto que permite PLAT-01A (`--unpause`, I5). Por eso se pide revisión preventiva aunque el riesgo no sea CRÍTICO: el cambio amplía un invariante y muta el mundo sintético.

**Objetivo.** Ejecutar con un solo comando el escenario funcional R12 de movimiento sobre el entorno autorizado. Como referencia, el runtime R12 (`fce9f8f`) dio PASS con P1 oculto en 800→900→800: 2 receipts, gasto 2 y tercer intento rechazado. El comando devuelve un veredicto medible y evidencia JSON.

**Excluido:**
- framework general de escenarios;
- otros escenarios (Ground, comercio, DSN);
- relevo de Primary;
- fault injection;
- restore de respaldos;
- PLAT-01C;
- cambios en `scripts/`.

## 1. Reutilización (sin duplicar)
- **CLI:** `node tools/qa/plat01b.mjs movement-r12 [--config <ruta>] [--json <archivo en reportRoot>]`.
  - Usa la misma config local y el mismo `authorized.json` que PLAT-01A.
  - La config suma un bloque opcional `scenarios.movementR12` (§3).
- **Fase 0:** ejecuta internamente `prepare` de PLAT-01A, sin `--unpause`, con su lock.
  - Exige el veredicto READY: C0–C10 en PASS, mundo autorizado, escena esperada, 5/5 identidades y Primary concordante.
  - Si no es READY, el escenario no corre y se devuelven los bloqueos de PLAT-01A.
- **Infraestructura reutilizada de PLAT-01A, sin copias:** CDP, adopción de perfiles, `snapshot`, informe `plat01a/2`, agregación y códigos de salida.
- **Cambios a la lib existente:** sólo se exportan helpers (`evaluate` por target y lectura de sesión). No cambia su comportamiento.

## 2. Escenario (pasos con efecto mínimo)
| Paso | Cliente | Acción | Esperado (en los 5 clientes, dentro de `stepTimeoutMs`) |
| --- | --- | --- | --- |
| F | todos | Lectura del fixture (§3) | Fixture válido; si no, BLOCKED `FIXTURE_NOT_READY` con la acción exacta |
| B | P1 | Pasar la pestaña `/game` de P1 a segundo plano (Q3) | `document.visibilityState === "hidden"` en P1 |
| M1 | P1 | `tokenDoc.update({ x: origin.x + gridSize })`, como un arrastre de 1 casilla | `_source.x` = destino en 5/5; `movementSpent` +1; 1 receipt `movement.commit` nuevo y `completed` |
| M2 | P1 | Inmediatamente, `update({ x: origin.x })` | `_source.x` = origen en 5/5; `movementSpent` +1 (total 2); 2.º receipt con otro `transactionId` |
| M3 | P1 | `update({ x: origin.x + gridSize })` sin movimiento restante | Rechazo: `_source.x` sigue en origen en 5/5, `movementSpent` sigue en 2 y no hay receipt `completed` nuevo |
| V | todos | Lectura final | Sin receipts `recovery-required`; Primary sin cambio; mundo y escena sin cambio |

- El único autor de efectos es P1, con su sesión y sus permisos. No hay escrituras de GM ni escrituras directas a flags o archivos.
- `M1–M3` son actualizaciones normales del documento: el flujo autoritativo (guardas, `requestPrimaryGM`, TC) es el mismo que con un arrastre.
- Durante el escenario, `FOREIGN_WORLD`, un cambio de Primary o un cliente perdido producen FAIL o BLOCKED inmediato, sin más pasos (fail-closed).

## 3. Fixture (precondición verificada; no se crea en v1, ver Q1)
`scenarios.movementR12`:

```
{ "actorName": "Runtime A", "moverProfile": "P1", "originX": 800, "originY": <y>, "expectedAllowance": 2, "stepTimeoutMs": 15000 }
```

Se valida en todos los clientes:
- hay combate activo en `expectedSceneId`;
- el combatiente actual es el token de `actorName`;
- P1 es Owner;
- `_source.x/y` coinciden con `originX/Y`;
- `movementSpent === 0` (flag `mtrol.turnState`);
- el movimiento permitido es igual a `expectedAllowance`;
- hay una celda libre en `+gridSize`.

Si algo falla: BLOCKED `FIXTURE_NOT_READY`, con el campo que no coincide y la acción para corregirlo.

## 4. Evidencia JSON (`plat01b/1`, extiende `plat01a/2`)
```
scenario: {
  id: "movement-r12",
  steps: [{ id, startedAt, durationMs, status, code?,
            clients: [{ profile, sourceX, sourceY, preparedX, preparedY, movementSpent, visibilityState }],
            receipts: [{ transactionId, status }] }],
  residual: { tokenX, movementSpent }
}
metrics: { totalMs, phase0Ms, scenarioMs, humanInterventions: [ { code, profile } ] }
```

Códigos nuevos:
- `FIXTURE_NOT_READY`, `BACKGROUND_UNCONFIRMED`;
- `MOVE_NOT_CONVERGED` (timeout), `MOVE_DIVERGENT` (clientes distintos);
- `RECEIPT_MISMATCH`, `MOVE_NOT_REJECTED`;
- `RECOVERY_REQUIRED`, `PRIMARY_CHANGED`.

Exit: 0 READY, 2 BLOCKED, 1 FAIL, 64 uso.

## 5. Criterios de aceptación (medibles)
1. Con el entorno READY y el fixture válido: `movement-r12` termina READY sin intervención humana (`humanInterventions = []`).
2. M1 y M2 dan exactamente 2 receipts `movement.commit` `completed`, con `transactionId` distintos, y `movementSpent` 0→1→2.
3. M3 se rechaza sin cambio de posición persistida, de gasto ni de receipt `completed` nuevo.
4. Tras cada paso, `_source` converge en los 5 clientes dentro de `stepTimeoutMs`. El valor preparado (animado) se reporta pero no se exige, porque P1 está oculto.
5. No queda ningún receipt `recovery-required` y el Primary es el mismo al inicio y al final.
6. Fail-closed: ante mundo ajeno, Primary cambiado o fixture inválido, no se ejecuta ningún paso con efecto.
7. **Métricas:**
   - El informe incluye `totalMs`, `phase0Ms`, `scenarioMs` y las intervenciones humanas.
   - Los tokens consumidos por MASTER y QA se reportan en el handoff; el harness no puede medirlos.
8. **Residual declarado:** el token queda en el origen con `movementSpent = 2`. Para repetir la corrida hay que resetear el turno (Q1).

## 6. Invariantes
- Hereda I1–I7 de PLAT-01A.
- **I5′:** los únicos efectos de juego son los de §2 (B, M1–M3 desde P1) y `--unpause`. Nunca hay escrituras de GM, flags, settings ni archivos del mundo.
- **I8:** el escenario sólo corre sobre `worldId` autorizado, `expectedSceneId` y el fixture verificado, y revalida mundo y Primary antes de cada paso.
- **I9:** no hay reintentos de pasos con efecto. Un resultado ambiguo da BLOCKED con la evidencia, como en `UNPAUSE_UNCONFIRMED`.

## 7. Ownership
- **Nuevos:**
  - `tools/qa/plat01b.mjs`
  - `tools/qa/lib/scenario-movement-r12.mjs`
  - `tests/plat01b-*.test.mjs`
  - `docs/runtime/plat01b-usage.md`
- **Editados:**
  - `tools/qa/lib/clients.mjs` (sólo exports)
  - `tools/qa/lib/test-doubles.mjs` (dobles de token y combate)
  - `tools/qa/plat01a.config.example.json` (bloque `scenarios`)

## 8. Tests (V2.1)
- **L0:** RED/GREEN con dobles de CDP que simulan token, `turnState` y receipts por cliente. Cubren:
  - camino feliz;
  - M3 no rechazado;
  - receipt duplicado (MOV-02);
  - divergencia de `_source` (MOV-03);
  - timeout;
  - fixture inválido;
  - mundo ajeno a mitad del escenario;
  - Primary cambiado;
  - recovery-required;
  - fondo no confirmado;
  - sin reintento ante ambigüedad.
- **L1:** `plat01a-*` y `plat01b-*`.
- **L3:** CI.
- **Runtime de aceptación (Codex):** entorno aislado, `develop` vigente.

## 9. Preguntas para la revisión preventiva
- **Q1. Reset del fixture.** ¿En v1 el fixture sigue siendo precondición manual, o se automatiza un `--setup` desde el Primary con la API normal de Combat (activar el turno de Runtime A y colocar el token en el origen)? Recomendación: precondición en v1 y `--setup` como revisión posterior. Esto deja una intervención humana por corrida repetida.
- **Q2. Fuente de receipts.** `receiptStore` se crea con `compactCompletedReceipts: true`. ¿La evidencia de "2 receipts completed" debe salir del runtime en flags del combate, de `game.mtrol.integration.getMetrics()` o de la traza `CONFIG.debug.mtrolMovementTrace`? Recomendación: métricas más traza activadas sólo durante el escenario, contrastadas con `turnState.movementSpent`.
- **Q3. P1 en segundo plano.** Propuesta: abrir y activar una pestaña `about:blank` en el perfil de P1 (CDP `Target.createTarget` + `activateTarget`) y verificar `visibilityState=hidden`. Alternativa: `Emulation.setFocusEmulationEnabled`, que no oculta de verdad. ¿Es aceptable como única pestaña no-origin que crea el harness?
- **Q4. Paso de colisión R12 (pared con animación pendiente).** ¿Se incluye en v1 o se difiere? Recomendación: diferir, porque exige un fixture de pared.
