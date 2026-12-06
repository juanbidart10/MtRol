# Handoff — Ola 0 para QA Codex

MASTER: Claude · Base: `develop@49fc8a9` (= `main` v1.4.3) · Fecha: 2026-12-06

## Resultado
Veredicto MASTER: OLA_0_READY_FOR_QA. Protección de ramas preparada pero no aplicada (requiere acción de Juan).

## PRs a auditar (orden de integración)
| PR | Rama | Alcance |
| --- | --- | --- |
| #1 | `wave0/baseline` | 3 tests: versión 1.4.3 x2, timing de concurrencia de movimiento |
| #2 | `wave0/ci` | `.github/workflows/ci.yml` |
| #3 | `wave0/docs` | CLAUDE.md, AGENTS.md, docs/ROADMAP.md, docs/STATUS.md, governance, plantilla, briefs Ola 1, este handoff |

## Qué verificar
1. #1 no debilita assertions: comparar diff de `tests/phase6-profiling-stress.test.mjs`. Ambas assertions (`peakActive >= 20`, `distinct.totalMs < same.totalMs`) siguen iguales; solo cambia el costo de apply (1/3 ms → 10/10 ms).
2. Diagnóstico D2: reproducir que el test original falla también en `7aab12b` y `73c1962` (no regresión de v1.4.3) y que el costo distinct crece superlinealmente con N (probar N=50/100/200).
3. `npm test` en checkout completo (no sparse sin `assets/`): esperado 1638 / 1637 / 0 / 1.
4. Skip único justificado: `tests/shield-defense.test.mjs:1387`.
5. CI: el workflow no tiene permisos de escritura, ni secrets, ni pasos de release.
6. Docs: ownership de `AGENTS.md` sin solapamientos; STATUS refleja el hallazgo G3B.1.

## Hallazgo relevante para Ola 2
G3B.1 (drop destructivo Q=1) está implementado en `main` dentro del commit de release v1.4.3 (`49fc8a9`): `scripts/runtime/ground-commands.js` (+593 líneas) y 23 tests `G3B.1*` en `tests/ground-drop-canary-g3a.test.mjs`. No hay reporte en `docs/architecture/` ni validación runtime registrada. No se encontraron otras ramas, forks ni commits huérfanos.

## Runtime Foundry requerido
- [ ] Ninguno para Ola 0.

## QA Codex
Veredicto: 
Hallazgos:
