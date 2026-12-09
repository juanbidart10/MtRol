# Handoff — wave<N>/<tarea>

Una entrada por revisión, la más reciente arriba. Solo el delta: no repetir historia ni pegar código; referenciar archivo:línea, símbolos y commits.

```
TASK: <id>
REVISION: R<n>
BASE_SHA: <último SHA certificado o entregado>
HEAD_SHA: <sha>
STATUS: <TAREA>_READY_FOR_QA | PARTIAL | BLOCKED
DELTA:
- cambios desde la última entrega (archivo:símbolo, commit RED → GREEN)
TESTS:
- Focalizados: <archivos> N/N
- Regresión: npm test → T tests / P pass / F fail / S skip @ <sha>
- CI: <run id> <resultado> @ <sha> (y composición si aplica)
CONTRACTS:
- invariantes afectadas / fronteras de escritura
RISKS:
- riesgos residuales y alcance de la garantía
NEXT:
- próxima acción
BLOCKERS:
- NONE | descripción concreta
```

QA (Codex):
```
QA: PASS | CHANGES_REQUIRED | BLOCKED @ <sha auditado>
HALLAZGOS: [P0|P1|P2] archivo:línea — invariante — reproducción
```
