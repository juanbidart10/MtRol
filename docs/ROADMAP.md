# MtRol — Roadmap

Aprobado por Dirección Técnica el 2026-12-06 (D06). Cada ola requiere GO explícito para empezar. Se pueden preparar briefs de olas futuras sin tocar sus módulos.

| Ola | Alcance | Objetivos | Criterio de cierre | Estado |
| --- | --- | --- | --- | --- |
| 0 | Fundación y baseline | 1 | Suite 0 fail, CI, `develop`, protección de `main`, docs centrales | Cerrada (QA PASS Codex, `develop@7c88237`) |
| 1 | CORE-01 delay de críticos + D&D interno | 2, 3 | Cadena crítica validada en Foundry con 2 cuentas sin duplicados; D&D interno sin pérdidas | **Cerrada** 2026-12-09 (`develop@196159e`, CI 48416234005; DSN-VIS-01 pendiente aceptado) |
| 2 | Certificación de Ground destructivo G3B.1 | 3, 4 | G3B.1 ya implementado (v1.4.3, 23/23 PASS): no reimplementar. Certificar runtime GM/jugador, persistencia tras reload, ACK perdido, contención Ground/Trade, matriz F0-F15, cambios de Primary GM y recovery durable. Garantía declarada: fencing local + recovery durable, sin CAS ni fencing servidor | Brief preparado (`docs/briefs/wave2-plat01-g3b1.md`): independiente de PLAT-01B (DEC-R2-02). Requiere GO |
| 3 | Pickup, stacks, inventario y transferencias | 4, 5, 6 | Conservación de cantidades en todos los caminos (G3B.2, pickup, transferencias) | Pendiente |
| 4 | Comercio, combate y habilidades | 6, 7 | Flujos de trade y combate certificados | Pendiente |
| 5 | UI/UX, herramientas GM, rendimiento y modernización | 8, 9 | Perfiles de rendimiento, checklist de seguridad, archivos gigantes partidos | Pendiente |
| 6 | Certificación y preparación de release | 10 | QA total, matriz de flujos en Foundry, CHANGELOG, RC (release solo con autorización) | Pendiente |

## Políticas Ground MVP (D04)
Rechazar equipados y actores sintéticos; PENDING invisible para jugadores; `TransactionCoordinator` único dueño del recibo; conservación de cantidades; recovery obligatorio; una sola autoridad transaccional. G3B.3 (equipados, sintéticos) fuera del MVP.

## Evolución arquitectónica (Protocol V2, sin implementar ahora)
Se ejecutan dentro de las olas indicadas, sin reconstruir el proyecto ni cambiar reglas de juego. Ola 1 cerrada; se inician sólo con GO de cada ola.
| ID | Mejora | Ola | Depende de |
| --- | --- | --- | --- |
| AR02 | Fronteras de escritura y autoridad obligatorias (extender ADR 0001 a todas las rutas autoritativas) | 2–4, incremental por dominio | Integración de R7 |
| AR05 | Harness multijugador automatizado (= PLAT-01) | 2 | PLAT-01A (preflight/control del entorno) integrado 2026-12-14 (`d325e25`); PLAT-01B en su propio ciclo (no prerrequisito de G3B.1) |
| AR04 | Máquinas de estados explícitas (PendingAction, recibos, cierre MP, Ground); incluye cerrar TURN-P2-01 y PRES-P2-01 con un reconciliador de turno/presentación | 3–4 | AR02 |
| AR08 | Versionado de esquemas y migraciones | 3 | — |
| AR03 | Catálogo oficial, compendios y contenido por datos | 4 | AR08 |
| AR01 | Desacoplar reglas de Foundry (núcleo puro testeable) | 4–5 | AR04 |
| AR06 | JSDoc y tipado estático progresivo (sin TypeScript masivo) | 5 | — |
| AR07 | Rendimiento, escalabilidad y retención de datos (incluye PERF-01) | 5 | AR04 |
| AR09 | ApplicationV2 y Design System MTROL | 5 | AR06 |

## Tareas de plataforma posteriores
| ID | Tarea | Ola | Notas |
| --- | --- | --- | --- |
| PLAT-01 | Harness permanente de certificación multijugador sobre el entorno aislado existente: mundo automático, selección de SHA, backup/restore, arranque controlado, sesiones reutilizables, usuarios CDP identificados, fixtures, fault injection, relevos de Primary, invariantes, evidencias automáticas | 2 (independiente de la certificación G3B.1) | Sin credenciales en el repo, sin reconstruir el entorno, sin tocar mundos originales. Brief CRÍTICO con revisión preventiva |
| PLAT-02 | Registro de métricas por revisión (tiempos, iteraciones, defectos, retrabajo, tokens si la herramienta los da) | continuo | Línea base en STATUS |
| PLAT-03 | Guardrail de ownership: test que compara archivos tocados por rama contra el brief/AGENTS.md | 2 | Reutiliza tests de guardrails |
| PLAT-04 | Guardrail de documentación: STATUS con SHAs existentes, handoffs con bloque incremental válido | 2 | Estático, bajo riesgo |

