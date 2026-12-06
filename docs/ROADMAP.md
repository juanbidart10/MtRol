# MtRol — Roadmap

Aprobado por Dirección Técnica el 2026-12-06 (D06). Cada ola requiere GO explícito para empezar. Se pueden preparar briefs de olas futuras sin tocar sus módulos.

| Ola | Alcance | Objetivos | Criterio de cierre | Estado |
| --- | --- | --- | --- | --- |
| 0 | Fundación y baseline | 1 | Suite 0 fail, CI, `develop`, protección de `main`, docs centrales | En QA |
| 1 | CORE-01 delay de críticos + D&D interno | 2, 3 | Cadena crítica validada en Foundry con 2 cuentas sin duplicados; D&D interno sin pérdidas | Briefs listos, sin GO |
| 2 | Ground destructivo G3B.1 | 3, 4 | Ver nota: G3B.1 ya está en `main` (v1.4.3). La ola pasa a validar F0-F15 en runtime, documentar y completar UX | Pendiente |
| 3 | Pickup, stacks, inventario y transferencias | 4, 5, 6 | Conservación de cantidades en todos los caminos (G3B.2, pickup, transferencias) | Pendiente |
| 4 | Comercio, combate y habilidades | 6, 7 | Flujos de trade y combate certificados | Pendiente |
| 5 | UI/UX, herramientas GM, rendimiento y modernización | 8, 9 | Perfiles de rendimiento, checklist de seguridad, archivos gigantes partidos | Pendiente |
| 6 | Certificación y preparación de release | 10 | QA total, matriz de flujos en Foundry, CHANGELOG, RC (release solo con autorización) | Pendiente |

## Políticas Ground MVP (D04)
Rechazar equipados y actores sintéticos; PENDING invisible para jugadores; `TransactionCoordinator` único dueño del recibo; conservación de cantidades; recovery obligatorio; una sola autoridad transaccional. G3B.3 (equipados, sintéticos) fuera del MVP.

## Deuda registrada para tareas independientes
- ZIP de assets en la raíz (~170 MB) y `.git` de 553 MB: evaluar Releases / LFS en tarea aparte (D05: no tocar en Ola 0).
- Archivos basura en raíz: `ntent .system.json -Raw  ConvertFrom-Json`, `README.txt` del orbe, `.codex-spell-v9-validation/`.
- Archivos > 1800 líneas: `personaje-sheet.js`, `action-engine.js`, `turn-system.js`.
- Costo superlineal de recibos en vuelo sobre un mismo Combat (ver STATUS, D2).
- Tests que fijan `system.json.version` a mano: se rompen en cada release.
