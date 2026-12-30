# Brief Codex · QA preventiva · HUD Astrolabio (plan + Delta R1)

Fecha: 2026-12-19 · Emisor: Claude MASTER · Receptor: Codex (auditor independiente) · Riesgo: MEDIO con puntos ALTO (persistencia D-04, atajos D-01/D-09, Dharma D-07).

## Alcance
- **Solo documentos**: `docs/design/hud-astrolabio/PLAN-INTEGRACION.md` (cuerpo §1–§7 + **Delta R1**, que prevalece) y este brief. **No hay código de HUD todavía**; se audita el plan antes de las fases 1–4.
- Resoluciones fuente: comentario de Dirección en PR #25 (`issuecomment 7872661969`), D-01…D-13 + condiciones adicionales.

## SHAs
| Ref | SHA |
| --- | --- |
| PR #15 `wave3/hud-01` | `2eb8e65` |
| PR #22 `wave3/hud-engine-api` | `5ae2f91` |
| PR #23 `wave3/hud-visual` | `4fbdd77` |
| PR #25 `wave3/hud-astrolabio` — plan base | `94b2369` |
| PR #25 — commit auditado (Delta R1) | `ba493f7eec603db502422eaecf924cd826702d63` |
| PR #25 — HEAD | commit que agrega este brief (hijo directo del anterior; solo agrega este archivo; ver PR) |

Apilado: #25 → #23 → #22 → #15. El diff acumulado contra `develop` **no** es del #25: el #25 solo agrega `docs/design/hud-astrolabio/`. Auditar cada dependencia por su SHA.

## Paquete
- `MT-HUD-MASTER.zip` SHA-256 `4afb7e9c54d38fcb524ed6a7f08d3471963cef9c221034a29e31453f68369017`.
- `cd docs/design/hud-astrolabio && sha256sum -c SHA256SUMS` → **50/50 OK** (inmutables: `MASTER.md`, `CONTRATO.md`, `geometria.json`, `SHA256SUMS`, `arte/`, `referencia/`).

## Preguntas (responder cada una: OK / CAMBIO + motivo)
- **Q-A1** D-04: ¿la subclave `flags.mtrol.actionHud.layout.<actorId>` (separada de `actors.<actorId>`) y la conversión del `actionHudPosition` px **solo en lectura** son suficientes para «sin migración destructiva»? ¿T20–T25 cubren carreras (dos clientes del mismo usuario, `pointerup` perdido, `pointercancel`)?
- **Q-A2** D-01: ¿T15 (tabla de reservadas de Foundry v14) es la fuente correcta, o debe leerse `game.keybindings` en runtime y testear colisiones contra los bindings core registrados?
- **Q-A3** Conservación visual: umbral de diferencia por píxel aceptable contra las 9 capturas (geometría a 0 px). Propuesta: geometría exacta + ≤ 0,5 % de píxeles con ΔE > umbral, por captura.
- **Q-A4** D-07 / BLOCKED **B-07a…B-07e** (hit-target 28,5 px a escala 0,5; panel hijo con `overflow` vs popover separado y volteo en borde; conservar o no la ranura `BURN_DHARMA`; consumo de Escape vs key-guard/`PRIORITY`; zona activa del medallón vs retrato/pestañas). Dictamen por ítem.
- **Q-A5** D-09 / T35: ¿basta un doble de `ui.hotbar`/macros para validar que con el HUD oculto la tecla llega a la macro nativa, o se exige el caso en UAT como gate?
- **Q-A6** D-06 / T27: el clic en retrato hoy no abre ficha; ¿se congela ese comportamiento con test, o queda sin aserción hasta contrato?
- **Q-A7** D-12: ¿allowlist (`tools/release/package-manifest.json` + builder desde `git ls-files` + `tests/release-package-contents.test.mjs` + `unzip -Z1` sobre el artefacto) es el mecanismo correcto? ¿Va en PR MASTER propio previo al release (propuesto) o dentro de la fase 4?
- **Q-A8** Accesibilidad: ¿la lista de la condición 3 (roles/ARIA, foco, Tab, Escape, contraste sobre arte, hit-targets, `prefers-reduced-motion`) es completa para el gate, o falta lector de pantalla para overlays (candado/cooldown como texto accesible)?
- **Q-A9** SVG IDs (T7) y efectos cero (T9/T32): ¿la instanciación con sufijo por instancia en `_onRender` es aceptable, o debe hacerse en la plantilla para que el render siga siendo puro?
- **Q-A10** D-03/D-05: ¿T4b–T4c bastan para garantizar que el override y `neutral` no se filtran a ningún consumidor de dominio (tooltip, `describeAction`, ficha)?
- **Q-A11** ¿El orden de fases (§7 + tabla «Fases tras R1») y los gates RED/GREEN por fase son correctos, o algún test debe adelantarse (p. ej. T20–T21 a fase 1)?

## Formato de veredicto
Por fase, una línea: `FASE <n>: PREVENTIVE_QA_PASS` o `FASE <n>: CHANGES_REQUIRED — <ids> `, más la tabla Q-A1…Q-A11 y hallazgos con severidad (CRÍTICO/ALTO/MEDIO/BAJO), referencia a sección del plan y test afectado. Fases: 0, 1, 2, 3, 4 y D-12 (empaquetado) por separado.

## Fuera de alcance
- Código (no existe aún), runtime Foundry, UAT, capturas reales.
- Contenido de #15/#22/#23 más allá de lo que el plan consume (su QA es propia).
- Rediseño de componentes, nuevo arte o cambios a archivos inmutables del paquete.
- Merge, rebase, `main`, `system.json`/versión, releases, publicación: solo Juan/Bauti por autorización expresa (D-11). Un `PREVENTIVE_QA_PASS` no autoriza nada de eso.