## Pendiente para la versión siguiente a la 1.4.5
| ID | Tarea | Notas |
| --- | --- | --- |
| TRADE-LIM-01 | Permitir que termine o se revierta un comercio en RECOVERY_REQUIRED con un Item completo sin entregar | Cambia la autorización de borrado del ledger. Riesgo CRÍTICO: contrato y revisión preventiva antes de implementar |
| TRADE-LIM-02 | Dar una salida con evidencia al comercio cuyo inicio se cortó | Hoy el inicio son dos escrituras. Definir qué prueba que no se movió nada antes de liberar. Conviene resolverlo junto con TRADE-LIM-01 |
| LEDGER-AUTH-01 (#24) | Ámbito del Primary en todas las escrituras del ledger + opción B | Bloqueante de la 1.5.0 (decisión de Dirección). Conflicto con #41/#45: reconciliar antes de su QA |
| ST-H1 (#21) | Fidelidad de Trade (reconstrucción compartida, id determinista) | Sin PASS vigente; conflicto con `trade-transfer-service.js` |
| HUD-CLICK-01 | Clics muy rápidos en el HUD (~6/s) pierden activaciones sin aviso | Visto en Foundry (UAT #39). Decisión de Dirección: documentar o corregir |
| HUD-ESC-01 | Escape en el HUD también abre el menú de Foundry (la tecla no se consume) | Por diseño en 1.4.5 (T15/T15d) |
| ORB-RESP-01 | Respuesta: corregida en #66. Queda iniciar una acción del Orbe con slot 0 o vacío desde un cliente manipulado: cobra MP propio antes del rechazo | P2 preexistente; MASTER propone 1.4.6, decisión de Dirección pendiente |
| TRADE-VIS-01 | Ventanas de Trade: botones de barra de título vacíos (Supervisión, historial), historial aplastado, códigos cortados a 428 px | Visual, sin efecto funcional |
| COMBAT-2X-01 | Dos combates activos con el GM principal en el otro: respuesta en enfriamiento aceptada; contraataque de un defensor en turno allá abre un ataque nuevo | Documentado en 1.4.5 (decisión de Dirección 26/12); corregir en próxima versión |
| OPP-CANCEL-P2 | Cancelación fallida o sin permiso deja recibo failed con id fijo; clearPendingAction acepta una oposición resuelta (sólo por API) | P2 preexistentes (revisión de #67 R2); MASTER propone 1.4.6, decisión de Dirección pendiente |
| GM-PANEL-VIS-01 | Con el panel del GM abierto y 4 combatientes, la lista de turnos desaparece y no se alcanzan los controles de abajo | Visto en Foundry, parece previo a #68, sin comparar con develop |

## v1.4.6 — Renovación de interfaz (publicada el 2026-12-28 con #74, #75, #76 y #77)
- HUD reajustable del 50 % al 130 %, con control manual de tamaño, vista previa y restablecimiento. **Integrado en `develop`** (HUD-SIZE-01, #74, adelantado por pedido de Dirección): control en el panel de ajustes del HUD, guardado por usuario y personaje.
- **JOURNAL-01**, Diario del Personaje: abre desde la ficha el JournalEntry nativo vinculado al Actor (`flags.mtrol.characterJournalId`), con tema de papiro sólo en esa ventana. **Integrado en `develop`** (#75, dentro de #76); el libro de la ficha nueva ya lo abre.
- **SHEET-01** (#76, ficha de cinco pestañas) y **UI-UNIFICATION-01** (#77, tooltip, configurador del HUD, objetos y comercio). **Integrados en `develop`**. El resto de la lista no entra en la 1.4.6.
- Rediseño integral de la interfaz interna (lo restante).
- Traducción completa al español.
- Unificación de la identidad visual MT.
- Simplificación de las herramientas del GM.
- Reducción del ruido visual.
- Mejoras de experiencia de usuario.
- Candidatos de deuda a evaluar (sin compromiso): ventana de comercio cerrada antes de terminar, GM-PANEL-VIS-01, TRADE-VIS-01, COMBAT-2X-01, ORB-RESP-01 (inicio), OPP-CANCEL-P2, clics rápidos del HUD, nombre del idioma en system.json.

Detalle en `docs/STATUS.md`. Ninguna solución puede cerrar o liberar reservas sin evidencia (DEC-GMR-01).

## Deuda registrada
Ver tabla en `docs/STATUS.md`.
