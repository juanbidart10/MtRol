# Arnés visual del HUD Astrolabio (Fase 2)

Solo QA. Nada de esta carpeta es runtime del sistema ni entra en `mtrol.zip` (D-12).

## Qué hay

| Archivo | Uso |
| --- | --- |
| `package.json` / `package-lock.json` | `handlebars` **4.7.10** exacta como devDependency aislada (DEC-F2-01). Está acá y no en el `package.json` raíz porque el guardrail certificado PLAT-01A I6 exige que la raíz no declare dependencias. |
| `regions.json` | Regiones intencionales declaradas ex ante: el texto de las 10 placas de atajo (DEC-07, `1–0` del sistema contra `Q–P` de la maqueta). |
| `harness.html` / `harness.mjs` | Página que monta la plantilla real `templates/apps/action-hud.html` con el controlador y el CSS reales y los datos de la maqueta (vida 84/100, maná 62/90, enfriamiento en la ranura 7, bloqueo en la 9). |
| `ciede2000.mjs` | ΔE00 (verificado con los pares de Sharma) y comparador por píxel, por pieza de `geometria.json` y por cobertura. |
| `run.mjs` | Corre las 9 capturas VIS (3 familias × 3 pestañas), la geometría DOM (28 cajas), hit-testing a escala 0,5/1/1,3, orden de Tab y T7d (dos HUD a la vez). |

## Para qué se usa handlebars

`tests/hud-astrolabio-f2.test.mjs` compila la plantilla real con Handlebars para probar escapes (T8),
ranuras, pestañas y estados accesibles sin Foundry. El arnés visual la usa para renderizar la misma
plantilla en Chromium. Foundry trae su propio Handlebars; esta copia nunca se carga en el juego.

## Cómo correrlo

```sh
npm ci --prefix tools/visual/astrolabio --ignore-scripts   # lockfile exacto; CI hace lo mismo
npm test                                                     # incluye las pruebas de plantilla
node tools/visual/astrolabio/run.mjs \
  --design <carpeta docs/design/hud-astrolabio del PR #25> \
  --out <carpeta de salida>
```

Opciones: `--only <familia-pestaña>` (p. ej. `carmesi-combate`) y `--regression "<css>"` para inyectar
una regresión deliberada y verificar que el comparador la detecta.

Requiere el Chromium de Playwright instalado en la máquina (no es dependencia del repo). El catálogo
de iconos y los retratos de ejemplo se leen de la maqueta en tiempo de ejecución; no se copian.

## Criterio (R2.1 / DEC-R2-VIS)

1280 × 400, escala 1, DPR 1. CIEDE2000 ΔE00 > 3 en ≤ 0,5 % de los píxeles por captura, fuera de las
regiones declaradas. Una pieza ausente o desplazada es FAIL aunque el total pase (`failedPieces`,
`geometryErrors`).

`report.json` separa tres comparaciones:

- `vsMockup`: contra la maqueta aprobada renderizada en el mismo navegador y entorno. **Es el criterio oficial** (Dirección, 23/12/2026, opción B). La evidencia certificable conserva las 9 capturas, la configuración del navegador, las fuentes resueltas y sus hashes.
- `vsReference`: contra las 9 PNG históricas, solo donde el HUD es opaco. Referencia secundaria: no se pudieron reproducir en ningún entorno disponible.
- `envBaseline`: la maqueta contra sus propias PNG. Mide cuánto aporta el entorno (fuentes,
  antialiasing, versión de Chromium). Si la maqueta no pasa contra sus propias PNG en un entorno, ese
  entorno no puede certificar `vsReference`.
