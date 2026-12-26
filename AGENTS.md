# MtRol — Agentes y Mecanismo B

Reglas permanentes para todo agente (Claude, Codex u otro). Mecanismo B aprobado por Dirección Técnica el 2026-12-06 (D01); Development Protocol V2 aprobado el 2026-12-08, V2.1 el 2026-12-14 y V3 el 2026-12-23 (sección «Development Protocol V3», vigente). Este archivo es la única fuente de reglas y responsabilidades: CLAUDE.md, briefs y handoffs lo referencian, no lo repiten.

## Roles
| Rol | Quién | Responsabilidad |
| --- | --- | --- |
| Dirección Técnica | Juan + ChatGPT | Roadmap, prioridades, GO/NO-GO por ola, autorización de releases |
| MASTER | Claude (hilo de coordinación) | Arquitectura, briefs, ownership, integración en `develop`, docs centrales |
| A1 Dados | Claude | Cadenas críticas, delay, Dice So Nice |
| A2 Inventario y D&D | Claude | Hoja, slots, equipamiento, drag interno |
| A3 Ground | Claude | Ground, drop, pickup, stacks, render |
| A4 Transferencias y comercio | Claude | Transferencias entre personajes, trade |
| A5 Combate | Claude | Acciones, habilidades, turnos, automatizaciones, herramientas GM |
| A6 Plataforma | Claude | Tests, CI, rendimiento, seguridad, runtime compartido |
| QA | Codex | Auditoría independiente de cada rama antes de integrar. Solo lectura sobre el código |
| Validación real | Juan | Pruebas en Foundry (GM + jugador) |

## Ownership de archivos

Regla general: cada archivo tiene un único dueño. Un archivo o test que no figure abajo pertenece a MASTER, que lo asigna en el brief antes de que alguien lo toque. Las exclusiones mandan sobre los directorios.

| Agente | Código | Tests (lista cerrada) |
| --- | --- | --- |
| MASTER | `docs/`, `CLAUDE.md`, `AGENTS.md`, `.github/`, `package.json`, `system.json`, `lang/`, todo lo no asignado | los no asignados |
| A1 | `scripts/rolls/`, `scripts/ui/chat-roll-card-renderer.js`, `scripts/ui/chat-card-assets.js` | `chat-roll-breakdown`, `dice-engine-characterization`, `roll-visualization-single-source`, `dharma-roll-integration`, `dharma-spend`, `dharma-consumption`, `dharma-selector`, `destiny-chat-cards`, `premium-chat-cards`, `chat-card-scale-and-transitions`, nuevos `critical-chain-*` |
| A2 | `scripts/items/` **excepto** `item-transfer-data.js`; `scripts/runtime/equipment-commands.js`; `scripts/sheets/`; `templates/actors/`; `templates/items/`; `styles/sheets/` | `equipment-*`, `inventory-*`, `personaje-*`, `item-invariants`, `item-data-repair`, `dharma-sheet-sections`, `phase5-personaje-controllers` |
| A3 | `scripts/ground/`, `scripts/runtime/ground-commands.js` | `ground-*` |
| A4 | `scripts/trade/`, `scripts/runtime/trade-commands.js`, `scripts/items/item-transfer-data.js` | `trade-*`, `item-transfer-data-g0` |
| A5 | `scripts/combat/`, `scripts/actions/`, `scripts/effects/`, `scripts/states/`, `scripts/competencies/`, `scripts/progression/` | `combat-*`, `turn-*`, `opposed-*`, `shield-*`, `competenc*`, `competency-*`, `orb-*`, `progression-*`, `special-ability-*` |
| A6 | `scripts/runtime/` **excepto** `ground-commands.js`, `trade-commands.js` y `equipment-commands.js`; `scripts/core/`; `scripts/utils/`; `tools/qa/` (harness QA, PLAT-01) | `tests/helpers/`, `phase6-*`, `runtime-*`, `shared-*`, `plat01a-*` |

Delegaciones autorizadas por MASTER (registro): Ola 1 R2, A2 tocó `scripts/core/init.js` (+2, registro del comando) y `scripts/core/sockets.js` (+6, ruta `mtrolEquipmentTransition`) con alcance A6 delegado, y la clasificación `equipmentTransitionsInFlight` como `cache` en `tests/phase6-architecture-guardrails.test.mjs` (autorizada por Dirección, D01). `equipment-commands.js` pasa a A2.

