# Brief para Codex · QA preventivo · MT-DEVOPS-01 F1

Sujeto: `docs/briefs/mt-devops-01-f1-contract.md` en la rama `devops/mt-devops-01-f1`. Auditar el **HEAD exacto** del PR (el SHA está en el PR y en la entrega). Base `develop@17d0f18`. Cambio solo de documentación: no hay código, no se toca lógica de MT.

Riesgo: CRÍTICO (independencia de QA, credenciales, procesos, persistencia). Veredicto pedido: `PREVENTIVE_QA_PASS` o `CHANGES_REQUIRED` con IDs, severidad P0–P3 y evidencia. No certificar nada por ausencia de objeciones.

## Contexto que el contrato no repite

- Host: Windows 11 Pro 26300, Node 24.19.0, Claude Code 2.1.354 (Pro), Codex CLI 0.162.1 (ChatGPT), Foundry 14.365. CI del repo: Node 22.
- Decisiones de Dirección ya aprobadas: D-DO-01..08 y correcciones P0-01..03 / P1-01..03 (contrato §2).
- El repo es **público**.
- PLAT-01A está certificado y no se modifica; PLAT-01C (restore) no existe.

## Preguntas

- **Q-1 · Independencia (P0-01).** ¿Cuentas Windows separadas + ACL NTFS + firma SSH del veredicto (§4) dan independencia efectiva? ¿Hay un camino por el que `mt-dev` o `mt-orch` puedan producir o alterar un veredicto aceptado? Considerar: herencia de ACL, privilegios de backup/restore, cachés de credenciales, acceso al perfil de `mt-qa`, reemplazo del binario `codex` o de `ssh-keygen` en el PATH de `mt-qa`.
- **Q-2 · STOP (P0-02).** ¿Job Object sin breakaway + barrido por cuenta + verificación (§8) garantiza cero huérfanos, incluidos procesos lanzados vía Task Scheduler, WMI o COM? ¿Es correcto que cada supervisor mate solo su propia cuenta (RB-09)? ¿Qué pasa si el supervisor mismo es el que queda colgado?
- **Q-3 · Referencias confiables (P0-03).** ¿REQ-TR-01..05 impiden que la rama auditada influya en su propio prompt, schema o validador? ¿La verificación de `merged_by == juanbidart10` por API pública es suficiente (REQ-AUTH-01), o hace falta además firma de commits?
- **Q-4 · Máquina de estados (§5).** ¿Hay transiciones que permitan `READY_FOR_HUMAN` sin PASS firmado sobre el HEAD vigente? ¿La invalidación por commit nuevo (REQ-SM-01) cubre force-push o cambio de base?
- **Q-5 · Schemas (§6).** ¿`mt-qa-verdict/1` y REQ-QA-01..05 bastan para que ausencia de respuesta, timeout o `NOT_RUN` nunca den PASS? ¿Falta algún campo para reproducibilidad (versión de modelo, semilla, parámetros)?
- **Q-6 · Permisos (§7).** ¿El token fine-grained de `mt-orch` (Contents, PR, Actions RW, sin Administration) es mínimo? ¿Actions RW abre algo más que el dispatch de CI que deba evitarse? ¿La allowlist de Bash de Claude (REQ-CL-01) deja algún camino a red o a push?
- **Q-7 · Headless con Pro (P1-01, G-PRO).** ¿Es correcto excluir `--bare` y reemplazarlo por `--strict-mcp-config`, `--setting-sources` y `--tools`? ¿Hay alguna opción listada que reduzca seguridad?
- **Q-8 · Cuotas y recursos (§9).** ¿Detección reactiva de cuota y modo medición en F2 son aceptables sin API keys? ¿Umbrales de disco/RAM razonables con 32,7 GB libres?
- **Q-9 · Publicación (D-DO-06, REQ-PUB).** ¿El filtro de sanitización es suficiente para un repo público?
- **Q-10 · Pruebas y aceptación (§14–§15).** ¿Falta alguna prueba negativa para declarar F2 certificable? ¿Los criterios por fase son verificables con evidencia positiva?
- **Q-11 · Runtime (§13).** ¿REQ-RT-01..03 bloquean correctamente cualquier operación destructiva hasta PLAT-01C?

## Formato de respuesta

```
TASK: MT-DEVOPS-01 · F1 preventive QA
SUBJECT_SHA: <HEAD auditado>
VERDICT: PREVENTIVE_QA_PASS | CHANGES_REQUIRED
CHECKS: Q-1..Q-11 → PASS | FAIL | NOT_RUN, con evidencia
FINDINGS: [ID, P0–P3, evidencia, impacto, corrección propuesta]
```
