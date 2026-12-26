# Brief — wave<N>/<tarea>

RIESGO: BAJO | MEDIO | ALTO | CRÍTICO · OWNER: A? · RAMA: `wave<N>/<tarea>` · BASE: `develop@<sha>`
REVISIÓN PREVENTIVA CODEX: no aplica | requerida (decisión arquitectónica) | PASS `<fecha>`

(BAJO/MEDIO: completar solo Objetivo, Alcance, Criterios y Tests.)

OBJETIVO: una frase.
ALCANCE: incluido / excluido explícito.
INVARIANTES: lo que nunca puede romperse (con id si existe).
CONTRATO: entrada → salida; errores; idempotencia; frontera de escritura y contexto de autoridad.
DEPENDENCIAS: contratos/archivos compartidos, otras ramas, camino crítico.
OWNERSHIP: archivos que se editan (lista cerrada); pedidos fuera de ownership van por handoff.
RIESGOS: transitivos y adversariales conocidos.
CRITERIOS DE ACEPTACIÓN: verificables.
TESTS: RED esperados, rutas equivalentes, guardrails, runtime Foundry requerido.
