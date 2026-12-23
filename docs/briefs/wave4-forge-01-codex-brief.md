# Brief para Codex · Revisión focalizada · FORGE-01 (contrato R6)

Sujeto: `docs/briefs/wave4-forge-01.md`, rama `claude/project-thread-zfaga9`, PR #32 (draft). Auditar el **HEAD exacto** informado por MASTER. Último SHA auditado: `32acc0a2a5609fd6b135fb8a57c44688841f3ff6` (R5, CHANGES_REQUIRED). Base de código: `develop@17d0f180d25ff47b7bfbbd0056467e54a4eaeb4c`.

Cambio exclusivamente documental. Riesgo: CRÍTICO. Leer `git diff 32acc0a..HEAD -- docs/briefs/` y el código citado. No reabre decisiones funcionales aprobadas.

## Qué cambió

| Sección | Cambio | Responde a |
| --- | --- | --- |
| §7.4 | Ningún estado se libera solo; tabla de ejecutor; decisión, cierre concurrente, relevo y escritores tardíos | F-R4-01, Q-30, Q-31, Q-32 |
| §7.4, rutas equivalentes | Sólo lo probado; sin declarar ausencia global | Q-34 |
| §7.5, FI-3, FI-9, AC-33, M2-F1 a F1c | Fórmula cambiada antes de `rolling` | F-R4-02 |
| AC-43 a 45, M7-13 a 21 | Otra capacidad y Primary anterior activo | F-R4-03 |
| §24.2, §25.5 | Dictamen de R5 y estado por paquete | — |

El protocolo de §7.4 está implementado en FG-H12 (PR #37, rama `wave4/fg-h12-response-recovery`), que se audita aparte. Código: `scripts/actions/response-attempt.js`, `scripts/actions/action-engine.js`, `scripts/runtime/recovery-coordinator.js`. Pruebas: `tests/fg-h12-response-recovery.test.mjs`.

## Preguntas

- **Q-37:** ¿la tabla de ejecutor de §7.4 separa correctamente la ausencia de evidencia de una escritura todavía en curso?
- **Q-38:** ¿es aceptable la confirmación guardada del GM cuando no consta que el ejecutor se detuvo, dado que Foundry no ofrece escritura condicional?
- **Q-39:** ¿§7.5 deja una única fórmula posible en tarjeta, operación y recibo desde `rolling`, sin alterar la variante?
- **Q-40:** ¿los tres puntos de autoridad que §7.4 pide a E1 en la ejecución de daño son suficientes?
- **Q-41:** ¿alguna fila de M7 no coincide con lo implementado en el PR #37?

## Formato de respuesta

```
SUBJECT_SHA: <HEAD exacto auditado>
VERDICT: PREVENTIVE_QA_PASS | CHANGES_REQUIRED
VERDICT_BY_PACKAGE: E1 | E2a | E2b | E3 | E4a | E4b | V1 | V1b | V2 → PASS | CHANGES_REQUIRED | BLOCKED
PRIOR_FINDINGS: F-R4-01, F-R4-02, F-R4-03, Q-30, Q-31, Q-32, Q-34 → CLOSED | PARTIAL | OPEN
FINDINGS: <ID, severidad, sección, evidencia archivo:línea, corrección>
QUESTIONS: Q-37..Q-41 → PASS | FAIL | N/A con justificación
```

Entregar el informe completo inline.
