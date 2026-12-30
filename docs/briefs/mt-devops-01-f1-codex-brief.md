# Brief para Codex · QA preventivo R2 · MT-DEVOPS-01 F1 (contrato R2)

Sujeto: `docs/briefs/mt-devops-01-f1-contract.md` en la rama `devops/mt-devops-01-f1` (PR #30, draft). Auditar el **HEAD exacto** informado en el PR y en la entrega. Base `develop@17d0f18`. HEAD previo `e17b671`. QA R1 auditó `60e56ce8e4eefbed678e687e91a71b09dd8afaf8`.

Cambio exclusivamente documental: no hay código, scripts, rulesets, cuentas, claves, tokens ni tareas programadas. El contrato R2 **reemplaza** al original y al Delta R1: es el único documento vigente.

Riesgo: CRÍTICO (independencia de QA, credenciales, procesos, persistencia). Veredicto pedido: `PREVENTIVE_QA_PASS` o `CHANGES_REQUIRED` con IDs, severidad P0–P3 y evidencia por sección. No certificar nada por ausencia de objeciones.

## Nota de fuente

MASTER no recibió el texto literal del informe PREVENTIVE_QA_R1. Los 15 hallazgos se mapearon desde el brief de Dirección (títulos y requisitos P0-01..04, P1-01..09, P2-01..02). Pedido explícito: verificar que la trazabilidad del §21 corresponde a los hallazgos reales de R1 y señalar cualquier hallazgo mal interpretado u omitido como hallazgo nuevo de R2.

## Contexto que no se re-discute

- Decisiones de alcance aprobadas por Dirección: D-DO-01..08 y DEC-F1-01..07 (§2). Una decisión aprobada **no cierra** ningún hallazgo: cada uno se cierra solo si el mecanismo técnico descrito lo garantiza.
- Restricciones vigentes: sin merges, releases ni cambios en `system.json`; sin consumo facturable adicional; máximo dos agentes IA; MT-DEVOPS-01 desacoplado de v1.4.5; F2 bloqueada.
- Las pruebas marcadas NOT_RUN (G-GH-02/03, G-CFG-01/02, G-WSB-01..04) **no** se piden como PASS en F1: se piden como diseño de prueba verificable para F2.

## Preguntas

### P0

- **Q-1 (P0-01, §4):** ¿La interfaz cerrada del broker (4 operaciones, tokens de instalación acotados por operación, App sin Administration/Workflows/Actions write, sin PAT) impide efectivamente merges, cambios de rulesets, escritura en develop/main, creación de tags y escalamiento por workflows? ¿Es correcto y suficiente declarar como residual R-GH-01 la creación de releases sobre tags existentes con `contents:write`, o existe un control sin coste que lo cierre?
- **Q-2 (P0-02, §3.2, §5, §17):** ¿Las identidades separadas (mt-qa para la inferencia de Codex, mt-qarun, mt-sign, mt-gh) y la ACL efectiva con herencia deshabilitada en `C:\MT` impiden que Codex o el código del sujeto lean la clave de firma? ¿El firmante valida de forma independiente identidad (dueño NTFS), vigencia, cobertura contra su propio clon anónimo y consumo único (REQ-SIG-10..16)?
- **Q-3 (P0-03, §9):** ¿MT-Guard (tarea SYSTEM independiente del supervisor, más Keepalive) cubre supervisor muerto o bloqueado, descendientes desacoplados, Job Objects con handles no heredables, bloqueo de nuevos lanzamientos, prevención de relanzamiento persistente y reinicio del host? ¿Las condiciones para `STOPPED_VERIFIED` (verificación independiente ≥10 s, recibo firmado con stopId y bootId) impiden emitirlo con evidencia incompleta?
- **Q-4 (P0-04, §6):** ¿Los tres planos (configuración confiable, inspección estática, ejecución) y Windows Sandbox (red deshabilitada, mapeos solo lectura, sin credenciales GitHub, sin claves QA, sin perfiles de control) aíslan efectivamente al sujeto en Windows 11 Pro? ¿Las flags de Claude y Codex (`-C` fuera del repo, `project_doc_fallback_filenames=[]`, execpolicy) impiden cargar hooks, instrucciones o configuración de la rama auditada? ¿Las alternativas descartadas están bien evaluadas?

### P1 / P2

- **Q-5 (P1-01, §7, §17):** materialización confiable por identidad (REQ-TR-01/02/04) y coherencia de ACL.
- **Q-6 (P1-02, P1-03, §9.4, §5.3):** buzones de respuesta STOP, frescura, protección contra replay y ledger de nonces de uso único.
- **Q-7 (P1-04, §8):** invalidación por cambio de contexto (REQ-INV-01) y revocación (`revocations.json`, REQ-REV).
- **Q-8 (P1-05, §12):** ¿la delimitación "controles técnicos + atestación cada 30 días" (DEC-F1-10) describe honestamente lo que se puede y no se puede garantizar?
- **Q-9 (P1-06, §10):** reservas y umbrales de RAM y disco, límites por Job Object, monitoreo y acción ante umbral.
- **Q-10 (P1-07, P1-08, §19.2, §5.5):** dependencias F2/F3 reconciliadas y manifiesto confiable `tools/devops/manifests/qa-checks.json` fuera del control del sujeto.
- **Q-11 (P1-09, P2-01, P2-02, §5.6, §13, §14):** declaración pública determinista sin texto libre y firmada; Codex nunca reanuda sesiones; anclas de historial firmadas; delimitación de garantías sin afirmar CAS ni fencing inexistentes.

### Pruebas y componentes

- **Q-12 (§18, §19):** ¿la matriz requisito → componente → fase → prueba → evidencia y las pruebas negativas N-01..N-43 cubren cada requisito P0/P1? Señalar requisitos sin prueba negativa o pruebas que solo verifiquen ausencia de error.
- **Q-13 (§3, §20):** ¿cada componente nuevo (mt-qarun, mt-sign, mt-gh, MT-Guard, broker, Windows Sandbox) está justificado por un hallazgo, o alguno sobra? ¿Las decisiones DEC-F1-08..10 están bien delimitadas para autorización humana?

## Formato de respuesta

```
SUBJECT_SHA: <HEAD exacto auditado>
VERDICT: PREVENTIVE_QA_PASS | CHANGES_REQUIRED
R1_FINDINGS: P0-01..P2-02 → CLOSED | PARTIAL | OPEN (con evidencia por sección)
NEW_FINDINGS: <ID, severidad, sección, evidencia, corrección propuesta>
QUESTIONS: Q-1..Q-13 → PASS | FAIL | N/A con justificación
TRACEABILITY_CHECK: §21 coincide con R1 | discrepancias
NOT_RUN_ACCEPTED_AS_DESIGN: sí/no por gate
F2_READINESS: BLOCKED | READY_FOR_DIRECTION_GO
```

Entregar el informe completo inline (no solo como ruta local), para que MASTER pueda leerlo.
