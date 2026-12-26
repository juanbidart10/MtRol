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
G3B.1 (drop destructivo Q=1) está implementado en `main` dentro del commit de release v1.4.3 (`49fc8a9`): `scripts/runtime/ground-commands.js` (+593 líneas) y 23 tests `G3B.1*` en `tests/ground-drop-canary-g3a.test.mjs`. En el árbol versionado no hay reporte G3B.1 ni validación runtime registrada; en GitHub no hay otras ramas ni forks. Fuera del repo existe un reporte runtime local histórico con FAIL sobre v1.4.2 (informado por Codex).

## Runtime Foundry requerido
- [ ] Ninguno para Ola 0.

## QA Codex (QA-00)
Veredicto: OLA_0_QA_PARTIAL, sin hallazgos P0 (resolución de Dirección Técnica, 2026-12-06).
- PR #1 `06b3dc5`: PASS. Integrado en `develop` (`d313bae`).
- PR #2 `f574e8a`: PASS. Integrado en `develop` (`474f135`). CI efectivo en `develop`: run 47684342479, `npm test` success.
- PR #3: CHANGES_REQUIRED (ownership A2/A4 y A1/A5, STATUS de concurrencia, CRLF, alcance de la afirmación G3B.1, reporte runtime local, resultado QA).
- Concurrencia: Codex no reprodujo el fallo histórico observado por MASTER.
- Tabla de dados CORE-01 certificada por Codex.

## Incremento para QA final (PR #3, ronda 2)
Solo documentación; sin cambios en tests ni código productivo. `develop` mergeado en `wave0/docs` para quedar al día.
| Hallazgo | Resolución | Archivo |
| --- | --- | --- |
| `item-transfer-data.js` en A2 | Excluido de A2, asignado a A4 junto con `item-transfer-data-g0` | `AGENTS.md` |
| Solapamiento tests A1/A5 | Listas cerradas por archivo; la lista explícita gana sobre patrones | `AGENTS.md` |
| Ownership ambiguo | Un dueño por archivo; lo no listado es de MASTER hasta asignarse; exclusiones explícitas en `scripts/items/` y `scripts/runtime/` | `AGENTS.md` |
| STATUS de concurrencia | Observado por MASTER y en el primer CI, no reproducido por Codex | `docs/STATUS.md` |
| Falsos fallos UI por CRLF | Documentado + EOL-01 | `docs/STATUS.md` |
| Afirmación G3B.1 | Limitada al árbol versionado; reporte local histórico FAIL sobre v1.4.2 registrado | `docs/STATUS.md`, este handoff |
| Deuda | PERF-01 (Ola 5), EOL-01 (estrategia independiente), ASSET-01, VER-01 | `docs/STATUS.md`, `docs/ROADMAP.md` |
| Tabla de dados | Tabla certificada en el brief | `docs/briefs/wave1-core01-critical-delay.md` |
| Ola 2 | Certificación de G3B.1, sin reimplementar | `docs/ROADMAP.md` |
| Protección | Handoff paso a paso, check real `npm test`, 0 aprobaciones, bypass admin | `docs/governance/branch-protection.md` |

Verificar: que `AGENTS.md` no deje ningún archivo con dos dueños; que ningún test ni código productivo cambió en la ronda 2 (`git diff 7c7e32f..HEAD -- scripts tests` solo debe mostrar lo que vino de `develop`).

## QA Codex (ronda 2)
Veredicto: **OLA_0_QA_PASS** (Codex, 2026-12-06).

## Cierre
- PR #3 `c966e3e` integrado en `develop` → `7c88237`. CI efectivo `npm test` success.
- `main` intacta en `49fc8a9`.
- Protección activa: rulesets 28884035 y 28884390.
- Estado: **OLA_0_CLOSED**.
