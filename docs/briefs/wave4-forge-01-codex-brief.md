# Brief para Codex · Revisión focalizada · FORGE-01 (contrato R5)

Sujeto: `docs/briefs/wave4-forge-01.md`, rama `claude/project-thread-zfaga9`, PR #32 (draft). Auditar el **HEAD exacto** informado por MASTER. Último SHA auditado: `31c7fd9ee8a16dca30468eb208ed85b370917d2d` (R4, CHANGES_REQUIRED). Base de código: `develop@17d0f180d25ff47b7bfbbd0056467e54a4eaeb4c`.

Cambio exclusivamente documental. Riesgo: CRÍTICO. Leer `git diff 31c7fd9..HEAD -- docs/briefs/` y el código citado; no hace falta releer el contrato completo.

## Qué cambió

| Sección | Cambio |
| --- | --- |
| §7.4 | Respuesta interrumpida: un intento por oposición, clasificación por evidencia, decisión del GM |
| §2, FG-H12 | Defecto P1 ya presente en `develop`, reproducido por MASTER |
| §15 | AC-40 a 42, M2-R2 a R5 corregidas, M7 nueva |
| §25 | Alcance y RED/GREEN de E4a, E3 parcial, V1b y V1, ya autorizados por Dirección |

**Limitación:** MASTER sólo recibió el título del hallazgo principal de la QA de R4. Adjuntar el informe completo en la respuesta, con cualquier hallazgo que R5 no cubra.

## Código

`scripts/actions/action-engine.js` (`attachDefenseRollAuthoritative`, `applyDefenseRollAuthoritative`, `clearPendingActionAuthoritative`), `scripts/actions/action-lifecycle-evidence.js`, `scripts/runtime/{recovery-coordinator,transaction-coordinator,receipt-store,opposition-commands}.js`, `scripts/combat/mp-engine.js`, `scripts/sheets/actors/personaje-sheet.js` (identidad del intento en memoria).

## Reproducción de FG-H12

1. Crear una oposición y responder con Contraataque (costo 5, MP 10), identidad `r1`.
2. Capturar el runtime del combate al persistirse `response-cost` o `response-roll`.
3. Restaurar esa captura y el MP de ese instante; rehidratar y ejecutar `recoveryCoordinator.recover`.
4. Responder con identidad `r2`.

Observado: el recibo `r1` queda `recovery-required`, la oposición acepta `r2`, MP 5 → 0 y la tirada es otra. Mecanismo: `recoverTransactionReceipts` convierte el recibo antes de que `recoverAuthoritative` busque recibos `processing`, y `opposition.respond` está registrado sin recibo propio.

## Preguntas

- **Q-30:** ¿la tabla de §7.4 clasifica correctamente cada combinación de checkpoints y recibo de MP? ¿Hay alguna que pueda tirar o debitar dos veces?
- **Q-31:** ¿es válido afirmar que sin `response-roll-intent` no hubo tirada, incluso si el Primary anterior seguía vivo durante el relevo?
- **Q-32:** ¿`responseAttempt` puede quedar abierto sin salida, o cerrarse sin decisión?
- **Q-33:** ¿bloquear también las oposiciones legacy es correcto?
- **Q-34:** ¿queda otra ruta donde un reinicio permita repetir un efecto con identidad nueva?
- **Q-35:** ¿FG-H12 debe corregirse como arreglo propio, antes de E1?
- **Q-36:** ¿los límites de §25 son realmente independientes de E1, E2 y E4b?

## Formato de respuesta

```
SUBJECT_SHA: <HEAD exacto auditado>
VERDICT: PREVENTIVE_QA_PASS | CHANGES_REQUIRED
VERDICT_BY_PACKAGE: E1 | E2a | E2b | E3 | E4a | E4b | V1 | V1b | V2 → PASS | CHANGES_REQUIRED | BLOCKED
PRIOR_FINDINGS: <todos los de R4, con su texto> → CLOSED | PARTIAL | OPEN
FINDINGS: <ID, severidad, sección, evidencia archivo:línea, corrección>
QUESTIONS: Q-30..Q-36 → PASS | FAIL | N/A con justificación
```

Entregar el informe completo inline.
