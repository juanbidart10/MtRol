# MtRol — Estado

Actualizado: 2026-12-28 (v1.4.6 PUBLICADA) · Rama de integración: `develop` · Última estable: v1.4.6 (`main` ab00750, tag `v1.4.6`)

## Baseline de tests
| Fecha | Ref | Tests | Pass | Fail | Skip |
| --- | --- | --- | --- | --- | --- |
| 2026-12-06 | `main` 49fc8a9 | 1638 | 1634 | 3 | 1 |
| 2026-12-06 | `wave0/baseline` 06b3dc5 (QA PASS Codex) | 1638 | 1637 | 0 | 1 |
| 2026-12-06 | `develop` 474f135 (PR #1 + #2 integrados) | 1638 | 1637 | 0 | 1 |
| 2026-12-06 | `develop` 7c88237 (PR #3 integrado, **baseline definitiva Ola 0**, CI `npm test` success) | 1638 | 1637 | 0 | 1 |
| 2026-12-09 | composición certificada `fce9f8f` (QA Gate 1 + R12_RUNTIME_PASS) | 1880 | 1879 | 0 | 1 |
| 2026-12-09 | `develop` 196159e (PR #5 + #6 + #7 integrados, **baseline Ola 1**; árbol funcional idéntico a `fce9f8f`, sólo difieren docs de PR #7) | 1880 | 1879 | 0 | 1 |
| 2026-12-14 | `develop` d325e25 (PR #9 PLAT-01A integrado; CI 49225218026 success; +94 tests `plat01a-*`) | 1974 | 1973 | 0 | 1 |
| 2026-12-26 | `develop` cb18f5a (candidato 1.4.5 c8c924b + PR #12 harness PLAT-01B; CI `npm test` success) | 3413 | 3412 | 0 | 1 |

| 2026-12-26 | `develop` 9576d8c (**candidato final v1.4.5**, = árbol de `main` 578c26e; CI `npm test` success) | 3476 | 3475 | 0 | 1 |
| 2026-12-28 | `develop` b6f2d9a (base de v1.4.6; CI `npm test` success) | 3529 | 3528 | 0 | 1 |

Skip justificado: `shield-defense.test.mjs:1387` "Owner contra Owner" requiere dos sesiones Foundry reales (replicación de documentos y SocketInterface). Se cubre en validación runtime, no en node.

## v1.4.6 — PUBLICADA (2026-12-28)
- Release: https://github.com/juanbidart10/MtRol/releases/tag/v1.4.6 (Latest). Tag anotado `v1.4.6` sobre `main` ab00750 (merge de develop 9dfac03, PR #79). Assets: `mtrol.zip` 291.763.949 bytes, SHA-256 `d5fdcb05eee154ccb1031f13c6dbdec67c781b170bef616bfb1e61becf2eaa44`, 665 archivos; `system.json` 1.4.6.
- Foundry 14.365 con el ZIP: actualización desde 1.4.5 sin cambios de datos; ficha, libro del Diario, HUD, comercio, los cinco botones de Supervisión y combate PASS. Instalación desde la URL pública + smoke PASS. NOT RUN: mundo nuevo desde cero, tema claro.
- Sin investigar: en la consola del GM salió dos veces un aviso sobre la reserva de «Prepararse» (tiradas correctas, código igual al de 1.4.5).
- Contenido sobre 1.4.5: #74 HUD-SIZE-01, #75 JOURNAL-01, #76 SHEET-01, #77 UI-UNIFICATION-01. Sin cambios en `scripts/runtime`, `scripts/combat`, `scripts/rolls`, `scripts/ground` ni `template.json`; en `scripts/trade` sólo el modelo de vista.
- Publicación pedida por Dirección el 2026-12-28 **sin revisión independiente de Codex**. No declarar PASS de Codex sobre esta versión.
- Notas: `docs/release/notas-1.4.6.md`.

## v1.4.5 — PUBLICADA (2026-12-26)
- Release: https://github.com/juanbidart10/MtRol/releases/tag/v1.4.5 (Latest). Tag anotado `v1.4.5` sobre `main` 578c26e (merge de develop 9576d8c, PR #72). Assets: `mtrol.zip` 289.523.545 bytes, SHA-256 `abd23caaf1c22bf3e88f96568958aebe75c49216b7f2f6482c711cfd348af3be`, 554 archivos; `system.json` 1.4.5.
- Integrado en el cierre: #65–#69, #64 (squash 564815a), #70 TRADE-OPEN-RACE-01 (e41ac64), #71 TURN-EXPIRED-01 (9576d8c).
- Certificación: Foundry 14.365 con el ZIP (instalación limpia, actualización desde 1.4.3, 5 perfiles, retests de comercio y turnos) PASS; dictamen final independiente de Codex PASS sin hallazgos sobre 9576d8c y el ZIP. Verificación pública: manifest 1.4.5, download 200, SHA-256 descargado igual al certificado, instalación desde la URL pública + smoke PASS.
- Rollback preparado (no usado): release a pre-release, `git revert -m 1` del merge en main, restaurar backups de mundos.
- Limitaciones: `docs/release/notas-1.4.5.md` §14.

## v1.4.5 — historial del candidato (2026-12-26)
- Congelamiento de funcionalidades (V145-RELEASE-CLOSURE-01). Código de juego del candidato: develop `c8c924b` (CI verde). `cb18f5a` agrega sólo el harness PLAT-01B (`tools/qa`, tests, docs), fuera del paquete.
- Integrado desde `32e657d` (revisión de Claude, no PASS de Codex; auditoría final de Codex pendiente): #57/#29 HUD F2, #51 LANZAR DAÑO tras recarga, #52 arrastrar habilidad, #55 turno al ver otro combate, #41 Trade R7, #59 clic en ranuras, #60 test D02, #39 HUD F3 + Dharma, #58 Dharma de la hoja al redibujar, #45 comercios en revisión (GM), #61 E2b uso desde la ficha, #62 V2 usos en el HUD, #63 modalidades en combate.
- PLAT-01B R12: Gate 1 PASS y Gate 2 PASS de Codex (PR #12, comentario 8086771155; harness `41a3597`, deploy `32e657d`). Integrado en `cb18f5a`. Pendiente: regresión corta de movimiento sobre el candidato (cambió `turn-system.js`).
- Foundry real (instancia aislada): HUD #39 5/5 (06aef4b + Escape 9/9 en 936c241); Forja #61–#63 9/9 en `b854f30` (= árbol de `c8c924b`); Trade U2–U6 PASS en bf764a5 (dos corridas); U1 con desvío aceptable, no PASS pleno: reconfirmar un comercio retenido se rechaza (saldos y reservas correctos) pero guarda la hora del intento (U1(c), aceptado por Dirección como excepción documentada el 2026-12-26, ver TRADE-U1C); U4 pasa por el criterio de Dirección; GM-REC-01/02 PASS en c3db0c7.
- Cierre autónomo autorizado por Dirección (V145-FINAL-AUTONOMOUS-RELEASE, 2026-12-26). Integrados en develop: #65 `90fda33`, #66 `0ecddc4`, #67 R3 `9d2deb3` (Codex PASS R3), #68 `4f2048f`, #69 `813f09e`. Dos combates activos: sólo se corrige la defensa trabada (#69); enfriamiento y contraataque quedan como limitación (decisión de Dirección). P2 previos documentados sin corregir: inicio de acción del Orbe con slot inválido (cliente alterado), OPP-CANCEL-P2.
- Versión: el PR #64 lleva `system.json` a 1.4.5 (GO de Dirección del 2026-12-26; `manifest` y `download` sin cambios). Versión pública vigente: 1.4.3 (`main` 49fc8a9) hasta que se publique. Base funcional: `c8c924b`; SHA de distribución pendiente (commit del que salga el ZIP). Publicar necesita GO aparte. Notas: `docs/release/notas-1.4.5.md`.

## Ola 2 — PLAT-01A integrado (2026-12-14)
- Harness de preflight y control del entorno QA (`tools/qa/plat01a.mjs`; uso en `docs/runtime/plat01a-usage.md`). Contrato R5 `ee8a6a1` (PREVENTIVE_QA_PASS).
- Implementación: R1 `9ab6f0c` → R5 `57e0452`. QA de Codex: Gate 1 PASS; Gate 2 Windows PASS (Foundry 14.365, `mtrol-dnd-runtime`, 5/5 identidades, Primary Gm-A, `prepare --unpause` y `stop` confirmados).
- Merge en `develop`: `d325e25` (PR #9).
- Excepción acotada en C3-H: `.codex-spell-v9-validation/` no lo sirve Foundry.
- Siguiente: G3B1-CERT-01 (propuesto) y PLAT-01B R6 (propuesto), independientes; ambos requieren GO.
- G3B1-CERT-01: procedimiento `docs/runtime/g3b1-runtime-certification.md` en preparación (objetivo PROCEDURE_READY_FOR_QA, pendiente de QA Codex). Sin ejecución runtime.

## Ola 1 — cerrada (2026-12-09)
| PR | HEAD certificado | Merge en `develop` |
| --- | --- | --- |
| #5 CORE-01 | `cc5665d` | `c02da32` |
| #6 DND-01 | `e9544cf` | `48c5be4` (árbol = composición `fce9f8f`) |
| #7 Protocol V2 (docs) | `0217b0a` | `196159e` |

Merge commit sin squash ni bypass. Runtime Foundry 14.365 (entorno aislado): DND_RUNTIME_PASS, R10/R11/R12 PASS (movimiento P1 CLOSED), MP cierre/replay PASS, recovery R10 PASS. Handoff final: `docs/handoffs/wave1-closeout.md`.

## Riesgos residuales aceptados
| ID | Descripción | Estado |
| --- | --- | --- |
| DSN-VIS-01 | Certificación visual multicliente de Dice So Nice 6.2.9 en la cadena crítica (render simultáneo de los 3 dados con clientes visibles, intervalos visuales). Funcional verificado: una tarjeta, `dice-so-nice.skip=true`, sin despacho duplicado; con pestaña oculta la espera usa el tope de 4 s por dado | **PENDIENTE** (no PASS). Aceptado como riesgo residual documentado por Dirección General (2026-12-09). Recertificar cuando PLAT-01 permita clientes visibles controlados |

## Límites conocidos de la 1.4.5: comercios sin salida
Aceptados por Dirección (2026-12-25): la 1.4.5 sale con estos dos casos documentados y se corrigen en la versión siguiente. En ambos, la sesión y sus reservas quedan retenidas: esos dos personajes no pueden volver a comerciar y los jugadores no pueden mover esos Tokens; el GM sí.

| ID | Cuándo pasa | Cómo queda | Por qué no se puede cerrar |
| --- | --- | --- | --- |
| TRADE-LIM-01 | Un comercio pasa a RECOVERY_REQUIRED con la entrega de un Item completo sin terminar | Los objetos pueden quedar a medio entregar: el destinatario ya recibió y el origen no se descontó (en la prueba, 10 pociones en el origen y 3 en el destino) | El ledger sólo autoriza borrar un Item completo con la reserva en COMMITTING. No pueden terminarlo el pase automático ni la ventana «Comercios en revisión» (GMR-R3) |
| TRADE-LIM-02 | El GM principal se corta, recarga o es relevado justo entre reservar los objetos e iniciar el intercambio (U1) | No se movió ningún objeto. La sesión sigue READY o PAUSED, con las reservas en COMMITTING | No hay registro de ejecución que pruebe el resultado, y cerrarla liberaría reservas sin evidencia. La ventana la muestra sin acción |
| TRADE-U1C | Se reconfirma un comercio retenido (U1(c)) | El rechazo es correcto: no cambian objetos, reservas, oferta ni estado de la sesión, y no se crea recibo de ejecución, mensaje ni historial | Sí cambian fechas (`confirmedAt`, `updatedAt`), el aviso, la revisión del registro y se agregan recibos de operación/comando en `failed` (unos 3 KB por intento nuevo; repetir el mismo operationId no escribe). Aceptado por Dirección como excepción documentada (2026-12-26) |

**Qué hacer si aparece.** Exportar el informe desde «Comercios en revisión» y seguir el protocolo de contingencia (`docs/briefs/wave4-trade-gm-recovery-01.md`, §7). No editar receipts, reservas ni sesiones. En estos dos casos (TRADE-LIM-01/02), reponer un objeto a mano no cierra el comercio. **Para evitarlo:** no recargar ni desconectar al GM principal mientras se completa un comercio. Riesgo residual registrado por Codex: una escritura ya enviada por un GM relevado no tiene fencing (no se observó en las corridas).

## Módulos
| Área | Estado |
| --- | --- |
| Combate / acciones | Fases 0-6 cerradas (runtime transaccional, recibos, recovery, sockets, daño exactly-once) |
| Dados | Reglas intactas. Delay de 2 s por dado en cadenas críticas integrado (PR #5); visual DSN pendiente (DSN-VIS-01) |
| Ground G0-G2, G3B.0 | Cerrados y documentados |
| Ground G3B.1 | Implementado en v1.4.3 (`ground-commands.js`, 23/23 tests `G3B.1*` PASS en `ground-drop-canary-g3a.test.mjs`, confirmado por Codex): drop destructivo Q=1, PENDING invisible, ledger compartido, recovery forward. No hay reporte G3B.1 en el árbol versionado. Existe un reporte runtime local histórico (fuera del repo) con resultado FAIL sobre v1.4.2; no hay certificación runtime sobre v1.4.3 |
| Pickup | No implementado (`pickupEnabled: false`) |
| Stacks / Q parcial (G3B.2) | No implementado; G3B.1 rechaza Q≠1 |
| D&D interno | Integrado (PR #6), con fronteras de autoridad R5–R9, recovery R10 y movimiento R11–R12 |
| Movimiento | Identidad única por operación (MOV-02), posición persistida `_source` en validación/confirmación/rollback (MOV-03, R12; ADR 0002) |
| Comercio P2P | Rework v1.2.7 + capacidad canónica G0-2B-R3 |
| CI | `.github/workflows/ci.yml` en `develop` (workflow `CI`, check `npm test`) |
| Protección de ramas | Activa: rulesets 28884035 (`main`) y 28884390 (`develop`), verificados por API |

## Diagnósticos abiertos
- **Concurrencia de movimiento** (`phase6-profiling-stress.test.mjs:271`): MASTER observó el fallo de forma reproducible en su entorno (3/3 corridas, también en 7aab12b y 73c1962) y en el primer CI de GitHub sobre la base (run 47674993187). Codex no lo reprodujo en su entorno. Causa observada por MASTER: con apply asimétrico (1 ms vs 3 ms), el total queda dominado por la contabilidad de recibos de un mismo Combat en el repositorio simulado del test, que crece superlinealmente (N=50: 138 ms, 100: 341 ms, 200: 880 ms); `distinct < same` depende de la CPU. Corregido en PR #1 con apply simétrico de 10 ms, assertions intactas. `transaction-coordinator.js` sin cambios. Seguimiento: PERF-01.
- **Falsos fallos de tests UI por CRLF**: en checkouts con finales de línea CRLF (Windows con `core.autocrlf=true`), tests que comparan contenido de plantillas/CSS por texto pueden fallar sin defecto real. No ocurre con LF (Linux/CI). Seguimiento: EOL-01.

## Hallazgos P2 abiertos (QA R7; recuperación manual verificada en runtime R9)
| ID | Hallazgo | Recuperación manual segura (verificada en código) | Integridad / bloqueo |
| --- | --- | --- | --- |
| TURN-P2-01 | Relevo de Primary entre el consumo que agota el movimiento y el avance automático de turno: el reconcile ve "already-applied" y no avanza | El GM avanza con "Siguiente turno" del Combat Tracker o "Terminar turno" de MtRol (`endTurnAuthoritative`); `startCombatantTurnAuthoritative` reinicia el estado del siguiente turno | Sin pérdida ni duplicación de datos; no bloquea la partida |
| PRES-P2-01 | Relevo tras persistir `cancelled` del cierre MP y antes de completar el turno y republicar la card: el Primary nuevo retorna idempotente | El estado durable es correcto (`cancelled`, MP sin doble débito). Si quedó `turnResolution.pending`, "Terminar turno" de MtRol lo rechaza; el GM usa "Siguiente turno" del Combat Tracker (no está bloqueado por MtRol) y el turno nuevo limpia la resolución. La card puede mostrar el estado anterior | Sin pérdida de integridad; requiere un paso manual del GM. Candidato a cierre en Ola 4 (reconciliador de turno) |

## Deuda técnica registrada
| ID | Descripción | Ola / estrategia |
| --- | --- | --- |
| PERF-01 | Crecimiento superlineal del costo de mutaciones y recibos en el repositorio simulado (clonado completo del estado por mutación con recibos en vuelo sobre un mismo documento). Verificar si el repositorio real tiene el mismo perfil | Ola 5 (A6) |
| EOL-01 | Normalización LF/CRLF y reproducibilidad multiplataforma de la suite | Tarea independiente de bajo impacto (p. ej. `.gitattributes` con `* text=auto eol=lf` + renormalización en un PR aislado), no ejecutada |
| ASSET-01 | ~170 MB de ZIP en la raíz y `.git` de 553 MB | Tarea aparte (D05) |
| VER-01 | Tests que fijan `system.json.version` a mano | Tarea aparte |
| CLEAN-01 | Archivos basura en la raíz (`ntent .system.json -Raw  ConvertFrom-Json`, `README.txt` del orbe, `.codex-spell-v9-validation/`) | Tarea aparte |
| SIZE-01 | Archivos > 1800 líneas (`personaje-sheet.js`, `action-engine.js`, `turn-system.js`) | Ola 5 (AR01/AR04) |

## Métricas de eficiencia (línea base, Protocol V2)
Solo datos reales; lo no medido queda vacío. Se completa por revisión.
| Tarea | Iteraciones QA | Defectos P1 Codex | Tiempo implementación | Tokens agentes | Intervenciones humanas |
| --- | --- | --- | --- | --- | --- |
| CORE-01 (PR #5) | R1–R7 | ≥1 por ronda R2–R7 | — | R7 A5: 259 k (ambos lados) | brief por ronda |
| DND-01 (PR #6) | R1–R7 + runtime 21/22 | ≥1 por ronda R2–R7 | — | R7 A6: 216 k | brief por ronda + runtime |
| R7 (transversal) | 1 | 2 (P1-A, P1-B) | A6 14 min, A5 19 min | 475 k | 1 brief + 1 checkpoint |
| R8–R9 (autoridad) | 2 | 2 (Ground await, A→B→A) | — | — | 1 brief por ronda |
| R10–R12 (movimiento) | 3 + runtime | 3 (recibo huérfano, identidad/posición, validación animada) | — | — | 1 brief por ronda + runtime |

Objetivos orientativos (sin recortar cobertura): −35 a −50 % tokens, −20 a −35 % tiempo total, menos ciclos de corrección e intervenciones.
