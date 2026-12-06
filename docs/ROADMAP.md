# MtRol — Roadmap

Aprobado por Dirección Técnica el 2026-12-06 (D06). Cada ola requiere GO explícito para empezar. Se pueden preparar briefs de olas futuras sin tocar sus módulos.

| Ola | Alcance | Objetivos | Criterio de cierre | Estado |
| --- | --- | --- | --- | --- |
| 0 | Fundación y baseline | 1 | Suite 0 fail, CI, `develop`, protección de `main`, docs centrales | Cerrada (QA PASS Codex, `develop@7c88237`) |
| 1 | CORE-01 delay de críticos + D&D interno | 2, 3 | Cadena crítica validada en Foundry con 2 cuentas sin duplicados; D&D interno sin pérdidas | En curso (GO condicionado 2026-12-06) |
| 2 | Certificación de Ground destructivo G3B.1 | 3, 4 | G3B.1 ya implementado (v1.4.3, 23/23 PASS): no reimplementar. Certificar runtime GM/jugador, persistencia tras reload, ACK perdido, contención Ground/Trade, matriz F0-F15, cambios de Primary GM y recovery durable. Garantía declarada: fencing local + recovery durable, sin CAS ni fencing servidor | Pendiente |
| 3 | Pickup, stacks, inventario y transferencias | 4, 5, 6 | Conservación de cantidades en todos los caminos (G3B.2, pickup, transferencias) | Pendiente |
| 4 | Comercio, combate y habilidades | 6, 7 | Flujos de trade y combate certificados | Pendiente |
| 5 | UI/UX, herramientas GM, rendimiento y modernización | 8, 9 | Perfiles de rendimiento, checklist de seguridad, archivos gigantes partidos | Pendiente |
| 6 | Certificación y preparación de release | 10 | QA total, matriz de flujos en Foundry, CHANGELOG, RC (release solo con autorización) | Pendiente |

## Políticas Ground MVP (D04)
Rechazar equipados y actores sintéticos; PENDING invisible para jugadores; `TransactionCoordinator` único dueño del recibo; conservación de cantidades; recovery obligatorio; una sola autoridad transaccional. G3B.3 (equipados, sintéticos) fuera del MVP.

## Deuda registrada
Ver tabla en `docs/STATUS.md` (PERF-01, EOL-01, ASSET-01, VER-01). Otros: archivos basura en la raíz (`ntent .system.json -Raw  ConvertFrom-Json`, `README.txt` del orbe, `.codex-spell-v9-validation/`) y archivos > 1800 líneas (`personaje-sheet.js`, `action-engine.js`, `turn-system.js`).
