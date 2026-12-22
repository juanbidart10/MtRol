# Brief para Codex · QA preventiva · FORGE-01 (contrato R3)

Sujeto: `docs/briefs/wave4-forge-01.md`, rama `claude/project-thread-zfaga9`, PR #32 (draft). Auditar el **HEAD exacto** informado en la entrega de MASTER. Base: `develop@17d0f180d25ff47b7bfbbd0056467e54a4eaeb4c`.

Cambio exclusivamente documental, más la maqueta en `docs/design/forja/`. No hay código que certificar: se audita el diseño contra el código de la base. No es QA de implementación ni autoriza a implementar.

Riesgo: CRÍTICO (persistencia de PendingAction, recovery de daño, motor compartido).

## Lectura

1. Contrato: §5 a §8 y §7.1 (núcleo), §12, §13, §15, §22, §23. §9 y §10 para E3 y E4. §21 es visual, de riesgo bajo.
2. Código: `scripts/actions/{action-engine,action-damage-engine,action-definition-resolver,combat-ability-policy,opposition-policy}.js`, `scripts/combat/{damage-authorized,damage-localized,turn-state}.js`, `scripts/runtime/recovery-coordinator.js`, `scripts/effects/effect-handlers.js`, `models/competencia-model.js`.
3. Pruebas: `tests/opposed-damage-flow.test.mjs`, `tests/critical-chain-*.test.mjs`, `tests/damage-mp-*.test.mjs`.
4. Para V2: PR #22, `action-evaluation.js` y `action-description.js`.

## No se rediscute

Decisiones resueltas en §18: versión objetivo, herencia, maqueta, orden de paquetes, consumo de MP, fuentes. Sí corresponde señalar si el mecanismo propuesto **no las cumple**.

## Preguntas

### E1 — bloquean la implementación

- **Q-1:** ¿alcanza `responseDeclaration.selectedCapability` como prueba única de contraataque válido en todas las rutas, incluidas resolución manual del GM, desempate, pifia y recuperación?
- **Q-2:** ¿queda alguna ruta que reconstruya `pendingAction.damage` y pierda `damageVariant`?
- **Q-3:** ¿es correcto releer la fórmula en el reintento con la variante fija (FI-3)? Atacar: fórmula editada o vaciada entre fallo y reintento, y cambio de heredada a explícita.
- **Q-6:** ¿queda alguna lectura de fórmula de daño que deba usar `resolveDamageFormula` y no esté en §12?
- **Q-7:** ¿la compatibilidad es completa? PendingAction en curso sin variante, habilidades sin el campo, `danio` legacy, modos con fórmula propia y vuelta a una versión anterior.
- **Q-8:** ¿un cliente puede influir en la variante por algún payload, socket o flag?

### E2

- **Q-9:** ¿`resolveActionUse` puede dar un resultado distinto entre declarar, resolver y recuperar? ¿Hace falta persistir el uso además de `selectedCapability`?
- **Q-10:** con `useResolution: "legacy"`, ¿alguna ruta cambia de comportamiento, en particular al pasar `declaredMode` a la validación de la respuesta (FI-6)?

### E3 y E4

- **Q-4:** ¿el ajuste posterior por componente equivale a multiplicar el componente en toda combinación de cadena crítica?
- **Q-11:** alternativas A y B de §22.3: impacto en CORE-01 y qué certificaciones reabre cada una. No elegir: decide Dirección.
- **Q-5:** ¿FG-H6 afecta hoy la reconciliación de `damage.apply` en Foundry real? Severidad propuesta y si merece un arreglo previo.
- **Q-12:** ¿es correcto y completo el impacto legacy de §23?

### Plan

- **Q-13:** ¿el orden de §22.1 deja algún paquete sin su dependencia, o un conflicto de archivos no detectado?
- **Q-14:** ¿los AC de §15 cubren cada invariante FI-1 a FI-8? Señalar criterios que sólo comprueben ausencia de error.

## Escenarios adversariales mínimos

1. F5 del ganador después de resolver y antes de Lanzar Daño.
2. Cambio de Primary GM entre la persistencia del derecho y la difusión.
3. Reenvío del mismo comando con otra capacidad seleccionada.
4. Contraataque declarado con dominio incompatible.
5. Fórmula de contraataque vacía, `"0"`, sólo espacios e inválida.
6. Empate con contraataque y pifia de cada lado.
7. Dos resoluciones simultáneas sobre la misma acción.

## Formato de respuesta

```
SUBJECT_SHA: <HEAD exacto auditado>
VERDICT: PREVENTIVE_QA_PASS | CHANGES_REQUIRED
VERDICT_BY_PACKAGE: E1 | E2a | E2b | V1 | V2 | E3 | E4 → PASS | CHANGES_REQUIRED | BLOCKED
FINDINGS: <ID, severidad P0–P3, sección, evidencia archivo:línea, corrección propuesta>
QUESTIONS: Q-1..Q-14 → PASS | FAIL | N/A con justificación
HYPOTHESES: afirmaciones [H] que exigen laboratorio
```

Pedido expreso: veredicto **por paquete**, para que un hallazgo en E3 o E4 no frene E1. Entregar el informe completo inline, no sólo como ruta local.
