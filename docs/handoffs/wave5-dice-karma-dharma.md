# Handoff — DICE-KARMA-DHARMA-01

```
TASK: DICE-KARMA-DHARMA-01
REVISION: R1
BASE_SHA: 9319b00 (develop, mismo contenido que v1.4.10)
CODE_SHA: b698fb40c965b9046d77a6a4010770c47e110710 (después, sólo este documento)
HEAD_SHA: HEAD del PR
STATUS: DICE-KARMA-DHARMA-01_READY_FOR_QA
DELTA:
- RED 3cfadaf → GREEN d0bfffe: parche `dados.patch` de Codex, código sin cambios y sin conflictos
  - scripts/rolls/dice-engine.js: la pifia deja de cortar la evaluación; protección de Dharma en toda la cadena del dado
  - scripts/ui/chat-roll-card-renderer.js: texto de la pifia anulada dentro de una cadena
- b698fb4: pruebas agregadas por MASTER (sin código de juego) y retirada de una línea vacía al final de un test
  - tests/helpers/opposition-response-fixture.mjs: el doble de Roll admite varios dados en una tirada
CONTRACTS:
- Sin cambios en permisos, persistencia, recibos ni recovery; tampoco en el azar, fórmulas o multiplicadores
- Reemplaza la regla de docs/briefs/wave1-core01-critical-delay.md «una pifia en cualquier eslabón anula la tirada» sólo para el dado protegido (DEC-03, Dirección)
RISKS:
- Una tirada con pifia y críticos ahora dura más: 2 s por dado extra, igual que una cadena normal
- Foundry real sin ejecutar
NEXT:
- QA independiente de Codex sobre el HEAD; después, autorización de Juan para integrar
BLOCKERS:
- NONE
```

## Criterios de aceptación
| # | Prueba |
| --- | --- |
| 1 | `dice-multiple-karma`: tres pifias, tres Karma; `dharma-roll-integration`: 3d10 → 2,2,2 |
| 2 | `dharma-roll-integration`: una pifia previa no pierde los críticos posteriores (2,1); `dice-multiple-karma`: pifia protegida directa y crítico sin proteger |
| 3 | `dice-multiple-karma`: 1,1,2 exacto; una cadena fallida no cancela la siguiente; pifia inicial y dos cadenas posteriores |
| 4, 5 | `dice-multiple-karma`: 1→1→2 sin protección; protegido 1→2 |
| 6, 7, 8 | `dice-multiple-karma`: protección completa en 2d10+1d12; sin contagio a otro d10 ni d12 |
| 9 | `dharma-roll-integration`; `destiny-reveal` (una sola carta animada) |
| 10 | `forge-e1-damage-authority`, escenario «pifia con cadenas»: pérdida de autoridad en cada escritura, en cinco momentos; sin efectos, dados, cartas ni mensajes repetidos |

## Puntos para QA
- Pifia antes, entre o después de los críticos: buscar pérdidas de recursos.
- Consumidores del motor: `mtrol-rolls.js`, `action-damage-engine.js`, `initiative-engine.js`. Con pifia el total es 0 aunque `totalExtra` o `dharmaBonus` no lo sean.
- Con pifia global, la tarjeta puede mostrar el dado protegido con su resultado final y total 0. Es lo esperado por DEC-03.
