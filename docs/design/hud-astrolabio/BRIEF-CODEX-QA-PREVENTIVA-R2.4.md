# Brief Codex · QA preventiva incremental · HUD Astrolabio · Delta R2.4 (PR #25)

Fecha: 2026-12-21 · Emisor: Claude MASTER · Tipo: incremental, solo documental.

## Alcance
- **A auditar:** la sección «Delta R2.4» de `docs/design/hud-astrolabio/PLAN-INTEGRACION.md` en el HEAD de PR #25 (base auditada antes: `9ebc3ad`, Fases 3–4 en CHANGES_REQUIRED). Corrige A-R4-01…04.
- **Informativo:** `PLAN-FASE-2.md` es el plan de ejecución de la Fase 2, que ya tiene tu PREVENTIVE_QA_PASS. Revisalo solo si ves alguna desviación respecto del PASS.
- **Sin cambios:** código, tests, arte y geometría. La Fase 1 ya está en `develop@17d0f18`.

## Matriz de cierre propuesta
| Id | Corrección | Contratos | Propuesto |
| --- | --- | --- | --- |
| A-R4-01 | `intentId` único (`randomID(16)`), `invalidatedIntents` irreversible por instancia, `PROMPTING → INVALIDATED` síncrono en el evento, descarte de resoluciones tardías y ninguna decisión basada en timestamps; A→B→A cubierto | T31i ampliado (reloj constante, A→B→A, rearme con igual `Date.now`) | CLOSED_IN_DESIGN |
| A-R4-02 | Análisis del código real: el `Map` `_mtrolPreparedDharmaSpends` está indexado por `actionKey`; `_onPrepareDharma` borra al inicio y escribe sin comprobar al resolver; los handlers limpian la clave entera; en `_executeCompetenciaRoll` la lectura ocurre después de `await` con efectos. Frontera propuesta: clave con dueño `${actionKey}#${intentId}`, generación por clave, sin borrado ajeno, limpieza selectiva y `_assertDharmaIntent` como primera sentencia del handler. Se listan los archivos y se pide autorización de alcance (DEC-R2.4-SCOPE) | T31k, T31l, T31m, T31n | CLOSED_IN_DESIGN (sujeto a DEC-R2.4-SCOPE) |
| A-R4-03 | Caso 1 (cambio ya observado: absorbida → normal) y caso 2 (detectado al activar: cancelada → absorbida → normal), con estados previos, transiciones y efectos; T31b-1/2 = D3a/D3b | T31b-1, T31b-2, D3a, D3b | CLOSED_IN_DESIGN |
| A-R4-04 | Planilla de evidencia: usuario, actor (`id`/`uuid`), OWNER, `intentId` y `state` antes/durante/después; preparación propia eliminada y ajena conservada; oráculo de cero efectos; A→B→A registrado; PASS/FAIL/BLOCKED por caso | D3d, D3e, D3f | CLOSED_IN_DESIGN |

## Dictamen explícito pedido
1. **A-R4-02, punto de control.** ¿`_assertDharmaIntent` como primera sentencia de `_onRollAtributo`/`_executeCompetenciaRoll` cuenta como «revalidación inmediatamente antes del handler efectivo»? ¿O pedís que también vaya junto a la lectura del gasto (l. 2348)?
2. **A-R4-02, generación por clave.** La generación por clave cambia también la ruta nativa de la hoja: una resolución tardía de un doble clic ya no pisa la preparación. ¿Lo aceptás como corrección incluida, o preferís dejar la ruta nativa idéntica y aplicar la generación solo a las claves con intento?
3. **A-R4-01, `invalidatedIntents`.** Crece sin límite mientras vive el controlador, aunque son ids cortos y la cantidad está limitada por gestos humanos. ¿Lo aceptás así, o pedís un límite (que no podría volver a admitir un id invalidado)?

## Entrega esperada
- Veredicto por hallazgo y por fase, con el SHA auditado.
- `PREVENTIVE_QA_PASS` o `CHANGES_REQUIRED`.
- Sin merges ni implementación de las Fases 2–4 hasta el GO humano (D-11).
