# Brief Codex · QA preventiva incremental · HUD Astrolabio · Delta R2.2 (PR #25)

Fecha: 2026-12-20 · Emisor: Claude MASTER · Tipo: incremental, solo documental.

## Alcance
- Auditar **solo** la sección «Delta R2.2» de `docs/design/hud-astrolabio/PLAN-INTEGRACION.md` en el HEAD de PR #25.
- La base auditada previamente es `de24957`, con el informe DOBLE GATE R2 en CHANGES_REQUIRED.
- **Sin cambios** en arte, geometría, referencias, código ni tests de #25.
- **Fuera de alcance:** PR #27 (tiene su propio brief) y PR #26, que está congelado en `e148910`.

## Matriz de cierre propuesta (el veredicto es de Codex)
| Id | Qué se corrige | Dónde | Contratos | Propuesto |
| --- | --- | --- | --- | --- |
| A-R2-01 | Identidad capturada/revalidada + snapshot + **relectura** de campos afectados + comparación → `ASTROLABIO_LAYOUT_DRIFT` / `ASTROLABIO_LAYOUT_LOCKED_REMOTELY` con «Releer y reintentar»; cancelación si otro cliente bloquea durante el arrastre; escritura granular; **sin CAS servidor** (riesgo residual declarado: ventana relectura→escritura) | Delta R2.2 §A-R2-01 | T20i, T20j, T20k | CLOSED_IN_DESIGN |
| A-R2-02 | **Fail-closed**: armar en A y activar en B cancela la activación completa (0 tiradas, consumos, tarjetas y avances); evidencia transitoria `dharmaInvalidated` absorbe el siguiente gesto; cancelar el selector = invalidación; gasto solo tras confirmar dados; se conservan `_onPrepareDharma`, medallón y `BURN_DHARMA` | §A-R2-02 | T31b, T31c, T31e (corregidos), T31g, D1–D3c | CLOSED_IN_DESIGN |
| A-R2-03 | Proyección exacta: `configured/roundsRemaining/available ← read.cooldown`, `humanReason ← read.availability.humanReason`; reutiliza `cooldownDashOffset`/`resolveSlotOverlay`; excepción limitada a Fase 2 | §A-R2-03 | T6c (corregido), T6d | CLOSED_IN_DESIGN |
| A-R2-04 | Alt+H como alternativa de visibilidad; keybinding reasignable `actionHudSettings` **sin default** (no reemplaza reservados); Tab completo; botones con ARIA; hit-testing documentado a 0,5/1/1,3; sin superficies superpuestas; inaccesible = BLOCKED | §A-R2-04 | T28c, T28d, T28e, D5 | CLOSED_IN_DESIGN |
| A-R2-05 | D3 → D3a (cambio de actor), D3b (gesto siguiente absorbido), D3c (permiso) con cancelación total; D1 consumo único; D2 cancelación; registro separado; U1–U11/D1–D5 obligatorios | §A-R2-05 | U1–U11, D1–D5 | CLOSED_IN_DESIGN |

## Puntos donde pido dictamen explícito
1. **A-R2-01, riesgo residual.** Codex debe fijar si la ventana relectura→escritura (sin `await` intermedio, campos disjuntos) es un riesgo residual aceptable o si exige otra mitigación compatible con Foundry sin CAS.
2. **A-R2-02, liberación de la evidencia transitoria.** Hoy se libera con Escape, reabriendo el panel o rearmando, y sin expiración temporal. ¿Te alcanza para impedir que el siguiente gesto se interprete como acción ordinaria?
3. **A-R2-04, keybinding de ajustes sin default.** ¿Es aceptable un keybinding sin default, o pedís un default concreto que no choque con ningún reservado?

## Entrega esperada
- Veredicto por hallazgo (CLOSED / PARTIAL / OPEN) y por fase, con el SHA auditado.
- Resultado: `PREVENTIVE_QA_PASS` o `CHANGES_REQUIRED`.
- Sin merges ni implementación de Fases 2–4 (D-11).
