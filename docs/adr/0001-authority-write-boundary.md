# ADR 0001 — Frontera de escritura autoritativa

ESTADO: Aceptada (integrada en `develop` 2026-12-09, PR #5 `c02da32` y PR #6 `48c5be4`). Ampliada en R8 (Ground, `persistAtBoundary`) y R9 (época monotónica de autoridad en `AuthorityService.observeAuthority`).
FECHA: 2026-12-08

CONTEXTO: los relevos de Primary GM durante esperas asincrónicas permitían que el GM anterior escribiera con autoridad caducada (QA R5–R6). Los guards en llamadores no cubrían escrituras transitivas.

DECISIÓN: un único contrato (`scripts/runtime/authority-boundary.js`). El `AuthorityScope` (sobre `AuthorityService.createWriteContext`) viaja explícitamente como `{ authority }` hasta la escritura efectiva; cada escritura en una ruta autoritativa pasa por `authoritativeWrite` (o por la cola del repositorio con `writeGuard`). Sin scope, la escritura lanza `WRITE_CONTEXT_MISSING`; las entradas vivas abren `liveAuthorityScope()`. Las excepciones (G0) usan `documentedException`. Sin coordinador nuevo, sin ledger paralelo, sin interceptar métodos de Foundry.

CONSECUENCIAS: guardrails estáticos y fault injection (`tests/helpers/authority-fault-injection.mjs`) verifican el contrato. Garantía: fencing local + recovery durable; sin CAS ni fencing servidor; una escritura ya enviada a Foundry no se cancela. Inventario: `docs/architecture/authority-write-boundaries.md`. Roadmap: AR02.

NOTA LEDGER-AUTH-01 (opción A, 2026-12-19, sin QA de Codex aún): `TradeRuntimeRepository.write` persiste a través de `persistAtBoundary("tradeRuntime:settings.set")` y `mutate` propaga `{ writeGuard, authority }`; el `SharedReservationLedger` construye un scope por llamada (acepta `{ authority }` del pase de recovery) y lo pasa al repositorio. Cierra B-P1-01 (relevo entre el mutator y `settings.set`). Los escritores Trade directos siguen OL (opción B pendiente). Misma garantía: sin CAS ni fencing servidor.
