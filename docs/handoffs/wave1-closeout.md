# Handoff final — Ola 1 (cierre)

```
TASK: Cierre formal Ola 1 (CORE-01 + DND-01 + Protocol V2)
REVISION: CLOSEOUT
BASE_SHA: develop@bebe035 (cierre Ola 0)
HEAD_SHA: develop@196159e (PR #5 c02da32 · PR #6 48c5be4 · PR #7 196159e) + este PR de docs
STATUS: OLA_1_CLOSED
DELTA:
- CORE-01 (#5 @cc5665d): delay real de 2 s entre dados de cadenas críticas, una tarjeta, una evaluación/visualización por dado, DSN con espera acotada (4 s/dado, 10 s presupuesto), cierre MP en 3 fases con recovery.
- DND-01 (#6 @e9544cf): D&D interno con lock por actor y transición vía Primary GM; contrato de autoridad (ADR 0001: AuthorityScope, authoritativeWrite, persistAtBoundary, época R9); recovery genérico sin tocar movimiento vivo (R10); identidad única y posición persistida en movimiento (R11–R12, ADR 0002).
- Protocol V2 (#7): AGENTS.md fuente única de reglas, plantillas de brief/handoff, AR01–AR09, PLAT-01..04.
TESTS: develop 1880/1879/0/1 (local) · CI 48416234005 success · árbol funcional idéntico a la composición certificada fce9f8f (sólo difieren docs de #7).
CONTRACTS: ADR 0001 aceptada; ADR 0002 nueva. Garantía: fencing local + recovery durable; sin CAS ni fencing servidor.
RISKS: DSN-VIS-01 PENDIENTE (aceptado por Dirección, no PASS). TURN-P2-01 y PRES-P2-01 abiertos con recuperación manual verificada (Ola 4, AR04). Deuda: PERF-01, EOL-01, ASSET-01, VER-01, CLEAN-01, SIZE-01.
NEXT: GO de Ola 2 → PLAT-01 (brief `docs/briefs/wave2-plat01-g3b1.md`), luego certificación G3B.1.
BLOCKERS: NONE
```

Runtime (Foundry 14.365, entorno aislado, 5 sesiones): DND_RUNTIME_PASS; MP cierre/replay PASS; recovery R10 PASS; MOV-02/MOV-03/R12 PASS (800→900→800 con P1 oculto: 2 receipts, gasto 2, tercer intento rechazado; colisión desde centro persistido). `main` sin cambios; sin release.
