# Brief — Ola 2: PLAT-01 → certificación G3B.1

ESTADO: preparado, **sin GO** (no iniciar desarrollo). BASE: `develop@196159e` (baseline Ola 1, 1880/1879/0/1).
ORDEN: T1 PLAT-01 (prerrequisito) → T2 certificación G3B.1 (objetivo principal). Máx. 2 agentes simultáneos (Protocol V2).

## T1 — PLAT-01 Harness permanente de certificación multijugador
RIESGO: CRÍTICO (toca entorno de certificación y evidencias) · OWNER: A6 · RAMA: `wave2/plat01-harness`
REVISIÓN PREVENTIVA CODEX: requerida (contrato del harness antes de implementar).
OBJETIVO: certificar runtime de forma repetible sobre el entorno aislado existente (Foundry 14.365, DataPath sintético, 5 usuarios) sin intervención manual por corrida.
ALCANCE: incluido — selección/instalación del SHA a certificar, backup/restore en frío del mundo sintético, arranque y parada controlados, sesiones CDP reutilizables e identificadas por usuario (GM-A, GM-B, P1–P3), control de visibilidad de pestañas, fixtures declarativos, fault injection (relevo de Primary, desconexión, pérdida de ACK), invariantes automáticas y evidencias versionables (trazas, receipts, posiciones `_source`, capturas). Excluido — cambios de código de juego, reconstrucción del entorno, mundos originales, publicación.
INVARIANTES: sin credenciales en el repo (autenticación local fuera del árbol); el entorno aislado y los mundos originales no se modifican; el harness no altera reglas ni datos de juego fuera del mundo sintético.
CONTRATO: `run(spec) → { sha, fixtures, steps, invariants: PASS|FAIL, evidences[] }`; idempotente sobre el mismo backup; falla cerrado si el SHA servido ≠ SHA pedido o si un cliente no está autenticado/visible cuando el paso lo exige.
CRITERIOS DE ACEPTACIÓN: reproduce automáticamente las corridas ya certificadas (R12 movimiento 800→900→800 con P1 oculto, MP cierre/replay, recovery R10) con el mismo resultado; resuelve DSN-VIS-01 (dos clientes visibles verificados durante la cadena crítica: 3 dados renderizados por cliente, inicio/fin, intervalos, sin duplicados, tarjeta única).
TESTS: tests node del contrato del harness (sin Foundry) + corrida runtime de aceptación.

## T2 — Certificación G3B.1 (Ground destructivo, Q=1)
RIESGO: CRÍTICO (persistencia, recovery, autoridad) · OWNER: A3 (+A6 sólo si hay dependencia demostrada) · RAMA: `wave2/g3b1-certification`
OBJETIVO: certificar en runtime el G3B.1 ya implementado (v1.4.3, 23/23 tests): **no reimplementar**.
ALCANCE: drop GM y jugador; PENDING invisible para jugadores; persistencia tras reload; ACK perdido y reintento; contención Ground/Trade (ledger compartido); matriz F0–F15; relevos de Primary GM (contrato R9) y recovery durable; políticas D04 (rechazo de equipados y sintéticos, conservación de cantidades). Excluido: pickup, stacks/Q parcial (G3B.2), G3B.3.
INVARIANTES: ADR 0001 (frontera de autoridad, Ground R8 `persistAtBoundary`), conservación de cantidad, una sola autoridad transaccional, sin duplicados.
CRITERIOS DE ACEPTACIÓN: matriz F0–F15 PASS vía PLAT-01 con evidencias; defectos sólo con RED/GREEN; garantía declarada: fencing local + recovery durable, sin CAS ni fencing servidor.
TESTS: suite completa + corridas PLAT-01; regresión de `ground-*`.

## Gates
Contrato PLAT-01 con revisión preventiva Codex → implementación → QA Codex Gate 1/Gate 2 → GO Dirección para T2 → certificación → integración sólo con autorización.
