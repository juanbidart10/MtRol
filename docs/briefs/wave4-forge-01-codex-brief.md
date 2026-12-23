# Brief para Codex · Revisión focalizada · FORGE-01 (contrato R7)

Sujeto: `docs/briefs/wave4-forge-01.md`, rama `claude/project-thread-zfaga9`, PR #32 (draft). Auditar el **HEAD exacto** informado por MASTER. Último SHA auditado: `70ca2ba807f063c82a557cb5b08e78a7a08e62d4` (R6, CHANGES_REQUIRED). Base de código: `develop@17d0f180d25ff47b7bfbbd0056467e54a4eaeb4c`.

Cambio exclusivamente documental. Riesgo: CRÍTICO. Leer `git diff 70ca2ba..HEAD -- docs/briefs/` y el código citado. No reabre decisiones funcionales aprobadas.

## Qué cambió

| Sección | Cambio | Responde a |
| --- | --- | --- |
| §7.4, evidencia del débito | Validar el recibo antes de leerlo; ilegible o contradictorio es ambiguo | Q-30, FG-H12-P1-01 |
| §7.4, varios débitos ambiguos | Confirmación por débito y cierre | Q-32, FG-H12-P1-02 |
| §7.6 | Autoridad y evidencia en las escrituras D-01 a D-15 del daño | Q-40, F-R4-01, F-R4-03 |
| AC-46 a 48, M2-A, M7-22 a 27 | Pruebas de lo anterior | Q-41 |
| §24.3, §25.5 | Dictamen de R6 y estado por paquete | — |

§7.4 está implementado en FG-H12 (PR #37, `fef479eca8b460be367fdeb645d7315d5275ec8d`), que se audita aparte. §7.6 **no** está implementado: es el alcance que E1 deberá cumplir.

## Preguntas

- **Q-42:** ¿la tabla de evidencia del débito cubre toda forma en que un recibo puede faltar, estar dañado o contradecirse?
- **Q-43:** ¿la confirmación por débito deja siempre una salida, sin liberar recursos ambiguos por su cuenta?
- **Q-44:** ¿falta alguna escritura irreversible entre D-01 y D-15?
- **Q-45:** ¿la tabla de reconciliación de §7.6 evita repetir efectos en todos los cortes de M2-A?
- **Q-46:** ¿es correcto exigir `armor-applied` y `hp-applied` en operaciones nuevas y conservar la reconciliación actual en las anteriores?

## Formato de respuesta

```
SUBJECT_SHA: <HEAD exacto auditado>
VERDICT: PREVENTIVE_QA_PASS | CHANGES_REQUIRED
VERDICT_BY_PACKAGE: E1 | E2a | E2b | E3 | E4a | E4b | V1 | V1b | V2 → PASS | CHANGES_REQUIRED | BLOCKED
PRIOR_FINDINGS: F-R4-01, F-R4-03, Q-30, Q-32, Q-40, Q-41 → CLOSED | PARTIAL | OPEN
FINDINGS: <ID, severidad, sección, evidencia archivo:línea, corrección>
QUESTIONS: Q-42..Q-46 → PASS | FAIL | N/A con justificación
```

Entregar el informe completo inline.
