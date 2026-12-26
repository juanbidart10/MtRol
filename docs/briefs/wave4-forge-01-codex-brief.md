# Brief para Codex · Revisión focalizada · FORGE-01 (contrato R8)

Sujeto: `docs/briefs/wave4-forge-01.md`, rama `claude/project-thread-zfaga9`, PR #32 (draft). Auditar el **HEAD exacto** informado por MASTER. Último SHA auditado: `c799be51d3431d511493b9e900a0191f34f9cddf` (R7, CHANGES_REQUIRED). Base de código: `develop@17d0f180d25ff47b7bfbbd0056467e54a4eaeb4c`.

Cambio exclusivamente documental. Riesgo: CRÍTICO. Leer sólo `git diff c799be5..HEAD -- docs/briefs/` y el código citado. No reabre decisiones funcionales ni los puntos ya cerrados.

## Qué cambió

| Hallazgo | Respuesta | Pruebas |
| --- | --- | --- |
| FORGE-R7-P1-01 | §7.4: "no cobrado" exige que no exista `response-write-intent`. §7.6: equivalente en el daño | M7-22, 23, 28, 29 |
| FORGE-R7-P1-02 | §7.6, Turno: cierre separado del derecho; el avance incierto va primero | M2-A9, 15 |
| FORGE-R7-P2-01 | §7.6, Pasos aplicables y Nuevas y legacy | M2-A14 |
| FORGE-R7-P2-02 | §7.6, D-16: sincronización de muerte convergente | M2-A13 |
| FORGE-R7-P2-03 | Negativo de mensajes | M2-A12 |

El primero ya está implementado en FG-H12 (PR #37, `6bc6045f940503539dff97cac42e568c288ccdbb`), que se audita aparte. §7.6 **no** está implementado: es el alcance de E1.

## Preguntas

- **Q-47:** ¿la condición positiva de ausencia cierra toda pérdida de evidencia que conserve la intención?
- **Q-48:** ¿alguna fila de la tabla de turno permite un segundo avance?
- **Q-49:** ¿puede una operación nueva dañada terminar en la reconciliación legacy?
- **Q-50:** ¿es suficiente que D-16 converja al HP persistido, sin llevar la autoridad del daño?

## Formato de respuesta

```
SUBJECT_SHA: <HEAD exacto auditado>
VERDICT: PREVENTIVE_QA_PASS | CHANGES_REQUIRED
PRIOR_FINDINGS: FORGE-R7-P1-01, P1-02, P2-01, P2-02, P2-03, F-R4-01, F-R4-03, Q-30, Q-40, Q-41 → CLOSED | PARTIAL | OPEN
FINDINGS: <ID, severidad, sección, evidencia archivo:línea, corrección>
QUESTIONS: Q-47..Q-50 → PASS | FAIL | N/A con justificación
```

Entregar el informe completo inline.
