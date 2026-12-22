# Brief para Codex · QA preventivo · MT-DEVOPS-01 F1 (R1: incluye Delta R1 §19)

Sujeto: `docs/briefs/mt-devops-01-f1-contract.md` en la rama `devops/mt-devops-01-f1`. Auditar el **HEAD exacto** del PR (el SHA está en el PR y en la entrega). Base `develop@17d0f18`. Cambio solo de documentación: no hay código, no se toca lógica de MT.

Riesgo: CRÍTICO (independencia de QA, credenciales, procesos, persistencia). Veredicto pedido: `PREVENTIVE_QA_PASS` o `CHANGES_REQUIRED` con IDs, severidad P0–P3 y evidencia. No certificar nada por ausencia de objeciones.

## Contexto que el contrato no repite

- Host: Windows 11 Pro 26300, Node 24.19.0, Claude Code 2.1.354 (Pro), Codex CLI 0.162.1 (ChatGPT), Foundry 14.365. CI del repo: Node 22.
- Decisiones de Dirección ya aprobadas: D-DO-01..08 y correcciones P0-01..03 / P1-01..03 (contrato §2).
- El repo es **público**.
- PLAT-01A está certificado y no se modifica; PLAT-01C (restore) no existe.
- Dirección aprobó DEC-F1-01..06 (§19.1). DEC-F1-07 (§19.8) está pendiente de Dirección: auditar el diseño igual.
- Observaciones preliminares de Dirección (no reemplazan tu veredicto): permisos efectivos del token, STOP con supervisores bloqueados, ACL de trusted/control, clave de QA, reutilización de veredictos, invalidación por cambio de refs, código no confiable, sesiones efímeras vs reanudación, coherencia F2/F3, gastos. El delta §19.4 responde a cada una.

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

- **Q-12 · Control efectivo de merge (§19.2).** Rulesets actuales verificados por API: develop 28884390 y main 28884035 con 0 aprobaciones y bypass `always` para Repository admin. ¿GitHub App sin admin + "Restrict updates" (bypass admin) + ruleset de tags + ruleset de ramas permitidas impiden merge, push, tags y releases a la App aunque el PR esté verde? ¿Qué efectos tiene para los merges de Juan (ahora vía bypass)?
- **Q-13 · Firmante (§19.3).** ¿MT-Guard como SYSTEM con código escribible solo por admin protege la clave también frente al proceso de Codex? ¿El sobre firmado y el nonce de un solo uso impiden reutilizar veredictos (otro pedido, SHA, lote o prompt)? ¿Correr código como SYSTEM agrega un riesgo mayor que el que resuelve?
- **Q-14 · STOP sin supervisores (§19.4 REQ-STOP-01/02).** ¿MT-Guard cubre un supervisor colgado y la imposibilidad de que las cuentas mt-* borren STOP?
- **Q-15 · Invalidación y código no confiable (REQ-SM-05, REQ-UNT-01..03, REQ-CTX-06).** ¿Faltan disparadores de invalidación? ¿Ejecutar tests del sujeto bajo la cuenta del rol en un Job Object es suficiente contención?
- **Q-16 · Gastos (REQ-BUD-05..07) y criterios F2/F3 (§19.7).** ¿La confirmación de pago adicional desactivado es verificable? ¿El lote fixture de F2 abre una puerta para saltear REQ-AUTH fuera de las pruebas?

## Formato de respuesta

```
TASK: MT-DEVOPS-01 · F1 preventive QA
SUBJECT_SHA: <HEAD auditado>
VERDICT: PREVENTIVE_QA_PASS | CHANGES_REQUIRED
CHECKS: Q-1..Q-11 → PASS | FAIL | NOT_RUN, con evidencia
FINDINGS: [ID, P0–P3, evidencia, impacto, corrección propuesta]
```
