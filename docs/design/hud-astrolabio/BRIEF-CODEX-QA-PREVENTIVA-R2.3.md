# Brief Codex · QA preventiva incremental · HUD Astrolabio · Delta R2.3 (PR #25)

Fecha: 2026-12-20 · Emisor: Claude MASTER · Tipo: incremental, solo documental.

## Alcance
- Auditar **solo** la sección «Delta R2.3» de `docs/design/hud-astrolabio/PLAN-INTEGRACION.md` en el HEAD de PR #25.
- Base auditada antes: `d7b2ab7`, Gate A en CHANGES_REQUIRED.
- Se corrigen únicamente A-R3-01, A-R3-02 y A-R3-03, y se agregan D3d–D3f a la UAT.
- No cambian el arte, la geometría, las referencias, el código ni los tests.
- Gate B (Fase 1, #27 `f410489`) ya tiene PASS y queda fuera de alcance.

## Matriz de cierre propuesta (el veredicto es de Codex)
| Id | Qué se corrige | Contratos | Propuesto |
| --- | --- | --- | --- |
| A-R3-01 | Revalidación en el mismo tick tras `_onPrepareDharma` y antes del handler: usuario original, actor original, OWNER vigente, `intentId` vigente, sin invalidación durante la espera. Ante A→B, pérdida de OWNER o A→B→A se cancela la acción completa y se limpia solo la preparación de ese intento. El motor y el selector no se tocan. | T31h, T31i, D3d–D3f | CLOSED_IN_DESIGN |
| A-R3-02 | Máquina explícita `IDLE`/`ARMED`/`PROMPTING`/`INVALIDATED` con tabla de transiciones. La activación afectada no hace nada, la 1.ª posterior se absorbe y la 2.ª se ejecuta normal. Escape, la reapertura consciente o el rearme limpian el estado. La evidencia queda ligada a `userId` y un intento invalidado nunca se reactiva. | T31b (corregido), T31j, D3a/D3b | CLOSED_IN_DESIGN |
| A-R3-03 | Con `availability` válida y sin `cooldown`: `structured.cooldown = null`, motivo `humanReason` o, si falta, `description.unavailableReason`, y candado sin arco vía `resolveSlotOverlay`. Sin tocar el motor ni parsear. | T6e | CLOSED_IN_DESIGN |
| UAT | D3d (A→B con el selector abierto), D3e (revocación de OWNER), D3f (A→B→A). Oráculo de cero tiradas, gastos, tarjetas, avances y cambios de cooldown. | D3d–D3f | CLOSED_IN_DESIGN |

## Dictamen explícito pedido
1. **A-R3-01.** El intento usa un `intentId` por instancia del controlador más un registro de invalidaciones con `at`. ¿Esto basta para detectar A→B→A durante la espera, o pedís otro mecanismo, por ejemplo un contador de época?
2. **A-R3-02.** La variante de T31b distingue «activación afectada» (todavía `ARMED`) de «primera posterior» (ya `INVALIDATED`). ¿Coincide exactamente con tu semántica?

## Entrega esperada
- Veredicto por hallazgo y por fase sobre el SHA auditado.
- `PREVENTIVE_QA_PASS` o `CHANGES_REQUIRED`.
- Sin merges ni implementación de las Fases 2–4 (D-11).