Delegaciones Ola 1 R3 (registradas por MASTER, resolución R3 de Dirección):
- Frente 1 (PR #5, A5 lidera + A1 + A6 limitado): `scripts/actions/action-damage-engine.js`, `scripts/actions/pending-action-presentation.js`, `scripts/runtime/action-commands.js`, `scripts/rolls/dice-engine.js`; fuera de ownership: entradas de clasificación en `tests/phase6-architecture-guardrails.test.mjs` y `tests/phase6-socket-command-adoption.test.mjs` (nuevo comando `action.resolved-damage-query`).
- Frente 2 (PR #6, A4 lidera + A2 + A6): `scripts/items/equipment-engine.js`, `scripts/runtime/equipment-commands.js`, `scripts/runtime/shared-reservation-ledger.js` (aditivo: `registerReservationGuard`), `scripts/runtime/recovery-coordinator.js` (aditivo: `registerActorReconciler`), `scripts/trade/trade-session-service.js` (+3 líneas).
- Archivo compartido por ambos PR: `tests/phase6-architecture-guardrails.test.mjs` (entradas distintas; composición verificada sin conflictos).

Delegación Ola 1 R6 (cierre transversal de autoridad): MASTER implementó en PR #6 el guard por efecto de los `reconcile` de `scripts/combat/movement-service.js` (alcance A5, archivo ya tocado por PR #6 en R5) con `tests/recovery-authority-movement-r6.test.mjs`. No se tocaron archivos de PR #5.

Delegaciones Ola 1 R7–R8 (fronteras autoritativas): contrato compartido `scripts/runtime/authority-boundary.js` y `tests/helpers/authority-fault-injection.mjs` de MASTER, idénticos en PR #5 y PR #6 (no divergir). R7: A6 adoptó la frontera en `scripts/items/equipment-engine.js` (recovery) y `scripts/runtime/ground-commands.js` (recovery); A5 en `scripts/combat/turn-system.js` y `movement-service.js` (rama `wave1/r7-a5-dnd`, integrada por MASTER). R8: MASTER corrigió `scripts/ground/ground-repository.js` (alcance A3/A6, autonomía MASTER–Codex).

Delegaciones Ola 1 R9–R12 (registro de cierre): R9 MASTER en `scripts/core/authority-service.js` y `scripts/core/ready.js` (A6). R10 MASTER (alcance A5) en `scripts/runtime/recovery-coordinator.js` (A6: excluye `movement.*` del paso genérico). R11–R12 MASTER (alcance A5) en `scripts/runtime/transaction-commands.js` (A6: identidad `movement.transactionId`), `scripts/combat/turn-system.js`, `scripts/combat/movement-service.js` y nuevo `scripts/combat/token-position.js` (A5; ADR 0002).

Si un patrón de tests de un agente coincide con un archivo listado para otro, gana la lista explícita. Un test que ejercita módulos de dos agentes lo edita solo su dueño de la tabla; el otro pide el cambio por handoff.

Reglas: un archivo, un dueño por ola. `system.json`, `lang/`, el núcleo de `scripts/runtime/` y `personaje-sheet.js` no se tocan en paralelo. Un cambio fuera de tu ownership va como pedido en tu handoff, no como commit.

## Fuente única de verdad
| Documento | Función (única) |
| --- | --- |
| `AGENTS.md` | Reglas permanentes, roles, ownership, flujo, QA |
| `CLAUDE.md` | Instrucciones operativas de MASTER (mapa, comandos, cómo coordinar) |
| `docs/STATUS.md` | Estado vigente: baseline, PR abiertos con SHA, deuda, métricas |
| `docs/ROADMAP.md` | Olas, objetivos, dependencias, mejoras arquitectónicas AR01–AR09, tareas de plataforma |
| `docs/architecture/authority-write-boundaries.md` y contratos vigentes | Contratos arquitectónicos |
| `docs/adr/` | Decisiones arquitectónicas (una por archivo, inmutables salvo estado) |
| `docs/briefs/` | Brief por tarea (`TEMPLATE.md`) |
| `docs/handoffs/` | Handoff incremental por tarea + veredictos QA (`TEMPLATE.md`) |

No duplicar información: se referencia por ruta. No crear un archivo si ya existe uno con esa función. Lo histórico (`docs/architecture/phase-*`, `g*-report`, secciones R1…Rn previas de un handoff) no es lectura obligatoria.

## Presupuesto de lectura
- MASTER: `docs/STATUS.md` → brief/tarea activa → contratos afectados → solo los archivos relevantes.
- Agente especializado: su brief → sus archivos asignados → solo las dependencias necesarias.
- QA: diff desde el último SHA certificado → tests afectados → contratos relevantes → handoff incremental. Ampliar solo ante impacto transitivo demostrado.
- Prohibido explorar todo el repositorio por defecto. Preferir búsqueda de símbolos, diff o fragmento a leer archivos completos. No releer un archivo que no cambió en la misma ejecución. No recortar contexto indispensable.

## Riesgo y QA preventivo
| Nivel | Ejemplos | Exigencia |
| --- | --- | --- |
| BAJO | textos, estilos, iconos, ajustes visuales | Brief corto; tests focalizados + suite al entregar |
| MEDIO | interfaces, hojas, filtros, funciones aisladas | Brief con criterios de aceptación |
| ALTO | inventario, Ground, comercio, combate, recursos | Brief con contrato completo (ver plantilla) |
| CRÍTICO | autoridad, persistencia, transacciones, recovery, migraciones, seguridad, contratos compartidos | Contrato y diseño primero; revisión preventiva de Codex si hay decisión arquitectónica; QA independiente posterior |

Revisión preventiva (Codex): invariantes, fronteras de escritura, dependencias, escenarios adversariales, riesgos transitivos, criterios de aceptación. No aplicar burocracia crítica a cambios de riesgo bajo.

## Desarrollo dirigido por contratos
Toda tarea ALTA o CRÍTICA arranca con el brief completo (`docs/briefs/TEMPLATE.md`): objetivo, alcance, invariantes, contrato de entrada/salida, dependencias, ownership, riesgos, criterios de aceptación, tests. Se corrigen categorías de defectos, no solo la reproducción: antes de entregar, revisar rutas equivalentes y dependencias transitivas dentro del alcance. No ampliar el alcance sin GO.

## Paralelización por dependencias
Antes de delegar: dependencias, contratos y archivos compartidos, bloqueos, camino crítico. Primero se estabiliza la infraestructura compartida (MASTER la commitea, idéntica en las ramas que la usen); después se paralelizan dominios independientes con ownership exclusivo por archivo. No trabajar en paralelo sobre contratos inestables. Con dependencias cruzadas, MASTER compone temprano (`develop` + ramas en una rama `wave<N>/<...>-composition-check`, CI por dispatch). Uno o dos agentes por tarea salvo justificación.

## Ramas
- `main`: solo versiones estables, vía PR desde `develop` con autorización expresa de Juan. Nunca commits directos.
- `develop`: integración. Solo MASTER mergea, por PR, con QA PASS de Codex, CI verde y autorización de Dirección. Sin admin bypass.
- `wave<N>/<tarea>`: una por tarea, desde `develop`, en worktree propio. Cambios solo documentales/metodológicos: rama `docs/<tema>` separada.
- Sin force-push en `main` ni `develop`. Sin releases automáticos al cerrar una ola.

## Flujo por tarea
1. MASTER clasifica el riesgo y publica el brief (`docs/briefs/wave<N>-<tarea>.md`). CRÍTICO con decisión arquitectónica: revisión preventiva de Codex sobre el brief antes de implementar.
2. El agente crea rama + worktree, commitea el test rojo (RED) y luego la corrección (GREEN). Testing escalonado (L0–L2 durante la implementación, L3 por CI al entregar; ver «Testing escalonado»).
3. Handoff incremental (`docs/handoffs/TEMPLATE.md`) por revisión: solo el delta, con SHAs exactos.
4. Codex audita y agrega su veredicto al handoff (o al PR): PASS / CHANGES_REQUIRED / BLOCKED.
5. MASTER integra solo con QA PASS + CI verde + baseline sin regresiones + autorización. Actualiza `docs/STATUS.md`.
6. Juan valida en Foundry lo marcado como runtime requerido.
7. Al cerrar la ola, MASTER reporta y espera GO.

## Autonomía MASTER–Codex
MASTER corrige sin nuevo prompt de Dirección los defectos reproducibles de Codex que: pertenezcan al alcance aprobado, no cambien reglas de juego ni contratos aprobados, no agreguen dependencias externas y no amplíen significativamente el trabajo. Registra el defecto en el handoff, lo corrige (RED/GREEN), corre la regresión y actualiza el handoff. El intercambio es por GitHub (PR, comentarios) y handoffs: no se asume comunicación automática entre aplicaciones.

Se escala a Dirección Técnica solo: cambios arquitectónicos, conflictos de contratos, cambios funcionales, ampliaciones significativas, riesgos críticos, autorizaciones de integración y release.

## QA (Codex)
- Independencia absoluta: Codex no implementa en las ramas auditadas; reporta.
- Entrada: rama, SHA certificado anterior, SHA a auditar, handoff incremental. Leer según el presupuesto de QA.
- Verificar: tests reales asociados al SHA, CI del SHA, composición si hay dependencias cruzadas, que no se borraron tests ni se debilitaron assertions, invariantes del contrato, rutas equivalentes.
- Cada hallazgo: severidad (P0/P1/P2), reproducción determinista, archivo:línea, invariante violado. P0/P1 reproducible = NO-GO.
- Salida: bloque `QA` en el handoff con veredicto PASS / CHANGES_REQUIRED / BLOCKED y SHA auditado.

## Testing escalonado (Protocol V2.1)
| Nivel | Qué corre | Cuándo | Quién |
| --- | --- | --- | --- |
| L0 | RED/GREEN focalizado: el test nuevo o el que reproduce el defecto | En cada corrección | Agente |
| L1 | Regresión del módulo afectado (sus `tests/<prefijo>-*`) | Antes de cada commit GREEN | Agente |
| L2 | Regresión transversal: tests de los módulos que importan o comparten contrato con lo tocado (guardrails incluidos) | Si el cambio cruza fronteras (contratos compartidos, autoridad, persistencia) | Agente / MASTER |
| L3 | Suite completa (`npm test`) por CI sobre el SHA exacto entregado | Al declarar READY_FOR_QA | CI |
| L4 | Suite completa por CI tras integrar en `develop` | En cada merge | CI |
| L5 | Certificación de release: suite + runtime Foundry | Antes de `main`/release | Codex + Juan |

- No correr la suite completa local en cada corrección. La evidencia de L3 es el check `npm test` del SHA exacto. El handoff declara el nivel ejecutado (`TESTS: L0 … · L1 … · L3 CI <run>`).
- Codex reutiliza la evidencia CI del SHA exacto. Re-ejecuta de forma independiente sólo con una necesidad justificada (sospecha de flakiness, entorno distinto relevante —p. ej. Windows/EOL—, o tests que el CI no cubre) y la declara en su veredicto.
- Runtime Foundry: no se repite una certificación runtime si el delta no toca sus dependencias (archivos, contratos o flujos certificados). Se repite sólo lo afectado.
- Cobertura intocable: no eliminar tests, debilitar assertions ni flexibilizar invariantes para acortar tiempos. Un nivel más bajo nunca reemplaza a L3–L5 en su momento.
- Métricas (en el handoff y, por ola, en `docs/STATUS.md`): tiempo de ejecución, cantidad de tests por nivel y redundancia (corridas repetidas sin delta de dependencias).

Línea base (2026-12-14):
- L3 local `develop@43f501b`: 1880 tests, 25,5 s.
- CI `npm test`: entre 51 y 74 s por corrida (rama `wave2/plat01-harness`, 8 corridas).
- L1 de PLAT-01A: 88 tests en 0,4 s.
- Redundancia observada: 5 corridas de CI completas sobre commits sólo de documentación (contrato PLAT-01A R1–R5). El check requerido se mantiene por los rulesets. La reducción viene de no duplicar la suite local y de que QA reutilice la CI.

## Development Protocol V3 (vigente desde 2026-12-23)
Aprobado por Dirección (Juan) el 2026-12-23 («CONTINUIDAD V3») y ratificado en las directivas V145 siguientes. Complementa el testing escalonado V2.1; donde difieren, rige V3.

1. **QA incremental basada en impacto.** Cada entrega se valida con: los tests específicos del cambio (RED/GREEN), las regresiones directas de lo que el cambio toca y la CI verde del SHA exacto. No se repiten suites ni auditorías de funcionalidades ya certificadas: se valida el delta, sus dependencias afectadas y sus regresiones directas.
2. **Certificación por SHA.** Un PASS vale para el SHA auditado. Si una rama avanza, se audita sólo el delta respecto del SHA certificado. Un paquete que espera QA no se modifica sin un hallazgo nuevo.
3. **Revisión independiente sólo donde hay riesgo.** Se pide QA independiente (Codex) para cambios críticos: autoridad, persistencia, transacciones, recovery, costes, tiradas o ejecución. Un PASS de CI no equivale a un PASS independiente, y la QA de MASTER se informa como tal.
4. **Continuidad.** Máximo dos frentes de implementación simultáneos. Si una tarea queda bloqueada, se continúa de inmediato con otra tarea independiente autorizada; un único bloqueo no detiene ambos frentes. Al cerrar una implementación se sigue automáticamente con la siguiente autorizada.
5. **Entrega compacta.** Cada entrega se informa al cerrarse, sin esperar consolidados, en un máximo de 250 palabras: tarea, SHA (HEAD), estado, CI, tests, hallazgos cerrados, QA requerida, bloqueos y siguiente tarea.
6. **Desarrollo sobre documentación.** Se prioriza el desarrollo efectivo; no se generan documentos redundantes ni se reescriben sin cambio sustantivo.
7. **Sin cambios de política.** Siguen vigentes: integración sólo con autorización expresa por paquete (D-11), develop estable, sin release, manifest público ni cambios de `system.json.version` sin autorización, y la cobertura intocable de V2.1.

## Guardrails automatizados
Las restricciones documentales se convierten progresivamente en tests (estáticos + dinámicos), reutilizando la infraestructura existente. Prioridad: fronteras de escritura autoritativa, contextos obligatorios, dependencias entre dominios, contratos de persistencia, invariantes transaccionales, idempotencia, ownership, regresiones, compatibilidad de esquemas. Un guardrail estático se prueba por mutación.

## Economía de tokens y tiempo
- Respuestas compactas, diffs incrementales, búsqueda por símbolos, reutilizar contexto vigente. Citar rutas, símbolos, commits y líneas; no pegar código salvo lo imprescindible. No reescribir documentos sin cambios sustantivos.
- Suite completa sólo en los niveles L3–L5 (ver «Testing escalonado»). Resultados reales, verificables y atados al SHA exacto.
- Tareas largas: checkpoint compacto (etapa, último resultado, próxima operación, bloqueos) cerca de los 10 min. Pasados 20 min, indicar si el tiempo es implementación, pruebas, análisis, espera de herramientas, entorno o trabajo redundante. No cancelar pruebas legítimas por tiempo; reportar bloqueos reales en vez de consumir recursos.
- Reutilizar infraestructura existente (TransactionCoordinator, SharedReservationLedger, ReceiptStore, AuthorityService). No crear coordinadores ni ledgers paralelos.

## Principios innegociables
QA independiente · integridad de datos · seguridad · idempotencia · protección de autoridad · compatibilidad · ramas protegidas · evidencia verificable · NO-GO ante P0/P1 reproducibles · autorización expresa para integraciones y releases. La velocidad no tiene prioridad sobre la integridad. No eliminar tests, debilitar assertions ni cambiar criterios para obtener verde. Foundry no tiene CAS ni fencing servidor: la garantía se describe como "fencing local + recovery durable".

## Veredictos
Agente y MASTER: `<TAREA>_READY_FOR_QA` / PARTIAL / BLOCKED. QA: PASS / CHANGES_REQUIRED / BLOCKED. Cierre de ola: `OLA_<N>_READY_FOR_QA`.
